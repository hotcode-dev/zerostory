import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  AtomicEffect,
  GameState,
  GlobalChunk,
  NpcRecord,
  WorldManifest,
} from "@zerostory/schema";
import {
  applyEffects,
  applyOffStoryletMutation,
  createInitialState,
  withActiveStoryletFields,
} from "../src/index.ts";

const FIXTURE_DIR = resolve(import.meta.dir, "fixtures/mini-island");

function loadFixtures(): { manifest: WorldManifest; globalChunk: GlobalChunk } {
  const manifest = JSON.parse(
    readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
  ) as WorldManifest;
  const globalChunk = JSON.parse(
    readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
  ) as GlobalChunk;
  return { manifest, globalChunk };
}

describe("GameState mutation helpers (deduped engine/harness paths)", () => {
  test("withActiveStoryletFields strips and conditionally re-adds storylet/npc fields", () => {
    const { manifest, globalChunk } = loadFixtures();
    const base: GameState = {
      ...createInitialState(globalChunk, manifest, 1),
      currentStoryletId: "s_old",
      activeNpcId: "npc_old",
    };

    const stripped = withActiveStoryletFields(base, undefined, undefined);
    expect("currentStoryletId" in stripped).toBe(false);
    expect("activeNpcId" in stripped).toBe(false);
    expect(stripped.seed).toBe(base.seed);
    expect(stripped.stats).toEqual(base.stats);

    const onlyStorylet = withActiveStoryletFields(base, "s_new", undefined);
    expect(onlyStorylet.currentStoryletId).toBe("s_new");
    expect("activeNpcId" in onlyStorylet).toBe(false);

    const onlyNpc = withActiveStoryletFields(base, undefined, "npc_new");
    expect("currentStoryletId" in onlyNpc).toBe(false);
    expect(onlyNpc.activeNpcId).toBe("npc_new");

    const both = withActiveStoryletFields(base, "s_new", "npc_new");
    expect(both.currentStoryletId).toBe("s_new");
    expect(both.activeNpcId).toBe("npc_new");

    // The helper never mutates its input state.
    expect(base.currentStoryletId).toBe("s_old");
    expect(base.activeNpcId).toBe("npc_old");
  });

  test("applyOffStoryletMutation shapes a cloned draft with bounds maps and never aliases input", () => {
    const { manifest, globalChunk } = loadFixtures();
    const chunk: GlobalChunk = {
      ...globalChunk,
      items: [{ id: "souvenir", labelKey: "item.souvenir", kind: "keepsake" }],
    };
    const initial = createInitialState(chunk, manifest, 1);

    const { nextState, diffLog, turnDelta } = applyOffStoryletMutation(
      initial,
      {
        atomicEffects: [
          { op: "stat_delta", stat: "health", delta: 500 },
          { op: "axis_delta", axis: "cautious_bold", delta: 500 },
          { op: "set_flag", flag: "tested" },
          { op: "add_milestone", milestoneId: "wreck" },
        ],
        inventoryChanges: [{ itemId: "souvenir", delta: 3 }],
      },
      chunk,
    );

    // Bounds maps clamp stats/axes; the item map caps keepsakes at maxStack 1.
    expect(nextState.stats.health).toBe(100);
    expect(nextState.axes.cautious_bold).toBe(100);
    expect(nextState.inventory.souvenir).toBe(1);
    expect(nextState.flags).toContain("tested");
    expect(nextState.milestones).toContain("wreck");
    expect(diffLog).toHaveLength(5);
    expect(turnDelta.stats.health).toBe(20);
    expect(turnDelta.inventoryDeltas.souvenir).toBe(1);

    // Draft containers are fresh copies: the input state stays untouched.
    expect(initial.stats.health).toBe(80);
    expect(initial.flags).toEqual([]);
    expect(initial.inventory).toEqual({});
    expect(nextState.stats).not.toBe(initial.stats);
    expect(nextState.flags).not.toBe(initial.flags);
    expect(nextState.inventory).not.toBe(initial.inventory);
    nextState.flags.push("mutated_after");
    expect(initial.flags).toEqual([]);
  });

  test("applyOffStoryletMutation clones cast and statPartitions without aliasing", () => {
    const { manifest, globalChunk } = loadFixtures();
    const npc: NpcRecord = {
      id: "npc_1",
      templateId: "t_friend",
      category: "friend",
      nameIndex: 0,
      traitIndices: [],
      status: "alive",
      affinity: 50,
      joinedPhase: 1,
    };
    const initial: GameState = {
      ...createInitialState(globalChunk, manifest, 1),
      cast: { npc_1: npc },
      statPartitions: { health: { "80": 80 } },
    };

    const { nextState } = applyOffStoryletMutation(initial, { atomicEffects: [] }, globalChunk);

    expect(nextState.cast?.npc_1).toEqual(npc);
    expect(nextState.cast).not.toBe(initial.cast);
    expect(nextState.cast?.npc_1).not.toBe(initial.cast?.npc_1);
    expect(nextState.statPartitions).toEqual({ health: { "80": 80 } });
    expect(nextState.statPartitions?.health).not.toBe(initial.statPartitions?.health);
  });

  test("applyEffects and applyOffStoryletMutation produce identical mutation shaping", () => {
    const { manifest, globalChunk } = loadFixtures();
    const initial = createInitialState(globalChunk, manifest, 1);
    const effects: ReadonlyArray<AtomicEffect> = [
      { op: "stat_delta", stat: "health", delta: 500 },
      { op: "stat_delta", stat: "hydration", delta: -500 },
      { op: "axis_delta", axis: "cautious_bold", delta: -500 },
      { op: "set_flag", flag: "parity" },
    ];

    const viaEffects = applyEffects(initial, effects, 0, globalChunk).nextState;
    const viaMutation = applyOffStoryletMutation(
      initial,
      { atomicEffects: effects },
      globalChunk,
    ).nextState;

    expect(viaMutation.stats).toEqual(viaEffects.stats);
    expect(viaMutation.axes).toEqual(viaEffects.axes);
    expect(viaMutation.flags).toEqual(viaEffects.flags);
  });
});
