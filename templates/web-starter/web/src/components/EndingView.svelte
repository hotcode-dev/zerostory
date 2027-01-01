<script lang="ts">
import type { SessionView } from "@zerostory/engine";
import { t } from "../i18n/index.ts";
import { type SocialCardFormat, downloadCardFile, shareCardFile } from "../lib/card-renderer.ts";
import type { GameStore } from "../lib/game-store.svelte.ts";

interface Props {
  store: GameStore;
  view: SessionView;
}

let { store, view }: Props = $props();

let cardFormat = $state<SocialCardFormat>("feed");
let cardUrl = $state<string | null>(null);
let cardFile = $state<File | null>(null);
let captionCopied = $state(false);
let linkCopied = $state(false);
let activeUrl: string | null = null;

const snapshot = $derived(store.toLiveCardSnapshot());

$effect(() => {
  const snap = snapshot;
  const fmt = cardFormat;
  if (!snap) return;

  let cancelled = false;
  void store
    .renderCardFromSnapshot(snap, fmt)
    .then((file) => {
      if (cancelled) return;
      const nextUrl = URL.createObjectURL(file);
      if (activeUrl) URL.revokeObjectURL(activeUrl);
      activeUrl = nextUrl;
      cardFile = file;
      cardUrl = nextUrl;
    })
    .catch(() => {});

  return () => {
    cancelled = true;
  };
});

async function handleShare(): Promise<void> {
  if (!cardFile || !snapshot) return;
  await shareCardFile(cardFile, store.buildCaptionForSnapshot(snapshot), snapshot.ending.title);
}

function copyCaption(): void {
  if (!snapshot) return;
  void navigator.clipboard?.writeText(store.buildCaptionForSnapshot(snapshot)).catch(() => {});
  captionCopied = true;
  window.setTimeout(() => {
    captionCopied = false;
  }, 1800);
}

function copySeedLink(): void {
  if (!snapshot) return;
  const url = store.buildShareUrlForSeed(snapshot.seed, snapshot.dailyDate);
  void navigator.clipboard?.writeText(url).catch(() => {});
  linkCopied = true;
  window.setTimeout(() => {
    linkCopied = false;
  }, 1800);
}
</script>

{#if view.ending}
  <main class="mx-auto flex min-h-[100dvh] w-full max-w-lg flex-col gap-4 bg-surface p-5">
    <div class="flex items-center justify-between gap-2">
      <span
        class="rounded-full px-3 py-1 text-xs font-extrabold uppercase {view.ending.category === 'death' ? 'bg-danger text-white' : 'bg-accent text-accent-contrast'}"
      >
        {t(view.locale, `ending_${view.ending.category}`)}
      </span>
      <span class="font-mono text-xs font-bold text-ink-muted">#{view.state.seed}</span>
    </div>

    <div class="space-y-1">
      <h1 class="text-2xl font-extrabold text-ink">{view.ending.title}</h1>
      {#if view.ending.archetype}
        <p class="text-sm font-bold text-accent">{view.ending.archetype.title}</p>
      {/if}
      <p class="whitespace-pre-line pt-1 text-sm leading-relaxed text-ink-muted">
        {view.ending.epilogue}
      </p>
    </div>

    <!-- Format Switcher + Card Preview -->
    <div class="flex flex-col gap-2.5">
      <div class="grid grid-cols-2 gap-1.5 rounded-xl border border-rule bg-surface-sunk p-1">
        <button
          type="button"
          class="min-h-[34px] rounded-lg text-xs font-bold {cardFormat === 'feed' ? 'bg-accent text-accent-contrast' : 'text-ink-muted'}"
          onclick={() => (cardFormat = "feed")}
        >
          {t(view.locale, "cardFormatFeed")}
        </button>
        <button
          type="button"
          class="min-h-[34px] rounded-lg text-xs font-bold {cardFormat === 'story' ? 'bg-accent text-accent-contrast' : 'text-ink-muted'}"
          onclick={() => (cardFormat = "story")}
        >
          {t(view.locale, "cardFormatStory")}
        </button>
      </div>

      {#if cardUrl}
        <div class="overflow-hidden rounded-2xl border border-rule bg-surface-sunk shadow-md">
          <img
            src={cardUrl}
            alt={view.ending.title}
            data-card-ready="true"
            class="mx-auto block w-full max-w-[360px] object-contain"
          />
        </div>
      {/if}

      <div class="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={!cardFile}
          class="tactile-btn min-h-[46px] rounded-xl bg-accent px-4 text-sm font-bold text-accent-contrast disabled:opacity-45"
          onclick={() => void handleShare()}
        >
          {t(view.locale, "shareCard")}
        </button>
        <button
          type="button"
          disabled={!cardFile}
          class="tactile-btn min-h-[46px] rounded-xl border border-rule bg-surface-elevated px-4 text-sm font-bold text-ink disabled:opacity-45"
          onclick={() => cardFile && downloadCardFile(cardFile)}
        >
          {t(view.locale, "downloadCard")}
        </button>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <button
          type="button"
          class="tactile-btn min-h-[40px] rounded-xl border border-rule bg-surface-elevated px-3 text-xs font-bold text-ink"
          onclick={copyCaption}
        >
          {captionCopied ? t(view.locale, "captionCopied") : t(view.locale, "copyCaption")}
        </button>
        <button
          type="button"
          class="tactile-btn min-h-[40px] rounded-xl border border-rule bg-surface-elevated px-3 text-xs font-bold text-ink"
          onclick={copySeedLink}
        >
          {linkCopied ? t(view.locale, "seedLinkCopied") : t(view.locale, "copySeedLink")}
        </button>
      </div>
    </div>

    <!-- Story Reel, Compendium & Replay -->
    <div class="flex flex-col gap-2 border-t border-rule pt-3">
      {#if view.slides.length > 0}
        <button
          type="button"
          class="tactile-btn min-h-[44px] w-full rounded-xl border border-accent bg-accent/10 px-4 text-sm font-bold text-accent"
          onclick={() => store.openLiveStoryReel()}
        >
          ▶ {t(view.locale, "playStoryReel")} ({view.slides.length})
        </button>
      {/if}

      <div class="grid grid-cols-2 gap-2">
        <button
          type="button"
          class="tactile-btn min-h-[44px] rounded-xl border border-rule bg-surface-elevated px-4 text-sm font-bold text-ink"
          onclick={() => store.openCompendium()}
        >
          {t(view.locale, "compendium")}
        </button>
        <button
          type="button"
          data-action="play-again"
          class="tactile-btn min-h-[44px] rounded-xl bg-secondary px-4 text-sm font-bold text-secondary-contrast"
          onclick={() => void store.startNewRun()}
        >
          {t(view.locale, "playAgain")}
        </button>
      </div>
    </div>
  </main>
{/if}
