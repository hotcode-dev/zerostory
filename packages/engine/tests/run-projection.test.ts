import { describe, expect, test } from "bun:test";
import type { GlobalChunk, WorldManifest } from "@zerostory/schema";
import {
  type ChunkLoader,
  ENGINE_SCHEMA_VERSION,
  createInitialState,
  resolveCharacterProjection,
  yearsTraveledSince,
} from "../src/index.ts";

function makeProjectionWorld(withCharacter: boolean): {
  globalChunk: GlobalChunk;
  manifest: WorldManifest;
} {
  const globalChunk: GlobalChunk = {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    worldHash: "projection-test-hash",
    ticksPerPhase: 4,
    maxPhase: 5,
    age: { startAgeRange: [20, 20], yearsPerTick: 1, minAge: 18, maxAge: 90 },
    stats: [{ id: "health", labelKey: "stat.health", initial: 80, min: 0, max: 100 }],
    axes: [],
    milestones: [],
    endings: [
      {
        id: "end_finish",
        category: "rescue",
        priority: 1,
        trigger: { op: "true" },
        titleKey: "ending.end_finish.title",
        epilogueKey: "ending.end_finish.epilogue",
        bgTag: "bg_end",
      },
    ],
    fallbackEndingId: "end_finish",
    archetypes: [],
    globalStorylets: [],
    ...(withCharacter
      ? {
          character: {
            defaultMood: "neutral" as const,
            moodRules: [],
            ageStages: [{ stage: "young" as const, minAge: 0 }],
          },
        }
      : {}),
  };

  const manifest: WorldManifest = {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    worldHash: "projection-test-hash",
    slug: "projection-test",
    defaultLocale: "en",
    locales: ["en"],
    initialChunkId: "ch1",
    allowFreeText: false,
    chunks: {
      ch1: {
        chunkId: "ch1",
        loadTrigger: { op: "true" },
        prefetchNext: [],
      },
    },
    assets: {},
  };

  return { globalChunk, manifest };
}

function makeLoaderStub(pack: unknown): ChunkLoader {
  return { getCharacterPack: () => pack } as unknown as ChunkLoader;
}

const V1_PACK = {
  entries: {
    young: {
      path: "assets/characters/young.svg",
      format: "svg" as const,
      width: 128,
      height: 128,
      pixelated: false,
      bytes: 100,
      sha256: "1".repeat(64),
    },
    default: {
      path: "assets/characters/default.svg",
      format: "svg" as const,
      width: 128,
      height: 128,
      pixelated: false,
      bytes: 100,
      sha256: "2".repeat(64),
    },
  },
};

describe("yearsTraveledSince", () => {
  test("computes the clamped difference when both ages are known", () => {
    expect(yearsTraveledSince(30, 18)).toBe(12);
    expect(yearsTraveledSince(18, 18)).toBe(0);
    // finalAge before startAge clamps at 0 instead of going negative.
    expect(yearsTraveledSince(10, 18)).toBe(0);
  });

  test("returns undefined when either age is missing", () => {
    expect(yearsTraveledSince(undefined, 18)).toBeUndefined();
    expect(yearsTraveledSince(30, undefined)).toBeUndefined();
    expect(yearsTraveledSince(undefined, undefined)).toBeUndefined();
  });
});

describe("resolveCharacterProjection", () => {
  test("resolves nothing when the world has no character config", () => {
    const { globalChunk, manifest } = makeProjectionWorld(false);
    const state = createInitialState(globalChunk, manifest, 42);
    // Even with a pack available, missing config gates both outputs.
    const result = resolveCharacterProjection(
      state,
      globalChunk,
      makeLoaderStub(V1_PACK),
      "rescue",
    );
    expect(result.characterState).toBeUndefined();
    expect(result.characterLayers).toBeUndefined();
  });

  test("resolves characterState but no layers when no character pack is loaded", () => {
    const { globalChunk, manifest } = makeProjectionWorld(true);
    const state = createInitialState(globalChunk, manifest, 42);
    const result = resolveCharacterProjection(state, globalChunk, makeLoaderStub(null), "rescue");
    expect(result.characterState).toBeDefined();
    // The ending category is passed through to mood resolution: rescue -> triumphant.
    expect(result.characterState?.mood).toBe("triumphant");
    expect(result.characterState?.ageStage).toBe("young");
    expect(result.characterLayers).toBeUndefined();

    const deathResult = resolveCharacterProjection(
      state,
      globalChunk,
      makeLoaderStub(null),
      "death",
    );
    expect(deathResult.characterState?.mood).toBe("dead");
  });

  test("resolves both characterState and rig layers when config and pack exist", () => {
    const { globalChunk, manifest } = makeProjectionWorld(true);
    const state = createInitialState(globalChunk, manifest, 42);
    const result = resolveCharacterProjection(
      state,
      globalChunk,
      makeLoaderStub(V1_PACK),
      "rescue",
    );
    expect(result.characterState).toBeDefined();
    expect(result.characterLayers).toBeDefined();
    expect(result.characterLayers).toHaveLength(1);
    expect(result.characterLayers?.[0]?.path).toBe("assets/characters/young.svg");
    expect(result.characterLayers?.[0]?.sha256).toBe("1".repeat(64));
  });
});
