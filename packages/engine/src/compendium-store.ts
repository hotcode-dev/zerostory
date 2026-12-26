import type { Ending, GlobalChunk, ResolvedPersonaView } from "@zerostory/schema";
import type { ChunkLoader } from "./chunk-loader.ts";
import { isIsoDateString } from "./daily-seed.ts";
import { resolvePersonaView, rollPersonaIndices } from "./identity-resolver.ts";
import { UNSAFE_KEYS, isNonNegativeInt, isPositiveInt, isRecord } from "./json-guards.ts";
import type { StateStorage } from "./state-store.ts";

export const COMPENDIUM_VERSION = 1 as const;
export const MAX_COMPENDIUM_UNLOCKS = 256;
export const MAX_MEMORIAL_LOG_ENTRIES = 20;

export interface MemorialEntry {
  seed: number;
  endedAt: number;
  endingId: string;
  archetypeId?: string;
  topMilestoneIds: string[];
  finalPhase: number;
  finalTurn: number;
  finalFocusTicks: number;
  choiceTraceLength: number;
  startAge?: number;
  finalAge?: number;
}

export interface CompendiumState {
  v: 1;
  unlockedEndings: string[];
  unlockedArchetypes: string[];
  unlockedMilestones: string[];
  memorialLog: MemorialEntry[];
  lastDailyDate?: string;
}

export interface CompletedRunSummary {
  seed: number;
  endedAt: number;
  endingId: string;
  archetypeId?: string;
  earnedMilestoneIds: ReadonlyArray<string>;
  topMilestoneIds: ReadonlyArray<string>;
  finalPhase: number;
  finalTurn: number;
  finalFocusTicks: number;
  choiceTraceLength: number;
  startAge?: number;
  finalAge?: number;
  dailyDate?: string;
}

export interface CompendiumEntryView {
  displayId?: string;
  title: string;
  unlocked: boolean;
  secret: boolean;
  masked: boolean;
  hint?: string;
  category?: Ending["category"];
  era?: string;
  rare?: boolean;
}

export interface CompendiumSectionView {
  unlockedCount: number;
  totalCount: number;
  entries: CompendiumEntryView[];
}

export interface MemorialEntryView {
  seed: number;
  endedAt: number;
  endingId: string;
  endingTitle: string;
  endingCategory?: Ending["category"];
  archetypeTitle?: string;
  topMilestones: string[];
  finalPhase: number;
  finalTurn: number;
  finalFocusTicks: number;
  startAge?: number;
  finalAge?: number;
  persona?: ResolvedPersonaView;
}

export interface CompendiumView {
  endings: CompendiumSectionView;
  archetypes: CompendiumSectionView;
  milestones: CompendiumSectionView;
  memorialLog: MemorialEntryView[];
  lastDailyDate?: string;
}

export function isDailyCompleted(
  compendium: Pick<CompendiumState, "lastDailyDate"> | Pick<CompendiumView, "lastDailyDate">,
  dateStr: string,
): boolean {
  return isIsoDateString(dateStr) && compendium.lastDailyDate === dateStr;
}

export function getCompendiumKey(slug: string): string {
  return `zerostory:compendium:${slug}`;
}

export function createEmptyCompendium(): CompendiumState {
  return {
    v: COMPENDIUM_VERSION,
    unlockedEndings: [],
    unlockedArchetypes: [],
    unlockedMilestones: [],
    memorialLog: [],
  };
}

function sanitizeIdList(raw: unknown, cap: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string" || item.length === 0 || UNSAFE_KEYS.has(item)) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= cap) break;
  }
  return out;
}

function sanitizeMemorialEntry(raw: unknown): MemorialEntry | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.seed !== "number" || !Number.isInteger(raw.seed)) return null;
  if (typeof raw.endedAt !== "number" || !Number.isFinite(raw.endedAt) || raw.endedAt < 0) {
    return null;
  }
  if (
    typeof raw.endingId !== "string" ||
    raw.endingId.length === 0 ||
    UNSAFE_KEYS.has(raw.endingId)
  ) {
    return null;
  }
  if (
    raw.archetypeId !== undefined &&
    (typeof raw.archetypeId !== "string" ||
      raw.archetypeId.length === 0 ||
      UNSAFE_KEYS.has(raw.archetypeId))
  ) {
    return null;
  }
  if (!isPositiveInt(raw.finalPhase) || !isPositiveInt(raw.finalTurn)) return null;
  if (!isNonNegativeInt(raw.finalFocusTicks) || !isNonNegativeInt(raw.choiceTraceLength)) {
    return null;
  }
  const startAge =
    raw.startAge !== undefined && isNonNegativeInt(raw.startAge) ? raw.startAge : undefined;
  const finalAge =
    raw.finalAge !== undefined && isNonNegativeInt(raw.finalAge) ? raw.finalAge : undefined;

  return {
    seed: raw.seed,
    endedAt: Math.trunc(raw.endedAt),
    endingId: raw.endingId,
    ...(typeof raw.archetypeId === "string" ? { archetypeId: raw.archetypeId } : {}),
    topMilestoneIds: sanitizeIdList(raw.topMilestoneIds, 3),
    finalPhase: raw.finalPhase,
    finalTurn: raw.finalTurn,
    finalFocusTicks: raw.finalFocusTicks,
    choiceTraceLength: raw.choiceTraceLength,
    ...(startAge !== undefined ? { startAge } : {}),
    ...(finalAge !== undefined ? { finalAge } : {}),
  };
}

export function sanitizeCompendiumState(raw: unknown): CompendiumState {
  if (!isRecord(raw) || raw.v !== COMPENDIUM_VERSION) {
    return createEmptyCompendium();
  }
  const memorialLog: MemorialEntry[] = [];
  if (Array.isArray(raw.memorialLog)) {
    for (const item of raw.memorialLog) {
      const entry = sanitizeMemorialEntry(item);
      if (entry) {
        memorialLog.push(entry);
        if (memorialLog.length >= MAX_MEMORIAL_LOG_ENTRIES) break;
      }
    }
  }
  return {
    v: COMPENDIUM_VERSION,
    unlockedEndings: sanitizeIdList(raw.unlockedEndings, MAX_COMPENDIUM_UNLOCKS),
    unlockedArchetypes: sanitizeIdList(raw.unlockedArchetypes, MAX_COMPENDIUM_UNLOCKS),
    unlockedMilestones: sanitizeIdList(raw.unlockedMilestones, MAX_COMPENDIUM_UNLOCKS),
    memorialLog,
    ...(isIsoDateString(raw.lastDailyDate) ? { lastDailyDate: raw.lastDailyDate } : {}),
  };
}

export function loadCompendium(storage: StateStorage | undefined, slug: string): CompendiumState {
  if (!storage) return createEmptyCompendium();
  let rawText: string | null = null;
  try {
    rawText = storage.getItem(getCompendiumKey(slug));
  } catch {
    return createEmptyCompendium();
  }
  if (!rawText) return createEmptyCompendium();
  try {
    const parsed: unknown = JSON.parse(rawText);
    return sanitizeCompendiumState(parsed);
  } catch {
    return createEmptyCompendium();
  }
}

function mergeUnlocks(existing: ReadonlyArray<string>, additions: ReadonlyArray<string>): string[] {
  const out = [...existing];
  const seen = new Set(existing);
  for (const id of additions) {
    if (!id || UNSAFE_KEYS.has(id) || seen.has(id)) continue;
    if (out.length >= MAX_COMPENDIUM_UNLOCKS) break;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function matchesCompletionSignature(a: MemorialEntry | undefined, b: MemorialEntry): boolean {
  if (!a) return false;
  return (
    a.seed === b.seed &&
    a.endingId === b.endingId &&
    a.finalPhase === b.finalPhase &&
    a.finalTurn === b.finalTurn &&
    a.finalFocusTicks === b.finalFocusTicks
  );
}

export function recordCompletedRun(
  storage: StateStorage | undefined,
  slug: string,
  summary: CompletedRunSummary,
): CompendiumState {
  // Fresh read-sanitize-merge-write to prevent multi-tab lost updates
  const current = loadCompendium(storage, slug);

  const unlockedEndings = mergeUnlocks(current.unlockedEndings, [summary.endingId]);
  const unlockedArchetypes = summary.archetypeId
    ? mergeUnlocks(current.unlockedArchetypes, [summary.archetypeId])
    : current.unlockedArchetypes;
  const unlockedMilestones = mergeUnlocks(current.unlockedMilestones, summary.earnedMilestoneIds);

  const entry: MemorialEntry = {
    seed: summary.seed,
    endedAt: Math.max(0, Math.trunc(summary.endedAt)),
    endingId: summary.endingId,
    ...(summary.archetypeId ? { archetypeId: summary.archetypeId } : {}),
    topMilestoneIds: sanitizeIdList(summary.topMilestoneIds, 3),
    finalPhase: Math.max(1, Math.trunc(summary.finalPhase)),
    finalTurn: Math.max(1, Math.trunc(summary.finalTurn)),
    finalFocusTicks: Math.max(0, Math.trunc(summary.finalFocusTicks)),
    choiceTraceLength: Math.max(0, Math.trunc(summary.choiceTraceLength)),
    ...(summary.startAge !== undefined
      ? { startAge: Math.max(0, Math.trunc(summary.startAge)) }
      : {}),
    ...(summary.finalAge !== undefined
      ? { finalAge: Math.max(0, Math.trunc(summary.finalAge)) }
      : {}),
  };

  const memorialLog = matchesCompletionSignature(current.memorialLog[0], entry)
    ? current.memorialLog
    : [entry, ...current.memorialLog].slice(0, MAX_MEMORIAL_LOG_ENTRIES);

  const nextDailyDate =
    isIsoDateString(summary.dailyDate) &&
    (!current.lastDailyDate || summary.dailyDate >= current.lastDailyDate)
      ? summary.dailyDate
      : current.lastDailyDate;

  const next: CompendiumState = {
    v: COMPENDIUM_VERSION,
    unlockedEndings,
    unlockedArchetypes,
    unlockedMilestones,
    memorialLog,
    ...(nextDailyDate ? { lastDailyDate: nextDailyDate } : {}),
  };

  if (storage) {
    try {
      storage.setItem(getCompendiumKey(slug), JSON.stringify(next));
    } catch {
      // Ignore storage quota/access errors
    }
  }

  return next;
}

export function projectCompendiumView(
  compendium: CompendiumState,
  globalChunk: GlobalChunk,
  loader: ChunkLoader,
): CompendiumView {
  const lockedSecretLabel = loader.tryTranslate("ui.compendium.lockedSecret") ?? "???";
  const unlockedEndingSet = new Set(compendium.unlockedEndings);
  const unlockedArchSet = new Set(compendium.unlockedArchetypes);
  const unlockedMilestoneSet = new Set(compendium.unlockedMilestones);

  const endingEntries: CompendiumEntryView[] = globalChunk.endings.map((ending) => {
    const unlocked = unlockedEndingSet.has(ending.id);
    const isSecret = ending.secret === true;
    const masked = !unlocked && isSecret;
    return {
      ...(!masked ? { displayId: ending.id } : {}),
      title: masked ? lockedSecretLabel : loader.translate(ending.titleKey),
      unlocked,
      secret: isSecret,
      masked,
      ...(!unlocked && !masked && ending.hintKey
        ? { hint: loader.tryTranslate(ending.hintKey) }
        : {}),
      ...(!masked ? { category: ending.category } : {}),
    };
  });

  const archetypeEntries: CompendiumEntryView[] = globalChunk.archetypes.map((arch) => {
    const unlocked = unlockedArchSet.has(arch.id);
    const isSecret = arch.secret === true;
    const masked = !unlocked && isSecret;
    return {
      ...(!masked ? { displayId: arch.id } : {}),
      title: masked ? lockedSecretLabel : loader.translate(arch.titleKey),
      unlocked,
      secret: isSecret,
      masked,
      ...(!unlocked && !masked && arch.hintKey ? { hint: loader.tryTranslate(arch.hintKey) } : {}),
    };
  });

  const milestoneEntries: CompendiumEntryView[] = globalChunk.milestones.map((m) => {
    const unlocked = unlockedMilestoneSet.has(m.id);
    const isSecret = m.secret === true;
    const masked = !unlocked && isSecret;
    return {
      ...(!masked ? { displayId: m.id } : {}),
      title: masked ? lockedSecretLabel : loader.translate(m.labelKey),
      unlocked,
      secret: isSecret,
      masked,
      ...(!unlocked && !masked && m.hintKey ? { hint: loader.tryTranslate(m.hintKey) } : {}),
      ...(!masked && m.era ? { era: m.era } : {}),
      ...(m.rare ? { rare: true } : {}),
    };
  });

  const endingMap = new Map(globalChunk.endings.map((e) => [e.id, e]));
  const archMap = new Map(globalChunk.archetypes.map((a) => [a.id, a]));
  const milestoneMap = new Map(globalChunk.milestones.map((m) => [m.id, m]));
  const identityPool = loader.getIdentityPool();
  const locale = loader.getLocale();
  const defaultLocale = loader.getManifest().defaultLocale;

  const memorialLog: MemorialEntryView[] = compendium.memorialLog.map((entry) => {
    const ending = endingMap.get(entry.endingId);
    const arch = entry.archetypeId ? archMap.get(entry.archetypeId) : undefined;
    const persona = identityPool
      ? resolvePersonaView(
          rollPersonaIndices(entry.seed, identityPool, defaultLocale),
          identityPool,
          locale,
          defaultLocale,
        )
      : undefined;
    const topMilestones = entry.topMilestoneIds
      .map((id) => {
        const def = milestoneMap.get(id);
        return def ? loader.translate(def.labelKey) : (loader.tryTranslate(`m.${id}`) ?? id);
      })
      .filter((s) => s.length > 0);

    return {
      seed: entry.seed,
      endedAt: entry.endedAt,
      endingId: entry.endingId,
      endingTitle: ending ? loader.translate(ending.titleKey) : entry.endingId,
      ...(ending ? { endingCategory: ending.category } : {}),
      ...(arch ? { archetypeTitle: loader.translate(arch.titleKey) } : {}),
      topMilestones,
      finalPhase: entry.finalPhase,
      finalTurn: entry.finalTurn,
      finalFocusTicks: entry.finalFocusTicks,
      ...(entry.startAge !== undefined ? { startAge: entry.startAge } : {}),
      ...(entry.finalAge !== undefined ? { finalAge: entry.finalAge } : {}),
      ...(persona ? { persona } : {}),
    };
  });

  return {
    endings: {
      unlockedCount: endingEntries.filter((e) => e.unlocked).length,
      totalCount: endingEntries.length,
      entries: endingEntries,
    },
    archetypes: {
      unlockedCount: archetypeEntries.filter((e) => e.unlocked).length,
      totalCount: archetypeEntries.length,
      entries: archetypeEntries,
    },
    milestones: {
      unlockedCount: milestoneEntries.filter((e) => e.unlocked).length,
      totalCount: milestoneEntries.length,
      entries: milestoneEntries,
    },
    memorialLog,
    ...(compendium.lastDailyDate ? { lastDailyDate: compendium.lastDailyDate } : {}),
  };
}
