import { z } from "zod";

export const BotStrategySchema = z.enum([
  "random",
  "greedy",
  "reckless",
  "cautious",
  "explorer",
  "smart_human",
]);
export type BotStrategy = z.infer<typeof BotStrategySchema>;

export const ReplayTurnSchema = z.object({
  kind: z.enum(["storylet", "off_storylet", "focus_tick"]).optional(),
  turn: z.number().int().min(1),
  phase: z.number().int().min(1),
  tick: z.number().int().min(0).optional(),
  focusTicks: z.number().int().nonnegative().optional(),
  focusId: z.string().min(1).optional(),
  interrupted: z.boolean().optional(),
  storyletId: z.string().min(1).optional(),
  choiceId: z.string().min(1).optional(),
  commandToken: z.string().min(1).optional(),
  predicateChecks: z.array(
    z.object({
      expr: z.string(),
      passed: z.boolean(),
    }),
  ),
  statsAfter: z.record(z.string(), z.number().finite()),
  axesAfter: z.record(z.string(), z.number().finite()),
});
export type ReplayTurn = z.infer<typeof ReplayTurnSchema>;

export const ReplayTraceSchema = z.object({
  seed: z.number().int(),
  strategy: BotStrategySchema,
  endingId: z.string().optional(),
  choiceTrace: z.array(z.string()),
  turns: z.array(ReplayTurnSchema).optional(),
});
export type ReplayTrace = z.infer<typeof ReplayTraceSchema>;

export const BridgeBriefSchema = z.object({
  kind: z.enum(["unreachable_ending", "low_ending_share", "dead_end"]),
  targetId: z.string().min(1),
  chunkId: z.string().min(1).optional(),
  missingPredicates: z.array(z.string()).default([]),
  suggestedAction: z.string().min(1),
});
export type BridgeBrief = z.infer<typeof BridgeBriefSchema>;

export const HarnessDiagnosticSchema = z.object({
  severity: z.enum(["error", "warning"]),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  code: z.string().min(1),
  file: z.string().min(1).optional(),
  pointer: z.string().optional(),
  entityId: z.string().min(1).optional(),
  storyletId: z.string().min(1).optional(),
  chunkId: z.string().min(1).optional(),
  locale: z.string().min(1).optional(),
  message: z.string().min(1),
  hint: z.string().min(1).optional(),
  bridgeBrief: BridgeBriefSchema.optional(),
  replayTrace: ReplayTraceSchema.optional(),
});
export type HarnessDiagnostic = z.infer<typeof HarnessDiagnosticSchema>;

export const CliSummarySchema = z.object({
  errorCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
  countsByCode: z.record(z.string(), z.number().int().min(0)),
  totalDiagnostics: z.number().int().min(0),
  truncated: z.boolean(),
});
export type CliSummary = z.infer<typeof CliSummarySchema>;

export const CliJsonEnvelopeSchema = z.object({
  ok: z.boolean(),
  command: z.string().min(1),
  cliVersion: z.string().min(1),
  sourceSchemaVersion: z.number().int().min(1),
  runtimeSchemaVersion: z.number().int().min(1),
  worldDir: z.string(),
  worldHash: z.string().optional(),
  summary: CliSummarySchema,
  diagnostics: z.array(HarnessDiagnosticSchema),
  data: z.unknown().optional(),
});
export type CliJsonEnvelope = z.infer<typeof CliJsonEnvelopeSchema>;

export const StudioEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("source_changed"),
    slug: z.string().min(1),
    stale: z.boolean(),
    changedPaths: z.array(z.string()).optional(),
    timestamp: z.number().finite(),
    error: z.string().optional(),
  }),
  z.object({
    type: z.literal("validation_completed"),
    slug: z.string().min(1),
    ok: z.boolean(),
    errorCount: z.number().int().min(0),
    warningCount: z.number().int().min(0),
    timestamp: z.number().finite(),
  }),
  z.object({
    type: z.literal("simulation_completed"),
    slug: z.string().min(1),
    ok: z.boolean(),
    runs: z.number().int().min(1),
    winRate: z.number().min(0).max(1),
    timestamp: z.number().finite(),
  }),
  z.object({
    type: z.literal("build_started"),
    slug: z.string().min(1),
    timestamp: z.number().finite(),
  }),
  z.object({
    type: z.literal("build_completed"),
    slug: z.string().min(1),
    ok: z.boolean(),
    worldHash: z.string().optional(),
    timestamp: z.number().finite(),
  }),
]);
export type StudioEvent = z.infer<typeof StudioEventSchema>;
