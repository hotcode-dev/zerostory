import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type {
  GlobalChunk,
  IdentityPool,
  LocaleChunk,
  StoryletChunk,
  WorldManifest,
} from "@zerostory/schema";
import { validateAllLocales } from "./i18n-qa.ts";
import { runMonteCarlo } from "./monte-carlo.ts";
import { runPlaywrightSmoke } from "./playwright-smoke.ts";
import { generateCoverageReportHtml } from "./report-html.ts";
import { type WorldBundleData, validateWorldStatic } from "./static-validator.ts";
import { dumpLocaleTranscripts } from "./transcript.ts";

export function loadWorldBundleFromDir(distDir: string): WorldBundleData {
  const manifest = JSON.parse(
    readFileSync(join(distDir, "manifest.json"), "utf8"),
  ) as WorldManifest;
  const globalChunk = JSON.parse(
    readFileSync(join(distDir, "chunks/global.json"), "utf8"),
  ) as GlobalChunk;

  const chunks: Record<string, StoryletChunk> = {};
  for (const chunkId of Object.keys(manifest.chunks)) {
    chunks[chunkId] = JSON.parse(
      readFileSync(join(distDir, `chunks/${chunkId}.json`), "utf8"),
    ) as StoryletChunk;
  }

  const locales: Record<string, Record<string, LocaleChunk>> = {};
  for (const lang of manifest.locales) {
    locales[lang] = {
      global: JSON.parse(
        readFileSync(join(distDir, `locales/${lang}/global.json`), "utf8"),
      ) as LocaleChunk,
    };
    for (const chunkId of Object.keys(manifest.chunks)) {
      const p = join(distDir, `locales/${lang}/${chunkId}.json`);
      if (existsSync(p)) {
        locales[lang][chunkId] = JSON.parse(readFileSync(p, "utf8")) as LocaleChunk;
      }
    }
  }

  let identityPool: IdentityPool | undefined;
  if (manifest.identityPoolPath) {
    const identityPath = join(distDir, manifest.identityPoolPath);
    if (existsSync(identityPath)) {
      identityPool = JSON.parse(readFileSync(identityPath, "utf8")) as IdentityPool;
    }
  }

  return { manifest, globalChunk, chunks, locales, identityPool };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let worldDir = "";
  let distDir = "";
  let reportPath = "";
  let transcriptsDir = "";
  let enableTranscripts = false;
  let skipPlaywright = false;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--dist" && args[i + 1]) {
      distDir = resolve(args[++i] as string);
    } else if (arg === "--world" && args[i + 1]) {
      worldDir = resolve(args[++i] as string);
      if (!distDir) distDir = join(worldDir, "dist");
      if (!reportPath) reportPath = join(worldDir, "report.html");
    } else if (arg === "--report" && args[i + 1]) {
      reportPath = resolve(args[++i] as string);
    } else if (arg === "--transcripts") {
      enableTranscripts = true;
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        transcriptsDir = resolve(args[++i] as string);
      }
    } else if (arg === "--skip-playwright") {
      skipPlaywright = true;
    }
  }

  if (!distDir) {
    console.error(
      "Usage: bun run harness --world <worldDir> [--dist <distDir>] [--report <path>] [--transcripts [dir]] [--skip-playwright]",
    );
    process.exit(1);
  }

  const bundle = loadWorldBundleFromDir(distDir);
  const staticRes = validateWorldStatic(bundle);
  const i18nRes = validateAllLocales(bundle.locales, bundle.manifest.defaultLocale);
  const mcRes = runMonteCarlo(bundle, {
    producerConsumerMap: staticRes.producerConsumerMap,
  });

  const allDiagnostics = [...staticRes.diagnostics, ...i18nRes.diagnostics, ...mcRes.diagnostics];

  if (!skipPlaywright) {
    const smokeRes = await runPlaywrightSmoke({ distDir });
    allDiagnostics.push(...smokeRes.diagnostics);
  }

  if (enableTranscripts) {
    const outDir = transcriptsDir || join(worldDir || dirname(distDir), "transcripts");
    const files = dumpLocaleTranscripts(bundle, mcRes, outDir);
    console.log(`Wrote ${files.length} playthrough transcript(s) to ${outDir}`);
  }

  if (reportPath) {
    const worldTitle =
      bundle.locales[bundle.manifest.defaultLocale]?.global?.["ui.world_title"] ?? "ZeroStory";
    const html = generateCoverageReportHtml({
      worldTitle,
      bundle,
      monteCarlo: mcRes,
      producerConsumerMap: staticRes.producerConsumerMap,
      diagnostics: allDiagnostics,
    });
    writeFileSync(reportPath, html, "utf8");
    console.log(`Wrote coverage report to ${reportPath}`);
  }

  const errors = allDiagnostics.filter((d) => d.severity === "error");
  console.log(
    `Harness complete: ${mcRes.totalRuns} runs, winRate=${(mcRes.winRate * 100).toFixed(1)}%, errors=${errors.length}, warnings=${allDiagnostics.length - errors.length}`,
  );
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`[${err.code}] ${err.message}`);
    }
    process.exit(1);
  }
}

if (import.meta.main) {
  void main();
}
