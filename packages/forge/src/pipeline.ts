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
import { type ImpactDiagnostic, compileActiveWorld } from "./active-world-compiler.ts";
import { loadLocalAvatarPack } from "./avatar-pack.ts";
import {
  CheckpointStore,
  type EditableStage,
  type GenerationMeta,
  type Stage5LocaleMap,
  computeStage1EffectiveHash,
  computeStage2EffectiveHash,
  computeStage3EffectiveHash,
  computeStage5KeyHash,
} from "./checkpoint-store.ts";
import { exportStaticWorld } from "./exporter.ts";
import { compileIdentityPool } from "./identity-compiler.ts";
import { type ImpactPlan, planImpact } from "./impact-planner.ts";
import { LlmClient, type LlmStreamProgress } from "./llm-client.ts";
import {
  PROMPT_VERSION,
  buildStage1Messages,
  buildStage1PhaseExpansionMessages,
  buildStage2Prefix,
  buildStage2UserMessage,
  buildStage3Messages,
  buildStage4BridgeUserMessage,
} from "./prompts.ts";
import { RunLogger } from "./run-logger.ts";
import { loadLocalScenePack } from "./scene-art/local-pack.ts";
import { renderProceduralVectorScene } from "./scene-art/procedural-vector.ts";
import type { CompiledSceneAsset } from "./scene-art/types.ts";
import { backfillGlobalUiKeys, syncStage1Metadata } from "./stage-artifacts.ts";
import { translateLocaleChunk } from "./translator.ts";

const DEFAULT_SCENE_SPEC: SceneSpec = {
  biome: "coast",
  timeOfDay: "dusk",
  weather: "clear",
  lighting: "warm",
  motif: "none",
};

export const FORGE_STAGES = ["stage1", "stage2", "stage3", "stage4", "stage5", "stage6"] as const;
export type ForgeStage = (typeof FORGE_STAGES)[number];

export function isForgeStage(value: string): value is ForgeStage {
  return (FORGE_STAGES as readonly string[]).includes(value);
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

const Stage1PhaseExpansionOutputSchema = z.object({
  outline: z.array(OutlineItemSchema).min(1),
  newBgTags: z.array(BgTagBriefSchema).optional(),
  newFlags: z.array(z.string().min(1)).optional(),
  newItems: z.array(z.string().min(1)).optional(),
  newEndings: z.array(BoundedEndingSchema).optional(),
  newGlobalEn: z.record(z.string(), z.string()).optional(),
});

const CmpOpSchema = z.enum(["lt", "lte", "eq", "gte", "gt"]);

export function buildStage2OutputSchema(bible: WorldBible) {
  const leafVariants: z.ZodTypeAny[] = [
    z.object({ op: z.literal("cmp_phase"), cmp: CmpOpSchema, value: z.number().int() }),
    z.object({
      op: z.literal("tick_between"),
      min: z.number().int().min(0),
      max: z.number().int().min(0),
    }),
  ];
  if (bible.stats.length > 0) {
    leafVariants.push(
      z.object({
        op: z.literal("cmp"),
        target: z.literal("stat"),
        id: z.enum(bible.stats as [string, ...string[]]),
        cmp: CmpOpSchema,
        value: z.number().finite(),
      }),
    );
  }
  if (bible.axes.length > 0) {
    leafVariants.push(
      z.object({
        op: z.literal("cmp"),
        target: z.literal("axis"),
        id: z.enum(bible.axes as [string, ...string[]]),
        cmp: CmpOpSchema,
        value: z.number().finite(),
      }),
    );
  }
  if (bible.flags.length > 0) {
    leafVariants.push(
      z.object({
        op: z.literal("has_flag"),
        flag: z.enum(bible.flags as [string, ...string[]]),
      }),
    );
  }
  if (bible.items.length > 0) {
    leafVariants.push(
      z.object({
        op: z.literal("has_item"),
        item: z.enum(bible.items as [string, ...string[]]),
      }),
    );
  }

  const leafSchema = z.union(leafVariants as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]]);
  const depth1Schema = z.union([
    leafSchema,
    z.object({ op: z.literal("and"), predicates: z.array(leafSchema).min(1) }),
    z.object({ op: z.literal("or"), predicates: z.array(leafSchema).min(1) }),
    z.object({ op: z.literal("not"), predicate: leafSchema }),
  ]);
  const predSchema = z.union([
    leafSchema,
    z.object({ op: z.literal("and"), predicates: z.array(depth1Schema).min(1) }),
    z.object({ op: z.literal("or"), predicates: z.array(depth1Schema).min(1) }),
    z.object({ op: z.literal("not"), predicate: depth1Schema }),
  ]);

  const effectVariants: z.ZodTypeAny[] = [
    z.object({ op: z.literal("add_milestone"), milestoneKey: z.string().min(1) }),
    z.object({ op: z.literal("advance_phase"), delta: z.number().int().min(1) }),
  ];
  if (bible.stats.length > 0) {
    effectVariants.push(
      z.object({
        op: z.literal("stat_delta"),
        stat: z.enum(bible.stats as [string, ...string[]]),
        delta: z.number().finite(),
      }),
    );
  }
  if (bible.axes.length > 0) {
    effectVariants.push(
      z.object({
        op: z.literal("axis_delta"),
        axis: z.enum(bible.axes as [string, ...string[]]),
        delta: z.number().finite(),
      }),
    );
  }
  if (bible.flags.length > 0) {
    const flagEnum = z.enum(bible.flags as [string, ...string[]]);
    effectVariants.push(
      z.object({ op: z.literal("set_flag"), flag: flagEnum }),
      z.object({ op: z.literal("clear_flag"), flag: flagEnum }),
    );
  }
  if (bible.items.length > 0) {
    const itemEnum = z.enum(bible.items as [string, ...string[]]);
    effectVariants.push(
      z.object({ op: z.literal("add_item"), item: itemEnum }),
      z.object({ op: z.literal("remove_item"), item: itemEnum }),
    );
  }

  const constrainedEffectSchema = z.union(
    effectVariants as [z.ZodTypeAny, z.ZodTypeAny, ...z.ZodTypeAny[]],
  );
  const bgTagIds = bible.bgTags.map((b) => b.id);
  const bgTagSchema =
    bgTagIds.length > 0 ? z.enum(bgTagIds as [string, ...string[]]) : z.string().min(1);

  const constrainedActionSchema = z.object({
    id: z.string().min(1),
    labelKey: z.string().min(1),
    outcomeTextKey: z.string().min(1),
    timeCost: z.number().int().min(0),
    condition: predSchema.nullable().optional(),
    effects: z.array(constrainedEffectSchema),
  });

  const constrainedStoryletSchema = z.object({
    id: z.string().min(1),
    chunkId: z.string().min(1),
    titleKey: z.string().min(1),
    bodyKey: z.string().min(1),
    bgTag: bgTagSchema,
    condition: predSchema.nullable().optional(),
    isBeatCheckpoint: z.boolean(),
    priority: z.number().int(),
    weight: z.number().positive(),
    cooldownTurns: z.number().int().min(0),
    repeatable: z.boolean(),
    actions: z.array(constrainedActionSchema).min(1),
  });

  return z.object({
    storylet: constrainedStoryletSchema,
    enStrings: z.record(z.string(), z.string()),
  });
}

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

function minRequiredFlagOrItemCount(predicate: Ending["trigger"]): Set<string> {
  switch (predicate.op) {
    case "has_flag":
      return new Set([`flag:${predicate.flag}`]);
    case "has_item":
      return new Set([`item:${predicate.item}`]);
    case "and": {
      const combined = new Set<string>();
      for (const child of predicate.predicates) {
        for (const req of minRequiredFlagOrItemCount(child)) {
          combined.add(req);
        }
      }
      return combined;
    }
    case "or": {
      let best: Set<string> | null = null;
      for (const child of predicate.predicates) {
        const reqs = minRequiredFlagOrItemCount(child);
        if (best === null || reqs.size < best.size) {
          best = reqs;
        }
      }
      return best ?? new Set();
    }
    default:
      return new Set();
  }
}

export function validateStage1EndingComplexity(
  endings: ReadonlyArray<Ending>,
  recipe: Pick<WorldRecipe, "maxPhase" | "ticksPerPhase" | "maxEndingTriggerFlags">,
): string[] {
  const totalTicks = recipe.maxPhase * recipe.ticksPerPhase;
  const maxRequired = recipe.maxEndingTriggerFlags ?? Math.max(2, Math.floor(totalTicks / 4));
  const errors: string[] = [];
  for (const ending of endings) {
    if (ending.secret) continue;
    const minReqs = minRequiredFlagOrItemCount(ending.trigger);
    if (minReqs.size > maxRequired) {
      errors.push(
        `Non-secret ending "${ending.id}" requires at least ${minReqs.size} distinct flags/items in one path (${Array.from(minReqs).join(", ")}), exceeding the limit of ${maxRequired} for a ${totalTicks}-tick world. Simplify its trigger to <= ${maxRequired} required flags/items or use an "or" of simpler paths.`,
      );
    }
  }
  return errors;
}

export function validateStage1LocaleKeys(bible: WorldBible, globalEn: LocaleChunk): string[] {
  const errors: string[] = [];
  const hasKey = (key: string): boolean => {
    const val = globalEn[key];
    return typeof val === "string" && val.trim().length > 0;
  };
  for (const ending of bible.endings) {
    if (!hasKey(ending.titleKey)) {
      errors.push(
        `Missing globalEn key "${ending.titleKey}" for ending "${ending.id}" title. Add "${ending.titleKey}": "<English title>" to globalEn.`,
      );
    }
    if (!hasKey(ending.epilogueKey)) {
      errors.push(
        `Missing globalEn key "${ending.epilogueKey}" for ending "${ending.id}" epilogue. Add "${ending.epilogueKey}": "<English epilogue>" to globalEn.`,
      );
    }
  }
  for (const arch of bible.archetypes) {
    if (!hasKey(arch.titleKey)) {
      errors.push(
        `Missing globalEn key "${arch.titleKey}" for archetype "${arch.id}" title. Add "${arch.titleKey}": "<English title>" to globalEn.`,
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
  const index = cache.readIndex();
  if (stage === "stage1") {
    if (!index.stage1 || cache.readStage1() === null) return "missing";
    if (index.stage1.isOverride || index.stage1.hash === hash) return "done";
    return "changed";
  }
  if (!itemKey) return "missing";
  if (stage === "stage2") {
    const rec = index.stage2?.[itemKey];
    if (!rec || cache.readStage2(itemKey) === null) return "missing";
    if (rec.isOverride || rec.hash === hash) return "done";
    return "changed";
  }
  if (stage === "stage3") {
    const rec = index.stage3?.[itemKey];
    if (!rec || cache.readStage3(itemKey) === null) return "missing";
    if (rec.isOverride || rec.hash === hash) return "done";
    return "changed";
  }
  const map = cache.readStage5LocaleMap(itemKey);
  return Object.keys(map).length > 0 ? "done" : "missing";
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
  hardErrors: ImpactDiagnostic[];
  softWarnings: ImpactDiagnostic[];
  impactPlan: ImpactPlan;
}

export function inspectForgeProgress(options: {
  recipe: WorldRecipe;
  modelId: string;
  translationModelId?: string;
  cacheRoot?: string;
  worldDir?: string;
}): ForgeCheckpointProgress {
  const { recipe } = options;
  const cache = new CheckpointStore(recipe.slug, options.cacheRoot ?? ".zerostory-cache");
  const snapshot = cache.readSnapshot();
  const plan = planImpact(recipe, snapshot);
  const s1 = snapshot.stage1;

  const s1Action = plan.stages.stage1.action;
  const stage1HasHardError = plan.hardErrors.some((e) => e.stage === "stage1");
  const stage1Error = cache.hasError("stage1") || stage1HasHardError ? 1 : 0;
  const stage1Done = s1 !== null && s1Action === "skip" && stage1Error === 0;
  const stage1Stale = s1 !== null && s1Action !== "skip";
  const stage1Stats: StageProgressStats = {
    total: 1,
    done: stage1Done ? 1 : 0,
    missing: s1 === null && !stage1Error ? 1 : 0,
    error: stage1Error,
    changed: stage1Stale && !stage1Error ? 1 : 0,
  };

  if (!s1) {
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
      hardErrors: plan.hardErrors,
      softWarnings: plan.softWarnings,
      impactPlan: plan,
    };
  }

  const s2 = plan.stages.stage2;
  const s2PreservedErr = s2.preserved.filter((id) => cache.hasError("stage2", id)).length;
  const s2GenErr = s2.toGenerate.filter((id) => cache.hasError("stage2", id)).length;
  const s2RegenErr = s2.toRegenerate.filter((id) => cache.hasError("stage2", id)).length;
  const s2ErrorCount = s2PreservedErr + s2GenErr + s2RegenErr;
  const stage2Total = s2.preserved.length + s2.toGenerate.length + s2.toRegenerate.length;
  const stage2Done = s2.preserved.length - s2PreservedErr;
  const stage2Stats: StageProgressStats = {
    total: stage2Total,
    done: stage2Done,
    missing: Math.max(0, s2.toGenerate.length - s2GenErr),
    error: s2ErrorCount,
    changed: Math.max(0, s2.toRegenerate.length - s2RegenErr),
  };

  const s3 = plan.stages.stage3;
  const s3PreservedErr = s3.preserved.filter((id) => cache.hasError("stage3", id)).length;
  const s3GenErr = s3.toGenerate.filter((id) => cache.hasError("stage3", id)).length;
  const s3RegenErr = s3.toRegenerate.filter((id) => cache.hasError("stage3", id)).length;
  const s3ErrorCount = s3PreservedErr + s3GenErr + s3RegenErr;
  const stage3Total = s3.preserved.length + s3.toGenerate.length + s3.toRegenerate.length;
  const stage3Done = s3.preserved.length - s3PreservedErr;
  const stage3Stats: StageProgressStats = {
    total: stage3Total,
    done: stage3Done,
    missing: Math.max(0, s3.toGenerate.length - s3GenErr),
    error: s3ErrorCount,
    changed: Math.max(0, s3.toRegenerate.length - s3RegenErr),
  };

  // Per-key Stage 5 counts independent of Stage 2 completion (include missing Stage 1 locale keys per locale)
  const missingStage1LocaleKeyCount = plan.hardErrors.filter(
    (e) => e.stage === "stage1" && e.code === "MISSING_LOCALE_KEY",
  ).length;
  let stage5Done = 0;
  let stage5Missing = 0;
  let stage5Error = 0;
  for (const [locale, info] of Object.entries(plan.stages.stage5.perLocale)) {
    stage5Done += info.preservedCount;
    if (cache.hasError("stage5", locale)) {
      stage5Error += info.keysToTranslate.length;
    } else {
      stage5Missing += info.keysToTranslate.length;
    }
    stage5Error += missingStage1LocaleKeyCount;
  }
  const stage5Total = stage5Done + stage5Missing + stage5Error;
  const stage5Stats: StageProgressStats = {
    total: stage5Total,
    done: stage5Done,
    missing: stage5Missing,
    error: stage5Error,
    changed: 0,
  };

  let nextStage: ForgeCheckpointProgress["nextStage"] = "stage6";
  if (stage1Stale) {
    nextStage = "stage1";
  } else if (stage2Done < stage2Total) {
    nextStage = "stage2";
  } else if (stage3Done < stage3Total) {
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
    stage1Done,
    stage2Done,
    stage2Total,
    stage3Done,
    stage3Total,
    stage5Done,
    stage5Total,
    stageStats: {
      stage1: stage1Stats,
      stage2: stage2Stats,
      stage3: stage3Stats,
      stage5: stage5Stats,
    },
    nextStage,
    hardErrors: plan.hardErrors,
    softWarnings: plan.softWarnings,
    impactPlan: plan,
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

    const makeMeta = (modelId: string): GenerationMeta => ({
      modelId,
      promptVersion: PROMPT_VERSION,
      createdAt: new Date().toISOString(),
    });

    // ---------------------------------------------------------------------------
    // Stage 1: World Bible + Storylet Outline (Deterministic Sync + Delta Phase Expansion)
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage1");
    const s1Start = Date.now();
    if (selectedStages.has("stage1")) {
      emit({ type: "stage_start", stage: "stage1", timestamp: s1Start });
    }

    const stage1Hash = computeStage1EffectiveHash(recipe);
    const initialPlan = planImpact(recipe, cache.readSnapshot());
    const stage1Action = initialPlan.stages.stage1.action;
    const stage1HardErrors = initialPlan.hardErrors.filter((e) => e.stage === "stage1");
    const stage1HasError = cache.hasError("stage1") || stage1HardErrors.length > 0;
    const stage1OnlyMissingLocaleKeys =
      stage1HardErrors.length > 0 &&
      stage1HardErrors.every((e) => e.code === "MISSING_LOCALE_KEY") &&
      !cache.hasError("stage1");
    const forceFullStage1 =
      hasExplicitStages &&
      selectedStages.has("stage1") &&
      (Boolean(stageRunFilter?.all) ||
        (Boolean(stageRunFilter?.error) && stage1HasError && !stage1OnlyMissingLocaleKeys));

    let stage1Data = forceFullStage1 ? null : cache.readStage1();

    if (!stage1Data && !selectedStages.has("stage1")) {
      throw new Error(
        `Stage 1 checkpoint is required before running ${Array.from(selectedStages).join(", ")}. Run stage1 first.`,
      );
    }

    if (stage1Data && selectedStages.has("stage1") && !forceFullStage1) {
      if (stage1Action === "sync_metadata" || stage1Action === "expand_phases") {
        stage1Data = syncStage1Metadata(recipe.slug, recipe, options.cacheRoot) ?? stage1Data;
      }

      // Targeted repair for missing Stage 1 globalEn keys (preserves outline, Stage 2, and Stage 3)
      if (stage1OnlyMissingLocaleKeys && (!stageRunFilter || stageRunFilter.error)) {
        const syncedEn = backfillGlobalUiKeys(stage1Data.globalEn, recipe);
        const missingKeys: Array<{ key: string; kind: string; id: string }> = [];
        const hasKey = (k: string) =>
          typeof syncedEn[k] === "string" && syncedEn[k].trim().length > 0;
        for (const e of stage1Data.bible.endings) {
          if (!hasKey(e.titleKey))
            missingKeys.push({ key: e.titleKey, kind: "ending title", id: e.id });
          if (!hasKey(e.epilogueKey))
            missingKeys.push({ key: e.epilogueKey, kind: "ending epilogue", id: e.id });
        }
        for (const a of stage1Data.bible.archetypes) {
          if (!hasKey(a.titleKey))
            missingKeys.push({ key: a.titleKey, kind: "archetype title", id: a.id });
        }
        if (missingKeys.length > 0) {
          const RepairSchema = z.object({
            globalEn: z.record(z.string(), z.string()),
          });
          let lastError = "";
          for (let attempt = 1; attempt <= 3; attempt++) {
            assertNotAborted(options.signal, "stage1");
            const msgs = [
              {
                role: "system" as const,
                content:
                  'You are ZeroStory Forge Stage 1 (Locale Key Repair). Return JSON { "globalEn": { ... } } containing concise, evocative English text for EVERY requested missing key. Do not omit any requested key.',
              },
              {
                role: "user" as const,
                content: JSON.stringify(
                  {
                    title: recipe.title,
                    themePrompt: recipe.themePrompt,
                    enExemplars: recipe.enExemplars,
                    missingKeys,
                    ...(lastError ? { previousError: lastError } : {}),
                  },
                  null,
                  2,
                ),
              },
            ];
            const res = await llm.completeStructured(
              "stage1_locale_repair",
              RepairSchema,
              msgs,
              makeStreamOptions("stage1", "world_bible"),
            );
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
            const mergedGlobalEn = backfillGlobalUiKeys(
              { ...stage1Data.globalEn, ...res.data.globalEn },
              recipe,
            );
            const remaining = validateStage1LocaleKeys(stage1Data.bible, mergedGlobalEn);
            if (remaining.length === 0) {
              stage1Data = { bible: stage1Data.bible, globalEn: mergedGlobalEn };
              cache.writeStage1(stage1Data, stage1Hash, makeMeta(provider.model));
              break;
            }
            lastError = remaining.join("; ");
            if (attempt === 3) {
              cache.recordError("stage1", lastError);
              throw new Error(`Stage 1 locale key repair failed after 3 attempts: ${lastError}`);
            }
          }
        }
      }

      if (stage1Action === "expand_phases" && initialPlan.stages.stage1.addedPhases.length > 0) {
        const phasesToAdd = initialPlan.stages.stage1.addedPhases;
        const phaseOrderContext = recipe.phaseOrder
          ? {
              phaseOrder: recipe.phaseOrder,
              archivedPhases: recipe.archivedPhases ?? [],
            }
          : undefined;
        let lastError = "";
        for (let attempt = 1; attempt <= 3; attempt++) {
          assertNotAborted(options.signal, "stage1");
          const msgs = buildStage1PhaseExpansionMessages(
            recipe,
            stage1Data.bible,
            phasesToAdd,
            phaseOrderContext,
          );
          if (lastError) {
            msgs.push({
              role: "user",
              content: `Fix these Stage 1 delta expansion validation errors: ${lastError}`,
            });
          }
          let res: Awaited<
            ReturnType<
              typeof llm.completeStructured<z.infer<typeof Stage1PhaseExpansionOutputSchema>>
            >
          >;
          try {
            res = await llm.completeStructured(
              "stage1_phase_expansion",
              Stage1PhaseExpansionOutputSchema,
              msgs,
              makeStreamOptions("stage1", "world_bible"),
            );
          } catch (err) {
            assertNotAborted(options.signal, "stage1");
            lastError = err instanceof Error ? err.message : String(err);
            if (attempt === 3) {
              cache.recordError("stage1", lastError);
              throw new Error(`Stage 1 delta expansion failed after 3 attempts: ${lastError}`);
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

          const existingOutlineIds = new Set(stage1Data.bible.outline.map((o) => o.id));
          const existingBgTagIds = new Set(stage1Data.bible.bgTags.map((b) => b.id));
          const existingEndingIds = new Set(stage1Data.bible.endings.map((e) => e.id));
          const addedPhaseSet = new Set(phasesToAdd);
          const errors: string[] = [];

          for (const item of res.data.outline) {
            if (existingOutlineIds.has(item.id)) {
              errors.push(`Duplicate outline item id "${item.id}" already exists in WorldBible.`);
            }
            if (!addedPhaseSet.has(item.phase)) {
              errors.push(
                `Outline item "${item.id}" has phase ${item.phase}, expected one of [${phasesToAdd.join(", ")}].`,
              );
            }
          }
          for (const bg of res.data.newBgTags ?? []) {
            if (existingBgTagIds.has(bg.id)) {
              errors.push(`Duplicate bgTag id "${bg.id}" already exists.`);
            }
          }
          for (const end of res.data.newEndings ?? []) {
            if (existingEndingIds.has(end.id)) {
              errors.push(`Duplicate ending id "${end.id}" already exists.`);
            }
          }

          const mergedBible: WorldBible = {
            ...stage1Data.bible,
            phases: Array.from(new Set([...stage1Data.bible.phases, ...phasesToAdd])).sort(
              (a, b) => a - b,
            ),
            flags: Array.from(new Set([...stage1Data.bible.flags, ...(res.data.newFlags ?? [])])),
            items: Array.from(new Set([...stage1Data.bible.items, ...(res.data.newItems ?? [])])),
            bgTags: [...stage1Data.bible.bgTags, ...(res.data.newBgTags ?? [])],
            endings: [...stage1Data.bible.endings, ...(res.data.newEndings ?? [])],
            outline: [...stage1Data.bible.outline, ...res.data.outline],
          };

          const mergedGlobalEnCandidate = backfillGlobalUiKeys(
            { ...stage1Data.globalEn, ...(res.data.newGlobalEn ?? {}) },
            recipe,
          );
          const boundsDiags = validateEndingBounds(mergedBible.endings, recipe.stats, recipe.axes);
          const bgTagErrors = validateStage1BgTags(mergedBible);
          const localeErrors = validateStage1LocaleKeys(mergedBible, mergedGlobalEnCandidate);
          const complexityErrors = validateStage1EndingComplexity(mergedBible.endings, recipe);
          const allErrors = [
            ...errors,
            ...boundsDiags.map((d) => d.message),
            ...bgTagErrors,
            ...localeErrors,
            ...complexityErrors,
          ];

          if (allErrors.length === 0) {
            stage1Data = { bible: mergedBible, globalEn: mergedGlobalEnCandidate };
            cache.writeStage1(stage1Data, stage1Hash, makeMeta(provider.model));
            break;
          }

          lastError = allErrors.join("; ");
          if (attempt === 3) {
            cache.recordError("stage1", lastError);
            throw new Error(`Stage 1 delta expansion failed after 3 attempts: ${lastError}`);
          }
        }
      }
    }

    if (!stage1Data && (!hasExplicitStages || selectedStages.has("stage1"))) {
      let lastError = "";
      for (let attempt = 1; attempt <= 3; attempt++) {
        assertNotAborted(options.signal, "stage1");
        const msgs = buildStage1Messages(recipe);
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
        const bgTagErrors = validateStage1BgTags(parsedBible);
        const globalEnCandidate: LocaleChunk = backfillGlobalUiKeys(
          {
            "ui.default_archetype": "Survivor",
            "ui.free_text_disabled": "Choose one of the available actions.",
            "ui.invalid_action": "That action is not available right now.",
            ...res.data.globalEn,
          },
          recipe,
        );
        const localeErrors = validateStage1LocaleKeys(parsedBible, globalEnCandidate);
        const complexityErrors = validateStage1EndingComplexity(parsedBible.endings, recipe);
        const stage1Errors = [
          ...boundsDiags.map((d) => d.message),
          ...bgTagErrors,
          ...localeErrors,
          ...complexityErrors,
        ];

        if (stage1Errors.length === 0) {
          stage1Data = {
            bible: parsedBible,
            globalEn: globalEnCandidate,
          };
          cache.writeStage1(stage1Data, stage1Hash, makeMeta(provider.model), {
            isOverride: false,
            subOverrides: {},
          });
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
    const stage2OutputSchema = buildStage2OutputSchema(bible);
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
      phase: number,
      cacheHash: string,
      buildUserMsg: (negativeConstraint?: string) => ReturnType<typeof buildStage2UserMessage>,
      stageName = "stage2",
      requiredBridgeBrief?: BridgeBrief,
      bypassCache = false,
      allowLatestFallback = false,
      requireCachedOnly = false,
      bridgeGapKey?: string,
    ): Promise<void> => {
      assertNotAborted(options.signal, stageName);
      const cached = bypassCache
        ? null
        : bridgeGapKey
          ? cache.readBridge(bridgeGapKey)
          : (() => {
              const rec = cache.readIndex().stage2?.[itemId];
              const existing = cache.readStage2(itemId);
              if (!rec || !existing) return null;
              if (rec.isOverride || rec.hash === cacheHash || allowLatestFallback) {
                return existing;
              }
              return null;
            })();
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
            stage2OutputSchema,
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

          const rawCandidate = res.data.storylet as unknown as Storylet & {
            condition?: Storylet["condition"] | null;
            actions: Array<
              Storylet["actions"][number] & { condition?: Storylet["condition"] | null }
            >;
          };
          const candidate: Storylet = {
            ...rawCandidate,
            condition: rawCandidate.condition ?? undefined,
            actions: rawCandidate.actions.map((a) => ({
              ...a,
              condition: a.condition ?? undefined,
            })),
          };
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
          if (bridgeGapKey) {
            cache.writeBridge(
              bridgeGapKey,
              {
                storylet: normalized,
                enStrings: res.data.enStrings,
                phase,
                gapKey: bridgeGapKey,
                active: true,
              },
              makeMeta(provider.model),
            );
          } else {
            cache.writeStage2(
              itemId,
              {
                storylet: normalized,
                enStrings: res.data.enStrings,
                phase,
              },
              cacheHash,
              makeMeta(provider.model),
              false,
            );
          }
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

    const archivedPhaseSet = new Set(recipe.archivedPhases ?? []);

    if (needsStage2Data) {
      for (const item of bible.outline) {
        if (archivedPhaseSet.has(item.phase)) {
          continue;
        }
        const hash = computeStage2EffectiveHash(item);
        if (hasExplicitStages && selectedStages.has("stage2")) {
          const shouldRun = shouldRunSelectedItem("stage2", hash, item.id);
          if (!shouldRun) {
            const existing = cache.readStage2(item.id);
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
            item.phase,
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
          item.phase,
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
          const specHash = computeStage3EffectiveHash(bgBrief);
          const shouldRunScene = shouldRunSelectedItem("stage3", specHash, bgBrief.id);
          const skipSelectedScene =
            hasExplicitStages && selectedStages.has("stage3") && !shouldRunScene;
          const cachedSpec = shouldRunScene
            ? null
            : (() => {
                const rec = cache.readIndex().stage3?.[bgBrief.id];
                const existing = cache.readStage3(bgBrief.id);
                if (!rec || !existing) return null;
                if (
                  rec.isOverride ||
                  rec.hash === specHash ||
                  (skipSelectedScene ? true : fallbackStage("stage3"))
                ) {
                  return existing;
                }
                return null;
              })();
          if (cachedSpec) {
            scenes[bgBrief.id] = renderProceduralVectorScene(
              cachedSpec,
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
              cache.writeStage3(
                bgBrief.id,
                resolvedSpec,
                specHash,
                makeMeta(provider.model),
                false,
              );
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
      const compiled = compileActiveWorld(recipe, cache.readSnapshot(), {
        runStaticValidation: false,
        worldHash: "in-memory",
      });
      if (!compiled.bundle) {
        throw new Error("Active-World Compiler failed to assemble bundle: missing Stage 1");
      }
      return {
        ...compiled.bundle,
        manifest: {
          ...compiled.bundle.manifest,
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

          const gapKey = brief.missingFlag
            ? `bridge:flag:${brief.missingFlag}`
            : brief.missingItem
              ? `bridge:item:${brief.missingItem}`
              : brief.targetEndingId
                ? `bridge:ending:${brief.targetEndingId}`
                : `bridge:chunk:${brief.chunkId}`;
          const chunkOutlinePhase =
            bible.outline.find((o) => o.chunkId === brief.chunkId && !archivedPhaseSet.has(o.phase))
              ?.phase ??
            bible.phases.find((p) => !archivedPhaseSet.has(p)) ??
            1;
          const targetLabel =
            brief.missingItem ?? brief.missingFlag ?? brief.targetEndingId ?? brief.chunkId;
          const syntheticOutline: OutlineItem = {
            id: newId,
            chunkId: brief.chunkId,
            phase: chunkOutlinePhase,
            bgTag: defaultBgTag,
            isBeatCheckpoint: false,
            premise: `Bridge for ${brief.reason}: ${targetLabel}`,
            producesFlags: brief.missingFlag ? [brief.missingFlag] : [],
            requiresFlags: [],
          };
          const hash = computeStage2EffectiveHash(syntheticOutline);
          await expandOneStorylet(
            newId,
            brief.chunkId,
            chunkOutlinePhase,
            hash,
            (neg) => buildStage4BridgeUserMessage(brief, newId, defaultBgTag, neg),
            "stage4",
            brief.reason === "missing_producer" ? brief : undefined,
            false,
            false,
            false,
            gapKey,
          );
          stage4BridgeIds.push(gapKey);
        }
      }

      // Auto-archive any previously stored bridges whose flag/item gap is now resolved by active Stage 2 storylets
      const snapshotAfterS4 = cache.readSnapshot();
      const producedFlagsS2 = new Set<string>();
      const producedItemsS2 = new Set<string>();
      for (const art of Object.values(snapshotAfterS4.stage2)) {
        if (archivedPhaseSet.has(art.phase)) continue;
        for (const action of art.storylet.actions) {
          const refs = collectEffectRefs(action.effects);
          for (const f of refs.setFlags) producedFlagsS2.add(f);
          for (const it of refs.addItems) producedItemsS2.add(it);
        }
      }
      for (const [gapKey, br] of Object.entries(snapshotAfterS4.bridges)) {
        if (!br.active) continue;
        if (
          (gapKey.startsWith("bridge:flag:") &&
            producedFlagsS2.has(gapKey.slice("bridge:flag:".length))) ||
          (gapKey.startsWith("bridge:item:") &&
            producedItemsS2.has(gapKey.slice("bridge:item:".length)))
        ) {
          cache.setBridgeActive(gapKey, false);
        }
      }

      cache.writeStage4(stage1Hash, { bridgeIds: stage4BridgeIds }, makeMeta(provider.model));

      emit({
        type: "stage_done",
        stage: "stage4",
        durationMs: Date.now() - s4Start,
        timestamp: Date.now(),
      });
    } else if (lastStageIndex >= 4) {
      // Reload active compiled bundle including any cached Stage 4 bridges
      const compiledForS4 = compileActiveWorld(recipe, cache.readSnapshot(), {
        runStaticValidation: false,
        worldHash: "in-memory",
      });
      if (compiledForS4.activeStorylets.length > storylets.length) {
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
    // Stage 5: Automated EN -> Target Locales Translation (Per-Key Caching)
    // ---------------------------------------------------------------------------
    assertNotAborted(options.signal, "stage5");
    const s5Start = Date.now();
    if (selectedStages.has("stage5")) {
      emit({ type: "stage_start", stage: "stage5", timestamp: s5Start });
    }

    const compiledBeforeS5 = compileActiveWorld(recipe, cache.readSnapshot(), {
      runStaticValidation: false,
    });
    const activeEnKeys = compiledBeforeS5.activeEnKeys;
    const stage5Diagnostics: HarnessDiagnostic[] = [];

    if (!options.skipTranslation && selectedStages.has("stage5")) {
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
        assertNotAborted(options.signal, "stage5");
        const exemplars = lang === "th" ? recipe.thExemplars : recipe.enExemplars;
        const existingMap = cache.readStage5LocaleMap(lang);
        const forceAllKeys = Boolean(hasExplicitStages && stageRunFilter?.all);

        const deltaEn: LocaleChunk = {};
        for (const [key, enText] of Object.entries(activeEnKeys)) {
          const expectedHash = computeStage5KeyHash(enText);
          const existing = existingMap[key];
          if (forceAllKeys && !existing?.isOverride) {
            deltaEn[key] = enText;
          } else if (!existing) {
            deltaEn[key] = enText;
          } else if (!existing.isOverride && existing.enHash !== expectedHash) {
            deltaEn[key] = enText;
          }
        }

        if (Object.keys(deltaEn).length === 0) {
          continue;
        }

        let translated: LocaleChunk;
        try {
          translated = await translateLocaleChunk({
            llm: stage5Llm,
            sourceEn: deltaEn,
            targetLocale: lang,
            exemplars,
            chunkId: lang,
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
          cache.recordError("stage5", err instanceof Error ? err.message : String(err), lang);
          throw err;
        }

        const upserts: Stage5LocaleMap = {};
        for (const [key, enText] of Object.entries(deltaEn)) {
          const text = translated[key];
          if (typeof text === "string") {
            upserts[key] = {
              enHash: computeStage5KeyHash(enText),
              text,
              isOverride: false,
            };
          }
        }
        cache.upsertStage5Keys(lang, upserts, makeMeta(stage5Provider.model));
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

    const compiledFinal = compileActiveWorld(recipe, cache.readSnapshot(), {
      runStaticValidation: false,
    });
    if (compiledFinal.hardErrors.length > 0) {
      const summary = compiledFinal.hardErrors.map((e) => `[${e.code}] ${e.message}`).join("; ");
      throw new Error(`Stage 6 export blocked by hard errors: ${summary}`);
    }
    const locales = options.skipTranslation
      ? { en: compiledFinal.activeEnByChunk }
      : (compiledFinal.bundle?.locales ?? { en: enByChunk });

    const avatarPack =
      recipe.avatar?.mode === "pack"
        ? loadLocalAvatarPack(recipe.avatar.packPath, options.worldDir)
        : undefined;
    const identityPool = recipe.identity ? compileIdentityPool(recipe) : undefined;

    const exported = exportStaticWorld({
      recipe,
      bible,
      storylets: compiledFinal.activeStorylets,
      locales,
      scenes,
      distDir,
      shellDir: options.shellDir,
      avatarsDir: options.avatarsDir,
      avatarPack,
      identityPool,
      compiledGlobalChunk: compiledFinal.bundle?.globalChunk,
      compiledChunks: compiledFinal.bundle?.chunks,
      compiledChunkEntries: compiledFinal.chunkEntries,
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
