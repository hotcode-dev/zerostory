import { z } from "zod";
import { PredicateSchema } from "./predicate.ts";
import { AssetPackLicenseSchema } from "./scene.ts";

export const AvatarMoodSchema = z.enum([
  "neutral",
  "happy",
  "stressed",
  "distressed",
  "triumphant",
  "dead",
]);
export type AvatarMood = z.infer<typeof AvatarMoodSchema>;

export const AvatarAgeStageSchema = z.enum(["child", "young", "adult", "elder"]);
export type AvatarAgeStage = z.infer<typeof AvatarAgeStageSchema>;

export const AvatarStyleIdSchema = z.enum(["open-peeps", "notionists"]);
export type AvatarStyleId = z.infer<typeof AvatarStyleIdSchema>;

export const AvatarMoodRuleSchema = z.object({
  mood: AvatarMoodSchema,
  priority: z.number().int(),
  condition: PredicateSchema,
});
export type AvatarMoodRule = z.infer<typeof AvatarMoodRuleSchema>;

export const AvatarAgeStageRuleSchema = z.object({
  stage: AvatarAgeStageSchema,
  minPhase: z.number().int().min(1),
});
export type AvatarAgeStageRule = z.infer<typeof AvatarAgeStageRuleSchema>;

const AvatarRuleFields = {
  moodRules: z.array(AvatarMoodRuleSchema).default([]),
  ageStages: z.array(AvatarAgeStageRuleSchema).optional(),
  defaultMood: AvatarMoodSchema.default("neutral"),
};

export const AvatarConfigSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("vector"),
    styleId: AvatarStyleIdSchema,
    ...AvatarRuleFields,
  }),
  z.object({
    mode: z.literal("pack"),
    packPath: z.string().min(1),
    ...AvatarRuleFields,
  }),
]);
export type AvatarConfig = z.infer<typeof AvatarConfigSchema>;

export const GlobalAvatarConfigSchema = z.object({
  moodRules: z.array(AvatarMoodRuleSchema),
  ageStages: z.array(AvatarAgeStageRuleSchema).optional(),
  defaultMood: AvatarMoodSchema,
});
export type GlobalAvatarConfig = z.infer<typeof GlobalAvatarConfigSchema>;

export const AvatarPackManifestSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  kind: z.literal("avatar"),
  format: z.literal("webp"),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixelated: z.boolean().default(false),
  license: AssetPackLicenseSchema,
  entries: z
    .record(z.string().min(1), z.object({ path: z.string().min(1) }))
    .refine((entries) => "default" in entries, "Avatar pack must define a 'default' entry"),
});
export type AvatarPackManifest = z.infer<typeof AvatarPackManifestSchema>;

export const AvatarAssetManifestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("vector"),
    scriptPath: z.string().min(1),
    styleId: AvatarStyleIdSchema,
  }),
  z.object({
    mode: z.literal("pack"),
    format: z.literal("webp"),
    pixelated: z.boolean(),
    entries: z.record(z.string().min(1), z.object({ path: z.string().min(1) })),
  }),
]);
export type AvatarAssetManifest = z.infer<typeof AvatarAssetManifestSchema>;

export const AvatarResolvedStateSchema = z.object({
  seed: z.number().int().nonnegative(),
  mood: AvatarMoodSchema,
  ageStage: AvatarAgeStageSchema,
});
export type AvatarResolvedState = z.infer<typeof AvatarResolvedStateSchema>;
