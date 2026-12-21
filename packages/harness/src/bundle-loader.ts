import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  GlobalChunk,
  IdentityPool,
  LocaleChunk,
  StoryletChunk,
  WorldManifest,
} from "@zerostory/schema";
import type { WorldBundleData } from "./static-validator.ts";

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
  if (manifest.identityPool?.path) {
    const identityPath = join(distDir, manifest.identityPool.path);
    if (existsSync(identityPath)) {
      identityPool = JSON.parse(readFileSync(identityPath, "utf8")) as IdentityPool;
    }
  }

  return { manifest, globalChunk, chunks, locales, identityPool };
}
