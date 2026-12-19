import { validateLocalePair } from "@zerostory/harness";
import type { HarnessDiagnostic, LocaleChunk } from "@zerostory/schema";
import { z } from "zod";
import type { ChatMessage, LlmClient, LlmMetrics } from "./llm-client.ts";
import { buildStage5Messages } from "./prompts.ts";

export interface TranslateChunkOptions {
  llm: LlmClient;
  sourceEn: LocaleChunk;
  targetLocale: string;
  exemplars: ReadonlyArray<string>;
  chunkId: string;
  batchSize?: number;
  maxRetries?: number;
  enableProseTokens?: boolean;
  onMetrics?: (
    itemId: string,
    metrics: LlmMetrics,
    trace?: { prompt: ChatMessage[]; response: string },
  ) => void;
  onDiagnostic?: (diagnostic: HarnessDiagnostic) => void;
}

const TranslationBatchSchema = z.record(z.string(), z.string());

export async function translateLocaleChunk(options: TranslateChunkOptions): Promise<LocaleChunk> {
  const { llm, sourceEn, targetLocale, exemplars, chunkId } = options;
  const batchSize = options.batchSize ?? 25;
  const maxRetries = options.maxRetries ?? 3;

  const keys = Object.keys(sourceEn);
  const translated: LocaleChunk = {};

  for (let i = 0; i < keys.length; i += batchSize) {
    const batchKeys = keys.slice(i, i + batchSize);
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
      const res = await llm.completeStructured(
        `translate_${targetLocale}_${chunkId}_${i}`,
        TranslationBatchSchema,
        messages,
      );
      options.onMetrics?.(`${chunkId}:${targetLocale}:batch-${i}`, res.metrics, {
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
