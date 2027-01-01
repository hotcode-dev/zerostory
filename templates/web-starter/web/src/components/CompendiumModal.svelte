<script lang="ts">
import type { ArchivedRunView, CompendiumView, MemorialEntryView } from "@zerostory/engine";
import { t } from "../i18n/index.ts";
import { type SocialCardFormat, downloadCardFile, shareCardFile } from "../lib/card-renderer.ts";
import type { GameStore } from "../lib/game-store.svelte.ts";

interface Props {
  store: GameStore;
  compendium: CompendiumView;
}

let { store, compendium }: Props = $props();

let selectedRun = $state<MemorialEntryView | null>(null);
let projectedRun = $state<ArchivedRunView | null>(null);
let cardFormat = $state<SocialCardFormat>("feed");
let pastCardUrl = $state<string | null>(null);
let pastCardFile = $state<File | null>(null);
let activeUrl: string | null = null;

// Live-project the selected Past Run in the active locale (works for both archived & legacy runs)
$effect(() => {
  const run = selectedRun;
  const _loc = store.locale;
  if (!run) {
    projectedRun = null;
    return;
  }
  let cancelled = false;
  void store.projectPastRunView(run).then((res) => {
    if (!cancelled) projectedRun = res;
  });
  return () => {
    cancelled = true;
  };
});

// Render the selected Past Run's reshareable Social Card on demand
$effect(() => {
  const proj = projectedRun;
  const fmt = cardFormat;
  if (!proj) {
    if (activeUrl) {
      URL.revokeObjectURL(activeUrl);
      activeUrl = null;
    }
    pastCardUrl = null;
    pastCardFile = null;
    return;
  }
  let cancelled = false;
  void store
    .renderCardFromSnapshot(proj, fmt)
    .then((file) => {
      if (cancelled) return;
      const nextUrl = URL.createObjectURL(file);
      if (activeUrl) URL.revokeObjectURL(activeUrl);
      activeUrl = nextUrl;
      pastCardFile = file;
      pastCardUrl = nextUrl;
    })
    .catch(() => {});
  return () => {
    cancelled = true;
  };
});

async function handleReshare(): Promise<void> {
  if (!pastCardFile || !projectedRun) return;
  await shareCardFile(
    pastCardFile,
    store.buildCaptionForSnapshot(projectedRun),
    projectedRun.ending.title,
  );
}

function replaySeed(seed: number): void {
  store.closeCompendium();
  void store.startNewRun(seed);
}
</script>

<div class="fixed inset-0 z-40 flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
  <div
    class="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-rule bg-surface shadow-xl sm:rounded-2xl"
    role="dialog"
    aria-modal="true"
    data-compendium-view="true"
  >
    <header class="flex items-center justify-between gap-2 border-b border-rule px-4 py-3">
      <h2 class="text-base font-extrabold text-ink">{t(store.locale, "compendium")}</h2>
      <button
        type="button"
        class="min-h-[34px] rounded-lg border border-rule bg-surface-elevated px-3 text-xs font-bold text-ink"
        onclick={() => store.closeCompendium()}
      >
        {t(store.locale, "close")}
      </button>
    </header>

    <div class="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
      {#if selectedRun && projectedRun}
        <div class="flex flex-col gap-3">
          <div class="flex items-center justify-between gap-2">
            <button
              type="button"
              class="min-h-[34px] rounded-full border border-rule bg-surface-elevated px-3 text-xs font-bold text-ink"
              onclick={() => (selectedRun = null)}
            >
              ← {t(store.locale, "memorialBack")}
            </button>
            <span class="font-mono text-xs font-bold text-ink-muted">#{projectedRun.seed}</span>
          </div>

          <div class="rounded-2xl border border-rule bg-surface-elevated p-3.5">
            <h3 class="text-lg font-extrabold text-ink">{projectedRun.ending.title}</h3>
            {#if projectedRun.ending.archetype}
              <p class="text-xs font-bold text-accent">{projectedRun.ending.archetype.title}</p>
            {/if}
            {#if projectedRun.persona}
              <p class="mt-0.5 text-xs text-ink-muted">
                {projectedRun.persona.displayName} · {projectedRun.persona.job}
              </p>
            {/if}
          </div>

          <!-- Reshareable Past-Run Social Card -->
          <div class="grid grid-cols-2 gap-1.5 rounded-xl border border-rule bg-surface-sunk p-1">
            <button
              type="button"
              class="min-h-[32px] rounded-lg text-xs font-bold {cardFormat === 'feed' ? 'bg-accent text-accent-contrast' : 'text-ink-muted'}"
              onclick={() => (cardFormat = "feed")}
            >
              {t(store.locale, "cardFormatFeed")}
            </button>
            <button
              type="button"
              class="min-h-[32px] rounded-lg text-xs font-bold {cardFormat === 'story' ? 'bg-accent text-accent-contrast' : 'text-ink-muted'}"
              onclick={() => (cardFormat = "story")}
            >
              {t(store.locale, "cardFormatStory")}
            </button>
          </div>

          {#if pastCardUrl}
            <div class="overflow-hidden rounded-2xl border border-rule bg-surface-sunk">
              <img
                src={pastCardUrl}
                alt={projectedRun.ending.title}
                class="mx-auto block w-full max-w-[340px] object-contain"
              />
            </div>
          {/if}

          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={!pastCardFile}
              class="tactile-btn min-h-[42px] rounded-xl bg-accent px-3 text-xs font-bold text-accent-contrast disabled:opacity-45"
              onclick={() => void handleReshare()}
            >
              {t(store.locale, "shareCard")}
            </button>
            <button
              type="button"
              disabled={!pastCardFile}
              class="tactile-btn min-h-[42px] rounded-xl border border-rule bg-surface-elevated px-3 text-xs font-bold text-ink disabled:opacity-45"
              onclick={() => pastCardFile && downloadCardFile(pastCardFile)}
            >
              {t(store.locale, "downloadCard")}
            </button>
          </div>

          <div class="grid grid-cols-2 gap-2">
            {#if projectedRun.hasSlides}
              <button
                type="button"
                class="tactile-btn min-h-[42px] rounded-xl border border-accent bg-accent/10 px-3 text-xs font-bold text-accent"
                onclick={() => projectedRun && store.openPastRunReel(projectedRun)}
              >
                ▶ {t(store.locale, "playStoryReel")} ({projectedRun.slides.length})
              </button>
            {/if}
            <button
              type="button"
              class="tactile-btn min-h-[42px] rounded-xl border border-rule bg-surface-elevated px-3 text-xs font-bold text-ink"
              onclick={() => projectedRun && replaySeed(projectedRun.seed)}
            >
              ↻ {t(store.locale, "memorialReplaySeed")}
            </button>
          </div>

          <!-- Story Timeline -->
          {#if projectedRun.hasSlides}
            <div class="flex flex-col gap-2">
              <h4 class="text-xs font-extrabold uppercase text-secondary">
                {t(store.locale, "memorialStoryHeading")}
              </h4>
              {#each projectedRun.slides as entry (entry.id)}
                <article class="flex flex-col gap-1 rounded-xl border border-rule bg-surface-elevated p-3 text-xs">
                  <div class="flex items-center justify-between gap-2 text-ink-muted">
                    <span class="font-bold text-accent">
                      {t(store.locale, "phaseLabel")} {entry.phase}
                    </span>
                    {#if entry.age !== undefined}
                      <span>{t(store.locale, "ageLabel")} {entry.age}</span>
                    {/if}
                  </div>
                  <h5 class="font-bold text-ink">{entry.title}</h5>
                  {#if entry.choiceLabel}
                    <p class="font-semibold text-secondary">
                      ↳ {t(store.locale, "chosePrefix")}: “{entry.choiceLabel}”
                    </p>
                  {/if}
                  {#if entry.summary}
                    <p class="whitespace-pre-line text-ink-muted">{entry.summary}</p>
                  {/if}
                </article>
              {/each}
            </div>
          {:else}
            <p class="rounded-xl border border-dashed border-rule p-3 text-xs text-ink-muted">
              {t(store.locale, "memorialNoStoryYet")}
            </p>
          {/if}
        </div>
      {:else}
        {#each [
          { key: "endings", title: t(store.locale, "compendiumEndings"), data: compendium.endings },
          { key: "archetypes", title: t(store.locale, "compendiumArchetypes"), data: compendium.archetypes },
          { key: "milestones", title: t(store.locale, "compendiumMilestones"), data: compendium.milestones },
        ] as section (section.key)}
          {#if section.data.totalCount > 0}
            <div class="flex flex-col gap-1.5">
              <div class="flex items-center justify-between text-xs font-extrabold text-ink">
                <span>{section.title}</span>
                <span class="text-ink-muted">{section.data.unlockedCount}/{section.data.totalCount}</span>
              </div>
              <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {#each section.data.entries as entry, idx (`${section.key}-${idx}`)}
                  <div
                    class="rounded-xl border px-3 py-2 text-xs {entry.unlocked ? 'border-rule bg-surface-elevated text-ink' : 'border-rule/60 bg-surface-sunk/60 text-ink-muted'}"
                    aria-label={entry.masked ? t(store.locale, "compendiumLockedSecret") : entry.title}
                  >
                    <div class="font-bold">
                      {entry.masked ? t(store.locale, "compendiumLockedSecret") : entry.title}
                    </div>
                    {#if !entry.unlocked && !entry.masked && entry.hint}
                      <p class="mt-0.5 text-[11px] text-ink-muted">{entry.hint}</p>
                    {/if}
                  </div>
                {/each}
              </div>
            </div>
          {/if}
        {/each}

        {#if compendium.memorialLog.length > 0}
          <div class="flex flex-col gap-2">
            <h3 class="text-xs font-extrabold uppercase text-secondary">
              {t(store.locale, "pastRuns")}
            </h3>
            {#each compendium.memorialLog as run (`${run.seed}-${run.endedAt}`)}
              <button
                type="button"
                class="tactile-btn flex w-full items-center justify-between gap-2 rounded-xl border border-rule bg-surface-elevated px-3 py-2.5 text-left text-xs hover:border-accent"
                onclick={() => (selectedRun = run)}
              >
                <div class="min-w-0 flex-1">
                  <div class="truncate font-bold text-ink">{run.endingTitle}</div>
                  <div class="truncate text-[11px] text-ink-muted">
                    {run.persona?.displayName ? `${run.persona.displayName} · ` : ""}#{run.seed}
                  </div>
                </div>
                <span class="rounded-full bg-accent/15 px-2.5 py-0.5 text-[10px] font-bold text-accent">
                  {store.hasArchivedSlides(run) ? t(store.locale, "memorialReadStory") : "›"}
                </span>
              </button>
            {/each}
          </div>
        {/if}
      {/if}
    </div>
  </div>
</div>
