import { z } from "zod";
import { AtomicEffectSchema, PredicateSchema } from "./predicate.ts";
import { EntityIdSchema } from "./primitives.ts";

export const ItemKindSchema = z.enum(["consumable", "gift", "keepsake"]);
export type ItemKind = z.infer<typeof ItemKindSchema>;

export const ItemPriceSchema = z.object({
  stat: EntityIdSchema,
  amount: z.number().int().positive(),
});
export type ItemPrice = z.infer<typeof ItemPriceSchema>;

// Item schema pair: differ only in labelKey/label, descriptionKey/description, kind default.
const itemSharedFields = {
  id: EntityIdSchema,
  maxStack: z.number().int().min(1).optional(),
  price: ItemPriceSchema.optional(),
  shopCondition: PredicateSchema.optional(),
  shopLimitPerRun: z.number().int().min(1).optional(),
  useCondition: PredicateSchema.optional(),
  useEffects: z.array(AtomicEffectSchema).optional(),
  giftAffinityDelta: z.number().finite().optional(),
  giftEffects: z.array(AtomicEffectSchema).optional(),
  onAcquire: z.array(AtomicEffectSchema).optional(),
  passiveCondition: PredicateSchema.optional(),
  passiveEffects: z.array(AtomicEffectSchema).optional(),
};

export const ItemDefinitionSchema = z.object({
  ...itemSharedFields,
  labelKey: z.string().min(1),
  descriptionKey: z.string().min(1).optional(),
  kind: ItemKindSchema,
});
export type ItemDefinition = z.infer<typeof ItemDefinitionSchema>;

export const SourceItemDefinitionSchema = z.object({
  ...itemSharedFields,
  label: z.string().min(1),
  description: z.string().min(1).optional(),
  kind: ItemKindSchema.default("keepsake"),
});
export type SourceItemDefinition = z.infer<typeof SourceItemDefinitionSchema>;
