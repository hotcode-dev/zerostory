import type {
  ActionRouter,
  AssetManifestEntry,
  AudioAssetManifestEntry,
  CharacterResolvedState,
  DeflectionReason,
  Ending,
  GameState,
  GlobalChunk,
  ItemKind,
  JournalEntry,
  NpcCategory,
  NpcStatus,
  OffStoryletCommand,
  PlayerInput,
  Predicate,
  ResolvedCharacterLayer,
  ResolvedPersonaView,
  StatDisplayMode,
  Storylet,
} from "@zerostory/schema";
import { computeMortalityChance } from "./age.ts";
import { type AutopilotPersonality, chooseAutopilotAction } from "./autopilot.ts";
import {
  type ActiveNpcContext,
  matchesNpcFilter,
  resolveNpcContext,
  resolveNpcStrings,
} from "./cast-resolver.ts";
import { resolveCharacterRig, resolveCharacterState } from "./character-resolver.ts";
import type { LifeChronicleEntry } from "./chronicle.ts";
import { ChunkLoader, type Fetcher, createFetchFetcher } from "./chunk-loader.ts";
import { type CohortPercentileSummary, computeCohortComparison } from "./cohort.ts";
import {
  type OffStoryletRejectReason,
  dispatchOffStoryletCommand,
  getPhaseBudgets,
} from "./command-reducer.ts";
import {
  type CompendiumView,
  type MemorialEntry,
  type MemorialEntryView,
  createEmptyCompendium,
  loadCompendium,
  projectCompendiumView,
  recordCompletedRun,
} from "./compendium-store.ts";
import { isIsoDateString } from "./daily-seed.ts";
import {
  type FocusTickRejectReason,
  advanceFocusTick,
  reconcileActiveFocus,
  resolveFocusInterrupt,
} from "./focus-reducer.ts";
import { resolvePersonaView, rollPersonaIndices } from "./identity-resolver.ts";
import {
  evaluateArchetype,
  evaluateEnding,
  getFallbackEnding,
  hasEligibleAction,
  selectBeatCheckpointOnly,
  selectNextStorylet,
  selectTopMilestones,
} from "./matcher.ts";
import { isNpcAvailable } from "./npc-availability.ts";
import { evaluatePredicate } from "./predicate-eval.ts";
import { SeededRNG } from "./rng.ts";
import { DeterministicButtonRouter } from "./router.ts";
import {
  type RunArchiveRecord,
  type RunSlideNpcRef,
  type RunSlideRecord,
  capRunSlides,
  clearRunDraft,
  findRunArchive,
  loadRunArchives,
  loadRunDraft,
  recordRunArchive,
  saveRunDraft,
} from "./run-archive-store.ts";
import {
  type ArchivedRunView,
  type RunSlideView,
  projectMemorialRun,
  projectRunSlides,
  slidesToChronicleEntries,
} from "./run-projection.ts";
import {
  type HydrationStatus,
  type StateStorage,
  type TurnDelta,
  applyEffects,
  cloneCast,
  createInitialState,
  deserializeState,
  getItemMaxStack,
  getSaveKey,
  isValidGameState,
  projectTurnDelta,
  resolveStatPresentation,
  serializeState,
} from "./state-store.ts";

export interface StatEffectPreview {
  statId: string;
  label: string;
  delta: number;
}

export interface ItemEffectPreview {
  itemId: string;
  label: string;
  delta: number;
}

export interface StatView {
  id: string;
  label: string;
  description?: string;
  value: number;
  min: number;
  max?: number;
  displayMode: StatDisplayMode;
}

export interface InventoryItemView {
  id: string;
  label: string;
  description?: string;
  statEffects?: StatEffectPreview[];
  kind: ItemKind;
  qty: number;
  maxStack: number;
  canUse: boolean;
  disabledReason?: string;
}

export interface ShopItemView {
  id: string;
  label: string;
  description?: string;
  statEffects?: StatEffectPreview[];
  kind: ItemKind;
  priceStat: string;
  priceLabel: string;
  priceAmount: number;
  ownedQty: number;
  canBuy: boolean;
  disabledReason?: string;
}

export interface NpcActionView {
  id: string;
  label: string;
  statEffects?: StatEffectPreview[];
  available: boolean;
  disabledReason?: string;
  cooldownRemainingPhases?: number;
}

export interface NpcView {
  id: string;
  templateId: string;
  category: NpcCategory;
  role: string;
  name: string;
  traits: string[];
  status: NpcStatus;
  affinity: number;
  actions: NpcActionView[];
  canGift: boolean;
  characterProfileId?: string;
  characterState?: CharacterResolvedState;
  characterLayers?: ResolvedCharacterLayer[];
  characterCanvas?: { width: number; height: number };
}

export interface ActionView {
  id: string;
  label: string;
  description?: string;
  timeCost: number;
  statEffects?: StatEffectPreview[];
  itemEffects?: ItemEffectPreview[];
  sfxTag?: string;
  sfxUrl?: string;
  sfxAsset?: AudioAssetManifestEntry;
}

export interface StatRequirementHint {
  statId: string;
  label: string;
  required: number;
  current: number;
}

export interface LockedActionView {
  id: string;
  label: string;
  description?: string;
  timeCost: number;
  missingStats: StatRequirementHint[];
}

export interface StoryletView {
  id: string;
  chunkId: string;
  title: string;
  body: string;
  bgTag: string;
  bgUrl: string;
  bgAsset?: AssetManifestEntry;
  audioTag?: string;
  audioUrl?: string;
  audioAsset?: AudioAssetManifestEntry;
  sfxTag?: string;
  sfxUrl?: string;
  sfxAsset?: AudioAssetManifestEntry;
  actions: ActionView[];
  lockedActions?: LockedActionView[];
}

export interface EndingView {
  id: string;
  category: Ending["category"];
  title: string;
  epilogue: string;
  archetype?: { id: string; title: string };
  milestoneIds: string[];
  topMilestoneIds: string[];
  topMilestones: string[];
  bgTag: string;
  bgUrl: string;
  bgAsset?: AssetManifestEntry;
  audioTag?: string;
  audioUrl?: string;
  audioAsset?: AudioAssetManifestEntry;
  sfxTag?: string;
  sfxUrl?: string;
  sfxAsset?: AudioAssetManifestEntry;
}

export interface FocusModeView {
  id: string;
  label: string;
  available: boolean;
  active: boolean;
  timeCost: number;
  statEffects?: StatEffectPreview[];
  bgTag?: string;
  bgUrl?: string;
  bgAsset?: AssetManifestEntry;
  audioTag?: string;
  audioUrl?: string;
  audioAsset?: AudioAssetManifestEntry;
  sfxTag?: string;
  sfxUrl?: string;
  sfxAsset?: AudioAssetManifestEntry;
}

export interface JournalEntryView {
  focusTicks: number;
  phase: number;
  tick: number;
  focusId: string;
  focusLabel: string;
  text: string;
  statDeltas?: Record<string, number>;
}

export interface SessionView {
  state: GameState;
  hydrationStatus: HydrationStatus;
  turnDelta: TurnDelta | null;
  locale: string;
  availableLocales: string[];
  worldTitle: string;
  phase: number;
  tick: number;
  ticksPerPhase: number;
  maxPhase: number;
  turn: number;
  age?: number;
  startAge?: number;
  yearsTraveled?: number;
  mortalityRisk?: number;
  stats: StatView[];
  axes: StatView[];
  inventoryItems: InventoryItemView[];
  shopItems: ShopItemView[];
  cast?: NpcView[];
  activeNpc?: NpcView;
  remainingSocialActions: number;
  remainingItemActions: number;
  milestones: string[];
  currentStorylet: StoryletView | null;
  lastOutcomeText: string | null;
  lastDeflectionReason: DeflectionReason | null;
  ending: EndingView | null;
  isGameOver: boolean;
  hasAudioAssets: boolean;
  characterState?: CharacterResolvedState;
  characterLayers?: ResolvedCharacterLayer[];
  persona?: ResolvedPersonaView;
  focusModes?: FocusModeView[];
  activeFocusId?: string;
  journal: JournalEntryView[];
  chronicle: LifeChronicleEntry[];
  slides: RunSlideView[];
  idleBgUrl?: string;
  idleBgAsset?: AssetManifestEntry;
  idleAudioUrl?: string;
  idleAudioAsset?: AudioAssetManifestEntry;
  dailyDate?: string;
  compendium: CompendiumView;
}

export interface DispatchOffStoryletResponse {
  ok: boolean;
  reason?: OffStoryletRejectReason;
  view: SessionView;
}

export interface TickFocusResponse {
  ok: boolean;
  reason?: FocusTickRejectReason;
  interrupted: boolean;
  storyletId?: string;
  journalEntry?: JournalEntry;
  sfxUrl?: string;
  view: SessionView;
}

export interface GameSessionOptions {
  loader: ChunkLoader;
  router?: ActionRouter;
  seed?: number;
  dailyDate?: string;
  preferredLocale?: string;
  storage?: StateStorage;
  now?: number | (() => number);
}

export interface CreateGameSessionOptions {
  packUrl?: string;
  fetcher?: Fetcher;
  router?: ActionRouter;
  seed?: number;
  dailyDate?: string;
  preferredLocale?: string;
  savedState?: GameState | string | null;
  storage?: StateStorage;
  now?: number | (() => number);
}

export function withActiveStoryletFields(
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

export async function createGameSession(
  options: CreateGameSessionOptions = {},
): Promise<{ session: GameSession; view: SessionView }> {
  const baseUrl = options.packUrl ?? ".";
  const fetcher = options.fetcher ?? createFetchFetcher(baseUrl).fetcher;
  const loader = new ChunkLoader({ fetcher, baseUrl });
  const session = new GameSession({
    loader,
    router: options.router,
    seed: options.seed,
    dailyDate: options.dailyDate,
    preferredLocale: options.preferredLocale,
    storage: options.storage,
    now: options.now,
  });
  const view = await session.init(options.savedState);
  return { session, view };
}

export class GameSession {
  private readonly loader: ChunkLoader;
  private readonly router: ActionRouter;
  private readonly defaultSeed: number;
  private readonly preferredLocale?: string;
  private readonly storage?: StateStorage;
  private readonly nowOption?: number | (() => number);

  private state: GameState | null = null;
  private activeDailyDate?: string;
  private hydrationStatus: HydrationStatus = "fresh";
  private turnDelta: TurnDelta | null = null;
  private currentStorylet: Storylet | null = null;
  private currentEnding: Ending | null = null;
  private lastOutcomeTextKey: string | null = null;
  private lastDeflectionReason: DeflectionReason | null = null;
  private lastOutcomeNpcId: string | null = null;
  private journal: JournalEntry[] = [];
  private runTrace: RunSlideRecord[] = [];
  private recordedTerminalRun = false;
  private choiceTraceLength = 0;
  private mutexChain: Promise<void> = Promise.resolve();

  constructor(options: GameSessionOptions) {
    this.loader = options.loader;
    this.router = options.router ?? new DeterministicButtonRouter();
    this.defaultSeed = options.seed ?? 1;
    this.activeDailyDate = isIsoDateString(options.dailyDate) ? options.dailyDate : undefined;
    this.preferredLocale = options.preferredLocale;
    this.storage = options.storage;
    this.nowOption = options.now;
  }

  private withLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.mutexChain.then(task, task);
    this.mutexChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private getNow(): number {
    if (typeof this.nowOption === "function") return this.nowOption();
    if (typeof this.nowOption === "number") return this.nowOption;
    return 0;
  }

  private getStorageKey(): string {
    return getSaveKey(this.loader.getManifest().slug);
  }

  private persistState(state: GameState): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.getStorageKey(), serializeState(state));
    } catch {
      // Ignore storage quota/access errors
    }
  }

  private pushJournalEntry(entry: JournalEntry, globalChunk: GlobalChunk): void {
    const cap = globalChunk.focusLoop?.maxJournalEntries ?? 30;
    this.journal.push(entry);
    if (this.journal.length > cap) {
      this.journal.splice(0, this.journal.length - cap);
    }
  }

  async chooseAutopilot(personality: AutopilotPersonality): Promise<SessionView> {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    if (!this.currentStorylet || this.currentEnding) {
      return this.getView();
    }
    const globalChunk = this.loader.getGlobalChunk();
    const actionId = chooseAutopilotAction(
      this.currentStorylet,
      this.state,
      globalChunk,
      personality,
      this.choiceTraceLength,
    );
    if (!actionId) {
      return this.getView();
    }
    return this.choose({ kind: "button", actionId });
  }

  async getCohortComparison(options?: {
    sampleSize?: number;
    siblingCount?: number;
  }): Promise<CohortPercentileSummary> {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    const manifest = this.loader.getManifest();
    const globalChunk = this.loader.getGlobalChunk();
    const allChunkIds = await this.loader.loadAllChunks();
    const allStorylets = this.loader.getAllLoadedStorylets(allChunkIds);
    const ending =
      this.currentEnding ??
      evaluateEnding(this.state, globalChunk) ??
      getFallbackEnding(globalChunk);
    const locale = this.loader.getLocale();
    return computeCohortComparison(this.state, ending, globalChunk, manifest, allStorylets, {
      sampleSize: options?.sampleSize,
      siblingCount: options?.siblingCount,
      identityPool: this.loader.getIdentityPool(),
      locale,
      resolveText: (key) => this.loader.translate(key, this.state ?? undefined),
    });
  }

  private resolveBadgeLabel(state: GameState, globalChunk: GlobalChunk): string | undefined {
    const badgeStat = globalChunk.stats.find((s) => s.displayMode === "badge");
    if (!badgeStat) return undefined;
    const pres = resolveStatPresentation(badgeStat, state);
    return this.loader.translate(pres.labelKey, state);
  }

  private pushSlideRecord(record: RunSlideRecord, worldHash: string, seed: number): void {
    this.runTrace = capRunSlides([...this.runTrace, record]);
    saveRunDraft(this.storage, this.loader.getManifest().slug, {
      v: 1,
      worldHash,
      seed,
      slides: this.runTrace,
    });
  }

  private seedBirthSlide(state: GameState, globalChunk: GlobalChunk): void {
    this.pushSlideRecord(
      {
        kind: "birth",
        turn: state.turn,
        phase: state.phase,
        ...(state.age !== undefined ? { age: state.age } : {}),
        stats: { ...state.stats },
      },
      globalChunk.worldHash,
      state.seed,
    );
  }

  private extractSlideNpcRef(state: GameState): RunSlideNpcRef | undefined {
    const npcId = state.activeNpcId;
    if (!npcId || !state.cast) return undefined;
    const npc = state.cast[npcId];
    if (!npc) return undefined;
    return {
      templateId: npc.templateId,
      nameIndex: npc.nameIndex,
      affinity: npc.affinity,
      ...(npc.countryIndex !== undefined ? { countryIndex: npc.countryIndex } : {}),
      ...(npc.traitIndices.length > 0 ? { traitIndices: [...npc.traitIndices] } : {}),
    };
  }

  private recordChoiceSlide(
    beforeState: GameState,
    afterState: GameState,
    storylet: Storylet,
    actionId: string | undefined,
    outcomeTextKey: string,
    delta: TurnDelta,
    globalChunk: GlobalChunk,
  ): void {
    const beforeBadge = this.resolveBadgeLabel(beforeState, globalChunk);
    const afterBadge = this.resolveBadgeLabel(afterState, globalChunk);
    const badgeChanged = beforeBadge !== afterBadge && afterBadge !== undefined;
    const careerChanged =
      delta.addedFlags.some((f) => f.includes("job_")) ||
      delta.removedFlags.some((f) => f.includes("job_"));
    const milestoneAdded = delta.addedMilestones.length > 0;
    const kind: RunSlideRecord["kind"] = badgeChanged
      ? "era"
      : milestoneAdded
        ? "milestone"
        : careerChanged
          ? "career"
          : "choice";

    const canonicalOutcomeKey = actionId
      ? `storylet.${storylet.id}.action.${actionId}.outcome`
      : undefined;
    const npcRef = this.extractSlideNpcRef(beforeState);

    this.pushSlideRecord(
      {
        kind,
        turn: afterState.turn,
        phase: afterState.phase,
        ...(afterState.age !== undefined ? { age: afterState.age } : {}),
        chunkId: storylet.chunkId,
        storyletId: storylet.id,
        ...(actionId ? { actionId } : {}),
        ...(outcomeTextKey && outcomeTextKey !== canonicalOutcomeKey
          ? { outcomeKey: outcomeTextKey }
          : {}),
        bgTag: storylet.bgTag,
        stats: { ...afterState.stats },
        ...(npcRef ? { npcRef } : {}),
      },
      globalChunk.worldHash,
      afterState.seed,
    );
  }

  private recordTerminalRun(state: GameState, ending: Ending, globalChunk: GlobalChunk): void {
    if (this.recordedTerminalRun) return;
    this.recordedTerminalRun = true;
    const slug = this.loader.getManifest().slug;
    const endedAt = this.getNow();

    this.runTrace = capRunSlides([
      ...this.runTrace,
      {
        kind: "ending",
        turn: state.turn,
        phase: state.phase,
        ...(state.age !== undefined ? { age: state.age } : {}),
        endingId: ending.id,
        bgTag: ending.bgTag,
        stats: { ...state.stats },
      },
    ]);
    clearRunDraft(this.storage, slug);

    if (!this.storage) return;

    const archetype = evaluateArchetype(state, globalChunk);
    const topMilestoneIds = selectTopMilestones(state.milestones, 3, globalChunk.milestones);
    recordCompletedRun(this.storage, slug, {
      seed: state.seed,
      endedAt,
      endingId: ending.id,
      ...(archetype ? { archetypeId: archetype.id } : {}),
      earnedMilestoneIds: state.milestones,
      topMilestoneIds,
      finalPhase: state.phase,
      finalTurn: state.turn,
      finalFocusTicks: state.focusTicks ?? 0,
      choiceTraceLength: this.choiceTraceLength,
      ...(state.startAge !== undefined ? { startAge: state.startAge } : {}),
      ...(state.age !== undefined ? { finalAge: state.age } : {}),
      ...(this.activeDailyDate ? { dailyDate: this.activeDailyDate } : {}),
    });

    const chunkIds: string[] = [];
    const seenChunks = new Set<string>();
    for (const slide of this.runTrace) {
      if (slide.chunkId && slide.chunkId !== "global" && !seenChunks.has(slide.chunkId)) {
        seenChunks.add(slide.chunkId);
        chunkIds.push(slide.chunkId);
      }
    }

    recordRunArchive(this.storage, slug, {
      seed: state.seed,
      endedAt,
      endingId: ending.id,
      ...(archetype ? { archetypeId: archetype.id } : {}),
      topMilestoneIds,
      finalPhase: state.phase,
      finalTurn: state.turn,
      finalFocusTicks: state.focusTicks ?? 0,
      ...(state.startAge !== undefined ? { startAge: state.startAge } : {}),
      ...(state.age !== undefined ? { finalAge: state.age } : {}),
      ...(this.activeDailyDate ? { dailyDate: this.activeDailyDate } : {}),
      chunkIds,
      snapshot: {
        stats: { ...state.stats },
        axes: { ...state.axes },
        flags: [...state.flags],
        ...(ending.bgTag ? { endingBgTag: ending.bgTag } : {}),
      },
      slides: this.runTrace,
    });
  }

  // Shared terminal finalize: strip active-storylet fields, commit the ending,
  // record the run once, and persist. Used by init/choose/tickFocus/dispatchOffStorylet.
  private enterTerminalState(
    candidate: GameState,
    ending: Ending,
    globalChunk: GlobalChunk,
  ): GameState {
    const terminalState = withActiveStoryletFields(candidate, undefined, undefined);
    this.state = terminalState;
    this.currentEnding = ending;
    this.currentStorylet = null;
    this.recordTerminalRun(terminalState, ending, globalChunk);
    this.persistState(terminalState);
    return terminalState;
  }

  private canRestoreStorylet(
    storylet: Storylet,
    state: GameState,
    globalChunk: GlobalChunk,
  ): boolean {
    if (storylet.condition !== undefined && !evaluatePredicate(storylet.condition, state)) {
      return false;
    }
    if (storylet.targetNpc) {
      const boundNpc = state.activeNpcId ? state.cast?.[state.activeNpcId] : undefined;
      if (
        !boundNpc ||
        !matchesNpcFilter(boundNpc, storylet.targetNpc) ||
        !isNpcAvailable(boundNpc, state, globalChunk.cast)
      ) {
        return false;
      }
    }
    return hasEligibleAction(storylet, state);
  }

  // Shared opening tail for init() and reset(): in a focusLoop world, pop the
  // opening beat checkpoint if eligible (else stay focus-idle); otherwise select
  // the next storylet, falling back to the terminal ending when none is eligible.
  private openStoryletForTurn(
    state: GameState,
    allLoaded: Storylet[],
    globalChunk: GlobalChunk,
  ): SessionView {
    if (globalChunk.focusLoop) {
      const rng = SeededRNG.fromState(state.rngState);
      const beatMatch = selectBeatCheckpointOnly(state, allLoaded, rng, globalChunk.cast);
      const beatState = withActiveStoryletFields(
        { ...state, rngState: beatMatch.nextRngState },
        beatMatch.storylet?.id,
        beatMatch.activeNpcId,
      );
      this.state = beatState;
      this.currentStorylet = beatMatch.storylet;
      this.currentEnding = null;
      this.persistState(beatState);
      return this.getView();
    }

    const rng = SeededRNG.fromState(state.rngState);
    const match = selectNextStorylet(state, allLoaded, rng, globalChunk.cast, {
      itemStoryletBoost: globalChunk.itemStoryletBoost,
    });
    const nextState = withActiveStoryletFields(
      { ...state, rngState: match.nextRngState },
      match.storylet?.id,
      match.activeNpcId,
    );
    this.state = nextState;

    if (match.storylet) {
      this.currentStorylet = match.storylet;
      this.currentEnding = null;
    } else {
      const fallback = getFallbackEnding(globalChunk);
      this.currentStorylet = null;
      this.currentEnding = fallback;
      this.recordTerminalRun(nextState, fallback, globalChunk);
    }

    this.persistState(nextState);
    return this.getView();
  }

  async init(savedState?: GameState | string | null): Promise<SessionView> {
    return this.withLock(async () => {
      const { manifest, globalChunk } = await this.loader.init(this.preferredLocale);

      let effectiveSaved: GameState | string | null | undefined = savedState;
      if (effectiveSaved === undefined && this.storage) {
        try {
          effectiveSaved = this.storage.getItem(this.getStorageKey());
        } catch {
          effectiveSaved = null;
        }
      }

      let state: GameState;
      let status: HydrationStatus;

      const identityPool = this.loader.getIdentityPool();
      const makeFreshState = (): GameState => {
        const persona = identityPool
          ? rollPersonaIndices(this.defaultSeed, identityPool, manifest.defaultLocale)
          : undefined;
        return createInitialState(globalChunk, manifest, this.defaultSeed, persona, identityPool);
      };

      if (typeof effectiveSaved === "string") {
        const result = deserializeState(effectiveSaved, globalChunk, manifest, this.defaultSeed);
        state = result.wasReset ? makeFreshState() : result.state;
        status = result.hydrationStatus;
      } else if (effectiveSaved !== null && effectiveSaved !== undefined) {
        if (!isValidGameState(effectiveSaved)) {
          state = makeFreshState();
          status = "invalid";
        } else if (
          effectiveSaved.schemaVersion !== globalChunk.schemaVersion ||
          effectiveSaved.worldHash !== globalChunk.worldHash
        ) {
          state = makeFreshState();
          status = "reset_world_changed";
        } else {
          state = {
            ...effectiveSaved,
            stats: { ...effectiveSaved.stats },
            axes: { ...effectiveSaved.axes },
            inventory: { ...effectiveSaved.inventory },
            flags: [...effectiveSaved.flags],
            visitedStorylets: { ...effectiveSaved.visitedStorylets },
            milestones: [...effectiveSaved.milestones],
            loadedChunkIds: [...effectiveSaved.loadedChunkIds],
            ...(effectiveSaved.persona ? { persona: { ...effectiveSaved.persona } } : {}),
            ...(effectiveSaved.cast ? { cast: cloneCast(effectiveSaved.cast) } : {}),
            ...(effectiveSaved.phaseActionCounts
              ? { phaseActionCounts: { ...effectiveSaved.phaseActionCounts } }
              : {}),
            ...(effectiveSaved.runActionCounts
              ? { runActionCounts: { ...effectiveSaved.runActionCounts } }
              : {}),
          };
          status = "restored";
        }
      } else {
        state = makeFreshState();
        status = "fresh";
      }

      this.hydrationStatus = status;
      this.turnDelta = null;
      this.journal = [];
      this.runTrace = [];
      this.recordedTerminalRun = false;
      this.choiceTraceLength = Math.max(0, state.turn - 1) + (state.focusTicks ?? 0);

      if (identityPool && !state.persona) {
        state = {
          ...state,
          persona: rollPersonaIndices(state.seed, identityPool, manifest.defaultLocale),
        };
      }
      const restoredDraft =
        status === "restored"
          ? loadRunDraft(this.storage, manifest.slug, globalChunk.worldHash, state.seed)
          : null;
      if (restoredDraft && restoredDraft.length > 0) {
        this.runTrace = restoredDraft;
      } else {
        if (status !== "restored") {
          clearRunDraft(this.storage, manifest.slug);
        }
        this.seedBirthSlide(state, globalChunk);
      }

      if (globalChunk.focusLoop) {
        const reconciled = reconcileActiveFocus(state, globalChunk);
        state = {
          ...state,
          focusTicks: state.focusTicks ?? 0,
          ticksSinceLastStorylet: state.ticksSinceLastStorylet ?? 0,
          ...(reconciled !== undefined ? { activeFocusId: reconciled } : {}),
        };
      }

      const hydratedIds = await this.loader.ensureChunksForState(state);
      state = { ...state, loadedChunkIds: hydratedIds };
      this.lastOutcomeTextKey = null;
      this.lastDeflectionReason = null;
      this.lastOutcomeNpcId = null;

      let ending = evaluateEnding(state, globalChunk);
      if (!ending && state.phase > globalChunk.maxPhase) {
        ending = getFallbackEnding(globalChunk);
      }
      if (ending) {
        this.enterTerminalState(state, ending, globalChunk);
        return this.getView();
      }

      const allLoaded = this.loader.getAllLoadedStorylets(state.loadedChunkIds);
      if (status === "restored") {
        if (state.currentStoryletId) {
          const restored = allLoaded.find((s) => s.id === state.currentStoryletId);
          if (restored && this.canRestoreStorylet(restored, state, globalChunk)) {
            state = withActiveStoryletFields(
              state,
              restored.id,
              restored.targetNpc ? state.activeNpcId : undefined,
            );
            this.state = state;
            this.currentStorylet = restored;
            this.currentEnding = null;
            this.persistState(state);
            return this.getView();
          }
        } else if (globalChunk.focusLoop) {
          // Restoring a saved idle-focus run stays in focus-idle without mutating rngState
          state = withActiveStoryletFields(state, undefined, undefined);
          this.state = state;
          this.currentStorylet = null;
          this.currentEnding = null;
          this.persistState(state);
          return this.getView();
        }
      }

      if (globalChunk.focusLoop && status === "restored") {
        // Saved storylet was no longer restorable: fall back cleanly to focus-idle
        state = withActiveStoryletFields(state, undefined, undefined);
        this.state = state;
        this.currentStorylet = null;
        this.currentEnding = null;
        this.persistState(state);
        return this.getView();
      }

      return this.openStoryletForTurn(state, allLoaded, globalChunk);
    });
  }

  async reset(seed?: number, options?: { dailyDate?: string }): Promise<SessionView> {
    return this.withLock(async () => {
      const manifest = this.loader.getManifest();
      const globalChunk = this.loader.getGlobalChunk();
      const runSeed = seed ?? this.defaultSeed;
      this.activeDailyDate = isIsoDateString(options?.dailyDate) ? options.dailyDate : undefined;
      const identityPool = this.loader.getIdentityPool();
      const persona = identityPool
        ? rollPersonaIndices(runSeed, identityPool, manifest.defaultLocale)
        : undefined;
      const fresh = createInitialState(globalChunk, manifest, runSeed, persona, identityPool);
      const hydratedIds = await this.loader.ensureChunksForState(fresh);
      const state: GameState = { ...fresh, loadedChunkIds: hydratedIds };
      this.lastOutcomeTextKey = null;
      this.lastDeflectionReason = null;
      this.lastOutcomeNpcId = null;
      this.hydrationStatus = "fresh";
      this.turnDelta = null;
      this.journal = [];
      this.runTrace = [];
      this.recordedTerminalRun = false;
      this.choiceTraceLength = 0;
      clearRunDraft(this.storage, manifest.slug);
      this.seedBirthSlide(state, globalChunk);

      const allLoaded = this.loader.getAllLoadedStorylets(state.loadedChunkIds);
      return this.openStoryletForTurn(state, allLoaded, globalChunk);
    });
  }

  async choose(input: PlayerInput): Promise<SessionView> {
    return this.withLock(async () => {
      if (!this.state) {
        throw new Error("GameSession has not been initialized");
      }
      if (this.currentEnding || !this.currentStorylet) {
        return this.getView();
      }

      const globalChunk = this.loader.getGlobalChunk();
      const routeResult = await this.router.route(this.state, this.currentStorylet, input);

      if (routeResult.kind === "deflect") {
        this.lastOutcomeTextKey = routeResult.deflectionTextKey ?? null;
        this.lastDeflectionReason = routeResult.reason ?? null;
        this.lastOutcomeNpcId = null;
        this.turnDelta = null;
        return this.getView();
      }

      this.lastOutcomeNpcId = this.state.activeNpcId ?? null;
      const { nextState: rawAfterEffects, diffLog } = applyEffects(
        this.state,
        routeResult.effects,
        routeResult.timeCost,
        globalChunk,
        this.currentStorylet.id,
        this.loader.getIdentityPool(),
        this.loader.getManifest().defaultLocale,
      );
      const reconciledFocus = reconcileActiveFocus(rawAfterEffects, globalChunk);
      const afterEffects: GameState =
        reconciledFocus !== undefined
          ? { ...rawAfterEffects, activeFocusId: reconciledFocus }
          : rawAfterEffects;

      this.lastOutcomeTextKey = routeResult.outcomeTextKey;
      this.lastDeflectionReason = null;
      this.turnDelta = projectTurnDelta(diffLog, globalChunk, afterEffects);
      this.choiceTraceLength += 1;
      const chosenActionId = input.kind === "button" ? input.actionId : undefined;
      this.recordChoiceSlide(
        this.state,
        afterEffects,
        this.currentStorylet,
        chosenActionId,
        routeResult.outcomeTextKey,
        this.turnDelta,
        globalChunk,
      );

      let triggeredEnding = evaluateEnding(afterEffects, globalChunk);
      if (!triggeredEnding && afterEffects.phase > globalChunk.maxPhase) {
        triggeredEnding = getFallbackEnding(globalChunk);
      }
      if (triggeredEnding) {
        this.enterTerminalState(afterEffects, triggeredEnding, globalChunk);
        return this.getView();
      }

      const hydratedIds = await this.loader.ensureChunksForState(afterEffects);
      let nextState: GameState = { ...afterEffects, loadedChunkIds: hydratedIds };

      if (globalChunk.focusLoop) {
        nextState = withActiveStoryletFields(nextState, undefined, undefined);
        this.state = nextState;
        this.currentStorylet = null;
        this.currentEnding = null;
        this.persistState(nextState);
        return this.getView();
      }

      return this.openStoryletForTurn(
        nextState,
        this.loader.getAllLoadedStorylets(nextState.loadedChunkIds),
        globalChunk,
      );
    });
  }

  async tickFocus(focusId?: string): Promise<TickFocusResponse> {
    return this.withLock(async () => {
      if (!this.state) {
        throw new Error("GameSession has not been initialized");
      }
      const globalChunk = this.loader.getGlobalChunk();
      const resolvedFocusId =
        focusId ??
        reconcileActiveFocus(this.state, globalChunk) ??
        globalChunk.focusLoop?.defaultFocusId ??
        "";

      // Stage 1: Pure focus tick & ending check
      const stage1 = advanceFocusTick(this.state, resolvedFocusId, globalChunk);
      if (!stage1.ok) {
        return {
          ok: false,
          reason: stage1.reason,
          interrupted: false,
          view: this.getView(),
        };
      }

      const mode = globalChunk.focusLoop?.modes.find((m) => m.id === resolvedFocusId);
      const sfxUrl = mode?.sfxTag ? this.loader.getAssetUrl(mode.sfxTag) : undefined;

      if (stage1.triggeredEnding) {
        // choiceTraceLength must be bumped before the terminal run is recorded
        this.turnDelta = stage1.turnDelta;
        this.lastOutcomeTextKey = null;
        this.lastDeflectionReason = null;
        this.lastOutcomeNpcId = null;
        this.choiceTraceLength += 1;
        this.pushJournalEntry(stage1.journalEntry, globalChunk);
        this.enterTerminalState(stage1.candidateState, stage1.triggeredEnding, globalChunk);
        return {
          ok: true,
          interrupted: false,
          journalEntry: stage1.journalEntry,
          ...(sfxUrl ? { sfxUrl } : {}),
          view: this.getView(),
        };
      }

      // Hydration boundary: transactional — if network fails, this.state remains untouched
      const hydratedIds = await this.loader.ensureChunksForState(stage1.candidateState);
      const hydratedCandidate: GameState = {
        ...stage1.candidateState,
        loadedChunkIds: hydratedIds,
      };
      const loadedStorylets = this.loader.getAllLoadedStorylets(hydratedIds);

      // Stage 2: Pure interrupt resolution
      const stage2 = resolveFocusInterrupt(
        hydratedCandidate,
        resolvedFocusId,
        globalChunk,
        loadedStorylets,
        SeededRNG.fromState(hydratedCandidate.rngState),
      );

      this.state = stage2.state;
      this.currentStorylet = stage2.storyletId
        ? (loadedStorylets.find((s) => s.id === stage2.storyletId) ?? null)
        : null;
      this.currentEnding = null;
      this.turnDelta = stage1.turnDelta;
      this.lastOutcomeTextKey = null;
      this.lastDeflectionReason = null;
      this.lastOutcomeNpcId = null;
      this.choiceTraceLength += 1;
      this.pushJournalEntry(stage1.journalEntry, globalChunk);
      this.persistState(stage2.state);

      return {
        ok: true,
        interrupted: stage2.interrupted,
        ...(stage2.storyletId ? { storyletId: stage2.storyletId } : {}),
        journalEntry: stage1.journalEntry,
        ...(!stage2.interrupted && sfxUrl ? { sfxUrl } : {}),
        view: this.getView(),
      };
    });
  }

  setActiveFocus(focusId: string): SessionView {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    const globalChunk = this.loader.getGlobalChunk();
    const mode = globalChunk.focusLoop?.modes.find((m) => m.id === focusId);
    if (mode && (mode.condition === undefined || evaluatePredicate(mode.condition, this.state))) {
      this.state = { ...this.state, activeFocusId: mode.id };
      this.persistState(this.state);
    }
    return this.getView();
  }

  async dispatchOffStorylet(command: OffStoryletCommand): Promise<DispatchOffStoryletResponse> {
    return this.withLock(async () => {
      if (!this.state) {
        throw new Error("GameSession has not been initialized");
      }
      const globalChunk = this.loader.getGlobalChunk();
      const res = dispatchOffStoryletCommand(
        this.state,
        command,
        globalChunk,
        this.currentStorylet,
      );
      if (!res.ok) {
        return { ok: false, reason: res.reason, view: this.getView() };
      }

      this.turnDelta = res.turnDelta;
      this.lastOutcomeTextKey = res.outcomeTextKey ?? null;
      this.lastDeflectionReason = null;
      this.lastOutcomeNpcId =
        command.kind === "cast_action" || command.kind === "gift_item" ? command.npcId : null;
      this.choiceTraceLength += 1;

      if (res.triggeredEnding) {
        this.enterTerminalState(res.nextState, res.triggeredEnding, globalChunk);
        return { ok: true, view: this.getView() };
      }

      const hydratedIds = await this.loader.ensureChunksForState(res.nextState);
      const nextState: GameState = { ...res.nextState, loadedChunkIds: hydratedIds };
      this.state = nextState;
      this.persistState(nextState);
      return { ok: true, view: this.getView() };
    });
  }

  async switchLocale(lang: string): Promise<SessionView> {
    return this.withLock(async () => {
      if (!this.state) {
        throw new Error("GameSession has not been initialized");
      }
      await this.loader.switchLocale(lang, this.state.loadedChunkIds);
      this.turnDelta = null;
      return this.getView();
    });
  }

  getSerializedState(): string {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    return serializeState(this.state);
  }

  getLoader(): ChunkLoader {
    return this.loader;
  }

  getArchivedRuns(): RunArchiveRecord[] {
    const slug = this.loader.getManifest().slug;
    return loadRunArchives(this.storage, slug).runs;
  }

  async projectPastRun(entry: MemorialEntry | MemorialEntryView): Promise<ArchivedRunView> {
    const slug = this.loader.getManifest().slug;
    const globalChunk = this.loader.getGlobalChunk();
    const archives = loadRunArchives(this.storage, slug);
    const matched = findRunArchive(archives, {
      seed: entry.seed,
      endingId: entry.endingId,
      endedAt: entry.endedAt,
      finalPhase: entry.finalPhase,
      finalTurn: entry.finalTurn,
    });
    return projectMemorialRun(entry, matched, globalChunk, this.loader);
  }

  async getAssetSvg(bgTag: string): Promise<string> {
    return this.loader.getAssetSvg(bgTag);
  }

  private resolvePersona(state: GameState, locale: string): ResolvedPersonaView | undefined {
    const identityPool = this.loader.getIdentityPool();
    if (!identityPool || !state.persona) return undefined;
    const defaultLocale = this.loader.getManifest().defaultLocale;
    return resolvePersonaView(state.persona, identityPool, locale, defaultLocale, state.flags);
  }

  private resolveNpcCtx(
    state: GameState,
    globalChunk: GlobalChunk,
    npcId?: string | null,
  ): ActiveNpcContext | undefined {
    if (!npcId || !globalChunk.cast || !state.cast) return undefined;
    const npc = state.cast[npcId];
    if (!npc) return undefined;
    return resolveNpcContext(npc, globalChunk.cast, (k) => this.loader.translate(k), {
      pool: this.loader.getIdentityPool(),
      locale: this.loader.getLocale(),
      defaultLocale: this.loader.getManifest().defaultLocale,
    });
  }

  private translateMilestoneId(
    id: string,
    globalChunk: GlobalChunk,
    state: GameState,
    persona?: ResolvedPersonaView,
  ): string {
    const def = globalChunk.milestones.find((m) => m.id === id);
    if (def) {
      return this.loader.translate(def.labelKey, state, persona);
    }
    return this.loader.tryTranslate(`m.${id}`, state, persona) ?? id;
  }

  private buildStatViews(state: GameState): StatView[] {
    const globalChunk = this.loader.getGlobalChunk();
    const views: StatView[] = [];
    for (const def of globalChunk.stats) {
      const { labelKey, displayMode } = resolveStatPresentation(def, state);
      if (displayMode === "hidden") continue;
      const description = def.descriptionKey
        ? this.loader.tryTranslate(def.descriptionKey, state)
        : undefined;
      views.push({
        id: def.id,
        label: this.loader.translate(labelKey, state),
        ...(description !== undefined ? { description } : {}),
        value: state.stats[def.id] ?? def.initial,
        min: def.min,
        ...(def.max !== undefined ? { max: def.max } : {}),
        displayMode,
      });
    }
    return views;
  }

  private buildAxisViews(state: GameState): StatView[] {
    const globalChunk = this.loader.getGlobalChunk();
    return globalChunk.axes.map((def) => {
      const description = def.descriptionKey
        ? this.loader.tryTranslate(def.descriptionKey, state)
        : undefined;
      return {
        id: def.id,
        label: this.loader.translate(def.labelKey, state),
        ...(description !== undefined ? { description } : {}),
        value: state.axes[def.id] ?? def.initial,
        min: def.min,
        max: def.max,
        displayMode: "bar",
      };
    });
  }

  private buildStatEffectPreviews(
    effects: ReadonlyArray<{ op: string; stat?: string; delta?: number }> | undefined,
    state: GameState,
    globalChunk: GlobalChunk,
  ): StatEffectPreview[] | undefined {
    if (!effects || effects.length === 0) return undefined;
    const statDefs = new Map(globalChunk.stats.map((s) => [s.id, s]));
    const totals = new Map<string, number>();
    for (const effect of effects) {
      if (effect.op !== "stat_delta" || !effect.stat || typeof effect.delta !== "number") continue;
      if (effect.delta === 0) continue;
      const def = statDefs.get(effect.stat);
      if (!def) continue;
      const { displayMode } = resolveStatPresentation(def, state);
      if (displayMode === "hidden" || displayMode === "badge") continue;
      totals.set(effect.stat, (totals.get(effect.stat) ?? 0) + effect.delta);
    }
    const previews: StatEffectPreview[] = [];
    for (const [statId, delta] of totals.entries()) {
      if (delta === 0) continue;
      const def = statDefs.get(statId);
      if (!def) continue;
      const { labelKey } = resolveStatPresentation(def, state);
      previews.push({
        statId,
        label: this.loader.translate(labelKey, state),
        delta,
      });
    }
    return previews.length > 0 ? previews : undefined;
  }

  private buildItemEffectPreviews(
    effects: ReadonlyArray<{ op: string; item?: string; qty?: number }> | undefined,
    state: GameState,
    globalChunk: GlobalChunk,
  ): ItemEffectPreview[] | undefined {
    if (!effects || effects.length === 0) return undefined;
    const itemDefs = new Map((globalChunk.items ?? []).map((it) => [it.id, it]));
    const totals = new Map<string, number>();
    for (const effect of effects) {
      if ((effect.op !== "add_item" && effect.op !== "remove_item") || !effect.item) continue;
      const qty = typeof effect.qty === "number" && effect.qty > 0 ? Math.trunc(effect.qty) : 1;
      const signed = effect.op === "add_item" ? qty : -qty;
      totals.set(effect.item, (totals.get(effect.item) ?? 0) + signed);
    }
    const previews: ItemEffectPreview[] = [];
    for (const [itemId, delta] of totals.entries()) {
      if (delta === 0) continue;
      const def = itemDefs.get(itemId);
      const label = def
        ? (this.loader.tryTranslate(def.labelKey, state) ?? itemId)
        : (this.loader.tryTranslate(`item.${itemId}`, state) ?? itemId);
      previews.push({ itemId, label, delta });
    }
    return previews.length > 0 ? previews : undefined;
  }

  private buildInventoryViews(state: GameState, globalChunk: GlobalChunk): InventoryItemView[] {
    const itemDefs = new Map((globalChunk.items ?? []).map((item) => [item.id, item]));
    const result: InventoryItemView[] = [];
    for (const [itemId, qty] of Object.entries(state.inventory)) {
      if (qty <= 0) continue;
      const def = itemDefs.get(itemId);
      const kind: ItemKind = def?.kind ?? "keepsake";
      const label = def
        ? (this.loader.tryTranslate(def.labelKey, state) ?? itemId)
        : (this.loader.tryTranslate(`item.${itemId}`, state) ?? itemId);
      const description = def?.descriptionKey
        ? this.loader.tryTranslate(def.descriptionKey, state)
        : undefined;
      const maxStack = getItemMaxStack(def);
      let canUse = false;
      let disabledReason: string | undefined;
      if (kind === "consumable") {
        const probe = dispatchOffStoryletCommand(
          state,
          { kind: "use_item", itemId },
          globalChunk,
          this.currentStorylet,
        );
        canUse = probe.ok;
        if (!probe.ok) {
          disabledReason = probe.reason;
        }
      }
      const statEffects = this.buildStatEffectPreviews(
        def?.useEffects ?? def?.giftEffects ?? def?.passiveEffects,
        state,
        globalChunk,
      );
      result.push({
        id: itemId,
        label,
        ...(description !== undefined ? { description } : {}),
        ...(statEffects ? { statEffects } : {}),
        kind,
        qty,
        maxStack,
        canUse,
        ...(disabledReason !== undefined ? { disabledReason } : {}),
      });
    }
    return result;
  }

  private buildShopViews(state: GameState, globalChunk: GlobalChunk): ShopItemView[] {
    if (!globalChunk.items) return [];
    const statLabels = new Map(
      globalChunk.stats.map((s) => {
        const { labelKey } = resolveStatPresentation(s, state);
        return [s.id, this.loader.translate(labelKey, state)];
      }),
    );
    const result: ShopItemView[] = [];
    for (const item of globalChunk.items) {
      if (!item.price) continue;
      const probe = dispatchOffStoryletCommand(
        state,
        { kind: "buy_item", itemId: item.id },
        globalChunk,
        this.currentStorylet,
      );
      const description = item.descriptionKey
        ? this.loader.tryTranslate(item.descriptionKey, state)
        : undefined;
      const statEffects = this.buildStatEffectPreviews(
        item.useEffects ?? item.giftEffects ?? item.passiveEffects ?? item.onAcquire,
        state,
        globalChunk,
      );
      result.push({
        id: item.id,
        label: this.loader.tryTranslate(item.labelKey, state) ?? item.id,
        ...(description !== undefined ? { description } : {}),
        ...(statEffects ? { statEffects } : {}),
        kind: item.kind,
        priceStat: item.price.stat,
        priceLabel: statLabels.get(item.price.stat) ?? item.price.stat,
        priceAmount: item.price.amount,
        ownedQty: state.inventory[item.id] ?? 0,
        canBuy: probe.ok,
        ...(!probe.ok ? { disabledReason: probe.reason } : {}),
      });
    }
    return result;
  }

  private buildCastViews(state: GameState, globalChunk: GlobalChunk): NpcView[] | undefined {
    const castConfig = globalChunk.cast;
    if (!castConfig) return undefined;
    const npcs = Object.values(state.cast ?? {})
      .filter((npc) => isNpcAvailable(npc, state, castConfig))
      .sort((a, b) => a.id.localeCompare(b.id));
    const ownedGiftIds = (globalChunk.items ?? [])
      .filter((item) => item.kind === "gift" && (state.inventory[item.id] ?? 0) >= 1)
      .map((item) => item.id);

    const identityCtx = {
      pool: this.loader.getIdentityPool(),
      locale: this.loader.getLocale(),
      defaultLocale: this.loader.getManifest().defaultLocale,
    };

    return npcs.map((npc) => {
      const { name, role, traits } = resolveNpcStrings(
        npc,
        castConfig,
        (k) => this.loader.translate(k),
        identityCtx,
      );
      const actions: NpcActionView[] = castConfig.actions
        .filter((a) => a.categories.includes(npc.category))
        .map((action) => {
          const probe = dispatchOffStoryletCommand(
            state,
            { kind: "cast_action", npcId: npc.id, actionId: action.id },
            globalChunk,
            this.currentStorylet,
          );
          const lastUsed = npc.actionCooldowns?.[action.id];
          const remainingCooldown =
            lastUsed !== undefined
              ? Math.max(0, action.cooldownPhases - (state.phase - lastUsed))
              : 0;
          const statEffects = this.buildStatEffectPreviews(action.effects, state, globalChunk);
          return {
            id: action.id,
            label: this.loader.translate(action.labelKey, state),
            ...(statEffects ? { statEffects } : {}),
            available: probe.ok,
            ...(!probe.ok ? { disabledReason: probe.reason } : {}),
            ...(remainingCooldown > 0 ? { cooldownRemainingPhases: remainingCooldown } : {}),
          };
        });

      const canGift =
        npc.status === "alive" &&
        ownedGiftIds.some(
          (itemId) =>
            dispatchOffStoryletCommand(
              state,
              { kind: "gift_item", npcId: npc.id, itemId },
              globalChunk,
              this.currentStorylet,
            ).ok,
        );

      const template = castConfig.templates.find((t) => t.id === npc.templateId);
      const profileId = template?.characterProfileId;
      const profileConfig =
        profileId === "mc"
          ? globalChunk.character
          : profileId
            ? globalChunk.characterProfiles?.[profileId]
            : undefined;
      const profilePack = profileId ? this.loader.getCharacterPackByProfile(profileId) : null;
      const characterState = profileConfig
        ? resolveCharacterState(state, profileConfig, { npc, template })
        : undefined;
      const characterLayers =
        profileConfig && profilePack
          ? resolveCharacterRig(state, profileConfig, profilePack, { npc, template })
          : undefined;
      const characterCanvas =
        profilePack && profilePack.schemaVersion === 2 ? profilePack.canvas : undefined;

      return {
        id: npc.id,
        templateId: npc.templateId,
        category: npc.category,
        role,
        name,
        traits,
        status: npc.status,
        affinity: npc.affinity,
        actions,
        canGift,
        ...(profileId ? { characterProfileId: profileId } : {}),
        ...(characterState ? { characterState } : {}),
        ...(characterLayers && characterLayers.length > 0 ? { characterLayers } : {}),
        ...(characterCanvas ? { characterCanvas } : {}),
      };
    });
  }

  private buildFocusModeViews(
    state: GameState,
    globalChunk: GlobalChunk,
  ): {
    focusModes?: FocusModeView[];
    activeFocusId?: string;
    idleBgUrl?: string;
    idleBgAsset?: AssetManifestEntry;
    idleAudioUrl?: string;
    idleAudioAsset?: AudioAssetManifestEntry;
  } {
    const focusLoop = globalChunk.focusLoop;
    if (!focusLoop) return {};

    const activeFocusId = reconcileActiveFocus(state, globalChunk);
    const focusModes: FocusModeView[] = focusLoop.modes.map((mode) => {
      const available = mode.condition === undefined || evaluatePredicate(mode.condition, state);
      const statEffects = this.buildStatEffectPreviews(mode.effects, state, globalChunk);
      return {
        id: mode.id,
        label: this.loader.translate(mode.labelKey, state),
        available,
        active: mode.id === activeFocusId,
        timeCost: mode.timeCost,
        ...(statEffects ? { statEffects } : {}),
        ...(mode.bgTag
          ? {
              bgTag: mode.bgTag,
              bgUrl: this.loader.getAssetUrl(mode.bgTag),
              bgAsset: this.loader.getAssetEntry(mode.bgTag),
            }
          : {}),
        ...(mode.audioTag
          ? {
              audioTag: mode.audioTag,
              audioUrl: this.loader.getAssetUrl(mode.audioTag),
              audioAsset: this.loader.getAudioAsset(mode.audioTag),
            }
          : {}),
        ...(mode.sfxTag
          ? {
              sfxTag: mode.sfxTag,
              sfxUrl: this.loader.getAssetUrl(mode.sfxTag),
              sfxAsset: this.loader.getAudioAsset(mode.sfxTag),
            }
          : {}),
      };
    });

    const activeMode = focusLoop.modes.find((m) => m.id === activeFocusId);
    const idleBgTag = activeMode?.bgTag ?? focusLoop.bgTag;
    const idleAudioTag = activeMode?.audioTag ?? focusLoop.audioTag;

    return {
      focusModes,
      ...(activeFocusId ? { activeFocusId } : {}),
      ...(idleBgTag
        ? {
            idleBgUrl: this.loader.getAssetUrl(idleBgTag),
            idleBgAsset: this.loader.getAssetEntry(idleBgTag),
          }
        : {}),
      ...(idleAudioTag
        ? {
            idleAudioUrl: this.loader.getAssetUrl(idleAudioTag),
            idleAudioAsset: this.loader.getAudioAsset(idleAudioTag),
          }
        : {}),
    };
  }

  private buildJournalViews(
    state: GameState,
    globalChunk: GlobalChunk,
    persona?: ResolvedPersonaView,
  ): JournalEntryView[] {
    if (this.journal.length === 0) return [];
    const modeMap = new Map((globalChunk.focusLoop?.modes ?? []).map((m) => [m.id, m]));
    return this.journal.map((entry) => {
      const mode = modeMap.get(entry.focusId);
      return {
        focusTicks: entry.focusTicks,
        phase: entry.phase,
        tick: entry.tick,
        focusId: entry.focusId,
        focusLabel: mode ? this.loader.translate(mode.labelKey, state, persona) : entry.focusId,
        text: this.loader.translate(entry.logKey, state, persona),
        ...(entry.statDeltas ? { statDeltas: { ...entry.statDeltas } } : {}),
      };
    });
  }

  getView(): SessionView {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    const manifest = this.loader.getManifest();
    const globalChunk = this.loader.getGlobalChunk();
    const state = this.state;

    const locale = this.loader.getLocale();
    const persona = this.resolvePersona(state, locale);
    const activeNpc = this.resolveNpcCtx(state, globalChunk, state.activeNpcId);
    const outcomeNpc = this.resolveNpcCtx(state, globalChunk, this.lastOutcomeNpcId);

    const stats = this.buildStatViews(state);
    const axes = this.buildAxisViews(state);
    const inventoryItems = this.buildInventoryViews(state, globalChunk);
    const shopItems = this.buildShopViews(state, globalChunk);
    const cast = this.buildCastViews(state, globalChunk);
    const budgets = getPhaseBudgets(state, globalChunk);
    const milestones = state.milestones.map((id) =>
      this.translateMilestoneId(id, globalChunk, state, persona),
    );
    const focusInfo = this.buildFocusModeViews(state, globalChunk);
    const journal = this.buildJournalViews(state, globalChunk, persona);

    const compendiumState = this.storage
      ? loadCompendium(this.storage, manifest.slug)
      : createEmptyCompendium();
    const compendium = projectCompendiumView(compendiumState, globalChunk, this.loader);

    const hasAudioAssets = Object.values(manifest.assets).some((a) => a.kind === "audio");

    const extractMissingStatRequirements = (predicate: Predicate): StatRequirementHint[] | null => {
      if (evaluatePredicate(predicate, state)) return [];
      if (
        predicate.op === "cmp" &&
        predicate.target === "stat" &&
        (predicate.cmp === "gte" || predicate.cmp === "gt")
      ) {
        const statDef = globalChunk.stats.find((s) => s.id === predicate.id);
        if (!statDef || (statDef.displayMode !== "bar" && statDef.displayMode !== "value")) {
          return null;
        }
        const pres = resolveStatPresentation(statDef, state);
        const label = this.loader.translate(pres.labelKey, state, persona);
        const required = predicate.cmp === "gt" ? predicate.value + 1 : predicate.value;
        const current = state.stats[predicate.id] ?? 0;
        return [{ statId: predicate.id, label, required, current }];
      }
      if (predicate.op === "and") {
        const collected: StatRequirementHint[] = [];
        for (const child of predicate.predicates) {
          if (evaluatePredicate(child, state)) continue;
          const sub = extractMissingStatRequirements(child);
          if (sub === null) return null;
          collected.push(...sub);
        }
        return collected.length > 0 ? collected : null;
      }
      return null;
    };

    let storyletView: StoryletView | null = null;
    if (this.currentStorylet) {
      const ctx = { persona, activeNpc };
      const visibleActions = this.currentStorylet.actions
        .filter((a) => a.condition === undefined || evaluatePredicate(a.condition, state))
        .map((a) => {
          const statEffects = this.buildStatEffectPreviews(a.effects, state, globalChunk);
          const itemEffects = this.buildItemEffectPreviews(a.effects, state, globalChunk);
          const description = a.descriptionKey
            ? this.loader.tryTranslate(a.descriptionKey, state, ctx)
            : undefined;
          return {
            id: a.id,
            label: this.loader.translate(a.labelKey, state, ctx),
            ...(description !== undefined ? { description } : {}),
            timeCost: a.timeCost,
            ...(statEffects ? { statEffects } : {}),
            ...(itemEffects ? { itemEffects } : {}),
            ...(a.sfxTag
              ? {
                  sfxTag: a.sfxTag,
                  sfxUrl: this.loader.getAssetUrl(a.sfxTag),
                  sfxAsset: this.loader.getAudioAsset(a.sfxTag),
                }
              : {}),
          };
        });

      const lockedActions: LockedActionView[] = [];
      for (const a of this.currentStorylet.actions) {
        if (a.condition === undefined || evaluatePredicate(a.condition, state)) continue;
        const missingStats = extractMissingStatRequirements(a.condition);
        if (!missingStats || missingStats.length === 0) continue;
        const description = a.descriptionKey
          ? this.loader.tryTranslate(a.descriptionKey, state, ctx)
          : undefined;
        lockedActions.push({
          id: a.id,
          label: this.loader.translate(a.labelKey, state, ctx),
          ...(description !== undefined ? { description } : {}),
          timeCost: a.timeCost,
          missingStats,
        });
      }

      storyletView = {
        id: this.currentStorylet.id,
        chunkId: this.currentStorylet.chunkId,
        title: this.loader.translate(this.currentStorylet.titleKey, state, ctx),
        body: this.loader.translate(this.currentStorylet.bodyKey, state, ctx),
        bgTag: this.currentStorylet.bgTag,
        bgUrl: this.loader.getAssetUrl(this.currentStorylet.bgTag),
        bgAsset: this.loader.getAssetEntry(this.currentStorylet.bgTag),
        ...(this.currentStorylet.audioTag
          ? {
              audioTag: this.currentStorylet.audioTag,
              audioUrl: this.loader.getAssetUrl(this.currentStorylet.audioTag),
              audioAsset: this.loader.getAudioAsset(this.currentStorylet.audioTag),
            }
          : {}),
        ...(this.currentStorylet.sfxTag
          ? {
              sfxTag: this.currentStorylet.sfxTag,
              sfxUrl: this.loader.getAssetUrl(this.currentStorylet.sfxTag),
              sfxAsset: this.loader.getAudioAsset(this.currentStorylet.sfxTag),
            }
          : {}),
        actions: visibleActions,
        ...(lockedActions.length > 0 ? { lockedActions } : {}),
      };
    }

    let endingView: EndingView | null = null;
    if (this.currentEnding) {
      const archetype = evaluateArchetype(state, globalChunk);
      const topMilestoneIds = selectTopMilestones(state.milestones, 3, globalChunk.milestones);
      endingView = {
        id: this.currentEnding.id,
        category: this.currentEnding.category,
        title: this.loader.translate(this.currentEnding.titleKey, state, persona),
        epilogue: this.loader.translate(this.currentEnding.epilogueKey, state, persona),
        ...(archetype
          ? {
              archetype: {
                id: archetype.id,
                title: this.loader.translate(archetype.titleKey, state, persona),
              },
            }
          : {}),
        milestoneIds: [...state.milestones],
        topMilestoneIds,
        topMilestones: topMilestoneIds.map((id) =>
          this.translateMilestoneId(id, globalChunk, state, persona),
        ),
        bgTag: this.currentEnding.bgTag,
        bgUrl: this.loader.getAssetUrl(this.currentEnding.bgTag),
        bgAsset: this.loader.getAssetEntry(this.currentEnding.bgTag),
        ...(this.currentEnding.audioTag
          ? {
              audioTag: this.currentEnding.audioTag,
              audioUrl: this.loader.getAssetUrl(this.currentEnding.audioTag),
              audioAsset: this.loader.getAudioAsset(this.currentEnding.audioTag),
            }
          : {}),
        ...(this.currentEnding.sfxTag
          ? {
              sfxTag: this.currentEnding.sfxTag,
              sfxUrl: this.loader.getAssetUrl(this.currentEnding.sfxTag),
              sfxAsset: this.loader.getAudioAsset(this.currentEnding.sfxTag),
            }
          : {}),
      };
    }

    const charPack = this.loader.getCharacterPack();
    const characterState = globalChunk.character
      ? resolveCharacterState(state, globalChunk.character, this.currentEnding?.category)
      : undefined;
    const characterLayers =
      globalChunk.character && charPack
        ? resolveCharacterRig(state, globalChunk.character, charPack, this.currentEnding?.category)
        : undefined;

    const activeNpcView =
      state.activeNpcId && cast ? cast.find((n) => n.id === state.activeNpcId) : undefined;

    const slides = projectRunSlides(
      this.runTrace,
      {
        seed: state.seed,
        startAge: state.startAge,
        flags: state.flags,
        persona,
        axes: state.axes,
      },
      globalChunk,
      this.loader,
    );
    const chronicle = slidesToChronicleEntries(slides);

    return {
      state,
      hydrationStatus: this.hydrationStatus,
      turnDelta: this.turnDelta,
      locale,
      availableLocales: [...manifest.locales],
      worldTitle: this.loader.translate("world.title", state, persona),
      phase: state.phase,
      tick: state.tick,
      ticksPerPhase: globalChunk.ticksPerPhase,
      maxPhase: globalChunk.maxPhase,
      turn: state.turn,
      ...(state.age !== undefined ? { age: state.age } : {}),
      ...(state.startAge !== undefined ? { startAge: state.startAge } : {}),
      ...(state.age !== undefined && state.startAge !== undefined
        ? { yearsTraveled: Math.max(0, state.age - state.startAge) }
        : {}),
      ...(globalChunk.age?.mortality && state.age !== undefined
        ? { mortalityRisk: computeMortalityChance(state, globalChunk.age) }
        : {}),
      stats,
      axes,
      inventoryItems,
      shopItems,
      ...(cast !== undefined ? { cast } : {}),
      ...(activeNpcView !== undefined ? { activeNpc: activeNpcView } : {}),
      remainingSocialActions: budgets.remainingSocial,
      remainingItemActions: budgets.remainingItem,
      milestones,
      currentStorylet: storyletView,
      lastOutcomeText: this.lastOutcomeTextKey
        ? this.loader.translate(this.lastOutcomeTextKey, state, {
            persona,
            activeNpc: outcomeNpc ?? activeNpc,
          })
        : null,
      lastDeflectionReason: this.lastDeflectionReason,
      ending: endingView,
      isGameOver: this.currentEnding !== null,
      hasAudioAssets,
      characterState,
      characterLayers,
      persona,
      ...(focusInfo.focusModes ? { focusModes: focusInfo.focusModes } : {}),
      ...(focusInfo.activeFocusId ? { activeFocusId: focusInfo.activeFocusId } : {}),
      journal,
      chronicle,
      slides,
      ...(focusInfo.idleBgUrl ? { idleBgUrl: focusInfo.idleBgUrl } : {}),
      ...(focusInfo.idleBgAsset ? { idleBgAsset: focusInfo.idleBgAsset } : {}),
      ...(focusInfo.idleAudioUrl ? { idleAudioUrl: focusInfo.idleAudioUrl } : {}),
      ...(focusInfo.idleAudioAsset ? { idleAudioAsset: focusInfo.idleAudioAsset } : {}),
      ...(this.activeDailyDate ? { dailyDate: this.activeDailyDate } : {}),
      compendium,
    };
  }
}
