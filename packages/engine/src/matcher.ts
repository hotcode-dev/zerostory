import type {
  Action,
  ArchetypeRule,
  CastConfig,
  Effect,
  Ending,
  GameState,
  GlobalChunk,
  MilestoneDefinition,
  NpcRecord,
  Predicate,
  Storylet,
  StoryletTargetNpc,
} from "@zerostory/schema";
import { findAvailableMatchingNpcs } from "./npc-availability.ts";
import { evaluatePredicate } from "./predicate-eval.ts";
import { SeededRNG } from "./rng.ts";

export interface StoryletSelectionOptions {
  itemStoryletBoost?: number;
}

export interface MatchStoryletResult {
  storylet: Storylet | null;
  activeNpcId?: string;
  nextRngState: number;
}

export function evaluateEnding(state: GameState, globalChunk: GlobalChunk): Ending | null {
  const sorted = [...globalChunk.endings].sort((a, b) => a.priority - b.priority);
  for (const ending of sorted) {
    if (
      (state.mortalityEndingId !== undefined && ending.id === state.mortalityEndingId) ||
      evaluatePredicate(ending.trigger, state)
    ) {
      return ending;
    }
  }
  return null;
}

export function getFallbackEnding(globalChunk: GlobalChunk): Ending {
  const found = globalChunk.endings.find((e) => e.id === globalChunk.fallbackEndingId);
  if (found) {
    return found;
  }
  const first = globalChunk.endings[0];
  if (!first) {
    throw new Error("GlobalChunk must contain at least one ending");
  }
  return first;
}

export function evaluateArchetype(
  state: GameState,
  globalChunk: GlobalChunk,
): ArchetypeRule | null {
  const sorted = [...globalChunk.archetypes].sort((a, b) => a.priority - b.priority);
  for (const rule of sorted) {
    if (rule.condition === undefined || evaluatePredicate(rule.condition, state)) {
      return rule;
    }
  }
  return null;
}

export function selectTopMilestones(
  milestoneIds: ReadonlyArray<string>,
  limit = 3,
  catalog?: ReadonlyArray<MilestoneDefinition> | ReadonlyMap<string, MilestoneDefinition>,
): string[] {
  if (limit <= 0 || milestoneIds.length === 0) return [];

  const catalogMap = new Map<string, MilestoneDefinition>();
  if (catalog) {
    if (catalog instanceof Map) {
      for (const [id, def] of catalog.entries()) catalogMap.set(id, def);
    } else if (Array.isArray(catalog)) {
      for (const def of catalog) catalogMap.set(def.id, def);
    }
  }

  // Deduplicate in chronological earned order
  const earned: Array<{ id: string; index: number; priority: number; era: string }> = [];
  const seen = new Set<string>();
  for (const id of milestoneIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const def = catalogMap.get(id);
    earned.push({
      id,
      index: earned.length,
      priority: def?.priority ?? 0,
      era: def?.era ?? "_default",
    });
  }

  // Group by era and pick lowest priority (tie-break: earliest earned) per era
  const bucketWinners = new Map<string, (typeof earned)[number]>();
  for (const item of earned) {
    const existing = bucketWinners.get(item.era);
    if (
      !existing ||
      item.priority < existing.priority ||
      (item.priority === existing.priority && item.index < existing.index)
    ) {
      bucketWinners.set(item.era, item);
    }
  }

  // Sort bucket winners by lowest priority, then earliest earned
  const orderedWinners = [...bucketWinners.values()].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.index - b.index;
  });

  const selected = new Map<string, (typeof earned)[number]>();
  for (const winner of orderedWinners.slice(0, limit)) {
    selected.set(winner.id, winner);
  }

  // Backfill remaining slots from unselected earned milestones: lowest priority, then most recent
  if (selected.size < limit) {
    const remaining = earned
      .filter((item) => !selected.has(item.id))
      .sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority;
        return b.index - a.index;
      });
    for (const item of remaining) {
      if (selected.size >= limit) break;
      selected.set(item.id, item);
    }
  }

  // Return in chronological earned order
  return [...selected.values()].sort((a, b) => a.index - b.index).map((item) => item.id);
}

export function hasEligibleAction(storylet: Storylet, state: GameState): boolean {
  return storylet.actions.some(
    (action) => action.condition === undefined || evaluatePredicate(action.condition, state),
  );
}

function pickCandidateNpc(
  candidates: ReadonlyArray<NpcRecord>,
  targetNpc: StoryletTargetNpc,
  rng: SeededRNG,
): NpcRecord | undefined {
  if (candidates.length === 0) return undefined;
  const pick = targetNpc.pick ?? "random";
  if (pick === "highest_affinity") {
    return [...candidates].sort((a, b) => {
      if (b.affinity !== a.affinity) return b.affinity - a.affinity;
      return a.id.localeCompare(b.id);
    })[0];
  }
  if (pick === "lowest_affinity") {
    return [...candidates].sort((a, b) => {
      if (a.affinity !== b.affinity) return a.affinity - b.affinity;
      return a.id.localeCompare(b.id);
    })[0];
  }
  return candidates[rng.nextInt(candidates.length)];
}

function collectEligibleStorylets(
  state: GameState,
  storylets: ReadonlyArray<Storylet>,
  castConfig?: CastConfig,
): { eligible: Storylet[]; eligibleNpcsByStorylet: Map<string, NpcRecord[]> } {
  const eligible: Storylet[] = [];
  const eligibleNpcsByStorylet = new Map<string, NpcRecord[]>();

  for (const storylet of storylets) {
    const lastVisited = state.visitedStorylets[storylet.id];
    if (!storylet.repeatable && lastVisited !== undefined) {
      continue;
    }
    if (storylet.condition !== undefined && !evaluatePredicate(storylet.condition, state)) {
      continue;
    }
    if (storylet.targetNpc) {
      const candidates = findAvailableMatchingNpcs(state, storylet.targetNpc, castConfig).filter(
        (npc) => hasEligibleAction(storylet, { ...state, activeNpcId: npc.id }),
      );
      if (candidates.length === 0) {
        continue;
      }
      eligibleNpcsByStorylet.set(storylet.id, candidates);
    } else if (!hasEligibleAction(storylet, state)) {
      continue;
    }
    eligible.push(storylet);
  }
  return { eligible, eligibleNpcsByStorylet };
}

function splitReadyPool(state: GameState, eligible: ReadonlyArray<Storylet>): Storylet[] {
  const ready: Storylet[] = [];
  const onCooldown: Array<{ storylet: Storylet; lastVisited: number }> = [];

  for (const storylet of eligible) {
    const lastVisited = state.visitedStorylets[storylet.id];
    if (lastVisited === undefined || state.turn - lastVisited >= storylet.cooldownTurns) {
      ready.push(storylet);
    } else {
      onCooldown.push({ storylet, lastVisited });
    }
  }

  if (ready.length > 0) {
    return ready;
  }
  let minTurn = Number.POSITIVE_INFINITY;
  for (const item of onCooldown) {
    if (item.lastVisited < minTurn) {
      minTurn = item.lastVisited;
    }
  }
  return onCooldown.filter((item) => item.lastVisited === minTurn).map((item) => item.storylet);
}

function pickFromBeatCheckpoints(
  beatCheckpoints: ReadonlyArray<Storylet>,
  rng: SeededRNG,
): Storylet | null {
  let minPriority = Number.POSITIVE_INFINITY;
  for (const s of beatCheckpoints) {
    if (s.priority < minPriority) {
      minPriority = s.priority;
    }
  }
  const topBeats = beatCheckpoints.filter((s) => s.priority === minPriority);
  if (topBeats.length === 1) {
    return topBeats[0] ?? null;
  }
  return topBeats[rng.nextInt(topBeats.length)] ?? null;
}

export function selectBeatCheckpointOnly(
  state: GameState,
  storylets: ReadonlyArray<Storylet>,
  rng: SeededRNG = SeededRNG.fromState(state.rngState),
  castConfig?: CastConfig,
): MatchStoryletResult {
  const beatsOnly = storylets.filter((s) => s.isBeatCheckpoint);
  const { eligible, eligibleNpcsByStorylet } = collectEligibleStorylets(
    state,
    beatsOnly,
    castConfig,
  );
  if (eligible.length === 0) {
    return { storylet: null, activeNpcId: undefined, nextRngState: rng.getState() };
  }
  const pool = splitReadyPool(state, eligible);
  const picked = pickFromBeatCheckpoints(pool, rng);
  if (!picked) {
    return { storylet: null, activeNpcId: undefined, nextRngState: rng.getState() };
  }
  let activeNpcId: string | undefined;
  if (picked.targetNpc) {
    const candidates = eligibleNpcsByStorylet.get(picked.id) ?? [];
    activeNpcId = pickCandidateNpc(candidates, picked.targetNpc, rng)?.id;
  }
  return { storylet: picked, activeNpcId, nextRngState: rng.getState() };
}

function predicateMatchesPositiveHeldItem(predicate: Predicate, state: GameState): boolean {
  switch (predicate.op) {
    case "has_item":
      return (state.inventory[predicate.item] ?? 0) >= (predicate.minQty ?? 1);
    case "and":
      return predicate.predicates.some((p) => predicateMatchesPositiveHeldItem(p, state));
    case "or":
      return predicate.predicates.some(
        (p) => evaluatePredicate(p, state) && predicateMatchesPositiveHeldItem(p, state),
      );
    case "not":
      return false;
    default:
      return false;
  }
}

function effectsContainRemoveItem(effects: ReadonlyArray<Effect>): boolean {
  return effects.some((eff) => eff.op === "remove_item");
}

function actionHasPositiveHeldItem(action: Action, state: GameState): boolean {
  if (!action.condition) return false;
  if (!evaluatePredicate(action.condition, state)) return false;
  return predicateMatchesPositiveHeldItem(action.condition, state);
}

export function computeEffectiveStoryletWeight(
  storylet: Storylet,
  state: GameState,
  options?: StoryletSelectionOptions,
  eligibleNpcs?: ReadonlyArray<NpcRecord>,
): number {
  let effective = storylet.weight;

  const itemBoost = options?.itemStoryletBoost ?? 1;
  if (itemBoost > 1) {
    const evalStates: GameState[] =
      eligibleNpcs && eligibleNpcs.length > 0
        ? eligibleNpcs.map((npc) => ({ ...state, activeNpcId: npc.id }))
        : [state];

    const gateItemMatch =
      storylet.condition !== undefined &&
      evalStates.some(
        (s) =>
          evaluatePredicate(storylet.condition as Predicate, s) &&
          predicateMatchesPositiveHeldItem(storylet.condition as Predicate, s),
      );

    let actionItemMatch = false;
    let consumesItem = false;

    for (const s of evalStates) {
      for (const action of storylet.actions) {
        if (actionHasPositiveHeldItem(action, s)) {
          actionItemMatch = true;
          if (effectsContainRemoveItem(action.effects)) {
            consumesItem = true;
          }
        } else if (
          gateItemMatch &&
          (action.condition === undefined || evaluatePredicate(action.condition, s)) &&
          effectsContainRemoveItem(action.effects)
        ) {
          consumesItem = true;
        }
      }
    }

    if (gateItemMatch || actionItemMatch) {
      const hasVisited = state.visitedStorylets[storylet.id] !== undefined;
      if (!hasVisited || !storylet.repeatable || consumesItem) {
        effective *= itemBoost;
      }
    }
  }

  if (storylet.weightModifiers && storylet.weightModifiers.length > 0) {
    const evalState =
      eligibleNpcs && eligibleNpcs.length > 0 && eligibleNpcs[0]
        ? { ...state, activeNpcId: eligibleNpcs[0].id }
        : state;
    for (const mod of storylet.weightModifiers) {
      if (evaluatePredicate(mod.condition, evalState)) {
        effective *= mod.multiplier;
      }
    }
  }

  return effective > 0 && Number.isFinite(effective) ? effective : storylet.weight;
}

export function selectNonBeatStorylet(
  state: GameState,
  storylets: ReadonlyArray<Storylet>,
  rng: SeededRNG = SeededRNG.fromState(state.rngState),
  castConfig?: CastConfig,
  options?: StoryletSelectionOptions,
): MatchStoryletResult {
  const nonBeats = storylets.filter((s) => !s.isBeatCheckpoint);
  const { eligible, eligibleNpcsByStorylet } = collectEligibleStorylets(
    state,
    nonBeats,
    castConfig,
  );
  if (eligible.length === 0) {
    return { storylet: null, activeNpcId: undefined, nextRngState: rng.getState() };
  }
  const pool = splitReadyPool(state, eligible);
  const picked = rng.pickWeighted(
    pool.map((item) => ({
      item,
      weight: computeEffectiveStoryletWeight(
        item,
        state,
        options,
        eligibleNpcsByStorylet.get(item.id),
      ),
    })),
  );
  if (!picked) {
    return { storylet: null, activeNpcId: undefined, nextRngState: rng.getState() };
  }
  let activeNpcId: string | undefined;
  if (picked.targetNpc) {
    const candidates = eligibleNpcsByStorylet.get(picked.id) ?? [];
    activeNpcId = pickCandidateNpc(candidates, picked.targetNpc, rng)?.id;
  }
  return { storylet: picked, activeNpcId, nextRngState: rng.getState() };
}

export function selectNextStorylet(
  state: GameState,
  storylets: ReadonlyArray<Storylet>,
  rng: SeededRNG = SeededRNG.fromState(state.rngState),
  castConfig?: CastConfig,
  options?: StoryletSelectionOptions,
): MatchStoryletResult {
  const { eligible, eligibleNpcsByStorylet } = collectEligibleStorylets(
    state,
    storylets,
    castConfig,
  );

  if (eligible.length === 0) {
    return { storylet: null, activeNpcId: undefined, nextRngState: rng.getState() };
  }

  const pool = splitReadyPool(state, eligible);
  const beatCheckpoints = pool.filter((s) => s.isBeatCheckpoint);
  const picked =
    beatCheckpoints.length > 0
      ? pickFromBeatCheckpoints(beatCheckpoints, rng)
      : rng.pickWeighted(
          pool.map((item) => ({
            item,
            weight: computeEffectiveStoryletWeight(
              item,
              state,
              options,
              eligibleNpcsByStorylet.get(item.id),
            ),
          })),
        );

  if (!picked) {
    return { storylet: null, activeNpcId: undefined, nextRngState: rng.getState() };
  }

  let activeNpcId: string | undefined;
  if (picked.targetNpc) {
    const candidates = eligibleNpcsByStorylet.get(picked.id) ?? [];
    activeNpcId = pickCandidateNpc(candidates, picked.targetNpc, rng)?.id;
  }

  return { storylet: picked, activeNpcId, nextRngState: rng.getState() };
}
