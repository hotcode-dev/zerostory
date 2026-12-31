import { describe, expect, it } from "bun:test";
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
