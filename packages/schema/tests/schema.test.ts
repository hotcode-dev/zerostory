import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  AssetPackManifestSchema,
  AvatarAssetManifestSchema,
  AvatarConfigSchema,
  AvatarPackManifestSchema,
  BoundedPredicateSchema,
  BridgeBriefSchema,
  EffectSchema,
  GameStateSchema,
  GlobalChunkSchema,
  HarnessDiagnosticSchema,
  IdentityConfigSchema,
  IdentityPoolSchema,
  LocaleChunkSchema,
  PersonaIndicesSchema,
  PipelineEventSchema,
  PlayerInputSchema,
  PredicateSchema,
  ProviderConfigSchema,
  RouteResultSchema,
  SCHEMA_VERSION,
  SceneSpecSchema,
  StoryletChunkSchema,
  WorldBibleSchema,
  WorldManifestSchema,
  WorldRecipeSchema,
} from "../src/index.ts";

describe("@zerostory/schema", () => {
  test("validates recursive PredicateSchema and rejects invalid predicates", () => {
    const valid = {
      op: "and",
      predicates: [
        { op: "cmp", target: "stat", id: "health", cmp: "gte", value: 20 },
        { op: "cmp_phase", cmp: "lte", value: 7 },
        {
          op: "or",
          predicates: [
            { op: "has_flag", flag: "signal_lit" },
            {
              op: "not",
              predicate: { op: "has_item", item: "broken_compass" },
            },
          ],
        },
        { op: "tick_between", min: 0, max: 12 },
      ],
    };
    expect(PredicateSchema.safeParse(valid).success).toBe(true);

    // Missing required id on cmp
    const missingId = { op: "cmp", target: "stat", cmp: "gt", value: 10 };
    expect(PredicateSchema.safeParse(missingId).success).toBe(false);

    // Empty predicates array in and
    const emptyAnd = { op: "and", predicates: [] };
    expect(PredicateSchema.safeParse(emptyAnd).success).toBe(false);

    // Unknown op
    const unknownOp = { op: "eval", code: "1+1" };
    expect(PredicateSchema.safeParse(unknownOp).success).toBe(false);
  });

  test("BoundedPredicateSchema generates non-recursive JSON Schema with required cmp.id", () => {
    const depth2 = {
      op: "and",
      predicates: [
        {
          op: "or",
          predicates: [
            { op: "has_flag", flag: "found_spring" },
            { op: "cmp", target: "axis", id: "cautious_bold", cmp: "gt", value: 0 },
          ],
        },
        { op: "not", predicate: { op: "has_item", item: "flare" } },
      ],
    };
    expect(BoundedPredicateSchema.safeParse(depth2).success).toBe(true);

    // Depth 3 should be rejected by BoundedPredicateSchema
    const depth3 = {
      op: "not",
      predicate: {
        op: "not",
        predicate: {
          op: "not",
          predicate: { op: "has_flag", flag: "a" },
        },
      },
    };
    expect(BoundedPredicateSchema.safeParse(depth3).success).toBe(false);

    const jsonSchema = z.toJSONSchema(BoundedPredicateSchema) as Record<string, unknown>;
    const serialized = JSON.stringify(jsonSchema);
    expect(serialized).not.toContain('"$ref":"#"');

    // Verify cmp variant requires id
    const anyOf = (jsonSchema.anyOf ?? jsonSchema.oneOf) as Array<Record<string, unknown>>;
    expect(Array.isArray(anyOf)).toBe(true);
    const cmpBranch = anyOf.find((branch) => {
      const props = branch.properties as Record<string, Record<string, unknown>> | undefined;
      return props?.op?.const === "cmp";
    });
    expect(cmpBranch).toBeDefined();
    expect(cmpBranch?.required).toContain("id");
  });

  test("validates all EffectSchema variants", () => {
    const effects = [
      { op: "stat_delta", stat: "health", delta: -10 },
      { op: "axis_delta", axis: "cautious_bold", delta: 5 },
      { op: "set_flag", flag: "fire_started" },
      { op: "clear_flag", flag: "wet" },
      { op: "add_item", item: "flint" },
      { op: "remove_item", item: "flare" },
      { op: "add_milestone", milestoneKey: "milestone.first_fire" },
      { op: "advance_phase", delta: 1 },
    ];
    for (const effect of effects) {
      expect(EffectSchema.safeParse(effect).success).toBe(true);
    }
    expect(EffectSchema.safeParse({ op: "advance_phase", delta: 0 }).success).toBe(false);
  });

  test("validates GameStateSchema", () => {
    const state = {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "abc123",
      phase: 1,
      tick: 0,
      turn: 1,
      stats: { health: 100, hydration: 80 },
      axes: { cautious_bold: 0 },
      inventory: ["knife"],
      flags: ["awakened"],
      visitedStorylets: { s1: 1 },
      milestones: ["m.wake"],
      loadedChunkIds: ["chunk-1"],
      seed: 42,
      rngState: 42,
    };
    expect(GameStateSchema.parse(state)).toEqual(state);
    expect(GameStateSchema.safeParse({ ...state, phase: 0 }).success).toBe(false);
  });

  test("validates GlobalChunk, StoryletChunk, WorldManifest, and LocaleChunk", () => {
    const storylet = {
      id: "s1",
      chunkId: "chunk-1",
      titleKey: "s1.title",
      bodyKey: "s1.body",
      bgTag: "beach_day",
      isBeatCheckpoint: true,
      priority: 1,
      weight: 10,
      cooldownTurns: 3,
      repeatable: false,
      actions: [
        {
          id: "a1",
          labelKey: "s1.a1.label",
          outcomeTextKey: "s1.a1.outcome",
          timeCost: 4,
          effects: [{ op: "stat_delta", stat: "health", delta: -5 }],
        },
      ],
    };

    const globalChunk = {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "hash1",
      ticksPerPhase: 24,
      maxPhase: 7,
      stats: [{ id: "health", labelKey: "stat.health", initial: 100, min: 0, max: 100 }],
      axes: [{ id: "bold", labelKey: "axis.bold", initial: 0, min: -100, max: 100 }],
      endings: [
        {
          id: "end_death",
          priority: 100,
          category: "death",
          trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 0 },
          titleKey: "end.death.title",
          epilogueKey: "end.death.epilogue",
          bgTag: "beach_day",
        },
      ],
      fallbackEndingId: "end_death",
      archetypes: [
        {
          id: "arch_bold",
          titleKey: "arch.bold",
          priority: 1,
          condition: { op: "cmp", target: "axis", id: "bold", cmp: "gte", value: 10 },
        },
      ],
      globalStorylets: [],
      palette: ["#0B132B", "#5BC0BE", "#F4A261"],
    };

    expect(SCHEMA_VERSION).toBe(2);
    expect(GlobalChunkSchema.safeParse(globalChunk).success).toBe(true);
    expect(
      StoryletChunkSchema.safeParse({ chunkId: "chunk-1", storylets: [storylet] }).success,
    ).toBe(true);

    const manifest = {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "hash1",
      defaultLocale: "en",
      locales: ["en", "th"],
      chunkStrategy: "by_day",
      initialChunkId: "chunk-1",
      allowFreeText: false,
      chunks: {
        "chunk-1": {
          chunkId: "chunk-1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: ["chunk-2"],
        },
      },
      assets: {
        beach_day: {
          path: "assets/beach_day.svg",
          width: 1280,
          height: 640,
          format: "svg",
        },
      },
    };
    expect(WorldManifestSchema.safeParse(manifest).success).toBe(true);
    expect(LocaleChunkSchema.safeParse({ "s1.title": "Beach" }).success).toBe(true);
  });

  test("validates WorldRecipe and WorldBible", () => {
    const recipe = WorldRecipeSchema.parse({
      slug: "island-7-days",
      title: "7-Day Deserted Island Survival",
      themePrompt: "Survive 7 days on a deserted tropical island.",
      locales: ["en", "th"],
      chunkStrategy: "by_day",
      ticksPerPhase: 24,
      maxPhase: 7,
      targetStorylets: 150,
      targetEndings: 20,
      stats: [{ id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 }],
      axes: [{ id: "bold", labelEn: "Boldness", initial: 0, min: -100, max: 100 }],
      svgPalette: ["#0B132B", "#F4A261"],
      enExemplars: ["Salt crusted on your lips."],
      thExemplars: ["เกลือเกาะริมฝีปากของคุณ"],
    });
    expect(recipe.winRateBand).toEqual({ min: 0.35, max: 0.6 });
    expect(recipe.maxEndingShare).toBe(0.3);

    // Invalid slug
    expect(WorldRecipeSchema.safeParse({ ...recipe, slug: "Island_Invalid!" }).success).toBe(false);

    const bible = {
      stats: ["health"],
      axes: ["bold"],
      flags: ["fire_lit"],
      items: ["flare"],
      phases: [1, 2],
      bgTags: [{ id: "beach_day", brief: "Sunny beach" }],
      endings: [
        {
          id: "end_rescue",
          priority: 1,
          category: "rescue",
          trigger: { op: "has_flag", flag: "fire_lit" },
          titleKey: "end.rescue.title",
          epilogueKey: "end.rescue.epilogue",
          bgTag: "beach_day",
        },
      ],
      archetypes: [],
      outline: [
        {
          id: "s1",
          chunkId: "day-1",
          phase: 1,
          bgTag: "beach_day",
          isBeatCheckpoint: true,
          premise: "Wake up on shore",
          producesFlags: ["fire_lit"],
          requiresFlags: [],
        },
      ],
    };
    expect(WorldBibleSchema.safeParse(bible).success).toBe(true);

    // Archive, phaseOrder, archivePolicy, and OutlineItem.phase validation
    const incrementalRecipe = WorldRecipeSchema.parse({
      ...recipe,
      stats: [
        { id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 },
        { id: "morale", labelEn: "Morale", initial: 50, min: 0, max: 100, archived: true },
      ],
      archivedPhases: [2],
      phaseOrder: [1, 4, 3],
      archivePolicy: "suspend_branch",
    });
    expect(incrementalRecipe.archivedPhases).toEqual([2]);
    expect(incrementalRecipe.phaseOrder).toEqual([1, 4, 3]);
    expect(incrementalRecipe.archivePolicy).toBe("suspend_branch");
    expect(incrementalRecipe.stats[1]?.archived).toBe(true);
    expect(WorldRecipeSchema.safeParse({ ...recipe, archivePolicy: "invalid_mode" }).success).toBe(
      false,
    );
    expect(
      WorldBibleSchema.safeParse({
        ...bible,
        outline: [{ ...bible.outline[0], phase: 0 }],
      }).success,
    ).toBe(false);
  });

  test("validates Router, BridgeBrief, HarnessDiagnostic, PipelineEvent, and ProviderConfig", () => {
    expect(PlayerInputSchema.safeParse({ kind: "button", actionId: "a1" }).success).toBe(true);
    expect(PlayerInputSchema.safeParse({ kind: "free_text", text: "build raft" }).success).toBe(
      true,
    );
    expect(
      RouteResultSchema.safeParse({
        kind: "deflect",
        deflectionTextKey: "ui.free_text_disabled",
      }).success,
    ).toBe(true);

    const brief = {
      chunkId: "day-3",
      targetEndingId: "end_boat",
      missingFlag: "raft_built",
      reason: "unreachable_ending",
    };
    expect(BridgeBriefSchema.safeParse(brief).success).toBe(true);

    const diag = {
      severity: "warning",
      tier: 2,
      code: "THIN_CHUNK",
      chunkId: "day-3",
      message: "Chunk has fewer than 5 storylets",
      replayTrace: { seed: 1, strategy: "random", choiceTrace: ["a1", "a2"] },
    };
    expect(HarnessDiagnosticSchema.safeParse(diag).success).toBe(true);

    const events = [
      { type: "stage_start", stage: "stage1", timestamp: 1000 },
      { type: "stage_done", stage: "stage1", durationMs: 250, timestamp: 1250 },
      {
        type: "llm_metrics",
        stage: "stage2",
        itemId: "s1",
        tokensPerSec: 45.2,
        promptTokens: 3200,
        completionTokens: 450,
      },
      { type: "inner_gate", itemId: "s1", attempt: 1, passed: true },
      {
        type: "monte_carlo",
        round: 1,
        runs: 1000,
        winRate: 0.45,
        unreachableEndings: [],
        maxEndingShare: 0.18,
      },
      { type: "bridge_brief", round: 1, brief },
      { type: "diagnostic", diagnostic: diag },
      { type: "complete", distDir: "worlds/island/dist", reportPath: "worlds/island/report.html" },
    ];
    for (const ev of events) {
      expect(PipelineEventSchema.safeParse(ev).success).toBe(true);
    }

    const provider = ProviderConfigSchema.parse({
      baseUrl: "http://127.0.0.1:8000/v1",
      model: "qwen4-35B-A3B",
      structuredOutputMode: "json_schema",
    });
    expect(provider.timeoutMs).toBe(120_000);
  });

  test("validates SceneSpecSchema and AssetPackManifestSchema", () => {
    expect(
      SceneSpecSchema.safeParse({
        biome: "lighthouse",
        timeOfDay: "dusk",
        weather: "storm",
        lighting: "warm",
        motif: "lighthouse",
        accentHex: "#F4A261",
      }).success,
    ).toBe(true);

    expect(
      SceneSpecSchema.safeParse({
        biome: "volcano",
        timeOfDay: "dusk",
        weather: "clear",
        lighting: "warm",
        motif: "none",
      }).success,
    ).toBe(false);

    expect(
      SceneSpecSchema.safeParse({
        biome: "coast",
        timeOfDay: "day",
        weather: "clear",
        lighting: "warm",
        motif: "none",
        accentHex: "not-a-hex",
      }).success,
    ).toBe(false);

    expect(
      AssetPackManifestSchema.safeParse({
        schemaVersion: 1,
        id: "pixel-coast",
        kind: "scene",
        format: "webp",
        width: 640,
        height: 320,
        pixelated: true,
        license: "CC0-1.0",
        entries: {
          beach_day: { path: "beach_day.webp" },
        },
      }).success,
    ).toBe(true);

    expect(
      AssetPackManifestSchema.safeParse({
        schemaVersion: 1,
        id: "bad-kind",
        kind: "avatar",
        format: "webp",
        width: 640,
        height: 320,
        license: "CC0-1.0",
        entries: { default: { path: "a.webp" } },
      }).success,
    ).toBe(false);

    expect(
      AssetPackManifestSchema.safeParse({
        schemaVersion: 1,
        id: "bad-dims",
        kind: "scene",
        format: "svg",
        width: 0,
        height: 320,
        license: "MIT",
        entries: { default: { path: "a.svg" } },
      }).success,
    ).toBe(false);
  });

  test("validates AvatarConfigSchema, AvatarPackManifestSchema, and AvatarAssetManifestSchema", () => {
    const vectorConfig = AvatarConfigSchema.parse({
      mode: "vector",
      styleId: "open-peeps",
    });
    expect(vectorConfig.defaultMood).toBe("neutral");
    expect(vectorConfig.moodRules).toEqual([]);

    const packConfig = AvatarConfigSchema.parse({
      mode: "pack",
      packPath: "packs/hero",
      moodRules: [
        {
          mood: "distressed",
          priority: 10,
          condition: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 25 },
        },
      ],
      ageStages: [
        { stage: "young", minPhase: 1 },
        { stage: "elder", minPhase: 5 },
      ],
    });
    expect(packConfig.mode).toBe("pack");

    // Reject unknown styleId and minPhase < 1
    expect(AvatarConfigSchema.safeParse({ mode: "vector", styleId: "noto-avatar" }).success).toBe(
      false,
    );
    expect(
      AvatarConfigSchema.safeParse({
        mode: "vector",
        styleId: "notionists",
        ageStages: [{ stage: "child", minPhase: 0 }],
      }).success,
    ).toBe(false);

    // AvatarPackManifestSchema requires 'default' entry
    expect(
      AvatarPackManifestSchema.safeParse({
        schemaVersion: 1,
        id: "hero-pixel",
        kind: "avatar",
        format: "webp",
        width: 128,
        height: 128,
        pixelated: true,
        license: "CC0-1.0",
        entries: { default: { path: "default.webp" }, happy: { path: "happy.webp" } },
      }).success,
    ).toBe(true);
    expect(
      AvatarPackManifestSchema.safeParse({
        schemaVersion: 1,
        id: "hero-missing-default",
        kind: "avatar",
        format: "webp",
        width: 128,
        height: 128,
        license: "CC0-1.0",
        entries: { happy: { path: "happy.webp" } },
      }).success,
    ).toBe(false);

    // AvatarAssetManifestSchema
    expect(
      AvatarAssetManifestSchema.safeParse({
        mode: "vector",
        scriptPath: "./assets/avatar-pack.js",
        styleId: "notionists",
      }).success,
    ).toBe(true);
    expect(
      AvatarAssetManifestSchema.safeParse({
        mode: "pack",
        format: "webp",
        pixelated: true,
        entries: { default: { path: "assets/avatars/default.webp" } },
      }).success,
    ).toBe(true);
  });

  test("validates Milestone 3 identity config, pool, and GameState.persona schemas", () => {
    expect(IdentityConfigSchema.parse({})).toEqual({
      weighting: "population",
      enableProseTokens: false,
    });
    expect(
      IdentityConfigSchema.safeParse({
        weighting: "uniform",
        countries: ["TH", "JP"],
        enableProseTokens: true,
      }).success,
    ).toBe(true);
    // Reject empty countries or unknown ISO-2 codes
    expect(IdentityConfigSchema.safeParse({ countries: [] }).success).toBe(false);
    expect(IdentityConfigSchema.safeParse({ countries: ["XX"] }).success).toBe(false);

    const validPool = {
      schemaVersion: 1,
      countries: [
        {
          code: "JP",
          weight: 125,
          labels: { en: "Japan", th: "ญี่ปุ่น" },
          names: { en: ["Kenji Sato", "Yuki Tanaka"], th: ["เคนจิ ซาโตะ", "ยูกิ ทานากะ"] },
          cities: { en: ["Osaka", "Tokyo"], th: ["โอซาก้า", "โตเกียว"] },
        },
      ],
      jobs: { en: ["Engineer", "Chef"], th: ["วิศวกร", "เชฟ"] },
    };
    expect(IdentityPoolSchema.safeParse(validPool).success).toBe(true);

    // Reject oversized city string (> 20 chars)
    expect(
      IdentityPoolSchema.safeParse({
        ...validPool,
        countries: [
          {
            ...validPool.countries[0],
            cities: { en: ["A".repeat(21), "Tokyo"], th: ["โอซาก้า", "โตเกียว"] },
          },
        ],
      }).success,
    ).toBe(false);

    // Reject mismatched locale array lengths
    expect(
      IdentityPoolSchema.safeParse({
        ...validPool,
        jobs: { en: ["Engineer", "Chef"], th: ["วิศวกร"] },
      }).success,
    ).toBe(false);

    // PersonaIndicesSchema & GameStateSchema with optional persona
    expect(
      PersonaIndicesSchema.safeParse({
        countryIndex: 0,
        nameIndex: 1,
        cityIndex: 0,
        jobIndex: 1,
      }).success,
    ).toBe(true);
    expect(
      PersonaIndicesSchema.safeParse({
        countryIndex: -1,
        nameIndex: 0,
        cityIndex: 0,
        jobIndex: 0,
      }).success,
    ).toBe(false);

    const baseState = {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "abc123",
      phase: 1,
      tick: 0,
      turn: 1,
      stats: { health: 80 },
      axes: {},
      inventory: [],
      flags: [],
      visitedStorylets: {},
      milestones: [],
      loadedChunkIds: ["phase_1"],
      seed: 42,
      rngState: 42,
    };
    expect(GameStateSchema.safeParse(baseState).success).toBe(true);
    expect(
      GameStateSchema.safeParse({
        ...baseState,
        persona: { countryIndex: 0, nameIndex: 0, cityIndex: 0, jobIndex: 0 },
      }).success,
    ).toBe(true);
  });
});
