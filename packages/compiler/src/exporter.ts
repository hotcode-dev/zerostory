import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { assertSafeCleanTarget } from "./fs-security.ts";
import type { LoadedWorldSource } from "./source-loader.ts";

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export interface ExportOptions {
  outDir?: string;
  withWebShell?: boolean;
  webOutDir?: string;
  shellDir?: string;
  force?: boolean;
}

export interface ExportResult {
  distDir: string;
  webOutDir?: string;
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
    const abs = join(safeOut, rel);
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
    const abs = join(safeOut, relPath);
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

  let webOutDir: string | undefined;
  if (options.withWebShell) {
    if (!options.shellDir) {
      throw new Error("withWebShell requires an explicit shellDir path.");
    }
    const shellDir = resolve(options.shellDir);
    if (!existsSync(join(shellDir, "index.html")) || !existsSync(join(shellDir, "app.js"))) {
      throw new Error(`Missing prebuilt web shell at ${shellDir}. Run bun run build:web first.`);
    }

    webOutDir = assertSafeCleanTarget(
      loaded.worldDir,
      resolve(options.webOutDir ?? join(loaded.worldDir, "dist-web")),
      { force: options.force },
    );
    rmSync(webOutDir, { recursive: true, force: true });
    mkdirSync(webOutDir, { recursive: true });
    cpSync(shellDir, webOutDir, { recursive: true });

    const packDir = join(webOutDir, "__pack__");
    writeHeadlessPack(loaded, packDir, true);

    const indexHtmlPath = join(webOutDir, "index.html");
    const desc = (loaded.world.authorNotes ?? loaded.world.title)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
    let html = readFileSync(indexHtmlPath, "utf8")
      .replaceAll("__OG_TITLE__", escapeHtmlAttr(loaded.world.title))
      .replaceAll("__OG_DESCRIPTION__", escapeHtmlAttr(desc));

    if (html.includes('name="zerostory-pack-base"')) {
      html = html.replace(
        /<meta\s+name="zerostory-pack-base"\s+content="[^"]*"\s*\/?>/i,
        '<meta name="zerostory-pack-base" content="./__pack__" />',
      );
    } else {
      html = html.replace(
        "</head>",
        '  <meta name="zerostory-pack-base" content="./__pack__" />\n</head>',
      );
    }
    writeFileSync(indexHtmlPath, html, "utf8");
  }

  return {
    distDir,
    webOutDir,
    worldHash: loaded.worldHash,
    fileCount,
  };
}
