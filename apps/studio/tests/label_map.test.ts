import { describe, expect, it } from "bun:test";
import { toLabelMap } from "../ui/src/lib/label-map.ts";

// Behavior pins for the shared id -> label map builder: the storylets page
// collapsed four identical $derived.by blocks (stats/axes/items/milestones)
// into one-liners over this helper. Mapping semantics — last-write-wins on
// duplicate ids, a fresh record per call, no input mutation — must not drift.
describe("toLabelMap (apps/studio/ui/src/lib/label-map.ts)", () => {
  it("maps id -> label preserving entry order", () => {
    const out = toLabelMap([
      { id: "z", label: "Zeta" },
      { id: "a", label: "Alpha" },
    ]);
    expect(out).toEqual({ z: "Zeta", a: "Alpha" });
    expect(Object.keys(out)).toEqual(["z", "a"]);
  });

  it("returns an empty record for an empty array (the ?? [] fallback shape)", () => {
    expect(toLabelMap([])).toEqual({});
  });

  it("accepts payload entries carrying extra fields (stats min/max, items kind)", () => {
    // Mirrors the real StoryletsResponse stats/items element shapes.
    const stats: Array<{ id: string; label: string; min: number; max?: number }> = [
      { id: "s1", label: "Stat One", min: 0, max: 10 },
      { id: "s2", label: "Stat Two", min: 1 },
    ];
    const items: Array<{ id: string; label: string; kind: string }> = [
      { id: "i1", label: "Item One", kind: "weapon" },
    ];
    expect(toLabelMap(stats)).toEqual({ s1: "Stat One", s2: "Stat Two" });
    expect(toLabelMap(items)).toEqual({ i1: "Item One" });
  });

  it("last entry wins for duplicate ids, matching the original loop assignment", () => {
    expect(
      toLabelMap([
        { id: "dup", label: "first" },
        { id: "dup", label: "second" },
      ]),
    ).toEqual({ dup: "second" });
  });

  it("returns a fresh record per call and never mutates the input array", () => {
    const input = [{ id: "a", label: "A" }];
    const first = toLabelMap(input);
    const second = toLabelMap(input);
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
    expect(input).toEqual([{ id: "a", label: "A" }]);
  });
});
