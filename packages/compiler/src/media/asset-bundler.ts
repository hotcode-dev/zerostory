import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, join } from "node:path";
import {
  type AnyCharacterAssetManifest,
  AnyCharacterPackManifestSchema,
  type AssetManifestEntry,
  type CharacterAssetEntry,
  type CharacterFormat,
  type CharacterRigAssetPart,
  type CharacterRigAssetRef,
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

const IMAGE_EXTS: Record<string, CharacterFormat> = {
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
  characterManifest?: AnyCharacterAssetManifest;
  characterManifests: Record<string, AnyCharacterAssetManifest>;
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

  // 3. Static character packs (MC + optional named characterProfiles)
  const bundleCharacterPack = (
    charRelDir: string,
    outPrefix: string,
    labelPrefix: string,
    required: boolean,
    configLabel: string,
  ): AnyCharacterAssetManifest | undefined => {
    let manifest: AnyCharacterAssetManifest | undefined;
    const charAbsDir = join(worldDir, charRelDir);
    if (existsSync(charAbsDir)) {
      try {
        const safeCharRoot = confinePath(worldDir, charRelDir, `${configLabel} pack`);
        const packJsonPath = join(safeCharRoot, "pack.json");

        const bundleSinglePart = (
          relPath: string,
          label: string,
          fmt: CharacterFormat,
          pixelated: boolean,
        ): CharacterRigAssetRef => {
          const absFile = confinePackEntry(relPath, safeCharRoot, label);
          const rawBuf = readFileSync(absFile);
          let outBuf: Buffer;
          let width: number;
          let height: number;
          if (fmt === "svg") {
            const sanitized = sanitizeSvg(rawBuf.toString("utf8"), {
              maxBytes: media.maxSvgBytes,
              maxElements: media.maxSvgElements,
            });
            if (!sanitized.ok) {
              throw new Error(`Character "${label}" failed SVG sanitization: ${sanitized.reason}`);
            }
            for (const warn of sanitized.warnings) {
              diagnostics.push({
                severity: "warning",
                tier: 1,
                code: warn.code,
                entityId: `${labelPrefix}:${label}`,
                file: `${charRelDir}/${relPath}`,
                message: warn.message,
              });
            }
            outBuf = Buffer.from(sanitized.svg, "utf8");
            width = sanitized.width;
            height = sanitized.height;
          } else {
            const probed = probeImageBuffer(rawBuf, fmt as ProbedImageFormat, {
              maxBytes: media.maxRasterBytes,
              maxDimension: media.maxImageDimension,
              maxPixels: media.maxImagePixels,
            });
            outBuf = rawBuf;
            width = probed.width;
            height = probed.height;
          }
          const outPath = `${outPrefix}/${relPath.replace(/^[/\\]+/, "")}`;
          files.set(outPath, outBuf);
          return {
            path: outPath,
            format: fmt,
            width,
            height,
            pixelated,
            bytes: outBuf.byteLength,
            sha256: sha256Hex(outBuf),
          };
        };

        if (existsSync(packJsonPath)) {
          const safePackJson = confinePath(safeCharRoot, "pack.json", `${configLabel} pack.json`);
          const parsed = AnyCharacterPackManifestSchema.parse(
            JSON.parse(readFileSync(safePackJson, "utf8")),
          );

          if (parsed.schemaVersion === 2) {
            const compiledParts: Record<string, CharacterRigAssetPart[]> = {};
            for (const [slotId, partList] of Object.entries(parsed.parts)) {
              compiledParts[slotId] = partList.map((part) => {
                const asset = bundleSinglePart(
                  part.path,
                  `${slotId}/${part.id}`,
                  parsed.format,
                  parsed.pixelated,
                );
                const compiledVariants: Record<string, CharacterRigAssetRef> = {};
                if (part.variants) {
                  for (const [varId, varPath] of Object.entries(part.variants)) {
                    compiledVariants[varId] = bundleSinglePart(
                      varPath,
                      `${slotId}/${part.id}:${varId}`,
                      parsed.format,
                      parsed.pixelated,
                    );
                  }
                }
                return {
                  id: part.id,
                  asset,
                  ...(part.variants ? { variants: compiledVariants } : {}),
                  ...(part.anchors ? { anchors: part.anchors } : {}),
                };
              });
            }
            manifest = {
              schemaVersion: 2,
              canvas: parsed.canvas,
              pixelated: parsed.pixelated,
              slots: parsed.slots,
              parts: compiledParts,
            };
            files.set(
              `${outPrefix}/pack.json`,
              Buffer.from(JSON.stringify(manifest, null, 2), "utf8"),
            );
          } else {
            const rootFormat = parsed.format;
            const rootPixelated = parsed.pixelated ?? false;
            const compiledEntries: Record<string, CharacterAssetEntry> = {};
            for (const [key, entry] of Object.entries(parsed.entries)) {
              const ext = extname(entry.path).toLowerCase();
              const format = entry.format ?? rootFormat ?? IMAGE_EXTS[ext];
              if (!format) {
                throw new Error(
                  `Cannot infer image format for character entry "${key}" (${entry.path}).`,
                );
              }
              compiledEntries[key] = bundleSinglePart(
                entry.path,
                key,
                format,
                entry.pixelated ?? rootPixelated,
              );
            }
            if (Object.keys(compiledEntries).length > 0) {
              manifest = { entries: compiledEntries };
              files.set(
                `${outPrefix}/pack.json`,
                Buffer.from(JSON.stringify(manifest, null, 2), "utf8"),
              );
            }
          }
        } else {
          // Synthesize single "default" entry if default.<ext> exists
          for (const fileName of readdirSync(safeCharRoot).sort()) {
            const ext = extname(fileName).toLowerCase();
            const fmt = IMAGE_EXTS[ext];
            if (fmt && stemOf(fileName) === "default") {
              const ref = bundleSinglePart(fileName, "default", fmt, false);
              manifest = { entries: { default: ref } };
              files.set(
                `${outPrefix}/pack.json`,
                Buffer.from(JSON.stringify(manifest, null, 2), "utf8"),
              );
              break;
            }
          }
        }
      } catch (err) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "INVALID_CHARACTER_PACK",
          file: charRelDir,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if (required && !manifest) {
      const alreadyErrored = diagnostics.some(
        (d) => d.code === "INVALID_CHARACTER_PACK" && d.file === charRelDir,
      );
      if (!alreadyErrored) {
        diagnostics.push({
          severity: "warning",
          tier: 1,
          code: "MISSING_CHARACTER_PACK",
          file: `${charRelDir}/pack.json`,
          message: `${configLabel} is enabled, but no character pack was found at "${charRelDir}/pack.json" (or "${charRelDir}/default.<ext>").`,
        });
      }
    }

    return manifest;
  };

  const characterManifest = bundleCharacterPack(
    world.character?.packPath ?? "assets/characters",
    "assets/characters",
    "character",
    Boolean(world.character),
    "world.character",
  );

  const characterManifests: Record<string, AnyCharacterAssetManifest> = {};
  if (world.characterProfiles) {
    for (const [profileId, profileCfg] of Object.entries(world.characterProfiles)) {
      const relDir = profileCfg.packPath ?? `assets/characters/${profileId}`;
      const bundled = bundleCharacterPack(
        relDir,
        `assets/characters/${profileId}`,
        `character:${profileId}`,
        true,
        `world.characterProfiles.${profileId}`,
      );
      if (bundled) {
        characterManifests[profileId] = bundled;
      }
    }
  }

  return { assets, files, characterManifest, characterManifests, diagnostics };
}
