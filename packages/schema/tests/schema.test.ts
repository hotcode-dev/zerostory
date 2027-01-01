import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  AnyCharacterPackManifestSchema,
  AssetManifestEntrySchema,
  AtomicEffectSchema,
  BoundedSourceStatSchema,
  BoundedStatDefinitionSchema,
  BridgeBriefSchema,
  CastActionDefinitionSchema,
  CastConfigSchema,
  CharacterAssetManifestSchema,
  CharacterConfigSchema,
  CharacterMoodSchema,
  CharacterPackManifestSchema,
  CharacterRigPackManifestSchema,
  ChunkStrategySchema,
  CliJsonEnvelopeSchema,
  EffectSchema,
  FocusLoopConfigSchema,
  FocusModeSchema,
  GameStateSchema,
  GlobalChunkSchema,
  HarnessDiagnosticSchema,
  I18nLockSchema,
  IdentityConfigSchema,
  IdentityPoolSchema,
  ItemDefinitionSchema,
  JournalEntrySchema,
  LeafPredicateSchema,
  LocaleChunkSchema,
  NpcTemplateSchema,
  OffStoryletCommandSchema,
  PersonaIndicesSchema,
  PlayerInputSchema,
  PredicateSchema,
  ReplayTraceSchema,
  ReplayTurnSchema,
  RouteResultSchema,
  SCHEMA_REGISTRY,
  SCHEMA_VERSION,
  SOURCE_SCHEMA_VERSION,
  SceneMediaConfigSchema,
  SourceCastActionSchema,
  SourceCastConfigSchema,
  SourceFocusLoopSchema,
  SourceFocusModeSchema,
  SourceItemDefinitionSchema,
  SourceNpcTemplateSchema,
  SourceStatSchema,
  StatDefinitionSchema,
  StoryletChunkSchema,
  StoryletSourceSchema,
  StudioEventSchema,
  WorldManifestSchema,
  WorldSourceConfigSchema,
} from "../src/index.ts";

describe("@zerostory/schema (v5 / SOURCE_SCHEMA_VERSION 3)", () => {
  test("exports expected schema versions", () => {
    expect(SCHEMA_VERSION).toBe(5);
    expect(SOURCE_SCHEMA_VERSION).toBe(3);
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
      { op: "stat_set", stat: "era", value: 2 },
      { op: "axis_delta", axis: "cautious_bold", delta: 5 },
      { op: "set_flag", flag: "fire_started" },
      { op: "clear_flag", flag: "wet" },
      { op: "add_item", item: "flint" },
      { op: "remove_item", item: "flare" },
      { op: "add_milestone", milestoneId: "first_fire" },
      { op: "advance_phase", delta: 1 },
    ];
    for (const effect of effects) {
      expect(EffectSchema.safeParse(effect).success).toBe(true);
    }
    expect(EffectSchema.safeParse({ op: "advance_phase", delta: 0 }).success).toBe(false);
    // stat_set must never be allowed in AtomicEffectSchema
    expect(AtomicEffectSchema.safeParse({ op: "stat_set", stat: "era", value: 2 }).success).toBe(
      false,
    );
    // dotted milestoneKey is rejected; bare EntityId milestoneId is required
    expect(
      EffectSchema.safeParse({ op: "add_milestone", milestoneId: "m.first_fire" }).success,
    ).toBe(false);
  });

  test("LeafPredicateSchema and PredicateSchema agree on every leaf predicate op", () => {
    // Representative valid instance for each of the nine leaf ops. Both unions
    // share LEAF_PREDICATE_SCHEMAS, so both must accept all of them.
    const validLeaves = [
      { op: "cmp", target: "stat", id: "health", cmp: "gte", value: 20 },
      { op: "cmp_phase", cmp: "lte", value: 7 },
      { op: "cmp_age", cmp: "lt", value: 30 },
      { op: "has_flag", flag: "signal_lit" },
      { op: "has_item", item: "coffee", minQty: 2 },
      { op: "tick_between", min: 0, max: 12 },
      { op: "npc_exists", category: "family", status: "alive" },
      { op: "npc_affinity", target: "$active", cmp: "gte", value: 80 },
      { op: "npc_status", target: "$active", status: "deceased" },
    ];
    for (const leaf of validLeaves) {
      expect(LeafPredicateSchema.safeParse(leaf).success).toBe(true);
      expect(PredicateSchema.safeParse(leaf).success).toBe(true);
    }

    // Invalid inputs must be rejected identically by both unions.
    const invalidLeaves = [
      { op: "eval", code: "1+1" }, // unknown op
      { op: "cmp" }, // missing required fields
      { op: "has_flag" }, // missing flag
      { op: "tick_between", min: -1, max: 12 }, // min below 0
      { op: "npc_status", target: "$active", status: "undead" }, // invalid status enum
    ];
    for (const leaf of invalidLeaves) {
      expect(LeafPredicateSchema.safeParse(leaf).success).toBe(false);
      expect(PredicateSchema.safeParse(leaf).success).toBe(false);
    }
  });

  test("validates WorldSourceConfigSchema invariants", () => {
    const validWorld = {
      sourceSchemaVersion: 3,
      slug: "lighthouse-test",
      defaultLocale: "en",
      locales: ["en", "th"],
      title: "Storm at the Lighthouse",
      allowFreeText: false,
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
      schemaVersion: 5,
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
    expect(WorldManifestSchema.safeParse({ ...manifest, schemaVersion: 4 }).success).toBe(false);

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
      schemaVersion: 5,
      worldHash: "abc123def456",
      ticksPerPhase: 24,
      maxPhase: 7,
      stats: [{ id: "health", labelKey: "stat.health", initial: 100, min: 0, max: 100 }],
      axes: [{ id: "bold", labelKey: "axis.bold", initial: 0, min: -100, max: 100 }],
      milestones: [],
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

  test("CharacterMoodSchema.options pins the canonical mood list and display order", () => {
    // Single source of truth for the compiler's default generation mood set and
    // the studio recipe-page mood dropdowns — both derive from this enum.
    expect(CharacterMoodSchema.options).toEqual([
      "neutral",
      "happy",
      "stressed",
      "distressed",
      "triumphant",
      "dead",
    ]);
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
        sourceSchemaVersion: 3,
        runtimeSchemaVersion: 5,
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
        inventory: { oil_can: 2 },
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
      sourceSchemaVersion: 3,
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

  test("validates unbounded stats vs bounded axes, items, cast, atomic effects, and off-storylet replay turns", () => {
    // Unbounded stat valid in WorldSourceConfigSchema; unbounded axis rejected
    const baseWorld = {
      sourceSchemaVersion: 3,
      slug: "life-sim-test",
      defaultLocale: "en",
      locales: ["en", "th"],
      title: "Life Sim Test",
      chunkStrategy: "single",
      ticksPerPhase: 4,
      maxPhase: 2,
      maxItemActionsPerPhase: 3,
      chunks: [{ id: "c1" }],
      stats: [
        { id: "health", label: "Health", initial: 80, min: 0, max: 100 },
        { id: "money", label: "Money", initial: 250, min: 0 },
      ],
      axes: [{ id: "bold", label: "Bold", initial: 0, min: -100, max: 100 }],
      items: [
        {
          id: "coffee",
          label: "Coffee",
          description: "Restores energy.",
          kind: "consumable",
          maxStack: 10,
          price: { stat: "money", amount: 50 },
          useEffects: [{ op: "stat_delta", stat: "health", delta: 10 }],
        },
        {
          id: "sedan_car",
          label: "Sedan",
          kind: "keepsake",
          price: { stat: "money", amount: 500 },
          shopLimitPerRun: 1,
          onAcquire: [{ op: "set_flag", flag: "owns_car" }],
        },
      ],
      cast: {
        maxCastSize: 8,
        maxSocialActionsPerPhase: 2,
        namePools: {
          thai_names: { en: ["Somchai", "Nida"], th: ["สมชาย", "นิดา"] },
        },
        traitPool: { en: ["Kind", "Stubborn"], th: ["ใจดี", "ดื้อรั้น"] },
        templates: [
          {
            id: "mother",
            category: "family",
            role: "Mother",
            initialCount: 1,
            initialAffinity: 70,
            namePoolId: "thai_names",
            traitCount: 1,
          },
        ],
        actions: [
          {
            id: "visit",
            label: "Visit",
            outcomeText: "You spent time together.",
            categories: ["family"],
            cooldownPhases: 1,
            affinityDelta: 10,
            effects: [{ op: "stat_delta", stat: "health", delta: 5 }],
          },
        ],
      },
      endings: [
        {
          id: "e1",
          title: "End",
          epilogue: "Done",
          category: "rescue",
          priority: 1,
          bgTag: "room",
          condition: { op: "cmp_phase", cmp: "gte", value: 2 },
        },
      ],
      fallbackEndingId: "e1",
    };

    expect(WorldSourceConfigSchema.safeParse(baseWorld).success).toBe(true);
    // Reject unbounded axis
    expect(
      WorldSourceConfigSchema.safeParse({
        ...baseWorld,
        axes: [{ id: "bold", label: "Bold", initial: 0, min: -100 }],
      }).success,
    ).toBe(false);
    // Reject initial < min on unbounded stat
    expect(
      WorldSourceConfigSchema.safeParse({
        ...baseWorld,
        stats: [{ id: "money", label: "Money", initial: -10, min: 0 }],
      }).success,
    ).toBe(false);

    // SourceCastConfigSchema locale parity check
    expect(
      SourceCastConfigSchema.safeParse({
        ...baseWorld.cast,
        namePools: {
          thai_names: { en: ["Somchai", "Nida"], th: ["สมชาย"] },
        },
      }).success,
    ).toBe(false);
    expect(
      SourceCastConfigSchema.safeParse({
        ...baseWorld.cast,
        traitPool: { en: ["Kind", "Stubborn"], th: ["ใจดี"] },
      }).success,
    ).toBe(false);

    // Compiled CastConfigSchema & ItemDefinitionSchema
    expect(
      CastConfigSchema.safeParse({
        maxCastSize: 12,
        maxSocialActionsPerPhase: 2,
        namePoolSizes: { thai_names: 2 },
        traitPoolSize: 2,
        templates: [
          {
            id: "mother",
            category: "family",
            roleKey: "cast.role.mother",
            namePoolId: "thai_names",
          },
        ],
        actions: [
          {
            id: "visit",
            labelKey: "cast.action.visit.label",
            outcomeTextKey: "cast.action.visit.outcome",
            categories: ["family"],
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      ItemDefinitionSchema.safeParse({
        id: "mango",
        labelKey: "item.mango",
        kind: "gift",
        giftAffinityDelta: 15,
        giftEffects: [{ op: "npc_delta", target: "$active", affinityDelta: 5 }],
      }).success,
    ).toBe(true);
    expect(SourceItemDefinitionSchema.parse({ id: "oil_can", label: "Oil Can" }).kind).toBe(
      "keepsake",
    );

    // AtomicEffectSchema accepts atomic effects, rejects non-atomic ones
    expect(
      AtomicEffectSchema.safeParse({ op: "npc_delta", target: "$active", affinityDelta: 5 })
        .success,
    ).toBe(true);
    expect(AtomicEffectSchema.safeParse({ op: "advance_phase", delta: 1 }).success).toBe(false);
    expect(AtomicEffectSchema.safeParse({ op: "add_item", item: "coffee", qty: 1 }).success).toBe(
      false,
    );
    expect(AtomicEffectSchema.safeParse({ op: "npc_spawn", templateId: "mother" }).success).toBe(
      false,
    );
    expect(
      AtomicEffectSchema.safeParse({ op: "npc_status", target: "npc_0", status: "departed" })
        .success,
    ).toBe(false);

    // Full EffectSchema accepts non-atomic effects
    expect(EffectSchema.safeParse({ op: "add_item", item: "coffee", qty: 2 }).success).toBe(true);
    expect(EffectSchema.safeParse({ op: "npc_spawn", templateId: "mother" }).success).toBe(true);
    expect(
      EffectSchema.safeParse({ op: "npc_status", target: "$active", status: "deceased" }).success,
    ).toBe(true);

    // Predicates: has_item minQty, npc_exists, npc_affinity
    expect(PredicateSchema.safeParse({ op: "has_item", item: "coffee", minQty: 2 }).success).toBe(
      true,
    );
    expect(
      PredicateSchema.safeParse({
        op: "npc_exists",
        category: "family",
        status: "alive",
        minAffinity: 60,
      }).success,
    ).toBe(true);
    expect(
      PredicateSchema.safeParse({
        op: "npc_affinity",
        target: "$active",
        cmp: "gte",
        value: 80,
      }).success,
    ).toBe(true);

    // OffStoryletCommandSchema
    expect(
      OffStoryletCommandSchema.safeParse({
        kind: "cast_action",
        npcId: "npc_0",
        actionId: "visit",
      }).success,
    ).toBe(true);
    expect(
      OffStoryletCommandSchema.safeParse({ kind: "buy_item", itemId: "sedan_car" }).success,
    ).toBe(true);

    // ReplayTurnSchema off-storylet step
    expect(
      ReplayTurnSchema.safeParse({
        kind: "off_storylet",
        turn: 1,
        phase: 1,
        commandToken: "shop:buy:sedan_car",
        predicateChecks: [],
        statsAfter: { money: 0 },
        axesAfter: {},
      }).success,
    ).toBe(true);

    // GameStateSchema v5 record inventory + cast + budgets + optional focus fields
    expect(
      GameStateSchema.safeParse({
        schemaVersion: 5,
        worldHash: "abc",
        phase: 1,
        tick: 0,
        turn: 1,
        stats: { money: 100 },
        axes: {},
        inventory: { coffee: 2 },
        flags: [],
        visitedStorylets: {},
        milestones: [],
        loadedChunkIds: ["c1"],
        seed: 7,
        rngState: 7,
        currentStoryletId: "s1",
        activeNpcId: "npc_0",
        cast: {
          npc_0: {
            id: "npc_0",
            templateId: "mother",
            category: "family",
            nameIndex: 0,
            traitIndices: [0],
            status: "alive",
            affinity: 70,
            joinedPhase: 1,
            actionCooldowns: { visit: 1 },
          },
        },
        castSpawnCount: 1,
        phaseActionCounts: { phase: 1, socialUsed: 1, itemUsed: 0 },
        runActionCounts: { "shop:sedan_car": 1 },
        focusTicks: 4,
        ticksSinceLastStorylet: 2,
        activeFocusId: "rest",
      }).success,
    ).toBe(true);

    // Reject schemaVersion 4 and non-positive inventory qty
    expect(
      GameStateSchema.safeParse({
        schemaVersion: 4,
        worldHash: "abc",
        phase: 1,
        tick: 0,
        turn: 1,
        stats: {},
        axes: {},
        inventory: {},
        flags: [],
        visitedStorylets: {},
        milestones: [],
        loadedChunkIds: ["c1"],
        seed: 1,
        rngState: 1,
      }).success,
    ).toBe(false);
    expect(
      GameStateSchema.safeParse({
        schemaVersion: 5,
        worldHash: "abc",
        phase: 1,
        tick: 0,
        turn: 1,
        stats: {},
        axes: {},
        inventory: { coffee: 0 },
        flags: [],
        visitedStorylets: {},
        milestones: [],
        loadedChunkIds: ["c1"],
        seed: 1,
        rngState: 1,
      }).success,
    ).toBe(false);
  });

  test("validates characterProfiles, flexible ageStages, npc_status predicate, and NpcTemplate character overrides", () => {
    expect(
      PredicateSchema.safeParse({
        op: "npc_status",
        target: "$self",
        status: "deceased",
      }).success,
    ).toBe(true);

    const validWorld = WorldSourceConfigSchema.safeParse({
      sourceSchemaVersion: 3,
      slug: "cast-rig-test",
      defaultLocale: "en",
      locales: ["en"],
      title: "Cast Rig Test",
      chunkStrategy: "single",
      ticksPerPhase: 3,
      maxPhase: 10,
      chunks: [{ id: "main" }],
      stats: [{ id: "hp", label: "HP", initial: 100, min: 0, max: 100 }],
      endings: [
        {
          id: "end_ok",
          title: "Done",
          epilogue: "Done.",
          category: "rescue",
          condition: { op: "cmp_phase", cmp: "gte", value: 10 },
          priority: 1,
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_ok",
      character: {
        defaultMood: "neutral",
        moodRules: [],
        ageStages: [
          { stage: "child", minPhase: 1 },
          { stage: "adult", minPhase: 5 },
        ],
      },
      characterProfiles: {
        pet_dog: {
          defaultMood: "happy",
          moodRules: [],
          ageStages: [
            { stage: "puppy", minPhase: 1 },
            { stage: "adult", minPhase: 3 },
          ],
          rules: [
            {
              slot: "collar",
              priority: 10,
              part: "gold_collar",
              condition: { op: "npc_affinity", target: "$self", cmp: "gte", value: 70 },
            },
          ],
        },
      },
      cast: {
        namePools: { names: { en: ["Alex", "Rex"] } },
        templates: [
          {
            id: "parent",
            category: "family",
            role: "Parent",
            namePoolId: "names",
            characterProfileId: "mc",
            initialAgeOffset: 25,
            slotOverrides: { outfit: "coat" },
          },
          {
            id: "dog",
            category: "pet",
            role: "Companion",
            namePoolId: "names",
            characterProfileId: "pet_dog",
          },
        ],
      },
    });
    expect(validWorld.success).toBe(true);

    // Reserved "mc" key in characterProfiles must be rejected
    const reservedMc = WorldSourceConfigSchema.safeParse({
      sourceSchemaVersion: 3,
      slug: "cast-rig-reserved",
      defaultLocale: "en",
      locales: ["en"],
      title: "Reserved",
      chunkStrategy: "single",
      ticksPerPhase: 3,
      maxPhase: 10,
      chunks: [{ id: "main" }],
      stats: [{ id: "hp", label: "HP", initial: 100, min: 0, max: 100 }],
      endings: [
        {
          id: "end_ok",
          title: "Done",
          epilogue: "Done.",
          category: "rescue",
          condition: { op: "cmp_phase", cmp: "gte", value: 10 },
          priority: 1,
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_ok",
      characterProfiles: {
        mc: { defaultMood: "neutral", moodRules: [] },
      },
    });
    expect(reservedMc.success).toBe(false);
  });

  test("validates v3/v5 focusLoop, initialRange, displayMode, and focus_tick replay turns", () => {
    expect(
      SourceFocusLoopSchema.safeParse({
        defaultFocusId: "rest",
        defaultInterruptChance: 0.35,
        minTicksBetweenInterrupts: 2,
        maxTicksWithoutInterrupt: 5,
        modes: [
          {
            id: "rest",
            label: "Rest",
            effects: [{ op: "stat_delta", stat: "hp", delta: 2 }],
            logTexts: ["You rest quietly."],
          },
        ],
      }).success,
    ).toBe(true);

    // minTicksBetweenInterrupts > maxTicksWithoutInterrupt rejected
    expect(
      FocusLoopConfigSchema.safeParse({
        defaultFocusId: "rest",
        defaultInterruptChance: 0.35,
        minTicksBetweenInterrupts: 6,
        maxTicksWithoutInterrupt: 5,
        modes: [
          {
            id: "rest",
            labelKey: "focus.rest.label",
            effects: [],
            logTextKeys: ["focus.rest.log.0"],
          },
        ],
      }).success,
    ).toBe(false);

    // JournalEntry & focus_tick ReplayTurn
    expect(
      JournalEntrySchema.safeParse({
        focusTicks: 1,
        phase: 1,
        tick: 1,
        focusId: "rest",
        logKey: "focus.rest.log.0",
        statDeltas: { hp: 2 },
      }).success,
    ).toBe(true);
    expect(
      ReplayTurnSchema.safeParse({
        kind: "focus_tick",
        turn: 1,
        phase: 1,
        tick: 1,
        focusTicks: 1,
        focusId: "rest",
        interrupted: false,
        predicateChecks: [],
        statsAfter: { hp: 82 },
        axesAfter: {},
      }).success,
    ).toBe(true);

    // displayMode "bar" without max rejected; initialRange bounds validated
    const base = {
      sourceSchemaVersion: 3 as const,
      slug: "era-test",
      defaultLocale: "en",
      locales: ["en"],
      title: "Era Test",
      chunkStrategy: "single" as const,
      ticksPerPhase: 4,
      maxPhase: 3,
      chunks: [{ id: "c1" }],
      stats: [
        {
          id: "era",
          label: "Era",
          initial: 1,
          min: 1,
          max: 3,
          displayMode: "badge" as const,
          labelRules: [
            {
              id: "era_1",
              condition: {
                op: "cmp" as const,
                target: "stat" as const,
                id: "era",
                cmp: "eq" as const,
                value: 1,
              },
              label: "First Era",
            },
          ],
        },
        {
          id: "birth",
          label: "Birth",
          initial: 1,
          initialRange: [1, 7] as [number, number],
          min: 1,
          max: 7,
          displayMode: "hidden" as const,
        },
      ],
      endings: [
        {
          id: "e1",
          title: "End",
          epilogue: "Done",
          category: "rescue" as const,
          hint: "Survive to era 3",
          condition: { op: "cmp_phase" as const, cmp: "gte" as const, value: 3 },
          priority: 1,
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "e1",
    };
    expect(WorldSourceConfigSchema.safeParse(base).success).toBe(true);
    // Reject bar without max
    expect(
      WorldSourceConfigSchema.safeParse({
        ...base,
        stats: [{ id: "money", label: "Money", initial: 10, min: 0, displayMode: "bar" }],
      }).success,
    ).toBe(false);
    // Reject initialRange out of bounds
    expect(
      WorldSourceConfigSchema.safeParse({
        ...base,
        stats: [{ id: "birth", label: "Birth", initial: 1, initialRange: [0, 7], min: 1, max: 7 }],
      }).success,
    ).toBe(false);
  });

  test("validates optional cityWeights and jobWeights in IdentityPoolSchema", () => {
    const weightedPool = {
      schemaVersion: 1,
      countries: [
        {
          code: "TH",
          weight: 100,
          labels: { th: "ไทย", en: "Thailand" },
          names: { th: ["ก้อง", "ฟ้า"], en: ["Kong", "Fah"] },
          cities: { th: ["สายไหม", "พระนคร"], en: ["Sai Mai", "Phra Nakhon"] },
          cityWeights: [20, 5],
        },
      ],
      jobs: { th: ["แม่ค้า", "โปรแกรมเมอร์"], en: ["Vendor", "Coder"] },
      jobWeights: [70, 30],
    };
    expect(IdentityPoolSchema.safeParse(weightedPool).success).toBe(true);
    expect(
      IdentityPoolSchema.safeParse({
        ...weightedPool,
        jobWeights: [70],
      }).success,
    ).toBe(false);
    expect(
      IdentityPoolSchema.safeParse({
        ...weightedPool,
        countries: [{ ...weightedPool.countries[0], cityWeights: [20, 5, 1] }],
      }).success,
    ).toBe(false);
  });

  test("shares byte-identical stat-bounds validation across source and world stat schemas", () => {
    // All four stat schemas run the same refineStatBounds helper (primitives.ts);
    // error messages and issue paths are part of the public contract and must stay
    // byte-identical between the raw source format and the compiled world format.
    const issuesFor = (schema: z.ZodType, value: unknown) => {
      const result = schema.safeParse(value);
      if (result.success) {
        throw new Error("expected stat bounds validation to reject the value");
      }
      return result.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
    };

    // min > max (else-if suppresses the initial issue) — source and world parity
    expect(
      issuesFor(SourceStatSchema, { id: "hp", label: "HP", initial: 5, min: 10, max: 3 }),
    ).toEqual([{ path: ["min"], message: 'Stat "hp" min (10) must be <= max (3).' }]);
    expect(
      issuesFor(StatDefinitionSchema, {
        id: "hp",
        labelKey: "stat.hp",
        initial: 5,
        min: 10,
        max: 3,
      }),
    ).toEqual([{ path: ["min"], message: 'Stat "hp" min (10) must be <= max (3).' }]);

    // initial below min with no max -> ">= min" message branch
    expect(issuesFor(SourceStatSchema, { id: "hp", label: "HP", initial: -1, min: 0 })).toEqual([
      { path: ["initial"], message: 'Stat "hp" initial (-1) must be >= min (0).' },
    ]);
    // initial above max -> "within [min, max]" message branch
    expect(
      issuesFor(SourceStatSchema, { id: "hp", label: "HP", initial: 150, min: 0, max: 100 }),
    ).toEqual([{ path: ["initial"], message: 'Stat "hp" initial (150) must be within [0, 100].' }]);
    expect(
      issuesFor(StatDefinitionSchema, {
        id: "hp",
        labelKey: "stat.hp",
        initial: 150,
        min: 0,
        max: 100,
      }),
    ).toEqual([{ path: ["initial"], message: 'Stat "hp" initial (150) must be within [0, 100].' }]);

    // displayMode "bar" requires a finite max
    expect(
      issuesFor(SourceStatSchema, {
        id: "hp",
        label: "HP",
        initial: 50,
        min: 0,
        displayMode: "bar",
      }),
    ).toEqual([
      {
        path: ["displayMode"],
        message: 'Stat "hp" cannot use displayMode "bar" without a finite max.',
      },
    ]);
    expect(
      issuesFor(StatDefinitionSchema, {
        id: "hp",
        labelKey: "stat.hp",
        initial: 50,
        min: 0,
        displayMode: "bar",
      }),
    ).toEqual([
      {
        path: ["displayMode"],
        message: 'Stat "hp" cannot use displayMode "bar" without a finite max.',
      },
    ]);

    // labelRules[].displayMode "bar" requires a finite max
    expect(
      issuesFor(SourceStatSchema, {
        id: "hp",
        label: "HP",
        initial: 50,
        min: 0,
        labelRules: [
          {
            id: "r1",
            condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 10 },
            label: "Low",
            displayMode: "bar",
          },
        ],
      }),
    ).toEqual([
      {
        path: ["labelRules", 0, "displayMode"],
        message: 'Stat "hp" labelRule "r1" cannot use displayMode "bar" without a finite max.',
      },
    ]);
    expect(
      issuesFor(StatDefinitionSchema, {
        id: "hp",
        labelKey: "stat.hp",
        initial: 50,
        min: 0,
        labelRules: [
          {
            id: "r1",
            condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 10 },
            labelKey: "stat.hp.r1",
            displayMode: "bar",
          },
        ],
      }),
    ).toEqual([
      {
        path: ["labelRules", 0, "displayMode"],
        message: 'Stat "hp" labelRule "r1" cannot use displayMode "bar" without a finite max.',
      },
    ]);

    // initialRange: lo > hi, lo < min (no max), hi > max
    expect(
      issuesFor(SourceStatSchema, {
        id: "hp",
        label: "HP",
        initial: 3,
        min: 1,
        max: 7,
        initialRange: [7, 1],
      }),
    ).toEqual([
      { path: ["initialRange"], message: 'Stat "hp" initialRange [7, 1] must satisfy min <= max.' },
    ]);
    expect(
      issuesFor(SourceStatSchema, {
        id: "hp",
        label: "HP",
        initial: 5,
        min: 5,
        initialRange: [3, 7],
      }),
    ).toEqual([
      { path: ["initialRange"], message: 'Stat "hp" initialRange [3, 7] must be >= min (5).' },
    ]);
    expect(
      issuesFor(StatDefinitionSchema, {
        id: "hp",
        labelKey: "stat.hp",
        initial: 3,
        min: 1,
        max: 7,
        initialRange: [1, 9],
      }),
    ).toEqual([
      {
        path: ["initialRange"],
        message: 'Stat "hp" initialRange [1, 9] must be within [1, 7].',
      },
    ]);

    // Bounded variants: max is required, so they are exact special cases of the
    // full helper — identical min>max and within-range messages, no other issues.
    expect(
      issuesFor(BoundedSourceStatSchema, { id: "ax", label: "Ax", initial: 5, min: 10, max: 3 }),
    ).toEqual([{ path: ["min"], message: 'Stat "ax" min (10) must be <= max (3).' }]);
    expect(
      issuesFor(BoundedSourceStatSchema, { id: "ax", label: "Ax", initial: 50, min: 0, max: 10 }),
    ).toEqual([{ path: ["initial"], message: 'Stat "ax" initial (50) must be within [0, 10].' }]);
    expect(
      issuesFor(BoundedStatDefinitionSchema, {
        id: "ax",
        labelKey: "axis.ax",
        initial: 5,
        min: 10,
        max: 3,
      }),
    ).toEqual([{ path: ["min"], message: 'Stat "ax" min (10) must be <= max (3).' }]);
    expect(
      issuesFor(BoundedStatDefinitionSchema, {
        id: "ax",
        labelKey: "axis.ax",
        initial: -1,
        min: 0,
        max: 10,
      }),
    ).toEqual([{ path: ["initial"], message: 'Stat "ax" initial (-1) must be within [0, 10].' }]);

    // Valid values pass all four schemas (no spurious issues from the shared helper)
    expect(
      SourceStatSchema.safeParse({ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }).success,
    ).toBe(true);
    expect(
      StatDefinitionSchema.safeParse({
        id: "hp",
        labelKey: "stat.hp",
        initial: 50,
        min: 0,
        max: 100,
      }).success,
    ).toBe(true);
    expect(
      BoundedSourceStatSchema.safeParse({ id: "ax", label: "Ax", initial: 5, min: 0, max: 10 })
        .success,
    ).toBe(true);
    expect(
      BoundedStatDefinitionSchema.safeParse({
        id: "ax",
        labelKey: "axis.ax",
        initial: 5,
        min: 0,
        max: 10,
      }).success,
    ).toBe(true);
  });

  test("shares byte-identical field fragments and refiners across source/runtime schema pairs", () => {
    // The deduped fragments and shared refiner must keep every pair
    // behavior-identical: same required/optional fields, same defaults, same
    // rejection messages. Error messages and issue paths are part of the
    // public contract.
    const issuesFor = (schema: z.ZodType, value: unknown) => {
      const result = schema.safeParse(value);
      if (result.success) {
        throw new Error("expected validation to reject the value");
      }
      return result.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
    };

    // Item pair: shared fields enforced on both; kind default is source-only
    const itemBase = { id: "oil", maxStack: 5, shopLimitPerRun: 1 };
    expect(
      ItemDefinitionSchema.safeParse({ ...itemBase, labelKey: "item.oil", kind: "consumable" })
        .success,
    ).toBe(true);
    expect(SourceItemDefinitionSchema.safeParse({ ...itemBase, label: "Oil" }).success).toBe(true);
    expect(SourceItemDefinitionSchema.parse({ ...itemBase, label: "Oil" }).kind).toBe("keepsake");
    // shared fragment field (shopLimitPerRun) validates identically on both
    expect(
      ItemDefinitionSchema.safeParse({
        ...itemBase,
        labelKey: "item.oil",
        kind: "consumable",
        shopLimitPerRun: 0,
      }).success,
    ).toBe(false);
    expect(
      SourceItemDefinitionSchema.safeParse({ ...itemBase, label: "Oil", shopLimitPerRun: 0 })
        .success,
    ).toBe(false);
    // runtime kind has no default -> missing kind rejected
    expect(ItemDefinitionSchema.safeParse({ ...itemBase, labelKey: "item.oil" }).success).toBe(
      false,
    );

    // Npc template pair: defaults on both; roleKey/role required per variant
    const templateBase = {
      id: "mother",
      category: "family",
      initialCount: 1,
      initialAffinity: 70,
      namePoolId: "names",
      traitCount: 1,
    };
    const parsedTemplate = NpcTemplateSchema.parse({
      ...templateBase,
      roleKey: "cast.role.mother",
    });
    expect(parsedTemplate.initialCount).toBe(1);
    expect(parsedTemplate.initialAffinity).toBe(70);
    expect(parsedTemplate.traitCount).toBe(1);
    expect(SourceNpcTemplateSchema.parse({ ...templateBase, role: "Mother" }).initialAffinity).toBe(
      70,
    );
    expect(NpcTemplateSchema.safeParse(templateBase).success).toBe(false);
    expect(SourceNpcTemplateSchema.safeParse(templateBase).success).toBe(false);

    // Cast action pair: effects default [] on both; categories required
    expect(
      CastActionDefinitionSchema.safeParse({
        id: "visit",
        labelKey: "cast.action.visit.label",
        outcomeTextKey: "cast.action.visit.outcome",
        categories: ["family"],
      }).success,
    ).toBe(true);
    expect(
      SourceCastActionSchema.safeParse({
        id: "visit",
        label: "Visit",
        outcomeText: "You spent time together.",
        categories: ["family"],
      }).success,
    ).toBe(true);
    expect(
      CastActionDefinitionSchema.parse({
        id: "visit",
        labelKey: "cast.action.visit.label",
        outcomeTextKey: "cast.action.visit.outcome",
        categories: ["family"],
      }).effects,
    ).toEqual([]);
    expect(
      SourceCastActionSchema.safeParse({
        id: "visit",
        label: "Visit",
        outcomeText: "x",
        categories: [],
      }).success,
    ).toBe(false);

    // Focus mode pair: timeCost/effects defaults on both
    const sourceMode = SourceFocusModeSchema.parse({
      id: "rest",
      label: "Rest",
      logTexts: ["You rest quietly."],
    });
    expect(sourceMode.timeCost).toBe(1);
    expect(sourceMode.effects).toEqual([]);
    const runtimeMode = FocusModeSchema.parse({
      id: "rest",
      labelKey: "focus.rest.label",
      logTextKeys: ["focus.rest.log.0"],
    });
    expect(runtimeMode.timeCost).toBe(1);
    expect(runtimeMode.effects).toEqual([]);
    expect(
      SourceFocusModeSchema.safeParse({ id: "rest", label: "Rest", logTexts: [] }).success,
    ).toBe(false);
    expect(
      FocusModeSchema.safeParse({ id: "rest", labelKey: "focus.rest.label", logTextKeys: [] })
        .success,
    ).toBe(false);

    // Focus loop pair: shared refiner messages on both schemas
    const loopBase = {
      defaultFocusId: "rest",
      defaultInterruptChance: 0.35,
      maxTicksWithoutInterrupt: 5,
    };
    expect(
      issuesFor(SourceFocusLoopSchema, {
        ...loopBase,
        minTicksBetweenInterrupts: 6,
        modes: [{ id: "rest", label: "Rest", logTexts: ["x"] }],
      }),
    ).toEqual([
      {
        path: ["minTicksBetweenInterrupts"],
        message: "minTicksBetweenInterrupts (6) must be <= maxTicksWithoutInterrupt (5).",
      },
    ]);
    expect(
      issuesFor(FocusLoopConfigSchema, {
        ...loopBase,
        minTicksBetweenInterrupts: 6,
        modes: [{ id: "rest", labelKey: "focus.rest.label", logTextKeys: ["x"] }],
      }),
    ).toEqual([
      {
        path: ["minTicksBetweenInterrupts"],
        message: "minTicksBetweenInterrupts (6) must be <= maxTicksWithoutInterrupt (5).",
      },
    ]);
    expect(
      issuesFor(SourceFocusLoopSchema, {
        ...loopBase,
        minTicksBetweenInterrupts: 2,
        modes: [{ id: "other", label: "Other", logTexts: ["x"] }],
      }),
    ).toEqual([
      {
        path: ["defaultFocusId"],
        message: 'defaultFocusId "rest" does not match any declared focus mode.',
      },
    ]);
    expect(
      issuesFor(FocusLoopConfigSchema, {
        ...loopBase,
        minTicksBetweenInterrupts: 2,
        modes: [{ id: "other", labelKey: "focus.other.label", logTextKeys: ["x"] }],
      }),
    ).toEqual([
      {
        path: ["defaultFocusId"],
        message: 'defaultFocusId "rest" does not match any declared focus mode.',
      },
    ]);

    // Source-only third check: duplicate mode ids rejected on source schema only
    expect(
      issuesFor(SourceFocusLoopSchema, {
        ...loopBase,
        minTicksBetweenInterrupts: 2,
        modes: [
          { id: "rest", label: "Rest", logTexts: ["x"] },
          { id: "rest", label: "Rest Again", logTexts: ["y"] },
        ],
      }),
    ).toEqual([
      {
        path: ["modes", 1, "id"],
        message: 'Duplicate focus mode id "rest".',
      },
    ]);
    // The runtime schema has no duplicate-id check: same value parses fine
    // (maxJournalEntries default comes from the shared fragment)
    const runtimeLoop = FocusLoopConfigSchema.parse({
      ...loopBase,
      minTicksBetweenInterrupts: 2,
      modes: [
        { id: "rest", labelKey: "focus.rest.label", logTextKeys: ["x"] },
        { id: "rest", labelKey: "focus.rest.label", logTextKeys: ["y"] },
      ],
    });
    expect(runtimeLoop.maxJournalEntries).toBe(30);

    // Stat pairs: shared fragments keep labelRules per-schema (not byte-identical)
    expect(
      SourceStatSchema.safeParse({
        id: "hp",
        label: "HP",
        initial: 50,
        min: 0,
        max: 100,
        labelRules: [
          {
            id: "r1",
            condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 10 },
            label: "Low",
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      StatDefinitionSchema.safeParse({
        id: "hp",
        labelKey: "stat.hp",
        initial: 50,
        min: 0,
        max: 100,
        labelRules: [
          {
            id: "r1",
            condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 10 },
            labelKey: "stat.hp.r1",
          },
        ],
      }).success,
    ).toBe(true);
    // Bounded fragments don't leak full-stat fields: displayMode is stripped
    // from the parsed output (bounded shape has no displayMode key)
    const boundedSource = BoundedSourceStatSchema.parse({
      id: "ax",
      label: "Ax",
      initial: 5,
      min: 0,
      max: 10,
      displayMode: "bar",
    });
    expect("displayMode" in boundedSource).toBe(false);
    const boundedRuntime = BoundedStatDefinitionSchema.parse({
      id: "ax",
      labelKey: "axis.ax",
      initial: 5,
      min: 0,
      max: 10,
      displayMode: "bar",
    });
    expect("displayMode" in boundedRuntime).toBe(false);
  });
});
