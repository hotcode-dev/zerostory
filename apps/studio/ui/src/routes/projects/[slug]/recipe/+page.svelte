<script lang="ts">
import { page } from "$app/state";
import { ApiError, type PreviewUrlResponse, connectStudioEvents, studioApi } from "$lib/api";
import CharacterRigPreview from "$lib/components/CharacterRigPreview.svelte";
import CharacterRulesEditor from "$lib/components/CharacterRulesEditor.svelte";
import CollapsibleSection from "$lib/components/CollapsibleSection.svelte";
import DiagnosticsPanel from "$lib/components/DiagnosticsPanel.svelte";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import { hexContrastRatio, resolveThemeTokens, validateThemeContrast } from "@zerostory/engine";
import {
  type AnyCharacterAssetManifest,
  type AnyCharacterPackManifest,
  type CharacterAgeStage,
  type CharacterLayerRule,
  type CharacterMood,
  type CharacterStyleId,
  type EndingCategory,
  type HarnessDiagnostic,
  IDENTITY_COUNTRY_CODES,
  type IdentityCountryCode,
  type ItemKind,
  type NpcCategory,
  type WorldManifest,
  type WorldSourceConfig,
  WorldSourceConfigSchema,
} from "@zerostory/schema";

const slug = $derived(page.params.slug ?? "");

type EditorMode = "form" | "json";

const ENDING_CATEGORIES: EndingCategory[] = ["rescue", "death", "secret"];
const ITEM_KINDS: ItemKind[] = ["keepsake", "consumable", "gift"];
const NPC_CATEGORIES: NpcCategory[] = ["family", "friend", "partner", "pet"];
const CHARACTER_MOODS: CharacterMood[] = [
  "neutral",
  "happy",
  "stressed",
  "distressed",
  "triumphant",
  "dead",
];
const CHARACTER_STYLE_IDS: CharacterStyleId[] = ["open-peeps", "notionists", "dogs", "cats"];
const CHARACTER_AGE_STAGES: CharacterAgeStage[] = ["child", "young", "adult", "elder"];

let mode = $state<EditorMode>("form");
let loading = $state(true);
let saving = $state(false);
let runningOp = $state("");
let etag = $state("");
let worldDir = $state("");
let draft = $state<WorldSourceConfig | null>(null);
let savedSnapshot = $state("");
let jsonText = $state("");
let stale = $state(false);
let conflictMsg = $state("");
let errorMsg = $state("");
let statusMsg = $state("");
let statusOk = $state(true);
let diagnostics = $state<HarnessDiagnostic[]>([]);
let hasCharacterPack = $state(false);
let characterPack = $state<AnyCharacterPackManifest | undefined>(undefined);
let characterPacks = $state<Record<string, { hasPack: boolean; pack?: AnyCharacterPackManifest }>>(
  {},
);
let previewUrls = $state<PreviewUrlResponse | null>(null);
let previewHash = $state<string>("");
let builtCharacterPack = $state<AnyCharacterAssetManifest | null>(null);
let builtCharacterPacks = $state<Record<string, AnyCharacterAssetManifest>>({});
let activeCharProfileTab = $state<string>("mc");
let generatingProfile = $state<string>("");
let sseConnected = $state(false);

let newLocale = $state("");
let newChunkId = $state("");
function formatContrastBadge(
  fg: string,
  bg: string,
  required: number,
): {
  ratioText: string;
  pass: boolean;
} {
  const ratio = hexContrastRatio(fg, bg);
  return {
    ratioText: `${ratio.toFixed(2)}:1`,
    pass: ratio >= required,
  };
}

function summarizeThemeWcag(theme: {
  surface: string;
  ink: string;
  accent: string;
  secondary: string;
}) {
  const resolved = resolveThemeTokens(theme);
  const violations = validateThemeContrast(resolved);
  return {
    resolved,
    passAll: violations.length === 0,
    ink: formatContrastBadge(resolved.ink, resolved.surface, 4.5),
    accent: formatContrastBadge(resolved.accent, resolved.surface, 3.0),
    secondary: formatContrastBadge(resolved.secondary, resolved.surface, 3.0),
  };
}

const DEFAULT_THEME_DRAFT = {
  surface: "#F6F1E7",
  ink: "#1B1712",
  accent: "#9E3E16",
  secondary: "#1B5E63",
};
let newNamePoolId = $state("");

type SectionKey =
  | "identity"
  | "pacing"
  | "stats"
  | "endings"
  | "items"
  | "media"
  | "qa"
  | "characters"
  | "identityPool"
  | "cast";

let openSections = $state<Record<SectionKey, boolean>>({
  identity: true,
  pacing: true,
  stats: false,
  endings: false,
  items: false,
  media: false,
  qa: false,
  characters: false,
  identityPool: false,
  cast: false,
});

let expandedEndings = $state<Record<string, boolean>>({});

const allExpanded = $derived(Object.values(openSections).every(Boolean));

function setAllSections(open: boolean): void {
  openSections = {
    identity: open,
    pacing: open,
    stats: open,
    endings: open,
    items: open,
    media: open,
    qa: open,
    characters: open,
    identityPool: open,
    cast: open,
  };
}

function toggleEndingRow(id: string): void {
  expandedEndings = { ...expandedEndings, [id]: !expandedEndings[id] };
}

const currentSerialized = $derived(
  mode === "json" ? jsonText : draft ? JSON.stringify(draft, null, 2) : "",
);
const isDirty = $derived(savedSnapshot !== "" && currentSerialized !== savedSnapshot);

function cloneWorld(w: WorldSourceConfig): WorldSourceConfig {
  return structuredClone(w);
}

function formatZodError(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues
    .slice(0, 5)
    .map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}

function syncDraftFromWorld(next: WorldSourceConfig): void {
  const cloned = cloneWorld(next);
  draft = cloned;
  const serialized = JSON.stringify(cloned, null, 2);
  jsonText = serialized;
  savedSnapshot = serialized;
}

async function loadWorld(): Promise<void> {
  if (!slug) return;
  loading = true;
  errorMsg = "";
  conflictMsg = "";
  try {
    const res = await studioApi.getWorld(slug);
    syncDraftFromWorld(res.world);
    etag = res.etag;
    worldDir = res.dir;
    stale = res.stale;
    diagnostics = res.diagnostics ?? [];
    hasCharacterPack = res.hasCharacterPack;
    characterPack = res.characterPack;
    characterPacks = res.characterPacks ?? {};
    void loadBuiltCharacterPacks();
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
}

function switchMode(next: EditorMode): void {
  if (next === mode) return;
  errorMsg = "";
  if (next === "json") {
    if (draft) jsonText = JSON.stringify(draft, null, 2);
    mode = "json";
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    errorMsg = `Cannot switch to Form view — invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    return;
  }
  const result = WorldSourceConfigSchema.safeParse(parsed);
  if (!result.success) {
    errorMsg = `Cannot switch to Form view — schema error: ${formatZodError(result.error.issues)}`;
    return;
  }
  draft = cloneWorld(result.data);
  mode = "form";
}

function revertChanges(): void {
  if (!savedSnapshot) return;
  const parsed = JSON.parse(savedSnapshot) as WorldSourceConfig;
  draft = cloneWorld(parsed);
  jsonText = savedSnapshot;
  errorMsg = "";
  statusMsg = "Reverted unsaved changes.";
}

async function handleSave(): Promise<boolean> {
  if (!slug || !etag) return false;
  errorMsg = "";
  conflictMsg = "";
  statusMsg = "";

  let rawCandidate: unknown;
  if (mode === "json") {
    try {
      rawCandidate = JSON.parse(jsonText);
    } catch (err) {
      errorMsg = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
      return false;
    }
  } else if (draft) {
    rawCandidate = draft;
  } else {
    return false;
  }

  const parsed = WorldSourceConfigSchema.safeParse(rawCandidate);
  if (!parsed.success) {
    errorMsg = `Validation failed: ${formatZodError(parsed.error.issues)}`;
    return false;
  }

  saving = true;
  try {
    const res = await studioApi.saveWorld(slug, parsed.data, etag);
    syncDraftFromWorld(res.world);
    etag = res.etag;
    stale = res.stale;
    diagnostics = res.diagnostics;
    hasCharacterPack = res.hasCharacterPack;
    characterPack = res.characterPack;
    characterPacks = res.characterPacks ?? {};
    void loadBuiltCharacterPacks();
    const errs = res.diagnostics.filter((d) => d.severity === "error").length;
    const warns = res.diagnostics.filter((d) => d.severity === "warning").length;
    statusOk = errs === 0;
    statusMsg = `Saved world.json (${errs} error(s), ${warns} warning(s)).`;
    await workspace.refreshProjects();
    return true;
  } catch (err) {
    if (err instanceof ApiError && err.status === 412) {
      conflictMsg =
        "world.json was modified on disk since you loaded it (412 Precondition Failed). Reload to inspect latest changes.";
    } else {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
    return false;
  } finally {
    saving = false;
  }
}

async function runOp(kind: "validate" | "simulate" | "build"): Promise<void> {
  if (!slug) return;
  runningOp = kind;
  errorMsg = "";
  statusMsg = "";
  try {
    const res =
      kind === "validate"
        ? await studioApi.validate(slug)
        : kind === "simulate"
          ? await studioApi.simulate(slug, 5000, 1)
          : await studioApi.build(slug, false);
    diagnostics = res.diagnostics;
    statusOk = res.ok;
    statusMsg = `${kind}: ${res.ok ? "OK" : "FAILED"} (${res.summary.errorCount} err, ${res.summary.warningCount} warn)`;
    if (kind === "build" && res.ok) {
      stale = false;
      void loadBuiltCharacterPacks();
    }
    await workspace.refreshProjects();
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    runningOp = "";
  }
}

async function handleGenerateCharacters(profileId: string): Promise<void> {
  if (!slug || generatingProfile) return;
  errorMsg = "";
  statusMsg = "";
  if (isDirty) {
    const saved = await handleSave();
    if (!saved) return;
  }
  generatingProfile = profileId;
  try {
    const res = await studioApi.generateCharacters(slug, profileId, true);
    hasCharacterPack = res.hasCharacterPack;
    characterPack = res.characterPack;
    characterPacks = res.characterPacks ?? {};
    diagnostics = res.diagnostics;
    stale = res.stale;
    await loadBuiltCharacterPacks();
    await workspace.refreshProjects();
    statusOk = true;
    statusMsg = `Generated ${res.fileCount} files for "${res.profileId}"${res.rebuilt ? " and rebuilt dist/" : ""}.`;
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    generatingProfile = "";
  }
}

// Locales helpers
function addLocale(): void {
  if (!draft) return;
  const tag = newLocale.trim();
  if (!tag || draft.locales.includes(tag)) return;
  draft.locales = [...draft.locales, tag];
  newLocale = "";
}

function removeLocale(tag: string): void {
  if (!draft || draft.locales.length <= 1) return;
  draft.locales = draft.locales.filter((l) => l !== tag);
  if (draft.defaultLocale === tag) {
    draft.defaultLocale = draft.locales[0] ?? "en";
  }
}

// Chunk helpers
function addChunk(): void {
  if (!draft) return;
  const id = newChunkId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");
  if (!id || id === "global" || draft.chunks.some((c) => c.id === id)) return;
  draft.chunks = [...draft.chunks, { id, prefetchNext: false }];
  newChunkId = "";
}

function removeChunk(index: number): void {
  if (!draft || draft.chunks.length <= 1) return;
  draft.chunks = draft.chunks.filter((_, i) => i !== index);
}

// Stat & Axis helpers
function addStat(): void {
  if (!draft) return;
  const nextIdx = draft.stats.length + 1;
  draft.stats = [
    ...draft.stats,
    { id: `stat_${nextIdx}`, label: `Stat ${nextIdx}`, min: 0, initial: 50, max: 100 },
  ];
}

function removeStat(index: number): void {
  if (!draft || draft.stats.length <= 1) return;
  draft.stats = draft.stats.filter((_, i) => i !== index);
}

function addAxis(): void {
  if (!draft) return;
  const nextIdx = draft.axes.length + 1;
  draft.axes = [
    ...draft.axes,
    { id: `axis_${nextIdx}`, label: `Axis ${nextIdx}`, min: -10, initial: 0, max: 10 },
  ];
}

function removeAxis(index: number): void {
  if (!draft) return;
  draft.axes = draft.axes.filter((_, i) => i !== index);
}

// Milestones & Items helpers
function addMilestone(): void {
  if (!draft) return;
  const list = draft.milestones ?? [];
  const nextIdx = list.length + 1;
  draft.milestones = [...list, { id: `milestone_${nextIdx}`, label: `Milestone ${nextIdx}` }];
}

function removeMilestone(index: number): void {
  if (!draft?.milestones) return;
  draft.milestones = draft.milestones.filter((_, i) => i !== index);
}

function addItem(): void {
  if (!draft) return;
  const list = draft.items ?? [];
  const nextIdx = list.length + 1;
  draft.items = [...list, { id: `item_${nextIdx}`, label: `Item ${nextIdx}`, kind: "keepsake" }];
}

function removeItem(index: number): void {
  if (!draft?.items) return;
  draft.items = draft.items.filter((_, i) => i !== index);
}

function toggleItemPrice(index: number, enabled: boolean): void {
  const item = draft?.items?.[index];
  if (!item || !draft) return;
  if (enabled) {
    const defaultStat =
      draft.stats.find((s) => s.max === undefined)?.id ?? draft.stats[0]?.id ?? "money";
    item.price = { stat: defaultStat, amount: 50 };
  } else {
    item.price = undefined;
  }
}

// Cast helpers
function toggleCast(enabled: boolean): void {
  if (!draft) return;
  if (enabled && !draft.cast) {
    const defaultNames: Record<string, string[]> = {};
    const defaultTraits: Record<string, string[]> = {};
    for (const loc of draft.locales) {
      defaultNames[loc] = ["Alex", "Sam"];
      defaultTraits[loc] = ["Steady", "Warm"];
    }
    draft.cast = {
      maxCastSize: 12,
      maxSocialActionsPerPhase: 2,
      namePools: { default_names: defaultNames },
      traitPool: defaultTraits,
      templates: [],
      actions: [],
    };
    openSections.cast = true;
  } else if (!enabled) {
    draft.cast = undefined;
  }
}

function addNamePool(): void {
  if (!draft?.cast) return;
  const id = newNamePoolId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");
  if (!id || draft.cast.namePools[id]) return;
  const pool: Record<string, string[]> = {};
  for (const loc of draft.locales) {
    pool[loc] = ["Name 1", "Name 2"];
  }
  draft.cast.namePools = { ...draft.cast.namePools, [id]: pool };
  newNamePoolId = "";
}

function removeNamePool(poolId: string): void {
  if (!draft?.cast) return;
  const { [poolId]: _removed, ...rest } = draft.cast.namePools;
  draft.cast.namePools = rest;
}

function updatePoolLocaleList(poolId: string, loc: string, raw: string): void {
  if (!draft?.cast?.namePools[poolId]) return;
  const values = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  draft.cast.namePools[poolId] = {
    ...draft.cast.namePools[poolId],
    [loc]: values.length > 0 ? values : ["Name"],
  };
}

function toggleTraitPool(enabled: boolean): void {
  if (!draft?.cast) return;
  if (enabled && !draft.cast.traitPool) {
    const pool: Record<string, string[]> = {};
    for (const loc of draft.locales) {
      pool[loc] = ["Kind", "Bold"];
    }
    draft.cast.traitPool = pool;
  } else if (!enabled) {
    draft.cast.traitPool = undefined;
  }
}

function updateTraitLocaleList(loc: string, raw: string): void {
  if (!draft?.cast?.traitPool) return;
  const values = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  draft.cast.traitPool = {
    ...draft.cast.traitPool,
    [loc]: values,
  };
}

function addNpcTemplate(): void {
  if (!draft?.cast) return;
  const nextIdx = draft.cast.templates.length + 1;
  const firstPool =
    Object.keys(draft.cast.namePools)[0] ?? (draft.identity ? "$identity" : "default_names");
  draft.cast.templates = [
    ...draft.cast.templates,
    {
      id: `npc_${nextIdx}`,
      category: "friend",
      role: `Companion ${nextIdx}`,
      initialCount: 1,
      initialAffinity: 50,
      namePoolId: firstPool,
      traitCount: 1,
    },
  ];
}

function removeNpcTemplate(index: number): void {
  if (!draft?.cast) return;
  draft.cast.templates = draft.cast.templates.filter((_, i) => i !== index);
}

function addCastAction(): void {
  if (!draft?.cast) return;
  const nextIdx = draft.cast.actions.length + 1;
  draft.cast.actions = [
    ...draft.cast.actions,
    {
      id: `action_${nextIdx}`,
      label: `Spend Time ${nextIdx}`,
      outcomeText: "You share a quiet moment with {{npc.name}}.",
      categories: ["family", "friend"],
      cooldownPhases: 1,
      affinityDelta: 10,
      effects: [],
    },
  ];
}

function removeCastAction(index: number): void {
  if (!draft?.cast) return;
  draft.cast.actions = draft.cast.actions.filter((_, i) => i !== index);
}

function toggleCastActionCategory(actionIndex: number, cat: NpcCategory): void {
  const action = draft?.cast?.actions[actionIndex];
  if (!action) return;
  if (action.categories.includes(cat)) {
    if (action.categories.length <= 1) return;
    action.categories = action.categories.filter((c) => c !== cat);
  } else {
    action.categories = [...action.categories, cat];
  }
}

// Ending & Archetype helpers
function addArchetype(): void {
  if (!draft) return;
  const nextIdx = draft.archetypes.length + 1;
  draft.archetypes = [
    ...draft.archetypes,
    { id: `archetype_${nextIdx}`, title: `Archetype ${nextIdx}`, priority: 10 },
  ];
}

function removeArchetype(index: number): void {
  if (!draft) return;
  draft.archetypes = draft.archetypes.filter((_, i) => i !== index);
}

// Theme helpers
function toggleTheme(enabled: boolean): void {
  if (!draft) return;
  if (enabled && !draft.theme) {
    draft.theme = { ...DEFAULT_THEME_DRAFT };
  } else if (!enabled) {
    draft.theme = undefined;
  }
}

// Optional section toggles
function toggleQa(enabled: boolean): void {
  if (!draft) return;
  if (enabled && !draft.qa) {
    draft.qa = {
      winRateBand: [0.15, 0.85],
      maxEndingShare: 0.85,
      i18nProfile: "generic",
      dedupThreshold: 0.78,
    };
    openSections.qa = true;
  } else if (!enabled) {
    draft.qa = undefined;
  }
}

function setWinRateBand(index: 0 | 1, raw: string): void {
  if (!draft?.qa) return;
  const num = Number.parseFloat(raw);
  if (!Number.isFinite(num)) return;
  const current = draft.qa.winRateBand ?? [0.15, 0.85];
  const next: [number, number] = [current[0], current[1]];
  next[index] = num;
  draft.qa.winRateBand = next;
}

function parseCsvList(raw: string): string[] | undefined {
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : undefined;
}

function addCoherenceRule(): void {
  if (!draft?.qa) return;
  const existing = draft.qa.coherenceRules ?? [];
  const nextId = `coherence_rule_${existing.length + 1}`;
  draft.qa.coherenceRules = [
    ...existing,
    {
      id: nextId,
      bgTagPrefixes: [],
      allowedChunks: [],
      severity: "error",
    },
  ];
}

function removeCoherenceRule(index: number): void {
  if (!draft?.qa?.coherenceRules) return;
  const next = draft.qa.coherenceRules.filter((_, i) => i !== index);
  draft.qa.coherenceRules = next.length > 0 ? next : undefined;
}

function toggleMedia(enabled: boolean): void {
  if (!draft) return;
  if (enabled && !draft.media) {
    draft.media = {
      sceneAspect: { width: 1, height: 1, tolerance: 0.05 },
      pixelated: false,
      maxSvgBytes: 32_768,
      maxSvgElements: 300,
      maxRasterBytes: 524_288,
      maxImageDimension: 4_096,
      maxImagePixels: 16_777_216,
      maxAudioBytes: 5_242_880,
    };
    openSections.media = true;
  } else if (!enabled) {
    draft.media = undefined;
  }
}

function toggleCharacter(enabled: boolean): void {
  if (!draft) return;
  if (enabled && !draft.character) {
    draft.character = {
      defaultMood: "neutral",
      moodRules: [],
      ageStages: [],
      rules: [],
    };
    openSections.characters = true;
  } else if (!enabled) {
    draft.character = undefined;
  }
}

function updateCharacterRules(next: CharacterLayerRule[]): void {
  if (!draft?.character) return;
  draft.character.rules = next.length > 0 ? next : undefined;
}

async function loadBuiltCharacterPacks(): Promise<void> {
  if (!slug) return;
  try {
    const u = await studioApi.getPreviewUrls(slug);
    previewUrls = u;
    const res = await fetch(u.manifestUrl);
    if (!res.ok) {
      builtCharacterPack = null;
      builtCharacterPacks = {};
      return;
    }
    const m = (await res.json()) as WorldManifest;
    previewHash = m.worldHash;
    if (m.characterPack?.path) {
      const pRes = await fetch(
        `${u.previewUrl}__pack__/${m.characterPack.path}?v=${encodeURIComponent(m.worldHash)}`,
      );
      builtCharacterPack = pRes.ok ? ((await pRes.json()) as AnyCharacterAssetManifest) : null;
    } else {
      builtCharacterPack = null;
    }
    const extra: Record<string, AnyCharacterAssetManifest> = {};
    if (m.characterPacks) {
      await Promise.all(
        Object.entries(m.characterPacks).map(async ([pid, ref]) => {
          try {
            const pRes = await fetch(
              `${u.previewUrl}__pack__/${ref.path}?v=${encodeURIComponent(m.worldHash)}`,
            );
            if (pRes.ok) extra[pid] = (await pRes.json()) as AnyCharacterAssetManifest;
          } catch {
            // ignore individual pack load errors
          }
        }),
      );
    }
    builtCharacterPacks = extra;
  } catch {
    builtCharacterPack = null;
    builtCharacterPacks = {};
  }
}

function addAgeStage(): void {
  if (!draft?.character) return;
  const stages = draft.character.ageStages ?? [];
  draft.character.ageStages = [...stages, { stage: "adult", minPhase: 1 }];
}

function removeAgeStage(index: number): void {
  if (!draft?.character?.ageStages) return;
  draft.character.ageStages = draft.character.ageStages.filter((_, i) => i !== index);
}

function addCharacterProfile(): void {
  if (!draft) return;
  const existing = draft.characterProfiles ?? {};
  let idx = Object.keys(existing).length + 1;
  let id = `pet_${idx}`;
  while (existing[id] || id === "mc") {
    idx += 1;
    id = `pet_${idx}`;
  }
  draft.characterProfiles = {
    ...existing,
    [id]: {
      defaultMood: "neutral",
      moodRules: [],
      ageStages: [],
      rules: [],
    },
  };
  activeCharProfileTab = id;
  openSections.characters = true;
}

function removeCharacterProfile(profileId: string): void {
  if (!draft?.characterProfiles) return;
  const { [profileId]: _removed, ...rest } = draft.characterProfiles;
  draft.characterProfiles = Object.keys(rest).length > 0 ? rest : undefined;
  if (activeCharProfileTab === profileId) {
    activeCharProfileTab = "mc";
  }
}

function renameCharacterProfile(oldId: string, nextRaw: string): void {
  if (!draft?.characterProfiles) return;
  const nextId = nextRaw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "_");
  if (!nextId || nextId === oldId || nextId === "mc" || draft.characterProfiles[nextId]) return;
  const next: typeof draft.characterProfiles = {};
  for (const [k, v] of Object.entries(draft.characterProfiles)) {
    next[k === oldId ? nextId : k] = v;
  }
  draft.characterProfiles = next;
  if (activeCharProfileTab === oldId) {
    activeCharProfileTab = nextId;
  }
  if (draft.cast) {
    for (const tpl of draft.cast.templates) {
      if (tpl.characterProfileId === oldId) tpl.characterProfileId = nextId;
    }
  }
}

function addProfileAgeStage(profileId: string): void {
  const cfg = draft?.characterProfiles?.[profileId];
  if (!cfg) return;
  cfg.ageStages = [...(cfg.ageStages ?? []), { stage: "adult", minPhase: 1 }];
}

function removeProfileAgeStage(profileId: string, index: number): void {
  const cfg = draft?.characterProfiles?.[profileId];
  if (!cfg?.ageStages) return;
  cfg.ageStages = cfg.ageStages.filter((_, i) => i !== index);
}

function setTemplateSlotOverridesText(tplIndex: number, raw: string): void {
  const tpl = draft?.cast?.templates[tplIndex];
  if (!tpl) return;
  const pairs = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const next: Record<string, string> = {};
  for (const pair of pairs) {
    const [slot, part] = pair.split("=").map((s) => s.trim());
    if (slot && part) next[slot] = part;
  }
  tpl.slotOverrides = Object.keys(next).length > 0 ? next : undefined;
}

function formatSlotOverrides(overrides?: Record<string, string>): string {
  if (!overrides) return "";
  return Object.entries(overrides)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");
}

function toggleIdentity(enabled: boolean): void {
  if (!draft) return;
  if (enabled && !draft.identity) {
    draft.identity = {
      weighting: "population",
      enableProseTokens: false,
      birthReveal: false,
    };
    openSections.identityPool = true;
  } else if (!enabled) {
    draft.identity = undefined;
  }
}

function toggleCountry(code: IdentityCountryCode): void {
  if (!draft?.identity) return;
  const existing = draft.identity.countries ?? [];
  if (existing.includes(code)) {
    const next = existing.filter((c) => c !== code);
    draft.identity.countries = next.length > 0 ? next : undefined;
  } else {
    draft.identity.countries = [...existing, code];
  }
}

$effect(() => {
  const current = slug;
  void workspace.worldVersion;
  if (!current) return;
  void loadWorld();
  return connectStudioEvents(
    current,
    (ev) => {
      if (ev.type === "source_changed") {
        stale = ev.stale;
        void studioApi
          .validate(current)
          .then((res) => {
            diagnostics = res.diagnostics;
          })
          .catch(() => {});
      }
      if (ev.type === "build_completed" && ev.ok) stale = false;
    },
    (conn) => {
      sseConnected = conn;
    },
  );
});
</script>

<WorldMeridian
  {slug}
  activeStage="recipe"
  subtitle="Edit world.json via structured form or Raw JSON with ETag concurrency safety"
>
  {#snippet actions()}
    <span class="badge mono">{sseConnected ? "SSE live" : "SSE offline"}</span>
    <button type="button" class="btn" disabled={Boolean(runningOp)} onclick={() => runOp("validate")}>
      {runningOp === "validate" ? "Validating..." : "Validate"}
    </button>
    <button type="button" class="btn" disabled={Boolean(runningOp)} onclick={() => runOp("simulate")}>
      {runningOp === "simulate" ? "Simulating..." : "Simulate (5000)"}
    </button>
    <button type="button" class="btn" disabled={Boolean(runningOp)} onclick={() => runOp("build")}>
      {runningOp === "build" ? "Building..." : "Build"}
    </button>
    <button type="button" class="btn btn-primary" disabled={saving || loading} onclick={handleSave}>
      {saving ? "Saving..." : isDirty ? "Save world.json *" : "Save world.json"}
    </button>
  {/snippet}
</WorldMeridian>

<div class="page">
  <div class="toolbar">
    <div class="segmented" role="tablist" aria-label="Editor mode">
      <button
        type="button"
        role="tab"
        aria-selected={mode === "form"}
        class:active={mode === "form"}
        onclick={() => switchMode("form")}
      >
        <Icon name="sliders" size={14} />
        <span>Form</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === "json"}
        class:active={mode === "json"}
        onclick={() => switchMode("json")}
      >
        <Icon name="code" size={14} />
        <span>Raw JSON</span>
      </button>
    </div>

    <div class="toolbar-meta">
      {#if mode === "form" && draft && !loading}
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          onclick={() => setAllSections(!allExpanded)}
        >
          {allExpanded ? "Collapse all" : "Expand all"}
        </button>
      {/if}
      <span class="badge mono">ETag: {etag ? etag.slice(0, 12) : "—"}</span>
      {#if isDirty}
        <span class="badge badge-warning">Unsaved changes</span>
        <button type="button" class="btn btn-ghost btn-sm" onclick={revertChanges}>Revert</button>
      {/if}
    </div>
  </div>

  {#if conflictMsg}
    <div class="banner banner-danger" role="alert">
      <span>{conflictMsg}</span>
      <button type="button" class="btn btn-sm" onclick={loadWorld}>Reload from disk</button>
    </div>
  {/if}
  {#if errorMsg}
    <div class="banner banner-danger" role="alert"><span>{errorMsg}</span></div>
  {/if}
  {#if statusMsg}
    <div
      class="banner"
      class:banner-success={statusOk}
      class:banner-danger={!statusOk}
      role={statusOk ? "status" : "alert"}
    >
      <span>{statusMsg}</span>
    </div>
  {/if}
  {#if stale}
    <div class="banner banner-warning" role="status">
      <span>Source changes detected since last build. Run Build to refresh <code class="mono">dist/</code>.</span>
    </div>
  {/if}

  <DiagnosticsPanel {diagnostics} />

  {#if loading}
    <section class="panel">
      <div class="panel-body">
        <div class="skeleton" style="height: 22px; width: 220px; margin-bottom: 12px;"></div>
        <div class="skeleton" style="height: 160px; width: 100%;"></div>
      </div>
    </section>
  {:else if mode === "json" || !draft}
    <section class="panel">
      <div class="panel-header">
        <h2>Raw world.json</h2>
        <span class="badge mono">sourceSchemaVersion: {draft?.sourceSchemaVersion ?? 1}</span>
      </div>
      <div class="editor-wrap">
        <textarea
          class="json-editor mono"
          aria-label="world.json editor"
          bind:value={jsonText}
          spellcheck="false"
        ></textarea>
        <div class="cli-hint mono">
          <span>CLI:</span>
          <code>zerostory validate "{worldDir || slug}" --json</code>
        </div>
      </div>
    </section>
  {:else}
    <!-- 1. World Identity & Locales -->
    <CollapsibleSection title="World Identity & Locales" bind:open={openSections.identity}>
      {#snippet summary()}
        {#if draft}
          <span class="badge mono">{draft.slug}</span>
          <span class="badge mono tabular">{draft.locales.join(", ")}</span>
          <span class="badge mono">v{draft.sourceSchemaVersion}</span>
        {/if}
      {/snippet}
      <div class="form-stack">
        <div class="grid-2">
          <label class="field">
            <span class="field-label">Title</span>
            <input class="input" type="text" bind:value={draft.title} placeholder="2-Night Storm Lighthouse" />
          </label>
          <label class="field">
            <span class="field-label">Slug</span>
            <input class="input mono" type="text" bind:value={draft.slug} placeholder="lighthouse-test" />
          </label>
        </div>

        <div class="grid-2">
          <label class="field">
            <span class="field-label">Default Locale</span>
            <select class="select mono" bind:value={draft.defaultLocale}>
              {#each draft.locales as loc}
                <option value={loc}>{loc}</option>
              {/each}
            </select>
          </label>
          <div class="field">
            <span class="field-label">Locales</span>
            <div class="chip-row">
              {#each draft.locales as loc}
                <span class="chip mono">
                  {loc}
                  {#if draft.locales.length > 1}
                    <button
                      type="button"
                      class="chip-remove"
                      aria-label="Remove locale {loc}"
                      onclick={() => removeLocale(loc)}
                    >
                      ×
                    </button>
                  {/if}
                </span>
              {/each}
              <div class="inline-add">
                <input
                  class="input input-compact mono"
                  type="text"
                  placeholder="th"
                  bind:value={newLocale}
                  onkeydown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addLocale();
                    }
                  }}
                />
                <button type="button" class="btn btn-sm" onclick={addLocale}>
                  <Icon name="plus" size={13} /> Add
                </button>
              </div>
            </div>
          </div>
        </div>

        <label class="field">
          <span class="field-label">Author Notes</span>
          <textarea
            class="textarea"
            rows="2"
            value={draft.authorNotes ?? ""}
            oninput={(e) => {
              if (!draft) return;
              const val = (e.currentTarget as HTMLTextAreaElement).value;
              draft.authorNotes = val === "" ? undefined : val;
            }}
            placeholder="Brief premise or design intent for this world..."
          ></textarea>
        </label>

        <label class="toggle-row">
          <input
            type="checkbox"
            checked={Boolean(draft.allowFreeText)}
            onchange={(e) => {
              if (!draft) return;
              draft.allowFreeText = (e.currentTarget as HTMLInputElement).checked;
            }}
          />
          <span>Allow free-text input</span>
          <span class="field-hint">(Warning: v2 ships no built-in free-text router)</span>
        </label>
      </div>
    </CollapsibleSection>

    <!-- 2. Pacing & Chunks -->
    <CollapsibleSection title="Pacing & Chunks" bind:open={openSections.pacing}>
      {#snippet summary()}
        {#if draft}
          <span class="badge mono">{draft.chunkStrategy}</span>
          <span class="badge tabular">{draft.ticksPerPhase} ticks × {draft.maxPhase} phases</span>
          <span class="badge tabular">{draft.chunks.length} chunk{draft.chunks.length === 1 ? "" : "s"}</span>
        {/if}
      {/snippet}
      <div class="form-stack">
        <div class="grid-3">
          <label class="field">
            <span class="field-label">Chunk Strategy</span>
            <select class="select mono" bind:value={draft.chunkStrategy}>
              <option value="single">single</option>
              <option value="by_day">by_day</option>
              <option value="by_phase">by_phase</option>
              <option value="by_chapter">by_chapter</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">Ticks per Phase</span>
            <input class="input tabular" type="number" min="1" step="1" bind:value={draft.ticksPerPhase} />
          </label>
          <label class="field">
            <span class="field-label">Max Phase</span>
            <input class="input tabular" type="number" min="1" step="1" bind:value={draft.maxPhase} />
          </label>
        </div>

        <div class="sub-list">
          <div class="sub-list-header">
            <span class="field-label">Declared Chunks</span>
            <div class="inline-add">
              <input
                class="input input-compact mono"
                type="text"
                placeholder="chunk_day3"
                bind:value={newChunkId}
                onkeydown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addChunk();
                  }
                }}
              />
              <button type="button" class="btn btn-sm" onclick={addChunk}>
                <Icon name="plus" size={13} /> Add Chunk
              </button>
            </div>
          </div>
          {#each draft.chunks as chunk, i}
            <div class="list-row">
              <input class="input mono" type="text" aria-label="Chunk {i + 1} ID" bind:value={chunk.id} />
              <span class="badge mono">
                prefetch: {Array.isArray(chunk.prefetchNext) ? chunk.prefetchNext.join(", ") || "none" : chunk.prefetchNext ? "true" : "false"}
              </span>
              {#if chunk.loadTrigger}
                <span class="badge">custom trigger</span>
              {/if}
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                aria-label="Remove chunk {chunk.id}"
                disabled={draft.chunks.length <= 1}
                onclick={() => removeChunk(i)}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          {/each}
          <span class="field-hint">Edit <code>prefetchNext</code> arrays and custom <code>loadTrigger</code> predicates in Raw JSON.</span>
        </div>
      </div>
    </CollapsibleSection>

    <!-- 3. Stats & Personality Axes -->
    <CollapsibleSection title="Stats & Personality Axes" bind:open={openSections.stats}>
      {#snippet summary()}
        {#if draft}
          <span class="badge tabular">{draft.stats.length} stat{draft.stats.length === 1 ? "" : "s"}</span>
          <span class="badge tabular">{draft.axes.length} {draft.axes.length === 1 ? "axis" : "axes"}</span>
        {/if}
      {/snippet}
      <div class="split-columns">
        <div class="sub-section form-stack">
          <div class="sub-section-header">
            <h3>Stats</h3>
            <button type="button" class="btn btn-sm" onclick={addStat}>
              <Icon name="plus" size={13} /> Add Stat
            </button>
          </div>
          <div class="metric-grid-head">
            <span>ID</span>
            <span>Label</span>
            <span>Min</span>
            <span>Init</span>
            <span>Max</span>
            <span></span>
          </div>
          {#each draft.stats as stat, i}
            <div class="metric-grid-row">
              <input class="input mono" type="text" aria-label="Stat {i + 1} ID" bind:value={stat.id} />
              <input class="input" type="text" aria-label="Stat {i + 1} label" bind:value={stat.label} />
              <input class="input tabular" type="number" aria-label="Stat {i + 1} min" bind:value={stat.min} />
              <input class="input tabular" type="number" aria-label="Stat {i + 1} initial" bind:value={stat.initial} />
              <input
                class="input tabular"
                type="number"
                aria-label="Stat {i + 1} max"
                placeholder="∞"
                value={stat.max ?? ""}
                oninput={(e) => {
                  const raw = (e.currentTarget as HTMLInputElement).value.trim();
                  if (raw === "") {
                    stat.max = undefined;
                  } else {
                    const parsed = Number(raw);
                    stat.max = Number.isFinite(parsed) ? parsed : undefined;
                  }
                }}
              />
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                aria-label="Remove stat {stat.id}"
                disabled={draft.stats.length <= 1}
                onclick={() => removeStat(i)}
              >
                <Icon name="trash" size={14} />
              </button>
            </div>
          {/each}
        </div>

        <div class="sub-section form-stack">
          <div class="sub-section-header">
            <h3>Personality Axes</h3>
            <button type="button" class="btn btn-sm" onclick={addAxis}>
              <Icon name="plus" size={13} /> Add Axis
            </button>
          </div>
          {#if draft.axes.length === 0}
            <p class="empty-note">No personality axes configured.</p>
          {:else}
            <div class="metric-grid-head">
              <span>ID</span>
              <span>Label</span>
              <span>Min</span>
              <span>Init</span>
              <span>Max</span>
              <span></span>
            </div>
            {#each draft.axes as axis, i}
              <div class="metric-grid-row">
                <input class="input mono" type="text" aria-label="Axis {i + 1} ID" bind:value={axis.id} />
                <input class="input" type="text" aria-label="Axis {i + 1} label" bind:value={axis.label} />
                <input class="input tabular" type="number" aria-label="Axis {i + 1} min" bind:value={axis.min} />
                <input class="input tabular" type="number" aria-label="Axis {i + 1} initial" bind:value={axis.initial} />
                <input class="input tabular" type="number" aria-label="Axis {i + 1} max" bind:value={axis.max} />
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  aria-label="Remove axis {axis.id}"
                  onclick={() => removeAxis(i)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            {/each}
          {/if}
        </div>
      </div>
    </CollapsibleSection>

    <!-- 4. Endings & Archetypes -->
    <CollapsibleSection title="Endings & Archetypes" bind:open={openSections.endings}>
      {#snippet summary()}
        {#if draft}
          <span class="badge tabular">{draft.endings.length} ending{draft.endings.length === 1 ? "" : "s"}</span>
          <span class="badge tabular">{draft.archetypes.length} archetype{draft.archetypes.length === 1 ? "" : "s"}</span>
          <span class="badge mono">fallback: {draft.fallbackEndingId}</span>
        {/if}
      {/snippet}
      {#snippet actions()}
        <button type="button" class="btn btn-ghost btn-sm" onclick={() => switchMode("json")}>
          <Icon name="code" size={13} /> Conditions in JSON
        </button>
      {/snippet}
      <div class="form-stack">
        <label class="field" style="max-width: 320px;">
          <span class="field-label">Fallback Ending ID</span>
          <select class="select mono" bind:value={draft.fallbackEndingId}>
            {#each draft.endings as ending}
              <option value={ending.id}>{ending.id}</option>
            {/each}
          </select>
        </label>

        <div class="ending-list">
          {#each draft.endings as ending, i}
            {@const isEndingOpen = Boolean(expandedEndings[ending.id])}
            <div class="ending-card" class:compact-collapsed={!isEndingOpen}>
              <button
                type="button"
                class="ending-toggle"
                aria-expanded={isEndingOpen}
                onclick={() => toggleEndingRow(ending.id)}
              >
                <span class="ending-chevron" class:rotated={isEndingOpen} aria-hidden="true">
                  <Icon name="chevron-right" size={13} />
                </span>
                <span class="badge mono">{ending.id}</span>
                <span class="ending-summary-title">{ending.title || "(untitled)"}</span>
                <span class="badge mono">{ending.category}</span>
                <span class="badge mono tabular">p{ending.priority}</span>
                {#if ending.secret}
                  <span class="badge badge-accent">secret</span>
                {/if}
              </button>

              {#if isEndingOpen}
                <div class="ending-details">
                  <div class="ending-top">
                    <select class="select select-compact mono" aria-label="Ending {i + 1} category" bind:value={ending.category}>
                      {#each ENDING_CATEGORIES as cat}
                        <option value={cat}>{cat}</option>
                      {/each}
                    </select>
                    <label class="inline-field">
                      <span class="field-label">Priority</span>
                      <input class="input input-num tabular" type="number" step="1" bind:value={ending.priority} />
                    </label>
                    <label class="toggle-row compact">
                      <input
                        type="checkbox"
                        checked={Boolean(ending.secret)}
                        onchange={(e) => {
                          ending.secret = (e.currentTarget as HTMLInputElement).checked;
                        }}
                      />
                      <span>Secret</span>
                    </label>
                  </div>
                  <div class="grid-2">
                    <label class="field">
                      <span class="field-label">Title</span>
                      <input class="input" type="text" bind:value={ending.title} />
                    </label>
                    <label class="field">
                      <span class="field-label">Background Tag</span>
                      <input class="input mono" type="text" bind:value={ending.bgTag} />
                    </label>
                  </div>
                  <label class="field">
                    <span class="field-label">Epilogue</span>
                    <textarea class="textarea" rows="2" bind:value={ending.epilogue}></textarea>
                  </label>
                </div>
              {/if}
            </div>
          {/each}
        </div>

        <div class="sub-list">
          <div class="sub-list-header">
            <span class="field-label">Playstyle Archetypes</span>
            <button type="button" class="btn btn-sm" onclick={addArchetype}>
              <Icon name="plus" size={13} /> Add Archetype
            </button>
          </div>
          {#if draft.archetypes.length === 0}
            <p class="empty-note">No archetypes configured.</p>
          {:else}
            {#each draft.archetypes as arch, i}
              <div class="arch-row">
                <input class="input mono" type="text" aria-label="Archetype {i + 1} ID" bind:value={arch.id} />
                <input class="input" type="text" aria-label="Archetype {i + 1} title" bind:value={arch.title} />
                <input class="input input-num tabular" type="number" aria-label="Archetype {i + 1} priority" bind:value={arch.priority} />
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  aria-label="Remove archetype {arch.id}"
                  onclick={() => removeArchetype(i)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            {/each}
          {/if}
        </div>
      </div>
    </CollapsibleSection>

    <!-- 5. Milestones & Items -->
    <CollapsibleSection title="Milestones & Items" bind:open={openSections.items}>
      {#snippet summary()}
        {#if draft}
          <span class="badge tabular">{draft.milestones?.length ?? 0} milestone{(draft.milestones?.length ?? 0) === 1 ? "" : "s"}</span>
          <span class="badge tabular">{draft.items?.length ?? 0} item{(draft.items?.length ?? 0) === 1 ? "" : "s"}</span>
        {/if}
      {/snippet}
      <div class="form-stack">
        <div class="sub-section form-stack">
          <div class="sub-section-header">
            <h3>Milestones</h3>
            <button type="button" class="btn btn-sm" onclick={addMilestone}>
              <Icon name="plus" size={13} /> Add Milestone
            </button>
          </div>
          {#if !draft.milestones || draft.milestones.length === 0}
            <p class="empty-note">No milestones configured.</p>
          {:else}
            {#each draft.milestones as m, i}
              <div class="pair-row">
                <input class="input mono" type="text" aria-label="Milestone {i + 1} ID" bind:value={m.id} />
                <input class="input" type="text" aria-label="Milestone {i + 1} label" bind:value={m.label} />
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  aria-label="Remove milestone {m.id}"
                  onclick={() => removeMilestone(i)}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            {/each}
          {/if}
        </div>

        <div class="sub-list">
          <div class="sub-section-header">
            <h3>Items &amp; Shop</h3>
            <div class="header-actions">
              <label class="inline-field">
                <span class="field-label">Actions/phase</span>
                <input
                  class="input input-num tabular"
                  type="number"
                  min="0"
                  max="20"
                  step="1"
                  placeholder="4"
                  value={draft.maxItemActionsPerPhase ?? ""}
                  oninput={(e) => {
                    if (!draft) return;
                    const raw = (e.currentTarget as HTMLInputElement).value.trim();
                    if (raw === "") {
                      draft.maxItemActionsPerPhase = undefined;
                    } else {
                      const num = Number.parseInt(raw, 10);
                      if (Number.isFinite(num)) draft.maxItemActionsPerPhase = num;
                    }
                  }}
                />
              </label>
              <button type="button" class="btn btn-sm" onclick={addItem}>
                <Icon name="plus" size={13} /> Add Item
              </button>
            </div>
          </div>
          {#if !draft.items || draft.items.length === 0}
            <p class="empty-note">No items configured.</p>
          {:else}
            {#each draft.items as item, i}
              <div class="ending-card">
                <div class="ending-top">
                  <input class="input input-compact mono" type="text" aria-label="Item {i + 1} ID" bind:value={item.id} />
                  <input class="input" style="flex: 1; min-width: 120px;" type="text" aria-label="Item {i + 1} label" bind:value={item.label} />
                  <select class="select select-compact mono" aria-label="Item {i + 1} kind" bind:value={item.kind}>
                    {#each ITEM_KINDS as k}
                      <option value={k}>{k}</option>
                    {/each}
                  </select>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    aria-label="Remove item {item.id}"
                    onclick={() => removeItem(i)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>

                <label class="field">
                  <span class="field-label">Description (optional)</span>
                  <input
                    class="input"
                    type="text"
                    placeholder="Short description shown in Possessions & Shop..."
                    value={item.description ?? ""}
                    oninput={(e) => {
                      const val = (e.currentTarget as HTMLInputElement).value;
                      item.description = val === "" ? undefined : val;
                    }}
                  />
                </label>

                <div class="grid-3">
                  <label class="field">
                    <span class="field-label">Max Stack</span>
                    <input
                      class="input tabular"
                      type="number"
                      min="1"
                      step="1"
                      placeholder={item.kind === "keepsake" ? "1" : "99"}
                      value={item.maxStack ?? ""}
                      oninput={(e) => {
                        const raw = (e.currentTarget as HTMLInputElement).value.trim();
                        if (raw === "") item.maxStack = undefined;
                        else {
                          const n = Number.parseInt(raw, 10);
                          if (Number.isFinite(n) && n >= 1) item.maxStack = n;
                        }
                      }}
                    />
                  </label>
                  <label class="field">
                    <span class="field-label">Shop Limit/Run</span>
                    <input
                      class="input tabular"
                      type="number"
                      min="1"
                      step="1"
                      placeholder="∞"
                      value={item.shopLimitPerRun ?? ""}
                      oninput={(e) => {
                        const raw = (e.currentTarget as HTMLInputElement).value.trim();
                        if (raw === "") item.shopLimitPerRun = undefined;
                        else {
                          const n = Number.parseInt(raw, 10);
                          if (Number.isFinite(n) && n >= 1) item.shopLimitPerRun = n;
                        }
                      }}
                    />
                  </label>
                  {#if item.kind === "gift"}
                    <label class="field">
                      <span class="field-label">Gift Affinity</span>
                      <input
                        class="input tabular"
                        type="number"
                        step="1"
                        placeholder="10"
                        value={item.giftAffinityDelta ?? ""}
                        oninput={(e) => {
                          const raw = (e.currentTarget as HTMLInputElement).value.trim();
                          if (raw === "") item.giftAffinityDelta = undefined;
                          else {
                            const n = Number(raw);
                            if (Number.isFinite(n)) item.giftAffinityDelta = n;
                          }
                        }}
                      />
                    </label>
                  {/if}
                </div>

                <div class="ending-top">
                  <label class="toggle-row compact">
                    <input
                      type="checkbox"
                      checked={Boolean(item.price)}
                      onchange={(e) => toggleItemPrice(i, (e.currentTarget as HTMLInputElement).checked)}
                    />
                    <span>Sold in Shop</span>
                  </label>
                  {#if item.price}
                    <select class="select select-compact mono" aria-label="Item {i + 1} price stat" bind:value={item.price.stat}>
                      {#each draft.stats as st}
                        <option value={st.id}>{st.id}</option>
                      {/each}
                    </select>
                    <input
                      class="input input-num tabular"
                      type="number"
                      min="1"
                      step="1"
                      aria-label="Item {i + 1} price amount"
                      bind:value={item.price.amount}
                    />
                  {/if}
                  <button type="button" class="btn btn-ghost btn-sm" onclick={() => switchMode("json")}>
                    <Icon name="code" size={12} /> Effects ({(item.useEffects?.length ?? 0) + (item.giftEffects?.length ?? 0) + (item.onAcquire?.length ?? 0)})
                  </button>
                </div>
              </div>
            {/each}
          {/if}
        </div>
      </div>
    </CollapsibleSection>

    <!-- 6. Theme, Media & Audio -->
    <CollapsibleSection title="Theme, Media & Audio" bind:open={openSections.media}>
      {#snippet summary()}
        {#if draft}
          {#if draft.theme}
            <span class="mini-swatches" aria-label="4 theme colors">
              {#each [draft.theme.surface, draft.theme.ink, draft.theme.accent, draft.theme.secondary] as hex}
                <span class="mini-swatch" style="background: {hex};" title={hex}></span>
              {/each}
            </span>
          {/if}
          <span class="badge mono tabular">
            {draft.media ? `${draft.media.sceneAspect.width}:${draft.media.sceneAspect.height}` : "1:1 default"}
          </span>
          {#if draft.audio?.generator}
            <span class="badge mono">synth · {draft.audio.generator.tracks.length} tracks</span>
          {:else if draft.audio?.tracks}
            <span class="badge mono">{Object.keys(draft.audio.tracks).length} audio</span>
          {/if}
        {/if}
      {/snippet}
      <div class="split-columns">
        <div class="sub-section form-stack">
          <div class="sub-section-header">
            <h3>Color Theme</h3>
            <label class="toggle-row compact">
              <input
                type="checkbox"
                checked={Boolean(draft.theme)}
                onchange={(e) => toggleTheme((e.currentTarget as HTMLInputElement).checked)}
              />
              <span>Custom theme</span>
            </label>
          </div>
          {#if !draft.theme}
            <p class="empty-note">Using built-in WCAG-verified default theme.</p>
          {:else}
            <div class="swatch-grid">
              {#each (["surface", "ink", "accent", "secondary"] as const) as token}
                <div class="swatch-item">
                  <span class="field-label">{token}</span>
                  <input
                    class="color-picker"
                    type="color"
                    aria-label="Theme {token} color picker"
                    value={draft.theme[token]}
                    oninput={(e) => {
                      if (draft?.theme) {
                        draft.theme[token] = (e.currentTarget as HTMLInputElement).value.toUpperCase();
                      }
                    }}
                  />
                  <input
                    class="input input-hex mono"
                    type="text"
                    aria-label="Theme {token} hex"
                    value={draft.theme[token]}
                    oninput={(e) => {
                      if (draft?.theme) {
                        draft.theme[token] = (e.currentTarget as HTMLInputElement).value;
                      }
                    }}
                  />
                </div>
              {/each}
            </div>
            {@const baseWcag = summarizeThemeWcag(draft.theme)}
            <div
              class="wcag-card"
              style="background: {baseWcag.resolved.surface}; color: {baseWcag.resolved.ink}; border-color: {baseWcag.resolved.rule};"
            >
              <div class="wcag-card-head">
                <strong>Base Theme ({baseWcag.resolved.isDark ? "Dark" : "Light"})</strong>
                <span class="wcag-pill" class:pass={baseWcag.passAll} class:fail={!baseWcag.passAll}>
                  {baseWcag.passAll ? "WCAG AA Pass" : "WCAG Contrast Warning"}
                </span>
              </div>
              <div class="wcag-metrics mono tabular">
                <span class="wcag-metric" class:fail={!baseWcag.ink.pass}>
                  Ink {baseWcag.ink.ratioText} {baseWcag.ink.pass ? "AA" : "<4.5"}
                </span>
                <span class="wcag-metric" class:fail={!baseWcag.accent.pass} style="color: {baseWcag.resolved.accent};">
                  Accent {baseWcag.accent.ratioText} {baseWcag.accent.pass ? "AA" : "<3.0"}
                </span>
                <span class="wcag-metric" class:fail={!baseWcag.secondary.pass} style="color: {baseWcag.resolved.secondary};">
                  Secondary {baseWcag.secondary.ratioText} {baseWcag.secondary.pass ? "AA" : "<3.0"}
                </span>
              </div>
            </div>
          {/if}
          {#if draft.themeRules && draft.themeRules.length > 0}
            <div class="theme-rules-wcag">
              <div class="sub-section-header">
                <span class="field-label">Dynamic Theme Rules ({draft.themeRules.length})</span>
              </div>
              {#each draft.themeRules as rule, rIdx}
                {@const ruleWcag = summarizeThemeWcag(rule.theme)}
                <div
                  class="wcag-card compact"
                  style="background: {ruleWcag.resolved.surface}; color: {ruleWcag.resolved.ink}; border-color: {ruleWcag.resolved.rule};"
                >
                  <div class="wcag-card-head">
                    <span class="mono">{rule.id} · {ruleWcag.resolved.isDark ? "Dark" : "Light"}</span>
                    <span class="wcag-pill" class:pass={ruleWcag.passAll} class:fail={!ruleWcag.passAll}>
                      {ruleWcag.passAll ? "AA Pass" : "Check Contrast"}
                    </span>
                  </div>
                  <div class="wcag-swatches-inline">
                    {#each (["surface", "ink", "accent", "secondary"] as const) as tok}
                      <label class="rule-swatch-mini">
                        <input
                          type="color"
                          aria-label="Rule {rIdx + 1} {tok}"
                          value={rule.theme[tok]}
                          oninput={(e) => {
                            if (draft?.themeRules?.[rIdx]) {
                              draft.themeRules[rIdx].theme[tok] = (e.currentTarget as HTMLInputElement).value.toUpperCase();
                            }
                          }}
                        />
                        <span class="mono">{tok}</span>
                      </label>
                    {/each}
                  </div>
                  <div class="wcag-metrics mono tabular">
                    <span class="wcag-metric" class:fail={!ruleWcag.ink.pass}>
                      Ink {ruleWcag.ink.ratioText}
                    </span>
                    <span class="wcag-metric" class:fail={!ruleWcag.accent.pass} style="color: {ruleWcag.resolved.accent};">
                      Accent {ruleWcag.accent.ratioText}
                    </span>
                    <span class="wcag-metric" class:fail={!ruleWcag.secondary.pass} style="color: {ruleWcag.resolved.secondary};">
                      Sec {ruleWcag.secondary.ratioText}
                    </span>
                  </div>
                </div>
              {/each}
            </div>
          {/if}
        </div>

        <div class="sub-section form-stack">
          <div class="sub-section-header">
            <h3>Scene Media &amp; Audio</h3>
            <label class="toggle-row compact">
              <input
                type="checkbox"
                checked={Boolean(draft.media)}
                onchange={(e) => toggleMedia((e.currentTarget as HTMLInputElement).checked)}
              />
              <span>Custom media config</span>
            </label>
          </div>
          {#if draft.media}
            <div class="grid-3">
              <label class="field">
                <span class="field-label">Aspect W</span>
                <input class="input tabular" type="number" min="0.1" step="0.1" bind:value={draft.media.sceneAspect.width} />
              </label>
              <label class="field">
                <span class="field-label">Aspect H</span>
                <input class="input tabular" type="number" min="0.1" step="0.1" bind:value={draft.media.sceneAspect.height} />
              </label>
              <label class="field">
                <span class="field-label">Tolerance</span>
                <input class="input tabular" type="number" min="0" max="1" step="0.01" bind:value={draft.media.sceneAspect.tolerance} />
              </label>
            </div>
            <label class="toggle-row">
              <input
                type="checkbox"
                checked={Boolean(draft.media.pixelated)}
                onchange={(e) => {
                  if (!draft?.media) return;
                  draft.media.pixelated = (e.currentTarget as HTMLInputElement).checked;
                }}
              />
              <span>Pixelated rendering</span>
            </label>
          {:else}
            <p class="empty-note">Using default 1:1 scene aspect and asset limits.</p>
          {/if}

          <div class="audio-summary">
            <span class="field-label">Audio</span>
            {#if draft.audio?.generator}
              <span class="badge mono">
                synth · {draft.audio.generator.tracks.length} tracks · {draft.audio.generator.sampleRate} Hz
              </span>
            {:else if draft.audio?.tracks}
              <span class="badge mono">{Object.keys(draft.audio.tracks).length} custom tracks</span>
            {:else}
              <span class="badge">Not configured</span>
            {/if}
            <button type="button" class="btn btn-ghost btn-sm" onclick={() => switchMode("json")}>
              Edit in JSON
            </button>
          </div>
        </div>
      </div>
    </CollapsibleSection>

    <!-- 7. QA Thresholds -->
    <CollapsibleSection title="QA & Simulation Thresholds" bind:open={openSections.qa}>
      {#snippet summary()}
        {#if draft?.qa}
          <span class="badge badge-success">Custom</span>
          <span class="badge mono tabular">
            win {Math.round((draft.qa.winRateBand?.[0] ?? 0.15) * 100)}–{Math.round((draft.qa.winRateBand?.[1] ?? 0.85) * 100)}%
          </span>
        {:else}
          <span class="badge">Defaults</span>
        {/if}
      {/snippet}
      {#snippet actions()}
        <label class="toggle-row compact">
          <input
            type="checkbox"
            checked={Boolean(draft?.qa)}
            onchange={(e) => toggleQa((e.currentTarget as HTMLInputElement).checked)}
          />
          <span>Custom QA</span>
        </label>
      {/snippet}
      {#if draft.qa}
        <div class="grid-4">
          <label class="field">
            <span class="field-label">Win Rate Min</span>
            <input
              class="input tabular"
              type="number"
              min="0"
              max="1"
              step="0.05"
              value={draft.qa.winRateBand?.[0] ?? 0.15}
              oninput={(e) => setWinRateBand(0, (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label class="field">
            <span class="field-label">Win Rate Max</span>
            <input
              class="input tabular"
              type="number"
              min="0"
              max="1"
              step="0.05"
              value={draft.qa.winRateBand?.[1] ?? 0.85}
              oninput={(e) => setWinRateBand(1, (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label class="field">
            <span class="field-label">Max Ending Share</span>
            <input
              class="input tabular"
              type="number"
              min="0"
              max="1"
              step="0.05"
              value={draft.qa.maxEndingShare ?? ""}
              oninput={(e) => {
                if (!draft?.qa) return;
                const num = Number.parseFloat((e.currentTarget as HTMLInputElement).value);
                draft.qa.maxEndingShare = Number.isFinite(num) ? num : undefined;
              }}
            />
          </label>
          <label class="field">
            <span class="field-label">Dedup Threshold</span>
            <input
              class="input tabular"
              type="number"
              min="0"
              max="1"
              step="0.01"
              value={draft.qa.dedupThreshold ?? ""}
              oninput={(e) => {
                if (!draft?.qa) return;
                const num = Number.parseFloat((e.currentTarget as HTMLInputElement).value);
                if (Number.isFinite(num)) draft.qa.dedupThreshold = num;
              }}
            />
          </label>
        </div>
        <div style="margin-top: 12px; max-width: 240px;">
          <label class="field">
            <span class="field-label">i18n Profile</span>
            <select
              class="select mono"
              value={draft.qa.i18nProfile ?? "generic"}
              onchange={(e) => {
                if (!draft?.qa) return;
                draft.qa.i18nProfile = (e.currentTarget as HTMLSelectElement)
                  .value as "generic" | "mobile-compact";
              }}
            >
              <option value="generic">generic</option>
              <option value="mobile-compact">mobile-compact</option>
            </select>
          </label>
        </div>

        <div class="form-stack" style="margin-top: 16px; padding-top: 14px; border-top: 1px solid var(--border-subtle, #2a2f3a);">
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px;">
            <div>
              <span class="field-label">Coherence Guardrails</span>
              <span class="field-hint">Enforce era/chunk asset prefixes and global stat/flag guards in Validate.</span>
            </div>
            <button type="button" class="btn btn-sm" onclick={addCoherenceRule}>
              <Icon name="plus" size={13} /> Add Rule
            </button>
          </div>
          {#if draft.qa.coherenceRules && draft.qa.coherenceRules.length > 0}
            {#each draft.qa.coherenceRules as rule, rIdx (rIdx)}
              <div class="subcard" style="padding: 10px 12px; border: 1px solid var(--border-subtle, #2a2f3a); border-radius: 8px; display: flex; flex-direction: column; gap: 8px;">
                <div class="field-grid-3">
                  <label class="field">
                    <span class="field-label">Rule ID</span>
                    <input
                      class="input mono"
                      type="text"
                      value={rule.id}
                      oninput={(e) => {
                        rule.id = (e.currentTarget as HTMLInputElement).value;
                      }}
                    />
                  </label>
                  <label class="field">
                    <span class="field-label">Severity</span>
                    <select
                      class="select mono"
                      value={rule.severity ?? "error"}
                      onchange={(e) => {
                        rule.severity = (e.currentTarget as HTMLSelectElement).value as "error" | "warning";
                      }}
                    >
                      <option value="error">error</option>
                      <option value="warning">warning</option>
                    </select>
                  </label>
                  <div style="display: flex; align-items: flex-end; justify-content: flex-end;">
                    <button type="button" class="btn btn-sm btn-ghost" onclick={() => removeCoherenceRule(rIdx)}>
                      Remove
                    </button>
                  </div>
                </div>
                <div class="field-grid-3">
                  <label class="field">
                    <span class="field-label">bgTag Prefixes (CSV)</span>
                    <input
                      class="input mono"
                      type="text"
                      placeholder="bg_1688_, bg_past_"
                      value={(rule.bgTagPrefixes ?? []).join(", ")}
                      oninput={(e) => {
                        rule.bgTagPrefixes = parseCsvList((e.currentTarget as HTMLInputElement).value);
                      }}
                    />
                  </label>
                  <label class="field">
                    <span class="field-label">audioTag Prefixes (CSV)</span>
                    <input
                      class="input mono"
                      type="text"
                      placeholder="bgm_1688_"
                      value={(rule.audioTagPrefixes ?? []).join(", ")}
                      oninput={(e) => {
                        rule.audioTagPrefixes = parseCsvList((e.currentTarget as HTMLInputElement).value);
                      }}
                    />
                  </label>
                  <label class="field">
                    <span class="field-label">Allowed Chunks (CSV)</span>
                    <input
                      class="input mono"
                      type="text"
                      placeholder="01_past_ayutthaya"
                      value={(rule.allowedChunks ?? []).join(", ")}
                      oninput={(e) => {
                        rule.allowedChunks = parseCsvList((e.currentTarget as HTMLInputElement).value);
                      }}
                    />
                  </label>
                </div>
                <div class="field-grid-3">
                  <label class="field">
                    <span class="field-label">Global Require Stat</span>
                    <select
                      class="select mono"
                      value={rule.requireStatEquals?.stat ?? ""}
                      onchange={(e) => {
                        const statId = (e.currentTarget as HTMLSelectElement).value;
                        if (!statId) {
                          rule.requireStatEquals = undefined;
                        } else {
                          rule.requireStatEquals = {
                            stat: statId,
                            value: rule.requireStatEquals?.value ?? 1,
                          };
                        }
                      }}
                    >
                      <option value="">None</option>
                      {#each draft.stats as st}
                        <option value={st.id}>{st.id}</option>
                      {/each}
                    </select>
                  </label>
                  <label class="field">
                    <span class="field-label">Stat Value</span>
                    <input
                      class="input mono"
                      type="number"
                      disabled={!rule.requireStatEquals}
                      value={rule.requireStatEquals?.value ?? ""}
                      oninput={(e) => {
                        if (!rule.requireStatEquals) return;
                        const num = Number.parseFloat((e.currentTarget as HTMLInputElement).value);
                        if (Number.isFinite(num)) {
                          rule.requireStatEquals = { ...rule.requireStatEquals, value: num };
                        }
                      }}
                    />
                  </label>
                  <label class="field">
                    <span class="field-label">Require Flag (optional)</span>
                    <input
                      class="input mono"
                      type="text"
                      placeholder="flag_job_rider"
                      value={rule.requireFlag ?? ""}
                      oninput={(e) => {
                        const val = (e.currentTarget as HTMLInputElement).value.trim();
                        rule.requireFlag = val || undefined;
                      }}
                    />
                  </label>
                </div>
              </div>
            {/each}
          {:else}
            <p class="empty-note">No coherence rules configured.</p>
          {/if}
        </div>
      {:else}
        <p class="empty-note">Using default harness QA thresholds.</p>
      {/if}
    </CollapsibleSection>

    <!-- 8. Reactive Characters -->
    {@const charProfileCount = (draft.character ? 1 : 0) + Object.keys(draft.characterProfiles ?? {}).length}
    <CollapsibleSection title="Reactive Characters" bind:open={openSections.characters}>
      {#snippet summary()}
        {#if charProfileCount > 0}
          <span class="badge badge-success tabular">{charProfileCount} profile{charProfileCount === 1 ? "" : "s"}</span>
        {:else}
          <span class="badge">Off</span>
        {/if}
      {/snippet}
      {#snippet actions()}
        <button type="button" class="btn btn-sm" onclick={addCharacterProfile}>
          <Icon name="plus" size={13} /> Add Profile
        </button>
      {/snippet}
      <div class="form-stack">
        <div class="profile-tab-bar" role="tablist" aria-label="Reactive character profiles">
          <button
            type="button"
            role="tab"
            class="btn btn-sm"
            class:btn-primary={activeCharProfileTab === "mc"}
            aria-selected={activeCharProfileTab === "mc"}
            onclick={() => (activeCharProfileTab = "mc")}
          >
            MC (Default){draft.character ? "" : " · off"}
          </button>
          {#each Object.keys(draft.characterProfiles ?? {}) as pid (pid)}
            <button
              type="button"
              role="tab"
              class="btn btn-sm mono"
              class:btn-primary={activeCharProfileTab === pid}
              aria-selected={activeCharProfileTab === pid}
              onclick={() => (activeCharProfileTab = pid)}
            >
              {pid}
            </button>
          {/each}
        </div>

        {#if activeCharProfileTab === "mc"}
          <label class="toggle-row compact">
            <input
              type="checkbox"
              checked={Boolean(draft.character)}
              onchange={(e) => toggleCharacter((e.currentTarget as HTMLInputElement).checked)}
            />
            <span>Enable MC Reactive Character (human Cast templates can reuse <code class="mono">mc</code>)</span>
          </label>
        {/if}

        {#if activeCharProfileTab === "mc" && draft.character}
          {#if !hasCharacterPack}
            <div class="banner banner-warning" role="status">
              <span>
                Missing character pack: <code class="mono">{draft.character.packPath || "assets/characters"}/pack.json</code> (or <code class="mono">default.&lt;ext&gt;</code>) was not found.
                {#if !draft.character.generator}
                  Select a DiceBear Generator below or run <code class="mono">zerostory generate characters</code>.
                {/if}
              </span>
              {#if draft.character.generator}
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  disabled={Boolean(generatingProfile) || saving}
                  onclick={() => handleGenerateCharacters("mc")}
                >
                  {generatingProfile === "mc" ? "Generating..." : "Generate Pack"}
                </button>
              {/if}
            </div>
          {/if}

          <div class="grid-2">
            <label class="field">
              <span class="field-label">Default Mood</span>
              <select
                class="select mono"
                value={draft.character.defaultMood ?? "neutral"}
                onchange={(e) => {
                  if (!draft?.character) return;
                  draft.character.defaultMood = (e.currentTarget as HTMLSelectElement)
                    .value as CharacterMood;
                }}
              >
                {#each CHARACTER_MOODS as mood}
                  <option value={mood}>{mood}</option>
                {/each}
              </select>
            </label>
            <label class="field">
              <span class="field-label">Pack Path (optional)</span>
              <input
                class="input mono"
                type="text"
                value={draft.character.packPath ?? ""}
                oninput={(e) => {
                  if (!draft?.character) return;
                  const val = (e.currentTarget as HTMLInputElement).value;
                  draft.character.packPath = val === "" ? undefined : val;
                }}
                placeholder="assets/characters"
              />
            </label>
          </div>

          <div class="grid-3">
            <label class="field">
              <span class="field-label">DiceBear Generator</span>
              <select
                class="select mono"
                aria-label="MC DiceBear style"
                value={draft.character.generator?.styleId ?? ""}
                onchange={(e) => {
                  if (!draft?.character) return;
                  const val = (e.currentTarget as HTMLSelectElement).value;
                  if (val === "") {
                    draft.character.generator = undefined;
                  } else {
                    draft.character.generator = {
                      kind: "dicebear",
                      styleId: val as CharacterStyleId,
                      seed: draft.character.generator?.seed ?? draft.slug,
                    };
                  }
                }}
              >
                <option value="">None (static pack)</option>
                {#each CHARACTER_STYLE_IDS as styleId}
                  <option value={styleId}>{styleId}</option>
                {/each}
              </select>
            </label>
            {#if draft.character.generator}
              <label class="field">
                <span class="field-label">Generator Seed</span>
                <input
                  class="input mono"
                  type="text"
                  aria-label="MC DiceBear seed"
                  bind:value={draft.character.generator.seed}
                />
              </label>
              <label class="field">
                <span class="field-label">Variants</span>
                <input
                  class="input tabular"
                  type="number"
                  min="1"
                  max="16"
                  step="1"
                  aria-label="MC DiceBear variants"
                  value={draft.character.generator.variants ?? 1}
                  oninput={(e) => {
                    if (!draft?.character?.generator) return;
                    const n = Number((e.currentTarget as HTMLInputElement).value);
                    draft.character.generator.variants = Number.isFinite(n)
                      ? Math.max(1, Math.min(16, Math.trunc(n)))
                      : 1;
                  }}
                />
              </label>
            {/if}
          </div>
          {#if draft.character.generator}
            <div class="gen-action-row">
              <button
                type="button"
                class="btn btn-sm"
                class:btn-primary={!hasCharacterPack}
                disabled={Boolean(generatingProfile) || saving}
                onclick={() => handleGenerateCharacters("mc")}
              >
                <Icon name="bolt" size={13} />
                <span>{generatingProfile === "mc" ? "Generating MC Pack..." : hasCharacterPack ? "Regenerate MC Pack" : "Generate MC Pack"}</span>
              </button>
              <span class="field-hint">Writes DiceBear SVGs + <code class="mono">pack.json</code> and rebuilds preview.</span>
            </div>
          {/if}

          <CharacterRulesEditor
            rules={draft.character.rules ?? []}
            onChange={updateCharacterRules}
            stats={draft.stats}
            axes={draft.axes}
            items={draft.items ?? []}
            {characterPack}
          />

          <div class="sub-list">
            <div class="sub-list-header">
              <span class="field-label">Age Stages</span>
              <button type="button" class="btn btn-sm" onclick={addAgeStage}>
                <Icon name="plus" size={13} /> Add Stage
              </button>
            </div>
            {#if !draft.character.ageStages || draft.character.ageStages.length === 0}
              <p class="empty-note">No phase-based age stages.</p>
            {:else}
              <datalist id="mc-age-stage-options">
                {#each CHARACTER_AGE_STAGES as s}
                  <option value={s}></option>
                {/each}
              </datalist>
              {#each draft.character.ageStages as st, i}
                <div class="pair-row">
                  <input
                    class="input mono"
                    type="text"
                    list="mc-age-stage-options"
                    aria-label="Age stage {i + 1}"
                    bind:value={st.stage}
                  />
                  <input
                    class="input tabular"
                    type="number"
                    min="1"
                    step="1"
                    aria-label="Age stage {i + 1} minPhase"
                    bind:value={st.minPhase}
                  />
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    aria-label="Remove age stage {i + 1}"
                    onclick={() => removeAgeStage(i)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              {/each}
            {/if}
          </div>

          <div class="audio-summary">
            <span class="field-label">Mood Rules (v1)</span>
            <span class="badge tabular">{draft.character.moodRules.length} mood</span>
            <button type="button" class="btn btn-ghost btn-sm" onclick={() => switchMode("json")}>
              Edit mood rules in JSON
            </button>
          </div>
        {:else if activeCharProfileTab === "mc"}
          <p class="empty-note">Disabled. Enable MC Reactive Character above, or click <strong>Add Profile</strong> to create a profile for pets or non-human Cast types.</p>
        {:else if draft.characterProfiles?.[activeCharProfileTab]}
          {@const profileId = activeCharProfileTab}
          {@const profileCfg = draft.characterProfiles[profileId]}
          {@const packMeta = characterPacks[profileId]}
          {#if profileCfg}
          <div class="ending-top">
            <label class="field" style="flex: 0 0 150px;">
              <span class="field-label">Profile ID</span>
              <input
                class="input mono"
                type="text"
                aria-label="Profile ID {profileId}"
                value={profileId}
                onchange={(e) =>
                  renameCharacterProfile(profileId, (e.currentTarget as HTMLInputElement).value)}
              />
            </label>
            <label class="field" style="flex: 0 0 130px;">
              <span class="field-label">Default Mood</span>
              <select
                class="select mono"
                aria-label="Profile {profileId} default mood"
                value={profileCfg.defaultMood ?? "neutral"}
                onchange={(e) => {
                  profileCfg.defaultMood = (e.currentTarget as HTMLSelectElement)
                    .value as CharacterMood;
                }}
              >
                {#each CHARACTER_MOODS as mood}
                  <option value={mood}>{mood}</option>
                {/each}
              </select>
            </label>
            <label class="field" style="flex: 1; min-width: 140px;">
              <span class="field-label">Pack Path (optional)</span>
              <input
                class="input mono"
                type="text"
                placeholder="assets/characters/{profileId}"
                aria-label="Profile {profileId} pack path"
                value={profileCfg.packPath ?? ""}
                oninput={(e) => {
                  const val = (e.currentTarget as HTMLInputElement).value;
                  profileCfg.packPath = val === "" ? undefined : val;
                }}
              />
            </label>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              style="align-self: flex-end;"
              aria-label="Remove profile {profileId}"
              onclick={() => removeCharacterProfile(profileId)}
            >
              <Icon name="trash" size={14} /> Remove
            </button>
          </div>

          {#if !packMeta || !packMeta.hasPack}
            <div class="banner banner-warning" role="status">
              <span>
                Missing character pack: <code class="mono">{profileCfg.packPath || `assets/characters/${profileId}`}/pack.json</code> (or <code class="mono">default.&lt;ext&gt;</code>) was not found.
                {#if !profileCfg.generator}
                  Select a DiceBear Generator below or run <code class="mono">zerostory generate characters --profile {profileId}</code>.
                {/if}
              </span>
              {#if profileCfg.generator}
                <button
                  type="button"
                  class="btn btn-sm btn-primary"
                  disabled={Boolean(generatingProfile) || saving}
                  onclick={() => handleGenerateCharacters(profileId)}
                >
                  {generatingProfile === profileId ? "Generating..." : "Generate Pack"}
                </button>
              {/if}
            </div>
          {/if}

          <div class="grid-3">
            <label class="field">
              <span class="field-label">DiceBear Generator</span>
              <select
                class="select mono"
                aria-label="Profile {profileId} DiceBear style"
                value={profileCfg.generator?.styleId ?? ""}
                onchange={(e) => {
                  const val = (e.currentTarget as HTMLSelectElement).value;
                  if (val === "") {
                    profileCfg.generator = undefined;
                  } else {
                    profileCfg.generator = {
                      kind: "dicebear",
                      styleId: val as CharacterStyleId,
                      seed: profileCfg.generator?.seed ?? `${draft?.slug ?? "world"}-${profileId}`,
                    };
                  }
                }}
              >
                <option value="">None (static pack)</option>
                {#each CHARACTER_STYLE_IDS as styleId}
                  <option value={styleId}>{styleId}</option>
                {/each}
              </select>
            </label>
            {#if profileCfg.generator}
              <label class="field">
                <span class="field-label">Generator Seed</span>
                <input
                  class="input mono"
                  type="text"
                  aria-label="Profile {profileId} DiceBear seed"
                  bind:value={profileCfg.generator.seed}
                />
              </label>
              <label class="field">
                <span class="field-label">Variants</span>
                <input
                  class="input tabular"
                  type="number"
                  min="1"
                  max="16"
                  step="1"
                  aria-label="Profile {profileId} DiceBear variants"
                  value={profileCfg.generator.variants ?? 1}
                  oninput={(e) => {
                    if (!profileCfg.generator) return;
                    const n = Number((e.currentTarget as HTMLInputElement).value);
                    profileCfg.generator.variants = Number.isFinite(n)
                      ? Math.max(1, Math.min(16, Math.trunc(n)))
                      : 1;
                  }}
                />
              </label>
            {/if}
          </div>
          {#if profileCfg.generator}
            <div class="gen-action-row">
              <button
                type="button"
                class="btn btn-sm"
                class:btn-primary={!packMeta?.hasPack}
                disabled={Boolean(generatingProfile) || saving}
                onclick={() => handleGenerateCharacters(profileId)}
              >
                <Icon name="bolt" size={13} />
                <span>{generatingProfile === profileId ? `Generating ${profileId} Pack...` : packMeta?.hasPack ? `Regenerate ${profileId} Pack` : `Generate ${profileId} Pack`}</span>
              </button>
              <span class="field-hint">Writes DiceBear SVGs + <code class="mono">pack.json</code> and rebuilds preview.</span>
            </div>
          {/if}

          <CharacterRulesEditor
            rules={profileCfg.rules ?? []}
            onChange={(next) => {
              profileCfg.rules = next.length > 0 ? next : undefined;
            }}
            stats={draft.stats}
            axes={draft.axes}
            items={draft.items ?? []}
            characterPack={packMeta?.pack}
            titleLabel={`characterProfiles.${profileId}.rules[]`}
          />

          <div class="sub-list">
            <div class="sub-list-header">
              <span class="field-label">Age Stages (optional — 0, 2, or N stages)</span>
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => addProfileAgeStage(profileId)}
              >
                <Icon name="plus" size={13} /> Add Stage
              </button>
            </div>
            {#if !profileCfg.ageStages || profileCfg.ageStages.length === 0}
              <p class="empty-note">No age stages (static / non-aging profile).</p>
            {:else}
              {#each profileCfg.ageStages as st, stIdx}
                <div class="pair-row">
                  <input
                    class="input mono"
                    type="text"
                    placeholder="puppy / adult"
                    aria-label="Profile {profileId} stage {stIdx + 1}"
                    bind:value={st.stage}
                  />
                  <input
                    class="input tabular"
                    type="number"
                    min="1"
                    step="1"
                    aria-label="Profile {profileId} stage {stIdx + 1} minPhase"
                    bind:value={st.minPhase}
                  />
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    aria-label="Remove profile {profileId} stage {stIdx + 1}"
                    onclick={() => removeProfileAgeStage(profileId, stIdx)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              {/each}
            {/if}
          </div>
          {/if}
        {/if}

        {#if previewUrls && (builtCharacterPack || Object.keys(builtCharacterPacks).length > 0)}
          <CharacterRigPreview
            world={draft}
            pack={builtCharacterPack}
            packs={builtCharacterPacks}
            packBaseUrl="{previewUrls.previewUrl}__pack__"
            cacheBust={previewHash}
            activeProfileId={activeCharProfileTab}
          />
        {/if}
      </div>
    </CollapsibleSection>

    <!-- 9. Identity Pool -->
    <CollapsibleSection title="Identity Pool" bind:open={openSections.identityPool}>
      {#snippet summary()}
        {#if draft?.identity}
          <span class="badge badge-success">On</span>
          <span class="badge mono">{draft.identity.weighting ?? "population"}</span>
          {#if draft.identity.birthReveal}
            <span class="badge mono">birth reveal</span>
          {/if}
          <span class="badge mono">
            {draft.identity.countries?.length ? `${draft.identity.countries.length} countries` : "all countries"}
          </span>
        {:else}
          <span class="badge">Off</span>
        {/if}
      {/snippet}
      {#snippet actions()}
        <label class="toggle-row compact">
          <input
            type="checkbox"
            checked={Boolean(draft?.identity)}
            onchange={(e) => toggleIdentity((e.currentTarget as HTMLInputElement).checked)}
          />
          <span>Enable</span>
        </label>
      {/snippet}
      <div class="form-stack">
        {#if draft.identity}
          <label class="field" style="max-width: 260px;">
            <span class="field-label">Weighting</span>
            <select
              class="select mono"
              value={draft.identity.weighting ?? "population"}
              onchange={(e) => {
                if (!draft?.identity) return;
                draft.identity.weighting = (e.currentTarget as HTMLSelectElement)
                  .value as "population" | "uniform";
              }}
            >
              <option value="population">population</option>
              <option value="uniform">uniform</option>
            </select>
          </label>
          <label class="toggle-row">
            <input
              type="checkbox"
              checked={Boolean(draft.identity.enableProseTokens)}
              onchange={(e) => {
                if (!draft?.identity) return;
                draft.identity.enableProseTokens = (e.currentTarget as HTMLInputElement).checked;
              }}
            />
            <span>Enable prose tokens</span>
            <span class="field-hint"><code>{"{{persona.name}}"}</code></span>
          </label>
          <label class="toggle-row">
            <input
              type="checkbox"
              checked={Boolean(draft.identity.birthReveal)}
              onchange={(e) => {
                if (!draft?.identity) return;
                draft.identity.birthReveal = (e.currentTarget as HTMLInputElement).checked;
              }}
            />
            <span>Show Birth Reveal card before Turn 1</span>
            <span class="field-hint">Displays rolled origin, job odds &amp; Reroll Life button</span>
          </label>
          <div class="field">
            <span class="field-label">
              Countries
              <span class="field-hint">({draft.identity.countries?.length ? `${draft.identity.countries.length} selected` : "all"})</span>
            </span>
            <div class="country-grid">
              {#each IDENTITY_COUNTRY_CODES as code}
                <button
                  type="button"
                  class="country-chip mono"
                  class:selected={Boolean(draft.identity.countries?.includes(code))}
                  onclick={() => toggleCountry(code)}
                >
                  {code}
                </button>
              {/each}
            </div>
          </div>
        {:else}
          <p class="empty-note">Disabled. Enable to configure deterministic player identity pools.</p>
        {/if}
      </div>
    </CollapsibleSection>

    <!-- 10. Procedural Cast & Relationships -->
    <CollapsibleSection title="Procedural Cast & Relationships" bind:open={openSections.cast}>
      {#snippet summary()}
        {#if draft?.cast}
          <span class="badge badge-success">On</span>
          <span class="badge tabular">{draft.cast.templates.length} template{draft.cast.templates.length === 1 ? "" : "s"}</span>
          <span class="badge tabular">{draft.cast.actions.length} action{draft.cast.actions.length === 1 ? "" : "s"}</span>
        {:else}
          <span class="badge">Off</span>
        {/if}
      {/snippet}
      {#snippet actions()}
        <label class="toggle-row compact">
          <input
            type="checkbox"
            checked={Boolean(draft?.cast)}
            onchange={(e) => toggleCast((e.currentTarget as HTMLInputElement).checked)}
          />
          <span>Enable</span>
        </label>
      {/snippet}
      <div class="form-stack">
        {#if draft.cast}
          <div class="grid-3">
            <label class="field">
              <span class="field-label">Max Living Cast Size</span>
              <input class="input tabular" type="number" min="1" max="24" step="1" bind:value={draft.cast.maxCastSize} />
            </label>
            <label class="field">
              <span class="field-label">Social Actions / Phase</span>
              <input class="input tabular" type="number" min="0" max="20" step="1" bind:value={draft.cast.maxSocialActionsPerPhase} />
            </label>
            <div class="field" style="justify-content: flex-end;">
              <label class="toggle-row">
                <input
                  type="checkbox"
                  checked={Boolean(draft.cast.traitPool)}
                  onchange={(e) => toggleTraitPool((e.currentTarget as HTMLInputElement).checked)}
                />
                <span>Enable Trait Pool</span>
              </label>
            </div>
          </div>

          <!-- Name Pools -->
          <div class="sub-list">
            <div class="sub-list-header">
              <span class="field-label">Name Pools (comma-separated, equal length per locale)</span>
              <div class="inline-add">
                {#if draft.identity}
                  <span class="badge mono">Identity Pool ($identity) active</span>
                {/if}
                <input
                  class="input input-compact mono"
                  type="text"
                  placeholder="keepers"
                  bind:value={newNamePoolId}
                  onkeydown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addNamePool();
                    }
                  }}
                />
                <button type="button" class="btn btn-sm" onclick={addNamePool}>
                  <Icon name="plus" size={13} /> Add Pool
                </button>
              </div>
            </div>
            {#each Object.entries(draft.cast.namePools) as [poolId, localeMap]}
              <div class="ending-card">
                <div class="ending-top">
                  <span class="badge mono">{poolId}</span>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    aria-label="Remove pool {poolId}"
                    onclick={() => removeNamePool(poolId)}
                  >
                    <Icon name="trash" size={13} />
                  </button>
                </div>
                <div class="grid-2">
                  {#each draft.locales as loc}
                    <label class="field">
                      <span class="field-label mono">{loc} ({(localeMap[loc] ?? []).length})</span>
                      <input
                        class="input"
                        type="text"
                        value={(localeMap[loc] ?? []).join(", ")}
                        onchange={(e) => updatePoolLocaleList(poolId, loc, (e.currentTarget as HTMLInputElement).value)}
                      />
                    </label>
                  {/each}
                </div>
              </div>
            {/each}
          </div>

          <!-- Trait Pool -->
          {#if draft.cast.traitPool}
            <div class="sub-list">
              <span class="field-label">Trait Pool (comma-separated, equal length per locale)</span>
              <div class="grid-2">
                {#each draft.locales as loc}
                  <label class="field">
                    <span class="field-label mono">{loc} ({(draft.cast.traitPool[loc] ?? []).length})</span>
                    <input
                      class="input"
                      type="text"
                      value={(draft.cast.traitPool[loc] ?? []).join(", ")}
                      onchange={(e) => updateTraitLocaleList(loc, (e.currentTarget as HTMLInputElement).value)}
                    />
                  </label>
                {/each}
              </div>
            </div>
          {/if}

          <!-- NPC Templates -->
          <div class="sub-list">
            <div class="sub-list-header">
              <span class="field-label">NPC Templates ({draft.cast.templates.length})</span>
              <button type="button" class="btn btn-sm" onclick={addNpcTemplate}>
                <Icon name="plus" size={13} /> Add Template
              </button>
            </div>
            {#if draft.cast.templates.length === 0}
              <p class="empty-note">No NPC templates configured.</p>
            {:else}
              {#each draft.cast.templates as tpl, i}
                <div class="ending-card">
                  <div class="ending-top">
                    <input class="input input-compact mono" type="text" aria-label="Template {i + 1} ID" bind:value={tpl.id} />
                    <input class="input" style="flex: 1; min-width: 120px;" type="text" aria-label="Template {i + 1} role" bind:value={tpl.role} />
                    <select class="select select-compact mono" aria-label="Template {i + 1} category" bind:value={tpl.category}>
                      {#each NPC_CATEGORIES as cat}
                        <option value={cat}>{cat}</option>
                      {/each}
                    </select>
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      aria-label="Remove template {tpl.id}"
                      onclick={() => removeNpcTemplate(i)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                  <div class="grid-4">
                    <label class="field">
                      <span class="field-label">Name Pool</span>
                      <select class="select mono" bind:value={tpl.namePoolId}>
                        {#if draft.identity || tpl.namePoolId === "$identity"}
                          <option value="$identity">Identity Pool ($identity)</option>
                        {/if}
                        {#each Object.keys(draft.cast.namePools) as poolId}
                          <option value={poolId}>{poolId}</option>
                        {/each}
                      </select>
                    </label>
                    <label class="field">
                      <span class="field-label">Initial Count</span>
                      <input class="input tabular" type="number" min="0" max="6" step="1" bind:value={tpl.initialCount} />
                    </label>
                    <label class="field">
                      <span class="field-label">Initial Affinity</span>
                      <input class="input tabular" type="number" min="0" max="100" step="1" bind:value={tpl.initialAffinity} />
                    </label>
                    <label class="field">
                      <span class="field-label">Trait Count</span>
                      <input class="input tabular" type="number" min="0" max="3" step="1" bind:value={tpl.traitCount} />
                    </label>
                  </div>
                  <div class="grid-3">
                    <label class="field">
                      <span class="field-label">Character Profile</span>
                      <select
                        class="select mono"
                        aria-label="Template {i + 1} character profile"
                        value={tpl.characterProfileId ?? ""}
                        onchange={(e) => {
                          const val = (e.currentTarget as HTMLSelectElement).value;
                          tpl.characterProfileId = val === "" ? undefined : val;
                        }}
                      >
                        <option value="">None (icon only)</option>
                        {#if draft.character}
                          <option value="mc">mc (Reuse MC)</option>
                        {/if}
                        {#each Object.keys(draft.characterProfiles ?? {}) as pid}
                          <option value={pid}>{pid}</option>
                        {/each}
                      </select>
                    </label>
                    <label class="field">
                      <span class="field-label">Initial Age Offset</span>
                      <input
                        class="input tabular"
                        type="number"
                        min="0"
                        max="1000"
                        step="1"
                        placeholder="0"
                        aria-label="Template {i + 1} initial age offset"
                        value={tpl.initialAgeOffset ?? ""}
                        oninput={(e) => {
                          const raw = (e.currentTarget as HTMLInputElement).value;
                          tpl.initialAgeOffset = raw === "" ? undefined : Math.max(0, Number(raw));
                        }}
                      />
                    </label>
                    <label class="field">
                      <span class="field-label">Slot Overrides (slot=part)</span>
                      <input
                        class="input mono"
                        type="text"
                        placeholder="breed=corgi, outfit=suit"
                        aria-label="Template {i + 1} slot overrides"
                        value={formatSlotOverrides(tpl.slotOverrides)}
                        onchange={(e) =>
                          setTemplateSlotOverridesText(i, (e.currentTarget as HTMLInputElement).value)}
                      />
                    </label>
                  </div>
                </div>
              {/each}
            {/if}
          </div>

          <!-- Cast Actions -->
          <div class="sub-list">
            <div class="sub-list-header">
              <span class="field-label">Relationship Actions ({draft.cast.actions.length})</span>
              <div class="header-actions">
                <button type="button" class="btn btn-ghost btn-sm" onclick={() => switchMode("json")}>
                  <Icon name="code" size={13} /> Edit effects in JSON
                </button>
                <button type="button" class="btn btn-sm" onclick={addCastAction}>
                  <Icon name="plus" size={13} /> Add Action
                </button>
              </div>
            </div>
            {#if draft.cast.actions.length === 0}
              <p class="empty-note">No relationship actions configured.</p>
            {:else}
              {#each draft.cast.actions as act, i}
                <div class="ending-card">
                  <div class="ending-top">
                    <input class="input input-compact mono" type="text" aria-label="Cast action {i + 1} ID" bind:value={act.id} />
                    <input class="input" style="flex: 1; min-width: 120px;" type="text" aria-label="Cast action {i + 1} label" bind:value={act.label} />
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      aria-label="Remove cast action {act.id}"
                      onclick={() => removeCastAction(i)}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                  <label class="field">
                    <span class="field-label">Outcome Text</span>
                    <input class="input" type="text" bind:value={act.outcomeText} />
                  </label>
                  <div class="grid-4">
                    <div class="field">
                      <span class="field-label">Categories</span>
                      <div class="country-grid">
                        {#each NPC_CATEGORIES as cat}
                          <button
                            type="button"
                            class="country-chip mono"
                            class:selected={act.categories.includes(cat)}
                            onclick={() => toggleCastActionCategory(i, cat)}
                          >
                            {cat}
                          </button>
                        {/each}
                      </div>
                    </div>
                    <label class="field">
                      <span class="field-label">Cooldown (Phases)</span>
                      <input class="input tabular" type="number" min="0" step="1" bind:value={act.cooldownPhases} />
                    </label>
                    <label class="field">
                      <span class="field-label">Affinity Delta</span>
                      <input
                        class="input tabular"
                        type="number"
                        step="1"
                        placeholder="0"
                        value={act.affinityDelta ?? ""}
                        oninput={(e) => {
                          const raw = (e.currentTarget as HTMLInputElement).value.trim();
                          if (raw === "") act.affinityDelta = undefined;
                          else {
                            const n = Number(raw);
                            if (Number.isFinite(n)) act.affinityDelta = n;
                          }
                        }}
                      />
                    </label>
                    <label class="field">
                      <span class="field-label">Max Uses / Run</span>
                      <input
                        class="input tabular"
                        type="number"
                        min="1"
                        step="1"
                        placeholder="∞"
                        value={act.maxUsesPerRun ?? ""}
                        oninput={(e) => {
                          const raw = (e.currentTarget as HTMLInputElement).value.trim();
                          if (raw === "") act.maxUsesPerRun = undefined;
                          else {
                            const n = Number.parseInt(raw, 10);
                            if (Number.isFinite(n) && n >= 1) act.maxUsesPerRun = n;
                          }
                        }}
                      />
                    </label>
                  </div>
                </div>
              {/each}
            {/if}
          </div>
        {:else}
          <p class="empty-note">Disabled. Enable to add procedural family, friends, partners, pets, and active relationship actions (adds a 3rd Cast tab in the web shell).</p>
        {/if}
      </div>
    </CollapsibleSection>

    <div class="cli-hint mono">
      <span>CLI:</span>
      <code>zerostory validate "{worldDir || slug}" --json</code>
    </div>
  {/if}
</div>

<style>
  .page {
    padding: 20px 28px 48px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
  }
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .toolbar-meta,
  .header-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .form-stack {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .grid-3 {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }
  .grid-4 {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 12px;
  }
  .split-columns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 24px;
    align-items: start;
  }
  .sub-section {
    min-width: 0;
  }
  .sub-section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .sub-section-header h3 {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--ink-primary);
  }
  .mini-swatches {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 6px;
    border-radius: 99px;
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
  }
  .mini-swatch {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1px solid rgba(24, 38, 46, 0.22);
    display: inline-block;
  }
  .chip-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px;
    border-radius: 99px;
    background: var(--bg-recessed);
    border: 1px solid var(--border-default);
    font-size: 12px;
  }
  .chip-remove {
    border: none;
    background: transparent;
    color: var(--ink-muted);
    cursor: pointer;
    padding: 0 2px;
    font-size: 14px;
    line-height: 1;
  }
  .chip-remove:hover {
    color: var(--danger);
  }
  .inline-add {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .input-compact {
    width: 112px;
    padding: 4px 8px;
    font-size: 12.5px;
  }
  .input-num {
    width: 78px;
  }
  .input-hex {
    width: 96px;
    padding: 4px 8px;
    font-size: 12.5px;
  }
  .select-compact {
    width: auto;
    padding: 4px 8px;
    font-size: 12.5px;
  }
  .toggle-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--ink-primary);
    cursor: pointer;
    flex-wrap: wrap;
  }
  .toggle-row.compact {
    font-size: 12.5px;
    color: var(--ink-secondary);
  }
  .sub-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--border-subtle);
  }
  .sub-list-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .list-row {
    display: grid;
    grid-template-columns: minmax(140px, 1fr) auto auto auto;
    align-items: center;
    gap: 8px;
  }
  .metric-grid-head {
    display: grid;
    grid-template-columns: 1fr 1.2fr 64px 64px 64px 32px;
    gap: 6px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--ink-muted);
    padding: 0 2px;
  }
  .metric-grid-row {
    display: grid;
    grid-template-columns: 1fr 1.2fr 64px 64px 64px 32px;
    gap: 6px;
    align-items: center;
  }
  .metric-grid-row .input {
    padding: 5px 8px;
    font-size: 12.5px;
  }
  .ending-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ending-card {
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-recessed);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ending-card.compact-collapsed {
    padding: 0;
    gap: 0;
  }
  .ending-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    width: 100%;
    padding: 9px 12px;
    border: none;
    background: transparent;
    color: var(--ink-primary);
    text-align: left;
    cursor: pointer;
    border-radius: var(--radius-md);
  }
  .ending-card:not(.compact-collapsed) .ending-toggle {
    padding: 0 0 8px;
    border-bottom: 1px solid var(--border-subtle);
    border-radius: 0;
  }
  .ending-toggle:hover .ending-summary-title {
    color: var(--accent);
  }
  .ending-chevron {
    display: inline-flex;
    align-items: center;
    color: var(--ink-muted);
    transition: transform var(--dur-fast) var(--ease-out);
  }
  .ending-chevron.rotated {
    transform: rotate(90deg);
    color: var(--accent);
  }
  .ending-summary-title {
    flex: 1;
    min-width: 120px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ending-details {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ending-top {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .inline-field {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .arch-row {
    display: grid;
    grid-template-columns: 1fr 1.4fr 80px 32px;
    gap: 8px;
    align-items: center;
  }
  .pair-row {
    display: grid;
    grid-template-columns: 1fr 1.4fr 32px;
    gap: 8px;
    align-items: center;
  }
  .swatch-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .swatch-item {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 6px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-recessed);
  }
  .color-picker {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid var(--border-default);
    border-radius: 4px;
    background: transparent;
    cursor: pointer;
  }
  .audio-summary {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--border-subtle);
    flex-wrap: wrap;
  }
  .country-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 2px;
  }
  .country-chip {
    padding: 3px 8px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-input);
    color: var(--ink-secondary);
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .country-chip.selected {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
  }
  .empty-note {
    margin: 0;
    font-size: 12.5px;
    color: var(--ink-muted);
  }
  .editor-wrap {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .json-editor {
    width: 100%;
    min-height: 480px;
    padding: 14px;
    font-size: 12.5px;
    line-height: 1.5;
    border-radius: 6px;
    border: 1px solid var(--border-default);
    background: var(--bg-recessed);
    color: var(--ink-primary);
    resize: vertical;
  }
  .profile-tab-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border-subtle);
  }
  .gen-action-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .cli-hint {
    font-size: 12px;
    color: var(--ink-muted);
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .wcag-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    font-size: 12px;
  }
  .wcag-card.compact {
    gap: 6px;
    padding: 8px 10px;
  }
  .wcag-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .wcag-pill {
    font-size: 11px;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
  }
  .wcag-pill.pass {
    background: #15803d;
    color: #ffffff;
  }
  .wcag-pill.fail {
    background: #b91c1c;
    color: #ffffff;
  }
  .wcag-metrics {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    font-size: 11px;
    font-weight: 700;
  }
  .wcag-metric.fail {
    text-decoration: underline wavy #dc2626;
  }
  .theme-rules-wcag {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 6px;
  }
  .wcag-swatches-inline {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .rule-swatch-mini {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11px;
    cursor: pointer;
  }
  .rule-swatch-mini input[type="color"] {
    width: 18px;
    height: 18px;
    padding: 0;
    border: 1px solid currentColor;
    border-radius: 4px;
    background: transparent;
  }

  @media (max-width: 960px) {
    .split-columns,
    .grid-4 {
      grid-template-columns: 1fr;
    }
    .grid-3 {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: 640px) {
    .page {
      padding: 16px;
    }
    .grid-2 {
      grid-template-columns: 1fr;
    }
    .metric-grid-head,
    .metric-grid-row {
      grid-template-columns: 1fr 1fr 54px 54px 54px 28px;
    }
  }
</style>
