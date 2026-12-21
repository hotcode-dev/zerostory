import type { ArchetypeRule, Ending, GameState, GlobalChunk, Storylet } from "@zerostory/schema";
import { evaluatePredicate } from "./predicate-eval.ts";
import { SeededRNG } from "./rng.ts";

export interface MatchStoryletResult {
  storylet: Storylet | null;
  nextRngState: number;
}

export function evaluateEnding(state: GameState, globalChunk: GlobalChunk): Ending | null {
  const sorted = [...globalChunk.endings].sort((a, b) => a.priority - b.priority);
  for (const ending of sorted) {
    if (evaluatePredicate(ending.trigger, state)) {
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

export function selectTopMilestones(milestones: ReadonlyArray<string>, limit = 3): string[] {
  const unique: string[] = [];
  for (let i = milestones.length - 1; i >= 0 && unique.length < limit; i--) {
    const key = milestones[i];
    if (key !== undefined && !unique.includes(key)) {
      unique.push(key);
    }
  }
  return unique.reverse();
}

export function hasEligibleAction(storylet: Storylet, state: GameState): boolean {
  return storylet.actions.some(
    (action) => action.condition === undefined || evaluatePredicate(action.condition, state),
  );
}

export function selectNextStorylet(
  state: GameState,
  storylets: ReadonlyArray<Storylet>,
  rng: SeededRNG = SeededRNG.fromState(state.rngState),
): MatchStoryletResult {
  const eligible: Storylet[] = [];

  for (const storylet of storylets) {
    const lastVisited = state.visitedStorylets[storylet.id];
    if (!storylet.repeatable && lastVisited !== undefined) {
      continue;
    }
    if (storylet.condition !== undefined && !evaluatePredicate(storylet.condition, state)) {
      continue;
    }
    if (!hasEligibleAction(storylet, state)) {
      continue;
    }
    eligible.push(storylet);
  }

  if (eligible.length === 0) {
    return { storylet: null, nextRngState: rng.getState() };
  }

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

  let pool: Storylet[];
  if (ready.length > 0) {
    pool = ready;
  } else {
    // Fallback to least-recently-visited eligible storylet(s)
    let minTurn = Number.POSITIVE_INFINITY;
    for (const item of onCooldown) {
      if (item.lastVisited < minTurn) {
        minTurn = item.lastVisited;
      }
    }
    pool = onCooldown.filter((item) => item.lastVisited === minTurn).map((item) => item.storylet);
  }

  const beatCheckpoints = pool.filter((s) => s.isBeatCheckpoint);
  if (beatCheckpoints.length > 0) {
    let minPriority = Number.POSITIVE_INFINITY;
    for (const s of beatCheckpoints) {
      if (s.priority < minPriority) {
        minPriority = s.priority;
      }
    }
    const topBeats = beatCheckpoints.filter((s) => s.priority === minPriority);
    if (topBeats.length === 1) {
      return { storylet: topBeats[0] ?? null, nextRngState: rng.getState() };
    }
    const idx = rng.nextInt(topBeats.length);
    return { storylet: topBeats[idx] ?? null, nextRngState: rng.getState() };
  }

  const picked = rng.pickWeighted(pool.map((item) => ({ item, weight: item.weight })));
  return { storylet: picked, nextRngState: rng.getState() };
}
