import { z } from "zod";
import { PredicateSchema } from "./predicate.ts";

const RigEntityIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);

export const AssetPackLicenseSchema = z.enum([
  "CC0-1.0",
  "MIT",
  "Apache-2.0",
  "CC-BY-4.0",
  "custom",
]);
export type AssetPackLicense = z.infer<typeof AssetPackLicenseSchema>;

export const CharacterMoodSchema = z.enum([
  "neutral",
  "happy",
  "stressed",
  "distressed",
  "triumphant",
  "dead",
]);
export type CharacterMood = z.infer<typeof CharacterMoodSchema>;

export const CharacterAgeStageSchema = RigEntityIdSchema;
export type CharacterAgeStage = z.infer<typeof CharacterAgeStageSchema>;

export const CharacterStyleIdSchema = z.enum(["open-peeps", "notionists", "dogs", "cats"]);
export type CharacterStyleId = z.infer<typeof CharacterStyleIdSchema>;

export const CharacterFormatSchema = z.enum(["svg", "webp", "png", "jpeg"]);
export type CharacterFormat = z.infer<typeof CharacterFormatSchema>;

export const CharacterMoodRuleSchema = z.object({
  mood: CharacterMoodSchema,
  priority: z.number().int(),
  condition: PredicateSchema,
});
export type CharacterMoodRule = z.infer<typeof CharacterMoodRuleSchema>;

export const CharacterAgeStageRuleSchema = z
  .object({
    stage: CharacterAgeStageSchema,
    minPhase: z.number().int().min(1).optional(),
    minAge: z.number().int().min(0).optional(),
  })
  .refine((r) => r.minPhase !== undefined || r.minAge !== undefined, {
    message: "CharacterAgeStageRule must specify minPhase or minAge.",
  });
export type CharacterAgeStageRule = z.infer<typeof CharacterAgeStageRuleSchema>;

export const CharacterGeneratorConfigSchema = z.object({
  kind: z.literal("dicebear"),
  styleId: CharacterStyleIdSchema,
  seed: z.string().min(1),
  variants: z.number().int().min(1).max(16).optional(),
});
export type CharacterGeneratorConfig = z.infer<typeof CharacterGeneratorConfigSchema>;

export const CharacterLayerRuleSchema = z.object({
  slot: RigEntityIdSchema,
  condition: PredicateSchema,
  priority: z.number().int().default(0),
  part: RigEntityIdSchema.optional(),
  variant: RigEntityIdSchema.optional(),
  hide: z.boolean().optional(),
});
export type CharacterLayerRule = z.infer<typeof CharacterLayerRuleSchema>;

export const CharacterConfigSchema = z.object({
  moodRules: z.array(CharacterMoodRuleSchema).default([]),
  ageStages: z.array(CharacterAgeStageRuleSchema).optional(),
  defaultMood: CharacterMoodSchema.default("neutral"),
  packPath: z.string().min(1).optional(),
  generator: CharacterGeneratorConfigSchema.optional(),
  rules: z.array(CharacterLayerRuleSchema).optional(),
});
export type CharacterConfig = z.infer<typeof CharacterConfigSchema>;

export const GlobalCharacterConfigSchema = z.object({
  moodRules: z.array(CharacterMoodRuleSchema),
  ageStages: z.array(CharacterAgeStageRuleSchema).optional(),
  defaultMood: CharacterMoodSchema,
  rules: z.array(CharacterLayerRuleSchema).optional(),
});
export type GlobalCharacterConfig = z.infer<typeof GlobalCharacterConfigSchema>;

export const CharacterPackEntrySourceSchema = z.object({
  path: z.string().min(1),
  format: CharacterFormatSchema.optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  pixelated: z.boolean().optional(),
});
export type CharacterPackEntrySource = z.infer<typeof CharacterPackEntrySourceSchema>;

export const CharacterPackManifestSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  id: z.string().min(1).optional(),
  format: CharacterFormatSchema.optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  pixelated: z.boolean().optional(),
  license: AssetPackLicenseSchema.optional(),
  entries: z
    .record(z.string().min(1), CharacterPackEntrySourceSchema)
    .refine(
      (entries) => Object.keys(entries).length > 0,
      "Character pack must define at least one entry",
    ),
});
export type CharacterPackManifest = z.infer<typeof CharacterPackManifestSchema>;

export const CharacterAssetEntrySchema = CharacterPackEntrySourceSchema.extend({
  format: CharacterFormatSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixelated: z.boolean(),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type CharacterAssetEntry = z.infer<typeof CharacterAssetEntrySchema>;

export const CharacterAssetManifestSchema = z.object({
  schemaVersion: z.literal(1).optional(),
  entries: z.record(z.string().min(1), CharacterAssetEntrySchema),
});
export type CharacterAssetManifest = z.infer<typeof CharacterAssetManifestSchema>;

// --- v2 Dynamic Character Rig Schemas ---

export const CharacterRigCanvasSchema = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type CharacterRigCanvas = z.infer<typeof CharacterRigCanvasSchema>;

export const CharacterRigSlotSchema = z.object({
  id: RigEntityIdSchema,
  z: z.number().int(),
  optional: z.boolean().default(false),
  stack: z.boolean().default(false),
  anchorFrom: RigEntityIdSchema.optional(),
});
export type CharacterRigSlot = z.infer<typeof CharacterRigSlotSchema>;

export const CharacterRigPartSchema = z.object({
  id: RigEntityIdSchema,
  path: z.string().min(1),
  variants: z.record(RigEntityIdSchema, z.string().min(1)).optional(),
  anchors: z
    .record(RigEntityIdSchema, z.tuple([z.number().finite(), z.number().finite()]))
    .optional(),
});
export type CharacterRigPart = z.infer<typeof CharacterRigPartSchema>;

export const CharacterRigPackManifestSchema = z.object({
  schemaVersion: z.literal(2),
  id: z.string().min(1).optional(),
  format: CharacterFormatSchema,
  pixelated: z.boolean().default(false),
  canvas: CharacterRigCanvasSchema,
  license: AssetPackLicenseSchema.optional(),
  slots: z.array(CharacterRigSlotSchema).min(1),
  parts: z.record(RigEntityIdSchema, z.array(CharacterRigPartSchema)),
});
export type CharacterRigPackManifest = z.infer<typeof CharacterRigPackManifestSchema>;

export const CharacterRigAssetRefSchema = z.object({
  path: z.string().min(1),
  format: CharacterFormatSchema,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixelated: z.boolean(),
  bytes: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type CharacterRigAssetRef = z.infer<typeof CharacterRigAssetRefSchema>;

export const CharacterRigAssetPartSchema = z.object({
  id: RigEntityIdSchema,
  asset: CharacterRigAssetRefSchema,
  variants: z.record(RigEntityIdSchema, CharacterRigAssetRefSchema).optional(),
  anchors: z
    .record(RigEntityIdSchema, z.tuple([z.number().finite(), z.number().finite()]))
    .optional(),
});
export type CharacterRigAssetPart = z.infer<typeof CharacterRigAssetPartSchema>;

export const CharacterRigAssetManifestSchema = z.object({
  schemaVersion: z.literal(2),
  canvas: CharacterRigCanvasSchema,
  pixelated: z.boolean(),
  slots: z.array(CharacterRigSlotSchema).min(1),
  parts: z.record(RigEntityIdSchema, z.array(CharacterRigAssetPartSchema)),
});
export type CharacterRigAssetManifest = z.infer<typeof CharacterRigAssetManifestSchema>;

export const AnyCharacterPackManifestSchema = z.union([
  CharacterRigPackManifestSchema,
  CharacterPackManifestSchema,
]);
export type AnyCharacterPackManifest = z.infer<typeof AnyCharacterPackManifestSchema>;

export const AnyCharacterAssetManifestSchema = z.union([
  CharacterRigAssetManifestSchema,
  CharacterAssetManifestSchema,
]);
export type AnyCharacterAssetManifest = z.infer<typeof AnyCharacterAssetManifestSchema>;

export const CharacterResolvedStateSchema = z.object({
  seed: z.number().int().nonnegative(),
  mood: CharacterMoodSchema,
  ageStage: CharacterAgeStageSchema,
});
export type CharacterResolvedState = z.infer<typeof CharacterResolvedStateSchema>;

export const ResolvedCharacterLayerSchema = z.object({
  slotId: RigEntityIdSchema,
  partId: RigEntityIdSchema,
  path: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().int(),
  pixelated: z.boolean(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
export type ResolvedCharacterLayer = z.infer<typeof ResolvedCharacterLayerSchema>;
