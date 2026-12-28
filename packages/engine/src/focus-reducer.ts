import type {
  AtomicEffect,
  Ending,
  GameState,
  GlobalChunk,
  JournalEntry,
  Storylet,
} from "@zerostory/schema";
import { clampAge, rollNaturalMortality } from "./age.ts";
import {
  evaluateEnding,
  getFallbackEnding,
  selectBeatCheckpointOnly,
  selectNonBeatStorylet,
} from "./matcher.ts";
import { evaluatePredicate } from "./predicate-eval.ts";
import { SeededRNG } from "./rng.ts";
import { type TurnDelta, advanceClock, applyOffStoryletMutation, fnv1a32 } from "./state-store.ts";

export type FocusTickRejectReason =
  | "no_focus_loop"
  | "game_over"
  | "storylet_active"
  | "unknown_focus"
  | "focus_condition_failed";

export type FocusAdvanceResult =
  | {
      ok: true;
      candidateState: GameState;
      journalEntry: JournalEntry;
      turnDelta: TurnDelta;
      triggeredEnding?: Ending;
    }
  | {
      ok: false;
      reason: FocusTickRejectReason;
    };

export interface FocusInterruptResult {
  state: GameState;
  interrupted: boolean;
  storyletId?: string;
}

export function reconcileActiveFocus(
  state: GameState,
  globalChunk: GlobalChunk,
): string | undefined {
  const focusLoop = globalChunk.focusLoop;
  if (!focusLoop) return undefined;

  if (state.activeFocusId) {
    const current = focusLoop.modes.find((m) => m.id === state.activeFocusId);
    if (
      current &&
      (current.condition === undefined || evaluatePredicate(current.condition, state))
    ) {
      return current.id;
    }
  }

  for (const mode of focusLoop.modes) {
    if (mode.condition === undefined || evaluatePredicate(mode.condition, state)) {
      return mode.id;
    }
  }

  return focusLoop.defaultFocusId;
}

export function advanceFocusTick(
  state: GameState,
  focusId: string,
  globalChunk: GlobalChunk,
): FocusAdvanceResult {
  const focusLoop = globalChunk.focusLoop;
  if (!focusLoop) {
    return { ok: false, reason: "no_focus_loop" };
  }
  if (evaluateEnding(state, globalChunk) !== null || state.phase > globalChunk.maxPhase) {
    return { ok: false, reason: "game_over" };
  }
  if (state.currentStoryletId !== undefined) {
    return { ok: false, reason: "storylet_active" };
  }

  const mode = focusLoop.modes.find((m) => m.id === focusId);
  if (!mode) {
    return { ok: false, reason: "unknown_focus" };
  }
  if (mode.condition !== undefined && !evaluatePredicate(mode.condition, state)) {
    return { ok: false, reason: "focus_condition_failed" };
  }

  const passiveEffects: AtomicEffect[] = [];
  for (const item of globalChunk.items ?? []) {
    const qty = state.inventory[item.id] ?? 0;
    if (qty <= 0 || !item.passiveEffects || item.passiveEffects.length === 0) continue;
    if (item.passiveCondition !== undefined && !evaluatePredicate(item.passiveCondition, state)) {
      continue;
    }
    for (let i = 0; i < qty; i++) {
      passiveEffects.push(...item.passiveEffects);
    }
  }

  const { nextState: afterEffects, turnDelta } = applyOffStoryletMutation(
    state,
    { atomicEffects: [...mode.effects, ...passiveEffects] },
    globalChunk,
  );

  const clock = advanceClock(afterEffects, mode.timeCost, globalChunk.ticksPerPhase);
  const ticksElapsed = Math.max(0, Math.trunc(mode.timeCost));
  const nextAge =
    globalChunk.age && afterEffects.age !== undefined
      ? clampAge(afterEffects.age + ticksElapsed * globalChunk.age.yearsPerTick, globalChunk.age)
      : afterEffects.age;
  const nextFocusTicks = (state.focusTicks ?? 0) + 1;
  const nextTicksSinceLastStorylet = (state.ticksSinceLastStorylet ?? 0) + 1;

  const rawCandidate: GameState = {
    ...afterEffects,
    phase: clock.nextPhase,
    tick: clock.nextTick,
    ...(nextAge !== undefined ? { age: nextAge } : {}),
    focusTicks: nextFocusTicks,
    ticksSinceLastStorylet: nextTicksSinceLastStorylet,
    activeFocusId: focusId,
    ...(clock.nextPhaseActionCounts !== undefined
      ? { phaseActionCounts: clock.nextPhaseActionCounts }
      : {}),
  };

  const reconciledFocusId = reconcileActiveFocus(rawCandidate, globalChunk);
  let candidateState: GameState = {
    ...rawCandidate,
    ...(reconciledFocusId !== undefined ? { activeFocusId: reconciledFocusId } : {}),
  };

  const logIdx = fnv1a32(`${state.seed}:${nextFocusTicks}:${focusId}`) % mode.logTextKeys.length;
  const logKey = mode.logTextKeys[logIdx] ?? mode.logTextKeys[0] ?? "";

  const nonZeroStatDeltas: Record<string, number> = {};
  for (const [statId, delta] of Object.entries(turnDelta.stats)) {
    if (delta !== 0) nonZeroStatDeltas[statId] = delta;
  }

  const journalEntry: JournalEntry = {
    focusTicks: nextFocusTicks,
    phase: candidateState.phase,
    tick: candidateState.tick,
    focusId,
    logKey,
    ...(Object.keys(nonZeroStatDeltas).length > 0 ? { statDeltas: nonZeroStatDeltas } : {}),
  };

  let triggeredEnding = evaluateEnding(candidateState, globalChunk);
  if (!triggeredEnding && ticksElapsed > 0 && candidateState.phase <= globalChunk.maxPhase) {
    const mortalityEndingId = rollNaturalMortality(candidateState, globalChunk, ticksElapsed);
    if (mortalityEndingId) {
      candidateState = { ...candidateState, mortalityEndingId };
      triggeredEnding = evaluateEnding(candidateState, globalChunk);
    }
  }
  if (!triggeredEnding && candidateState.phase > globalChunk.maxPhase) {
    triggeredEnding = getFallbackEnding(globalChunk);
  }

  return {
    ok: true,
    candidateState,
    journalEntry,
    turnDelta: {
      ...turnDelta,
      phaseAdvanced: turnDelta.phaseAdvanced || clock.phaseAdvanced,
    },
    ...(triggeredEnding ? { triggeredEnding } : {}),
  };
}

export function resolveFocusInterrupt(
  candidateState: GameState,
  focusId: string,
  globalChunk: GlobalChunk,
  loadedStorylets: ReadonlyArray<Storylet>,
  rng: SeededRNG = SeededRNG.fromState(candidateState.rngState),
): FocusInterruptResult {
  const focusLoop = globalChunk.focusLoop;
  if (!focusLoop) {
    return { state: candidateState, interrupted: false };
  }

  const attachStorylet = (
    base: GameState,
    nextRngState: number,
    storylet: Storylet,
    activeNpcId?: string,
  ): FocusInterruptResult => {
    const { currentStoryletId: _s, activeNpcId: _n, ...rest } = base;
    const withStorylet: GameState = {
      ...rest,
      rngState: nextRngState,
      currentStoryletId: storylet.id,
      ...(activeNpcId !== undefined ? { activeNpcId } : {}),
      ticksSinceLastStorylet: 0,
    };
    const reconciled = reconcileActiveFocus(withStorylet, globalChunk);
    return {
      state: {
        ...withStorylet,
        ...(reconciled !== undefined ? { activeFocusId: reconciled } : {}),
      },
      interrupted: true,
      storyletId: storylet.id,
    };
  };

  // Stage 2a: Beat checkpoints bypass minTicksBetweenInterrupts and consume zero interrupt-roll RNG
  const beatMatch = selectBeatCheckpointOnly(
    candidateState,
    loadedStorylets,
    rng,
    globalChunk.cast,
  );
  if (beatMatch.storylet) {
    return attachStorylet(
      candidateState,
      beatMatch.nextRngState,
      beatMatch.storylet,
      beatMatch.activeNpcId,
    );
  }

  // Stage 2b: Non-beat interrupt roll once minTicksBetweenInterrupts is satisfied
  const ticksSince = candidateState.ticksSinceLastStorylet ?? 0;
  if (ticksSince < focusLoop.minTicksBetweenInterrupts) {
    const reconciled = reconcileActiveFocus(candidateState, globalChunk);
    return {
      state: {
        ...candidateState,
        rngState: rng.getState(),
        ...(reconciled !== undefined ? { activeFocusId: reconciled } : {}),
      },
      interrupted: false,
    };
  }

  const mode = focusLoop.modes.find((m) => m.id === focusId);
  const effectiveChance = mode?.interruptChance ?? focusLoop.defaultInterruptChance;
  const forceInterrupt = ticksSince >= focusLoop.maxTicksWithoutInterrupt;
  const shouldInterrupt = forceInterrupt || rng.nextFloat() < effectiveChance;

  if (!shouldInterrupt) {
    const reconciled = reconcileActiveFocus(candidateState, globalChunk);
    return {
      state: {
        ...candidateState,
        rngState: rng.getState(),
        ...(reconciled !== undefined ? { activeFocusId: reconciled } : {}),
      },
      interrupted: false,
    };
  }

  const match = selectNonBeatStorylet(candidateState, loadedStorylets, rng, globalChunk.cast, {
    itemStoryletBoost: globalChunk.itemStoryletBoost,
  });
  if (match.storylet) {
    return attachStorylet(candidateState, match.nextRngState, match.storylet, match.activeNpcId);
  }

  // Empty non-beat pool stays in focus-idle (never triggers getFallbackEnding early)
  const reconciled = reconcileActiveFocus(candidateState, globalChunk);
  return {
    state: {
      ...candidateState,
      rngState: match.nextRngState,
      ...(reconciled !== undefined ? { activeFocusId: reconciled } : {}),
    },
    interrupted: false,
  };
}
