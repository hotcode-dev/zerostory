import { z } from "zod";
import { NpcRecordSchema } from "./cast.ts";
import { PersonaIndicesSchema } from "./identity.ts";
import { EntityIdSchema } from "./primitives.ts";
import { SCHEMA_VERSION } from "./world.ts";

export const PhaseActionCountsSchema = z.object({
  phase: z.number().int().min(1),
  socialUsed: z.number().int().nonnegative(),
  itemUsed: z.number().int().nonnegative(),
});
export type PhaseActionCounts = z.infer<typeof PhaseActionCountsSchema>;

export const GameStateSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  worldHash: z.string().min(1),
  phase: z.number().int().min(1),
  tick: z.number().int().min(0),
  turn: z.number().int().min(1),
  stats: z.record(z.string(), z.number().finite()),
  axes: z.record(z.string(), z.number().finite()),
  inventory: z.record(z.string().min(1), z.number().int().positive()),
  flags: z.array(z.string().min(1)),
  visitedStorylets: z.record(z.string(), z.number().int().min(1)),
  milestones: z.array(z.string().min(1)),
  loadedChunkIds: z.array(z.string().min(1)),
  seed: z.number().int(),
  rngState: z.number().int(),
  persona: PersonaIndicesSchema.optional(),
  currentStoryletId: z.string().min(1).optional(),
  activeNpcId: z.string().min(1).optional(),
  cast: z.record(z.string().min(1), NpcRecordSchema).optional(),
  castSpawnCount: z.number().int().nonnegative().optional(),
  phaseActionCounts: PhaseActionCountsSchema.optional(),
  runActionCounts: z.record(z.string().min(1), z.number().int().nonnegative()).optional(),
  focusTicks: z.number().int().nonnegative().optional(),
  ticksSinceLastStorylet: z.number().int().nonnegative().optional(),
  activeFocusId: EntityIdSchema.optional(),
  age: z.number().int().nonnegative().optional(),
  startAge: z.number().int().nonnegative().optional(),
  mortalityEndingId: EntityIdSchema.optional(),
  statPartitions: z.record(z.string(), z.record(z.string(), z.number().finite())).optional(),
});

export type GameState = z.infer<typeof GameStateSchema>;
