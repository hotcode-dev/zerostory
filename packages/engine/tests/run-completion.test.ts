import { describe, expect, test } from "bun:test";
import {
  loadCompendium,
  recordCompletedRun,
  sanitizeCompendiumState,
} from "../src/compendium-store.ts";
import {
  loadRunArchives,
  recordRunArchive,
  sanitizeRunArchiveState,
} from "../src/run-archive-store.ts";
import {
  loadStoredRunState,
  matchesCompletionSignature,
  sanitizeRunCompletionCore,
} from "../src/run-completion.ts";
import type { StateStorage } from "../src/state-store.ts";

// Behavior pins for the run-completion core extraction (zf-hdz-ecb71f5c):
// compendium-store.ts and run-archive-store.ts previously carried near-identical
// copies of the shared validation/normalization, the 5-field completion-signature
// matcher, and the load-or-empty storage wrapper; both now share the
// run-completion.ts versions. These tests pin the merged contract so the two
// stores cannot drift apart again.

class MemoryStorage implements StateStorage {
  readonly data = new Map<string, string>();
  throwOnGet = false;

  getItem(key: string): string | null {
    if (this.throwOnGet) throw new Error("getItem failed");
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
}

const VALID_RAW = {
  seed: 42,
  endedAt: 1000.9,
  endingId: "end_ok",
  archetypeId: "arch_hero",
  topMilestoneIds: ["m1", "m1", "m2", "m3", "m4"],
  finalPhase: 2,
  finalTurn: 4,
  finalFocusTicks: 3,
  startAge: 20,
  finalAge: 68,
};

describe("sanitizeRunCompletionCore", () => {
  test("normalizes a fully valid record: truncates endedAt, dedupes + caps topMilestoneIds at 3", () => {
    expect(sanitizeRunCompletionCore(VALID_RAW)).toEqual({
      seed: 42,
      endedAt: 1000,
      endingId: "end_ok",
      archetypeId: "arch_hero",
      topMilestoneIds: ["m1", "m2", "m3"],
      finalPhase: 2,
      finalTurn: 4,
      finalFocusTicks: 3,
      startAge: 20,
      finalAge: 68,
    });
  });

  test("omits optional fields entirely when absent or invalid (conditional spreads, not undefined values)", () => {
    const minimal = sanitizeRunCompletionCore({
      seed: 7,
      endedAt: 5,
      endingId: "end_min",
      topMilestoneIds: [],
      finalPhase: 1,
      finalTurn: 1,
      finalFocusTicks: 0,
    });
    expect(minimal).not.toBeNull();
    if (!minimal) throw new Error("expected core");
    expect("archetypeId" in minimal).toBe(false);
    expect("startAge" in minimal).toBe(false);
    expect("finalAge" in minimal).toBe(false);

    const invalidOptional = sanitizeRunCompletionCore({
      ...VALID_RAW,
      archetypeId: "",
      startAge: -1,
      finalAge: 1.5,
    });
    // archetypeId "" is invalid -> whole record rejected; ages -1/1.5 are dropped.
    expect(invalidOptional).toBeNull();

    const droppedAges = sanitizeRunCompletionCore({
      ...VALID_RAW,
      startAge: -1,
      finalAge: 1.5,
    });
    expect(droppedAges).not.toBeNull();
    if (!droppedAges) throw new Error("expected core");
    expect("startAge" in droppedAges).toBe(false);
    expect("finalAge" in droppedAges).toBe(false);
  });

  test("rejects non-record input and prototype-poisoned objects", () => {
    expect(sanitizeRunCompletionCore(null)).toBeNull();
    expect(sanitizeRunCompletionCore([])).toBeNull();
    expect(sanitizeRunCompletionCore("seed=42")).toBeNull();
    const poisoned = JSON.parse(
      '{"__proto__":{"polluted":true},"seed":42,"endedAt":1,"endingId":"e","finalPhase":1,"finalTurn":1,"finalFocusTicks":0,"topMilestoneIds":[]}',
    );
    expect(sanitizeRunCompletionCore(poisoned)).toBeNull();
  });

  test("rejects each invalid shared field", () => {
    const cases: Array<[string, unknown]> = [
      ["non-integer seed", { ...VALID_RAW, seed: 1.5 }],
      ["string seed", { ...VALID_RAW, seed: "42" }],
      [
        "missing seed",
        (() => {
          const { seed: _s, ...rest } = VALID_RAW;
          return rest;
        })(),
      ],
      ["negative endedAt", { ...VALID_RAW, endedAt: -1 }],
      ["NaN endedAt", { ...VALID_RAW, endedAt: Number.NaN }],
      ["Infinity endedAt", { ...VALID_RAW, endedAt: Number.POSITIVE_INFINITY }],
      ["non-number endedAt", { ...VALID_RAW, endedAt: "1000" }],
      ["empty endingId", { ...VALID_RAW, endingId: "" }],
      ["unsafe endingId", { ...VALID_RAW, endingId: "__proto__" }],
      ["zero finalPhase", { ...VALID_RAW, finalPhase: 0 }],
      ["negative finalTurn", { ...VALID_RAW, finalTurn: -1 }],
      ["non-integer finalTurn", { ...VALID_RAW, finalTurn: 2.5 }],
      ["negative finalFocusTicks", { ...VALID_RAW, finalFocusTicks: -1 }],
      ["non-integer finalFocusTicks", { ...VALID_RAW, finalFocusTicks: 1.5 }],
    ];
    for (const [name, raw] of cases) {
      expect(sanitizeRunCompletionCore(raw), name).toBeNull();
    }
  });
});

describe("matchesCompletionSignature", () => {
  const SIG = { seed: 1, endingId: "e", finalPhase: 2, finalTurn: 3, finalFocusTicks: 4 };

  test("matches when all five signature fields are equal", () => {
    expect(matchesCompletionSignature(SIG, { ...SIG })).toBe(true);
  });

  test("returns false for an undefined candidate", () => {
    expect(matchesCompletionSignature(undefined, SIG)).toBe(false);
  });

  test("rejects when any single signature field differs", () => {
    const patches = [
      { seed: 2 },
      { endingId: "other" },
      { finalPhase: 9 },
      { finalTurn: 9 },
      { finalFocusTicks: 9 },
    ];
    for (const patch of patches) {
      expect(matchesCompletionSignature(SIG, { ...SIG, ...patch })).toBe(false);
    }
  });

  test("ignores non-signature fields (endedAt, choiceTraceLength, extras)", () => {
    const a = { ...SIG, endedAt: 1, choiceTraceLength: 2 };
    const b = { ...SIG, endedAt: 999, choiceTraceLength: 7, chunkIds: ["c"] };
    expect(matchesCompletionSignature(a, b)).toBe(true);
  });
});

describe("loadStoredRunState", () => {
  const emptyState = { marker: "empty" };
  const sanitize = (raw: unknown): { marker: string; raw: unknown } => ({
    marker: "sanitized",
    raw,
  });

  test("undefined storage yields the empty state", () => {
    expect(loadStoredRunState(undefined, "k", sanitize, () => emptyState)).toEqual(emptyState);
  });

  test("a throwing getItem yields the empty state", () => {
    const storage = new MemoryStorage();
    storage.throwOnGet = true;
    expect(loadStoredRunState(storage, "k", sanitize, () => emptyState)).toEqual(emptyState);
  });

  test("missing or empty payload yields the empty state", () => {
    const storage = new MemoryStorage();
    expect(loadStoredRunState(storage, "missing", sanitize, () => emptyState)).toEqual(emptyState);
    storage.data.set("empty", "");
    expect(loadStoredRunState(storage, "empty", sanitize, () => emptyState)).toEqual(emptyState);
  });

  test("unparseable JSON yields the empty state", () => {
    const storage = new MemoryStorage();
    storage.data.set("bad", "{not json");
    expect(loadStoredRunState(storage, "bad", sanitize, () => emptyState)).toEqual(emptyState);
  });

  test("valid JSON is parsed and passed to the sanitizer", () => {
    const storage = new MemoryStorage();
    storage.data.set("good", '{"seed":1}');
    expect(loadStoredRunState(storage, "good", sanitize, () => emptyState)).toEqual({
      marker: "sanitized",
      raw: { seed: 1 },
    });
  });
});

describe("store integration: shared core + store-specific extras", () => {
  test("compendium requires choiceTraceLength; run archive does not", () => {
    const base = {
      seed: 42,
      endedAt: 1000,
      endingId: "end_ok",
      topMilestoneIds: [],
      finalPhase: 2,
      finalTurn: 4,
      finalFocusTicks: 3,
    };
    // Compendium memorial entries carry choiceTraceLength as a required extra.
    expect(sanitizeCompendiumState({ v: 1, memorialLog: [base] }).memorialLog).toHaveLength(0);
    expect(
      sanitizeCompendiumState({
        v: 1,
        memorialLog: [{ ...base, choiceTraceLength: 5 }],
      }).memorialLog,
    ).toHaveLength(1);
    // Run archives have no choiceTraceLength field at all.
    expect(
      sanitizeRunArchiveState({
        v: 1,
        runs: [{ ...base, chunkIds: [], snapshot: { stats: {}, axes: {}, flags: [] }, slides: [] }],
      }).runs,
    ).toHaveLength(1);
  });

  test("recordCompletedRun dedupes on the shared 5-field signature even when extras differ", () => {
    const storage = new MemoryStorage();
    const summary = {
      seed: 42,
      endedAt: 1000,
      endingId: "end_ok",
      earnedMilestoneIds: [],
      topMilestoneIds: [],
      finalPhase: 2,
      finalTurn: 4,
      finalFocusTicks: 1,
      choiceTraceLength: 7,
    };
    recordCompletedRun(storage, "dedup-pin", summary);
    recordCompletedRun(storage, "dedup-pin", {
      ...summary,
      endedAt: 1005,
      choiceTraceLength: 4,
    });
    expect(loadCompendium(storage, "dedup-pin").memorialLog).toHaveLength(1);
  });

  test("recordRunArchive replaces the head on a signature match but keeps distinct runs", () => {
    const storage = new MemoryStorage();
    const makeRecord = (seed: number, endedAt: number) => ({
      seed,
      endedAt,
      endingId: "end_ok",
      topMilestoneIds: [],
      finalPhase: 2,
      finalTurn: 4,
      finalFocusTicks: 0,
      chunkIds: [],
      snapshot: { stats: {}, axes: {}, flags: [] },
      slides: [],
    });
    recordRunArchive(storage, "archive-pin", makeRecord(1, 1000));
    // Same signature, different endedAt -> head replaced, length stays 1.
    const replaced = recordRunArchive(storage, "archive-pin", makeRecord(1, 2000));
    expect(replaced.runs).toHaveLength(1);
    expect(replaced.runs[0]?.endedAt).toBe(2000);
    // Different seed -> new signature -> prepended.
    const distinct = recordRunArchive(storage, "archive-pin", makeRecord(2, 3000));
    expect(distinct.runs).toHaveLength(2);
    expect(loadRunArchives(storage, "archive-pin").runs).toHaveLength(2);
  });
});
