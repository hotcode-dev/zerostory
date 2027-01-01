import { describe, expect, test } from "bun:test";
import type { GameState, GlobalChunk, WorldManifest } from "@zerostory/schema";
import {
  type ChunkLoader,
  ENGINE_SCHEMA_VERSION,
  buildAxisViews,
  buildStatViews,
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

// Minimal ChunkLoader stand-in exposing only the translate surface the shared
// stat/axis view builders use. Missing keys resolve to undefined (tryTranslate)
// or the raw key (translate), mirroring an untranslated locale.
function makeTranslationStub(entries: Record<string, string>): ChunkLoader {
  return {
    tryTranslate: (key: string) => entries[key],
    translate: (key: string) => entries[key] ?? key,
  } as unknown as ChunkLoader;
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

describe("buildStatViews / buildAxisViews (shared stat/axis view builders)", () => {
  const base = makeProjectionWorld(false);
  const globalChunk: GlobalChunk = {
    ...base.globalChunk,
    stats: [
      {
        id: "health",
        labelKey: "stat.health",
        descriptionKey: "stat.health.desc",
        initial: 80,
        min: 0,
        max: 100,
      },
      { id: "money", labelKey: "stat.money", initial: 10, min: 0 },
      {
        id: "fog",
        labelKey: "stat.fog",
        descriptionKey: "stat.fog.desc",
        initial: 3,
        min: 0,
        max: 10,
      },
      { id: "secret", labelKey: "stat.secret", initial: 5, min: 0, displayMode: "hidden" },
      { id: "era", labelKey: "stat.era", initial: 1, min: 0, displayMode: "badge" },
      {
        id: "mood",
        labelKey: "stat.mood.base",
        initial: 5,
        min: 0,
        max: 10,
        labelRules: [
          {
            id: "mood_high",
            condition: { op: "cmp", target: "stat", id: "mood", cmp: "gte", value: 8 },
            labelKey: "stat.mood.high",
          },
        ],
      },
    ],
    axes: [
      {
        id: "cautious_bold",
        labelKey: "axis.cautious_bold",
        descriptionKey: "axis.cautious_bold.desc",
        initial: 50,
        min: 0,
        max: 100,
      },
      { id: "slow_fast", labelKey: "axis.slow_fast", initial: 50, min: 0, max: 100 },
    ],
  };

  // era/secret are absent from stats and slow_fast from axes so the `?? initial`
  // fallback branch is exercised; mood=9 fires the >= 8 labelRule.
  const state: GameState = {
    ...createInitialState(globalChunk, base.manifest, 42),
    stats: { health: 90, money: 20, fog: 4, mood: 9 },
    axes: { cautious_bold: 60 },
  };

  const loader = makeTranslationStub({
    "stat.health": "Health",
    "stat.health.desc": "Your health",
    "stat.money": "Money",
    "stat.fog": "Fog",
    "stat.era": "Era",
    "stat.mood.base": "Mood Base",
    "stat.mood.high": "High Spirits",
    "axis.cautious_bold": "Cautious/Bold",
    "axis.cautious_bold.desc": "Personality axis",
    "axis.slow_fast": "Slow/Fast",
  });

  test("buildStatViews skips hidden stats and maps bounded/unbounded/badge/rule fields", () => {
    const views = buildStatViews(globalChunk, state, loader);
    expect(views.map((v) => v.id)).toEqual(["health", "money", "fog", "era", "mood"]);
    expect(views.some((v) => v.id === "secret")).toBe(false);

    // Bounded stat: max present, displayMode defaults to "bar", description resolved.
    expect(views.find((v) => v.id === "health")).toEqual({
      id: "health",
      label: "Health",
      description: "Your health",
      value: 90,
      min: 0,
      max: 100,
      displayMode: "bar",
    });
    // Unbounded stat: no max key, displayMode defaults to "value", no descriptionKey.
    expect(views.find((v) => v.id === "money")).toEqual({
      id: "money",
      label: "Money",
      value: 20,
      min: 0,
      displayMode: "value",
    });
    // descriptionKey present but unresolvable -> description key omitted.
    const fog = views.find((v) => v.id === "fog");
    expect(fog).toEqual({
      id: "fog",
      label: "Fog",
      value: 4,
      min: 0,
      max: 10,
      displayMode: "bar",
    });
    expect(fog).not.toHaveProperty("description");
    // Absent from state.stats -> value falls back to def.initial; explicit badge mode, no max.
    const era = views.find((v) => v.id === "era");
    expect(era).toEqual({ id: "era", label: "Era", value: 1, min: 0, displayMode: "badge" });
    expect(era).not.toHaveProperty("max");
    // labelRule fires (mood >= 8) -> labelKey comes from resolveStatPresentation, not def.labelKey.
    expect(views.find((v) => v.id === "mood")).toEqual({
      id: "mood",
      label: "High Spirits",
      value: 9,
      min: 0,
      max: 10,
      displayMode: "bar",
    });
  });

  test("buildAxisViews always uses bar display and falls back to initial values", () => {
    const axes = buildAxisViews(globalChunk, state, loader);
    expect(axes.map((v) => v.id)).toEqual(["cautious_bold", "slow_fast"]);

    expect(axes.find((v) => v.id === "cautious_bold")).toEqual({
      id: "cautious_bold",
      label: "Cautious/Bold",
      description: "Personality axis",
      value: 60,
      min: 0,
      max: 100,
      displayMode: "bar",
    });
    // Absent from state.axes -> value falls back to def.initial; no descriptionKey.
    const slow = axes.find((v) => v.id === "slow_fast");
    expect(slow).toEqual({
      id: "slow_fast",
      label: "Slow/Fast",
      value: 50,
      min: 0,
      max: 100,
      displayMode: "bar",
    });
    expect(slow).not.toHaveProperty("description");
  });
});
