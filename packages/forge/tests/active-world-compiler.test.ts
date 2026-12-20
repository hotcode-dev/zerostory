import { describe, expect, test } from "bun:test";
import type { Storylet, WorldBible, WorldRecipe } from "@zerostory/schema";
import { compileActiveWorld } from "../src/active-world-compiler.ts";
import {
  type CheckpointSnapshot,
  computeStage1EffectiveHash,
  computeStage2EffectiveHash,
  computeStage5KeyHash,
} from "../src/checkpoint-store.ts";

function makeRecipe(overrides: Partial<WorldRecipe> = {}): WorldRecipe {
  return {
    slug: "test-world",
    title: "Test World",
    themePrompt: "Survive the mountain.",
    locales: ["en", "th"],
    chunkStrategy: "by_phase",
    ticksPerPhase: 12,
    maxPhase: 4,
    targetStorylets: 4,
    targetEndings: 2,
    stats: [
      { id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 },
      { id: "morale", labelEn: "Morale", initial: 50, min: 0, max: 100 },
    ],
    axes: [{ id: "bold", labelEn: "Bold", initial: 0, min: -100, max: 100 }],
    svgPalette: ["#0B132B", "#3A506B", "#F4A261", "#E9C46A"],
    enExemplars: ["Wind howls."],
    thExemplars: ["ลมกรรโชก"],
    winRateBand: { min: 0.35, max: 0.6 },
    maxEndingShare: 0.3,
    ...overrides,
  };
}

function makeStorylet(
  id: string,
  chunkId: string,
  effects: Storylet["actions"][number]["effects"],
  condition?: Storylet["condition"],
): Storylet {
  return {
    id,
    chunkId,
    titleKey: `${id}.title`,
    bodyKey: `${id}.body`,
    bgTag: "camp",
    ...(condition ? { condition } : {}),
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
        effects,
      },
    ],
  };
}

function makeSnapshot(recipe: WorldRecipe): CheckpointSnapshot {
  const bible: WorldBible = {
    stats: ["health", "morale"],
    axes: ["bold"],
    flags: ["found_key"],
    items: [],
    phases: [1, 2, 3, 4],
    bgTags: [{ id: "camp", brief: "Mountain camp" }],
    endings: [
      {
        id: "end_death",
        priority: 100,
        category: "death",
        trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 0 },
        titleKey: "end.death.title",
        epilogueKey: "end.death.epilogue",
        bgTag: "camp",
      },
      {
        id: "end_morale",
        priority: 50,
        category: "rescue",
        trigger: { op: "cmp", target: "stat", id: "morale", cmp: "gte", value: 80 },
        titleKey: "end.morale.title",
        epilogueKey: "end.morale.epilogue",
        bgTag: "camp",
      },
    ],
    archetypes: [],
    outline: [
      {
        id: "s1",
        chunkId: "phase_1",
        phase: 1,
        bgTag: "camp",
        isBeatCheckpoint: false,
        premise: "Phase 1",
        producesFlags: [],
        requiresFlags: [],
      },
      {
        id: "s2",
        chunkId: "phase_2",
        phase: 2,
        bgTag: "camp",
        isBeatCheckpoint: false,
        premise: "Phase 2",
        producesFlags: ["found_key"],
        requiresFlags: [],
      },
      {
        id: "s3",
        chunkId: "phase_3",
        phase: 3,
        bgTag: "camp",
        isBeatCheckpoint: false,
        premise: "Phase 3",
        producesFlags: [],
        requiresFlags: [],
      },
      {
        id: "s4",
        chunkId: "phase_4",
        phase: 4,
        bgTag: "camp",
        isBeatCheckpoint: false,
        premise: "Phase 4",
        producesFlags: [],
        requiresFlags: [],
      },
    ],
  };

  const s1 = makeStorylet("s1", "phase_1", [
    { op: "stat_delta", stat: "health", delta: -5 },
    { op: "stat_delta", stat: "morale", delta: 10 },
  ]);
  const s2 = makeStorylet("s2", "phase_2", [{ op: "set_flag", flag: "found_key" }]);
  const s3 = makeStorylet("s3", "phase_3", [{ op: "stat_delta", stat: "morale", delta: 5 }], {
    op: "cmp_phase",
    cmp: "gte",
    value: 2,
  });
  const s4 = makeStorylet("s4", "phase_4", [{ op: "stat_delta", stat: "health", delta: 5 }], {
    op: "cmp_phase",
    cmp: "eq",
    value: 4,
  });

  const globalEn = {
    "ui.world_title": recipe.title,
    "ui.phase_label": "Phase",
    "stat.health": "Health",
    "stat.morale": "Morale",
    "axis.bold": "Bold",
    "end.death.title": "Fallen",
    "end.death.epilogue": "You fell.",
    "end.morale.title": "Inspired",
    "end.morale.epilogue": "You prevailed.",
  };

  const stage2Entries: CheckpointSnapshot["stage2"] = {
    s1: {
      storylet: s1,
      phase: 1,
      enStrings: { "s1.title": "S1", "s1.body": "B1", "s1.a1.label": "L1", "s1.a1.outcome": "O1" },
    },
    s2: {
      storylet: s2,
      phase: 2,
      enStrings: { "s2.title": "S2", "s2.body": "B2", "s2.a1.label": "L2", "s2.a1.outcome": "O2" },
    },
    s3: {
      storylet: s3,
      phase: 3,
      enStrings: { "s3.title": "S3", "s3.body": "B3", "s3.a1.label": "L3", "s3.a1.outcome": "O3" },
    },
    s4: {
      storylet: s4,
      phase: 4,
      enStrings: { "s4.title": "S4", "s4.body": "B4", "s4.a1.label": "L4", "s4.a1.outcome": "O4" },
    },
  };

  const thMap: CheckpointSnapshot["stage5"]["th"] = {};
  for (const [k, v] of Object.entries(globalEn)) {
    thMap[k] = { enHash: computeStage5KeyHash(v), text: `TH:${v}` };
  }
  for (const art of Object.values(stage2Entries)) {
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
      stage3: {},
      bridges: {},
      stage5Locales: { th: { file: "stage5-th.json" } },
    },
    stage1: { bible, globalEn },
    stage2: stage2Entries,
    stage3: {},
    bridges: {},
    stage5: { th: thMap },
  };
}

describe("compileActiveWorld", () => {
  test("masks archived stat effects, suspends archived stat predicates under suspend_branch, and preserves raw checkpoints", () => {
    const recipe = makeRecipe({
      stats: [
        { id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 },
        { id: "morale", labelEn: "Morale", initial: 50, min: 0, max: 100, archived: true },
      ],
      archivePolicy: "suspend_branch",
    });
    const snapshot = makeSnapshot(recipe);

    const result = compileActiveWorld(recipe, snapshot, { runStaticValidation: false });
    expect(result.hardErrors).toEqual([]);
    expect(result.bundle?.globalChunk.stats.map((s) => s.id)).toEqual(["health"]);

    // s1 loses morale delta, keeps health delta
    const compiledS1 = result.activeStorylets.find((s) => s.id === "s1");
    expect(compiledS1?.actions[0]?.effects).toEqual([
      { op: "stat_delta", stat: "health", delta: -5 },
    ]);

    // s3 action had only morale delta -> becomes noop with warning
    expect(result.softWarnings.some((w) => w.code === "ARCHIVED_STAT_NOOP_ACTION")).toBe(true);

    // end_morale trigger suspended to always-false with warning
    const endMorale = result.bundle?.globalChunk.endings.find((e) => e.id === "end_morale");
    expect(endMorale?.trigger).toEqual({ op: "cmp_phase", cmp: "lt", value: 1 });
    expect(result.softWarnings.some((w) => w.code === "ARCHIVED_STAT_BRANCH_SUSPENDED")).toBe(true);

    // Raw snapshot untouched
    expect(snapshot.stage2.s1?.storylet.actions[0]?.effects.length).toBe(2);
  });

  test("emits hardError on archived stat predicate when archivePolicy is block", () => {
    const recipe = makeRecipe({
      stats: [
        { id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 },
        { id: "morale", labelEn: "Morale", initial: 50, min: 0, max: 100, archived: true },
      ],
      archivePolicy: "block",
    });
    const snapshot = makeSnapshot(recipe);
    const result = compileActiveWorld(recipe, snapshot, { runStaticValidation: false });
    expect(result.hardErrors.some((e) => e.code === "ARCHIVED_STAT_IN_PREDICATE")).toBe(true);
  });

  test("archives middle phase, supports phaseOrder reordering, and remaps loadTriggers, cmp_phase, and avatar ageStages", () => {
    const recipe = makeRecipe({
      archivedPhases: [2],
      phaseOrder: [1, 4, 3],
      avatar: {
        mode: "vector",
        styleId: "open-peeps",
        defaultMood: "neutral",
        moodRules: [
          {
            mood: "happy",
            priority: 5,
            condition: { op: "cmp", target: "stat", id: "morale", cmp: "gte", value: 70 },
          },
        ],
        ageStages: [
          { stage: "young", minPhase: 1 },
          { stage: "adult", minPhase: 4 },
          { stage: "elder", minPhase: 3 },
        ],
      },
    });
    const snapshot = makeSnapshot(recipe);
    const result = compileActiveWorld(recipe, snapshot, { runStaticValidation: false });

    expect(result.hardErrors).toEqual([]);
    expect(result.activePhases).toEqual([1, 4, 3]);
    expect(result.phaseMap).toEqual({ 1: 1, 4: 2, 3: 3 });
    expect(result.bundle?.globalChunk.maxPhase).toBe(3);

    // Phase 2 excluded
    expect(result.activeStorylets.map((s) => s.id)).toEqual(["s1", "s3", "s4"]);

    // Chunks ordered by runtime phase: phase_1 (1), phase_4 (2), phase_3 (3)
    expect(result.chunkEntries.map((c) => c.chunkId)).toEqual(["phase_1", "phase_4", "phase_3"]);
    expect(result.chunkEntries[1]?.loadTrigger).toEqual({ op: "cmp_phase", cmp: "gte", value: 2 });
    expect(result.chunkEntries[2]?.loadTrigger).toEqual({ op: "cmp_phase", cmp: "gte", value: 3 });

    // s4 cmp_phase == 4 remapped to runtime phase 2
    const compiledS4 = result.activeStorylets.find((s) => s.id === "s4");
    expect(compiledS4?.condition).toEqual({ op: "cmp_phase", cmp: "eq", value: 2 });

    // avatar ageStages remapped according to phaseMap
    expect(result.bundle?.globalChunk.avatar?.ageStages).toEqual([
      { stage: "young", minPhase: 1 },
      { stage: "adult", minPhase: 2 },
      { stage: "elder", minPhase: 3 },
    ]);

    // Stage 5 projection excludes archived phase_2 keys
    expect(result.bundle?.locales.th?.phase_2).toBeUndefined();
    expect(result.bundle?.locales.th?.phase_4?.["s4.title"]).toBe("TH:S4");
  });

  test("auto-inactivates resolved flag bridge when active Stage 2 storylet produces the flag", () => {
    const recipe = makeRecipe();
    const snapshot = makeSnapshot(recipe);
    snapshot.bridges["bridge:flag:found_key"] = {
      gapKey: "bridge:flag:found_key",
      phase: 1,
      active: true,
      storylet: makeStorylet("bridge_1", "phase_1", [{ op: "set_flag", flag: "found_key" }]),
      enStrings: {
        "bridge_1.title": "Bridge",
        "bridge_1.body": "Bridge body",
        "bridge_1.a1.label": "Go",
        "bridge_1.a1.outcome": "Done",
      },
    };

    // Phase 2 (s2) produces found_key, so bridge_1 is auto-inactivated
    const activeAll = compileActiveWorld(recipe, snapshot, { runStaticValidation: false });
    expect(activeAll.activeStorylets.some((s) => s.id === "bridge_1")).toBe(false);
    expect(activeAll.activeEnKeys["bridge_1.title"]).toBeUndefined();

    // When Phase 2 is archived, s2 is excluded, so bridge_1 becomes active again
    const archivedP2 = compileActiveWorld(makeRecipe({ archivedPhases: [2] }), snapshot, {
      runStaticValidation: false,
    });
    expect(archivedP2.activeStorylets.some((s) => s.id === "bridge_1")).toBe(true);
    expect(archivedP2.activeEnKeys["bridge_1.title"]).toBe("Bridge");
  });
});
