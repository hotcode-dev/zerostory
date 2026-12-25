import { z } from "zod";
import { AtomicEffectSchema, PredicateSchema } from "./predicate.ts";
import {
  EntityIdSchema,
  LocaleTagSchema,
  type NpcCategory,
  NpcCategorySchema,
  type NpcStatus,
  NpcStatusSchema,
  checkEqualLocaleArrayLengths,
} from "./primitives.ts";

export { NpcCategorySchema, type NpcCategory, NpcStatusSchema, type NpcStatus };

export const NpcNamePoolIdSchema = z.union([EntityIdSchema, z.literal("$identity")]);
export type NpcNamePoolId = z.infer<typeof NpcNamePoolIdSchema>;

export const NpcRecordSchema = z.object({
  id: z.string().min(1),
  templateId: EntityIdSchema,
  category: NpcCategorySchema,
  nameIndex: z.number().int().nonnegative(),
  countryIndex: z.number().int().nonnegative().optional(),
  traitIndices: z.array(z.number().int().nonnegative()),
  status: NpcStatusSchema,
  affinity: z.number().finite().min(0).max(100),
  joinedPhase: z.number().int().min(1),
  actionCooldowns: z.record(z.string().min(1), z.number().int().min(1)).optional(),
});
export type NpcRecord = z.infer<typeof NpcRecordSchema>;

export const NpcTemplateSchema = z.object({
  id: EntityIdSchema,
  category: NpcCategorySchema,
  roleKey: z.string().min(1),
  initialCount: z.number().int().min(0).max(6).default(0),
  initialAffinity: z.number().finite().min(0).max(100).default(50),
  namePoolId: NpcNamePoolIdSchema,
  traitCount: z.number().int().min(0).max(3).default(1),
  characterProfileId: EntityIdSchema.optional(),
  initialAgeOffset: z.number().int().min(0).max(1000).optional(),
  slotOverrides: z.record(EntityIdSchema, EntityIdSchema).optional(),
  availableCondition: PredicateSchema.optional(),
});
export type NpcTemplate = z.infer<typeof NpcTemplateSchema>;

export const SourceNpcTemplateSchema = z.object({
  id: EntityIdSchema,
  category: NpcCategorySchema,
  role: z.string().min(1),
  initialCount: z.number().int().min(0).max(6).default(0),
  initialAffinity: z.number().finite().min(0).max(100).default(50),
  namePoolId: NpcNamePoolIdSchema,
  traitCount: z.number().int().min(0).max(3).default(1),
  characterProfileId: EntityIdSchema.optional(),
  initialAgeOffset: z.number().int().min(0).max(1000).optional(),
  slotOverrides: z.record(EntityIdSchema, EntityIdSchema).optional(),
  availableCondition: PredicateSchema.optional(),
});
export type SourceNpcTemplate = z.infer<typeof SourceNpcTemplateSchema>;

export const CastActionDefinitionSchema = z.object({
  id: EntityIdSchema,
  labelKey: z.string().min(1),
  outcomeTextKey: z.string().min(1),
  categories: z.array(NpcCategorySchema).min(1),
  condition: PredicateSchema.optional(),
  cooldownPhases: z.number().int().min(0).default(1),
  maxUsesPerRun: z.number().int().min(1).optional(),
  affinityDelta: z.number().finite().optional(),
  effects: z.array(AtomicEffectSchema).default([]),
});
export type CastActionDefinition = z.infer<typeof CastActionDefinitionSchema>;

export const SourceCastActionSchema = z.object({
  id: EntityIdSchema,
  label: z.string().min(1),
  outcomeText: z.string().min(1),
  categories: z.array(NpcCategorySchema).min(1),
  condition: PredicateSchema.optional(),
  cooldownPhases: z.number().int().min(0).default(1),
  maxUsesPerRun: z.number().int().min(1).optional(),
  affinityDelta: z.number().finite().optional(),
  effects: z.array(AtomicEffectSchema).default([]),
});
export type SourceCastAction = z.infer<typeof SourceCastActionSchema>;

export const StoryletTargetNpcPickSchema = z.enum([
  "random",
  "highest_affinity",
  "lowest_affinity",
]);
export type StoryletTargetNpcPick = z.infer<typeof StoryletTargetNpcPickSchema>;

export const StoryletTargetNpcSchema = z.object({
  category: NpcCategorySchema.optional(),
  templateId: EntityIdSchema.optional(),
  status: NpcStatusSchema.default("alive"),
  minAffinity: z.number().finite().optional(),
  maxAffinity: z.number().finite().optional(),
  pick: StoryletTargetNpcPickSchema.default("random"),
});
export type StoryletTargetNpc = z.infer<typeof StoryletTargetNpcSchema>;

export const CastConfigSchema = z.object({
  maxCastSize: z.number().int().min(1).max(24).default(12),
  maxSocialActionsPerPhase: z.number().int().min(0).max(20).default(2),
  namePoolSizes: z.record(EntityIdSchema, z.number().int().min(1)),
  traitPoolSize: z.number().int().min(0).default(0),
  templates: z.array(NpcTemplateSchema),
  actions: z.array(CastActionDefinitionSchema).default([]),
});
export type CastConfig = z.infer<typeof CastConfigSchema>;

export const SourceCastConfigSchema = z
  .object({
    maxCastSize: z.number().int().min(1).max(24).default(12),
    maxSocialActionsPerPhase: z.number().int().min(0).max(20).default(2),
    namePools: z.record(
      EntityIdSchema,
      z.record(LocaleTagSchema, z.array(z.string().min(1)).min(1)),
    ),
    traitPool: z.record(LocaleTagSchema, z.array(z.string().min(1))).optional(),
    templates: z.array(SourceNpcTemplateSchema),
    actions: z.array(SourceCastActionSchema).default([]),
  })
  .superRefine((val, ctx) => {
    for (const [poolId, localeMap] of Object.entries(val.namePools)) {
      checkEqualLocaleArrayLengths(localeMap, `Cast namePool "${poolId}"`, ctx, [
        "namePools",
        poolId,
      ]);
    }
    if (val.traitPool) {
      checkEqualLocaleArrayLengths(val.traitPool, "Cast traitPool", ctx, ["traitPool"]);
    }
  });
export type SourceCastConfig = z.infer<typeof SourceCastConfigSchema>;

export const OffStoryletCommandSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("cast_action"),
    npcId: z.string().min(1),
    actionId: EntityIdSchema,
  }),
  z.object({
    kind: z.literal("use_item"),
    itemId: EntityIdSchema,
  }),
  z.object({
    kind: z.literal("gift_item"),
    npcId: z.string().min(1),
    itemId: EntityIdSchema,
  }),
  z.object({
    kind: z.literal("buy_item"),
    itemId: EntityIdSchema,
  }),
]);
export type OffStoryletCommand = z.infer<typeof OffStoryletCommandSchema>;
