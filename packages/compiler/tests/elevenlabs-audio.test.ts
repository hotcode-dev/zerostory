import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorldSourceConfigSchema } from "@zerostory/schema";
import { generateElevenLabsAudio } from "../src/generators/elevenlabs-audio.ts";

const tempDirs: string[] = [];

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "zs-el-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sampleWorld() {
  return WorldSourceConfigSchema.parse({
    sourceSchemaVersion: 3,
    slug: "el-test",
    title: "EL Test",
    defaultLocale: "en",
    locales: ["en"],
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
  });
}

function fakeMp3Bytes(seed = 0): Uint8Array {
  // Valid ID3v2 header + tiny payload
  return new Uint8Array([
    0x49,
    0x44,
    0x33,
    0x03,
    0x00,
    0x00,
    0x00,
    0x00,
    0x00,
    0x04,
    seed,
    1,
    2,
    3,
  ]);
}

function writePromptManifest(dir: string) {
  mkdirSync(join(dir, "data"), { recursive: true });
  writeFileSync(
    join(dir, "data/audio-prompts.json"),
    JSON.stringify({
      tracks: [
        {
          tag: "bgm_theme",
          kind: "bgm",
          prompt: "Warm acoustic riverside loop",
          durationSeconds: 20,
          loop: true,
        },
        {
          tag: "sfx_click",
          kind: "sfx",
          prompt: "Crisp wooden button tap",
          durationSeconds: 0.8,
          loop: false,
        },
      ],
    }),
  );
}

describe("generateElevenLabsAudio", () => {
  test("dry-run checks subscription credits without calling generation endpoints", async () => {
    const dir = makeTemp();
    writePromptManifest(dir);
    const calls: string[] = [];

    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      return new Response(
        JSON.stringify({ character_count: 2500, character_limit: 10000, tier: "starter" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const res = await generateElevenLabsAudio(dir, sampleWorld(), {
      apiKey: "test-key-never-logged",
      dryRun: true,
      fetchImpl: mockFetch,
      normalizeLoudness: false,
    });

    expect(calls).toEqual(["https://api.elevenlabs.io/v1/user/subscription"]);
    expect(res.dryRun).toBe(true);
    expect(res.creditsBefore.remainingCredits).toBe(7500);
    expect(res.sufficientCredits).toBe(true);
    expect(res.files.map((f) => f.status)).toEqual(["planned", "planned"]);
    expect(existsSync(join(dir, "assets/audio/bgm_theme.mp3"))).toBe(false);
  });

  test("aborts when remaining credits are below 1000", async () => {
    const dir = makeTemp();
    writePromptManifest(dir);

    const mockFetch = (async () =>
      new Response(JSON.stringify({ character_count: 9500, character_limit: 10000 }), {
        status: 200,
      })) as unknown as typeof fetch;

    await expect(
      generateElevenLabsAudio(dir, sampleWorld(), {
        apiKey: "secret-abc-123",
        fetchImpl: mockFetch,
        normalizeLoudness: false,
      }),
    ).rejects.toThrow("below safety floor (1000)");
  });

  test("generates BGM via /v1/music (with fallback to /v1/sound-generation), honors --skip-existing and --only, and tracks credit spend", async () => {
    const dir = makeTemp();
    writePromptManifest(dir);
    mkdirSync(join(dir, "assets/audio"), { recursive: true });
    writeFileSync(join(dir, "assets/audio/sfx_click.mp3"), fakeMp3Bytes(9));

    let subCalls = 0;
    const calledUrls: string[] = [];
    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calledUrls.push(url);
      if (url.includes("/v1/user/subscription")) {
        subCalls++;
        const used = subCalls === 1 ? 1000 : 1400;
        return new Response(JSON.stringify({ character_count: used, character_limit: 10000 }), {
          status: 200,
        });
      }
      if (url.includes("/v1/music")) {
        // Simulate tier without Music API -> should fall back to looping sound-generation
        return new Response("Music endpoint unavailable on plan", { status: 403 });
      }
      if (url.includes("/v1/sound-generation")) {
        return new Response(fakeMp3Bytes(42), {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        });
      }
      return new Response("Not found", { status: 404 });
    }) as unknown as typeof fetch;

    const res = await generateElevenLabsAudio(dir, sampleWorld(), {
      apiKey: "secret-key",
      skipExisting: true,
      fetchImpl: mockFetch,
      normalizeLoudness: false,
    });

    expect(res.creditsBefore.remainingCredits).toBe(9000);
    expect(res.creditsAfter.remainingCredits).toBe(8600);
    expect(res.creditsSpent).toBe(400);
    expect(res.files).toHaveLength(2);
    expect(res.files[0]).toMatchObject({
      tag: "bgm_theme",
      status: "generated",
      endpoint: "sound-generation",
    });
    expect(res.files[1]).toMatchObject({
      tag: "sfx_click",
      status: "skipped",
    });
    // Existing file was untouched
    expect(readFileSync(join(dir, "assets/audio/sfx_click.mp3"))[10]).toBe(9);
    // Generated file was written
    expect(readFileSync(join(dir, "assets/audio/bgm_theme.mp3"))[10]).toBe(42);
    expect(calledUrls.filter((u) => u.includes("/v1/sound-generation"))).toHaveLength(1);
  });

  test("caps retries at max 1 per track on 500 errors", async () => {
    const dir = makeTemp();
    writePromptManifest(dir);
    let sfxAttempts = 0;

    const mockFetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/v1/user/subscription")) {
        return new Response(JSON.stringify({ character_count: 0, character_limit: 5000 }), {
          status: 200,
        });
      }
      sfxAttempts++;
      return new Response("Internal error", { status: 500 });
    }) as unknown as typeof fetch;

    await expect(
      generateElevenLabsAudio(dir, sampleWorld(), {
        apiKey: "secret-key",
        only: ["sfx_click"],
        fetchImpl: mockFetch,
        normalizeLoudness: false,
      }),
    ).rejects.toThrow('ElevenLabs SFX generation failed for "sfx_click"');
    // 1 initial attempt + 1 retry = 2 total
    expect(sfxAttempts).toBe(2);
  });
});
