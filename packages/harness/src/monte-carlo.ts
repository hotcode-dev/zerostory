import {
  SeededRNG,
  advanceFocusTick,
  applyEffects,
  createInitialState,
  dispatchOffStoryletCommand,
  evaluateArchetype,
  evaluateEnding,
  evaluatePredicate,
  getFallbackEnding,
  isNpcAvailable,
  reconcileActiveFocus,
  resolveFocusInterrupt,
  rollPersonaIndices,
  selectBeatCheckpointOnly,
  selectNextStorylet,
} from "@zerostory/engine";
import type {
  Action,
  BotStrategy,
  BridgeBrief,
  Ending,
  FocusMode,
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
  "smart_human",
];

export interface MonteCarloOptions {
  runsPerStrategy?: number;
  totalRuns?: number;
  strategies?: ReadonlyArray<BotStrategy>;
  maxTurns?: number;
  maxStoryletTurns?: number;
  maxFocusTicks?: number;
  baseSeed?: number;
  winRateBand?: { min: number; max: number };
  maxEndingShare?: number;
  minStoryletsPerChunk?: number;
  producerConsumerMap?: ProducerConsumerMap;
}

export interface StrategyBreakdown {
  strategy: BotStrategy;
  runs: number;
  winCount: number;
  winRate: number;
  softLockCount: number;
  avgTurns: number;
  topEndingId?: string;
  endingHits: Record<string, number>;
}

export interface EndingCoverage {
  endingId: string;
  category: "rescue" | "secret" | "death";
  secret: boolean;
  hits: number;
  share: number;
  sampleTrace?: ReplayTrace;
}

export interface CollectibleCoverage {
  hits: number;
  share: number;
  secret: boolean;
}

export interface MonteCarloReport {
  totalRuns: number;
  runsPerStrategy: number;
  strategies: BotStrategy[];
  strategyBreakdown: Record<string, StrategyBreakdown>;
  winCount: number;
  winRate: number;
  softLockCount: number;
  avgTurns: number;
  maxEndingShare: number;
  endingCoverage: Record<string, EndingCoverage>;
  archetypeCoverage: Record<string, CollectibleCoverage>;
  milestoneCoverage: Record<string, CollectibleCoverage>;
  focusVisits: Record<string, number>;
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

function withActiveStorylet(
  state: GameState,
  storyletId?: string,
  activeNpcId?: string,
): GameState {
  const { currentStoryletId: _prevStorylet, activeNpcId: _prevNpc, ...rest } = state;
  return {
    ...rest,
    ...(storyletId !== undefined ? { currentStoryletId: storyletId } : {}),
    ...(activeNpcId !== undefined ? { activeNpcId } : {}),
  };
}

function bindInitialStorylet(
  state: GameState,
  globalChunk: GlobalChunk,
  chunks: Record<string, StoryletChunk>,
): { state: GameState; storylet: Storylet | null } {
  const engineRng = SeededRNG.fromState(state.rngState);
  const loaded = collectLoadedStorylets(globalChunk, chunks, state.loadedChunkIds);
  const match = globalChunk.focusLoop
    ? selectBeatCheckpointOnly(state, loaded, engineRng, globalChunk.cast)
    : selectNextStorylet(state, loaded, engineRng, globalChunk.cast, {
        itemStoryletBoost: globalChunk.itemStoryletBoost,
      });
  const nextState = withActiveStorylet(
    { ...state, rngState: match.nextRngState },
    match.storylet?.id,
    match.activeNpcId,
  );
  return { state: nextState, storylet: match.storylet };
}

function bindNextStoryletClassic(
  state: GameState,
  globalChunk: GlobalChunk,
  chunks: Record<string, StoryletChunk>,
): { state: GameState; storylet: Storylet | null } {
  const engineRng = SeededRNG.fromState(state.rngState);
  const match = selectNextStorylet(
    state,
    collectLoadedStorylets(globalChunk, chunks, state.loadedChunkIds),
    engineRng,
    globalChunk.cast,
    { itemStoryletBoost: globalChunk.itemStoryletBoost },
  );
  const nextState = withActiveStorylet(
    { ...state, rngState: match.nextRngState },
    match.storylet?.id,
    match.activeNpcId,
  );
  return { state: nextState, storylet: match.storylet };
}

function evaluateEndingOrMaxPhase(state: GameState, globalChunk: GlobalChunk): Ending | null {
  const ending = evaluateEnding(state, globalChunk);
  if (ending) return ending;
  if (state.phase > globalChunk.maxPhase) {
    return getFallbackEnding(globalChunk);
  }
  return null;
}

export function parseFocusToken(token: string): string | null {
  if (!token.startsWith("focus:")) return null;
  const id = token.slice("focus:".length);
  return id.length > 0 ? id : null;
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
  if (!currentStorylet && !globalChunk.focusLoop) return [];
  const candidates: OffStoryletCommand[] = [];

  if (globalChunk.cast && state.cast) {
    const npcs = Object.values(state.cast).sort((a, b) => a.id.localeCompare(b.id));
    for (const npc of npcs) {
      if (npc.status !== "alive") continue;
      if (!isNpcAvailable(npc, state, globalChunk.cast)) continue;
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
      if (item.useCondition && !evaluatePredicate(item.useCondition, state)) continue;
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
    } else if (strategy === "smart_human") {
      const danger = inferDangerStats(globalChunk);
      if (cmd.kind === "use_item") {
        const item = itemMap.get(cmd.itemId);
        score = scoreSmartHumanEffects(item?.useEffects ?? [], state, globalChunk, false);
        if (score <= 5) continue;
      } else if (cmd.kind === "buy_item") {
        const item = itemMap.get(cmd.itemId);
        if (item?.kind === "keepsake" && (state.inventory[cmd.itemId] ?? 0) === 0) {
          score = 12;
        } else {
          continue;
        }
      } else if (cmd.kind === "gift_item") {
        const item = itemMap.get(cmd.itemId);
        score = (item?.giftAffinityDelta ?? 10) * 0.6;
      } else if (cmd.kind === "cast_action") {
        const act = castActionMap.get(cmd.actionId);
        const effScore = scoreSmartHumanEffects(act?.effects ?? [], state, globalChunk, false);
        if (isImmediatelyLethal(act?.effects ?? [], state, globalChunk, danger)) continue;
        score = (act?.affinityDelta ?? 0) * 0.4 + effScore * 0.5;
        if (score <= 0) continue;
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

interface DangerStatProfile {
  upperDeath: Map<string, number>;
  lowerDeath: Map<string, number>;
}

const dangerProfileCache = new WeakMap<GlobalChunk, DangerStatProfile>();

function collectImmediateDeathPredicates(
  pred: Predicate,
  upperDeath: Map<string, number>,
  lowerDeath: Map<string, number>,
): void {
  if (pred.op === "cmp" && pred.target === "stat") {
    if (pred.cmp === "gte" || pred.cmp === "gt") {
      const prev = upperDeath.get(pred.id);
      if (prev === undefined || pred.value < prev) upperDeath.set(pred.id, pred.value);
    } else if (pred.cmp === "lte" || pred.cmp === "lt") {
      const prev = lowerDeath.get(pred.id);
      if (prev === undefined || pred.value > prev) lowerDeath.set(pred.id, pred.value);
    }
  } else if (pred.op === "or") {
    for (const child of pred.predicates) {
      collectImmediateDeathPredicates(child, upperDeath, lowerDeath);
    }
  }
}

function inferDangerStats(globalChunk: GlobalChunk): DangerStatProfile {
  const cached = dangerProfileCache.get(globalChunk);
  if (cached) return cached;
  const upperDeath = new Map<string, number>();
  const lowerDeath = new Map<string, number>();
  for (const ending of globalChunk.endings) {
    if (ending.category !== "death" || !ending.trigger) continue;
    collectImmediateDeathPredicates(ending.trigger, upperDeath, lowerDeath);
  }
  const profile: DangerStatProfile = { upperDeath, lowerDeath };
  dangerProfileCache.set(globalChunk, profile);
  return profile;
}

function getEffectiveStatDelta(
  effect: Action["effects"][number],
  state: GameState,
  globalChunk: GlobalChunk,
): { stat: string; delta: number } | null {
  if (effect.op === "stat_delta" || effect.op === "stat_delta_random" || effect.op === "stat_set") {
    const def = globalChunk.stats.find((s) => s.id === effect.stat);
    if (def && (def.displayMode === "badge" || def.displayMode === "hidden")) {
      return null;
    }
  }
  if (effect.op === "stat_delta") return { stat: effect.stat, delta: effect.delta };
  if (effect.op === "stat_delta_random") {
    return { stat: effect.stat, delta: (effect.min + effect.max) / 2 };
  }
  if (effect.op === "stat_set") {
    const current = state.stats[effect.stat] ?? 0;
    return { stat: effect.stat, delta: effect.value - current };
  }
  return null;
}

function getSignedUtilityDelta(
  effect: Action["effects"][number],
  state: GameState,
  globalChunk: GlobalChunk,
  danger: DangerStatProfile,
): { stat: string; utility: number; rawDelta: number } | null {
  const eff = getEffectiveStatDelta(effect, state, globalChunk);
  if (!eff) return null;
  const isInverse = danger.upperDeath.has(eff.stat);
  return {
    stat: eff.stat,
    utility: isInverse ? -eff.delta : eff.delta,
    rawDelta: eff.delta,
  };
}

function isImmediatelyLethal(
  effects: ReadonlyArray<Action["effects"][number]>,
  state: GameState,
  globalChunk: GlobalChunk,
  danger: DangerStatProfile,
): boolean {
  const projected = new Map<string, number>();
  for (const effect of effects) {
    const eff = getEffectiveStatDelta(effect, state, globalChunk);
    if (!eff) continue;
    const base = projected.get(eff.stat) ?? state.stats[eff.stat] ?? 0;
    projected.set(eff.stat, base + eff.delta);
  }
  for (const [stat, val] of projected) {
    const hi = danger.upperDeath.get(stat);
    if (hi !== undefined && val >= hi) return true;
    const lo = danger.lowerDeath.get(stat);
    if (lo !== undefined && val <= lo) return true;
  }
  return false;
}

function scorePositiveStatDelta(
  action: Action,
  state: GameState,
  globalChunk: GlobalChunk,
): number {
  const danger = inferDangerStats(globalChunk);
  if (isImmediatelyLethal(action.effects, state, globalChunk, danger)) {
    return -10_000;
  }
  let sum = 0;
  for (const effect of action.effects) {
    const u = getSignedUtilityDelta(effect, state, globalChunk, danger);
    if (u !== null) {
      const def = globalChunk.stats.find((s) => s.id === u.stat);
      const scale = def?.max === undefined ? 0.25 : 1;
      if (u.utility > 0) sum += u.utility * scale;
      else if (danger.upperDeath.has(u.stat) || danger.lowerDeath.has(u.stat)) {
        sum += u.utility * 0.5;
      }
    } else if (effect.op === "axis_delta" && effect.delta > 0) {
      sum += effect.delta * 0.5;
    }
  }
  return sum;
}

function scoreNegativeStatMagnitude(
  action: Action,
  state: GameState,
  globalChunk: GlobalChunk,
): number {
  const danger = inferDangerStats(globalChunk);
  let mag = 0;
  for (const effect of action.effects) {
    const u = getSignedUtilityDelta(effect, state, globalChunk, danger);
    if (u !== null && u.utility < 0) mag += Math.abs(u.utility);
    else if (effect.op === "axis_delta") mag += Math.abs(effect.delta) * 0.25;
  }
  return mag;
}

function scoreCautiousEffects(
  effects: ReadonlyArray<Action["effects"][number]>,
  state: GameState,
  globalChunk: GlobalChunk,
): number {
  const danger = inferDangerStats(globalChunk);
  if (isImmediatelyLethal(effects, state, globalChunk, danger)) {
    return -10_000;
  }
  let score = 0;
  for (const effect of effects) {
    const u = getSignedUtilityDelta(effect, state, globalChunk, danger);
    if (u !== null) {
      const def = globalChunk.stats.find((s) => s.id === u.stat);
      const cur = state.stats[u.stat] ?? def?.initial ?? 0;
      const hi = danger.upperDeath.get(u.stat);
      const lo = danger.lowerDeath.get(u.stat);
      if (hi !== undefined) {
        const margin = Math.max(1, hi - cur);
        const weight = margin <= 25 ? 6 : margin <= 45 ? 3 : 1.5;
        score += u.utility * weight;
      } else if (lo !== undefined) {
        const margin = Math.max(1, cur - lo);
        const weight = margin <= 30 ? 6 : margin <= 50 ? 3 : 1.5;
        score += u.utility * weight;
      } else if (def?.max === undefined) {
        // Unbounded stat (e.g. wealth)
        score += u.utility * (cur < 100 ? 0.35 : 0.12);
      } else {
        score += u.utility * 0.8;
      }
    } else if (effect.op === "add_item") {
      score += 12;
    } else if (effect.op === "npc_spawn") {
      score += 10;
    }
  }
  return score;
}

function stripTimePredicates(pred: Predicate): Predicate | null {
  if (pred.op === "cmp_phase" || pred.op === "tick_between") return null;
  if (pred.op === "and") {
    const kept: Predicate[] = [];
    for (const child of pred.predicates) {
      const cleaned = stripTimePredicates(child);
      if (cleaned) kept.push(cleaned);
    }
    if (kept.length === 0) return null;
    if (kept.length === 1) return kept[0] ?? null;
    return { op: "and", predicates: kept };
  }
  return pred;
}

function projectStateForSmartHuman(
  effects: ReadonlyArray<Action["effects"][number]>,
  state: GameState,
  globalChunk: GlobalChunk,
): GameState {
  const stats = { ...state.stats };
  const axes = { ...state.axes };
  const flags = new Set(state.flags);
  const inventory = { ...state.inventory };
  let age = state.age;
  for (const effect of effects) {
    if (effect.op === "stat_delta") {
      const def = globalChunk.stats.find((s) => s.id === effect.stat);
      const next = (stats[effect.stat] ?? def?.initial ?? 0) + effect.delta;
      stats[effect.stat] =
        def !== undefined
          ? Math.max(def.min, def.max !== undefined ? Math.min(def.max, next) : next)
          : next;
    } else if (effect.op === "stat_set") {
      stats[effect.stat] = effect.value;
    } else if (effect.op === "axis_delta") {
      const def = globalChunk.axes.find((a) => a.id === effect.axis);
      const next = (axes[effect.axis] ?? def?.initial ?? 0) + effect.delta;
      axes[effect.axis] = def ? Math.max(def.min, Math.min(def.max, next)) : next;
    } else if (effect.op === "set_flag") {
      flags.add(effect.flag);
    } else if (effect.op === "clear_flag") {
      flags.delete(effect.flag);
    } else if (effect.op === "add_item") {
      inventory[effect.item] = (inventory[effect.item] ?? 0) + (effect.qty ?? 1);
    } else if (effect.op === "age_delta" && age !== undefined) {
      age += effect.delta;
    }
  }
  return {
    ...state,
    stats,
    axes,
    flags: [...flags],
    inventory,
    ...(age !== undefined ? { age } : {}),
  };
}

function scoreSmartHumanEffects(
  effects: ReadonlyArray<Action["effects"][number]>,
  state: GameState,
  globalChunk: GlobalChunk,
  isFocus: boolean,
): number {
  const danger = inferDangerStats(globalChunk);
  if (isImmediatelyLethal(effects, state, globalChunk, danger)) {
    return -10_000;
  }

  let score = 0;

  // Compound death-ending trap avoidance (world-agnostic: inspects `and` death triggers)
  const projected = projectStateForSmartHuman(effects, state, globalChunk);
  for (const ending of globalChunk.endings) {
    if (ending.category !== "death" || !ending.trigger || ending.trigger.op !== "and") continue;
    const stripped = stripTimePredicates(ending.trigger);
    if (!stripped) continue;
    const beforeInTrap = evaluatePredicate(stripped, state);
    const afterInTrap = evaluatePredicate(stripped, projected);
    if (!beforeInTrap && afterInTrap) {
      score -= 3_000;
    } else if (beforeInTrap && !afterInTrap) {
      score += 2_500;
    } else if (beforeInTrap && afterInTrap) {
      score -= 120;
    }
  }

  const mortality = globalChunk.age?.mortality;
  const elderApproach =
    mortality !== undefined && state.age !== undefined && state.age >= mortality.startAge - 8;
  const elderVitalityStat = mortality?.healthStatId;
  const elderHighThreshold = mortality?.highHealthThreshold;
  const needsElderVitality =
    elderApproach &&
    elderVitalityStat !== undefined &&
    elderHighThreshold !== undefined &&
    (state.stats[elderVitalityStat] ?? 50) < elderHighThreshold + 6;

  for (const effect of effects) {
    const u = getSignedUtilityDelta(effect, state, globalChunk, danger);
    if (u !== null) {
      const def = globalChunk.stats.find((s) => s.id === u.stat);
      const cur = state.stats[u.stat] ?? def?.initial ?? 0;
      const hi = danger.upperDeath.get(u.stat);
      const lo = danger.lowerDeath.get(u.stat);

      if (needsElderVitality && u.stat === elderVitalityStat) {
        score += u.utility * (isFocus ? 8 : 6);
      } else if (hi !== undefined) {
        const margin = Math.max(1, hi - cur);
        const weight = margin <= 20 ? 8 : margin <= 40 ? 4 : margin <= 55 ? 2 : 1.0;
        score += u.utility * weight;
      } else if (lo !== undefined) {
        const margin = Math.max(1, cur - lo);
        const weight = margin <= 25 ? 8 : margin <= 45 ? 4 : 1.2;
        score += u.utility * weight;
      } else if (def?.max === undefined) {
        if (isFocus && cur + u.rawDelta < 0) {
          score -= 200;
        } else {
          const scale = cur < 40 ? 0.65 : cur < 200 ? 0.25 : 0.08;
          score += u.utility * scale;
        }
      } else {
        score += u.utility * 0.6;
      }
    } else if (effect.op === "age_delta" && elderApproach) {
      score -= effect.delta * 6;
    } else if (effect.op === "add_item") {
      score += (state.inventory[effect.item] ?? 0) === 0 ? 9 : 3;
    } else if (effect.op === "npc_spawn") {
      score += 8;
    } else if (effect.op === "set_flag" && !state.flags.includes(effect.flag)) {
      score += 4;
    } else if (effect.op === "add_milestone" && !state.milestones.includes(effect.milestoneId)) {
      score += 5;
    } else if (effect.op === "npc_delta") {
      score += effect.affinityDelta * 0.3;
    } else if (effect.op === "axis_delta") {
      score += Math.abs(effect.delta) * 0.15;
    }
  }
  return score;
}

function scoreExplorerNovelty(action: Action, state: GameState): number {
  let score = 0;
  for (const effect of action.effects) {
    if (effect.op === "set_flag" && !state.flags.includes(effect.flag)) score += 10;
    else if (effect.op === "add_item" && (state.inventory[effect.item] ?? 0) === 0) score += 10;
    else if (
      effect.op === "npc_spawn" &&
      !Object.values(state.cast ?? {}).some(
        (npc) => npc.templateId === effect.templateId && npc.status === "alive",
      )
    )
      score += 10;
    else if (effect.op === "add_milestone" && !state.milestones.includes(effect.milestoneId))
      score += 4;
    else if (effect.op === "stat_set" && state.stats[effect.stat] !== effect.value) score += 6;
    else if (effect.op === "axis_delta" && Math.abs(effect.delta) > 0) score += 2;
  }
  return score;
}

function pickActionForStrategy(
  strategy: BotStrategy,
  actions: ReadonlyArray<Action>,
  state: GameState,
  globalChunk: GlobalChunk,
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
        score = scorePositiveStatDelta(action, state, globalChunk);
        break;
      case "reckless":
        score = scoreNegativeStatMagnitude(action, state, globalChunk);
        break;
      case "cautious":
        score = scoreCautiousEffects(action.effects, state, globalChunk);
        break;
      case "explorer":
        score = scoreExplorerNovelty(action, state);
        break;
      case "smart_human":
        score = scoreSmartHumanEffects(action.effects, state, globalChunk, false);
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

function isHealthCritical(state: GameState, globalChunk: GlobalChunk): boolean {
  const danger = inferDangerStats(globalChunk);
  for (const stat of globalChunk.stats) {
    if (stat.max === undefined) continue;
    if (stat.displayMode === "badge" || stat.displayMode === "hidden") continue;
    const span = stat.max - stat.min;
    if (span <= 0) continue;
    const val = state.stats[stat.id] ?? stat.initial;
    const hi = danger.upperDeath.get(stat.id);
    if (hi !== undefined) {
      if (hi - val <= span * 0.25) return true;
    } else if ((val - stat.min) / span <= 0.25) {
      return true;
    }
  }
  return false;
}

function pickFocusModeForStrategy(
  strategy: BotStrategy,
  state: GameState,
  globalChunk: GlobalChunk,
  botRng: SeededRNG,
  focusVisitsInRun: ReadonlyMap<string, number>,
): FocusMode | null {
  const focusLoop = globalChunk.focusLoop;
  if (!focusLoop) return null;

  const eligible = focusLoop.modes.filter(
    (m) => m.condition === undefined || evaluatePredicate(m.condition, state),
  );
  if (eligible.length === 0) return null;
  if (eligible.length === 1 || strategy === "random") {
    return eligible[botRng.nextInt(eligible.length)] ?? null;
  }

  const danger = inferDangerStats(globalChunk);
  let bestScore = Number.NEGATIVE_INFINITY;
  let tied: FocusMode[] = [];
  for (const mode of eligible) {
    let score = 0;
    if (strategy === "explorer") {
      score = -(focusVisitsInRun.get(mode.id) ?? 0);
    } else if (strategy === "greedy") {
      if (isImmediatelyLethal(mode.effects, state, globalChunk, danger)) {
        score = -10_000;
      } else {
        for (const e of mode.effects) {
          const u = getSignedUtilityDelta(e, state, globalChunk, danger);
          if (u !== null) {
            const def = globalChunk.stats.find((s) => s.id === u.stat);
            const scale = def?.max === undefined ? 0.25 : 1;
            if (u.utility > 0) score += u.utility * scale;
            else if (danger.upperDeath.has(u.stat) || danger.lowerDeath.has(u.stat)) {
              score += u.utility * 0.5;
            }
          } else if (e.op === "axis_delta" && e.delta > 0) {
            score += e.delta * 0.5;
          }
        }
      }
    } else if (strategy === "reckless") {
      for (const e of mode.effects) {
        if (e.op === "stat_delta") score += Math.abs(e.delta);
        else if (e.op === "axis_delta") score += Math.abs(e.delta);
      }
      score += (mode.interruptChance ?? focusLoop.defaultInterruptChance) * 10;
    } else if (strategy === "cautious") {
      score = scoreCautiousEffects(mode.effects, state, globalChunk);
    } else if (strategy === "smart_human") {
      score = scoreSmartHumanEffects(mode.effects, state, globalChunk, true);
    }
    if (score > bestScore) {
      bestScore = score;
      tied = [mode];
    } else if (score === bestScore) {
      tied.push(mode);
    }
  }
  return tied[botRng.nextInt(tied.length)] ?? eligible[0] ?? null;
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
    }
  | {
      kind: "focus_tick";
      turn: number;
      phase: number;
      tick: number;
      focusTicks: number;
      focusId: string;
      logKey: string;
      interrupted: boolean;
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
  const personaIndices = identityPool
    ? rollPersonaIndices(trace.seed, identityPool, manifest.defaultLocale)
    : undefined;
  const initialState = createInitialState(
    globalChunk,
    manifest,
    trace.seed,
    personaIndices,
    identityPool,
  );

  const storyletById = new Map<string, Storylet>();
  for (const s of globalChunk.globalStorylets) storyletById.set(s.id, s);
  for (const ch of Object.values(chunks)) {
    for (const s of ch.storylets) storyletById.set(s.id, s);
  }

  let state: GameState = { ...initialState, loadedChunkIds: hydrateChunks(manifest, initialState) };
  let ending = evaluateEndingOrMaxPhase(state, globalChunk);
  let currentStorylet: Storylet | null = null;
  if (!ending) {
    const selected = bindInitialStorylet(state, globalChunk, chunks);
    state = selected.state;
    currentStorylet = selected.storylet;
  }

  const turns: ReplayedTurn[] = [];

  for (const step of trace.choiceTrace) {
    if (ending) break;

    const focusId = parseFocusToken(step);
    if (focusId !== null) {
      const stage1 = advanceFocusTick(state, focusId, globalChunk);
      if (!stage1.ok) break;
      const stateBefore = state;
      if (stage1.triggeredEnding) {
        state = withActiveStorylet(stage1.candidateState, undefined, undefined);
        ending = stage1.triggeredEnding;
        currentStorylet = null;
        turns.push({
          kind: "focus_tick",
          turn: stateBefore.turn,
          phase: stage1.journalEntry.phase,
          tick: stage1.journalEntry.tick,
          focusTicks: stage1.journalEntry.focusTicks,
          focusId,
          logKey: stage1.journalEntry.logKey,
          interrupted: false,
          stateBefore,
          stateAfter: state,
        });
        break;
      }
      const hydratedIds = hydrateChunks(manifest, stage1.candidateState);
      const hydratedCandidate: GameState = {
        ...stage1.candidateState,
        loadedChunkIds: hydratedIds,
      };
      const loaded = collectLoadedStorylets(globalChunk, chunks, hydratedIds);
      const stage2 = resolveFocusInterrupt(
        hydratedCandidate,
        focusId,
        globalChunk,
        loaded,
        SeededRNG.fromState(hydratedCandidate.rngState),
      );
      state = stage2.state;
      currentStorylet = stage2.storyletId ? (storyletById.get(stage2.storyletId) ?? null) : null;
      turns.push({
        kind: "focus_tick",
        turn: stateBefore.turn,
        phase: stage1.journalEntry.phase,
        tick: stage1.journalEntry.tick,
        focusTicks: stage1.journalEntry.focusTicks,
        focusId,
        logKey: stage1.journalEntry.logKey,
        interrupted: stage2.interrupted,
        stateBefore,
        stateAfter: state,
      });
      continue;
    }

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
      ending = res.triggeredEnding ?? evaluateEndingOrMaxPhase(state, globalChunk);
      if (!ending) {
        state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
      } else {
        currentStorylet = null;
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
    const { nextState: rawNext } = applyEffects(
      stateBefore,
      action.effects,
      action.timeCost,
      globalChunk,
      storylet.id,
      identityPool,
      manifest.defaultLocale,
    );
    const reconciled = reconcileActiveFocus(rawNext, globalChunk);
    const nextState: GameState =
      reconciled !== undefined ? { ...rawNext, activeFocusId: reconciled } : rawNext;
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
    ending = evaluateEndingOrMaxPhase(state, globalChunk);
    if (!ending) {
      state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
      if (globalChunk.focusLoop) {
        state = withActiveStorylet(state, undefined, undefined);
        currentStorylet = null;
      } else {
        const selected = bindNextStoryletClassic(state, globalChunk, chunks);
        state = selected.state;
        currentStorylet = selected.storylet;
      }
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
  maxStoryletTurns?: number;
  maxFocusTicks?: number;
}

export function replayRun(bundle: WorldBundleData, options: ReplayRunOptions): ReplayTrace {
  const { manifest, globalChunk, chunks, identityPool } = bundle;
  const strategy: BotStrategy = options.strategy ?? "random";
  const maxStoryletTurns = options.maxStoryletTurns ?? options.maxTurns ?? 100;
  const maxFocusTicks = options.maxFocusTicks ?? 240;
  const botRng = new SeededRNG(options.seed ^ 0x9e3779b9);

  const storyletById = new Map<string, Storylet>();
  for (const s of globalChunk.globalStorylets) storyletById.set(s.id, s);
  for (const ch of Object.values(chunks)) {
    for (const s of ch.storylets) storyletById.set(s.id, s);
  }

  const personaIndices = identityPool
    ? rollPersonaIndices(options.seed, identityPool, manifest.defaultLocale)
    : undefined;
  let state = createInitialState(globalChunk, manifest, options.seed, personaIndices, identityPool);
  state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
  let finishedEnding = evaluateEndingOrMaxPhase(state, globalChunk);
  let currentStorylet: Storylet | null = null;
  if (!finishedEnding) {
    const selected = bindInitialStorylet(state, globalChunk, chunks);
    state = selected.state;
    currentStorylet = selected.storylet;
    if (!currentStorylet && !globalChunk.focusLoop) {
      finishedEnding = getFallbackEnding(globalChunk);
    }
  }

  const choiceTrace: string[] = [];
  const turns: ReplayTurn[] = [];
  const visitedCastActions = new Set<string>();
  const focusVisitsInRun = new Map<string, number>();
  let stickyFocusId: string | null = null;
  let stickyRemaining = 0;
  let stickyPhase = state.phase;
  let choiceIdx = 0;

  let turnCount = 0;
  let focusTickCount = 0;
  while (!finishedEnding && turnCount < maxStoryletTurns && focusTickCount < maxFocusTicks) {
    if (options.choices && choiceIdx < options.choices.length) {
      const requested = options.choices[choiceIdx++] as string;
      const focusId = parseFocusToken(requested);
      if (focusId !== null) {
        const stage1 = advanceFocusTick(state, focusId, globalChunk);
        if (!stage1.ok) {
          throw new Error(
            `Invalid or unavailable focus tick "${requested}" (${stage1.reason}) at phase ${state.phase}.`,
          );
        }
        focusTickCount++;
        choiceTrace.push(`focus:${focusId}`);
        if (stage1.triggeredEnding) {
          state = withActiveStorylet(stage1.candidateState, undefined, undefined);
          finishedEnding = stage1.triggeredEnding;
          currentStorylet = null;
          turns.push({
            kind: "focus_tick",
            turn: state.turn,
            phase: state.phase,
            tick: state.tick,
            focusTicks: stage1.journalEntry.focusTicks,
            focusId,
            interrupted: false,
            predicateChecks: [],
            statsAfter: { ...state.stats },
            axesAfter: { ...state.axes },
          });
          break;
        }
        const hydratedIds = hydrateChunks(manifest, stage1.candidateState);
        const hydratedCandidate: GameState = {
          ...stage1.candidateState,
          loadedChunkIds: hydratedIds,
        };
        const loaded = collectLoadedStorylets(globalChunk, chunks, hydratedIds);
        const stage2 = resolveFocusInterrupt(
          hydratedCandidate,
          focusId,
          globalChunk,
          loaded,
          SeededRNG.fromState(hydratedCandidate.rngState),
        );
        state = stage2.state;
        currentStorylet = stage2.storyletId ? (storyletById.get(stage2.storyletId) ?? null) : null;
        turns.push({
          kind: "focus_tick",
          turn: state.turn,
          phase: state.phase,
          tick: state.tick,
          focusTicks: stage1.journalEntry.focusTicks,
          focusId,
          interrupted: stage2.interrupted,
          ...(stage2.storyletId ? { storyletId: stage2.storyletId } : {}),
          predicateChecks: [],
          statsAfter: { ...state.stats },
          axesAfter: { ...state.axes },
        });
        continue;
      }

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
        finishedEnding =
          res.triggeredEnding ?? evaluateEndingOrMaxPhase(res.nextState, globalChunk);
        state = finishedEnding
          ? res.nextState
          : { ...res.nextState, loadedChunkIds: hydrateChunks(manifest, res.nextState) };
        continue;
      }

      if (!currentStorylet) {
        throw new Error(
          `Cannot apply story choice "${requested}" while in focus-idle at phase ${state.phase}.`,
        );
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

      const { nextState: rawNext } = applyEffects(
        state,
        chosen.effects,
        chosen.timeCost,
        globalChunk,
        storylet.id,
        identityPool,
        manifest.defaultLocale,
      );
      const reconciled = reconcileActiveFocus(rawNext, globalChunk);
      const nextState: GameState =
        reconciled !== undefined ? { ...rawNext, activeFocusId: reconciled } : rawNext;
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

      finishedEnding = evaluateEndingOrMaxPhase(nextState, globalChunk);
      if (finishedEnding) {
        state = nextState;
        currentStorylet = null;
      } else {
        const hydrated: GameState = {
          ...nextState,
          loadedChunkIds: hydrateChunks(manifest, nextState),
        };
        if (globalChunk.focusLoop) {
          state = withActiveStorylet(hydrated, undefined, undefined);
          currentStorylet = null;
        } else {
          const selected = bindNextStoryletClassic(hydrated, globalChunk, chunks);
          state = selected.state;
          currentStorylet = selected.storylet;
        }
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
      finishedEnding = res.triggeredEnding ?? evaluateEndingOrMaxPhase(res.nextState, globalChunk);
      state = finishedEnding
        ? res.nextState
        : { ...res.nextState, loadedChunkIds: hydrateChunks(manifest, res.nextState) };
    }
    if (finishedEnding) break;

    if (!currentStorylet) {
      if (!globalChunk.focusLoop) {
        finishedEnding = getFallbackEnding(globalChunk);
        break;
      }
      // Focus-idle tick with sticky horizon
      const stickyMode = stickyFocusId
        ? globalChunk.focusLoop.modes.find((m) => m.id === stickyFocusId)
        : undefined;
      const stickyValid =
        stickyMode !== undefined &&
        stickyRemaining > 0 &&
        stickyPhase === state.phase &&
        !isHealthCritical(state, globalChunk) &&
        (stickyMode.condition === undefined || evaluatePredicate(stickyMode.condition, state));

      let chosenFocusId: string;
      if (stickyValid && stickyMode) {
        chosenFocusId = stickyMode.id;
        stickyRemaining--;
      } else {
        const picked = pickFocusModeForStrategy(
          strategy,
          state,
          globalChunk,
          botRng,
          focusVisitsInRun,
        );
        chosenFocusId = picked?.id ?? globalChunk.focusLoop.defaultFocusId;
        const remainingInPhase = Math.max(1, globalChunk.ticksPerPhase - state.tick);
        stickyFocusId = chosenFocusId;
        stickyPhase = state.phase;
        stickyRemaining =
          strategy === "smart_human" ? 0 : Math.max(0, Math.min(3, remainingInPhase) - 1);
      }

      const stage1 = advanceFocusTick(state, chosenFocusId, globalChunk);
      if (!stage1.ok) {
        finishedEnding = getFallbackEnding(globalChunk);
        break;
      }
      focusTickCount++;
      focusVisitsInRun.set(chosenFocusId, (focusVisitsInRun.get(chosenFocusId) ?? 0) + 1);
      choiceTrace.push(`focus:${chosenFocusId}`);

      if (stage1.triggeredEnding) {
        state = withActiveStorylet(stage1.candidateState, undefined, undefined);
        finishedEnding = stage1.triggeredEnding;
        currentStorylet = null;
        turns.push({
          kind: "focus_tick",
          turn: state.turn,
          phase: state.phase,
          tick: state.tick,
          focusTicks: stage1.journalEntry.focusTicks,
          focusId: chosenFocusId,
          interrupted: false,
          predicateChecks: [],
          statsAfter: { ...state.stats },
          axesAfter: { ...state.axes },
        });
        break;
      }
      const hydratedIds = hydrateChunks(manifest, stage1.candidateState);
      const hydratedCandidate: GameState = {
        ...stage1.candidateState,
        loadedChunkIds: hydratedIds,
      };
      const loaded = collectLoadedStorylets(globalChunk, chunks, hydratedIds);
      const stage2 = resolveFocusInterrupt(
        hydratedCandidate,
        chosenFocusId,
        globalChunk,
        loaded,
        SeededRNG.fromState(hydratedCandidate.rngState),
      );
      state = stage2.state;
      currentStorylet = stage2.storyletId ? (storyletById.get(stage2.storyletId) ?? null) : null;
      turns.push({
        kind: "focus_tick",
        turn: state.turn,
        phase: state.phase,
        tick: state.tick,
        focusTicks: stage1.journalEntry.focusTicks,
        focusId: chosenFocusId,
        interrupted: stage2.interrupted,
        ...(stage2.storyletId ? { storyletId: stage2.storyletId } : {}),
        predicateChecks: [],
        statsAfter: { ...state.stats },
        axesAfter: { ...state.axes },
      });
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

    const chosen = pickActionForStrategy(strategy, eligibleActions, state, globalChunk, botRng);
    const predicateChecks = storylet.actions.map((a) => ({
      expr: a.condition ? JSON.stringify(a.condition) : "true",
      passed: a.condition === undefined || evaluatePredicate(a.condition, state),
    }));

    const { nextState: rawNext } = applyEffects(
      state,
      chosen.effects,
      chosen.timeCost,
      globalChunk,
      storylet.id,
      identityPool,
      manifest.defaultLocale,
    );
    const reconciled = reconcileActiveFocus(rawNext, globalChunk);
    const nextState: GameState =
      reconciled !== undefined ? { ...rawNext, activeFocusId: reconciled } : rawNext;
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

    finishedEnding = evaluateEndingOrMaxPhase(nextState, globalChunk);
    if (finishedEnding) {
      state = nextState;
      currentStorylet = null;
    } else {
      const hydrated: GameState = {
        ...nextState,
        loadedChunkIds: hydrateChunks(manifest, nextState),
      };
      if (globalChunk.focusLoop) {
        state = withActiveStorylet(hydrated, undefined, undefined);
        currentStorylet = null;
      } else {
        const selected = bindNextStoryletClassic(hydrated, globalChunk, chunks);
        state = selected.state;
        currentStorylet = selected.storylet;
      }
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
  const activeStrategies: BotStrategy[] =
    options.strategies && options.strategies.length > 0
      ? [...new Set(options.strategies)]
      : [...BOT_STRATEGIES];
  const runsPerStrategy =
    options.runsPerStrategy ??
    (options.totalRuns !== undefined
      ? Math.max(1, Math.ceil(options.totalRuns / activeStrategies.length))
      : 50);
  const maxStoryletTurns = options.maxStoryletTurns ?? options.maxTurns ?? 100;
  const maxFocusTicks = options.maxFocusTicks ?? 240;
  const baseSeed = options.baseSeed ?? 1000;
  const winRateBand = options.winRateBand;
  const maxEndingShareCap = options.maxEndingShare ?? 0.3;
  const minStoryletsPerChunk = options.minStoryletsPerChunk ?? 5;

  const { manifest, globalChunk, chunks, identityPool } = bundle;
  const storyletById = new Map<string, Storylet>();
  for (const s of globalChunk.globalStorylets) storyletById.set(s.id, s);
  for (const ch of Object.values(chunks)) {
    for (const s of ch.storylets) storyletById.set(s.id, s);
  }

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

  const archetypeCoverage: Record<string, CollectibleCoverage> = {};
  for (const arch of globalChunk.archetypes) {
    archetypeCoverage[arch.id] = { hits: 0, share: 0, secret: Boolean(arch.secret) };
  }

  const milestoneCoverage: Record<string, CollectibleCoverage> = {};
  for (const m of globalChunk.milestones) {
    milestoneCoverage[m.id] = { hits: 0, share: 0, secret: Boolean(m.secret) };
  }

  const focusVisits: Record<string, number> = {};
  for (const m of globalChunk.focusLoop?.modes ?? []) {
    focusVisits[m.id] = 0;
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
  const strategyBreakdown: Record<string, StrategyBreakdown> = {};

  for (let sIdx = 0; sIdx < activeStrategies.length; sIdx++) {
    const strategy = activeStrategies[sIdx] as BotStrategy;
    let stratRuns = 0;
    let stratWins = 0;
    let stratSoftLocks = 0;
    let stratTurns = 0;
    const stratEndingHits: Record<string, number> = {};
    for (let r = 0; r < runsPerStrategy; r++) {
      if (options.totalRuns !== undefined && totalRuns >= options.totalRuns) break;
      totalRuns++;
      stratRuns++;
      const seed = baseSeed + sIdx * 100_000 + r;
      const personaIndices = identityPool
        ? rollPersonaIndices(seed, identityPool, manifest.defaultLocale)
        : undefined;
      let state = createInitialState(globalChunk, manifest, seed, personaIndices, identityPool);
      const botRng = new SeededRNG(seed ^ 0x9e3779b9);
      const choiceTrace: string[] = [];
      const visitedInRun = new Set<string>();
      const visitedCastActions = new Set<string>();
      const focusVisitsInRun = new Map<string, number>();
      let stickyFocusId: string | null = null;
      let stickyRemaining = 0;
      let stickyPhase = state.phase;

      state = { ...state, loadedChunkIds: hydrateChunks(manifest, state) };
      let finishedEnding = evaluateEndingOrMaxPhase(state, globalChunk);
      let currentStorylet: Storylet | null = null;
      if (!finishedEnding) {
        const selected = bindInitialStorylet(state, globalChunk, chunks);
        state = selected.state;
        currentStorylet = selected.storylet;
        if (!currentStorylet && !globalChunk.focusLoop) {
          finishedEnding = getFallbackEnding(globalChunk);
        }
      }

      let turnsTaken = 0;
      let focusTicksTaken = 0;
      while (!finishedEnding && turnsTaken < maxStoryletTurns && focusTicksTaken < maxFocusTicks) {
        // Sample 0..2 valid off-storylet commands within phase budgets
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
          finishedEnding =
            res.triggeredEnding ?? evaluateEndingOrMaxPhase(res.nextState, globalChunk);
          state = finishedEnding
            ? res.nextState
            : { ...res.nextState, loadedChunkIds: hydrateChunks(manifest, res.nextState) };
        }
        if (finishedEnding) break;

        if (!currentStorylet) {
          if (!globalChunk.focusLoop) {
            finishedEnding = getFallbackEnding(globalChunk);
            break;
          }
          const stickyMode = stickyFocusId
            ? globalChunk.focusLoop.modes.find((m) => m.id === stickyFocusId)
            : undefined;
          const stickyValid =
            stickyMode !== undefined &&
            stickyRemaining > 0 &&
            stickyPhase === state.phase &&
            !isHealthCritical(state, globalChunk) &&
            (stickyMode.condition === undefined || evaluatePredicate(stickyMode.condition, state));

          let chosenFocusId: string;
          if (stickyValid && stickyMode) {
            chosenFocusId = stickyMode.id;
            stickyRemaining--;
          } else {
            const picked = pickFocusModeForStrategy(
              strategy,
              state,
              globalChunk,
              botRng,
              focusVisitsInRun,
            );
            chosenFocusId = picked?.id ?? globalChunk.focusLoop.defaultFocusId;
            const remainingInPhase = Math.max(1, globalChunk.ticksPerPhase - state.tick);
            stickyFocusId = chosenFocusId;
            stickyPhase = state.phase;
            stickyRemaining =
              strategy === "smart_human" ? 0 : Math.max(0, Math.min(3, remainingInPhase) - 1);
          }

          const stage1 = advanceFocusTick(state, chosenFocusId, globalChunk);
          if (!stage1.ok) {
            finishedEnding = getFallbackEnding(globalChunk);
            break;
          }
          focusTicksTaken++;
          focusVisits[chosenFocusId] = (focusVisits[chosenFocusId] ?? 0) + 1;
          focusVisitsInRun.set(chosenFocusId, (focusVisitsInRun.get(chosenFocusId) ?? 0) + 1);
          choiceTrace.push(`focus:${chosenFocusId}`);

          if (stage1.triggeredEnding) {
            state = withActiveStorylet(stage1.candidateState, undefined, undefined);
            finishedEnding = stage1.triggeredEnding;
            currentStorylet = null;
            break;
          }

          const hydratedIds = hydrateChunks(manifest, stage1.candidateState);
          const hydratedCandidate: GameState = {
            ...stage1.candidateState,
            loadedChunkIds: hydratedIds,
          };
          const loaded = collectLoadedStorylets(globalChunk, chunks, hydratedIds);
          const stage2 = resolveFocusInterrupt(
            hydratedCandidate,
            chosenFocusId,
            globalChunk,
            loaded,
            SeededRNG.fromState(hydratedCandidate.rngState),
          );
          state = stage2.state;
          currentStorylet = stage2.storyletId
            ? (storyletById.get(stage2.storyletId) ?? null)
            : null;
          continue;
        }

        const storylet = currentStorylet;
        storyletVisits[storylet.id] = (storyletVisits[storylet.id] ?? 0) + 1;
        totalSteps++;
        if (visitedInRun.has(storylet.id)) repeatedSteps++;
        else visitedInRun.add(storylet.id);

        const eligibleActions = storylet.actions.filter(
          (a) => a.condition === undefined || evaluatePredicate(a.condition, state),
        );
        if (eligibleActions.length === 0) {
          finishedEnding = getFallbackEnding(globalChunk);
          break;
        }
        const action = pickActionForStrategy(strategy, eligibleActions, state, globalChunk, botRng);
        choiceTrace.push(`story:${storylet.id}:${action.id}`);

        const { nextState: rawNext } = applyEffects(
          state,
          action.effects,
          action.timeCost,
          globalChunk,
          storylet.id,
          identityPool,
          manifest.defaultLocale,
        );
        const reconciled = reconcileActiveFocus(rawNext, globalChunk);
        const nextState: GameState =
          reconciled !== undefined ? { ...rawNext, activeFocusId: reconciled } : rawNext;
        turnsTaken++;
        finishedEnding = evaluateEndingOrMaxPhase(nextState, globalChunk);
        if (finishedEnding) {
          state = nextState;
          currentStorylet = null;
          break;
        }
        const hydrated: GameState = {
          ...nextState,
          loadedChunkIds: hydrateChunks(manifest, nextState),
        };
        if (globalChunk.focusLoop) {
          state = withActiveStorylet(hydrated, undefined, undefined);
          currentStorylet = null;
        } else {
          const selected = bindNextStoryletClassic(hydrated, globalChunk, chunks);
          state = selected.state;
          currentStorylet = selected.storylet;
        }
      }

      totalTurns += turnsTaken;
      stratTurns += turnsTaken;
      if (!finishedEnding) {
        softLockCount++;
        stratSoftLocks++;
        const trace: ReplayTrace = { seed, strategy, choiceTrace };
        if (sampleTraces.length < 10) sampleTraces.push(trace);
        if (softLockCount <= 3) {
          const hitFocusCap = focusTicksTaken >= maxFocusTicks;
          diagnostics.push({
            severity: "error",
            tier: 3,
            code: hitFocusCap ? "FOCUS_TICK_BUDGET_EXCEEDED" : "MONTE_CARLO_SOFT_LOCK",
            message: hitFocusCap
              ? `Run hit maxFocusTicks (${maxFocusTicks}) without reaching an ending.`
              : `Run hit maxStoryletTurns (${maxStoryletTurns}) without reaching an ending.`,
            replayTrace: trace,
          });
        }
      } else {
        stratEndingHits[finishedEnding.id] = (stratEndingHits[finishedEnding.id] ?? 0) + 1;
        if (finishedEnding.category === "rescue" || finishedEnding.category === "secret") {
          winCount++;
          stratWins++;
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
        const arch = evaluateArchetype(state, globalChunk);
        const archEntry = arch ? archetypeCoverage[arch.id] : undefined;
        if (archEntry) {
          archEntry.hits++;
        }
        const earnedSet = new Set(state.milestones);
        for (const mId of earnedSet) {
          const mEntry = milestoneCoverage[mId];
          if (mEntry) {
            mEntry.hits++;
          }
        }
      }
    }
    let topEndingId: string | undefined;
    let topHits = -1;
    for (const [eid, hits] of Object.entries(stratEndingHits)) {
      if (hits > topHits) {
        topHits = hits;
        topEndingId = eid;
      }
    }
    strategyBreakdown[strategy] = {
      strategy,
      runs: stratRuns,
      winCount: stratWins,
      winRate: stratRuns > 0 ? stratWins / stratRuns : 0,
      softLockCount: stratSoftLocks,
      avgTurns: stratRuns > 0 ? stratTurns / stratRuns : 0,
      ...(topEndingId !== undefined ? { topEndingId } : {}),
      endingHits: stratEndingHits,
    };
  }

  for (const cov of Object.values(archetypeCoverage)) {
    cov.share = totalRuns > 0 ? cov.hits / totalRuns : 0;
  }
  for (const cov of Object.values(milestoneCoverage)) {
    cov.share = totalRuns > 0 ? cov.hits / totalRuns : 0;
  }

  let maxObservedEndingShare = 0;
  const unreachableNonSecretEndings: string[] = [];
  const overRepresentedEndings: string[] = [];
  const bridgeBriefs: BridgeBrief[] = [];
  const isFullStrategySweep = activeStrategies.length >= BOT_STRATEGIES.length;
  const chunkIds = Object.keys(chunks);
  const lastChunkId = chunkIds[chunkIds.length - 1] ?? manifest.initialChunkId;

  for (const ending of globalChunk.endings) {
    const cov = endingCoverage[ending.id];
    if (!cov) continue;
    cov.share = totalRuns > 0 ? cov.hits / totalRuns : 0;
    if (cov.share > maxObservedEndingShare) maxObservedEndingShare = cov.share;

    if (isFullStrategySweep && cov.hits === 0 && !ending.secret) {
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

    if (isFullStrategySweep && cov.share > maxEndingShareCap) {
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
  if (
    isFullStrategySweep &&
    winRateBand &&
    (winRate < winRateBand.min || winRate > winRateBand.max)
  ) {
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
    if (isFullStrategySweep && visits === 0) {
      diagnostics.push({
        severity: "warning",
        tier: 2,
        code: "UNREACHABLE_CHUNK",
        chunkId,
        message: `Chunk "${chunkId}" received 0 visits across ${totalRuns} Monte Carlo runs.`,
      });
    }
  }
  if (
    isFullStrategySweep &&
    globalChunk.maxPhase >= 2 &&
    totalRuns > 0 &&
    phase1DeathTerminations / totalRuns > 0.8
  ) {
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
    strategies: activeStrategies,
    strategyBreakdown,
    winCount,
    winRate,
    softLockCount,
    avgTurns: totalRuns > 0 ? totalTurns / totalRuns : 0,
    maxEndingShare: maxObservedEndingShare,
    endingCoverage,
    archetypeCoverage,
    milestoneCoverage,
    focusVisits,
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
