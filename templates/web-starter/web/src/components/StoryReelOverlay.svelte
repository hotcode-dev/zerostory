<script lang="ts">
import type { RunSlideView } from "@zerostory/engine";
import { t } from "../i18n/index.ts";
import type { GameStore } from "../lib/game-store.svelte.ts";

interface Props {
  store: GameStore;
}

let { store }: Props = $props();

const SLIDE_DURATION_MS = 4500;
const ENDING_SLIDE_DURATION_MS = 5500;

let currentIndex = $state(0);
let paused = $state(false);
let slideProgress = $state(0);
let touchStartX: number | null = null;
let touchStartY: number | null = null;

const slides = $derived(store.activeReelSlides);
const meta = $derived(store.reelEndingMeta);
const safeIndex = $derived(Math.max(0, Math.min(currentIndex, Math.max(0, slides.length - 1))));
const slide = $derived<RunSlideView | undefined>(slides[safeIndex]);
const isFirst = $derived(safeIndex <= 0);
const isLast = $derived(safeIndex >= slides.length - 1);

$effect(() => {
  const idx = safeIndex;
  const total = slides.length;
  if (total === 0 || paused) return;

  const duration = idx >= total - 1 ? ENDING_SLIDE_DURATION_MS : SLIDE_DURATION_MS;
  const startOffsetMs = Math.max(0, Math.min(duration, slideProgress * duration));
  const startedAt = performance.now() - startOffsetMs;
  let rafId = 0;
  let cancelled = false;

  const tick = (now: number) => {
    if (cancelled) return;
    const ratio = Math.max(0, Math.min(1, (now - startedAt) / duration));
    slideProgress = ratio;
    if (ratio >= 1) {
      if (idx >= total - 1) {
        store.closeStoryReel();
      } else {
        slideProgress = 0;
        currentIndex = idx + 1;
      }
      return;
    }
    rafId = window.requestAnimationFrame(tick);
  };

  rafId = window.requestAnimationFrame(tick);
  return () => {
    cancelled = true;
    if (rafId) window.cancelAnimationFrame(rafId);
  };
});

function kindLabel(kind: RunSlideView["kind"]): string {
  switch (kind) {
    case "birth":
      return t(store.locale, "reelKindBirth");
    case "milestone":
      return t(store.locale, "reelKindMilestone");
    case "era":
      return t(store.locale, "reelKindEra");
    case "career":
      return t(store.locale, "reelKindCareer");
    case "ending":
      return t(store.locale, "reelKindEnding");
    default:
      return t(store.locale, "reelKindChoice");
  }
}

function slideFill(idx: number): string {
  const fill = idx < safeIndex ? 100 : idx === safeIndex ? slideProgress * 100 : 0;
  return `${fill.toFixed(1)}%`;
}

function goToSlide(idx: number): void {
  slideProgress = 0;
  currentIndex = Math.max(0, Math.min(idx, Math.max(0, slides.length - 1)));
}

function goPrev(): void {
  if (safeIndex > 0) goToSlide(safeIndex - 1);
  else slideProgress = 0;
}

function goNext(): void {
  if (isLast) store.closeStoryReel();
  else goToSlide(safeIndex + 1);
}

function handleBackdropClick(e: MouseEvent): void {
  const target = e.target as HTMLElement | null;
  if (target?.closest("button, a, [data-reel-interactive='true']")) return;
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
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
  if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
  if (dx < 0) goNext();
  else goPrev();
}

function handleKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape") {
    e.preventDefault();
    store.closeStoryReel();
  } else if (e.key === " ") {
    e.preventDefault();
    paused = !paused;
  } else if (e.key === "ArrowRight" || e.key === "Enter") {
    e.preventDefault();
    goNext();
  } else if (e.key === "ArrowLeft") {
    e.preventDefault();
    goPrev();
  }
}
</script>

<svelte:window onkeydown={handleKeydown} />

{#if slide}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="fixed inset-0 z-50 flex flex-col justify-between overflow-hidden bg-black text-white sm:items-center sm:justify-center sm:p-6"
    data-story-reel="true"
    onclick={handleBackdropClick}
    ontouchstart={handleTouchStart}
    ontouchend={handleTouchEnd}
  >
    <div
      class="relative z-10 flex h-full w-full flex-col justify-between overflow-hidden bg-slate-950 sm:h-[min(88dvh,780px)] sm:max-w-[460px] sm:rounded-3xl sm:border sm:border-white/15"
    >
      {#key slide.id}
        {#if slide.bgUrl}
          <img
            src={slide.bgUrl}
            alt={slide.title}
            class="animate-fade-in pointer-events-none absolute inset-0 h-full w-full object-cover"
          />
        {/if}
      {/key}

      <div class="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/80 to-transparent"></div>
      <div class="pointer-events-none absolute inset-x-0 bottom-0 h-[65%] bg-gradient-to-t from-black/95 via-black/80 to-transparent"></div>

      <header class="safe-pt relative z-20 flex flex-col gap-2 px-4 pt-3">
        <div class="flex gap-1">
          {#each slides as s, idx (s.id)}
            <button
              type="button"
              data-reel-interactive="true"
              aria-label={`Slide ${idx + 1}`}
              class="h-1 flex-1 overflow-hidden rounded-full bg-white/25"
              onclick={() => goToSlide(idx)}
            >
              <span class="block h-full rounded-full bg-white" style="width: {slideFill(idx)}"></span>
            </button>
          {/each}
        </div>

        <div class="flex items-center justify-between gap-2 text-xs">
          <div class="flex items-center gap-1.5 font-bold">
            {#if slide.badge}
              <span>{slide.badge}</span>
            {/if}
            <span>{t(store.locale, "phaseLabel")} {slide.phase}</span>
            {#if slide.age !== undefined}
              <span>· {t(store.locale, "ageLabel")} {slide.age}</span>
            {/if}
          </div>
          <div class="flex items-center gap-1.5">
            <span class="font-mono text-white/75">{safeIndex + 1}/{slides.length}</span>
            <button
              type="button"
              data-reel-interactive="true"
              aria-label={paused ? t(store.locale, "reelPlay") : t(store.locale, "reelPause")}
              class="min-h-[32px] min-w-[32px] rounded-full border border-white/30 bg-black/50 px-2 text-xs font-bold"
              onclick={() => (paused = !paused)}
            >
              {paused ? "▶" : "⏸"}
            </button>
            <button
              type="button"
              data-reel-interactive="true"
              class="min-h-[32px] rounded-full border border-white/30 bg-black/50 px-3 text-xs font-bold"
              onclick={() => store.closeStoryReel()}
            >
              {meta.isPastReplay ? t(store.locale, "close") : `${t(store.locale, "reelSkip")} →`}
            </button>
          </div>
        </div>
      </header>

      <div class="safe-pb relative z-20 flex flex-col gap-3 px-4 pb-4 pt-6">
        <article class="flex flex-col gap-2">
          <span class="self-start rounded-full bg-accent px-2.5 py-0.5 text-[11px] font-extrabold uppercase text-accent-contrast">
            {kindLabel(slide.kind)}
          </span>
          <h2 class="text-xl font-extrabold leading-snug text-white">{slide.title}</h2>
          {#if slide.kind === "ending" && meta.archetypeTitle}
            <p class="text-sm font-bold text-amber-300">{meta.archetypeTitle}</p>
          {/if}
          {#if slide.choiceLabel}
            <p class="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white">
              ↳ {t(store.locale, "chosePrefix")}: “{slide.choiceLabel}”
            </p>
          {/if}
          {#if slide.summary}
            <p class="max-h-[28dvh] overflow-y-auto whitespace-pre-line text-sm leading-relaxed text-white/90">
              {slide.summary}
            </p>
          {/if}
        </article>

        <div class="flex items-center justify-between gap-2 border-t border-white/15 pt-3">
          <button
            type="button"
            data-reel-interactive="true"
            disabled={isFirst}
            class="min-h-[40px] rounded-xl border border-white/25 bg-white/10 px-3.5 text-xs font-bold text-white disabled:opacity-30"
            onclick={goPrev}
          >
            ← {t(store.locale, "reelPrev")}
          </button>
          <button
            type="button"
            data-reel-interactive="true"
            class="min-h-[40px] rounded-xl bg-white px-4 text-xs font-extrabold text-slate-950"
            onclick={goNext}
          >
            {isLast
              ? meta.isPastReplay
                ? t(store.locale, "reelBack")
                : `${t(store.locale, "reelFinish")} →`
              : `${t(store.locale, "reelNext")} →`}
          </button>
        </div>
      </div>
    </div>
  </div>
{/if}
