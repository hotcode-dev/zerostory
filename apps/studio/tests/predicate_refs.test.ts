import { describe, expect, it } from "bun:test";
import type { Predicate } from "@zerostory/schema";
import { addPredicateRefsTo } from "../server/routes.ts";

// Behavior pins for the shared predicate -> ref-set accumulator used by
// buildStoryletsPayload (storylet-level and action-level conditions both
// collapsed identical 6-line blocks into one call). The mapping must match
// collectPredicateRefs exactly: flags/items/stats/axes land in their own
// sets, nested and/or/not predicates flatten, and NPC refs stay out of the
// four sets.
function makeTargets() {
  return {
    flags: new Set<string>(),
    items: new Set<string>(),
    stats: new Set<string>(),
    axes: new Set<string>(),
  };
}

describe("addPredicateRefsTo (apps/studio/server/routes.ts)", () => {
  it("maps each leaf predicate kind into its own set", () => {
    const targets = makeTargets();
    addPredicateRefsTo({ op: "has_flag", flag: "visited_tavern" }, targets);
    addPredicateRefsTo({ op: "has_item", item: "rusty_key" }, targets);
    addPredicateRefsTo({ op: "cmp", target: "stat", id: "courage", cmp: "gte", value: 3 }, targets);
    addPredicateRefsTo({ op: "cmp", target: "axis", id: "trust", cmp: "lt", value: 5 }, targets);

    expect([...targets.flags]).toEqual(["visited_tavern"]);
    expect([...targets.items]).toEqual(["rusty_key"]);
    expect([...targets.stats]).toEqual(["courage"]);
    expect([...targets.axes]).toEqual(["trust"]);
  });

  it("flattens nested and/or/not predicates via collectPredicateRefs", () => {
    const condition: Predicate = {
      op: "and",
      predicates: [
        { op: "has_flag", flag: "dawn" },
        {
          op: "or",
          predicates: [
            { op: "cmp", target: "stat", id: "energy", cmp: "gt", value: 1 },
            { op: "not", predicate: { op: "has_item", item: "lantern" } },
          ],
        },
        { op: "has_flag", flag: "dusk" },
      ],
    };
    const targets = makeTargets();
    addPredicateRefsTo(condition, targets);

    expect([...targets.flags]).toEqual(["dawn", "dusk"]);
    expect([...targets.items]).toEqual(["lantern"]);
    expect([...targets.stats]).toEqual(["energy"]);
    expect(targets.axes.size).toBe(0);
  });

  it("accumulates across repeated calls with Set dedup (storylet + N action conditions)", () => {
    const targets = makeTargets();
    // Simulates buildStoryletsPayload: storylet condition then each action's
    // condition all feeding the same four sets.
    addPredicateRefsTo({ op: "has_flag", flag: "shared" }, targets);
    addPredicateRefsTo({ op: "has_flag", flag: "shared" }, targets);
    addPredicateRefsTo({ op: "cmp", target: "stat", id: "courage", cmp: "gte", value: 3 }, targets);
    addPredicateRefsTo({ op: "has_item", item: "coin" }, targets);

    expect(targets.flags.size).toBe(1);
    expect(targets.stats.size).toBe(1);
    expect(targets.items.size).toBe(1);
  });

  it("keeps NPC refs out of the four accumulator sets", () => {
    const targets = makeTargets();
    addPredicateRefsTo(
      {
        op: "and",
        predicates: [
          { op: "npc_exists", templateId: "barkeep" },
          { op: "npc_affinity", target: "barkeep", cmp: "gte", value: 10 },
          { op: "npc_status", target: "barkeep", status: "alive" },
        ],
      },
      targets,
    );

    expect(targets.flags.size).toBe(0);
    expect(targets.items.size).toBe(0);
    expect(targets.stats.size).toBe(0);
    expect(targets.axes.size).toBe(0);
  });

  it("does not mutate the input predicate", () => {
    const condition: Predicate = { op: "has_flag", flag: "stable" };
    const snapshot = JSON.stringify(condition);
    addPredicateRefsTo(condition, makeTargets());
    expect(JSON.stringify(condition)).toBe(snapshot);
  });
});
