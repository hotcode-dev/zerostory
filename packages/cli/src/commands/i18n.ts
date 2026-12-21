import { loadWorldSource, runI18nDiff } from "@zerostory/compiler";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagInt,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runI18n(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const sub = positionals[0];
  const worldDir = resolveWorldDir(positionals[1]);

  if (sub !== "diff") {
    return emitUsageOrRuntimeError(
      "i18n",
      worldDir,
      new Error(`Unknown i18n subcommand "${sub ?? ""}". Expected "diff".`),
      json,
    );
  }

  try {
    const loaded = loadWorldSource(worldDir, { skipMedia: true });
    const res = runI18nDiff({
      worldDir,
      defaultLocale: loaded.world.defaultLocale,
      locales: loaded.world.locales,
      compiledLocales: loaded.bundle.locales,
      targetLocale: getFlagString(flags, "locale"),
      updateLock: getFlagBool(flags, "update-lock"),
      allLocales: getFlagBool(flags, "all-locales"),
      allowPartial: getFlagBool(flags, "allow-partial"),
    });

    return emitEnvelope({
      command: "i18n diff",
      worldDir,
      worldHash: loaded.worldHash,
      diagnostics: res.diagnostics,
      data: { reports: res.reports },
      json,
      limit: getFlagInt(flags, "limit", 50),
      all: getFlagBool(flags, "all"),
      okOverride: res.ok,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("i18n diff", worldDir, err, json);
  }
}
