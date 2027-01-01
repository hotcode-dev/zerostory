import { describe, expect, test } from "bun:test";
import { UNSAFE_KEYS, isSafeNonEmptyString, sanitizeIdList } from "../src/json-guards.ts";

// Behavior pins for the sanitizeIdList/isSafeNonEmptyString consolidation
// (zf-hdz-ece91c60): compendium-store.ts and run-archive-store.ts previously
// carried near-identical private copies; both now share the json-guards versions.
// These tests pin the merged contract: dedupe + cap + skip empty/UNSAFE_KEYS.

describe("sanitizeIdList", () => {
  test("returns [] for non-array input", () => {
    expect(sanitizeIdList(undefined, 5)).toEqual([]);
    expect(sanitizeIdList("not-an-array", 5)).toEqual([]);
    expect(sanitizeIdList({ 0: "x" }, 5)).toEqual([]);
    expect(sanitizeIdList(42, 5)).toEqual([]);
  });

  test("dedupes while preserving first-seen order", () => {
    expect(sanitizeIdList(["b", "a", "b", "c", "a", "b"], 10)).toEqual(["b", "a", "c"]);
  });

  test("caps output at the limit, keeping the earliest entries", () => {
    expect(sanitizeIdList(["a", "b", "c", "d", "e"], 3)).toEqual(["a", "b", "c"]);
    expect(sanitizeIdList(["a", "b"], 1)).toEqual(["a"]);
    // Cap is checked after the push, so cap 0 still emits the first accepted entry
    // (pre-existing semantics in both local copies; no call site passes 0).
    expect(sanitizeIdList(["a", "b"], 0)).toEqual(["a"]);
  });

  test("skips empty strings, non-strings, and UNSAFE_KEYS entries", () => {
    const raw = [
      "ok",
      "",
      1,
      0,
      null,
      undefined,
      {},
      [],
      "__proto__",
      "constructor",
      "prototype",
      "also_ok",
    ];
    expect(sanitizeIdList(raw, 10)).toEqual(["ok", "also_ok"]);
  });

  test("cap counts only accepted entries (skipped items do not consume slots)", () => {
    // "" and "__proto__" are skipped without consuming cap slots
    expect(sanitizeIdList(["", "__proto__", "a", "b", "c"], 2)).toEqual(["a", "b"]);
  });
});

describe("isSafeNonEmptyString", () => {
  test("accepts non-empty strings outside UNSAFE_KEYS", () => {
    expect(isSafeNonEmptyString("abc")).toBe(true);
    expect(isSafeNonEmptyString("a")).toBe(true);
  });

  test("rejects empty strings, non-strings, and UNSAFE_KEYS", () => {
    expect(isSafeNonEmptyString("")).toBe(false);
    expect(isSafeNonEmptyString(undefined)).toBe(false);
    expect(isSafeNonEmptyString(null)).toBe(false);
    expect(isSafeNonEmptyString(1)).toBe(false);
    expect(isSafeNonEmptyString(0)).toBe(false);
    expect(isSafeNonEmptyString(true)).toBe(false);
    expect(isSafeNonEmptyString({})).toBe(false);
    expect(isSafeNonEmptyString([])).toBe(false);
    for (const key of UNSAFE_KEYS) {
      expect(isSafeNonEmptyString(key)).toBe(false);
    }
  });
});
