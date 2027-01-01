import type {
  AssetManifestEntry,
  CharacterResolvedState,
  Ending,
  GameState,
  GlobalChunk,
  NpcRecord,
  ResolvedCharacterLayer,
  ResolvedPersonaView,
} from "@zerostory/schema";
import { type ActiveNpcContext, resolveNpcContext } from "./cast-resolver.ts";
import { resolveCharacterRig, resolveCharacterState } from "./character-resolver.ts";
import type { LifeChronicleEntry, LifeChronicleKind } from "./chronicle.ts";
import type { ChunkLoader } from "./chunk-loader.ts";
import type { MemorialEntry, MemorialEntryView } from "./compendium-store.ts";
import { ENGINE_SCHEMA_VERSION } from "./constants.ts";
import { resolvePersonaView, rollPersonaIndices } from "./identity-resolver.ts";
import type { RunArchiveRecord, RunSlideNpcRef, RunSlideRecord } from "./run-archive-store.ts";
import type { EndingView, SessionView, StatView } from "./session.ts";
import { resolveStatPresentation } from "./state-store.ts";

export interface RunSlideView {
  id: string;
  index: number;
  kind: LifeChronicleKind;
  turn: number;
  phase: number;
  age?: number;
  yearsTraveled?: number;
  storyletId?: string;
  actionId?: string;
  title: string;
  choiceLabel?: string;
  summary: string;
  bgTag?: string;
  bgUrl?: string;
  bgAsset?: AssetManifestEntry;
  badge?: string;
  statSnapshot?: Record<string, number>;
  /** True when a storylet/key was removed in a later World Pack version and fell back cleanly. */
  missingLocale?: boolean;
}

/**
 * Shared locale-live snapshot consumed by social card renderers for BOTH
 * live game-over views and archived/legacy Past Runs.
 */
export interface ShareCardSnapshot {
  worldTitle: string;
  locale: string;
  seed: number;
  endedAt?: number;
  dailyDate?: string;
  phase: number;
  maxPhase: number;
  turn: number;
  age?: number;
  startAge?: number;
  yearsTraveled?: number;
  persona?: ResolvedPersonaView;
  ending: EndingView;
  stats: StatView[];
  axes: StatView[];
  rawStats: Record<string, number>;
  rawAxes: Record<string, number>;
  flags: string[];
  characterState?: CharacterResolvedState;
  characterLayers?: ResolvedCharacterLayer[];
  slides: RunSlideView[];
}

export interface ArchivedRunView extends ShareCardSnapshot {
  finalFocusTicks: number;
  hasArchive: boolean;
  hasSlides: boolean;
  hasFullSnapshot: boolean;
}

export interface StatTransitionPoint {
  slideIndex: number;
  turn: number;
  phase: number;
  age?: number;
  fromValue?: number;
  toValue: number;
}

export interface SlideProjectionContext {
  seed: number;
  startAge?: number;
  flags?: ReadonlyArray<string>;
  persona?: ResolvedPersonaView;
  axes?: Record<string, number>;
}

function buildSyntheticState(params: {
  seed: number;
  phase: number;
  turn: number;
  age?: number;
  startAge?: number;
  stats: Record<string, number>;
  axes?: Record<string, number>;
  flags?: ReadonlyArray<string>;
  milestones?: ReadonlyArray<string>;
  worldHash: string;
}): GameState {
  return {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    worldHash: params.worldHash,
    phase: Math.max(1, params.phase),
    tick: 0,
    turn: Math.max(1, params.turn),
    stats: { ...params.stats },
    axes: { ...(params.axes ?? {}) },
    inventory: {},
    flags: params.flags ? [...params.flags] : [],
    visitedStorylets: {},
    milestones: params.milestones ? [...params.milestones] : [],
    loadedChunkIds: [],
    seed: params.seed,
    rngState: params.seed | 0,
    ...(params.age !== undefined ? { age: params.age } : {}),
    ...(params.startAge !== undefined ? { startAge: params.startAge } : {}),
  };
}

function resolveSlideNpcContext(
  npcRef: RunSlideNpcRef | undefined,
  globalChunk: GlobalChunk,
  loader: ChunkLoader,
): ActiveNpcContext | undefined {
  if (!npcRef || !globalChunk.cast) return undefined;
  const template = globalChunk.cast.templates.find((t) => t.id === npcRef.templateId);
  const synthNpc: NpcRecord = {
    id: npcRef.templateId,
    templateId: npcRef.templateId,
    category: template?.category ?? "friend",
    nameIndex: npcRef.nameIndex,
    ...(npcRef.countryIndex !== undefined ? { countryIndex: npcRef.countryIndex } : {}),
    traitIndices: npcRef.traitIndices ?? [],
    status: "alive",
    affinity: npcRef.affinity,
    joinedPhase: 1,
  };
  return resolveNpcContext(synthNpc, globalChunk.cast, (k) => loader.translate(k), {
    pool: loader.getIdentityPool(),
    locale: loader.getLocale(),
    defaultLocale: loader.getManifest().defaultLocale,
  });
}

function resolveBadgeFromState(
  state: GameState,
  globalChunk: GlobalChunk,
  loader: ChunkLoader,
): string | undefined {
  const badgeStat = globalChunk.stats.find((s) => s.displayMode === "badge");
  if (!badgeStat) return undefined;
  const pres = resolveStatPresentation(badgeStat, state);
  return loader.translate(pres.labelKey, state);
}

function resolvePersonaForProjection(
  seed: number,
  flags: ReadonlyArray<string> | undefined,
  loader: ChunkLoader,
  override?: ResolvedPersonaView,
): ResolvedPersonaView | undefined {
  if (override) return override;
  const pool = loader.getIdentityPool();
  if (!pool) return undefined;
  const defaultLocale = loader.getManifest().defaultLocale;
  const indices = rollPersonaIndices(seed, pool, defaultLocale);
  return resolvePersonaView(indices, pool, loader.getLocale(), defaultLocale, flags);
}

function resolveAssetFields(
  bgTag: string | undefined,
  loader: ChunkLoader,
): { bgTag?: string; bgUrl?: string; bgAsset?: AssetManifestEntry } {
  if (!bgTag) return {};
  const bgUrl = loader.getAssetUrl(bgTag);
  const bgAsset = loader.getAssetEntry(bgTag);
  return {
    bgTag,
    ...(bgUrl ? { bgUrl } : {}),
    ...(bgAsset ? { bgAsset } : {}),
  };
}

/**
 * Years elapsed from `startAge` to `finalAge`, clamped at 0. Shared by live
 * slide projection and archived/legacy Past Run projections.
 */
export function yearsTraveledSince(finalAge?: number, startAge?: number): number | undefined {
  return finalAge !== undefined && startAge !== undefined
    ? Math.max(0, finalAge - startAge)
    : undefined;
}

/**
 * Resolves character state + rig layers for a projected ending. Shared by
 * archived-run and legacy-memorial projection paths.
 */
export function resolveCharacterProjection(
  state: GameState,
  globalChunk: GlobalChunk,
  loader: ChunkLoader,
  endingCategory: Ending["category"],
): {
  characterState: CharacterResolvedState | undefined;
  characterLayers: ResolvedCharacterLayer[] | undefined;
} {
  const charPack = loader.getCharacterPack();
  const characterState = globalChunk.character
    ? resolveCharacterState(state, globalChunk.character, endingCategory)
    : undefined;
  const characterLayers =
    globalChunk.character && charPack
      ? resolveCharacterRig(state, globalChunk.character, charPack, endingCategory)
      : undefined;
  return { characterState, characterLayers };
}

/**
 * Project compact locale-free `RunSlideRecord[]` into live localized `RunSlideView[]`
 * with fresh asset URLs. Shared by both live `GameSession` and archived Past Runs.
 */
export function projectRunSlides(
  records: ReadonlyArray<RunSlideRecord>,
  ctx: SlideProjectionContext,
  globalChunk: GlobalChunk,
  loader: ChunkLoader,
): RunSlideView[] {
  const persona = resolvePersonaForProjection(ctx.seed, ctx.flags, loader, ctx.persona);
  const endingMap = new Map(globalChunk.endings.map((e) => [e.id, e]));

  return records.map((rec, index) => {
    const stats = rec.stats ?? {};
    const synthState = buildSyntheticState({
      seed: ctx.seed,
      phase: rec.phase,
      turn: rec.turn,
      age: rec.age,
      startAge: ctx.startAge,
      stats,
      axes: ctx.axes,
      flags: ctx.flags,
      worldHash: globalChunk.worldHash,
    });
    const activeNpc = resolveSlideNpcContext(rec.npcRef, globalChunk, loader);
    const interpCtx = { persona, activeNpc };
    const badge =
      Object.keys(stats).length > 0
        ? resolveBadgeFromState(synthState, globalChunk, loader)
        : undefined;
    const yearsTraveled = yearsTraveledSince(rec.age, ctx.startAge);

    let id: string;
    let title = "";
    let choiceLabel: string | undefined;
    let summary = "";
    let missingLocale = false;
    let bgTag = rec.bgTag;

    if (rec.kind === "birth") {
      id = `birth-${ctx.seed}`;
      title = persona
        ? `${persona.displayName} · ${persona.job}`
        : (loader.tryTranslate("world.title", synthState, interpCtx) ?? `#${ctx.seed}`);
      summary = persona ? [persona.subtitle, persona.rarityLabel].filter(Boolean).join(" · ") : "";
    } else if (rec.kind === "ending") {
      const endingId = rec.endingId ?? "ending";
      id = `ending-${endingId}-${rec.turn}`;
      const endingDef = endingMap.get(endingId);
      const titleKey = endingDef?.titleKey ?? `ending.${endingId}.title`;
      const epilogueKey = endingDef?.epilogueKey ?? `ending.${endingId}.epilogue`;
      const resolvedTitle = loader.tryTranslate(titleKey, synthState, interpCtx);
      const resolvedSummary = loader.tryTranslate(epilogueKey, synthState, interpCtx);
      if (resolvedTitle === undefined) missingLocale = true;
      title = resolvedTitle ?? endingId;
      summary = resolvedSummary ?? "";
      bgTag = bgTag ?? endingDef?.bgTag;
    } else {
      const storyletId = rec.storyletId ?? `slide_${index}`;
      id = `turn-${rec.turn}-${storyletId}`;
      const titleKey = `storylet.${storyletId}.title`;
      const resolvedTitle = loader.tryTranslate(titleKey, synthState, interpCtx);
      if (resolvedTitle === undefined) missingLocale = true;
      title = resolvedTitle ?? storyletId;

      if (rec.actionId) {
        const labelKey = `storylet.${storyletId}.action.${rec.actionId}.label`;
        choiceLabel = loader.tryTranslate(labelKey, synthState, interpCtx);
      }

      const outcomeKey =
        rec.outcomeKey ??
        (rec.actionId ? `storylet.${storyletId}.action.${rec.actionId}.outcome` : undefined);
      if (outcomeKey) {
        const resolvedOutcome = loader.tryTranslate(outcomeKey, synthState, interpCtx);
        if (resolvedOutcome === undefined) missingLocale = true;
        summary = resolvedOutcome ?? "";
      }
    }

    const assetFields = resolveAssetFields(bgTag, loader);

    return {
      id,
      index,
      kind: rec.kind,
      turn: rec.turn,
      phase: rec.phase,
      ...(rec.age !== undefined ? { age: rec.age } : {}),
      ...(yearsTraveled !== undefined ? { yearsTraveled } : {}),
      ...(rec.storyletId ? { storyletId: rec.storyletId } : {}),
      ...(rec.actionId ? { actionId: rec.actionId } : {}),
      title,
      ...(choiceLabel !== undefined ? { choiceLabel } : {}),
      summary,
      ...assetFields,
      ...(badge ? { badge } : {}),
      ...(rec.stats ? { statSnapshot: { ...rec.stats } } : {}),
      ...(missingLocale ? { missingLocale: true } : {}),
    };
  });
}

/**
 * Convert projected `RunSlideView[]` into backward-compatible `LifeChronicleEntry[]`.
 */
export function slidesToChronicleEntries(
  slides: ReadonlyArray<RunSlideView>,
): LifeChronicleEntry[] {
  return slides.map((s) => ({
    id: s.id,
    kind: s.kind,
    turn: s.turn,
    phase: s.phase,
    ...(s.age !== undefined ? { age: s.age } : {}),
    title: s.title,
    ...(s.choiceLabel !== undefined ? { choiceLabel: s.choiceLabel } : {}),
    ...(s.actionId !== undefined ? { actionId: s.actionId } : {}),
    summary: s.summary,
    ...(s.bgTag ? { bgTag: s.bgTag } : {}),
    ...(s.bgUrl ? { bgUrl: s.bgUrl } : {}),
    ...(s.badge ? { badge: s.badge } : {}),
    ...(s.statSnapshot ? { statSnapshot: { ...s.statSnapshot } } : {}),
  }));
}

function buildProjectedStats(
  state: GameState,
  globalChunk: GlobalChunk,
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

function buildProjectedAxes(
  state: GameState,
  globalChunk: GlobalChunk,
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

function buildProjectedEndingView(params: {
  endingId: string;
  endingDef?: Ending;
  fallbackTitle?: string;
  fallbackCategory?: Ending["category"];
  archetypeId?: string;
  fallbackArchetypeTitle?: string;
  topMilestoneIds: ReadonlyArray<string>;
  fallbackTopMilestones?: ReadonlyArray<string>;
  endingBgTag?: string;
  state: GameState;
  persona?: ResolvedPersonaView;
  globalChunk: GlobalChunk;
  loader: ChunkLoader;
}): EndingView {
  const {
    endingId,
    endingDef,
    fallbackTitle,
    fallbackCategory,
    archetypeId,
    fallbackArchetypeTitle,
    topMilestoneIds,
    fallbackTopMilestones,
    endingBgTag,
    state,
    persona,
    globalChunk,
    loader,
  } = params;

  const title = endingDef
    ? loader.translate(endingDef.titleKey, state, persona)
    : (loader.tryTranslate(`ending.${endingId}.title`, state, persona) ??
      fallbackTitle ??
      endingId);
  const epilogue = endingDef
    ? loader.translate(endingDef.epilogueKey, state, persona)
    : (loader.tryTranslate(`ending.${endingId}.epilogue`, state, persona) ?? "");
  const category: Ending["category"] = endingDef?.category ?? fallbackCategory ?? "rescue";

  const archDef = archetypeId
    ? globalChunk.archetypes.find((a) => a.id === archetypeId)
    : undefined;
  const archetype = archDef
    ? { id: archDef.id, title: loader.translate(archDef.titleKey, state, persona) }
    : archetypeId
      ? {
          id: archetypeId,
          title:
            loader.tryTranslate(`arch.${archetypeId}`, state, persona) ??
            fallbackArchetypeTitle ??
            archetypeId,
        }
      : fallbackArchetypeTitle
        ? { id: "", title: fallbackArchetypeTitle }
        : undefined;

  const milestoneMap = new Map(globalChunk.milestones.map((m) => [m.id, m]));
  const topMilestones =
    topMilestoneIds.length > 0
      ? topMilestoneIds
          .map((id) => {
            const def = milestoneMap.get(id);
            return def
              ? loader.translate(def.labelKey, state, persona)
              : (loader.tryTranslate(`m.${id}`, state, persona) ?? id);
          })
          .filter((s) => s.length > 0)
      : [...(fallbackTopMilestones ?? [])];

  const bgTag = endingDef?.bgTag ?? endingBgTag ?? "";
  const bgUrl = bgTag ? loader.getAssetUrl(bgTag) : "";
  const bgAsset = bgTag ? loader.getAssetEntry(bgTag) : undefined;

  return {
    id: endingId,
    category,
    title,
    epilogue,
    ...(archetype ? { archetype } : {}),
    milestoneIds: [...topMilestoneIds],
    topMilestoneIds: [...topMilestoneIds],
    topMilestones,
    bgTag,
    bgUrl,
    ...(bgAsset ? { bgAsset } : {}),
    ...(endingDef?.audioTag
      ? {
          audioTag: endingDef.audioTag,
          audioUrl: loader.getAssetUrl(endingDef.audioTag),
          audioAsset: loader.getAudioAsset(endingDef.audioTag),
        }
      : {}),
    ...(endingDef?.sfxTag
      ? {
          sfxTag: endingDef.sfxTag,
          sfxUrl: loader.getAssetUrl(endingDef.sfxTag),
          sfxAsset: loader.getAudioAsset(endingDef.sfxTag),
        }
      : {}),
  };
}

/**
 * Lazily hydrates only the locale chunks referenced by an archived run and
 * projects a complete, locale-live, asset-URL-fresh `ArchivedRunView`.
 */
export async function projectArchivedRun(
  archive: RunArchiveRecord,
  globalChunk: GlobalChunk,
  loader: ChunkLoader,
): Promise<ArchivedRunView> {
  if (archive.chunkIds.length > 0) {
    await loader.ensureLocaleChunks(archive.chunkIds, { ignoreMissing: true });
  }

  const endingDef = globalChunk.endings.find((e) => e.id === archive.endingId);
  const rawStats = { ...archive.snapshot.stats };
  const rawAxes = { ...archive.snapshot.axes };
  const flags = [...archive.snapshot.flags];

  const synthState = buildSyntheticState({
    seed: archive.seed,
    phase: archive.finalPhase,
    turn: archive.finalTurn,
    age: archive.finalAge,
    startAge: archive.startAge,
    stats: rawStats,
    axes: rawAxes,
    flags,
    milestones: archive.topMilestoneIds,
    worldHash: globalChunk.worldHash,
  });

  const persona = resolvePersonaForProjection(archive.seed, flags, loader);
  const slides = projectRunSlides(
    archive.slides,
    {
      seed: archive.seed,
      startAge: archive.startAge,
      flags,
      persona,
      axes: rawAxes,
    },
    globalChunk,
    loader,
  );

  const ending = buildProjectedEndingView({
    endingId: archive.endingId,
    endingDef,
    archetypeId: archive.archetypeId,
    topMilestoneIds: archive.topMilestoneIds,
    endingBgTag: archive.snapshot.endingBgTag,
    state: synthState,
    persona,
    globalChunk,
    loader,
  });

  const hasFullSnapshot = Object.keys(rawStats).length > 0 || Object.keys(rawAxes).length > 0;
  const stats = hasFullSnapshot ? buildProjectedStats(synthState, globalChunk, loader) : [];
  const axes = hasFullSnapshot ? buildProjectedAxes(synthState, globalChunk, loader) : [];

  const { characterState, characterLayers } = resolveCharacterProjection(
    synthState,
    globalChunk,
    loader,
    ending.category,
  );

  const yearsTraveled = yearsTraveledSince(archive.finalAge, archive.startAge);

  return {
    worldTitle: loader.translate("world.title", synthState, persona),
    locale: loader.getLocale(),
    seed: archive.seed,
    endedAt: archive.endedAt,
    ...(archive.dailyDate ? { dailyDate: archive.dailyDate } : {}),
    phase: archive.finalPhase,
    maxPhase: globalChunk.maxPhase,
    turn: archive.finalTurn,
    finalFocusTicks: archive.finalFocusTicks,
    ...(archive.finalAge !== undefined ? { age: archive.finalAge } : {}),
    ...(archive.startAge !== undefined ? { startAge: archive.startAge } : {}),
    ...(yearsTraveled !== undefined ? { yearsTraveled } : {}),
    ...(persona ? { persona } : {}),
    ending,
    stats,
    axes,
    rawStats,
    rawAxes,
    flags,
    ...(characterState ? { characterState } : {}),
    ...(characterLayers && characterLayers.length > 0 ? { characterLayers } : {}),
    slides,
    hasArchive: true,
    hasSlides: slides.length > 0,
    hasFullSnapshot,
  };
}

function isMemorialEntryView(entry: MemorialEntry | MemorialEntryView): entry is MemorialEntryView {
  return "endingTitle" in entry;
}

/**
 * Unified Past Run projection supporting both newly archived runs and legacy
 * `CompendiumState.memorialLog` entries (synthesizing a locale-live, reshareable
 * card view when no `RunArchiveRecord` exists yet).
 */
export async function projectMemorialRun(
  memorial: MemorialEntry | MemorialEntryView,
  archive: RunArchiveRecord | null | undefined,
  globalChunk: GlobalChunk,
  loader: ChunkLoader,
): Promise<ArchivedRunView> {
  if (archive) {
    return projectArchivedRun(archive, globalChunk, loader);
  }

  const endingDef = globalChunk.endings.find((e) => e.id === memorial.endingId);
  const defaultStats: Record<string, number> = {};
  for (const s of globalChunk.stats) {
    defaultStats[s.id] = s.initial;
  }
  const defaultAxes: Record<string, number> = {};
  for (const a of globalChunk.axes) {
    defaultAxes[a.id] = a.initial;
  }

  const topMilestoneIds = isMemorialEntryView(memorial) ? [] : memorial.topMilestoneIds;
  const fallbackTopMilestones = isMemorialEntryView(memorial) ? memorial.topMilestones : undefined;

  const synthState = buildSyntheticState({
    seed: memorial.seed,
    phase: memorial.finalPhase,
    turn: memorial.finalTurn,
    age: memorial.finalAge,
    startAge: memorial.startAge,
    stats: defaultStats,
    axes: defaultAxes,
    flags: [],
    milestones: topMilestoneIds,
    worldHash: globalChunk.worldHash,
  });

  const persona = resolvePersonaForProjection(
    memorial.seed,
    undefined,
    loader,
    isMemorialEntryView(memorial) ? memorial.persona : undefined,
  );

  const ending = buildProjectedEndingView({
    endingId: memorial.endingId,
    endingDef,
    fallbackTitle: isMemorialEntryView(memorial) ? memorial.endingTitle : undefined,
    fallbackCategory: isMemorialEntryView(memorial) ? memorial.endingCategory : undefined,
    archetypeId: isMemorialEntryView(memorial) ? undefined : memorial.archetypeId,
    fallbackArchetypeTitle: isMemorialEntryView(memorial) ? memorial.archetypeTitle : undefined,
    topMilestoneIds,
    fallbackTopMilestones,
    state: synthState,
    persona,
    globalChunk,
    loader,
  });

  const { characterState, characterLayers } = resolveCharacterProjection(
    synthState,
    globalChunk,
    loader,
    ending.category,
  );

  const yearsTraveled = yearsTraveledSince(memorial.finalAge, memorial.startAge);

  return {
    worldTitle: loader.translate("world.title", synthState, persona),
    locale: loader.getLocale(),
    seed: memorial.seed,
    endedAt: memorial.endedAt,
    phase: memorial.finalPhase,
    maxPhase: globalChunk.maxPhase,
    turn: memorial.finalTurn,
    finalFocusTicks: memorial.finalFocusTicks,
    ...(memorial.finalAge !== undefined ? { age: memorial.finalAge } : {}),
    ...(memorial.startAge !== undefined ? { startAge: memorial.startAge } : {}),
    ...(yearsTraveled !== undefined ? { yearsTraveled } : {}),
    ...(persona ? { persona } : {}),
    ending,
    stats: [],
    axes: [],
    rawStats: {},
    rawAxes: {},
    flags: [],
    ...(characterState ? { characterState } : {}),
    ...(characterLayers && characterLayers.length > 0 ? { characterLayers } : {}),
    slides: [],
    hasArchive: false,
    hasSlides: false,
    hasFullSnapshot: false,
  };
}

/**
 * Adapt a live game-over `SessionView` into the shared `ShareCardSnapshot` contract
 * so one card renderer serves both live endings and archived/legacy Past Runs.
 */
export function toShareCardSnapshot(view: SessionView, endedAt?: number): ShareCardSnapshot | null {
  if (!view.ending) return null;
  return {
    worldTitle: view.worldTitle,
    locale: view.locale,
    seed: view.state.seed,
    ...(endedAt !== undefined ? { endedAt } : {}),
    ...(view.dailyDate ? { dailyDate: view.dailyDate } : {}),
    phase: view.phase,
    maxPhase: view.maxPhase,
    turn: view.turn,
    ...(view.age !== undefined ? { age: view.age } : {}),
    ...(view.startAge !== undefined ? { startAge: view.startAge } : {}),
    ...(view.yearsTraveled !== undefined ? { yearsTraveled: view.yearsTraveled } : {}),
    ...(view.persona ? { persona: view.persona } : {}),
    ending: view.ending,
    stats: view.stats,
    axes: view.axes,
    rawStats: { ...view.state.stats },
    rawAxes: { ...view.state.axes },
    flags: [...view.state.flags],
    ...(view.characterState ? { characterState: view.characterState } : {}),
    ...(view.characterLayers && view.characterLayers.length > 0
      ? { characterLayers: view.characterLayers }
      : {}),
    slides: view.slides,
  };
}

/**
 * Extract ordered transitions for a tracked numeric stat (e.g. an era stat)
 * across projected slides, useful for era badges and timeline segments.
 */
export function extractStatTransitions(
  slides: ReadonlyArray<RunSlideView>,
  statId: string,
): StatTransitionPoint[] {
  const out: StatTransitionPoint[] = [];
  let prev: number | undefined;

  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    if (!slide) continue;
    const val = slide.statSnapshot?.[statId];
    if (val === undefined || !Number.isFinite(val)) continue;
    if (prev === undefined || val !== prev) {
      out.push({
        slideIndex: slide.index ?? i,
        turn: slide.turn,
        phase: slide.phase,
        ...(slide.age !== undefined ? { age: slide.age } : {}),
        ...(prev !== undefined ? { fromValue: prev } : {}),
        toValue: val,
      });
      prev = val;
    }
  }

  return out;
}
