import { resolveWebShellDir } from "../assets.ts";
import {
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagInt,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runStudio(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const rootDir = resolveWorldDir(positionals[0]);
  const port = getFlagInt(flags, "port", 4173);
  const noOpen = getFlagBool(flags, "no-open");

  try {
    const studioPkg = "@zerostory/studio";
    const mod = (await import(studioPkg)) as {
      startStudioServer?: (opts: {
        rootDir: string;
        port: number;
        shellDir?: string;
        noOpen?: boolean;
      }) => Promise<{ stop?: () => void }>;
    };
    if (typeof mod.startStudioServer !== "function") {
      throw new Error("@zerostory/studio does not export startStudioServer.");
    }
    let shellDir: string | undefined;
    try {
      shellDir = resolveWebShellDir();
    } catch {
      shellDir = undefined;
    }
    await mod.startStudioServer({ rootDir, port, shellDir, noOpen });
    return 0;
  } catch (err) {
    return emitUsageOrRuntimeError("studio", rootDir, err, false);
  }
}
