import type { SessionView } from "@zerostory/engine";

const MUTE_KEY = "zerostory:audio:muted";
const MAX_ACTIVE_SFX = 4;
const FADE_MS = 240;
const FADE_STEP_MS = 30;

interface SimpleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AudioPlayer {
  syncScene(view: SessionView): void;
  playSfx(url?: string): void;
  toggleMute(): boolean;
  reset(): void;
  isMuted(): boolean;
  getActiveBgmUrl(): string | null;
}

function setVolumeSafe(el: HTMLAudioElement, volume: number): void {
  try {
    el.volume = Math.max(0, Math.min(1, volume));
  } catch {
    // iOS Safari treats HTMLAudioElement.volume as read-only
  }
}

export function createAudioPlayer(storage: SimpleStorage): AudioPlayer {
  let muted = storage.getItem(MUTE_KEY) === "1";
  let activeBgmUrl: string | null = null;
  let activeBgmEl: HTMLAudioElement | null = null;
  let pendingBgm: { url: string; loop: boolean } | null = null;
  let lastSceneKey: string | null = null;
  let pausedByVisibility = false;
  let gestureBound = false;
  const activeTimers = new Set<number>();
  const fadingOut = new Set<HTMLAudioElement>();
  const activeSfx = new Set<HTMLAudioElement>();

  function clearTimers(): void {
    for (const id of activeTimers) window.clearInterval(id);
    activeTimers.clear();
    for (const el of fadingOut) {
      el.pause();
    }
    fadingOut.clear();
  }

  function unbindGesture(): void {
    if (!gestureBound) return;
    gestureBound = false;
    window.removeEventListener("pointerdown", handleGesture);
    window.removeEventListener("keydown", handleGesture);
  }

  function handleGesture(): void {
    if (muted || !pendingBgm) return;
    const next = pendingBgm;
    startBgmNow(next.url, next.loop, true);
  }

  function bindGesture(): void {
    if (gestureBound) return;
    gestureBound = true;
    window.addEventListener("pointerdown", handleGesture, { passive: true });
    window.addEventListener("keydown", handleGesture, { passive: true });
  }

  function fadeOutAndStop(el: HTMLAudioElement): void {
    fadingOut.add(el);
    const startVol = (() => {
      try {
        return el.volume;
      } catch {
        return 1;
      }
    })();
    const startTime = Date.now();
    const timer = window.setInterval(() => {
      const progress = Math.min(1, (Date.now() - startTime) / FADE_MS);
      setVolumeSafe(el, startVol * (1 - progress));
      if (progress >= 1) {
        window.clearInterval(timer);
        activeTimers.delete(timer);
        fadingOut.delete(el);
        el.pause();
        try {
          el.currentTime = 0;
        } catch {
          // Ignore seek errors on unbuffered elements
        }
      }
    }, FADE_STEP_MS);
    activeTimers.add(timer);
  }

  function fadeIn(el: HTMLAudioElement): void {
    setVolumeSafe(el, 0);
    const startTime = Date.now();
    const timer = window.setInterval(() => {
      const progress = Math.min(1, (Date.now() - startTime) / FADE_MS);
      setVolumeSafe(el, progress);
      if (progress >= 1) {
        window.clearInterval(timer);
        activeTimers.delete(timer);
      }
    }, FADE_STEP_MS);
    activeTimers.add(timer);
  }

  function startBgmNow(url: string, loop: boolean, fromGesture = false): void {
    clearTimers();
    if (activeBgmEl) {
      fadeOutAndStop(activeBgmEl);
      activeBgmEl = null;
    }
    activeBgmUrl = url;
    const el = new Audio(url);
    el.loop = loop;
    el.preload = "auto";
    activeBgmEl = el;
    pausedByVisibility = false;

    if (muted) {
      pendingBgm = null;
      return;
    }

    const playPromise = el.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => {
          if (muted || activeBgmEl !== el) {
            el.pause();
            return;
          }
          pendingBgm = null;
          unbindGesture();
          fadeIn(el);
        })
        .catch(() => {
          // Autoplay blocked before first gesture; queue silently without console errors
          if (activeBgmEl === el && !muted) {
            pendingBgm = { url, loop };
            if (!fromGesture) bindGesture();
          }
        });
    } else {
      pendingBgm = null;
      fadeIn(el);
    }
  }

  function stopBgm(): void {
    clearTimers();
    pendingBgm = null;
    activeBgmUrl = null;
    pausedByVisibility = false;
    if (activeBgmEl) {
      const prev = activeBgmEl;
      activeBgmEl = null;
      fadeOutAndStop(prev);
    }
  }

  function stopAllSfx(): void {
    for (const el of activeSfx) {
      el.pause();
    }
    activeSfx.clear();
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (activeBgmEl && !activeBgmEl.paused) {
        activeBgmEl.pause();
        pausedByVisibility = true;
      }
    } else if (pausedByVisibility && !muted && activeBgmEl) {
      pausedByVisibility = false;
      activeBgmEl.play().catch(() => {});
    }
  });

  function playSfx(url?: string): void {
    if (!url || muted) return;
    if (activeSfx.size >= MAX_ACTIVE_SFX) {
      const oldest = activeSfx.values().next().value;
      if (oldest) {
        oldest.pause();
        activeSfx.delete(oldest);
      }
    }
    const el = new Audio(url);
    el.loop = false;
    activeSfx.add(el);
    const cleanup = () => {
      activeSfx.delete(el);
    };
    el.addEventListener("ended", cleanup, { once: true });
    el.addEventListener("error", cleanup, { once: true });
    el.play().catch(cleanup);
  }

  function syncScene(view: SessionView): void {
    if (view.isGameOver && view.ending) {
      if (view.ending.audioUrl) {
        if (view.ending.audioUrl !== activeBgmUrl) {
          startBgmNow(view.ending.audioUrl, view.ending.audioAsset?.loop ?? false);
        }
      } else if (activeBgmUrl) {
        stopBgm();
      }
      const key = `ending:${view.ending.id}:${view.state.turn}`;
      if (key !== lastSceneKey) {
        lastSceneKey = key;
        playSfx(view.ending.sfxUrl);
      }
      return;
    }

    if (view.currentStorylet) {
      if (view.currentStorylet.audioUrl && view.currentStorylet.audioUrl !== activeBgmUrl) {
        startBgmNow(view.currentStorylet.audioUrl, view.currentStorylet.audioAsset?.loop ?? true);
      }
      const key = `storylet:${view.currentStorylet.id}:${view.state.turn}`;
      if (key !== lastSceneKey) {
        lastSceneKey = key;
        playSfx(view.currentStorylet.sfxUrl);
      }
      return;
    }

    if (view.idleAudioUrl && view.idleAudioUrl !== activeBgmUrl) {
      startBgmNow(view.idleAudioUrl, view.idleAudioAsset?.loop ?? true);
    }
  }

  function toggleMute(): boolean {
    muted = !muted;
    storage.setItem(MUTE_KEY, muted ? "1" : "0");
    if (muted) {
      clearTimers();
      if (activeBgmEl) activeBgmEl.pause();
      stopAllSfx();
      pausedByVisibility = false;
    } else if (pendingBgm) {
      const next = pendingBgm;
      startBgmNow(next.url, next.loop, true);
    } else if (activeBgmEl) {
      activeBgmEl.play().catch(() => {});
    }
    return muted;
  }

  function reset(): void {
    clearTimers();
    stopAllSfx();
    unbindGesture();
    if (activeBgmEl) {
      activeBgmEl.pause();
      activeBgmEl = null;
    }
    activeBgmUrl = null;
    pendingBgm = null;
    lastSceneKey = null;
    pausedByVisibility = false;
  }

  return {
    syncScene,
    playSfx,
    toggleMute,
    reset,
    isMuted: () => muted,
    getActiveBgmUrl: () => activeBgmUrl,
  };
}
