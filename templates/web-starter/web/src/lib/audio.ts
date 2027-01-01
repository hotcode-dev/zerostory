import type { SessionView } from "@zerostory/engine";
import type { SafeStorage } from "./storage.ts";

const MUTE_STORAGE_KEY = "zerostory:audio-muted";

export interface SiteAudioPlayer {
  isMuted(): boolean;
  toggleMute(): boolean;
  syncScene(view: SessionView): void;
  playSfx(url?: string): void;
  reset(): void;
}

export function createSiteAudioPlayer(storage: SafeStorage): SiteAudioPlayer {
  let muted = storage.getItem(MUTE_STORAGE_KEY) === "1";
  let bgm: HTMLAudioElement | null = null;
  let currentBgmUrl: string | null = null;

  function stopBgm(): void {
    if (bgm) {
      bgm.pause();
      bgm.src = "";
      bgm = null;
    }
    currentBgmUrl = null;
  }

  function setBgm(url: string | undefined): void {
    if (!url) {
      stopBgm();
      return;
    }
    if (currentBgmUrl === url && bgm) {
      if (!muted && bgm.paused) {
        void bgm.play().catch(() => {});
      }
      return;
    }
    stopBgm();
    currentBgmUrl = url;
    const el = new Audio(url);
    el.loop = true;
    el.volume = 0.35;
    el.muted = muted;
    bgm = el;
    if (!muted) {
      void el.play().catch(() => {});
    }
  }

  return {
    isMuted: () => muted,
    toggleMute: () => {
      muted = !muted;
      storage.setItem(MUTE_STORAGE_KEY, muted ? "1" : "0");
      if (bgm) {
        bgm.muted = muted;
        if (!muted && bgm.paused) {
          void bgm.play().catch(() => {});
        }
      }
      return muted;
    },
    syncScene: (view: SessionView) => {
      const targetUrl =
        view.ending?.audioUrl ?? view.currentStorylet?.audioUrl ?? view.idleAudioUrl;
      setBgm(targetUrl);
    },
    playSfx: (url?: string) => {
      if (muted || !url) return;
      const el = new Audio(url);
      el.volume = 0.6;
      void el.play().catch(() => {});
    },
    reset: () => {
      stopBgm();
    },
  };
}
