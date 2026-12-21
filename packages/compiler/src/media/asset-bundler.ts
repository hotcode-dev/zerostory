import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, join } from "node:path";
import {
  type AssetManifestEntry,
  type AvatarAssetEntry,
  type AvatarAssetManifest,
  type AvatarFormat,
  AvatarPackManifestSchema,
  type HarnessDiagnostic,
  type SceneMediaConfig,
  SceneMediaConfigSchema,
  type WorldSourceConfig,
} from "@zerostory/schema";
import { confinePackEntry, confinePath } from "../fs-security.ts";
import {
  type ProbedAudioFormat,
  type ProbedImageFormat,
  probeAudioBuffer,
  probeImageBuffer,
} from "./image-probe.ts";
import { sanitizeSvg } from "./svg-sanitizer.ts";

const IMAGE_EXTS: Record<string, AvatarFormat> = {
  ".svg": "svg",
  ".webp": "webp",
  ".png": "png",
  ".jpg": "jpeg",
  ".jpeg": "jpeg",
};

const AUDIO_EXTS: Record<string, ProbedAudioFormat> = {
  ".mp3": "mp3",
  ".ogg": "ogg",
  ".wav": "wav",
};

export interface BundledAssetsResult {
  assets: Record<string, AssetManifestEntry>;
  files: Map<string, Buffer>;
  avatarManifest?: AvatarAssetManifest;
  diagnostics: HarnessDiagnostic[];
}

function sha256Hex(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function stemOf(filename: string): string {
  return basename(filename, extname(filename));
}

export function bundleWorldAssets(
  worldDir: string,
  world: WorldSourceConfig,
  options: { strict?: boolean } = {},
): BundledAssetsResult {
  const media: SceneMediaConfig = world.media ?? SceneMediaConfigSchema.parse({});
  const assets: Record<string, AssetManifestEntry> = {};
  const files = new Map<string, Buffer>();
  const diagnostics: HarnessDiagnostic[] = [];
  const seenStems = new Map<string, string>();

  // 1. Direct scene assets in assets/scenes/
  const scenesDir = join(worldDir, "assets/scenes");
  if (existsSync(scenesDir)) {
    const safeScenesDir = confinePath(worldDir, "assets/scenes", "assets/scenes");
    const targetAspect = media.sceneAspect.width / media.sceneAspect.height;

    for (const fileName of readdirSync(safeScenesDir).sort()) {
      const ext = extname(fileName).toLowerCase();
      const format = IMAGE_EXTS[ext];
      if (!format) continue;

      const tag = stemOf(fileName);
      const relSource = `assets/scenes/${fileName}`;
      if (seenStems.has(tag)) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "DUPLICATE_ASSET_TAG",
          entityId: tag,
          file: relSource,
          message: `Duplicate asset tag "${tag}" conflicts with "${seenStems.get(tag)}".`,
        });
        continue;
      }
      seenStems.set(tag, relSource);

      try {
        const absPath = confinePath(worldDir, relSource, relSource);
        const rawBuf = readFileSync(absPath);
        let outBuf: Buffer;
        let width: number;
        let height: number;

        if (format === "svg") {
          const sanitized = sanitizeSvg(rawBuf.toString("utf8"), {
            maxBytes: media.maxSvgBytes,
            maxElements: media.maxSvgElements,
          });
          if (!sanitized.ok) {
            diagnostics.push({
              severity: "error",
              tier: 1,
              code: sanitized.code,
              entityId: tag,
              file: relSource,
              message: sanitized.reason,
            });
            continue;
          }
          for (const warn of sanitized.warnings) {
            diagnostics.push({
              severity: "warning",
              tier: 1,
              code: warn.code,
              entityId: tag,
              file: relSource,
              message: warn.message,
            });
          }
          outBuf = Buffer.from(sanitized.svg, "utf8");
          width = sanitized.width;
          height = sanitized.height;
        } else {
          const probed = probeImageBuffer(rawBuf, format as ProbedImageFormat, {
            maxBytes: media.maxRasterBytes,
            maxDimension: media.maxImageDimension,
            maxPixels: media.maxImagePixels,
          });
          outBuf = rawBuf;
          width = probed.width;
          height = probed.height;
        }

        const actualAspect = width / height;
        const relDiff = Math.abs(actualAspect - targetAspect) / targetAspect;
        if (relDiff > media.sceneAspect.tolerance) {
          diagnostics.push({
            severity: options.strict ? "error" : "warning",
            tier: 1,
            code: "SCENE_ASPECT_MISMATCH",
            entityId: tag,
            file: relSource,
            message: `Scene "${tag}" (${width}x${height}, ratio ${actualAspect.toFixed(2)}) exceeds ${media.sceneAspect.width}:${media.sceneAspect.height} ± ${(media.sceneAspect.tolerance * 100).toFixed(0)}% tolerance.`,
            hint: `Supply a ${media.sceneAspect.width}:${media.sceneAspect.height} image or adjust media.sceneAspect in world.json.`,
          });
        }

        const outPath = `assets/scenes/${tag}${ext === ".jpg" ? ".jpeg" : ext}`;
        assets[tag] = {
          kind: "image",
          path: outPath,
          format,
          width,
          height,
          bytes: outBuf.byteLength,
          sha256: sha256Hex(outBuf),
          ...(media.pixelated ? { pixelated: true } : {}),
        };
        files.set(outPath, outBuf);
      } catch (err) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "INVALID_IMAGE_ASSET",
          entityId: tag,
          file: relSource,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // 2. Direct audio assets in assets/audio/
  const audioDir = join(worldDir, "assets/audio");
  if (existsSync(audioDir)) {
    const safeAudioDir = confinePath(worldDir, "assets/audio", "assets/audio");
    for (const fileName of readdirSync(safeAudioDir).sort()) {
      const ext = extname(fileName).toLowerCase();
      const format = AUDIO_EXTS[ext];
      if (!format) continue;

      const tag = stemOf(fileName);
      const relSource = `assets/audio/${fileName}`;
      if (seenStems.has(tag)) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "DUPLICATE_ASSET_TAG",
          entityId: tag,
          file: relSource,
          message: `Duplicate asset tag "${tag}" conflicts with "${seenStems.get(tag)}".`,
        });
        continue;
      }
      seenStems.set(tag, relSource);

      try {
        const absPath = confinePath(worldDir, relSource, relSource);
        const rawBuf = readFileSync(absPath);
        const probed = probeAudioBuffer(rawBuf, format, media.maxAudioBytes);
        const outPath = `assets/audio/${fileName}`;
        const loop =
          world.audio?.tracks?.[tag]?.loop ??
          world.audio?.generator?.tracks.find((t) => t.tag === tag)?.loop;
        assets[tag] = {
          kind: "audio",
          path: outPath,
          format: probed.format,
          bytes: probed.bytes,
          sha256: sha256Hex(rawBuf),
          ...(loop !== undefined ? { loop } : {}),
        };
        files.set(outPath, rawBuf);
      } catch (err) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "INVALID_AUDIO_ASSET",
          entityId: tag,
          file: relSource,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // 3. Static avatar pack in assets/avatars/ (or world.avatar.packPath)
  let avatarManifest: AvatarAssetManifest | undefined;
  const avatarRelDir = world.avatar?.packPath ?? "assets/avatars";
  const avatarAbsDir = join(worldDir, avatarRelDir);
  if (existsSync(avatarAbsDir)) {
    try {
      const safeAvatarRoot = confinePath(worldDir, avatarRelDir, "avatar pack");
      const packJsonPath = join(safeAvatarRoot, "pack.json");
      let sourceEntries: Record<
        string,
        {
          path: string;
          format?: AvatarFormat;
          width?: number;
          height?: number;
          pixelated?: boolean;
        }
      > = {};
      let rootFormat: AvatarFormat | undefined;
      let rootPixelated = false;

      if (existsSync(packJsonPath)) {
        const safePackJson = confinePath(safeAvatarRoot, "pack.json", "avatar pack.json");
        const parsed = AvatarPackManifestSchema.parse(
          JSON.parse(readFileSync(safePackJson, "utf8")),
        );
        sourceEntries = parsed.entries;
        rootFormat = parsed.format;
        rootPixelated = parsed.pixelated ?? false;
      } else {
        // Synthesize single "default" entry if default.<ext> exists
        for (const fileName of readdirSync(safeAvatarRoot).sort()) {
          const ext = extname(fileName).toLowerCase();
          const fmt = IMAGE_EXTS[ext];
          if (fmt && stemOf(fileName) === "default") {
            sourceEntries = { default: { path: fileName, format: fmt } };
            break;
          }
        }
      }

      const compiledEntries: Record<string, AvatarAssetEntry> = {};
      for (const [key, entry] of Object.entries(sourceEntries)) {
        const absFile = confinePackEntry(entry.path, safeAvatarRoot, key);
        const ext = extname(entry.path).toLowerCase();
        const format = entry.format ?? rootFormat ?? IMAGE_EXTS[ext];
        if (!format) {
          throw new Error(`Cannot infer image format for avatar entry "${key}" (${entry.path}).`);
        }

        const rawBuf = readFileSync(absFile);
        let outBuf: Buffer;
        let width: number;
        let height: number;

        if (format === "svg") {
          const sanitized = sanitizeSvg(rawBuf.toString("utf8"), {
            maxBytes: media.maxSvgBytes,
            maxElements: media.maxSvgElements,
          });
          if (!sanitized.ok) {
            throw new Error(`Avatar "${key}" failed SVG sanitization: ${sanitized.reason}`);
          }
          for (const warn of sanitized.warnings) {
            diagnostics.push({
              severity: "warning",
              tier: 1,
              code: warn.code,
              entityId: `avatar:${key}`,
              file: `${avatarRelDir}/${entry.path}`,
              message: warn.message,
            });
          }
          outBuf = Buffer.from(sanitized.svg, "utf8");
          width = sanitized.width;
          height = sanitized.height;
        } else {
          const probed = probeImageBuffer(rawBuf, format as ProbedImageFormat, {
            maxBytes: media.maxRasterBytes,
            maxDimension: media.maxImageDimension,
            maxPixels: media.maxImagePixels,
          });
          outBuf = rawBuf;
          width = probed.width;
          height = probed.height;
        }

        const outPath = `assets/avatars/${entry.path.replace(/^[/\\]+/, "")}`;
        compiledEntries[key] = {
          path: outPath,
          format,
          width,
          height,
          pixelated: entry.pixelated ?? rootPixelated,
          bytes: outBuf.byteLength,
          sha256: sha256Hex(outBuf),
        };
        files.set(outPath, outBuf);
      }

      if (Object.keys(compiledEntries).length > 0) {
        avatarManifest = { entries: compiledEntries };
        files.set(
          "assets/avatars/pack.json",
          Buffer.from(JSON.stringify(avatarManifest, null, 2), "utf8"),
        );
      }
    } catch (err) {
      diagnostics.push({
        severity: "error",
        tier: 1,
        code: "INVALID_AVATAR_PACK",
        file: avatarRelDir,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { assets, files, avatarManifest, diagnostics };
}
