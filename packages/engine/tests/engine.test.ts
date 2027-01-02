import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type CastConfig,
  type GameState,
  type GlobalChunk,
  type IdentityPool,
  type NpcRecord,
  SCHEMA_VERSION,
  type Storylet,
  type StoryletChunk,
  type WorldManifest,
} from "@zerostory/schema";
import {
  ChunkLoader,
  DeterministicButtonRouter,
  ENGINE_SCHEMA_VERSION,
  type Fetcher,
  GameSession,
  SeededRNG,
  advanceFocusTick,
  applyEffects,
  computeEffectiveStoryletWeight,
  createGameSession,
  createInitialState,
  deriveCharacterSeed,
  deserializeState,
  dispatchOffStoryletCommand,
  evaluateArchetype,
  evaluateEnding,
  evaluatePredicate,
  findAvailableMatchingNpcs,
  getCompendiumKey,
  getSaveKey,
  interpolateText,
  isNpcAvailable,
  isValidGameState,
  loadCompendium,
  projectCompendiumView,
  projectTurnDelta,
  reconcileActiveFocus,
  recordCompletedRun,
  resolveCharacterAssetPath,
  resolveCharacterRig,
  resolveCharacterState,
  resolveFocusInterrupt,
  resolveNpcStrings,
  resolvePersonaView,
  resolveStatPresentation,
  rollInitialCast,
  rollPersonaIndices,
  selectBeatCheckpointOnly,
  selectNextStorylet,
  selectNonBeatStorylet,
  selectTopMilestones,
  serializeState,
  spawnNpcFromTemplate,
} from "../src/index.ts";

const FIXTURE_DIR = resolve(import.meta.dir, "fixtures/mini-island");
const SHA_A = "a".repeat(64);

function createFixtureFetcher(options?: {
  onRequest?: (url: string) => void;
  failUrls?: Map<string, number>;
}): Fetcher {
  return async (rawUrl: string) => {
    options?.onRequest?.(rawUrl);
    const cleanPath = rawUrl.replace(/^\.\//, "").split("?")[0] ?? "";
    const remainingFails = options?.failUrls?.get(cleanPath) ?? 0;
    if (remainingFails > 0) {
      options?.failUrls?.set(cleanPath, remainingFails - 1);
      return {
        ok: false,
        status: 503,
        json: async () => {
          throw new Error("503");
        },
        text: async () => "Service Unavailable",
      };
    }

    const fullPath = join(FIXTURE_DIR, cleanPath);
    try {
      const content = readFileSync(fullPath, "utf8");
      return {
        ok: true,
        status: 200,
        json: async () => JSON.parse(content),
        text: async () => content,
      };
    } catch {
      return {
        ok: false,
        status: 404,
        json: async () => {
          throw new Error("404");
        },
        text: async () => "Not Found",
      };
    }
  };
}

describe("@zerostory/engine", () => {
  test("static scan: zero Math.random calls in packages/engine/src", () => {
    const srcDir = resolve(import.meta.dir, "../src");
    const files = readdirSync(srcDir).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const content = readFileSync(join(srcDir, file), "utf8");
      expect(content).not.toContain("Math.random");
    }
  });

  test("SeededRNG produces deterministic sequences and weighted picks", () => {
    const rngA = new SeededRNG(1337);
    const rngB = new SeededRNG(1337);
    expect(Array.from({ length: 10 }, () => rngA.nextFloat())).toEqual(
      Array.from({ length: 10 }, () => rngB.nextFloat()),
    );
    const restored = SeededRNG.fromState(rngA.getState());
    expect(restored.nextFloat()).toBe(rngA.nextFloat());
    expect(new SeededRNG(1).pickWeighted([])).toBeNull();
  });

  test("evaluatePredicate handles all operators and missing stats/axes", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = {
      ...createInitialState(globalChunk, manifest, 7),
      phase: 2,
      tick: 8,
      flags: ["camp_ready"],
      inventory: { flare_gun: 2 },
    };

    expect(
      evaluatePredicate({ op: "cmp", target: "stat", id: "health", cmp: "eq", value: 80 }, state),
    ).toBe(true);
    expect(
      evaluatePredicate({ op: "cmp", target: "stat", id: "missing", cmp: "gte", value: 0 }, state),
    ).toBe(false);
    expect(evaluatePredicate({ op: "cmp_phase", cmp: "gt", value: 1 }, state)).toBe(true);
    expect(evaluatePredicate({ op: "has_flag", flag: "camp_ready" }, state)).toBe(true);
    expect(evaluatePredicate({ op: "has_item", item: "flare_gun" }, state)).toBe(true);
    expect(evaluatePredicate({ op: "has_item", item: "flare_gun", minQty: 2 }, state)).toBe(true);
    expect(evaluatePredicate({ op: "has_item", item: "flare_gun", minQty: 3 }, state)).toBe(false);
    expect(evaluatePredicate({ op: "tick_between", min: 6, max: 10 }, state)).toBe(true);
  });

  test("interpolateText resolves tokens including persona.job and warns on unknown", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = createInitialState(globalChunk, manifest, 1);
    const warnings: string[] = [];
    const persona = {
      displayName: "Aiko",
      country: "Japan",
      city: "Osaka",
      job: "Engineer",
      subtitle: "Osaka, Japan",
      badge: "Engineer",
    };

    const text = interpolateText(
      "Day {{phase}} Turn {{turn}} {{persona.name}} ({{persona.job}}) in {{persona.city}} {{stat.nope}}",
      state,
      (msg) => warnings.push(msg),
      persona,
    );
    expect(text).toBe("Day 1 Turn 1 Aiko (Engineer) in Osaka ");
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("stat.nope");
  });

  test("applyEffects clamps values and projects TurnDelta", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const initial = createInitialState(globalChunk, manifest, 1);

    const { nextState, diffLog } = applyEffects(
      initial,
      [
        { op: "stat_delta", stat: "health", delta: 500 },
        { op: "stat_delta", stat: "hydration", delta: -500 },
        { op: "axis_delta", axis: "cautious_bold", delta: 150 },
        { op: "set_flag", flag: "f1" },
        { op: "add_item", item: "flare_gun" },
        { op: "add_milestone", milestoneId: "wreck" },
        { op: "advance_phase", delta: 1 },
      ],
      14,
      globalChunk,
      "s1_shore",
    );

    expect(nextState.stats.health).toBe(100);
    expect(nextState.stats.hydration).toBe(0);
    expect(nextState.axes.cautious_bold).toBe(100);
    expect(nextState.phase).toBe(3);
    expect(diffLog.length).toBeGreaterThan(0);
  });

  test("deserializeState enforces hydrationStatus, zerostory:save:<slug>, and rejects __proto__", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const valid = createInitialState(globalChunk, manifest, 99);
    expect(getSaveKey(manifest.slug ?? manifest.worldHash)).toBe("zerostory:save:mini-island");

    expect(deserializeState(null, globalChunk, manifest, 1).hydrationStatus).toBe("fresh");

    const ok = deserializeState(serializeState(valid), globalChunk, manifest, 1);
    expect(ok.wasReset).toBe(false);
    expect(ok.hydrationStatus).toBe("restored");
    expect(ok.state.seed).toBe(99);

    const wrongVersion = deserializeState(
      JSON.stringify({ ...valid, schemaVersion: 4 }),
      globalChunk,
      manifest,
      5,
    );
    expect(wrongVersion.wasReset).toBe(true);
    expect(wrongVersion.hydrationStatus).toBe("invalid");

    const wrongHash = deserializeState(
      serializeState({ ...valid, worldHash: "old-hash" }),
      globalChunk,
      manifest,
      6,
    );
    expect(wrongHash.hydrationStatus).toBe("reset_world_changed");

    const badJson = deserializeState("{not valid json", globalChunk, manifest, 7);
    expect(badJson.hydrationStatus).toBe("invalid");

    // Prototype pollution key inside stats
    const pollutedJson = JSON.stringify({
      ...valid,
      stats: JSON.parse('{"__proto__": 1, "health": 80}'),
    });
    const polluted = deserializeState(pollutedJson, globalChunk, manifest, 8);
    expect(polluted.hydrationStatus).toBe("invalid");
    expect(isValidGameState(JSON.parse(pollutedJson))).toBe(false);
  });

  test("createGameSession loads with storage, tracks turnDelta, and never text-fetches non-SVG/audio assets", async () => {
    const requestedUrls: string[] = [];
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    const baseFetcher = createFixtureFetcher({ onRequest: (u) => requestedUrls.push(u) });
    const customFetcher: Fetcher = async (rawUrl) => {
      const res = await baseFetcher(rawUrl);
      if (rawUrl.includes("manifest.json") && res.ok) {
        const manifest = (await res.json()) as WorldManifest;
        manifest.assets.beach_day = {
          kind: "image",
          path: "assets/beach_day.png",
          width: 512,
          height: 512,
          format: "png",
          bytes: 1024,
          sha256: SHA_A,
          pixelated: true,
        };
        manifest.assets.rain_loop = {
          kind: "audio",
          path: "assets/audio/rain.ogg",
          format: "ogg",
          bytes: 4096,
          sha256: SHA_A,
          loop: true,
        };
        manifest.assets.click_sfx = {
          kind: "audio",
          path: "assets/audio/click.wav",
          format: "wav",
          bytes: 2048,
          sha256: SHA_A,
          loop: false,
        };
        return {
          ok: true,
          status: 200,
          json: async () => manifest,
          text: async () => JSON.stringify(manifest),
        };
      }
      if (rawUrl.includes("chunks/chunk-1.json") && res.ok) {
        const chunk = (await res.json()) as StoryletChunk;
        const first = chunk.storylets[0];
        if (first) {
          first.audioTag = "rain_loop";
          first.sfxTag = "click_sfx";
          if (first.actions[0]) first.actions[0].sfxTag = "click_sfx";
        }
        return {
          ok: true,
          status: 200,
          json: async () => chunk,
          text: async () => JSON.stringify(chunk),
        };
      }
      return res;
    };

    const { session, view } = await createGameSession({
      packUrl: ".",
      fetcher: customFetcher,
      seed: 42,
      storage,
    });
    expect(view.hydrationStatus).toBe("fresh");
    expect(view.turnDelta).toBeNull();
    expect(view.phase).toBe(1);
    expect(view.maxPhase).toBe(2);
    expect(view.turn).toBe(1);
    expect(view.axes.length).toBe(1);
    expect(view.hasAudioAssets).toBe(true);
    expect(view.currentStorylet?.audioTag).toBe("rain_loop");
    expect(view.currentStorylet?.audioUrl).toContain("assets/audio/rain.ogg?v=");
    expect(view.currentStorylet?.audioAsset?.loop).toBe(true);
    expect(view.currentStorylet?.sfxTag).toBe("click_sfx");
    expect(view.currentStorylet?.sfxUrl).toContain("assets/audio/click.wav?v=");
    expect(view.currentStorylet?.actions[0]?.sfxTag).toBe("click_sfx");
    expect(view.currentStorylet?.actions[0]?.sfxUrl).toContain("assets/audio/click.wav?v=");
    expect(requestedUrls.some((u) => u.includes("assets/beach_day.png"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("assets/audio/rain.ogg"))).toBe(false);
    expect(requestedUrls.some((u) => u.includes("assets/audio/click.wav"))).toBe(false);

    // Without audio assets, hasAudioAssets is false
    const plain = await createGameSession({
      packUrl: ".",
      fetcher: createFixtureFetcher(),
      seed: 42,
    });
    expect(plain.view.hasAudioAssets).toBe(false);

    const v2 = await session.choose({ kind: "button", actionId: "a1_search_wreck" });
    expect(v2.turnDelta?.inventoryDeltas.flare_gun).toBe(1);
    expect(v2.inventoryItems.some((i) => i.id === "flare_gun" && i.qty === 1)).toBe(true);
    expect(store.has("zerostory:save:mini-island")).toBe(true);

    // Restoring from storage returns "restored"
    const restored = await createGameSession({
      packUrl: ".",
      fetcher: customFetcher,
      seed: 99,
      storage,
    });
    expect(restored.view.hydrationStatus).toBe("restored");
    expect(restored.view.state.seed).toBe(42);
  });

  test("StoryletMatcher, EndingEvaluator, and DeterministicButtonRouter", async () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = {
      ...createInitialState(globalChunk, manifest, 1),
      flags: ["flare_fired"],
      stats: { health: 0, hydration: 0 },
      axes: { cautious_bold: 20 },
      milestones: ["wreck", "coconut", "camp", "signal"],
    };

    expect(evaluateEnding(state, globalChunk)?.id).toBe("end_signal_rescue");
    expect(evaluateArchetype(state, globalChunk)?.id).toBe("arch_bold");
    expect(selectTopMilestones(state.milestones, 3, globalChunk.milestones)).toEqual([
      "wreck",
      "camp",
      "signal",
    ]);

    const lockedStorylet: Storylet = {
      id: "locked",
      chunkId: "chunk-1",
      titleKey: "t",
      bodyKey: "b",
      bgTag: "beach_day",
      isBeatCheckpoint: true,
      priority: 1,
      weight: 10,
      cooldownTurns: 3,
      repeatable: true,
      actions: [
        {
          id: "impossible",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          condition: { op: "has_flag", flag: "never_set" },
          effects: [],
        },
      ],
    };
    expect(selectNextStorylet(state, [lockedStorylet]).storylet).toBeNull();

    const router = new DeterministicButtonRouter();
    expect(await router.route(state, lockedStorylet, { kind: "free_text", text: "hi" })).toEqual({
      kind: "deflect",
      reason: "free_text_disabled",
    });
  });

  test("GameSession deterministic replay, chunk-2 lazy load, retry backoff, and locale rollback", async () => {
    const delays: number[] = [];
    const requestedUrls: string[] = [];
    const failUrls = new Map<string, number>([["chunks/chunk-2.json", 1]]);

    const loader = new ChunkLoader({
      fetcher: createFixtureFetcher({ onRequest: (u) => requestedUrls.push(u), failUrls }),
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    const session = new GameSession({ loader, seed: 42 });
    const v1 = await session.init();
    expect(v1.currentStorylet?.id).toBe("s1_shore");

    const v2 = await session.choose({ kind: "button", actionId: "a1_search_wreck" });
    expect(v2.state.inventory.flare_gun).toBe(1);

    const nextActionId = v2.currentStorylet?.actions[0]?.id as string;
    const v3 = await session.choose({ kind: "button", actionId: nextActionId });
    expect(v3.phase).toBe(2);
    expect(v3.state.loadedChunkIds).toContain("chunk-2");
    expect(delays).toContain(500);
    expect(requestedUrls.some((u) => u.includes("chunks/chunk-2.json?v=mini-island3"))).toBe(true);

    const v3Th = await session.switchLocale("th");
    expect(v3Th.locale).toBe("th");
    expect(v3Th.turnDelta).toBeNull();
    expect(v3Th.currentStorylet?.title).toBe("ราตรีกลางป่าทึบ");

    const vEnd = await session.choose({ kind: "button", actionId: "a1_fire_flare" });
    expect(vEnd.isGameOver).toBe(true);
    expect(vEnd.ending?.id).toBe("end_signal_rescue");

    const failLoader = new ChunkLoader({
      fetcher: createFixtureFetcher({ failUrls: new Map([["locales/th/global.json", 10]]) }),
      sleep: async () => {},
    });
    const failSession = new GameSession({ loader: failLoader, seed: 1 });
    await failSession.init();
    await expect(failSession.switchLocale("th")).rejects.toThrow();
    expect(failSession.getView().locale).toBe("en");
  });

  test("resolveCharacterState, resolveCharacterAssetPath, and resolveCharacterRig", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = createInitialState(globalChunk, manifest, 42);
    const s1 = deriveCharacterSeed(42);
    const charState = resolveCharacterState(state, {
      defaultMood: "neutral",
      moodRules: [],
      ageStages: [{ stage: "young", minPhase: 1 }],
    });
    expect(charState).toEqual({ seed: s1, mood: "neutral", ageStage: "young" });

    const entryBase = {
      format: "svg" as const,
      width: 128,
      height: 128,
      pixelated: false,
      bytes: 100,
      sha256: SHA_A,
    };
    const pack = {
      entries: {
        v1_young_neutral: { ...entryBase, path: "assets/characters/v1_young_neutral.svg" },
        young: { ...entryBase, path: "assets/characters/young.svg" },
        neutral: { ...entryBase, path: "assets/characters/neutral.svg" },
        default: { ...entryBase, path: "assets/characters/default.svg" },
      },
    };
    expect(resolveCharacterAssetPath(charState, pack, 1)).toBe(
      "assets/characters/v1_young_neutral.svg",
    );
    // Without variantIndex, ageStage ("young") wins over mood ("neutral")
    expect(resolveCharacterAssetPath(charState, pack)).toBe("assets/characters/young.svg");

    // v2 rig resolution: base identity + anchors + stacked overlays + hide
    const rigAsset = (p: string) => ({
      path: p,
      format: "png" as const,
      width: 64,
      height: 64,
      pixelated: true,
      bytes: 64,
      sha256: SHA_A,
    });
    const rigPack = {
      schemaVersion: 2 as const,
      canvas: { width: 64, height: 64 },
      pixelated: true,
      slots: [
        { id: "body", z: 10, optional: false, stack: false },
        { id: "eyes", z: 20, optional: false, stack: false, anchorFrom: "body" },
        { id: "injury", z: 30, optional: true, stack: true },
      ],
      parts: {
        body: [{ id: "fox", asset: rigAsset("body/fox.png"), anchors: { eyes: [2, -4] } }],
        eyes: [
          {
            id: "round",
            asset: rigAsset("eyes/round.png"),
            variants: { dead: rigAsset("eyes/dead.png") },
          },
        ],
        injury: [
          { id: "scratches", asset: rigAsset("injury/scratches.png") },
          { id: "blood", asset: rigAsset("injury/blood.png") },
        ],
      },
    };
    const rigState = { ...state, stats: { ...state.stats, lantern: 20 } };
    const layers = resolveCharacterRig(
      rigState,
      {
        defaultMood: "neutral",
        moodRules: [],
        rules: [
          {
            slot: "injury",
            part: "scratches",
            priority: 10,
            condition: { op: "cmp", target: "stat", id: "lantern", cmp: "lte", value: 60 },
          },
          {
            slot: "injury",
            part: "blood",
            priority: 20,
            condition: { op: "cmp", target: "stat", id: "lantern", cmp: "lte", value: 30 },
          },
          {
            slot: "eyes",
            variant: "dead",
            priority: 100,
            condition: { op: "cmp", target: "stat", id: "lantern", cmp: "lte", value: 25 },
          },
        ],
      },
      rigPack,
    );
    expect(layers.map((l) => l.path)).toEqual([
      "body/fox.png",
      "eyes/dead.png",
      "injury/scratches.png",
      "injury/blood.png",
    ]);
    expect(layers[1]?.x).toBe(2);
    expect(layers[1]?.y).toBe(-4);
  });

  test("locale-agnostic identity rolling and resolution without requiring 'en'", () => {
    const pool: IdentityPool = {
      schemaVersion: 1,
      countries: [
        {
          code: "JP",
          weight: 100,
          labels: { ja: "日本", th: "ญี่ปุ่น" },
          names: { ja: ["健二", "由紀"], th: ["เคนจิ", "ยูกิ"] },
          cities: { ja: ["大阪", "東京"], th: ["โอซาก้า", "โตเกียว"] },
        },
      ],
      jobs: { ja: ["技師", "料理人"], th: ["วิศวกร", "เชฟ"] },
    };

    const p1 = rollPersonaIndices(42, pool, "ja");
    const p2 = rollPersonaIndices(42, pool, "ja");
    expect(p1).toEqual(p2);

    const jaView = resolvePersonaView(p1, pool, "ja", "ja");
    expect(jaView.country).toBe("日本");
    const fallbackView = resolvePersonaView(p1, pool, "fr", "ja");
    expect(fallbackView.country).toBe("日本");
  });

  test("unbounded stats, cast RNG isolation, living-only maxCastSize, off-storylet reducer, and reload stability", () => {
    const manifest: WorldManifest = {
      schemaVersion: 5,
      worldHash: "lifesim-v5",
      slug: "lifesim",
      defaultLocale: "en",
      locales: ["en"],
      chunkStrategy: "single",
      initialChunkId: "c1",
      allowFreeText: false,
      enableProseTokens: false,
      defaultSceneAspect: { width: 1, height: 1 },
      chunks: {
        c1: {
          chunkId: "c1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: [],
        },
      },
      assets: {},
    };

    const globalChunk: GlobalChunk = {
      schemaVersion: 5,
      worldHash: "lifesim-v5",
      ticksPerPhase: 3,
      maxPhase: 3,
      maxItemActionsPerPhase: 3,
      stats: [
        { id: "energy", labelKey: "stat.energy", initial: 50, min: 0, max: 100 },
        { id: "money", labelKey: "stat.money", initial: 600, min: 0 },
      ],
      axes: [],
      milestones: [],
      items: [
        {
          id: "coffee",
          labelKey: "item.coffee",
          kind: "consumable",
          maxStack: 5,
          price: { stat: "money", amount: 50 },
          useEffects: [{ op: "stat_delta", stat: "energy", delta: 20 }],
        },
        {
          id: "flowers",
          labelKey: "item.flowers",
          kind: "gift",
          maxStack: 5,
          price: { stat: "money", amount: 40 },
          giftAffinityDelta: 15,
        },
        {
          id: "sedan_car",
          labelKey: "item.sedan_car",
          kind: "keepsake",
          price: { stat: "money", amount: 500 },
          shopLimitPerRun: 1,
          onAcquire: [{ op: "set_flag", flag: "has_car" }],
        },
      ],
      cast: {
        maxCastSize: 2,
        maxSocialActionsPerPhase: 2,
        namePoolSizes: { people: 3, pets: 2 },
        traitPoolSize: 2,
        templates: [
          {
            id: "mother",
            category: "family",
            roleKey: "cast.role.mother",
            initialCount: 1,
            initialAffinity: 60,
            namePoolId: "people",
            traitCount: 1,
          },
          {
            id: "dog",
            category: "pet",
            roleKey: "cast.role.dog",
            initialCount: 1,
            initialAffinity: 70,
            namePoolId: "pets",
            traitCount: 1,
          },
        ],
        actions: [
          {
            id: "visit",
            labelKey: "cast.action.visit.label",
            outcomeTextKey: "cast.action.visit.outcome",
            categories: ["family"],
            cooldownPhases: 1,
            affinityDelta: 10,
            effects: [{ op: "stat_delta", stat: "energy", delta: -5 }],
          },
        ],
      },
      endings: [
        {
          id: "end_done",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 4 },
          titleKey: "e.t",
          epilogueKey: "e.e",
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_done",
      archetypes: [],
      globalStorylets: [],
    };

    const storylet: Storylet = {
      id: "s1",
      chunkId: "c1",
      titleKey: "t",
      bodyKey: "b",
      bgTag: "bg",
      targetNpc: { category: "family", status: "alive", pick: "highest_affinity" },
      isBeatCheckpoint: false,
      priority: 1,
      weight: 1,
      cooldownTurns: 0,
      repeatable: true,
      actions: [
        {
          id: "ok",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          effects: [{ op: "stat_delta", stat: "money", delta: 1000 }],
        },
      ],
    };

    // Unbounded stat clamping & domain-isolated cast RNG
    const castConfig = globalChunk.cast;
    if (!castConfig) throw new Error("Expected castConfig");
    const state0 = createInitialState(globalChunk, manifest, 42);
    expect(state0.rngState).toBe(42);
    expect(Object.keys(state0.cast ?? {})).toEqual(["npc_0", "npc_1"]);
    const castCopy = rollInitialCast(42, castConfig);
    expect(state0.cast).toEqual(castCopy.cast);

    const { nextState: richState } = applyEffects(
      state0,
      [
        { op: "stat_delta", stat: "money", delta: 5000 },
        { op: "stat_delta", stat: "energy", delta: 500 },
      ],
      0,
      globalChunk,
    );
    expect(richState.stats.money).toBe(5600); // Unbounded!
    expect(richState.stats.energy).toBe(100); // Bounded!

    // Living-only maxCastSize: at maxCastSize=2, spawn is no-op; once one departs, spawn succeeds
    const blockedSpawn = spawnNpcFromTemplate(state0, castConfig, "dog");
    expect(blockedSpawn.npc).toBeNull();
    const { nextState: afterDepart } = applyEffects(
      state0,
      [{ op: "npc_status", target: "npc_1", status: "departed" }],
      0,
      globalChunk,
    );
    const allowedSpawn = spawnNpcFromTemplate(afterDepart, castConfig, "dog");
    expect(allowedSpawn.npc).not.toBeNull();
    expect(allowedSpawn.npc?.id).toBe("npc_2");

    // Select targetNpc storylet
    const match = selectNextStorylet(state0, [storylet]);
    expect(match.storylet?.id).toBe("s1");
    expect(match.activeNpcId).toBe("npc_0");
    let st: GameState = {
      ...state0,
      currentStoryletId: match.storylet?.id,
      activeNpcId: match.activeNpcId,
    };

    // Buy keepsake: deducts money, fires onAcquire once, enforces shopLimitPerRun
    const buyCar = dispatchOffStoryletCommand(
      st,
      { kind: "buy_item", itemId: "sedan_car" },
      globalChunk,
      storylet,
    );
    expect(buyCar.ok).toBe(true);
    if (!buyCar.ok) throw new Error("expected ok");
    expect(buyCar.nextState.stats.money).toBe(100);
    expect(buyCar.nextState.inventory.sedan_car).toBe(1);
    expect(buyCar.nextState.flags).toContain("has_car");
    expect(buyCar.traceToken).toBe("shop:buy:sedan_car");
    st = buyCar.nextState;

    const buyCarAgain = dispatchOffStoryletCommand(
      st,
      { kind: "buy_item", itemId: "sedan_car" },
      globalChunk,
      storylet,
    );
    expect(buyCarAgain.ok).toBe(false);
    if (!buyCarAgain.ok) expect(buyCarAgain.reason).toBe("run_limit_reached");

    // Buy flowers & gift to npc_0 (uses social budget, no cooldown)
    const buyFlowers = dispatchOffStoryletCommand(
      st,
      { kind: "buy_item", itemId: "flowers" },
      globalChunk,
      storylet,
    );
    expect(buyFlowers.ok).toBe(true);
    if (!buyFlowers.ok) throw new Error("expected ok");
    st = buyFlowers.nextState;

    const visitRes = dispatchOffStoryletCommand(
      st,
      { kind: "cast_action", npcId: "npc_0", actionId: "visit" },
      globalChunk,
      storylet,
    );
    expect(visitRes.ok).toBe(true);
    if (!visitRes.ok) throw new Error("expected ok");
    expect(visitRes.nextState.cast?.npc_0?.affinity).toBe(70);
    expect(visitRes.turnDelta.castDeltas.npc_0).toBe(10);
    st = visitRes.nextState;

    // Second visit in same phase blocked by cooldown
    const visitCooldown = dispatchOffStoryletCommand(
      st,
      { kind: "cast_action", npcId: "npc_0", actionId: "visit" },
      globalChunk,
      storylet,
    );
    expect(visitCooldown.ok).toBe(false);
    if (!visitCooldown.ok) expect(visitCooldown.reason).toBe("action_on_cooldown");

    // Gift flowers uses 2nd social action
    const giftRes = dispatchOffStoryletCommand(
      st,
      { kind: "gift_item", npcId: "npc_0", itemId: "flowers" },
      globalChunk,
      storylet,
    );
    expect(giftRes.ok).toBe(true);
    if (!giftRes.ok) throw new Error("expected ok");
    expect(giftRes.nextState.cast?.npc_0?.affinity).toBe(85);
    expect(giftRes.nextState.inventory.flowers).toBeUndefined();
    st = giftRes.nextState;

    // 3rd social action rejected by social_budget_exhausted
    const budgetHit = dispatchOffStoryletCommand(
      st,
      { kind: "cast_action", npcId: "npc_0", actionId: "visit" },
      globalChunk,
      storylet,
    );
    expect(budgetHit.ok).toBe(false);
    if (!budgetHit.ok) expect(budgetHit.reason).toBe("social_budget_exhausted");

    // Softlock guard rejects off-storylet command that invalidates currentStorylet.condition
    const gatedStorylet: Storylet = {
      ...storylet,
      condition: { op: "cmp", target: "stat", id: "money", cmp: "gte", value: 60 },
    };
    const buyCoffeeSoftlock = dispatchOffStoryletCommand(
      st,
      { kind: "buy_item", itemId: "coffee" },
      globalChunk,
      gatedStorylet,
    );
    expect(buyCoffeeSoftlock.ok).toBe(false);
    if (!buyCoffeeSoftlock.ok) expect(buyCoffeeSoftlock.reason).toBe("softlock_guard");

    // Safe-key validation rejects __proto__ in inventory/cast/runActionCounts
    const pollutedInv = JSON.parse(
      JSON.stringify({ ...st, inventory: JSON.parse('{"__proto__": 1}') }),
    );
    expect(isValidGameState(pollutedInv)).toBe(false);
  });

  test("resolves Cast NPC Reactive Characters with MC rule reuse, initialAgeOffset, slotOverrides, $self predicates, and deceased fallback", () => {
    const assetRef = (path: string) => ({
      path,
      format: "svg" as const,
      width: 64,
      height: 64,
      pixelated: false,
      bytes: 100,
      sha256: "a".repeat(64),
    });

    const humanRig = {
      schemaVersion: 2 as const,
      canvas: { width: 64, height: 64 },
      pixelated: false,
      slots: [
        { id: "body", z: 0, optional: false, stack: false },
        { id: "hair", z: 1, optional: false, stack: false },
        { id: "fx", z: 2, optional: true, stack: true },
      ],
      parts: {
        body: [
          { id: "young_body", asset: assetRef("assets/characters/young.svg") },
          { id: "elder_body", asset: assetRef("assets/characters/elder.svg") },
        ],
        hair: [
          { id: "short_hair", asset: assetRef("assets/characters/short.svg") },
          { id: "long_hair", asset: assetRef("assets/characters/long.svg") },
        ],
        fx: [
          { id: "halo", asset: assetRef("assets/characters/halo.svg") },
          { id: "heart", asset: assetRef("assets/characters/heart.svg") },
        ],
      },
    };

    const mcConfig = {
      defaultMood: "neutral" as const,
      moodRules: [],
      ageStages: [
        { stage: "young", minPhase: 1 },
        { stage: "elder", minPhase: 20 },
      ],
      rules: [
        {
          slot: "body",
          priority: 10,
          part: "elder_body",
          condition: { op: "cmp_phase" as const, cmp: "gte" as const, value: 20 },
        },
        {
          slot: "fx",
          priority: 20,
          part: "heart",
          condition: {
            op: "npc_affinity" as const,
            target: "$self",
            cmp: "gte" as const,
            value: 75,
          },
        },
        {
          slot: "fx",
          priority: 30,
          part: "halo",
          condition: { op: "npc_status" as const, target: "$self", status: "deceased" as const },
        },
      ],
    };

    const parentNpc = {
      id: "npc_0",
      templateId: "parent",
      category: "family" as const,
      nameIndex: 0,
      traitIndices: [],
      status: "alive" as const,
      affinity: 80,
      joinedPhase: 1,
    };
    const petNpc = {
      id: "npc_1",
      templateId: "dog",
      category: "pet" as const,
      nameIndex: 1,
      traitIndices: [],
      status: "deceased" as const,
      affinity: 50,
      joinedPhase: 2,
    };

    const state: GameState = {
      schemaVersion: 5,
      worldHash: "test",
      phase: 2,
      tick: 0,
      turn: 1,
      stats: { hp: 100 },
      axes: {},
      inventory: {},
      flags: [],
      visitedStorylets: {},
      milestones: [],
      loadedChunkIds: ["c1"],
      seed: 42,
      rngState: 42,
      cast: { npc_0: parentNpc, npc_1: petNpc },
    };

    // Parent reuses MC rules verbatim with initialAgeOffset: 25 -> effectivePhase = 27 >= 20 -> elder_body + heart fx + pinned hair
    const parentLayers = resolveCharacterRig(state, mcConfig, humanRig, {
      npc: parentNpc,
      template: { initialAgeOffset: 25, slotOverrides: { hair: "long_hair" } },
    });
    expect(parentLayers.find((l) => l.slotId === "body")?.partId).toBe("elder_body");
    expect(parentLayers.find((l) => l.slotId === "hair")?.partId).toBe("long_hair");
    expect(parentLayers.find((l) => l.slotId === "fx")?.partId).toBe("heart");

    // Deceased pet: v1 mood automatically resolves "dead", custom ageStages ("puppy"/"adult") evaluated from joinedPhase
    const petConfig = {
      defaultMood: "happy" as const,
      moodRules: [],
      ageStages: [
        { stage: "puppy", minPhase: 1 },
        { stage: "adult", minPhase: 3 },
      ],
      rules: [
        {
          slot: "fx",
          priority: 10,
          part: "halo",
          condition: { op: "npc_status" as const, target: "$self", status: "deceased" as const },
        },
      ],
    };
    const petState = resolveCharacterState(state, petConfig, { npc: petNpc });
    expect(petState.mood).toBe("dead");
    expect(petState.ageStage).toBe("puppy");

    const petLayers = resolveCharacterRig(state, petConfig, humanRig, { npc: petNpc });
    expect(petLayers.find((l) => l.slotId === "fx")?.partId).toBe("halo");
  });

  test("resolves Cast NPC names from Identity Pool ($identity) with locale switching and family country inheritance", () => {
    const identityPool = {
      schemaVersion: 1 as const,
      countries: [
        {
          code: "TH" as const,
          weight: 1,
          labels: { en: "Thailand", th: "ไทย" },
          names: { en: ["Somchai", "Niran"], th: ["สมชาย", "นิรันดร์"] },
          cities: { en: ["Bangkok"], th: ["กรุงเทพฯ"] },
        },
        {
          code: "JP" as const,
          weight: 100,
          labels: { en: "Japan", th: "ญี่ปุ่น" },
          names: { en: ["Haruto", "Yuki"], th: ["ฮารุโตะ", "ยูกิ"] },
          cities: { en: ["Tokyo"], th: ["โตเกียว"] },
        },
      ],
      jobs: { en: ["Keeper"], th: ["ผู้เฝ้าประภาคาร"] },
    };

    const castConfig = {
      maxCastSize: 6,
      maxSocialActionsPerPhase: 2,
      namePoolSizes: {},
      traitPoolSize: 0,
      templates: [
        {
          id: "sibling",
          category: "family" as const,
          roleKey: "cast.role.sibling",
          initialCount: 1,
          initialAffinity: 60,
          namePoolId: "$identity" as const,
          traitCount: 0,
        },
        {
          id: "friend",
          category: "friend" as const,
          roleKey: "cast.role.friend",
          initialCount: 1,
          initialAffinity: 50,
          namePoolId: "$identity" as const,
          traitCount: 0,
        },
      ],
      actions: [],
    };

    // MC persona is in countryIndex 0 (TH) -> family NPC inherits TH even though JP has weight 100
    const { cast } = rollInitialCast(77, castConfig, {
      identityPool,
      defaultLocale: "en",
      personaCountryIndex: 0,
    });
    const sibling = cast.npc_0;
    const friend = cast.npc_1;
    expect(sibling).toBeDefined();
    expect(friend).toBeDefined();
    if (!sibling || !friend) throw new Error("expected npcs");
    expect(sibling.countryIndex).toBe(0);

    const sibEn = resolveNpcStrings(sibling, castConfig, (k) => k, {
      pool: identityPool,
      locale: "en",
      defaultLocale: "en",
    });
    const sibTh = resolveNpcStrings(sibling, castConfig, (k) => k, {
      pool: identityPool,
      locale: "th",
      defaultLocale: "en",
    });
    expect(["Somchai", "Niran"]).toContain(sibEn.name);
    expect(["สมชาย", "นิรันดร์"]).toContain(sibTh.name);
  });

  test("ChunkLoader.getAllLoadedStorylets excludes prefetched chunks and init() is idempotent", async () => {
    let manifestFetches = 0;
    const fetcher = createFixtureFetcher({
      onRequest: (url) => {
        if (url.includes("manifest.json")) manifestFetches++;
      },
    });
    const loader = new ChunkLoader({ fetcher, baseUrl: "." });
    await loader.init("en");
    await loader.init("en");
    expect(manifestFetches).toBe(1);

    // Wait briefly for background prefetch of chunk-2 to complete
    await new Promise((r) => setTimeout(r, 20));
    const onlyChunk1 = loader.getAllLoadedStorylets(["chunk-1"]);
    expect(onlyChunk1.some((s) => s.chunkId === "chunk-2")).toBe(false);
    const bothChunks = loader.getAllLoadedStorylets(["chunk-1", "chunk-2"]);
    expect(bothChunks.some((s) => s.chunkId === "chunk-2")).toBe(true);
  });

  test("ENGINE_SCHEMA_VERSION equals SCHEMA_VERSION", () => {
    expect(ENGINE_SCHEMA_VERSION).toBe(SCHEMA_VERSION);
    expect(ENGINE_SCHEMA_VERSION).toBe(5);
  });

  test("initialRange rolls deterministically without consuming rngState, stat_set clamps & filters TurnDelta, and era-gated NPCs/items work cleanly", () => {
    const manifest: WorldManifest = {
      schemaVersion: 5,
      worldHash: "era-v5",
      slug: "era-world",
      defaultLocale: "en",
      locales: ["en"],
      chunkStrategy: "single",
      initialChunkId: "c1",
      allowFreeText: false,
      enableProseTokens: false,
      defaultSceneAspect: { width: 1, height: 1 },
      chunks: {
        c1: {
          chunkId: "c1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: [],
        },
      },
      assets: {},
    };
    const globalChunk: GlobalChunk = {
      schemaVersion: 5,
      worldHash: "era-v5",
      ticksPerPhase: 3,
      maxPhase: 4,
      stats: [
        {
          id: "era",
          labelKey: "stat.era",
          initial: 1,
          min: 1,
          max: 3,
          displayMode: "badge",
          labelRules: [
            {
              id: "e1",
              condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 1 },
              labelKey: "stat.era.label.e1",
            },
            {
              id: "e2",
              condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 2 },
              labelKey: "stat.era.label.e2",
            },
          ],
        },
        {
          id: "birth_day",
          labelKey: "stat.birth_day",
          initial: 1,
          initialRange: [1, 7],
          min: 1,
          max: 7,
          displayMode: "hidden",
        },
        { id: "hp", labelKey: "stat.hp", initial: 80, min: 0, max: 100 },
      ],
      axes: [],
      milestones: [
        { id: "m1", labelKey: "m.m1", era: "era1", priority: 2 },
        { id: "m2", labelKey: "m.m2", era: "era1", priority: 1 },
        { id: "m3", labelKey: "m.m3", era: "era2", priority: 1 },
        { id: "m4", labelKey: "m.m4", era: "era3", priority: 1 },
        { id: "m5", labelKey: "m.m5", era: "era4", priority: 0 },
      ],
      items: [
        {
          id: "amulet",
          labelKey: "item.amulet",
          kind: "consumable",
          useCondition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 2 },
          useEffects: [{ op: "stat_delta", stat: "hp", delta: 10 }],
        },
      ],
      cast: {
        maxCastSize: 4,
        maxSocialActionsPerPhase: 2,
        namePoolSizes: { names: 2 },
        traitPoolSize: 0,
        templates: [
          {
            id: "era1_npc",
            category: "friend",
            roleKey: "cast.role.era1_npc",
            initialCount: 1,
            initialAffinity: 50,
            namePoolId: "names",
            traitCount: 0,
            availableCondition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 1 },
          },
        ],
        actions: [
          {
            id: "greet",
            labelKey: "cast.action.greet.label",
            outcomeTextKey: "cast.action.greet.outcome",
            categories: ["friend"],
            cooldownPhases: 0,
            affinityDelta: 5,
            effects: [],
          },
        ],
      },
      endings: [
        {
          id: "end_done",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 5 },
          titleKey: "ending.end_done.title",
          epilogueKey: "ending.end_done.epilogue",
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_done",
      archetypes: [],
      globalStorylets: [],
    };

    const sA = createInitialState(globalChunk, manifest, 12345);
    const sB = createInitialState(globalChunk, manifest, 12345);
    expect(sA.stats.birth_day).toBe(sB.stats.birth_day);
    expect(sA.stats.birth_day).toBeGreaterThanOrEqual(1);
    expect(sA.stats.birth_day).toBeLessThanOrEqual(7);
    expect(sA.rngState).toBe(12345); // Zero RNG consumption

    // stat_set clamps and omits badge/hidden stats from TurnDelta.stats
    const { nextState: era2State, diffLog } = applyEffects(
      { ...sA, inventory: { amulet: 1 } },
      [
        { op: "stat_set", stat: "era", value: 2 },
        { op: "stat_set", stat: "hp", value: 999 },
      ],
      1,
      globalChunk,
    );
    expect(era2State.stats.era).toBe(2);
    expect(era2State.stats.hp).toBe(100);
    const td = projectTurnDelta(diffLog, globalChunk, era2State);
    expect(td.stats.era).toBeUndefined(); // badge omitted
    expect(td.stats.hp).toBe(20);

    // labelRules react to era 2
    const eraStat = globalChunk.stats[0];
    if (!eraStat) throw new Error("expected era stat");
    expect(resolveStatPresentation(eraStat, era2State).labelKey).toBe("stat.era.label.e2");

    // Global npc_exists stays true in era 2, while isNpcAvailable returns false
    expect(evaluatePredicate({ op: "npc_exists", templateId: "era1_npc" }, era2State)).toBe(true);
    const npc0 = era2State.cast?.npc_0;
    if (!npc0) throw new Error("expected npc_0");
    expect(isNpcAvailable(npc0, sA, globalChunk.cast)).toBe(true);
    expect(isNpcAvailable(npc0, era2State, globalChunk.cast)).toBe(false);
    expect(
      findAvailableMatchingNpcs(era2State, { status: "alive" }, globalChunk.cast),
    ).toHaveLength(0);

    const dummyStorylet: Storylet = {
      id: "s1",
      chunkId: "c1",
      titleKey: "t",
      bodyKey: "b",
      bgTag: "bg",
      isBeatCheckpoint: false,
      priority: 1,
      weight: 1,
      cooldownTurns: 0,
      repeatable: true,
      actions: [{ id: "a1", labelKey: "l", outcomeTextKey: "o", timeCost: 1, effects: [] }],
    };
    const castDenied = dispatchOffStoryletCommand(
      era2State,
      { kind: "cast_action", npcId: "npc_0", actionId: "greet" },
      globalChunk,
      dummyStorylet,
    );
    expect(castDenied.ok).toBe(false);
    if (!castDenied.ok) expect(castDenied.reason).toBe("npc_unavailable");

    // useCondition rejects amulet in era 1, allows in era 2
    const useDenied = dispatchOffStoryletCommand(
      { ...sA, inventory: { amulet: 1 } },
      { kind: "use_item", itemId: "amulet" },
      globalChunk,
      dummyStorylet,
    );
    expect(useDenied.ok).toBe(false);
    if (!useDenied.ok) expect(useDenied.reason).toBe("use_condition_failed");

    const useAllowed = dispatchOffStoryletCommand(
      era2State,
      { kind: "use_item", itemId: "amulet" },
      globalChunk,
      dummyStorylet,
    );
    expect(useAllowed.ok).toBe(true);

    // Era-balanced selectTopMilestones: > 3 eras keeps lowest winning priority (tie-break earliest) in chronological earned order
    expect(selectTopMilestones(["m1", "m2", "m3", "m4", "m5"], 3, globalChunk.milestones)).toEqual([
      "m2",
      "m3",
      "m5",
    ]);
  });

  test("two-stage Focus Auto-Tick pipeline, transactional hydration failure, activeFocusId reconciliation, and Compendium persistence", async () => {
    const manifest: WorldManifest = {
      schemaVersion: 5,
      worldHash: "focus-v5",
      slug: "focus-world",
      defaultLocale: "en",
      locales: ["en"],
      chunkStrategy: "by_phase",
      initialChunkId: "c1",
      allowFreeText: false,
      enableProseTokens: false,
      defaultSceneAspect: { width: 1, height: 1 },
      chunks: {
        c1: {
          chunkId: "c1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: [],
        },
        c2: {
          chunkId: "c2",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 2 },
          prefetchNext: [],
        },
      },
      assets: {
        bg: {
          kind: "image",
          path: "assets/bg.svg",
          format: "svg",
          width: 64,
          height: 64,
          bytes: 64,
          sha256: SHA_A,
        },
      },
    };
    const globalChunk: GlobalChunk = {
      schemaVersion: 5,
      worldHash: "focus-v5",
      ticksPerPhase: 2,
      maxPhase: 2,
      stats: [{ id: "hp", labelKey: "stat.hp", initial: 50, min: 0, max: 100 }],
      axes: [],
      milestones: [{ id: "m_secret", labelKey: "m.m_secret", secret: true }],
      endings: [
        {
          id: "end_ok",
          priority: 1,
          category: "rescue",
          hintKey: "ending.end_ok.hint",
          trigger: { op: "has_flag", flag: "done" },
          titleKey: "ending.end_ok.title",
          epilogueKey: "ending.end_ok.epilogue",
          bgTag: "bg",
        },
        {
          id: "end_secret",
          priority: 2,
          category: "secret",
          secret: true,
          trigger: { op: "has_flag", flag: "hidden_win" },
          titleKey: "ending.end_secret.title",
          epilogueKey: "ending.end_secret.epilogue",
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_ok",
      archetypes: [{ id: "a1", titleKey: "arch.a1", priority: 1 }],
      globalStorylets: [],
      focusLoop: {
        defaultFocusId: "rest",
        bgTag: "bg",
        defaultInterruptChance: 0,
        minTicksBetweenInterrupts: 1,
        maxTicksWithoutInterrupt: 3,
        maxJournalEntries: 30,
        modes: [
          {
            id: "rest",
            labelKey: "focus.rest.label",
            timeCost: 1,
            effects: [{ op: "stat_delta", stat: "hp", delta: 2 }],
            logTextKeys: ["focus.rest.log.0"],
          },
          {
            id: "sprint",
            labelKey: "focus.sprint.label",
            condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 55 },
            timeCost: 1,
            effects: [{ op: "stat_delta", stat: "hp", delta: -10 }],
            logTextKeys: ["focus.sprint.log.0"],
          },
        ],
      },
    };
    const chunk1: StoryletChunk = { chunkId: "c1", storylets: [] };
    const chunk2: StoryletChunk = {
      chunkId: "c2",
      storylets: [
        {
          id: "s_phase2_beat",
          chunkId: "c2",
          titleKey: "s_phase2_beat.title",
          bodyKey: "s_phase2_beat.body",
          bgTag: "bg",
          condition: { op: "cmp_phase", cmp: "gte", value: 2 },
          isBeatCheckpoint: true,
          priority: 1,
          weight: 1,
          cooldownTurns: 0,
          repeatable: false,
          actions: [
            {
              id: "finish",
              labelKey: "s_phase2_beat.a1.label",
              outcomeTextKey: "s_phase2_beat.a1.outcome",
              timeCost: 1,
              effects: [{ op: "set_flag", flag: "done" }],
            },
          ],
        },
      ],
    };
    const locGlobal = {
      "world.title": "Focus World",
      "stat.hp": "HP",
      "m.m_secret": "Secret Milestone",
      "ending.end_ok.title": "Safe Return",
      "ending.end_ok.epilogue": "Made it.",
      "ending.end_ok.hint": "Finish phase 2.",
      "ending.end_secret.title": "Hidden Vault",
      "ending.end_secret.epilogue": "Secret.",
      "arch.a1": "Wanderer",
      "focus.rest.label": "Rest",
      "focus.rest.log.0": "Quiet rest.",
      "focus.sprint.label": "Sprint",
      "focus.sprint.log.0": "Fast sprint.",
    };
    const locC1 = {};
    const locC2 = {
      "s_phase2_beat.title": "Phase 2 Arrives",
      "s_phase2_beat.body": "A turning point.",
      "s_phase2_beat.a1.label": "Finish",
      "s_phase2_beat.a1.outcome": "Done.",
    };

    let failChunk2 = false;
    const files: Record<string, unknown> = {
      "manifest.json": manifest,
      "chunks/global.json": globalChunk,
      "chunks/c1.json": chunk1,
      "chunks/c2.json": chunk2,
      "locales/en/global.json": locGlobal,
      "locales/en/c1.json": locC1,
      "locales/en/c2.json": locC2,
    };
    const fetcher: Fetcher = async (rawUrl) => {
      const clean = rawUrl.replace(/^\.\//, "").split("?")[0] ?? "";
      if (failChunk2 && clean === "chunks/c2.json") {
        return {
          ok: false,
          status: 503,
          json: async () => {
            throw new Error("503");
          },
          text: async () => "503",
        };
      }
      const data = files[clean];
      if (!data) {
        return {
          ok: false,
          status: 404,
          json: async () => {
            throw new Error("404");
          },
          text: async () => "404",
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => data,
        text: async () => JSON.stringify(data),
      };
    };

    const memStore = new Map<string, string>();
    const storage = {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v);
      },
    };

    const loader = new ChunkLoader({ fetcher, baseUrl: ".", retryDelaysMs: [] });
    const session = new GameSession({ loader, seed: 7, storage, now: 1700000000 });
    const v0 = await session.init();
    // Fresh start with no opening beat starts in focus-idle
    expect(v0.currentStorylet).toBeNull();
    expect(v0.activeFocusId).toBe("rest");
    expect(v0.compendium.endings.unlockedCount).toBe(0);
    expect(v0.compendium.endings.totalCount).toBe(2);
    // Locked secret entry is masked as ??? without displayId
    const secretEntry = v0.compendium.endings.entries.find((e) => e.secret);
    expect(secretEntry?.masked).toBe(true);
    expect(secretEntry?.title).toBe("???");
    expect(secretEntry?.displayId).toBeUndefined();

    // First focus tick (phase 1, tick 1) stays idle
    const t1 = await session.tickFocus("rest");
    expect(t1.ok).toBe(true);
    expect(t1.interrupted).toBe(false);
    expect(t1.view.state.focusTicks).toBe(1);
    expect(t1.view.state.turn).toBe(1); // turn unchanged by focus tick

    // Simulate network failure when tick 2 rolls into phase 2 (requiring chunk c2) -> state untouched!
    failChunk2 = true;
    await expect(session.tickFocus("rest")).rejects.toThrow();
    expect(session.getView().state.focusTicks).toBe(1);
    expect(session.getView().state.phase).toBe(1);

    // Retry after network recovers -> hydrates c2 and pops s_phase2_beat!
    failChunk2 = false;
    const t2 = await session.tickFocus("rest");
    expect(t2.ok).toBe(true);
    expect(t2.interrupted).toBe(true);
    expect(t2.storyletId).toBe("s_phase2_beat");

    // Choose finish -> triggers ending & records in Compendium once
    const vEnd = await session.choose({ kind: "button", actionId: "finish" });
    expect(vEnd.isGameOver).toBe(true);
    expect(vEnd.compendium.endings.unlockedCount).toBe(1);
    expect(vEnd.compendium.memorialLog).toHaveLength(1);
    expect(memStore.has(getCompendiumKey("focus-world"))).toBe(true);

    // Reloading ending screen does NOT duplicate memorialLog entry
    const loader2 = new ChunkLoader({ fetcher, baseUrl: ".", retryDelaysMs: [] });
    const session2 = new GameSession({ loader: loader2, seed: 7, storage, now: 1700000001 });
    const vReload = await session2.init();
    expect(vReload.isGameOver).toBe(true);
    expect(vReload.compendium.memorialLog).toHaveLength(1);

    // Direct pure unit check: reconcileActiveFocus & advanceFocusTick -> resolveFocusInterrupt
    const stBase = createInitialState(globalChunk, manifest, 99);
    expect(reconcileActiveFocus({ ...stBase, activeFocusId: "sprint" }, globalChunk)).toBe("rest");
    const st1 = advanceFocusTick(stBase, "rest", globalChunk);
    expect(st1.ok).toBe(true);
    if (st1.ok) {
      const st2 = resolveFocusInterrupt(
        st1.candidateState,
        "rest",
        globalChunk,
        [],
        new SeededRNG(99),
      );
      expect(st2.interrupted).toBe(false);
    }

    // Compendium FIFO cap 20 and unknown ID retention across rollbacks
    for (let i = 0; i < 25; i++) {
      recordCompletedRun(storage, "focus-world", {
        seed: 100 + i,
        endedAt: 1000 + i,
        endingId: i === 0 ? "removed_ending" : "end_ok",
        earnedMilestoneIds: ["removed_milestone"],
        topMilestoneIds: [],
        finalPhase: 2,
        finalTurn: 2,
        finalFocusTicks: 2,
        choiceTraceLength: 3,
      });
    }
    const rawComp = loadCompendium(storage, "focus-world");
    expect(rawComp.memorialLog).toHaveLength(20);
    expect(rawComp.unlockedEndings).toContain("removed_ending");
    expect(JSON.stringify(rawComp).length).toBeLessThan(4096);
    const projected = projectCompendiumView(rawComp, globalChunk, loader);
    expect(projected.endings.totalCount).toBe(2);
  });

  test("rollPersonaIndices respects optional cityWeights and jobWeights deterministically", () => {
    const weightedPool: IdentityPool = {
      schemaVersion: 1,
      countries: [
        {
          code: "TH",
          weight: 100,
          labels: { th: "ไทย", en: "Thailand" },
          names: { th: ["ก้อง", "ฟ้า"], en: ["Kong", "Fah"] },
          cities: { th: ["สายไหม", "พระนคร"], en: ["Sai Mai", "Phra Nakhon"] },
          cityWeights: [999, 1],
        },
      ],
      jobs: { th: ["แม่ค้า", "นักบินอวกาศ"], en: ["Vendor", "Astronaut"] },
      jobWeights: [999, 1],
    };
    let city0Count = 0;
    let job0Count = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const idx = rollPersonaIndices(seed, weightedPool, "th");
      if (idx.cityIndex === 0) city0Count++;
      if (idx.jobIndex === 0) job0Count++;
    }
    expect(city0Count).toBeGreaterThan(45);
    expect(job0Count).toBeGreaterThan(45);
    expect(rollPersonaIndices(42, weightedPool, "th")).toEqual(
      rollPersonaIndices(42, weightedPool, "th"),
    );
  });

  test("ChunkLoader emits per-asset 12-char sha256 ?v= tokens distinct from worldHash for image, SVG, audio, and resolveUrl", async () => {
    const svgSha = "1234567890abcdef".repeat(4);
    const rasterSha = "fedcba0987654321".repeat(4);
    const audioSha = "abcdef1234567890".repeat(4);
    const layerSha = "0011223344556677".repeat(4);
    const worldHash = "worldhash999";

    const manifest: WorldManifest = {
      schemaVersion: 5,
      worldHash,
      slug: "cache-bust-world",
      defaultLocale: "en",
      locales: ["en"],
      chunkStrategy: "single",
      initialChunkId: "c1",
      allowFreeText: false,
      enableProseTokens: false,
      defaultSceneAspect: { width: 1, height: 1 },
      chunks: {
        c1: {
          chunkId: "c1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: [],
        },
      },
      assets: {
        scene_svg: {
          kind: "image",
          path: "assets/scenes/scene.svg",
          format: "svg",
          width: 64,
          height: 64,
          bytes: 64,
          sha256: svgSha,
        },
        scene_webp: {
          kind: "image",
          path: "assets/scenes/scene.webp",
          format: "webp",
          width: 64,
          height: 64,
          bytes: 128,
          sha256: rasterSha,
        },
        bgm_rain: {
          kind: "audio",
          path: "assets/audio/rain.wav",
          format: "wav",
          bytes: 256,
          sha256: audioSha,
          loop: true,
        },
      },
    };
    const globalChunk: GlobalChunk = {
      schemaVersion: 5,
      worldHash,
      ticksPerPhase: 3,
      maxPhase: 2,
      stats: [{ id: "hp", labelKey: "stat.hp", initial: 50, min: 0, max: 100 }],
      axes: [],
      milestones: [],
      endings: [
        {
          id: "end_ok",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 3 },
          titleKey: "e.t",
          epilogueKey: "e.e",
          bgTag: "scene_svg",
        },
      ],
      fallbackEndingId: "end_ok",
      archetypes: [],
      globalStorylets: [],
    };
    const chunk1: StoryletChunk = { chunkId: "c1", storylets: [] };
    const files: Record<string, unknown> = {
      "manifest.json": manifest,
      "chunks/global.json": globalChunk,
      "chunks/c1.json": chunk1,
      "locales/en/global.json": {},
      "locales/en/c1.json": {},
    };
    const requestedUrls: string[] = [];
    const fetcher: Fetcher = async (rawUrl) => {
      requestedUrls.push(rawUrl);
      const clean = rawUrl.replace(/^\.\//, "").split("?")[0] ?? "";
      if (clean === "assets/scenes/scene.svg") {
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
          text: async () => "<svg viewBox='0 0 64 64'></svg>",
        };
      }
      const data = files[clean];
      if (!data) {
        return {
          ok: false,
          status: 404,
          json: async () => {
            throw new Error("404");
          },
          text: async () => "404",
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => data,
        text: async () => JSON.stringify(data),
      };
    };

    const loader = new ChunkLoader({ fetcher, baseUrl: ".", retryDelaysMs: [] });
    await loader.init("en");

    // Image, raster, and audio assets use their own 12-char sha256 prefix, distinct from worldHash
    const svgUrl = loader.getAssetUrl("scene_svg");
    const webpUrl = loader.getAssetUrl("scene_webp");
    const audioUrl = loader.getAssetUrl("bgm_rain");
    expect(svgUrl).toBe(`./assets/scenes/scene.svg?v=${svgSha.slice(0, 12)}`);
    expect(webpUrl).toBe(`./assets/scenes/scene.webp?v=${rasterSha.slice(0, 12)}`);
    expect(audioUrl).toBe(`./assets/audio/rain.wav?v=${audioSha.slice(0, 12)}`);
    expect(svgUrl).not.toContain(worldHash);
    expect(webpUrl).not.toContain(worldHash);
    expect(audioUrl).not.toContain(worldHash);

    // getAssetSvg fetches with the asset's 12-char sha256 ?v= token
    const svgText = await loader.getAssetSvg("scene_svg");
    expect(svgText).toContain("<svg");
    expect(requestedUrls).toContain(`./assets/scenes/scene.svg?v=${svgSha.slice(0, 12)}`);

    // resolveUrl uses explicit versionToken when given and falls back to manifest.worldHash otherwise
    const layerUrl = loader.resolveUrl("assets/characters/body.png", layerSha.slice(0, 12));
    expect(layerUrl).toBe(`./assets/characters/body.png?v=${layerSha.slice(0, 12)}`);
    expect(layerUrl).not.toContain(worldHash);
    expect(loader.resolveUrl("assets/characters/body.png")).toBe(
      `./assets/characters/body.png?v=${worldHash}`,
    );
  });

  test("resolveCharacterRig propagates per-asset sha256 on v1 and v2 layers (including v2 variants)", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = createInitialState(globalChunk, manifest, 42);

    const shaV1Young = "1".repeat(64);
    const shaV1Default = "2".repeat(64);
    const v1Pack = {
      entries: {
        young: {
          path: "assets/characters/young.svg",
          format: "svg" as const,
          width: 128,
          height: 128,
          pixelated: false,
          bytes: 100,
          sha256: shaV1Young,
        },
        default: {
          path: "assets/characters/default.svg",
          format: "svg" as const,
          width: 128,
          height: 128,
          pixelated: false,
          bytes: 100,
          sha256: shaV1Default,
        },
      },
    };
    const v1Layers = resolveCharacterRig(
      state,
      {
        defaultMood: "neutral",
        moodRules: [],
        ageStages: [{ stage: "young", minPhase: 1 }],
      },
      v1Pack,
    );
    expect(v1Layers).toHaveLength(1);
    expect(v1Layers[0]?.path).toBe("assets/characters/young.svg");
    expect(v1Layers[0]?.sha256).toBe(shaV1Young);

    const shaBody = "3".repeat(64);
    const shaEyesBase = "4".repeat(64);
    const shaEyesStressed = "5".repeat(64);
    const shaOverlay = "6".repeat(64);
    const rigAsset = (path: string, sha256: string) => ({
      path,
      format: "png" as const,
      width: 64,
      height: 64,
      pixelated: true,
      bytes: 64,
      sha256,
    });
    const v2Pack = {
      schemaVersion: 2 as const,
      canvas: { width: 64, height: 64 },
      pixelated: true,
      slots: [
        { id: "body", z: 10, optional: false, stack: false },
        { id: "eyes", z: 20, optional: false, stack: false },
        { id: "fx", z: 30, optional: true, stack: true },
      ],
      parts: {
        body: [{ id: "base", asset: rigAsset("body/base.png", shaBody) }],
        eyes: [
          {
            id: "normal",
            asset: rigAsset("eyes/normal.png", shaEyesBase),
            variants: { stressed: rigAsset("eyes/stressed.png", shaEyesStressed) },
          },
        ],
        fx: [{ id: "sweat", asset: rigAsset("fx/sweat.png", shaOverlay) }],
      },
    };
    const v2Layers = resolveCharacterRig(
      state,
      {
        defaultMood: "neutral",
        moodRules: [],
        rules: [
          {
            slot: "eyes",
            variant: "stressed",
            priority: 10,
            condition: { op: "cmp_phase", cmp: "gte", value: 1 },
          },
          {
            slot: "fx",
            part: "sweat",
            priority: 5,
            condition: { op: "cmp_phase", cmp: "gte", value: 1 },
          },
        ],
      },
      v2Pack,
    );
    expect(v2Layers.map((l) => ({ slot: l.slotId, sha256: l.sha256 }))).toEqual([
      { slot: "body", sha256: shaBody },
      { slot: "eyes", sha256: shaEyesStressed },
      { slot: "fx", sha256: shaOverlay },
    ]);
  });

  test("recordCompletedRun deduplicates terminal reload even when choiceTraceLength differs", () => {
    const memStore = new Map<string, string>();
    const storage = {
      getItem: (k: string) => memStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        memStore.set(k, v);
      },
    };
    recordCompletedRun(storage, "dedup-world", {
      seed: 42,
      endedAt: 1000,
      endingId: "end_ok",
      earnedMilestoneIds: [],
      topMilestoneIds: [],
      finalPhase: 2,
      finalTurn: 4,
      finalFocusTicks: 1,
      choiceTraceLength: 7, // included 3 off-storylet commands
    });
    recordCompletedRun(storage, "dedup-world", {
      seed: 42,
      endedAt: 1005,
      endingId: "end_ok",
      earnedMilestoneIds: [],
      topMilestoneIds: [],
      finalPhase: 2,
      finalTurn: 4,
      finalFocusTicks: 1,
      choiceTraceLength: 4, // reconstructed on reload without off-storylet count
    });
    const comp = loadCompendium(storage, "dedup-world");
    expect(comp.memorialLog).toHaveLength(1);
  });

  test("ActionView.itemEffects previews localized add_item and remove_item effects on storylet choices", async () => {
    const manifest: WorldManifest = {
      schemaVersion: 5,
      slug: "item-preview-world",
      worldHash: "hash_item_preview",
      initialChunkId: "c1",
      defaultLocale: "en",
      locales: ["en"],
      defaultSceneAspect: { width: 1, height: 1 },
      globalChunk: "chunks/global.json",
      chunks: {
        c1: {
          chunkId: "c1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: [],
        },
      },
      assets: {
        bg1: { kind: "image", path: "assets/bg1.svg", format: "svg", width: 100, height: 100 },
      },
    };
    const globalChunk: GlobalChunk = {
      schemaVersion: 5,
      worldHash: "hash_item_preview",
      titleKey: "world.title",
      allowFreeText: false,
      ticksPerPhase: 3,
      maxPhase: 3,
      stats: [{ id: "hp", labelKey: "stat.hp", initial: 50, min: 0, max: 100 }],
      axes: [],
      milestones: [],
      globalStorylets: [],
      items: [
        { id: "flower_basket", labelKey: "item.flower_basket", kind: "keepsake", maxStack: 5 },
        { id: "vow_egg", labelKey: "item.vow_egg", kind: "consumable", maxStack: 5 },
      ],
      chunks: [{ id: "c1", loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 } }],
      endings: [
        {
          id: "end_done",
          titleKey: "end.title",
          epilogueKey: "end.epilogue",
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 3 },
          priority: 1,
          bgTag: "bg1",
        },
      ],
      fallbackEndingId: "end_done",
      archetypes: [{ id: "arch_default", titleKey: "arch.default", priority: 1 }],
    };
    const chunk: StoryletChunk = {
      schemaVersion: 5,
      chunkId: "c1",
      storylets: [
        {
          id: "s1",
          chunkId: "c1",
          bgTag: "bg1",
          isBeatCheckpoint: true,
          priority: 1,
          weight: 1,
          cooldownTurns: 0,
          repeatable: false,
          titleKey: "s1.title",
          bodyKey: "s1.body",
          actions: [
            {
              id: "get_basket",
              labelKey: "s1.a1",
              outcomeTextKey: "s1.o1",
              timeCost: 1,
              effects: [
                { op: "add_item", item: "flower_basket", qty: 1 },
                { op: "remove_item", item: "vow_egg", qty: 2 },
                { op: "stat_delta", stat: "hp", delta: 5 },
              ],
            },
          ],
        },
      ],
    };
    const locale: LocaleChunk = {
      "world.title": "Item Preview World",
      "stat.hp": "HP",
      "item.flower_basket": "Apology Flower Basket",
      "item.vow_egg": "Boiled Egg",
      "s1.title": "Market Stall",
      "s1.body": "A vendor offers a basket.",
      "s1.a1": "Take the basket",
      "s1.o1": "You took it.",
      "end.title": "Done",
      "end.epilogue": "End.",
      "arch.default": "Traveler",
    };
    const loader = new ChunkLoader({
      baseUrl: "mem://test",
      fetcher: (async (url: string) => {
        const cleanUrl = url.split("?")[0] ?? url;
        const map: Record<string, unknown> = {
          "mem://test/manifest.json": manifest,
          "mem://test/chunks/global.json": globalChunk,
          "mem://test/chunks/c1.json": chunk,
          "mem://test/locales/en/global.json": locale,
          "mem://test/locales/en/c1.json": locale,
        };
        if (cleanUrl === "mem://test/assets/bg1.svg") {
          return new Response('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"/>', {
            status: 200,
          });
        }
        const payload = map[cleanUrl];
        if (!payload) return new Response("not found", { status: 404 });
        return new Response(JSON.stringify(payload), { status: 200 });
      }) as typeof fetch,
    });
    const session = new GameSession({
      loader,
      router: new DeterministicButtonRouter(),
      seed: 7,
    });
    const view = await session.init();
    const action = view.currentStorylet?.actions[0];
    expect(action?.statEffects).toEqual([{ statId: "hp", label: "HP", delta: 5 }]);
    expect(action?.itemEffects).toEqual([
      { itemId: "flower_basket", label: "Apology Flower Basket", delta: 1 },
      { itemId: "vow_egg", label: "Boiled Egg", delta: -2 },
    ]);
  });

  test("partitionByStat isolates era stats, stat_delta_random is deterministic, and passiveEffects apply per focus tick", () => {
    const manifest: WorldManifest = {
      schemaVersion: 5,
      worldHash: "era-passive-test",
      slug: "era-passive-test",
      defaultLocale: "en",
      locales: ["en"],
      chunkStrategy: "single",
      initialChunkId: "c1",
      allowFreeText: false,
      enableProseTokens: false,
      defaultSceneAspect: { width: 1, height: 1 },
      chunks: {
        c1: {
          chunkId: "c1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: [],
        },
      },
      assets: {},
    };
    const globalChunk: GlobalChunk = {
      schemaVersion: 5,
      worldHash: "era-passive-test",
      ticksPerPhase: 4,
      maxPhase: 10,
      stats: [
        { id: "era", labelKey: "stat.era", initial: 2, min: 1, max: 3, displayMode: "badge" },
        {
          id: "wealth",
          labelKey: "stat.wealth",
          initial: 200,
          min: 0,
          displayMode: "value",
          partitionByStat: "era",
          partitionInitials: { "1": 100, "2": 200, "3": 150 },
        },
      ],
      axes: [],
      milestones: [],
      items: [
        {
          id: "inv_condo",
          labelKey: "item.inv_condo",
          kind: "keepsake",
          passiveCondition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 2 },
          passiveEffects: [{ op: "stat_delta", stat: "wealth", delta: 25 }],
        },
      ],
      focusLoop: {
        defaultFocusId: "idle",
        defaultInterruptChance: 0,
        minTicksBetweenInterrupts: 1,
        maxTicksWithoutInterrupt: 99,
        maxJournalEntries: 10,
        modes: [
          {
            id: "idle",
            labelKey: "focus.idle",
            timeCost: 1,
            effects: [{ op: "stat_delta", stat: "wealth", delta: 10 }],
            logTextKeys: ["focus.idle.log"],
          },
        ],
      },
      endings: [
        {
          id: "end_ok",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 10 },
          titleKey: "e.t",
          epilogueKey: "e.e",
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_ok",
      archetypes: [],
      globalStorylets: [],
    };

    const s0 = createInitialState(globalChunk, manifest, 42);
    expect(s0.stats.wealth).toBe(200);

    // Earn in Era 2, then jump to Era 1: Era 1 starts fresh at 100
    const { nextState: sEarned } = applyEffects(
      s0,
      [
        { op: "stat_delta", stat: "wealth", delta: 150 },
        { op: "add_item", item: "inv_condo", qty: 1 },
      ],
      0,
      globalChunk,
    );
    expect(sEarned.stats.wealth).toBe(350);

    const { nextState: sEra1 } = applyEffects(
      sEarned,
      [{ op: "stat_set", stat: "era", value: 1 }],
      0,
      globalChunk,
    );
    expect(sEra1.stats.era).toBe(1);
    expect(sEra1.stats.wealth).toBe(100);

    // Focus tick in Era 1 does NOT fire Era 2 passive condo income (+10 only)
    const tickEra1 = advanceFocusTick(sEra1, "idle", globalChunk);
    expect(tickEra1.ok).toBe(true);
    if (!tickEra1.ok) throw new Error("expected ok");
    expect(tickEra1.candidateState.stats.wealth).toBe(110);

    // Jump back to Era 2 restores 350 Baht, and Era 2 focus tick applies +10 + 25 passive = 385
    const { nextState: sBackEra2 } = applyEffects(
      tickEra1.candidateState,
      [{ op: "stat_set", stat: "era", value: 2 }],
      0,
      globalChunk,
    );
    expect(sBackEra2.stats.wealth).toBe(350);
    const tickEra2 = advanceFocusTick(sBackEra2, "idle", globalChunk);
    expect(tickEra2.ok).toBe(true);
    if (!tickEra2.ok) throw new Error("expected ok");
    expect(tickEra2.candidateState.stats.wealth).toBe(385);

    // stat_delta_random is deterministic for identical seed/turn and within [min, max]
    const r1 = applyEffects(
      sBackEra2,
      [{ op: "stat_delta_random", stat: "wealth", min: -50, max: 80 }],
      0,
      globalChunk,
    );
    const r2 = applyEffects(
      sBackEra2,
      [{ op: "stat_delta_random", stat: "wealth", min: -50, max: 80 }],
      0,
      globalChunk,
    );
    expect(r1.nextState.stats.wealth).toBe(r2.nextState.stats.wealth);
    expect(r1.nextState.stats.wealth).toBeGreaterThanOrEqual(300);
    expect(r1.nextState.stats.wealth).toBeLessThanOrEqual(430);

    // State with statPartitions round-trips cleanly through serialize/deserialize
    const restored = deserializeState(serializeState(sBackEra2), globalChunk, manifest, 42);
    expect(restored.wasReset).toBe(false);
    expect(restored.state.statPartitions?.wealth?.["1"]).toBe(110);
  });

  test("itemStoryletBoost and weightModifiers prioritize item-matching storylets safely", () => {
    const baseState: GameState = {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "h",
      seed: 1,
      rngState: 12345,
      phase: 1,
      tick: 1,
      turn: 5,
      stats: { wealth: 100 },
      axes: {},
      flags: {},
      inventory: { future_lottery: 1, car_sedan: 1 },
      milestones: [],
      visitedStorylets: {},
      loadedChunkIds: ["c1"],
      history: [],
    };

    const makeStorylet = (overrides: Partial<Storylet>): Storylet => ({
      id: "s_base",
      chunkId: "c1",
      titleKey: "t",
      bodyKey: "b",
      bgTag: "bg",
      isBeatCheckpoint: false,
      priority: 0,
      weight: 4,
      cooldownTurns: 0,
      repeatable: false,
      actions: [
        {
          id: "a_default",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          effects: [],
        },
      ],
      ...overrides,
    });

    // 1. Positive has_item inside eligible action condition triggers itemStoryletBoost
    const lotteryStorylet = makeStorylet({
      id: "s_lottery",
      actions: [
        {
          id: "a_default",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          effects: [],
        },
        {
          id: "a_redeem",
          labelKey: "l2",
          outcomeTextKey: "o2",
          timeCost: 1,
          condition: { op: "has_item", item: "future_lottery", minQty: 1 },
          effects: [{ op: "remove_item", item: "future_lottery", qty: 1 }],
        },
      ],
    });
    expect(
      computeEffectiveStoryletWeight(lotteryStorylet, baseState, { itemStoryletBoost: 10 }),
    ).toBe(40);
    expect(
      computeEffectiveStoryletWeight(
        lotteryStorylet,
        { ...baseState, inventory: {} },
        { itemStoryletBoost: 10 },
      ),
    ).toBe(4);
    expect(computeEffectiveStoryletWeight(lotteryStorylet, baseState)).toBe(4);

    // 2. Negated not(has_item) must NEVER trigger itemStoryletBoost
    const buyCarStorylet = makeStorylet({
      id: "s_buy_car",
      repeatable: true,
      actions: [
        {
          id: "a_buy_sedan",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          condition: { op: "not", predicate: { op: "has_item", item: "car_sedan", minQty: 1 } },
          effects: [{ op: "add_item", item: "car_sedan", qty: 1 }],
        },
        {
          id: "a_skip",
          labelKey: "l2",
          outcomeTextKey: "o2",
          timeCost: 1,
          effects: [],
        },
      ],
    });
    expect(
      computeEffectiveStoryletWeight(buyCarStorylet, baseState, { itemStoryletBoost: 10 }),
    ).toBe(4);
    expect(
      computeEffectiveStoryletWeight(
        buyCarStorylet,
        { ...baseState, inventory: {} },
        { itemStoryletBoost: 10 },
      ),
    ).toBe(4);

    // 3. Compound action condition must evaluate true as a whole to trigger boost
    const gatedActionStorylet = makeStorylet({
      id: "s_gated_action",
      actions: [
        {
          id: "a_rich_lottery",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          condition: {
            op: "and",
            predicates: [
              { op: "has_item", item: "future_lottery", minQty: 1 },
              { op: "cmp", target: "stat", id: "wealth", cmp: "gte", value: 500 },
            ],
          },
          effects: [],
        },
        { id: "a_fallback", labelKey: "l2", outcomeTextKey: "o2", timeCost: 1, effects: [] },
      ],
    });
    expect(
      computeEffectiveStoryletWeight(gatedActionStorylet, baseState, { itemStoryletBoost: 10 }),
    ).toBe(4);
    expect(
      computeEffectiveStoryletWeight(
        gatedActionStorylet,
        { ...baseState, stats: { wealth: 600 } },
        { itemStoryletBoost: 10 },
      ),
    ).toBe(40);

    // 4. Repeatable guard: visited permanent-item storylet stops boosting; consuming-item storylet still boosts
    const repeatablePermanent = makeStorylet({
      id: "s_rep_perm",
      repeatable: true,
      actions: [
        {
          id: "a_use",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          condition: { op: "has_item", item: "future_lottery", minQty: 1 },
          effects: [{ op: "stat_delta", stat: "wealth", delta: 10 }],
        },
      ],
    });
    const visitedState: GameState = {
      ...baseState,
      visitedStorylets: { s_rep_perm: 1, s_lottery_rep: 1 },
    };
    expect(
      computeEffectiveStoryletWeight(repeatablePermanent, baseState, { itemStoryletBoost: 9 }),
    ).toBe(36);
    expect(
      computeEffectiveStoryletWeight(repeatablePermanent, visitedState, { itemStoryletBoost: 9 }),
    ).toBe(4);

    const repeatableConsumable = makeStorylet({
      ...lotteryStorylet,
      id: "s_lottery_rep",
      repeatable: true,
    });
    expect(
      computeEffectiveStoryletWeight(repeatableConsumable, visitedState, { itemStoryletBoost: 9 }),
    ).toBe(36);

    // 5. Explicit weightModifiers stack multiplicatively
    const modifiedStorylet = makeStorylet({
      ...lotteryStorylet,
      id: "s_modified",
      weightModifiers: [
        {
          condition: { op: "has_item", item: "future_lottery", minQty: 1 },
          multiplier: 2,
        },
      ],
    });
    expect(
      computeEffectiveStoryletWeight(modifiedStorylet, baseState, { itemStoryletBoost: 5 }),
    ).toBe(40);

    // 6. selectNextStorylet dramatically favors item-boosted storylet over filler pool
    const fillers = Array.from({ length: 9 }, (_, i) =>
      makeStorylet({ id: `s_filler_${i}`, weight: 4 }),
    );
    const pool = [lotteryStorylet, ...fillers];
    let lotteryHits = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const pick = selectNextStorylet(baseState, pool, new SeededRNG(seed), undefined, {
        itemStoryletBoost: 10,
      });
      if (pick.storylet?.id === "s_lottery") lotteryHits++;
    }
    // Without boost: 4 / 40 = 10% (~20 hits). With 10x boost: 40 / 76 = 52.6% (~105 hits).
    expect(lotteryHits).toBeGreaterThan(75);
  });

  // Builds a tiny world + session for the shared init()/reset() opening-tail tests.
  function makeOpeningSession(options: {
    seed: number;
    storylets: Storylet[];
    focusLoop?: GlobalChunk["focusLoop"];
    ticksPerPhase?: number;
    maxPhase?: number;
    endingTrigger?: GlobalChunk["endings"][number]["trigger"];
    items?: GlobalChunk["items"];
    assets?: WorldManifest["assets"];
    endingOverrides?: Partial<GlobalChunk["endings"][number]>;
  }): { session: GameSession; loader: ChunkLoader; storage: Map<string, string> } {
    const manifest: WorldManifest = {
      schemaVersion: 5,
      worldHash: "opening-tail",
      slug: "opening-tail",
      defaultLocale: "en",
      locales: ["en"],
      chunkStrategy: "single",
      initialChunkId: "c1",
      allowFreeText: false,
      enableProseTokens: false,
      defaultSceneAspect: { width: 1, height: 1 },
      chunks: {
        c1: {
          chunkId: "c1",
          loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
          prefetchNext: [],
        },
      },
      assets: options.assets ?? {},
    };
    const globalChunk: GlobalChunk = {
      schemaVersion: 5,
      worldHash: "opening-tail",
      ticksPerPhase: options.ticksPerPhase ?? 2,
      maxPhase: options.maxPhase ?? 10,
      stats: [{ id: "hp", labelKey: "stat.hp", initial: 50, min: 0, max: 100 }],
      axes: [],
      milestones: [],
      ...(options.items ? { items: options.items } : {}),
      endings: [
        {
          id: "end_fallback",
          priority: 1,
          category: "rescue",
          trigger: options.endingTrigger ?? { op: "cmp_phase", cmp: "gte", value: 10 },
          titleKey: "ending.fallback.title",
          epilogueKey: "ending.fallback.epilogue",
          bgTag: "bg",
          ...(options.endingOverrides ?? {}),
        },
      ],
      fallbackEndingId: "end_fallback",
      archetypes: [],
      globalStorylets: [],
      ...(options.focusLoop ? { focusLoop: options.focusLoop } : {}),
    };
    const files: Record<string, unknown> = {
      "manifest.json": manifest,
      "chunks/global.json": globalChunk,
      "chunks/c1.json": { chunkId: "c1", storylets: options.storylets },
      "locales/en/c1.json": {},
      "locales/en/global.json": {
        "world.title": "Opening Tail",
        "stat.hp": "HP",
        "ending.fallback.title": "The End",
        "ending.fallback.epilogue": "Nothing left to do.",
        "focus.rest.label": "Rest",
        "focus.rest.log.0": "Quiet rest.",
      },
    };
    const fetcher: Fetcher = async (rawUrl) => {
      const clean = rawUrl.replace(/^\.\//, "").split("?")[0] ?? "";
      const data = files[clean];
      if (!data) {
        return {
          ok: false,
          status: 404,
          json: async () => {
            throw new Error("404");
          },
          text: async () => "404",
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => data,
        text: async () => JSON.stringify(data),
      };
    };
    const storage = new Map<string, string>();
    const loader = new ChunkLoader({ fetcher, baseUrl: ".", retryDelaysMs: [] });
    const session = new GameSession({
      loader,
      seed: options.seed,
      now: 1700000000,
      storage: {
        getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storage.set(k, v);
        },
      },
    });
    return { session, loader, storage };
  }

  const openingStorylet = (overrides: Partial<Storylet>): Storylet => ({
    id: "s_open",
    chunkId: "c1",
    titleKey: "s_open.title",
    bodyKey: "s_open.body",
    bgTag: "bg",
    isBeatCheckpoint: false,
    priority: 0,
    weight: 4,
    cooldownTurns: 0,
    repeatable: false,
    actions: [
      {
        id: "a_open",
        labelKey: "s_open.a.label",
        outcomeTextKey: "s_open.a.outcome",
        timeCost: 1,
        effects: [],
      },
    ],
    ...overrides,
  });

  test("init() and reset() open a fresh non-focus world through the same shared tail", async () => {
    const a = makeOpeningSession({ seed: 11, storylets: [openingStorylet({})] });
    const b = makeOpeningSession({ seed: 11, storylets: [openingStorylet({})] });
    const initView = await a.session.init();
    await b.loader.init("en"); // reset() requires an initialized loader (restart-after-init contract)
    const resetView = await b.session.reset();
    // Same seed + same world -> identical state and storylet via the shared helper
    expect(resetView.state).toEqual(initView.state);
    expect(initView.currentStorylet?.id).toBe("s_open");
    expect(resetView.currentStorylet?.id).toBe("s_open");
    expect(resetView.ending).toBeNull();
    expect(resetView.isGameOver).toBe(false);
  });

  test("reset() and init() pop an eligible opening beat checkpoint in a focusLoop world", async () => {
    const focusLoop: GlobalChunk["focusLoop"] = {
      defaultFocusId: "rest",
      defaultInterruptChance: 0,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 99,
      maxJournalEntries: 10,
      modes: [
        {
          id: "rest",
          labelKey: "focus.rest.label",
          timeCost: 1,
          effects: [],
          logTextKeys: ["focus.rest.log.0"],
        },
      ],
    };
    const beat = openingStorylet({ id: "s_opening_beat", isBeatCheckpoint: true });
    const a = makeOpeningSession({ seed: 11, storylets: [beat], focusLoop });
    const b = makeOpeningSession({ seed: 11, storylets: [beat], focusLoop });
    await a.loader.init("en"); // reset() requires an initialized loader (restart-after-init contract)
    const resetView = await a.session.reset();
    const initView = await b.session.init();
    expect(resetView.currentStorylet?.id).toBe("s_opening_beat");
    expect(resetView.state.currentStoryletId).toBe("s_opening_beat");
    expect(resetView.ending).toBeNull();
    expect(resetView.isGameOver).toBe(false);
    expect(initView.currentStorylet?.id).toBe("s_opening_beat");
    expect(initView.state).toEqual(resetView.state);
  });

  // Shared focusLoop fixture for the init() restored-run focus-idle tests below.
  const idleFocusLoop: GlobalChunk["focusLoop"] = {
    defaultFocusId: "rest",
    defaultInterruptChance: 0,
    minTicksBetweenInterrupts: 1,
    maxTicksWithoutInterrupt: 99,
    maxJournalEntries: 10,
    modes: [
      {
        id: "rest",
        labelKey: "focus.rest.label",
        timeCost: 1,
        effects: [],
        logTextKeys: ["focus.rest.log.0"],
      },
    ],
  };

  test("init() restores a saved idle-focus run to focus-idle without mutating rngState", async () => {
    const { session, storage } = makeOpeningSession({
      seed: 41,
      storylets: [],
      focusLoop: idleFocusLoop,
    });
    const v0 = await session.init();
    expect(v0.currentStorylet).toBeNull();
    expect(v0.state.currentStoryletId).toBeUndefined();
    const savedRaw = storage.get(getSaveKey("opening-tail"));
    expect(savedRaw).not.toBeNull();

    const v1 = await session.init(savedRaw as string);
    expect(v1.hydrationStatus).toBe("restored");
    expect(v1.currentStorylet).toBeNull();
    expect(v1.state.currentStoryletId).toBeUndefined();
    // Restoring an idle run must not roll or otherwise consume the persisted RNG state.
    expect(v1.state.rngState).toBe(v0.state.rngState);
    expect(v1.ending).toBeNull();
    expect(v1.isGameOver).toBe(false);
  });

  test("init() falls back to focus-idle when a saved storylet is no longer restorable", async () => {
    const beat = openingStorylet({
      id: "s_beat",
      isBeatCheckpoint: true,
      actions: [
        {
          id: "a_beat",
          labelKey: "s_beat.a.label",
          outcomeTextKey: "s_beat.a.outcome",
          timeCost: 1,
          effects: [],
          condition: { op: "cmp", target: "stat", id: "hp", cmp: "lte", value: 100 },
        },
      ],
    });
    const { session, storage } = makeOpeningSession({
      seed: 42,
      storylets: [beat],
      focusLoop: idleFocusLoop,
    });
    const v0 = await session.init();
    expect(v0.currentStorylet?.id).toBe("s_beat");
    const savedRaw = storage.get(getSaveKey("opening-tail"));
    expect(savedRaw).not.toBeNull();
    const saved = JSON.parse(savedRaw as string) as GameState;

    // Variant 1: the saved id no longer resolves to any loaded storylet.
    const v1 = await session.init(JSON.stringify({ ...saved, currentStoryletId: "s_gone" }));
    expect(v1.hydrationStatus).toBe("restored");
    expect(v1.currentStorylet).toBeNull();
    expect(v1.state.currentStoryletId).toBeUndefined();
    expect(v1.ending).toBeNull();
    expect(v1.isGameOver).toBe(false);

    // Variant 2: the storylet still resolves, but its action condition now fails.
    const v2 = await session.init(JSON.stringify({ ...saved, stats: { ...saved.stats, hp: 200 } }));
    expect(v2.hydrationStatus).toBe("restored");
    expect(v2.currentStorylet).toBeNull();
    expect(v2.state.currentStoryletId).toBeUndefined();
    expect(v2.ending).toBeNull();
    expect(v2.isGameOver).toBe(false);
  });

  test("reset() and init() fall back to the terminal ending when no storylet is eligible", async () => {
    const a = makeOpeningSession({ seed: 5, storylets: [] });
    const b = makeOpeningSession({ seed: 5, storylets: [] });
    await a.loader.init("en"); // reset() requires an initialized loader (restart-after-init contract)
    const resetView = await a.session.reset();
    const initView = await b.session.init();
    for (const view of [resetView, initView]) {
      expect(view.isGameOver).toBe(true);
      expect(view.ending?.id).toBe("end_fallback");
      expect(view.currentStorylet).toBeNull();
      expect(view.compendium.endings.unlockedCount).toBe(1);
    }
  });

  test("choose() routes through the same shared tail: opens the next eligible storylet or falls back to the terminal ending", async () => {
    // Branch 1: the other storylet is still eligible -> the tail opens it (no fallback).
    // Both storylets share weight, so which one init opens is RNG-dependent; pick the
    // action from whatever opened, then assert the tail opens the OTHER one.
    const a = makeOpeningSession({
      seed: 7,
      storylets: [openingStorylet({}), openingStorylet({ id: "s_next" })],
    });
    const initA = await a.session.init();
    const openedAtInit = initA.currentStorylet?.id;
    expect(openedAtInit === "s_open" || openedAtInit === "s_next").toBe(true);
    const afterChooseA = await a.session.choose({
      kind: "button",
      actionId: initA.currentStorylet?.actions[0]?.id as string,
    });
    expect(afterChooseA.currentStorylet?.id).toBe(openedAtInit === "s_open" ? "s_next" : "s_open");
    expect(afterChooseA.ending).toBeNull();
    expect(afterChooseA.isGameOver).toBe(false);

    // Branch 2: the only storylet is now visited -> the tail records the terminal fallback
    const b = makeOpeningSession({ seed: 7, storylets: [openingStorylet({})] });
    await b.session.init();
    const afterChooseB = await b.session.choose({ kind: "button", actionId: "a_open" });
    expect(afterChooseB.isGameOver).toBe(true);
    expect(afterChooseB.ending?.id).toBe("end_fallback");
    expect(afterChooseB.currentStorylet).toBeNull();
    expect(afterChooseB.compendium.endings.unlockedCount).toBe(1);
  });

  test("tickFocus() enters the terminal state when a tick overruns maxPhase and records the run once", async () => {
    const focusLoop: GlobalChunk["focusLoop"] = {
      defaultFocusId: "rest",
      defaultInterruptChance: 0,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 99,
      maxJournalEntries: 10,
      modes: [
        {
          id: "rest",
          labelKey: "focus.rest.label",
          timeCost: 1,
          effects: [],
          logTextKeys: ["focus.rest.log.0"],
        },
      ],
    };
    const { session, storage } = makeOpeningSession({
      seed: 31,
      storylets: [],
      focusLoop,
      ticksPerPhase: 1,
      maxPhase: 1,
    });
    const v0 = await session.init();
    expect(v0.isGameOver).toBe(false);
    expect(v0.currentStorylet).toBeNull();

    const res = await session.tickFocus("rest");
    expect(res.ok).toBe(true);
    expect(res.interrupted).toBe(false);
    expect(res.journalEntry?.focusId).toBe("rest");
    expect(res.view.isGameOver).toBe(true);
    expect(res.view.ending?.id).toBe("end_fallback");
    expect(res.view.currentStorylet).toBeNull();
    expect(res.view.state.currentStoryletId).toBeUndefined();
    expect(res.view.turnDelta).not.toBeNull();
    expect(res.view.journal).toHaveLength(1);
    // choiceTraceLength is bumped before the terminal run is recorded
    const compendium = JSON.parse(storage.get(getCompendiumKey("opening-tail")) ?? "{}") as {
      memorialLog: { endingId: string; choiceTraceLength: number }[];
    };
    expect(compendium.memorialLog).toHaveLength(1);
    expect(compendium.memorialLog[0].endingId).toBe("end_fallback");
    expect(compendium.memorialLog[0].choiceTraceLength).toBe(1);
  });

  const ASSET_FIELDS: WorldManifest["assets"] = {
    bg: {
      kind: "image",
      path: "assets/bg.png",
      format: "png",
      width: 2,
      height: 2,
      bytes: 10,
      sha256: "a".repeat(64),
    },
    bg_img: {
      kind: "image",
      path: "assets/bg2.png",
      format: "png",
      width: 2,
      height: 2,
      bytes: 10,
      sha256: "a".repeat(64),
    },
    rain_loop: {
      kind: "audio",
      path: "assets/audio/rain.ogg",
      format: "ogg",
      bytes: 20,
      sha256: "b".repeat(64),
      loop: true,
    },
    click_sfx: {
      kind: "audio",
      path: "assets/audio/click.wav",
      format: "wav",
      bytes: 20,
      sha256: "b".repeat(64),
      loop: false,
    },
  };

  test("getView() pins focus-mode asset triples and idle url+asset pairs (no idle *Tag keys)", async () => {
    const focusLoop: GlobalChunk["focusLoop"] = {
      defaultFocusId: "rest",
      defaultInterruptChance: 0,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 99,
      maxJournalEntries: 10,
      modes: [
        {
          id: "rest",
          labelKey: "focus.rest.label",
          timeCost: 1,
          bgTag: "bg_img",
          audioTag: "rain_loop",
          sfxTag: "click_sfx",
          effects: [],
          logTextKeys: ["focus.rest.log.0"],
        },
        {
          id: "work",
          labelKey: "focus.work.label",
          timeCost: 1,
          effects: [],
          logTextKeys: ["focus.work.log.0"],
        },
      ],
    };
    const { session } = makeOpeningSession({
      seed: 13,
      storylets: [],
      focusLoop,
      assets: ASSET_FIELDS,
    });
    const view = await session.init();

    const [rest, work] = view.focusModes ?? [];
    expect(view.activeFocusId).toBe("rest");
    // Tagged mode: full bg/audio/sfx triples with resolved url + asset.
    expect(rest?.bgTag).toBe("bg_img");
    expect(rest?.bgUrl).toContain("assets/bg2.png?v=");
    expect(rest?.bgAsset?.kind).toBe("image");
    expect(rest?.audioTag).toBe("rain_loop");
    expect(rest?.audioUrl).toContain("assets/audio/rain.ogg?v=");
    expect(rest?.audioAsset?.loop).toBe(true);
    expect(rest?.sfxTag).toBe("click_sfx");
    expect(rest?.sfxUrl).toContain("assets/audio/click.wav?v=");
    expect(rest?.sfxAsset?.loop).toBe(false);
    // Untagged mode: none of the nine asset keys are present.
    for (const key of [
      "bgTag",
      "bgUrl",
      "bgAsset",
      "audioTag",
      "audioUrl",
      "audioAsset",
      "sfxTag",
      "sfxUrl",
      "sfxAsset",
    ]) {
      expect(key in (work ?? {})).toBe(false);
    }
    // Idle pair: url + asset only (derived from the active mode), no *Tag keys.
    expect(view.idleBgUrl).toContain("assets/bg2.png?v=");
    expect(view.idleBgAsset?.kind).toBe("image");
    expect(view.idleAudioUrl).toContain("assets/audio/rain.ogg?v=");
    expect(view.idleAudioAsset?.loop).toBe(true);
    expect("idleBgTag" in view).toBe(false);
    expect("idleAudioTag" in view).toBe(false);
  });

  test("getView() pins storylet/ending asset fields: bg unconditional, audio/sfx conditional, action sfx", async () => {
    const tagged = openingStorylet({
      bgTag: "bg_img",
      audioTag: "rain_loop",
      sfxTag: "click_sfx",
      actions: [
        {
          id: "a_sfx",
          labelKey: "s_open.a_sfx.label",
          outcomeTextKey: "s_open.a_sfx.outcome",
          timeCost: 1,
          sfxTag: "click_sfx",
          effects: [],
        },
        {
          id: "a_plain",
          labelKey: "s_open.a_plain.label",
          outcomeTextKey: "s_open.a_plain.outcome",
          timeCost: 1,
          effects: [],
        },
      ],
    });
    const a = makeOpeningSession({
      seed: 17,
      storylets: [tagged],
      assets: ASSET_FIELDS,
      endingOverrides: { audioTag: "rain_loop", sfxTag: "click_sfx" },
    });
    const initA = await a.session.init();
    const storyletA = initA.currentStorylet;
    expect(storyletA?.bgTag).toBe("bg_img");
    expect(storyletA?.bgUrl).toContain("assets/bg2.png?v=");
    expect("bgAsset" in (storyletA ?? {})).toBe(true);
    expect(storyletA?.audioTag).toBe("rain_loop");
    expect(storyletA?.audioUrl).toContain("assets/audio/rain.ogg?v=");
    expect(storyletA?.audioAsset?.loop).toBe(true);
    expect(storyletA?.sfxTag).toBe("click_sfx");
    expect(storyletA?.sfxUrl).toContain("assets/audio/click.wav?v=");
    expect(storyletA?.sfxAsset?.loop).toBe(false);
    expect(storyletA?.actions[0]?.sfxTag).toBe("click_sfx");
    expect(storyletA?.actions[0]?.sfxUrl).toContain("assets/audio/click.wav?v=");
    expect("sfxTag" in (storyletA?.actions[1] ?? {})).toBe(false);
    expect("sfxUrl" in (storyletA?.actions[1] ?? {})).toBe(false);
    expect("sfxAsset" in (storyletA?.actions[1] ?? {})).toBe(false);

    const afterA = await a.session.choose({ kind: "button", actionId: "a_sfx" });
    expect(afterA.isGameOver).toBe(true);
    const endingA = afterA.ending;
    expect(endingA?.bgTag).toBe("bg");
    expect(endingA?.bgUrl).toContain("assets/bg.png?v=");
    expect("bgAsset" in (endingA ?? {})).toBe(true);
    expect(endingA?.audioTag).toBe("rain_loop");
    expect(endingA?.audioUrl).toContain("assets/audio/rain.ogg?v=");
    expect(endingA?.audioAsset?.loop).toBe(true);
    expect(endingA?.sfxTag).toBe("click_sfx");
    expect(endingA?.sfxUrl).toContain("assets/audio/click.wav?v=");
    expect(endingA?.sfxAsset?.loop).toBe(false);

    // Untagged world: audio/sfx keys absent at storylet + ending; bg stays unconditional.
    const b = makeOpeningSession({ seed: 17, storylets: [openingStorylet({})] });
    const initB = await b.session.init();
    const storyletB = initB.currentStorylet;
    expect(storyletB?.bgTag).toBe("bg");
    expect("bgUrl" in (storyletB ?? {})).toBe(true);
    expect("bgAsset" in (storyletB ?? {})).toBe(true);
    expect("audioTag" in (storyletB ?? {})).toBe(false);
    expect("audioUrl" in (storyletB ?? {})).toBe(false);
    expect("audioAsset" in (storyletB ?? {})).toBe(false);
    expect("sfxTag" in (storyletB ?? {})).toBe(false);
    expect("sfxUrl" in (storyletB ?? {})).toBe(false);
    expect("sfxAsset" in (storyletB ?? {})).toBe(false);

    const afterB = await b.session.choose({ kind: "button", actionId: "a_open" });
    expect(afterB.isGameOver).toBe(true);
    const endingB = afterB.ending;
    expect(endingB?.bgTag).toBe("bg");
    expect("bgUrl" in (endingB ?? {})).toBe(true);
    expect("bgAsset" in (endingB ?? {})).toBe(true);
    expect("audioTag" in (endingB ?? {})).toBe(false);
    expect("audioUrl" in (endingB ?? {})).toBe(false);
    expect("audioAsset" in (endingB ?? {})).toBe(false);
    expect("sfxTag" in (endingB ?? {})).toBe(false);
    expect("sfxUrl" in (endingB ?? {})).toBe(false);
    expect("sfxAsset" in (endingB ?? {})).toBe(false);
  });

  test("dispatchOffStorylet() enters the terminal state when a command triggers an ending", async () => {
    const { session, loader, storage } = makeOpeningSession({
      seed: 41,
      storylets: [openingStorylet({})],
      endingTrigger: { op: "has_flag", flag: "done" },
      items: [
        {
          id: "snack",
          labelKey: "item.snack.label",
          kind: "consumable",
          useEffects: [{ op: "set_flag", flag: "done" }],
        },
      ],
    });
    await loader.init("en");
    const base = createInitialState(loader.getGlobalChunk(), loader.getManifest(), 41);
    const initView = await session.init({ ...base, inventory: { snack: 1 } });
    expect(initView.isGameOver).toBe(false);
    expect(initView.currentStorylet?.id).toBe("s_open");

    const res = await session.dispatchOffStorylet({ kind: "use_item", itemId: "snack" });
    expect(res.ok).toBe(true);
    expect(res.view.isGameOver).toBe(true);
    expect(res.view.ending?.id).toBe("end_fallback");
    expect(res.view.currentStorylet).toBeNull();
    expect(res.view.state.currentStoryletId).toBeUndefined();
    const compendium = JSON.parse(storage.get(getCompendiumKey("opening-tail")) ?? "{}") as {
      memorialLog: { endingId: string }[];
    };
    expect(compendium.memorialLog).toHaveLength(1);
    expect(compendium.memorialLog[0].endingId).toBe("end_fallback");
  });
});

describe("matcher: shared null-result tail and picked-storylet finalization", () => {
  function baseState(overrides: Partial<GameState> = {}): GameState {
    return {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "matcher-tail",
      phase: 1,
      tick: 0,
      turn: 1,
      stats: { money: 100 },
      axes: {},
      inventory: {},
      flags: [],
      visitedStorylets: {},
      milestones: [],
      loadedChunkIds: [],
      seed: 42,
      rngState: 42,
      ...overrides,
    };
  }

  function makeStorylet(overrides: Partial<Storylet> = {}): Storylet {
    return {
      id: "s1",
      chunkId: "c1",
      titleKey: "t",
      bodyKey: "b",
      bgTag: "bg",
      isBeatCheckpoint: false,
      priority: 1,
      weight: 1,
      cooldownTurns: 0,
      repeatable: true,
      actions: [{ id: "a1", labelKey: "l", outcomeTextKey: "o", timeCost: 1, effects: [] }],
      ...overrides,
    };
  }

  function makeNpc(id: string, affinity: number, status: NpcRecord["status"] = "alive"): NpcRecord {
    return {
      id,
      templateId: "mom",
      category: "family",
      nameIndex: 0,
      traitIndices: [],
      status,
      affinity,
      joinedPhase: 1,
    };
  }

  test("empty and fully-ineligible pools return the shared null result without consuming RNG", () => {
    const rng = new SeededRNG(42);
    const untouched = rng.getState();

    for (const match of [
      selectBeatCheckpointOnly(baseState(), [], rng),
      selectNonBeatStorylet(baseState(), [], rng),
      selectNextStorylet(baseState(), [], rng),
    ]) {
      expect(match.storylet).toBeNull();
      expect(match.activeNpcId).toBeUndefined();
      expect(match.nextRngState).toBe(untouched);
    }
    expect(rng.getState()).toBe(untouched);

    // Non-empty input where nothing is eligible (visited non-repeatable) hits the same tail.
    const visitedBeat = makeStorylet({ repeatable: false, isBeatCheckpoint: true });
    const visitedPlain = makeStorylet({ repeatable: false });
    const ineligibleState = baseState({ visitedStorylets: { s1: 1 } });
    for (const match of [
      selectBeatCheckpointOnly(ineligibleState, [visitedBeat], rng),
      selectNonBeatStorylet(ineligibleState, [visitedPlain], rng),
      selectNextStorylet(ineligibleState, [visitedBeat], rng),
    ]) {
      expect(match.storylet).toBeNull();
      expect(match.activeNpcId).toBeUndefined();
      expect(match.nextRngState).toBe(untouched);
    }
    expect(rng.getState()).toBe(untouched);
  });

  test("finalizePicked resolves targetNpc candidates by pick mode in all three selectors", () => {
    const state = baseState({
      cast: { npc_hi: makeNpc("npc_hi", 90), npc_lo: makeNpc("npc_lo", 20) },
    });
    const highest = {
      category: "family" as const,
      status: "alive" as const,
      pick: "highest_affinity" as const,
    };
    const lowest = {
      category: "family" as const,
      status: "alive" as const,
      pick: "lowest_affinity" as const,
    };

    const beat = selectBeatCheckpointOnly(
      state,
      [makeStorylet({ isBeatCheckpoint: true, targetNpc: highest })],
      new SeededRNG(7),
    );
    expect(beat.storylet?.id).toBe("s1");
    expect(beat.activeNpcId).toBe("npc_hi");

    const nonBeat = selectNonBeatStorylet(
      state,
      [makeStorylet({ targetNpc: lowest })],
      new SeededRNG(7),
    );
    expect(nonBeat.activeNpcId).toBe("npc_lo");

    const next = selectNextStorylet(
      state,
      [makeStorylet({ targetNpc: highest })],
      new SeededRNG(7),
    );
    expect(next.activeNpcId).toBe("npc_hi");
  });

  test("random pick mode is seed-deterministic and nextRngState tracks post-pick RNG state", () => {
    const state = baseState({
      cast: { npc_a: makeNpc("npc_a", 50), npc_b: makeNpc("npc_b", 51) },
    });
    const targetStorylet = makeStorylet({
      targetNpc: { category: "family", status: "alive", pick: "random" },
    });

    const rngA = new SeededRNG(11);
    const first = selectNextStorylet(state, [targetStorylet], rngA);
    expect(first.activeNpcId === "npc_a" || first.activeNpcId === "npc_b").toBe(true);
    expect(first.nextRngState).toBe(rngA.getState());

    const rngB = new SeededRNG(11);
    const second = selectNextStorylet(state, [targetStorylet], rngB);
    expect(second.activeNpcId).toBe(first.activeNpcId);
    expect(second.nextRngState).toBe(first.nextRngState);

    // Storylets without targetNpc skip candidate resolution; activeNpcId stays undefined.
    const plainRng = new SeededRNG(11);
    const plain = selectNextStorylet(state, [makeStorylet()], plainRng);
    expect(plain.storylet?.id).toBe("s1");
    expect(plain.activeNpcId).toBeUndefined();
    expect(plain.nextRngState).toBe(plainRng.getState());
  });

  test("selectNextStorylet prefers beat checkpoints through the shared finalization tail", () => {
    const beat = makeStorylet({ id: "s_beat", isBeatCheckpoint: true, priority: 2 });
    const filler = makeStorylet({ id: "s_filler", priority: 1, weight: 100 });
    const match = selectNextStorylet(baseState(), [filler, beat], new SeededRNG(3));
    expect(match.storylet?.id).toBe("s_beat");
    expect(match.activeNpcId).toBeUndefined();
  });

  test("selectNonBeatStorylet filters beat checkpoints at the delegation boundary", () => {
    const beat = makeStorylet({ id: "s_beat", isBeatCheckpoint: true, weight: 100 });
    const plain = makeStorylet({ id: "s_plain", weight: 1 });

    // Mixed pool: the heavy beat checkpoint must never be picked.
    const match = selectNonBeatStorylet(baseState(), [beat, plain], new SeededRNG(3));
    expect(match.storylet?.id).toBe("s_plain");

    // Beat-only pool: filtering empties the input -> shared null tail, RNG untouched.
    const pristine = new SeededRNG(9);
    const beatsOnly = selectNonBeatStorylet(baseState(), [beat], pristine);
    expect(beatsOnly.storylet).toBeNull();
    expect(beatsOnly.activeNpcId).toBeUndefined();
    expect(beatsOnly.nextRngState).toBe(pristine.getState());
  });

  test("weighted selection threads eligible NPCs into the weight computation", () => {
    // The npc_affinity($active) modifier only fires when the selection
    // functions pass eligibleNpcsByStorylet.get(item.id) through the shared
    // weighted pool builder. Broken threading -> 50/50 picks; correct -> ~99%.
    const state = baseState({ cast: { npc_hi: makeNpc("npc_hi", 90) } });
    const boosted = makeStorylet({
      id: "s_boosted",
      weight: 1,
      targetNpc: { category: "family", status: "alive", pick: "random" },
      weightModifiers: [
        {
          condition: { op: "npc_affinity", target: "$active", cmp: "gte", value: 50 },
          multiplier: 100,
        },
      ],
    });
    const filler = makeStorylet({ id: "s_filler", weight: 1 });

    for (const select of [selectNonBeatStorylet, selectNextStorylet]) {
      let boostedWins = 0;
      for (let seed = 1; seed <= 50; seed++) {
        const pick = select(state, [boosted, filler], new SeededRNG(seed));
        if (pick.storylet?.id === "s_boosted") boostedWins += 1;
      }
      expect(boostedWins).toBeGreaterThanOrEqual(45);
    }
  });
});

describe("dispatchOffStoryletCommand: shared cast-target validation preamble", () => {
  function makeChunk(
    variant: "base" | "no_cast" | "no_items" | "no_both" | "gated_cast",
  ): GlobalChunk {
    const cast: CastConfig = {
      maxCastSize: 2,
      maxSocialActionsPerPhase: 1,
      namePoolSizes: { people: 2 },
      traitPoolSize: 1,
      templates: [
        {
          id: "mom",
          category: "family",
          roleKey: "cast.role.mom",
          initialCount: 1,
          initialAffinity: 50,
          namePoolId: "people",
          traitCount: 1,
          ...(variant === "gated_cast"
            ? {
                availableCondition: {
                  op: "cmp" as const,
                  target: "stat" as const,
                  id: "money",
                  cmp: "gte" as const,
                  value: 1000,
                },
              }
            : {}),
        },
      ],
      actions: [
        {
          id: "talk",
          labelKey: "cast.action.talk.label",
          outcomeTextKey: "cast.action.talk.outcome",
          categories: ["family"],
          cooldownPhases: 0,
          affinityDelta: 5,
          effects: [],
        },
      ],
    };
    return {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "dispatch-dedupe",
      ticksPerPhase: 3,
      maxPhase: 3,
      stats: [{ id: "money", labelKey: "stat.money", initial: 100, min: 0 }],
      axes: [],
      milestones: [],
      endings: [
        {
          id: "end_none",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 99 },
          titleKey: "e.t",
          epilogueKey: "e.e",
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_none",
      archetypes: [],
      globalStorylets: [],
      cast: variant === "no_cast" || variant === "no_both" ? undefined : cast,
      items:
        variant === "base" || variant === "gated_cast"
          ? [
              {
                id: "flower",
                labelKey: "item.flower",
                kind: "gift",
                maxStack: 5,
                price: { stat: "money", amount: 10 },
                giftAffinityDelta: 10,
              },
            ]
          : undefined,
    };
  }

  function baseDispatchState(overrides: Partial<GameState> = {}): GameState {
    return {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "dispatch-dedupe",
      phase: 1,
      tick: 0,
      turn: 1,
      stats: { money: 100 },
      axes: {},
      inventory: {},
      flags: [],
      visitedStorylets: {},
      milestones: [],
      loadedChunkIds: [],
      seed: 42,
      rngState: 42,
      cast: { npc_mom: makeNpcForDispatch("alive") },
      ...overrides,
    };
  }

  function makeNpcForDispatch(status: NpcRecord["status"]): NpcRecord {
    return {
      id: "npc_mom",
      templateId: "mom",
      category: "family",
      nameIndex: 0,
      traitIndices: [],
      status,
      affinity: 50,
      joinedPhase: 1,
    };
  }

  const dummyStorylet: Storylet = {
    id: "s1",
    chunkId: "c1",
    titleKey: "t",
    bodyKey: "b",
    bgTag: "bg",
    isBeatCheckpoint: false,
    priority: 1,
    weight: 1,
    cooldownTurns: 0,
    repeatable: true,
    actions: [{ id: "a1", labelKey: "l", outcomeTextKey: "o", timeCost: 1, effects: [] }],
  };

  const castCommand = { kind: "cast_action" as const, npcId: "npc_mom", actionId: "talk" };
  const giftCommand = { kind: "gift_item" as const, npcId: "npc_mom", itemId: "flower" };

  test("missing cast config rejects both cast_action and gift_item with no_cast_config", () => {
    for (const command of [castCommand, giftCommand]) {
      const res = dispatchOffStoryletCommand(
        baseDispatchState(),
        command,
        makeChunk("no_cast"),
        dummyStorylet,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("no_cast_config");
    }
  });

  test("gift_item keeps no_items_config when cast exists but items config is missing", () => {
    const res = dispatchOffStoryletCommand(
      baseDispatchState(),
      giftCommand,
      makeChunk("no_items"),
      dummyStorylet,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("no_items_config");
  });

  test("gift_item reports no_cast_config (not no_items_config) when both configs are missing", () => {
    const res = dispatchOffStoryletCommand(
      baseDispatchState(),
      giftCommand,
      makeChunk("no_both"),
      dummyStorylet,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("no_cast_config");
  });

  test("exhausted social budget rejects both command kinds with social_budget_exhausted", () => {
    const state = baseDispatchState({
      phaseActionCounts: { phase: 1, socialUsed: 1, itemUsed: 0 },
    });
    for (const command of [castCommand, giftCommand]) {
      const res = dispatchOffStoryletCommand(state, command, makeChunk("base"), dummyStorylet);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("social_budget_exhausted");
    }
  });

  test("unknown npc rejects both command kinds with unknown_npc", () => {
    for (const command of [
      { kind: "cast_action" as const, npcId: "ghost", actionId: "talk" },
      { kind: "gift_item" as const, npcId: "ghost", itemId: "flower" },
    ]) {
      const res = dispatchOffStoryletCommand(
        baseDispatchState(),
        command,
        makeChunk("base"),
        dummyStorylet,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("unknown_npc");
    }
  });

  test("non-alive npc rejects both command kinds with npc_not_alive", () => {
    const state = baseDispatchState({ cast: { npc_mom: makeNpcForDispatch("departed") } });
    for (const command of [castCommand, giftCommand]) {
      const res = dispatchOffStoryletCommand(state, command, makeChunk("base"), dummyStorylet);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("npc_not_alive");
    }
  });

  test("template-gated npc rejects both command kinds with npc_unavailable", () => {
    for (const command of [castCommand, giftCommand]) {
      const res = dispatchOffStoryletCommand(
        baseDispatchState(),
        command,
        makeChunk("gated_cast"),
        dummyStorylet,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("npc_unavailable");
    }
  });

  test("validated cast target succeeds: affinity delta, trace token, and social budget consumption", () => {
    const res = dispatchOffStoryletCommand(
      baseDispatchState(),
      castCommand,
      makeChunk("base"),
      dummyStorylet,
    );
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("expected ok");
    expect(res.traceToken).toBe("cast:npc_mom:talk");
    expect(res.nextState.cast?.npc_mom?.affinity).toBe(55);
    expect(res.nextState.phaseActionCounts?.socialUsed).toBe(1);
  });

  test("validated gift target succeeds: inventory decrement, affinity delta, trace token", () => {
    const state = baseDispatchState({ inventory: { flower: 1 } });
    const res = dispatchOffStoryletCommand(state, giftCommand, makeChunk("base"), dummyStorylet);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("expected ok");
    expect(res.traceToken).toBe("item:gift:npc_mom:flower");
    expect(res.nextState.cast?.npc_mom?.affinity).toBe(60);
    expect(res.nextState.inventory.flower).toBeUndefined();
    expect(res.nextState.phaseActionCounts?.socialUsed).toBe(1);
  });

  // Pins for the resolveCommandItem extraction (zf-hdz-ece91c60): the items-config
  // guard and the unknown-item guard are shared across use_item/gift_item/buy_item,
  // while the item-budget check stays at the use_item/buy_item call sites only.
  test("use_item and buy_item reject missing items config with no_items_config", () => {
    for (const command of [
      { kind: "use_item" as const, itemId: "flower" },
      { kind: "buy_item" as const, itemId: "flower" },
    ]) {
      const res = dispatchOffStoryletCommand(
        baseDispatchState(),
        command,
        makeChunk("no_items"),
        dummyStorylet,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("no_items_config");
    }
  });

  test("use_item and buy_item reject unknown item ids with unknown_item", () => {
    for (const command of [
      { kind: "use_item" as const, itemId: "ghost_item" },
      { kind: "buy_item" as const, itemId: "ghost_item" },
    ]) {
      const res = dispatchOffStoryletCommand(
        baseDispatchState(),
        command,
        makeChunk("base"),
        dummyStorylet,
      );
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("unknown_item");
    }
  });

  test("gift_item rejects unknown item ids with unknown_item", () => {
    const res = dispatchOffStoryletCommand(
      baseDispatchState(),
      { kind: "gift_item" as const, npcId: "npc_mom", itemId: "ghost_item" },
      makeChunk("base"),
      dummyStorylet,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("unknown_item");
  });

  test("exhausted item budget still rejects use_item and buy_item with item_budget_exhausted", () => {
    const state = baseDispatchState({
      phaseActionCounts: { phase: 1, socialUsed: 0, itemUsed: 4 },
    });
    for (const command of [
      { kind: "use_item" as const, itemId: "flower" },
      { kind: "buy_item" as const, itemId: "flower" },
    ]) {
      const res = dispatchOffStoryletCommand(state, command, makeChunk("base"), dummyStorylet);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.reason).toBe("item_budget_exhausted");
    }
  });

  test("gift_item ignores the item budget and consumes the social budget instead", () => {
    const state = baseDispatchState({
      inventory: { flower: 1 },
      phaseActionCounts: { phase: 1, socialUsed: 0, itemUsed: 4 },
    });
    const res = dispatchOffStoryletCommand(state, giftCommand, makeChunk("base"), dummyStorylet);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error("expected ok");
    expect(res.nextState.phaseActionCounts?.socialUsed).toBe(1);
    expect(res.nextState.inventory.flower).toBeUndefined();
  });
});

describe("resolveFocusInterrupt: focus-idle reconcile result", () => {
  // Pins for the focusIdleResult extraction (zf-hdz-ece91c60): all three
  // focus-idle returns reconcile activeFocusId and persist the rng state,
  // with the rngState source differing per site (unconsumed seed, post-roll
  // state, and the matcher's nextRngState).
  function makeIdleChunk(
    minTicksBetweenInterrupts: number,
    maxTicksWithoutInterrupt: number,
    defaultInterruptChance: number,
  ): GlobalChunk {
    return {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "focus-idle",
      ticksPerPhase: 3,
      maxPhase: 3,
      stats: [{ id: "money", labelKey: "stat.money", initial: 100, min: 0 }],
      axes: [],
      milestones: [],
      endings: [
        {
          id: "end_none",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 99 },
          titleKey: "e.t",
          epilogueKey: "e.e",
          bgTag: "bg",
        },
      ],
      fallbackEndingId: "end_none",
      archetypes: [],
      globalStorylets: [],
      focusLoop: {
        defaultFocusId: "rest",
        defaultInterruptChance,
        minTicksBetweenInterrupts,
        maxTicksWithoutInterrupt,
        maxJournalEntries: 30,
        modes: [
          {
            id: "rest",
            labelKey: "focus.rest.label",
            timeCost: 1,
            effects: [],
            logTextKeys: ["focus.rest.log.0"],
          },
        ],
      },
    };
  }

  function idleState(overrides: Partial<GameState> = {}): GameState {
    return {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "focus-idle",
      phase: 1,
      tick: 0,
      turn: 1,
      stats: { money: 100 },
      axes: {},
      inventory: {},
      flags: [],
      visitedStorylets: {},
      milestones: [],
      loadedChunkIds: [],
      seed: 7,
      rngState: 7,
      activeFocusId: "bogus_focus",
      ticksSinceLastStorylet: 0,
      ...overrides,
    };
  }

  test("min-ticks gate returns focus-idle without consuming interrupt RNG", () => {
    const chunk = makeIdleChunk(5, 10, 0);
    const res = resolveFocusInterrupt(
      idleState({ ticksSinceLastStorylet: 2 }),
      "rest",
      chunk,
      [],
      new SeededRNG(7),
    );
    expect(res.interrupted).toBe(false);
    // No storylet matched and no roll happened: rngState stays at the seed.
    expect(res.state.rngState).toBe(7);
    // reconcileActiveFocus replaces the stale activeFocusId with the default mode.
    expect(res.state.activeFocusId).toBe("rest");
  });

  test("sub-threshold interrupt roll returns focus-idle with the advanced rng state", () => {
    const chunk = makeIdleChunk(0, 10, 0);
    const rng = new SeededRNG(7);
    const res = resolveFocusInterrupt(idleState(), "rest", chunk, [], rng);
    expect(res.interrupted).toBe(false);
    // The interrupt roll was consumed even though the interrupt did not fire.
    const expected = new SeededRNG(7);
    expected.nextFloat();
    expect(res.state.rngState).toBe(expected.getState());
    expect(res.state.activeFocusId).toBe("rest");
  });

  test("forced interrupt over an empty non-beat pool stays focus-idle with the matcher rng state", () => {
    const chunk = makeIdleChunk(0, 10, 0);
    const res = resolveFocusInterrupt(
      idleState({ ticksSinceLastStorylet: 10 }),
      "rest",
      chunk,
      [],
      new SeededRNG(7),
    );
    expect(res.interrupted).toBe(false);
    // forceInterrupt short-circuits the interrupt roll (nextFloat never runs)
    // and selectNonBeatStorylet over [] consumes nothing either: seed stands.
    expect(res.state.rngState).toBe(7);
    expect(res.state.activeFocusId).toBe("rest");
  });
});
