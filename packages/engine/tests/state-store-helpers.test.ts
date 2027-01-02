import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { GlobalChunk, WorldManifest } from "@zerostory/schema";
import { createInitialState, isValidGameState, projectTurnDelta } from "../src/index.ts";

const FIXTURE_DIR = resolve(import.meta.dir, "fixtures/mini-island");

describe("projectTurnDelta numeric accumulation (add_item/remove_item/npc_delta)", () => {
  test("accumulates diffs, skips zero-diff and non-numeric entries, and deletes keys that return to zero", () => {
    const delta = projectTurnDelta([
      { op: "add_item", target: "gem", before: 0, after: 2 },
      { op: "remove_item", target: "gem", before: 2, after: 1 },
      { op: "add_item", target: "herb", before: 0, after: 1 },
      { op: "remove_item", target: "herb", before: 1, after: 0 },
      { op: "add_item", target: "dust", before: 3, after: 3 },
      { op: "remove_item", target: "missing" },
      { op: "npc_delta", target: "npc_1", before: 0, after: -1 },
      { op: "npc_delta", target: "npc_1", before: -1, after: 0 },
      { op: "npc_delta", target: "npc_2", before: 5, after: 5 },
      { op: "npc_delta", target: "npc_3", before: true, after: false },
    ]);

    // gem: +2 then -1 => 1; herb: +1 then -1 => net 0 => key deleted, not zeroed
    expect(delta.inventoryDeltas).toEqual({ gem: 1 });
    expect(Object.hasOwn(delta.inventoryDeltas, "herb")).toBe(false);
    // dust: zero diff skipped; missing: no before/after skipped
    expect(Object.hasOwn(delta.inventoryDeltas, "dust")).toBe(false);
    expect(Object.hasOwn(delta.inventoryDeltas, "missing")).toBe(false);

    // npc_1: -1 then +1 => net 0 => deleted; npc_2 zero diff; npc_3 non-numeric
    expect(delta.castDeltas).toEqual({});
    expect(Object.hasOwn(delta.castDeltas, "npc_1")).toBe(false);
    expect(Object.hasOwn(delta.castDeltas, "npc_2")).toBe(false);
    expect(Object.hasOwn(delta.castDeltas, "npc_3")).toBe(false);
  });

  test("negative accumulation persists when the net stays non-zero", () => {
    const delta = projectTurnDelta([
      { op: "remove_item", target: "rope", before: 3, after: 1 },
      { op: "npc_delta", target: "npc_9", before: 10, after: 4 },
    ]);
    expect(delta.inventoryDeltas).toEqual({ rope: -2 });
    expect(delta.castDeltas).toEqual({ npc_9: -6 });
  });
});

describe("isValidGameState optional-string guards", () => {
  const globalChunk = JSON.parse(
    readFileSync(join(FIXTURE_DIR, "chunks/global.json"), "utf8"),
  ) as GlobalChunk;
  const manifest = JSON.parse(
    readFileSync(join(FIXTURE_DIR, "manifest.json"), "utf8"),
  ) as WorldManifest;
  const valid = createInitialState(globalChunk, manifest, 7);

  test("accepts the initial state and undefined optional ids", () => {
    expect(isValidGameState(valid)).toBe(true);
    expect(isValidGameState({ ...valid, currentStoryletId: undefined })).toBe(true);
    expect(isValidGameState({ ...valid, activeNpcId: undefined })).toBe(true);
    expect(isValidGameState({ ...valid, activeFocusId: undefined })).toBe(true);
  });

  test("accepts non-empty strings for all three optional ids", () => {
    expect(isValidGameState({ ...valid, currentStoryletId: "s1" })).toBe(true);
    expect(isValidGameState({ ...valid, activeNpcId: "npc_1" })).toBe(true);
    expect(isValidGameState({ ...valid, activeFocusId: "focus_main" })).toBe(true);
  });

  test("rejects empty strings and non-strings for all three optional ids", () => {
    expect(isValidGameState({ ...valid, currentStoryletId: "" })).toBe(false);
    expect(isValidGameState({ ...valid, currentStoryletId: 42 })).toBe(false);
    expect(isValidGameState({ ...valid, activeNpcId: "" })).toBe(false);
    expect(isValidGameState({ ...valid, activeNpcId: true })).toBe(false);
    expect(isValidGameState({ ...valid, activeFocusId: "" })).toBe(false);
    expect(isValidGameState({ ...valid, activeFocusId: 0 })).toBe(false);
  });
});
