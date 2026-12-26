import type { CmpOp, GameState, Predicate } from "@zerostory/schema";
import { findMatchingNpcs, resolveNpcTarget } from "./cast-resolver.ts";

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

export interface PredicateEvalContext {
  selfNpcId?: string;
  phaseOverride?: number;
}

export function evaluatePredicate(
  predicate: Predicate,
  state: GameState,
  ctx?: PredicateEvalContext,
): boolean {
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
      return compareNumbers(ctx?.phaseOverride ?? state.phase, predicate.cmp, predicate.value);
    case "cmp_age": {
      if (state.age === undefined) {
        return false;
      }
      return compareNumbers(state.age, predicate.cmp, predicate.value);
    }
    case "has_flag":
      return state.flags.includes(predicate.flag);
    case "has_item":
      return (state.inventory[predicate.item] ?? 0) >= (predicate.minQty ?? 1);
    case "tick_between":
      return state.tick >= predicate.min && state.tick <= predicate.max;
    case "npc_exists":
      return (
        findMatchingNpcs(state, {
          category: predicate.category,
          templateId: predicate.templateId,
          status: predicate.status,
          minAffinity: predicate.minAffinity,
        }).length > 0
      );
    case "npc_affinity": {
      const npc = resolveNpcTarget(state, predicate.target, ctx?.selfNpcId);
      if (!npc) return false;
      return compareNumbers(npc.affinity, predicate.cmp, predicate.value);
    }
    case "npc_status": {
      const npc = resolveNpcTarget(state, predicate.target, ctx?.selfNpcId);
      if (!npc) return false;
      return npc.status === predicate.status;
    }
    case "and":
      return predicate.predicates.every((child) => evaluatePredicate(child, state, ctx));
    case "or":
      return predicate.predicates.some((child) => evaluatePredicate(child, state, ctx));
    case "not":
      return !evaluatePredicate(predicate.predicate, state, ctx);
  }
}
