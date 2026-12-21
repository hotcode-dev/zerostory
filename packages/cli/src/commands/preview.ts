import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createVirtualPreviewServer, exportWorld, loadWorldSource } from "@zerostory/compiler";
import { resolveWebShellDir } from "../assets.ts";
import {
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagInt,
  parseArgs,
  resolveWorldDir,
} from "../envelope.ts";

export async function runPreview(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const worldDir = resolveWorldDir(positionals[0]);
  const port = getFlagInt(flags, "port", 4174);
  const noOpen = getFlagBool(flags, "no-open");

  try {
    const distDir = join(worldDir, "dist");
    const manifestPath = join(distDir, "manifest.json");
    if (!existsSync(manifestPath)) {
      const loaded = loadWorldSource(worldDir);
      exportWorld(loaded, { outDir: distDir });
      process.stderr.write(`Auto-built missing dist/ (worldHash=${loaded.worldHash}).\n`);
    } else {
      try {
        const current = loadWorldSource(worldDir);
        const built = JSON.parse(readFileSync(manifestPath, "utf8")) as { worldHash?: string };
        if (built.worldHash && built.worldHash !== current.worldHash) {
          process.stderr.write(
            `Notice: dist/ is stale (built=${built.worldHash}, source=${current.worldHash}). Run "zerostory build" to refresh.\n`,
          );
        }
      } catch {
        // Non-fatal notice check
      }
    }

    const shellDir = resolveWebShellDir();
    const srv = createVirtualPreviewServer({ distDir, shellDir, host: "127.0.0.1", port });
    process.stdout.write(`ZeroStory preview listening at ${srv.url}\n`);
    if (!noOpen && process.platform === "darwin") {
      try {
        Bun.spawn(["open", srv.url], { stdout: "ignore", stderr: "ignore" });
      } catch {
        // Ignore browser open failure
      }
    }

    await new Promise<void>((resolve) => {
      process.once("SIGINT", () => {
        srv.stop();
        resolve();
      });
      process.once("SIGTERM", () => {
        srv.stop();
        resolve();
      });
    });
    return 0;
  } catch (err) {
    return emitUsageOrRuntimeError("preview", worldDir, err, false);
  }
}
