import {
  generateDicebearAvatars,
  generateIdentityPool,
  loadWorldSource,
} from "@zerostory/compiler";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runGenerate(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const target = positionals[0];
  const worldDir = resolveWorldDir(positionals[1]);

  if (target !== "avatars" && target !== "identity") {
    return emitUsageOrRuntimeError(
      "generate",
      worldDir,
      new Error(`Unknown generate target "${target ?? ""}". Expected "avatars" or "identity".`),
      json,
    );
  }

  try {
    const loaded = loadWorldSource(worldDir, { skipMedia: true });
    if (target === "avatars") {
      const res = await generateDicebearAvatars(worldDir, loaded.world);
      return emitEnvelope({
        command: "generate avatars",
        worldDir,
        diagnostics: [],
        data: res,
        json,
      });
    }
    const res = await generateIdentityPool(worldDir, loaded.world);
    return emitEnvelope({
      command: "generate identity",
      worldDir,
      diagnostics: [],
      data: { outPath: res.outPath, countryCount: res.pool.countries.length },
      json,
    });
  } catch (err) {
    return emitUsageOrRuntimeError(`generate ${target}`, worldDir, err, json);
  }
}
