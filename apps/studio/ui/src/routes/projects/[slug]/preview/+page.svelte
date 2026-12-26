<script lang="ts">
import { page } from "$app/state";
import { type PreviewUrlResponse, studioApi } from "$lib/api";
import CharacterRigPreview from "$lib/components/CharacterRigPreview.svelte";
import DiagnosticsPanel from "$lib/components/DiagnosticsPanel.svelte";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import { evaluatePredicate, hexContrastRatio, resolveThemeTokens } from "@zerostory/engine";
import type {
  AnyCharacterAssetManifest,
  GameState,
  HarnessDiagnostic,
  WorldManifest,
  WorldSourceConfig,
} from "@zerostory/schema";

const slug = $derived(page.params.slug ?? "");
const project = $derived(workspace.findProject(slug));

type ViewportId = "mobile" | "compact" | "desktop";
type InspectorTab = "rig" | "focus" | "scenes" | "world";

const VIEWPORTS: Record<
  ViewportId,
  { label: string; width: number; height: number; ratio: string }
> = {
  mobile: { label: "Mobile", width: 390, height: 844, ratio: "9:16" },
  compact: { label: "Compact", width: 360, height: 640, ratio: "9:16" },
  desktop: { label: "Desktop", width: 960, height: 640, ratio: "3:2" },
};

let viewport = $state<ViewportId>("mobile");
let scaleMode = $state<"fit" | "100">("fit");
let inspectorOpen = $state(true);
let activeTab = $state<InspectorTab>("world");
let lightboxScene = $state<{
  tag: string;
  src: string;
  format: string;
  width: number;
  height: number;
  pixelated: boolean;
} | null>(null);

let lang = $state("en");
let reloadKey = $state(0);
let iframeLoaded = $state(false);
let stageViewportEl = $state<HTMLDivElement | null>(null);
let stageWidth = $state(0);
let stageHeight = $state(0);

let urls = $state<PreviewUrlResponse | null>(null);
let manifest = $state<WorldManifest | null>(null);
let world = $state<WorldSourceConfig | null>(null);
let characterPack = $state<AnyCharacterAssetManifest | null>(null);
let characterPacks = $state<Record<string, AnyCharacterAssetManifest>>({});
let building = $state(false);
let errorMsg = $state("");
let diagnostics = $state<HarnessDiagnostic[]>([]);

const currentViewport = $derived(VIEWPORTS[viewport]);
const isDesktop = $derived(viewport === "desktop");
const iframeSrc = $derived(
  urls ? `${urls.previewUrl}?lang=${encodeURIComponent(lang)}&r=${reloadKey}` : "",
);
const sceneEntries = $derived(
  manifest ? Object.entries(manifest.assets).filter(([, a]) => a.kind === "image") : [],
);
const availableLocales = $derived(manifest?.locales ?? ["en"]);
const hasRig = $derived(
  Boolean((characterPack || Object.keys(characterPacks).length > 0) && world && urls),
);
const hasFocusLoop = $derived(Boolean(world?.focusLoop && world.focusLoop.modes.length > 0));
const unboundedStats = $derived((world?.stats ?? []).filter((s) => s.max === undefined));

// Interactive Focus Loop Sandbox State (Studio Inspector)
let simStats = $state<Record<string, number>>({});
let simAxes = $state<Record<string, number>>({});
let simPhase = $state(1);
let simTick = $state(0);
let simStepCount = $state(0);
let simFocusId = $state("");
let simLog = $state<Array<{ tick: number; mode: string; text: string; deltas: string[] }>>([]);
let initializedSimSlug = "";

function resetFocusSim(): void {
  if (!world) return;
  const nextStats: Record<string, number> = {};
  for (const s of world.stats) nextStats[s.id] = s.initial;
  const nextAxes: Record<string, number> = {};
  for (const a of world.axes) nextAxes[a.id] = a.initial;
  simStats = nextStats;
  simAxes = nextAxes;
  simPhase = 1;
  simTick = 0;
  simStepCount = 0;
  simFocusId = world.focusLoop?.defaultFocusId ?? world.focusLoop?.modes[0]?.id ?? "";
  simLog = [];
}

$effect(() => {
  if (world && slug && (initializedSimSlug !== slug || Object.keys(simStats).length === 0)) {
    initializedSimSlug = slug;
    resetFocusSim();
  }
});

const mockSimState = $derived.by(
  (): GameState => ({
    schemaVersion: 5,
    worldHash: manifest?.worldHash ?? "preview",
    seed: 42,
    phase: simPhase,
    tick: simTick,
    turn: simStepCount,
    stats: simStats,
    axes: simAxes,
    inventory: {},
    flags: [],
    milestones: [],
    visitedStorylets: {},
    loadedChunkIds: [],
    rngState: 42,
  }),
);

const activeSimTheme = $derived.by(() => {
  if (!world) return resolveThemeTokens();
  for (const rule of world.themeRules ?? []) {
    if (evaluatePredicate(rule.condition, mockSimState)) {
      return resolveThemeTokens(rule.theme);
    }
  }
  return resolveThemeTokens(world.theme);
});

const simThemeInkRatio = $derived(hexContrastRatio(activeSimTheme.ink, activeSimTheme.surface));

const availableSimFocusModes = $derived.by(() => {
  const modes = world?.focusLoop?.modes ?? [];
  return modes.map((m) => ({
    mode: m,
    available: !m.condition || evaluatePredicate(m.condition, mockSimState),
  }));
});

function stepFocusSim(): void {
  if (!world?.focusLoop) return;
  const entry =
    availableSimFocusModes.find((e) => e.mode.id === simFocusId && e.available) ??
    availableSimFocusModes.find((e) => e.available);
  if (!entry) return;
  const { mode } = entry;
  simFocusId = mode.id;
  const nextStats = { ...simStats };
  const nextAxes = { ...simAxes };
  const deltas: string[] = [];
  for (const eff of mode.effects) {
    if (eff.op === "stat_delta") {
      const def = world.stats.find((s) => s.id === eff.stat);
      const cur = nextStats[eff.stat] ?? def?.initial ?? 0;
      let val = cur + eff.delta;
      if (def) {
        val = Math.max(def.min, def.max !== undefined ? Math.min(def.max, val) : val);
      }
      nextStats[eff.stat] = val;
      deltas.push(`${def?.label ?? eff.stat} ${eff.delta > 0 ? `+${eff.delta}` : eff.delta}`);
    } else if (eff.op === "axis_delta") {
      const def = world.axes.find((a) => a.id === eff.axis);
      const cur = nextAxes[eff.axis] ?? def?.initial ?? 0;
      const val = def ? Math.max(def.min, Math.min(def.max, cur + eff.delta)) : cur + eff.delta;
      nextAxes[eff.axis] = val;
      deltas.push(`${def?.label ?? eff.axis} ${eff.delta > 0 ? `+${eff.delta}` : eff.delta}`);
    }
  }
  const tpp = Math.max(1, world.ticksPerPhase);
  const totalTick = simTick + mode.timeCost;
  simPhase = Math.min(world.maxPhase, simPhase + Math.floor(totalTick / tpp));
  simTick = totalTick % tpp;
  simStepCount += 1;
  simStats = nextStats;
  simAxes = nextAxes;
  const logLine =
    mode.logTexts.length > 0
      ? (mode.logTexts[(simStepCount - 1) % mode.logTexts.length] ?? mode.label)
      : mode.label;
  simLog = [{ tick: simStepCount, mode: mode.label, text: logLine, deltas }, ...simLog].slice(0, 8);
}

// Compute frame chrome dimensions so Fit mode keeps the full device visible
const framePadX = $derived(isDesktop ? 4 : 24);
const framePadY = $derived(isDesktop ? 38 : 54);
const computedScale = $derived.by(() => {
  if (scaleMode === "100" || stageWidth === 0 || stageHeight === 0) return 1;
  const availW = Math.max(240, stageWidth - 48);
  const availH = Math.max(280, stageHeight - 64);
  const totalW = currentViewport.width + framePadX;
  const totalH = currentViewport.height + framePadY;
  const scale = Math.min(1, availW / totalW, availH / totalH);
  return Math.max(0.4, Math.round(scale * 1000) / 1000);
});

const scaledBoxW = $derived(Math.round((currentViewport.width + framePadX) * computedScale));
const scaledBoxH = $derived(Math.round((currentViewport.height + framePadY) * computedScale));

$effect(() => {
  // Reset loading shimmer whenever iframe URL changes
  void iframeSrc;
  iframeLoaded = false;
});

$effect(() => {
  const el = stageViewportEl;
  if (!el) return;
  const ro = new ResizeObserver((entries) => {
    const rect = entries[0]?.contentRect;
    if (!rect) return;
    stageWidth = rect.width;
    stageHeight = rect.height;
  });
  ro.observe(el);
  return () => ro.disconnect();
});

$effect(() => {
  // Keep active inspector tab valid as data loads
  if (activeTab === "rig" && !hasRig) {
    activeTab = hasFocusLoop ? "focus" : sceneEntries.length > 0 ? "scenes" : "world";
  } else if (activeTab === "focus" && !hasFocusLoop) {
    activeTab = hasRig ? "rig" : sceneEntries.length > 0 ? "scenes" : "world";
  } else if (activeTab === "scenes" && sceneEntries.length === 0) {
    activeTab = hasRig ? "rig" : hasFocusLoop ? "focus" : "world";
  }
});

let pickedInitialTab = "";
$effect(() => {
  if (!slug || pickedInitialTab === slug) return;
  if (!manifest && !world) return;
  pickedInitialTab = slug;
  if (hasRig) activeTab = "rig";
  else if (sceneEntries.length > 0) activeTab = "scenes";
  else activeTab = "world";
});

async function loadMeta(): Promise<void> {
  if (!slug) return;
  try {
    const [u, worldRes] = await Promise.all([
      studioApi.getPreviewUrls(slug),
      studioApi.getWorld(slug).catch(() => null),
    ]);
    urls = u;
    world = worldRes?.world ?? null;
    if (worldRes?.diagnostics) {
      diagnostics = worldRes.diagnostics;
    }

    const res = await fetch(u.manifestUrl);
    if (res.ok) {
      const m = (await res.json()) as WorldManifest;
      manifest = m;
      if (!m.locales.includes(lang)) lang = m.defaultLocale;

      if (m.characterPack?.path) {
        const packRes = await fetch(
          `${u.previewUrl}__pack__/${m.characterPack.path}?v=${encodeURIComponent(m.worldHash)}`,
        );
        characterPack = packRes.ok ? ((await packRes.json()) as AnyCharacterAssetManifest) : null;
      } else {
        characterPack = null;
      }

      const loadedPacks: Record<string, AnyCharacterAssetManifest> = {};
      if (m.characterPacks) {
        await Promise.all(
          Object.entries(m.characterPacks).map(async ([profileId, ref]) => {
            try {
              const packRes = await fetch(
                `${u.previewUrl}__pack__/${ref.path}?v=${encodeURIComponent(m.worldHash)}`,
              );
              if (packRes.ok) {
                loadedPacks[profileId] = (await packRes.json()) as AnyCharacterAssetManifest;
              }
            } catch {
              // ignore individual pack load errors
            }
          }),
        );
      }
      characterPacks = loadedPacks;
    } else {
      manifest = null;
      characterPack = null;
      characterPacks = {};
    }
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  }
}

async function handleBuild(): Promise<void> {
  building = true;
  errorMsg = "";
  try {
    const res = await studioApi.build(slug, false);
    diagnostics = res.diagnostics;
    await workspace.refreshProjects();
    if (!res.ok) {
      errorMsg = `Build failed validation (${res.summary.errorCount} err, ${res.summary.warningCount} warn).`;
      return;
    }
    reloadKey++;
    await loadMeta();
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    building = false;
  }
}

$effect(() => {
  void slug;
  void reloadKey;
  void loadMeta();
});
</script>

<WorldMeridian
  {slug}
  activeStage="preview"
  subtitle="Cookie-free localhost preview host, device stage &amp; compiled asset inspector"
>
  {#snippet actions()}
    <button
      type="button"
      class="btn"
      class:btn-primary={Boolean(project?.stale || !manifest)}
      disabled={building}
      onclick={handleBuild}
    >
      {building ? "Building..." : project?.stale ? "Rebuild Pack" : "Build Pack"}
    </button>

    <a
      class="btn"
      class:btn-primary={Boolean(manifest && !project?.stale)}
      href="/api/projects/{slug}/export?target=pack"
      download="{slug}-pack.zip"
    >
      <Icon name="download" size={14} />
      <span>Export Pack</span>
    </a>

    {#if manifest || project?.hasDist}
      <button
        type="button"
        class="btn"
        class:inspector-active={inspectorOpen}
        aria-pressed={inspectorOpen}
        onclick={() => (inspectorOpen = !inspectorOpen)}
      >
        <Icon name="panel-right" size={14} />
        <span>Inspector</span>
      </button>
    {/if}
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if errorMsg}
    <div class="banner banner-danger top-alert" role="alert"><span>{errorMsg}</span></div>
  {/if}
  {#if diagnostics.length > 0}
    <div class="top-alert">
      <DiagnosticsPanel {diagnostics} />
    </div>
  {/if}

  {#if !manifest && !project?.hasDist}
    <section class="panel empty-panel">
      <Icon name="phone" size={30} />
      <h2>No built pack yet</h2>
      <p>
        Build <code class="mono">{slug}</code> to preview <code class="mono">dist/</code> on the cookie-free preview host.
      </p>
      <button type="button" class="btn btn-primary" disabled={building} onclick={handleBuild}>
        {building ? "Building..." : "Build Pack"}
      </button>
      <code class="mono cli-cmd">zerostory validate "{project?.dir ?? slug}" --json</code>
    </section>
  {:else}
    {#if manifest && manifest.schemaVersion < 5}
      <div class="banner banner-warning top-alert" role="status">
        <span>This bundle uses schema v{manifest.schemaVersion}. Rebuild to upgrade to schema v5.</span>
        <button type="button" class="btn btn-sm" onclick={handleBuild}>Rebuild</button>
      </div>
    {/if}

    <div class="workbench" class:inspector-open={inspectorOpen}>
      <!-- Main Device Stage -->
      <section class="panel stage-panel" aria-label="Interactive game preview">
        <div class="stage-bar">
          <div class="stage-bar-group">
            <div class="segmented" role="group" aria-label="Viewport preset">
              <button
                type="button"
                class:active={viewport === "mobile"}
                onclick={() => (viewport = "mobile")}
              >
                <Icon name="phone" size={13} />
                <span>390×844</span>
              </button>
              <button
                type="button"
                class:active={viewport === "compact"}
                onclick={() => (viewport = "compact")}
              >
                <span>360×640</span>
              </button>
              <button
                type="button"
                class:active={viewport === "desktop"}
                onclick={() => (viewport = "desktop")}
              >
                <Icon name="monitor" size={13} />
                <span>Desktop</span>
              </button>
            </div>

            {#if availableLocales.length > 0}
              <div class="segmented" role="group" aria-label="Preview language">
                {#each availableLocales as loc}
                  <button
                    type="button"
                    class:active={lang === loc}
                    onclick={() => (lang = loc)}
                  >
                    {loc.toUpperCase()}
                  </button>
                {/each}
              </div>
            {/if}
          </div>

          <div class="stage-bar-group">
            <div class="segmented" role="group" aria-label="Preview zoom">
              <button
                type="button"
                class:active={scaleMode === "fit"}
                onclick={() => (scaleMode = "fit")}
              >
                Fit
              </button>
              <button
                type="button"
                class:active={scaleMode === "100"}
                onclick={() => (scaleMode = "100")}
              >
                100%
              </button>
            </div>

            <button
              type="button"
              class="btn btn-sm"
              title="Restart game session"
              onclick={() => reloadKey++}
            >
              <Icon name="refresh" size={13} />
              <span>Restart</span>
            </button>

            {#if iframeSrc}
              <a
                class="btn btn-ghost btn-sm"
                href={iframeSrc}
                target="_blank"
                rel="noopener noreferrer"
                title="Open preview in new tab"
              >
                <Icon name="external" size={13} />
                <span>Open</span>
              </a>
            {/if}
          </div>
        </div>

        <div class="stage-viewport" class:allow-scroll={scaleMode === "100"} bind:this={stageViewportEl}>
          <div
            class="device-scale-box"
            style="width: {scaledBoxW}px; height: {scaledBoxH}px;"
          >
            <div
              class="device-chassis"
              class:is-desktop={isDesktop}
              style="transform: scale({computedScale});"
            >
              {#if isDesktop}
                <div class="window-chrome" aria-hidden="true">
                  <div class="window-dots">
                    <span></span><span></span><span></span>
                  </div>
                  <div class="window-url mono">
                    {iframeSrc ? iframeSrc.replace(/^https?:\/\//, "") : "preview"}
                  </div>
                </div>
              {:else}
                <div class="phone-top-bezel" aria-hidden="true">
                  <span class="phone-speaker"></span>
                </div>
              {/if}

              <div
                class="screen-slot"
                style="width: {currentViewport.width}px; height: {currentViewport.height}px;"
              >
                {#if !iframeLoaded}
                  <div class="screen-loading" aria-hidden="true">
                    <div class="skeleton screen-skeleton"></div>
                  </div>
                {/if}
                {#if iframeSrc}
                  <iframe
                    title="ZeroStory Preview ({currentViewport.label})"
                    src={iframeSrc}
                    width={currentViewport.width}
                    height={currentViewport.height}
                    class="preview-frame"
                    onload={() => (iframeLoaded = true)}
                  ></iframe>
                {/if}
              </div>

              {#if !isDesktop}
                <div class="phone-bottom-bezel" aria-hidden="true">
                  <span class="phone-home-bar"></span>
                </div>
              {/if}
            </div>
          </div>

          <div class="stage-caption mono tabular">
            <span>{currentViewport.width}×{currentViewport.height}</span>
            <span aria-hidden="true">·</span>
            <span>{currentViewport.ratio}</span>
            <span aria-hidden="true">·</span>
            <span>{Math.round(computedScale * 100)}%</span>
            <span aria-hidden="true">·</span>
            <span>lang={lang}</span>
          </div>
        </div>
      </section>

      <!-- Tabbed Inspector Sidebar -->
      {#if inspectorOpen}
        <aside class="panel inspector-pane" aria-label="Preview inspector">
          <div class="inspector-tabs" role="tablist" aria-label="Inspector sections">
            {#if hasRig}
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                class:active={activeTab === "rig"}
                aria-selected={activeTab === "rig"}
                onclick={() => (activeTab = "rig")}
              >
                <Icon name="layers" size={13} />
                <span>Rig</span>
              </button>
            {/if}
            {#if hasFocusLoop}
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                class:active={activeTab === "focus"}
                aria-selected={activeTab === "focus"}
                onclick={() => (activeTab = "focus")}
              >
                <Icon name="play" size={13} />
                <span>Focus</span>
              </button>
            {/if}
            {#if sceneEntries.length > 0}
              <button
                type="button"
                role="tab"
                class="inspector-tab"
                class:active={activeTab === "scenes"}
                aria-selected={activeTab === "scenes"}
                onclick={() => (activeTab = "scenes")}
              >
                <Icon name="image" size={13} />
                <span>Scenes</span>
                <span class="tab-count tabular">{sceneEntries.length}</span>
              </button>
            {/if}
            <button
              type="button"
              role="tab"
              class="inspector-tab"
              class:active={activeTab === "world"}
              aria-selected={activeTab === "world"}
              onclick={() => (activeTab = "world")}
            >
              <Icon name="recipe" size={13} />
              <span>World</span>
            </button>
          </div>

          <div class="inspector-scroll">
            {#if activeTab === "rig" && hasRig && world && urls}
              <div class="rig-embed">
                <CharacterRigPreview
                  {world}
                  pack={characterPack}
                  packs={characterPacks}
                  packBaseUrl="{urls.previewUrl}__pack__"
                  cacheBust={manifest?.worldHash ?? reloadKey}
                />
              </div>
            {:else if activeTab === "focus" && hasFocusLoop && world?.focusLoop}
              <div class="inspector-section focus-sandbox">
                <div class="inspector-section-head">
                  <span class="meta-heading">Focus Loop Stepper</span>
                  <div class="focus-sandbox-actions">
                    <button type="button" class="btn btn-primary btn-sm" onclick={stepFocusSim}>
                      Step Tick
                    </button>
                    <button type="button" class="btn btn-ghost btn-sm" onclick={resetFocusSim}>
                      Reset
                    </button>
                  </div>
                </div>

                <div
                  class="focus-theme-banner"
                  style="background: {activeSimTheme.surface}; color: {activeSimTheme.ink}; border-color: {activeSimTheme.rule};"
                >
                  <span class="mono">
                    {activeSimTheme.isDark ? "Dark" : "Light"} · P{simPhase}·T{simTick}
                  </span>
                  <span class="mono tabular">
                    Ink {simThemeInkRatio.toFixed(2)}:1 {simThemeInkRatio >= 4.5 ? "AA" : "Warn"}
                  </span>
                </div>

                <div class="meta-group">
                  <span class="meta-heading">Mock Stats (Adjust Era / Thresholds)</span>
                  <div class="sim-stat-grid">
                    {#each world.stats as st}
                      <label class="sim-stat-field">
                        <span class="sim-stat-label">{st.label}</span>
                        <input
                          class="input input-num mono tabular"
                          type="number"
                          min={st.min}
                          max={st.max}
                          value={simStats[st.id] ?? st.initial}
                          oninput={(e) => {
                            const raw = (e.currentTarget as HTMLInputElement).value.trim();
                            if (raw === "") return;
                            const next = Number(raw);
                            if (Number.isFinite(next)) simStats = { ...simStats, [st.id]: next };
                          }}
                        />
                      </label>
                    {/each}
                  </div>
                </div>

                <div class="meta-group">
                  <span class="meta-heading">Focus Modes ({availableSimFocusModes.filter((m) => m.available).length}/{availableSimFocusModes.length} active)</span>
                  <div class="sim-modes-list">
                    {#each availableSimFocusModes as item}
                      <button
                        type="button"
                        class="sim-mode-btn"
                        class:active={simFocusId === item.mode.id}
                        disabled={!item.available}
                        onclick={() => (simFocusId = item.mode.id)}
                      >
                        <span>{item.mode.label}</span>
                        <span class="mono">{item.available ? `${Math.round((item.mode.interruptChance ?? world.focusLoop.defaultInterruptChance) * 100)}%` : "Locked"}</span>
                      </button>
                    {/each}
                  </div>
                </div>

                {#if simLog.length > 0}
                  <div class="meta-group">
                    <span class="meta-heading">Simulated Journal</span>
                    <ul class="sim-log-list">
                      {#each simLog as entry}
                        <li class="sim-log-item">
                          <div class="sim-log-head">
                            <strong>{entry.mode}</strong>
                            <span class="mono tabular">#{entry.tick}</span>
                          </div>
                          <p>{entry.text}</p>
                          {#if entry.deltas.length > 0}
                            <div class="chip-wrap">
                              {#each entry.deltas as d}
                                <span class="badge mono">{d}</span>
                              {/each}
                            </div>
                          {/if}
                        </li>
                      {/each}
                    </ul>
                  </div>
                {/if}
              </div>
            {:else if activeTab === "scenes"}
              <div class="inspector-section">
                <div class="inspector-section-head">
                  <span class="meta-heading">Compiled Scene Assets</span>
                  <span class="badge mono tabular">{sceneEntries.length}</span>
                </div>
                <div class="scene-grid">
                  {#each sceneEntries as [bgTag, asset]}
                    {#if asset.kind === "image" && urls}
                      {@const src = `${urls.previewUrl}__pack__/${asset.path}?v=${manifest?.worldHash ?? reloadKey}`}
                      <figure class="scene-card">
                        <button
                          type="button"
                          class="scene-thumb-btn"
                          style="aspect-ratio: {asset.width} / {asset.height};"
                          aria-label="Inspect scene {bgTag}"
                          onclick={() =>
                            (lightboxScene = {
                              tag: bgTag,
                              src,
                              format: asset.format.toUpperCase(),
                              width: asset.width,
                              height: asset.height,
                              pixelated: Boolean(asset.pixelated),
                            })}
                        >
                          <img
                            class="scene-thumb"
                            class:pixelated={Boolean(asset.pixelated)}
                            {src}
                            alt={bgTag}
                            loading="lazy"
                          />
                        </button>
                        <figcaption class="scene-meta mono tabular">
                          <span class="scene-tag" title={bgTag}>{bgTag}</span>
                          <span>{asset.format.toUpperCase()} · {asset.width}×{asset.height}</span>
                        </figcaption>
                      </figure>
                    {/if}
                  {/each}
                </div>
              </div>
            {:else}
              <div class="inspector-section">
                {#if manifest}
                  <div class="meta-group">
                    <span class="meta-heading">Built Bundle</span>
                    <dl class="meta-kv">
                      <div>
                        <dt>Schema</dt>
                        <dd class="mono tabular">v{manifest.schemaVersion}</dd>
                      </div>
                      <div>
                        <dt>Hash</dt>
                        <dd class="mono" title={manifest.worldHash}>{manifest.worldHash.slice(0, 12)}</dd>
                      </div>
                      <div>
                        <dt>Locales</dt>
                        <dd class="mono">{manifest.locales.join(", ")}</dd>
                      </div>
                      <div>
                        <dt>Chunks</dt>
                        <dd class="mono tabular">{Object.keys(manifest.chunks).length}</dd>
                      </div>
                    </dl>
                  </div>
                {/if}

                {#if world}
                  <div class="meta-group">
                    <div class="inspector-section-head">
                      <span class="meta-heading">Pacing &amp; Stats</span>
                      <a class="btn btn-ghost btn-sm" href="/projects/{slug}/recipe">Edit Config</a>
                    </div>
                    <div class="chip-wrap">
                      <span class="badge mono">{world.chunkStrategy}</span>
                      <span class="badge tabular">{world.ticksPerPhase} ticks/phase</span>
                      <span class="badge tabular">{world.maxPhase} phases</span>
                    </div>
                    {#if world.stats.length > 0}
                      <ul class="summary-list">
                        {#each world.stats as st}
                          <li class="summary-row">
                            <span class="summary-name">{st.label}</span>
                            <span class="badge mono tabular">
                              {st.initial} ({st.min}–{st.max ?? "∞"})
                            </span>
                            {#if st.description}
                              <span class="summary-desc">{st.description}</span>
                            {/if}
                          </li>
                        {/each}
                      </ul>
                    {/if}
                  </div>

                  {#if unboundedStats.length > 0}
                    <div class="meta-group">
                      <span class="meta-heading">Currency / Unbounded</span>
                      <div class="chip-wrap">
                        {#each unboundedStats as st}
                          <span class="badge mono">{st.label} · init {st.initial} · ∞</span>
                        {/each}
                      </div>
                    </div>
                  {/if}

                  {#if world.items && world.items.length > 0}
                    <div class="meta-group">
                      <div class="inspector-section-head">
                        <span class="meta-heading">Items &amp; Shop</span>
                        <span class="badge mono tabular">
                          {world.items.length} · {world.maxItemActionsPerPhase ?? 4}/phase
                        </span>
                      </div>
                      <ul class="summary-list">
                        {#each world.items as item}
                          <li class="summary-row">
                            <span class="summary-name">{item.label}</span>
                            <span class="badge mono">{item.kind}</span>
                            {#if item.price}
                              <span class="badge mono tabular">{item.price.amount} {item.price.stat}</span>
                            {/if}
                          </li>
                        {/each}
                      </ul>
                    </div>
                  {/if}

                  {#if world.cast}
                    <div class="meta-group">
                      <div class="inspector-section-head">
                        <span class="meta-heading">Cast</span>
                        <span class="badge mono tabular">
                          max {world.cast.maxCastSize} · {world.cast.maxSocialActionsPerPhase}/phase
                        </span>
                      </div>
                      {#if world.cast.templates.length > 0}
                        <ul class="summary-list">
                          {#each world.cast.templates as tpl}
                            <li class="summary-row">
                              <span class="summary-name">{tpl.role}</span>
                              <span class="badge mono">{tpl.category}</span>
                              <span class="badge mono tabular">×{tpl.initialCount}</span>
                            </li>
                          {/each}
                        </ul>
                      {/if}
                      {#if world.cast.actions.length > 0}
                        <div class="chip-wrap">
                          {#each world.cast.actions as act}
                            <span class="badge mono">
                              {act.label}{act.affinityDelta ? ` (${act.affinityDelta > 0 ? `+${act.affinityDelta}` : act.affinityDelta})` : ""}
                            </span>
                          {/each}
                        </div>
                      {/if}
                    </div>
                  {/if}
                {/if}

                <div class="meta-group export-group">
                  <span class="meta-heading">Exports</span>
                  <div class="export-actions">
                    <a
                      class="btn btn-sm"
                      href="/api/projects/{slug}/export?target=pack"
                      download="{slug}-pack.zip"
                    >
                      <Icon name="download" size={13} />
                      <span>Pack .zip</span>
                    </a>
                    <a
                      class="btn btn-sm"
                      href="/api/projects/{slug}/export?target=web"
                      download="{slug}-web.zip"
                    >
                      <Icon name="download" size={13} />
                      <span>Standalone Web .zip</span>
                    </a>
                  </div>
                </div>
              </div>
            {/if}
          </div>
        </aside>
      {/if}
    </div>
  {/if}
</div>

{#if lightboxScene}
  <div
    class="lightbox-backdrop"
    role="dialog"
    aria-modal="true"
    aria-label="Scene {lightboxScene.tag}"
  >
    <button
      type="button"
      class="lightbox-dismiss"
      aria-label="Close scene preview"
      onclick={() => (lightboxScene = null)}
    ></button>
    <div class="lightbox-card panel">
      <div class="panel-header">
        <div class="lightbox-title">
          <h2 class="mono">{lightboxScene.tag}</h2>
          <span class="badge mono tabular">
            {lightboxScene.format} · {lightboxScene.width}×{lightboxScene.height}
          </span>
        </div>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          aria-label="Close"
          onclick={() => (lightboxScene = null)}
        >
          <Icon name="close" size={15} />
        </button>
      </div>
      <div class="lightbox-stage">
        <img
          src={lightboxScene.src}
          alt={lightboxScene.tag}
          class="lightbox-img"
          class:pixelated={lightboxScene.pixelated}
        />
      </div>
    </div>
  </div>
{/if}

<style>
  .page {
    padding: 16px 24px 28px;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-height: 0;
  }
  .top-alert {
    width: 100%;
  }
  .empty-panel {
    max-width: 560px;
    margin: 36px auto;
    padding: 36px 28px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .cli-cmd {
    font-size: 12px;
    color: var(--ink-muted);
  }
  .inspector-active {
    background: var(--bg-recessed);
    border-color: var(--border-strong);
  }

  /* Split-Pane Workbench */
  .workbench {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px;
    flex: 1;
    min-height: calc(100vh - 196px);
    align-items: stretch;
  }
  .workbench.inspector-open {
    grid-template-columns: minmax(0, 1fr) 364px;
  }

  /* Main Device Stage */
  .stage-panel {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-height: 540px;
  }
  .stage-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 10px 14px;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
  }
  .stage-bar-group {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .stage-viewport {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 20px 24px 18px;
    background-color: var(--bg-recessed);
    background-image: radial-gradient(rgba(24, 38, 46, 0.13) 1px, transparent 1px);
    background-size: 18px 18px;
    overflow: hidden;
    position: relative;
  }
  .stage-viewport.allow-scroll {
    overflow: auto;
    justify-content: flex-start;
  }
  .device-scale-box {
    position: relative;
    flex-shrink: 0;
  }
  .device-chassis {
    position: absolute;
    top: 0;
    left: 0;
    transform-origin: top left;
    background: var(--rail-bg);
    padding: 0 12px;
    border-radius: 36px;
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow:
      0 22px 46px -12px rgba(24, 38, 46, 0.28),
      0 4px 14px rgba(24, 38, 46, 0.12);
    display: flex;
    flex-direction: column;
    align-items: center;
  }
  .device-chassis.is-desktop {
    padding: 0 2px 2px;
    border-radius: 12px;
  }
  .phone-top-bezel {
    height: 28px;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .phone-speaker {
    width: 56px;
    height: 5px;
    border-radius: 99px;
    background: rgba(255, 255, 255, 0.16);
  }
  .phone-bottom-bezel {
    height: 26px;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .phone-home-bar {
    width: 112px;
    height: 4px;
    border-radius: 99px;
    background: rgba(255, 255, 255, 0.22);
  }
  .window-chrome {
    width: 100%;
    height: 36px;
    padding: 0 12px;
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .window-dots {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .window-dots span {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.22);
  }
  .window-url {
    flex: 1;
    max-width: 440px;
    padding: 3px 10px;
    border-radius: 5px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--rail-muted);
    font-size: 11px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .screen-slot {
    position: relative;
    border-radius: 22px;
    overflow: hidden;
    background: #0b132b;
  }
  .device-chassis.is-desktop .screen-slot {
    border-radius: 0 0 10px 10px;
  }
  .screen-loading {
    position: absolute;
    inset: 0;
    z-index: 2;
    background: #0b132b;
    padding: 20px;
    display: flex;
    align-items: flex-end;
  }
  .screen-skeleton {
    width: 100%;
    height: 32%;
    opacity: 0.14;
  }
  .preview-frame {
    display: block;
    border: none;
    background: #0b132b;
  }
  .stage-caption {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 11.5px;
    color: var(--ink-muted);
    padding: 3px 10px;
    border-radius: 99px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  /* Tabbed Inspector Sidebar */
  .inspector-pane {
    display: flex;
    flex-direction: column;
    overflow: hidden;
    max-height: calc(100vh - 196px);
  }
  .inspector-tabs {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 8px 10px;
    background: var(--bg-recessed);
    border-bottom: 1px solid var(--border-subtle);
  }
  .inspector-tab {
    flex: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 6px 8px;
    border: none;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--ink-secondary);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
  }
  .inspector-tab:hover {
    color: var(--ink-primary);
  }
  .inspector-tab.active {
    background: var(--bg-surface);
    color: var(--ink-primary);
    box-shadow: var(--shadow-sm);
  }
  .tab-count {
    font-size: 11px;
    color: var(--ink-muted);
    padding: 0 5px;
    border-radius: 99px;
    background: var(--bg-recessed);
  }
  .inspector-scroll {
    flex: 1;
    overflow-y: auto;
    min-height: 0;
  }
  .rig-embed {
    padding: 12px;
  }
  .rig-embed :global(.rig-card) {
    border: none;
    box-shadow: none;
    background: transparent;
  }
  .rig-embed :global(.rig-card > .panel-header) {
    padding: 0 0 10px;
  }
  .rig-embed :global(.rig-body) {
    padding: 12px 0 0;
  }

  .inspector-section {
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .inspector-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .meta-group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--border-subtle);
  }
  .meta-group:last-child {
    padding-bottom: 0;
    border-bottom: none;
  }
  .meta-heading {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--ink-muted);
  }
  .meta-kv {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin: 0;
  }
  .meta-kv > div {
    padding: 7px 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
  }
  .meta-kv dt {
    font-size: 11px;
    color: var(--ink-muted);
    margin-bottom: 2px;
  }
  .meta-kv dd {
    margin: 0;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .chip-wrap {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .summary-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .summary-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    padding: 4px 8px;
    border-radius: var(--radius-sm);
    background: var(--bg-recessed);
    flex-wrap: wrap;
  }
  .summary-name {
    flex: 1;
    min-width: 80px;
    font-weight: 600;
    color: var(--ink-primary);
  }
  .summary-desc {
    flex: 1 0 100%;
    font-size: 11.5px;
    line-height: 1.4;
    color: var(--ink-muted);
  }
  .export-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Scenes Gallery */
  .scene-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .scene-card {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .scene-thumb-btn {
    width: 100%;
    padding: 0;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    background: #0b132b;
    overflow: hidden;
    cursor: pointer;
    transition: border-color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
  }
  .scene-thumb-btn:hover {
    border-color: var(--accent);
    transform: translateY(-1px);
  }
  .scene-thumb {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .scene-thumb.pixelated,
  .lightbox-img.pixelated {
    image-rendering: pixelated;
  }
  .scene-meta {
    display: flex;
    flex-direction: column;
    gap: 1px;
    font-size: 10.5px;
    color: var(--ink-muted);
  }
  .scene-tag {
    color: var(--ink-primary);
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Lightbox */
  .lightbox-backdrop {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }
  .lightbox-dismiss {
    position: absolute;
    inset: 0;
    background: rgba(15, 24, 30, 0.62);
    border: none;
    cursor: pointer;
  }
  .lightbox-card {
    position: relative;
    z-index: 1;
    max-width: min(760px, 92vw);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .lightbox-title {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .lightbox-stage {
    padding: 16px;
    background: #0b132b;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: auto;
  }
  .lightbox-img {
    max-width: 100%;
    max-height: 70vh;
    display: block;
    border-radius: 6px;
  }

  .focus-sandbox {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .focus-sandbox-actions {
    display: flex;
    gap: 6px;
  }
  .focus-theme-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    font-size: 12px;
    font-weight: 700;
  }
  .sim-stat-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .sim-stat-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .sim-stat-label {
    font-size: 11px;
    color: var(--ink-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sim-modes-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .sim-mode-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-radius: 7px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }
  .sim-mode-btn.active {
    border-color: var(--accent);
    background: var(--bg-recessed);
  }
  .sim-mode-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .sim-log-list {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0;
    margin: 0;
  }
  .sim-log-item {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    border-radius: 7px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    font-size: 12px;
  }
  .sim-log-head {
    display: flex;
    justify-content: space-between;
    gap: 6px;
    font-size: 11px;
    color: var(--ink-muted);
  }

  @media (max-width: 1100px) {
    .workbench,
    .workbench.inspector-open {
      grid-template-columns: 1fr;
      min-height: auto;
    }
    .stage-panel {
      min-height: 580px;
    }
    .inspector-pane {
      max-height: none;
    }
  }
  @media (max-width: 640px) {
    .page {
      padding: 12px;
    }
    .scene-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
