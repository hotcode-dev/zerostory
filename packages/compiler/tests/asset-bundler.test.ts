import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldSourceConfigSchema } from "@zerostory/schema";
import { bundleWorldAssets } from "../src/media/asset-bundler.ts";

const tempDirs: string[] = [];

function makeWorldDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "zs-bundler-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function minimalWorld() {
  return WorldSourceConfigSchema.parse({
    sourceSchemaVersion: 3,
    slug: "bundle-world",
    title: "Bundle World",
    defaultLocale: "en",
    locales: ["en"],
    ticksPerPhase: 3,
    maxPhase: 2,
    chunkStrategy: "by_phase",
    chunks: [{ id: "c1" }],
    stats: [{ id: "hp", label: "Health", initial: 50, min: 0, max: 100 }],
    endings: [
      {
        id: "win",
        title: "Win",
        epilogue: "Done",
        priority: 1,
        category: "rescue",
        bgTag: "bg",
        condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 1 },
      },
    ],
    fallbackEndingId: "win",
  });
}

// Minimal header-valid PNG (128x128) — same fixture trick as source-loader.test.ts.
function minimalPng(): Buffer {
  const png = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
  png.writeUInt32BE(13, 8);
  png.write("IHDR", 12, "ascii");
  png.writeUInt32BE(128, 16);
  png.writeUInt32BE(128, 20);
  return png;
}

// Header-valid MP3 per probeAudioBuffer (ID3 prefix, >= 3 bytes).
function minimalMp3(): Buffer {
  return Buffer.concat([Buffer.from("ID3"), Buffer.alloc(12)]);
}

function writeAsset(dir: string, rel: string, data: Buffer | string): void {
  const full = join(dir, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, data);
}

describe("asset-bundler DUPLICATE_ASSET_TAG claims", () => {
  test("scene stem collision across extensions keeps the first file and errors on the second", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/scenes/bg_main.png", minimalPng());
    // Sorts after bg_main.png; never read because the claim fails first.
    writeAsset(dir, "assets/scenes/bg_main.svg", "not-really-an-svg");

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        tier: 1,
        code: "DUPLICATE_ASSET_TAG",
        entityId: "bg_main",
        file: "assets/scenes/bg_main.svg",
        message: 'Duplicate asset tag "bg_main" conflicts with "assets/scenes/bg_main.png".',
      },
    ]);
    expect(result.assets.bg_main?.kind).toBe("image");
    expect(result.assets.bg_main?.format).toBe("png");
    expect([...result.files.keys()]).toEqual(["assets/scenes/bg_main.png"]);
  });

  test("audio stem collision keeps the first file and errors on the second without probing it", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/audio/sfx.mp3", minimalMp3());
    // Garbage content: if the claim did NOT skip before readFileSync/probe,
    // an INVALID_AUDIO_ASSET diagnostic would surface instead.
    writeAsset(dir, "assets/audio/sfx.wav", "garbage-not-a-wav");

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        tier: 1,
        code: "DUPLICATE_ASSET_TAG",
        entityId: "sfx",
        file: "assets/audio/sfx.wav",
        message: 'Duplicate asset tag "sfx" conflicts with "assets/audio/sfx.mp3".',
      },
    ]);
    expect(result.assets.sfx?.kind).toBe("audio");
    expect([...result.files.keys()]).toEqual(["assets/audio/sfx.mp3"]);
  });

  test("cross-directory collision: audio loop reports the scene claim as the conflict", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/scenes/amb.png", minimalPng());
    writeAsset(dir, "assets/audio/amb.mp3", "garbage-never-probed");

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        tier: 1,
        code: "DUPLICATE_ASSET_TAG",
        entityId: "amb",
        file: "assets/audio/amb.mp3",
        message: 'Duplicate asset tag "amb" conflicts with "assets/scenes/amb.png".',
      },
    ]);
    expect(result.assets.amb?.kind).toBe("image");
    expect([...result.files.keys()]).toEqual(["assets/scenes/amb.png"]);
  });

  test("unique tags across scenes and audio bundle cleanly with no duplicate diagnostics", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/scenes/bg_a.png", minimalPng());
    writeAsset(dir, "assets/scenes/bg_b.png", minimalPng());
    writeAsset(dir, "assets/audio/theme.mp3", minimalMp3());

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([]);
    expect(Object.keys(result.assets).sort()).toEqual(["bg_a", "bg_b", "theme"]);
    expect([...result.files.keys()].sort()).toEqual([
      "assets/audio/theme.mp3",
      "assets/scenes/bg_a.png",
      "assets/scenes/bg_b.png",
    ]);
  });
});

// SVG with one disallowed attribute: sanitizes fine but emits SVG_STRIPPED_ATTR.
const SVG_WITH_DISALLOWED_ATTR = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64">' +
    '<rect width="64" height="64" class="hero" fill="#fff"/></svg>',
  "utf8",
);

describe("asset-bundler error diagnostics (pushAssetError)", () => {
  test("corrupt scene image surfaces INVALID_IMAGE_ASSET with entityId and file", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/scenes/broken.png", "not-a-png");

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        tier: 1,
        code: "INVALID_IMAGE_ASSET",
        entityId: "broken",
        file: "assets/scenes/broken.png",
        message: "Invalid or corrupt PNG binary header.",
      },
    ]);
    expect(result.assets).toEqual({});
    expect([...result.files.keys()]).toEqual([]);
  });

  test("corrupt audio file surfaces INVALID_AUDIO_ASSET with entityId and file", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/audio/broken.mp3", "not-an-mp3");

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        tier: 1,
        code: "INVALID_AUDIO_ASSET",
        entityId: "broken",
        file: "assets/audio/broken.mp3",
        message: "Invalid MP3 header (expected ID3 tag or MPEG frame sync).",
      },
    ]);
    expect(result.assets).toEqual({});
    expect([...result.files.keys()]).toEqual([]);
  });

  test("character pack probe failure surfaces INVALID_CHARACTER_PACK without entityId", () => {
    const dir = makeWorldDir();
    // Synthesized "default" entry: probe throws inside bundleSinglePart and the
    // outer catch reports the whole pack (no entityId on this diagnostic).
    writeAsset(dir, "assets/characters/default.png", "not-a-png");

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "error",
        tier: 1,
        code: "INVALID_CHARACTER_PACK",
        file: "assets/characters",
        message: "Invalid or corrupt PNG binary header.",
      },
    ]);
    expect(result.diagnostics[0]).not.toHaveProperty("entityId");
    expect(result.characterManifest).toBeUndefined();
    expect([...result.files.keys()]).toEqual([]);
  });
});

describe("asset-bundler SVG warning diagnostics (pushSvgWarnings)", () => {
  test("scene SVG with disallowed attribute warns with the scene tag and relSource", () => {
    const dir = makeWorldDir();
    // 64x64 matches the default 1:1 sceneAspect, so no aspect diagnostic fires.
    writeAsset(dir, "assets/scenes/logo.svg", SVG_WITH_DISALLOWED_ATTR);

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        tier: 1,
        code: "SVG_STRIPPED_ATTR",
        entityId: "logo",
        file: "assets/scenes/logo.svg",
        message: 'Stripped disallowed attribute "class" on <rect>.',
      },
    ]);
    expect(result.assets.logo?.kind).toBe("image");
    expect([...result.files.keys()]).toEqual(["assets/scenes/logo.svg"]);
  });

  test("character pack SVG with disallowed attribute warns with labelPrefix:label entityId", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/characters/default.svg", SVG_WITH_DISALLOWED_ATTR);

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([
      {
        severity: "warning",
        tier: 1,
        code: "SVG_STRIPPED_ATTR",
        entityId: "character:default",
        file: "assets/characters/default.svg",
        message: 'Stripped disallowed attribute "class" on <rect>.',
      },
    ]);
    expect(result.characterManifest).toMatchObject({
      entries: {
        default: { path: "assets/characters/default.svg" },
      },
    });
    expect([...result.files.keys()].sort()).toEqual([
      "assets/characters/default.svg",
      "assets/characters/pack.json",
    ]);
  });
});

describe("asset-bundler raster probe output (resolveRasterOutput)", () => {
  test("character pack default.png bundles with probed dimensions", () => {
    const dir = makeWorldDir();
    writeAsset(dir, "assets/characters/default.png", minimalPng());

    const result = bundleWorldAssets(dir, minimalWorld());

    expect(result.diagnostics).toEqual([]);
    expect(result.characterManifest).toMatchObject({
      entries: {
        default: {
          path: "assets/characters/default.png",
          format: "png",
          width: 128,
          height: 128,
          pixelated: false,
          bytes: 33,
        },
      },
    });
    expect([...result.files.keys()].sort()).toEqual([
      "assets/characters/default.png",
      "assets/characters/pack.json",
    ]);
  });
});
