import { z } from "zod";

export const GameStateSchema = z.object({
  schemaVersion: z.number().int().min(1),
  worldHash: z.string().min(1),
  phase: z.number().int().min(1),
  tick: z.number().int().min(0),
  turn: z.number().int().min(1),
  stats: z.record(z.string(), z.number().finite()),
  axes: z.record(z.string(), z.number().finite()),
  inventory: z.array(z.string().min(1)),
  flags: z.array(z.string().min(1)),
  visitedStorylets: z.record(z.string(), z.number().int().min(1)),
  milestones: z.array(z.string().min(1)),
  loadedChunkIds: z.array(z.string().min(1)),
  seed: z.number().int(),
  rngState: z.number().int(),
});

export type GameState = z.infer<typeof GameStateSchema>;
