import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { type AssetPackManifest, AssetPackManifestSchema } from "@zerostory/schema";
import { assertWebpMagicAndSize, confinePackEntry, confinePackRoot } from "../asset-pack.ts";
import { sanitizeSvg } from "../svg-sanitizer.ts";
import type { CompiledSceneAsset } from "./types.ts";

export interface LoadedLocalScenePack {
  manifest: AssetPackManifest;
  resolveScene(bgTag: string): CompiledSceneAsset;
}

export function loadLocalScenePack(packPath: string, worldDir: string): LoadedLocalScenePack {
  const { realPackRoot, realManifestFile } = confinePackRoot(
    packPath,
    worldDir,
    "sceneArt.packPath",
  );

  const rawManifest = JSON.parse(readFileSync(realManifestFile, "utf8")) as unknown;
  const parsed = AssetPackManifestSchema.safeParse(rawManifest);
  if (!parsed.success) {
    throw new Error(`Invalid pack.json in ${realPackRoot}: ${parsed.error.message}`);
  }

  const manifest = parsed.data;
  if (manifest.width !== manifest.height * 2) {
    throw new Error(
      `Scene pack "${manifest.id}" must use a 2:1 aspect ratio (got ${manifest.width}x${manifest.height})`,
    );
  }

  const resolveScene = (bgTag: string): CompiledSceneAsset => {
    const entry = manifest.entries[bgTag] ?? manifest.entries.default;
    if (!entry) {
      throw new Error(
        `Scene pack "${manifest.id}" is missing mapping for bgTag "${bgTag}" (and no "default" fallback entry)`,
      );
    }

    const realTarget = confinePackEntry(entry.path, realPackRoot, bgTag);
    const ext = extname(realTarget).toLowerCase();
    if (manifest.format === "svg") {
      if (ext !== ".svg") {
        throw new Error(`Expected .svg file for "${bgTag}", got ${entry.path}`);
      }
      const rawSvg = readFileSync(realTarget, "utf8");
      const sanitized = sanitizeSvg(rawSvg, {
        width: manifest.width,
        height: manifest.height,
      });
      if (!sanitized.ok) {
        throw new Error(`Scene pack SVG "${bgTag}" failed sanitization: ${sanitized.reason}`);
      }
      return {
        buffer: sanitized.svg,
        format: "svg",
        width: sanitized.width,
        height: sanitized.height,
        pixelated: manifest.pixelated,
      };
    }

    if (ext !== ".webp") {
      throw new Error(`Expected .webp file for "${bgTag}", got ${entry.path}`);
    }
    const buf = readFileSync(realTarget);
    assertWebpMagicAndSize(buf, entry.path, "scene asset");
    return {
      buffer: buf,
      format: "webp",
      width: manifest.width,
      height: manifest.height,
      pixelated: manifest.pixelated,
    };
  };

  return { manifest, resolveScene };
}
