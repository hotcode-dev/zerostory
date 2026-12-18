import { z } from "zod";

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

export const HasFlagPredicateSchema = z.object({
  op: z.literal("has_flag"),
  flag: z.string().min(1),
});

export const HasItemPredicateSchema = z.object({
  op: z.literal("has_item"),
  item: z.string().min(1),
});

export const TickBetweenPredicateSchema = z.object({
  op: z.literal("tick_between"),
  min: z.number().int().min(0),
  max: z.number().int().min(0),
});

export const LeafPredicateSchema = z.discriminatedUnion("op", [
  CmpPredicateSchema,
  CmpPhasePredicateSchema,
  HasFlagPredicateSchema,
  HasItemPredicateSchema,
  TickBetweenPredicateSchema,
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
    HasFlagPredicateSchema,
    HasItemPredicateSchema,
    TickBetweenPredicateSchema,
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

export const Depth1PredicateSchema = z.discriminatedUnion("op", [
  CmpPredicateSchema,
  CmpPhasePredicateSchema,
  HasFlagPredicateSchema,
  HasItemPredicateSchema,
  TickBetweenPredicateSchema,
  z.object({
    op: z.literal("and"),
    predicates: z.array(LeafPredicateSchema).min(1),
  }),
  z.object({
    op: z.literal("or"),
    predicates: z.array(LeafPredicateSchema).min(1),
  }),
  z.object({
    op: z.literal("not"),
    predicate: LeafPredicateSchema,
  }),
]);

export const Depth2PredicateSchema = z.discriminatedUnion("op", [
  CmpPredicateSchema,
  CmpPhasePredicateSchema,
  HasFlagPredicateSchema,
  HasItemPredicateSchema,
  TickBetweenPredicateSchema,
  z.object({
    op: z.literal("and"),
    predicates: z.array(Depth1PredicateSchema).min(1),
  }),
  z.object({
    op: z.literal("or"),
    predicates: z.array(Depth1PredicateSchema).min(1),
  }),
  z.object({
    op: z.literal("not"),
    predicate: Depth1PredicateSchema,
  }),
]);

export const BoundedPredicateSchema = Depth2PredicateSchema;
export type BoundedPredicate = z.infer<typeof BoundedPredicateSchema>;

export const EffectSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("stat_delta"),
    stat: z.string().min(1),
    delta: z.number().finite(),
  }),
  z.object({
    op: z.literal("axis_delta"),
    axis: z.string().min(1),
    delta: z.number().finite(),
  }),
  z.object({
    op: z.literal("set_flag"),
    flag: z.string().min(1),
  }),
  z.object({
    op: z.literal("clear_flag"),
    flag: z.string().min(1),
  }),
  z.object({
    op: z.literal("add_item"),
    item: z.string().min(1),
  }),
  z.object({
    op: z.literal("remove_item"),
    item: z.string().min(1),
  }),
  z.object({
    op: z.literal("add_milestone"),
    milestoneKey: z.string().min(1),
  }),
  z.object({
    op: z.literal("advance_phase"),
    delta: z.number().int().min(1),
  }),
]);
export type Effect = z.infer<typeof EffectSchema>;
