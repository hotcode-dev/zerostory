import type {
  ActionRouter,
  AssetManifestEntry,
  AudioAssetManifestEntry,
  CharacterResolvedState,
  Ending,
  GameState,
  GlobalChunk,
  ItemKind,
  NpcCategory,
  NpcStatus,
  OffStoryletCommand,
  PlayerInput,
  ResolvedCharacterLayer,
  ResolvedPersonaView,
  Storylet,
} from "@zerostory/schema";
import {
  type ActiveNpcContext,
  matchesNpcFilter,
  resolveNpcContext,
  resolveNpcStrings,
} from "./cast-resolver.ts";
import { resolveCharacterRig, resolveCharacterState } from "./character-resolver.ts";
import { ChunkLoader, type Fetcher, createFetchFetcher } from "./chunk-loader.ts";
import {
  type OffStoryletRejectReason,
  dispatchOffStoryletCommand,
  getPhaseBudgets,
} from "./command-reducer.ts";
import { resolvePersonaView, rollPersonaIndices } from "./identity-resolver.ts";
import {
  evaluateArchetype,
  evaluateEnding,
  getFallbackEnding,
  hasEligibleAction,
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
  cloneCast,
  createInitialState,
  deserializeState,
  getItemMaxStack,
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
  max?: number;
}

export interface InventoryItemView {
  id: string;
  label: string;
  description?: string;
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
  inventoryItems: InventoryItemView[];
  shopItems: ShopItemView[];
  cast?: NpcView[];
  activeNpc?: NpcView;
  remainingSocialActions: number;
  remainingItemActions: number;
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

export interface DispatchOffStoryletResponse {
  ok: boolean;
  reason?: OffStoryletRejectReason;
  view: SessionView;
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

function withActiveStoryletFields(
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
  private lastOutcomeNpcId: string | null = null;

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

  private canRestoreStorylet(storylet: Storylet, state: GameState): boolean {
    if (storylet.condition !== undefined && !evaluatePredicate(storylet.condition, state)) {
      return false;
    }
    if (storylet.targetNpc) {
      const boundNpc = state.activeNpcId ? state.cast?.[state.activeNpcId] : undefined;
      if (!boundNpc || !matchesNpcFilter(boundNpc, storylet.targetNpc)) {
        return false;
      }
    }
    return hasEligibleAction(storylet, state);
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
    this.lastOutcomeNpcId = null;

    const ending = evaluateEnding(state, globalChunk);
    if (ending) {
      state = withActiveStoryletFields(state, undefined, undefined);
      this.state = state;
      this.currentEnding = ending;
      this.currentStorylet = null;
      this.persistState(state);
      return this.getView();
    }

    const allLoaded = this.loader.getAllLoadedStorylets();
    if (status === "restored" && state.currentStoryletId) {
      const restored = allLoaded.find((s) => s.id === state.currentStoryletId);
      if (restored && this.canRestoreStorylet(restored, state)) {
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
    }

    const rng = SeededRNG.fromState(state.rngState);
    const match = selectNextStorylet(state, allLoaded, rng);
    state = withActiveStoryletFields(
      { ...state, rngState: match.nextRngState },
      match.storylet?.id,
      match.activeNpcId,
    );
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
    const fresh = createInitialState(globalChunk, manifest, runSeed, persona, identityPool);
    const hydratedIds = await this.loader.ensureChunksForState(fresh);
    let state: GameState = { ...fresh, loadedChunkIds: hydratedIds };
    this.lastOutcomeTextKey = null;
    this.lastOutcomeNpcId = null;
    this.hydrationStatus = "fresh";
    this.turnDelta = null;

    const rng = SeededRNG.fromState(state.rngState);
    const match = selectNextStorylet(state, this.loader.getAllLoadedStorylets(), rng);
    state = withActiveStoryletFields(
      { ...state, rngState: match.nextRngState },
      match.storylet?.id,
      match.activeNpcId,
    );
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
      this.lastOutcomeNpcId = null;
      this.turnDelta = null;
      return this.getView();
    }

    this.lastOutcomeNpcId = this.state.activeNpcId ?? null;
    const { nextState: afterEffects, diffLog } = applyEffects(
      this.state,
      routeResult.effects,
      routeResult.timeCost,
      globalChunk,
      this.currentStorylet.id,
      this.loader.getIdentityPool(),
      this.loader.getManifest().defaultLocale,
    );
    this.lastOutcomeTextKey = routeResult.outcomeTextKey;
    this.turnDelta = projectTurnDelta(diffLog);

    const triggeredEnding = evaluateEnding(afterEffects, globalChunk);
    if (triggeredEnding) {
      const terminalState = withActiveStoryletFields(afterEffects, undefined, undefined);
      this.state = terminalState;
      this.currentEnding = triggeredEnding;
      this.currentStorylet = null;
      this.persistState(terminalState);
      return this.getView();
    }

    const hydratedIds = await this.loader.ensureChunksForState(afterEffects);
    let nextState: GameState = { ...afterEffects, loadedChunkIds: hydratedIds };

    const rng = SeededRNG.fromState(nextState.rngState);
    const match = selectNextStorylet(nextState, this.loader.getAllLoadedStorylets(), rng);
    nextState = withActiveStoryletFields(
      { ...nextState, rngState: match.nextRngState },
      match.storylet?.id,
      match.activeNpcId,
    );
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

  async dispatchOffStorylet(command: OffStoryletCommand): Promise<DispatchOffStoryletResponse> {
    if (!this.state) {
      throw new Error("GameSession has not been initialized");
    }
    const globalChunk = this.loader.getGlobalChunk();
    const res = dispatchOffStoryletCommand(this.state, command, globalChunk, this.currentStorylet);
    if (!res.ok) {
      return { ok: false, reason: res.reason, view: this.getView() };
    }

    this.turnDelta = res.turnDelta;
    this.lastOutcomeTextKey = res.outcomeTextKey ?? null;
    this.lastOutcomeNpcId =
      command.kind === "cast_action" || command.kind === "gift_item" ? command.npcId : null;

    if (res.triggeredEnding) {
      const terminalState = withActiveStoryletFields(res.nextState, undefined, undefined);
      this.state = terminalState;
      this.currentEnding = res.triggeredEnding;
      this.currentStorylet = null;
      this.persistState(terminalState);
      return { ok: true, view: this.getView() };
    }

    const hydratedIds = await this.loader.ensureChunksForState(res.nextState);
    const nextState: GameState = { ...res.nextState, loadedChunkIds: hydratedIds };
    this.state = nextState;
    this.persistState(nextState);
    return { ok: true, view: this.getView() };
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
      ...(def.max !== undefined ? { max: def.max } : {}),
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
      result.push({
        id: itemId,
        label,
        ...(description !== undefined ? { description } : {}),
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
      globalChunk.stats.map((s) => [s.id, this.loader.translate(s.labelKey, state)]),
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
      result.push({
        id: item.id,
        label: this.loader.tryTranslate(item.labelKey, state) ?? item.id,
        ...(description !== undefined ? { description } : {}),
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
    const npcs = Object.values(state.cast ?? {}).sort((a, b) => a.id.localeCompare(b.id));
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
          return {
            id: action.id,
            label: this.loader.translate(action.labelKey, state),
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
    const milestones = state.milestones.map((key) => this.loader.tryTranslate(key, state) ?? key);

    const hasAudioAssets = Object.values(manifest.assets).some((a) => a.kind === "audio");

    let storyletView: StoryletView | null = null;
    if (this.currentStorylet) {
      const ctx = { persona, activeNpc };
      const visibleActions = this.currentStorylet.actions
        .filter((a) => a.condition === undefined || evaluatePredicate(a.condition, state))
        .map((a) => ({
          id: a.id,
          label: this.loader.translate(a.labelKey, state, ctx),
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

    const activeNpcView =
      state.activeNpcId && cast ? cast.find((n) => n.id === state.activeNpcId) : undefined;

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
