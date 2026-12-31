import { describe, expect, test } from "bun:test";
import type { AgeConfig } from "@zerostory/schema";
import { deriveDailySeed, deriveNpcCharacterSeed, fnv1a32, rollInitialAge } from "../src/index.ts";
import { fnv1a32 as fnv1a32FromStateStore } from "../src/state-store.ts";

// Regression pins for the FNV-1a-32 dedupe (zf-hdz-7415c625): six byte-identical
// copies were consolidated onto the canonical rng.ts fnv1a32. These values were
// captured from the pre-refactor implementations and must never drift, since
// they feed determinism-critical seed derivation.
describe("fnv1a32 canonical FNV-1a-32 hash", () => {
  test("matches the standard FNV-1a-32 test vectors", () => {
    expect(fnv1a32("")).toBe(0x811c9dc5);
    expect(fnv1a32("a")).toBe(0xe40c292c);
    expect(fnv1a32("foobar")).toBe(0xbf9cf968);
  });

  test("always returns an unsigned 32-bit integer, incl. long and non-ASCII input", () => {
    for (const input of ["f", "fo", "foo", "THAILAND-ไทย-𝕏", "a".repeat(300)]) {
      const h = fnv1a32(input);
      expect(Number.isInteger(h)).toBe(true);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThanOrEqual(0xffffffff);
    }
  });

  test("state-store still re-exports the same canonical binding", () => {
    expect(fnv1a32FromStateStore).toBe(fnv1a32);
  });
});

describe("seed derivations unchanged after hash dedupe (pinned pre-refactor)", () => {
  const ageCfg: AgeConfig = {
    startAgeRange: [22, 28],
    yearsPerTick: 1,
    minAge: 0,
    maxAge: 120,
  };

  test("deriveDailySeed", () => {
    expect(deriveDailySeed("siam-chronos", "2026-12-26")).toBe(1306244054);
    expect(deriveDailySeed("lighthouse-test", "2026-12-26")).toBe(1706718234);
    expect(deriveDailySeed("test-world", "2026-12-26")).toBe(556565320);
  });

  test("deriveNpcCharacterSeed", () => {
    expect(deriveNpcCharacterSeed(42, "npc-1")).toBe(1709998586);
    expect(deriveNpcCharacterSeed(123456789, "npc-morta")).toBe(1485729563);
    expect(deriveNpcCharacterSeed(-7, "x")).toBe(1285811244);
  });

  test("rollInitialAge", () => {
    expect(rollInitialAge(42, ageCfg)).toBe(26);
    expect(rollInitialAge(-1, ageCfg)).toBe(23);
    expect(rollInitialAge(999999999, ageCfg)).toBe(25);
  });
});
