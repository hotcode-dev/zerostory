import { validateLocalePair } from "@zerostory/harness";
import type { HarnessDiagnostic, LocaleChunk } from "@zerostory/schema";
import { z } from "zod";
import {
  type ChatMessage,
  type LlmClient,
  type LlmMetrics,
  type LlmStreamProgress,
  LlmStructuredParseError,
  type LlmStructuredResponse,
} from "./llm-client.ts";
import { buildStage5Messages } from "./prompts.ts";

export interface TranslateChunkOptions {
  llm: LlmClient;
  sourceEn: LocaleChunk;
  targetLocale: string;
  exemplars: ReadonlyArray<string>;
  chunkId: string;
  batchSize?: number;
  maxContextTokens?: number;
  maxRetries?: number;
  enableProseTokens?: boolean;
  onMetrics?: (
    itemId: string,
    metrics: LlmMetrics,
    trace?: { prompt: ChatMessage[]; response: string },
  ) => void;
  onStreamProgress?: (itemId: string, progress: LlmStreamProgress) => void;
  onDiagnostic?: (diagnostic: HarnessDiagnostic) => void;
}

const TranslationBatchSchema = z.record(z.string(), z.string());

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3);
}

function buildTranslationBatches(
  sourceEn: LocaleChunk,
  targetLocale: string,
  exemplars: ReadonlyArray<string>,
  enableProseTokens: boolean,
  batchSize?: number,
  maxContextTokens?: number,
): Array<{ id: string; keys: string[] }> {
  const keys = Object.keys(sourceEn);
  if (keys.length === 0) return [];

  if (batchSize !== undefined || !maxContextTokens) {
    const fixed = batchSize ?? 25;
    const batches: Array<{ id: string; keys: string[] }> = [];
    for (let i = 0; i < keys.length; i += fixed) {
      batches.push({ id: String(i), keys: keys.slice(i, i + fixed) });
    }
    return batches;
  }

  // Reserve 25% safety headroom and account for non-Latin output (~2.5x input tokens)
  const basePromptTokens = estimateTokens(
    JSON.stringify(buildStage5Messages({}, targetLocale, exemplars, undefined, enableProseTokens)),
  );
  const usableBudget = Math.max(512, Math.floor(maxContextTokens * 0.75) - basePromptTokens);

  const batches: Array<{ id: string; keys: string[] }> = [];
  let current: string[] = [];
  let currentTokens = 0;
  let startIdx = 0;

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i] as string;
    const val = sourceEn[key] ?? "";
    const inputTokens = estimateTokens(JSON.stringify({ [key]: val }));
    const totalKeyTokens = inputTokens + Math.ceil(inputTokens * 2.5);

    if (current.length > 0 && currentTokens + totalKeyTokens > usableBudget) {
      batches.push({ id: String(startIdx), keys: current });
      current = [key];
      currentTokens = totalKeyTokens;
      startIdx = i;
    } else {
      current.push(key);
      currentTokens += totalKeyTokens;
    }
  }
  if (current.length > 0) {
    batches.push({ id: String(startIdx), keys: current });
  }
  return batches;
}

export async function translateLocaleChunk(options: TranslateChunkOptions): Promise<LocaleChunk> {
  const { llm, sourceEn, targetLocale, exemplars, chunkId } = options;
  const maxRetries = options.maxRetries ?? 3;

  const translated: LocaleChunk = {};
  const queue = buildTranslationBatches(
    sourceEn,
    targetLocale,
    exemplars,
    Boolean(options.enableProseTokens),
    options.batchSize,
    options.maxContextTokens,
  );

  while (queue.length > 0) {
    const batch = queue.shift() as { id: string; keys: string[] };
    const batchKeys = batch.keys;
    const sourceBatch: Record<string, string> = {};
    for (const key of batchKeys) {
      const val = sourceEn[key];
      if (val !== undefined) sourceBatch[key] = val;
    }

    let pendingBatch = { ...sourceBatch };
    let feedback: string | undefined;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      const messages = buildStage5Messages(
        pendingBatch,
        targetLocale,
        exemplars,
        feedback,
        Boolean(options.enableProseTokens),
      );

      const batchItemId = `${chunkId}:${targetLocale}:batch-${batch.id}`;
      let res: LlmStructuredResponse<Record<string, string>>;
      try {
        res = await llm.completeStructured(
          `translate_${targetLocale}_${chunkId}_${batch.id}`,
          TranslationBatchSchema,
          messages,
          options.onStreamProgress
            ? { onDelta: (progress) => options.onStreamProgress?.(batchItemId, progress) }
            : undefined,
        );
      } catch (err) {
        if (!(err instanceof LlmStructuredParseError)) {
          throw err;
        }
        options.onMetrics?.(`${chunkId}:${targetLocale}:batch-${batch.id}`, err.metrics, {
          prompt: err.prompt,
          response: err.raw,
        });

        const pendingKeys = Object.keys(pendingBatch);
        if (err.kind === "json_parse" && pendingKeys.length > 1) {
          const mid = Math.ceil(pendingKeys.length / 2);
          queue.unshift(
            { id: `${batch.id}a`, keys: pendingKeys.slice(0, mid) },
            { id: `${batch.id}b`, keys: pendingKeys.slice(mid) },
          );
          break;
        }

        if (attempt === maxRetries) {
          throw new Error(
            `Translation failed for ${chunkId} (${targetLocale}) after ${maxRetries} retries: ${err.message}`,
          );
        }

        feedback = `Previous output was invalid JSON or did not match the expected key-value map (${err.message}). Return ONLY a valid JSON object with properly escaped strings.`;
        continue;
      }

      options.onMetrics?.(`${chunkId}:${targetLocale}:batch-${batch.id}`, res.metrics, {
        prompt: res.prompt,
        response: res.raw,
      });

      for (const key of Object.keys(pendingBatch)) {
        const val = res.data[key];
        if (val !== undefined) {
          translated[key] = val;
        }
      }

      // Validate the current batch slice against i18n-qa
      const currentSlice: LocaleChunk = {};
      for (const key of batchKeys) {
        if (translated[key] !== undefined) {
          currentSlice[key] = translated[key] as string;
        }
      }

      const qa = validateLocalePair(
        sourceBatch,
        currentSlice,
        targetLocale,
        chunkId,
        Boolean(options.enableProseTokens),
      );
      if (qa.passed) {
        pendingBatch = {};
        break;
      }

      if (attempt === maxRetries) {
        const onlyLatinLeaks =
          qa.diagnostics.length > 0 && qa.diagnostics.every((d) => d.code === "I18N_LATIN_LEAK");
        if (onlyLatinLeaks) {
          for (const diag of qa.diagnostics) {
            options.onDiagnostic?.({
              ...diag,
              severity: "warning",
              message: `${diag.message} (downgraded to warning after ${maxRetries} retries)`,
            });
          }
          pendingBatch = {};
          break;
        }
        throw new Error(
          `i18n QA failed for ${chunkId} (${targetLocale}) after ${maxRetries} retries: ${qa.diagnostics.map((d) => d.message).join("; ")}`,
        );
      }

      // Retry only failed keys
      const nextPending: Record<string, string> = {};
      for (const failedKey of qa.failedKeys) {
        const src = sourceBatch[failedKey];
        if (src !== undefined) nextPending[failedKey] = src;
      }
      pendingBatch = Object.keys(nextPending).length > 0 ? nextPending : { ...sourceBatch };
      feedback = qa.diagnostics.map((d) => d.message).join("; ");
    }
  }

  return translated;
}
