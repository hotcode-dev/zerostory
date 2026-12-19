import {
  SeededRNG,
  applyEffects,
  createInitialState,
  evaluateEnding,
  evaluatePredicate,
  getFallbackEnding,
  rollPersonaIndices,
  selectNextStorylet,
} from "@zerostory/engine";
import type {
  Action,
  BridgeBrief,
  Ending,
  GameState,
  HarnessDiagnostic,
  PersonaIndices,
  Predicate,
  ReplayTrace,
  Storylet,
} from "@zerostory/schema";
import {
  type ProducerConsumerMap,
  type WorldBundleData,
  collectPredicateRefs,
} from "./static-validator.ts";

export type BotStrategy = "greedy" | "reckless" | "cautious" | "explorer" | "random";

export const BOT_STRATEGIES: readonly BotStrategy[] = [
  "greedy",
  "reckless",
  "cautious",
  "explorer",
  "random",
];

export interface MonteCarloOptions {
  runsPerStrategy?: number;
  maxTurns?: number;
  baseSeed?: number;
  winRateBand?: { min: number; max: number };
  maxEndingShare?: number;
  minStoryletsPerChunk?: number;
  producerConsumerMap?: ProducerConsumerMap;
}

export interface EndingCoverage {
  endingId: string;
  category: "rescue" | "secret" | "death";
  secret: boolean;
  hits: number;
  share: number;
  sampleTrace?: ReplayTrace;
}

export interface MonteCarloReport {
  totalRuns: number;
  runsPerStrategy: number;
  winCount: number;
  winRate: number;
  softLockCount: number;
  avgTurns: number;
  maxEndingShare: number;
  endingCoverage: Record<string, EndingCoverage>;
  storyletVisits: Record<string, number>;
  chunkVisits: Record<string, number>;
  repetitionRate: number;
  unreachableNonSecretEndings: string[];
  overRepresentedEndings: string[];
  bridgeBriefs: BridgeBrief[];
  diagnostics: HarnessDiagnostic[];
  sampleTraces: ReplayTrace[];
}

function scorePositiveStatDelta(action: Action): number {
  let sum = 0;
  for (const effect of action.effects) {
    if (effect.op === "stat_delta" && effect.delta > 0) {
      sum += effect.delta;
    }
  }
  return sum;
}

function scoreNegativeStatMagnitude(action: Action): number {
  let mag = 0;
  for (const effect of action.effects) {
    if (effect.op === "stat_delta" && effect.delta < 0) {
      mag += Math.abs(effect.delta);
    }
  }
  return mag;
}

function scoreExplorerNovelty(action: Action, state: GameState): number {
  let score = 0;
  for (const effect of action.effects) {
    if (effect.op === "set_flag" && !state.flags.includes(effect.flag)) {
      score += 10;
    } else if (effect.op === "add_item" && !state.inventory.includes(effect.item)) {
      score += 10;
    } else if (effect.op === "add_milestone" && !state.milestones.includes(effect.milestoneKey)) {
      score += 4;
    }
  }
  return score;
}

function pickActionForStrategy(
  strategy: BotStrategy,
  actions: ReadonlyArray<Action>,
  state: GameState,
  rng: SeededRNG,
): Action {
  if (actions.length === 1 || strategy === "random") {
    const idx = rng.nextInt(actions.length);
    return actions[idx] as Action;
  }

  let bestScore = Number.NEGATIVE_INFINITY;
  let tied: Action[] = [];

  for (const action of actions) {
    let score = 0;
    switch (strategy) {
      case "greedy":
        score = scorePositiveStatDelta(action);
        break;
      case "reckless":
        score = scoreNegativeStatMagnitude(action);
        break;
      case "cautious":
        score = -scoreNegativeStatMagnitude(action);
        break;
      case "explorer":
        score = scoreExplorerNovelty(action, state);
        break;
    }
    if (score > bestScore) {
      bestScore = score;
      tied = [action];
    } else if (score === bestScore) {
      tied.push(action);
    }
  }

  const pickIdx = rng.nextInt(tied.length);
  return tied[pickIdx] as Action;
}

function extractFirstMissingCondition(
  predicate: Predicate,
  producerMap?: ProducerConsumerMap,
): { missingFlag?: string; missingItem?: string } {
  const refs = collectPredicateRefs(predicate);
  for (const flag of refs.flags) {
    if (!producerMap || (producerMap.flags[flag]?.producers.length ?? 0) === 0) {
      return { missingFlag: flag };
    }
  }
  for (const item of refs.items) {
    if (!producerMap || (producerMap.items[item]?.producers.length ?? 0) === 0) {
      return { missingItem: item };
    }
  }
  if (refs.flags[0]) return { missingFlag: refs.flags[0] };
  if (refs.items[0]) return { missingItem: refs.items[0] };
  return {};
}

export interface ReplayedTurn {
  turn: number;
  phase: number;
  tick: number;
  storylet: Storylet;
  action: Action;
  stateBefore: GameState;
  stateAfter: GameState;
}

export interface ReplayedTraceResult {
  initialState: GameState;
  finalState: GameState;
  turns: ReplayedTurn[];
  ending: Ending | null;
  personaIndices?: PersonaIndices;
}

export function replayChoiceTrace(
  bundle: WorldBundleData,
  trace: ReplayTrace,
): ReplayedTraceResult {
  const { manifest, globalChunk, chunks, identityPool } = bundle;
  const initialState = createInitialState(globalChunk, manifest, trace.seed);
  const personaIndices = identityPool ? rollPersonaIndices(trace.seed, identityPool) : undefined;

  const storyletById = new Map<string, Storylet>();
  for (const s of globalChunk.globalStorylets) storyletById.set(s.id, s);
  for (const ch of Object.values(chunks)) {
    for (const s of ch.storylets) storyletById.set(s.id, s);
  }

  let state = initialState;
  const turns: ReplayedTurn[] = [];
  let ending = evaluateEnding(state, globalChunk);

  for (const step of trace.choiceTrace) {
    if (ending) break;
    const sep = step.indexOf(":");
    if (sep <= 0) break;
    const storyletId = step.slice(0, sep);
    const actionId = step.slice(sep + 1);
    const storylet = storyletById.get(storyletId);
    const action = storylet?.actions.find((a) => a.id === actionId);
    if (!storylet || !action) break;

    const stateBefore = state;
    const { nextState } = applyEffects(
      stateBefore,
      action.effects,
      action.timeCost,
      globalChunk,
      storylet.id,
    );
    turns.push({
      turn: stateBefore.turn,
      phase: stateBefore.phase,
      tick: stateBefore.tick,
      storylet,
      action,
      stateBefore,
      stateAfter: nextState,
    });
    state = nextState;
    ending = evaluateEnding(state, globalChunk);
  }

  return {
    initialState,
    finalState: state,
    turns,
    ending,
    personaIndices,
  };
}

export function runMonteCarlo(
  bundle: WorldBundleData,
  options: MonteCarloOptions = {},
): MonteCarloReport {
  const runsPerStrategy = options.runsPerStrategy ?? 200;
  const maxTurns = options.maxTurns ?? 100;
  const baseSeed = options.baseSeed ?? 1000;
  const winRateBand = options.winRateBand ?? { min: 0.35, max: 0.6 };
  const maxEndingShareCap = options.maxEndingShare ?? 0.3;
  const minStoryletsPerChunk = options.minStoryletsPerChunk ?? 5;

  const { manifest, globalChunk, chunks } = bundle;

  const endingCoverage: Record<string, EndingCoverage> = {};
  for (const ending of globalChunk.endings) {
    endingCoverage[ending.id] = {
      endingId: ending.id,
      category: ending.category,
      secret: Boolean(ending.secret),
      hits: 0,
      share: 0,
    };
  }

  const storyletVisits: Record<string, number> = {};
  for (const s of globalChunk.globalStorylets) storyletVisits[s.id] = 0;
  for (const chunk of Object.values(chunks)) {
    for (const s of chunk.storylets) storyletVisits[s.id] = 0;
  }

  let totalRuns = 0;
  let winCount = 0;
  let softLockCount = 0;
  let phase1DeathTerminations = 0;
  let totalTurns = 0;
  let totalSteps = 0;
  let repeatedSteps = 0;
  const diagnostics: HarnessDiagnostic[] = [];
  const sampleTraces: ReplayTrace[] = [];

  for (let sIdx = 0; sIdx < BOT_STRATEGIES.length; sIdx++) {
    const strategy = BOT_STRATEGIES[sIdx] as BotStrategy;

    for (let r = 0; r < runsPerStrategy; r++) {
      totalRuns++;
      const seed = baseSeed + sIdx * 100_000 + r;
      let state = createInitialState(globalChunk, manifest, seed);
      const botRng = new SeededRNG(seed ^ 0x9e3779b9);
      const choiceTrace: string[] = [];
      const visitedInRun = new Set<string>();
      let finishedEnding = evaluateEnding(state, globalChunk);

      // Hydrate initial chunks matching loadTrigger
      const hydrate = (st: GameState): string[] => {
        const set = new Set<string>(st.loadedChunkIds);
        set.add(manifest.initialChunkId);
        for (const entry of Object.values(manifest.chunks)) {
          if (evaluatePredicate(entry.loadTrigger, st)) {
            set.add(entry.chunkId);
          }
        }
        return [...set];
      };

      const collectLoadedStorylets = (loadedIds: ReadonlyArray<string>): Storylet[] => {
        const all: Storylet[] = [...globalChunk.globalStorylets];
        for (const id of loadedIds) {
          const ch = chunks[id];
          if (ch) {
            for (const s of ch.storylets) all.push(s);
          }
        }
        return all;
      };

      state = { ...state, loadedChunkIds: hydrate(state) };

      let turnsTaken = 0;
      while (!finishedEnding && turnsTaken < maxTurns) {
        const engineRng = SeededRNG.fromState(state.rngState);
        const match = selectNextStorylet(
          state,
          collectLoadedStorylets(state.loadedChunkIds),
          engineRng,
        );
        state = { ...state, rngState: match.nextRngState };

        if (!match.storylet) {
          finishedEnding = getFallbackEnding(globalChunk);
          break;
        }

        const storylet = match.storylet;
        storyletVisits[storylet.id] = (storyletVisits[storylet.id] ?? 0) + 1;
        totalSteps++;
        if (visitedInRun.has(storylet.id)) {
          repeatedSteps++;
        } else {
          visitedInRun.add(storylet.id);
        }

        const eligibleActions = storylet.actions.filter(
          (a) => a.condition === undefined || evaluatePredicate(a.condition, state),
        );
        if (eligibleActions.length === 0) {
          finishedEnding = getFallbackEnding(globalChunk);
          break;
        }

        const action = pickActionForStrategy(strategy, eligibleActions, state, botRng);
        choiceTrace.push(`${storylet.id}:${action.id}`);

        const { nextState } = applyEffects(
          state,
          action.effects,
          action.timeCost,
          globalChunk,
          storylet.id,
        );
        turnsTaken++;

        finishedEnding = evaluateEnding(nextState, globalChunk);
        if (finishedEnding) {
          state = nextState;
          break;
        }

        state = { ...nextState, loadedChunkIds: hydrate(nextState) };
      }

      totalTurns += turnsTaken;

      if (!finishedEnding) {
        softLockCount++;
        const trace: ReplayTrace = { seed, strategy, choiceTrace };
        if (sampleTraces.length < 10) sampleTraces.push(trace);
        if (softLockCount <= 3) {
          diagnostics.push({
            severity: "error",
            tier: 3,
            code: "MONTE_CARLO_SOFT_LOCK",
            message: `Run hit maxTurns (${maxTurns}) without reaching an ending.`,
            replayTrace: trace,
          });
        }
      } else {
        if (finishedEnding.category === "rescue" || finishedEnding.category === "secret") {
          winCount++;
        } else if (finishedEnding.category === "death" && state.phase === 1) {
          phase1DeathTerminations++;
        }
        const cov = endingCoverage[finishedEnding.id];
        if (cov) {
          cov.hits++;
          if (!cov.sampleTrace) {
            cov.sampleTrace = { seed, strategy, choiceTrace };
            if (sampleTraces.length < 15) sampleTraces.push(cov.sampleTrace);
          }
        }
      }
    }
  }

  let maxObservedEndingShare = 0;
  const unreachableNonSecretEndings: string[] = [];
  const overRepresentedEndings: string[] = [];
  const bridgeBriefs: BridgeBrief[] = [];
  const chunkIds = Object.keys(chunks);
  const lastChunkId = chunkIds[chunkIds.length - 1] ?? manifest.initialChunkId;

  for (const ending of globalChunk.endings) {
    const cov = endingCoverage[ending.id];
    if (!cov) continue;
    cov.share = totalRuns > 0 ? cov.hits / totalRuns : 0;
    if (cov.share > maxObservedEndingShare) {
      maxObservedEndingShare = cov.share;
    }

    if (cov.hits === 0 && !ending.secret) {
      unreachableNonSecretEndings.push(ending.id);
      const missing = extractFirstMissingCondition(ending.trigger, options.producerConsumerMap);
      bridgeBriefs.push({
        chunkId: lastChunkId,
        targetEndingId: ending.id,
        ...missing,
        reason: "unreachable_ending",
      });
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "UNREACHABLE_ENDING",
        message: `Non-secret ending "${ending.id}" had 0 hits across ${totalRuns} Monte Carlo runs.`,
      });
    }

    if (cov.share > maxEndingShareCap) {
      overRepresentedEndings.push(ending.id);
      diagnostics.push({
        severity: "warning",
        tier: 3,
        code: "ENDING_SHARE_EXCEEDED",
        message: `Ending "${ending.id}" reached ${(cov.share * 100).toFixed(1)}% share (cap ${(maxEndingShareCap * 100).toFixed(0)}%).`,
      });
    }
  }

  // Flag thin chunks for bridge injection
  for (const [chunkId, chunk] of Object.entries(chunks)) {
    if (chunk.storylets.length < minStoryletsPerChunk) {
      bridgeBriefs.push({
        chunkId,
        reason: "thin_chunk",
      });
    }
  }

  const winRate = totalRuns > 0 ? winCount / totalRuns : 0;
  if (winRate < winRateBand.min || winRate > winRateBand.max) {
    diagnostics.push({
      severity: "warning",
      tier: 3,
      code: "WIN_RATE_OUT_OF_BAND",
      message: `Win rate ${(winRate * 100).toFixed(1)}% is outside configured band [${(winRateBand.min * 100).toFixed(0)}%, ${(winRateBand.max * 100).toFixed(0)}%].`,
    });
  }

  // Aggregate per-chunk visits and emit reachability / early-death-spiral warnings
  const chunkVisits: Record<string, number> = {};
  for (const chunkId of Object.keys(manifest.chunks)) {
    chunkVisits[chunkId] = 0;
  }
  for (const [chunkId, chunk] of Object.entries(chunks)) {
    let visits = 0;
    for (const s of chunk.storylets) {
      visits += storyletVisits[s.id] ?? 0;
    }
    chunkVisits[chunkId] = visits;
  }
  for (const [chunkId, visits] of Object.entries(chunkVisits)) {
    if (visits === 0) {
      diagnostics.push({
        severity: "warning",
        tier: 2,
        code: "UNREACHABLE_CHUNK",
        chunkId,
        message: `Chunk "${chunkId}" received 0 visits across ${totalRuns} Monte Carlo runs.`,
      });
    }
  }
  if (globalChunk.maxPhase >= 2 && totalRuns > 0 && phase1DeathTerminations / totalRuns > 0.8) {
    diagnostics.push({
      severity: "warning",
      tier: 2,
      code: "EARLY_DEATH_SPIRAL",
      message: `${((phase1DeathTerminations / totalRuns) * 100).toFixed(1)}% of Monte Carlo runs died in phase 1 (maxPhase=${globalChunk.maxPhase}).`,
    });
  }

  return {
    totalRuns,
    runsPerStrategy,
    winCount,
    winRate,
    softLockCount,
    avgTurns: totalRuns > 0 ? totalTurns / totalRuns : 0,
    maxEndingShare: maxObservedEndingShare,
    endingCoverage,
    storyletVisits,
    chunkVisits,
    repetitionRate: totalSteps > 0 ? repeatedSteps / totalSteps : 0,
    unreachableNonSecretEndings,
    overRepresentedEndings,
    bridgeBriefs,
    diagnostics,
    sampleTraces,
  };
}
