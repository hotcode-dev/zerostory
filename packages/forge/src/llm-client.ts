import type { ProviderConfig } from "@zerostory/schema";
import { z } from "zod";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LlmMetrics {
  tokensPerSec: number;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
}

export interface LlmTextResponse {
  content: string;
  finishReason?: string | null;
  metrics: LlmMetrics;
}

export class LlmStructuredParseError extends Error {
  readonly kind: "json_parse" | "schema_validation";
  readonly raw: string;
  readonly prompt: ChatMessage[];
  readonly metrics: LlmMetrics;
  readonly finishReason: string | null;
  readonly truncated: boolean;

  constructor(
    message: string,
    details: {
      kind: "json_parse" | "schema_validation";
      raw: string;
      prompt: ChatMessage[];
      metrics: LlmMetrics;
      finishReason: string | null;
    },
  ) {
    super(message);
    this.name = "LlmStructuredParseError";
    this.kind = details.kind;
    this.raw = details.raw;
    this.prompt = details.prompt;
    this.metrics = details.metrics;
    this.finishReason = details.finishReason;
    this.truncated = details.finishReason === "length";
  }
}

export interface LlmStructuredResponse<T> {
  data: T;
  raw: string;
  prompt: ChatMessage[];
  metrics: LlmMetrics;
}

export class LlmCircuitBreakerError extends Error {
  constructor(maxCalls: number) {
    super(`LLM call limit (${maxCalls}) reached`);
    this.name = "LlmCircuitBreakerError";
  }
}

export interface LlmCallLogEntry {
  timestamp: string;
  session: string;
  schemaName?: string;
  model: string;
  baseUrl: string;
  structuredOutputMode: "json_schema" | "json_object";
  messages: ReadonlyArray<ChatMessage>;
  responseFormat?: Record<string, unknown>;
  status: "ok" | "error";
  rawResponse?: string;
  finishReason?: string | null;
  metrics?: LlmMetrics;
  error?: {
    name: string;
    message: string;
    kind?: "json_parse" | "schema_validation";
    truncated?: boolean;
  };
}

export interface LlmClientOptions {
  config: ProviderConfig;
  apiKey?: string;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  sessionLabel?: string;
  onCallLog?: (entry: LlmCallLogEntry) => void;
}

function enforceAdditionalPropertiesFalse(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null) return schema;
  if (Array.isArray(schema)) return schema.map(enforceAdditionalPropertiesFalse);
  const obj = { ...(schema as Record<string, unknown>) };
  if (obj.type === "object" && obj.additionalProperties === undefined) {
    obj.additionalProperties = false;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "object" && v !== null) {
      obj[k] = enforceAdditionalPropertiesFalse(v);
    }
  }
  return obj;
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    return fenceMatch[1].trim();
  }
  const openFenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*)$/i);
  if (openFenceMatch?.[1]) {
    return openFenceMatch[1].trim();
  }
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return trimmed.slice(firstBrace, lastBrace + 1).trim();
    }
  }
  return trimmed;
}

function escapeControlCharsInJsonStrings(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] as string;
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (inString) {
      if (ch === "\\") {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === "\n") {
        out += "\\n";
      } else if (ch === "\r") {
        out += "\\r";
      } else if (ch === "\t") {
        out += "\\t";
      } else if (ch.charCodeAt(0) < 0x20) {
        out += `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }
  return out;
}

export class LlmClient {
  private readonly config: ProviderConfig;
  private readonly apiKey?: string;
  private readonly signal?: AbortSignal;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly sessionLabel: string;
  private readonly onCallLog?: (entry: LlmCallLogEntry) => void;
  private callCount = 0;

  constructor(options: LlmClientOptions) {
    this.config = options.config;
    this.apiKey = options.apiKey;
    this.signal = options.signal;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.sessionLabel = options.sessionLabel ?? "default";
    this.onCallLog = options.onCallLog;
  }

  getCallCount(): number {
    return this.callCount;
  }

  private getHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  private getEndpoint(path: string): string {
    const base = this.config.baseUrl.replace(/\/+$/, "");
    return `${base}${path}`;
  }

  private async fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
    let lastErr: unknown;
    const delays = [500, 1500, 3000];
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      if (this.signal?.aborted) {
        throw new Error("Forge run aborted");
      }
      const timeoutSignal = AbortSignal.timeout(this.config.timeoutMs);
      const combinedSignal = this.signal
        ? AbortSignal.any([this.signal, timeoutSignal])
        : timeoutSignal;

      try {
        const res = await fetch(url, { ...init, signal: combinedSignal });
        if (res.ok) return res;
        if (res.status < 500 && res.status !== 429) {
          const text = await res.text().catch(() => "");
          const err = new Error(`LLM HTTP ${res.status}: ${text.slice(0, 300)}`);
          err.name = "LlmHttpClientError";
          throw err;
        }
        lastErr = new Error(`LLM HTTP ${res.status}`);
      } catch (err) {
        if (this.signal?.aborted || (err instanceof Error && err.name === "LlmHttpClientError")) {
          throw err;
        }
        lastErr = err;
      }

      const delay = delays[attempt];
      if (delay !== undefined) {
        await this.sleep(delay);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  async listModels(): Promise<string[]> {
    const res = await this.fetchWithRetry(this.getEndpoint("/models"), {
      method: "GET",
      headers: this.getHeaders(),
    });
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    return (body.data ?? [])
      .map((item) => item.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
  }

  async testConnection(): Promise<{ ok: boolean; models: string[]; tokensPerSec: number }> {
    const models = await this.listModels();
    const reply = await this.completeText([
      { role: "system", content: "Reply with OK." },
      { role: "user", content: "Ping" },
    ]);
    return { ok: reply.content.length > 0, models, tokensPerSec: reply.metrics.tokensPerSec };
  }

  private async executeChatCompletion(
    messages: ReadonlyArray<ChatMessage>,
    responseFormat?: Record<string, unknown>,
  ): Promise<LlmTextResponse> {
    if (this.config.maxCalls !== undefined && this.callCount >= this.config.maxCalls) {
      throw new LlmCircuitBreakerError(this.config.maxCalls);
    }
    this.callCount++;

    const payload: Record<string, unknown> = {
      model: this.config.model,
      messages,
      temperature: 0.7,
      ...(this.config.extraBody ?? {}),
    };
    if (responseFormat) {
      payload.response_format = responseFormat;
    }

    const start = performance.now();
    const res = await this.fetchWithRetry(this.getEndpoint("/chat/completions"), {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
    });
    const durationMs = Math.max(1, performance.now() - start);

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string | null }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };

    const content = json.choices?.[0]?.message?.content ?? "";
    const finishReason = json.choices?.[0]?.finish_reason ?? null;
    const promptTokens = json.usage?.prompt_tokens ?? 0;
    const completionTokens =
      json.usage?.completion_tokens ?? Math.max(1, Math.ceil(content.length / 4));
    const tokensPerSec = completionTokens / (durationMs / 1000);

    return {
      content,
      finishReason,
      metrics: {
        tokensPerSec,
        promptTokens,
        completionTokens,
        durationMs,
      },
    };
  }

  private emitCallLog(
    entry: Omit<
      LlmCallLogEntry,
      "timestamp" | "session" | "model" | "baseUrl" | "structuredOutputMode"
    >,
  ): void {
    this.onCallLog?.({
      timestamp: new Date().toISOString(),
      session: this.sessionLabel,
      model: this.config.model,
      baseUrl: this.config.baseUrl,
      structuredOutputMode: this.config.structuredOutputMode,
      ...entry,
    });
  }

  async completeText(
    messages: ReadonlyArray<ChatMessage>,
    responseFormat?: Record<string, unknown>,
  ): Promise<LlmTextResponse> {
    try {
      const res = await this.executeChatCompletion(messages, responseFormat);
      this.emitCallLog({
        messages,
        responseFormat,
        status: "ok",
        rawResponse: res.content,
        finishReason: res.finishReason ?? null,
        metrics: res.metrics,
      });
      return res;
    } catch (err) {
      this.emitCallLog({
        messages,
        responseFormat,
        status: "error",
        error: {
          name: err instanceof Error ? err.name : "Error",
          message: err instanceof Error ? err.message : String(err),
        },
      });
      throw err;
    }
  }

  async completeStructured<T>(
    schemaName: string,
    schema: z.ZodType<T>,
    messages: ReadonlyArray<ChatMessage>,
  ): Promise<LlmStructuredResponse<T>> {
    const rawJsonSchema = enforceAdditionalPropertiesFalse(z.toJSONSchema(schema)) as Record<
      string,
      unknown
    >;

    let finalMessages: ChatMessage[] = [...messages];
    let responseFormat: Record<string, unknown>;

    if (this.config.structuredOutputMode === "json_schema") {
      responseFormat = {
        type: "json_schema",
        json_schema: {
          name: schemaName,
          strict: true,
          schema: rawJsonSchema,
        },
      };
    } else {
      responseFormat = { type: "json_object" };
      const last = finalMessages[finalMessages.length - 1];
      const schemaHint = `\n\nRespond with a valid JSON object matching this JSON Schema:\n${JSON.stringify(rawJsonSchema)}`;
      if (last && last.role === "user") {
        finalMessages = [
          ...finalMessages.slice(0, -1),
          { role: "user", content: last.content + schemaHint },
        ];
      } else {
        finalMessages.push({ role: "user", content: schemaHint });
      }
    }

    let res: LlmTextResponse;
    try {
      res = await this.executeChatCompletion(finalMessages, responseFormat);
    } catch (err) {
      this.emitCallLog({
        schemaName,
        messages: finalMessages,
        responseFormat,
        status: "error",
        error: {
          name: err instanceof Error ? err.name : "Error",
          message: err instanceof Error ? err.message : String(err),
        },
      });
      throw err;
    }

    const jsonText = extractJsonText(res.content);
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(jsonText);
    } catch (firstErr) {
      try {
        parsedJson = JSON.parse(escapeControlCharsInJsonStrings(jsonText));
      } catch {
        const baseMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
        const detail =
          res.finishReason === "length"
            ? `LLM output truncated (finish_reason=length) before JSON completed: ${baseMsg}`
            : baseMsg;
        const parseErr = new LlmStructuredParseError(detail, {
          kind: "json_parse",
          raw: res.content,
          prompt: finalMessages,
          metrics: res.metrics,
          finishReason: res.finishReason ?? null,
        });
        this.emitCallLog({
          schemaName,
          messages: finalMessages,
          responseFormat,
          status: "error",
          rawResponse: res.content,
          finishReason: res.finishReason ?? null,
          metrics: res.metrics,
          error: {
            name: parseErr.name,
            message: parseErr.message,
            kind: parseErr.kind,
            truncated: parseErr.truncated,
          },
        });
        throw parseErr;
      }
    }

    let data: T;
    try {
      data = schema.parse(parsedJson);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const parseErr = new LlmStructuredParseError(msg, {
        kind: "schema_validation",
        raw: res.content,
        prompt: finalMessages,
        metrics: res.metrics,
        finishReason: res.finishReason ?? null,
      });
      this.emitCallLog({
        schemaName,
        messages: finalMessages,
        responseFormat,
        status: "error",
        rawResponse: res.content,
        finishReason: res.finishReason ?? null,
        metrics: res.metrics,
        error: {
          name: parseErr.name,
          message: parseErr.message,
          kind: parseErr.kind,
          truncated: parseErr.truncated,
        },
      });
      throw parseErr;
    }

    this.emitCallLog({
      schemaName,
      messages: finalMessages,
      responseFormat,
      status: "ok",
      rawResponse: res.content,
      finishReason: res.finishReason ?? null,
      metrics: res.metrics,
    });
    return { data, raw: res.content, prompt: finalMessages, metrics: res.metrics };
  }
}
