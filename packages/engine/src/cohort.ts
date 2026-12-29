import type {
  Ending,
  GameState,
  GlobalChunk,
  IdentityPool,
  ResolvedPersonaView,
  Storylet,
  WorldManifest,
} from "@zerostory/schema";
import { rollNaturalMortality } from "./age.ts";
import { type AutopilotPersonality, chooseAutopilotAction } from "./autopilot.ts";
import { resolvePersonaView, rollPersonaIndices } from "./identity-resolver.ts";
import {
  evaluateArchetype,
  evaluateEnding,
  getFallbackEnding,
  selectNextStorylet,
} from "./matcher.ts";
import { SeededRNG } from "./rng.ts";
import { applyEffects, createInitialState, fnv1a32 } from "./state-store.ts";

export interface ParallelLifeSummary {
  seed: number;
  persona?: ResolvedPersonaView;
  endingId: string;
  endingTitle: string;
  endingCategory: Ending["category"];
  archetypeId?: string;
  archetypeTitle?: string;
  age?: number;
  startAge?: number;
  turn: number;
  phase: number;
  stats: Record<string, number>;
  milestonesCount: number;
  personality: AutopilotPersonality;
}

export interface CohortPercentileSummary {
  sampleSize: number;
  lifespanPercentile?: number;
  survivalRatePct: number;
  statPercentiles: Record<string, number>;
  siblingLives: ParallelLifeSummary[];
}

export function deriveSiblingSeed(baseSeed: number, index: number): number {
  const mixed = fnv1a32(`cohort:${baseSeed | 0}:${index}`);
  return mixed & 0x7fffffff || index + 1;
}

export function simulateDeterministicLife(
  globalChunk: GlobalChunk,
  manifest: WorldManifest,
  allStorylets: ReadonlyArray<Storylet>,
  seed: number,
  personality: AutopilotPersonality,
  options?: {
    identityPool?: IdentityPool | null;
    locale?: string;
    resolveText?: (key: string) => string;
    maxTurns?: number;
  },
): ParallelLifeSummary {
  const locale = options?.locale ?? manifest.defaultLocale;
  const resolveText = options?.resolveText ?? ((key: string) => key);
  const identityPool = options?.identityPool ?? null;
  const personaIndices = identityPool
    ? rollPersonaIndices(seed, identityPool, manifest.defaultLocale)
    : undefined;
  let state: GameState = createInitialState(
    globalChunk,
    manifest,
    seed,
    personaIndices,
    identityPool,
  );
  const maxTurns = options?.maxTurns ?? globalChunk.maxPhase * globalChunk.ticksPerPhase + 16;
  let ending: Ending | null = null;

  for (let step = 0; step < maxTurns; step++) {
    ending = evaluateEnding(state, globalChunk);
    if (ending) break;

    const rng = SeededRNG.fromState(state.rngState);
    const match = selectNextStorylet(state, allStorylets, rng, globalChunk.cast, {
      itemStoryletBoost: globalChunk.itemStoryletBoost,
    });
    state = { ...state, rngState: match.nextRngState };
    if (!match.storylet) {
      ending = getFallbackEnding(globalChunk);
      break;
    }

    const actionId = chooseAutopilotAction(match.storylet, state, globalChunk, personality, step);
    const action =
      match.storylet.actions.find((a) => a.id === actionId) ?? match.storylet.actions[0];
    if (!action) {
      ending = getFallbackEnding(globalChunk);
      break;
    }

    const applied = applyEffects(
      match.activeNpcId ? { ...state, activeNpcId: match.activeNpcId } : state,
      action.effects,
      action.timeCost,
      globalChunk,
      match.storylet.id,
      identityPool,
      manifest.defaultLocale,
    );
    state = applied.nextState;

    const mortalityEndingId = rollNaturalMortality(state, globalChunk, action.timeCost);
    if (mortalityEndingId) {
      const mEnding = globalChunk.endings.find((e) => e.id === mortalityEndingId);
      if (mEnding) {
        ending = mEnding;
        break;
      }
    }
  }

  const finalEnding =
    ending ?? evaluateEnding(state, globalChunk) ?? getFallbackEnding(globalChunk);
  const archetype = evaluateArchetype(state, globalChunk);
  const persona =
    state.persona && identityPool
      ? resolvePersonaView(state.persona, identityPool, locale, manifest.defaultLocale, state.flags)
      : undefined;

  return {
    seed: state.seed,
    ...(persona ? { persona } : {}),
    endingId: finalEnding.id,
    endingTitle: resolveText(finalEnding.titleKey),
    endingCategory: finalEnding.category,
    ...(archetype
      ? { archetypeId: archetype.id, archetypeTitle: resolveText(archetype.titleKey) }
      : {}),
    ...(state.age !== undefined ? { age: state.age } : {}),
    ...(state.startAge !== undefined ? { startAge: state.startAge } : {}),
    turn: state.turn,
    phase: state.phase,
    stats: { ...state.stats },
    milestonesCount: state.milestones.length,
    personality,
  };
}

function computePercentile(value: number, samples: ReadonlyArray<number>): number {
  if (samples.length === 0) return 50;
  let belowOrEqual = 0;
  for (const s of samples) {
    if (s <= value) belowOrEqual++;
  }
  return Math.max(1, Math.min(99, Math.round((belowOrEqual / samples.length) * 100)));
}

export function computeCohortComparison(
  currentState: GameState,
  currentEnding: Ending,
  globalChunk: GlobalChunk,
  manifest: WorldManifest,
  allStorylets: ReadonlyArray<Storylet>,
  options?: {
    sampleSize?: number;
    siblingCount?: number;
    identityPool?: IdentityPool | null;
    locale?: string;
    resolveText?: (key: string) => string;
  },
): CohortPercentileSummary {
  const sampleSize = Math.max(4, Math.min(48, options?.sampleSize ?? 20));
  const siblingCount = Math.max(2, Math.min(8, options?.siblingCount ?? 4));
  const personalities: AutopilotPersonality[] = ["balanced", "cautious", "reckless", "greedy"];

  const summaries: ParallelLifeSummary[] = [];
  for (let i = 0; i < sampleSize; i++) {
    const siblingSeed = deriveSiblingSeed(currentState.seed, i + 1);
    const personality = personalities[i % personalities.length] ?? "balanced";
    summaries.push(
      simulateDeterministicLife(globalChunk, manifest, allStorylets, siblingSeed, personality, {
        identityPool: options?.identityPool,
        locale: options?.locale,
        resolveText: options?.resolveText,
      }),
    );
  }

  const survivedCount =
    summaries.filter((s) => s.endingCategory !== "death").length +
    (currentEnding.category !== "death" ? 1 : 0);
  const survivalRatePct = Math.round((survivedCount / (summaries.length + 1)) * 100);

  const lifespanPercentile =
    currentState.age !== undefined
      ? computePercentile(
          currentState.age,
          summaries.map((s) => s.age ?? 0).filter((a) => a > 0),
        )
      : undefined;

  const statPercentiles: Record<string, number> = {};
  for (const stat of globalChunk.stats) {
    if (stat.displayMode === "hidden" || stat.displayMode === "badge") continue;
    const currentVal = currentState.stats[stat.id];
    if (currentVal === undefined) continue;
    statPercentiles[stat.id] = computePercentile(
      currentVal,
      summaries.map((s) => s.stats[stat.id] ?? stat.initial),
    );
  }

  return {
    sampleSize: summaries.length,
    ...(lifespanPercentile !== undefined ? { lifespanPercentile } : {}),
    survivalRatePct,
    statPercentiles,
    siblingLives: summaries.slice(0, siblingCount),
  };
}
