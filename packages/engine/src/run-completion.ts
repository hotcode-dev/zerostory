import {
  isNonNegativeInt,
  isPositiveInt,
  isRecord,
  isSafeNonEmptyString,
  sanitizeIdList,
} from "./json-guards.ts";
import type { StateStorage } from "./state-store.ts";

/**
 * Normalized run-completion fields shared by the two persistence stores
 * (compendium memorial entries and run-archive records). Both stores validate
 * and reconstruct exactly these fields from untrusted JSON; store-specific
 * extras (choiceTraceLength, dailyDate, slides, ...) are layered on by callers.
 */
export interface RunCompletionCore {
  seed: number;
  endedAt: number;
  endingId: string;
  archetypeId?: string;
  topMilestoneIds: string[];
  finalPhase: number;
  finalTurn: number;
  finalFocusTicks: number;
  startAge?: number;
  finalAge?: number;
}

/** The five fields that uniquely identify a completed run (dedup signature). */
export interface CompletionSignature {
  seed: number;
  endingId: string;
  finalPhase: number;
  finalTurn: number;
  finalFocusTicks: number;
}

/**
 * Validate + normalize the run-completion fields shared by compendium-store and
 * run-archive-store. Returns null when any shared field is invalid; callers add
 * their store-specific extras on top of the returned core.
 */
export function sanitizeRunCompletionCore(raw: unknown): RunCompletionCore | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.seed !== "number" || !Number.isInteger(raw.seed)) return null;
  if (typeof raw.endedAt !== "number" || !Number.isFinite(raw.endedAt) || raw.endedAt < 0) {
    return null;
  }
  if (!isSafeNonEmptyString(raw.endingId)) return null;
  if (raw.archetypeId !== undefined && !isSafeNonEmptyString(raw.archetypeId)) return null;
  if (!isPositiveInt(raw.finalPhase) || !isPositiveInt(raw.finalTurn)) return null;
  if (!isNonNegativeInt(raw.finalFocusTicks)) return null;

  const startAge = isNonNegativeInt(raw.startAge) ? raw.startAge : undefined;
  const finalAge = isNonNegativeInt(raw.finalAge) ? raw.finalAge : undefined;

  return {
    seed: raw.seed,
    endedAt: Math.trunc(raw.endedAt),
    endingId: raw.endingId,
    ...(typeof raw.archetypeId === "string" ? { archetypeId: raw.archetypeId } : {}),
    topMilestoneIds: sanitizeIdList(raw.topMilestoneIds, 3),
    finalPhase: raw.finalPhase,
    finalTurn: raw.finalTurn,
    finalFocusTicks: raw.finalFocusTicks,
    ...(startAge !== undefined ? { startAge } : {}),
    ...(finalAge !== undefined ? { finalAge } : {}),
  };
}

/**
 * True when two records describe the same completed run. Shared by the
 * compendium memorial-log dedup and the run-archive head-dedup so the
 * 5-field signature comparison exists once.
 */
export function matchesCompletionSignature<T extends CompletionSignature>(
  a: T | undefined,
  b: T,
): boolean {
  if (!a) return false;
  return (
    a.seed === b.seed &&
    a.endingId === b.endingId &&
    a.finalPhase === b.finalPhase &&
    a.finalTurn === b.finalTurn &&
    a.finalFocusTicks === b.finalFocusTicks
  );
}

/**
 * Load-or-empty storage wrapper shared by loadCompendium and loadRunArchives:
 * storage-undefined guard -> getItem -> try/catch -> JSON.parse -> sanitize ->
 * catch -> empty-state. Returns `createEmpty()` on any failure path.
 */
export function loadStoredRunState<T>(
  storage: StateStorage | undefined,
  key: string,
  sanitize: (raw: unknown) => T,
  createEmpty: () => T,
): T {
  if (!storage) return createEmpty();
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(key);
  } catch {
    return createEmpty();
  }
  if (!rawText) return createEmpty();
  try {
    const parsed: unknown = JSON.parse(rawText);
    return sanitize(parsed);
  } catch {
    return createEmpty();
  }
}
