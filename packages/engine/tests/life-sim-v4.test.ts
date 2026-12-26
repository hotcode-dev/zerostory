import { describe, expect, test } from "bun:test";
import {
  type GlobalChunk,
  type IdentityPool,
  SCHEMA_VERSION,
  type Storylet,
  type WorldManifest,
} from "@zerostory/schema";
import { chooseAutopilotAction } from "../src/autopilot.ts";
import { computeCohortComparison, simulateDeterministicLife } from "../src/cohort.ts";
import { createInitialState } from "../src/state-store.ts";

const MANIFEST: WorldManifest = {
  schemaVersion: SCHEMA_VERSION,
  worldHash: "v4hash",
  slug: "v4-test",
  defaultLocale: "en",
  locales: ["en"],
  chunkStrategy: "by_region",
  initialChunkId: "c1",
  allowFreeText: false,
  enableProseTokens: true,
  birthReveal: true,
  defaultSceneAspect: { width: 1, height: 1 },
  chunks: {
    c1: { chunkId: "c1", loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 }, prefetchNext: [] },
  },
  assets: {},
};

const POOL: IdentityPool = {
  schemaVersion: 1,
  countries: [
    {
      code: "TH",
      weight: 100,
      labels: { en: "Thailand" },
      names: { en: ["A", "B", "C", "D"] },
      cities: { en: ["North", "South"] },
      cityWeights: [60, 40],
    },
  ],
  jobs: { en: ["Programmer", "Rider"] },
  jobWeights: [50, 50],
  jobProfiles: [
    { id: "dev", initialFlags: ["flag_dev"], activeFlag: "flag_dev", initialStats: { wealth: 50 } },
    {
      id: "rider",
      initialFlags: ["flag_rider"],
      activeFlag: "flag_rider",
      initialStats: { health: 10 },
    },
  ],
};

const STORYLETS: Storylet[] = [
  {
    id: "s1",
    chunkId: "c1",
    bgTag: "bg_a",
    isBeatCheckpoint: false,
    priority: 0,
    weight: 1,
    cooldownTurns: 0,
    repeatable: true,
    titleKey: "s1.t",
    bodyKey: "s1.b",
    actions: [
      {
        id: "act_heal",
        labelKey: "s1.heal.l",
        outcomeTextKey: "s1.heal.o",
        timeCost: 1,
        effects: [{ op: "stat_delta", stat: "health", delta: 15 }],
      },
      {
        id: "act_money",
        labelKey: "s1.money.l",
        outcomeTextKey: "s1.money.o",
        timeCost: 1,
        effects: [
          { op: "stat_delta", stat: "wealth", delta: 200 },
          { op: "stat_delta", stat: "health", delta: -10 },
        ],
      },
    ],
  },
];

const GLOBAL: GlobalChunk = {
  schemaVersion: SCHEMA_VERSION,
  worldHash: "v4hash",
  ticksPerPhase: 2,
  maxPhase: 3,
  age: { startAgeRange: [22, 26], yearsPerTick: 2, minAge: 18, maxAge: 100 },
  stats: [
    { id: "health", labelKey: "stat.health", initial: 30, min: 0, max: 100, displayMode: "bar" },
    { id: "wealth", labelKey: "stat.wealth", initial: 100, min: 0, displayMode: "value" },
  ],
  axes: [],
  milestones: [],
  endings: [
    {
      id: "end_dead",
      priority: 1,
      category: "death",
      trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 0 },
      titleKey: "e.dead.t",
      epilogueKey: "e.dead.e",
      bgTag: "bg_a",
    },
    {
      id: "end_ok",
      priority: 2,
      category: "rescue",
      trigger: { op: "cmp_phase", cmp: "gte", value: 3 },
      titleKey: "e.ok.t",
      epilogueKey: "e.ok.e",
      bgTag: "bg_a",
    },
  ],
  fallbackEndingId: "end_ok",
  archetypes: [],
  globalStorylets: [],
};

describe("Life-Sim V4 engine primitives", () => {
  test("chooseAutopilotAction respects cautious vs greedy personalities deterministically", () => {
    const state = createInitialState(GLOBAL, MANIFEST, 7);
    const storylet = STORYLETS[0] as Storylet;
    expect(chooseAutopilotAction(storylet, state, GLOBAL, "cautious")).toBe("act_heal");
    expect(chooseAutopilotAction(storylet, state, GLOBAL, "greedy")).toBe("act_money");
  });

  test("simulateDeterministicLife and computeCohortComparison are deterministic and fast", () => {
    const lifeA = simulateDeterministicLife(GLOBAL, MANIFEST, STORYLETS, 42, "balanced", {
      identityPool: POOL,
    });
    const lifeB = simulateDeterministicLife(GLOBAL, MANIFEST, STORYLETS, 42, "balanced", {
      identityPool: POOL,
    });
    expect(lifeA).toEqual(lifeB);
    expect(lifeA.persona).toBeDefined();

    const state = createInitialState(GLOBAL, MANIFEST, 42);
    const okEnding = GLOBAL.endings[1];
    expect(okEnding).toBeDefined();
    const cohort = computeCohortComparison(
      { ...state, age: 40, stats: { health: 60, wealth: 500 } },
      okEnding as NonNullable<typeof okEnding>,
      GLOBAL,
      MANIFEST,
      STORYLETS,
      { sampleSize: 12, siblingCount: 4, identityPool: POOL },
    );
    expect(cohort.sampleSize).toBe(12);
    expect(cohort.siblingLives.length).toBe(4);
    expect(cohort.lifespanPercentile).toBeGreaterThanOrEqual(1);
    expect(cohort.statPercentiles.wealth).toBeGreaterThanOrEqual(1);
  });
});
