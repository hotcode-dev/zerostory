import { initWorld } from "@zerostory/compiler";
import { resolveLighthouseTemplateDir } from "../assets.ts";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runInit(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const targetDir = resolveWorldDir(positionals[0]);
  const templateRaw = getFlagString(flags, "template") ?? "minimal";
  if (templateRaw !== "minimal" && templateRaw !== "lighthouse") {
    return emitUsageOrRuntimeError(
      "init",
      targetDir,
      new Error(`Invalid --template "${templateRaw}". Expected "minimal" or "lighthouse".`),
      json,
    );
  }
  try {
    const res = initWorld(targetDir, {
      template: templateRaw,
      lighthouseTemplateDir: resolveLighthouseTemplateDir(),
    });
    return emitEnvelope({
      command: "init",
      worldDir: res.worldDir,
      diagnostics: [],
      data: { template: templateRaw, createdFiles: res.createdFiles },
      json,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("init", targetDir, err, json);
  }
}
