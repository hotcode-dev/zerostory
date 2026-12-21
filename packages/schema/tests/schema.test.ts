import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  AnyCharacterPackManifestSchema,
  AssetManifestEntrySchema,
  BridgeBriefSchema,
  CharacterAssetManifestSchema,
  CharacterConfigSchema,
  CharacterPackManifestSchema,
  CharacterRigPackManifestSchema,
  ChunkStrategySchema,
  CliJsonEnvelopeSchema,
  EffectSchema,
  GameStateSchema,
  GlobalChunkSchema,
  HarnessDiagnosticSchema,
  I18nLockSchema,
  IdentityConfigSchema,
  IdentityPoolSchema,
  LocaleChunkSchema,
  PersonaIndicesSchema,
  PlayerInputSchema,
  PredicateSchema,
  ReplayTraceSchema,
  RouteResultSchema,
  SCHEMA_REGISTRY,
  SCHEMA_VERSION,
  SOURCE_SCHEMA_VERSION,
  SceneMediaConfigSchema,
  StoryletChunkSchema,
  StoryletSourceSchema,
  StudioEventSchema,
  WorldManifestSchema,
  WorldSourceConfigSchema,
} from "../src/index.ts";

describe("@zerostory/schema (v2 / SCHEMA_VERSION 3)", () => {
  test("exports expected schema versions", () => {
    expect(SCHEMA_VERSION).toBe(3);
    expect(SOURCE_SCHEMA_VERSION).toBe(1);
    expect(ChunkStrategySchema.safeParse("single").success).toBe(true);
  });

  test("validates recursive PredicateSchema and EffectSchema", () => {
    const valid = {
      op: "and",
      predicates: [
        { op: "cmp", target: "stat", id: "health", cmp: "gte", value: 20 },
        { op: "cmp_phase", cmp: "lte", value: 7 },
        {
          op: "or",
          predicates: [
            { op: "has_flag", flag: "signal_lit" },
            { op: "not", predicate: { op: "has_item", item: "broken_compass" } },
          ],
        },
        { op: "tick_between", min: 0, max: 12 },
      ],
    };
    expect(PredicateSchema.safeParse(valid).success).toBe(true);
    expect(PredicateSchema.safeParse({ op: "and", predicates: [] }).success).toBe(false);
    expect(PredicateSchema.safeParse({ op: "eval", code: "1+1" }).success).toBe(false);

    const effects = [
      { op: "stat_delta", stat: "health", delta: -10 },
      { op: "axis_delta", axis: "cautious_bold", delta: 5 },
      { op: "set_flag", flag: "fire_started" },
      { op: "clear_flag", flag: "wet" },
      { op: "add_item", item: "flint" },
      { op: "remove_item", item: "flare" },
      { op: "add_milestone", milestoneKey: "m.first_fire" },
      { op: "advance_phase", delta: 1 },
    ];
    for (const effect of effects) {
      expect(EffectSchema.safeParse(effect).success).toBe(true);
    }
    expect(EffectSchema.safeParse({ op: "advance_phase", delta: 0 }).success).toBe(false);
  });

  test("validates WorldSourceConfigSchema invariants", () => {
    const validWorld = {
      sourceSchemaVersion: 1,
      slug: "lighthouse-test",
      defaultLocale: "en",
      locales: ["en", "th"],
      title: "Storm at the Lighthouse",
      allowFreeText: false,
      uiLabels: { "ui.phase_label": "Night" },
      chunkStrategy: "by_phase",
      ticksPerPhase: 4,
      maxPhase: 2,
      chunks: [{ id: "chunk_day1" }, { id: "chunk_day2", prefetchNext: false }],
      stats: [{ id: "lantern", label: "Lantern", initial: 50, min: 0, max: 100 }],
      axes: [{ id: "resolve", label: "Resolve", initial: 0, min: -100, max: 100 }],
      milestones: [{ id: "first_watch", label: "First Watch" }],
      items: [{ id: "oil_can", label: "Oil Can" }],
      endings: [
        {
          id: "ending_beacon_lit",
          title: "Beacon Lit",
          epilogue: "The ship turns safely.",
          category: "rescue",
          condition: { op: "has_flag", flag: "beacon_lit" },
          priority: 10,
          bgTag: "lantern_room",
        },
      ],
      fallbackEndingId: "ending_beacon_lit",
      archetypes: [{ id: "keeper", title: "Steady Keeper", priority: 1 }],
      qa: {
        winRateBand: [0.15, 0.85],
        maxEndingShare: 0.6,
        i18nProfile: "generic",
      },
      media: SceneMediaConfigSchema.parse({}),
    };
    expect(WorldSourceConfigSchema.safeParse(validWorld).success).toBe(true);

    // Reject reserved "global" chunk
    expect(
      WorldSourceConfigSchema.safeParse({
        ...validWorld,
        chunks: [{ id: "global" }],
      }).success,
    ).toBe(false);

    // Reject locales missing defaultLocale
    expect(
      WorldSourceConfigSchema.safeParse({
        ...validWorld,
        locales: ["th"],
      }).success,
    ).toBe(false);

    // Reject stat initial out of bounds
    expect(
      WorldSourceConfigSchema.safeParse({
        ...validWorld,
        stats: [{ id: "lantern", label: "Lantern", initial: 150, min: 0, max: 100 }],
      }).success,
    ).toBe(false);

    // Reject unknown fallbackEndingId
    expect(
      WorldSourceConfigSchema.safeParse({
        ...validWorld,
        fallbackEndingId: "missing",
      }).success,
    ).toBe(false);

    // Reject non-ui.* uiLabels key
    expect(
      WorldSourceConfigSchema.safeParse({
        ...validWorld,
        uiLabels: { phase_label: "Night" },
      }).success,
    ).toBe(false);
  });

  test("validates StoryletSourceSchema, LocaleChunkSchema, and I18nLockSchema", () => {
    const storylet = StoryletSourceSchema.parse({
      id: "s01_arrival",
      bgTag: "lantern_room",
      title: "Arrival",
      body: "Rain hits the glass.",
      actions: [{ id: "a1", label: "Check lamp", outcomeText: "It flickers." }],
    });
    expect(storylet.priority).toBe(0);
    expect(storylet.weight).toBe(1);
    expect(storylet.cooldownTurns).toBe(0);
    expect(storylet.repeatable).toBe(false);
    expect(storylet.isBeatCheckpoint).toBe(false);
    expect(storylet.actions[0]?.timeCost).toBe(1);

    expect(LocaleChunkSchema.safeParse({ "storylet.s01_arrival.title": "มาถึง" }).success).toBe(
      true,
    );
    expect(
      I18nLockSchema.safeParse({
        version: 1,
        locale: "th",
        hashes: { "storylet.s01_arrival.title": "a".repeat(64) },
      }).success,
    ).toBe(true);
  });

  test("validates v3 runtime WorldManifest, GlobalChunk, StoryletChunk, and AssetManifestEntry", () => {
    const sha = "a".repeat(64);
    expect(
      AssetManifestEntrySchema.safeParse({
        kind: "image",
        path: "assets/scenes/beach_day.png",
        format: "png",
        width: 512,
        height: 512,
        bytes: 1234,
        sha256: sha,
        pixelated: true,
      }).success,
    ).toBe(true);
    expect(
      AssetManifestEntrySchema.safeParse({
        kind: "audio",
        path: "assets/audio/rain.ogg",
        format: "ogg",
        bytes: 4096,
        sha256: sha,
        loop: true,
      }).success,
    ).toBe(true);

    const manifest = {
      schemaVersion: 3,
      worldHash: "abc123def456",
      slug: "mini-island",
      defaultLocale: "en",
      locales: ["en", "th"],
      chunkStrategy: "by_day",
      initialChunkId: "chunk-1",
      allowFreeText: false,
      enableProseTokens: true,
      defaultSceneAspect: { width: 1, height: 1 },
      chunks: {
        "chunk-1": {
          chunkId: "chunk-1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: ["chunk-2"],
        },
      },
      assets: {
        beach_day: {
          kind: "image",
          path: "assets/scenes/beach_day.svg",
          format: "svg",
          width: 512,
          height: 512,
          bytes: 256,
          sha256: sha,
        },
      },
      characterPack: { path: "assets/characters/pack.json" },
      identityPool: { path: "assets/identity-pool.json" },
    };
    expect(WorldManifestSchema.safeParse(manifest).success).toBe(true);
    expect(WorldManifestSchema.safeParse({ ...manifest, schemaVersion: 2 }).success).toBe(false);

    const storylet = {
      id: "s1",
      chunkId: "chunk-1",
      titleKey: "storylet.s1.title",
      bodyKey: "storylet.s1.body",
      bgTag: "beach_day",
      audioTag: "rain_loop",
      sfxTag: "thunder_clap",
      isBeatCheckpoint: true,
      priority: 1,
      weight: 10,
      cooldownTurns: 3,
      repeatable: false,
      actions: [
        {
          id: "a1",
          labelKey: "storylet.s1.action.a1.label",
          outcomeTextKey: "storylet.s1.action.a1.outcome",
          timeCost: 4,
          sfxTag: "choice_click",
          effects: [{ op: "stat_delta", stat: "health", delta: -5 }],
        },
      ],
    };
    expect(
      StoryletChunkSchema.safeParse({ chunkId: "chunk-1", storylets: [storylet] }).success,
    ).toBe(true);

    const globalChunk = {
      schemaVersion: 3,
      worldHash: "abc123def456",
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
          titleKey: "ending.end_death.title",
          epilogueKey: "ending.end_death.epilogue",
          bgTag: "beach_day",
        },
      ],
      fallbackEndingId: "end_death",
      archetypes: [{ id: "arch_bold", titleKey: "arch.arch_bold", priority: 1 }],
      globalStorylets: [],
    };
    expect(GlobalChunkSchema.safeParse(globalChunk).success).toBe(true);
  });

  test("validates flat and rig Character schemas and locale-agnostic IdentityPoolSchema", () => {
    const sha = "b".repeat(64);
    const config = CharacterConfigSchema.parse({
      generator: { kind: "dicebear", styleId: "open-peeps", seed: "keeper" },
    });
    expect(config.defaultMood).toBe("neutral");

    expect(
      CharacterPackManifestSchema.safeParse({
        format: "svg",
        width: 128,
        height: 128,
        entries: { default: { path: "default.svg" }, happy: { path: "happy.png", format: "png" } },
      }).success,
    ).toBe(true);

    expect(
      CharacterAssetManifestSchema.safeParse({
        entries: {
          default: {
            path: "assets/characters/default.svg",
            format: "svg",
            width: 128,
            height: 128,
            pixelated: false,
            bytes: 512,
            sha256: sha,
          },
        },
      }).success,
    ).toBe(true);

    const rigPack = {
      schemaVersion: 2 as const,
      id: "forest-creatures",
      format: "png" as const,
      pixelated: true,
      canvas: { width: 64, height: 64 },
      slots: [
        { id: "body", z: 10 },
        { id: "eyes", z: 20, anchorFrom: "body" },
        { id: "injury", z: 30, optional: true, stack: true },
      ],
      parts: {
        body: [{ id: "fox", path: "body/fox.png", anchors: { eyes: [0, -2] } }],
        eyes: [{ id: "round", path: "eyes/round.png", variants: { dead: "eyes/dead.png" } }],
        injury: [{ id: "scratches", path: "injury/scratches.png" }],
      },
    };
    expect(CharacterRigPackManifestSchema.safeParse(rigPack).success).toBe(true);
    expect(AnyCharacterPackManifestSchema.safeParse(rigPack).success).toBe(true);

    expect(IdentityConfigSchema.parse({})).toEqual({
      weighting: "population",
      enableProseTokens: false,
    });

    // Locale-agnostic: ja + th without requiring "en"
    const pool = {
      schemaVersion: 1,
      countries: [
        {
          code: "JP",
          weight: 125,
          labels: { ja: "日本", th: "ญี่ปุ่น" },
          names: { ja: ["健二", "由紀"], th: ["เคนจิ", "ยูกิ"] },
          cities: { ja: ["大阪", "東京"], th: ["โอซาก้า", "โตเกียว"] },
        },
      ],
      jobs: { ja: ["技師", "料理人"], th: ["วิศวกร", "เชฟ"] },
    };
    expect(IdentityPoolSchema.safeParse(pool).success).toBe(true);
    expect(
      IdentityPoolSchema.safeParse({
        ...pool,
        jobs: { ja: ["技師", "料理人"], th: ["วิศวกร"] },
      }).success,
    ).toBe(false);

    expect(
      PersonaIndicesSchema.safeParse({
        countryIndex: 0,
        nameIndex: 1,
        cityIndex: 0,
        jobIndex: 1,
      }).success,
    ).toBe(true);
  });

  test("validates events, CLI envelope, StudioEvent, Router, and GameState", () => {
    expect(PlayerInputSchema.safeParse({ kind: "button", actionId: "a1" }).success).toBe(true);
    expect(
      RouteResultSchema.safeParse({ kind: "deflect", deflectionTextKey: "ui.free_text_disabled" })
        .success,
    ).toBe(true);

    const brief = {
      kind: "unreachable_ending",
      targetId: "end_boat",
      chunkId: "day-3",
      missingPredicates: ['has_flag("raft_built")'],
      suggestedAction: "Add an action setting raft_built in day-3.",
    };
    expect(BridgeBriefSchema.safeParse(brief).success).toBe(true);

    const trace = {
      seed: 1,
      strategy: "random",
      endingId: "end_boat",
      choiceTrace: ["a1", "a2"],
      turns: [
        {
          turn: 1,
          phase: 1,
          storyletId: "s1",
          choiceId: "a1",
          predicateChecks: [{ expr: "true", passed: true }],
          statsAfter: { health: 90 },
          axesAfter: {},
        },
      ],
    };
    expect(ReplayTraceSchema.safeParse(trace).success).toBe(true);

    const diag = {
      severity: "warning",
      tier: 2,
      code: "THIN_CHUNK",
      file: "storylets/day-3/s1.json",
      pointer: "/actions/0",
      chunkId: "day-3",
      message: "Chunk has fewer than 5 storylets",
      hint: "Add more storylets",
      bridgeBrief: brief,
      replayTrace: trace,
    };
    expect(HarnessDiagnosticSchema.safeParse(diag).success).toBe(true);

    expect(
      CliJsonEnvelopeSchema.safeParse({
        ok: true,
        command: "validate",
        cliVersion: "0.1.0",
        sourceSchemaVersion: 1,
        runtimeSchemaVersion: 3,
        worldDir: "/tmp/world",
        worldHash: "abc123def456",
        summary: {
          errorCount: 0,
          warningCount: 1,
          countsByCode: { THIN_CHUNK: 1 },
          totalDiagnostics: 1,
          truncated: false,
        },
        diagnostics: [diag],
      }).success,
    ).toBe(true);

    expect(
      StudioEventSchema.safeParse({
        type: "source_changed",
        slug: "lighthouse-test",
        stale: true,
        timestamp: 1234,
      }).success,
    ).toBe(true);

    expect(
      GameStateSchema.safeParse({
        schemaVersion: SCHEMA_VERSION,
        worldHash: "abc123def456",
        phase: 1,
        tick: 0,
        turn: 1,
        stats: { health: 100 },
        axes: {},
        inventory: [],
        flags: [],
        visitedStorylets: {},
        milestones: [],
        loadedChunkIds: ["chunk-1"],
        seed: 42,
        rngState: 42,
      }).success,
    ).toBe(true);
  });

  test("generates JSON Schema for every SCHEMA_REGISTRY entry via Zod v4", () => {
    for (const [name, schema] of Object.entries(SCHEMA_REGISTRY)) {
      const jsonSchema = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<
        string,
        unknown
      >;
      expect(typeof jsonSchema).toBe("object");
      expect(jsonSchema).not.toBeNull();
      expect(name.length).toBeGreaterThan(0);
    }
  });

  test("validates optional audio tracks, synth generator config, and sfxTag fields", () => {
    const world = WorldSourceConfigSchema.safeParse({
      sourceSchemaVersion: 1,
      slug: "audio-world",
      defaultLocale: "en",
      locales: ["en"],
      title: "Audio World",
      chunkStrategy: "single",
      ticksPerPhase: 3,
      maxPhase: 1,
      chunks: [{ id: "c1" }],
      stats: [{ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }],
      endings: [
        {
          id: "e1",
          title: "End",
          epilogue: "Done",
          category: "rescue",
          priority: 1,
          bgTag: "room",
          audioTag: "victory_bgm",
          sfxTag: "chime_sfx",
          condition: { op: "cmp_phase", cmp: "gte", value: 1 },
        },
      ],
      fallbackEndingId: "e1",
      audio: {
        tracks: {
          storm_loop: { loop: true },
          victory_bgm: { loop: false },
        },
        generator: {
          kind: "synth",
          seed: "mock-seed",
          tracks: [
            { tag: "storm_loop", preset: "storm", durationSec: 2.4, loop: true },
            { tag: "choice_click", preset: "click", loop: false },
          ],
        },
      },
    });
    expect(world.success).toBe(true);
    if (world.success) {
      expect(world.data.audio?.generator?.sampleRate).toBe(22050);
    }

    expect(
      StoryletSourceSchema.safeParse({
        id: "s1",
        bgTag: "room",
        audioTag: "storm_loop",
        sfxTag: "danger_sfx",
        title: "Title",
        body: "Body",
        actions: [
          {
            id: "a1",
            label: "Act",
            outcomeText: "Ok",
            sfxTag: "choice_click",
          },
        ],
      }).success,
    ).toBe(true);
  });
});
