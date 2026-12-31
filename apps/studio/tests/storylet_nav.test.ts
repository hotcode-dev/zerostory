import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type PendingSwitchTarget,
  resolvePendingSwitchHistory,
} from "../ui/src/lib/storylet-nav.ts";

const UI_SRC = resolve(import.meta.dir, "../ui/src");
const STORYLETS_PAGE = join(UI_SRC, "routes/projects/[slug]/storylets/+page.svelte");

function target(overrides: Partial<PendingSwitchTarget> = {}): PendingSwitchTarget {
  return { id: "dest", recordHistory: false, popHistory: false, ...overrides };
}

// Behavior pins for the Back-navigation history rule: a pending switch armed
// by a Back navigation (popHistory) must consume the stale top entry when it
// commits, so the next Back moves further back instead of re-selecting the
// current storylet. Forward/list selects (popHistory=false) never pop.
describe("resolvePendingSwitchHistory (apps/studio/ui/src/lib/storylet-nav.ts)", () => {
  it("pops the stale top when the pending switch came from Back", () => {
    // Repro: navHistory top is the destination ("a") after arming a dirty Back.
    expect(resolvePendingSwitchHistory(["x", "a"], target({ popHistory: true }))).toEqual(["x"]);
  });

  it("empties the history when Back was armed with a single entry", () => {
    expect(resolvePendingSwitchHistory(["a"], target({ popHistory: true }))).toEqual([]);
  });

  it("is a safe no-op on an empty history", () => {
    expect(resolvePendingSwitchHistory([], target({ popHistory: true }))).toEqual([]);
  });

  it("leaves history untouched for forward/list-armed pending switches", () => {
    const history = ["x", "a"];
    expect(resolvePendingSwitchHistory(history, target())).toEqual(["x", "a"]);
  });

  it("does not mutate the input array (Svelte $state purity)", () => {
    const history = ["x", "a"];
    resolvePendingSwitchHistory(history, target({ popHistory: true }));
    expect(history).toEqual(["x", "a"]);
  });

  it("returns a new array on pop so $state assignment notifies reactivity", () => {
    const history = ["x", "a"];
    const next = resolvePendingSwitchHistory(history, target({ popHistory: true }));
    expect(next).not.toBe(history);
  });

  it("repro walkthrough: dirty Back resolve, then Back again goes further back", () => {
    // Navigate A -> B via a recordHistory select: commitSelectStorylet pushed "a".
    let navHistory: string[] = [];
    navHistory = [...navHistory.slice(-19), "a"];
    // Edit B (isDirty), click "Back to A": dirty branch arms the pending target.
    const armed = target({ id: "a", popHistory: true });
    // Resolve via Discard & Switch (or Save & Switch after a successful save).
    navHistory = resolvePendingSwitchHistory(navHistory, armed);
    // The stale top ("a", now the current storylet) is gone; the Back button
    // is hidden when empty and points at "x" when a deeper entry exists.
    expect(navHistory).toEqual([]);
    navHistory = ["x", "a"];
    navHistory = resolvePendingSwitchHistory(navHistory, armed);
    expect(navHistory[navHistory.length - 1]).toBe("x");
  });
});

// Wiring guards: the storylets page must arm popHistory only on the Back path,
// resolve through the shared helper on both commit paths, and leave history
// untouched on cancel (the "Stay" button).
describe("storylets +page.svelte Back-navigation wiring", () => {
  const src = readFileSync(STORYLETS_PAGE, "utf8");

  it("imports the shared resolver from $lib/storylet-nav", () => {
    expect((src.match(/from "\$lib\/storylet-nav"/g) ?? []).length).toBe(1);
    expect(src).toContain("resolvePendingSwitchHistory");
    expect(src).toContain("PendingSwitchTarget");
  });

  it("types pendingSwitchTarget with the shared PendingSwitchTarget shape", () => {
    expect(src).toContain("let pendingSwitchTarget = $state<PendingSwitchTarget | null>(null);");
  });

  it("arms popHistory only in the dirty Back branch of goBackHistory", () => {
    expect(
      (
        src.match(
          /pendingSwitchTarget = \{ id: prev, recordHistory: false, popHistory: true \};/g,
        ) ?? []
      ).length,
    ).toBe(1);
  });

  it("arms popHistory=false in the dirty branch of selectStorylet", () => {
    expect(
      (src.match(/pendingSwitchTarget = \{ id, recordHistory, popHistory: false \};/g) ?? [])
        .length,
    ).toBe(1);
  });

  it("resolves history through the helper in both commit paths", () => {
    expect(
      (src.match(/navHistory = resolvePendingSwitchHistory\(navHistory, target\);/g) ?? []).length,
    ).toBe(2);
    // saveAndSwitch pops only after a successful save (inside if (ok)).
    expect(src).toContain(
      "if (ok) {\n    navHistory = resolvePendingSwitchHistory(navHistory, target);\n    commitSelectStorylet(target.id, target.recordHistory);",
    );
  });

  it("keeps the clean Back path pop intact", () => {
    expect(src).toContain(
      "navHistory = navHistory.slice(0, -1);\n  commitSelectStorylet(prev, false);",
    );
  });

  it("leaves history untouched on cancel (Stay button)", () => {
    expect(src).toContain("onclick={() => (pendingSwitchTarget = null)}");
    // The cancel handler must not reference navHistory.
    const cancelHandler = src.match(/onclick=\{\(\) => \(pendingSwitchTarget = null\)\}/);
    expect(cancelHandler).not.toBeNull();
    expect(cancelHandler?.[0]).not.toContain("navHistory");
  });
});
