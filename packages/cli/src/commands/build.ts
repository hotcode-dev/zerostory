import { exportWorld } from "@zerostory/compiler";
import { resolveWebShellDir } from "../assets.ts";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagInt,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";
import { collectValidationDiagnostics } from "./validate.ts";

export async function runBuild(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const worldDir = resolveWorldDir(positionals[0]);
  const outDir = getFlagString(flags, "out");
  const withWeb = getFlagBool(flags, "with-web");
  const webOutDir = getFlagString(flags, "web-out");
  const force = getFlagBool(flags, "force");
  const strict = getFlagBool(flags, "strict");

  try {
    const { loaded, diagnostics } = collectValidationDiagnostics(worldDir, { strict });
    const hasErrors = diagnostics.some((d) => d.severity === "error");
    if (hasErrors) {
      return emitEnvelope({
        command: "build",
        worldDir,
        worldHash: loaded.worldHash,
        diagnostics,
        json,
        limit: getFlagInt(flags, "limit", 50),
        all: getFlagBool(flags, "all"),
        okOverride: false,
      });
    }

    const res = exportWorld(loaded, {
      outDir,
      withWebShell: withWeb,
      webOutDir,
      shellDir: withWeb ? resolveWebShellDir() : undefined,
      force,
    });

    return emitEnvelope({
      command: "build",
      worldDir,
      worldHash: res.worldHash,
      diagnostics,
      data: res,
      json,
      limit: getFlagInt(flags, "limit", 50),
      all: getFlagBool(flags, "all"),
    });
  } catch (err) {
    return emitUsageOrRuntimeError("build", worldDir, err, json);
  }
}
