import { z } from "zod";
import { AgeConfigSchema } from "./age.ts";
import { CastConfigSchema, StoryletTargetNpcSchema } from "./cast.ts";
import { GlobalCharacterConfigSchema } from "./character.ts";
import { FocusLoopConfigSchema } from "./focus.ts";
import { ItemDefinitionSchema } from "./item.ts";
import { EffectSchema, PredicateSchema } from "./predicate.ts";
import {
  ENTITY_ID_REGEX,
  EntityIdSchema,
  LOCALE_TAG_REGEX,
  LocaleTagSchema,
} from "./primitives.ts";
import { ResultCardConfigSchema, ThemeRuleSchema, ThemeTokensSchema } from "./theme.ts";

export { ENTITY_ID_REGEX, LOCALE_TAG_REGEX, EntityIdSchema, LocaleTagSchema };

export const SCHEMA_VERSION = 5;

export const ChunkStrategySchema = z.enum([
  "by_day",
  "by_chapter",
  "by_region",
  "by_phase",
  "single",
]);
export type ChunkStrategy = z.infer<typeof ChunkStrategySchema>;

export const ActionSchema = z.object({
  id: EntityIdSchema,
  labelKey: z.string().min(1),
  outcomeTextKey: z.string().min(1),
  timeCost: z.number().int().min(0),
  sfxTag: EntityIdSchema.optional(),
  condition: PredicateSchema.optional(),
  effects: z.array(EffectSchema),
});
export type Action = z.infer<typeof ActionSchema>;

export const StoryletWeightModifierSchema = z.object({
  condition: PredicateSchema,
  multiplier: z.number().positive(),
});
export type StoryletWeightModifier = z.infer<typeof StoryletWeightModifierSchema>;

export const StoryletSchema = z.object({
  id: EntityIdSchema,
  chunkId: EntityIdSchema,
  titleKey: z.string().min(1),
  bodyKey: z.string().min(1),
  bgTag: EntityIdSchema,
  audioTag: EntityIdSchema.optional(),
  sfxTag: EntityIdSchema.optional(),
  condition: PredicateSchema.optional(),
  targetNpc: StoryletTargetNpcSchema.optional(),
  isBeatCheckpoint: z.boolean(),
  priority: z.number().int(),
  weight: z.number().positive(),
  weightModifiers: z.array(StoryletWeightModifierSchema).optional(),
  cooldownTurns: z.number().int().min(0).default(0),
  repeatable: z.boolean(),
  allowFreeText: z.boolean().optional(),
  actions: z.array(ActionSchema).min(1),
});
export type Storylet = z.infer<typeof StoryletSchema>;

export const EndingCategorySchema = z.enum(["rescue", "secret", "death"]);
export type EndingCategory = z.infer<typeof EndingCategorySchema>;

export const EndingSchema = z.object({
  id: EntityIdSchema,
  priority: z.number().int(),
  category: EndingCategorySchema,
  secret: z.boolean().optional(),
  hintKey: z.string().min(1).optional(),
  trigger: PredicateSchema,
  titleKey: z.string().min(1),
  epilogueKey: z.string().min(1),
  bgTag: EntityIdSchema,
  audioTag: EntityIdSchema.optional(),
  sfxTag: EntityIdSchema.optional(),
  archetypeId: EntityIdSchema.optional(),
});
export type Ending = z.infer<typeof EndingSchema>;

export const ArchetypeRuleSchema = z.object({
  id: EntityIdSchema,
  titleKey: z.string().min(1),
  priority: z.number().int(),
  condition: PredicateSchema.optional(),
  secret: z.boolean().optional(),
  hintKey: z.string().min(1).optional(),
});
export type ArchetypeRule = z.infer<typeof ArchetypeRuleSchema>;

export const MilestoneDefinitionSchema = z.object({
  id: EntityIdSchema,
  labelKey: z.string().min(1),
  priority: z.number().int().optional(),
  era: EntityIdSchema.optional(),
  rare: z.boolean().optional(),
  secret: z.boolean().optional(),
  hintKey: z.string().min(1).optional(),
});
export type MilestoneDefinition = z.infer<typeof MilestoneDefinitionSchema>;

export const StatDisplayModeSchema = z.enum(["bar", "value", "badge", "hidden"]);
export type StatDisplayMode = z.infer<typeof StatDisplayModeSchema>;

export const StatLabelRuleSchema = z.object({
  id: EntityIdSchema,
  condition: PredicateSchema,
  labelKey: z.string().min(1),
  displayMode: StatDisplayModeSchema.optional(),
});
export type StatLabelRule = z.infer<typeof StatLabelRuleSchema>;

export const StatDefinitionSchema = z
  .object({
    id: EntityIdSchema,
    labelKey: z.string().min(1),
    descriptionKey: z.string().min(1).optional(),
    initial: z.number().finite(),
    initialRange: z.tuple([z.number().int(), z.number().int()]).optional(),
    min: z.number().finite(),
    max: z.number().finite().optional(),
    displayMode: StatDisplayModeSchema.optional(),
    labelRules: z.array(StatLabelRuleSchema).optional(),
    partitionByStat: EntityIdSchema.optional(),
    partitionInitials: z.record(z.string(), z.number().finite()).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.max !== undefined && val.min > val.max) {
      ctx.addIssue({
        code: "custom",
        path: ["min"],
        message: `Stat "${val.id}" min (${val.min}) must be <= max (${val.max}).`,
      });
    } else if (val.initial < val.min || (val.max !== undefined && val.initial > val.max)) {
      ctx.addIssue({
        code: "custom",
        path: ["initial"],
        message:
          val.max !== undefined
            ? `Stat "${val.id}" initial (${val.initial}) must be within [${val.min}, ${val.max}].`
            : `Stat "${val.id}" initial (${val.initial}) must be >= min (${val.min}).`,
      });
    }
    if (val.displayMode === "bar" && val.max === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["displayMode"],
        message: `Stat "${val.id}" cannot use displayMode "bar" without a finite max.`,
      });
    }
    for (let i = 0; i < (val.labelRules?.length ?? 0); i++) {
      const rule = val.labelRules?.[i];
      if (rule?.displayMode === "bar" && val.max === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["labelRules", i, "displayMode"],
          message: `Stat "${val.id}" labelRule "${rule.id}" cannot use displayMode "bar" without a finite max.`,
        });
      }
    }
    if (val.initialRange !== undefined) {
      const [lo, hi] = val.initialRange;
      if (lo > hi) {
        ctx.addIssue({
          code: "custom",
          path: ["initialRange"],
          message: `Stat "${val.id}" initialRange [${lo}, ${hi}] must satisfy min <= max.`,
        });
      } else if (lo < val.min || (val.max !== undefined && hi > val.max)) {
        ctx.addIssue({
          code: "custom",
          path: ["initialRange"],
          message:
            val.max !== undefined
              ? `Stat "${val.id}" initialRange [${lo}, ${hi}] must be within [${val.min}, ${val.max}].`
              : `Stat "${val.id}" initialRange [${lo}, ${hi}] must be >= min (${val.min}).`,
        });
      }
    }
  });
export type StatDefinition = z.infer<typeof StatDefinitionSchema>;

export const BoundedStatDefinitionSchema = z
  .object({
    id: EntityIdSchema,
    labelKey: z.string().min(1),
    descriptionKey: z.string().min(1).optional(),
    initial: z.number().finite(),
    min: z.number().finite(),
    max: z.number().finite(),
  })
  .superRefine((val, ctx) => {
    if (val.min > val.max) {
      ctx.addIssue({
        code: "custom",
        path: ["min"],
        message: `Stat "${val.id}" min (${val.min}) must be <= max (${val.max}).`,
      });
    } else if (val.initial < val.min || val.initial > val.max) {
      ctx.addIssue({
        code: "custom",
        path: ["initial"],
        message: `Stat "${val.id}" initial (${val.initial}) must be within [${val.min}, ${val.max}].`,
      });
    }
  });
export type BoundedStatDefinition = z.infer<typeof BoundedStatDefinitionSchema>;

export const GlobalChunkSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  worldHash: z.string().min(1),
  ticksPerPhase: z.number().int().min(1),
  maxPhase: z.number().int().min(1),
  age: AgeConfigSchema.optional(),
  stats: z.array(StatDefinitionSchema),
  axes: z.array(BoundedStatDefinitionSchema),
  milestones: z.array(MilestoneDefinitionSchema),
  endings: z.array(EndingSchema).min(1),
  fallbackEndingId: EntityIdSchema,
  archetypes: z.array(ArchetypeRuleSchema),
  globalStorylets: z.array(StoryletSchema),
  theme: ThemeTokensSchema.optional(),
  themeRules: z.array(ThemeRuleSchema).optional(),
  resultCard: ResultCardConfigSchema.optional(),
  focusLoop: FocusLoopConfigSchema.optional(),
  character: GlobalCharacterConfigSchema.optional(),
  characterProfiles: z.record(EntityIdSchema, GlobalCharacterConfigSchema).optional(),
  items: z.array(ItemDefinitionSchema).optional(),
  cast: CastConfigSchema.optional(),
  maxItemActionsPerPhase: z.number().int().min(0).max(20).optional(),
  itemStoryletBoost: z.number().min(1).optional(),
});
export type GlobalChunk = z.infer<typeof GlobalChunkSchema>;

export const StoryletChunkSchema = z.object({
  chunkId: EntityIdSchema,
  storylets: z.array(StoryletSchema),
});
export type StoryletChunk = z.infer<typeof StoryletChunkSchema>;

export const ChunkManifestEntrySchema = z.object({
  chunkId: EntityIdSchema,
  loadTrigger: PredicateSchema,
  prefetchNext: z.array(EntityIdSchema),
});
export type ChunkManifestEntry = z.infer<typeof ChunkManifestEntrySchema>;

export const ImageAssetManifestEntrySchema = z.object({
  kind: z.literal("image"),
  path: z.string().min(1),
  format: z.enum(["svg", "webp", "png", "jpeg"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  pixelated: z.boolean().optional(),
});
export type ImageAssetManifestEntry = z.infer<typeof ImageAssetManifestEntrySchema>;

export const AudioAssetManifestEntrySchema = z.object({
  kind: z.literal("audio"),
  path: z.string().min(1),
  format: z.enum(["mp3", "ogg", "wav"]),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  loop: z.boolean().optional(),
});
export type AudioAssetManifestEntry = z.infer<typeof AudioAssetManifestEntrySchema>;

export const AssetManifestEntrySchema = z.discriminatedUnion("kind", [
  ImageAssetManifestEntrySchema,
  AudioAssetManifestEntrySchema,
]);
export type AssetManifestEntry = z.infer<typeof AssetManifestEntrySchema>;

export const PathRefSchema = z.object({
  path: z.string().min(1),
});
export type PathRef = z.infer<typeof PathRefSchema>;

export const DefaultSceneAspectSchema = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
});
export type DefaultSceneAspect = z.infer<typeof DefaultSceneAspectSchema>;

export const WorldManifestSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  worldHash: z.string().min(1),
  slug: EntityIdSchema,
  defaultLocale: LocaleTagSchema,
  locales: z.array(LocaleTagSchema).min(1),
  chunkStrategy: ChunkStrategySchema,
  initialChunkId: EntityIdSchema,
  allowFreeText: z.boolean(),
  enableProseTokens: z.boolean().default(false),
  birthReveal: z.boolean().optional(),
  defaultSceneAspect: DefaultSceneAspectSchema.default({ width: 1, height: 1 }),
  chunks: z.record(z.string(), ChunkManifestEntrySchema),
  assets: z.record(z.string(), AssetManifestEntrySchema),
  characterPack: PathRefSchema.optional(),
  characterPacks: z.record(EntityIdSchema, PathRefSchema).optional(),
  identityPool: PathRefSchema.optional(),
});
export type WorldManifest = z.infer<typeof WorldManifestSchema>;
