import { loadWorldSource } from "@zerostory/compiler";
import { runValidationPipeline } from "@zerostory/harness";
import type { HarnessDiagnostic } from "@zerostory/schema";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagInt,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export function collectValidationDiagnostics(
  worldDir: string,
  options: {
    only?: ReadonlySet<string>;
    chunkFilter?: string;
    storyletFilter?: string;
    localeFilter?: string;
    strict?: boolean;
  } = {},
) {
  const only = options.only;
  const runMedia = !only || only.has("media");
  const runStatic = !only || only.has("static");
  const runDedup = !only || only.has("dedup");
  const runI18n = !only || only.has("i18n");

  const loaded = loadWorldSource(worldDir, {
    strict: options.strict,
    skipMedia: !runMedia && !runStatic,
  });

  const diagnostics: HarnessDiagnostic[] = [];
  for (const d of loaded.diagnostics) {
    if (!runMedia && d.tier === 1 && d.file?.startsWith("assets/")) continue;
    diagnostics.push(d);
  }

  const { diagnostics: stageDiagnostics } = runValidationPipeline(
    loaded.bundle,
    loaded.world,
    loaded.provenance,
    { static: runStatic, dedup: runDedup, i18n: runI18n },
  );
  diagnostics.push(...stageDiagnostics);

  const filtered = diagnostics.filter((d) => {
    if (options.chunkFilter && d.chunkId && d.chunkId !== options.chunkFilter) return false;
    if (options.storyletFilter && d.storyletId && d.storyletId !== options.storyletFilter) {
      return false;
    }
    if (options.localeFilter && d.locale && d.locale !== options.localeFilter) return false;
    return true;
  });

  const normalized = options.strict
    ? filtered.map((d) => (d.severity === "warning" ? { ...d, severity: "error" as const } : d))
    : filtered;

  return { loaded, diagnostics: normalized };
}

export async function runValidate(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const worldDir = resolveWorldDir(positionals[0]);
  const onlyRaw = getFlagString(flags, "only");
  const only = onlyRaw
    ? new Set(
        onlyRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      )
    : undefined;
  const strict = getFlagBool(flags, "strict");
  const limit = getFlagInt(flags, "limit", 50);
  const all = getFlagBool(flags, "all");

  try {
    const { loaded, diagnostics } = collectValidationDiagnostics(worldDir, {
      only,
      chunkFilter: getFlagString(flags, "chunk"),
      storyletFilter: getFlagString(flags, "storylet"),
      localeFilter: getFlagString(flags, "locale"),
      strict,
    });
    return emitEnvelope({
      command: "validate",
      worldDir,
      worldHash: loaded.worldHash,
      diagnostics,
      json,
      limit,
      all,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("validate", worldDir, err, json);
  }
}
