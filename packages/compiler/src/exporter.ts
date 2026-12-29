import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { assertSafeCleanTarget, confinePath } from "./fs-security.ts";
import type { LoadedWorldSource } from "./source-loader.ts";

export interface ExportOptions {
  outDir?: string;
  force?: boolean;
}

export interface ExportResult {
  distDir: string;
  worldHash: string;
  fileCount: number;
}

export function writeHeadlessPack(
  loaded: LoadedWorldSource,
  outDir: string,
  force = false,
): number {
  const safeOut = assertSafeCleanTarget(loaded.worldDir, outDir, { force });
  rmSync(safeOut, { recursive: true, force: true });
  mkdirSync(safeOut, { recursive: true });

  let count = 0;
  const writeJson = (rel: string, value: unknown) => {
    const abs = confinePath(safeOut, rel, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    count++;
  };

  writeJson("manifest.json", loaded.bundle.manifest);
  writeJson("chunks/global.json", loaded.bundle.globalChunk);
  for (const [chunkId, chunk] of Object.entries(loaded.bundle.chunks)) {
    writeJson(`chunks/${chunkId}.json`, chunk);
  }
  for (const [lang, locMap] of Object.entries(loaded.bundle.locales)) {
    for (const [key, data] of Object.entries(locMap)) {
      writeJson(`locales/${lang}/${key}.json`, data);
    }
  }
  for (const [relPath, buf] of loaded.assetFiles.entries()) {
    const abs = confinePath(safeOut, relPath, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, buf);
    count++;
  }
  if (loaded.bundle.identityPool) {
    writeJson("assets/identity-pool.json", loaded.bundle.identityPool);
  }
  return count;
}

export function exportWorld(loaded: LoadedWorldSource, options: ExportOptions = {}): ExportResult {
  const distDir = resolve(options.outDir ?? join(loaded.worldDir, "dist"));
  const fileCount = writeHeadlessPack(loaded, distDir, options.force);
  return {
    distDir,
    worldHash: loaded.worldHash,
    fileCount,
  };
}
