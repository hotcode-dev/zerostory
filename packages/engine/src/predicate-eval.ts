import type { CmpOp, GameState, Predicate } from "@zerostory/schema";

function compareNumbers(actual: number, op: CmpOp, expected: number): boolean {
  switch (op) {
    case "lt":
      return actual < expected;
    case "lte":
      return actual <= expected;
    case "eq":
      return actual === expected;
    case "gte":
      return actual >= expected;
    case "gt":
      return actual > expected;
  }
}

export function evaluatePredicate(predicate: Predicate, state: GameState): boolean {
  switch (predicate.op) {
    case "cmp": {
      const source = predicate.target === "stat" ? state.stats : state.axes;
      const actual = source[predicate.id];
      if (actual === undefined) {
        return false;
      }
      return compareNumbers(actual, predicate.cmp, predicate.value);
    }
    case "cmp_phase":
      return compareNumbers(state.phase, predicate.cmp, predicate.value);
    case "has_flag":
      return state.flags.includes(predicate.flag);
    case "has_item":
      return state.inventory.includes(predicate.item);
    case "tick_between":
      return state.tick >= predicate.min && state.tick <= predicate.max;
    case "and":
      return predicate.predicates.every((child) => evaluatePredicate(child, state));
    case "or":
      return predicate.predicates.some((child) => evaluatePredicate(child, state));
    case "not":
      return !evaluatePredicate(predicate.predicate, state);
  }
}
