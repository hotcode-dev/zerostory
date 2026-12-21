import {
  generateDicebearCharacters,
  generateIdentityPool,
  generateSfxAssets,
  loadWorldSource,
} from "@zerostory/compiler";
import { AudioSfxPresetSchema, EntityIdSchema } from "@zerostory/schema";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runGenerate(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const target = positionals[0];
  const worldDir = resolveWorldDir(positionals[1]);

  if (target !== "characters" && target !== "identity" && target !== "sfx") {
    return emitUsageOrRuntimeError(
      "generate",
      worldDir,
      new Error(
        `Unknown generate target "${target ?? ""}". Expected "characters", "identity", or "sfx".`,
      ),
      json,
    );
  }

  try {
    const loaded = loadWorldSource(worldDir, { skipMedia: true });
    if (target === "characters") {
      const res = await generateDicebearCharacters(worldDir, loaded.world);
      return emitEnvelope({
        command: "generate characters",
        worldDir,
        diagnostics: [],
        data: res,
        json,
      });
    }
    if (target === "identity") {
      const res = await generateIdentityPool(worldDir, loaded.world);
      return emitEnvelope({
        command: "generate identity",
        worldDir,
        diagnostics: [],
        data: { outPath: res.outPath, countryCount: res.pool.countries.length },
        json,
      });
    }

    const presetRaw = getFlagString(flags, "preset");
    const tagRaw = getFlagString(flags, "tag");
    let singleTrack: Parameters<typeof generateSfxAssets>[2];

    if (presetRaw !== undefined || tagRaw !== undefined) {
      if (!presetRaw || !tagRaw) {
        throw new Error(
          'Both "--preset <name>" and "--tag <id>" are required for single-track sfx generation.',
        );
      }
      const presetParsed = AudioSfxPresetSchema.safeParse(presetRaw);
      if (!presetParsed.success) {
        throw new Error(
          `Invalid --preset "${presetRaw}". Expected one of: ${AudioSfxPresetSchema.options.join(", ")}.`,
        );
      }
      const tagParsed = EntityIdSchema.safeParse(tagRaw);
      if (!tagParsed.success) {
        throw new Error(`Invalid --tag "${tagRaw}". Must match entity ID rules.`);
      }
      const durationRaw = getFlagString(flags, "duration");
      const sampleRateRaw = getFlagString(flags, "sample-rate");
      const loopFlag = flags.loop;
      let loop: boolean | undefined;
      if (loopFlag === true || loopFlag === "true") loop = true;
      else if (loopFlag === "false") loop = false;

      singleTrack = {
        tag: tagParsed.data,
        preset: presetParsed.data,
        seed: getFlagString(flags, "seed"),
        ...(durationRaw !== undefined ? { durationSec: Number.parseFloat(durationRaw) } : {}),
        ...(sampleRateRaw !== undefined ? { sampleRate: Number.parseInt(sampleRateRaw, 10) } : {}),
        ...(loop !== undefined ? { loop } : {}),
      };
    }

    const res = generateSfxAssets(worldDir, loaded.world, singleTrack);
    return emitEnvelope({
      command: "generate sfx",
      worldDir,
      diagnostics: [],
      data: res,
      json,
    });
  } catch (err) {
    return emitUsageOrRuntimeError(`generate ${target}`, worldDir, err, json);
  }
}
