<script lang="ts">
import { page } from "$app/state";
import { studioApi } from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import {
  type AvatarAgeStage,
  type AvatarMood,
  type AvatarStyleId,
  type ChunkStrategy,
  IDENTITY_COUNTRY_CODES,
  type IdentityCountryCode,
  type IdentityWeighting,
  type RecipeStat,
  type WorldRecipe,
  WorldRecipeSchema,
} from "@zerostory/schema";

const slug = $derived(page.params.slug ?? "");
const CHUNK_STRATEGIES: ChunkStrategy[] = ["by_day", "by_chapter", "by_region", "by_phase"];
const AVATAR_STYLES: AvatarStyleId[] = ["open-peeps", "notionists"];
const AVATAR_MOODS: AvatarMood[] = [
  "neutral",
  "happy",
  "stressed",
  "distressed",
  "triumphant",
  "dead",
];
const AVATAR_AGE_STAGES: AvatarAgeStage[] = ["child", "young", "adult", "elder"];
const CMP_OPS = ["lte", "lt", "gte", "gt", "eq"] as const;
const CMP_OP_LABELS: Record<(typeof CMP_OPS)[number], string> = {
  lte: "<=",
  lt: "<",
  gte: ">=",
  gt: ">",
  eq: "=",
};

let mode = $state<"form" | "json">("form");
let loading = $state(true);
let saving = $state(false);
let dirty = $state(false);
let recipe = $state<WorldRecipe | null>(null);
let recipeJson = $state("");
let validationIssues = $state<string[]>([]);
let loadError = $state("");
let status = $state("");
let previewSeed = $state(42);
let previewMood = $state<AvatarMood>("neutral");
let previewAge = $state<AvatarAgeStage>("adult");
let previewDataUri = $state("");
let previewError = $state("");
let activeInfoModal = $state<"avatar" | "identity" | null>(null);

function handleWindowKeydown(e: KeyboardEvent): void {
  if (e.key === "Escape" && activeInfoModal) {
    activeInfoModal = null;
  }
}

type AvatarPreviewModule = {
  renderAvatarSvg: (state: {
    seed: number;
    mood: AvatarMood;
    ageStage: AvatarAgeStage;
  }) => string;
};
const avatarPreviewModules = new Map<AvatarStyleId, AvatarPreviewModule>();

$effect(() => {
  const avatar = recipe?.avatar;
  if (!avatar || avatar.mode !== "vector") {
    previewDataUri = "";
    previewError = "";
    return;
  }
  const styleId = avatar.styleId;
  const seed = previewSeed;
  const mood = previewMood;
  const ageStage = previewAge;
  let cancelled = false;

  const renderWithMod = (mod: AvatarPreviewModule) => {
    if (cancelled) return;
    try {
      const derivedSeed = (seed ^ 0x41564154) >>> 0;
      const svg = mod.renderAvatarSvg({ seed: derivedSeed, mood, ageStage });
      previewDataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      previewError = "";
    } catch (err) {
      previewDataUri = "";
      previewError = err instanceof Error ? err.message : String(err);
    }
  };

  const cached = avatarPreviewModules.get(styleId);
  if (cached) {
    renderWithMod(cached);
  } else {
    const chunkUrl = new URL(`/api/avatars/${styleId}.js`, window.location.origin).href;
    void (import(/* @vite-ignore */ chunkUrl) as Promise<AvatarPreviewModule>)
      .then((mod) => {
        avatarPreviewModules.set(styleId, mod);
        renderWithMod(mod);
      })
      .catch((err) => {
        if (cancelled) return;
        previewDataUri = "";
        previewError =
          err instanceof Error
            ? `Avatar chunk unavailable (${err.message}). Run bun run build:web.`
            : "Avatar chunk unavailable. Run bun run build:web.";
      });
  }

  return () => {
    cancelled = true;
  };
});

function randomizePreviewSeed(): void {
  previewSeed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) & 0x7fffffff || 1;
}

const isValid = $derived(validationIssues.length === 0 && recipe !== null);
const totalTicks = $derived(recipe ? recipe.maxPhase * recipe.ticksPerPhase : 0);

$effect(() => {
  const currentSlug = slug;
  void workspace.recipeVersion;
  if (!currentSlug) return;
  let cancelled = false;
  loading = true;
  loadError = "";
  status = "";
  dirty = false;

  void studioApi
    .getRecipe(currentSlug)
    .then((loaded) => {
      if (cancelled) return;
      recipe = loaded;
      recipeJson = JSON.stringify(loaded, null, 2);
      validateObject(loaded);
    })
    .catch((err) => {
      if (cancelled) return;
      loadError = err instanceof Error ? err.message : String(err);
    })
    .finally(() => {
      if (!cancelled) loading = false;
    });

  return () => {
    cancelled = true;
  };
});

function validateObject(candidate: unknown): WorldRecipe | null {
  const res = WorldRecipeSchema.safeParse(candidate);
  if (!res.success) {
    validationIssues = res.error.issues.map(
      (i) => `${i.path.length > 0 ? i.path.join(".") : "recipe"}: ${i.message}`,
    );
    return null;
  }
  validationIssues = [];
  return res.data;
}

function syncFromForm(): void {
  if (!recipe) return;
  dirty = true;
  status = "";
  recipeJson = JSON.stringify(recipe, null, 2);
  validateObject(recipe);
}

function handleJsonInput(): void {
  dirty = true;
  status = "";
  try {
    const parsed = JSON.parse(recipeJson) as unknown;
    const valid = validateObject(parsed);
    if (valid) {
      recipe = valid;
    }
  } catch (err) {
    validationIssues = [err instanceof Error ? err.message : String(err)];
  }
}

function formatJson(): void {
  try {
    const parsed = JSON.parse(recipeJson);
    recipeJson = JSON.stringify(parsed, null, 2);
    handleJsonInput();
  } catch (err) {
    validationIssues = [err instanceof Error ? err.message : String(err)];
  }
}

function switchMode(next: "form" | "json"): void {
  if (next === mode) return;
  if (next === "json" && recipe) {
    recipeJson = JSON.stringify(recipe, null, 2);
  }
  mode = next;
}

function toggleLocale(loc: string): void {
  if (!recipe) return;
  if (recipe.locales.includes(loc)) {
    if (recipe.locales.length <= 1) return;
    recipe.locales = recipe.locales.filter((l) => l !== loc);
  } else {
    recipe.locales = [...recipe.locales, loc];
  }
  syncFromForm();
}

function addStat(kind: "stats" | "axes"): void {
  if (!recipe) return;
  const nextIndex = recipe[kind].length + 1;
  const item: RecipeStat =
    kind === "stats"
      ? { id: `stat_${nextIndex}`, labelEn: `Stat ${nextIndex}`, initial: 60, min: 0, max: 100 }
      : { id: `axis_${nextIndex}`, labelEn: `Axis ${nextIndex}`, initial: 0, min: -100, max: 100 };
  recipe[kind] = [...recipe[kind], item];
  syncFromForm();
}

function removeStat(kind: "stats" | "axes", index: number): void {
  if (!recipe) return;
  if (kind === "stats" && recipe.stats.length <= 1) return;
  recipe[kind] = recipe[kind].filter((_, i) => i !== index);
  syncFromForm();
}

function statPercent(stat: RecipeStat): number {
  const span = stat.max - stat.min;
  if (span <= 0) return 0;
  return Math.max(0, Math.min(100, ((stat.initial - stat.min) / span) * 100));
}

function addPaletteColor(): void {
  if (!recipe) return;
  recipe.svgPalette = [...recipe.svgPalette, "#2A9D8F"];
  syncFromForm();
}

function removePaletteColor(index: number): void {
  if (!recipe || recipe.svgPalette.length <= 1) return;
  recipe.svgPalette = recipe.svgPalette.filter((_, i) => i !== index);
  syncFromForm();
}

function handlePackPathInput(rawValue: string): void {
  if (!recipe) return;
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    recipe.sceneArt = undefined;
  } else {
    recipe.sceneArt = { packPath: trimmed };
  }
  syncFromForm();
}

function setAvatarMode(nextMode: "disabled" | "vector" | "pack"): void {
  if (!recipe) return;
  if (nextMode === "disabled") {
    recipe.avatar = undefined;
  } else if (nextMode === "vector") {
    const prev = recipe.avatar;
    recipe.avatar = {
      mode: "vector",
      styleId: prev?.mode === "vector" ? prev.styleId : "open-peeps",
      moodRules: prev?.moodRules ?? [],
      ...(prev?.ageStages ? { ageStages: prev.ageStages } : {}),
      defaultMood: prev?.defaultMood ?? "neutral",
    };
  } else {
    const prev = recipe.avatar;
    recipe.avatar = {
      mode: "pack",
      packPath: prev?.mode === "pack" ? prev.packPath : "packs/avatar",
      moodRules: prev?.moodRules ?? [],
      ...(prev?.ageStages ? { ageStages: prev.ageStages } : {}),
      defaultMood: prev?.defaultMood ?? "neutral",
    };
  }
  syncFromForm();
}

function addAvatarMoodRule(): void {
  if (!recipe?.avatar) return;
  const defaultStatId = recipe.stats[0]?.id ?? "health";
  recipe.avatar.moodRules = [
    ...recipe.avatar.moodRules,
    {
      mood: "distressed",
      priority: 10,
      condition: { op: "cmp", target: "stat", id: defaultStatId, cmp: "lte", value: 25 },
    },
  ];
  syncFromForm();
}

function removeAvatarMoodRule(index: number): void {
  if (!recipe?.avatar) return;
  recipe.avatar.moodRules = recipe.avatar.moodRules.filter((_, i) => i !== index);
  syncFromForm();
}

function setMoodRuleTarget(index: number, nextTarget: "stat" | "axis"): void {
  if (!recipe?.avatar) return;
  const rule = recipe.avatar.moodRules[index];
  if (!rule || rule.condition.op !== "cmp") return;
  const cond = rule.condition;
  cond.target = nextTarget;
  const candidates = nextTarget === "stat" ? recipe.stats : recipe.axes;
  const first = candidates[0];
  if (first && !candidates.some((c) => c.id === cond.id)) {
    cond.id = first.id;
  }
  syncFromForm();
}

function addAvatarAgeStage(): void {
  if (!recipe?.avatar) return;
  const current = recipe.avatar.ageStages ?? [];
  const nextMinPhase = current.length === 0 ? 1 : Math.max(...current.map((a) => a.minPhase)) + 1;
  recipe.avatar.ageStages = [...current, { stage: "adult", minPhase: nextMinPhase }];
  syncFromForm();
}

function removeAvatarAgeStage(index: number): void {
  if (!recipe?.avatar?.ageStages) return;
  const next = recipe.avatar.ageStages.filter((_, i) => i !== index);
  recipe.avatar.ageStages = next.length > 0 ? next : undefined;
  syncFromForm();
}

const IDENTITY_CODE_SET = new Set<string>(IDENTITY_COUNTRY_CODES);

function toggleIdentity(enabled: boolean): void {
  if (!recipe) return;
  recipe.identity = enabled ? { weighting: "population", enableProseTokens: false } : undefined;
  syncFromForm();
}

function setIdentityWeighting(weighting: IdentityWeighting): void {
  if (!recipe?.identity) return;
  recipe.identity.weighting = weighting;
  syncFromForm();
}

function setIdentityProseTokens(enabled: boolean): void {
  if (!recipe?.identity) return;
  recipe.identity.enableProseTokens = enabled;
  syncFromForm();
}

function setIdentityCountriesInput(raw: string): void {
  if (!recipe?.identity) return;
  const parsed = raw
    .split(",")
    .map((s) => s.trim().toUpperCase())
    .filter((code): code is IdentityCountryCode => IDENTITY_CODE_SET.has(code));
  const unique = Array.from(new Set(parsed));
  recipe.identity.countries = unique.length > 0 ? unique : undefined;
  syncFromForm();
}

function addExemplar(kind: "enExemplars" | "thExemplars"): void {
  if (!recipe) return;
  recipe[kind] = [...recipe[kind], ""];
  syncFromForm();
}

function removeExemplar(kind: "enExemplars" | "thExemplars", index: number): void {
  if (!recipe) return;
  if (kind === "enExemplars" && recipe.enExemplars.length <= 1) return;
  recipe[kind] = recipe[kind].filter((_, i) => i !== index);
  syncFromForm();
}

async function save(): Promise<void> {
  status = "";
  let candidate: unknown = recipe;
  if (mode === "json") {
    try {
      candidate = JSON.parse(recipeJson);
    } catch (err) {
      validationIssues = [err instanceof Error ? err.message : String(err)];
      return;
    }
  }
  const valid = validateObject(candidate);
  if (!valid) return;

  saving = true;
  try {
    const saved = await studioApi.saveRecipe(slug, valid);
    recipe = saved;
    recipeJson = JSON.stringify(saved, null, 2);
    dirty = false;
    status = "Recipe validated and saved to recipe.json.";
    await workspace.refreshProjects();
  } catch (err) {
    validationIssues = [err instanceof Error ? err.message : String(err)];
  } finally {
    saving = false;
  }
}
</script>

<WorldMeridian {slug} activeStage="recipe" subtitle="worlds/{slug}/recipe.json">
  {#snippet actions()}
    <div class="segmented" role="tablist" aria-label="Editor mode">
      <button
        type="button"
        role="tab"
        aria-selected={mode === "form"}
        class:active={mode === "form"}
        onclick={() => switchMode("form")}
      >
        <Icon name="sliders" size={13} />
        <span>Structured Form</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "json"}
        class:active={mode === "json"}
        onclick={() => switchMode("json")}
      >
        <Icon name="code" size={13} />
        <span>Raw JSON</span>
      </button>
    </div>

    <button
      type="button"
      class="btn btn-primary"
      onclick={save}
      disabled={saving || !isValid || loading}
    >
      <Icon name="check" size={14} />
      <span>{saving ? "Saving..." : dirty ? "Save Changes" : "Save Recipe"}</span>
    </button>
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if loadError}
    <div class="banner banner-danger" role="alert">
      <span>Failed to load recipe: {loadError}</span>
    </div>
  {:else if loading || !recipe}
    <div class="skeleton-grid">
      <div class="skeleton" style="height: 240px;"></div>
      <div class="skeleton" style="height: 240px;"></div>
    </div>
  {:else}
    {#if status}
      <div class="banner banner-success" role="status">
        <span>{status}</span>
        <a class="btn btn-sm" href="/projects/{slug}/run">
          <Icon name="play" size={13} />
          <span>Run Build</span>
        </a>
      </div>
    {/if}

    {#if validationIssues.length > 0}
      <div class="banner banner-danger" role="alert">
        <div>
          <strong>WorldRecipeSchema validation failed ({validationIssues.length})</strong>
          <ul class="issue-list mono">
            {#each validationIssues as issue}
              <li>{issue}</li>
            {/each}
          </ul>
        </div>
      </div>
    {:else}
      <div class="schema-bar">
        <span class="schema-ok">
          <Icon name="check" size={14} />
          <span>WorldRecipeSchema valid</span>
        </span>
        <div class="schema-meta mono tabular">
          <span>{recipe.locales.join(" + ").toUpperCase()}</span>
          <span>·</span>
          <span>{recipe.chunkStrategy}</span>
          <span>·</span>
          <span>{recipe.sceneArt?.packPath ? "local pack.json" : "procedural 2:1"}</span>
          <span>·</span>
          <span>{totalTicks} total ticks</span>
          {#if dirty}
            <span class="badge badge-warning">Unsaved</span>
          {/if}
        </div>
      </div>
    {/if}

    {#if mode === "form"}
      <div class="recipe-grid">
        <div class="col-main">
          <section class="panel">
            <div class="panel-header">
              <h2>World Identity &amp; Premise</h2>
            </div>
            <div class="panel-body stack">
              <div class="two-col">
                <div class="field">
                  <label class="field-label" for="r-title">World Title</label>
                  <input
                    id="r-title"
                    class="input"
                    type="text"
                    bind:value={recipe.title}
                    oninput={syncFromForm}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-strategy">Chunk Strategy</label>
                  <select
                    id="r-strategy"
                    class="select mono"
                    bind:value={recipe.chunkStrategy}
                    onchange={syncFromForm}
                  >
                    {#each CHUNK_STRATEGIES as strat}
                      <option value={strat}>{strat}</option>
                    {/each}
                  </select>
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="r-theme">Theme Prompt</label>
                <textarea
                  id="r-theme"
                  class="textarea"
                  rows="3"
                  bind:value={recipe.themePrompt}
                  oninput={syncFromForm}
                ></textarea>
              </div>

              <div class="field">
                <span class="field-label">Target Locales</span>
                <div class="locale-row">
                  {#each ["en", "th"] as loc}
                    <label class="locale-chip" class:active={recipe.locales.includes(loc)}>
                      <input
                        type="checkbox"
                        checked={recipe.locales.includes(loc)}
                        onchange={() => toggleLocale(loc)}
                      />
                      <span class="mono">{loc.toUpperCase()}</span>
                      <span class="locale-name">{loc === "en" ? "English" : "Thai"}</span>
                    </label>
                  {/each}
                </div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <h2>Pacing &amp; Harness Budgets</h2>
              <span class="budget-pill mono tabular">{totalTicks} ticks total</span>
            </div>
            <div class="panel-body stack">
              <div class="four-col">
                <div class="field">
                  <label class="field-label" for="r-phases">Max Phases</label>
                  <input
                    id="r-phases"
                    class="input mono tabular"
                    type="number"
                    min="1"
                    bind:value={recipe.maxPhase}
                    oninput={syncFromForm}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-ticks">Ticks / Phase</label>
                  <input
                    id="r-ticks"
                    class="input mono tabular"
                    type="number"
                    min="1"
                    bind:value={recipe.ticksPerPhase}
                    oninput={syncFromForm}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-storylets">Target Storylets</label>
                  <input
                    id="r-storylets"
                    class="input mono tabular"
                    type="number"
                    min="1"
                    bind:value={recipe.targetStorylets}
                    oninput={syncFromForm}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-endings">Target Endings</label>
                  <input
                    id="r-endings"
                    class="input mono tabular"
                    type="number"
                    min="1"
                    bind:value={recipe.targetEndings}
                    oninput={syncFromForm}
                  />
                </div>
              </div>

              <div class="four-col">
                <div class="field">
                  <label class="field-label" for="r-archive-policy">Archive Policy</label>
                  <select
                    id="r-archive-policy"
                    class="input"
                    value={recipe.archivePolicy ?? "suspend_branch"}
                    onchange={(e) => {
                      if (!recipe) return;
                      recipe.archivePolicy = (e.currentTarget.value as "suspend_branch" | "block");
                      syncFromForm();
                    }}
                  >
                    <option value="suspend_branch">Suspend branch (lossless)</option>
                    <option value="block">Block export (strict)</option>
                  </select>
                </div>
                <div class="field">
                  <label class="field-label" for="r-archived-phases">Archived Phases</label>
                  <input
                    id="r-archived-phases"
                    class="input mono"
                    placeholder="e.g. 2, 4"
                    value={(recipe.archivedPhases ?? []).join(", ")}
                    onchange={(e) => {
                      if (!recipe) return;
                      const parsed = e.currentTarget.value
                        .split(",")
                        .map((s) => Number.parseInt(s.trim(), 10))
                        .filter((n) => Number.isInteger(n) && n >= 1);
                      recipe.archivedPhases = parsed.length > 0 ? parsed : undefined;
                      syncFromForm();
                    }}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-phase-order">Phase Order (optional)</label>
                  <input
                    id="r-phase-order"
                    class="input mono"
                    placeholder="e.g. 1, 4, 3"
                    value={(recipe.phaseOrder ?? []).join(", ")}
                    onchange={(e) => {
                      if (!recipe) return;
                      const parsed = e.currentTarget.value
                        .split(",")
                        .map((s) => Number.parseInt(s.trim(), 10))
                        .filter((n) => Number.isInteger(n) && n >= 1);
                      recipe.phaseOrder = parsed.length > 0 ? parsed : undefined;
                      syncFromForm();
                    }}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-max-ending-flags">Max Ending Flags</label>
                  <input
                    id="r-max-ending-flags"
                    class="input mono tabular"
                    type="number"
                    min="1"
                    placeholder="auto ({Math.max(2, Math.floor(totalTicks / 4))})"
                    value={recipe.maxEndingTriggerFlags ?? ""}
                    onchange={(e) => {
                      if (!recipe) return;
                      const raw = e.currentTarget.value.trim();
                      const n = Number.parseInt(raw, 10);
                      recipe.maxEndingTriggerFlags =
                        raw.length > 0 && Number.isInteger(n) && n >= 1 ? n : undefined;
                      syncFromForm();
                    }}
                  />
                </div>
              </div>

              <div class="three-col">
                <div class="field">
                  <label class="field-label" for="r-win-min">Win Rate Min (0–1)</label>
                  <input
                    id="r-win-min"
                    class="input mono tabular"
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    bind:value={recipe.winRateBand.min}
                    oninput={syncFromForm}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-win-max">Win Rate Max (0–1)</label>
                  <input
                    id="r-win-max"
                    class="input mono tabular"
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    bind:value={recipe.winRateBand.max}
                    oninput={syncFromForm}
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="r-max-share">Max Ending Share (0–1)</label>
                  <input
                    id="r-max-share"
                    class="input mono tabular"
                    type="number"
                    min="0"
                    max="1"
                    step="0.05"
                    bind:value={recipe.maxEndingShare}
                    oninput={syncFromForm}
                  />
                </div>
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <h2>Survival Stats</h2>
              <button type="button" class="btn btn-sm" onclick={() => addStat("stats")}>
                <Icon name="plus" size={13} />
                <span>Add Stat</span>
              </button>
            </div>
            <div class="panel-body stack">
              {#each recipe.stats as stat, i}
                <div class="stat-editor">
                  <div class="stat-inputs">
                    <input
                      class="input mono"
                      aria-label="Stat ID"
                      placeholder="id"
                      bind:value={stat.id}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input"
                      aria-label="Stat English label"
                      placeholder="Label"
                      bind:value={stat.labelEn}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input mono tabular"
                      type="number"
                      aria-label="Minimum"
                      bind:value={stat.min}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input mono tabular"
                      type="number"
                      aria-label="Initial"
                      bind:value={stat.initial}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input mono tabular"
                      type="number"
                      aria-label="Maximum"
                      bind:value={stat.max}
                      oninput={syncFromForm}
                    />
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      aria-label="Remove stat {stat.labelEn}"
                      disabled={recipe.stats.length <= 1}
                      onclick={() => removeStat("stats", i)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                  <div class="stat-preview">
                    <span class="mono tabular">{stat.min}</span>
                    <div class="range-track">
                      <div class="range-fill" style="width: {statPercent(stat)}%"></div>
                    </div>
                    <span class="mono tabular">init {stat.initial} / {stat.max}</span>
                    <label class="archive-toggle">
                      <input
                        type="checkbox"
                        checked={Boolean(stat.archived)}
                        onchange={(e) => {
                          stat.archived = e.currentTarget.checked || undefined;
                          syncFromForm();
                        }}
                      />
                      <span>Archived</span>
                    </label>
                  </div>
                </div>
              {/each}
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <h2>Personality Axes</h2>
              <button type="button" class="btn btn-sm" onclick={() => addStat("axes")}>
                <Icon name="plus" size={13} />
                <span>Add Axis</span>
              </button>
            </div>
            <div class="panel-body stack">
              {#each recipe.axes as axis, i}
                <div class="stat-editor">
                  <div class="stat-inputs">
                    <input
                      class="input mono"
                      aria-label="Axis ID"
                      placeholder="id"
                      bind:value={axis.id}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input"
                      aria-label="Axis English label"
                      placeholder="Label"
                      bind:value={axis.labelEn}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input mono tabular"
                      type="number"
                      aria-label="Minimum"
                      bind:value={axis.min}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input mono tabular"
                      type="number"
                      aria-label="Initial"
                      bind:value={axis.initial}
                      oninput={syncFromForm}
                    />
                    <input
                      class="input mono tabular"
                      type="number"
                      aria-label="Maximum"
                      bind:value={axis.max}
                      oninput={syncFromForm}
                    />
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      aria-label="Remove axis {axis.labelEn}"
                      onclick={() => removeStat("axes", i)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                  <div class="stat-preview">
                    <span class="mono tabular">{axis.min}</span>
                    <div class="range-track">
                      <div class="range-fill axis" style="width: {statPercent(axis)}%"></div>
                    </div>
                    <span class="mono tabular">init {axis.initial} / {axis.max}</span>
                    <label class="archive-toggle">
                      <input
                        type="checkbox"
                        checked={Boolean(axis.archived)}
                        onchange={(e) => {
                          axis.archived = e.currentTarget.checked || undefined;
                          syncFromForm();
                        }}
                      />
                      <span>Archived</span>
                    </label>
                  </div>
                </div>
              {:else}
                <p class="empty-inline">No personality axes configured. Add one to track player tendencies.</p>
              {/each}
            </div>
          </section>
        </div>

        <aside class="col-side">
          <section class="panel">
            <div class="panel-header">
              <h2>Scene Art &amp; Palette (2:1)</h2>
              <button type="button" class="btn btn-sm" onclick={addPaletteColor}>
                <Icon name="plus" size={13} />
                <span>Color</span>
              </button>
            </div>
            <div class="panel-body stack">
              <div class="palette-hint mono">
                {recipe.sceneArt?.packPath
                  ? `Mode: Local pack.json (${recipe.sceneArt.packPath})`
                  : "Mode: Built-in Procedural Vector (1280×640 SVG)"} · [0] surface · [1] highlight · [2] accent
              </div>
              <div class="palette-strip" aria-hidden="true">
                {#each recipe.svgPalette as hex}
                  <div class="strip-cell" style="background: {hex}"></div>
                {/each}
              </div>

              <div class="swatch-list">
                {#each recipe.svgPalette as hex, i}
                  <div class="swatch-row">
                    <input
                      type="color"
                      class="color-well"
                      aria-label="Color picker {i + 1}"
                      value={/^#[0-9a-fA-F]{6}$/.test(hex) ? hex : "#18262e"}
                      oninput={(e) => {
                        if (!recipe) return;
                        recipe.svgPalette[i] = (e.currentTarget as HTMLInputElement).value.toUpperCase();
                        syncFromForm();
                      }}
                    />
                    <input
                      type="text"
                      class="input mono"
                      aria-label="Hex color {i + 1}"
                      bind:value={recipe.svgPalette[i]}
                      oninput={syncFromForm}
                    />
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      aria-label="Remove color {hex}"
                      disabled={recipe.svgPalette.length <= 1}
                      onclick={() => removePaletteColor(i)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                {/each}
              </div>
              <div class="field">
                <label class="field-label" for="r-pack-path">Local Scene Pack Path (Optional)</label>
                <input
                  id="r-pack-path"
                  class="input mono"
                  type="text"
                  placeholder="packs/my-scenes (relative to worldDir)"
                  value={recipe.sceneArt?.packPath ?? ""}
                  oninput={(e) => handlePackPathInput((e.currentTarget as HTMLInputElement).value)}
                />
              </div>
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div class="panel-title-group">
                <h2>Reactive Avatar (Opt-In)</h2>
                <button
                  type="button"
                  class="info-trigger"
                  aria-label="About Reactive Avatar"
                  title="About Reactive Avatar"
                  onclick={() => (activeInfoModal = "avatar")}
                >
                  <Icon name="info" size={14} />
                </button>
              </div>
            </div>
            <div class="panel-body stack">
              <div class="field">
                <label class="field-label" for="r-avatar-mode">Avatar Mode</label>
                <select
                  id="r-avatar-mode"
                  class="select mono"
                  value={recipe.avatar ? recipe.avatar.mode : "disabled"}
                  onchange={(e) =>
                    setAvatarMode(
                      (e.currentTarget as HTMLSelectElement).value as
                        | "disabled"
                        | "vector"
                        | "pack",
                    )
                  }
                >
                  <option value="disabled">Disabled (0 KB)</option>
                  <option value="vector">CC0 Vector (DiceBear)</option>
                  <option value="pack">Local Avatar Pack (pack.json)</option>
                </select>
              </div>

              {#if recipe.avatar}
                {#if recipe.avatar.mode === "vector"}
                  <div class="field">
                    <label class="field-label" for="r-avatar-style">CC0 Vector Style</label>
                    <select
                      id="r-avatar-style"
                      class="select mono"
                      bind:value={recipe.avatar.styleId}
                      onchange={syncFromForm}
                    >
                      {#each AVATAR_STYLES as styleId}
                        <option value={styleId}>{styleId}</option>
                      {/each}
                    </select>
                  </div>

                  <div class="avatar-gen-box">
                    <div class="avatar-gen-stage">
                      {#if previewDataUri}
                        <img
                          class="avatar-gen-img"
                          src={previewDataUri}
                          alt="Live avatar preview"
                        />
                      {:else}
                        <div class="avatar-gen-empty mono">
                          {previewError ? "!" : "..."}
                        </div>
                      {/if}
                    </div>
                    <div class="avatar-gen-controls">
                      <div class="avatar-seed-row">
                        <input
                          class="input mono tabular"
                          type="number"
                          aria-label="Preview seed"
                          bind:value={previewSeed}
                        />
                        <button
                          type="button"
                          class="btn btn-sm"
                          onclick={randomizePreviewSeed}
                        >
                          <span>Reroll</span>
                        </button>
                      </div>
                      <div class="avatar-preview-row">
                        <label class="mini-field">
                          <span class="mini-label">Preview Mood</span>
                          <select
                            class="select mono"
                            aria-label="Preview mood"
                            bind:value={previewMood}
                          >
                            {#each AVATAR_MOODS as mood}
                              <option value={mood}>{mood}</option>
                            {/each}
                          </select>
                        </label>
                        <label class="mini-field">
                          <span class="mini-label">Age Stage</span>
                          <select
                            class="select mono"
                            aria-label="Preview age stage"
                            bind:value={previewAge}
                          >
                            {#each AVATAR_AGE_STAGES as stage}
                              <option value={stage}>{stage}</option>
                            {/each}
                          </select>
                        </label>
                      </div>
                      {#if previewError}
                        <p class="empty-inline">{previewError}</p>
                      {/if}
                    </div>
                  </div>
                {:else}
                  <div class="field">
                    <label class="field-label" for="r-avatar-pack-path">Local Avatar Pack Path</label>
                    <input
                      id="r-avatar-pack-path"
                      class="input mono"
                      type="text"
                      placeholder="packs/hero (relative to worldDir)"
                      bind:value={recipe.avatar.packPath}
                      oninput={syncFromForm}
                    />
                  </div>
                {/if}

                <div class="field">
                  <label class="field-label" for="r-avatar-default-mood">Default Mood</label>
                  <select
                    id="r-avatar-default-mood"
                    class="select mono"
                    bind:value={recipe.avatar.defaultMood}
                    onchange={syncFromForm}
                  >
                    {#each AVATAR_MOODS as mood}
                      <option value={mood}>{mood}</option>
                    {/each}
                  </select>
                </div>

                <div class="field">
                  <div class="panel-header" style="padding: 0; border: 0;">
                    <span class="field-label">Mood Rules ({recipe.avatar.moodRules.length})</span>
                    <button type="button" class="btn btn-sm" onclick={addAvatarMoodRule}>
                      <Icon name="plus" size={13} />
                      <span>Rule</span>
                    </button>
                  </div>
                  <datalist id="avatar-stat-ids">
                    {#each recipe.stats as s}
                      <option value={s.id}></option>
                    {/each}
                  </datalist>
                  <datalist id="avatar-axis-ids">
                    {#each recipe.axes as a}
                      <option value={a.id}></option>
                    {/each}
                  </datalist>
                  {#if recipe.avatar.moodRules.length === 0}
                    <p class="empty-inline">
                      No mood rules yet. Default mood is used until a rule matches.
                    </p>
                  {:else}
                    <div class="mood-rule-list">
                      {#each recipe.avatar.moodRules as rule, i}
                        <div class="mood-rule-card">
                          <div class="mood-rule-head">
                            <label class="mini-field">
                              <span class="mini-label">Mood</span>
                              <select
                                class="select mono"
                                aria-label="Rule {i + 1} mood"
                                bind:value={rule.mood}
                                onchange={syncFromForm}
                              >
                                {#each AVATAR_MOODS as mood}
                                  <option value={mood}>{mood}</option>
                                {/each}
                              </select>
                            </label>
                            <label class="mini-field">
                              <span class="mini-label">Priority</span>
                              <input
                                class="input mono tabular"
                                type="number"
                                aria-label="Rule {i + 1} priority"
                                bind:value={rule.priority}
                                oninput={syncFromForm}
                              />
                            </label>
                            <button
                              type="button"
                              class="btn btn-sm btn-ghost mood-rule-remove"
                              aria-label="Remove mood rule {i + 1}"
                              onclick={() => removeAvatarMoodRule(i)}
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          </div>

                          {#if rule.condition.op === "cmp"}
                            <div class="mood-rule-cond">
                              <label class="mini-field">
                                <span class="mini-label">Target</span>
                                <select
                                  class="select mono"
                                  aria-label="Rule {i + 1} target"
                                  value={rule.condition.target}
                                  onchange={(e) =>
                                    setMoodRuleTarget(
                                      i,
                                      (e.currentTarget as HTMLSelectElement).value as
                                        | "stat"
                                        | "axis",
                                    )
                                  }
                                >
                                  <option value="stat">stat</option>
                                  <option value="axis">axis</option>
                                </select>
                              </label>
                              <label class="mini-field">
                                <span class="mini-label">ID</span>
                                <input
                                  class="input mono"
                                  aria-label="Rule {i + 1} stat id"
                                  list={rule.condition.target === "axis"
                                    ? "avatar-axis-ids"
                                    : "avatar-stat-ids"}
                                  bind:value={rule.condition.id}
                                  oninput={syncFromForm}
                                />
                              </label>
                              <label class="mini-field">
                                <span class="mini-label">Op</span>
                                <select
                                  class="select mono"
                                  aria-label="Rule {i + 1} cmp"
                                  bind:value={rule.condition.cmp}
                                  onchange={syncFromForm}
                                >
                                  {#each CMP_OPS as op}
                                    <option value={op}>{CMP_OP_LABELS[op]}</option>
                                  {/each}
                                </select>
                              </label>
                              <label class="mini-field">
                                <span class="mini-label">Value</span>
                                <input
                                  class="input mono tabular"
                                  type="number"
                                  aria-label="Rule {i + 1} value"
                                  bind:value={rule.condition.value}
                                  oninput={syncFromForm}
                                />
                              </label>
                            </div>
                          {:else}
                            <span class="empty-inline mono">
                              Complex predicate ({rule.condition.op}) — edit in Raw JSON
                            </span>
                          {/if}
                        </div>
                      {/each}
                    </div>
                  {/if}
                </div>

                <div class="field">
                  <div class="panel-header" style="padding: 0; border: 0;">
                    <span class="field-label">Age Stages (Optional)</span>
                    <button type="button" class="btn btn-sm" onclick={addAvatarAgeStage}>
                      <Icon name="plus" size={13} />
                      <span>Stage</span>
                    </button>
                  </div>
                  {#each recipe.avatar.ageStages ?? [] as stageRule, i}
                    <div class="age-stage-row">
                      <label class="mini-field">
                        <span class="mini-label">Stage</span>
                        <select
                          class="select mono"
                          aria-label="Age stage {i + 1}"
                          bind:value={stageRule.stage}
                          onchange={syncFromForm}
                        >
                          {#each AVATAR_AGE_STAGES as stage}
                            <option value={stage}>{stage}</option>
                          {/each}
                        </select>
                      </label>
                      <label class="mini-field">
                        <span class="mini-label">Min Phase</span>
                        <input
                          class="input mono tabular"
                          type="number"
                          min="1"
                          aria-label="Age stage {i + 1} minPhase"
                          bind:value={stageRule.minPhase}
                          oninput={syncFromForm}
                        />
                      </label>
                      <button
                        type="button"
                        class="btn btn-sm btn-ghost mood-rule-remove"
                        aria-label="Remove age stage {i + 1}"
                        onclick={() => removeAvatarAgeStage(i)}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  {/each}
                </div>
              {/if}
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <div class="panel-title-group">
                <h2>Identity Pool (Opt-In)</h2>
                <button
                  type="button"
                  class="info-trigger"
                  aria-label="About Identity Pool"
                  title="About Identity Pool"
                  onclick={() => (activeInfoModal = "identity")}
                >
                  <Icon name="info" size={14} />
                </button>
              </div>
              <label class="field-label" style="display:flex;align-items:center;gap:6px;margin:0;">
                <input
                  type="checkbox"
                  checked={Boolean(recipe.identity)}
                  onchange={(e) => toggleIdentity((e.currentTarget as HTMLInputElement).checked)}
                />
                <span>Enable</span>
              </label>
            </div>
            <div class="panel-body stack">
              {#if !recipe.identity}
                <p class="muted" style="margin:0;font-size:0.85rem;">
                  Disabled by default. Enable to compile a build-time Faker identity pool following
                  your Target Locales ({recipe.locales.map((l) => l.toUpperCase()).join(", ")}),
                  generating character names, cities, countries, and jobs in the player's chosen
                  language.
                </p>
              {:else}
                <div class="identity-locales-bar">
                  <span class="field-label">Following Target Locales</span>
                  <div class="identity-locale-badges">
                    {#each recipe.locales as loc}
                      <span class="badge badge-success mono">{loc.toUpperCase()}</span>
                    {/each}
                  </div>
                </div>
                <div class="two-col">
                  <div class="field">
                    <label class="field-label" for="r-identity-weighting">Country Weighting</label>
                    <select
                      id="r-identity-weighting"
                      class="input"
                      value={recipe.identity.weighting}
                      onchange={(e) =>
                        setIdentityWeighting(
                          (e.currentTarget as HTMLSelectElement).value as IdentityWeighting,
                        )}
                    >
                      <option value="population">Population-weighted</option>
                      <option value="uniform">Uniform (equal weight)</option>
                    </select>
                  </div>
                  <div class="field">
                    <label class="field-label" for="r-identity-countries">
                      ISO-2 Country Filter (optional, comma-separated)
                    </label>
                    <input
                      id="r-identity-countries"
                      class="input mono"
                      type="text"
                      placeholder="TH, JP, US, GB, DE (leave blank for all 24)"
                      value={(recipe.identity.countries ?? []).join(", ")}
                      onchange={(e) =>
                        setIdentityCountriesInput((e.currentTarget as HTMLInputElement).value)}
                    />
                  </div>
                </div>
                <label class="field-label" style="display:flex;align-items:center;gap:8px;margin:0;">
                  <input
                    type="checkbox"
                    checked={recipe.identity.enableProseTokens}
                    onchange={(e) =>
                      setIdentityProseTokens((e.currentTarget as HTMLInputElement).checked)}
                  />
                  <span>
                    Allow <code>{"{{persona.name}}"}</code>, <code>{"{{persona.city}}"}</code>, and
                    <code>{"{{persona.country}}"}</code> in storylet body prose
                  </span>
                </label>
              {/if}
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <h2>English Exemplars</h2>
              <button type="button" class="btn btn-sm" onclick={() => addExemplar("enExemplars")}>
                <Icon name="plus" size={13} />
                <span>Line</span>
              </button>
            </div>
            <div class="panel-body stack">
              {#each recipe.enExemplars as _, i}
                <div class="exemplar-row">
                  <textarea
                    class="textarea"
                    rows="2"
                    aria-label="English exemplar {i + 1}"
                    bind:value={recipe.enExemplars[i]}
                    oninput={syncFromForm}
                  ></textarea>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    aria-label="Remove English exemplar {i + 1}"
                    disabled={recipe.enExemplars.length <= 1}
                    onclick={() => removeExemplar("enExemplars", i)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              {/each}
            </div>
          </section>

          <section class="panel">
            <div class="panel-header">
              <h2>Thai Exemplars</h2>
              <button type="button" class="btn btn-sm" onclick={() => addExemplar("thExemplars")}>
                <Icon name="plus" size={13} />
                <span>Line</span>
              </button>
            </div>
            <div class="panel-body stack">
              {#each recipe.thExemplars as _, i}
                <div class="exemplar-row">
                  <textarea
                    class="textarea thai-input"
                    rows="2"
                    aria-label="Thai exemplar {i + 1}"
                    bind:value={recipe.thExemplars[i]}
                    oninput={syncFromForm}
                  ></textarea>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    aria-label="Remove Thai exemplar {i + 1}"
                    onclick={() => removeExemplar("thExemplars", i)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              {:else}
                <p class="empty-inline">No Thai exemplars yet. Add one to anchor Thai tone and register.</p>
              {/each}
            </div>
          </section>
        </aside>
      </div>
    {:else}
      <section class="panel">
        <div class="panel-header">
          <h2>Raw recipe.json</h2>
          <button type="button" class="btn btn-sm" onclick={formatJson}>
            <span>Format JSON</span>
          </button>
        </div>
        <div class="panel-body">
          <textarea
            class="json-editor mono"
            rows="28"
            spellcheck="false"
            aria-label="WorldRecipe JSON editor"
            bind:value={recipeJson}
            oninput={handleJsonInput}
          ></textarea>
        </div>
      </section>
    {/if}
  {/if}
</div>

<svelte:window onkeydown={handleWindowKeydown} />

{#if activeInfoModal}
  <button
    type="button"
    class="info-backdrop"
    aria-label="Close information dialog"
    onclick={() => (activeInfoModal = null)}
  ></button>
  <div
    class="info-modal"
    role="dialog"
    aria-modal="true"
    aria-labelledby="info-modal-title"
  >
    <div class="info-modal-header">
      <div class="panel-title-group">
        <Icon name="info" size={16} />
        <h3 id="info-modal-title">
          {activeInfoModal === "avatar" ? "Reactive Avatar" : "Identity Pool"}
        </h3>
      </div>
      <button
        type="button"
        class="btn btn-sm btn-ghost"
        aria-label="Close dialog"
        onclick={() => (activeInfoModal = null)}
      >
        <Icon name="close" size={15} />
      </button>
    </div>

    <div class="info-modal-body">
      {#if activeInfoModal === "avatar"}
        <p class="info-lead">
          Renders a deterministic character portrait from each run's seed that reacts in real time to
          stats, axes, story phase, and endings.
        </p>
        <dl class="info-list">
          <div class="info-item">
            <dt>Modes</dt>
            <dd>
              <strong>Disabled (0 KB)</strong> ships no avatar code or assets.
              <strong>CC0 Vector</strong> lazy-loads transparent DiceBear portraits
              (<code>open-peeps</code>, <code>notionists</code>).
              <strong>Local Avatar Pack</strong> loads custom WebP portraits from
              <code>packPath/pack.json</code> relative to the world directory.
            </dd>
          </div>
          <div class="info-item">
            <dt>Mood Rules &amp; Priority</dt>
            <dd>
              Rules are checked from highest <code>priority</code> to lowest (ties break
              top-to-bottom). The first matching condition sets the avatar mood; otherwise
              <strong>Default Mood</strong> is used. Terminal endings automatically override to
              <code>dead</code> (death) or <code>triumphant</code> (rescue/secret).
            </dd>
          </div>
          <div class="info-item">
            <dt>Age Stages</dt>
            <dd>
              Optional milestones (<code>child</code>, <code>young</code>, <code>adult</code>,
              <code>elder</code>) applied once the run reaches <code>minPhase</code>.
            </dd>
          </div>
        </dl>
      {:else}
        <p class="info-lead">
          Compiles a build-time Faker identity pool (countries, names, cities, and occupations) so
          every run deterministically rolls a protagonist identity from its seed.
        </p>
        <dl class="info-list">
          <div class="info-item">
            <dt>Follows Target Locales</dt>
            <dd>
              Names, cities, country labels, and jobs are compiled for every language in
              <strong>Target Locales</strong>. At runtime, the player's character identity
              automatically renders in the player's chosen language (and updates immediately when
              switching locales).
            </dd>
          </div>
          <div class="info-item">
            <dt>Where It Appears</dt>
            <dd>
              Displayed in the game HUD and on the shareable <code>1080x1920</code> Result /
              Obituary card. Zero runtime Faker dependencies are shipped to the browser.
            </dd>
          </div>
          <div class="info-item">
            <dt>Country Weighting &amp; Filter</dt>
            <dd>
              <strong>Population-weighted</strong> samples across 24 supported countries by
              real-world population; <strong>Uniform</strong> gives every country equal odds. Add
              comma-separated ISO-2 codes (e.g. <code>TH, JP, US</code>) to restrict the pool.
            </dd>
          </div>
          <div class="info-item">
            <dt>Prose Tokens</dt>
            <dd>
              When enabled, storylet prose can reference <code>{"{{persona.name}}"}</code>,
              <code>{"{{persona.city}}"}</code>, and <code>{"{{persona.country}}"}</code>,
              interpolated at runtime for the active locale.
            </dd>
          </div>
        </dl>
      {/if}
    </div>

    <div class="info-modal-footer">
      <button type="button" class="btn btn-primary btn-sm" onclick={() => (activeInfoModal = null)}>
        Got it
      </button>
    </div>
  </div>
{/if}

<style>
  .page {
    padding: 20px 28px 48px;
    max-width: 1280px;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .skeleton-grid {
    display: grid;
    grid-template-columns: 1.4fr 1fr;
    gap: 20px;
  }

  .schema-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    padding: 9px 14px;
    background: var(--success-soft);
    border: 1px solid var(--success-border);
    border-radius: var(--radius-md);
    font-size: 12.5px;
  }

  .schema-ok {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--success);
  }

  .schema-meta {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--ink-secondary);
    font-size: 12px;
  }

  .issue-list {
    margin: 6px 0 0;
    padding-left: 18px;
    font-size: 12px;
  }

  .recipe-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(300px, 0.95fr);
    gap: 20px;
    align-items: start;
  }

  .col-main,
  .col-side {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }

  .stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .palette-hint {
    font-size: 11.5px;
    color: var(--ink-muted);
    line-height: 1.45;
  }

  .two-col {
    display: grid;
    grid-template-columns: 1.3fr 0.7fr;
    gap: 12px;
  }

  .three-col {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }

  .four-col {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
  }

  .budget-pill {
    font-size: 12px;
    color: var(--ink-secondary);
    background: var(--bg-recessed);
    padding: 3px 9px;
    border-radius: 99px;
    border: 1px solid var(--border-subtle);
  }

  .locale-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .locale-chip {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-input);
    cursor: pointer;
    font-size: 12.5px;
    font-weight: 600;
  }

  .locale-chip.active {
    border-color: var(--success);
    background: var(--success-soft);
    color: var(--success);
  }

  .locale-name {
    font-weight: 500;
    color: var(--ink-secondary);
  }

  .stat-editor {
    padding: 12px;
    border-radius: var(--radius-md);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 9px;
  }

  .stat-inputs {
    display: grid;
    grid-template-columns: 1fr 1.2fr 68px 68px 68px auto;
    gap: 8px;
    align-items: center;
  }

  .stat-preview {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 10px;
    font-size: 11.5px;
    color: var(--ink-muted);
  }

  .range-track {
    height: 6px;
    background: var(--border-subtle);
    border-radius: 99px;
    overflow: hidden;
  }

  .range-fill {
    height: 100%;
    background: var(--success);
    border-radius: 99px;
    transition: width var(--dur-fast) var(--ease-out);
  }

  .range-fill.axis {
    background: var(--accent);
  }

  .palette-strip {
    display: flex;
    height: 28px;
    border-radius: var(--radius-sm);
    overflow: hidden;
    border: 1px solid var(--border-default);
  }

  .strip-cell {
    flex: 1;
  }

  .swatch-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .swatch-row {
    display: grid;
    grid-template-columns: 38px 1fr auto;
    gap: 8px;
    align-items: center;
  }

  .color-well {
    width: 38px;
    height: 34px;
    padding: 2px;
    border: 1px solid var(--border-default);
    border-radius: var(--radius-sm);
    background: var(--bg-input);
    cursor: pointer;
  }

  .exemplar-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
    align-items: start;
  }

  .thai-input {
    line-height: 1.6;
  }

  .empty-inline {
    margin: 0;
    font-size: 13px;
    color: var(--ink-muted);
  }

  .json-editor {
    width: 100%;
    background: var(--bg-code);
    color: #e6eef4;
    border: 1px solid #263641;
    border-radius: var(--radius-md);
    padding: 14px;
    font-size: 12.5px;
    line-height: 1.6;
    resize: vertical;
  }

  .json-editor:focus {
    outline: none;
    border-color: var(--accent);
  }

  @media (max-width: 1080px) {
    .recipe-grid {
      grid-template-columns: 1fr;
    }
  }

  .panel-title-group {
    display: inline-flex;
    align-items: center;
    gap: 7px;
  }

  .info-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--border-default);
    background: transparent;
    color: var(--ink-muted);
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast)
      var(--ease-out), color var(--dur-fast) var(--ease-out);
  }

  .info-trigger:hover {
    background: var(--bg-recessed);
    border-color: var(--border-strong);
    color: var(--ink-primary);
  }

  .avatar-gen-box {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: transparent;
  }

  .avatar-gen-stage {
    flex: 0 0 88px;
    width: 88px;
    height: 88px;
    border-radius: 50%;
    border: 1.5px solid var(--border-default);
    background: transparent;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .avatar-gen-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
    background: transparent;
  }

  .avatar-gen-empty {
    font-size: 14px;
    color: var(--ink-muted);
  }

  .avatar-gen-controls {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .avatar-seed-row {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 8px;
    align-items: center;
  }

  .avatar-preview-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    align-items: end;
  }

  .mini-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .mini-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
    letter-spacing: 0.01em;
  }

  .mood-rule-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .mood-rule-card {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .mood-rule-head {
    display: grid;
    grid-template-columns: 1fr 84px auto;
    gap: 8px;
    align-items: end;
  }

  .mood-rule-cond {
    display: grid;
    grid-template-columns: 76px 1fr 68px 76px;
    gap: 8px;
    align-items: end;
  }

  .mood-rule-remove {
    height: 34px;
  }

  .age-stage-row {
    display: grid;
    grid-template-columns: 1fr 96px auto;
    gap: 8px;
    align-items: end;
  }

  .identity-locales-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
    padding: 8px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
  }

  .identity-locale-badges {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .info-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(24, 38, 46, 0.36);
    border: none;
    padding: 0;
    margin: 0;
    z-index: 60;
    cursor: default;
  }

  .info-modal {
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: min(480px, calc(100vw - 32px));
    max-height: calc(100vh - 48px);
    overflow-y: auto;
    background: var(--bg-surface);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md);
    z-index: 61;
    display: flex;
    flex-direction: column;
  }

  .info-modal-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border-subtle);
  }

  .info-modal-header h3 {
    font-size: 15px;
    font-weight: 700;
  }

  .info-modal-body {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .info-lead {
    margin: 0;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--ink-secondary);
  }

  .info-list {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .info-item {
    padding: 10px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
  }

  .info-item dt {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--ink-primary);
    margin-bottom: 3px;
  }

  .info-item dd {
    margin: 0;
    font-size: 12.5px;
    line-height: 1.5;
    color: var(--ink-secondary);
  }

  .info-item code {
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--bg-recessed);
    color: var(--ink-primary);
  }

  .info-modal-footer {
    display: flex;
    justify-content: flex-end;
    padding: 12px 18px;
    border-top: 1px solid var(--border-subtle);
  }

  @media (max-width: 720px) {
    .page {
      padding: 16px 16px 36px;
    }

    .two-col,
    .three-col,
    .four-col {
      grid-template-columns: 1fr 1fr;
    }

    .stat-inputs {
      grid-template-columns: 1fr 1fr;
    }

    .mood-rule-cond {
      grid-template-columns: 1fr 1fr;
    }
  }
</style>
