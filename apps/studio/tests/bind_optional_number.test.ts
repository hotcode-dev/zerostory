import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bindOptionalFloat, bindOptionalInt } from "../ui/src/lib/bind-optional-number.ts";

// Minimal stand-in for the browser event the Svelte oninput handlers receive;
// the helpers only read currentTarget.value.
function ev(value: string): Event {
  return { currentTarget: { value } } as unknown as Event;
}

// Collector for what `set` was called with; absence of a call = keep-old.
function collector() {
  const calls: (number | undefined)[] = [];
  return { calls, set: (v: number | undefined) => void calls.push(v) };
}

// Behavior pins for the shared helpers (deduped from five byte-identical
// inline handlers in the recipe editor): any semantic drift must be deliberate.
describe("bindOptionalInt (apps/studio/ui/src/lib/bind-optional-number.ts)", () => {
  it("assigns a finite integer >= 1", () => {
    const c = collector();
    bindOptionalInt(ev("5"), c.set);
    expect(c.calls).toEqual([5]);
  });

  it("trims surrounding whitespace before parsing", () => {
    const c = collector();
    bindOptionalInt(ev("  7  "), c.set);
    expect(c.calls).toEqual([7]);
  });

  it("clears the field (undefined) on empty or whitespace-only input", () => {
    const c = collector();
    bindOptionalInt(ev(""), c.set);
    bindOptionalInt(ev("   "), c.set);
    expect(c.calls).toEqual([undefined, undefined]);
  });

  it("keeps the old value on non-numeric input", () => {
    const c = collector();
    bindOptionalInt(ev("abc"), c.set);
    expect(c.calls).toEqual([]);
  });

  it("keeps the old value below the >= 1 floor (0, negatives)", () => {
    const c = collector();
    bindOptionalInt(ev("0"), c.set);
    bindOptionalInt(ev("-3"), c.set);
    expect(c.calls).toEqual([]);
  });

  it("truncates fractional input via parseInt semantics (5.9 -> 5)", () => {
    const c = collector();
    bindOptionalInt(ev("5.9"), c.set);
    expect(c.calls).toEqual([5]);
  });
});

describe("bindOptionalFloat (apps/studio/ui/src/lib/bind-optional-number.ts)", () => {
  it("assigns finite floats and integers, including negatives (no floor)", () => {
    const c = collector();
    bindOptionalFloat(ev("5.5"), c.set);
    bindOptionalFloat(ev("-2.5"), c.set);
    bindOptionalFloat(ev("3"), c.set);
    expect(c.calls).toEqual([5.5, -2.5, 3]);
  });

  it("trims surrounding whitespace before parsing", () => {
    const c = collector();
    bindOptionalFloat(ev(" 1.5 "), c.set);
    expect(c.calls).toEqual([1.5]);
  });

  it("clears the field (undefined) on empty or whitespace-only input", () => {
    const c = collector();
    bindOptionalFloat(ev(""), c.set);
    bindOptionalFloat(ev("   "), c.set);
    expect(c.calls).toEqual([undefined, undefined]);
  });

  it("keeps the old value on non-numeric input", () => {
    const c = collector();
    bindOptionalFloat(ev("abc"), c.set);
    expect(c.calls).toEqual([]);
  });

  it("keeps the old value on Infinity/NaN literals (not finite)", () => {
    const c = collector();
    bindOptionalFloat(ev("Infinity"), c.set);
    bindOptionalFloat(ev("NaN"), c.set);
    expect(c.calls).toEqual([]);
  });
});

// Dedup guard: the recipe page previously carried five inline copies of these
// handler bodies; the shared module is now the single source.
describe("bindOptional* dedup: single source of truth", () => {
  const shared = readFileSync(
    join(resolve(import.meta.dir, "../ui/src"), "lib", "bind-optional-number.ts"),
    "utf8",
  );
  const recipe = readFileSync(
    join(resolve(import.meta.dir, "../ui/src"), "routes/projects/[slug]/recipe/+page.svelte"),
    "utf8",
  );

  it("defines both helpers exactly once, as exports in the shared module", () => {
    expect((shared.match(/export function bindOptionalInt\(/g) ?? []).length).toBe(1);
    expect((shared.match(/export function bindOptionalFloat\(/g) ?? []).length).toBe(1);
  });

  it("imports the shared helpers in the recipe page and keeps no inline parse copies", () => {
    expect(recipe).toContain(
      'import { bindOptionalFloat, bindOptionalInt } from "$lib/bind-optional-number";',
    );
    // Only the two DNT variants (stat.max, maxItemActionsPerPhase) plus one
    // unrelated inline use (initialAgeOffset) may remain; no deduped handler.
    expect((recipe.match(/Number\.parseInt\(/g) ?? []).length).toBe(1);
    expect((recipe.match(/Number\(raw\)/g) ?? []).length).toBe(2);
  });

  it("binds all five deduped inputs through the helpers (3 int + 2 float)", () => {
    expect((recipe.match(/bindOptionalInt\(e,/g) ?? []).length).toBe(3);
    expect((recipe.match(/bindOptionalFloat\(e,/g) ?? []).length).toBe(2);
    for (const field of [
      "item.maxStack = v;",
      "item.shopLimitPerRun = v;",
      "item.giftAffinityDelta = v;",
      "act.affinityDelta = v;",
      "act.maxUsesPerRun = v;",
    ]) {
      expect(recipe).toContain(field);
    }
  });
});
