import { z } from "zod";

export const SceneBiomeSchema = z.enum([
  "coast",
  "ocean",
  "jungle",
  "forest",
  "mountain",
  "desert",
  "city",
  "village",
  "interior",
  "ruins",
  "lighthouse",
  "storm_sea",
]);
export type SceneBiome = z.infer<typeof SceneBiomeSchema>;

export const SceneTimeOfDaySchema = z.enum(["dawn", "day", "dusk", "night", "eclipse"]);
export type SceneTimeOfDay = z.infer<typeof SceneTimeOfDaySchema>;

export const SceneWeatherSchema = z.enum([
  "clear",
  "cloudy",
  "rain",
  "storm",
  "fog",
  "snow",
  "ash",
]);
export type SceneWeather = z.infer<typeof SceneWeatherSchema>;

export const SceneLightingSchema = z.enum(["warm", "cool", "moonlit", "harsh", "eerie"]);
export type SceneLighting = z.infer<typeof SceneLightingSchema>;

export const SceneMotifSchema = z.enum([
  "lighthouse",
  "wrecked_boat",
  "campfire",
  "cabin",
  "shrine",
  "tower",
  "pine_grove",
  "palm_grove",
  "waves",
  "dock",
  "cliff_arch",
  "lantern",
  "ruin_pillar",
  "skyline",
  "moon_gate",
  "none",
]);
export type SceneMotif = z.infer<typeof SceneMotifSchema>;

export const SceneSpecSchema = z.object({
  biome: SceneBiomeSchema,
  timeOfDay: SceneTimeOfDaySchema,
  weather: SceneWeatherSchema,
  lighting: SceneLightingSchema,
  motif: SceneMotifSchema,
  accentHex: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});
export type SceneSpec = z.infer<typeof SceneSpecSchema>;

export const SceneArtConfigSchema = z.object({
  packPath: z.string().min(1).optional(),
});
export type SceneArtConfig = z.infer<typeof SceneArtConfigSchema>;

export const AssetPackLicenseSchema = z.enum([
  "CC0-1.0",
  "MIT",
  "Apache-2.0",
  "CC-BY-4.0",
  "custom",
]);
export type AssetPackLicense = z.infer<typeof AssetPackLicenseSchema>;

export const AssetPackManifestSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  kind: z.literal("scene"),
  format: z.enum(["svg", "webp"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  pixelated: z.boolean().optional(),
  license: AssetPackLicenseSchema,
  entries: z.record(z.string().min(1), z.object({ path: z.string().min(1) })),
});
export type AssetPackManifest = z.infer<typeof AssetPackManifestSchema>;
