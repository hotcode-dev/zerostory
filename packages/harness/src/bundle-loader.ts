import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  AnyCharacterAssetManifest,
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

  let characterPack: AnyCharacterAssetManifest | undefined;
  if (manifest.characterPack?.path) {
    const charPath = join(distDir, manifest.characterPack.path);
    if (existsSync(charPath)) {
      characterPack = JSON.parse(readFileSync(charPath, "utf8")) as AnyCharacterAssetManifest;
    }
  }

  let characterPacks: Record<string, AnyCharacterAssetManifest> | undefined;
  if (manifest.characterPacks) {
    const loaded: Record<string, AnyCharacterAssetManifest> = {};
    for (const [profileId, ref] of Object.entries(manifest.characterPacks)) {
      const profilePath = join(distDir, ref.path);
      if (existsSync(profilePath)) {
        loaded[profileId] = JSON.parse(
          readFileSync(profilePath, "utf8"),
        ) as AnyCharacterAssetManifest;
      }
    }
    if (Object.keys(loaded).length > 0) {
      characterPacks = loaded;
    }
  }

  return {
    manifest,
    globalChunk,
    chunks,
    locales,
    identityPool,
    characterPack,
    ...(characterPacks ? { characterPacks } : {}),
  };
}
