import type {
  ActionRouter,
  AssetManifestEntry,
  AudioAssetManifestEntry,
  CharacterResolvedState,
  Ending,
  GameState,
  GlobalChunk,
  PlayerInput,
  ResolvedCharacterLayer,
  ResolvedPersonaView,
  Storylet,
} from "@zerostory/schema";
import { resolveCharacterRig, resolveCharacterState } from "./character-resolver.ts";
import { ChunkLoader, type Fetcher, createFetchFetcher } from "./chunk-loader.ts";
import { resolvePersonaView, rollPersonaIndices } from "./identity-resolver.ts";
import {
  evaluateArchetype,
  evaluateEnding,
  getFallbackEnding,
  selectNextStorylet,
  selectTopMilestones,
} from "./matcher.ts";
import { evaluatePredicate } from "./predicate-eval.ts";
import { SeededRNG } from "./rng.ts";
import { DeterministicButtonRouter } from "./router.ts";
import {
  type HydrationStatus,
  type StateStorage,
  type TurnDelta,
  applyEffects,
  createInitialState,
  deserializeState,
  getSaveKey,
  isValidGameState,
  projectTurnDelta,
  serializeState,
} from "./state-store.ts";

export interface StatView {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
}

export interface ActionView {
  id: string;
  label: string;
  timeCost: number;
  sfxTag?: string;
  sfxUrl?: string;
  sfxAsset?: AudioAssetManifestEntry;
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
}

export interface EndingView {
  id: string;
  category: Ending["category"];
  title: string;
  epilogue: string;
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

export interface ResultCardPayload {
  worldTitle: string;
  endingId: string;
  endingCategory: Ending["category"];
  endingTitle: string;
  endingEpilogue: string;
  archetypeTitle: string;
  topMilestones: string[];
  stats: StatView[];
  phase: number;
  maxPhase: number;
  turn: number;
  bgTag: string;
  bgUrl: string;
  bgAsset?: AssetManifestEntry;
  palette?: string[];
  phaseLabel: string;
  milestonesHeading: string;
  locale: string;
  characterState?: CharacterResolvedState;
  characterLayers?: ResolvedCharacterLayer[];
  persona?: ResolvedPersonaView;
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
  uiPhaseLabel: string;
  palette?: string[];
  stats: StatView[];
  axes: StatView[];
  inventory: string[];
  milestones: string[];
  currentStorylet: StoryletView | null;
  lastOutcomeText: string | null;
  ending: EndingView | null;
  isGameOver: boolean;
  hasAudioAssets: boolean;
  resultCardPayload: ResultCardPayload | null;
  characterState?: CharacterResolvedState;
  characterLayers?: ResolvedCharacterLayer[];
  persona?: ResolvedPersonaView;
}

export interface GameSessionOptions {
  loader: ChunkLoader;
  router?: ActionRouter;
  seed?: number;
  preferredLocale?: string;
  storage?: StateStorage;
}

export interface CreateGameSessionOptions {
  packUrl?: string;
  fetcher?: Fetcher;
  router?: ActionRouter;
  seed?: number;
  preferredLocale?: string;
  savedState?: GameState | string | null;
  storage?: StateStorage;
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
    preferredLocale: options.preferredLocale,
    storage: options.storage,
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

  private state: GameState | null = null;
  private hydrationStatus: HydrationStatus = "fresh";
  private turnDelta: TurnDelta | null = null;
  private currentStorylet: Storylet | null = null;
  private currentEnding: Ending | null = null;
  private lastOutcomeTextKey: string | null = null;

  constructor(options: GameSessionOptions) {
    this.loader = options.loader;
    this.router = options.router ?? new DeterministicButtonRouter();
    this.defaultSeed = options.seed ?? 1;
    this.preferredLocale = options.preferredLocale;
    this.storage = options.storage;
  }

  private getStorageKey(): string {
    const manifest = this.loader.getManifest();
    return getSaveKey(manifest.slug ?? manifest.worldHash);
  }

  private persistState(state: GameState): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.getStorageKey(), serializeState(state));
    } catch {
      // Ignore storage quota/access errors
    }
  }

  async init(savedState?: GameState | string | null): Promise<SessionView> {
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

    if (typeof effectiveSaved === "string") {
      const result = deserializeState(effectiveSaved, globalChunk, manifest, this.defaultSeed);
      state = result.state;
      status = result.hydrationStatus;
    } else if (effectiveSaved !== null && effectiveSaved !== undefined) {
      if (!isValidGameState(effectiveSaved)) {
        state = createInitialState(globalChunk, manifest, this.defaultSeed);
        status = "invalid";
      } else if (
        effectiveSaved.schemaVersion !== globalChunk.schemaVersion ||
        effectiveSaved.worldHash !== globalChunk.worldHash
      ) {
        state = createInitialState(globalChunk, manifest, this.defaultSeed);
        status = "reset_world_changed";
      } else {
        state = {
          ...effectiveSaved,
          stats: { ...effectiveSaved.stats },
          axes: { ...effectiveSaved.axes },
          inventory: [...effectiveSaved.inventory],
          flags: [...effectiveSaved.flags],
          visitedStorylets: { ...effectiveSaved.visitedStorylets },
          milestones: [...effectiveSaved.milestones],
          loadedChunkIds: [...effectiveSaved.loadedChunkIds],
          ...(effectiveSaved.persona ? { persona: { ...effectiveSaved.persona } } : {}),
        };
        status = "restored";
      }
    } else {
      state = createInitialState(globalChunk, manifest, this.defaultSeed);
      status = "fresh";
    }

    this.hydrationStatus = status;
    this.turnDelta = null;

    const identityPool = this.loader.getIdentityPool();
    if (identityPool && !state.persona) {
      state = {
        ...state,
        persona: rollPersonaIndices(state.seed, identityPool, manifest.defaultLocale),
      };
    }

    const hydratedIds = await this.loader.ensureChunksForState(state);
    state = { ...state, loadedChunkIds: hydratedIds };
    this.lastOutcomeTextKey = null;

    const ending = evaluateEnding(state, globalChunk);
    if (ending) {
      this.state = state;
      this.currentEnding = ending;
      this.currentStorylet = null;
      this.persistState(state);
      return this.getView();
    }

    const rng = SeededRNG.fromState(state.rngState);
    const match = selectNextStorylet(state, this.loader.getAllLoadedStorylets(), rng);
    state = { ...state, rngState: match.nextRngState };
    this.state = state;

    if (match.storylet) {
      this.currentStorylet = match.storylet;
      this.currentEnding = null;
    } else {
      this.currentStorylet = null;
      this.currentEnding = getFallbackEnding(globalChunk);
    }

    this.persistState(state);
    return this.getView();
  }

  async reset(seed?: number): Promise<SessionView> {
    const manifest = this.loader.getManifest();
    const globalChunk = this.loader.getGlobalChunk();
    const runSeed = seed ?? this.defaultSeed;
    const identityPool = this.loader.getIdentityPool();
    const persona = identityPool
      ? rollPersonaIndices(runSeed, identityPool, manifest.defaultLocale)
      : undefined;
    const fresh = createInitialState(globalChunk, manifest, runSeed, persona);
    const hydratedIds = await this.loader.ensureChunksForState(fresh);
    let state: GameState = { ...fresh, loadedChunkIds: hydratedIds };
    this.lastOutcomeTextKey = null;
    this.hydrationStatus = "fresh";
    this.turnDelta = null;

    const rng = SeededRNG.fromState(state.rngState);
    const match = selectNextStorylet(state, this.loader.getAllLoadedStorylets(), rng);
    state = { ...state, rngState: match.nextRngState };
    this.state = state;

    if (match.storylet) {
      this.currentStorylet = match.storylet;
      this.currentEnding = null;
    } else {
      this.currentStorylet = null;
      this.currentEnding = getFallbackEnding(globalChunk);
    }

    this.persistState(state);
    return this.getView();
  }

  async choose(input: PlayerInput): Promise<SessionView> {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    if (this.currentEnding || !this.currentStorylet) {
      return this.getView();
    }

    const globalChunk = this.loader.getGlobalChunk();
    const routeResult = await this.router.route(this.state, this.currentStorylet, input);

    if (routeResult.kind === "deflect") {
      this.lastOutcomeTextKey = routeResult.deflectionTextKey;
      this.turnDelta = null;
      return this.getView();
    }

    const { nextState: afterEffects, diffLog } = applyEffects(
      this.state,
      routeResult.effects,
      routeResult.timeCost,
      globalChunk,
      this.currentStorylet.id,
    );
    this.lastOutcomeTextKey = routeResult.outcomeTextKey;
    this.turnDelta = projectTurnDelta(diffLog);

    const triggeredEnding = evaluateEnding(afterEffects, globalChunk);
    if (triggeredEnding) {
      this.state = afterEffects;
      this.currentEnding = triggeredEnding;
      this.currentStorylet = null;
      this.persistState(afterEffects);
      return this.getView();
    }

    const hydratedIds = await this.loader.ensureChunksForState(afterEffects);
    let nextState: GameState = { ...afterEffects, loadedChunkIds: hydratedIds };

    const rng = SeededRNG.fromState(nextState.rngState);
    const match = selectNextStorylet(nextState, this.loader.getAllLoadedStorylets(), rng);
    nextState = { ...nextState, rngState: match.nextRngState };
    this.state = nextState;

    if (match.storylet) {
      this.currentStorylet = match.storylet;
      this.currentEnding = null;
    } else {
      this.currentStorylet = null;
      this.currentEnding = getFallbackEnding(globalChunk);
    }

    this.persistState(nextState);
    return this.getView();
  }

  async switchLocale(lang: string): Promise<SessionView> {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    await this.loader.switchLocale(lang, this.state.loadedChunkIds);
    this.turnDelta = null;
    return this.getView();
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

  translateUi(key: string): string {
    if (!this.state) return key;
    return this.loader.tryTranslate(key, this.state) ?? key;
  }

  async getAssetSvg(bgTag: string): Promise<string> {
    return this.loader.getAssetSvg(bgTag);
  }

  private resolvePersona(state: GameState, locale: string): ResolvedPersonaView | undefined {
    const identityPool = this.loader.getIdentityPool();
    if (!identityPool || !state.persona) return undefined;
    const defaultLocale = this.loader.getManifest().defaultLocale;
    return resolvePersonaView(state.persona, identityPool, locale, defaultLocale);
  }

  getResultCardPayload(): ResultCardPayload | null {
    const state = this.state;
    const ending = this.currentEnding;
    if (!state || !ending) {
      return null;
    }
    const globalChunk = this.loader.getGlobalChunk();
    const archetype = evaluateArchetype(state, globalChunk);
    const topMilestoneKeys = selectTopMilestones(state.milestones, 3);
    const stats = this.buildStatViews(state);
    const locale = this.loader.getLocale();
    const charPack = this.loader.getCharacterPack();
    const characterState = globalChunk.character
      ? resolveCharacterState(state, globalChunk.character, ending.category)
      : undefined;
    const characterLayers =
      globalChunk.character && charPack
        ? resolveCharacterRig(state, globalChunk.character, charPack, ending.category)
        : undefined;
    const persona = this.resolvePersona(state, locale);

    return {
      worldTitle: this.loader.translate("ui.world_title", state, persona),
      endingId: ending.id,
      endingCategory: ending.category,
      endingTitle: this.loader.translate(ending.titleKey, state, persona),
      endingEpilogue: this.loader.translate(ending.epilogueKey, state, persona),
      archetypeTitle: archetype
        ? this.loader.translate(archetype.titleKey, state, persona)
        : this.loader.translate("ui.default_archetype", state, persona),
      topMilestones: topMilestoneKeys.map((key) => this.loader.translate(key, state, persona)),
      stats,
      phase: state.phase,
      maxPhase: globalChunk.maxPhase,
      turn: state.turn,
      bgTag: ending.bgTag,
      bgUrl: this.loader.getAssetUrl(ending.bgTag),
      bgAsset: this.loader.getAssetEntry(ending.bgTag),
      palette: globalChunk.palette,
      phaseLabel: this.formatPhaseLabel(state, globalChunk),
      milestonesHeading: this.getMilestonesHeading(state),
      locale,
      characterState,
      characterLayers,
      persona,
    };
  }

  private formatPhaseLabel(state: GameState, globalChunk: GlobalChunk): string {
    const phaseWord = this.loader.tryTranslate("ui.phase_label", state) ?? "ui.phase_label";
    const turnWord = this.loader.tryTranslate("ui.turn_label", state) ?? "ui.turn_label";
    return `${phaseWord} ${state.phase}/${globalChunk.maxPhase} • ${turnWord} ${state.turn}`;
  }

  private getMilestonesHeading(state: GameState): string {
    return this.loader.tryTranslate("ui.key_milestones", state) ?? "ui.key_milestones";
  }

  private buildStatViews(state: GameState): StatView[] {
    const globalChunk = this.loader.getGlobalChunk();
    return globalChunk.stats.map((def) => ({
      id: def.id,
      label: this.loader.translate(def.labelKey, state),
      value: state.stats[def.id] ?? def.initial,
      min: def.min,
      max: def.max,
    }));
  }

  private buildAxisViews(state: GameState): StatView[] {
    const globalChunk = this.loader.getGlobalChunk();
    return globalChunk.axes.map((def) => ({
      id: def.id,
      label: this.loader.translate(def.labelKey, state),
      value: state.axes[def.id] ?? def.initial,
      min: def.min,
      max: def.max,
    }));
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

    const stats = this.buildStatViews(state);
    const axes = this.buildAxisViews(state);
    const inventory = state.inventory.map(
      (id) => this.loader.tryTranslate(`item.${id}`, state) ?? id,
    );
    const milestones = state.milestones.map((key) => this.loader.tryTranslate(key, state) ?? key);

    const hasAudioAssets = Object.values(manifest.assets).some((a) => a.kind === "audio");

    let storyletView: StoryletView | null = null;
    if (this.currentStorylet) {
      const visibleActions = this.currentStorylet.actions
        .filter((a) => a.condition === undefined || evaluatePredicate(a.condition, state))
        .map((a) => ({
          id: a.id,
          label: this.loader.translate(a.labelKey, state, persona),
          timeCost: a.timeCost,
          ...(a.sfxTag
            ? {
                sfxTag: a.sfxTag,
                sfxUrl: this.loader.getAssetUrl(a.sfxTag),
                sfxAsset: this.loader.getAudioAsset(a.sfxTag),
              }
            : {}),
        }));

      storyletView = {
        id: this.currentStorylet.id,
        chunkId: this.currentStorylet.chunkId,
        title: this.loader.translate(this.currentStorylet.titleKey, state, persona),
        body: this.loader.translate(this.currentStorylet.bodyKey, state, persona),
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
      };
    }

    let endingView: EndingView | null = null;
    if (this.currentEnding) {
      endingView = {
        id: this.currentEnding.id,
        category: this.currentEnding.category,
        title: this.loader.translate(this.currentEnding.titleKey, state, persona),
        epilogue: this.loader.translate(this.currentEnding.epilogueKey, state, persona),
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

    return {
      state,
      hydrationStatus: this.hydrationStatus,
      turnDelta: this.turnDelta,
      locale,
      availableLocales: [...manifest.locales],
      worldTitle: this.loader.translate("ui.world_title", state, persona),
      phase: state.phase,
      tick: state.tick,
      ticksPerPhase: globalChunk.ticksPerPhase,
      maxPhase: globalChunk.maxPhase,
      turn: state.turn,
      uiPhaseLabel: this.formatPhaseLabel(state, globalChunk),
      palette: globalChunk.palette,
      stats,
      axes,
      inventory,
      milestones,
      currentStorylet: storyletView,
      lastOutcomeText: this.lastOutcomeTextKey
        ? this.loader.translate(this.lastOutcomeTextKey, state, persona)
        : null,
      ending: endingView,
      isGameOver: this.currentEnding !== null,
      hasAudioAssets,
      resultCardPayload: this.getResultCardPayload(),
      characterState,
      characterLayers,
      persona,
    };
  }
}
