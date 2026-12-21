import { z } from "zod";
export { AssetPackLicenseSchema, type AssetPackLicense } from "./character.ts";

export const SceneAspectSchema = z.object({
  width: z.number().positive(),
  height: z.number().positive(),
  tolerance: z.number().min(0).max(1).default(0.05),
});
export type SceneAspect = z.infer<typeof SceneAspectSchema>;

export const SceneMediaConfigSchema = z.object({
  sceneAspect: SceneAspectSchema.default({ width: 1, height: 1, tolerance: 0.05 }),
  pixelated: z.boolean().default(false),
  maxSvgBytes: z.number().int().positive().default(32_768),
  maxSvgElements: z.number().int().positive().default(300),
  maxRasterBytes: z.number().int().positive().default(524_288),
  maxImageDimension: z.number().int().positive().default(4_096),
  maxImagePixels: z.number().int().positive().default(16_777_216),
  maxAudioBytes: z.number().int().positive().default(5_242_880),
});
export type SceneMediaConfig = z.infer<typeof SceneMediaConfigSchema>;
