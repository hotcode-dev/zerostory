<script lang="ts">
import Icon from "$lib/components/Icon.svelte";
import { resolveCharacterRig } from "@zerostory/engine";
import type {
  AnyCharacterAssetManifest,
  GameState,
  GlobalCharacterConfig,
  NpcRecord,
  NpcStatus,
  Predicate,
  WorldSourceConfig,
} from "@zerostory/schema";

const {
  world,
  pack,
  packs = {},
  packBaseUrl,
  cacheBust = "",
  activeProfileId,
}: {
  world: WorldSourceConfig;
  pack?: AnyCharacterAssetManifest | null;
  packs?: Record<string, AnyCharacterAssetManifest>;
  packBaseUrl: string;
  cacheBust?: string | number;
  activeProfileId?: string;
} = $props();

const allPacks = $derived.by(() => {
  const map: Record<string, AnyCharacterAssetManifest> = {};
  if (pack) map.mc = pack;
  for (const [id, p] of Object.entries(packs)) {
    map[id] = p;
  }
  return map;
});

const profileIds = $derived(Object.keys(allPacks));
let selectedProfileId = $state("mc");

$effect(() => {
  if (activeProfileId && profileIds.includes(activeProfileId)) {
    selectedProfileId = activeProfileId;
    failedPaths = {};
  }
});

$effect(() => {
  if (profileIds.length > 0 && !profileIds.includes(selectedProfileId)) {
    selectedProfileId = profileIds[0] ?? "mc";
  }
});

const activePack = $derived(allPacks[selectedProfileId] ?? pack ?? null);
const activeProfileConfig = $derived(
  selectedProfileId === "mc" ? world.character : world.characterProfiles?.[selectedProfileId],
);

let seed = $state(1);
let phase = $state(1);
let npcPreviewMode = $state(false);
let npcAffinity = $state(70);
let npcStatus = $state<NpcStatus>("alive");
let npcAgeOffset = $state(0);
let stats = $state<Record<string, number>>({});
let axes = $state<Record<string, number>>({});
let activeFlags = $state<Record<string, boolean>>({});
let customFlags = $state<string[]>([]);
let newFlag = $state("");
let activeItems = $state<Record<string, boolean>>({});
let showGrid = $state(false);
let failedPaths = $state<Record<string, boolean>>({});

const isNpcContext = $derived(selectedProfileId !== "mc" || npcPreviewMode);

function initFromWorld(w: WorldSourceConfig): void {
  const nextStats: Record<string, number> = {};
  for (const s of w.stats) nextStats[s.id] = s.initial;
  stats = nextStats;

  const nextAxes: Record<string, number> = {};
  for (const a of w.axes) nextAxes[a.id] = a.initial;
  axes = nextAxes;

  phase = 1;
  npcAffinity = 70;
  npcStatus = "alive";
  npcAgeOffset = 0;
  activeFlags = {};
  activeItems = {};
  failedPaths = {};
}

let initializedSlug = "";
$effect(() => {
  if (world.slug !== initializedSlug) {
    initializedSlug = world.slug;
    initFromWorld(world);
  }
});

function collectPredicateTokens(pred: Predicate, flags: Set<string>, items: Set<string>): void {
  if (pred.op === "has_flag") {
    flags.add(pred.flag);
  } else if (pred.op === "has_item") {
    items.add(pred.item);
  } else if (pred.op === "and" || pred.op === "or") {
    for (const child of pred.predicates) collectPredicateTokens(child, flags, items);
  } else if (pred.op === "not") {
    collectPredicateTokens(pred.predicate, flags, items);
  }
}

const discoveredTokens = $derived.by(() => {
  const flags = new Set<string>();
  const items = new Set<string>();
  for (const rule of activeProfileConfig?.rules ?? []) {
    collectPredicateTokens(rule.condition, flags, items);
  }
  for (const rule of activeProfileConfig?.moodRules ?? []) {
    collectPredicateTokens(rule.condition, flags, items);
  }
  return { flags: [...flags].sort(), items: [...items].sort() };
});

const allFlags = $derived.by(() => {
  const merged = new Set<string>([...discoveredTokens.flags, ...customFlags]);
  return [...merged].sort();
});

const allItems = $derived.by(() => {
  const map = new Map<string, string>();
  for (const item of world.items ?? []) map.set(item.id, item.label);
  for (const id of discoveredTokens.items) {
    if (!map.has(id)) map.set(id, id);
  }
  return [...map.entries()].map(([id, label]) => ({ id, label }));
});

const canvasSize = $derived(
  activePack?.schemaVersion === 2 ? activePack.canvas : { width: 168, height: 168 },
);

const globalCharConfig = $derived<GlobalCharacterConfig>({
  defaultMood: activeProfileConfig?.defaultMood ?? "neutral",
  moodRules: activeProfileConfig?.moodRules ?? [],
  ...(activeProfileConfig?.ageStages ? { ageStages: activeProfileConfig.ageStages } : {}),
  ...(activeProfileConfig?.rules ? { rules: activeProfileConfig.rules } : {}),
});

const simNpc = $derived<NpcRecord>({
  id: "npc_preview",
  templateId: selectedProfileId,
  category: selectedProfileId === "mc" ? "friend" : "pet",
  nameIndex: 0,
  traitIndices: [],
  status: npcStatus,
  affinity: npcAffinity,
  joinedPhase: 1,
});

const simState = $derived.by<GameState>(() => {
  const statValues: Record<string, number> = {};
  for (const s of world.stats) {
    statValues[s.id] = stats[s.id] ?? s.initial;
  }
  const axisValues: Record<string, number> = {};
  for (const a of world.axes) {
    axisValues[a.id] = axes[a.id] ?? a.initial;
  }
  const flags = Object.entries(activeFlags)
    .filter(([, on]) => on)
    .map(([k]) => k);
  const inventory: Record<string, number> = {};
  for (const [k, on] of Object.entries(activeItems)) {
    if (on) inventory[k] = 1;
  }

  return {
    schemaVersion: 5,
    worldHash: "studio-rig-preview",
    phase,
    tick: 0,
    turn: Math.max(1, (phase - 1) * world.ticksPerPhase + 1),
    stats: statValues,
    axes: axisValues,
    inventory,
    flags,
    visitedStorylets: {},
    milestones: [],
    loadedChunkIds: [world.chunks[0]?.id ?? "chunk_1"],
    seed,
    rngState: seed,
    ...(isNpcContext ? { cast: { npc_preview: simNpc }, activeNpcId: "npc_preview" } : {}),
  };
});

const layers = $derived(
  activePack
    ? resolveCharacterRig(
        simState,
        globalCharConfig,
        activePack,
        isNpcContext ? { npc: simNpc, template: { initialAgeOffset: npcAgeOffset } } : undefined,
      )
    : [],
);

function layerUrl(relPath: string): string {
  const cleanBase = packBaseUrl.replace(/\/+$/, "");
  const cleanRel = relPath.replace(/^\/+/, "");
  const suffix = cacheBust ? `?v=${encodeURIComponent(String(cacheBust))}` : "";
  return `${cleanBase}/${cleanRel}${suffix}`;
}

function toggleFlag(flag: string): void {
  activeFlags = { ...activeFlags, [flag]: !activeFlags[flag] };
}

function addCustomFlag(): void {
  const trimmed = newFlag.trim();
  if (!trimmed) return;
  if (!customFlags.includes(trimmed) && !discoveredTokens.flags.includes(trimmed)) {
    customFlags = [...customFlags, trimmed];
  }
  activeFlags = { ...activeFlags, [trimmed]: true };
  newFlag = "";
}

function toggleItem(itemId: string): void {
  activeItems = { ...activeItems, [itemId]: !activeItems[itemId] };
}

function randomizeSeed(): void {
  seed = Math.floor(Math.random() * 9999) + 1;
}

function fileStem(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 1] ?? path;
}
</script>

<section class="panel rig-card" aria-label="Interactive character rig preview">
  <div class="panel-header">
    <div class="rig-title-group">
      <h2>Character Rig Preview</h2>
      <span class="badge mono tabular">
        {#if activePack?.schemaVersion === 2}
          v2 · {canvasSize.width}×{canvasSize.height}
        {:else}
          v1 flat
        {/if}
      </span>
    </div>
    <div class="rig-header-actions">
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        class:active-toggle={showGrid}
        onclick={() => (showGrid = !showGrid)}
      >
        Grid
      </button>
      <button type="button" class="btn btn-ghost btn-sm" onclick={() => initFromWorld(world)}>
        <Icon name="refresh" size={13} />
        <span>Reset</span>
      </button>
    </div>
  </div>

  <div class="rig-body">
    {#if profileIds.length > 1}
      <div class="profile-switcher" role="tablist" aria-label="Character profile">
        {#each profileIds as pid (pid)}
          <button
            type="button"
            role="tab"
            class="toggle-chip mono"
            class:on={selectedProfileId === pid}
            aria-selected={selectedProfileId === pid}
            onclick={() => {
              selectedProfileId = pid;
              failedPaths = {};
            }}
          >
            {pid === "mc" ? "MC" : pid}
          </button>
        {/each}
      </div>
    {/if}

    <!-- Visual Stage + Seed -->
    <div class="stage-column">
      <div
        class="rig-stage"
        class:show-grid={showGrid}
        style="aspect-ratio: {canvasSize.width} / {canvasSize.height};"
      >
        {#if layers.length === 0}
          <span class="empty-stage mono">No active layers</span>
        {:else}
          {#each layers as layer (`${layer.slotId}:${layer.partId}:${layer.path}`)}
            {#if !failedPaths[layer.path]}
              <img
                class="rig-layer"
                class:pixelated={layer.pixelated}
                src={layerUrl(layer.path)}
                alt="{layer.slotId}: {layer.partId}"
                style="z-index: {layer.z}; transform: translate({(layer.x / canvasSize.width) * 100}%, {(layer.y / canvasSize.height) * 100}%);"
                onerror={() => {
                  failedPaths = { ...failedPaths, [layer.path]: true };
                }}
              />
            {/if}
          {/each}
        {/if}
      </div>

      <div class="seed-bar">
        <span class="control-label">Seed</span>
        <div class="seed-controls">
          <button
            type="button"
            class="btn btn-sm"
            aria-label="Previous seed"
            onclick={() => (seed = Math.max(0, seed - 1))}
          >
            −
          </button>
          <input
            class="input input-seed mono tabular"
            type="number"
            min="0"
            step="1"
            aria-label="Character seed"
            bind:value={seed}
          />
          <button
            type="button"
            class="btn btn-sm"
            aria-label="Next seed"
            onclick={() => (seed = seed + 1)}
          >
            +
          </button>
          <button
            type="button"
            class="btn btn-sm"
            title="Randomize seed"
            onclick={randomizeSeed}
          >
            Rnd
          </button>
        </div>
      </div>

      <!-- Active Layers Inspector -->
      <div class="layer-inspector">
        <div class="inspector-head">
          <span class="control-label">Resolved Layers</span>
          <span class="badge mono tabular">{layers.length}</span>
        </div>
        {#if layers.length === 0}
          <p class="empty-note">No layers matched current state.</p>
        {:else}
          <ul class="layer-list">
            {#each layers as layer (`${layer.slotId}:${layer.partId}:${layer.path}`)}
              <li class="layer-row mono">
                <span class="layer-z tabular">z{layer.z}</span>
                <span class="layer-slot">{layer.slotId}</span>
                <span class="layer-part" title={layer.path}>{fileStem(layer.path)}</span>
                {#if layer.x !== 0 || layer.y !== 0}
                  <span class="layer-offset tabular" title="anchorFrom offset">
                    {layer.x >= 0 ? `+${layer.x}` : layer.x},{layer.y >= 0 ? `+${layer.y}` : layer.y}
                  </span>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>

    <!-- State Controls -->
    <div class="controls-column">
      <!-- Phase -->
      <div class="control-group">
        <div class="slider-row">
          <label class="slider-label" for="rig-phase">Phase</label>
          <input
            id="rig-phase"
            type="range"
            min="1"
            max={Math.max(1, world.maxPhase)}
            step="1"
            bind:value={phase}
          />
          <span class="slider-val mono tabular">{phase} / {world.maxPhase}</span>
        </div>
      </div>

      <!-- NPC Simulation Controls -->
      {#if selectedProfileId === "mc"}
        <div class="control-group">
          <label class="npc-sim-toggle">
            <input type="checkbox" bind:checked={npcPreviewMode} />
            <span class="control-label">Simulate as Cast NPC</span>
          </label>
        </div>
      {/if}
      {#if isNpcContext}
        <div class="control-group">
          <span class="control-label">NPC Context ($self)</span>
          <div class="slider-row">
            <label class="slider-label" for="rig-npc-aff">Affinity</label>
            <input id="rig-npc-aff" type="range" min="0" max="100" step="1" bind:value={npcAffinity} />
            <span class="slider-val mono tabular">{npcAffinity}</span>
          </div>
          <div class="slider-row">
            <label class="slider-label" for="rig-npc-age">Age Offset</label>
            <input
              id="rig-npc-age"
              class="input input-seed mono tabular"
              type="number"
              min="0"
              max="200"
              step="1"
              bind:value={npcAgeOffset}
            />
            <span class="slider-val mono tabular">+{npcAgeOffset}</span>
          </div>
          <div class="chip-grid">
            {#each (["alive", "departed", "deceased"] as const) as st}
              <button
                type="button"
                class="toggle-chip mono"
                class:on={npcStatus === st}
                onclick={() => (npcStatus = st)}
              >
                {st}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Stats -->
      {#if world.stats.length > 0}
        <div class="control-group">
          <span class="control-label">Stats</span>
          {#each world.stats as s (s.id)}
            <div class="slider-row">
              <label class="slider-label" for="rig-stat-{s.id}" title={s.id}>{s.label}</label>
              {#if s.max !== undefined}
                <input
                  id="rig-stat-{s.id}"
                  type="range"
                  min={s.min}
                  max={s.max}
                  step="1"
                  value={stats[s.id] ?? s.initial}
                  oninput={(e) => {
                    stats = { ...stats, [s.id]: Number((e.currentTarget as HTMLInputElement).value) };
                  }}
                />
              {:else}
                <input
                  id="rig-stat-{s.id}"
                  class="input input-seed mono tabular"
                  type="number"
                  min={s.min}
                  step="1"
                  value={stats[s.id] ?? s.initial}
                  oninput={(e) => {
                    const num = Number((e.currentTarget as HTMLInputElement).value);
                    if (Number.isFinite(num)) {
                      stats = { ...stats, [s.id]: Math.max(s.min, num) };
                    }
                  }}
                />
              {/if}
              <span class="slider-val mono tabular">{stats[s.id] ?? s.initial}</span>
            </div>
          {/each}
        </div>
      {/if}

      <!-- Axes -->
      {#if world.axes.length > 0}
        <div class="control-group">
          <span class="control-label">Axes</span>
          {#each world.axes as a (a.id)}
            <div class="slider-row">
              <label class="slider-label" for="rig-axis-{a.id}" title={a.id}>{a.label}</label>
              <input
                id="rig-axis-{a.id}"
                type="range"
                min={a.min}
                max={a.max}
                step="1"
                value={axes[a.id] ?? a.initial}
                oninput={(e) => {
                  axes = { ...axes, [a.id]: Number((e.currentTarget as HTMLInputElement).value) };
                }}
              />
              <span class="slider-val mono tabular">{axes[a.id] ?? a.initial}</span>
            </div>
          {/each}
        </div>
      {/if}

      <!-- Flags -->
      <div class="control-group">
        <span class="control-label">Flags</span>
        <div class="chip-grid">
          {#each allFlags as flag (flag)}
            <button
              type="button"
              class="toggle-chip mono"
              class:on={Boolean(activeFlags[flag])}
              onclick={() => toggleFlag(flag)}
            >
              {flag}
            </button>
          {/each}
        </div>
        <div class="inline-flag-add">
          <input
            class="input input-flag mono"
            type="text"
            placeholder="Add flag..."
            bind:value={newFlag}
            onkeydown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustomFlag();
              }
            }}
          />
          <button type="button" class="btn btn-sm" onclick={addCustomFlag}>
            <Icon name="plus" size={12} />
          </button>
        </div>
      </div>

      <!-- Items -->
      {#if allItems.length > 0}
        <div class="control-group">
          <span class="control-label">Items</span>
          <div class="chip-grid">
            {#each allItems as item (item.id)}
              <button
                type="button"
                class="toggle-chip"
                class:on={Boolean(activeItems[item.id])}
                title={item.id}
                onclick={() => toggleItem(item.id)}
              >
                {item.label}
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  </div>
</section>

<style>
  .rig-card {
    width: 100%;
  }
  .rig-title-group,
  .rig-header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .active-toggle {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: rgba(194, 82, 40, 0.25);
  }
  .rig-body {
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .profile-switcher {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .npc-sim-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }
  .stage-column {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .rig-stage {
    position: relative;
    width: 100%;
    max-width: 220px;
    margin: 0 auto;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-default);
    background: #0b132b;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .rig-stage.show-grid {
    background-image:
      linear-gradient(to right, rgba(255, 255, 255, 0.08) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255, 255, 255, 0.08) 1px, transparent 1px);
    background-size: 16px 16px;
  }
  .rig-layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
  .rig-layer.pixelated {
    image-rendering: pixelated;
  }
  .empty-stage {
    font-size: 11.5px;
    color: var(--rail-muted);
  }
  .seed-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .seed-controls {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .input-seed {
    width: 68px;
    padding: 4px 6px;
    font-size: 12px;
    text-align: center;
  }
  .controls-column {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--border-subtle);
  }
  .control-group {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .control-label {
    font-size: 11.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--ink-muted);
  }
  .slider-row {
    display: grid;
    grid-template-columns: minmax(68px, 1fr) minmax(80px, 1.3fr) 44px;
    align-items: center;
    gap: 8px;
  }
  .slider-label {
    font-size: 12px;
    color: var(--ink-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .slider-row input[type="range"] {
    width: 100%;
    accent-color: var(--accent);
    cursor: pointer;
  }
  .slider-val {
    font-size: 11.5px;
    color: var(--ink-primary);
    text-align: right;
  }
  .chip-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .toggle-chip {
    padding: 3px 8px;
    border-radius: 99px;
    border: 1px solid var(--border-default);
    background: var(--bg-input);
    color: var(--ink-secondary);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
  }
  .toggle-chip:hover {
    border-color: var(--border-strong);
  }
  .toggle-chip.on {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }
  .inline-flag-add {
    display: flex;
    gap: 6px;
    margin-top: 2px;
  }
  .input-flag {
    padding: 4px 8px;
    font-size: 12px;
  }
  .layer-inspector {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--border-subtle);
  }
  .inspector-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .layer-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .layer-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11px;
    padding: 3px 6px;
    border-radius: var(--radius-sm);
    background: var(--bg-recessed);
    color: var(--ink-secondary);
  }
  .layer-z {
    color: var(--ink-muted);
    min-width: 24px;
  }
  .layer-slot {
    font-weight: 600;
    color: var(--ink-primary);
  }
  .layer-part {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .layer-offset {
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10.5px;
    font-weight: 600;
  }
  .empty-note {
    margin: 0;
    font-size: 12px;
    color: var(--ink-muted);
  }
</style>
