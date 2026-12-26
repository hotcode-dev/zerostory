import { describe, expect, it } from "bun:test";
import type { GlobalChunk, WorldManifest } from "@zerostory/schema";
import {
  advanceFocusTick,
  applyEffects,
  computeMortalityChance,
  createInitialState,
  deserializeState,
  evaluateEnding,
  evaluatePredicate,
  interpolateText,
  loadCompendium,
  projectTurnDelta,
  recordCompletedRun,
  resolveCharacterState,
  rollInitialAge,
  serializeState,
} from "../src/index.ts";

function makeAgeWorld(): { globalChunk: GlobalChunk; manifest: WorldManifest } {
  const globalChunk: GlobalChunk = {
    schemaVersion: 5,
    worldHash: "age-test-hash",
    ticksPerPhase: 4,
    maxPhase: 11,
    age: {
      startAgeRange: [22, 28],
      yearsPerTick: 1,
      minAge: 0,
      maxAge: 120,
      mortality: {
        startAge: 60,
        baseChancePerTick: 0.04,
        perYearSlope: 0.015,
        maxChancePerTick: 0.5,
        healthStatId: "health",
        highHealthThreshold: 60,
        highHealthMultiplier: 0.15,
        lowHealthThreshold: 30,
        lowHealthMultiplier: 2.5,
        endingId: "end_natural_old_age",
      },
    },
    stats: [{ id: "health", labelKey: "stat.health", initial: 70, min: 0, max: 100 }],
    axes: [],
    milestones: [],
    endings: [
      {
        id: "end_collapse",
        priority: 1,
        category: "death",
        trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 0 },
        titleKey: "ending.end_collapse.title",
        epilogueKey: "ending.end_collapse.epilogue",
        bgTag: "bg_main",
      },
      {
        id: "end_natural_old_age",
        priority: 2,
        category: "death",
        trigger: { op: "cmp_age", cmp: "gte", value: 100 },
        titleKey: "ending.end_natural_old_age.title",
        epilogueKey: "ending.end_natural_old_age.epilogue",
        bgTag: "bg_main",
      },
      {
        id: "end_finish",
        priority: 10,
        category: "rescue",
        trigger: { op: "cmp_phase", cmp: "gte", value: 11 },
        titleKey: "ending.end_finish.title",
        epilogueKey: "ending.end_finish.epilogue",
        bgTag: "bg_main",
      },
    ],
    fallbackEndingId: "end_finish",
    archetypes: [],
    globalStorylets: [],
    character: {
      defaultMood: "neutral",
      moodRules: [],
      ageStages: [
        { stage: "young", minAge: 0 },
        { stage: "adult", minAge: 40 },
        { stage: "elder", minAge: 55 },
      ],
    },
    focusLoop: {
      defaultFocusId: "rest",
      defaultInterruptChance: 0,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 99,
      maxJournalEntries: 20,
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

  const manifest: WorldManifest = {
    schemaVersion: 5,
    worldHash: "age-test-hash",
    slug: "age-test",
    defaultLocale: "en",
    locales: ["en"],
    chunkStrategy: "single",
    initialChunkId: "ch1",
    allowFreeText: false,
    enableProseTokens: true,
    defaultSceneAspect: { width: 1, height: 1 },
    chunks: {
      ch1: {
        chunkId: "ch1",
        loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 },
        prefetchNext: [],
      },
    },
    assets: {},
  };

  return { globalChunk, manifest };
}

describe("first-class optional age system", () => {
  it("deterministically rolls startAge within startAgeRange and advances with ticks and age_delta", () => {
    const { globalChunk, manifest } = makeAgeWorld();
    const ageCfg = globalChunk.age;
    expect(ageCfg).toBeDefined();
    if (!ageCfg) return;
    const s1 = createInitialState(globalChunk, manifest, 42);
    const s2 = createInitialState(globalChunk, manifest, 42);
    expect(s1.startAge).toBe(s2.startAge);
    expect(s1.age).toBe(s1.startAge);
    expect(s1.startAge).toBeGreaterThanOrEqual(22);
    expect(s1.startAge).toBeLessThanOrEqual(28);
    expect(rollInitialAge(42, ageCfg)).toBe(s1.startAge ?? -1);

    const { nextState, diffLog } = applyEffects(
      s1,
      [{ op: "age_delta", delta: 3 }],
      1,
      globalChunk,
    );
    const nextAge = nextState.age ?? -1;
    expect(nextAge).toBe((s1.age ?? 0) + 4);
    const td = projectTurnDelta(diffLog, globalChunk, nextState);
    expect(td.ageDelta).toBe(3);

    expect(evaluatePredicate({ op: "cmp_age", cmp: "gte", value: nextAge }, nextState)).toBe(true);
    expect(evaluatePredicate({ op: "cmp_age", cmp: "gt", value: nextAge }, nextState)).toBe(false);

    const rendered = interpolateText(
      "Age {{age}} (started {{startAge}}, traveled {{yearsTraveled}})",
      nextState,
    );
    expect(rendered).toBe(`Age ${nextAge} (started ${s1.startAge}, traveled 4)`);
  });

  it("advances age during focus ticks and resolves character ageStages by minAge", () => {
    const { globalChunk, manifest } = makeAgeWorld();
    const charCfg = globalChunk.character;
    expect(charCfg).toBeDefined();
    if (!charCfg) return;
    let state = createInitialState(globalChunk, manifest, 7);
    expect(resolveCharacterState(state, charCfg).ageStage).toBe("young");

    const aged = applyEffects(state, [{ op: "age_delta", delta: 30 }], 0, globalChunk).nextState;
    expect(aged.age).toBeGreaterThanOrEqual(52);
    if ((aged.age ?? 0) >= 55) {
      expect(resolveCharacterState(aged, charCfg).ageStage).toBe("elder");
    }

    const tickRes = advanceFocusTick(state, "rest", globalChunk);
    expect(tickRes.ok).toBe(true);
    if (tickRes.ok) {
      expect(tickRes.candidateState.age).toBe((state.age ?? 0) + 1);
    }
    state = aged;
    expect(state.age).toBeDefined();
  });

  it("computes health-modulated mortality risk and triggers deterministic natural old age ending", () => {
    const { globalChunk, manifest } = makeAgeWorld();
    const base = createInitialState(globalChunk, manifest, 100);
    const youngRisk = computeMortalityChance(base, globalChunk.age);
    expect(youngRisk).toBe(0);

    const healthyElder = { ...base, age: 65, stats: { health: 75 } };
    const frailElder = { ...base, age: 65, stats: { health: 20 } };
    const healthyRisk = computeMortalityChance(healthyElder, globalChunk.age);
    const frailRisk = computeMortalityChance(frailElder, globalChunk.age);
    expect(healthyRisk).toBeGreaterThan(0);
    expect(frailRisk).toBeGreaterThan(healthyRisk * 5);

    // Ensure high mortality triggers deterministically across seeds and survives serialization
    let triggeredSeed: number | null = null;
    for (let seed = 1; seed <= 200; seed++) {
      const s = {
        ...createInitialState(globalChunk, manifest, seed),
        age: 75,
        stats: { health: 15 },
      };
      const res = applyEffects(s, [], 1, globalChunk);
      if (res.nextState.mortalityEndingId === "end_natural_old_age") {
        triggeredSeed = seed;
        expect(evaluateEnding(res.nextState, globalChunk)?.id).toBe("end_natural_old_age");
        const roundTrip = deserializeState(
          serializeState(res.nextState),
          globalChunk,
          manifest,
          seed,
        );
        expect(roundTrip.hydrationStatus).toBe("restored");
        expect(roundTrip.state.mortalityEndingId).toBe("end_natural_old_age");
        expect(evaluateEnding(roundTrip.state, globalChunk)?.id).toBe("end_natural_old_age");
        break;
      }
    }
    expect(triggeredSeed).not.toBeNull();
  });

  it("preserves ending priority when health hits 0 simultaneously with mortality", () => {
    const { globalChunk, manifest } = makeAgeWorld();
    const s = {
      ...createInitialState(globalChunk, manifest, 12),
      age: 75,
      stats: { health: 0 },
      mortalityEndingId: "end_natural_old_age",
    };
    expect(evaluateEnding(s, globalChunk)?.id).toBe("end_collapse");
  });

  it("persists startAge and finalAge in Compendium Memorial entries", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    recordCompletedRun(storage, "age-test", {
      seed: 99,
      endedAt: 1000,
      endingId: "end_natural_old_age",
      earnedMilestoneIds: [],
      topMilestoneIds: [],
      finalPhase: 10,
      finalTurn: 38,
      finalFocusTicks: 15,
      choiceTraceLength: 38,
      startAge: 24,
      finalAge: 68,
    });
    const loaded = loadCompendium(storage, "age-test");
    expect(loaded.memorialLog[0]?.startAge).toBe(24);
    expect(loaded.memorialLog[0]?.finalAge).toBe(68);
  });
});
