import { describe, expect, test } from "bun:test";
import type { CastConfig, GameState, NpcRecord, NpcTemplate, Predicate } from "@zerostory/schema";
import { SCHEMA_VERSION } from "@zerostory/schema";
import { resolveNpcTarget } from "../src/cast-resolver.ts";
import { resolveAvailableNpcTarget } from "../src/npc-availability.ts";

function makeNpc(overrides: Partial<NpcRecord> & { id: string }): NpcRecord {
  return {
    templateId: "tpl",
    category: "friend",
    nameIndex: 0,
    traitIndices: [],
    status: "alive",
    affinity: 50,
    joinedPhase: 1,
    ...overrides,
  };
}

function makeState(
  cast: Record<string, NpcRecord> | undefined,
  extra?: Partial<GameState>,
): GameState {
  return {
    schemaVersion: SCHEMA_VERSION,
    worldHash: "wh",
    phase: 1,
    tick: 0,
    turn: 1,
    stats: {},
    axes: {},
    inventory: {},
    flags: [],
    visitedStorylets: {},
    milestones: [],
    loadedChunkIds: [],
    seed: 1,
    rngState: 1,
    ...(cast !== undefined ? { cast } : {}),
    ...extra,
  };
}

function makeTemplate(id: string, availableCondition?: Predicate): NpcTemplate {
  return {
    id,
    category: "friend",
    roleKey: "cast.role.tpl",
    initialCount: 0,
    initialAffinity: 50,
    namePoolId: "names",
    traitCount: 0,
    ...(availableCondition !== undefined ? { availableCondition } : {}),
  };
}

function makeCastConfig(templates: NpcTemplate[]): CastConfig {
  return {
    maxCastSize: 12,
    maxSocialActionsPerPhase: 2,
    namePoolSizes: { names: 1 },
    traitPoolSize: 0,
    templates,
    actions: [],
  };
}

describe("resolveNpcTarget (no availability predicate)", () => {
  test("$active resolves via state.activeNpcId", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0" }) }, { activeNpcId: "npc_0" });
    expect(resolveNpcTarget(state, "$active")?.id).toBe("npc_0");
  });

  test("$self resolves via state.activeNpcId", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0" }) }, { activeNpcId: "npc_0" });
    expect(resolveNpcTarget(state, "$self")?.id).toBe("npc_0");
  });

  test("overrideActiveNpcId wins over state.activeNpcId", () => {
    const state = makeState(
      { npc_0: makeNpc({ id: "npc_0" }), npc_1: makeNpc({ id: "npc_1" }) },
      { activeNpcId: "npc_0" },
    );
    expect(resolveNpcTarget(state, "$active", "npc_1")?.id).toBe("npc_1");
  });

  test("$active returns null when activeNpcId is unset", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0" }) });
    expect(resolveNpcTarget(state, "$active")).toBeNull();
  });

  test("$active returns null when activeNpcId is absent from cast", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0" }) }, { activeNpcId: "ghost" });
    expect(resolveNpcTarget(state, "$active")).toBeNull();
  });

  test("direct-id branch returns the npc by id (does not filter by status)", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0", status: "dead" }) });
    expect(resolveNpcTarget(state, "npc_0")?.id).toBe("npc_0");
  });

  test("direct-id branch returns null for an unknown id", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0" }) });
    expect(resolveNpcTarget(state, "missing")).toBeNull();
  });

  test("template branch returns a living npc matching templateId", () => {
    const state = makeState({
      npc_0: makeNpc({ id: "npc_0", templateId: "guard" }),
      npc_1: makeNpc({ id: "npc_1", templateId: "other" }),
    });
    expect(resolveNpcTarget(state, "guard")?.id).toBe("npc_0");
  });

  test("template branch skips dead npcs", () => {
    const state = makeState({
      npc_0: makeNpc({ id: "npc_0", templateId: "guard", status: "dead" }),
      npc_1: makeNpc({ id: "npc_1", templateId: "guard" }),
    });
    expect(resolveNpcTarget(state, "guard")?.id).toBe("npc_1");
  });

  test("template branch orders by joinedPhase then id.localeCompare", () => {
    // Insertion order puts the later-joined phase first; the comparator must reorder.
    const state = makeState({
      b: makeNpc({ id: "b", templateId: "guard", joinedPhase: 2 }),
      a: makeNpc({ id: "a", templateId: "guard", joinedPhase: 1 }),
    });
    expect(resolveNpcTarget(state, "guard")?.id).toBe("a");
  });

  test("template branch tie-breaks equal joinedPhase by id.localeCompare", () => {
    // Insert "zzz" first so a non-sorted Object.values would yield "zzz".
    const state = makeState({
      zzz: makeNpc({ id: "zzz", templateId: "guard", joinedPhase: 1 }),
      aaa: makeNpc({ id: "aaa", templateId: "guard", joinedPhase: 1 }),
    });
    expect(resolveNpcTarget(state, "guard")?.id).toBe("aaa");
  });

  test("template branch returns null when no npc matches", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0", templateId: "other" }) });
    expect(resolveNpcTarget(state, "guard")).toBeNull();
  });

  test("returns null when cast is undefined", () => {
    expect(resolveNpcTarget(makeState(undefined), "npc_0")).toBeNull();
  });
});

describe("resolveAvailableNpcTarget (availability predicate applied)", () => {
  const flagOpen: Predicate = { op: "has_flag", flag: "open" };

  test("template branch: available npc is returned", () => {
    const state = makeState(
      { npc_0: makeNpc({ id: "npc_0", templateId: "guard" }) },
      { flags: ["open"] },
    );
    const config = makeCastConfig([makeTemplate("guard", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "guard", config)?.id).toBe("npc_0");
  });

  test("template branch: unavailable npc is filtered out (null)", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0", templateId: "guard" }) });
    const config = makeCastConfig([makeTemplate("guard", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "guard", config)).toBeNull();
  });

  test("template branch: availability is a hard filter over all candidates (null when gated)", () => {
    // Availability is keyed by npc.templateId, so every candidate matching "guard" shares
    // the same gated template. With the flag absent, none are available -> null. This pins
    // that the predicate filters candidates rather than only checking the first.
    const state = makeState({
      aaa: makeNpc({ id: "aaa", templateId: "guard", joinedPhase: 1 }),
      bbb: makeNpc({ id: "bbb", templateId: "guard", joinedPhase: 1 }),
    });
    const config = makeCastConfig([makeTemplate("guard", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "guard", config)).toBeNull();
  });

  test("template branch: with the flag present the sorted-first candidate is returned", () => {
    const state = makeState(
      {
        zzz: makeNpc({ id: "zzz", templateId: "guard", joinedPhase: 1 }),
        aaa: makeNpc({ id: "aaa", templateId: "guard", joinedPhase: 1 }),
      },
      { flags: ["open"] },
    );
    const config = makeCastConfig([makeTemplate("guard", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "guard", config)?.id).toBe("aaa");
  });

  test("no castConfig means every npc is available (matches resolveNpcTarget)", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0", templateId: "guard" }) });
    expect(resolveAvailableNpcTarget(state, "guard")?.id).toBe("npc_0");
  });

  test("$active branch: unavailable active npc returns null", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0" }) }, { activeNpcId: "npc_0" });
    const config = makeCastConfig([makeTemplate("tpl", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "$active", config)).toBeNull();
  });

  test("$active branch: available active npc is returned", () => {
    const state = makeState(
      { npc_0: makeNpc({ id: "npc_0" }) },
      { activeNpcId: "npc_0", flags: ["open"] },
    );
    const config = makeCastConfig([makeTemplate("tpl", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "$active", config)?.id).toBe("npc_0");
  });

  test("direct-id branch: unavailable npc returns null", () => {
    const state = makeState({ npc_0: makeNpc({ id: "npc_0", templateId: "guard" }) });
    const config = makeCastConfig([makeTemplate("guard", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "npc_0", config)).toBeNull();
  });

  test("direct-id branch: available npc is returned", () => {
    const state = makeState(
      { npc_0: makeNpc({ id: "npc_0", templateId: "guard" }) },
      { flags: ["open"] },
    );
    const config = makeCastConfig([makeTemplate("guard", flagOpen)]);
    expect(resolveAvailableNpcTarget(state, "npc_0", config)?.id).toBe("npc_0");
  });

  test("overrideActiveNpcId is honored with availability", () => {
    const state = makeState(
      { npc_0: makeNpc({ id: "npc_0" }), npc_1: makeNpc({ id: "npc_1" }) },
      { activeNpcId: "npc_0" },
    );
    const config = makeCastConfig([makeTemplate("tpl", flagOpen)]);
    // npc_1 is the override; template "tpl" requires the "open" flag which is absent -> null.
    expect(resolveAvailableNpcTarget(state, "$active", config, "npc_1")).toBeNull();
    // With the flag present, the override target resolves.
    state.flags = ["open"];
    expect(resolveAvailableNpcTarget(state, "$active", config, "npc_1")?.id).toBe("npc_1");
  });

  test("returns null when cast is undefined", () => {
    expect(resolveAvailableNpcTarget(makeState(undefined), "npc_0")).toBeNull();
  });
});
