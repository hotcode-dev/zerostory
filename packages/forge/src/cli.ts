import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  type ProviderConfig,
  ProviderConfigSchema,
  type StudioSettings,
  StudioSettingsSchema,
  WorldRecipeSchema,
} from "@zerostory/schema";
import { CheckpointStore } from "./checkpoint-store.ts";
import { readZerostoryEnv } from "./env-store.ts";
import { planImpact } from "./impact-planner.ts";
import {
  type ForgeStage,
  type StageRunFilter,
  isForgeStage,
  runForgePipeline,
} from "./pipeline.ts";
import {
  isEditableStage,
  listStageArtifacts,
  readStageArtifact,
  writeStageArtifact,
} from "./stage-artifacts.ts";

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
  let preserveCheckpoints = false;
  let stageRunFilter: StageRunFilter | undefined;
  let skipPlaywright = false;
  let skipTranslation = false;
  let stages: ForgeStage[] | undefined;
  let listStagesFlag = false;
  let planFlag = false;
  let jsonOutput = false;
  let strictFlag = false;
  let getStageArg: string | undefined;
  let setStageArg: string | undefined;
  let itemArg: string | undefined;
  let inputArg: string | undefined;
  let cliBaseUrl: string | undefined;
  let cliModel: string | undefined;
  let cliMaxContext: number | undefined;
  let cliTranslationBaseUrl: string | undefined;
  let cliTranslationModel: string | undefined;
  let cliTranslationMaxContext: number | undefined;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--world" && args[i + 1]) {
      recipePath = resolve(args[++i] as string);
    } else if (arg === "--clean-cache") {
      cleanCache = true;
    } else if (arg === "--preserve-checkpoints") {
      preserveCheckpoints = true;
    } else if (arg === "--incremental") {
      stageRunFilter = { missing: true, error: true, changed: true };
    } else if (arg === "--only" && args[i + 1]) {
      const parts = (args[++i] as string)
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const next: StageRunFilter = {};
      for (const p of parts) {
        if (p === "missing" || p === "unfinished") next.missing = true;
        else if (p === "error" || p === "errors") next.error = true;
        else if (p === "changed") next.changed = true;
        else if (p === "all") next.all = true;
        else {
          console.error(
            `Invalid --only value "${p}". Expected comma-separated: missing, error, changed, all`,
          );
          process.exit(1);
        }
      }
      stageRunFilter = next;
    } else if (arg === "--skip-playwright") {
      skipPlaywright = true;
    } else if (arg === "--skip-translation") {
      skipTranslation = true;
    } else if ((arg === "--stages" || arg === "--stage") && args[i + 1]) {
      const rawStages = (args[++i] as string)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const parsed: ForgeStage[] = [];
      for (const s of rawStages) {
        if (!isForgeStage(s)) {
          console.error(
            `Invalid stage "${s}". Expected one of: stage1, stage2, stage3, stage4, stage5, stage6`,
          );
          process.exit(1);
        }
        parsed.push(s);
      }
      stages = parsed;
    } else if (arg === "--list-stages") {
      listStagesFlag = true;
    } else if (arg === "--plan" || arg === "--dry-run") {
      planFlag = true;
    } else if (arg === "--json") {
      jsonOutput = true;
    } else if (arg === "--strict") {
      strictFlag = true;
    } else if (arg === "--get-stage" && args[i + 1]) {
      getStageArg = args[++i];
    } else if (arg === "--set-stage" && args[i + 1]) {
      setStageArg = args[++i];
    } else if (arg === "--item" && args[i + 1]) {
      itemArg = args[++i];
    } else if (arg === "--input" && args[i + 1]) {
      inputArg = resolve(args[++i] as string);
    } else if (arg === "--base-url" && args[i + 1]) {
      cliBaseUrl = args[++i];
    } else if (arg === "--model" && args[i + 1]) {
      cliModel = args[++i];
    } else if (arg === "--max-context" && args[i + 1]) {
      cliMaxContext = Number(args[++i]);
    } else if (arg === "--translation-base-url" && args[i + 1]) {
      cliTranslationBaseUrl = args[++i];
    } else if (arg === "--translation-model" && args[i + 1]) {
      cliTranslationModel = args[++i];
    } else if (arg === "--translation-max-context" && args[i + 1]) {
      cliTranslationMaxContext = Number(args[++i]);
    }
  }

  if (!recipePath || !existsSync(recipePath)) {
    console.error(
      "Usage: bun run forge --world <recipe.json> [--stages stage1,stage3,...] [--only missing,error,changed|all] [--incremental] [--preserve-checkpoints] [--clean-cache] [--skip-playwright] [--skip-translation] [--list-stages] [--get-stage <stage> [--item <id>]] [--set-stage <stage> --input <file.json> [--item <id>]] [--base-url <url>] [--model <model>] [--translation-base-url <url>] [--translation-model <model>]",
    );
    process.exit(1);
  }

  const recipe = WorldRecipeSchema.parse(JSON.parse(readFileSync(recipePath, "utf8")));

  if (listStagesFlag) {
    console.log(JSON.stringify(listStageArtifacts(recipe.slug), null, 2));
    return;
  }

  if (planFlag) {
    const store = new CheckpointStore(recipe.slug);
    const plan = planImpact(recipe, store.readSnapshot());
    if (jsonOutput) {
      console.log(JSON.stringify(plan, null, 2));
    } else {
      console.log(`[forge] Impact Plan for "${recipe.slug}"`);
      console.log(
        `  Stage 1: ${plan.stages.stage1.action} (est. ${plan.stages.stage1.estimatedLlmCalls} LLM calls)`,
      );
      console.log(
        `  Stage 2: generate=${plan.stages.stage2.toGenerate.length}, regenerate=${plan.stages.stage2.toRegenerate.length}, preserved=${plan.stages.stage2.preserved.length}, archived=${plan.stages.stage2.archived.length}`,
      );
      console.log(
        `  Stage 3: generate=${plan.stages.stage3.toGenerate.length}, regenerate=${plan.stages.stage3.toRegenerate.length}, preserved=${plan.stages.stage3.preserved.length}`,
      );
      for (const [loc, info] of Object.entries(plan.stages.stage5.perLocale)) {
        console.log(
          `  Stage 5 (${loc}): translate=${info.keysToTranslate.length} keys, preserved=${info.preservedCount}`,
        );
      }
      console.log(`  Total estimated LLM calls: ${plan.totalEstimatedLlmCalls}`);
      if (plan.hardErrors.length > 0) {
        console.log(`  Hard errors (${plan.hardErrors.length}):`);
        for (const err of plan.hardErrors) {
          console.log(`    - [${err.code}] ${err.message}`);
        }
      }
      if (plan.softWarnings.length > 0) {
        console.log(`  Soft warnings (${plan.softWarnings.length}):`);
        for (const warn of plan.softWarnings) {
          console.log(`    - [${warn.code}] ${warn.message}`);
        }
      }
    }
    if (strictFlag && plan.hardErrors.length > 0) {
      process.exit(1);
    }
    return;
  }

  if (getStageArg) {
    if (!isEditableStage(getStageArg)) {
      console.error(
        `Invalid editable stage "${getStageArg}". Use stage1, stage2, stage3, or stage5.`,
      );
      process.exit(1);
    }
    const found = readStageArtifact(recipe.slug, getStageArg, itemArg);
    if (!found) {
      console.error(
        `No cached artifact found for ${getStageArg}${itemArg ? ` (${itemArg})` : ""}.`,
      );
      process.exit(1);
    }
    console.log(JSON.stringify(found.data, null, 2));
    return;
  }

  if (setStageArg) {
    if (!isEditableStage(setStageArg)) {
      console.error(
        `Invalid editable stage "${setStageArg}". Use stage1, stage2, stage3, or stage5.`,
      );
      process.exit(1);
    }
    if (!inputArg || !existsSync(inputArg)) {
      console.error("--set-stage requires --input <file.json>");
      process.exit(1);
    }
    const payload = JSON.parse(readFileSync(inputArg, "utf8")) as unknown;
    writeStageArtifact(recipe.slug, setStageArg, payload, itemArg);
    console.log(`[forge] saved override for ${setStageArg}${itemArg ? ` (${itemArg})` : ""}`);
    return;
  }
  const saved = loadSavedProviderSettings(process.cwd());
  const savedEnv = readZerostoryEnv(process.cwd());

  const resolvedMaxContext =
    cliMaxContext ??
    (process.env.ZEROSTORY_MAX_CONTEXT_TOKENS
      ? Number(process.env.ZEROSTORY_MAX_CONTEXT_TOKENS)
      : undefined) ??
    saved.maxContextTokens;

  // Precedence: CLI flags > env vars > .zerostory/settings.json > defaults
  const provider = ProviderConfigSchema.parse({
    baseUrl:
      cliBaseUrl ?? process.env.ZEROSTORY_BASE_URL ?? saved.baseUrl ?? "http://127.0.0.1:8000/v1",
    model: cliModel ?? process.env.ZEROSTORY_MODEL ?? saved.model ?? "qwen4-35B-A3B",
    structuredOutputMode: saved.structuredOutputMode ?? "json_schema",
    extraBody: saved.extraBody,
    timeoutMs: saved.timeoutMs ?? 120_000,
    maxCalls: saved.maxCalls,
    maxContextTokens: resolvedMaxContext,
  });

  const resolvedTranslationBaseUrl =
    cliTranslationBaseUrl ??
    process.env.ZEROSTORY_TRANSLATION_BASE_URL ??
    saved.translationProvider?.baseUrl;
  const resolvedTranslationModel =
    cliTranslationModel ??
    process.env.ZEROSTORY_TRANSLATION_MODEL ??
    saved.translationProvider?.model;
  const resolvedTranslationMaxContext =
    cliTranslationMaxContext ??
    (process.env.ZEROSTORY_TRANSLATION_MAX_CONTEXT_TOKENS
      ? Number(process.env.ZEROSTORY_TRANSLATION_MAX_CONTEXT_TOKENS)
      : undefined) ??
    saved.translationProvider?.maxContextTokens ??
    provider.maxContextTokens;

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
      maxContextTokens: resolvedTranslationMaxContext,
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
    preserveCheckpoints,
    stages,
    stageRunFilter,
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
