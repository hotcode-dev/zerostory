import type {
  AtomicEffect,
  Effect,
  GameState,
  GlobalChunk,
  IdentityPool,
  ItemDefinition,
  NpcCategory,
  NpcRecord,
  NpcStatus,
  PersonaIndices,
  PhaseActionCounts,
  StatDefinition,
  StatDisplayMode,
  WorldManifest,
} from "@zerostory/schema";
import { clampAge, rollInitialAge, rollNaturalMortality } from "./age.ts";
import { rollInitialCast, spawnNpcFromTemplate } from "./cast-resolver.ts";
import type { ChunkLoader } from "./chunk-loader.ts";
import { ENGINE_SCHEMA_VERSION } from "./constants.ts";
import {
  UNSAFE_KEYS,
  isNonNegativeInt,
  isPositiveInt,
  isRecord,
  isStringArray,
} from "./json-guards.ts";
import { evaluateEnding } from "./matcher.ts";
import { resolveAvailableNpcTarget } from "./npc-availability.ts";
import { evaluatePredicate } from "./predicate-eval.ts";
import { fnv1a32 } from "./rng.ts";
import type { StatView } from "./session.ts";

export { fnv1a32 };

export type HydrationStatus = "fresh" | "restored" | "reset_world_changed" | "invalid";

export interface StateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface StateDiffEntry {
  op: Effect["op"];
  target: string;
  before?: number | boolean | string;
  after?: number | boolean | string;
}

export interface TurnDelta {
  stats: Record<string, number>;
  axes: Record<string, number>;
  addedFlags: string[];
  removedFlags: string[];
  inventoryDeltas: Record<string, number>;
  castDeltas: Record<string, number>;
  addedMilestones: string[];
  phaseAdvanced: boolean;
  ageDelta?: number;
}

export interface ApplyEffectsResult {
  nextState: GameState;
  diffLog: StateDiffEntry[];
}

export interface OffStoryletMutation {
  atomicEffects: ReadonlyArray<AtomicEffect>;
  inventoryChanges?: ReadonlyArray<{ itemId: string; delta: number }>;
  overrideActiveNpcId?: string;
  phaseActionDelta?: { social?: number; item?: number };
  runActionKey?: string;
  npcCooldown?: { npcId: string; actionId: string };
}

export interface ApplyOffStoryletMutationResult {
  nextState: GameState;
  diffLog: StateDiffEntry[];
  turnDelta: TurnDelta;
}

export interface DeserializeResult {
  state: GameState;
  wasReset: boolean;
  hydrationStatus: HydrationStatus;
}

const VALID_NPC_CATEGORIES = new Set<NpcCategory>(["family", "friend", "partner", "pet"]);
const VALID_NPC_STATUSES = new Set<NpcStatus>(["alive", "departed", "deceased"]);

export function resolveStatPresentation(
  def: StatDefinition,
  state?: GameState,
): { labelKey: string; displayMode: StatDisplayMode } {
  const defaultDisplayMode: StatDisplayMode =
    def.displayMode ?? (def.max !== undefined ? "bar" : "value");
  if (state && def.labelRules && def.labelRules.length > 0) {
    for (const rule of def.labelRules) {
      if (evaluatePredicate(rule.condition, state)) {
        return {
          labelKey: rule.labelKey,
          displayMode: rule.displayMode ?? defaultDisplayMode,
        };
      }
    }
  }
  return {
    labelKey: def.labelKey,
    displayMode: defaultDisplayMode,
  };
}

/**
 * Build the localized `StatView[]` for a world's stats. Shared by live
 * `GameSession.getView()` and archived-run projection so the two stat-view
 * loops cannot drift. Skips hidden stats and resolves label/description/
 * displayMode through `resolveStatPresentation`.
 */
export function buildStatViews(
  globalChunk: GlobalChunk,
  state: GameState,
  loader: ChunkLoader,
): StatView[] {
  const views: StatView[] = [];
  for (const def of globalChunk.stats) {
    const { labelKey, displayMode } = resolveStatPresentation(def, state);
    if (displayMode === "hidden") continue;
    const description = def.descriptionKey
      ? loader.tryTranslate(def.descriptionKey, state)
      : undefined;
    views.push({
      id: def.id,
      label: loader.translate(labelKey, state),
      ...(description !== undefined ? { description } : {}),
      value: state.stats[def.id] ?? def.initial,
      min: def.min,
      ...(def.max !== undefined ? { max: def.max } : {}),
      displayMode,
    });
  }
  return views;
}

/**
 * Build the localized `StatView[]` for a world's axes (always bar-displayed).
 * Shared by live `GameSession.getView()` and archived-run projection so the two
 * axis-view loops cannot drift.
 */
export function buildAxisViews(
  globalChunk: GlobalChunk,
  state: GameState,
  loader: ChunkLoader,
): StatView[] {
  return globalChunk.axes.map((def) => {
    const description = def.descriptionKey
      ? loader.tryTranslate(def.descriptionKey, state)
      : undefined;
    return {
      id: def.id,
      label: loader.translate(def.labelKey, state),
      ...(description !== undefined ? { description } : {}),
      value: state.axes[def.id] ?? def.initial,
      min: def.min,
      max: def.max,
      displayMode: "bar",
    };
  });
}

export function advanceClock(
  clock: { phase: number; tick: number; phaseActionCounts?: PhaseActionCounts },
  timeCost: number,
  ticksPerPhase: number,
  phaseDelta = 0,
): {
  nextPhase: number;
  nextTick: number;
  phaseAdvanced: boolean;
  nextPhaseActionCounts?: PhaseActionCounts;
} {
  let nextTick = clock.tick + Math.max(0, Math.trunc(timeCost));
  let nextPhase = clock.phase;
  const safeTicksPerPhase = Math.max(1, Math.trunc(ticksPerPhase));
  while (nextTick >= safeTicksPerPhase) {
    nextTick -= safeTicksPerPhase;
    nextPhase += 1;
  }
  if (phaseDelta > 0) {
    nextPhase += Math.trunc(phaseDelta);
  }
  const phaseAdvanced = nextPhase > clock.phase;
  const nextPhaseActionCounts: PhaseActionCounts | undefined = phaseAdvanced
    ? { phase: nextPhase, socialUsed: 0, itemUsed: 0 }
    : clock.phaseActionCounts
      ? { ...clock.phaseActionCounts }
      : undefined;
  return {
    nextPhase,
    nextTick,
    phaseAdvanced,
    ...(nextPhaseActionCounts !== undefined ? { nextPhaseActionCounts } : {}),
  };
}

function clamp(value: number, min: number, max?: number): number {
  if (value < min) return min;
  if (max !== undefined && value > max) return max;
  return value;
}

export function getItemMaxStack(itemDef?: ItemDefinition): number {
  if (itemDef?.maxStack !== undefined) {
    return itemDef.maxStack;
  }
  return itemDef?.kind === "keepsake" ? 1 : 99;
}

export function getSaveKey(slugOrWorldId: string): string {
  return `zerostory:save:${slugOrWorldId}`;
}

export function cloneCast(
  cast: Record<string, NpcRecord> | undefined,
): Record<string, NpcRecord> | undefined {
  if (!cast) return undefined;
  const copy: Record<string, NpcRecord> = {};
  for (const [id, npc] of Object.entries(cast)) {
    copy[id] = {
      ...npc,
      traitIndices: [...npc.traitIndices],
      ...(npc.actionCooldowns ? { actionCooldowns: { ...npc.actionCooldowns } } : {}),
    };
  }
  return copy;
}

export function projectTurnDelta(
  diffLog: ReadonlyArray<StateDiffEntry>,
  globalChunk?: GlobalChunk,
  afterState?: GameState,
): TurnDelta {
  const delta: TurnDelta = {
    stats: {},
    axes: {},
    addedFlags: [],
    removedFlags: [],
    inventoryDeltas: {},
    castDeltas: {},
    addedMilestones: [],
    phaseAdvanced: false,
  };
  const statDefs = globalChunk ? new Map(globalChunk.stats.map((s) => [s.id, s])) : null;

  for (const entry of diffLog) {
    switch (entry.op) {
      case "stat_delta":
      case "stat_delta_random":
      case "stat_set": {
        if (typeof entry.before === "number" && typeof entry.after === "number") {
          const def = statDefs?.get(entry.target);
          if (def) {
            const { displayMode } = resolveStatPresentation(def, afterState);
            if (displayMode === "badge" || displayMode === "hidden") {
              break;
            }
          }
          const next = (delta.stats[entry.target] ?? 0) + (entry.after - entry.before);
          delta.stats[entry.target] = next;
        }
        break;
      }
      case "axis_delta": {
        if (typeof entry.before === "number" && typeof entry.after === "number") {
          const next = (delta.axes[entry.target] ?? 0) + (entry.after - entry.before);
          delta.axes[entry.target] = next;
        }
        break;
      }
      case "set_flag": {
        if (entry.before === false && entry.after === true) {
          delta.addedFlags.push(entry.target);
        }
        break;
      }
      case "clear_flag": {
        if (entry.before === true && entry.after === false) {
          delta.removedFlags.push(entry.target);
        }
        break;
      }
      case "add_item":
      case "remove_item": {
        if (typeof entry.before === "number" && typeof entry.after === "number") {
          const diff = entry.after - entry.before;
          if (diff !== 0) {
            const next = (delta.inventoryDeltas[entry.target] ?? 0) + diff;
            if (next === 0) {
              delete delta.inventoryDeltas[entry.target];
            } else {
              delta.inventoryDeltas[entry.target] = next;
            }
          }
        }
        break;
      }
      case "npc_delta": {
        if (typeof entry.before === "number" && typeof entry.after === "number") {
          const diff = entry.after - entry.before;
          if (diff !== 0) {
            const next = (delta.castDeltas[entry.target] ?? 0) + diff;
            if (next === 0) {
              delete delta.castDeltas[entry.target];
            } else {
              delta.castDeltas[entry.target] = next;
            }
          }
        }
        break;
      }
      case "add_milestone": {
        if (entry.before === false && entry.after === true) {
          delta.addedMilestones.push(entry.target);
        }
        break;
      }
      case "advance_phase": {
        delta.phaseAdvanced = true;
        break;
      }
      case "age_delta": {
        if (typeof entry.before === "number" && typeof entry.after === "number") {
          const diff = entry.after - entry.before;
          if (diff !== 0) {
            delta.ageDelta = (delta.ageDelta ?? 0) + diff;
          }
        }
        break;
      }
      case "npc_spawn":
      case "npc_status":
        break;
    }
  }

  return delta;
}

export function createInitialState(
  globalChunk: GlobalChunk,
  manifest: WorldManifest,
  seed: number,
  persona?: PersonaIndices,
  identityPool?: IdentityPool | null,
): GameState {
  const normalizedSeed = seed | 0;
  const stats: Record<string, number> = {};
  for (const stat of globalChunk.stats) {
    if (stat.initialRange !== undefined) {
      const [lo, hi] = stat.initialRange;
      const span = hi - lo + 1;
      const rolled = span > 0 ? lo + (fnv1a32(`${normalizedSeed}:${stat.id}`) % span) : lo;
      stats[stat.id] = clamp(rolled, stat.min, stat.max);
    } else {
      stats[stat.id] = clamp(stat.initial, stat.min, stat.max);
    }
  }
  const axes: Record<string, number> = {};
  for (const axis of globalChunk.axes) {
    axes[axis.id] = clamp(axis.initial, axis.min, axis.max);
  }

  const flags: string[] = [];
  if (persona && identityPool?.jobProfiles && identityPool.jobProfiles.length > 0) {
    const idx = Math.max(
      0,
      Math.min(Math.trunc(persona.jobIndex), identityPool.jobProfiles.length - 1),
    );
    const jobProfile = identityPool.jobProfiles[idx];
    if (jobProfile) {
      if (jobProfile.initialFlags) {
        for (const flag of jobProfile.initialFlags) {
          if (!flags.includes(flag)) flags.push(flag);
        }
      }
      if (jobProfile.initialStats) {
        const statDefs = new Map(globalChunk.stats.map((s) => [s.id, s]));
        for (const [statId, delta] of Object.entries(jobProfile.initialStats)) {
          const def = statDefs.get(statId);
          if (def && stats[statId] !== undefined) {
            stats[statId] = clamp(stats[statId] + delta, def.min, def.max);
          }
        }
      }
      if (jobProfile.initialAxes) {
        const axisDefs = new Map(globalChunk.axes.map((a) => [a.id, a]));
        for (const [axisId, delta] of Object.entries(jobProfile.initialAxes)) {
          const def = axisDefs.get(axisId);
          if (def && axes[axisId] !== undefined) {
            axes[axisId] = clamp(axes[axisId] + delta, def.min, def.max);
          }
        }
      }
    }
  }

  const initialCast = globalChunk.cast
    ? rollInitialCast(normalizedSeed, globalChunk.cast, {
        identityPool,
        defaultLocale: manifest.defaultLocale,
        personaCountryIndex: persona?.countryIndex,
      })
    : null;

  const rolledStartAge = globalChunk.age
    ? rollInitialAge(normalizedSeed, globalChunk.age)
    : undefined;

  return {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    worldHash: globalChunk.worldHash,
    phase: 1,
    tick: 0,
    turn: 1,
    stats,
    axes,
    inventory: {},
    flags,
    visitedStorylets: {},
    milestones: [],
    loadedChunkIds: [manifest.initialChunkId],
    seed: normalizedSeed,
    rngState: normalizedSeed,
    ...(persona ? { persona: { ...persona } } : {}),
    ...(initialCast
      ? {
          cast: initialCast.cast,
          castSpawnCount: initialCast.castSpawnCount,
        }
      : {}),
    ...(globalChunk.focusLoop
      ? {
          focusTicks: 0,
          ticksSinceLastStorylet: 0,
          activeFocusId: globalChunk.focusLoop.defaultFocusId,
        }
      : {}),
    ...(rolledStartAge !== undefined ? { startAge: rolledStartAge, age: rolledStartAge } : {}),
  };
}

interface MutableDraft {
  stats: Record<string, number>;
  axes: Record<string, number>;
  inventory: Record<string, number>;
  flags: string[];
  milestones: string[];
  cast?: Record<string, NpcRecord>;
  castSpawnCount?: number;
  age?: number;
  statPartitions?: Record<string, Record<string, number>>;
  diffLog: StateDiffEntry[];
}

function cloneStatPartitions(
  partitions: Record<string, Record<string, number>> | undefined,
): Record<string, Record<string, number>> | undefined {
  if (!partitions) return undefined;
  const copy: Record<string, Record<string, number>> = {};
  for (const [statId, map] of Object.entries(partitions)) {
    copy[statId] = { ...map };
  }
  return copy;
}

function buildBoundsMaps(globalChunk: GlobalChunk) {
  return {
    statBounds: new Map(globalChunk.stats.map((s) => [s.id, s])),
    axisBounds: new Map(globalChunk.axes.map((a) => [a.id, a])),
    itemMap: new Map((globalChunk.items ?? []).map((i) => [i.id, i])),
  };
}

function createMutableDraftFromState(state: GameState): MutableDraft {
  return {
    stats: { ...state.stats },
    axes: { ...state.axes },
    inventory: { ...state.inventory },
    flags: [...state.flags],
    milestones: [...state.milestones],
    cast: cloneCast(state.cast),
    castSpawnCount: state.castSpawnCount,
    age: state.age,
    statPartitions: cloneStatPartitions(state.statPartitions),
    diffLog: [],
  };
}

function syncPartitionedStatsOnChange(
  draft: MutableDraft,
  changedStatId: string,
  oldValue: number,
  newValue: number,
  globalChunk: GlobalChunk,
): void {
  if (oldValue === newValue) return;
  const oldKey = String(oldValue);
  const newKey = String(newValue);
  for (const def of globalChunk.stats) {
    if (def.partitionByStat !== changedStatId) continue;
    if (!draft.statPartitions) draft.statPartitions = {};
    const buckets = draft.statPartitions[def.id] ?? {};
    draft.statPartitions[def.id] = buckets;
    buckets[oldKey] = draft.stats[def.id] ?? def.initial;
    const saved = buckets[newKey];
    const nextVal =
      saved !== undefined
        ? clamp(saved, def.min, def.max)
        : clamp(def.partitionInitials?.[newKey] ?? def.initial, def.min, def.max);
    buckets[newKey] = nextVal;
    draft.stats[def.id] = nextVal;
  }
}

function applyAtomicEffectToDraft(
  draft: MutableDraft,
  effect: AtomicEffect,
  baseState: GameState,
  globalChunk: GlobalChunk,
  statBounds: Map<string, GlobalChunk["stats"][number]>,
  axisBounds: Map<string, GlobalChunk["axes"][number]>,
  overrideActiveNpcId?: string,
): void {
  switch (effect.op) {
    case "stat_delta": {
      const def = statBounds.get(effect.stat);
      const before = draft.stats[effect.stat] ?? def?.initial ?? 0;
      const rawAfter = before + effect.delta;
      const after = def ? clamp(rawAfter, def.min, def.max) : rawAfter;
      draft.stats[effect.stat] = after;
      draft.diffLog.push({ op: effect.op, target: effect.stat, before, after });
      syncPartitionedStatsOnChange(draft, effect.stat, before, after, globalChunk);
      break;
    }
    case "stat_delta_random": {
      const def = statBounds.get(effect.stat);
      const before = draft.stats[effect.stat] ?? def?.initial ?? 0;
      const lo = Math.trunc(Math.min(effect.min, effect.max));
      const hi = Math.trunc(Math.max(effect.min, effect.max));
      const span = hi - lo + 1;
      const h = fnv1a32(
        `${baseState.seed}:${baseState.turn}:${baseState.focusTicks ?? 0}:${effect.stat}:${draft.diffLog.length}`,
      );
      const rolled = lo + (span > 1 ? h % span : 0);
      const rawAfter = before + rolled;
      const after = def ? clamp(rawAfter, def.min, def.max) : rawAfter;
      draft.stats[effect.stat] = after;
      draft.diffLog.push({ op: effect.op, target: effect.stat, before, after });
      syncPartitionedStatsOnChange(draft, effect.stat, before, after, globalChunk);
      break;
    }
    case "axis_delta": {
      const def = axisBounds.get(effect.axis);
      const before = draft.axes[effect.axis] ?? def?.initial ?? 0;
      const rawAfter = before + effect.delta;
      const after = def ? clamp(rawAfter, def.min, def.max) : rawAfter;
      draft.axes[effect.axis] = after;
      draft.diffLog.push({ op: effect.op, target: effect.axis, before, after });
      break;
    }
    case "set_flag": {
      const had = draft.flags.includes(effect.flag);
      if (!had) {
        draft.flags.push(effect.flag);
      }
      draft.diffLog.push({ op: effect.op, target: effect.flag, before: had, after: true });
      break;
    }
    case "clear_flag": {
      const idx = draft.flags.indexOf(effect.flag);
      const had = idx !== -1;
      if (had) {
        draft.flags.splice(idx, 1);
      }
      draft.diffLog.push({ op: effect.op, target: effect.flag, before: had, after: false });
      break;
    }
    case "add_milestone": {
      const had = draft.milestones.includes(effect.milestoneId);
      if (!had) {
        draft.milestones.push(effect.milestoneId);
      }
      draft.diffLog.push({ op: effect.op, target: effect.milestoneId, before: had, after: true });
      break;
    }
    case "npc_delta": {
      const lookupState: GameState = { ...baseState, cast: draft.cast };
      const npc = resolveAvailableNpcTarget(
        lookupState,
        effect.target,
        globalChunk.cast,
        overrideActiveNpcId,
      );
      if (npc && draft.cast?.[npc.id]) {
        const before = npc.affinity;
        const after = clamp(before + effect.affinityDelta, 0, 100);
        draft.cast[npc.id] = { ...npc, affinity: after };
        draft.diffLog.push({ op: "npc_delta", target: npc.id, before, after });
      }
      break;
    }
    case "age_delta": {
      if (draft.age !== undefined && globalChunk.age) {
        const before = draft.age;
        const after = clampAge(before + effect.delta, globalChunk.age);
        draft.age = after;
        draft.diffLog.push({ op: "age_delta", target: "age", before, after });
      }
      break;
    }
  }
}

function applyItemAddToDraft(
  draft: MutableDraft,
  itemId: string,
  qty: number,
  baseState: GameState,
  globalChunk: GlobalChunk,
  itemMap: Map<string, ItemDefinition>,
  statBounds: Map<string, GlobalChunk["stats"][number]>,
  axisBounds: Map<string, GlobalChunk["axes"][number]>,
  overrideActiveNpcId?: string,
): void {
  const itemDef = itemMap.get(itemId);
  const maxStack = getItemMaxStack(itemDef);
  const before = draft.inventory[itemId] ?? 0;
  const after = Math.min(maxStack, before + Math.max(1, Math.trunc(qty)));
  if (after > 0) {
    draft.inventory[itemId] = after;
  }
  draft.diffLog.push({ op: "add_item", target: itemId, before, after });

  // Fire onAcquire once on 0 -> >=1 ownership transition
  if (before === 0 && after >= 1 && itemDef?.onAcquire && itemDef.onAcquire.length > 0) {
    for (const acquireEffect of itemDef.onAcquire) {
      applyAtomicEffectToDraft(
        draft,
        acquireEffect,
        baseState,
        globalChunk,
        statBounds,
        axisBounds,
        overrideActiveNpcId,
      );
    }
  }
}

function applyItemRemoveToDraft(draft: MutableDraft, itemId: string, qty: number): void {
  const before = draft.inventory[itemId] ?? 0;
  const after = Math.max(0, before - Math.max(1, Math.trunc(qty)));
  if (after <= 0) {
    delete draft.inventory[itemId];
  } else {
    draft.inventory[itemId] = after;
  }
  draft.diffLog.push({ op: "remove_item", target: itemId, before, after });
}

export function applyOffStoryletMutation(
  state: GameState,
  mutation: OffStoryletMutation,
  globalChunk: GlobalChunk,
): ApplyOffStoryletMutationResult {
  const { statBounds, axisBounds, itemMap } = buildBoundsMaps(globalChunk);
  const draft = createMutableDraftFromState(state);

  for (const effect of mutation.atomicEffects) {
    applyAtomicEffectToDraft(
      draft,
      effect,
      state,
      globalChunk,
      statBounds,
      axisBounds,
      mutation.overrideActiveNpcId,
    );
  }

  if (mutation.inventoryChanges) {
    for (const change of mutation.inventoryChanges) {
      if (change.delta > 0) {
        applyItemAddToDraft(
          draft,
          change.itemId,
          change.delta,
          state,
          globalChunk,
          itemMap,
          statBounds,
          axisBounds,
          mutation.overrideActiveNpcId,
        );
      } else if (change.delta < 0) {
        applyItemRemoveToDraft(draft, change.itemId, -change.delta);
      }
    }
  }

  if (mutation.npcCooldown && draft.cast?.[mutation.npcCooldown.npcId]) {
    const npc = draft.cast[mutation.npcCooldown.npcId];
    if (npc) {
      draft.cast[npc.id] = {
        ...npc,
        actionCooldowns: {
          ...(npc.actionCooldowns ?? {}),
          [mutation.npcCooldown.actionId]: state.phase,
        },
      };
    }
  }

  let nextPhaseActionCounts = state.phaseActionCounts ? { ...state.phaseActionCounts } : undefined;
  if (mutation.phaseActionDelta) {
    const baseSocial =
      nextPhaseActionCounts?.phase === state.phase ? nextPhaseActionCounts.socialUsed : 0;
    const baseItem =
      nextPhaseActionCounts?.phase === state.phase ? nextPhaseActionCounts.itemUsed : 0;
    nextPhaseActionCounts = {
      phase: state.phase,
      socialUsed: baseSocial + (mutation.phaseActionDelta.social ?? 0),
      itemUsed: baseItem + (mutation.phaseActionDelta.item ?? 0),
    };
  }

  let nextRunActionCounts = state.runActionCounts ? { ...state.runActionCounts } : undefined;
  if (mutation.runActionKey) {
    nextRunActionCounts = { ...(nextRunActionCounts ?? {}) };
    nextRunActionCounts[mutation.runActionKey] =
      (nextRunActionCounts[mutation.runActionKey] ?? 0) + 1;
  }

  const nextState: GameState = {
    ...state,
    stats: draft.stats,
    axes: draft.axes,
    inventory: draft.inventory,
    flags: draft.flags,
    visitedStorylets: { ...state.visitedStorylets },
    milestones: draft.milestones,
    loadedChunkIds: [...state.loadedChunkIds],
    ...(draft.cast !== undefined ? { cast: draft.cast } : {}),
    ...(draft.castSpawnCount !== undefined ? { castSpawnCount: draft.castSpawnCount } : {}),
    ...(draft.age !== undefined ? { age: draft.age } : {}),
    ...(draft.statPartitions !== undefined ? { statPartitions: draft.statPartitions } : {}),
    ...(nextPhaseActionCounts !== undefined ? { phaseActionCounts: nextPhaseActionCounts } : {}),
    ...(nextRunActionCounts !== undefined ? { runActionCounts: nextRunActionCounts } : {}),
  };

  return {
    nextState,
    diffLog: draft.diffLog,
    turnDelta: projectTurnDelta(draft.diffLog, globalChunk, nextState),
  };
}

export function applyEffects(
  state: GameState,
  effects: ReadonlyArray<Effect>,
  timeCost: number,
  globalChunk: GlobalChunk,
  visitedStoryletId?: string,
  identityPool?: IdentityPool | null,
  defaultLocale?: string,
): ApplyEffectsResult {
  const { statBounds, axisBounds, itemMap } = buildBoundsMaps(globalChunk);
  const draft = createMutableDraftFromState(state);

  const nextVisited = { ...state.visitedStorylets };
  if (visitedStoryletId !== undefined) {
    nextVisited[visitedStoryletId] = state.turn;
  }

  let phaseDelta = 0;

  for (const effect of effects) {
    switch (effect.op) {
      case "stat_delta":
      case "stat_delta_random":
      case "axis_delta":
      case "set_flag":
      case "clear_flag":
      case "add_milestone":
      case "npc_delta":
      case "age_delta":
        applyAtomicEffectToDraft(draft, effect, state, globalChunk, statBounds, axisBounds);
        break;
      case "stat_set": {
        const def = statBounds.get(effect.stat);
        const before = draft.stats[effect.stat] ?? def?.initial ?? 0;
        const after = def ? clamp(effect.value, def.min, def.max) : effect.value;
        draft.stats[effect.stat] = after;
        draft.diffLog.push({ op: "stat_set", target: effect.stat, before, after });
        syncPartitionedStatsOnChange(draft, effect.stat, before, after, globalChunk);
        break;
      }
      case "add_item":
        applyItemAddToDraft(
          draft,
          effect.item,
          effect.qty ?? 1,
          state,
          globalChunk,
          itemMap,
          statBounds,
          axisBounds,
        );
        break;
      case "remove_item":
        applyItemRemoveToDraft(draft, effect.item, effect.qty ?? 1);
        break;
      case "advance_phase":
        phaseDelta += effect.delta;
        break;
      case "npc_spawn": {
        if (globalChunk.cast) {
          const lookupState: GameState = {
            ...state,
            cast: draft.cast,
            castSpawnCount: draft.castSpawnCount,
          };
          const spawned = spawnNpcFromTemplate(
            lookupState,
            globalChunk.cast,
            effect.templateId,
            effect.initialAffinity,
            { identityPool, defaultLocale },
          );
          draft.cast = spawned.nextCast;
          draft.castSpawnCount = spawned.nextSpawnCount;
          if (spawned.npc) {
            draft.diffLog.push({
              op: "npc_spawn",
              target: spawned.npc.id,
              after: spawned.npc.templateId,
            });
          }
        }
        break;
      }
      case "npc_status": {
        const lookupState: GameState = { ...state, cast: draft.cast };
        const npc = resolveAvailableNpcTarget(lookupState, effect.target, globalChunk.cast);
        if (npc && draft.cast?.[npc.id]) {
          const before = npc.status;
          draft.cast[npc.id] = { ...npc, status: effect.status };
          draft.diffLog.push({
            op: "npc_status",
            target: npc.id,
            before,
            after: effect.status,
          });
        }
        break;
      }
    }
  }

  const clock = advanceClock(state, timeCost, globalChunk.ticksPerPhase, phaseDelta);
  if (clock.phaseAdvanced) {
    draft.diffLog.push({
      op: "advance_phase",
      target: "phase",
      before: state.phase,
      after: clock.nextPhase,
    });
  }

  const ticksElapsed = Math.max(0, Math.trunc(timeCost));
  const nextAge =
    globalChunk.age && draft.age !== undefined
      ? clampAge(draft.age + ticksElapsed * globalChunk.age.yearsPerTick, globalChunk.age)
      : draft.age;

  let nextState: GameState = {
    ...state,
    phase: clock.nextPhase,
    tick: clock.nextTick,
    turn: state.turn + 1,
    stats: draft.stats,
    axes: draft.axes,
    inventory: draft.inventory,
    flags: draft.flags,
    visitedStorylets: nextVisited,
    milestones: draft.milestones,
    loadedChunkIds: [...state.loadedChunkIds],
    ...(draft.cast !== undefined ? { cast: draft.cast } : {}),
    ...(draft.castSpawnCount !== undefined ? { castSpawnCount: draft.castSpawnCount } : {}),
    ...(nextAge !== undefined ? { age: nextAge } : {}),
    ...(draft.statPartitions !== undefined ? { statPartitions: draft.statPartitions } : {}),
    ...(clock.nextPhaseActionCounts !== undefined
      ? { phaseActionCounts: clock.nextPhaseActionCounts }
      : {}),
    ...(state.runActionCounts !== undefined
      ? { runActionCounts: { ...state.runActionCounts } }
      : {}),
  };

  if (
    ticksElapsed > 0 &&
    globalChunk.age?.mortality &&
    nextState.phase <= globalChunk.maxPhase &&
    evaluateEnding(nextState, globalChunk) === null
  ) {
    const mortalityEndingId = rollNaturalMortality(nextState, globalChunk, ticksElapsed);
    if (mortalityEndingId) {
      nextState = { ...nextState, mortalityEndingId };
    }
  }

  return { nextState, diffLog: draft.diffLog };
}

export function serializeState(state: GameState): string {
  return JSON.stringify(state);
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  if (!isRecord(value)) return false;
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key)) return false;
    const v = value[key];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      return false;
    }
  }
  return true;
}

function isIntRecord(value: unknown, min: number): value is Record<string, number> {
  if (!isRecord(value)) return false;
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key) || key.length === 0) return false;
    const v = value[key];
    if (typeof v !== "number" || !Number.isInteger(v) || v < min) {
      return false;
    }
  }
  return true;
}

function isValidPersonaIndices(value: unknown): value is PersonaIndices {
  if (!isRecord(value)) return false;
  return (
    isNonNegativeInt(value.countryIndex) &&
    isNonNegativeInt(value.nameIndex) &&
    isNonNegativeInt(value.cityIndex) &&
    isNonNegativeInt(value.jobIndex)
  );
}

function isValidNpcRecord(value: unknown): value is NpcRecord {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || value.id.length === 0) return false;
  if (typeof value.templateId !== "string" || value.templateId.length === 0) return false;
  if (
    typeof value.category !== "string" ||
    !VALID_NPC_CATEGORIES.has(value.category as NpcCategory)
  ) {
    return false;
  }
  if (!isNonNegativeInt(value.nameIndex)) return false;
  if (!Array.isArray(value.traitIndices) || !value.traitIndices.every(isNonNegativeInt)) {
    return false;
  }
  if (typeof value.status !== "string" || !VALID_NPC_STATUSES.has(value.status as NpcStatus)) {
    return false;
  }
  if (
    typeof value.affinity !== "number" ||
    !Number.isFinite(value.affinity) ||
    value.affinity < 0 ||
    value.affinity > 100
  ) {
    return false;
  }
  if (!isPositiveInt(value.joinedPhase)) return false;
  if (value.actionCooldowns !== undefined && !isIntRecord(value.actionCooldowns, 1)) {
    return false;
  }
  return true;
}

function isValidCastRecord(value: unknown): value is Record<string, NpcRecord> {
  if (!isRecord(value)) return false;
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key) || key.length === 0) return false;
    if (!isValidNpcRecord(value[key])) return false;
  }
  return true;
}

function isValidPhaseActionCounts(value: unknown): value is PhaseActionCounts {
  if (!isRecord(value)) return false;
  return (
    isPositiveInt(value.phase) &&
    isNonNegativeInt(value.socialUsed) &&
    isNonNegativeInt(value.itemUsed)
  );
}

export function isValidGameState(value: unknown): value is GameState {
  if (!isRecord(value)) return false;
  if (value.persona !== undefined && !isValidPersonaIndices(value.persona)) {
    return false;
  }
  if (
    value.currentStoryletId !== undefined &&
    (typeof value.currentStoryletId !== "string" || value.currentStoryletId.length === 0)
  ) {
    return false;
  }
  if (
    value.activeNpcId !== undefined &&
    (typeof value.activeNpcId !== "string" || value.activeNpcId.length === 0)
  ) {
    return false;
  }
  if (value.cast !== undefined && !isValidCastRecord(value.cast)) {
    return false;
  }
  if (value.castSpawnCount !== undefined && !isNonNegativeInt(value.castSpawnCount)) {
    return false;
  }
  if (value.phaseActionCounts !== undefined && !isValidPhaseActionCounts(value.phaseActionCounts)) {
    return false;
  }
  if (value.runActionCounts !== undefined && !isIntRecord(value.runActionCounts, 0)) {
    return false;
  }
  if (value.focusTicks !== undefined && !isNonNegativeInt(value.focusTicks)) {
    return false;
  }
  if (
    value.ticksSinceLastStorylet !== undefined &&
    !isNonNegativeInt(value.ticksSinceLastStorylet)
  ) {
    return false;
  }
  if (
    value.activeFocusId !== undefined &&
    (typeof value.activeFocusId !== "string" || value.activeFocusId.length === 0)
  ) {
    return false;
  }
  if (value.age !== undefined && !isNonNegativeInt(value.age)) {
    return false;
  }
  if (value.startAge !== undefined && !isNonNegativeInt(value.startAge)) {
    return false;
  }
  if (
    value.mortalityEndingId !== undefined &&
    (typeof value.mortalityEndingId !== "string" || value.mortalityEndingId.length === 0)
  ) {
    return false;
  }
  if (value.statPartitions !== undefined) {
    if (!isRecord(value.statPartitions)) return false;
    for (const statKey of Object.keys(value.statPartitions)) {
      if (UNSAFE_KEYS.has(statKey) || !isNumberRecord(value.statPartitions[statKey])) {
        return false;
      }
    }
  }
  return (
    value.schemaVersion === ENGINE_SCHEMA_VERSION &&
    typeof value.worldHash === "string" &&
    value.worldHash.length > 0 &&
    isPositiveInt(value.phase) &&
    isNonNegativeInt(value.tick) &&
    isPositiveInt(value.turn) &&
    isNumberRecord(value.stats) &&
    isNumberRecord(value.axes) &&
    isIntRecord(value.inventory, 1) &&
    isStringArray(value.flags) &&
    isNumberRecord(value.visitedStorylets) &&
    isStringArray(value.milestones) &&
    isStringArray(value.loadedChunkIds) &&
    typeof value.seed === "number" &&
    Number.isInteger(value.seed) &&
    typeof value.rngState === "number" &&
    Number.isInteger(value.rngState)
  );
}

export function deserializeState(
  raw: string | null | undefined,
  globalChunk: GlobalChunk,
  manifest: WorldManifest,
  fallbackSeed = 1,
): DeserializeResult {
  if (raw === null || raw === undefined || raw === "") {
    return {
      state: createInitialState(globalChunk, manifest, fallbackSeed),
      wasReset: false,
      hydrationStatus: "fresh",
    };
  }

  try {
    const parsedJson: unknown = JSON.parse(raw);
    if (!isValidGameState(parsedJson)) {
      return {
        state: createInitialState(globalChunk, manifest, fallbackSeed),
        wasReset: true,
        hydrationStatus: "invalid",
      };
    }

    if (
      parsedJson.schemaVersion !== globalChunk.schemaVersion ||
      parsedJson.worldHash !== globalChunk.worldHash
    ) {
      return {
        state: createInitialState(globalChunk, manifest, fallbackSeed),
        wasReset: true,
        hydrationStatus: "reset_world_changed",
      };
    }

    return {
      state: parsedJson,
      wasReset: false,
      hydrationStatus: "restored",
    };
  } catch {
    return {
      state: createInitialState(globalChunk, manifest, fallbackSeed),
      wasReset: true,
      hydrationStatus: "invalid",
    };
  }
}
