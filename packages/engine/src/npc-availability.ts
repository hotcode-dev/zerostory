import type { CastConfig, GameState, NpcRecord } from "@zerostory/schema";
import { type NpcFilter, findMatchingNpcs, resolveNpcTargetImpl } from "./cast-resolver.ts";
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
  return resolveNpcTargetImpl(state, target, overrideActiveNpcId, (npc) =>
    isNpcAvailable(npc, state, castConfig),
  );
}
