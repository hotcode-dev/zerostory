import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  type ProviderConfig,
  ProviderConfigSchema,
  type StudioSettings,
  StudioSettingsSchema,
  WorldRecipeSchema,
} from "@zerostory/schema";
import { readZerostoryEnv } from "./env-store.ts";
import { runForgePipeline } from "./pipeline.ts";

function loadSavedProviderSettings(cwd: string): Partial<StudioSettings> {
  const settingsPath = resolve(cwd, ".zerostory/settings.json");
  if (!existsSync(settingsPath)) return {};
  try {
    const raw = JSON.parse(readFileSync(settingsPath, "utf8")) as unknown;
    const parsed = StudioSettingsSchema.partial().safeParse(raw);
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let recipePath = "";
  let cleanCache = false;
  let skipPlaywright = false;
  let skipTranslation = false;
  let cliBaseUrl: string | undefined;
  let cliModel: string | undefined;
  let cliTranslationBaseUrl: string | undefined;
  let cliTranslationModel: string | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--world" && args[i + 1]) {
      recipePath = resolve(args[++i] as string);
    } else if (arg === "--clean-cache") {
      cleanCache = true;
    } else if (arg === "--skip-playwright") {
      skipPlaywright = true;
    } else if (arg === "--skip-translation") {
      skipTranslation = true;
    } else if (arg === "--base-url" && args[i + 1]) {
      cliBaseUrl = args[++i];
    } else if (arg === "--model" && args[i + 1]) {
      cliModel = args[++i];
    } else if (arg === "--translation-base-url" && args[i + 1]) {
      cliTranslationBaseUrl = args[++i];
    } else if (arg === "--translation-model" && args[i + 1]) {
      cliTranslationModel = args[++i];
    }
  }

  if (!recipePath || !existsSync(recipePath)) {
    console.error(
      "Usage: bun run forge --world <recipe.json> [--clean-cache] [--skip-playwright] [--skip-translation] [--base-url <url>] [--model <model>] [--translation-base-url <url>] [--translation-model <model>]",
    );
    process.exit(1);
  }

  const recipe = WorldRecipeSchema.parse(JSON.parse(readFileSync(recipePath, "utf8")));
  const saved = loadSavedProviderSettings(process.cwd());
  const savedEnv = readZerostoryEnv(process.cwd());

  // Precedence: CLI flags > env vars > .zerostory/settings.json > defaults
  const provider = ProviderConfigSchema.parse({
    baseUrl:
      cliBaseUrl ?? process.env.ZEROSTORY_BASE_URL ?? saved.baseUrl ?? "http://127.0.0.1:8000/v1",
    model: cliModel ?? process.env.ZEROSTORY_MODEL ?? saved.model ?? "qwen4-35B-A3B",
    structuredOutputMode: saved.structuredOutputMode ?? "json_schema",
    extraBody: saved.extraBody,
    timeoutMs: saved.timeoutMs ?? 120_000,
    maxCalls: saved.maxCalls,
  });

  const resolvedTranslationBaseUrl =
    cliTranslationBaseUrl ??
    process.env.ZEROSTORY_TRANSLATION_BASE_URL ??
    saved.translationProvider?.baseUrl;
  const resolvedTranslationModel =
    cliTranslationModel ??
    process.env.ZEROSTORY_TRANSLATION_MODEL ??
    saved.translationProvider?.model;

  let translationProvider: ProviderConfig | undefined;
  if (resolvedTranslationBaseUrl || resolvedTranslationModel) {
    translationProvider = ProviderConfigSchema.parse({
      baseUrl: resolvedTranslationBaseUrl ?? provider.baseUrl,
      model: resolvedTranslationModel ?? provider.model,
      structuredOutputMode:
        saved.translationProvider?.structuredOutputMode ?? provider.structuredOutputMode,
      extraBody: saved.translationProvider?.extraBody,
      timeoutMs: saved.translationProvider?.timeoutMs ?? provider.timeoutMs,
      maxCalls: saved.translationProvider?.maxCalls,
    });
  }

  const worldDir = dirname(recipePath);
  const result = await runForgePipeline({
    recipe,
    provider,
    apiKey: process.env.OPENAI_API_KEY || savedEnv.OPENAI_API_KEY || undefined,
    translationProvider,
    translationApiKey:
      process.env.ZEROSTORY_TRANSLATION_API_KEY ||
      savedEnv.ZEROSTORY_TRANSLATION_API_KEY ||
      undefined,
    skipTranslation,
    worldDir,
    logsRoot: resolve(process.cwd(), ".zerostory/logs"),
    logSource: "cli",
    cleanCache,
    skipPlaywright,
    onEvent: (ev) => {
      if (ev.type === "stage_start") console.log(`[forge] starting ${ev.stage}`);
      else if (ev.type === "stage_done")
        console.log(`[forge] finished ${ev.stage} in ${(ev.durationMs / 1000).toFixed(1)}s`);
      else if (ev.type === "llm_metrics")
        console.log(
          `[forge] ${ev.stage} ${ev.itemId} (${ev.completionTokens} tok @ ${ev.tokensPerSec.toFixed(1)} tok/s)`,
        );
      else if (ev.type === "inner_gate" && !ev.passed)
        console.log(`[forge] retry ${ev.itemId} attempt=${ev.attempt}: ${ev.reason ?? "gate"}`);
      else if (ev.type === "monte_carlo")
        console.log(
          `[forge] MC round ${ev.round}: winRate=${(ev.winRate * 100).toFixed(1)}%, unreachable=${ev.unreachableEndings.length}, maxShare=${(ev.maxEndingShare * 100).toFixed(1)}%`,
        );
      else if (ev.type === "complete")
        console.log(`[forge] complete -> ${ev.distDir} (report: ${ev.reportPath})`);
    },
  });

  const errors = result.diagnostics.filter((d) => d.severity === "error");
  if (errors.length > 0) {
    console.error(`[forge] completed with ${errors.length} error(s)`);
    process.exit(1);
  }
}

if (import.meta.main) {
  void main();
}
