import { z } from "zod";

export const ReplayTraceSchema = z.object({
  seed: z.number().int(),
  strategy: z.string().min(1),
  choiceTrace: z.array(z.string()),
});
export type ReplayTrace = z.infer<typeof ReplayTraceSchema>;

export const HarnessDiagnosticSchema = z.object({
  severity: z.enum(["error", "warning"]),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  code: z.string().min(1),
  storyletId: z.string().min(1).optional(),
  chunkId: z.string().min(1).optional(),
  locale: z.string().min(1).optional(),
  message: z.string().min(1),
  replayTrace: ReplayTraceSchema.optional(),
});
export type HarnessDiagnostic = z.infer<typeof HarnessDiagnosticSchema>;

export const BridgeBriefSchema = z.object({
  chunkId: z.string().min(1),
  targetEndingId: z.string().min(1).optional(),
  missingFlag: z.string().min(1).optional(),
  missingItem: z.string().min(1).optional(),
  reason: z.enum(["unreachable_ending", "thin_chunk", "missing_producer"]),
});
export type BridgeBrief = z.infer<typeof BridgeBriefSchema>;

export const LlmTraceMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant"]),
  content: z.string(),
});
export type LlmTraceMessage = z.infer<typeof LlmTraceMessageSchema>;

export const PipelineEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("stage_start"),
    stage: z.string().min(1),
    timestamp: z.number().finite(),
  }),
  z.object({
    type: z.literal("stage_done"),
    stage: z.string().min(1),
    durationMs: z.number().finite().min(0),
    timestamp: z.number().finite(),
  }),
  z.object({
    type: z.literal("llm_stream"),
    stage: z.string().min(1),
    itemId: z.string().min(1),
    tokensPerSec: z.number().finite().min(0),
    completionTokens: z.number().int().min(0),
    elapsedMs: z.number().finite().min(0),
  }),
  z.object({
    type: z.literal("llm_metrics"),
    stage: z.string().min(1),
    itemId: z.string().min(1),
    tokensPerSec: z.number().finite().min(0),
    promptTokens: z.number().int().min(0),
    completionTokens: z.number().int().min(0),
    prompt: z.array(LlmTraceMessageSchema).optional(),
    response: z.string().optional(),
  }),
  z.object({
    type: z.literal("inner_gate"),
    itemId: z.string().min(1),
    attempt: z.number().int().min(1),
    passed: z.boolean(),
    reason: z.string().optional(),
  }),
  z.object({
    type: z.literal("monte_carlo"),
    round: z.number().int().min(1),
    runs: z.number().int().min(1),
    winRate: z.number().min(0).max(1),
    unreachableEndings: z.array(z.string()),
    maxEndingShare: z.number().min(0).max(1),
  }),
  z.object({
    type: z.literal("bridge_brief"),
    round: z.number().int().min(1),
    brief: BridgeBriefSchema,
  }),
  z.object({
    type: z.literal("diagnostic"),
    diagnostic: HarnessDiagnosticSchema,
  }),
  z.object({
    type: z.literal("stopped"),
    stage: z.string().min(1),
    timestamp: z.number().finite(),
  }),
  z.object({
    type: z.literal("complete"),
    distDir: z.string().min(1),
    reportPath: z.string().min(1),
  }),
]);
export type PipelineEvent = z.infer<typeof PipelineEventSchema>;

export const ProviderConfigSchema = z.object({
  baseUrl: z.string().url(),
  model: z.string().min(1),
  structuredOutputMode: z.enum(["json_schema", "json_object"]),
  extraBody: z.record(z.string(), z.unknown()).optional(),
  timeoutMs: z.number().int().positive().default(120_000),
  maxCalls: z.number().int().positive().optional(),
  maxContextTokens: z.number().int().min(1024).optional(),
});
export type ProviderConfig = z.infer<typeof ProviderConfigSchema>;

export const StudioSettingsSchema = ProviderConfigSchema.extend({
  translationProvider: ProviderConfigSchema.optional(),
});
export type StudioSettings = z.infer<typeof StudioSettingsSchema>;
