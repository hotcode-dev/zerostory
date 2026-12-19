import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PipelineEvent, ProviderConfig } from "@zerostory/schema";
import type { LlmCallLogEntry } from "./llm-client.ts";

export interface SanitizedProviderSummary {
  baseUrl: string;
  model: string;
  structuredOutputMode: "json_schema" | "json_object";
  timeoutMs: number;
  maxCalls?: number;
}

export interface RunLoggerOptions {
  logsRoot: string;
  slug: string;
  source: "studio" | "cli" | "api";
  provider: ProviderConfig;
  translationProvider?: ProviderConfig;
  flags?: {
    cleanCache?: boolean;
    skipTranslation?: boolean;
    skipPlaywright?: boolean;
  };
}

export interface RunFinishSummary {
  error?: unknown;
  distDir?: string;
  reportPath?: string;
  storyletCount?: number;
  diagnosticErrors?: number;
  diagnosticWarnings?: number;
}

export interface ChatSessionLogOptions {
  logsRoot: string;
  slug: string;
  provider: ProviderConfig;
  messages: unknown[];
  response?: unknown;
  llmCalls?: LlmCallLogEntry[];
  error?: unknown;
  durationMs: number;
}

function sanitizeProvider(provider: ProviderConfig): SanitizedProviderSummary {
  return {
    baseUrl: provider.baseUrl,
    model: provider.model,
    structuredOutputMode: provider.structuredOutputMode,
    timeoutMs: provider.timeoutMs,
    ...(provider.maxCalls !== undefined ? { maxCalls: provider.maxCalls } : {}),
  };
}

function sanitizeFileSegment(input: string): string {
  return (
    input
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 64) || "call"
  );
}

function makeRunId(now = new Date()): string {
  const iso = now.toISOString().replace(/[:.]/g, "-");
  const suffix = randomBytes(3).toString("hex");
  return `${iso}_${suffix}`;
}

function formatError(err: unknown): { name: string; message: string; stack?: string } {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      ...(err.stack ? { stack: err.stack } : {}),
    };
  }
  return { name: "Error", message: String(err) };
}

function safeAppendJsonl(filePath: string, record: unknown): void {
  try {
    appendFileSync(filePath, `${JSON.stringify(record)}\n`, "utf8");
  } catch {
    // Best-effort logging: never crash the pipeline due to log I/O.
  }
}

function safeWriteJson(filePath: string, data: unknown): void {
  try {
    writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  } catch {
    // Best-effort logging: never crash the pipeline due to log I/O.
  }
}

export class RunLogger {
  readonly runId: string;
  readonly runDir: string;
  readonly llmDir: string;
  private readonly runMetaPath: string;
  private readonly eventsPath: string;
  private readonly errorsPath: string;
  private readonly llmIndexPath: string;
  private readonly startedAt: string;
  private readonly startedMs: number;
  private readonly baseMeta: Record<string, unknown>;
  private llmCallCount = 0;
  private llmErrorCount = 0;
  private eventCount = 0;
  private errorCount = 0;
  private finished = false;

  constructor(options: RunLoggerOptions) {
    const now = new Date();
    this.startedAt = now.toISOString();
    this.startedMs = now.getTime();
    this.runId = makeRunId(now);
    const safeSlug = sanitizeFileSegment(options.slug);
    this.runDir = join(options.logsRoot, "projects", safeSlug, "runs", this.runId);
    this.llmDir = join(this.runDir, "llm");
    this.runMetaPath = join(this.runDir, "run.json");
    this.eventsPath = join(this.runDir, "events.jsonl");
    this.errorsPath = join(this.runDir, "errors.jsonl");
    this.llmIndexPath = join(this.llmDir, "index.jsonl");

    this.baseMeta = {
      runId: this.runId,
      slug: options.slug,
      source: options.source,
      startedAt: this.startedAt,
      provider: sanitizeProvider(options.provider),
      ...(options.translationProvider
        ? { translationProvider: sanitizeProvider(options.translationProvider) }
        : {}),
      ...(options.flags ? { flags: options.flags } : {}),
    };

    try {
      mkdirSync(this.llmDir, { recursive: true });
    } catch {
      // Best-effort directory creation.
    }

    safeWriteJson(this.runMetaPath, {
      ...this.baseMeta,
      status: "running",
    });
  }

  logEvent(event: PipelineEvent): void {
    if (event.type === "llm_stream") return;
    this.eventCount++;
    const timestamp = new Date().toISOString();

    if (event.type === "llm_metrics") {
      // Keep events.jsonl compact; full prompt/response live in llm/*.json.
      const { prompt: _prompt, response: _response, ...compact } = event;
      safeAppendJsonl(this.eventsPath, { timestamp, ...compact });
      return;
    }

    safeAppendJsonl(this.eventsPath, { timestamp, ...event });

    if (
      (event.type === "inner_gate" && !event.passed) ||
      (event.type === "diagnostic" && event.diagnostic.severity === "error") ||
      event.type === "stopped"
    ) {
      this.errorCount++;
      safeAppendJsonl(this.errorsPath, { timestamp, source: "event", event });
    }
  }

  logLlmCall(entry: LlmCallLogEntry): void {
    this.llmCallCount++;
    const seq = String(this.llmCallCount).padStart(4, "0");
    const label = sanitizeFileSegment(entry.schemaName ?? entry.session);
    const fileName = `${seq}_${label}.json`;
    const filePath = join(this.llmDir, fileName);

    safeWriteJson(filePath, {
      callIndex: this.llmCallCount,
      ...entry,
    });

    safeAppendJsonl(this.llmIndexPath, {
      callIndex: this.llmCallCount,
      timestamp: entry.timestamp,
      session: entry.session,
      schemaName: entry.schemaName ?? null,
      model: entry.model,
      baseUrl: entry.baseUrl,
      status: entry.status,
      finishReason: entry.finishReason ?? null,
      durationMs: entry.metrics ? Math.round(entry.metrics.durationMs) : null,
      promptTokens: entry.metrics?.promptTokens ?? null,
      completionTokens: entry.metrics?.completionTokens ?? null,
      tokensPerSec: entry.metrics ? Number(entry.metrics.tokensPerSec.toFixed(1)) : null,
      error: entry.error?.message ?? null,
      file: fileName,
    });

    if (entry.status === "error") {
      this.llmErrorCount++;
      this.errorCount++;
      safeAppendJsonl(this.errorsPath, {
        timestamp: entry.timestamp,
        source: "llm",
        callIndex: this.llmCallCount,
        session: entry.session,
        schemaName: entry.schemaName ?? null,
        model: entry.model,
        finishReason: entry.finishReason ?? null,
        error: entry.error,
        file: `llm/${fileName}`,
      });
    }
  }

  logError(stage: string, err: unknown): void {
    this.errorCount++;
    safeAppendJsonl(this.errorsPath, {
      timestamp: new Date().toISOString(),
      source: "pipeline",
      stage,
      error: formatError(err),
    });
  }

  finish(status: "completed" | "stopped" | "failed", summary: RunFinishSummary = {}): void {
    if (this.finished) return;
    this.finished = true;
    const finishedAt = new Date().toISOString();
    safeWriteJson(this.runMetaPath, {
      ...this.baseMeta,
      status,
      finishedAt,
      durationMs: Math.max(0, Date.now() - this.startedMs),
      counts: {
        events: this.eventCount,
        llmCalls: this.llmCallCount,
        llmErrors: this.llmErrorCount,
        errors: this.errorCount,
      },
      ...(summary.distDir ? { distDir: summary.distDir } : {}),
      ...(summary.reportPath ? { reportPath: summary.reportPath } : {}),
      ...(summary.storyletCount !== undefined ? { storyletCount: summary.storyletCount } : {}),
      ...(summary.diagnosticErrors !== undefined
        ? { diagnosticErrors: summary.diagnosticErrors }
        : {}),
      ...(summary.diagnosticWarnings !== undefined
        ? { diagnosticWarnings: summary.diagnosticWarnings }
        : {}),
      ...(summary.error !== undefined ? { error: formatError(summary.error) } : {}),
    });
  }
}

export function logStudioChatSession(options: ChatSessionLogOptions): string {
  const now = new Date();
  const safeSlug = sanitizeFileSegment(options.slug);
  const chatDir = join(options.logsRoot, "projects", safeSlug, "chat");
  const filePath = join(chatDir, `${makeRunId(now)}.json`);

  try {
    mkdirSync(chatDir, { recursive: true });
  } catch {
    // Best-effort directory creation.
  }

  safeWriteJson(filePath, {
    timestamp: now.toISOString(),
    slug: options.slug,
    durationMs: Math.round(options.durationMs),
    provider: sanitizeProvider(options.provider),
    messages: options.messages,
    ...(options.response !== undefined ? { response: options.response } : {}),
    ...(options.llmCalls ? { llmCalls: options.llmCalls } : {}),
    ...(options.error !== undefined ? { error: formatError(options.error) } : {}),
  });

  return filePath;
}
