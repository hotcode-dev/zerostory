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
      }) => Promise<{
        url?: string;
        authUrl?: string;
        previewOrigin?: string;
        stop?: () => void;
      }>;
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
    const handle = await mod.startStudioServer({ rootDir, port, shellDir, noOpen });
    if (handle.url) {
      process.stdout.write(`ZeroStory Studio running at ${handle.url}\n`);
    }
    if (handle.previewOrigin) {
      process.stdout.write(`Cookie-free preview host at ${handle.previewOrigin}\n`);
    }
    if (handle.authUrl) {
      process.stdout.write(`Open this launch URL to authenticate:\n  ${handle.authUrl}\n`);
    }
    if (!noOpen && handle.authUrl && process.platform === "darwin") {
      try {
        Bun.spawn(["open", handle.authUrl], { stdout: "ignore", stderr: "ignore" });
      } catch {
        // Ignore browser open failure
      }
    }

    await new Promise<void>((resolve) => {
      process.once("SIGINT", () => {
        handle.stop?.();
        resolve();
      });
      process.once("SIGTERM", () => {
        handle.stop?.();
        resolve();
      });
    });
    return 0;
  } catch (err) {
    return emitUsageOrRuntimeError("studio", rootDir, err, false);
  }
}
