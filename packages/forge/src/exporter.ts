import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import {
  type AvatarAssetManifest,
  type ChunkManifestEntry,
  type GlobalAvatarConfig,
  type GlobalChunk,
  type IdentityPool,
  type LocaleChunk,
  type Predicate,
  SCHEMA_VERSION,
  type Storylet,
  type StoryletChunk,
  type WorldBible,
  type WorldManifest,
  type WorldRecipe,
} from "@zerostory/schema";
import type { LoadedAvatarPack } from "./avatar-pack.ts";
import { MAX_IDENTITY_POOL_GZIP_BYTES } from "./identity-compiler.ts";
import type { CompiledSceneAsset } from "./scene-art/types.ts";

const MAX_AVATAR_CHUNK_GZIP_BYTES = 140 * 1024;

export interface ExportWorldInput {
  recipe: WorldRecipe;
  bible: WorldBible;
  storylets: ReadonlyArray<Storylet>;
  locales: Record<string, Record<string, LocaleChunk>>;
  scenes: Record<string, CompiledSceneAsset>;
  distDir: string;
  shellDir?: string;
  avatarsDir?: string;
  avatarPack?: LoadedAvatarPack;
  identityPool?: IdentityPool;
  compiledGlobalChunk?: GlobalChunk;
  compiledChunks?: Record<string, StoryletChunk>;
  compiledChunkEntries?: ReadonlyArray<ChunkManifestEntry>;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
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
  const { recipe, bible, storylets, locales, scenes, distDir } = input;
  const shellDir = input.shellDir ?? resolve(process.cwd(), "apps/web/dist-shell");
  const avatarsDir = input.avatarsDir ?? resolve(process.cwd(), "apps/web/dist-avatars");

  if (!existsSync(join(shellDir, "app.js")) || !existsSync(join(shellDir, "index.html"))) {
    throw new Error(`Missing prebuilt web shell at ${shellDir}. Run bun run build:web first`);
  }

  let vectorAvatarBytes: Buffer | null = null;
  let avatarAsset: AvatarAssetManifest | undefined;
  let globalAvatar: GlobalAvatarConfig | undefined;

  let identityPoolJson: string | null = null;
  if (input.identityPool) {
    identityPoolJson = JSON.stringify(input.identityPool);
    const poolGzipBytes = gzipSync(Buffer.from(identityPoolJson, "utf8")).byteLength;
    if (poolGzipBytes > MAX_IDENTITY_POOL_GZIP_BYTES) {
      throw new Error(
        `identity-pool.json gzipped size (${poolGzipBytes} bytes) exceeds ${MAX_IDENTITY_POOL_GZIP_BYTES} byte ceiling`,
      );
    }
  }

  if (recipe.avatar) {
    globalAvatar = {
      moodRules: recipe.avatar.moodRules,
      ...(recipe.avatar.ageStages ? { ageStages: recipe.avatar.ageStages } : {}),
      defaultMood: recipe.avatar.defaultMood,
    };

    if (recipe.avatar.mode === "vector") {
      const chunkPath = join(avatarsDir, `${recipe.avatar.styleId}.js`);
      if (!existsSync(chunkPath)) {
        throw new Error(
          `Missing prebuilt avatar chunk at ${chunkPath}. Run bun run build:web first`,
        );
      }
      vectorAvatarBytes = readFileSync(chunkPath);
      const gzipBytes = gzipSync(vectorAvatarBytes).byteLength;
      if (gzipBytes > MAX_AVATAR_CHUNK_GZIP_BYTES) {
        throw new Error(
          `Avatar chunk "${recipe.avatar.styleId}.js" gzipped size (${(gzipBytes / 1024).toFixed(2)} KB) exceeds ${MAX_AVATAR_CHUNK_GZIP_BYTES / 1024} KB budget`,
        );
      }
      avatarAsset = {
        mode: "vector",
        scriptPath: "./assets/avatar-pack.js",
        styleId: recipe.avatar.styleId,
      };
    } else {
      if (!input.avatarPack) {
        throw new Error(
          `recipe.avatar.mode is "pack" (${recipe.avatar.packPath}) but no preloaded avatarPack was provided`,
        );
      }
      avatarAsset = input.avatarPack.assetManifest;
    }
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

  const hasher = createHash("sha256");
  hasher.update(
    JSON.stringify({
      slug: recipe.slug,
      palette: recipe.svgPalette,
      storylets,
      endings: bible.endings,
      locales,
    }),
  );
  for (const bgTag of Object.keys(scenes).sort()) {
    const asset = scenes[bgTag];
    if (!asset) continue;
    hasher.update(
      `|${bgTag}:${asset.format}:${asset.width}x${asset.height}:${Boolean(asset.pixelated)}|`,
    );
    hasher.update(asset.buffer);
  }
  if (recipe.avatar) {
    hasher.update(JSON.stringify(recipe.avatar));
    if (vectorAvatarBytes) {
      hasher.update(vectorAvatarBytes);
    } else if (input.avatarPack) {
      hasher.update(input.avatarPack.contentHash);
    }
  }
  if (identityPoolJson) {
    hasher.update("|identityPool|");
    hasher.update(identityPoolJson);
  }
  const worldHash = hasher.digest("hex").slice(0, 12);

  const chunkEntries: Record<string, ChunkManifestEntry> = {};
  const chunks: Record<string, StoryletChunk> = {};
  let initialChunkId: string;

  if (input.compiledChunks && input.compiledChunkEntries && input.compiledChunkEntries.length > 0) {
    initialChunkId = input.compiledChunkEntries[0]?.chunkId ?? (chunkOrder[0] as string);
    for (const entry of input.compiledChunkEntries) {
      chunkEntries[entry.chunkId] = entry;
      const chunk = input.compiledChunks[entry.chunkId];
      if (chunk) {
        chunks[entry.chunkId] = chunk;
      }
    }
  } else {
    initialChunkId = chunkOrder[0] as string;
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
  }

  const assets: WorldManifest["assets"] = {};
  for (const [bgTag, asset] of Object.entries(scenes)) {
    const ext = asset.format === "webp" ? "webp" : "svg";
    assets[bgTag] = {
      path: `assets/${bgTag}.${ext}`,
      width: asset.width,
      height: asset.height,
      format: asset.format,
      ...(asset.pixelated ? { pixelated: true } : {}),
    };
  }

  const exportedLocales =
    Object.keys(locales).length > 0 ? Object.keys(locales) : [...recipe.locales];
  const manifest: WorldManifest = {
    schemaVersion: SCHEMA_VERSION,
    worldHash,
    defaultLocale: exportedLocales[0] ?? "en",
    locales: exportedLocales,
    chunkStrategy: recipe.chunkStrategy,
    initialChunkId,
    allowFreeText: false,
    chunks: chunkEntries,
    assets,
    ...(avatarAsset ? { avatarAsset } : {}),
    ...(identityPoolJson ? { identityPoolPath: "assets/identity-pool.json" } : {}),
  };

  const fallbackEnding =
    bible.endings.find((e) => e.category === "death") ?? bible.endings[bible.endings.length - 1];
  if (!fallbackEnding) {
    throw new Error("WorldBible must declare at least one ending");
  }

  const globalChunk: GlobalChunk = input.compiledGlobalChunk
    ? {
        ...input.compiledGlobalChunk,
        worldHash,
        palette: [...recipe.svgPalette],
        ...(globalAvatar
          ? {
              avatar: {
                ...globalAvatar,
                ...(input.compiledGlobalChunk.avatar
                  ? {
                      moodRules: input.compiledGlobalChunk.avatar.moodRules,
                      ageStages: input.compiledGlobalChunk.avatar.ageStages,
                    }
                  : {}),
              },
            }
          : {}),
      }
    : {
        schemaVersion: SCHEMA_VERSION,
        worldHash,
        ticksPerPhase: recipe.ticksPerPhase,
        maxPhase: recipe.maxPhase,
        stats: recipe.stats
          .filter((s) => !s.archived)
          .map((s) => ({
            id: s.id,
            labelKey: `stat.${s.id}`,
            initial: s.initial,
            min: s.min,
            max: s.max,
          })),
        axes: recipe.axes
          .filter((a) => !a.archived)
          .map((a) => ({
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
        palette: [...recipe.svgPalette],
        ...(globalAvatar ? { avatar: globalAvatar } : {}),
      };

  // Write static bundle atomically to distDir
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(join(distDir, "chunks"), { recursive: true });
  mkdirSync(join(distDir, "assets"), { recursive: true });

  // Copy prebuilt web shell and inject HTML-attribute-escaped OG metadata
  cpSync(shellDir, distDir, { recursive: true });
  const indexHtmlPath = join(distDir, "index.html");
  if (existsSync(indexHtmlPath)) {
    const rawDesc = (bible.outline[0]?.premise ?? recipe.title)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
    const updatedHtml = readFileSync(indexHtmlPath, "utf8")
      .replaceAll("__OG_TITLE__", escapeHtmlAttr(recipe.title))
      .replaceAll("__OG_DESCRIPTION__", escapeHtmlAttr(rawDesc));
    writeFileSync(indexHtmlPath, updatedHtml, "utf8");
  }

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

  for (const [bgTag, asset] of Object.entries(scenes)) {
    const ext = asset.format === "webp" ? "webp" : "svg";
    if (typeof asset.buffer === "string") {
      writeFileSync(join(distDir, `assets/${bgTag}.${ext}`), asset.buffer, "utf8");
    } else {
      writeFileSync(join(distDir, `assets/${bgTag}.${ext}`), asset.buffer);
    }
  }

  if (vectorAvatarBytes) {
    writeFileSync(join(distDir, "assets/avatar-pack.js"), vectorAvatarBytes);
  } else if (input.avatarPack) {
    const avatarsOutDir = join(distDir, "assets/avatars");
    mkdirSync(avatarsOutDir, { recursive: true });
    for (const [fileName, buf] of input.avatarPack.files.entries()) {
      writeFileSync(join(avatarsOutDir, fileName), buf);
    }
  }

  if (identityPoolJson) {
    writeFileSync(join(distDir, "assets/identity-pool.json"), identityPoolJson, "utf8");
  }

  return { distDir, worldHash, manifest, globalChunk, chunks };
}
