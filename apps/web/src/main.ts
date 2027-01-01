import {
  type ArchivedRunView,
  type AutopilotPersonality,
  ChunkLoader,
  type CohortPercentileSummary,
  DeterministicButtonRouter,
  type DispatchOffStoryletResponse,
  GameSession,
  type MemorialEntryView,
  type RunSlideView,
  type SessionView,
  type TickFocusResponse,
  createFetchFetcher,
  deriveDailySeed,
  deserializeState,
  evaluateEnding,
  getDailyDateString,
  getSaveKey,
} from "@zerostory/engine";
import type { AnyCharacterAssetManifest, OffStoryletCommand } from "@zerostory/schema";
import { createAudioPlayer } from "./audio-player.ts";
import { buildArchivedRunCardPayload, buildPreviewCardPayload } from "./card-renderer.ts";
import {
  type CastShopContext,
  renderCastView,
  renderCharacterView,
  renderLogsView,
  renderNpcDetailModal,
} from "./cast-shop-renderer.ts";
import { renderCompendiumView } from "./compendium-renderer.ts";
import {
  ICON_BOOK,
  ICON_CAST,
  ICON_LOGS,
  ICON_USER,
  type RigRendererDeps,
  SafeStorage,
  createEl,
  createIconSvg,
  getExplicitSeedParam,
  getPackBaseUrl,
  getParam,
  isDailyQueryParam,
  stripQueryParams,
  toCardLayers,
} from "./dom.ts";
import { GameEventLog, type GameLogFilter, extractTurnDeltaChips } from "./event-log.ts";
import { CHOOSE_RESUME_GRACE_MS, FocusScheduler } from "./focus-scheduler.ts";
import { buildPastRunRows, renderPastRunDetailView, renderPastRunsView } from "./past-runs.ts";
import { tPreview } from "./preview-i18n.ts";
import { PREVIEW_THEME } from "./preview-theme.ts";
import { promptSeedOverwrite } from "./seed-modal.ts";
import { CardShareController } from "./share-controller.ts";
import { type StoryReelOverlayHandle, createStoryReelOverlay } from "./story-reel.ts";
import {
  type StoryRenderContext,
  computeMediaStageKey,
  renderStoryMediaStage,
  renderStorySheet,
  renderTopLedger,
} from "./story-renderer.ts";

const storage = new SafeStorage();

async function boot(): Promise<void> {
  const rootEl = document.getElementById("app");
  if (!rootEl) return;
  const root: HTMLElement = rootEl;
  root.replaceChildren(createEl("div", "loading-text", "Loading..."));

  const packBase = getPackBaseUrl();
  const preferredLocale = getParam("lang");
  const dailyRequested = isDailyQueryParam();
  const explicitSeed = getExplicitSeedParam();

  const loader = new ChunkLoader({
    fetcher: createFetchFetcher(packBase).fetcher,
    baseUrl: packBase,
  });

  let manifest: ReturnType<ChunkLoader["getManifest"]>;
  let globalChunk: ReturnType<ChunkLoader["getGlobalChunk"]>;
  try {
    const loaded = await loader.init(preferredLocale);
    manifest = loaded.manifest;
    globalChunk = loaded.globalChunk;
  } catch {
    root.replaceChildren(createEl("div", "loading-text", "Failed to load world pack."));
    return;
  }

  const characterPack: AnyCharacterAssetManifest | null = loader.getCharacterPack();
  const saveKey = getSaveKey(manifest.slug);
  const savedRaw = storage.getItem(saveKey);
  const todayIso = getDailyDateString();
  const dailySeed = deriveDailySeed(manifest.slug, todayIso);

  const requestedSeed = dailyRequested ? dailySeed : explicitSeed;
  let effectiveSeed = requestedSeed ?? Date.now() & 0x7fffffff;
  let effectiveDailyDate: string | undefined = dailyRequested ? todayIso : undefined;
  let savedToInit: string | null = savedRaw;

  if (requestedSeed !== undefined) {
    if (savedRaw !== null) {
      const inspected = deserializeState(savedRaw, globalChunk, manifest, requestedSeed);
      const isActiveMidRun =
        inspected.hydrationStatus === "restored" &&
        evaluateEnding(inspected.state, globalChunk) === null &&
        inspected.state.phase <= globalChunk.maxPhase;
      if (isActiveMidRun && inspected.state.seed !== requestedSeed) {
        const confirmed = await promptSeedOverwrite(
          root,
          loader.getLocale(),
          inspected.state.seed,
          requestedSeed,
        );
        stripQueryParams(["seed", "daily"]);
        if (confirmed) {
          savedToInit = null;
          effectiveSeed = requestedSeed;
        } else {
          savedToInit = savedRaw;
          effectiveSeed = inspected.state.seed;
          effectiveDailyDate = inspected.state.seed === dailySeed ? todayIso : undefined;
        }
      } else if (
        inspected.hydrationStatus === "restored" &&
        inspected.state.seed === requestedSeed
      ) {
        stripQueryParams(["seed", "daily"]);
        savedToInit = savedRaw;
        effectiveSeed = requestedSeed;
      } else {
        stripQueryParams(["seed", "daily"]);
        savedToInit = null;
        effectiveSeed = requestedSeed;
      }
    } else {
      stripQueryParams(["seed", "daily"]);
      savedToInit = null;
      effectiveSeed = requestedSeed;
    }
  } else if (savedRaw !== null) {
    const inspected = deserializeState(savedRaw, globalChunk, manifest, effectiveSeed);
    if (inspected.hydrationStatus === "restored" && inspected.state.seed === dailySeed) {
      effectiveDailyDate = todayIso;
    }
  }

  const session = new GameSession({
    loader,
    router: new DeterministicButtonRouter(),
    seed: effectiveSeed,
    dailyDate: effectiveDailyDate,
    preferredLocale,
    storage,
    now: () => Date.now(),
  });
  try {
    await session.init(savedToInit);
  } catch {
    root.replaceChildren(createEl("div", "loading-text", "Failed to load world pack."));
    return;
  }

  let busy = false;
  let activeTab: "story" | "cast" | "logs" | "character" = "story";
  let compendiumOpen = false;
  let pastRunsOpen = false;
  let selectedPastRun: { entry: MemorialEntryView; run: ArchivedRunView | null } | null = null;
  let pastRunProjectionToken = 0;
  let storyReel: {
    slides: RunSlideView[];
    isPastReplay: boolean;
    archetypeTitle?: string;
  } | null = null;
  let reelOverlay: StoryReelOverlayHandle | null = null;
  let activeStatTipId: string | null = null;
  let openGiftNpcId: string | null = null;
  let detailNpcId: string | null = null;
  let errorMessage: string | null = null;
  let retryHandler: (() => Promise<void>) | null = null;
  let characterFailed = false;

  const eventLog = new GameEventLog();
  let logFilter: GameLogFilter = "all";
  let logsStateOpen = false;
  let logsCopied = false;
  let logsCopyTimerId: number | null = null;
  let seedLinkCopied = false;
  let seedCopyTimerId: number | null = null;
  let shareCaptionCopied = false;
  let shareCaptionTimerId: number | null = null;

  const knownEndingIds = new Set<string>();
  const knownArchetypeIds = new Set<string>();
  const knownMilestoneIds = new Set<string>();
  const newlyDiscoveredEndings = new Set<string>();
  const newlyDiscoveredArchetypes = new Set<string>();
  const newlyDiscoveredMilestones = new Set<string>();
  let lastBadgeStatLabels = new Map<string, string>();
  let transitionBannerText: string | null = null;
  let transitionBannerTimerId: number | null = null;
  let birthRevealPending = false;
  let autopilotEnabled = false;
  let autopilotPersonality: AutopilotPersonality = "balanced";
  let autopilotTimerId: number | null = null;
  let cohortSummary: CohortPercentileSummary | null = null;
  let cohortLoading = false;
  let cohortComputedSeed: number | null = null;

  const topLedgerSlot = createEl("div");
  const viewportSlot = createEl("div", "viewport-body");
  const bottomNavSlot = createEl("div");
  const modalSlot = createEl("div");

  const storyZoneEl = createEl("div", "story-zone");
  const storyMediaZoneEl = createEl("div", "story-media-zone");
  const storySheetZoneEl = createEl("div", "story-sheet-zone");
  storyZoneEl.appendChild(storyMediaZoneEl);
  storyZoneEl.appendChild(storySheetZoneEl);
  let lastMediaStageKey: string | null = null;
  let lastRenderedScreenKey: string | null = null;

  root.replaceChildren(topLedgerSlot, viewportSlot, bottomNavSlot, modalSlot);

  const rigDeps: RigRendererDeps = {
    loader,
    characterPack,
    isCharacterFailed: () => characterFailed,
    markCharacterFailed: () => {
      characterFailed = true;
    },
  };
  const ui = (key: string, fallback?: string) => tPreview(session.getView().locale, key, fallback);
  const logText = (locale: string, key: string, en: string, th: string) =>
    ui(key, locale === "th" ? th : en);
  const audio = createAudioPlayer(storage);
  const cardShare = new CardShareController();
  // Dedicated controller for the Past Runs detail view: `prepare()` early-returns
  // without `onReady` on a cache-key hit (`endingId:locale:seed:dailyDate`), which
  // would leave the detail preview empty (or serve a colliding same-key run's card).
  // A dedicated instance — cleared before every prepare — makes that unreachable.
  const pastRunCardShare = new CardShareController();
  const randomSeed = () => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) & 0x7fffffff || 1;

  const focusScheduler = new FocusScheduler({
    canSchedule: () => {
      if (
        activeTab !== "story" ||
        compendiumOpen ||
        pastRunsOpen ||
        detailNpcId !== null ||
        busy ||
        birthRevealPending
      ) {
        return false;
      }
      const view = session.getView();
      return Boolean(view.focusModes && !view.isGameOver && view.currentStorylet === null);
    },
    onTick: () => handleFocusTick(),
  });

  function cancelAutopilotTimer(): void {
    if (autopilotTimerId !== null) {
      window.clearTimeout(autopilotTimerId);
      autopilotTimerId = null;
    }
  }

  function scheduleAutopilot(): void {
    cancelAutopilotTimer();
    if (
      !autopilotEnabled ||
      busy ||
      birthRevealPending ||
      compendiumOpen ||
      pastRunsOpen ||
      detailNpcId !== null ||
      activeTab !== "story"
    ) {
      return;
    }
    const view = session.getView();
    if (view.isGameOver) {
      autopilotEnabled = false;
      return;
    }
    if (view.currentStorylet) {
      autopilotTimerId = window.setTimeout(() => {
        autopilotTimerId = null;
        void handleAutopilotStep();
      }, 1500);
    }
  }

  async function handleAutopilotStep(): Promise<void> {
    if (!autopilotEnabled || busy || birthRevealPending) return;
    const prevView = session.getView();
    if (!prevView.currentStorylet || prevView.isGameOver) return;
    focusScheduler.cancel();
    busy = true;
    errorMessage = null;
    retryHandler = null;
    openGiftNpcId = null;
    render(prevView);
    try {
      const nextView = await session.chooseAutopilot(autopilotPersonality);
      busy = false;
      audio.syncScene(nextView);
      trackThemeAndBadgeTransitions(nextView, true);
      if (nextView.isGameOver) {
        autopilotEnabled = false;
        focusScheduler.setSpeed("pause");
        detectNewDiscoveries(nextView);
      } else if (nextView.focusModes && nextView.currentStorylet === null) {
        if (focusScheduler.getSpeed() === "pause") {
          focusScheduler.setSpeed("2s");
        } else {
          focusScheduler.schedule(1200);
        }
      } else if (nextView.currentStorylet) {
        scheduleAutopilot();
      }
      render(nextView);
    } catch {
      busy = false;
      autopilotEnabled = false;
      focusScheduler.setSpeed("pause");
      errorMessage = ui("ui.network_error", "Network error.");
      render(session.getView());
    }
  }

  function ensureCohortComputed(view: SessionView): void {
    if (!view.isGameOver || cohortLoading || cohortComputedSeed === view.state.seed) return;
    cohortLoading = true;
    cohortComputedSeed = view.state.seed;
    void session
      .getCohortComparison({ sampleSize: 20, siblingCount: 4 })
      .then((res) => {
        if (session.getView().state.seed === view.state.seed) {
          cohortSummary = res;
        }
      })
      .catch(() => {
        cohortSummary = null;
      })
      .finally(() => {
        cohortLoading = false;
        render(session.getView());
      });
  }

  function clearUiTimers(): void {
    cancelAutopilotTimer();
    for (const id of [
      logsCopyTimerId,
      seedCopyTimerId,
      shareCaptionTimerId,
      transitionBannerTimerId,
    ]) {
      if (id !== null) window.clearTimeout(id);
    }
    logsCopyTimerId = null;
    seedCopyTimerId = null;
    shareCaptionTimerId = null;
    transitionBannerTimerId = null;
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      focusScheduler.cancel();
      cancelAutopilotTimer();
    } else {
      focusScheduler.schedule(0);
      scheduleAutopilot();
    }
  });
  window.addEventListener("pagehide", () => {
    focusScheduler.cancel();
    clearUiTimers();
  });

  function logStoryletEntered(view: SessionView, subtitle?: string): void {
    const storylet = view.currentStorylet;
    if (!storylet) return;
    const tags = [storylet.id, storylet.chunkId];
    if (view.activeNpc) tags.push(view.activeNpc.id);
    const sub =
      subtitle && view.activeNpc
        ? `${subtitle} · ${view.activeNpc.name}`
        : (subtitle ?? view.activeNpc?.name);
    eventLog.push({
      kind: "storylet",
      phase: view.phase,
      tick: view.tick,
      turn: view.turn,
      title: storylet.title,
      ...(sub ? { subtitle: sub } : {}),
      tags,
      deltas: [],
    });
  }

  function logEndingReached(view: SessionView): void {
    if (!view.ending) return;
    const tags = [view.ending.id, view.ending.category];
    const archetype = view.ending.archetype?.title;
    eventLog.push({
      kind: "ending",
      phase: view.phase,
      tick: view.tick,
      turn: view.turn,
      title: view.ending.title,
      ...(archetype ? { subtitle: archetype } : {}),
      detail: view.ending.epilogue,
      tags,
      deltas: [],
    });
  }

  function recordInitialSession(view: SessionView, isReset: boolean): void {
    const title = isReset
      ? logText(view.locale, "ui.logs.session_reset", "New run started", "เริ่มรอบใหม่")
      : view.hydrationStatus === "restored"
        ? logText(view.locale, "ui.logs.session_restored", "Run restored", "โหลดเซฟเดิม")
        : logText(view.locale, "ui.logs.session_started", "Run started", "เริ่มการเล่น");
    const subtitle = view.persona
      ? `${view.persona.displayName}${view.persona.subtitle ? ` · ${view.persona.subtitle}` : ""}`
      : undefined;
    const tags = [`seed:${view.state.seed}`, view.hydrationStatus, `lang:${view.locale}`];
    if (view.dailyDate) tags.push(`daily:${view.dailyDate}`);
    eventLog.push({
      kind: "session",
      phase: view.phase,
      tick: view.tick,
      turn: view.turn,
      title,
      ...(subtitle ? { subtitle } : {}),
      tags,
      deltas: [],
    });
    if (view.ending) logEndingReached(view);
    else if (view.currentStorylet) logStoryletEntered(view);
  }

  function recordChoiceEvent(prevView: SessionView, nextView: SessionView, actionId: string): void {
    const prevStorylet = prevView.currentStorylet;
    const matchedAction = prevStorylet?.actions.find((a) => a.id === actionId);
    const tags: string[] = [];
    if (prevStorylet) tags.push(prevStorylet.id);
    tags.push(actionId);
    if (matchedAction && matchedAction.timeCost > 0) tags.push(`+${matchedAction.timeCost}t`);
    eventLog.push({
      kind: "choice",
      phase: nextView.phase,
      tick: nextView.tick,
      turn: nextView.turn,
      title: matchedAction?.label ?? actionId,
      ...(prevStorylet ? { subtitle: prevStorylet.title } : {}),
      ...(nextView.lastOutcomeText ? { detail: nextView.lastOutcomeText } : {}),
      tags,
      deltas: extractTurnDeltaChips(nextView.turnDelta, nextView, prevView),
    });
    if (nextView.isGameOver && nextView.ending) logEndingReached(nextView);
    else if (nextView.currentStorylet) logStoryletEntered(nextView);
  }

  function recordFocusTickEvent(prevView: SessionView, res: TickFocusResponse): void {
    const nextView = res.view;
    if (!res.ok) {
      eventLog.push({
        kind: "system",
        phase: nextView.phase,
        tick: nextView.tick,
        turn: nextView.turn,
        title: logText(
          nextView.locale,
          "ui.logs.focus_skipped",
          "Focus tick skipped",
          "ข้ามรอบโฟกัส",
        ),
        ...(res.reason ? { detail: res.reason } : {}),
        tags: ["focus_tick"],
        deltas: [],
      });
      return;
    }
    const latestJournal = nextView.journal[nextView.journal.length - 1];
    const focusId = latestJournal?.focusId ?? nextView.activeFocusId ?? "focus";
    const tags = [focusId];
    if (latestJournal) tags.push(`tick:${latestJournal.focusTicks}`);
    if (res.interrupted) tags.push("interrupt");
    eventLog.push({
      kind: "focus",
      phase: nextView.phase,
      tick: nextView.tick,
      turn: nextView.turn,
      title: latestJournal?.focusLabel ?? focusId,
      ...(latestJournal?.text ? { detail: latestJournal.text } : {}),
      tags,
      deltas: extractTurnDeltaChips(nextView.turnDelta, nextView, prevView),
    });
    if (nextView.isGameOver && nextView.ending) logEndingReached(nextView);
    else if (res.interrupted && nextView.currentStorylet) {
      logStoryletEntered(
        nextView,
        logText(nextView.locale, "ui.logs.focus_interrupt", "Focus interrupt", "เหตุการณ์แทรก"),
      );
    }
  }

  function recordOffStoryletEvent(
    prevView: SessionView,
    cmd: OffStoryletCommand,
    res: DispatchOffStoryletResponse,
  ): void {
    const nextView = res.view;
    const findItemLabel = (itemId: string) =>
      prevView.inventoryItems.find((i) => i.id === itemId)?.label ??
      prevView.shopItems.find((i) => i.id === itemId)?.label ??
      nextView.inventoryItems.find((i) => i.id === itemId)?.label ??
      itemId;
    const findNpcName = (npcId: string) =>
      prevView.cast?.find((n) => n.id === npcId)?.name ??
      nextView.cast?.find((n) => n.id === npcId)?.name ??
      npcId;

    let title: string;
    const tags: string[] = [cmd.kind];
    if (cmd.kind === "buy_item") {
      title = `${logText(nextView.locale, "ui.logs.bought", "Bought", "ซื้อ")} ${findItemLabel(cmd.itemId)}`;
      tags.push(cmd.itemId);
    } else if (cmd.kind === "use_item") {
      title = `${logText(nextView.locale, "ui.logs.used", "Used", "ใช้")} ${findItemLabel(cmd.itemId)}`;
      tags.push(cmd.itemId);
    } else if (cmd.kind === "gift_item") {
      title = `${logText(nextView.locale, "ui.logs.gifted", "Gifted", "มอบ")} ${findItemLabel(cmd.itemId)} → ${findNpcName(cmd.npcId)}`;
      tags.push(cmd.itemId, cmd.npcId);
    } else {
      const npc = prevView.cast?.find((n) => n.id === cmd.npcId);
      const actLabel = npc?.actions.find((a) => a.id === cmd.actionId)?.label ?? cmd.actionId;
      title = `${actLabel} · ${findNpcName(cmd.npcId)}`;
      tags.push(cmd.actionId, cmd.npcId);
    }

    const subtitle = !res.ok
      ? `${logText(nextView.locale, "ui.logs.rejected", "Rejected", "ไม่สำเร็จ")}${res.reason ? `: ${res.reason}` : ""}`
      : undefined;

    eventLog.push({
      kind: "action",
      phase: nextView.phase,
      tick: nextView.tick,
      turn: nextView.turn,
      title,
      ...(subtitle ? { subtitle } : {}),
      ...(nextView.lastOutcomeText ? { detail: nextView.lastOutcomeText } : {}),
      tags,
      deltas: res.ok ? extractTurnDeltaChips(nextView.turnDelta, nextView, prevView) : [],
    });

    if (res.ok && nextView.isGameOver && nextView.ending) logEndingReached(nextView);
  }

  function snapshotCompendiumKnown(view: SessionView): void {
    for (const e of view.compendium.endings.entries) {
      if (e.unlocked && e.displayId) knownEndingIds.add(e.displayId);
    }
    for (const a of view.compendium.archetypes.entries) {
      if (a.unlocked && a.displayId) knownArchetypeIds.add(a.displayId);
    }
    for (const m of view.compendium.milestones.entries) {
      if (m.unlocked && m.displayId) knownMilestoneIds.add(m.displayId);
    }
  }

  function detectNewDiscoveries(view: SessionView): void {
    for (const e of view.compendium.endings.entries) {
      if (e.unlocked && e.displayId && !knownEndingIds.has(e.displayId)) {
        newlyDiscoveredEndings.add(e.displayId);
        knownEndingIds.add(e.displayId);
      }
    }
    for (const a of view.compendium.archetypes.entries) {
      if (a.unlocked && a.displayId && !knownArchetypeIds.has(a.displayId)) {
        newlyDiscoveredArchetypes.add(a.displayId);
        knownArchetypeIds.add(a.displayId);
      }
    }
    for (const m of view.compendium.milestones.entries) {
      if (m.unlocked && m.displayId && !knownMilestoneIds.has(m.displayId)) {
        newlyDiscoveredMilestones.add(m.displayId);
        knownMilestoneIds.add(m.displayId);
      }
    }
  }

  function triggerTransitionBanner(label: string): void {
    transitionBannerText = label;
    if (transitionBannerTimerId !== null) window.clearTimeout(transitionBannerTimerId);
    transitionBannerTimerId = window.setTimeout(() => {
      transitionBannerTimerId = null;
      transitionBannerText = null;
      lastMediaStageKey = null;
      if (activeTab === "story" && !compendiumOpen) render(session.getView());
    }, 2600);
  }

  function trackThemeAndBadgeTransitions(view: SessionView, announce: boolean): void {
    const nextMap = new Map<string, string>();
    let announcedBadge: string | null = null;
    for (const stat of view.stats) {
      if (stat.displayMode === "badge") {
        nextMap.set(stat.id, stat.label);
        const prev = lastBadgeStatLabels.get(stat.id);
        if (announce && prev !== undefined && prev !== stat.label) {
          announcedBadge = stat.label;
        }
      }
    }
    lastBadgeStatLabels = nextMap;

    if (announcedBadge) {
      triggerTransitionBanner(announcedBadge);
    }
  }

  function applyThemeTokens(): void {
    const t = PREVIEW_THEME;
    root.dataset.themeMode = t.isDark ? "dark" : "light";
    root.style.setProperty("--surface", t.surface);
    root.style.setProperty("--paper", t.surface);
    root.style.setProperty("--paper-elevated", t.surfaceElevated);
    root.style.setProperty("--paper-sunk", t.surfaceSunk);
    root.style.setProperty("--ink", t.ink);
    root.style.setProperty("--ink-muted", t.inkMuted);
    root.style.setProperty("--ink-subtle", t.inkMuted);
    root.style.setProperty("--rule", t.rule);
    root.style.setProperty("--rule-strong", t.rule);
    root.style.setProperty("--accent", t.accent);
    root.style.setProperty("--accent-ink", t.accent);
    root.style.setProperty("--teal", t.secondary);
    root.style.setProperty("--teal-ink", t.secondary);
    root.style.setProperty("--bg", t.cardSurface);
    root.style.setProperty("--stats-box-fill", t.statsBoxFill);
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta && themeMeta.content !== t.surface) {
      themeMeta.content = t.surface;
    }
  }

  function renderBottomNav(view: SessionView): HTMLElement {
    const hasCast = view.cast !== undefined;
    const nav = createEl("nav", hasCast ? "bottom-nav four-tabs" : "bottom-nav three-tabs");

    const addTab = (
      id: "story" | "cast" | "logs" | "character",
      icon: string[],
      label: string,
      isActive: boolean,
    ) => {
      const tab = createEl("button", isActive ? "nav-tab active" : "nav-tab");
      tab.type = "button";
      tab.dataset.tab = id;
      tab.appendChild(createIconSvg(icon, "nav-icon"));
      tab.appendChild(createEl("span", undefined, label));
      tab.addEventListener("click", () => {
        if (id !== "story") focusScheduler.cancel();
        activeTab = id;
        compendiumOpen = false;
        if (id === "story") focusScheduler.schedule(0);
        render(session.getView());
      });
      nav.appendChild(tab);
    };

    addTab("story", ICON_BOOK, ui("ui.nav_story"), activeTab === "story" && !compendiumOpen);
    if (hasCast) {
      addTab("cast", ICON_CAST, ui("ui.nav_cast", "Cast"), activeTab === "cast" && !compendiumOpen);
    }
    addTab(
      "logs",
      ICON_LOGS,
      logText(view.locale, "ui.nav_logs", "Logs", "บันทึก"),
      activeTab === "logs" && !compendiumOpen,
    );
    addTab(
      "character",
      ICON_USER,
      ui("ui.nav_character"),
      activeTab === "character" || compendiumOpen,
    );
    return nav;
  }

  const openNpcDetail = (npcId: string): void => {
    focusScheduler.cancel();
    detailNpcId = npcId;
    render(session.getView());
  };

  function reportNetworkError(tags: string[], retry?: () => Promise<void>): void {
    busy = false;
    focusScheduler.setSpeed("pause");
    errorMessage = ui("ui.network_error", "Network error.");
    retryHandler = retry ?? null;
    const cur = session.getView();
    eventLog.push({
      kind: "system",
      phase: cur.phase,
      tick: cur.tick,
      turn: cur.turn,
      title: errorMessage,
      tags,
      deltas: [],
    });
    render(cur);
  }

  function openLiveStoryReel(): void {
    const view = session.getView();
    if (view.slides.length === 0) return;
    storyReel = {
      slides: view.slides,
      isPastReplay: false,
      ...(view.ending?.archetype?.title ? { archetypeTitle: view.ending.archetype.title } : {}),
    };
    render(view);
  }

  function openPastRunReel(run: ArchivedRunView): void {
    if (run.slides.length === 0) return;
    focusScheduler.cancel();
    storyReel = {
      slides: run.slides,
      isPastReplay: true,
      ...(run.ending.archetype?.title ? { archetypeTitle: run.ending.archetype.title } : {}),
    };
    render(session.getView());
  }

  function preparePastRunCard(run: ArchivedRunView): void {
    const payload = buildArchivedRunCardPayload(run);
    // clear() before prepare() so the cache-key early-return (share-controller.ts)
    // can never leave the detail preview empty or serve a colliding same-key run's card.
    pastRunCardShare.clear();
    void pastRunCardShare.prepare(
      payload,
      toCardLayers(rigDeps, run.characterLayers),
      () => render(session.getView()),
      () => {
        errorMessage = ui("ui.card_error", "Failed to render result card.");
        render(session.getView());
      },
    );
  }

  function handleSelectPastRun(index: number): void {
    const entry = session.getView().compendium.memorialLog[index];
    if (!entry) return;
    // Stale-response guard: capture the token before the await; a projection
    // resolving after a newer select/Back/Close/Reset is discarded, so replay/
    // reset can never show stale slides (AC1).
    const token = ++pastRunProjectionToken;
    selectedPastRun = { entry, run: null };
    render(session.getView());
    void session
      .projectPastRun(entry)
      .then((run) => {
        if (token !== pastRunProjectionToken) return;
        selectedPastRun = { entry, run };
        preparePastRunCard(run);
        render(session.getView());
        if (run.slides.length > 0) openPastRunReel(run);
      })
      .catch(() => {
        if (token !== pastRunProjectionToken) return;
        // Keep the list view usable; never set a broken detail.
        selectedPastRun = null;
        errorMessage = ui("ui.network_error", "Network error.");
        render(session.getView());
      });
  }

  function handleOpenPastRuns(): void {
    focusScheduler.cancel();
    pastRunsOpen = true;
    selectedPastRun = null;
    render(session.getView());
  }

  function handleClosePastRuns(): void {
    pastRunProjectionToken += 1;
    pastRunsOpen = false;
    selectedPastRun = null;
    render(session.getView());
  }

  function handlePastRunBack(): void {
    pastRunProjectionToken += 1;
    selectedPastRun = null;
    render(session.getView());
  }

  /**
   * Story Reel lifecycle: exactly one overlay instance per open. `render()` only
   * ensures existence/absence — an open reel is never recreated (its slide
   * index/progress survive a concurrent render, e.g. a late card `onReady`
   * re-render); `destroy()` runs only on close. The overlay is mounted on
   * `document.body`, outside every `#app` slot.
   */
  function syncStoryReel(): void {
    if (storyReel !== null) {
      if (reelOverlay === null) {
        reelOverlay = createStoryReelOverlay({
          slides: storyReel.slides,
          isPastReplay: storyReel.isPastReplay,
          ...(storyReel.archetypeTitle !== undefined
            ? { archetypeTitle: storyReel.archetypeTitle }
            : {}),
          ui,
          onClose: () => {
            storyReel = null;
            render(session.getView());
          },
        });
      }
    } else if (reelOverlay !== null) {
      reelOverlay.destroy();
      reelOverlay = null;
    }
  }

  function buildStoryCtx(): StoryRenderContext {
    return {
      manifest,
      ui,
      logText,
      rigDeps,
      audio,
      cardShare,
      busy,
      todayIso: getDailyDateString(),
      activeStatTipId,
      errorMessage,
      retryHandler,
      desiredSpeed: focusScheduler.getSpeed(),
      isFocusTicking: focusScheduler.isTicking(),
      transitionBannerText,
      seedLinkCopied,
      shareCaptionCopied,
      newlyDiscoveredEndings,
      newlyDiscoveredArchetypes,
      newlyDiscoveredMilestones,
      onToggleAudio: () => {
        audio.toggleMute();
        render(session.getView());
      },
      onSwitchLocale: (loc) => void handleSwitchLocale(loc),
      onToggleStatTip: (statId) => {
        activeStatTipId = activeStatTipId === statId ? null : statId;
        render(session.getView());
      },
      onOpenCharacter: () => {
        focusScheduler.cancel();
        activeTab = "character";
        compendiumOpen = false;
        render(session.getView());
      },
      onOpenNpcDetail: openNpcDetail,
      onSelectFocusMode: (modeId, label) => {
        const prevFocusId = session.getView().activeFocusId;
        const nextView = session.setActiveFocus(modeId);
        if (prevFocusId !== modeId) {
          eventLog.push({
            kind: "focus",
            phase: nextView.phase,
            tick: nextView.tick,
            turn: nextView.turn,
            title: `${logText(nextView.locale, "ui.logs.focus_switched", "Focus", "โฟกัส")} → ${label}`,
            tags: ["focus_mode", modeId],
            deltas: [],
          });
        }
        audio.syncScene(nextView);
        render(nextView);
      },
      onStepFocus: () => {
        focusScheduler.cancel();
        void handleFocusTick();
      },
      onSelectFocusSpeed: (speed) => {
        focusScheduler.setSpeed(speed);
        render(session.getView());
      },
      onChoice: (actionId) => void handleChoice(actionId),
      onOpenCompendium: () => {
        focusScheduler.cancel();
        compendiumOpen = true;
        render(session.getView());
      },
      onPlayStoryReel: openLiveStoryReel,
      onCopySeedLink: () => {
        seedLinkCopied = true;
        if (seedCopyTimerId !== null) window.clearTimeout(seedCopyTimerId);
        seedCopyTimerId = window.setTimeout(() => {
          seedCopyTimerId = null;
          seedLinkCopied = false;
          render(session.getView());
        }, 1800);
        render(session.getView());
      },
      onCopyShareCaption: () => {
        shareCaptionCopied = true;
        if (shareCaptionTimerId !== null) window.clearTimeout(shareCaptionTimerId);
        shareCaptionTimerId = window.setTimeout(() => {
          shareCaptionTimerId = null;
          shareCaptionCopied = false;
          render(session.getView());
        }, 1800);
        render(session.getView());
      },
      onPlayAgain: () => void handleReset(),
      onStartDaily: () => void handleStartDaily(),
      onPrepareCard: (view) => {
        ensureCohortComputed(view);
        const payload = buildPreviewCardPayload(view);
        if (!payload) return;
        const source = toCardLayers(rigDeps, view.characterLayers);
        void cardShare.prepare(
          payload,
          source,
          () => render(session.getView()),
          () => {
            errorMessage = ui("ui.card_error", "Failed to render result card.");
            render(session.getView());
          },
        );
      },
      birthRevealPending,
      onBirthBegin: () => {
        birthRevealPending = false;
        focusScheduler.schedule(0);
        scheduleAutopilot();
        render(session.getView());
      },
      onBirthReroll: () => {
        void handleReset(randomSeed(), undefined, true);
      },
      autopilotEnabled,
      autopilotPersonality,
      onToggleAutopilot: () => {
        autopilotEnabled = !autopilotEnabled;
        if (autopilotEnabled) {
          const cur = session.getView();
          if (cur.focusModes && focusScheduler.getSpeed() === "pause") {
            focusScheduler.setSpeed("2s");
          }
          scheduleAutopilot();
        } else {
          cancelAutopilotTimer();
        }
        render(session.getView());
      },
      onChangeAutopilotPersonality: (p) => {
        autopilotPersonality = p;
        render(session.getView());
      },
      cohortSummary,
      cohortLoading,
      onPlaySeed: (seed) => {
        void handleReset(seed);
      },
    };
  }

  function buildCastCtx(): CastShopContext {
    return {
      ui,
      logText,
      rigDeps,
      busy,
      todayIso: getDailyDateString(),
      openGiftNpcId,
      detailNpcId,
      activeTab,
      onToggleGiftDrawer: (npcId) => {
        openGiftNpcId = openGiftNpcId === npcId ? null : npcId;
        render(session.getView());
      },
      onOpenNpcDetail: openNpcDetail,
      onCloseNpcDetail: () => {
        detailNpcId = null;
        focusScheduler.schedule(0);
        render(session.getView());
      },
      onGoCastTab: () => {
        focusScheduler.cancel();
        detailNpcId = null;
        activeTab = "cast";
        render(session.getView());
      },
      onOffStorylet: (cmd) => void handleOffStorylet(cmd),
      onOpenCompendium: () => {
        focusScheduler.cancel();
        compendiumOpen = true;
        render(session.getView());
      },
      onReset: () => void handleReset(),
      onStartDaily: () => void handleStartDaily(),
      onReturnToStory: () => {
        activeTab = "story";
        compendiumOpen = false;
        focusScheduler.schedule(0);
        render(session.getView());
      },
    };
  }

  function render(view: SessionView): void {
    if (activeTab === "cast" && view.cast === undefined) activeTab = "story";
    document.documentElement.lang = view.locale;
    document.title = view.worldTitle;
    root.dataset.audioMuted = String(audio.isMuted());
    root.dataset.seed = String(view.state.seed);
    if (view.dailyDate) root.dataset.dailyDate = view.dailyDate;
    else delete root.dataset.dailyDate;
    if (view.hasAudioAssets) root.dataset.audioBgm = audio.getActiveBgmUrl() ?? "";
    else delete root.dataset.audioBgm;
    applyThemeTokens();

    const storyCtx = buildStoryCtx();
    const castCtx = buildCastCtx();

    topLedgerSlot.replaceChildren(renderTopLedger(view, storyCtx));

    if (pastRunsOpen) {
      viewportSlot.replaceChildren(
        selectedPastRun
          ? renderPastRunDetailView({
              ui,
              seedPrefix: ui("ui.card.seedPrefix", "#"),
              errorMessage,
              pendingEntry: selectedPastRun.run === null ? selectedPastRun.entry : null,
              run: selectedPastRun.run,
              cardUrl: pastRunCardShare.getUrl(),
              cardReady: pastRunCardShare.getFile() !== null,
              onShareCard: () => pastRunCardShare.share(),
              onPlayReel: () => {
                const run = selectedPastRun?.run;
                if (run) openPastRunReel(run);
              },
              onBack: handlePastRunBack,
            })
          : renderPastRunsView({
              ui,
              locale: view.locale,
              seedPrefix: ui("ui.card.seedPrefix", "#"),
              maxPhase: view.maxPhase,
              errorMessage,
              rows: buildPastRunRows(view.compendium.memorialLog, session.getArchivedRuns()),
              onSelectRun: handleSelectPastRun,
              onClose: handleClosePastRuns,
            }),
      );
    } else if (compendiumOpen) {
      viewportSlot.replaceChildren(
        renderCompendiumView(view, {
          ui,
          newEndings: newlyDiscoveredEndings,
          newArchetypes: newlyDiscoveredArchetypes,
          newMilestones: newlyDiscoveredMilestones,
          onClose: () => {
            compendiumOpen = false;
            focusScheduler.schedule(0);
            render(session.getView());
          },
          onOpenPastRuns: handleOpenPastRuns,
        }),
      );
    } else if (activeTab === "cast" && view.cast !== undefined) {
      viewportSlot.replaceChildren(renderCastView(view, castCtx));
    } else if (activeTab === "logs") {
      viewportSlot.replaceChildren(
        renderLogsView(view, {
          logText,
          eventLog,
          logFilter,
          logsStateOpen,
          logsCopied,
          onFilterChange: (next) => {
            logFilter = next;
            render(session.getView());
          },
          onToggleStateOpen: (open) => {
            logsStateOpen = open;
          },
          onCopyLogs: () => {
            logsCopied = true;
            if (logsCopyTimerId !== null) window.clearTimeout(logsCopyTimerId);
            logsCopyTimerId = window.setTimeout(() => {
              logsCopyTimerId = null;
              logsCopied = false;
              if (activeTab === "logs") render(session.getView());
            }, 1500);
            render(session.getView());
          },
          onClearLogs: () => {
            eventLog.clear();
            if (logsCopyTimerId !== null) {
              window.clearTimeout(logsCopyTimerId);
              logsCopyTimerId = null;
            }
            logsCopied = false;
            render(session.getView());
          },
        }),
      );
    } else if (activeTab === "character") {
      viewportSlot.replaceChildren(renderCharacterView(view, castCtx));
    } else {
      if (viewportSlot.firstElementChild !== storyZoneEl) {
        viewportSlot.replaceChildren(storyZoneEl);
      }
      const nextMediaKey = computeMediaStageKey(view, storyCtx);
      if (nextMediaKey !== lastMediaStageKey || storyMediaZoneEl.childElementCount === 0) {
        lastMediaStageKey = nextMediaKey;
        storyMediaZoneEl.replaceChildren(renderStoryMediaStage(view, storyCtx));
      }
      storySheetZoneEl.replaceChildren(renderStorySheet(view, storyCtx));
    }

    const nextScreenKey = pastRunsOpen
      ? "past-runs"
      : compendiumOpen
        ? "compendium"
        : activeTab !== "story"
          ? `tab:${activeTab}`
          : `story:${view.ending?.id ?? view.currentStorylet?.id ?? "focus"}`;
    if (lastRenderedScreenKey !== null && nextScreenKey !== lastRenderedScreenKey) {
      viewportSlot.scrollTop = 0;
    }
    lastRenderedScreenKey = nextScreenKey;

    bottomNavSlot.replaceChildren(renderBottomNav(view));

    const detailModal = renderNpcDetailModal(view, castCtx);
    if (detailModal) modalSlot.replaceChildren(detailModal);
    else modalSlot.replaceChildren();

    syncStoryReel();
  }

  async function handleFocusTick(): Promise<void> {
    if (busy) return;
    focusScheduler.cancel();
    const prevView = session.getView();
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(prevView);
    try {
      const res = await session.tickFocus();
      busy = false;
      recordFocusTickEvent(prevView, res);
      if (res.ok) {
        if (!res.interrupted && res.sfxUrl) audio.playSfx(res.sfxUrl);
        audio.syncScene(res.view);
        trackThemeAndBadgeTransitions(res.view, true);
        if (res.view.isGameOver) {
          autopilotEnabled = false;
          focusScheduler.setSpeed("pause");
          detectNewDiscoveries(res.view);
        } else if (res.interrupted && autopilotEnabled) {
          scheduleAutopilot();
        } else if (!res.interrupted && focusScheduler.getSpeed() !== "pause") {
          focusScheduler.schedule(0);
        }
        render(res.view);
      } else {
        focusScheduler.setSpeed("pause");
        render(res.view);
      }
    } catch {
      reportNetworkError(["error", "focus_tick"], () => handleFocusTick());
    }
  }

  async function handleChoice(actionId: string): Promise<void> {
    if (busy) return;
    cancelAutopilotTimer();
    focusScheduler.cancel();
    const prevView = session.getView();
    const matchedAction = prevView.currentStorylet?.actions.find((a) => a.id === actionId);
    audio.playSfx(matchedAction?.sfxUrl);
    busy = true;
    errorMessage = null;
    retryHandler = null;
    openGiftNpcId = null;
    render(prevView);
    try {
      const nextView = await session.choose({ kind: "button", actionId });
      busy = false;
      recordChoiceEvent(prevView, nextView, actionId);
      audio.syncScene(nextView);
      trackThemeAndBadgeTransitions(nextView, true);
      if (nextView.isGameOver) {
        focusScheduler.setSpeed("pause");
        detectNewDiscoveries(nextView);
      } else if (
        nextView.focusModes &&
        nextView.currentStorylet === null &&
        focusScheduler.getSpeed() !== "pause"
      ) {
        focusScheduler.schedule(CHOOSE_RESUME_GRACE_MS);
      }
      render(nextView);
    } catch {
      reportNetworkError(["error", "choice", actionId], () => handleChoice(actionId));
    }
  }

  async function handleOffStorylet(cmd: OffStoryletCommand): Promise<void> {
    if (busy) return;
    focusScheduler.cancel();
    const prevView = session.getView();
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(prevView);
    try {
      const res = await session.dispatchOffStorylet(cmd);
      recordOffStoryletEvent(prevView, cmd, res);
      if (res.ok) {
        trackThemeAndBadgeTransitions(res.view, true);
        if (cmd.kind === "gift_item") openGiftNpcId = null;
        if (res.view.isGameOver) {
          focusScheduler.setSpeed("pause");
          activeTab = "story";
          compendiumOpen = false;
          detectNewDiscoveries(res.view);
          audio.syncScene(res.view);
        }
      }
      busy = false;
      render(res.view);
    } catch {
      reportNetworkError(["error", cmd.kind]);
    }
  }

  async function handleSwitchLocale(lang: string): Promise<void> {
    if (busy) return;
    const prevLocale = session.getView().locale;
    busy = true;
    errorMessage = null;
    retryHandler = null;
    // Close the reel overlay on locale switch: the re-rendered chrome
    // re-localizes via `ui()` with no stale labels mid-overlay.
    storyReel = null;
    render(session.getView());
    try {
      const nextView = await session.switchLocale(lang);
      busy = false;
      if (prevLocale !== nextView.locale) {
        cardShare.clear();
        eventLog.push({
          kind: "system",
          phase: nextView.phase,
          tick: nextView.tick,
          turn: nextView.turn,
          title: `${logText(nextView.locale, "ui.logs.locale_switched", "Locale", "ภาษา")} → ${nextView.locale.toUpperCase()}`,
          tags: ["locale", nextView.locale],
          deltas: [],
        });
      }
      render(nextView);
    } catch {
      busy = false;
      errorMessage = `Locale "${lang}"`;
      render(session.getView());
    }
  }

  async function handleReset(
    seedOverride?: number,
    dailyDate?: string,
    showBirthReveal?: boolean,
  ): Promise<void> {
    if (busy) return;
    autopilotEnabled = false;
    focusScheduler.cancel();
    clearUiTimers();
    cohortSummary = null;
    cohortLoading = false;
    cohortComputedSeed = null;
    busy = true;
    errorMessage = null;
    retryHandler = null;
    activeTab = "story";
    compendiumOpen = false;
    pastRunsOpen = false;
    selectedPastRun = null;
    pastRunProjectionToken += 1;
    storyReel = null;
    activeStatTipId = null;
    openGiftNpcId = null;
    detailNpcId = null;
    lastMediaStageKey = null;
    seedLinkCopied = false;
    shareCaptionCopied = false;
    transitionBannerText = null;
    newlyDiscoveredEndings.clear();
    newlyDiscoveredArchetypes.clear();
    newlyDiscoveredMilestones.clear();
    cardShare.clear();
    pastRunCardShare.clear();
    audio.reset();
    try {
      storage.removeItem(saveKey);
      const nextView = await session.reset(seedOverride ?? randomSeed(), { dailyDate });
      busy = false;
      birthRevealPending = Boolean(showBirthReveal);
      eventLog.clear();
      logsCopied = false;
      snapshotCompendiumKnown(nextView);
      trackThemeAndBadgeTransitions(nextView, false);
      recordInitialSession(nextView, true);
      audio.syncScene(nextView);
      focusScheduler.setSpeed("7s");
      render(nextView);
    } catch {
      busy = false;
      errorMessage = ui("ui.retry_btn");
      render(session.getView());
    }
  }

  async function handleStartDaily(): Promise<void> {
    const today = getDailyDateString();
    await handleReset(deriveDailySeed(manifest.slug, today), today);
  }

  const initialView = session.getView();
  birthRevealPending = false;
  snapshotCompendiumKnown(initialView);
  trackThemeAndBadgeTransitions(initialView, false);
  recordInitialSession(initialView, false);
  audio.syncScene(initialView);
  focusScheduler.schedule(0);
  render(initialView);
}

void boot();
