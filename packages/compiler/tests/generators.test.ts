import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CharacterMoodSchema,
  CharacterPackManifestSchema,
  IdentityPoolSchema,
  WorldSourceConfigSchema,
} from "@zerostory/schema";
import { generateDicebearCharacters } from "../src/generators/dicebear-characters.ts";
import { generateIdentityPool } from "../src/generators/identity-pool.ts";
import { generateSfxAssets, synthesizeWavBuffer } from "../src/generators/sfx-synth.ts";
import { bundleWorldAssets } from "../src/media/asset-bundler.ts";
import { probeAudioBuffer } from "../src/media/image-probe.ts";

const tempDirs: string[] = [];

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "zs-gen-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sampleWorld() {
  return WorldSourceConfigSchema.parse({
    sourceSchemaVersion: 3,
    slug: "gen-world",
    title: "Gen World",
    defaultLocale: "en",
    locales: ["en", "th"],
    ticksPerPhase: 3,
    maxPhase: 2,
    chunkStrategy: "by_phase",
    chunks: [{ id: "c1" }],
    stats: [{ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }],
    axes: [{ id: "grit", label: "Grit", initial: 0, min: -10, max: 10 }],
    endings: [
      {
        id: "e1",
        title: "End",
        epilogue: "Done",
        priority: 1,
        category: "rescue",
        bgTag: "bg",
        condition: { op: "cmp_phase", cmp: "gte", value: 1 },
      },
    ],
    fallbackEndingId: "e1",
    archetypes: [{ id: "a1", title: "A1", priority: 1 }],
    character: {
      generator: { kind: "dicebear", styleId: "open-peeps", seed: "keeper-01", variants: 1 },
      defaultMood: "neutral",
      moodRules: [],
    },
    identity: {
      weighting: "population",
      countries: ["TH", "JP"],
      enableProseTokens: false,
    },
  });
}

describe("generators", () => {
  test("generateDicebearCharacters emits sanitized SVGs and valid pack.json", async () => {
    const dir = makeTemp();
    const res = await generateDicebearCharacters(dir, sampleWorld());
    expect(existsSync(res.packManifestPath)).toBe(true);
    const manifest = CharacterPackManifestSchema.parse(
      JSON.parse(readFileSync(res.packManifestPath, "utf8")),
    );
    expect(manifest.format).toBe("svg");
    expect(manifest.entries.default).toBeDefined();
    expect(manifest.entries.adult_neutral).toBeDefined();
    const neutralPath = manifest.entries.adult_neutral?.path ?? "";
    const svg = readFileSync(join(res.outDir, neutralPath), "utf8");
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("<script");

    // The default generation mood set derives from the canonical
    // CharacterMoodSchema (single source of truth): exactly one adult_* entry
    // per schema mood — no drifted literal, no missing or extra moods.
    expect(Object.keys(manifest.entries).filter((key) => key.startsWith("adult_"))).toEqual(
      CharacterMoodSchema.options.map((mood) => `adult_${mood}`),
    );
  });

  test("generateDicebearCharacters supports dogs style on extra characterProfiles", async () => {
    const dir = makeTemp();
    const world = sampleWorld();
    world.characterProfiles = {
      pet_dog: {
        defaultMood: "happy",
        moodRules: [],
        ageStages: [
          { stage: "puppy", minPhase: 1 },
          { stage: "adult", minPhase: 3 },
        ],
        generator: { kind: "dicebear", styleId: "dogs", seed: "rex-01", variants: 1 },
      },
    };
    const res = await generateDicebearCharacters(dir, world, "pet_dog");
    expect(existsSync(res.packManifestPath)).toBe(true);
    const manifest = CharacterPackManifestSchema.parse(
      JSON.parse(readFileSync(res.packManifestPath, "utf8")),
    );
    expect(manifest.entries.puppy_happy).toBeDefined();
    expect(manifest.entries.adult_dead).toBeDefined();
    const puppySvg = readFileSync(
      join(res.outDir, manifest.entries.puppy_happy?.path ?? ""),
      "utf8",
    );
    expect(puppySvg).toContain("<svg");
    expect(puppySvg).not.toContain("<script");
  });

  test("generateDicebearCharacters rejects symlinked pack.json (hardened write helper)", async () => {
    const dir = makeTemp();
    mkdirSync(join(dir, "assets", "characters"), { recursive: true });
    const realTarget = join(dir, "outside-target.json");
    writeFileSync(realTarget, "do-not-clobber");
    symlinkSync(realTarget, join(dir, "assets", "characters", "pack.json"));

    // Pre-dedupe, the private write helper followed the symlink and clobbered the target;
    // the exported fs-security helper rejects symlinked write targets.
    await expect(generateDicebearCharacters(dir, sampleWorld())).rejects.toThrow(
      /Symlink rejected/,
    );
    expect(readFileSync(realTarget, "utf8")).toBe("do-not-clobber");
  });

  test("generateIdentityPool emits valid identity-pool.json within gzip budget", async () => {
    const dir = makeTemp();
    const res = await generateIdentityPool(dir, sampleWorld());
    expect(existsSync(res.outPath)).toBe(true);
    const parsed = IdentityPoolSchema.parse(JSON.parse(readFileSync(res.outPath, "utf8")));
    expect(parsed.countries.map((c) => c.code)).toEqual(["TH", "JP"]);
    expect(parsed.jobs.en?.length).toBeGreaterThan(0);
    expect(parsed.jobs.th?.length).toBeGreaterThan(0);
  });

  test("synthesizeWavBuffer is deterministic and passes WAV magic-byte probe", () => {
    const a = synthesizeWavBuffer({ preset: "storm", seed: "seed-1", durationSec: 0.4 });
    const b = synthesizeWavBuffer({ preset: "storm", seed: "seed-1", durationSec: 0.4 });
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    const probed = probeAudioBuffer(Buffer.from(a), "wav", 5_242_880);
    expect(probed.format).toBe("wav");
    expect(probed.bytes).toBe(a.byteLength);

    const click = synthesizeWavBuffer({ preset: "click", seed: "seed-1" });
    expect(probeAudioBuffer(Buffer.from(click), "wav", 5_242_880).format).toBe("wav");
  });

  test("synthesizeWavBuffer output bytes are pinned (hash consolidated onto engine fnv1a32)", () => {
    const storm = synthesizeWavBuffer({ preset: "storm", seed: "seed-1", durationSec: 0.4 });
    const click = synthesizeWavBuffer({ preset: "click", seed: "pin-seed" });
    // sha256 captured pre-refactor: transitively pins the audio RNG seed hash.
    expect(createHash("sha256").update(storm).digest("hex")).toBe(
      "97a7b8a1294f36c5a823d34159dd3b78cbbd9f293fd994b7d19626ef5a331a55",
    );
    expect(createHash("sha256").update(click).digest("hex")).toBe(
      "cce2a9c0656f694e2b8337c0bd5e3b2b8c85d940aaa3de685c2cf14d23fb6b04",
    );
  });

  test("generateSfxAssets supports batch and single-track modes and bundler propagates loop", () => {
    const dir = makeTemp();
    const world = WorldSourceConfigSchema.parse({
      ...sampleWorld(),
      audio: {
        tracks: { rain_bg: { loop: false } },
        generator: {
          kind: "synth",
          seed: "mock-seed",
          sampleRate: 16000,
          tracks: [
            { tag: "rain_bg", preset: "rain", durationSec: 0.3, loop: true },
            { tag: "ui_click", preset: "click", loop: false },
          ],
        },
      },
    });

    const batch = generateSfxAssets(dir, world);
    expect(batch.files).toHaveLength(2);
    expect(existsSync(join(dir, "assets/audio/rain_bg.wav"))).toBe(true);

    const single = generateSfxAssets(dir, world, {
      tag: "win_stinger",
      preset: "victory",
      durationSec: 0.3,
      loop: false,
    });
    expect(single.files[0]?.tag).toBe("win_stinger");
    expect(existsSync(join(dir, "assets/audio/win_stinger.wav"))).toBe(true);

    const bundled = bundleWorldAssets(dir, world);
    const rainEntry = bundled.assets.rain_bg;
    const clickEntry = bundled.assets.ui_click;
    // audio.tracks overrides generator loop
    expect(rainEntry?.kind === "audio" && rainEntry.loop).toBe(false);
    expect(clickEntry?.kind === "audio" && clickEntry.loop).toBe(false);
  });
});
