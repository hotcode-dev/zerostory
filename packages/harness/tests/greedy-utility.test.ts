import { describe, expect, test } from "bun:test";
import type { Effect, GameState, GlobalChunk } from "@zerostory/schema";
import { type DangerStatProfile, sumGreedyEffectUtility } from "../src/index.ts";

function makeState(stats: Record<string, number>): GameState {
  return {
    schemaVersion: 5,
    worldHash: "test-world",
    phase: 1,
    tick: 0,
    turn: 1,
    stats,
    axes: {},
    inventory: {},
    flags: [],
    visitedStorylets: {},
    milestones: [],
    loadedChunkIds: [],
    seed: 1,
    rngState: 1,
  };
}

// courage: bounded stat flagged as upper-death (inverse stat: +delta -> -utility)
// stamina: bounded stat, no danger membership
// wealth: unbounded stat (no max) -> 0.25 scale on positive utility
// hydration: bounded stat flagged as lower-death
// secret: badge-display stat -> getSignedUtilityDelta returns null
const GLOBAL_CHUNK: GlobalChunk = {
  schemaVersion: 5,
  worldHash: "test-world",
  ticksPerPhase: 1,
  maxPhase: 1,
  stats: [
    { id: "courage", initial: 10, min: 0, max: 100, labelKey: "courage" },
    { id: "stamina", initial: 10, min: 0, max: 100, labelKey: "stamina" },
    { id: "wealth", initial: 0, min: 0, labelKey: "wealth" },
    { id: "hydration", initial: 10, min: 0, max: 100, labelKey: "hydration" },
    { id: "secret", initial: 0, min: 0, max: 100, labelKey: "secret", displayMode: "badge" },
  ],
  axes: [],
  milestones: [],
  endings: [],
  fallbackEndingId: "e_fallback",
  archetypes: [],
  globalStorylets: [],
};

const DANGER: DangerStatProfile = {
  upperDeath: new Map([["courage", 90]]),
  lowerDeath: new Map([["hydration", 5]]),
};

function score(effects: Effect[]): number {
  return sumGreedyEffectUtility(effects, makeState({}), GLOBAL_CHUNK, DANGER);
}

describe("sumGreedyEffectUtility", () => {
  test("empty effects sum to 0", () => {
    expect(score([])).toBe(0);
  });

  test("positive utility on a bounded stat scales by 1", () => {
    expect(score([{ op: "stat_delta", stat: "stamina", delta: 10 }])).toBe(10);
  });

  test("positive utility on an unbounded stat (no max) scales by 0.25", () => {
    expect(score([{ op: "stat_delta", stat: "wealth", delta: 20 }])).toBe(5);
  });

  test("negative utility on an upper-death stat adds utility * 0.5", () => {
    // courage is in upperDeath -> inverse: delta +8 becomes utility -8
    expect(score([{ op: "stat_delta", stat: "courage", delta: 8 }])).toBe(-4);
  });

  test("negative utility on a lower-death stat adds utility * 0.5", () => {
    // hydration is only in lowerDeath (not inverse): delta -8 -> utility -8
    expect(score([{ op: "stat_delta", stat: "hydration", delta: -8 }])).toBe(-4);
  });

  test("negative utility on a stat with no danger membership contributes nothing", () => {
    expect(score([{ op: "stat_delta", stat: "stamina", delta: -10 }])).toBe(0);
  });

  test("zero stat delta contributes nothing", () => {
    expect(score([{ op: "stat_delta", stat: "stamina", delta: 0 }])).toBe(0);
  });

  test("badge-display stat effects are skipped (null utility, not axis_delta)", () => {
    expect(score([{ op: "stat_delta", stat: "secret", delta: 5 }])).toBe(0);
  });

  test("non-stat, non-axis effects contribute nothing", () => {
    expect(score([{ op: "set_flag", flag: "torch_lit" }])).toBe(0);
  });

  test("positive axis_delta adds delta * 0.5", () => {
    expect(score([{ op: "axis_delta", axis: "faith", delta: 6 }])).toBe(3);
  });

  test("zero and negative axis_delta contribute nothing", () => {
    expect(score([{ op: "axis_delta", axis: "faith", delta: 0 }])).toBe(0);
    expect(score([{ op: "axis_delta", axis: "faith", delta: -6 }])).toBe(0);
  });

  test("mixed effects accumulate across every branch", () => {
    const effects: Effect[] = [
      { op: "stat_delta", stat: "stamina", delta: 10 }, // +10 * 1
      { op: "stat_delta", stat: "wealth", delta: 20 }, // +20 * 0.25
      { op: "stat_delta", stat: "courage", delta: 8 }, // -8 * 0.5 (upperDeath inverse)
      { op: "axis_delta", axis: "faith", delta: 6 }, // +6 * 0.5
      { op: "stat_delta", stat: "stamina", delta: -10 }, // no danger, no contribution
    ];
    expect(score(effects)).toBe(10 + 5 - 4 + 3);
  });
});
