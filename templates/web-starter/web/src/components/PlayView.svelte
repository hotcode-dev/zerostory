<script lang="ts">
import type { SessionView } from "@zerostory/engine";
import { t } from "../i18n/index.ts";
import type { FocusSpeed } from "../lib/focus-scheduler.ts";
import type { GameStore } from "../lib/game-store.svelte.ts";

interface Props {
  store: GameStore;
  view: SessionView;
}

let { store, view }: Props = $props();

let drawerTab = $state<"none" | "cast" | "items">("none");

const sceneUrl = $derived(view.currentStorylet?.bgUrl || view.idleBgUrl || "");
const scenePixelated = $derived(
  view.currentStorylet?.bgAsset?.kind === "image"
    ? Boolean(view.currentStorylet.bgAsset.pixelated)
    : view.idleBgAsset?.kind === "image"
      ? Boolean(view.idleBgAsset.pixelated)
      : false,
);
const charPack = $derived(store.getCharacterPack());
const visibleStats = $derived(
  view.stats.filter((s) => s.displayMode === "bar" || s.displayMode === "value"),
);
const badgeStats = $derived(view.stats.filter((s) => s.displayMode === "badge"));
const hasCast = $derived(Boolean(view.cast && view.cast.length > 0));
const hasItemsOrShop = $derived(view.inventoryItems.length > 0 || view.shopItems.length > 0);
const speeds: FocusSpeed[] = ["pause", "7s", "2s"];

function statBarPct(value: number, min: number, max: number): number {
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
}
</script>

<div class="mx-auto flex min-h-[100dvh] w-full max-w-lg flex-col bg-surface shadow-sm">
  <!-- Top HUD -->
  <header class="safe-pt sticky top-0 z-20 flex flex-col gap-2 border-b border-rule bg-surface/95 px-4 pb-3 backdrop-blur-sm">
    <div class="flex items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2">
        <button
          type="button"
          class="tactile-btn min-h-[34px] rounded-lg border border-rule bg-surface-elevated px-2.5 text-xs font-bold text-ink"
          onclick={() => store.goHome()}
        >
          ← {t(view.locale, "home")}
        </button>
        <span class="truncate text-xs font-bold text-ink-muted">
          {t(view.locale, "phaseLabel")} {view.phase}/{view.maxPhase}
          {#if view.age !== undefined}
            · {t(view.locale, "ageLabel")} {view.age}
          {/if}
        </span>
        {#if view.dailyDate}
          <span
            data-daily-badge="true"
            class="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold text-secondary-contrast"
          >
            {t(view.locale, "dailyBadge")}
          </span>
        {/if}
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        {#if view.availableLocales.length > 1}
          {#each view.availableLocales as lang (lang)}
            {#if lang !== view.locale}
              <button
                type="button"
                data-locale={lang}
                class="min-h-[34px] rounded-lg border border-rule bg-surface-elevated px-2.5 text-xs font-bold uppercase text-ink"
                onclick={() => void store.switchLocale(lang)}
              >
                {lang}
              </button>
            {/if}
          {/each}
        {/if}

        {#if view.hasAudioAssets}
          <button
            type="button"
            class="min-h-[34px] rounded-lg border border-rule bg-surface-elevated px-2.5 text-xs font-bold text-ink"
            aria-pressed={store.muted}
            onclick={() => store.toggleMute()}
          >
            {store.muted ? t(view.locale, "unmute") : t(view.locale, "mute")}
          </button>
        {/if}

        <button
          type="button"
          class="min-h-[34px] rounded-lg border border-rule bg-surface-elevated px-2.5 text-xs font-bold text-ink"
          onclick={() => store.openCompendium()}
        >
          {t(view.locale, "compendium")}
        </button>
      </div>
    </div>

    <!-- Persona & Badge Strip -->
    {#if view.persona || badgeStats.length > 0}
      <div class="flex flex-wrap items-center gap-1.5 text-xs">
        {#if view.persona}
          <span class="rounded-full bg-surface-sunk px-2.5 py-0.5 font-semibold text-ink">
            {view.persona.displayName} · {view.persona.job}
          </span>
        {/if}
        {#each badgeStats as badge (badge.id)}
          <span class="rounded-full bg-accent/15 px-2.5 py-0.5 font-bold text-accent">
            {badge.label}
          </span>
        {/each}
      </div>
    {/if}

    <!-- Stats Row -->
    {#if visibleStats.length > 0}
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {#each visibleStats as stat (stat.id)}
          <div class="rounded-lg border border-rule bg-surface-elevated px-2.5 py-1.5">
            <div class="flex items-center justify-between gap-1 text-[11px]">
              <span class="truncate font-semibold text-ink-muted">{stat.label}</span>
              <span class="font-mono font-bold text-ink tabular-nums">
                {stat.displayMode === "bar" && stat.max !== undefined
                  ? `${stat.value}/${stat.max}`
                  : stat.value}
              </span>
            </div>
            {#if stat.displayMode === "bar" && stat.max !== undefined && stat.max > stat.min}
              <div class="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-surface-sunk">
                <div
                  class="h-full rounded-full bg-accent transition-all"
                  style="width: {statBarPct(stat.value, stat.min, stat.max)}%"
                ></div>
              </div>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </header>

  <!-- Main Stage & Story -->
  <main class="flex flex-1 flex-col gap-4 p-4">
    <!-- 1:1 Scene Stage with Optional Character Rig -->
    {#if sceneUrl}
      <div class="relative aspect-square w-full overflow-hidden rounded-2xl border border-rule bg-surface-sunk">
        <img
          src={sceneUrl}
          alt={view.currentStorylet?.title ?? view.worldTitle}
          class="h-full w-full object-cover"
          style={scenePixelated ? "image-rendering: pixelated;" : undefined}
        />

        {#if view.characterLayers && view.characterLayers.length > 0}
          <div
            class="absolute bottom-3 right-3 h-20 w-20 overflow-hidden rounded-xl border border-rule bg-surface/90 shadow-md"
          >
            {#each view.characterLayers as layer (`${layer.slotId}-${layer.partId}`)}
              {#if charPack?.schemaVersion === 2}
                <img
                  src={store.resolveRigUrl(layer.path, layer.sha256)}
                  alt=""
                  class="pointer-events-none absolute"
                  style="left: {(layer.x / charPack.canvas.width) * 100}%; top: {(layer.y / charPack.canvas.height) * 100}%; z-index: {layer.z}; {layer.pixelated ? 'image-rendering: pixelated;' : ''}"
                />
              {:else}
                <img
                  src={store.resolveRigUrl(layer.path, layer.sha256)}
                  alt=""
                  class="pointer-events-none absolute inset-0 h-full w-full object-contain"
                  style={layer.pixelated ? "image-rendering: pixelated;" : undefined}
                />
              {/if}
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    {#if store.errorMessage}
      <p class="rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs font-semibold text-danger">
        {store.errorMessage}
      </p>
    {/if}

    {#if view.lastOutcomeText}
      <p class="rounded-xl border border-rule bg-surface-sunk/70 px-3.5 py-2.5 text-sm text-ink-muted">
        {view.lastOutcomeText}
      </p>
    {/if}

    <!-- Active Storylet -->
    {#if view.currentStorylet}
      <section class="flex flex-col gap-3 rounded-2xl border border-rule bg-surface-elevated p-4">
        <h2 class="text-lg font-extrabold leading-snug text-ink">
          {view.currentStorylet.title}
        </h2>
        <p class="whitespace-pre-line text-sm leading-relaxed text-ink">
          {view.currentStorylet.body}
        </p>

        <div class="mt-1 flex flex-col gap-2">
          {#each view.currentStorylet.actions as action (action.id)}
            <button
              type="button"
              data-action-id={action.id}
              disabled={store.busy}
              class="tactile-btn flex min-h-[46px] w-full flex-col items-start justify-center gap-0.5 rounded-xl border border-rule bg-surface px-4 py-2.5 text-left hover:border-accent disabled:opacity-50"
              onclick={() => void store.handleChoice(action.id)}
            >
              <span class="text-sm font-bold text-ink">{action.label}</span>
              {#if action.description}
                <span class="text-xs text-ink-muted">{action.description}</span>
              {/if}
            </button>
          {/each}

          {#if view.currentStorylet.lockedActions && view.currentStorylet.lockedActions.length > 0}
            {#each view.currentStorylet.lockedActions as locked (locked.id)}
              <div
                class="flex min-h-[44px] flex-col gap-0.5 rounded-xl border border-dashed border-rule bg-surface-sunk/50 px-4 py-2 text-xs text-ink-muted opacity-75"
              >
                <span class="font-bold">{locked.label}</span>
                <span>
                  {t(view.locale, "lockedPrefix")}:
                  {locked.missingStats.map((m) => `${m.label} ${m.required}`).join(", ")}
                </span>
              </div>
            {/each}
          {/if}
        </div>
      </section>
    {:else if view.focusModes}
      <!-- Optional Focus Loop Controls -->
      <section class="flex flex-col gap-3 rounded-2xl border border-rule bg-surface-elevated p-4">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-extrabold text-ink">{t(view.locale, "focusHeading")}</h2>
          <div class="flex items-center gap-1">
            {#each speeds as sp (sp)}
              <button
                type="button"
                class="min-h-[32px] rounded-lg px-2.5 text-xs font-bold {store.focusSpeed === sp ? 'bg-accent text-accent-contrast' : 'border border-rule bg-surface text-ink-muted'}"
                onclick={() => store.setFocusSpeed(sp)}
              >
                {sp === "pause"
                  ? t(view.locale, "focusSpeedPause")
                  : sp === "7s"
                    ? t(view.locale, "focusSpeed7s")
                    : t(view.locale, "focusSpeed2s")}
              </button>
            {/each}
            <button
              type="button"
              disabled={store.busy}
              class="tactile-btn min-h-[32px] rounded-lg bg-secondary px-3 text-xs font-bold text-secondary-contrast disabled:opacity-50"
              onclick={() => void store.handleFocusTick()}
            >
              {t(view.locale, "stepFocus")}
            </button>
          </div>
        </div>

        <div class="flex flex-wrap gap-2">
          {#each view.focusModes as mode (mode.id)}
            <button
              type="button"
              disabled={!mode.available}
              class="tactile-btn min-h-[38px] rounded-xl border px-3 text-xs font-bold {mode.active ? 'border-accent bg-accent text-accent-contrast' : 'border-rule bg-surface text-ink'} disabled:opacity-40"
              onclick={() => store.selectFocusMode(mode.id)}
            >
              {mode.label}
            </button>
          {/each}
        </div>

        {#if view.journal.length > 0}
          <ul class="space-y-1.5 border-t border-rule pt-2 text-xs text-ink-muted">
            {#each view.journal.slice(-4).reverse() as entry (`${entry.focusTicks}-${entry.focusId}`)}
              <li>
                <span class="font-bold text-ink">{entry.focusLabel}:</span>
                {entry.text}
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}

    <!-- Optional Cast / Inventory Drawer Toggles -->
    {#if hasCast || hasItemsOrShop}
      <div class="flex gap-2">
        {#if hasCast}
          <button
            type="button"
            class="tactile-btn min-h-[40px] flex-1 rounded-xl border text-xs font-bold {drawerTab === 'cast' ? 'border-accent bg-accent text-accent-contrast' : 'border-rule bg-surface-elevated text-ink'}"
            onclick={() => (drawerTab = drawerTab === "cast" ? "none" : "cast")}
          >
            {t(view.locale, "castHeading")} ({view.cast?.length ?? 0})
          </button>
        {/if}
        {#if hasItemsOrShop}
          <button
            type="button"
            class="tactile-btn min-h-[40px] flex-1 rounded-xl border text-xs font-bold {drawerTab === 'items' ? 'border-accent bg-accent text-accent-contrast' : 'border-rule bg-surface-elevated text-ink'}"
            onclick={() => (drawerTab = drawerTab === "items" ? "none" : "items")}
          >
            {t(view.locale, "inventoryHeading")} ({view.inventoryItems.length})
          </button>
        {/if}
      </div>

      {#if drawerTab === "cast" && view.cast}
        <section class="flex flex-col gap-2 rounded-2xl border border-rule bg-surface-elevated p-3.5">
          {#each view.cast as npc (npc.id)}
            <div class="flex flex-col gap-1.5 rounded-xl border border-rule bg-surface p-3 text-xs">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold text-ink">{npc.name} · {npc.role}</span>
                <span class="font-mono font-bold text-accent">{npc.affinity}/100</span>
              </div>
              <div class="flex flex-wrap gap-1.5">
                {#each npc.actions as act (act.id)}
                  <button
                    type="button"
                    disabled={!act.available || store.busy}
                    class="tactile-btn min-h-[34px] rounded-lg border border-rule bg-surface-elevated px-2.5 text-xs font-bold text-ink disabled:opacity-40"
                    onclick={() =>
                      void store.handleOffStorylet({
                        kind: "cast_action",
                        npcId: npc.id,
                        actionId: act.id,
                      })}
                  >
                    {act.label}
                  </button>
                {/each}
              </div>
            </div>
          {/each}
        </section>
      {:else if drawerTab === "items"}
        <section class="flex flex-col gap-3 rounded-2xl border border-rule bg-surface-elevated p-3.5 text-xs">
          {#if view.inventoryItems.length > 0}
            <div class="space-y-1.5">
              <h3 class="font-extrabold text-ink">{t(view.locale, "inventoryHeading")}</h3>
              {#each view.inventoryItems as item (item.id)}
                <div class="flex items-center justify-between gap-2 rounded-xl border border-rule bg-surface px-3 py-2">
                  <span class="font-bold text-ink">{item.label} ×{item.qty}</span>
                  {#if item.kind === "consumable"}
                    <button
                      type="button"
                      disabled={!item.canUse || store.busy}
                      class="tactile-btn min-h-[32px] rounded-lg bg-accent px-3 font-bold text-accent-contrast disabled:opacity-40"
                      onclick={() =>
                        void store.handleOffStorylet({ kind: "use_item", itemId: item.id })}
                    >
                      {t(view.locale, "use")}
                    </button>
                  {/if}
                </div>
              {/each}
            </div>
          {/if}

          {#if view.shopItems.length > 0}
            <div class="space-y-1.5">
              <h3 class="font-extrabold text-ink">{t(view.locale, "shopHeading")}</h3>
              {#each view.shopItems as item (item.id)}
                <div class="flex items-center justify-between gap-2 rounded-xl border border-rule bg-surface px-3 py-2">
                  <span class="font-bold text-ink">
                    {item.label} ({item.priceAmount} {item.priceLabel})
                  </span>
                  <button
                    type="button"
                    disabled={!item.canBuy || store.busy}
                    class="tactile-btn min-h-[32px] rounded-lg bg-accent px-3 font-bold text-accent-contrast disabled:opacity-40"
                    onclick={() =>
                      void store.handleOffStorylet({ kind: "buy_item", itemId: item.id })}
                  >
                    {t(view.locale, "buy")}
                  </button>
                </div>
              {/each}
            </div>
          {/if}
        </section>
      {/if}
    {/if}
  </main>
</div>
