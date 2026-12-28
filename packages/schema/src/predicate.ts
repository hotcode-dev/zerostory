import { z } from "zod";
import { EntityIdSchema, NpcCategorySchema, NpcStatusSchema } from "./primitives.ts";

export const CmpOpSchema = z.enum(["lt", "lte", "eq", "gte", "gt"]);
export type CmpOp = z.infer<typeof CmpOpSchema>;

export const CmpPredicateSchema = z.object({
  op: z.literal("cmp"),
  target: z.enum(["stat", "axis"]),
  id: z.string().min(1),
  cmp: CmpOpSchema,
  value: z.number().finite(),
});

export const CmpPhasePredicateSchema = z.object({
  op: z.literal("cmp_phase"),
  cmp: CmpOpSchema,
  value: z.number().int(),
});

export const CmpAgePredicateSchema = z.object({
  op: z.literal("cmp_age"),
  cmp: CmpOpSchema,
  value: z.number().int(),
});

export const HasFlagPredicateSchema = z.object({
  op: z.literal("has_flag"),
  flag: z.string().min(1),
});

export const HasItemPredicateSchema = z.object({
  op: z.literal("has_item"),
  item: z.string().min(1),
  minQty: z.number().int().min(1).optional(),
});

export const TickBetweenPredicateSchema = z.object({
  op: z.literal("tick_between"),
  min: z.number().int().min(0),
  max: z.number().int().min(0),
});

export const NpcExistsPredicateSchema = z.object({
  op: z.literal("npc_exists"),
  category: NpcCategorySchema.optional(),
  templateId: EntityIdSchema.optional(),
  status: NpcStatusSchema.optional(),
  minAffinity: z.number().finite().optional(),
});

export const NpcAffinityPredicateSchema = z.object({
  op: z.literal("npc_affinity"),
  target: z.string().min(1),
  cmp: CmpOpSchema,
  value: z.number().finite(),
});

export const NpcStatusPredicateSchema = z.object({
  op: z.literal("npc_status"),
  target: z.string().min(1),
  status: NpcStatusSchema,
});

export const LeafPredicateSchema = z.discriminatedUnion("op", [
  CmpPredicateSchema,
  CmpPhasePredicateSchema,
  CmpAgePredicateSchema,
  HasFlagPredicateSchema,
  HasItemPredicateSchema,
  TickBetweenPredicateSchema,
  NpcExistsPredicateSchema,
  NpcAffinityPredicateSchema,
  NpcStatusPredicateSchema,
]);
export type LeafPredicate = z.infer<typeof LeafPredicateSchema>;

export type Predicate =
  | LeafPredicate
  | { op: "and"; predicates: Predicate[] }
  | { op: "or"; predicates: Predicate[] }
  | { op: "not"; predicate: Predicate };

export const PredicateSchema: z.ZodType<Predicate> = z.lazy(() =>
  z.union([
    CmpPredicateSchema,
    CmpPhasePredicateSchema,
    CmpAgePredicateSchema,
    HasFlagPredicateSchema,
    HasItemPredicateSchema,
    TickBetweenPredicateSchema,
    NpcExistsPredicateSchema,
    NpcAffinityPredicateSchema,
    NpcStatusPredicateSchema,
    z.object({
      op: z.literal("and"),
      predicates: z.array(PredicateSchema).min(1),
    }),
    z.object({
      op: z.literal("or"),
      predicates: z.array(PredicateSchema).min(1),
    }),
    z.object({
      op: z.literal("not"),
      predicate: PredicateSchema,
    }),
  ]),
);

export const StatDeltaEffectSchema = z.object({
  op: z.literal("stat_delta"),
  stat: z.string().min(1),
  delta: z.number().finite(),
});

export const StatDeltaRandomEffectSchema = z
  .object({
    op: z.literal("stat_delta_random"),
    stat: z.string().min(1),
    min: z.number().finite(),
    max: z.number().finite(),
  })
  .refine((v) => v.min <= v.max, "stat_delta_random min must be <= max");

export const AxisDeltaEffectSchema = z.object({
  op: z.literal("axis_delta"),
  axis: z.string().min(1),
  delta: z.number().finite(),
});

export const SetFlagEffectSchema = z.object({
  op: z.literal("set_flag"),
  flag: z.string().min(1),
});

export const ClearFlagEffectSchema = z.object({
  op: z.literal("clear_flag"),
  flag: z.string().min(1),
});

export const AddMilestoneEffectSchema = z.object({
  op: z.literal("add_milestone"),
  milestoneId: EntityIdSchema,
});

export const NpcDeltaEffectSchema = z.object({
  op: z.literal("npc_delta"),
  target: z.string().min(1),
  affinityDelta: z.number().finite(),
});

export const AgeDeltaEffectSchema = z.object({
  op: z.literal("age_delta"),
  delta: z.number().int(),
});

export const AtomicEffectSchema = z.discriminatedUnion("op", [
  StatDeltaEffectSchema,
  StatDeltaRandomEffectSchema,
  AxisDeltaEffectSchema,
  SetFlagEffectSchema,
  ClearFlagEffectSchema,
  AddMilestoneEffectSchema,
  NpcDeltaEffectSchema,
  AgeDeltaEffectSchema,
]);
export type AtomicEffect = z.infer<typeof AtomicEffectSchema>;

export const StatSetEffectSchema = z.object({
  op: z.literal("stat_set"),
  stat: EntityIdSchema,
  value: z.number().finite(),
});

export const AddItemEffectSchema = z.object({
  op: z.literal("add_item"),
  item: z.string().min(1),
  qty: z.number().int().min(1).optional(),
});

export const RemoveItemEffectSchema = z.object({
  op: z.literal("remove_item"),
  item: z.string().min(1),
  qty: z.number().int().min(1).optional(),
});

export const AdvancePhaseEffectSchema = z.object({
  op: z.literal("advance_phase"),
  delta: z.number().int().min(1),
});

export const NpcSpawnEffectSchema = z.object({
  op: z.literal("npc_spawn"),
  templateId: EntityIdSchema,
  initialAffinity: z.number().finite().min(0).max(100).optional(),
});

export const NpcStatusEffectSchema = z.object({
  op: z.literal("npc_status"),
  target: z.string().min(1),
  status: NpcStatusSchema,
});

export const EffectSchema = z.discriminatedUnion("op", [
  StatDeltaEffectSchema,
  StatDeltaRandomEffectSchema,
  StatSetEffectSchema,
  AxisDeltaEffectSchema,
  SetFlagEffectSchema,
  ClearFlagEffectSchema,
  AddMilestoneEffectSchema,
  NpcDeltaEffectSchema,
  AgeDeltaEffectSchema,
  AddItemEffectSchema,
  RemoveItemEffectSchema,
  AdvancePhaseEffectSchema,
  NpcSpawnEffectSchema,
  NpcStatusEffectSchema,
]);
export type Effect = z.infer<typeof EffectSchema>;
