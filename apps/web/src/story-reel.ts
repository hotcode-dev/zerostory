import type { RunSlideView } from "@zerostory/engine";
import { createEl } from "./dom.ts";

export const SLIDE_DURATION_MS = 4500;
export const ENDING_SLIDE_DURATION_MS = 5500;
const SWIPE_THRESHOLD_PX = 42;

/** Last slide gets the longer ending dwell (template `ENDING_SLIDE_DURATION_MS` parity). */
export function reelDurationMs(index: number, total: number): number {
  return index >= total - 1 ? ENDING_SLIDE_DURATION_MS : SLIDE_DURATION_MS;
}

export interface ReelNav {
  readonly index: number;
  readonly total: number;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  goTo(idx: number): void;
  next(): void;
  prev(): void;
  /** Progress-bar fill width for slide `idx` at the given 0..1 progress. */
  fillPct(idx: number, progress: number): string;
}

/**
 * Pure Story Reel navigation state: clamped index, boundary no-ops, and the
 * progress-bar fill math mirrored from `StoryReelOverlay.svelte` (`slideFill`).
 */
export function createReelNav(total: number): ReelNav {
  const max = Math.max(0, total - 1);
  let index = 0;
  return {
    total,
    get index() {
      return index;
    },
    get isFirst() {
      return index <= 0;
    },
    get isLast() {
      return index >= max;
    },
    goTo(idx: number): void {
      index = Math.max(0, Math.min(idx, max));
    },
    next(): void {
      if (index < max) index += 1;
    },
    prev(): void {
      if (index > 0) index -= 1;
    },
    fillPct(idx: number, progress: number): string {
      const clamped = Math.max(0, Math.min(1, progress));
      const fill = idx < index ? 100 : idx === index ? clamped * 100 : 0;
      return `${fill.toFixed(1)}%`;
    },
  };
}

export interface StoryReelOverlayOptions {
  slides: RunSlideView[];
  isPastReplay: boolean;
  archetypeTitle?: string;
  ui: (key: string, fallback?: string) => string;
  onClose: () => void;
}

export interface StoryReelOverlayHandle {
  readonly element: HTMLElement;
  destroy(): void;
}

/**
 * Self-managed Story Reel overlay, mounted on `document.body` (outside `#app`,
 * so `render()`'s `viewportSlot`/`modalSlot` churn never touches it). The rAF
 * loop mutates only this component's own nodes; structural changes (open/close)
 * bubble via `onClose`. Colors are self-contained hardcoded/translucent values
 * (template parity): the overlay is a body sibling, and `applyThemeTokens`
 * applies runtime theme tokens to `#app` only — CSS variables would not follow
 * the dark/light theme inside this overlay.
 *
 * Lifecycle contract: exactly one instance per open; `render()` only ensures
 * existence/absence (never recreates an open reel, so slide index/progress
 * survive a concurrent render); `destroy()` runs only on close.
 */
export function createStoryReelOverlay(opts: StoryReelOverlayOptions): StoryReelOverlayHandle {
  const { slides, isPastReplay, archetypeTitle, ui, onClose } = opts;
  const nav = createReelNav(slides.length);

  let progress = 0;
  let paused = false;
  let rafId = 0;
  let destroyed = false;
  let lastBgKey: string | null = null;
  let touchStartX: number | null = null;
  let touchStartY: number | null = null;

  const overlay = createEl("div", "story-reel-overlay");
  overlay.dataset.storyReel = "true";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", ui("ui.reel.playBtn", "Story Reel"));

  const frame = createEl("div", "reel-frame");
  const bgImg = createEl("img", "reel-bg");
  bgImg.alt = "";
  bgImg.setAttribute("aria-hidden", "true");
  frame.appendChild(bgImg);

  const header = createEl("div", "reel-header");
  const progressRow = createEl("div", "reel-progress-row");
  const barFills: HTMLSpanElement[] = [];
  for (let idx = 0; idx < slides.length; idx++) {
    const bar = createEl("button", "reel-progress");
    bar.type = "button";
    bar.dataset.reelInteractive = "true";
    bar.setAttribute("aria-label", `Slide ${idx + 1}`);
    const fill = createEl("span", "reel-progress-fill");
    bar.appendChild(fill);
    bar.addEventListener("click", () => goToSlide(idx));
    progressRow.appendChild(bar);
    barFills.push(fill);
  }
  header.appendChild(progressRow);

  const metaRow = createEl("div", "reel-meta-row");
  const metaLeft = createEl("div", "reel-meta-left");
  const metaRight = createEl("div", "reel-meta-right");
  const counterEl = createEl("span", "reel-counter");
  const pauseBtn = createEl("button", "reel-icon-btn");
  pauseBtn.type = "button";
  pauseBtn.dataset.reelInteractive = "true";
  const dismissBtn = createEl("button", "reel-icon-btn");
  dismissBtn.type = "button";
  dismissBtn.dataset.reelInteractive = "true";
  dismissBtn.addEventListener("click", () => onClose());
  metaRight.appendChild(counterEl);
  metaRight.appendChild(pauseBtn);
  metaRight.appendChild(dismissBtn);
  metaRow.appendChild(metaLeft);
  metaRow.appendChild(metaRight);
  header.appendChild(metaRow);
  frame.appendChild(header);

  const content = createEl("div", "reel-content");
  const titleEl = createEl("h2", "reel-title");
  const archetypeEl = createEl("p", "reel-archetype");
  const choiceEl = createEl("p", "reel-choice");
  const summaryEl = createEl("p", "reel-summary");
  content.appendChild(titleEl);
  content.appendChild(archetypeEl);
  content.appendChild(choiceEl);
  content.appendChild(summaryEl);
  frame.appendChild(content);

  const footer = createEl("div", "reel-footer");
  const prevBtn = createEl("button", "reel-nav-btn");
  prevBtn.type = "button";
  prevBtn.dataset.reelInteractive = "true";
  prevBtn.addEventListener("click", () => goPrev());
  const nextBtn = createEl("button", "reel-nav-btn reel-nav-btn-next");
  nextBtn.type = "button";
  nextBtn.dataset.reelInteractive = "true";
  nextBtn.addEventListener("click", () => goNext());
  footer.appendChild(prevBtn);
  footer.appendChild(nextBtn);
  frame.appendChild(footer);

  overlay.appendChild(frame);

  function currentSlide(): RunSlideView | undefined {
    return slides[nav.index];
  }

  function updateChrome(): void {
    const slide = currentSlide();
    if (!slide) return;
    for (let i = 0; i < barFills.length; i++) {
      const fill = barFills[i];
      if (fill) fill.style.width = nav.fillPct(i, progress);
    }
    counterEl.textContent = `${nav.index + 1}/${slides.length}`;
    prevBtn.textContent = `← ${ui("ui.reel.prev", "Previous")}`;
    prevBtn.disabled = nav.isFirst;
    nextBtn.textContent = nav.isLast
      ? isPastReplay
        ? ui("ui.close", "Close")
        : `${ui("ui.reel.finish", "Finish")} →`
      : `${ui("ui.reel.next", "Next")} →`;
    pauseBtn.textContent = paused ? "▶" : "⏸";
    pauseBtn.setAttribute(
      "aria-label",
      paused ? ui("ui.reel.play", "Play") : ui("ui.reel.pause", "Pause"),
    );
    dismissBtn.textContent = isPastReplay
      ? ui("ui.close", "Close")
      : `${ui("ui.reel.skip", "Skip")} →`;

    const metaParts: string[] = [];
    if (slide.badge) metaParts.push(slide.badge);
    metaParts.push(`${ui("ui.phase_label", "Phase")} ${slide.phase}`);
    if (slide.age !== undefined) {
      metaParts.push(`${ui("ui.age.label", "Age")} ${slide.age}${ui("ui.age.unit", "")}`);
    }
    metaLeft.textContent = metaParts.join(" · ");

    titleEl.textContent = slide.title;
    const showArchetype = slide.kind === "ending" && Boolean(archetypeTitle);
    archetypeEl.textContent = showArchetype ? (archetypeTitle ?? "") : "";
    archetypeEl.hidden = !showArchetype;
    if (slide.choiceLabel) {
      choiceEl.textContent = `↳ ${ui("ui.reel.chose", "Chose")}: “${slide.choiceLabel}”`;
      choiceEl.hidden = false;
    } else {
      choiceEl.hidden = true;
    }
    summaryEl.textContent = slide.summary;
    summaryEl.hidden = slide.summary.length === 0;

    // URL-diffed background: touch the <img> only when slide id/bgUrl changes
    // (no flicker), mirroring the template's {#key slide.id} re-keying.
    const bgKey = `${slide.id}|${slide.bgUrl ?? ""}`;
    if (bgKey !== lastBgKey) {
      lastBgKey = bgKey;
      if (slide.bgUrl) {
        bgImg.src = slide.bgUrl;
        bgImg.hidden = false;
      } else {
        bgImg.removeAttribute("src");
        bgImg.hidden = true;
      }
    }
  }

  function cancelTick(): void {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function scheduleSlide(): void {
    cancelTick();
    if (destroyed || paused || slides.length === 0) return;
    const duration = reelDurationMs(nav.index, slides.length);
    const startOffsetMs = Math.max(0, Math.min(duration, progress * duration));
    const startedAt = performance.now() - startOffsetMs;
    const tick = (now: number): void => {
      if (destroyed) return;
      const ratio = Math.max(0, Math.min(1, (now - startedAt) / duration));
      progress = ratio;
      const currentFill = barFills[nav.index];
      if (currentFill) currentFill.style.width = nav.fillPct(nav.index, ratio);
      if (ratio >= 1) {
        if (nav.isLast) {
          onClose();
          return;
        }
        nav.next();
        progress = 0;
        updateChrome();
        scheduleSlide();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function goToSlide(idx: number): void {
    progress = 0;
    nav.goTo(idx);
    updateChrome();
    scheduleSlide();
  }

  function goNext(): void {
    if (nav.isLast) {
      onClose();
      return;
    }
    goToSlide(nav.index + 1);
  }

  function goPrev(): void {
    if (nav.isFirst) {
      progress = 0;
      updateChrome();
      return;
    }
    goToSlide(nav.index - 1);
  }

  function togglePause(): void {
    paused = !paused;
    updateChrome();
    if (paused) cancelTick();
    else scheduleSlide();
  }

  function handleKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === " ") {
      e.preventDefault();
      togglePause();
    } else if (e.key === "ArrowRight" || e.key === "Enter") {
      e.preventDefault();
      goNext();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      goPrev();
    }
  }

  function handleBackdropClick(e: MouseEvent): void {
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, a, [data-reel-interactive='true']")) return;
    const rect = overlay.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    if (relX < 0.3) goPrev();
    else goNext();
  }

  function handleTouchStart(e: TouchEvent): void {
    const touch = e.changedTouches[0];
    if (!touch) return;
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
  }

  function handleTouchEnd(e: TouchEvent): void {
    if (touchStartX === null || touchStartY === null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - touchStartX;
    const dy = touch.clientY - touchStartY;
    touchStartX = null;
    touchStartY = null;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    if (dx < 0) goNext();
    else goPrev();
  }

  overlay.addEventListener("click", handleBackdropClick);
  overlay.addEventListener("touchstart", handleTouchStart);
  overlay.addEventListener("touchend", handleTouchEnd);
  window.addEventListener("keydown", handleKeydown);

  updateChrome();
  scheduleSlide();
  document.body.appendChild(overlay);

  function destroy(): void {
    destroyed = true;
    cancelTick();
    window.removeEventListener("keydown", handleKeydown);
    overlay.removeEventListener("click", handleBackdropClick);
    overlay.removeEventListener("touchstart", handleTouchStart);
    overlay.removeEventListener("touchend", handleTouchEnd);
    overlay.remove();
  }

  return { element: overlay, destroy };
}
