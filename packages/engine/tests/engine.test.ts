import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { GlobalChunk, IdentityPool, Storylet, WorldManifest } from "@zerostory/schema";
import {
  ChunkLoader,
  DeterministicButtonRouter,
  type Fetcher,
  GameSession,
  SeededRNG,
  applyEffects,
  createInitialState,
  deriveAvatarSeed,
  deserializeState,
  evaluateArchetype,
  evaluateEnding,
  evaluatePredicate,
  getSaveKey,
  interpolateText,
  isValidGameState,
  resolveAvatarState,
  resolvePersonaView,
  rollPersonaIndices,
  selectNextStorylet,
  selectTopMilestones,
  serializeState,
} from "../src/index.ts";

const FIXTURE_DIR = resolve(import.meta.dir, "fixtures/mini-island");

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
    const seqA = Array.from({ length: 10 }, () => rngA.nextFloat());
    const seqB = Array.from({ length: 10 }, () => rngB.nextFloat());
    expect(seqA).toEqual(seqB);

    const restored = SeededRNG.fromState(rngA.getState());
    expect(restored.nextFloat()).toBe(rngA.nextFloat());

    const pick = new SeededRNG(42).pickWeighted([
      { item: "a", weight: 1 },
      { item: "b", weight: 9 },
    ]);
    expect(pick === "a" || pick === "b").toBe(true);
    expect(new SeededRNG(1).pickWeighted([])).toBeNull();
  });

  test("evaluatePredicate handles all 8 operators and missing stats/axes", () => {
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
      inventory: ["flare_gun"],
    };

    expect(
      evaluatePredicate({ op: "cmp", target: "stat", id: "health", cmp: "eq", value: 80 }, state),
    ).toBe(true);
    expect(
      evaluatePredicate({ op: "cmp", target: "stat", id: "missing", cmp: "gte", value: 0 }, state),
    ).toBe(false);
    expect(
      evaluatePredicate(
        { op: "cmp", target: "axis", id: "cautious_bold", cmp: "lte", value: 0 },
        state,
      ),
    ).toBe(true);
    expect(evaluatePredicate({ op: "cmp_phase", cmp: "gt", value: 1 }, state)).toBe(true);
    expect(evaluatePredicate({ op: "cmp_phase", cmp: "lt", value: 2 }, state)).toBe(false);
    expect(evaluatePredicate({ op: "has_flag", flag: "camp_ready" }, state)).toBe(true);
    expect(evaluatePredicate({ op: "has_item", item: "flare_gun" }, state)).toBe(true);
    expect(evaluatePredicate({ op: "tick_between", min: 6, max: 10 }, state)).toBe(true);
    expect(
      evaluatePredicate(
        {
          op: "and",
          predicates: [
            { op: "has_flag", flag: "camp_ready" },
            { op: "not", predicate: { op: "has_flag", flag: "flare_fired" } },
          ],
        },
        state,
      ),
    ).toBe(true);
    expect(
      evaluatePredicate(
        {
          op: "or",
          predicates: [
            { op: "has_item", item: "none" },
            { op: "has_item", item: "flare_gun" },
          ],
        },
        state,
      ),
    ).toBe(true);
  });

  test("interpolateText resolves tokens and warns on unknown tokens", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = createInitialState(globalChunk, manifest, 1);

    const warnings: string[] = [];
    const text = interpolateText(
      "Day {{phase}} Turn {{turn}} Tick {{tick}} HP {{stat.health}} Bold {{axis.cautious_bold}} Missing {{stat.nope}}",
      state,
      (msg) => warnings.push(msg),
    );
    expect(text).toBe("Day 1 Turn 1 Tick 0 HP 80 Bold 0 Missing ");
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("stat.nope");
  });

  test("applyEffects clamps stats/axes, rolls over tick into phase, and tracks flags/items/milestones", () => {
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
        { op: "add_milestone", milestoneKey: "m.wreck" },
        { op: "advance_phase", delta: 1 },
      ],
      14, // ticksPerPhase = 12 -> +1 phase, tick = 2, plus advance_phase 1 -> phase 3
      globalChunk,
      "s1_shore",
    );

    expect(nextState.stats.health).toBe(100);
    expect(nextState.stats.hydration).toBe(0);
    expect(nextState.axes.cautious_bold).toBe(100);
    expect(nextState.phase).toBe(3);
    expect(nextState.tick).toBe(2);
    expect(nextState.turn).toBe(2);
    expect(nextState.flags).toEqual(["f1"]);
    expect(nextState.inventory).toEqual(["flare_gun"]);
    expect(nextState.milestones).toEqual(["m.wreck"]);
    expect(nextState.visitedStorylets.s1_shore).toBe(1);
    expect(diffLog.length).toBeGreaterThan(0);

    const cleared = applyEffects(
      nextState,
      [
        { op: "clear_flag", flag: "f1" },
        { op: "remove_item", item: "flare_gun" },
      ],
      0,
      globalChunk,
    );
    expect(cleared.nextState.flags).toEqual([]);
    expect(cleared.nextState.inventory).toEqual([]);
  });

  test("deserializeState resets cleanly on schemaVersion, worldHash, or JSON mismatch", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const valid = createInitialState(globalChunk, manifest, 99);
    expect(getSaveKey(manifest.worldHash)).toBe("zerostory:save:mini-island-v1");

    const ok = deserializeState(serializeState(valid), globalChunk, manifest, 1);
    expect(ok.wasReset).toBe(false);
    expect(ok.state.seed).toBe(99);

    const wrongVersion = deserializeState(
      serializeState({ ...valid, schemaVersion: 999 }),
      globalChunk,
      manifest,
      5,
    );
    expect(wrongVersion.wasReset).toBe(true);
    expect(wrongVersion.state.seed).toBe(5);

    const wrongHash = deserializeState(
      serializeState({ ...valid, worldHash: "old-hash" }),
      globalChunk,
      manifest,
      6,
    );
    expect(wrongHash.wasReset).toBe(true);
    expect(wrongHash.state.seed).toBe(6);

    const badJson = deserializeState("{not valid json", globalChunk, manifest, 7);
    expect(badJson.wasReset).toBe(true);
    expect(badJson.state.seed).toBe(7);
  });

  test("StoryletMatcher guards against all-actions-false soft-locks and respects cooldown fallback", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = { ...createInitialState(globalChunk, manifest, 1), turn: 3 };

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

    const cooldownStorylet: Storylet = {
      id: "cool",
      chunkId: "chunk-1",
      titleKey: "t",
      bodyKey: "b",
      bgTag: "beach_day",
      isBeatCheckpoint: false,
      priority: 10,
      weight: 5,
      cooldownTurns: 5,
      repeatable: true,
      actions: [
        {
          id: "ok",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 1,
          effects: [],
        },
      ],
    };

    const stateWithVisit = { ...state, visitedStorylets: { cool: 2 } };
    const match = selectNextStorylet(stateWithVisit, [lockedStorylet, cooldownStorylet]);
    // lockedStorylet must be skipped even though it is a beat checkpoint; cooldownStorylet selected as fallback
    expect(match.storylet?.id).toBe("cool");

    // When 0 storylets match at all, returns null
    const empty = selectNextStorylet(state, [lockedStorylet]);
    expect(empty.storylet).toBeNull();
  });

  test("EndingEvaluator respects ascending priority, archetypes, and top-3 milestones", () => {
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
      milestones: ["m.wreck", "m.coconut", "m.camp", "m.signal"],
    };

    // Priority 1 (end_signal_rescue) wins over priority 50/100 deaths
    expect(evaluateEnding(state, globalChunk)?.id).toBe("end_signal_rescue");
    expect(evaluateArchetype(state, globalChunk)?.id).toBe("arch_bold");
    expect(selectTopMilestones(state.milestones, 3)).toEqual(["m.coconut", "m.camp", "m.signal"]);
  });

  test("DeterministicButtonRouter handles button, invalid action, and free_text deflection", async () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = createInitialState(globalChunk, manifest, 1);
    const storylet: Storylet = {
      id: "s",
      chunkId: "chunk-1",
      titleKey: "t",
      bodyKey: "b",
      bgTag: "beach_day",
      isBeatCheckpoint: false,
      priority: 1,
      weight: 1,
      cooldownTurns: 3,
      repeatable: true,
      actions: [
        {
          id: "a_ok",
          labelKey: "l",
          outcomeTextKey: "o",
          timeCost: 2,
          effects: [],
        },
        {
          id: "a_gated",
          labelKey: "l2",
          outcomeTextKey: "o2",
          timeCost: 2,
          condition: { op: "has_item", item: "flare_gun" },
          effects: [],
        },
      ],
    };

    const router = new DeterministicButtonRouter();
    expect(await router.route(state, storylet, { kind: "free_text", text: "hi" })).toEqual({
      kind: "deflect",
      deflectionTextKey: "ui.free_text_disabled",
    });
    expect(await router.route(state, storylet, { kind: "button", actionId: "unknown" })).toEqual({
      kind: "deflect",
      deflectionTextKey: "ui.invalid_action",
    });
    expect(await router.route(state, storylet, { kind: "button", actionId: "a_gated" })).toEqual({
      kind: "deflect",
      deflectionTextKey: "ui.invalid_action",
    });
    expect(await router.route(state, storylet, { kind: "button", actionId: "a_ok" })).toEqual({
      kind: "apply",
      effects: [],
      timeCost: 2,
      outcomeTextKey: "o",
    });
  });

  test("GameSession deterministic replay, chunk-2 lazy load, retry backoff, and locale rollback", async () => {
    const delays: number[] = [];
    const requestedUrls: string[] = [];
    const failUrls = new Map<string, number>([
      ["chunks/chunk-2.json", 1], // fail once, succeed on retry
    ]);

    const loader = new ChunkLoader({
      fetcher: createFixtureFetcher({
        onRequest: (url) => requestedUrls.push(url),
        failUrls,
      }),
      sleep: async (ms) => {
        delays.push(ms);
      },
    });

    const session = new GameSession({ loader, seed: 42 });
    const v1 = await session.init();
    expect(v1.currentStorylet?.id).toBe("s1_shore");
    expect(v1.currentStorylet?.body).toContain("Day 1");
    expect(v1.currentStorylet?.body).toContain("80");

    // Turn 1: Search wreck -> gets flare_gun, tick=6, still phase 1
    const v2 = await session.choose({ kind: "button", actionId: "a1_search_wreck" });
    expect(v2.phase).toBe(1);
    expect(v2.tick).toBe(6);
    expect(v2.state.inventory).toContain("flare_gun");

    // Turn 2: Pick first action of current storylet -> tick rolls over to phase 2, awaits chunk-2!
    const nextActionId = v2.currentStorylet?.actions[0]?.id;
    expect(nextActionId).toBeDefined();
    const v3 = await session.choose({ kind: "button", actionId: nextActionId as string });
    expect(v3.phase).toBe(2);
    expect(v3.state.loadedChunkIds).toContain("chunk-2");
    expect(v3.currentStorylet?.id).toBe("s6_nightfall");
    expect(delays).toContain(500);
    expect(requestedUrls.some((u) => u.includes("chunks/chunk-2.json?v=mini-island-v1"))).toBe(
      true,
    );

    // Switch to Thai successfully
    const v3Th = await session.switchLocale("th");
    expect(v3Th.locale).toBe("th");
    expect(v3Th.currentStorylet?.title).toBe("ราตรีกลางป่าทึบ");

    // Fire flare -> triggers end_signal_rescue immediately
    const vEnd = await session.choose({ kind: "button", actionId: "a1_fire_flare" });
    expect(vEnd.isGameOver).toBe(true);
    expect(vEnd.ending?.id).toBe("end_signal_rescue");
    const card = session.getResultCardPayload();
    expect(card).not.toBeNull();
    expect(card?.endingId).toBe("end_signal_rescue");
    expect(card?.archetypeTitle).toBe("นักบุกเบิกผู้ไม่หวั่นเกรง");
    expect(card?.topMilestones.length).toBeGreaterThan(0);

    // Replay with same seed produces identical storylet sequence
    const session2 = new GameSession({
      loader: new ChunkLoader({ fetcher: createFixtureFetcher(), sleep: async () => {} }),
      seed: 42,
    });
    const r1 = await session2.init();
    expect(r1.currentStorylet?.id).toBe(v1.currentStorylet?.id);
    const r2 = await session2.choose({ kind: "button", actionId: "a1_search_wreck" });
    expect(r2.currentStorylet?.id).toBe(v2.currentStorylet?.id);

    // Mid-run save resume hydrates loadedChunkIds
    const savedRaw = session.getSerializedState();
    const resumeLoader = new ChunkLoader({
      fetcher: createFixtureFetcher(),
      sleep: async () => {},
    });
    const resumedSession = new GameSession({ loader: resumeLoader, seed: 99 });
    const resumedView = await resumedSession.init(savedRaw);
    expect(resumedView.isGameOver).toBe(true);
    expect(resumedView.ending?.id).toBe("end_signal_rescue");
  });

  test("switchLocale rolls back to previous locale on network failure", async () => {
    const failUrls = new Map<string, number>([["locales/th/global.json", 10]]);
    const loader = new ChunkLoader({
      fetcher: createFixtureFetcher({ failUrls }),
      sleep: async () => {},
    });
    const session = new GameSession({ loader, seed: 1 });
    const v1 = await session.init();
    expect(v1.locale).toBe("en");

    await expect(session.switchLocale("th")).rejects.toThrow();
    expect(session.getView().locale).toBe("en");
    expect(session.getView().currentStorylet?.title).toBe("Wreckage at Dawn");
  });

  test("SessionView & ResultCardPayload expose bgAsset, bgUrl, palette, localized fallbacks, and skip webp SVG prefetch", async () => {
    const requestedUrls: string[] = [];
    const baseFetcher = createFixtureFetcher({ onRequest: (u) => requestedUrls.push(u) });
    const webpFetcher: Fetcher = async (rawUrl) => {
      const res = await baseFetcher(rawUrl);
      if (rawUrl.includes("manifest.json") && res.ok) {
        const manifest = (await res.json()) as WorldManifest;
        manifest.assets.beach_day = {
          path: "assets/beach_day.webp",
          width: 640,
          height: 320,
          format: "webp",
          pixelated: true,
        };
        return {
          ok: true,
          status: 200,
          json: async () => manifest,
          text: async () => JSON.stringify(manifest),
        };
      }
      return res;
    };

    const loader = new ChunkLoader({ fetcher: webpFetcher, sleep: async () => {} });
    const session = new GameSession({ loader, seed: 42 });
    const v1 = await session.init();

    expect(v1.palette).toEqual(["#0B132B", "#5BC0BE", "#F4A261"]);
    expect(v1.uiPhaseLabel).toBe("Day 1/2 • Turn 1");
    expect(v1.currentStorylet?.bgAsset).toEqual({
      path: "assets/beach_day.webp",
      width: 640,
      height: 320,
      format: "webp",
      pixelated: true,
    });
    expect(v1.currentStorylet?.bgUrl).toContain("assets/beach_day.webp");
    expect(loader.tryTranslate("ui.phase_label")).toBeUndefined();
    expect(requestedUrls.some((u) => u.includes("assets/beach_day.webp"))).toBe(false);

    const vTh = await session.switchLocale("th");
    expect(vTh.uiPhaseLabel).toBe("วันที่ 1/2 • ตา 1");

    // Trigger rescue ending and verify ResultCardPayload fields
    await session.choose({ kind: "button", actionId: "a1_search_wreck" });
    const nextAction = session.getView().currentStorylet?.actions[0]?.id as string;
    await session.choose({ kind: "button", actionId: nextAction });
    await session.choose({ kind: "button", actionId: "a1_fire_flare" });

    const card = session.getResultCardPayload();
    expect(card).not.toBeNull();
    expect(card?.bgUrl).toContain("assets/beach_day.webp");
    expect(card?.bgAsset?.format).toBe("webp");
    expect(card?.palette).toEqual(["#0B132B", "#5BC0BE", "#F4A261"]);
    expect(card?.milestonesHeading).toBe("เหตุการณ์สำคัญ");
    expect(card?.phaseLabel).toContain("วันที่");
    expect(v1.avatarState).toBeUndefined();
    expect(card?.avatarState).toBeUndefined();
  });

  test("deriveAvatarSeed and resolveAvatarState are deterministic, honor priority & tie-breaking, ending overrides, and lowest-minPhase fallback", () => {
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
    ) as WorldManifest;
    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
    ) as GlobalChunk;
    const state = createInitialState(globalChunk, manifest, 42);
    const rngBefore = state.rngState;

    const s1 = deriveAvatarSeed(42);
    const s2 = deriveAvatarSeed(42);
    expect(s1).toBe(s2);
    expect(s1).toBeGreaterThanOrEqual(0);
    expect(state.rngState).toBe(rngBefore);

    const config = {
      defaultMood: "neutral" as const,
      moodRules: [
        {
          mood: "stressed" as const,
          priority: 10,
          condition: {
            op: "cmp" as const,
            target: "stat" as const,
            id: "health",
            cmp: "lte" as const,
            value: 80,
          },
        },
        {
          mood: "distressed" as const,
          priority: 10,
          condition: {
            op: "cmp" as const,
            target: "stat" as const,
            id: "health",
            cmp: "lte" as const,
            value: 80,
          },
        },
        {
          mood: "happy" as const,
          priority: 20,
          condition: {
            op: "cmp" as const,
            target: "stat" as const,
            id: "health",
            cmp: "gte" as const,
            value: 90,
          },
        },
      ],
      ageStages: [
        { stage: "young" as const, minPhase: 2 },
        { stage: "elder" as const, minPhase: 5 },
      ],
    };

    // High priority wins (health=95 >= 90 -> happy); phase=1 < lowest minPhase (2) -> lowest stage ("young"), not "adult"
    const res1 = resolveAvatarState({ ...state, stats: { ...state.stats, health: 95 } }, config);
    expect(res1).toEqual({ seed: s1, mood: "happy", ageStage: "young" });

    // Equal priority preserves declaration order ("stressed" before "distressed")
    const res2 = resolveAvatarState(
      { ...state, phase: 5, stats: { ...state.stats, health: 70 } },
      config,
    );
    expect(res2).toEqual({ seed: s1, mood: "stressed", ageStage: "elder" });

    // Ending overrides
    expect(resolveAvatarState(state, config, "death").mood).toBe("dead");
    expect(resolveAvatarState(state, config, "rescue").mood).toBe("triumphant");
    expect(resolveAvatarState(state, config, "secret").mood).toBe("triumphant");

    // Omitting ageStages defaults to "adult"
    const resNoAge = resolveAvatarState(
      { ...state, stats: { ...state.stats, health: 85 } },
      { defaultMood: "neutral", moodRules: config.moodRules },
    );
    expect(resNoAge).toEqual({ seed: s1, mood: "neutral", ageStage: "adult" });
  });

  test("Milestone 3 persona rolling, validation, live EN<->TH re-localization, and interpolation", () => {
    const pool: IdentityPool = {
      schemaVersion: 1,
      countries: [
        {
          code: "JP",
          weight: 100,
          labels: { en: "Japan", th: "ญี่ปุ่น" },
          names: { en: ["Kenji Sato", "Yuki Tanaka"], th: ["เคนจิ ซาโตะ", "ยูกิ ทานากะ"] },
          cities: { en: ["Osaka", "Tokyo"], th: ["โอซาก้า", "โตเกียว"] },
        },
        {
          code: "TH",
          weight: 100,
          labels: { en: "Thailand", th: "ไทย" },
          names: { en: ["Niran Chai", "Suda Boon"], th: ["นิรันดร์ ชัย", "สุดา บุญ"] },
          cities: { en: ["Chiang Mai", "Bangkok"], th: ["เชียงใหม่", "กรุงเทพฯ"] },
        },
      ],
      jobs: { en: ["Engineer", "Chef"], th: ["วิศวกร", "เชฟ"] },
    };

    const p1 = rollPersonaIndices(42, pool);
    const p2 = rollPersonaIndices(42, pool);
    expect(p1).toEqual(p2);

    const enView = resolvePersonaView(p1, pool, "en");
    const thView = resolvePersonaView(p1, pool, "th");
    expect(enView.displayName).not.toBe(thView.displayName);
    expect(enView.country).not.toBe(thView.country);
    expect(enView.city).not.toBe(thView.city);
    expect(enView.job).not.toBe(thView.job);
    expect(enView.subtitle).toBe(`${enView.city}, ${enView.country}`);
    expect(thView.badge).toBe(thView.job);

    // Out-of-bounds clamping & missing locale fallback
    const clamped = resolvePersonaView(
      { countryIndex: 99, nameIndex: -5, cityIndex: 99, jobIndex: 99 },
      pool,
      "fr",
    );
    expect(clamped.country).toBe("Thailand");
    expect(clamped.displayName).toBe("Niran Chai");
    expect(clamped.city).toBe("Bangkok");
    expect(clamped.job).toBe("Chef");

    const globalChunk = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf-8"),
    ) as GlobalChunk;
    const manifest = JSON.parse(
      readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf-8"),
    ) as WorldManifest;
    const stateNoPersona = createInitialState(globalChunk, manifest, 42);
    const stateWithPersona = createInitialState(globalChunk, manifest, 42, p1);
    expect(stateWithPersona.rngState).toBe(stateNoPersona.rngState);
    expect(isValidGameState(stateWithPersona)).toBe(true);
    expect(
      isValidGameState({
        ...stateWithPersona,
        persona: { ...p1, countryIndex: -1 },
      }),
    ).toBe(false);

    // interpolateText preserves 3rd param onWarn and accepts 4th param persona
    const warnings: string[] = [];
    const text = interpolateText(
      "Hello {{persona.name}} from {{persona.city}}, {{persona.country}} ({{persona.job}}).",
      stateWithPersona,
      (msg) => warnings.push(msg),
      enView,
    );
    expect(text).toBe(`Hello ${enView.displayName} from ${enView.city}, ${enView.country} ().`);
    expect(warnings.some((w) => w.includes("persona.job"))).toBe(true);

    // Missing persona degrades to empty string + warning
    const missingWarnings: string[] = [];
    const missingText = interpolateText("Hi {{persona.name}}!", stateNoPersona, (msg) =>
      missingWarnings.push(msg),
    );
    expect(missingText).toBe("Hi !");
    expect(missingWarnings.length).toBe(1);
  });
});
