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

export interface LlmStreamProgress {
  delta: string;
  reasoningDelta?: string;
  content: string;
  reasoning: string;
  completionTokens: number;
  tokensPerSec: number;
  elapsedMs: number;
}

export interface LlmCompletionOptions {
  onDelta?: (progress: LlmStreamProgress) => void;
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

function sanitizeJsonSchema(schema: unknown): unknown {
  if (typeof schema !== "object" || schema === null) return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeJsonSchema);
  // Zod v4 emits `propertyNames: { type: "string" }` for z.record(), which
  // OpenAI-compatible strict json_schema backends reject as unsupported.
  const { propertyNames: _propertyNames, ...obj } = schema as Record<string, unknown>;
  if (obj.type === "object" && obj.additionalProperties === undefined) {
    obj.additionalProperties = false;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "object" && v !== null) {
      obj[k] = sanitizeJsonSchema(v);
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
        if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) {
          throw new Error(`LLM request timed out after ${this.config.timeoutMs}ms`);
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
    options?: LlmCompletionOptions,
  ): Promise<LlmTextResponse> {
    if (this.config.maxCalls !== undefined && this.callCount >= this.config.maxCalls) {
      throw new LlmCircuitBreakerError(this.config.maxCalls);
    }
    this.callCount++;

    const wantStream = Boolean(options?.onDelta);
    const extra = this.config.extraBody ?? {};
    const payload: Record<string, unknown> = {
      model: this.config.model,
      messages,
      temperature: 0.7,
      ...extra,
      ...(wantStream ? { stream: true } : {}),
    };
    if (responseFormat) {
      payload.response_format = responseFormat;
    }
    if (
      this.config.maxContextTokens &&
      payload.max_tokens === undefined &&
      payload.max_completion_tokens === undefined
    ) {
      const promptChars =
        messages.reduce((sum, m) => sum + m.content.length, 0) +
        (responseFormat ? JSON.stringify(responseFormat).length : 0);
      const estimatedInputTokens = Math.ceil(promptChars / 3) + 256;
      const availableOutput = this.config.maxContextTokens - estimatedInputTokens;
      if (availableOutput >= 512) {
        payload.max_tokens = Math.floor(availableOutput * 0.9);
      }
    }

    const start = performance.now();
    const res = await this.fetchWithRetry(this.getEndpoint("/chat/completions"), {
      method: "POST",
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
    });

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (wantStream && res.body && contentType.includes("text/event-stream")) {
      return this.readChatCompletionStream(res.body, start, options?.onDelta);
    }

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

    if (options?.onDelta && content.length > 0) {
      options.onDelta({
        delta: content,
        content,
        reasoning: "",
        completionTokens,
        tokensPerSec,
        elapsedMs: durationMs,
      });
    }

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

  private async readChatCompletionStream(
    body: ReadableStream<Uint8Array>,
    start: number,
    onDelta?: (progress: LlmStreamProgress) => void,
  ): Promise<LlmTextResponse> {
    const reader = body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let content = "";
    let reasoning = "";
    let finishReason: string | null = null;
    let promptTokens = 0;
    let usageCompletionTokens = 0;
    let chunkTokenCount = 0;
    let firstTokenAt: number | null = null;

    const processLine = (rawLine: string): boolean => {
      const line = rawLine.trim();
      if (!line || line.startsWith(":")) return false;
      if (!line.startsWith("data:")) return false;
      const dataStr = line.slice(5).trim();
      if (!dataStr) return false;
      if (dataStr === "[DONE]") return true;

      let parsed: {
        choices?: Array<{
          delta?: {
            content?: string | null;
            reasoning_content?: string | null;
            reasoning?: string | null;
          };
          finish_reason?: string | null;
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        return false;
      }

      if (parsed.usage) {
        if (typeof parsed.usage.prompt_tokens === "number") {
          promptTokens = parsed.usage.prompt_tokens;
        }
        if (typeof parsed.usage.completion_tokens === "number") {
          usageCompletionTokens = parsed.usage.completion_tokens;
        }
      }

      const choice = parsed.choices?.[0];
      if (choice?.finish_reason) {
        finishReason = choice.finish_reason;
      }

      const deltaContent = typeof choice?.delta?.content === "string" ? choice.delta.content : "";
      const deltaReasoning =
        typeof choice?.delta?.reasoning_content === "string"
          ? choice.delta.reasoning_content
          : typeof choice?.delta?.reasoning === "string"
            ? choice.delta.reasoning
            : "";

      if (deltaContent || deltaReasoning) {
        if (firstTokenAt === null) {
          firstTokenAt = performance.now();
        }
        chunkTokenCount++;
        content += deltaContent;
        reasoning += deltaReasoning;
        const now = performance.now();
        const elapsedMs = Math.max(1, now - start);
        const genMs = Math.max(50, now - firstTokenAt);
        const estTokens =
          usageCompletionTokens > 0
            ? usageCompletionTokens
            : Math.max(chunkTokenCount, Math.ceil((content.length + reasoning.length) / 4));
        const tokensPerSec = estTokens / (genMs / 1000);
        onDelta?.({
          delta: deltaContent,
          ...(deltaReasoning ? { reasoningDelta: deltaReasoning } : {}),
          content,
          reasoning,
          completionTokens: estTokens,
          tokensPerSec,
          elapsedMs,
        });
      }
      return false;
    };

    try {
      let done = false;
      while (!done) {
        if (this.signal?.aborted) {
          throw new Error("Request aborted");
        }
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let newlineIdx = buffer.indexOf("\n");
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx);
          buffer = buffer.slice(newlineIdx + 1);
          if (processLine(line)) {
            done = true;
            break;
          }
          newlineIdx = buffer.indexOf("\n");
        }
      }
      const tail = buffer + decoder.decode();
      if (tail.trim().length > 0) {
        for (const line of tail.split("\n")) {
          if (processLine(line)) break;
        }
      }
    } finally {
      reader.releaseLock();
    }

    const durationMs = Math.max(1, performance.now() - start);
    const completionTokens =
      usageCompletionTokens > 0
        ? usageCompletionTokens
        : Math.max(1, chunkTokenCount, Math.ceil((content.length + reasoning.length) / 4));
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
    options?: LlmCompletionOptions,
  ): Promise<LlmTextResponse> {
    try {
      const res = await this.executeChatCompletion(messages, responseFormat, options);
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
    options?: LlmCompletionOptions,
  ): Promise<LlmStructuredResponse<T>> {
    const rawJsonSchema = sanitizeJsonSchema(z.toJSONSchema(schema)) as Record<string, unknown>;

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
      res = await this.executeChatCompletion(finalMessages, responseFormat, options);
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
