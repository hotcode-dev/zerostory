import { z } from "zod";
import { AgeConfigSchema } from "./age.ts";
import { AudioConfigSchema } from "./audio.ts";
import { SourceCastConfigSchema, StoryletTargetNpcSchema } from "./cast.ts";
import { CharacterConfigSchema } from "./character.ts";
import { SourceFocusLoopSchema } from "./focus.ts";
import { IdentityConfigSchema } from "./identity.ts";
import { SourceItemDefinitionSchema } from "./item.ts";
import { EffectSchema, PredicateSchema } from "./predicate.ts";
import { EntityIdSchema, LocaleTagSchema } from "./primitives.ts";
import { SceneMediaConfigSchema } from "./scene.ts";
import { SourceResultCardConfigSchema, ThemeRuleSchema, ThemeTokensSchema } from "./theme.ts";
import {
  ChunkStrategySchema,
  EndingCategorySchema,
  StatDisplayModeSchema,
  StoryletWeightModifierSchema,
} from "./world.ts";

export const SOURCE_SCHEMA_VERSION = 3;

export const SourceStatLabelRuleSchema = z.object({
  id: EntityIdSchema,
  condition: PredicateSchema,
  label: z.string().min(1),
  displayMode: StatDisplayModeSchema.optional(),
});
export type SourceStatLabelRule = z.infer<typeof SourceStatLabelRuleSchema>;

export const SourceStatSchema = z
  .object({
    id: EntityIdSchema,
    label: z.string().min(1),
    description: z.string().min(1).optional(),
    initial: z.number().finite(),
    initialRange: z.tuple([z.number().int(), z.number().int()]).optional(),
    min: z.number().finite(),
    max: z.number().finite().optional(),
    displayMode: StatDisplayModeSchema.optional(),
    labelRules: z.array(SourceStatLabelRuleSchema).optional(),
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
export type SourceStat = z.infer<typeof SourceStatSchema>;

export const BoundedSourceStatSchema = z
  .object({
    id: EntityIdSchema,
    label: z.string().min(1),
    description: z.string().min(1).optional(),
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
export type BoundedSourceStat = z.infer<typeof BoundedSourceStatSchema>;

export const SourceChunkConfigSchema = z.object({
  id: EntityIdSchema.refine((id) => id !== "global", {
    message: 'Chunk ID "global" is reserved and must not appear in world.json chunks[].',
  }),
  loadTrigger: PredicateSchema.optional(),
  prefetchNext: z.union([z.boolean(), z.array(EntityIdSchema)]).optional(),
});
export type SourceChunkConfig = z.infer<typeof SourceChunkConfigSchema>;

export const SourceEndingSchema = z.object({
  id: EntityIdSchema,
  title: z.string().min(1),
  epilogue: z.string().min(1),
  category: EndingCategorySchema,
  secret: z.boolean().optional(),
  hint: z.string().min(1).optional(),
  condition: PredicateSchema,
  priority: z.number().int(),
  bgTag: EntityIdSchema,
  audioTag: EntityIdSchema.optional(),
  sfxTag: EntityIdSchema.optional(),
  archetypeId: EntityIdSchema.optional(),
});
export type SourceEnding = z.infer<typeof SourceEndingSchema>;

export const SourceArchetypeSchema = z.object({
  id: EntityIdSchema,
  title: z.string().min(1),
  priority: z.number().int(),
  condition: PredicateSchema.optional(),
  secret: z.boolean().optional(),
  hint: z.string().min(1).optional(),
});
export type SourceArchetype = z.infer<typeof SourceArchetypeSchema>;

export const SourceMilestoneSchema = z.object({
  id: EntityIdSchema,
  label: z.string().min(1),
  priority: z.number().int().optional(),
  era: EntityIdSchema.optional(),
  rare: z.boolean().optional(),
  secret: z.boolean().optional(),
  hint: z.string().min(1).optional(),
});
export type SourceMilestone = z.infer<typeof SourceMilestoneSchema>;

export const SourceLabelEntrySchema = z.object({
  id: EntityIdSchema,
  label: z.string().min(1),
});
export type SourceLabelEntry = z.infer<typeof SourceLabelEntrySchema>;

export const I18nProfileSchema = z.enum(["generic", "mobile-compact"]);
export type I18nProfile = z.infer<typeof I18nProfileSchema>;

export const LocaleQaRuleSchema = z.object({
  maxTitleChars: z.number().int().positive().optional(),
  maxLabelChars: z.number().int().positive().optional(),
  maxBodyChars: z.number().int().positive().optional(),
  checkScriptRatio: z.boolean().optional(),
  latinAllowlist: z.array(z.string().min(1)).optional(),
});
export type LocaleQaRule = z.infer<typeof LocaleQaRuleSchema>;

export const CoherenceRuleSchema = z.object({
  id: EntityIdSchema,
  bgTagPrefixes: z.array(z.string().min(1)).optional(),
  audioTagPrefixes: z.array(z.string().min(1)).optional(),
  allowedChunks: z.array(EntityIdSchema).optional(),
  requireStatEquals: z
    .object({
      stat: EntityIdSchema,
      value: z.number(),
    })
    .optional(),
  requireFlag: EntityIdSchema.optional(),
  severity: z.enum(["error", "warning"]).default("error"),
});
export type CoherenceRule = z.infer<typeof CoherenceRuleSchema>;

export const WorldQaConfigSchema = z.object({
  winRateBand: z
    .tuple([z.number().min(0).max(1), z.number().min(0).max(1)])
    .refine(([min, max]) => min <= max, "winRateBand min must be <= max")
    .optional(),
  maxEndingShare: z.number().min(0).max(1).optional(),
  i18nProfile: I18nProfileSchema.default("generic"),
  dedupThreshold: z.number().min(0).max(1).default(0.78),
  localeRules: z.record(LocaleTagSchema, LocaleQaRuleSchema).optional(),
  coherenceRules: z.array(CoherenceRuleSchema).optional(),
});
export type WorldQaConfig = z.infer<typeof WorldQaConfigSchema>;

export const WorldSourceConfigSchema = z
  .object({
    sourceSchemaVersion: z.literal(SOURCE_SCHEMA_VERSION),
    slug: EntityIdSchema,
    defaultLocale: LocaleTagSchema,
    locales: z.array(LocaleTagSchema).min(1),
    title: z.string().min(1),
    allowFreeText: z.boolean().default(false),
    uiLabels: z.record(z.string().regex(/^ui\.[a-zA-Z0-9_.-]+$/), z.string().min(1)).optional(),
    chunkStrategy: ChunkStrategySchema,
    ticksPerPhase: z.number().int().min(1),
    maxPhase: z.number().int().min(1),
    age: AgeConfigSchema.optional(),
    chunks: z.array(SourceChunkConfigSchema).min(1),
    stats: z.array(SourceStatSchema).min(1),
    axes: z.array(BoundedSourceStatSchema).default([]),
    milestones: z.array(SourceMilestoneSchema).optional(),
    items: z.array(SourceItemDefinitionSchema).optional(),
    cast: SourceCastConfigSchema.optional(),
    maxItemActionsPerPhase: z.number().int().min(0).max(20).optional(),
    itemStoryletBoost: z.number().min(1).optional(),
    endings: z.array(SourceEndingSchema).min(1),
    fallbackEndingId: EntityIdSchema,
    archetypes: z.array(SourceArchetypeSchema).default([]),
    theme: ThemeTokensSchema.optional(),
    themeRules: z.array(ThemeRuleSchema).optional(),
    resultCard: SourceResultCardConfigSchema.optional(),
    focusLoop: SourceFocusLoopSchema.optional(),
    media: SceneMediaConfigSchema.optional(),
    audio: AudioConfigSchema.optional(),
    qa: WorldQaConfigSchema.optional(),
    character: CharacterConfigSchema.optional(),
    characterProfiles: z.record(EntityIdSchema, CharacterConfigSchema).optional(),
    identity: IdentityConfigSchema.optional(),
    authorNotes: z.string().optional(),
  })
  .superRefine((val, ctx) => {
    if (!val.locales.includes(val.defaultLocale)) {
      ctx.addIssue({
        code: "custom",
        path: ["locales"],
        message: `locales must include defaultLocale "${val.defaultLocale}".`,
      });
    }
    const uniqueLocales = new Set(val.locales);
    if (uniqueLocales.size !== val.locales.length) {
      ctx.addIssue({
        code: "custom",
        path: ["locales"],
        message: "locales must not contain duplicate entries.",
      });
    }
    if (!val.endings.some((e) => e.id === val.fallbackEndingId)) {
      ctx.addIssue({
        code: "custom",
        path: ["fallbackEndingId"],
        message: `fallbackEndingId "${val.fallbackEndingId}" does not match any ending ID.`,
      });
    }
    if (val.characterProfiles && Object.hasOwn(val.characterProfiles, "mc")) {
      ctx.addIssue({
        code: "custom",
        path: ["characterProfiles", "mc"],
        message: 'characterProfiles key "mc" is reserved for the main character (world.character).',
      });
    }
    if (val.age?.mortality) {
      const m = val.age.mortality;
      if (!val.endings.some((e) => e.id === m.endingId)) {
        ctx.addIssue({
          code: "custom",
          path: ["age", "mortality", "endingId"],
          message: `age.mortality.endingId "${m.endingId}" does not match any ending ID.`,
        });
      }
      if (m.healthStatId && !val.stats.some((s) => s.id === m.healthStatId)) {
        ctx.addIssue({
          code: "custom",
          path: ["age", "mortality", "healthStatId"],
          message: `age.mortality.healthStatId "${m.healthStatId}" does not match any stat ID.`,
        });
      }
    }
  });
export type WorldSourceConfig = z.infer<typeof WorldSourceConfigSchema>;

export const StoryletActionSourceSchema = z.object({
  id: EntityIdSchema,
  label: z.string().min(1),
  outcomeText: z.string().min(1),
  timeCost: z.number().int().min(0).default(1),
  sfxTag: EntityIdSchema.optional(),
  condition: PredicateSchema.optional(),
  effects: z.array(EffectSchema).default([]),
});
export type StoryletActionSource = z.infer<typeof StoryletActionSourceSchema>;

export const StoryletSourceSchema = z.object({
  id: EntityIdSchema,
  bgTag: EntityIdSchema,
  audioTag: EntityIdSchema.optional(),
  sfxTag: EntityIdSchema.optional(),
  condition: PredicateSchema.optional(),
  targetNpc: StoryletTargetNpcSchema.optional(),
  isBeatCheckpoint: z.boolean().default(false),
  priority: z.number().int().default(0),
  weight: z.number().positive().default(1),
  weightModifiers: z.array(StoryletWeightModifierSchema).optional(),
  cooldownTurns: z.number().int().min(0).default(0),
  repeatable: z.boolean().default(false),
  title: z.string().min(1),
  body: z.string().min(1),
  actions: z.array(StoryletActionSourceSchema).min(1),
});
export type StoryletSource = z.infer<typeof StoryletSourceSchema>;

export const LocaleChunkSchema = z.record(z.string(), z.string());
export type LocaleChunk = z.infer<typeof LocaleChunkSchema>;

export const I18nLockSchema = z.object({
  version: z.literal(1),
  locale: LocaleTagSchema,
  hashes: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
});
export type I18nLock = z.infer<typeof I18nLockSchema>;
