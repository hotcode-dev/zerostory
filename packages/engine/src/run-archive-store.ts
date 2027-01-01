import type { LifeChronicleKind } from "./chronicle.ts";
import { isIsoDateString } from "./daily-seed.ts";
import { UNSAFE_KEYS, isNonNegativeInt, isPositiveInt, isRecord } from "./json-guards.ts";
import type { StateStorage } from "./state-store.ts";

export const RUN_ARCHIVE_VERSION = 1 as const;
export const RUN_DRAFT_VERSION = 1 as const;
export const MAX_ARCHIVED_RUNS = 20;
export const MAX_SLIDES_PER_RUN = 40;
export const MAX_ARCHIVED_FLAGS = 64;
export const MAX_ARCHIVED_CHUNK_IDS = 32;
export const MAX_RUN_ARCHIVE_BYTES = 262_144;

const VALID_SLIDE_KINDS = new Set<LifeChronicleKind>([
  "birth",
  "choice",
  "milestone",
  "era",
  "career",
  "ending",
]);

export interface RunSlideNpcRef {
  templateId: string;
  nameIndex: number;
  affinity: number;
  countryIndex?: number;
  traitIndices?: number[];
}

/**
 * Compact, locale-free, URL-free record of a single narrative beat.
 * Projected live into localized text and fresh asset URLs on demand.
 */
export interface RunSlideRecord {
  kind: LifeChronicleKind;
  turn: number;
  phase: number;
  age?: number;
  chunkId?: string;
  storyletId?: string;
  actionId?: string;
  outcomeKey?: string;
  endingId?: string;
  bgTag?: string;
  stats?: Record<string, number>;
  npcRef?: RunSlideNpcRef;
}

/**
 * Compact ending state snapshot used to re-project live localized stats,
 * axes, persona, character rig layers, and social share cards.
 */
export interface RunArchiveSnapshot {
  stats: Record<string, number>;
  axes: Record<string, number>;
  flags: string[];
  endingBgTag?: string;
}

export interface RunArchiveRecord {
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
  dailyDate?: string;
  chunkIds: string[];
  snapshot: RunArchiveSnapshot;
  slides: RunSlideRecord[];
}

export interface RunArchiveState {
  v: 1;
  runs: RunArchiveRecord[];
}

export interface RunDraftState {
  v: 1;
  worldHash: string;
  seed: number;
  slides: RunSlideRecord[];
}

export interface RunArchiveMatchQuery {
  seed: number;
  endingId: string;
  endedAt?: number;
  finalPhase?: number;
  finalTurn?: number;
}

export function getRunArchiveKey(slug: string): string {
  return `zerostory:run-archives:${slug}`;
}

export function getRunDraftKey(slug: string): string {
  return `zerostory:run-draft:${slug}`;
}

export function createEmptyRunArchives(): RunArchiveState {
  return {
    v: RUN_ARCHIVE_VERSION,
    runs: [],
  };
}

function isSafeNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !UNSAFE_KEYS.has(value);
}

function sanitizeIdList(raw: unknown, cap: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isSafeNonEmptyString(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= cap) break;
  }
  return out;
}

function sanitizeFiniteNumberMap(raw: unknown, cap = 64): Record<string, number> {
  const out: Record<string, number> = {};
  if (!isRecord(raw)) return out;
  let count = 0;
  for (const key of Object.keys(raw)) {
    if (UNSAFE_KEYS.has(key) || key.length === 0) continue;
    const val = raw[key];
    if (typeof val !== "number" || !Number.isFinite(val)) continue;
    out[key] = val;
    count += 1;
    if (count >= cap) break;
  }
  return out;
}

function sanitizeNpcRef(raw: unknown): RunSlideNpcRef | undefined {
  if (!isRecord(raw)) return undefined;
  if (!isSafeNonEmptyString(raw.templateId)) return undefined;
  if (!isNonNegativeInt(raw.nameIndex)) return undefined;
  if (typeof raw.affinity !== "number" || !Number.isFinite(raw.affinity)) return undefined;
  const countryIndex = isNonNegativeInt(raw.countryIndex) ? raw.countryIndex : undefined;
  let traitIndices: number[] | undefined;
  if (Array.isArray(raw.traitIndices)) {
    const clean = raw.traitIndices.filter(isNonNegativeInt).slice(0, 8);
    if (clean.length > 0) traitIndices = clean;
  }
  return {
    templateId: raw.templateId,
    nameIndex: raw.nameIndex,
    affinity: Math.max(0, Math.min(100, raw.affinity)),
    ...(countryIndex !== undefined ? { countryIndex } : {}),
    ...(traitIndices ? { traitIndices } : {}),
  };
}

export function sanitizeRunSlideRecord(raw: unknown): RunSlideRecord | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.kind !== "string" || !VALID_SLIDE_KINDS.has(raw.kind as LifeChronicleKind)) {
    return null;
  }
  if (!isPositiveInt(raw.turn) || !isPositiveInt(raw.phase)) return null;

  const age = isNonNegativeInt(raw.age) ? raw.age : undefined;
  const chunkId = isSafeNonEmptyString(raw.chunkId) ? raw.chunkId : undefined;
  const storyletId = isSafeNonEmptyString(raw.storyletId) ? raw.storyletId : undefined;
  const actionId = isSafeNonEmptyString(raw.actionId) ? raw.actionId : undefined;
  const outcomeKey = isSafeNonEmptyString(raw.outcomeKey) ? raw.outcomeKey : undefined;
  const endingId = isSafeNonEmptyString(raw.endingId) ? raw.endingId : undefined;
  const bgTag = isSafeNonEmptyString(raw.bgTag) ? raw.bgTag : undefined;
  const stats = raw.stats !== undefined ? sanitizeFiniteNumberMap(raw.stats) : undefined;
  const hasStats = stats !== undefined && Object.keys(stats).length > 0;
  const npcRef = sanitizeNpcRef(raw.npcRef);

  return {
    kind: raw.kind as LifeChronicleKind,
    turn: raw.turn,
    phase: raw.phase,
    ...(age !== undefined ? { age } : {}),
    ...(chunkId ? { chunkId } : {}),
    ...(storyletId ? { storyletId } : {}),
    ...(actionId ? { actionId } : {}),
    ...(outcomeKey ? { outcomeKey } : {}),
    ...(endingId ? { endingId } : {}),
    ...(bgTag ? { bgTag } : {}),
    ...(hasStats ? { stats } : {}),
    ...(npcRef ? { npcRef } : {}),
  };
}

export function capRunSlides(slides: ReadonlyArray<RunSlideRecord>): RunSlideRecord[] {
  if (slides.length <= MAX_SLIDES_PER_RUN) {
    return slides.map((s) => ({
      ...s,
      ...(s.stats ? { stats: { ...s.stats } } : {}),
      ...(s.npcRef
        ? {
            npcRef: {
              ...s.npcRef,
              ...(s.npcRef.traitIndices ? { traitIndices: [...s.npcRef.traitIndices] } : {}),
            },
          }
        : {}),
    }));
  }
  const first = slides[0];
  const tail = slides.slice(-(MAX_SLIDES_PER_RUN - 1));
  const combined = first ? [first, ...tail] : tail;
  return capRunSlides(combined);
}

function collectChunkIdsFromSlides(
  slides: ReadonlyArray<RunSlideRecord>,
  explicit?: ReadonlyArray<string>,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (id: string | undefined) => {
    if (!id || id === "global" || UNSAFE_KEYS.has(id) || seen.has(id)) return;
    if (out.length >= MAX_ARCHIVED_CHUNK_IDS) return;
    seen.add(id);
    out.push(id);
  };
  if (explicit) {
    for (const id of explicit) push(id);
  }
  for (const slide of slides) {
    push(slide.chunkId);
  }
  return out;
}

function sanitizeSnapshot(raw: unknown): RunArchiveSnapshot {
  if (!isRecord(raw)) {
    return { stats: {}, axes: {}, flags: [] };
  }
  const endingBgTag = isSafeNonEmptyString(raw.endingBgTag) ? raw.endingBgTag : undefined;
  return {
    stats: sanitizeFiniteNumberMap(raw.stats),
    axes: sanitizeFiniteNumberMap(raw.axes),
    flags: sanitizeIdList(raw.flags, MAX_ARCHIVED_FLAGS),
    ...(endingBgTag ? { endingBgTag } : {}),
  };
}

export function sanitizeRunArchiveRecord(raw: unknown): RunArchiveRecord | null {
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
  const dailyDate = isIsoDateString(raw.dailyDate) ? raw.dailyDate : undefined;

  const rawSlides: RunSlideRecord[] = [];
  if (Array.isArray(raw.slides)) {
    for (const item of raw.slides) {
      const slide = sanitizeRunSlideRecord(item);
      if (slide) rawSlides.push(slide);
    }
  }
  const slides = capRunSlides(rawSlides);
  const explicitChunkIds = sanitizeIdList(raw.chunkIds, MAX_ARCHIVED_CHUNK_IDS);
  const chunkIds = collectChunkIdsFromSlides(slides, explicitChunkIds);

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
    ...(dailyDate ? { dailyDate } : {}),
    chunkIds,
    snapshot: sanitizeSnapshot(raw.snapshot),
    slides,
  };
}

export function sanitizeRunArchiveState(raw: unknown): RunArchiveState {
  if (!isRecord(raw) || raw.v !== RUN_ARCHIVE_VERSION) {
    return createEmptyRunArchives();
  }
  const runs: RunArchiveRecord[] = [];
  if (Array.isArray(raw.runs)) {
    for (const item of raw.runs) {
      const record = sanitizeRunArchiveRecord(item);
      if (record) {
        runs.push(record);
        if (runs.length >= MAX_ARCHIVED_RUNS) break;
      }
    }
  }
  return {
    v: RUN_ARCHIVE_VERSION,
    runs,
  };
}

export function loadRunArchives(storage: StateStorage | undefined, slug: string): RunArchiveState {
  if (!storage) return createEmptyRunArchives();
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(getRunArchiveKey(slug));
  } catch {
    return createEmptyRunArchives();
  }
  if (!rawText) return createEmptyRunArchives();
  try {
    const parsed: unknown = JSON.parse(rawText);
    return sanitizeRunArchiveState(parsed);
  } catch {
    return createEmptyRunArchives();
  }
}

function matchesArchiveCompletionSignature(
  a: RunArchiveRecord | undefined,
  b: RunArchiveRecord,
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

function pruneToByteBudget(runs: RunArchiveRecord[], maxBytes: number): RunArchiveRecord[] {
  const kept = [...runs];
  while (kept.length > 1) {
    const serialized = JSON.stringify({ v: RUN_ARCHIVE_VERSION, runs: kept });
    if (serialized.length <= maxBytes) break;
    kept.pop();
  }
  return kept;
}

export function recordRunArchive(
  storage: StateStorage | undefined,
  slug: string,
  record: RunArchiveRecord,
  options: { maxRuns?: number; maxBytes?: number } = {},
): RunArchiveState {
  const maxRuns = Math.max(1, Math.min(MAX_ARCHIVED_RUNS, options.maxRuns ?? MAX_ARCHIVED_RUNS));
  const maxBytes = Math.max(2048, options.maxBytes ?? MAX_RUN_ARCHIVE_BYTES);

  const sanitizedRecord = sanitizeRunArchiveRecord(record);
  const current = loadRunArchives(storage, slug);
  if (!sanitizedRecord) return current;

  const isDuplicateHead = matchesArchiveCompletionSignature(current.runs[0], sanitizedRecord);
  const merged = isDuplicateHead
    ? [sanitizedRecord, ...current.runs.slice(1)]
    : [sanitizedRecord, ...current.runs];
  let bounded = pruneToByteBudget(merged.slice(0, maxRuns), maxBytes);

  if (storage) {
    const key = getRunArchiveKey(slug);
    // Retry with oldest-first eviction if storage throws QuotaExceededError
    while (bounded.length > 0) {
      const payload: RunArchiveState = { v: RUN_ARCHIVE_VERSION, runs: bounded };
      try {
        storage.setItem(key, JSON.stringify(payload));
        return payload;
      } catch {
        if (bounded.length <= 1) {
          return { v: RUN_ARCHIVE_VERSION, runs: bounded };
        }
        bounded = bounded.slice(0, bounded.length - 1);
      }
    }
  }

  return { v: RUN_ARCHIVE_VERSION, runs: bounded };
}

export function findRunArchive(
  archives: RunArchiveState,
  query: RunArchiveMatchQuery,
): RunArchiveRecord | null {
  const candidates = archives.runs.filter(
    (r) => r.seed === query.seed && r.endingId === query.endingId,
  );
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] ?? null;

  if (query.finalPhase !== undefined && query.finalTurn !== undefined) {
    const exactPhaseTurn = candidates.filter(
      (r) => r.finalPhase === query.finalPhase && r.finalTurn === query.finalTurn,
    );
    if (exactPhaseTurn.length === 1) return exactPhaseTurn[0] ?? null;
    if (exactPhaseTurn.length > 1 && query.endedAt !== undefined) {
      return pickClosestByEndedAt(exactPhaseTurn, query.endedAt);
    }
  }

  if (query.endedAt !== undefined) {
    return pickClosestByEndedAt(candidates, query.endedAt);
  }
  return candidates[0] ?? null;
}

function pickClosestByEndedAt(
  candidates: ReadonlyArray<RunArchiveRecord>,
  endedAt: number,
): RunArchiveRecord | null {
  let best = candidates[0] ?? null;
  if (!best) return null;
  let bestDiff = Math.abs(best.endedAt - endedAt);
  for (let i = 1; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (!candidate) continue;
    const diff = Math.abs(candidate.endedAt - endedAt);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

export function loadRunDraft(
  storage: StateStorage | undefined,
  slug: string,
  worldHash: string,
  seed: number,
): RunSlideRecord[] | null {
  if (!storage) return null;
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(getRunDraftKey(slug));
  } catch {
    return null;
  }
  if (!rawText) return null;
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isRecord(parsed) || parsed.v !== RUN_DRAFT_VERSION) return null;
    if (parsed.worldHash !== worldHash || parsed.seed !== seed) return null;
    if (!Array.isArray(parsed.slides)) return null;
    const slides: RunSlideRecord[] = [];
    for (const item of parsed.slides) {
      const clean = sanitizeRunSlideRecord(item);
      if (clean) slides.push(clean);
    }
    return slides.length > 0 ? capRunSlides(slides) : null;
  } catch {
    return null;
  }
}

export function saveRunDraft(
  storage: StateStorage | undefined,
  slug: string,
  draft: RunDraftState,
): void {
  if (!storage) return;
  const payload: RunDraftState = {
    v: RUN_DRAFT_VERSION,
    worldHash: draft.worldHash,
    seed: draft.seed,
    slides: capRunSlides(draft.slides),
  };
  try {
    storage.setItem(getRunDraftKey(slug), JSON.stringify(payload));
  } catch {
    // Ignore storage quota/access errors for transient drafts
  }
}

export function clearRunDraft(storage: StateStorage | undefined, slug: string): void {
  if (!storage) return;
  const key = getRunDraftKey(slug);
  try {
    if (typeof storage.removeItem === "function") {
      storage.removeItem(key);
    } else {
      storage.setItem(key, "");
    }
  } catch {
    // Ignore storage errors
  }
}
