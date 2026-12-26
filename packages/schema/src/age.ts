import { z } from "zod";
import { EntityIdSchema } from "./primitives.ts";

export const AgeMortalityConfigSchema = z
  .object({
    startAge: z.number().int().min(1),
    baseChancePerTick: z.number().min(0).max(1),
    perYearSlope: z.number().min(0).max(1).default(0),
    maxChancePerTick: z.number().min(0).max(1).default(0.5),
    healthStatId: EntityIdSchema.optional(),
    highHealthThreshold: z.number().finite().optional(),
    highHealthMultiplier: z.number().min(0).max(1).default(0.15),
    lowHealthThreshold: z.number().finite().optional(),
    lowHealthMultiplier: z.number().min(1).max(10).default(2.2),
    endingId: EntityIdSchema,
  })
  .superRefine((val, ctx) => {
    if (
      val.lowHealthThreshold !== undefined &&
      val.highHealthThreshold !== undefined &&
      val.lowHealthThreshold > val.highHealthThreshold
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["lowHealthThreshold"],
        message: "lowHealthThreshold must be <= highHealthThreshold.",
      });
    }
  });
export type AgeMortalityConfig = z.infer<typeof AgeMortalityConfigSchema>;

export const AgeConfigSchema = z
  .object({
    startAgeRange: z.tuple([z.number().int().min(0), z.number().int().min(0)]),
    yearsPerTick: z.number().int().min(1).default(1),
    minAge: z.number().int().min(0).default(0),
    maxAge: z.number().int().min(1).default(150),
    mortality: AgeMortalityConfigSchema.optional(),
  })
  .superRefine((val, ctx) => {
    const [lo, hi] = val.startAgeRange;
    if (lo > hi) {
      ctx.addIssue({
        code: "custom",
        path: ["startAgeRange"],
        message: `startAgeRange [${lo}, ${hi}] must satisfy min <= max.`,
      });
    }
    if (val.minAge > val.maxAge) {
      ctx.addIssue({
        code: "custom",
        path: ["minAge"],
        message: `minAge (${val.minAge}) must be <= maxAge (${val.maxAge}).`,
      });
    }
    if (lo < val.minAge || hi > val.maxAge) {
      ctx.addIssue({
        code: "custom",
        path: ["startAgeRange"],
        message: `startAgeRange [${lo}, ${hi}] must lie within [${val.minAge}, ${val.maxAge}].`,
      });
    }
  });
export type AgeConfig = z.infer<typeof AgeConfigSchema>;
