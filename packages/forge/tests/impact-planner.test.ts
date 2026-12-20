import { describe, expect, test } from "bun:test";
import type { Storylet, WorldBible, WorldRecipe } from "@zerostory/schema";
import {
  type CheckpointSnapshot,
  computeStage1EffectiveHash,
  computeStage2EffectiveHash,
  computeStage3EffectiveHash,
  computeStage5KeyHash,
} from "../src/checkpoint-store.ts";
import { planImpact } from "../src/impact-planner.ts";

function makeBaseRecipe(overrides: Partial<WorldRecipe> = {}): WorldRecipe {
  return {
    slug: "island",
    title: "Island Survival",
    themePrompt: "Survive the island.",
    locales: ["en", "th"],
    chunkStrategy: "by_phase",
    ticksPerPhase: 12,
    maxPhase: 2,
    targetStorylets: 2,
    targetEndings: 1,
    stats: [{ id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 }],
    axes: [],
    svgPalette: ["#0B132B", "#3A506B", "#F4A261", "#E9C46A"],
    enExemplars: ["Waves crash."],
    thExemplars: ["คลื่นซัดฝั่ง"],
    winRateBand: { min: 0.35, max: 0.6 },
    maxEndingShare: 0.3,
    ...overrides,
  };
}

function makeCompletedSnapshot(recipe: WorldRecipe): CheckpointSnapshot {
  const bible: WorldBible = {
    stats: ["health"],
    axes: [],
    flags: [],
    items: [],
    phases: [1, 2],
    bgTags: [{ id: "beach", brief: "Sandy beach" }],
    endings: [
      {
        id: "end_death",
        priority: 100,
        category: "death",
        trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 0 },
        titleKey: "end.death.title",
        epilogueKey: "end.death.epilogue",
        bgTag: "beach",
      },
    ],
    archetypes: [],
    outline: [
      {
        id: "s1",
        chunkId: "phase_1",
        phase: 1,
        bgTag: "beach",
        isBeatCheckpoint: false,
        premise: "Wake up",
        producesFlags: [],
        requiresFlags: [],
      },
      {
        id: "s2",
        chunkId: "phase_2",
        phase: 2,
        bgTag: "beach",
        isBeatCheckpoint: false,
        premise: "Build shelter",
        producesFlags: [],
        requiresFlags: [],
      },
    ],
  };

  const makeS = (id: string, chunkId: string): Storylet => ({
    id,
    chunkId,
    titleKey: `${id}.title`,
    bodyKey: `${id}.body`,
    bgTag: "beach",
    isBeatCheckpoint: false,
    priority: 1,
    weight: 10,
    cooldownTurns: 2,
    repeatable: false,
    actions: [
      {
        id: "a1",
        labelKey: `${id}.a1.label`,
        outcomeTextKey: `${id}.a1.outcome`,
        timeCost: 2,
        effects: [{ op: "stat_delta", stat: "health", delta: -5 }],
      },
    ],
  });

  const globalEn = {
    "ui.world_title": recipe.title,
    "ui.phase_label": "Phase",
    "ui.turn_label": "Turn",
    "ui.key_milestones": "KEY MILESTONES",
    "stat.health": "Health",
    "end.death.title": "Fallen",
    "end.death.epilogue": "You fell.",
  };

  const stage2: CheckpointSnapshot["stage2"] = {
    s1: {
      storylet: makeS("s1", "phase_1"),
      phase: 1,
      enStrings: { "s1.title": "S1", "s1.body": "B1", "s1.a1.label": "L1", "s1.a1.outcome": "O1" },
    },
    s2: {
      storylet: makeS("s2", "phase_2"),
      phase: 2,
      enStrings: { "s2.title": "S2", "s2.body": "B2", "s2.a1.label": "L2", "s2.a1.outcome": "O2" },
    },
  };

  const thMap: CheckpointSnapshot["stage5"]["th"] = {};
  for (const [k, v] of Object.entries(globalEn)) {
    thMap[k] = { enHash: computeStage5KeyHash(v), text: `TH:${v}` };
  }
  for (const art of Object.values(stage2)) {
    for (const [k, v] of Object.entries(art.enStrings)) {
      thMap[k] = { enHash: computeStage5KeyHash(v), text: `TH:${v}` };
    }
  }

  return {
    index: {
      stage1: { hash: computeStage1EffectiveHash(recipe), file: "stage1.json" },
      stage2: Object.fromEntries(
        bible.outline.map((item) => [
          item.id,
          { hash: computeStage2EffectiveHash(item), file: `stage2-${item.id}.json` },
        ]),
      ),
      stage3: {
        beach: {
          hash: computeStage3EffectiveHash({ id: "beach", brief: "Sandy beach" }),
          file: "stage3-beach.json",
        },
      },
      bridges: {},
      stage5Locales: { th: { file: "stage5-th.json" } },
    },
    stage1: { bible, globalEn },
    stage2,
    stage3: {
      beach: {
        biome: "coast",
        timeOfDay: "day",
        weather: "clear",
        lighting: "warm",
        motif: "none",
      },
    },
    bridges: {},
    stage5: { th: thMap },
  };
}

describe("planImpact", () => {
  test("CUJ 4: editing svgPalette, exemplars, or themePrompt queues 0 LLM calls", () => {
    const base = makeBaseRecipe();
    const snapshot = makeCompletedSnapshot(base);

    const edited = makeBaseRecipe({
      svgPalette: ["#111111", "#222222", "#333333", "#444444"],
      enExemplars: ["Waves crash.", "New exemplar."],
      thExemplars: ["คลื่นซัดฝั่ง", "ตัวอย่างใหม่"],
      themePrompt: "Completely rewritten theme prompt.",
    });

    const plan = planImpact(edited, snapshot);
    expect(plan.stages.stage1.action).toBe("skip");
    expect(plan.stages.stage2.toGenerate).toEqual([]);
    expect(plan.stages.stage2.toRegenerate).toEqual([]);
    expect(plan.stages.stage3.toGenerate).toEqual([]);
    expect(plan.stages.stage3.toRegenerate).toEqual([]);
    expect(plan.stages.stage5.perLocale.th?.keysToTranslate).toEqual([]);
    expect(plan.totalEstimatedLlmCalls).toBe(0);
  });

  test("CUJ 2: adding a stat triggers deterministic Stage 1 sync (0 S1/S2/S3 LLM calls) and translates only 1 key", () => {
    const base = makeBaseRecipe();
    const snapshot = makeCompletedSnapshot(base);

    const addedStat = makeBaseRecipe({
      stats: [
        { id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 },
        { id: "morale", labelEn: "Morale", initial: 50, min: 0, max: 100 },
      ],
    });

    const plan = planImpact(addedStat, snapshot);
    expect(plan.stages.stage1.action).toBe("sync_metadata");
    expect(plan.stages.stage1.estimatedLlmCalls).toBe(0);
    expect(plan.stages.stage2.estimatedLlmCalls).toBe(0);
    expect(plan.stages.stage3.estimatedLlmCalls).toBe(0);
    expect(plan.stages.stage5.perLocale.th?.keysToTranslate).toEqual(["stat.morale"]);
    expect(plan.softWarnings.some((w) => w.code === "NEW_STAT_NO_EFFECTS")).toBe(true);
  });

  test("CUJ 1: incrementing maxPhase queues delta Stage 1 expansion without invalidating existing phases", () => {
    const base = makeBaseRecipe();
    const snapshot = makeCompletedSnapshot(base);

    const expanded = makeBaseRecipe({ maxPhase: 3 });
    const plan = planImpact(expanded, snapshot);

    expect(plan.stages.stage1.action).toBe("expand_phases");
    expect(plan.stages.stage1.addedPhases).toEqual([3]);
    expect(plan.stages.stage1.estimatedLlmCalls).toBe(1);
    expect(plan.stages.stage2.preserved).toEqual(["s1", "s2"]);
    expect(plan.stages.stage2.toRegenerate).toEqual([]);
  });

  test("decrementing maxPhase emits a hard error", () => {
    const base = makeBaseRecipe();
    const snapshot = makeCompletedSnapshot(base);
    const shrunk = makeBaseRecipe({ maxPhase: 1 });

    const plan = planImpact(shrunk, snapshot);
    expect(plan.hardErrors.some((e) => e.code === "MAX_PHASE_DECREMENT_NOT_ALLOWED")).toBe(true);
    expect(plan.stages.stage6.willExport).toBe(false);
  });

  test("override staleness emits OVERRIDE_STALE warning while preserving override", () => {
    const base = makeBaseRecipe();
    const snapshot = makeCompletedSnapshot(base);
    if (snapshot.index.stage2?.s1) {
      snapshot.index.stage2.s1.isOverride = true;
    }
    if (snapshot.stage1?.bible.outline[0]) {
      snapshot.stage1.bible.outline[0].premise = "Updated premise";
    }

    const plan = planImpact(base, snapshot);
    expect(plan.stages.stage2.preserved).toContain("s1");
    expect(plan.stages.stage2.toRegenerate).not.toContain("s1");
    expect(plan.softWarnings.some((w) => w.code === "OVERRIDE_STALE" && w.itemId === "s1")).toBe(
      true,
    );
  });
});
