import type { CastConfig, GameState, NpcRecord } from "@zerostory/schema";
import { type NpcFilter, findMatchingNpcs } from "./cast-resolver.ts";
import { evaluatePredicate } from "./predicate-eval.ts";

export function isNpcAvailable(npc: NpcRecord, state: GameState, castConfig?: CastConfig): boolean {
  if (!castConfig) return true;
  const template = castConfig.templates.find((t) => t.id === npc.templateId);
  if (!template?.availableCondition) return true;
  return evaluatePredicate(template.availableCondition, state);
}

export function findAvailableMatchingNpcs(
  state: GameState,
  filter: NpcFilter,
  castConfig?: CastConfig,
): NpcRecord[] {
  return findMatchingNpcs(state, filter).filter((npc) => isNpcAvailable(npc, state, castConfig));
}

export function resolveAvailableNpcTarget(
  state: GameState,
  target: string,
  castConfig?: CastConfig,
  overrideActiveNpcId?: string,
): NpcRecord | null {
  const cast = state.cast;
  if (!cast) return null;

  if (target === "$active" || target === "$self") {
    const activeId = overrideActiveNpcId ?? state.activeNpcId;
    if (!activeId || !Object.hasOwn(cast, activeId)) return null;
    const npc = cast[activeId] ?? null;
    return npc && isNpcAvailable(npc, state, castConfig) ? npc : null;
  }

  if (Object.hasOwn(cast, target)) {
    const npc = cast[target] ?? null;
    return npc && isNpcAvailable(npc, state, castConfig) ? npc : null;
  }

  const matchingByTemplate = Object.values(cast)
    .filter(
      (npc) =>
        npc.status === "alive" &&
        npc.templateId === target &&
        isNpcAvailable(npc, state, castConfig),
    )
    .sort((a, b) => {
      if (a.joinedPhase !== b.joinedPhase) {
        return a.joinedPhase - b.joinedPhase;
      }
      return a.id.localeCompare(b.id);
    });

  return matchingByTemplate[0] ?? null;
}
