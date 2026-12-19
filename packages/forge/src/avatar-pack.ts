import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import {
  type AvatarAssetManifest,
  type AvatarPackManifest,
  AvatarPackManifestSchema,
} from "@zerostory/schema";
import { assertWebpMagicAndSize, confinePackEntry, confinePackRoot } from "./asset-pack.ts";

export interface LoadedAvatarPack {
  packManifest: AvatarPackManifest;
  assetManifest: Extract<AvatarAssetManifest, { mode: "pack" }>;
  files: Map<string, Buffer>;
  contentHash: string;
}

export function loadLocalAvatarPack(packPath: string, worldDir: string): LoadedAvatarPack {
  const { realPackRoot, realManifestFile } = confinePackRoot(packPath, worldDir, "avatar.packPath");

  const rawManifest = JSON.parse(readFileSync(realManifestFile, "utf8")) as unknown;
  const parsed = AvatarPackManifestSchema.safeParse(rawManifest);
  if (!parsed.success) {
    throw new Error(`Invalid avatar pack.json in ${realPackRoot}: ${parsed.error.message}`);
  }

  const packManifest = parsed.data;
  if (packManifest.width !== packManifest.height) {
    throw new Error(
      `Avatar pack "${packManifest.id}" must use a 1:1 square aspect ratio (got ${packManifest.width}x${packManifest.height})`,
    );
  }

  const files = new Map<string, Buffer>();
  const exportedEntries: Record<string, { path: string }> = {};
  const hasher = createHash("sha256");
  hasher.update(
    JSON.stringify({
      id: packManifest.id,
      width: packManifest.width,
      height: packManifest.height,
      pixelated: packManifest.pixelated,
      license: packManifest.license,
    }),
  );

  for (const key of Object.keys(packManifest.entries).sort()) {
    const entry = packManifest.entries[key];
    if (!entry) continue;

    const realTarget = confinePackEntry(entry.path, realPackRoot, key);
    const ext = extname(realTarget).toLowerCase();
    if (ext !== ".webp") {
      throw new Error(`Expected .webp file for avatar entry "${key}", got ${entry.path}`);
    }

    const buf = readFileSync(realTarget);
    assertWebpMagicAndSize(buf, entry.path, "avatar asset");

    const safeFileName = `${key.replace(/[^a-zA-Z0-9_-]/g, "_")}.webp`;
    const exportedRelPath = `assets/avatars/${safeFileName}`;
    files.set(safeFileName, buf);
    exportedEntries[key] = { path: exportedRelPath };

    hasher.update(`|${key}:${safeFileName}|`);
    hasher.update(buf);
  }

  return {
    packManifest,
    assetManifest: {
      mode: "pack",
      format: "webp",
      pixelated: packManifest.pixelated,
      entries: exportedEntries,
    },
    files,
    contentHash: hasher.digest("hex").slice(0, 16),
  };
}
