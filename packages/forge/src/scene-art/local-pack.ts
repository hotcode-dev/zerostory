import { existsSync, readFileSync, realpathSync } from "node:fs";
import { extname, isAbsolute, resolve, sep } from "node:path";
import { type AssetPackManifest, AssetPackManifestSchema } from "@zerostory/schema";
import { sanitizeSvg } from "../svg-sanitizer.ts";
import type { CompiledSceneAsset } from "./types.ts";

const MAX_WEBP_BYTES = 512 * 1024;

function assertRelativeNoTraversal(relPath: string, label: string): void {
  if (!relPath || isAbsolute(relPath)) {
    throw new Error(`Invalid ${label}: must be a relative path (${relPath})`);
  }
  const segments = relPath.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) {
    throw new Error(`Invalid ${label}: path traversal ("..") is not allowed (${relPath})`);
  }
}

function assertWebpMagicAndSize(buf: Buffer, entryPath: string): void {
  if (buf.byteLength > MAX_WEBP_BYTES) {
    throw new Error(
      `WebP scene asset "${entryPath}" exceeds ${MAX_WEBP_BYTES} byte limit (${buf.byteLength} bytes)`,
    );
  }
  if (
    buf.byteLength < 12 ||
    buf.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buf.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    throw new Error(`Invalid WebP binary header for scene asset "${entryPath}"`);
  }
}

export interface LoadedLocalScenePack {
  manifest: AssetPackManifest;
  resolveScene(bgTag: string): CompiledSceneAsset;
}

export function loadLocalScenePack(packPath: string, worldDir: string): LoadedLocalScenePack {
  assertRelativeNoTraversal(packPath, "sceneArt.packPath");

  const realWorldDir = realpathSync(resolve(worldDir));
  const candidatePackRoot = resolve(realWorldDir, packPath);
  if (!existsSync(candidatePackRoot)) {
    throw new Error(`Scene pack directory does not exist: ${candidatePackRoot}`);
  }

  const realPackRoot = realpathSync(candidatePackRoot);
  if (realPackRoot !== realWorldDir && !realPackRoot.startsWith(realWorldDir + sep)) {
    throw new Error(`Scene pack path escapes worldDir: ${packPath}`);
  }

  const manifestFile = resolve(realPackRoot, "pack.json");
  if (!existsSync(manifestFile)) {
    throw new Error(`Missing pack.json in scene pack: ${realPackRoot}`);
  }
  const realManifestFile = realpathSync(manifestFile);
  if (!realManifestFile.startsWith(realPackRoot + sep)) {
    throw new Error(`pack.json symlink escapes pack root: ${realPackRoot}`);
  }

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

    assertRelativeNoTraversal(entry.path, `pack entry "${bgTag}"`);
    const candidateTarget = resolve(realPackRoot, entry.path);
    if (!existsSync(candidateTarget)) {
      throw new Error(`Scene pack entry file not found for "${bgTag}": ${entry.path}`);
    }

    const realTarget = realpathSync(candidateTarget);
    if (!realTarget.startsWith(realPackRoot + sep)) {
      throw new Error(`Scene pack entry "${bgTag}" escapes pack root: ${entry.path}`);
    }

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
    assertWebpMagicAndSize(buf, entry.path);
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
