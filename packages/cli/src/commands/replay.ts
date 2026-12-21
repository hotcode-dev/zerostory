import { loadWorldSource } from "@zerostory/compiler";
import { replayRun } from "@zerostory/harness";
import { BotStrategySchema } from "@zerostory/schema";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagInt,
  getFlagString,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runReplay(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const worldDir = resolveWorldDir(positionals[0]);
  const seedRaw = getFlagString(flags, "seed");
  if (seedRaw === undefined) {
    return emitUsageOrRuntimeError(
      "replay",
      worldDir,
      new Error("--seed <n> is required for replay."),
      json,
    );
  }
  const seed = getFlagInt(flags, "seed", 1);
  const strategyRaw = getFlagString(flags, "strategy") ?? "random";
  const parsedStrategy = BotStrategySchema.safeParse(strategyRaw);
  if (!parsedStrategy.success) {
    return emitUsageOrRuntimeError(
      "replay",
      worldDir,
      new Error(`Invalid --strategy "${strategyRaw}".`),
      json,
    );
  }
  const choicesRaw = getFlagString(flags, "choices");
  const choices = choicesRaw
    ? choicesRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  try {
    const loaded = loadWorldSource(worldDir, { skipMedia: true });
    const trace = replayRun(loaded.bundle, {
      seed,
      strategy: parsedStrategy.data,
      choices,
    });
    return emitEnvelope({
      command: "replay",
      worldDir,
      worldHash: loaded.worldHash,
      diagnostics: [],
      data: trace,
      json,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("replay", worldDir, err, json);
  }
}
