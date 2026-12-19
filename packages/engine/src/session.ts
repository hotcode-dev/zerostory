import type {
  ActionRouter,
  AssetManifestEntry,
  AvatarResolvedState,
  Ending,
  GameState,
  GlobalChunk,
  PlayerInput,
  ResolvedPersonaView,
  Storylet,
} from "@zerostory/schema";
import { resolveAvatarState } from "./avatar-resolver.ts";
import type { ChunkLoader } from "./chunk-loader.ts";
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
  applyEffects,
  createInitialState,
  deserializeState,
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
}

export interface StoryletView {
  id: string;
  chunkId: string;
  title: string;
  body: string;
  bgTag: string;
  bgUrl: string;
  bgAsset?: AssetManifestEntry;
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
  avatarState?: AvatarResolvedState;
  persona?: ResolvedPersonaView;
}

export interface SessionView {
  state: GameState;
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
  currentStorylet: StoryletView | null;
  lastOutcomeText: string | null;
  ending: EndingView | null;
  isGameOver: boolean;
  resultCardPayload: ResultCardPayload | null;
  avatarState?: AvatarResolvedState;
  persona?: ResolvedPersonaView;
}

export interface GameSessionOptions {
  loader: ChunkLoader;
  router?: ActionRouter;
  seed?: number;
  preferredLocale?: string;
}

export class GameSession {
  private readonly loader: ChunkLoader;
  private readonly router: ActionRouter;
  private readonly defaultSeed: number;
  private readonly preferredLocale?: string;

  private state: GameState | null = null;
  private currentStorylet: Storylet | null = null;
  private currentEnding: Ending | null = null;
  private lastOutcomeTextKey: string | null = null;

  constructor(options: GameSessionOptions) {
    this.loader = options.loader;
    this.router = options.router ?? new DeterministicButtonRouter();
    this.defaultSeed = options.seed ?? 1;
    this.preferredLocale = options.preferredLocale;
  }

  async init(savedState?: GameState | string | null): Promise<SessionView> {
    const { manifest, globalChunk } = await this.loader.init(this.preferredLocale);

    let state: GameState;
    if (typeof savedState === "string") {
      state = deserializeState(savedState, globalChunk, manifest, this.defaultSeed).state;
    } else if (savedState) {
      if (
        savedState.schemaVersion === globalChunk.schemaVersion &&
        savedState.worldHash === globalChunk.worldHash
      ) {
        state = {
          ...savedState,
          stats: { ...savedState.stats },
          axes: { ...savedState.axes },
          inventory: [...savedState.inventory],
          flags: [...savedState.flags],
          visitedStorylets: { ...savedState.visitedStorylets },
          milestones: [...savedState.milestones],
          loadedChunkIds: [...savedState.loadedChunkIds],
          ...(savedState.persona ? { persona: { ...savedState.persona } } : {}),
        };
      } else {
        state = createInitialState(globalChunk, manifest, this.defaultSeed);
      }
    } else {
      state = createInitialState(globalChunk, manifest, this.defaultSeed);
    }

    const identityPool = this.loader.getIdentityPool();
    if (identityPool && !state.persona) {
      state = {
        ...state,
        persona: rollPersonaIndices(state.seed, identityPool),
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

    return this.getView();
  }

  async reset(seed?: number): Promise<SessionView> {
    const manifest = this.loader.getManifest();
    const globalChunk = this.loader.getGlobalChunk();
    const runSeed = seed ?? this.defaultSeed;
    const identityPool = this.loader.getIdentityPool();
    const persona = identityPool ? rollPersonaIndices(runSeed, identityPool) : undefined;
    const fresh = createInitialState(globalChunk, manifest, runSeed, persona);
    const hydratedIds = await this.loader.ensureChunksForState(fresh);
    let state: GameState = { ...fresh, loadedChunkIds: hydratedIds };
    this.lastOutcomeTextKey = null;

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
      return this.getView();
    }

    // Strict 4-step turn lifecycle:
    // 1. applyEffects
    const { nextState: afterEffects } = applyEffects(
      this.state,
      routeResult.effects,
      routeResult.timeCost,
      globalChunk,
      this.currentStorylet.id,
    );
    this.lastOutcomeTextKey = routeResult.outcomeTextKey;

    // 2. EndingEvaluator (never waits on a new chunk fetch)
    const triggeredEnding = evaluateEnding(afterEffects, globalChunk);
    if (triggeredEnding) {
      this.state = afterEffects;
      this.currentEnding = triggeredEnding;
      this.currentStorylet = null;
      return this.getView();
    }

    // 3. await ensureChunksForState
    const hydratedIds = await this.loader.ensureChunksForState(afterEffects);
    let nextState: GameState = { ...afterEffects, loadedChunkIds: hydratedIds };

    // 4. StoryletMatcher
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

    return this.getView();
  }

  async switchLocale(lang: string): Promise<SessionView> {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    await this.loader.switchLocale(lang, this.state.loadedChunkIds);
    return this.getView();
  }

  getSerializedState(): string {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    return serializeState(this.state);
  }

  async getAssetSvg(bgTag: string): Promise<string> {
    return this.loader.getAssetSvg(bgTag);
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
    const avatarState = globalChunk.avatar
      ? resolveAvatarState(state, globalChunk.avatar, ending.category)
      : undefined;
    const identityPool = this.loader.getIdentityPool();
    const persona =
      identityPool && state.persona
        ? resolvePersonaView(state.persona, identityPool, locale)
        : undefined;

    return {
      worldTitle: this.loader.translate("ui.world_title", state),
      endingId: ending.id,
      endingCategory: ending.category,
      endingTitle: this.loader.translate(ending.titleKey, state),
      endingEpilogue: this.loader.translate(ending.epilogueKey, state),
      archetypeTitle: archetype
        ? this.loader.translate(archetype.titleKey, state)
        : this.loader.translate("ui.default_archetype", state),
      topMilestones: topMilestoneKeys.map((key) => this.loader.translate(key, state)),
      stats,
      phase: state.phase,
      maxPhase: globalChunk.maxPhase,
      turn: state.turn,
      bgTag: ending.bgTag,
      bgUrl: this.loader.getAssetUrl(ending.bgTag),
      bgAsset: this.loader.getAssetEntry(ending.bgTag),
      palette: globalChunk.palette,
      phaseLabel: this.formatPhaseLabel(state, globalChunk, locale),
      milestonesHeading: this.getMilestonesHeading(state, locale),
      locale,
      avatarState,
      persona,
    };
  }

  private formatPhaseLabel(state: GameState, globalChunk: GlobalChunk, locale: string): string {
    const isThai = locale === "th";
    const phaseWord = this.loader.tryTranslate("ui.phase_label", state) ?? (isThai ? "วันที่" : "Day");
    const turnWord = this.loader.tryTranslate("ui.turn_label", state) ?? (isThai ? "ตา" : "Turn");
    return `${phaseWord} ${state.phase}/${globalChunk.maxPhase} • ${turnWord} ${state.turn}`;
  }

  private getMilestonesHeading(state: GameState, locale: string): string {
    return (
      this.loader.tryTranslate("ui.key_milestones", state) ??
      (locale === "th" ? "เหตุการณ์สำคัญ" : "KEY MILESTONES")
    );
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

  getView(): SessionView {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    const manifest = this.loader.getManifest();
    const globalChunk = this.loader.getGlobalChunk();
    const state = this.state;

    const locale = this.loader.getLocale();
    const identityPool = this.loader.getIdentityPool();
    const persona =
      identityPool && state.persona
        ? resolvePersonaView(state.persona, identityPool, locale)
        : undefined;

    const stats = this.buildStatViews(state);

    let storyletView: StoryletView | null = null;
    if (this.currentStorylet) {
      const visibleActions = this.currentStorylet.actions
        .filter((a) => a.condition === undefined || evaluatePredicate(a.condition, state))
        .map((a) => ({
          id: a.id,
          label: this.loader.translate(a.labelKey, state),
          timeCost: a.timeCost,
        }));

      storyletView = {
        id: this.currentStorylet.id,
        chunkId: this.currentStorylet.chunkId,
        title: this.loader.translate(this.currentStorylet.titleKey, state),
        body: this.loader.translate(this.currentStorylet.bodyKey, state, persona),
        bgTag: this.currentStorylet.bgTag,
        bgUrl: this.loader.getAssetUrl(this.currentStorylet.bgTag),
        bgAsset: this.loader.getAssetEntry(this.currentStorylet.bgTag),
        actions: visibleActions,
      };
    }

    let endingView: EndingView | null = null;
    if (this.currentEnding) {
      endingView = {
        id: this.currentEnding.id,
        category: this.currentEnding.category,
        title: this.loader.translate(this.currentEnding.titleKey, state),
        epilogue: this.loader.translate(this.currentEnding.epilogueKey, state),
        bgTag: this.currentEnding.bgTag,
        bgUrl: this.loader.getAssetUrl(this.currentEnding.bgTag),
        bgAsset: this.loader.getAssetEntry(this.currentEnding.bgTag),
      };
    }

    const avatarState = globalChunk.avatar
      ? resolveAvatarState(state, globalChunk.avatar, this.currentEnding?.category)
      : undefined;

    return {
      state,
      locale,
      availableLocales: [...manifest.locales],
      worldTitle: this.loader.translate("ui.world_title", state),
      phase: state.phase,
      tick: state.tick,
      ticksPerPhase: globalChunk.ticksPerPhase,
      maxPhase: globalChunk.maxPhase,
      turn: state.turn,
      uiPhaseLabel: this.formatPhaseLabel(state, globalChunk, locale),
      palette: globalChunk.palette,
      stats,
      currentStorylet: storyletView,
      lastOutcomeText: this.lastOutcomeTextKey
        ? this.loader.translate(this.lastOutcomeTextKey, state)
        : null,
      ending: endingView,
      isGameOver: this.currentEnding !== null,
      resultCardPayload: this.getResultCardPayload(),
      avatarState,
      persona,
    };
  }
}
