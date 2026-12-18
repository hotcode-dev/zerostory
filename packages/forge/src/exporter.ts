import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type ChunkManifestEntry,
  type GlobalChunk,
  type LocaleChunk,
  type Predicate,
  SCHEMA_VERSION,
  type Storylet,
  type StoryletChunk,
  type WorldBible,
  type WorldManifest,
  type WorldRecipe,
} from "@zerostory/schema";

export interface ExportWorldInput {
  recipe: WorldRecipe;
  bible: WorldBible;
  storylets: ReadonlyArray<Storylet>;
  locales: Record<string, Record<string, LocaleChunk>>;
  svgs: Record<string, string>;
  distDir: string;
  shellDir?: string;
}

export interface ExportWorldResult {
  distDir: string;
  worldHash: string;
  manifest: WorldManifest;
  globalChunk: GlobalChunk;
  chunks: Record<string, StoryletChunk>;
}

function buildChunkTrigger(
  strategy: WorldRecipe["chunkStrategy"],
  chunkId: string,
  index: number,
): Predicate {
  if (strategy === "by_day" || strategy === "by_phase") {
    const match = chunkId.match(/(\d+)$/);
    const phaseVal = match?.[1] ? Number.parseInt(match[1], 10) : index + 1;
    return { op: "cmp_phase", cmp: "gte", value: Math.max(1, phaseVal) };
  }
  return index === 0
    ? { op: "cmp_phase", cmp: "gte", value: 1 }
    : { op: "has_flag", flag: `entered_${chunkId}` };
}

export function exportStaticWorld(input: ExportWorldInput): ExportWorldResult {
  const { recipe, bible, storylets, locales, svgs, distDir } = input;
  const shellDir = input.shellDir ?? resolve(process.cwd(), "apps/web/dist-shell");

  if (!existsSync(join(shellDir, "app.js")) || !existsSync(join(shellDir, "index.html"))) {
    throw new Error(`Missing prebuilt web shell at ${shellDir}. Run bun run build:web first`);
  }

  // Group storylets by chunkId preserving declaration order
  const chunkOrder: string[] = [];
  const grouped = new Map<string, Storylet[]>();
  for (const s of storylets) {
    let list = grouped.get(s.chunkId);
    if (!list) {
      list = [];
      grouped.set(s.chunkId, list);
      chunkOrder.push(s.chunkId);
    }
    list.push(s);
  }

  if (chunkOrder.length === 0) {
    throw new Error("Cannot export world with 0 storylets");
  }

  const worldHash = createHash("sha256")
    .update(JSON.stringify({ slug: recipe.slug, storylets, endings: bible.endings, locales, svgs }))
    .digest("hex")
    .slice(0, 12);

  const initialChunkId = chunkOrder[0] as string;
  const chunkEntries: Record<string, ChunkManifestEntry> = {};
  const chunks: Record<string, StoryletChunk> = {};

  for (let i = 0; i < chunkOrder.length; i++) {
    const chunkId = chunkOrder[i] as string;
    const nextChunkId = chunkOrder[i + 1];
    chunkEntries[chunkId] = {
      chunkId,
      loadTrigger: buildChunkTrigger(recipe.chunkStrategy, chunkId, i),
      prefetchNext: nextChunkId ? [nextChunkId] : [],
    };
    chunks[chunkId] = {
      chunkId,
      storylets: grouped.get(chunkId) ?? [],
    };
  }

  const assets: WorldManifest["assets"] = {};
  for (const bgTag of Object.keys(svgs)) {
    assets[bgTag] = { path: `assets/${bgTag}.svg`, width: 1080, height: 1920 };
  }

  const manifest: WorldManifest = {
    schemaVersion: SCHEMA_VERSION,
    worldHash,
    defaultLocale: recipe.locales[0] ?? "en",
    locales: [...recipe.locales],
    chunkStrategy: recipe.chunkStrategy,
    initialChunkId,
    allowFreeText: false,
    chunks: chunkEntries,
    assets,
  };

  const fallbackEnding =
    bible.endings.find((e) => e.category === "death") ?? bible.endings[bible.endings.length - 1];
  if (!fallbackEnding) {
    throw new Error("WorldBible must declare at least one ending");
  }

  const globalChunk: GlobalChunk = {
    schemaVersion: SCHEMA_VERSION,
    worldHash,
    ticksPerPhase: recipe.ticksPerPhase,
    maxPhase: recipe.maxPhase,
    stats: recipe.stats.map((s) => ({
      id: s.id,
      labelKey: `stat.${s.id}`,
      initial: s.initial,
      min: s.min,
      max: s.max,
    })),
    axes: recipe.axes.map((a) => ({
      id: a.id,
      labelKey: `axis.${a.id}`,
      initial: a.initial,
      min: a.min,
      max: a.max,
    })),
    endings: bible.endings,
    fallbackEndingId: fallbackEnding.id,
    archetypes: bible.archetypes,
    globalStorylets: [],
  };

  // Write static bundle atomically to distDir
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(join(distDir, "chunks"), { recursive: true });
  mkdirSync(join(distDir, "assets"), { recursive: true });

  // Copy prebuilt web shell
  cpSync(shellDir, distDir, { recursive: true });

  writeFileSync(join(distDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
  writeFileSync(join(distDir, "chunks/global.json"), JSON.stringify(globalChunk, null, 2), "utf8");
  for (const [chunkId, chunk] of Object.entries(chunks)) {
    writeFileSync(join(distDir, `chunks/${chunkId}.json`), JSON.stringify(chunk, null, 2), "utf8");
  }

  for (const [lang, locChunks] of Object.entries(locales)) {
    const langDir = join(distDir, `locales/${lang}`);
    mkdirSync(langDir, { recursive: true });
    for (const [name, data] of Object.entries(locChunks)) {
      writeFileSync(join(langDir, `${name}.json`), JSON.stringify(data, null, 2), "utf8");
    }
  }

  for (const [bgTag, svgText] of Object.entries(svgs)) {
    writeFileSync(join(distDir, `assets/${bgTag}.svg`), svgText, "utf8");
  }

  return { distDir, worldHash, manifest, globalChunk, chunks };
}
