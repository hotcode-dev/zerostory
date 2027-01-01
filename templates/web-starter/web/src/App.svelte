<script lang="ts">
import { onMount } from "svelte";
import CompendiumModal from "./components/CompendiumModal.svelte";
import EndingView from "./components/EndingView.svelte";
import PlayView from "./components/PlayView.svelte";
import SeedConfirmModal from "./components/SeedConfirmModal.svelte";
import StoryReelOverlay from "./components/StoryReelOverlay.svelte";
import TitleScreen from "./components/TitleScreen.svelte";
import { t } from "./i18n/index.ts";
import { createGameStore } from "./lib/game-store.svelte.ts";

const store = createGameStore();

onMount(() => {
  void store.init();
});

const activeCompendium = $derived(store.view?.compendium ?? store.titleCompendium);
</script>

<div
  class="min-h-[100dvh] w-full bg-bg text-ink"
  data-screen={store.screen}
  data-locale={store.locale}
  data-seed={store.view?.state.seed ?? ""}
  data-daily-date={store.view?.dailyDate ?? ""}
>
  {#if store.screen === "loading"}
    <div class="flex min-h-[100dvh] items-center justify-center p-6 text-sm font-semibold text-ink-muted">
      {t(store.locale, "loading")}
    </div>
  {:else if store.screen === "error"}
    <div class="flex min-h-[100dvh] flex-col items-center justify-center gap-3 p-6 text-center">
      <p class="max-w-sm text-sm font-semibold text-ink">{t(store.locale, "loadFailed")}</p>
      <button
        type="button"
        class="tactile-btn min-h-[44px] rounded-xl bg-accent px-5 text-sm font-bold text-accent-contrast"
        onclick={() => window.location.reload()}
      >
        {t(store.locale, "retry")}
      </button>
    </div>
  {:else if store.screen === "title"}
    <TitleScreen {store} />
  {:else if store.view}
    {#if store.view.isGameOver && store.view.ending}
      <EndingView {store} view={store.view} />
    {:else}
      <PlayView {store} view={store.view} />
    {/if}
  {/if}

  {#if store.compendiumOpen && activeCompendium}
    <CompendiumModal {store} compendium={activeCompendium} />
  {/if}

  {#if store.storyReelOpen && store.activeReelSlides.length > 0}
    <StoryReelOverlay {store} />
  {/if}

  {#if store.seedPrompt}
    <SeedConfirmModal prompt={store.seedPrompt} locale={store.locale} />
  {/if}
</div>
