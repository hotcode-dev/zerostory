import type {
  Effect,
  GameState,
  GlobalChunk,
  PersonaIndices,
  WorldManifest,
} from "@zerostory/schema";

export type HydrationStatus = "fresh" | "restored" | "reset_world_changed" | "invalid";

export interface StateStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface StateDiffEntry {
  op: Effect["op"];
  target: string;
  before?: number | boolean;
  after?: number | boolean;
}

export interface TurnDelta {
  stats: Record<string, number>;
  axes: Record<string, number>;
  addedFlags: string[];
  removedFlags: string[];
  addedItems: string[];
  removedItems: string[];
  addedMilestones: string[];
  phaseAdvanced: boolean;
}

export interface ApplyEffectsResult {
  nextState: GameState;
  diffLog: StateDiffEntry[];
}

export interface DeserializeResult {
  state: GameState;
  wasReset: boolean;
  hydrationStatus: HydrationStatus;
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function getSaveKey(slugOrWorldId: string): string {
  return `zerostory:save:${slugOrWorldId}`;
}

export function projectTurnDelta(diffLog: ReadonlyArray<StateDiffEntry>): TurnDelta {
  const delta: TurnDelta = {
    stats: {},
    axes: {},
    addedFlags: [],
    removedFlags: [],
    addedItems: [],
    removedItems: [],
    addedMilestones: [],
    phaseAdvanced: false,
  };

  for (const entry of diffLog) {
    switch (entry.op) {
      case "stat_delta": {
        if (typeof entry.before === "number" && typeof entry.after === "number") {
          delta.stats[entry.target] =
            (delta.stats[entry.target] ?? 0) + (entry.after - entry.before);
        }
        break;
      }
      case "axis_delta": {
        if (typeof entry.before === "number" && typeof entry.after === "number") {
          delta.axes[entry.target] = (delta.axes[entry.target] ?? 0) + (entry.after - entry.before);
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
      case "add_item": {
        if (entry.before === false && entry.after === true) {
          delta.addedItems.push(entry.target);
        }
        break;
      }
      case "remove_item": {
        if (entry.before === true && entry.after === false) {
          delta.removedItems.push(entry.target);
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
    }
  }

  return delta;
}

export function createInitialState(
  globalChunk: GlobalChunk,
  manifest: WorldManifest,
  seed: number,
  persona?: PersonaIndices,
): GameState {
  const stats: Record<string, number> = {};
  for (const stat of globalChunk.stats) {
    stats[stat.id] = clamp(stat.initial, stat.min, stat.max);
  }
  const axes: Record<string, number> = {};
  for (const axis of globalChunk.axes) {
    axes[axis.id] = clamp(axis.initial, axis.min, axis.max);
  }

  const normalizedSeed = seed | 0;
  return {
    schemaVersion: globalChunk.schemaVersion,
    worldHash: globalChunk.worldHash,
    phase: 1,
    tick: 0,
    turn: 1,
    stats,
    axes,
    inventory: [],
    flags: [],
    visitedStorylets: {},
    milestones: [],
    loadedChunkIds: [manifest.initialChunkId],
    seed: normalizedSeed,
    rngState: normalizedSeed,
    ...(persona ? { persona: { ...persona } } : {}),
  };
}

export function applyEffects(
  state: GameState,
  effects: ReadonlyArray<Effect>,
  timeCost: number,
  globalChunk: GlobalChunk,
  visitedStoryletId?: string,
): ApplyEffectsResult {
  const statBounds = new Map(globalChunk.stats.map((s) => [s.id, s]));
  const axisBounds = new Map(globalChunk.axes.map((a) => [a.id, a]));

  const nextStats: Record<string, number> = { ...state.stats };
  const nextAxes: Record<string, number> = { ...state.axes };
  const nextInventory = [...state.inventory];
  const nextFlags = [...state.flags];
  const nextMilestones = [...state.milestones];
  const nextVisited = { ...state.visitedStorylets };
  const diffLog: StateDiffEntry[] = [];

  if (visitedStoryletId !== undefined) {
    nextVisited[visitedStoryletId] = state.turn;
  }

  let phaseDelta = 0;

  for (const effect of effects) {
    switch (effect.op) {
      case "stat_delta": {
        const def = statBounds.get(effect.stat);
        const before = nextStats[effect.stat] ?? def?.initial ?? 0;
        const rawAfter = before + effect.delta;
        const after = def ? clamp(rawAfter, def.min, def.max) : rawAfter;
        nextStats[effect.stat] = after;
        diffLog.push({ op: effect.op, target: effect.stat, before, after });
        break;
      }
      case "axis_delta": {
        const def = axisBounds.get(effect.axis);
        const before = nextAxes[effect.axis] ?? def?.initial ?? 0;
        const rawAfter = before + effect.delta;
        const after = def ? clamp(rawAfter, def.min, def.max) : rawAfter;
        nextAxes[effect.axis] = after;
        diffLog.push({ op: effect.op, target: effect.axis, before, after });
        break;
      }
      case "set_flag": {
        const had = nextFlags.includes(effect.flag);
        if (!had) {
          nextFlags.push(effect.flag);
        }
        diffLog.push({ op: effect.op, target: effect.flag, before: had, after: true });
        break;
      }
      case "clear_flag": {
        const idx = nextFlags.indexOf(effect.flag);
        const had = idx !== -1;
        if (had) {
          nextFlags.splice(idx, 1);
        }
        diffLog.push({ op: effect.op, target: effect.flag, before: had, after: false });
        break;
      }
      case "add_item": {
        const had = nextInventory.includes(effect.item);
        if (!had) {
          nextInventory.push(effect.item);
        }
        diffLog.push({ op: effect.op, target: effect.item, before: had, after: true });
        break;
      }
      case "remove_item": {
        const idx = nextInventory.indexOf(effect.item);
        const had = idx !== -1;
        if (had) {
          nextInventory.splice(idx, 1);
        }
        diffLog.push({ op: effect.op, target: effect.item, before: had, after: false });
        break;
      }
      case "add_milestone": {
        const had = nextMilestones.includes(effect.milestoneKey);
        if (!had) {
          nextMilestones.push(effect.milestoneKey);
        }
        diffLog.push({ op: effect.op, target: effect.milestoneKey, before: had, after: true });
        break;
      }
      case "advance_phase": {
        phaseDelta += effect.delta;
        break;
      }
    }
  }

  let nextTick = state.tick + Math.max(0, Math.trunc(timeCost));
  let nextPhase = state.phase;
  while (nextTick >= globalChunk.ticksPerPhase) {
    nextTick -= globalChunk.ticksPerPhase;
    nextPhase += 1;
  }
  if (phaseDelta > 0) {
    const before = nextPhase;
    nextPhase += phaseDelta;
    diffLog.push({ op: "advance_phase", target: "phase", before, after: nextPhase });
  } else if (nextPhase > state.phase) {
    diffLog.push({ op: "advance_phase", target: "phase", before: state.phase, after: nextPhase });
  }

  const nextState: GameState = {
    ...state,
    phase: nextPhase,
    tick: nextTick,
    turn: state.turn + 1,
    stats: nextStats,
    axes: nextAxes,
    inventory: nextInventory,
    flags: nextFlags,
    visitedStorylets: nextVisited,
    milestones: nextMilestones,
    loadedChunkIds: [...state.loadedChunkIds],
  };

  return { nextState, diffLog };
}

export function serializeState(state: GameState): string {
  return JSON.stringify(state);
}

function hasUnsafeOwnKey(obj: object): boolean {
  for (const key of Object.getOwnPropertyNames(obj)) {
    if (UNSAFE_KEYS.has(key)) {
      return true;
    }
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  return !hasUnsafeOwnKey(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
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

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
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

export function isValidGameState(value: unknown): value is GameState {
  if (!isRecord(value)) return false;
  if (value.persona !== undefined && !isValidPersonaIndices(value.persona)) {
    return false;
  }
  return (
    typeof value.schemaVersion === "number" &&
    Number.isInteger(value.schemaVersion) &&
    value.schemaVersion >= 1 &&
    typeof value.worldHash === "string" &&
    value.worldHash.length > 0 &&
    typeof value.phase === "number" &&
    Number.isInteger(value.phase) &&
    value.phase >= 1 &&
    typeof value.tick === "number" &&
    Number.isInteger(value.tick) &&
    value.tick >= 0 &&
    typeof value.turn === "number" &&
    Number.isInteger(value.turn) &&
    value.turn >= 1 &&
    isNumberRecord(value.stats) &&
    isNumberRecord(value.axes) &&
    isStringArray(value.inventory) &&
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
