import type {
  AtomicEffect,
  CastConfig,
  Ending,
  GameState,
  GlobalChunk,
  ItemDefinition,
  NpcRecord,
  OffStoryletCommand,
  Storylet,
} from "@zerostory/schema";
import { matchesNpcFilter } from "./cast-resolver.ts";
import { reconcileActiveFocus } from "./focus-reducer.ts";
import { evaluateEnding, getFallbackEnding, hasEligibleAction } from "./matcher.ts";
import { isNpcAvailable } from "./npc-availability.ts";
import { evaluatePredicate } from "./predicate-eval.ts";
import { type TurnDelta, applyOffStoryletMutation, getItemMaxStack } from "./state-store.ts";

export const DEFAULT_MAX_ITEM_ACTIONS_PER_PHASE = 4;

export type OffStoryletRejectReason =
  | "game_over"
  | "no_active_storylet"
  | "no_cast_config"
  | "no_items_config"
  | "unknown_npc"
  | "npc_not_alive"
  | "npc_unavailable"
  | "unknown_action"
  | "action_category_mismatch"
  | "action_condition_failed"
  | "social_budget_exhausted"
  | "item_budget_exhausted"
  | "action_on_cooldown"
  | "run_limit_reached"
  | "unknown_item"
  | "wrong_item_kind"
  | "item_not_owned"
  | "use_condition_failed"
  | "item_not_in_shop"
  | "shop_condition_failed"
  | "insufficient_currency"
  | "max_stack_reached"
  | "softlock_guard";

export type OffStoryletResult =
  | {
      ok: true;
      nextState: GameState;
      outcomeTextKey?: string;
      turnDelta: TurnDelta;
      traceToken: string;
      triggeredEnding?: Ending;
    }
  | {
      ok: false;
      reason: OffStoryletRejectReason;
    };

export function getPhaseBudgets(
  state: GameState,
  globalChunk: GlobalChunk,
): { remainingSocial: number; remainingItem: number } {
  const counts =
    state.phaseActionCounts && state.phaseActionCounts.phase === state.phase
      ? state.phaseActionCounts
      : { phase: state.phase, socialUsed: 0, itemUsed: 0 };
  const maxSocial = globalChunk.cast?.maxSocialActionsPerPhase ?? 0;
  const maxItem = globalChunk.maxItemActionsPerPhase ?? DEFAULT_MAX_ITEM_ACTIONS_PER_PHASE;
  return {
    remainingSocial: Math.max(0, maxSocial - counts.socialUsed),
    remainingItem: Math.max(0, maxItem - counts.itemUsed),
  };
}

function validateCastTarget(
  state: GameState,
  globalChunk: GlobalChunk,
  npcId: string,
  budgets: { remainingSocial: number; remainingItem: number },
):
  | { ok: false; reason: OffStoryletRejectReason }
  | { ok: true; npc: NpcRecord; castConfig: CastConfig } {
  const castConfig = globalChunk.cast;
  if (!castConfig) {
    return { ok: false, reason: "no_cast_config" };
  }
  if (budgets.remainingSocial <= 0) {
    return { ok: false, reason: "social_budget_exhausted" };
  }
  const npc = state.cast?.[npcId];
  if (!npc) {
    return { ok: false, reason: "unknown_npc" };
  }
  if (npc.status !== "alive") {
    return { ok: false, reason: "npc_not_alive" };
  }
  if (!isNpcAvailable(npc, state, castConfig)) {
    return { ok: false, reason: "npc_unavailable" };
  }
  return { ok: true, npc, castConfig };
}

/**
 * Shared item-command preamble: items-config guard + item lookup + unknown-item guard.
 * The item-budget check is intentionally NOT folded in here — it applies only to
 * use_item/buy_item (gift_item consumes the social budget instead), so it stays at
 * those call sites.
 */
function resolveCommandItem(
  globalChunk: GlobalChunk,
  command: Extract<OffStoryletCommand, { itemId: string }>,
): { ok: false; reason: OffStoryletRejectReason } | { ok: true; item: ItemDefinition } {
  const items = globalChunk.items;
  if (!items) {
    return { ok: false, reason: "no_items_config" };
  }
  const item = items.find((i) => i.id === command.itemId);
  if (!item) {
    return { ok: false, reason: "unknown_item" };
  }
  return { ok: true, item };
}

export function dispatchOffStoryletCommand(
  state: GameState,
  command: OffStoryletCommand,
  globalChunk: GlobalChunk,
  currentStorylet: Storylet | null,
): OffStoryletResult {
  if (!currentStorylet && !globalChunk.focusLoop) {
    return { ok: false, reason: "no_active_storylet" };
  }
  if (evaluateEnding(state, globalChunk) !== null || state.phase > globalChunk.maxPhase) {
    return { ok: false, reason: "game_over" };
  }

  const budgets = getPhaseBudgets(state, globalChunk);

  let atomicEffects: AtomicEffect[] = [];
  let inventoryChanges: Array<{ itemId: string; delta: number }> | undefined;
  let overrideActiveNpcId: string | undefined;
  let phaseActionDelta: { social?: number; item?: number } | undefined;
  let runActionKey: string | undefined;
  let npcCooldown: { npcId: string; actionId: string } | undefined;
  let outcomeTextKey: string | undefined;
  let traceToken = "";

  switch (command.kind) {
    case "cast_action": {
      const validated = validateCastTarget(state, globalChunk, command.npcId, budgets);
      if (!validated.ok) {
        return { ok: false, reason: validated.reason };
      }
      const { npc, castConfig } = validated;
      const action = castConfig.actions.find((a) => a.id === command.actionId);
      if (!action) {
        return { ok: false, reason: "unknown_action" };
      }
      if (!action.categories.includes(npc.category)) {
        return { ok: false, reason: "action_category_mismatch" };
      }
      if (
        action.condition &&
        !evaluatePredicate(action.condition, { ...state, activeNpcId: npc.id })
      ) {
        return { ok: false, reason: "action_condition_failed" };
      }
      const lastUsedPhase = npc.actionCooldowns?.[action.id];
      if (lastUsedPhase !== undefined && state.phase - lastUsedPhase < action.cooldownPhases) {
        return { ok: false, reason: "action_on_cooldown" };
      }
      const runKey = `cast:${action.id}`;
      const runUses = state.runActionCounts?.[runKey] ?? 0;
      if (action.maxUsesPerRun !== undefined && runUses >= action.maxUsesPerRun) {
        return { ok: false, reason: "run_limit_reached" };
      }

      atomicEffects = [
        ...(action.affinityDelta !== undefined && action.affinityDelta !== 0
          ? [
              {
                op: "npc_delta" as const,
                target: "$active",
                affinityDelta: action.affinityDelta,
              },
            ]
          : []),
        ...action.effects,
      ];
      overrideActiveNpcId = npc.id;
      phaseActionDelta = { social: 1 };
      if (action.maxUsesPerRun !== undefined) {
        runActionKey = runKey;
      }
      npcCooldown = { npcId: npc.id, actionId: action.id };
      outcomeTextKey = action.outcomeTextKey;
      traceToken = `cast:${npc.id}:${action.id}`;
      break;
    }

    case "use_item": {
      const resolved = resolveCommandItem(globalChunk, command);
      if (!resolved.ok) {
        return { ok: false, reason: resolved.reason };
      }
      if (budgets.remainingItem <= 0) {
        return { ok: false, reason: "item_budget_exhausted" };
      }
      const item = resolved.item;
      if (item.kind !== "consumable") {
        return { ok: false, reason: "wrong_item_kind" };
      }
      if ((state.inventory[item.id] ?? 0) < 1) {
        return { ok: false, reason: "item_not_owned" };
      }
      if (item.useCondition && !evaluatePredicate(item.useCondition, state)) {
        return { ok: false, reason: "use_condition_failed" };
      }

      atomicEffects = [...(item.useEffects ?? [])];
      inventoryChanges = [{ itemId: item.id, delta: -1 }];
      phaseActionDelta = { item: 1 };
      traceToken = `item:use:${item.id}`;
      break;
    }

    case "gift_item": {
      // Preserve the original check order (cast config before items config) so compound
      // failures keep reporting the same reason as before the validateCastTarget extraction.
      if (!globalChunk.cast) {
        return { ok: false, reason: "no_cast_config" };
      }
      const resolved = resolveCommandItem(globalChunk, command);
      if (!resolved.ok) {
        return { ok: false, reason: resolved.reason };
      }
      const validated = validateCastTarget(state, globalChunk, command.npcId, budgets);
      if (!validated.ok) {
        return { ok: false, reason: validated.reason };
      }
      const { npc } = validated;
      const item = resolved.item;
      if (item.kind !== "gift") {
        return { ok: false, reason: "wrong_item_kind" };
      }
      if ((state.inventory[item.id] ?? 0) < 1) {
        return { ok: false, reason: "item_not_owned" };
      }

      const giftAffinityDelta = item.giftAffinityDelta ?? 10;
      atomicEffects = [
        ...(giftAffinityDelta !== 0
          ? [{ op: "npc_delta" as const, target: "$active", affinityDelta: giftAffinityDelta }]
          : []),
        ...(item.giftEffects ?? []),
      ];
      inventoryChanges = [{ itemId: item.id, delta: -1 }];
      overrideActiveNpcId = npc.id;
      phaseActionDelta = { social: 1 };
      traceToken = `item:gift:${npc.id}:${item.id}`;
      break;
    }

    case "buy_item": {
      const resolved = resolveCommandItem(globalChunk, command);
      if (!resolved.ok) {
        return { ok: false, reason: resolved.reason };
      }
      if (budgets.remainingItem <= 0) {
        return { ok: false, reason: "item_budget_exhausted" };
      }
      const item = resolved.item;
      if (!item.price) {
        return { ok: false, reason: "item_not_in_shop" };
      }
      const runKey = `shop:${item.id}`;
      const boughtCount = state.runActionCounts?.[runKey] ?? 0;
      if (item.shopLimitPerRun !== undefined && boughtCount >= item.shopLimitPerRun) {
        return { ok: false, reason: "run_limit_reached" };
      }
      if (item.shopCondition && !evaluatePredicate(item.shopCondition, state)) {
        return { ok: false, reason: "shop_condition_failed" };
      }
      const ownedQty = state.inventory[item.id] ?? 0;
      if (ownedQty >= getItemMaxStack(item)) {
        return { ok: false, reason: "max_stack_reached" };
      }
      const currentCurrency = state.stats[item.price.stat] ?? 0;
      if (currentCurrency < item.price.amount) {
        return { ok: false, reason: "insufficient_currency" };
      }

      atomicEffects = [{ op: "stat_delta", stat: item.price.stat, delta: -item.price.amount }];
      inventoryChanges = [{ itemId: item.id, delta: 1 }];
      phaseActionDelta = { item: 1 };
      if (item.shopLimitPerRun !== undefined) {
        runActionKey = runKey;
      }
      traceToken = `shop:buy:${item.id}`;
      break;
    }
  }

  const { nextState, turnDelta } = applyOffStoryletMutation(
    state,
    {
      atomicEffects,
      inventoryChanges,
      overrideActiveNpcId,
      phaseActionDelta,
      runActionKey,
      npcCooldown,
    },
    globalChunk,
  );

  const reconciledFocus = reconcileActiveFocus(nextState, globalChunk);
  const finalState: GameState =
    reconciledFocus !== undefined ? { ...nextState, activeFocusId: reconciledFocus } : nextState;

  let triggeredEnding = evaluateEnding(finalState, globalChunk);
  if (!triggeredEnding && finalState.phase > globalChunk.maxPhase) {
    triggeredEnding = getFallbackEnding(globalChunk);
  }
  if (triggeredEnding) {
    return {
      ok: true,
      nextState: finalState,
      outcomeTextKey,
      turnDelta,
      traceToken,
      triggeredEnding,
    };
  }

  // Pre-commit safety guard: keep currentStorylet valid and playable when a storylet is active
  if (currentStorylet) {
    if (
      currentStorylet.condition !== undefined &&
      !evaluatePredicate(currentStorylet.condition, finalState)
    ) {
      return { ok: false, reason: "softlock_guard" };
    }
    if (currentStorylet.targetNpc) {
      const boundNpc = finalState.activeNpcId
        ? finalState.cast?.[finalState.activeNpcId]
        : undefined;
      if (
        !boundNpc ||
        !matchesNpcFilter(boundNpc, currentStorylet.targetNpc) ||
        !isNpcAvailable(boundNpc, finalState, globalChunk.cast)
      ) {
        return { ok: false, reason: "softlock_guard" };
      }
    }
    if (!hasEligibleAction(currentStorylet, finalState)) {
      return { ok: false, reason: "softlock_guard" };
    }
  }

  return {
    ok: true,
    nextState: finalState,
    outcomeTextKey,
    turnDelta,
    traceToken,
  };
}
