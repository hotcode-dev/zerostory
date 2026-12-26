import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { resolveThemeTokens } from "@zerostory/engine";
import { assertSafeCleanTarget, confinePath } from "./fs-security.ts";
import { probeImageBuffer } from "./media/image-probe.ts";
import { generateOgImagePng } from "./og-image.ts";
import type { LoadedWorldSource } from "./source-loader.ts";

function sliceGraphemes(input: string, maxGraphemes: number): string {
  const intlObj = Intl as unknown as {
    Segmenter?: new (
      locale?: string,
      options?: { granularity: "grapheme" },
    ) => { segment(text: string): Iterable<{ segment: string }> };
  };
  if (typeof intlObj.Segmenter === "function") {
    const seg = new intlObj.Segmenter(undefined, { granularity: "grapheme" });
    let out = "";
    let count = 0;
    for (const part of seg.segment(input)) {
      if (count >= maxGraphemes) break;
      out += part.segment;
      count++;
    }
    return out;
  }
  return Array.from(input).slice(0, maxGraphemes).join("");
}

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

    const resolvedTheme = resolveThemeTokens(loaded.world.theme);

    // Emit static 1200x630 og-image.png (optional world cover asset or generated fallback)
    let ogImageBuf: Buffer | null = null;
    for (const candidate of ["assets/og-image.png", "assets/cover.png"]) {
      const candidatePath = join(loaded.worldDir, candidate);
      if (existsSync(candidatePath)) {
        const safePath = confinePath(loaded.worldDir, candidate, candidate);
        const buf = readFileSync(safePath);
        probeImageBuffer(buf, "png", { maxBytes: 4 * 1024 * 1024 });
        ogImageBuf = buf;
        break;
      }
    }
    if (!ogImageBuf) {
      ogImageBuf = generateOgImagePng({
        slug: loaded.world.slug,
        title: loaded.world.title,
        theme: loaded.world.theme,
      });
    }
    writeFileSync(join(webOutDir, "og-image.png"), ogImageBuf);

    const indexHtmlPath = join(webOutDir, "index.html");
    const safeTitle = escapeHtmlAttr(loaded.world.title);
    const rawDesc = loaded.world.authorNotes?.trim()
      ? loaded.world.authorNotes
      : loaded.world.title;
    const desc = sliceGraphemes(rawDesc.replace(/\s+/g, " ").trim(), 160);
    const safeDesc = escapeHtmlAttr(desc);
    const defaultLang = escapeHtmlAttr(loaded.world.defaultLocale);

    // Emit standalone PWA web manifest
    const webManifest = {
      name: loaded.world.title,
      short_name: sliceGraphemes(loaded.world.title, 24),
      description: desc,
      start_url: "./",
      display: "standalone",
      background_color: resolvedTheme.surface,
      theme_color: resolvedTheme.surface,
      lang: loaded.world.defaultLocale,
    };
    writeFileSync(
      join(webOutDir, "manifest.webmanifest"),
      `${JSON.stringify(webManifest, null, 2)}\n`,
      "utf8",
    );

    let html = readFileSync(indexHtmlPath, "utf8");
    if (/<html\b[^>]*\blang="[^"]*"/i.test(html)) {
      html = html.replace(
        /(<html\b[^>]*\b)lang="[^"]*"/i,
        (_, prefix: string) => `${prefix}lang="${defaultLang}"`,
      );
    } else {
      html = html.replace(/<html\b/i, () => `<html lang="${defaultLang}"`);
    }
    html = html.replace(/__OG_TITLE__|__OG_DESCRIPTION__/g, (token) =>
      token === "__OG_TITLE__" ? safeTitle : safeDesc,
    );

    if (html.includes('name="theme-color"')) {
      html = html.replace(
        /<meta\s+name="theme-color"\s+content="[^"]*"\s*\/?>/i,
        () => `<meta name="theme-color" content="${escapeHtmlAttr(resolvedTheme.surface)}" />`,
      );
    } else {
      html = html.replace(
        "</head>",
        () =>
          `  <meta name="theme-color" content="${escapeHtmlAttr(resolvedTheme.surface)}" />\n</head>`,
      );
    }
    if (!html.includes('rel="manifest"')) {
      html = html.replace(
        "</head>",
        () => '  <link rel="manifest" href="./manifest.webmanifest" />\n</head>',
      );
    }
    if (!html.includes('name="description"')) {
      html = html.replace(
        "</head>",
        () => `  <meta name="description" content="${safeDesc}" />\n</head>`,
      );
    }
    if (!html.includes('property="og:type"')) {
      html = html.replace(
        "</head>",
        () => '  <meta property="og:type" content="website" />\n</head>',
      );
    }
    if (!html.includes('property="og:title"')) {
      html = html.replace(
        "</head>",
        () => `  <meta property="og:title" content="${safeTitle}" />\n</head>`,
      );
    }
    if (!html.includes('property="og:description"')) {
      html = html.replace(
        "</head>",
        () => `  <meta property="og:description" content="${safeDesc}" />\n</head>`,
      );
    }
    if (!html.includes('property="og:image"')) {
      html = html.replace(
        "</head>",
        () =>
          '  <meta property="og:image" content="./og-image.png" />\n  <meta property="og:image:width" content="1200" />\n  <meta property="og:image:height" content="630" />\n</head>',
      );
    }
    if (html.includes('name="twitter:card"')) {
      html = html.replace(
        /<meta\s+name="twitter:card"\s+content="[^"]*"\s*\/?>/i,
        () => '<meta name="twitter:card" content="summary_large_image" />',
      );
    } else {
      html = html.replace(
        "</head>",
        () => '  <meta name="twitter:card" content="summary_large_image" />\n</head>',
      );
    }
    if (!html.includes('name="twitter:image"')) {
      html = html.replace(
        "</head>",
        () => '  <meta name="twitter:image" content="./og-image.png" />\n</head>',
      );
    }
    if (/<title>ZeroStory<\/title>/i.test(html)) {
      html = html.replace(/<title>ZeroStory<\/title>/i, () => `<title>${safeTitle}</title>`);
    } else if (!/<title>/i.test(html)) {
      html = html.replace("</head>", () => `  <title>${safeTitle}</title>\n</head>`);
    }

    if (html.includes('name="zerostory-pack-base"')) {
      html = html.replace(
        /<meta\s+name="zerostory-pack-base"\s+content="[^"]*"\s*\/?>/i,
        () => '<meta name="zerostory-pack-base" content="./__pack__" />',
      );
    } else {
      html = html.replace(
        "</head>",
        () => '  <meta name="zerostory-pack-base" content="./__pack__" />\n</head>',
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
