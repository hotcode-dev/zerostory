import { describe, expect, test } from "bun:test";
import type {
  ArchivedRunView,
  MemorialEntryView,
  RunArchiveRecord,
  SessionView,
} from "@zerostory/engine";
import { buildArchivedRunCardPayload, buildPreviewCardPayload } from "../src/card-renderer.ts";
import { buildPastRunRows } from "../src/past-runs.ts";

// Past Runs list wiring + reshare payload shaping (AC2). Pure functions, no DOM.
// NOTE: past-runs.ts carries a runtime `findRunArchive` import from
// @zerostory/engine, whose package exports point at ./dist/index.js — run
// `bun run build:packages` first (precommit.sh builds packages before tests).

function makeMemorialEntry(overrides: Partial<MemorialEntryView> = {}): MemorialEntryView {
  return {
    seed: 42,
    endedAt: 1_798_800_000_000,
    endingId: "end-lighthouse",
    endingTitle: "The Light Keeper",
    topMilestones: ["Kept the promise"],
    finalPhase: 3,
    finalTurn: 12,
    finalFocusTicks: 4,
    ...overrides,
  };
}

function makeArchiveRecord(overrides: Partial<RunArchiveRecord> = {}): RunArchiveRecord {
  return {
    seed: 42,
    endedAt: 1_798_800_000_000,
    endingId: "end-lighthouse",
    topMilestoneIds: [],
    finalPhase: 3,
    finalTurn: 12,
    finalFocusTicks: 4,
    chunkIds: [],
    snapshot: { stats: {}, axes: {}, flags: [] },
    slides: [
      { kind: "birth", turn: 0, phase: 1 },
      { kind: "choice", turn: 5, phase: 2 },
    ],
    ...overrides,
  };
}

describe("buildPastRunRows", () => {
  test("lists one row per memorial entry, in memorialLog order", () => {
    const log = [
      makeMemorialEntry({ seed: 42, endingTitle: "The Light Keeper" }),
      makeMemorialEntry({ seed: 7, endingId: "end-island", endingTitle: "Island Dawn" }),
    ];
    const rows = buildPastRunRows(log, []);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.endingTitle).toBe("The Light Keeper");
    expect(rows[1]?.endingTitle).toBe("Island Dawn");
    expect(rows[0]?.seed).toBe(42);
    expect(rows[1]?.seed).toBe(7);
  });

  test("annotates hasArchive/hasSlides from the engine archive matcher", () => {
    const log = [makeMemorialEntry()];
    const rows = buildPastRunRows(log, [makeArchiveRecord()]);
    expect(rows[0]?.hasArchive).toBe(true);
    expect(rows[0]?.hasSlides).toBe(true);
  });

  test("an archived run with zero slides has hasArchive but not hasSlides", () => {
    const log = [makeMemorialEntry()];
    const rows = buildPastRunRows(log, [makeArchiveRecord({ slides: [] })]);
    expect(rows[0]?.hasArchive).toBe(true);
    expect(rows[0]?.hasSlides).toBe(false);
  });

  test("keeps legacy (no-archive) entries listed with hasArchive=false", () => {
    const log = [makeMemorialEntry({ seed: 99 })];
    const rows = buildPastRunRows(log, [makeArchiveRecord()]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.hasArchive).toBe(false);
    expect(rows[0]?.hasSlides).toBe(false);
  });

  test("a sole seed+endingId candidate matches even when finalTurn differs (engine matcher contract)", () => {
    const log = [makeMemorialEntry({ finalTurn: 20 })];
    const rows = buildPastRunRows(log, [makeArchiveRecord({ finalTurn: 12 })]);
    expect(rows[0]?.hasArchive).toBe(true);
  });

  test("with multiple same-seed candidates, the exact phase/turn match wins", () => {
    const log = [makeMemorialEntry({ finalTurn: 20 })];
    const rows = buildPastRunRows(log, [
      makeArchiveRecord({ finalTurn: 12, slides: [] }),
      makeArchiveRecord({ finalTurn: 20, slides: [{ kind: "ending", turn: 20, phase: 3 }] }),
    ]);
    expect(rows[0]?.hasArchive).toBe(true);
    expect(rows[0]?.hasSlides).toBe(true);
  });

  test("carries the row meta fields used by the list chrome", () => {
    const entry = makeMemorialEntry({ finalPhase: 4, finalTurn: 31, endedAt: 1234 });
    const rows = buildPastRunRows([entry], []);
    expect(rows[0]).toMatchObject({
      seed: 42,
      endedAt: 1234,
      finalPhase: 4,
      finalTurn: 31,
      endingTitle: "The Light Keeper",
    });
  });
});

// ── Reshare payload shaping: ArchivedRunView → PreviewCardPayload ──────────
// Parity contract: one card renderer (renderResultCardPng) serves live endings
// and Past Runs, so the archived builder must mirror the live builder's output
// key set field-for-field (including `stamps: []`).

const sharedEnding = {
  id: "end-lighthouse",
  category: "rescue" as const,
  title: "The Light Keeper",
  epilogue: "The light still burns.",
  archetype: { id: "arch-keeper", title: "Wanderer" },
  milestoneIds: [],
  topMilestoneIds: [],
  topMilestones: ["Kept the promise"],
  bgTag: "bg-dawn",
  bgUrl: "/assets/dawn.png",
};

const sharedStats = [
  { id: "courage", label: "Courage", value: 7, min: 0, max: 10, displayMode: "bar" as const },
  { id: "renown", label: "Renown", value: 340, min: 0, displayMode: "value" as const },
  { id: "omen", label: "Omen", value: 1, min: 0, max: 1, displayMode: "badge" as const },
];

function makeLiveView(overrides: Record<string, unknown> = {}): SessionView {
  return {
    locale: "en",
    worldTitle: "Lighthouse",
    phase: 3,
    maxPhase: 5,
    turn: 12,
    state: { seed: 42 },
    stats: sharedStats,
    ending: sharedEnding,
    ...overrides,
  } as unknown as SessionView;
}

function makePastRun(overrides: Record<string, unknown> = {}): ArchivedRunView {
  return {
    worldTitle: "Lighthouse",
    locale: "en",
    seed: 42,
    phase: 3,
    maxPhase: 5,
    turn: 12,
    ending: sharedEnding,
    stats: sharedStats,
    axes: [],
    rawStats: {},
    rawAxes: {},
    flags: [],
    slides: [],
    finalFocusTicks: 4,
    hasArchive: true,
    hasSlides: false,
    hasFullSnapshot: true,
    ...overrides,
  } as unknown as ArchivedRunView;
}

describe("buildArchivedRunCardPayload", () => {
  test("mirrors the live builder's output key set exactly", () => {
    const liveKeys = Object.keys(buildPreviewCardPayload(makeLiveView()) ?? {}).sort();
    const pastKeys = Object.keys(buildArchivedRunCardPayload(makePastRun())).sort();
    expect(pastKeys).toEqual(liveKeys);
  });

  test("emits stamps: [] like the live builder", () => {
    const payload = buildArchivedRunCardPayload(makePastRun());
    expect(payload.stamps).toEqual([]);
    expect(Object.keys(payload)).toContain("stamps");
  });

  test("filters stats to bar|value display modes (badge excluded)", () => {
    const payload = buildArchivedRunCardPayload(makePastRun());
    expect(payload.stats.map((s) => s.id)).toEqual(["courage", "renown"]);
  });

  test("maps run identity and localized chrome (EN)", () => {
    const payload = buildArchivedRunCardPayload(makePastRun());
    expect(payload.seed).toBe(42);
    expect(payload.seedPrefix).toBe("#");
    expect(payload.endingId).toBe("end-lighthouse");
    expect(payload.endingCategory).toBe("rescue");
    expect(payload.endingCategoryLabel).toBe("Rescue");
    expect(payload.endingTitle).toBe("The Light Keeper");
    expect(payload.archetypeTitle).toBe("Wanderer");
    expect(payload.topMilestones).toEqual(["Kept the promise"]);
    expect(payload.worldTitle).toBe("Lighthouse");
    expect(payload.bgTag).toBe("bg-dawn");
    expect(payload.bgUrl).toBe("/assets/dawn.png");
    expect(payload.bgPixelated).toBe(false);
    expect(payload.phaseLabel).toContain("Phase 3/5");
    expect(payload.phaseLabel).toContain("Turn 12");
    expect(payload.milestonesHeading).toBe("Key Milestones");
    expect(payload.locale).toBe("en");
  });

  test("localizes for TH through the shared i18n tables", () => {
    const payload = buildArchivedRunCardPayload(makePastRun({ locale: "th" }));
    expect(payload.endingCategoryLabel).toBe("รอดพ้น");
    expect(payload.phaseLabel).toBe("บท 3/5 • ตา 12");
    expect(payload.milestonesHeading).toBe("เหตุการณ์สำคัญ");
    expect(payload.seedPrefix).toBe("#");
  });

  test("carries daily badge fields only when dailyDate is set", () => {
    const plain = buildArchivedRunCardPayload(makePastRun());
    expect(plain.dailyDate).toBeUndefined();
    expect(Object.keys(plain)).not.toContain("dailyDate");

    const daily = buildArchivedRunCardPayload(makePastRun({ dailyDate: "2027-01-02" }));
    expect(daily.dailyDate).toBe("2027-01-02");
    expect(daily.dailyBadgeLabel).toBe("Daily");
  });

  test("carries age only when set", () => {
    const plain = buildArchivedRunCardPayload(makePastRun());
    expect(Object.keys(plain)).not.toContain("age");
    const aged = buildArchivedRunCardPayload(makePastRun({ age: 64 }));
    expect(aged.age).toBe(64);
  });
});
