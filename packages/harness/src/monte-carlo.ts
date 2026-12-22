import {
  SeededRNG,
  applyEffects,
  createInitialState,
  dispatchOffStoryletCommand,
  evaluateEnding,
  evaluatePredicate,
  getFallbackEnding,
  rollPersonaIndices,
  selectNextStorylet,
} from "@zerostory/engine";
import type {
  Action,
  BotStrategy,
  BridgeBrief,
  Ending,
  GameState,
  GlobalChunk,
  HarnessDiagnostic,
  OffStoryletCommand,
  PersonaIndices,
  Predicate,
  ReplayTrace,
  ReplayTurn,
  Storylet,
  StoryletChunk,
  WorldManifest,
} from "@zerostory/schema";
import {
  type ProducerConsumerMap,
  type WorldBundleData,
  collectPredicateRefs,
} from "./static-validator.ts";

export type { BotStrategy };

export const BOT_STRATEGIES: readonly BotStrategy[] = [
  "greedy",
  "reckless",
  "cautious",
  "explorer",
  "random",
];

export interface MonteCarloOptions {
  runsPerStrategy?: number;
  totalRuns?: number;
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

function hydrateChunks(manifest: WorldManifest, state: GameState): string[] {
  const set = new Set<string>(state.loadedChunkIds);
  set.add(manifest.initialChunkId);
  for (const entry of Object.values(manifest.chunks)) {
    if (evaluatePredicate(entry.loadTrigger, state)) {
      set.add(entry.chunkId);
    }
  }
  return [...set];
}

function collectLoadedStorylets(
  globalChunk: GlobalChunk,
  chunks: Record<string, StoryletChunk>,
  loadedIds: ReadonlyArray<string>,
): Storylet[] {
  const all: Storylet[] = [...globalChunk.globalStorylets];
  for (const id of loadedIds) {
    const ch = chunks[id];
    if (ch) all.push(...ch.storylets);
  }
  return all;
}

function bindSelectedStorylet(
  state: GameState,
  globalChunk: GlobalChunk,
  chunks: Record<string, StoryletChunk>,
): { state: GameState; storylet: Storylet | null } {
  const engineRng = SeededRNG.fromState(state.rngState);
  const match = selectNextStorylet(
    state,
    collectLoadedStorylets(globalChunk, chunks, state.loadedChunkIds),
    engineRng,
  );
  const { currentStoryletId: _prevStorylet, activeNpcId: _prevNpc, ...rest } = state;
  const nextState: GameState = {
    ...rest,
    rngState: match.nextRngState,
    ...(match.storylet ? { currentStoryletId: match.storylet.id } : {}),
    ...(match.activeNpcId !== undefined ? { activeNpcId: match.activeNpcId } : {}),
  };
  return { state: nextState, storylet: match.storylet };
}

export function parseOffStoryletToken(token: string): OffStoryletCommand | null {
  if (token.startsWith("cast:")) {
    const rest = token.slice("cast:".length);
    const sep = rest.indexOf(":");
    if (sep <= 0 || sep >= rest.length - 1) return null;
    return {
      kind: "cast_action",
      npcId: rest.slice(0, sep),
      actionId: rest.slice(sep + 1),
    };
  }
  if (token.startsWith("item:use:")) {
    const itemId = token.slice("item:use:".length);
    return itemId.length > 0 ? { kind: "use_item", itemId } : null;
  }
  if (token.startsWith("item:gift:")) {
    const rest = token.slice("item:gift:".length);
    const sep = rest.indexOf(":");
    if (sep <= 0 || sep >= rest.length - 1) return null;
    return {
      kind: "gift_item",
      npcId: rest.slice(0, sep),
      itemId: rest.slice(sep + 1),
    };
  }
  if (token.startsWith("shop:buy:")) {
    const itemId = token.slice("shop:buy:".length);
    return itemId.length > 0 ? { kind: "buy_item", itemId } : null;
  }
  return null;
}

function enumerateValidOffStoryletCommands(
  state: GameState,
  globalChunk: GlobalChunk,
  currentStorylet: Storylet | null,
): OffStoryletCommand[] {
  if (!currentStorylet) return [];
  const candidates: OffStoryletCommand[] = [];

  if (globalChunk.cast && state.cast) {
    const npcs = Object.values(state.cast).sort((a, b) => a.id.localeCompare(b.id));
    for (const npc of npcs) {
      if (npc.status !== "alive") continue;
      for (const action of globalChunk.cast.actions) {
        if (!action.categories.includes(npc.category)) continue;
        candidates.push({ kind: "cast_action", npcId: npc.id, actionId: action.id });
      }
      for (const item of globalChunk.items ?? []) {
        if (item.kind === "gift" && (state.inventory[item.id] ?? 0) >= 1) {
          candidates.push({ kind: "gift_item", npcId: npc.id, itemId: item.id });
        }
      }
    }
  }

  for (const item of globalChunk.items ?? []) {
    if (item.kind === "consumable" && (state.inventory[item.id] ?? 0) >= 1) {
      candidates.push({ kind: "use_item", itemId: item.id });
    }
    if (item.price) {
      candidates.push({ kind: "buy_item", itemId: item.id });
    }
  }

  return candidates.filter(
    (cmd) => dispatchOffStoryletCommand(state, cmd, globalChunk, currentStorylet).ok,
  );
}

function pickOffStoryletCommand(
  strategy: BotStrategy,
  commands: ReadonlyArray<OffStoryletCommand>,
  state: GameState,
  globalChunk: GlobalChunk,
  botRng: SeededRNG,
  visitedCastActions: ReadonlySet<string>,
): OffStoryletCommand | null {
  if (commands.length === 0) return null;
  if (strategy === "random") {
    if (botRng.nextFloat() >= 0.35) return null;
    return commands[botRng.nextInt(commands.length)] ?? null;
  }

  const itemMap = new Map((globalChunk.items ?? []).map((i) => [i.id, i]));
  const castActionMap = new Map((globalChunk.cast?.actions ?? []).map((a) => [a.id, a]));

  let bestScore = Number.NEGATIVE_INFINITY;
  let tied: OffStoryletCommand[] = [];

  for (const cmd of commands) {
    let score = 0;
    if (strategy === "explorer") {
      if (cmd.kind === "cast_action" && !visitedCastActions.has(`${cmd.npcId}:${cmd.actionId}`)) {
        score = 15;
      } else if (
        cmd.kind === "buy_item" &&
        itemMap.get(cmd.itemId)?.kind === "keepsake" &&
        (state.inventory[cmd.itemId] ?? 0) === 0
      ) {
        score = 14;
      } else if (cmd.kind === "buy_item" && (state.inventory[cmd.itemId] ?? 0) === 0) {
        score = 10;
      } else if (cmd.kind === "gift_item") {
        score = 8;
      } else {
        score = 2;
      }
    } else if (strategy === "greedy") {
      if (cmd.kind === "use_item") {
        const item = itemMap.get(cmd.itemId);
        for (const e of item?.useEffects ?? []) {
          if (e.op === "stat_delta" && e.delta > 0) score += e.delta;
        }
      } else if (cmd.kind === "gift_item") {
        const item = itemMap.get(cmd.itemId);
        score += item?.giftAffinityDelta ?? 10;
      } else if (cmd.kind === "cast_action") {
        const act = castActionMap.get(cmd.actionId);
        score += act?.affinityDelta ?? 0;
        for (const e of act?.effects ?? []) {
          if (e.op === "stat_delta" && e.delta > 0) score += e.delta;
        }
      } else if (cmd.kind === "buy_item") {
        const item = itemMap.get(cmd.itemId);
        score += item?.kind === "keepsake" ? 8 : 4;
      }
    } else {
      if (botRng.nextFloat() >= 0.5) continue;
      score = 1;
    }

    if (score > bestScore) {
      bestScore = score;
      tied = [cmd];
    } else if (score === bestScore) {
      tied.push(cmd);
    }
  }

  if (tied.length === 0) return null;
  return tied[botRng.nextInt(tied.length)] ?? null;
}

function scorePositiveStatDelta(action: Action): number {
  let sum = 0;
  for (const effect of action.effects) {
    if (effect.op === "stat_delta" && effect.delta > 0) sum += effect.delta;
  }
  return sum;
}

function scoreNegativeStatMagnitude(action: Action): number {
  let mag = 0;
  for (const effect of action.effects) {
    if (effect.op === "stat_delta" && effect.delta < 0) mag += Math.abs(effect.delta);
  }
  return mag;
}

function scoreExplorerNovelty(action: Action, state: GameState): number {
  let score = 0;
  for (const effect of action.effects) {
    if (effect.op === "set_flag" && !state.flags.includes(effect.flag)) score += 10;
    else if (effect.op === "add_item" && (state.inventory[effect.item] ?? 0) === 0) score += 10;
    else if (effect.op === "add_milestone" && !state.milestones.includes(effect.milestoneKey))
      score += 4;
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
    return actions[rng.nextInt(actions.length)] as Action;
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
  return tied[rng.nextInt(tied.length)] as Action;
}

function extractMissingPredicates(
  predicate: Predicate,
  producerMap?: ProducerConsumerMap,
): string[] {
  const refs = collectPredicateRefs(predicate);
  const missing: string[] = [];
  for (const flag of refs.flags) {
    if (!producerMap || (producerMap.flags[flag]?.producers.length ?? 0) === 0) {
      missing.push(`has_flag("${flag}")`);
    }
  }
  for (const item of refs.items) {
    if (!producerMap || (producerMap.items[item]?.producers.length ?? 0) === 0) {
      missing.push(`has_item("${item}")`);
    }
  }
  return missing;
}

export type ReplayedTurn =
  | {
      kind: "storylet";
      turn: number;
      phase: number;
      tick: number;
      storylet: Storylet;
      action: Action;
      stateBefore: GameState;
      stateAfter: GameState;
    }
  | {
      kind: "off_storylet";
      turn: number;
      phase: number;
      tick: number;
      commandToken: string;
      command: OffStoryletCommand;
      outcomeTextKey?: string;
      stateBefore: GameState;
      stateAfter: GameState;
    };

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
  const personaIndices = identityPool
    ? rollPersonaIndices(trace.seed, identityPool, manifest.defaultLocale)
    : undefined;

  const storyletById = new Map<string, Storylet>();
  for (const s of globalChunk.globalStorylets) storyletById.set(s.id, s);
  for (const ch of Object.values(chunks)) {
    for (const s of ch.storylets) storyletById.set(s.id, s);
  }

  let state: GameState = { ...initialState, loadedChunkIds: hydrateChunks(manifest, initialState) };
  let ending = evaluateEnding(state, globalChunk);
  let currentStorylet: Storylet | null = null;
  if (!ending) {
    const selected = bindSelectedStorylet(state, globalChunk, chunks);
    state = selected.state;
    currentStorylet = selected.storylet;
  }

  const turns: ReplayedTurn[] = [];

  for (const step of trace.choiceTrace) {
    if (ending) break;

    const offCmd = parseOffStoryletToken(step);
    if (offCmd) {
      const res = dispatchOffStoryletCommand(state, offCmd, globalChunk, currentStorylet);
      if (!res.ok) break;
      turns.push({
        kind: "off_storylet",
        turn: state.turn,
        phase: state.phase,
        tick: state.tick,
        commandToken: step,
        command: offCmd,
        ...(res.outcomeTextKey ? { outcomeTextKey: res.outcomeTextKey } : {}),
        stateBefore: state,
        stateAfter: res.nextState,
      });
      state = res.nextState;
      ending = res.triggeredEnding ?? evaluateEnding(state, globalChunk);
      if (!ending) {
        state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
      }
      continue;
    }

    let storyletId: string;
    let actionId: string;
    if (step.startsWith("story:")) {
      const rest = step.slice("story:".length);
      const sep = rest.indexOf(":");
      if (sep <= 0) break;
      storyletId = rest.slice(0, sep);
      actionId = rest.slice(sep + 1);
    } else {
      const sep = step.indexOf(":");
      if (sep <= 0) break;
      storyletId = step.slice(0, sep);
      actionId = step.slice(sep + 1);
    }

    const storylet =
      currentStorylet && currentStorylet.id === storyletId
        ? currentStorylet
        : storyletById.get(storyletId);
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
      kind: "storylet",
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
    if (!ending) {
      state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
      const selected = bindSelectedStorylet(state, globalChunk, chunks);
      state = selected.state;
      currentStorylet = selected.storylet;
    } else {
      currentStorylet = null;
    }
  }

  return { initialState, finalState: state, turns, ending, personaIndices };
}

export interface ReplayRunOptions {
  seed: number;
  strategy?: BotStrategy;
  choices?: string[];
  maxTurns?: number;
}

export function replayRun(bundle: WorldBundleData, options: ReplayRunOptions): ReplayTrace {
  const { manifest, globalChunk, chunks } = bundle;
  const strategy: BotStrategy = options.strategy ?? "random";
  const maxTurns = options.maxTurns ?? 100;
  const botRng = new SeededRNG(options.seed ^ 0x9e3779b9);

  let state = createInitialState(globalChunk, manifest, options.seed);
  state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
  let finishedEnding = evaluateEnding(state, globalChunk);
  let currentStorylet: Storylet | null = null;
  if (!finishedEnding) {
    const selected = bindSelectedStorylet(state, globalChunk, chunks);
    state = selected.state;
    currentStorylet = selected.storylet;
    if (!currentStorylet) {
      finishedEnding = getFallbackEnding(globalChunk);
    }
  }

  const choiceTrace: string[] = [];
  const turns: ReplayTurn[] = [];
  const visitedCastActions = new Set<string>();
  let choiceIdx = 0;

  let turnCount = 0;
  while (!finishedEnding && turnCount < maxTurns) {
    if (!currentStorylet) {
      finishedEnding = getFallbackEnding(globalChunk);
      break;
    }

    if (options.choices && choiceIdx < options.choices.length) {
      const requested = options.choices[choiceIdx++] as string;
      const offCmd = parseOffStoryletToken(requested);
      if (offCmd) {
        const res = dispatchOffStoryletCommand(state, offCmd, globalChunk, currentStorylet);
        if (!res.ok) {
          throw new Error(
            `Invalid or unavailable off-storylet command "${requested}" (${res.reason}) at turn ${state.turn}.`,
          );
        }
        choiceTrace.push(res.traceToken);
        turns.push({
          kind: "off_storylet",
          turn: state.turn,
          phase: state.phase,
          commandToken: res.traceToken,
          predicateChecks: [],
          statsAfter: { ...res.nextState.stats },
          axesAfter: { ...res.nextState.axes },
        });
        finishedEnding = res.triggeredEnding ?? evaluateEnding(res.nextState, globalChunk);
        state = finishedEnding
          ? res.nextState
          : { ...res.nextState, loadedChunkIds: hydrateChunks(manifest, res.nextState) };
        continue;
      }

      const storylet = currentStorylet;
      const eligibleActions = storylet.actions.filter(
        (a) => a.condition === undefined || evaluatePredicate(a.condition, state),
      );
      if (eligibleActions.length === 0) {
        finishedEnding = getFallbackEnding(globalChunk);
        break;
      }

      let requestedActionId = requested;
      if (requested.startsWith("story:")) {
        const rest = requested.slice("story:".length);
        const sep = rest.indexOf(":");
        if (sep <= 0) {
          throw new Error(`Malformed story choice token "${requested}" at turn ${state.turn}.`);
        }
        const reqStoryletId = rest.slice(0, sep);
        if (reqStoryletId !== storylet.id) {
          throw new Error(
            `Expected storylet "${reqStoryletId}" but active storylet is "${storylet.id}" at turn ${state.turn}.`,
          );
        }
        requestedActionId = rest.slice(sep + 1);
      }

      const chosen = eligibleActions.find((a) => a.id === requestedActionId);
      if (!chosen) {
        throw new Error(
          `Invalid or unavailable choice "${requested}" for storylet "${storylet.id}" at turn ${state.turn}.`,
        );
      }

      const predicateChecks = storylet.actions.map((a) => ({
        expr: a.condition ? JSON.stringify(a.condition) : "true",
        passed: a.condition === undefined || evaluatePredicate(a.condition, state),
      }));

      const { nextState } = applyEffects(
        state,
        chosen.effects,
        chosen.timeCost,
        globalChunk,
        storylet.id,
      );
      const token = `story:${storylet.id}:${chosen.id}`;
      choiceTrace.push(token);
      turns.push({
        kind: "storylet",
        turn: state.turn,
        phase: state.phase,
        storyletId: storylet.id,
        choiceId: chosen.id,
        predicateChecks,
        statsAfter: { ...nextState.stats },
        axesAfter: { ...nextState.axes },
      });
      turnCount++;

      finishedEnding = evaluateEnding(nextState, globalChunk);
      if (finishedEnding) {
        state = nextState;
        currentStorylet = null;
      } else {
        const hydrated: GameState = {
          ...nextState,
          loadedChunkIds: hydrateChunks(manifest, nextState),
        };
        const selected = bindSelectedStorylet(hydrated, globalChunk, chunks);
        state = selected.state;
        currentStorylet = selected.storylet;
      }
      continue;
    }

    // Bot-driven off-storylet sampling (0..2 commands)
    for (let k = 0; k < 2 && !finishedEnding; k++) {
      const validCmds = enumerateValidOffStoryletCommands(state, globalChunk, currentStorylet);
      const pickedCmd = pickOffStoryletCommand(
        strategy,
        validCmds,
        state,
        globalChunk,
        botRng,
        visitedCastActions,
      );
      if (!pickedCmd) break;
      const res = dispatchOffStoryletCommand(state, pickedCmd, globalChunk, currentStorylet);
      if (!res.ok) break;
      if (pickedCmd.kind === "cast_action") {
        visitedCastActions.add(`${pickedCmd.npcId}:${pickedCmd.actionId}`);
      }
      choiceTrace.push(res.traceToken);
      turns.push({
        kind: "off_storylet",
        turn: state.turn,
        phase: state.phase,
        commandToken: res.traceToken,
        predicateChecks: [],
        statsAfter: { ...res.nextState.stats },
        axesAfter: { ...res.nextState.axes },
      });
      finishedEnding = res.triggeredEnding ?? evaluateEnding(res.nextState, globalChunk);
      state = finishedEnding
        ? res.nextState
        : { ...res.nextState, loadedChunkIds: hydrateChunks(manifest, res.nextState) };
    }

    if (finishedEnding) break;

    const storylet = currentStorylet;
    const eligibleActions = storylet.actions.filter(
      (a) => a.condition === undefined || evaluatePredicate(a.condition, state),
    );
    if (eligibleActions.length === 0) {
      finishedEnding = getFallbackEnding(globalChunk);
      break;
    }

    const chosen = pickActionForStrategy(strategy, eligibleActions, state, botRng);
    const predicateChecks = storylet.actions.map((a) => ({
      expr: a.condition ? JSON.stringify(a.condition) : "true",
      passed: a.condition === undefined || evaluatePredicate(a.condition, state),
    }));

    const { nextState } = applyEffects(
      state,
      chosen.effects,
      chosen.timeCost,
      globalChunk,
      storylet.id,
    );
    choiceTrace.push(`story:${storylet.id}:${chosen.id}`);
    turns.push({
      kind: "storylet",
      turn: state.turn,
      phase: state.phase,
      storyletId: storylet.id,
      choiceId: chosen.id,
      predicateChecks,
      statsAfter: { ...nextState.stats },
      axesAfter: { ...nextState.axes },
    });
    turnCount++;

    finishedEnding = evaluateEnding(nextState, globalChunk);
    if (finishedEnding) {
      state = nextState;
      currentStorylet = null;
    } else {
      const hydrated: GameState = {
        ...nextState,
        loadedChunkIds: hydrateChunks(manifest, nextState),
      };
      const selected = bindSelectedStorylet(hydrated, globalChunk, chunks);
      state = selected.state;
      currentStorylet = selected.storylet;
    }
  }

  return {
    seed: options.seed,
    strategy,
    endingId: finishedEnding?.id,
    choiceTrace,
    turns,
  };
}

export function runMonteCarlo(
  bundle: WorldBundleData,
  options: MonteCarloOptions = {},
): MonteCarloReport {
  const runsPerStrategy =
    options.runsPerStrategy ??
    (options.totalRuns !== undefined
      ? Math.max(1, Math.ceil(options.totalRuns / BOT_STRATEGIES.length))
      : 50);
  const maxTurns = options.maxTurns ?? 100;
  const baseSeed = options.baseSeed ?? 1000;
  const winRateBand = options.winRateBand;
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
      if (options.totalRuns !== undefined && totalRuns >= options.totalRuns) break;
      totalRuns++;
      const seed = baseSeed + sIdx * 100_000 + r;
      let state = createInitialState(globalChunk, manifest, seed);
      const botRng = new SeededRNG(seed ^ 0x9e3779b9);
      const choiceTrace: string[] = [];
      const visitedInRun = new Set<string>();
      const visitedCastActions = new Set<string>();
      state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
      let finishedEnding = evaluateEnding(state, globalChunk);
      let currentStorylet: Storylet | null = null;
      if (!finishedEnding) {
        const selected = bindSelectedStorylet(state, globalChunk, chunks);
        state = selected.state;
        currentStorylet = selected.storylet;
        if (!currentStorylet) {
          finishedEnding = getFallbackEnding(globalChunk);
        }
      }

      let turnsTaken = 0;
      while (!finishedEnding && turnsTaken < maxTurns) {
        if (!currentStorylet) {
          finishedEnding = getFallbackEnding(globalChunk);
          break;
        }
        const storylet = currentStorylet;
        storyletVisits[storylet.id] = (storyletVisits[storylet.id] ?? 0) + 1;
        totalSteps++;
        if (visitedInRun.has(storylet.id)) repeatedSteps++;
        else visitedInRun.add(storylet.id);

        // Sample 0..2 valid off-storylet commands within phase budgets
        for (let k = 0; k < 2 && !finishedEnding; k++) {
          const validCmds = enumerateValidOffStoryletCommands(state, globalChunk, storylet);
          const pickedCmd = pickOffStoryletCommand(
            strategy,
            validCmds,
            state,
            globalChunk,
            botRng,
            visitedCastActions,
          );
          if (!pickedCmd) break;
          const res = dispatchOffStoryletCommand(state, pickedCmd, globalChunk, storylet);
          if (!res.ok) break;
          if (pickedCmd.kind === "cast_action") {
            visitedCastActions.add(`${pickedCmd.npcId}:${pickedCmd.actionId}`);
          }
          choiceTrace.push(res.traceToken);
          finishedEnding = res.triggeredEnding ?? evaluateEnding(res.nextState, globalChunk);
          state = finishedEnding
            ? res.nextState
            : { ...res.nextState, loadedChunkIds: hydrateChunks(manifest, res.nextState) };
        }
        if (finishedEnding) break;

        const eligibleActions = storylet.actions.filter(
          (a) => a.condition === undefined || evaluatePredicate(a.condition, state),
        );
        if (eligibleActions.length === 0) {
          finishedEnding = getFallbackEnding(globalChunk);
          break;
        }
        const action = pickActionForStrategy(strategy, eligibleActions, state, botRng);
        choiceTrace.push(`story:${storylet.id}:${action.id}`);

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
          currentStorylet = null;
          break;
        }
        const hydrated: GameState = {
          ...nextState,
          loadedChunkIds: hydrateChunks(manifest, nextState),
        };
        const selected = bindSelectedStorylet(hydrated, globalChunk, chunks);
        state = selected.state;
        currentStorylet = selected.storylet;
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
            cov.sampleTrace = { seed, strategy, endingId: finishedEnding.id, choiceTrace };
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
    if (cov.share > maxObservedEndingShare) maxObservedEndingShare = cov.share;

    if (cov.hits === 0 && !ending.secret) {
      unreachableNonSecretEndings.push(ending.id);
      const missingPredicates = extractMissingPredicates(
        ending.trigger,
        options.producerConsumerMap,
      );
      const brief: BridgeBrief = {
        kind: "unreachable_ending",
        targetId: ending.id,
        chunkId: lastChunkId,
        missingPredicates,
        suggestedAction:
          missingPredicates.length > 0
            ? `Add actions producing ${missingPredicates.join(", ")} to unlock "${ending.id}".`
            : `Adjust trigger or pacing for ending "${ending.id}".`,
      };
      bridgeBriefs.push(brief);
      diagnostics.push({
        severity: "error",
        tier: 3,
        code: "UNREACHABLE_ENDING",
        entityId: ending.id,
        chunkId: lastChunkId,
        message: `Non-secret ending "${ending.id}" had 0 hits across ${totalRuns} Monte Carlo runs.`,
        bridgeBrief: brief,
      });
    }

    if (cov.share > maxEndingShareCap) {
      overRepresentedEndings.push(ending.id);
      diagnostics.push({
        severity: "warning",
        tier: 3,
        code: "ENDING_SHARE_EXCEEDED",
        entityId: ending.id,
        message: `Ending "${ending.id}" reached ${(cov.share * 100).toFixed(1)}% share (cap ${(maxEndingShareCap * 100).toFixed(0)}%).`,
      });
    }
  }

  for (const [chunkId, chunk] of Object.entries(chunks)) {
    if (chunk.storylets.length < minStoryletsPerChunk) {
      bridgeBriefs.push({
        kind: "dead_end",
        targetId: chunkId,
        chunkId,
        missingPredicates: [],
        suggestedAction: `Add more storylets to chunk "${chunkId}" (currently ${chunk.storylets.length}, minimum ${minStoryletsPerChunk}).`,
      });
    }
  }

  const winRate = totalRuns > 0 ? winCount / totalRuns : 0;
  if (winRateBand && (winRate < winRateBand.min || winRate > winRateBand.max)) {
    diagnostics.push({
      severity: "warning",
      tier: 3,
      code: "WIN_RATE_OUT_OF_BAND",
      message: `Win rate ${(winRate * 100).toFixed(1)}% is outside configured band [${(winRateBand.min * 100).toFixed(0)}%, ${(winRateBand.max * 100).toFixed(0)}%].`,
    });
  }

  const chunkVisits: Record<string, number> = {};
  for (const chunkId of Object.keys(manifest.chunks)) chunkVisits[chunkId] = 0;
  for (const [chunkId, chunk] of Object.entries(chunks)) {
    let visits = 0;
    for (const s of chunk.storylets) visits += storyletVisits[s.id] ?? 0;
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
