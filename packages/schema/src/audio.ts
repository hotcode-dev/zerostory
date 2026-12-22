import { z } from "zod";
import { EntityIdSchema } from "./primitives.ts";

export const AudioSfxPresetSchema = z.enum([
  "rain",
  "wind",
  "waves",
  "hum",
  "storm",
  "click",
  "confirm",
  "danger",
  "chime",
  "victory",
  "failure",
]);
export type AudioSfxPreset = z.infer<typeof AudioSfxPresetSchema>;

export const AudioTrackConfigSchema = z.object({
  loop: z.boolean().optional(),
});
export type AudioTrackConfig = z.infer<typeof AudioTrackConfigSchema>;

export const AudioGeneratorTrackSchema = z.object({
  tag: EntityIdSchema,
  preset: AudioSfxPresetSchema,
  durationSec: z.number().positive().max(15).optional(),
  loop: z.boolean().optional(),
  seed: z.string().min(1).optional(),
});
export type AudioGeneratorTrack = z.infer<typeof AudioGeneratorTrackSchema>;

export const AudioGeneratorConfigSchema = z.object({
  kind: z.literal("synth"),
  seed: z.string().min(1),
  sampleRate: z.number().int().min(8000).max(48000).default(22050),
  tracks: z.array(AudioGeneratorTrackSchema).min(1),
});
export type AudioGeneratorConfig = z.infer<typeof AudioGeneratorConfigSchema>;

export const AudioConfigSchema = z.object({
  tracks: z.record(EntityIdSchema, AudioTrackConfigSchema).optional(),
  generator: AudioGeneratorConfigSchema.optional(),
});
export type AudioConfig = z.infer<typeof AudioConfigSchema>;
