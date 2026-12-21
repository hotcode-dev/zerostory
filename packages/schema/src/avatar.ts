import { z } from "zod";
import { PredicateSchema } from "./predicate.ts";

export const AssetPackLicenseSchema = z.enum([
  "CC0-1.0",
  "MIT",
  "Apache-2.0",
  "CC-BY-4.0",
  "custom",
]);
export type AssetPackLicense = z.infer<typeof AssetPackLicenseSchema>;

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

export const AvatarFormatSchema = z.enum(["svg", "webp", "png", "jpeg"]);
export type AvatarFormat = z.infer<typeof AvatarFormatSchema>;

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

export const AvatarGeneratorConfigSchema = z.object({
  kind: z.literal("dicebear"),
  styleId: AvatarStyleIdSchema,
  seed: z.string().min(1),
  variants: z.number().int().min(1).max(16).optional(),
});
export type AvatarGeneratorConfig = z.infer<typeof AvatarGeneratorConfigSchema>;

export const AvatarConfigSchema = z.object({
  moodRules: z.array(AvatarMoodRuleSchema).default([]),
  ageStages: z.array(AvatarAgeStageRuleSchema).optional(),
  defaultMood: AvatarMoodSchema.default("neutral"),
  packPath: z.string().min(1).optional(),
  generator: AvatarGeneratorConfigSchema.optional(),
});
export type AvatarConfig = z.infer<typeof AvatarConfigSchema>;

export const GlobalAvatarConfigSchema = z.object({
  moodRules: z.array(AvatarMoodRuleSchema),
  ageStages: z.array(AvatarAgeStageRuleSchema).optional(),
  defaultMood: AvatarMoodSchema,
});
export type GlobalAvatarConfig = z.infer<typeof GlobalAvatarConfigSchema>;

export const AvatarPackEntrySourceSchema = z.object({
  path: z.string().min(1),
  format: AvatarFormatSchema.optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  pixelated: z.boolean().optional(),
});
export type AvatarPackEntrySource = z.infer<typeof AvatarPackEntrySourceSchema>;

export const AvatarPackManifestSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  id: z.string().min(1).optional(),
  format: AvatarFormatSchema.optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  pixelated: z.boolean().optional(),
  license: AssetPackLicenseSchema.optional(),
  entries: z
    .record(z.string().min(1), AvatarPackEntrySourceSchema)
    .refine(
      (entries) => Object.keys(entries).length > 0,
      "Avatar pack must define at least one entry",
    ),
});
export type AvatarPackManifest = z.infer<typeof AvatarPackManifestSchema>;

export const AvatarAssetEntrySchema = AvatarPackEntrySourceSchema.extend({
  format: AvatarFormatSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixelated: z.boolean(),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AvatarAssetEntry = z.infer<typeof AvatarAssetEntrySchema>;

export const AvatarAssetManifestSchema = z.object({
  entries: z.record(z.string().min(1), AvatarAssetEntrySchema),
});
export type AvatarAssetManifest = z.infer<typeof AvatarAssetManifestSchema>;

export const AvatarResolvedStateSchema = z.object({
  seed: z.number().int().nonnegative(),
  mood: AvatarMoodSchema,
  ageStage: AvatarAgeStageSchema,
});
export type AvatarResolvedState = z.infer<typeof AvatarResolvedStateSchema>;
