import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadWorldSource } from "@zerostory/compiler";
import { buildSimulationReport, runSimulation, validateWorldStatic } from "@zerostory/harness";
import { type BotStrategy, BotStrategySchema } from "@zerostory/schema";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagInt,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export const MAX_SIMULATE_RUNS = 10_000;

export async function runSimulate(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const worldDir = resolveWorldDir(positionals[0]);
  const runs = getFlagInt(flags, "runs", 5000);
  const seed = getFlagInt(flags, "seed", 1);
  const strategyRaw = getFlagString(flags, "strategy");
  const writeReport = getFlagBool(flags, "report");
  const includeTraces = getFlagBool(flags, "include-traces");
  const maxTraces = Math.max(0, getFlagInt(flags, "max-traces", 3));
  const limit = getFlagInt(flags, "limit", 50);
  const all = getFlagBool(flags, "all");

  let strategies: BotStrategy[] | undefined;
  if (strategyRaw && strategyRaw !== "all") {
    const parsed: BotStrategy[] = [];
    for (const part of strategyRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)) {
      const check = BotStrategySchema.safeParse(part);
      if (!check.success) {
        return emitUsageOrRuntimeError(
          "simulate",
          worldDir,
          new Error(
            `Invalid --strategy "${part}". Expected all or one of: ${BotStrategySchema.options.join(", ")}.`,
          ),
          json,
        );
      }
      parsed.push(check.data);
    }
    if (parsed.length > 0) strategies = parsed;
  }

  if (runs < 1 || runs > MAX_SIMULATE_RUNS) {
    return emitUsageOrRuntimeError(
      "simulate",
      worldDir,
      new Error(`--runs must be between 1 and ${MAX_SIMULATE_RUNS} (got ${runs}).`),
      json,
    );
  }

  try {
    const loaded = loadWorldSource(worldDir, { skipMedia: false });
    const staticRes = validateWorldStatic(loaded.bundle, { provenance: loaded.provenance });
    const { mc, summary } = runSimulation(
      loaded.bundle,
      loaded.world,
      staticRes.producerConsumerMap,
      { runs, seed, strategies },
    );

    const rawDiagnostics = [...loaded.diagnostics, ...staticRes.diagnostics, ...mc.diagnostics];
    let traceCount = 0;
    const cappedDiagnostics = rawDiagnostics.map((d) => {
      if (!includeTraces) {
        const { replayTrace: _omit, ...rest } = d;
        return rest;
      }
      if (!d.replayTrace) return d;
      if (traceCount < maxTraces) {
        traceCount++;
        return d;
      }
      const { replayTrace: _omit, ...rest } = d;
      return rest;
    });

    if (writeReport) {
      const { reportData, reportHtml } = buildSimulationReport(
        loaded.bundle,
        loaded.world,
        staticRes.producerConsumerMap,
        mc,
        cappedDiagnostics,
      );
      writeFileSync(
        join(worldDir, "report.json"),
        `${JSON.stringify(reportData, null, 2)}\n`,
        "utf8",
      );
      writeFileSync(join(worldDir, "report.html"), reportHtml, "utf8");
    }

    return emitEnvelope({
      command: "simulate",
      worldDir,
      worldHash: loaded.worldHash,
      diagnostics: cappedDiagnostics,
      data: {
        ...summary,
        sampleTraces: includeTraces ? mc.sampleTraces.slice(0, maxTraces) : undefined,
        ...(writeReport
          ? {
              reportJsonPath: join(worldDir, "report.json"),
              reportHtmlPath: join(worldDir, "report.html"),
            }
          : {}),
      },
      json,
      limit,
      all,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("simulate", worldDir, err, json);
  }
}
