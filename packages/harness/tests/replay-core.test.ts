import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import type { WorldBundleData } from "../src/index.ts";
import { loadWorldBundleFromDir, replayChoiceTrace, replayRun } from "../src/index.ts";

const MINI_ISLAND_DIR = resolve(import.meta.dir, "../../engine/tests/fixtures/mini-island");

function loadMiniIslandBundle(): WorldBundleData {
  return loadWorldBundleFromDir(MINI_ISLAND_DIR);
}

// Focus-loop variant of mini-island (same shape as harness.test.ts's helper):
// exercises the shared resolveFocusTick core in all three entry points.
function makeFocusBundle(): WorldBundleData {
  const b = loadMiniIslandBundle();
  b.globalChunk.focusLoop = {
    defaultFocusId: "forage",
    bgTag: "beach_day",
    defaultInterruptChance: 0.45,
    minTicksBetweenInterrupts: 1,
    maxTicksWithoutInterrupt: 3,
    maxJournalEntries: 30,
    modes: [
      {
        id: "forage",
        labelKey: "focus.forage.label",
        timeCost: 2,
        effects: [{ op: "stat_delta", stat: "hydration", delta: -2 }],
        logTextKeys: ["focus.forage.log.0"],
      },
      {
        id: "rest",
        labelKey: "focus.rest.label",
        timeCost: 2,
        effects: [{ op: "stat_delta", stat: "health", delta: 3 }],
        logTextKeys: ["focus.rest.log.0"],
      },
    ],
  };
  return b;
}

describe("extracted run-step cores (resolveFocusTick / applyStoryletActionCore)", () => {
  test("replayRun scripted branch keeps throw semantics on a rejected focus tick", () => {
    // No focusLoop => advanceFocusTick returns !ok(no_focus_loop) => throw at the call site.
    const bundle = loadMiniIslandBundle();
    expect(() => replayRun(bundle, { seed: 42, choices: ["focus:forage"] })).toThrow(
      /Invalid or unavailable focus tick "focus:forage" \(no_focus_loop\) at phase \d+\./,
    );
  });

  test("replayChoiceTrace keeps break semantics on a rejected focus tick (no throw)", () => {
    // No focusLoop => !ok(no_focus_loop) => break before any turn is recorded.
    const plain = replayChoiceTrace(loadMiniIslandBundle(), {
      seed: 42,
      strategy: "random",
      choiceTrace: ["focus:forage"],
    });
    expect(plain.turns).toEqual([]);
    expect(plain.ending).toBe(null);

    // FocusLoop world but the initial beat storylet is still bound =>
    // !ok(storylet_active) => break.
    const blocked = replayChoiceTrace(makeFocusBundle(), {
      seed: 42,
      strategy: "random",
      choiceTrace: ["focus:forage"],
    });
    expect(blocked.turns).toEqual([]);
    expect(blocked.ending).toBe(null);

    // After the storylet turn clears the active storylet, an unknown mode =>
    // !ok(unknown_focus) => break after exactly one recorded turn.
    const afterStory = replayChoiceTrace(makeFocusBundle(), {
      seed: 42,
      strategy: "random",
      choiceTrace: ["story:s1_shore:a1_search_wreck", "focus:nonexistent_mode"],
    });
    expect(afterStory.turns).toHaveLength(1);
    expect(afterStory.turns[0]?.kind).toBe("storylet");
  });

  test("replayChoiceTrace agrees with replayRun end-to-end on a focusLoop world", () => {
    const bundle = makeFocusBundle();
    const trace = replayRun(bundle, { seed: 42, strategy: "explorer" });
    const traceTurns = trace.turns ?? [];
    expect(traceTurns.length).toBeGreaterThan(0);

    const replayed = replayChoiceTrace(bundle, trace);

    // Same terminal outcome and final stats/axes as the bot run.
    expect(replayed.ending?.id ?? null).toBe(trace.endingId ?? null);
    expect(replayed.ending?.id).toBe("end_signal_rescue");
    const last = traceTurns[traceTurns.length - 1];
    expect(last).toBeDefined();
    if (last) {
      expect(replayed.finalState.stats).toEqual(last.statsAfter);
      expect(replayed.finalState.axes).toEqual(last.axesAfter);
    }

    // Turn-kind sequences match 1:1 (same cores, same loop-control outcomes).
    // String() normalizes ReplayTurn's optional kind against ReplayedTurn's required one.
    expect(replayed.turns.map((t) => String(t.kind))).toEqual(
      traceTurns.map((t) => String(t.kind)),
    );

    // resolveFocusTick interrupt path: every interrupted focus tick on the
    // ReplayTurn side carries the bound storyletId (interrupted => storyletId).
    const interrupted = traceTurns.filter((t) => t.kind === "focus_tick" && t.interrupted === true);
    expect(interrupted.length).toBeGreaterThan(0);
    for (const t of interrupted) {
      expect(t.storyletId).toBeDefined();
    }

    // ReplayedTurn focus shape preserved: logKey + interrupted on every focus tick.
    const focusTurns = replayed.turns.filter((t) => t.kind === "focus_tick");
    expect(focusTurns.length).toBeGreaterThan(0);
    for (const t of focusTurns) {
      if (t.kind !== "focus_tick") continue;
      expect(typeof t.logKey).toBe("string");
      expect(typeof t.interrupted).toBe("boolean");
    }

    // applyStoryletActionCore reconcile branch (focusLoop world): storylet
    // turns keep a valid reconciled activeFocusId in stateAfter.
    const modeIds = new Set(["forage", "rest"]);
    for (const t of replayed.turns) {
      if (t.kind !== "storylet") continue;
      expect(modeIds.has(t.stateAfter.activeFocusId ?? "")).toBe(true);
    }
  });
});
