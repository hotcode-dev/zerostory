import { initWebStarter, initWorld } from "@zerostory/compiler";
import { resolveLighthouseTemplateDir, resolveWebStarterDir } from "../assets.ts";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getCliVersion,
  getFlagBool,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runInit(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const withWeb = getFlagBool(flags, "with-web");
  const force = getFlagBool(flags, "force");
  const targetDir = resolveWorldDir(positionals[0]);
  const templateRaw = getFlagString(flags, "template") ?? "minimal";
  if (templateRaw !== "minimal" && templateRaw !== "lighthouse" && templateRaw !== "web") {
    return emitUsageOrRuntimeError(
      "init",
      targetDir,
      new Error(`Invalid --template "${templateRaw}". Expected "minimal", "lighthouse", or "web".`),
      json,
    );
  }

  try {
    if (templateRaw === "web") {
      const webRes = initWebStarter(targetDir, {
        templateDir: resolveWebStarterDir(),
        force,
        engineVersion: getCliVersion(),
      });
      return emitEnvelope({
        command: "init",
        worldDir: webRes.worldDir,
        diagnostics: [],
        data: {
          template: "web",
          slug: webRes.slug,
          title: webRes.title,
          defaultLocale: webRes.defaultLocale,
          createdFiles: webRes.createdFiles,
        },
        json,
      });
    }

    const res = initWorld(targetDir, {
      template: templateRaw,
      lighthouseTemplateDir: resolveLighthouseTemplateDir(),
    });
    const createdFiles = [...res.createdFiles];

    if (withWeb) {
      const webRes = initWebStarter(res.worldDir, {
        templateDir: resolveWebStarterDir(),
        force,
        engineVersion: getCliVersion(),
      });
      createdFiles.push(...webRes.createdFiles);
    }

    return emitEnvelope({
      command: "init",
      worldDir: res.worldDir,
      diagnostics: [],
      data: { template: templateRaw, withWeb, createdFiles },
      json,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("init", targetDir, err, json);
  }
}
