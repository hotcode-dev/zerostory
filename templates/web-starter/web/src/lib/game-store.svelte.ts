import {
  type AnyCharacterAssetManifest,
  type ArchivedRunView,
  ChunkLoader,
  type CompendiumView,
  DeterministicButtonRouter,
  GameSession,
  type MemorialEntryView,
  type OffStoryletCommand,
  type ResolvedCharacterLayer,
  type RunArchiveState,
  type RunSlideView,
  type SessionView,
  type ShareCardSnapshot,
  createEmptyRunArchives,
  createFetchFetcher,
  deriveDailySeed,
  deserializeState,
  evaluateEnding,
  findRunArchive,
  getDailyDateString,
  getSaveKey,
  isDailyCompleted,
  loadCompendium,
  loadRunArchives,
  projectCompendiumView,
  projectMemorialRun,
  toShareCardSnapshot,
} from "@zerostory/engine";
import { SITE_CONFIG } from "../config/site.ts";
import { t } from "../i18n/index.ts";
import { createSiteAudioPlayer } from "./audio.ts";
import {
  type CardLayer,
  type SocialCardFormat,
  buildShareCaption,
  renderShareCardPng,
} from "./card-renderer.ts";
import { CHOOSE_RESUME_GRACE_MS, FocusScheduler, type FocusSpeed } from "./focus-scheduler.ts";
import { SafeStorage } from "./storage.ts";

export type AppScreen = "loading" | "error" | "title" | "play";

export interface SeedPromptState {
  existingSeed: number;
  incomingSeed: number;
  isDaily: boolean;
  resolve: (confirmed: boolean) => void;
}

function getParam(name: string): string | undefined {
  return new URLSearchParams(window.location.search).get(name) ?? undefined;
}

function stripParams(names: string[]): void {
  try {
    const url = new URL(window.location.href);
    let dirty = false;
    for (const n of names) {
      if (url.searchParams.has(n)) {
        url.searchParams.delete(n);
        dirty = true;
      }
    }
    if (!dirty) return;
    const qs = url.searchParams.toString();
    window.history.replaceState(null, "", `${url.pathname}${qs ? `?${qs}` : ""}${url.hash}`);
  } catch {
    // Ignore restricted history APIs
  }
}

function randomSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) & 0x7fffffff || 1;
}

export function createGameStore() {
  const storage = new SafeStorage();
  const audio = createSiteAudioPlayer(storage);

  let loader: ChunkLoader | null = null;
  let session: GameSession | null = null;
  let slug = SITE_CONFIG.slug;
  let saveKey = getSaveKey(slug);

  let screen = $state<AppScreen>("loading");
  let view = $state<SessionView | null>(null);
  let locale = $state<string>(SITE_CONFIG.defaultLocale);
  let availableLocales = $state<string[]>([SITE_CONFIG.defaultLocale]);
  let worldTitle = $state<string>(SITE_CONFIG.title);
  let busy = $state<boolean>(false);
  let muted = $state<boolean>(audio.isMuted());
  let errorMessage = $state<string | null>(null);

  let hasActiveSave = $state<boolean>(false);
  let dailyDone = $state<boolean>(false);
  let titleCompendium = $state<CompendiumView | null>(null);
  let runArchives = $state<RunArchiveState>(createEmptyRunArchives());
  let compendiumOpen = $state<boolean>(false);
  let seedPrompt = $state<SeedPromptState | null>(null);

  let focusSpeed = $state<FocusSpeed>("pause");

  let storyReelOpen = $state<boolean>(false);
  let reelSlidesOverride = $state<RunSlideView[] | null>(null);
  let reelEndingMeta = $state<{
    category?: ArchivedRunView["ending"]["category"];
    archetypeTitle?: string;
    isPastReplay: boolean;
  }>({ isPastReplay: false });
  let reelAutoOpenedForKey: string | null = null;

  const focusScheduler = new FocusScheduler({
    canSchedule: () => {
      if (
        screen !== "play" ||
        compendiumOpen ||
        storyReelOpen ||
        seedPrompt !== null ||
        busy ||
        !view
      ) {
        return false;
      }
      return Boolean(view.focusModes && !view.isGameOver && view.currentStorylet === null);
    },
    onTick: () => handleFocusTick(),
  });

  const activeReelSlides = $derived<RunSlideView[]>(reelSlidesOverride ?? view?.slides ?? []);

  function syncDocumentMeta(loc: string, title: string): void {
    document.documentElement.lang = loc;
    if (title) document.title = title;
  }

  function refreshTitleMeta(): void {
    if (!loader) return;
    const globalChunk = loader.getGlobalChunk();
    const manifest = loader.getManifest();
    availableLocales = [...manifest.locales];
    worldTitle = loader.tryTranslate("world.title") ?? SITE_CONFIG.title;

    const savedRaw = storage.getItem(saveKey);
    if (savedRaw !== null) {
      const inspected = deserializeState(savedRaw, globalChunk, manifest, 1);
      hasActiveSave =
        inspected.hydrationStatus === "restored" &&
        evaluateEnding(inspected.state, globalChunk) === null &&
        inspected.state.phase <= globalChunk.maxPhase;
    } else {
      hasActiveSave = false;
    }

    const comp = loadCompendium(storage, slug);
    dailyDone = isDailyCompleted(comp, getDailyDateString());
    titleCompendium = projectCompendiumView(comp, globalChunk, loader);
    runArchives = loadRunArchives(storage, slug);
  }

  function toCardLayers(layers?: ResolvedCharacterLayer[]): CardLayer[] | undefined {
    const activeLoader = loader;
    if (!layers || layers.length === 0 || !activeLoader) return undefined;
    const pack: AnyCharacterAssetManifest | null = activeLoader.getCharacterPack();
    const isRig = pack?.schemaVersion === 2;
    return layers.map((layer) => ({
      url: activeLoader.resolveUrl(
        layer.path,
        layer.sha256 ? layer.sha256.slice(0, 12) : undefined,
      ),
      pixelated: Boolean(layer.pixelated),
      ...(isRig
        ? {
            x: layer.x,
            y: layer.y,
            canvasWidth: pack.canvas.width,
            canvasHeight: pack.canvas.height,
          }
        : {}),
    }));
  }

  function resolveRigUrl(path: string, sha256?: string): string {
    return loader ? loader.resolveUrl(path, sha256 ? sha256.slice(0, 12) : undefined) : path;
  }

  function getCharacterPack(): AnyCharacterAssetManifest | null {
    return loader?.getCharacterPack() ?? null;
  }

  function applySessionView(nextView: SessionView): void {
    view = nextView;
    locale = nextView.locale;
    availableLocales = [...nextView.availableLocales];
    worldTitle = nextView.worldTitle;
    audio.syncScene(nextView);
    syncDocumentMeta(nextView.locale, nextView.worldTitle);

    if (nextView.isGameOver && nextView.ending) {
      focusScheduler.setSpeed("pause");
      focusSpeed = "pause";
      runArchives = loadRunArchives(storage, slug);
      const endingKey = `${nextView.state.seed}:${nextView.ending.id}`;
      if (reelAutoOpenedForKey !== endingKey && nextView.slides.length > 1) {
        reelAutoOpenedForKey = endingKey;
        reelSlidesOverride = null;
        reelEndingMeta = {
          category: nextView.ending.category,
          archetypeTitle: nextView.ending.archetype?.title,
          isPastReplay: false,
        };
        storyReelOpen = true;
      }
    }
  }

  async function askSeedOverwrite(
    existingSeed: number,
    incomingSeed: number,
    isDaily: boolean,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      seedPrompt = {
        existingSeed,
        incomingSeed,
        isDaily,
        resolve: (confirmed) => {
          seedPrompt = null;
          resolve(confirmed);
        },
      };
    });
  }

  async function launchSession(options: {
    seed?: number;
    dailyDate?: string;
    resumeSaved?: boolean;
  }): Promise<void> {
    if (!loader) return;
    focusScheduler.cancel();
    compendiumOpen = false;
    storyReelOpen = false;
    reelSlidesOverride = null;
    reelAutoOpenedForKey = null;
    errorMessage = null;
    audio.reset();

    const savedRaw = options.resumeSaved ? storage.getItem(saveKey) : null;
    if (!options.resumeSaved) {
      storage.removeItem(saveKey);
    }

    const effectiveSeed = options.seed ?? randomSeed();
    const s = new GameSession({
      loader,
      router: new DeterministicButtonRouter(),
      seed: effectiveSeed,
      dailyDate: options.dailyDate,
      preferredLocale: locale,
      storage,
      now: () => Date.now(),
    });
    const nextView = await s.init(savedRaw);
    session = s;
    screen = "play";

    if (nextView.focusModes && !nextView.isGameOver) {
      focusScheduler.setSpeed("7s");
      focusSpeed = "7s";
    } else {
      focusScheduler.setSpeed("pause");
      focusSpeed = "pause";
    }
    applySessionView(nextView);
    if (!nextView.isGameOver && nextView.focusModes && nextView.currentStorylet === null) {
      focusScheduler.schedule(0);
    }
  }

  async function init(): Promise<void> {
    const metaPack = document.querySelector<HTMLMetaElement>('meta[name="zerostory-pack-base"]');
    const packBase = (metaPack?.content?.trim() || "./__pack__").replace(/\/+$/, "");
    const initialLang = getParam("lang");
    const dailyParam = getParam("daily") === "1" || getParam("daily") === "true";
    const seedRaw = getParam("seed")?.trim();
    const explicitSeed =
      seedRaw !== undefined &&
      /^\d{1,10}$/.test(seedRaw) &&
      Number.parseInt(seedRaw, 10) >= 1 &&
      Number.parseInt(seedRaw, 10) <= 0x7fffffff
        ? Number.parseInt(seedRaw, 10)
        : undefined;

    loader = new ChunkLoader({
      fetcher: createFetchFetcher(packBase).fetcher,
      baseUrl: packBase,
    });

    try {
      const loaded = await loader.init(initialLang);
      slug = loaded.manifest.slug;
      saveKey = getSaveKey(slug);
      locale = loader.getLocale();
    } catch {
      screen = "error";
      return;
    }

    refreshTitleMeta();
    syncDocumentMeta(locale, worldTitle);

    const todayIso = getDailyDateString();
    const dailySeed = deriveDailySeed(slug, todayIso);
    const requestedSeed = dailyParam ? dailySeed : explicitSeed;

    if (requestedSeed !== undefined) {
      const savedRaw = storage.getItem(saveKey);
      const manifest = loader.getManifest();
      const globalChunk = loader.getGlobalChunk();
      if (savedRaw !== null) {
        const inspected = deserializeState(savedRaw, globalChunk, manifest, requestedSeed);
        const isActiveMidRun =
          inspected.hydrationStatus === "restored" &&
          evaluateEnding(inspected.state, globalChunk) === null &&
          inspected.state.phase <= globalChunk.maxPhase;
        if (isActiveMidRun && inspected.state.seed !== requestedSeed) {
          screen = "title";
          const confirmed = await askSeedOverwrite(inspected.state.seed, requestedSeed, dailyParam);
          stripParams(["seed", "daily"]);
          if (confirmed) {
            await launchSession({
              seed: requestedSeed,
              dailyDate: dailyParam ? todayIso : undefined,
              resumeSaved: false,
            });
          } else {
            await launchSession({
              seed: inspected.state.seed,
              dailyDate: inspected.state.seed === dailySeed ? todayIso : undefined,
              resumeSaved: true,
            });
          }
          return;
        }
        stripParams(["seed", "daily"]);
        if (inspected.hydrationStatus === "restored" && inspected.state.seed === requestedSeed) {
          await launchSession({
            seed: requestedSeed,
            dailyDate: dailyParam ? todayIso : undefined,
            resumeSaved: true,
          });
          return;
        }
      } else {
        stripParams(["seed", "daily"]);
      }
      await launchSession({
        seed: requestedSeed,
        dailyDate: dailyParam ? todayIso : undefined,
        resumeSaved: false,
      });
      return;
    }

    screen = "title";
  }

  async function handleChoice(actionId: string): Promise<void> {
    if (busy || !session || !view) return;
    focusScheduler.cancel();
    const matched = view.currentStorylet?.actions.find((a) => a.id === actionId);
    audio.playSfx(matched?.sfxUrl);
    busy = true;
    errorMessage = null;
    try {
      const nextView = await session.choose({ kind: "button", actionId });
      busy = false;
      applySessionView(nextView);
      if (
        !nextView.isGameOver &&
        nextView.focusModes &&
        nextView.currentStorylet === null &&
        focusScheduler.getSpeed() !== "pause"
      ) {
        focusScheduler.schedule(CHOOSE_RESUME_GRACE_MS);
      }
    } catch {
      busy = false;
      focusScheduler.setSpeed("pause");
      focusSpeed = "pause";
      errorMessage = t(locale, "networkError");
    }
  }

  async function handleFocusTick(): Promise<void> {
    if (busy || !session || !view) return;
    focusScheduler.cancel();
    busy = true;
    errorMessage = null;
    try {
      const res = await session.tickFocus();
      busy = false;
      if (res.ok) {
        if (!res.interrupted && res.sfxUrl) audio.playSfx(res.sfxUrl);
        applySessionView(res.view);
        if (!res.view.isGameOver && !res.interrupted && focusScheduler.getSpeed() !== "pause") {
          focusScheduler.schedule(0);
        }
      } else {
        focusScheduler.setSpeed("pause");
        focusSpeed = "pause";
      }
    } catch {
      busy = false;
      focusScheduler.setSpeed("pause");
      focusSpeed = "pause";
      errorMessage = t(locale, "networkError");
    }
  }

  async function handleOffStorylet(cmd: OffStoryletCommand): Promise<void> {
    if (busy || !session || !view) return;
    focusScheduler.cancel();
    busy = true;
    errorMessage = null;
    try {
      const res = await session.dispatchOffStorylet(cmd);
      busy = false;
      applySessionView(res.view);
      if (!res.view.isGameOver && res.view.currentStorylet === null && !compendiumOpen) {
        focusScheduler.schedule(0);
      }
    } catch {
      busy = false;
      errorMessage = t(locale, "networkError");
    }
  }

  async function switchLocale(nextLang: string): Promise<void> {
    if (busy || !loader || nextLang === locale) return;
    if (screen === "title") {
      await loader.switchLocale(nextLang, [loader.getManifest().initialChunkId]);
      locale = loader.getLocale();
      refreshTitleMeta();
      syncDocumentMeta(locale, worldTitle);
      return;
    }
    if (!session) return;
    busy = true;
    try {
      const nextView = await session.switchLocale(nextLang);
      busy = false;
      applySessionView(nextView);
    } catch {
      busy = false;
      errorMessage = t(locale, "networkError");
    }
  }

  async function projectPastRunView(run: MemorialEntryView): Promise<ArchivedRunView | null> {
    if (!loader) return null;
    const archives = loadRunArchives(storage, slug);
    const matched = findRunArchive(archives, {
      seed: run.seed,
      endingId: run.endingId,
      endedAt: run.endedAt,
      finalPhase: run.finalPhase,
      finalTurn: run.finalTurn,
    });
    return projectMemorialRun(run, matched, loader.getGlobalChunk(), loader);
  }

  function hasArchivedSlides(run: MemorialEntryView): boolean {
    const matched = findRunArchive(runArchives, {
      seed: run.seed,
      endingId: run.endingId,
      endedAt: run.endedAt,
      finalPhase: run.finalPhase,
      finalTurn: run.finalTurn,
    });
    return Boolean(matched && matched.slides.length > 0);
  }

  function renderCardFromSnapshot(
    snapshot: ShareCardSnapshot,
    format: SocialCardFormat,
  ): Promise<File> {
    return renderShareCardPng(snapshot, {
      format,
      characterLayers: toCardLayers(snapshot.characterLayers),
    });
  }

  function buildShareUrlForSeed(seed: number, dailyDate?: string): string {
    const url = new URL(window.location.href);
    if (dailyDate) {
      url.searchParams.delete("seed");
      url.searchParams.set("daily", "1");
    } else {
      url.searchParams.delete("daily");
      url.searchParams.set("seed", String(seed));
    }
    url.searchParams.set("lang", locale);
    return url.toString();
  }

  function buildCaptionForSnapshot(snapshot: ShareCardSnapshot): string {
    return buildShareCaption(snapshot, buildShareUrlForSeed(snapshot.seed, snapshot.dailyDate));
  }

  async function startDaily(): Promise<void> {
    if (!loader) return;
    const today = getDailyDateString();
    const dailySeed = deriveDailySeed(slug, today);
    const savedRaw = storage.getItem(saveKey);
    if (savedRaw !== null) {
      const inspected = deserializeState(
        savedRaw,
        loader.getGlobalChunk(),
        loader.getManifest(),
        dailySeed,
      );
      const isMidRun =
        inspected.hydrationStatus === "restored" &&
        evaluateEnding(inspected.state, loader.getGlobalChunk()) === null &&
        inspected.state.phase <= loader.getGlobalChunk().maxPhase;
      if (isMidRun && inspected.state.seed !== dailySeed) {
        focusScheduler.cancel();
        const confirmed = await askSeedOverwrite(inspected.state.seed, dailySeed, true);
        if (!confirmed) {
          if (screen === "play") focusScheduler.schedule(0);
          return;
        }
      }
    }
    await launchSession({ seed: dailySeed, dailyDate: today, resumeSaved: false });
  }

  function openCompendium(): void {
    focusScheduler.cancel();
    refreshTitleMeta();
    compendiumOpen = true;
  }

  function closeCompendium(): void {
    compendiumOpen = false;
    if (screen === "play") {
      focusScheduler.schedule(0);
    }
  }

  function openLiveStoryReel(): void {
    if (!view || view.slides.length === 0) return;
    reelSlidesOverride = null;
    reelEndingMeta = {
      category: view.ending?.category,
      archetypeTitle: view.ending?.archetype?.title,
      isPastReplay: false,
    };
    storyReelOpen = true;
  }

  function openPastRunReel(pastRun: ArchivedRunView): void {
    if (pastRun.slides.length === 0) return;
    focusScheduler.cancel();
    reelSlidesOverride = pastRun.slides;
    reelEndingMeta = {
      category: pastRun.ending.category,
      archetypeTitle: pastRun.ending.archetype?.title,
      isPastReplay: true,
    };
    storyReelOpen = true;
  }

  function closeStoryReel(): void {
    storyReelOpen = false;
    reelSlidesOverride = null;
  }

  function goHome(): void {
    focusScheduler.cancel();
    compendiumOpen = false;
    storyReelOpen = false;
    refreshTitleMeta();
    screen = "title";
    syncDocumentMeta(locale, worldTitle);
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) focusScheduler.cancel();
      else focusScheduler.schedule(0);
    });
  }

  return {
    get screen() {
      return screen;
    },
    get view() {
      return view;
    },
    get locale() {
      return locale;
    },
    get availableLocales() {
      return availableLocales;
    },
    get worldTitle() {
      return worldTitle;
    },
    get busy() {
      return busy;
    },
    get muted() {
      return muted;
    },
    get errorMessage() {
      return errorMessage;
    },
    get hasActiveSave() {
      return hasActiveSave;
    },
    get dailyDone() {
      return dailyDone;
    },
    get titleCompendium() {
      return titleCompendium;
    },
    get compendiumOpen() {
      return compendiumOpen;
    },
    get seedPrompt() {
      return seedPrompt;
    },
    get focusSpeed() {
      return focusSpeed;
    },
    get storyReelOpen() {
      return storyReelOpen;
    },
    get activeReelSlides() {
      return activeReelSlides;
    },
    get reelEndingMeta() {
      return reelEndingMeta;
    },
    init,
    startNewRun: (seed?: number) => launchSession({ seed, resumeSaved: false }),
    continueSavedRun: () => launchSession({ resumeSaved: true }),
    startDaily,
    handleChoice,
    handleFocusTick,
    handleOffStorylet,
    selectFocusMode: (modeId: string) => {
      if (!session) return;
      applySessionView(session.setActiveFocus(modeId));
    },
    setFocusSpeed: (speed: FocusSpeed) => {
      focusScheduler.setSpeed(speed);
      focusSpeed = speed;
    },
    switchLocale,
    toggleMute: () => {
      muted = audio.toggleMute();
    },
    openCompendium,
    closeCompendium,
    openLiveStoryReel,
    openPastRunReel,
    closeStoryReel,
    goHome,
    projectPastRunView,
    hasArchivedSlides,
    toLiveCardSnapshot: () => (view ? toShareCardSnapshot(view) : null),
    renderCardFromSnapshot,
    buildShareUrlForSeed,
    buildCaptionForSnapshot,
    resolveRigUrl,
    getCharacterPack,
  };
}

export type GameStore = ReturnType<typeof createGameStore>;
