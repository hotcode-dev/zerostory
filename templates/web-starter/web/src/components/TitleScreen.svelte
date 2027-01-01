<script lang="ts">
import { SITE_CONFIG } from "../config/site.ts";
import { t } from "../i18n/index.ts";
import type { GameStore } from "../lib/game-store.svelte.ts";

interface Props {
  store: GameStore;
}

let { store }: Props = $props();
</script>

<main class="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col justify-between p-6">
  <header class="flex items-center justify-between gap-2">
    <span class="rounded-full border border-rule bg-surface px-3 py-1 text-xs font-bold text-ink-muted">
      {SITE_CONFIG.slug}
    </span>

    {#if store.availableLocales.length > 1}
      <div class="flex items-center gap-1 rounded-full border border-rule bg-surface p-0.5">
        {#each store.availableLocales as lang (lang)}
          <button
            type="button"
            data-locale={lang}
            aria-pressed={store.locale === lang}
            class="min-h-[32px] rounded-full px-3 text-xs font-bold uppercase {store.locale === lang ? 'bg-accent text-accent-contrast' : 'text-ink-muted hover:text-ink'}"
            onclick={() => void store.switchLocale(lang)}
          >
            {lang}
          </button>
        {/each}
      </div>
    {/if}
  </header>

  <section class="my-auto flex flex-col gap-6 py-10 text-center">
    <div class="space-y-2">
      <h1 class="text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
        {store.worldTitle}
      </h1>
      <p class="text-sm text-ink-muted">{SITE_CONFIG.description}</p>
    </div>

    <div class="flex flex-col gap-2.5">
      {#if store.hasActiveSave}
        <button
          type="button"
          data-action="continue-run"
          class="tactile-btn min-h-[48px] w-full rounded-xl bg-accent px-5 text-sm font-bold text-accent-contrast shadow-sm"
          onclick={() => void store.continueSavedRun()}
        >
          {t(store.locale, "continueRun")}
        </button>
      {/if}

      <button
        type="button"
        data-action="start-new-run"
        class="tactile-btn min-h-[48px] w-full rounded-xl px-5 text-sm font-bold {store.hasActiveSave ? 'border border-rule bg-surface-elevated text-ink hover:border-accent' : 'bg-accent text-accent-contrast shadow-sm'}"
        onclick={() => void store.startNewRun()}
      >
        {t(store.locale, "startNewRun")}
      </button>

      <button
        type="button"
        data-action="start-daily"
        class="tactile-btn flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-rule bg-surface-elevated px-5 text-sm font-bold text-ink hover:border-accent"
        onclick={() => void store.startDaily()}
      >
        <span>{store.dailyDone ? t(store.locale, "dailyCompleted") : t(store.locale, "dailyChallenge")}</span>
        {#if store.dailyDone}
          <span class="rounded-full bg-accent/15 px-2 py-0.5 text-[11px] font-bold text-accent">✓</span>
        {/if}
      </button>

      <button
        type="button"
        data-action="open-compendium"
        class="tactile-btn flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-rule bg-surface px-5 text-sm font-bold text-ink-muted hover:border-accent hover:text-ink"
        onclick={() => store.openCompendium()}
      >
        <span>{t(store.locale, "compendium")}</span>
        {#if store.titleCompendium}
          <span class="rounded-full bg-surface-sunk px-2 py-0.5 text-[11px] font-bold text-ink">
            {store.titleCompendium.endings.unlockedCount}/{store.titleCompendium.endings.totalCount}
          </span>
        {/if}
      </button>
    </div>
  </section>

  <footer class="text-center text-xs text-ink-muted">
    ZeroStory
  </footer>
</main>
