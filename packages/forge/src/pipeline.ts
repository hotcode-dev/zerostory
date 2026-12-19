import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type DedupCandidate,
  type ProducerConsumerMap,
  type WorldBundleData,
  checkDuplicateAgainstCorpus,
  collectEffectRefs,
  collectPredicateRefs,
  dumpLocaleTranscripts,
  generateCoverageReportHtml,
  predicateRequiresItem,
  runMonteCarlo,
  runPlaywrightSmoke,
  validateEndingBounds,
  validatePersonaProseTokens,
  validateStoryletAgainstBible,
  validateWorldStatic,
} from "@zerostory/harness";
import {
  ArchetypeRuleSchema,
  type BgTagBrief,
  BgTagBriefSchema,
  BoundedPredicateSchema,
  type BridgeBrief,
  EffectSchema,
  type Ending,
  EndingCategorySchema,
  type HarnessDiagnostic,
  type LocaleChunk,
  type OutlineItem,
  OutlineItemSchema,
  type PipelineEvent,
  type ProviderConfig,
  SCHEMA_VERSION,
  type SceneSpec,
  SceneSpecSchema,
  type Storylet,
  type WorldBible,
  type WorldRecipe,
} from "@zerostory/schema";
import { z } from "zod";
import { loadLocalAvatarPack } from "./avatar-pack.ts";
import {
  CheckpointStore,
  type EditableStage,
  computeStage1Hash,
  computeStage2Hash,
  computeStage3Hash,
  computeStage5Hash,
} from "./checkpoint-store.ts";
import { exportStaticWorld } from "./exporter.ts";
import { compileIdentityPool } from "./identity-compiler.ts";
import { LlmClient, type LlmStreamProgress } from "./llm-client.ts";
import {
  PROMPT_VERSION,
  type Stage1PreservationContext,
  buildStage1Messages,
  buildStage2Prefix,
  buildStage2UserMessage,
  buildStage3Messages,
  buildStage4BridgeUserMessage,
} from "./prompts.ts";
import { RunLogger } from "./run-logger.ts";
import { loadLocalScenePack } from "./scene-art/local-pack.ts";
import { renderProceduralVectorScene } from "./scene-art/procedural-vector.ts";
import type { CompiledSceneAsset } from "./scene-art/types.ts";
import { translateLocaleChunk } from "./translator.ts";

const DEFAULT_SCENE_SPEC: SceneSpec = {
  biome: "coast",
  timeOfDay: "dusk",
  weather: "clear",
  lighting: "warm",
  motif: "none",
};

function defaultPhaseLabelForStrategy(strategy: WorldRecipe["chunkStrategy"]): string {
  switch (strategy) {
    case "by_day":
      return "Day";
    case "by_chapter":
      return "Chapter";
    case "by_region":
      return "Region";
    case "by_phase":
      return "Phase";
  }
}

export const FORGE_STAGES = ["stage1", "stage2", "stage3", "stage4", "stage5", "stage6"] as const;
export type ForgeStage = (typeof FORGE_STAGES)[number];

export function isForgeStage(value: string): value is ForgeStage {
  return (FORGE_STAGES as readonly string[]).includes(value);
}

function backfillGlobalUiKeys(globalEn: LocaleChunk, recipe: WorldRecipe): LocaleChunk {
  return {
    "ui.phase_label": defaultPhaseLabelForStrategy(recipe.chunkStrategy),
    "ui.turn_label": "Turn",
    "ui.key_milestones": "KEY MILESTONES",
    ...globalEn,
    "ui.world_title": recipe.title,
    ...Object.fromEntries(recipe.stats.map((s) => [`stat.${s.id}`, s.labelEn])),
    ...Object.fromEntries(recipe.axes.map((a) => [`axis.${a.id}`, a.labelEn])),
  };
}

// Bounded-depth schemas for local LLM structured outputs (no recursive $ref)
const BoundedActionSchema = z.object({
  id: z.string().min(1),
  labelKey: z.string().min(1),
  outcomeTextKey: z.string().min(1),
  timeCost: z.number().int().min(0),
  condition: BoundedPredicateSchema.optional(),
  effects: z.array(EffectSchema),
});

const BoundedStoryletSchema = z.object({
  id: z.string().min(1),
  chunkId: z.string().min(1),
  titleKey: z.string().min(1),
  bodyKey: z.string().min(1),
  bgTag: z.string().min(1),
  condition: BoundedPredicateSchema.optional(),
  isBeatCheckpoint: z.boolean(),
  priority: z.number().int(),
  weight: z.number().positive(),
  cooldownTurns: z.number().int().min(0),
  repeatable: z.boolean(),
  actions: z.array(BoundedActionSchema).min(1),
});

const BoundedEndingSchema = z.object({
  id: z.string().min(1),
  priority: z.number().int(),
  category: EndingCategorySchema,
  secret: z.boolean().optional(),
  trigger: BoundedPredicateSchema,
  titleKey: z.string().min(1),
  epilogueKey: z.string().min(1),
  bgTag: z.string().min(1),
});

const BoundedArchetypeSchema = z.object({
  id: z.string().min(1),
  titleKey: z.string().min(1),
  priority: z.number().int(),
  condition: BoundedPredicateSchema,
});

const Stage1OutputSchema = z.object({
  bible: z.object({
    stats: z.array(z.string().min(1)),
    axes: z.array(z.string().min(1)),
    flags: z.array(z.string().min(1)),
    items: z.array(z.string().min(1)),
    phases: z.array(z.number().int().min(1)),
    bgTags: z.array(BgTagBriefSchema).min(1),
    endings: z.array(BoundedEndingSchema).min(1),
    archetypes: z.array(BoundedArchetypeSchema),
    outline: z.array(OutlineItemSchema).min(1),
  }),
  globalEn: z.record(z.string(), z.string()),
});

const Stage2OutputSchema = z.object({
  storylet: BoundedStoryletSchema,
  enStrings: z.record(z.string(), z.string()),
});

export class ForgeAbortedError extends Error {
  readonly stage: string;

  constructor(stage: string) {
    super(`Forge run stopped at ${stage}`);
    this.name = "ForgeAbortedError";
    this.stage = stage;
  }
}

function assertNotAborted(signal: AbortSignal | undefined, stage: string): void {
  if (signal?.aborted) {
    throw new ForgeAbortedError(stage);
  }
}

export type StageItemStatus = "done" | "missing" | "error" | "changed";

export interface StageProgressStats {
  total: number;
  done: number;
  missing: number;
  error: number;
  changed: number;
}

export interface StageRunFilter {
  /** Re-run items that have never been generated (unfinished/missing). */
  missing?: boolean;
  /** Re-run items that failed on their last attempt. */
  error?: boolean;
  /** Re-run items whose inputs changed since their last checkpoint. */
  changed?: boolean;
  /** Force re-run all items, including already up-to-date cached items. */
  all?: boolean;
}

interface CachedStage2Record {
  id: string;
  outlineItem: OutlineItem;
  entry: { storylet: Storylet; enStrings: LocaleChunk };
}

interface Stage1PreservationBundle {
  previousStage1: { bible: WorldBible; globalEn: LocaleChunk } | null;
  preservation: Stage1PreservationContext;
  cachedStorylets: CachedStage2Record[];
  preservedBgTagBriefs: Map<string, BgTagBrief>;
}

function collectStage1Preservation(cache: CheckpointStore): Stage1PreservationBundle | undefined {
  const cachedIds = cache.listItems("stage2").filter((id) => !id.startsWith("bridge_"));
  if (cachedIds.length === 0) return undefined;

  const previousStage1 = cache.readLatest<{ bible: WorldBible; globalEn: LocaleChunk }>("stage1");
  const prevOutlineMap = new Map<string, OutlineItem>(
    (previousStage1?.bible.outline ?? []).map((item) => [item.id, item]),
  );
  const prevBgTagMap = new Map<string, BgTagBrief>(
    (previousStage1?.bible.bgTags ?? []).map((bg) => [bg.id, bg]),
  );

  // Preserve original outline ordering first, then any extra cached Stage 2 storylets
  const orderedIds: string[] = [];
  const seenIds = new Set<string>();
  for (const item of previousStage1?.bible.outline ?? []) {
    if (cachedIds.includes(item.id) && !seenIds.has(item.id)) {
      orderedIds.push(item.id);
      seenIds.add(item.id);
    }
  }
  for (const id of cachedIds) {
    if (!seenIds.has(id)) {
      orderedIds.push(id);
      seenIds.add(id);
    }
  }

  const lockedFlagSet = new Set<string>();
  const lockedItemSet = new Set<string>();
  const lockedBgTagIdSet = new Set<string>();
  const lockedOutlineItems: OutlineItem[] = [];
  const cachedStorylets: CachedStage2Record[] = [];

  for (const id of orderedIds) {
    const entry = cache.readLatest<{ storylet: Storylet; enStrings: LocaleChunk }>("stage2", id);
    if (!entry?.storylet) continue;
    const s = entry.storylet;
    const producedFlags = new Set<string>();
    const requiredFlags = new Set<string>();

    lockedBgTagIdSet.add(s.bgTag);
    if (s.condition) {
      const refs = collectPredicateRefs(s.condition);
      for (const f of refs.flags) {
        lockedFlagSet.add(f);
        requiredFlags.add(f);
      }
      for (const it of refs.items) lockedItemSet.add(it);
    }
    for (const action of s.actions) {
      if (action.condition) {
        const refs = collectPredicateRefs(action.condition);
        for (const f of refs.flags) {
          lockedFlagSet.add(f);
          requiredFlags.add(f);
        }
        for (const it of refs.items) lockedItemSet.add(it);
      }
      const eRefs = collectEffectRefs(action.effects);
      for (const f of eRefs.setFlags) {
        lockedFlagSet.add(f);
        producedFlags.add(f);
      }
      for (const f of eRefs.clearFlags) lockedFlagSet.add(f);
      for (const it of eRefs.addItems) lockedItemSet.add(it);
      for (const it of eRefs.removeItems) lockedItemSet.add(it);
    }

    const outlineItem: OutlineItem = prevOutlineMap.get(id) ?? {
      id: s.id,
      chunkId: s.chunkId,
      bgTag: s.bgTag,
      isBeatCheckpoint: s.isBeatCheckpoint,
      premise: entry.enStrings[s.bodyKey] || entry.enStrings[s.titleKey] || s.id,
      producesFlags: Array.from(producedFlags),
      requiresFlags: Array.from(requiredFlags),
    };
    for (const f of outlineItem.producesFlags) lockedFlagSet.add(f);
    for (const f of outlineItem.requiresFlags) lockedFlagSet.add(f);
    lockedBgTagIdSet.add(outlineItem.bgTag);

    lockedOutlineItems.push(outlineItem);
    cachedStorylets.push({ id, outlineItem, entry });
  }

  if (lockedOutlineItems.length === 0) return undefined;

  const lockedBgTags: BgTagBrief[] = Array.from(lockedBgTagIdSet).map(
    (id) => prevBgTagMap.get(id) ?? { id, brief: id },
  );

  // Preserve existing bgTag briefs for locked Stage 2 bgTags and cached Stage 3 bgTags
  const preservedBgTagBriefs = new Map<string, BgTagBrief>();
  for (const bg of lockedBgTags) {
    preservedBgTagBriefs.set(bg.id, bg);
  }
  for (const s3Id of cache.listItems("stage3")) {
    const prevBrief = prevBgTagMap.get(s3Id);
    if (prevBrief && !preservedBgTagBriefs.has(s3Id)) {
      preservedBgTagBriefs.set(s3Id, prevBrief);
    }
  }

  return {
    previousStage1,
    preservation: {
      lockedOutlineItems,
      lockedFlags: Array.from(lockedFlagSet),
      lockedItems: Array.from(lockedItemSet),
      lockedBgTags,
      ...(previousStage1?.bible.endings ? { existingEndings: previousStage1.bible.endings } : {}),
      ...(previousStage1?.bible.archetypes
        ? { existingArchetypes: previousStage1.bible.archetypes }
        : {}),
    },
    cachedStorylets,
    preservedBgTagBriefs,
  };
}

export function mergePreservedStage1Bible(
  generatedBible: WorldBible,
  preservation: Stage1PreservationContext,
  preservedBgTagBriefs?: ReadonlyMap<string, BgTagBrief>,
): WorldBible {
  const flags = Array.from(new Set([...generatedBible.flags, ...preservation.lockedFlags]));
  const items = Array.from(new Set([...generatedBible.items, ...preservation.lockedItems]));

  const bgTagsById = new Map<string, BgTagBrief>();
  for (const bg of generatedBible.bgTags) {
    bgTagsById.set(bg.id, preservedBgTagBriefs?.get(bg.id) ?? bg);
  }
  for (const bg of preservation.lockedBgTags) {
    if (!bgTagsById.has(bg.id)) {
      bgTagsById.set(bg.id, preservedBgTagBriefs?.get(bg.id) ?? bg);
    }
  }

  const lockedIds = new Set(preservation.lockedOutlineItems.map((item) => item.id));
  const outline: OutlineItem[] = [
    ...preservation.lockedOutlineItems,
    ...generatedBible.outline.filter((item) => !lockedIds.has(item.id)),
  ];

  return {
    ...generatedBible,
    flags,
    items,
    bgTags: Array.from(bgTagsById.values()),
    outline,
  };
}

export function validateStage1BgTags(bible: WorldBible): string[] {
  const declaredBgTags = new Set(bible.bgTags.map((b) => b.id));
  const allowedList = Array.from(declaredBgTags).join(", ");
  const errors: string[] = [];
  for (const ending of bible.endings) {
    if (!declaredBgTags.has(ending.bgTag)) {
      errors.push(
        `Ending "${ending.id}" references undeclared bgTag "${ending.bgTag}". Declare it in bible.bgTags or use one of [${allowedList}].`,
      );
    }
  }
  for (const item of bible.outline) {
    if (!declaredBgTags.has(item.bgTag)) {
      errors.push(
        `Outline item "${item.id}" references undeclared bgTag "${item.bgTag}". Declare it in bible.bgTags or use one of [${allowedList}].`,
      );
    }
  }
  return errors;
}

export function validateStoryletLocaleKeys(
  storylet: Storylet,
  enStrings: LocaleChunk,
  globalEn: LocaleChunk,
): HarnessDiagnostic[] {
  const diagnostics: HarnessDiagnostic[] = [];
  const hasKey = (key: string): boolean => {
    const val = enStrings[key] ?? globalEn[key];
    return typeof val === "string" && val.trim().length > 0;
  };
  const checkKey = (key: string, kind: string): void => {
    if (!hasKey(key)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_LOCALE_KEY",
        storyletId: storylet.id,
        chunkId: storylet.chunkId,
        message: `Missing locale key "${key}" for ${kind} in enStrings. Include "${key}" in enStrings (without any "en." prefix).`,
      });
    }
  };

  checkKey(storylet.titleKey, "storylet title");
  checkKey(storylet.bodyKey, "storylet body");
  for (const action of storylet.actions) {
    checkKey(action.labelKey, `action "${action.id}" label`);
    checkKey(action.outcomeTextKey, `action "${action.id}" outcome`);
    for (const milestoneKey of collectEffectRefs(action.effects).milestones) {
      checkKey(milestoneKey, `action "${action.id}" milestone`);
    }
  }
  return diagnostics;
}

function emptyStageStats(total = 0): StageProgressStats {
  return { total, done: 0, missing: total, error: 0, changed: 0 };
}

function classifyItemStatus(
  cache: CheckpointStore,
  stage: EditableStage,
  hash: string,
  itemKey?: string,
): StageItemStatus {
  if (cache.hasError(stage, itemKey)) return "error";
  if (cache.isOverride(stage, itemKey) && cache.readLatest(stage, itemKey) !== null) {
    return "done";
  }
  if (cache.read(stage, hash) !== null) return "done";
  if (cache.readLatest(stage, itemKey) !== null) return "changed";
  return "missing";
}

function shouldRunItem(status: StageItemStatus, filter?: StageRunFilter): boolean {
  if (!filter || filter.all) return true;
  if (status === "missing") return Boolean(filter.missing);
  if (status === "error") return Boolean(filter.error);
  if (status === "changed") return Boolean(filter.changed);
  return false;
}

export interface ForgeCheckpointProgress {
  hasCheckpoint: boolean;
  hasLatestCheckpoint: boolean;
  stage1Stale: boolean;
  stage1Done: boolean;
  stage2Done: number;
  stage2Total: number;
  stage3Done: number;
  stage3Total: number;
  stage5Done: number;
  stage5Total: number;
  stageStats: {
    stage1: StageProgressStats;
    stage2: StageProgressStats;
    stage3: StageProgressStats;
    stage5: StageProgressStats;
  };
  nextStage: ForgeStage;
}

export function inspectForgeProgress(options: {
  recipe: WorldRecipe;
  modelId: string;
  translationModelId?: string;
  cacheRoot?: string;
  worldDir?: string;
}): ForgeCheckpointProgress {
  const { recipe, modelId } = options;
  const stage5ModelId = options.translationModelId ?? modelId;
  const cache = new CheckpointStore(recipe.slug, options.cacheRoot ?? ".zerostory-cache");

  const stage1Hash = computeStage1Hash(recipe, PROMPT_VERSION, modelId);
  const stage1Status = classifyItemStatus(cache, "stage1", stage1Hash);
  const stage1Stats: StageProgressStats = {
    total: 1,
    done: stage1Status === "done" ? 1 : 0,
    missing: stage1Status === "missing" ? 1 : 0,
    error: stage1Status === "error" ? 1 : 0,
    changed: stage1Status === "changed" ? 1 : 0,
  };
  const exactStage1 = cache.readWithFallback<{ bible: WorldBible; globalEn: LocaleChunk }>(
    "stage1",
    stage1Hash,
    undefined,
    false,
  );
  const latestStage1 =
    exactStage1 ?? cache.readLatest<{ bible: WorldBible; globalEn: LocaleChunk }>("stage1");

  if (!latestStage1) {
    return {
      hasCheckpoint: false,
      hasLatestCheckpoint: false,
      stage1Stale: false,
      stage1Done: false,
      stage2Done: 0,
      stage2Total: recipe.targetStorylets,
      stage3Done: 0,
      stage3Total: 0,
      stage5Done: 0,
      stage5Total: 0,
      stageStats: {
        stage1: stage1Stats,
        stage2: emptyStageStats(recipe.targetStorylets),
        stage3: emptyStageStats(0),
        stage5: emptyStageStats(0),
      },
      nextStage: "stage1",
    };
  }

  const stage1Stale = exactStage1 === null;
  const { bible } = latestStage1;
  const proseTokensEnabled = Boolean(recipe.identity?.enableProseTokens);
  const globalEn = backfillGlobalUiKeys(latestStage1.globalEn, recipe);
  const enByChunk: Record<string, LocaleChunk> = { global: { ...globalEn } };
  const stage2Stats: StageProgressStats = {
    total: bible.outline.length,
    done: 0,
    missing: 0,
    error: 0,
    changed: 0,
  };
  let stage2Available = 0;
  for (const item of bible.outline) {
    const hash = computeStage2Hash(
      bible,
      item,
      recipe.enExemplars,
      PROMPT_VERSION,
      modelId,
      proseTokensEnabled,
    );
    const status = classifyItemStatus(cache, "stage2", hash, item.id);
    stage2Stats[status]++;
    const cached = cache.readWithFallback<{ storylet: Storylet; enStrings: LocaleChunk }>(
      "stage2",
      hash,
      item.id,
      true,
    );
    if (cached) {
      stage2Available++;
      enByChunk[cached.storylet.chunkId] = {
        ...(enByChunk[cached.storylet.chunkId] ?? {}),
        ...cached.enStrings,
      };
    }
  }
  const stage2Done = stage1Stale ? stage2Available : stage2Stats.done;

  const cachedStage4 = cache.readLatest<{ bridgeIds?: string[] }>("stage4");
  for (const bridgeId of cachedStage4?.bridgeIds ?? []) {
    const bridgeEntry = cache.readLatest<{ storylet: Storylet; enStrings: LocaleChunk }>(
      "stage2",
      bridgeId,
    );
    if (bridgeEntry?.storylet) {
      enByChunk[bridgeEntry.storylet.chunkId] = {
        ...(enByChunk[bridgeEntry.storylet.chunkId] ?? {}),
        ...bridgeEntry.enStrings,
      };
    }
  }

  const stage3Stats: StageProgressStats = {
    total: bible.bgTags.length,
    done: 0,
    missing: 0,
    error: 0,
    changed: 0,
  };
  let stage3Available = 0;
  if (recipe.sceneArt?.packPath) {
    if (options.worldDir) {
      try {
        const pack = loadLocalScenePack(recipe.sceneArt.packPath, options.worldDir);
        for (const bgBrief of bible.bgTags) {
          pack.resolveScene(bgBrief.id);
          stage3Stats.done++;
          stage3Available++;
        }
      } catch {
        stage3Stats.missing = bible.bgTags.length;
      }
    } else {
      stage3Stats.missing = bible.bgTags.length;
    }
  } else {
    for (const bgBrief of bible.bgTags) {
      const specHash = computeStage3Hash(bgBrief, recipe.svgPalette, PROMPT_VERSION, modelId);
      const status = classifyItemStatus(cache, "stage3", specHash, bgBrief.id);
      stage3Stats[status]++;
      const cachedSpec = cache.readWithFallback<{ spec?: SceneSpec }>(
        "stage3",
        specHash,
        bgBrief.id,
        true,
      );
      if (cachedSpec?.spec) {
        stage3Available++;
      }
    }
  }
  const stage3Done = stage1Stale ? stage3Available : stage3Stats.done;

  const nonEnLocales = recipe.locales.filter((lang) => lang !== "en");
  const chunkEntries = Object.entries(enByChunk);
  const stage5Total = nonEnLocales.length * chunkEntries.length;
  const stage5Stats: StageProgressStats = {
    total: stage5Total,
    done: 0,
    missing: 0,
    error: 0,
    changed: 0,
  };
  let stage5Available = 0;
  if (nonEnLocales.length > 0 && chunkEntries.length > 0) {
    for (const lang of nonEnLocales) {
      const exemplars = lang === "th" ? recipe.thExemplars : recipe.enExemplars;
      for (const [chunkId, enChunk] of chunkEntries) {
        const itemKey = `${lang}:${chunkId}`;
        const trHash = computeStage5Hash(
          enChunk,
          exemplars,
          PROMPT_VERSION,
          stage5ModelId,
          proseTokensEnabled,
        );
        const status = classifyItemStatus(cache, "stage5", trHash, itemKey);
        stage5Stats[status]++;
        if (cache.readWithFallback<LocaleChunk>("stage5", trHash, itemKey, true)) {
          stage5Available++;
        }
      }
    }
  }
  const stage5Done =
    stage2Done === bible.outline.length ? (stage1Stale ? stage5Available : stage5Stats.done) : 0;

  let nextStage: ForgeCheckpointProgress["nextStage"] = "stage6";
  if (stage1Stale) {
    nextStage = "stage1";
  } else if (stage2Done < bible.outline.length) {
    nextStage = "stage2";
  } else if (stage3Done < bible.bgTags.length) {
    nextStage = "stage3";
  } else if (stage5Done < stage5Total) {
    nextStage = "stage5";
  } else {
    nextStage = "stage4";
  }

  return {
    hasCheckpoint: !stage1Stale,
    hasLatestCheckpoint: true,
    stage1Stale,
    stage1Done: !stage1Stale,
    stage2Done,
    stage2Total: bible.outline.length,
    stage3Done,
    stage3Total: bible.bgTags.length,
    stage5Done,
    stage5Total,
    stageStats: {
      stage1: stage1Stats,
      stage2: stage2Stats,
      stage3: stage3Stats,
      stage5: stage5Stats,
    },
    nextStage,
  };
}

export interface ForgePipelineOptions {
  recipe: WorldRecipe;
  provider: ProviderConfig;
  apiKey?: string;
  translationProvider?: ProviderConfig;
  translationApiKey?: string;
  skipTranslation?: boolean;
  worldDir: string;
  cacheRoot?: string;
  logsRoot?: string | false;
  logSource?: "studio" | "cli" | "api";
  shellDir?: string;
  avatarsDir?: string;
  cleanCache?: boolean;
  skipPlaywright?: boolean;
  monteCarloRunsPerStrategy?: number;
  maxOuterRounds?: number;
  minStoryletsPerChunk?: number;
  stages?: ReadonlyArray<ForgeStage>;
  stageRunFilter?: StageRunFilter;
  preserveCheckpoints?: boolean;
  signal?: AbortSignal;
  onEvent?: (event: PipelineEvent) => void;
}

export interface ForgePipelineResult {
  distDir: string;
  reportPath: string;
  worldHash: string;
  storyletCount: number;
  diagnostics: HarnessDiagnostic[];
  logDir?: string;
}

export async function runForgePipeline(
  options: ForgePipelineOptions,
): Promise<ForgePipelineResult> {
  const { recipe, provider, worldDir } = options;
  const distDir = join(worldDir, "dist");
  const reportPath = join(worldDir, "report.html");
  const runLogger =
    options.logsRoot === false
      ? undefined
      : new RunLogger({
          logsRoot: options.logsRoot ?? ".zerostory/logs",
          slug: recipe.slug,
          source: options.logSource ?? "api",
          provider,
          translationProvider: options.translationProvider,
          flags: {
            cleanCache: Boolean(options.cleanCache),
            skipTranslation: Boolean(options.skipTranslation),
            skipPlaywright: Boolean(options.skipPlaywright),
          },
        });
  let currentStage = "starting";
  const emit = (ev: PipelineEvent): void => {
    if (ev.type === "stage_start") {
      currentStage = ev.stage;
    }
    runLogger?.logEvent(ev);
    options.onEvent?.(ev);
  };
  const maxOuterRounds = options.maxOuterRounds ?? 5;
  const minStoryletsPerChunk = options.minStoryletsPerChunk ?? 5;
  const storyletCeiling = Math.ceil(recipe.targetStorylets * 1.25);

  const cache = new CheckpointStore(recipe.slug, options.cacheRoot ?? ".zerostory-cache");
  if (options.cleanCache) {
    cache.clean();
  }

  const llm = new LlmClient({
    config: provider,
    apiKey: options.apiKey,
    signal: options.signal,
    sessionLabel: "primary",
    onCallLog: runLogger ? (entry) => runLogger.logLlmCall(entry) : undefined,
  });

  const execute = async (): Promise<ForgePipelineResult> => {
    const hasExplicitStages = Boolean(options.stages && options.stages.length > 0);
    const selectedStages = new Set<ForgeStage>(
      hasExplicitStages ? (options.stages as ReadonlyArray<ForgeStage>) : FORGE_STAGES,
    );
    const lastStageIndex = hasExplicitStages
      ? Math.max(...Array.from(selectedStages).map((s) => FORGE_STAGES.indexOf(s)))
      : FORGE_STAGES.length - 1;
    const stageRunFilter = options.stageRunFilter;
    const fallbackStage = (s: ForgeStage): boolean =>
      hasExplicitStages ? !selectedStages.has(s) : Boolean(options.preserveCheckpoints);
    const shouldRunSelectedItem = (
      stage: EditableStage,
      hash: string,
      itemKey?: string,
    ): boolean => {
      if (!hasExplicitStages || !selectedStages.has(stage)) return false;
      return shouldRunItem(classifyItemStatus(cache, stage, hash, itemKey), stageRunFilter);
    };

    const makeStreamOptions = (stage: string, itemId: string) => {
      let lastEmitAt = 0;
      return {
        onDelta: (progress: LlmStreamProgress) => {
          const now = performance.now();
          if (lastEmitAt !== 0 && now - lastEmitAt < 200) return;
          lastEmitAt = now;
          emit({
            type: "llm_stream",
            stage,
            itemId,
            tokensPerSec: progress.tokensPerSec,
            completionTokens: progress.completionTokens,
            elapsedMs: progress.elapsedMs,
          });
        },
      };
    };

    // ---------------------------------------------------------------------------
    // Stage 1: World Bible + Storylet Outline
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage1");
    const s1Start = Date.now();
    if (selectedStages.has("stage1")) {
      emit({ type: "stage_start", stage: "stage1", timestamp: s1Start });
    }

    const stage1Hash = computeStage1Hash(recipe, PROMPT_VERSION, provider.model);
    const runStage1Explicitly = shouldRunSelectedItem("stage1", stage1Hash);
    let stage1Data = runStage1Explicitly
      ? null
      : cache.readWithFallback<{ bible: WorldBible; globalEn: LocaleChunk }>(
          "stage1",
          stage1Hash,
          undefined,
          hasExplicitStages ? true : fallbackStage("stage1"),
        );

    if (!stage1Data && !selectedStages.has("stage1")) {
      throw new Error(
        `Stage 1 checkpoint is required before running ${Array.from(selectedStages).join(", ")}. Run stage1 first.`,
      );
    }

    if (!stage1Data && (!hasExplicitStages || runStage1Explicitly)) {
      const preservationBundle = collectStage1Preservation(cache);
      let lastError = "";
      for (let attempt = 1; attempt <= 3; attempt++) {
        assertNotAborted(options.signal, "stage1");
        const msgs = buildStage1Messages(recipe, preservationBundle?.preservation);
        if (lastError) {
          msgs.push({
            role: "user",
            content: `Fix these Stage 1 validation errors from your previous draft: ${lastError}`,
          });
        }
        let res: Awaited<
          ReturnType<typeof llm.completeStructured<z.infer<typeof Stage1OutputSchema>>>
        >;
        try {
          res = await llm.completeStructured(
            "stage1_world_bible",
            Stage1OutputSchema,
            msgs,
            makeStreamOptions("stage1", "world_bible"),
          );
        } catch (err) {
          assertNotAborted(options.signal, "stage1");
          lastError = err instanceof Error ? err.message : String(err);
          if (attempt === 3) {
            cache.recordError("stage1", lastError);
            throw new Error(`Stage 1 failed after 3 attempts: ${lastError}`);
          }
          continue;
        }
        emit({
          type: "llm_metrics",
          stage: "stage1",
          itemId: "world_bible",
          tokensPerSec: res.metrics.tokensPerSec,
          promptTokens: res.metrics.promptTokens,
          completionTokens: res.metrics.completionTokens,
          prompt: res.prompt,
          response: res.raw,
        });

        const endings: Ending[] = res.data.bible.endings;
        const boundsDiags = validateEndingBounds(endings, recipe.stats, recipe.axes);
        const parsedBible: WorldBible = {
          ...res.data.bible,
          archetypes: res.data.bible.archetypes.map((a) => ArchetypeRuleSchema.parse(a)),
        };
        const mergedBible = preservationBundle
          ? mergePreservedStage1Bible(
              parsedBible,
              preservationBundle.preservation,
              preservationBundle.preservedBgTagBriefs,
            )
          : parsedBible;
        const bgTagErrors = validateStage1BgTags(mergedBible);
        const stage1Errors = [...boundsDiags.map((d) => d.message), ...bgTagErrors];

        if (stage1Errors.length === 0) {
          const globalEn: LocaleChunk = {
            ...(preservationBundle?.previousStage1?.globalEn ?? {}),
            "ui.world_title": recipe.title,
            "ui.default_archetype": "Survivor",
            "ui.free_text_disabled": "Choose one of the available actions.",
            "ui.invalid_action": "That action is not available right now.",
            ...Object.fromEntries(recipe.stats.map((s) => [`stat.${s.id}`, s.labelEn])),
            ...Object.fromEntries(recipe.axes.map((a) => [`axis.${a.id}`, a.labelEn])),
            ...res.data.globalEn,
          };
          stage1Data = {
            bible: mergedBible,
            globalEn,
          };
          cache.write("stage1", stage1Hash, stage1Data);

          // Re-index preserved Stage 2 storylets that remain valid and up-to-date so Stage 1
          // additions don't needlessly mark compatible cached storylets as changed.
          if (preservationBundle?.previousStage1) {
            const proseTokensEnabled = Boolean(recipe.identity?.enableProseTokens);
            for (const { id, outlineItem, entry } of preservationBundle.cachedStorylets) {
              if (cache.isOverride("stage2", id)) continue;
              if (validateStoryletAgainstBible(entry.storylet, mergedBible).length > 0) continue;
              const prevHash = computeStage2Hash(
                preservationBundle.previousStage1.bible,
                outlineItem,
                recipe.enExemplars,
                PROMPT_VERSION,
                provider.model,
                proseTokensEnabled,
              );
              if (cache.read("stage2", prevHash) === null) continue;
              const nextHash = computeStage2Hash(
                mergedBible,
                outlineItem,
                recipe.enExemplars,
                PROMPT_VERSION,
                provider.model,
                proseTokensEnabled,
              );
              if (nextHash !== prevHash) {
                cache.write("stage2", nextHash, entry, id);
              }
            }
          }
          break;
        }

        lastError = stage1Errors.join("; ");
        if (attempt === 3) {
          cache.recordError("stage1", lastError);
          throw new Error(`Stage 1 failed after 3 attempts: ${lastError}`);
        }
      }
    }

    if (!stage1Data) {
      if (hasExplicitStages && lastStageIndex < 1) {
        emit({
          type: "stage_done",
          stage: "stage1",
          durationMs: Date.now() - s1Start,
          timestamp: Date.now(),
        });
        emit({ type: "complete", distDir, reportPath });
        return {
          distDir,
          reportPath,
          worldHash: "partial",
          storyletCount: 0,
          diagnostics: [],
          ...(runLogger ? { logDir: runLogger.runDir } : {}),
        };
      }
      throw new Error("Stage 1 produced no WorldBible");
    }
    const { bible } = stage1Data;
    const globalEn = backfillGlobalUiKeys(stage1Data.globalEn, recipe);

    if (selectedStages.has("stage1")) {
      emit({
        type: "stage_done",
        stage: "stage1",
        durationMs: Date.now() - s1Start,
        timestamp: Date.now(),
      });
    }

    if (lastStageIndex < 1) {
      emit({ type: "complete", distDir, reportPath });
      return {
        distDir,
        reportPath,
        worldHash: "partial",
        storyletCount: 0,
        diagnostics: [],
        ...(runLogger ? { logDir: runLogger.runDir } : {}),
      };
    }

    // ---------------------------------------------------------------------------
    // Stage 2: Sequential 1-Worker Storylet Expansion + Inner Loop
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage2");
    const s2Start = Date.now();
    const needsStage2Data = selectedStages.has("stage2") || lastStageIndex >= 3;
    if (selectedStages.has("stage2")) {
      emit({ type: "stage_start", stage: "stage2", timestamp: s2Start });
    }

    const proseTokensEnabled = Boolean(recipe.identity?.enableProseTokens);
    const prefixMsg = buildStage2Prefix(bible, recipe.enExemplars, proseTokensEnabled);
    const storylets: Storylet[] = [];
    const enByChunk: Record<string, LocaleChunk> = { global: { ...globalEn } };
    const dedupCorpus: DedupCandidate[] = [];

    const validateBridgeFulfillment = (
      candidate: Storylet,
      brief: BridgeBrief,
    ): HarnessDiagnostic[] => {
      if (brief.reason !== "missing_producer") return [];
      if (brief.missingItem) {
        const targetItem = brief.missingItem;
        const fulfilled = candidate.actions.some((a) => {
          const eRefs = collectEffectRefs(a.effects);
          if (!eRefs.addItems.includes(targetItem)) return false;
          return (
            !predicateRequiresItem(candidate.condition, targetItem) &&
            !predicateRequiresItem(a.condition, targetItem)
          );
        });
        if (!fulfilled) {
          return [
            {
              severity: "error",
              tier: 1,
              code: "BRIDGE_CONTRACT_UNFULFILLED",
              storyletId: candidate.id,
              chunkId: candidate.chunkId,
              message: `Bridge "${candidate.id}" must include an action emitting add_item("${targetItem}") without requiring has_item("${targetItem}").`,
            },
          ];
        }
      }
      if (brief.missingFlag) {
        const targetFlag = brief.missingFlag;
        const storyletRequiresFlag = candidate.condition
          ? collectPredicateRefs(candidate.condition).flags.includes(targetFlag)
          : false;
        const fulfilled = candidate.actions.some((a) => {
          const eRefs = collectEffectRefs(a.effects);
          if (!eRefs.setFlags.includes(targetFlag)) return false;
          const actionRequiresFlag = a.condition
            ? collectPredicateRefs(a.condition).flags.includes(targetFlag)
            : false;
          return !storyletRequiresFlag && !actionRequiresFlag;
        });
        if (!fulfilled) {
          return [
            {
              severity: "error",
              tier: 1,
              code: "BRIDGE_CONTRACT_UNFULFILLED",
              storyletId: candidate.id,
              chunkId: candidate.chunkId,
              message: `Bridge "${candidate.id}" must include an action emitting set_flag("${targetFlag}") without requiring has_flag("${targetFlag}").`,
            },
          ];
        }
      }
      return [];
    };

    const expandOneStorylet = async (
      itemId: string,
      chunkId: string,
      cacheHash: string,
      buildUserMsg: (negativeConstraint?: string) => ReturnType<typeof buildStage2UserMessage>,
      stageName = "stage2",
      requiredBridgeBrief?: BridgeBrief,
      bypassCache = false,
      allowLatestFallback = false,
      requireCachedOnly = false,
    ): Promise<void> => {
      assertNotAborted(options.signal, stageName);
      const cached = bypassCache
        ? null
        : cache.readWithFallback<{ storylet: Storylet; enStrings: LocaleChunk }>(
            "stage2",
            cacheHash,
            itemId,
            allowLatestFallback,
          );
      if (cached) {
        storylets.push(cached.storylet);
        enByChunk[cached.storylet.chunkId] = {
          ...(enByChunk[cached.storylet.chunkId] ?? {}),
          ...cached.enStrings,
        };
        dedupCorpus.push({
          id: cached.storylet.id,
          text: `${cached.enStrings[cached.storylet.titleKey] ?? ""} ${cached.enStrings[cached.storylet.bodyKey] ?? ""}`,
        });
        if (!requireCachedOnly) {
          emit({ type: "inner_gate", itemId, attempt: 1, passed: true });
        }
        return;
      }

      if (requireCachedOnly) {
        throw new Error(
          `Stage 2 checkpoint for storylet "${itemId}" is missing. Run stage2 first.`,
        );
      }

      const negativeConstraints: string[] = [];
      const addConstraint = (reason: string): void => {
        if (!negativeConstraints.includes(reason)) {
          negativeConstraints.push(reason);
        }
      };
      for (let attempt = 1; attempt <= 3; attempt++) {
        assertNotAborted(options.signal, stageName);
        const combinedConstraint =
          negativeConstraints.length > 0 ? negativeConstraints.join("\n- ") : undefined;
        try {
          const res = await llm.completeStructured(
            "stage2_storylet",
            Stage2OutputSchema,
            [prefixMsg, buildUserMsg(combinedConstraint)],
            makeStreamOptions(stageName, itemId),
          );
          emit({
            type: "llm_metrics",
            stage: stageName,
            itemId,
            tokensPerSec: res.metrics.tokensPerSec,
            promptTokens: res.metrics.promptTokens,
            completionTokens: res.metrics.completionTokens,
            prompt: res.prompt,
            response: res.raw,
          });

          const candidate = res.data.storylet;
          const diags = [
            ...validateStoryletAgainstBible(candidate, bible),
            ...validateStoryletLocaleKeys(candidate, res.data.enStrings, globalEn),
            ...(requiredBridgeBrief
              ? validateBridgeFulfillment(candidate, requiredBridgeBrief)
              : []),
            ...validatePersonaProseTokens(res.data.enStrings, proseTokensEnabled, "en", chunkId)
              .diagnostics,
          ];
          if (diags.length > 0) {
            const reason = diags.map((d) => d.message).join("; ");
            addConstraint(reason);
            emit({
              type: "inner_gate",
              itemId,
              attempt,
              passed: false,
              reason,
            });
            if (attempt === 3) {
              const errMsg = `Storylet "${itemId}" failed inner gate: ${reason}`;
              if (stageName === "stage2") {
                cache.recordError("stage2", errMsg, itemId);
              }
              throw new Error(errMsg);
            }
            continue;
          }

          const candidateText = `${res.data.enStrings[candidate.titleKey] ?? ""} ${res.data.enStrings[candidate.bodyKey] ?? ""}`;
          const dup = checkDuplicateAgainstCorpus(
            { id: candidate.id, text: candidateText },
            dedupCorpus,
          );
          if (dup) {
            const reason = `Too similar (${dup.similarity.toFixed(2)}) to "${dup.collidingId}": "${dup.collidingText.slice(0, 120)}". Write a completely different situation.`;
            addConstraint(reason);
            emit({
              type: "inner_gate",
              itemId,
              attempt,
              passed: false,
              reason,
            });
            if (attempt === 3) {
              const errMsg = `Storylet "${itemId}" collided after 3 attempts: ${reason}`;
              if (stageName === "stage2") {
                cache.recordError("stage2", errMsg, itemId);
              }
              throw new Error(errMsg);
            }
            continue;
          }

          const normalized: Storylet = { ...candidate, chunkId };
          cache.write(
            "stage2",
            cacheHash,
            {
              storylet: normalized,
              enStrings: res.data.enStrings,
            },
            itemId,
          );
          storylets.push(normalized);
          enByChunk[chunkId] = { ...(enByChunk[chunkId] ?? {}), ...res.data.enStrings };
          dedupCorpus.push({ id: normalized.id, text: candidateText });
          emit({ type: "inner_gate", itemId, attempt, passed: true });
          return;
        } catch (err) {
          assertNotAborted(options.signal, stageName);
          const errMsg = err instanceof Error ? err.message : String(err);
          // Re-throw terminal inner-gate / collision failures without emitting a duplicate retry event
          if (
            attempt === 3 &&
            (errMsg.startsWith(`Storylet "${itemId}" failed inner gate:`) ||
              errMsg.startsWith(`Storylet "${itemId}" collided after 3 attempts:`))
          ) {
            throw err;
          }
          addConstraint(errMsg);
          emit({
            type: "inner_gate",
            itemId,
            attempt,
            passed: false,
            reason: errMsg,
          });
          if (attempt === 3) {
            if (stageName === "stage2") {
              cache.recordError("stage2", errMsg, itemId);
            }
            throw err;
          }
        }
      }
    };

    if (needsStage2Data) {
      for (const item of bible.outline) {
        const hash = computeStage2Hash(
          bible,
          item,
          recipe.enExemplars,
          PROMPT_VERSION,
          provider.model,
          proseTokensEnabled,
        );
        if (hasExplicitStages && selectedStages.has("stage2")) {
          const shouldRun = shouldRunSelectedItem("stage2", hash, item.id);
          if (!shouldRun) {
            const existing = cache.readWithFallback<{
              storylet: Storylet;
              enStrings: LocaleChunk;
            }>("stage2", hash, item.id, true);
            if (existing) {
              storylets.push(existing.storylet);
              enByChunk[existing.storylet.chunkId] = {
                ...(enByChunk[existing.storylet.chunkId] ?? {}),
                ...existing.enStrings,
              };
              dedupCorpus.push({
                id: existing.storylet.id,
                text: `${existing.enStrings[existing.storylet.titleKey] ?? ""} ${existing.enStrings[existing.storylet.bodyKey] ?? ""}`,
              });
              emit({ type: "inner_gate", itemId: item.id, attempt: 1, passed: true });
            }
            continue;
          }
          await expandOneStorylet(
            item.id,
            item.chunkId,
            hash,
            (neg) => buildStage2UserMessage(item, neg),
            "stage2",
            undefined,
            true,
            false,
            false,
          );
          continue;
        }
        await expandOneStorylet(
          item.id,
          item.chunkId,
          hash,
          (neg) => buildStage2UserMessage(item, neg),
          "stage2",
          undefined,
          false,
          fallbackStage("stage2"),
          !selectedStages.has("stage2"),
        );
      }
    }

    if (selectedStages.has("stage2")) {
      emit({
        type: "stage_done",
        stage: "stage2",
        durationMs: Date.now() - s2Start,
        timestamp: Date.now(),
      });
    }

    if (lastStageIndex < 2) {
      emit({ type: "complete", distDir, reportPath });
      return {
        distDir,
        reportPath,
        worldHash: "partial",
        storyletCount: storylets.length,
        diagnostics: [],
        ...(runLogger ? { logDir: runLogger.runDir } : {}),
      };
    }

    // ---------------------------------------------------------------------------
    // Stage 3: Build-Time Procedural Vector Scenes or Local pack.json Assets
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage3");
    const s3Start = Date.now();
    const needsStage3Data = selectedStages.has("stage3") || lastStageIndex >= 3;
    if (selectedStages.has("stage3")) {
      emit({ type: "stage_start", stage: "stage3", timestamp: s3Start });
    }

    const scenes: Record<string, CompiledSceneAsset> = {};
    if (needsStage3Data) {
      if (recipe.sceneArt?.packPath) {
        const localPack = loadLocalScenePack(recipe.sceneArt.packPath, worldDir);
        for (const bgBrief of bible.bgTags) {
          assertNotAborted(options.signal, "stage3");
          scenes[bgBrief.id] = localPack.resolveScene(bgBrief.id);
        }
      } else {
        for (const bgBrief of bible.bgTags) {
          assertNotAborted(options.signal, "stage3");
          const specHash = computeStage3Hash(
            bgBrief,
            recipe.svgPalette,
            PROMPT_VERSION,
            provider.model,
          );
          const shouldRunScene = shouldRunSelectedItem("stage3", specHash, bgBrief.id);
          const skipSelectedScene =
            hasExplicitStages && selectedStages.has("stage3") && !shouldRunScene;
          const cached = shouldRunScene
            ? null
            : cache.readWithFallback<{ spec?: SceneSpec }>(
                "stage3",
                specHash,
                bgBrief.id,
                skipSelectedScene ? true : fallbackStage("stage3"),
              );
          if (cached?.spec) {
            scenes[bgBrief.id] = renderProceduralVectorScene(
              cached.spec,
              recipe.svgPalette,
              `${recipe.slug}:${bgBrief.id}`,
            );
            if (selectedStages.has("stage3")) {
              emit({ type: "inner_gate", itemId: bgBrief.id, attempt: 1, passed: true });
            }
            continue;
          }

          if (!selectedStages.has("stage3") || skipSelectedScene) {
            if (lastStageIndex >= 3) {
              scenes[bgBrief.id] = renderProceduralVectorScene(
                DEFAULT_SCENE_SPEC,
                recipe.svgPalette,
                `${recipe.slug}:${bgBrief.id}`,
              );
            }
            continue;
          }

          let resolvedSpec: SceneSpec | null = null;
          let reason = "";
          for (let attempt = 1; attempt <= 3; attempt++) {
            assertNotAborted(options.signal, "stage3");
            const msgs = buildStage3Messages(bgBrief, recipe.svgPalette);
            if (reason) {
              msgs.push({
                role: "user",
                content: `Your previous SceneSpec failed validation: ${reason}. Return valid closed-vocabulary SceneSpec JSON only.`,
              });
            }
            try {
              const res = await llm.completeStructured(
                "stage3_scene_spec",
                SceneSpecSchema,
                msgs,
                makeStreamOptions("stage3", bgBrief.id),
              );
              emit({
                type: "llm_metrics",
                stage: "stage3",
                itemId: bgBrief.id,
                tokensPerSec: res.metrics.tokensPerSec,
                promptTokens: res.metrics.promptTokens,
                completionTokens: res.metrics.completionTokens,
                prompt: res.prompt,
                response: res.raw,
              });
              resolvedSpec = res.data;
              cache.write("stage3", specHash, { spec: resolvedSpec }, bgBrief.id);
              emit({ type: "inner_gate", itemId: bgBrief.id, attempt, passed: true });
              break;
            } catch (err) {
              assertNotAborted(options.signal, "stage3");
              reason = err instanceof Error ? err.message : String(err);
              emit({
                type: "inner_gate",
                itemId: bgBrief.id,
                attempt,
                passed: false,
                reason,
              });
            }
          }

          if (!resolvedSpec) {
            cache.recordError("stage3", reason || "Failed after 3 attempts", bgBrief.id);
            console.warn(
              `[zerostory] Stage 3 fallback SceneSpec for "${bgBrief.id}" after 3 failed attempts: ${reason}`,
            );
            resolvedSpec = DEFAULT_SCENE_SPEC;
          }

          scenes[bgBrief.id] = renderProceduralVectorScene(
            resolvedSpec,
            recipe.svgPalette,
            `${recipe.slug}:${bgBrief.id}`,
          );
        }
      }
    }

    if (selectedStages.has("stage3")) {
      emit({
        type: "stage_done",
        stage: "stage3",
        durationMs: Date.now() - s3Start,
        timestamp: Date.now(),
      });
    }

    if (lastStageIndex < 3) {
      emit({ type: "complete", distDir, reportPath });
      return {
        distDir,
        reportPath,
        worldHash: "partial",
        storyletCount: storylets.length,
        diagnostics: [],
        ...(runLogger ? { logDir: runLogger.runDir } : {}),
      };
    }

    // ---------------------------------------------------------------------------
    // Stage 4: Outer Harness Loop (Static Reachability + Monte Carlo + Bridges)
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage4");
    const s4Start = Date.now();
    if (selectedStages.has("stage4")) {
      emit({ type: "stage_start", stage: "stage4", timestamp: s4Start });
    }

    const buildInMemoryBundle = (): WorldBundleData => {
      const chunkIds = [...new Set(storylets.map((s) => s.chunkId))];
      const chunks: WorldBundleData["chunks"] = {};
      const manifestChunks: WorldBundleData["manifest"]["chunks"] = {};
      for (let i = 0; i < chunkIds.length; i++) {
        const id = chunkIds[i] as string;
        const next = chunkIds[i + 1];
        chunks[id] = { chunkId: id, storylets: storylets.filter((s) => s.chunkId === id) };
        manifestChunks[id] = {
          chunkId: id,
          loadTrigger:
            recipe.chunkStrategy === "by_day" || recipe.chunkStrategy === "by_phase"
              ? { op: "cmp_phase", cmp: "gte", value: i + 1 }
              : i === 0
                ? { op: "cmp_phase", cmp: "gte", value: 1 }
                : { op: "has_flag", flag: `entered_${id}` },
          prefetchNext: next ? [next] : [],
        };
      }

      const fallbackEnding =
        bible.endings.find((e) => e.category === "death") ??
        bible.endings[bible.endings.length - 1];

      return {
        manifest: {
          schemaVersion: SCHEMA_VERSION,
          worldHash: "in-memory",
          defaultLocale: recipe.locales[0] ?? "en",
          locales: [...recipe.locales],
          chunkStrategy: recipe.chunkStrategy,
          initialChunkId: chunkIds[0] ?? "chunk-1",
          allowFreeText: false,
          chunks: manifestChunks,
          assets: Object.fromEntries(
            Object.entries(scenes).map(([id, asset]) => [
              id,
              {
                path: `assets/${id}.${asset.format === "webp" ? "webp" : "svg"}`,
                width: asset.width,
                height: asset.height,
                format: asset.format,
                ...(asset.pixelated ? { pixelated: true } : {}),
              },
            ]),
          ),
        },
        globalChunk: {
          schemaVersion: SCHEMA_VERSION,
          worldHash: "in-memory",
          ticksPerPhase: recipe.ticksPerPhase,
          maxPhase: recipe.maxPhase,
          stats: recipe.stats.map((s) => ({
            id: s.id,
            labelKey: `stat.${s.id}`,
            initial: s.initial,
            min: s.min,
            max: s.max,
          })),
          axes: recipe.axes.map((a) => ({
            id: a.id,
            labelKey: `axis.${a.id}`,
            initial: a.initial,
            min: a.min,
            max: a.max,
          })),
          endings: bible.endings,
          fallbackEndingId: fallbackEnding?.id ?? "",
          archetypes: bible.archetypes,
          globalStorylets: [],
          palette: [...recipe.svgPalette],
          ...(recipe.avatar
            ? {
                avatar: {
                  moodRules: recipe.avatar.moodRules,
                  ...(recipe.avatar.ageStages ? { ageStages: recipe.avatar.ageStages } : {}),
                  defaultMood: recipe.avatar.defaultMood,
                },
              }
            : {}),
        },
        chunks,
        locales: { en: enByChunk },
      };
    };

    let lastStatic = validateWorldStatic(buildInMemoryBundle(), { minStoryletsPerChunk });
    let lastMc = runMonteCarlo(buildInMemoryBundle(), {
      runsPerStrategy: options.monteCarloRunsPerStrategy ?? 200,
      winRateBand: recipe.winRateBand,
      maxEndingShare: recipe.maxEndingShare,
      minStoryletsPerChunk,
      producerConsumerMap: lastStatic.producerConsumerMap,
    });

    const defaultBgTag = bible.bgTags[0]?.id ?? "scene_1";
    const effectiveStoryletCeiling = Math.max(storyletCeiling, storylets.length + maxOuterRounds);
    let bridgeCounter = 0;

    const deriveStaticProducerBriefs = (
      pcm: ProducerConsumerMap,
      orderedChunkIds: ReadonlyArray<string>,
    ): BridgeBrief[] => {
      const fallbackChunk = orderedChunkIds[0] ?? "day-1";
      const chunkIndex = new Map<string, number>(orderedChunkIds.map((id, idx) => [id, idx]));
      const storyletChunkMap = new Map<string, string>(storylets.map((s) => [s.id, s.chunkId]));

      const resolveEarliestChunk = (consumers: ReadonlyArray<string>): string => {
        let bestIdx = Number.POSITIVE_INFINITY;
        let bestChunk = fallbackChunk;
        for (const consumerId of consumers) {
          const ch = storyletChunkMap.get(consumerId);
          if (!ch) continue;
          const idx = chunkIndex.get(ch);
          if (idx !== undefined && idx < bestIdx) {
            bestIdx = idx;
            bestChunk = ch;
          }
        }
        return bestChunk;
      };

      const briefs: BridgeBrief[] = [];
      for (const [item, entry] of Object.entries(pcm.items)) {
        if (entry.producers.length === 0 && entry.consumers.length > 0) {
          briefs.push({
            chunkId: resolveEarliestChunk(entry.consumers),
            missingItem: item,
            reason: "missing_producer",
          });
        }
      }
      for (const [flag, entry] of Object.entries(pcm.flags)) {
        if (entry.producers.length === 0 && entry.consumers.length > 0) {
          briefs.push({
            chunkId: resolveEarliestChunk(entry.consumers),
            missingFlag: flag,
            reason: "missing_producer",
          });
        }
      }
      return briefs;
    };

    if (selectedStages.has("stage4")) {
      const stage4BridgeIds: string[] = [];
      for (let round = 1; round <= maxOuterRounds; round++) {
        assertNotAborted(options.signal, "stage4");
        const bundle = buildInMemoryBundle();
        lastStatic = validateWorldStatic(bundle, { minStoryletsPerChunk });
        lastMc = runMonteCarlo(bundle, {
          runsPerStrategy: options.monteCarloRunsPerStrategy ?? 200,
          winRateBand: recipe.winRateBand,
          maxEndingShare: recipe.maxEndingShare,
          minStoryletsPerChunk,
          producerConsumerMap: lastStatic.producerConsumerMap,
        });

        emit({
          type: "monte_carlo",
          round,
          runs: lastMc.totalRuns,
          winRate: lastMc.winRate,
          unreachableEndings: lastMc.unreachableNonSecretEndings,
          maxEndingShare: lastMc.maxEndingShare,
        });

        const orderedChunkIds = Object.keys(bundle.manifest.chunks);
        const staticProducerBriefs = deriveStaticProducerBriefs(
          lastStatic.producerConsumerMap,
          orderedChunkIds,
        );
        const seenMissing = new Set<string>();
        const combinedBriefs: BridgeBrief[] = [];
        for (const brief of [...staticProducerBriefs, ...lastMc.bridgeBriefs]) {
          const dedupKey = brief.missingItem
            ? `item:${brief.missingItem}`
            : brief.missingFlag
              ? `flag:${brief.missingFlag}`
              : null;
          if (dedupKey) {
            if (seenMissing.has(dedupKey)) continue;
            seenMissing.add(dedupKey);
          }
          combinedBriefs.push(brief);
        }

        if (combinedBriefs.length === 0 || round === maxOuterRounds) {
          break;
        }

        for (const brief of combinedBriefs) {
          if (storylets.length >= effectiveStoryletCeiling) break;
          bridgeCounter++;
          const newId = `bridge_${round}_${bridgeCounter}`;
          emit({ type: "bridge_brief", round, brief });

          const targetLabel =
            brief.missingItem ?? brief.missingFlag ?? brief.targetEndingId ?? brief.chunkId;
          const syntheticOutline = {
            id: newId,
            chunkId: brief.chunkId,
            bgTag: defaultBgTag,
            isBeatCheckpoint: false,
            premise: `Bridge for ${brief.reason}: ${targetLabel}`,
            producesFlags: brief.missingFlag ? [brief.missingFlag] : [],
            requiresFlags: [],
          };
          const hash = computeStage2Hash(
            bible,
            syntheticOutline,
            recipe.enExemplars,
            PROMPT_VERSION,
            provider.model,
            proseTokensEnabled,
          );
          await expandOneStorylet(
            newId,
            brief.chunkId,
            hash,
            (neg) => buildStage4BridgeUserMessage(brief, newId, defaultBgTag, neg),
            "stage4",
            brief.reason === "missing_producer" ? brief : undefined,
          );
          stage4BridgeIds.push(newId);
        }
      }

      cache.write("stage4", stage1Hash, { bridgeIds: stage4BridgeIds });

      emit({
        type: "stage_done",
        stage: "stage4",
        durationMs: Date.now() - s4Start,
        timestamp: Date.now(),
      });
    } else if (lastStageIndex >= 4) {
      // Reload any cached Stage 4 bridge storylets so standalone Stage 5 / Stage 6 runs include them
      const cachedStage4 = cache.readLatest<{ bridgeIds?: string[] }>("stage4");
      const existingIds = new Set(storylets.map((s) => s.id));
      for (const bridgeId of cachedStage4?.bridgeIds ?? []) {
        if (existingIds.has(bridgeId)) continue;
        const entry = cache.readLatest<{ storylet: Storylet; enStrings: LocaleChunk }>(
          "stage2",
          bridgeId,
        );
        if (!entry?.storylet) continue;
        storylets.push(entry.storylet);
        existingIds.add(bridgeId);
        enByChunk[entry.storylet.chunkId] = {
          ...(enByChunk[entry.storylet.chunkId] ?? {}),
          ...entry.enStrings,
        };
      }
      if ((cachedStage4?.bridgeIds?.length ?? 0) > 0) {
        lastStatic = validateWorldStatic(buildInMemoryBundle(), { minStoryletsPerChunk });
        lastMc = runMonteCarlo(buildInMemoryBundle(), {
          runsPerStrategy: options.monteCarloRunsPerStrategy ?? 200,
          winRateBand: recipe.winRateBand,
          maxEndingShare: recipe.maxEndingShare,
          minStoryletsPerChunk,
          producerConsumerMap: lastStatic.producerConsumerMap,
        });
      }
    }

    if (lastStageIndex < 4) {
      emit({ type: "complete", distDir, reportPath });
      return {
        distDir,
        reportPath,
        worldHash: "partial",
        storyletCount: storylets.length,
        diagnostics: [...lastStatic.diagnostics, ...lastMc.diagnostics],
        ...(runLogger ? { logDir: runLogger.runDir } : {}),
      };
    }

    // ---------------------------------------------------------------------------
    // Stage 5: Automated EN -> Target Locales Translation + i18n QA Gate
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage5");
    const s5Start = Date.now();
    if (selectedStages.has("stage5")) {
      emit({ type: "stage_start", stage: "stage5", timestamp: s5Start });
    }

    const locales: Record<string, Record<string, LocaleChunk>> = {
      en: enByChunk,
    };
    const stage5Diagnostics: HarnessDiagnostic[] = [];

    if (!options.skipTranslation) {
      const stage5Provider = options.translationProvider ?? provider;
      const stage5Llm = options.translationProvider
        ? new LlmClient({
            config: options.translationProvider,
            apiKey:
              options.translationApiKey ??
              process.env.ZEROSTORY_TRANSLATION_API_KEY ??
              options.apiKey,
            signal: options.signal,
            sessionLabel: "translation",
            onCallLog: runLogger ? (entry) => runLogger.logLlmCall(entry) : undefined,
          })
        : llm;

      for (const lang of recipe.locales) {
        if (lang === "en") continue;
        locales[lang] = {};
        const exemplars = lang === "th" ? recipe.thExemplars : recipe.enExemplars;

        for (const [chunkId, enChunk] of Object.entries(enByChunk)) {
          assertNotAborted(options.signal, "stage5");
          const itemKey = `${lang}:${chunkId}`;
          const trHash = computeStage5Hash(
            enChunk,
            exemplars,
            PROMPT_VERSION,
            stage5Provider.model,
            proseTokensEnabled,
          );
          const shouldRunChunk = shouldRunSelectedItem("stage5", trHash, itemKey);
          const skipSelectedChunk =
            hasExplicitStages && selectedStages.has("stage5") && !shouldRunChunk;
          const cached = shouldRunChunk
            ? null
            : cache.readWithFallback<LocaleChunk>(
                "stage5",
                trHash,
                itemKey,
                skipSelectedChunk ? true : fallbackStage("stage5"),
              );
          if (cached) {
            locales[lang][chunkId] = cached;
            continue;
          }

          if (!selectedStages.has("stage5") || skipSelectedChunk) {
            if (lastStageIndex >= 5) {
              locales[lang][chunkId] = { ...enChunk };
            }
            continue;
          }

          let translated: LocaleChunk;
          try {
            translated = await translateLocaleChunk({
              llm: stage5Llm,
              sourceEn: enChunk,
              targetLocale: lang,
              exemplars,
              chunkId,
              maxContextTokens: stage5Provider.maxContextTokens,
              enableProseTokens: proseTokensEnabled,
              onDiagnostic: (diag) => stage5Diagnostics.push(diag),
              onStreamProgress: (() => {
                let lastEmitAt = 0;
                return (itemId: string, progress: LlmStreamProgress) => {
                  const now = performance.now();
                  if (lastEmitAt !== 0 && now - lastEmitAt < 200) return;
                  lastEmitAt = now;
                  emit({
                    type: "llm_stream",
                    stage: "stage5",
                    itemId,
                    tokensPerSec: progress.tokensPerSec,
                    completionTokens: progress.completionTokens,
                    elapsedMs: progress.elapsedMs,
                  });
                };
              })(),
              onMetrics: (itemId, metrics, trace) => {
                emit({
                  type: "llm_metrics",
                  stage: "stage5",
                  itemId,
                  tokensPerSec: metrics.tokensPerSec,
                  promptTokens: metrics.promptTokens,
                  completionTokens: metrics.completionTokens,
                  prompt: trace?.prompt,
                  response: trace?.response,
                });
              },
            });
          } catch (err) {
            assertNotAborted(options.signal, "stage5");
            cache.recordError("stage5", err instanceof Error ? err.message : String(err), itemKey);
            throw err;
          }
          cache.write("stage5", trHash, translated, itemKey);
          locales[lang][chunkId] = translated;
        }
      }
    }

    if (selectedStages.has("stage5")) {
      emit({
        type: "stage_done",
        stage: "stage5",
        durationMs: Date.now() - s5Start,
        timestamp: Date.now(),
      });
    }

    if (lastStageIndex < 5) {
      emit({ type: "complete", distDir, reportPath });
      return {
        distDir,
        reportPath,
        worldHash: "partial",
        storyletCount: storylets.length,
        diagnostics: [...lastStatic.diagnostics, ...lastMc.diagnostics, ...stage5Diagnostics],
        ...(runLogger ? { logDir: runLogger.runDir } : {}),
      };
    }

    // ---------------------------------------------------------------------------
    // Stage 6: Static Export + Playwright Smoke + HTML Coverage Report
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage6");
    const s6Start = Date.now();
    emit({ type: "stage_start", stage: "stage6", timestamp: s6Start });

    const avatarPack =
      recipe.avatar?.mode === "pack"
        ? loadLocalAvatarPack(recipe.avatar.packPath, options.worldDir)
        : undefined;
    const identityPool = recipe.identity ? compileIdentityPool(recipe) : undefined;

    const exported = exportStaticWorld({
      recipe,
      bible,
      storylets,
      locales,
      scenes,
      distDir,
      shellDir: options.shellDir,
      avatarsDir: options.avatarsDir,
      avatarPack,
      identityPool,
    });

    const allDiagnostics: HarnessDiagnostic[] = [
      ...lastStatic.diagnostics,
      ...lastMc.diagnostics,
      ...stage5Diagnostics,
    ];

    if (!options.skipPlaywright) {
      const smoke = await runPlaywrightSmoke({
        distDir: exported.distDir,
        locales: exported.manifest.locales,
      });
      allDiagnostics.push(...smoke.diagnostics);
    }

    for (const diag of allDiagnostics) {
      emit({ type: "diagnostic", diagnostic: diag });
    }

    const finalBundle: WorldBundleData = {
      manifest: exported.manifest,
      globalChunk: exported.globalChunk,
      chunks: exported.chunks,
      locales,
      identityPool,
    };

    dumpLocaleTranscripts(finalBundle, lastMc, join(worldDir, "transcripts"));

    mkdirSync(dirname(reportPath), { recursive: true });
    const reportHtml = generateCoverageReportHtml({
      worldTitle: recipe.title,
      bundle: finalBundle,
      monteCarlo: lastMc,
      producerConsumerMap: lastStatic.producerConsumerMap,
      diagnostics: allDiagnostics,
    });
    writeFileSync(reportPath, reportHtml, "utf8");

    emit({
      type: "stage_done",
      stage: "stage6",
      durationMs: Date.now() - s6Start,
      timestamp: Date.now(),
    });
    emit({ type: "complete", distDir: exported.distDir, reportPath });

    return {
      distDir: exported.distDir,
      reportPath,
      worldHash: exported.worldHash,
      storyletCount: storylets.length,
      diagnostics: allDiagnostics,
      ...(runLogger ? { logDir: runLogger.runDir } : {}),
    };
  };

  try {
    const result = await execute();
    const diagnosticErrors = result.diagnostics.filter((d) => d.severity === "error").length;
    const diagnosticWarnings = result.diagnostics.filter((d) => d.severity === "warning").length;
    runLogger?.finish("completed", {
      distDir: result.distDir,
      reportPath: result.reportPath,
      storyletCount: result.storyletCount,
      diagnosticErrors,
      diagnosticWarnings,
    });
    return result;
  } catch (err) {
    if (err instanceof ForgeAbortedError || options.signal?.aborted) {
      const stoppedStage = err instanceof ForgeAbortedError ? err.stage : currentStage;
      runLogger?.logError(stoppedStage, err);
      runLogger?.finish("stopped", { error: err });
    } else {
      runLogger?.logError(currentStage, err);
      runLogger?.finish("failed", { error: err });
    }
    throw err;
  }
}
