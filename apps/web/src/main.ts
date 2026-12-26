import {
  ChunkLoader,
  type CompendiumEntryView,
  type CompendiumSectionView,
  DeterministicButtonRouter,
  type DispatchOffStoryletResponse,
  GameSession,
  type SessionView,
  type TickFocusResponse,
  createFetchFetcher,
  deserializeState,
  evaluateEnding,
  getSaveKey,
} from "@zerostory/engine";
import type {
  AnyCharacterAssetManifest,
  NpcCategory,
  OffStoryletCommand,
  ResolvedCharacterLayer,
} from "@zerostory/schema";
import { createAudioPlayer } from "./audio-player.ts";
import { type CharacterCardLayer, renderResultCardPng, shareResultCard } from "./card-renderer.ts";
import {
  GameEventLog,
  type GameLogFilter,
  type GameLogKind,
  extractTurnDeltaChips,
  formatLogsPlainText,
} from "./event-log.ts";

class SafeStorage {
  private readonly memory = new Map<string, string>();
  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return this.memory.get(key) ?? null;
    }
  }
  setItem(key: string, value: string): void {
    this.memory.set(key, value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore restricted webview storage errors
    }
  }
  removeItem(key: string): void {
    this.memory.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  }
}

const storage = new SafeStorage();

type FocusSpeed = "pause" | "7s" | "4s" | "2s";
const SPEED_DELAY_MS: Record<Exclude<FocusSpeed, "pause">, number> = {
  "7s": 7000,
  "4s": 4000,
  "2s": 2000,
};
const CHOOSE_RESUME_GRACE_MS = 2000;

function getPackBaseUrl(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="zerostory-pack-base"]');
  return (meta?.content?.trim() || ".").replace(/\/+$/, "") || ".";
}

function getParam(name: string): string | undefined {
  return new URLSearchParams(window.location.search).get(name) ?? undefined;
}

function getExplicitSeedParam(): number | undefined {
  const raw = getParam("seed");
  if (raw !== undefined) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function stripSeedQueryParam(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("seed")) return;
    url.searchParams.delete("seed");
    const qs = url.searchParams.toString();
    const nextUrl = `${url.pathname}${qs ? `?${qs}` : ""}${url.hash}`;
    window.history.replaceState(null, "", nextUrl);
  } catch {
    // Ignore restricted history API errors
  }
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function createIconSvg(paths: string[], className: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

const ICON_BOOK = [
  "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z",
  "M4 5.5v16",
  "M8 7h8",
  "M8 11h6",
];
const ICON_USER = ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M5 20a7 7 0 0 1 14 0"];
const ICON_CAST = [
  "M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M8 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  "M2.5 20a5.5 5.5 0 0 1 11 0",
  "M15 19.5a4.5 4.5 0 0 1 6.5-4",
];
const ICON_LOGS = ["M8 6h12", "M8 12h12", "M8 18h12", "M4 6h.01", "M4 12h.01", "M4 18h.01"];
const ICON_CHEVRON = ["M9 6l6 6-6 6"];
const ICON_AUDIO_ON = [
  "M11 5L6 9H2v6h4l5 4V5z",
  "M15.54 8.46a5 5 0 0 1 0 7.07",
  "M19.07 4.93a10 10 0 0 1 0 14.14",
];
const ICON_AUDIO_OFF = ["M11 5L6 9H2v6h4l5 4V5z", "M23 9l-6 6", "M17 9l6 6"];

const CATEGORY_ICONS: Record<NpcCategory, string[]> = {
  family: ["M3 10.5L12 3l9 7.5", "M5 9.5V20h14V9.5", "M9.5 20v-6h5v6"],
  friend: ["M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M3 19a6 6 0 0 1 12 0", "M16 7h5", "M18.5 4.5v5"],
  partner: ["M12 20s-7-4.5-9-8.5A5 5 0 0 1 12 7a5 5 0 0 1 9 4.5C19 15.5 12 20 12 20z"],
  pet: [
    "M8.5 14.5c1.2-1.5 5.8-1.5 7 0 1 1.3.5 3.5-1.5 3.5h-4c-2 0-2.5-2.2-1.5-3.5z",
    "M7 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    "M12 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    "M17 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  ],
};

function promptSeedOverwrite(
  root: HTMLElement,
  loader: ChunkLoader,
  existingSeed: number,
  incomingSeed: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    const title = loader.tryTranslate("ui.seed.promptTitle") ?? "Start shared seed?";
    const bodyTemplate =
      loader.tryTranslate("ui.seed.promptBody") ??
      `You have an active run (#${existingSeed}). Start new run with seed #${incomingSeed}?`;
    const bodyText = bodyTemplate
      .replace(/\{\{\s*existingSeed\s*\}\}/g, String(existingSeed))
      .replace(/\{\{\s*seed\s*\}\}/g, String(incomingSeed));
    const confirmLabel = loader.tryTranslate("ui.seed.confirm") ?? "Start new run";
    const cancelLabel = loader.tryTranslate("ui.seed.cancel") ?? "Keep current run";

    const backdrop = createEl("div", "npc-detail-backdrop seed-modal-backdrop");
    backdrop.dataset.seedModal = "true";
    const modal = createEl("div", "npc-detail-modal seed-modal");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", title);
    modal.appendChild(createEl("h2", "npc-detail-name", title));
    modal.appendChild(createEl("p", "story-body", bodyText));

    const actions = createEl("div", "actions-list");
    const confirmBtn = createEl("button", "action-btn primary", confirmLabel);
    confirmBtn.type = "button";
    confirmBtn.dataset.action = "seed-confirm";
    confirmBtn.addEventListener("click", () => {
      backdrop.remove();
      resolve(true);
    });
    const cancelBtn = createEl("button", "action-btn secondary", cancelLabel);
    cancelBtn.type = "button";
    cancelBtn.dataset.action = "seed-cancel";
    cancelBtn.addEventListener("click", () => {
      backdrop.remove();
      resolve(false);
    });
    actions.appendChild(confirmBtn);
    actions.appendChild(cancelBtn);
    modal.appendChild(actions);
    backdrop.appendChild(modal);
    root.replaceChildren(backdrop);
  });
}

async function boot(): Promise<void> {
  const rootEl = document.getElementById("app");
  if (!rootEl) return;
  const root: HTMLElement = rootEl;
  root.replaceChildren(createEl("div", "loading-text", "Loading..."));

  const packBase = getPackBaseUrl();
  const preferredLocale = getParam("lang");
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

  let effectiveSeed = explicitSeed ?? Date.now() & 0x7fffffff;
  let savedToInit: string | null = savedRaw;

  if (explicitSeed !== undefined) {
    if (savedRaw !== null) {
      const inspected = deserializeState(savedRaw, globalChunk, manifest, explicitSeed);
      const isActiveMidRun =
        inspected.hydrationStatus === "restored" &&
        evaluateEnding(inspected.state, globalChunk) === null &&
        inspected.state.phase <= globalChunk.maxPhase;
      if (isActiveMidRun && inspected.state.seed !== explicitSeed) {
        const confirmed = await promptSeedOverwrite(
          root,
          loader,
          inspected.state.seed,
          explicitSeed,
        );
        stripSeedQueryParam();
        if (confirmed) {
          savedToInit = null;
          effectiveSeed = explicitSeed;
        } else {
          savedToInit = savedRaw;
          effectiveSeed = inspected.state.seed;
        }
      } else if (
        inspected.hydrationStatus === "restored" &&
        inspected.state.seed === explicitSeed
      ) {
        stripSeedQueryParam();
        savedToInit = savedRaw;
        effectiveSeed = explicitSeed;
      } else {
        stripSeedQueryParam();
        savedToInit = null;
        effectiveSeed = explicitSeed;
      }
    } else {
      stripSeedQueryParam();
      savedToInit = null;
      effectiveSeed = explicitSeed;
    }
  }

  const session = new GameSession({
    loader,
    router: new DeterministicButtonRouter(),
    seed: effectiveSeed,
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
  let activeStatTipId: string | null = null;
  let openGiftNpcId: string | null = null;
  let detailNpcId: string | null = null;
  let errorMessage: string | null = null;
  let retryHandler: (() => Promise<void>) | null = null;
  let renderedCardFile: File | null = null;
  let renderedCardUrl: string | null = null;
  let renderedCardKey: string | null = null;
  let inFlightCardKey: string | null = null;
  let cardRenderEpoch = 0;
  let characterFailed = false;

  // Live gameplay & engine event log state
  const eventLog = new GameEventLog();
  let logFilter: GameLogFilter = "all";
  let logsStateOpen = false;
  let logsCopied = false;
  let logsCopyTimerId: number | null = null;
  let seedLinkCopied = false;
  let seedCopyTimerId: number | null = null;

  // World-agnostic discovery & era-transition cues
  const knownEndingIds = new Set<string>();
  const knownArchetypeIds = new Set<string>();
  const newlyDiscoveredEndings = new Set<string>();
  const newlyDiscoveredArchetypes = new Set<string>();
  let lastBadgeStatLabels = new Map<string, string>();
  let transitionBannerText: string | null = null;
  let transitionBannerTimerId: number | null = null;

  // Focus Auto-Tick scheduler state
  let desiredSpeed: FocusSpeed = "pause";
  let timerEpoch = 0;
  let activeTimerId: number | null = null;

  // Stable 2-zone Story DOM containers (Media Stage URL-diffed + clean sheet re-render)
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

  const ui = (key: string, fallback?: string) => {
    const val = session.translateUi(key);
    return val === key && fallback !== undefined ? fallback : val;
  };
  const logText = (locale: string, key: string, en: string, th: string) =>
    ui(key, locale === "th" ? th : en);
  const audio = createAudioPlayer(storage);
  const randomSeed = () => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) & 0x7fffffff || 1;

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
    const archetype = view.resultCardPayload?.archetypeTitle;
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
    eventLog.push({
      kind: "session",
      phase: view.phase,
      tick: view.tick,
      turn: view.turn,
      title,
      ...(subtitle ? { subtitle } : {}),
      tags: [`seed:${view.state.seed}`, view.hydrationStatus, `lang:${view.locale}`],
      deltas: [],
    });
    if (view.ending) {
      logEndingReached(view);
    } else if (view.currentStorylet) {
      logStoryletEntered(view);
    }
  }

  function recordChoiceEvent(prevView: SessionView, nextView: SessionView, actionId: string): void {
    const prevStorylet = prevView.currentStorylet;
    const matchedAction = prevStorylet?.actions.find((a) => a.id === actionId);
    const tags: string[] = [];
    if (prevStorylet) tags.push(prevStorylet.id);
    tags.push(actionId);
    if (matchedAction && matchedAction.timeCost > 0) {
      tags.push(`+${matchedAction.timeCost}t`);
    }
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
    if (nextView.isGameOver && nextView.ending) {
      logEndingReached(nextView);
    } else if (nextView.currentStorylet) {
      logStoryletEntered(nextView);
    }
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
    if (nextView.isGameOver && nextView.ending) {
      logEndingReached(nextView);
    } else if (res.interrupted && nextView.currentStorylet) {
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

    if (res.ok && nextView.isGameOver && nextView.ending) {
      logEndingReached(nextView);
    }
  }

  function cancelFocusTimer(): void {
    timerEpoch += 1;
    if (activeTimerId !== null) {
      window.clearTimeout(activeTimerId);
      activeTimerId = null;
    }
  }

  function scheduleFocusTick(minDelayMs = 0): void {
    cancelFocusTimer();
    if (desiredSpeed === "pause") return;
    if (
      activeTab !== "story" ||
      compendiumOpen ||
      detailNpcId !== null ||
      document.hidden ||
      busy
    ) {
      return;
    }
    const view = session.getView();
    if (!view.focusModes || view.isGameOver || view.currentStorylet !== null) {
      return;
    }
    const delay = Math.max(SPEED_DELAY_MS[desiredSpeed], minDelayMs);
    const myEpoch = timerEpoch;
    activeTimerId = window.setTimeout(() => {
      activeTimerId = null;
      if (myEpoch !== timerEpoch) return;
      void handleFocusTick();
    }, delay);
  }

  function clearUiTimers(): void {
    if (logsCopyTimerId !== null) {
      window.clearTimeout(logsCopyTimerId);
      logsCopyTimerId = null;
    }
    if (seedCopyTimerId !== null) {
      window.clearTimeout(seedCopyTimerId);
      seedCopyTimerId = null;
    }
    if (transitionBannerTimerId !== null) {
      window.clearTimeout(transitionBannerTimerId);
      transitionBannerTimerId = null;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      cancelFocusTimer();
    } else {
      scheduleFocusTick(0);
    }
  });
  window.addEventListener("pagehide", () => {
    cancelFocusTimer();
    clearUiTimers();
  });

  function snapshotCompendiumKnown(view: SessionView): void {
    for (const e of view.compendium.endings.entries) {
      if (e.unlocked && e.displayId) knownEndingIds.add(e.displayId);
    }
    for (const a of view.compendium.archetypes.entries) {
      if (a.unlocked && a.displayId) knownArchetypeIds.add(a.displayId);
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
  }

  function trackBadgeTransitions(view: SessionView, announce: boolean): void {
    const nextMap = new Map<string, string>();
    for (const stat of view.stats) {
      if (stat.displayMode === "badge") {
        nextMap.set(stat.id, stat.label);
        const prev = lastBadgeStatLabels.get(stat.id);
        if (announce && prev !== undefined && prev !== stat.label) {
          transitionBannerText = stat.label;
          if (transitionBannerTimerId !== null) window.clearTimeout(transitionBannerTimerId);
          transitionBannerTimerId = window.setTimeout(() => {
            transitionBannerTimerId = null;
            transitionBannerText = null;
            lastMediaStageKey = null;
            if (activeTab === "story" && !compendiumOpen) render(session.getView());
          }, 2600);
        }
      }
    }
    lastBadgeStatLabels = nextMap;
  }

  function buildSeedShareUrl(view: SessionView): string {
    const url = new URL(window.location.href);
    url.searchParams.set("seed", String(view.state.seed));
    url.searchParams.set("lang", view.locale);
    return url.toString();
  }

  function applyThemeTokens(view: SessionView): void {
    const t = view.theme;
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

  function toCardLayers(
    layers?: ResolvedCharacterLayer[],
    canvas?: { width: number; height: number },
    isMc = true,
  ): CharacterCardLayer[] | undefined {
    if (!layers || layers.length === 0) return undefined;
    if (isMc && (!characterPack || characterFailed)) return undefined;
    const canvasW =
      canvas?.width ??
      (isMc && characterPack?.schemaVersion === 2 ? characterPack.canvas.width : undefined);
    const canvasH =
      canvas?.height ??
      (isMc && characterPack?.schemaVersion === 2 ? characterPack.canvas.height : undefined);
    return layers.map((layer) => ({
      url: loader.resolveUrl(layer.path, layer.sha256?.slice(0, 12)),
      pixelated: layer.pixelated,
      x: layer.x,
      y: layer.y,
      canvasWidth: canvasW,
      canvasHeight: canvasH,
    }));
  }

  function buildCharacterRigEl(
    layers?: ResolvedCharacterLayer[],
    canvas?: { width: number; height: number },
    isMc = true,
  ): HTMLElement | null {
    const cardLayers = toCardLayers(layers, canvas, isMc);
    if (!cardLayers || cardLayers.length === 0) return null;
    if (cardLayers.length === 1 && cardLayers[0]?.x === 0 && cardLayers[0]?.y === 0) {
      const only = cardLayers[0];
      const img = createEl("img", only.pixelated ? "avatar-img pixelated" : "avatar-img");
      img.src = only.url;
      img.alt = "";
      img.addEventListener("error", () => {
        if (isMc) characterFailed = true;
        img.hidden = true;
      });
      return img;
    }
    const rig = createEl("div", "character-rig");
    for (const layer of cardLayers) {
      const img = createEl(
        "img",
        layer.pixelated ? "character-layer pixelated" : "character-layer",
      );
      img.src = layer.url;
      img.alt = "";
      if (layer.x || layer.y) {
        const px = layer.canvasWidth ? (layer.x ?? 0) / layer.canvasWidth : 0;
        const py = layer.canvasHeight ? (layer.y ?? 0) / layer.canvasHeight : 0;
        img.style.transform = `translate(${px * 100}%, ${py * 100}%)`;
      }
      img.addEventListener("error", () => {
        img.hidden = true;
      });
      rig.appendChild(img);
    }
    return rig;
  }

  function clearCardCache(): void {
    cardRenderEpoch += 1;
    inFlightCardKey = null;
    renderedCardFile = null;
    renderedCardKey = null;
    if (renderedCardUrl) {
      URL.revokeObjectURL(renderedCardUrl);
      renderedCardUrl = null;
    }
  }

  async function prepareResultCard(view: SessionView): Promise<void> {
    const payload = view.resultCardPayload;
    if (!payload) return;
    const key = `${payload.endingId}:${payload.locale}:${payload.seed}`;
    if ((renderedCardKey === key && renderedCardFile) || inFlightCardKey === key) return;
    const myEpoch = ++cardRenderEpoch;
    inFlightCardKey = key;
    try {
      const characterSource = toCardLayers(payload.characterLayers);
      const file = await renderResultCardPng(payload, characterSource);
      if (myEpoch !== cardRenderEpoch) return;
      if (renderedCardUrl) {
        URL.revokeObjectURL(renderedCardUrl);
      }
      renderedCardFile = file;
      renderedCardKey = key;
      renderedCardUrl = URL.createObjectURL(file);
      inFlightCardKey = null;
      render(session.getView());
    } catch {
      if (myEpoch !== cardRenderEpoch) return;
      inFlightCardKey = null;
      errorMessage = ui("ui.card_error", "Failed to render result card.");
      render(session.getView());
    }
  }

  function renderTopLedger(view: SessionView): HTMLElement {
    const ledger = createEl("header", "top-ledger");
    const row1 = createEl("div", "ledger-row");
    const idCluster = createEl("div", "identity-cluster");
    if (view.persona && !view.isGameOver) {
      const text = view.persona.subtitle
        ? `${view.persona.displayName} · ${view.persona.subtitle}`
        : view.persona.displayName;
      idCluster.appendChild(createEl("div", "persona-chip", text));
      if (view.persona.badge)
        idCluster.appendChild(createEl("span", "role-pill", view.persona.badge));
    } else {
      idCluster.appendChild(createEl("div", "world-heading", view.worldTitle));
    }
    row1.appendChild(idCluster);

    const controls = createEl("div", "ledger-controls");
    if (view.hasAudioAssets) {
      const muted = audio.isMuted();
      const muteBtn = createEl("button", muted ? "audio-btn is-muted" : "audio-btn");
      muteBtn.type = "button";
      muteBtn.dataset.action = "toggle-audio";
      muteBtn.dataset.muted = String(muted);
      muteBtn.setAttribute("aria-pressed", String(muted));
      muteBtn.setAttribute("aria-label", muted ? ui("ui.audio_unmute") : ui("ui.audio_mute"));
      muteBtn.appendChild(createIconSvg(muted ? ICON_AUDIO_OFF : ICON_AUDIO_ON, "audio-icon"));
      muteBtn.addEventListener("click", () => {
        audio.toggleMute();
        render(session.getView());
      });
      controls.appendChild(muteBtn);
    }

    const localeBar = createEl("div", "locale-bar");
    for (const loc of view.availableLocales) {
      const btn = createEl(
        "button",
        loc === view.locale ? "locale-btn active" : "locale-btn",
        loc.toUpperCase(),
      );
      btn.type = "button";
      btn.disabled = busy;
      btn.dataset.locale = loc;
      btn.addEventListener("click", () => void handleSwitchLocale(loc));
      localeBar.appendChild(btn);
    }
    controls.appendChild(localeBar);
    row1.appendChild(controls);
    ledger.appendChild(row1);

    const phaseRow = createEl("div", "phase-row");
    phaseRow.appendChild(createEl("div", "phase-pill", view.uiPhaseLabel));
    const arcTrack = createEl("div", "arc-track");
    const arcFill = createEl("div", "arc-fill");
    const totalTicks = Math.max(1, view.maxPhase * Math.max(1, view.ticksPerPhase));
    const elapsedTicks = (view.phase - 1) * Math.max(1, view.ticksPerPhase) + view.tick;
    const pct = view.isGameOver
      ? 100
      : Math.max(4, Math.min(100, (elapsedTicks / totalTicks) * 100));
    arcFill.style.width = `${pct}%`;
    arcTrack.appendChild(arcFill);
    phaseRow.appendChild(arcTrack);
    phaseRow.appendChild(createEl("span", "turn-tag", `${ui("ui.turn_label")} ${view.turn}`));
    ledger.appendChild(phaseRow);

    const statsStrip = createEl("div", "stats-strip");
    const bindStatTip = (cell: HTMLElement, stat: SessionView["stats"][number]) => {
      if (!stat.description) return;
      cell.classList.add("has-desc");
      if (activeStatTipId === stat.id) {
        cell.classList.add("is-tip-open");
      }
      cell.setAttribute("role", "button");
      cell.tabIndex = 0;
      cell.title = stat.description;
      cell.setAttribute("aria-label", `${stat.label}: ${stat.description}`);
      cell.setAttribute("aria-expanded", String(activeStatTipId === stat.id));
      const toggle = () => {
        activeStatTipId = activeStatTipId === stat.id ? null : stat.id;
        render(session.getView());
      };
      cell.addEventListener("click", toggle);
      cell.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          toggle();
        }
      });
    };

    for (const stat of view.stats) {
      if (stat.displayMode === "badge") {
        const cell = createEl("div", "stat-cell stat-badge");
        cell.dataset.statId = stat.id;
        cell.dataset.statMode = "badge";
        cell.appendChild(createEl("span", "stat-badge-pill", stat.label));
        bindStatTip(cell, stat);
        statsStrip.appendChild(cell);
        continue;
      }

      const isBar = stat.displayMode === "bar" && stat.max !== undefined;
      let cellClass = "stat-cell";
      let fillPct = 0;
      if (isBar) {
        const span = Math.max(1, (stat.max ?? stat.min + 1) - stat.min);
        fillPct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
        if (fillPct <= 25) cellClass = "stat-cell is-low";
      } else {
        cellClass = "stat-cell stat-unbounded";
      }
      const cell = createEl("div", cellClass);
      cell.dataset.statId = stat.id;
      cell.dataset.statMode = stat.displayMode;
      const head = createEl("div", "stat-head");
      head.appendChild(createEl("span", "stat-label", stat.label));
      head.appendChild(
        createEl(
          "span",
          isBar ? "stat-value" : "stat-value stat-unbounded-badge",
          isBar ? String(stat.value) : stat.value.toLocaleString(view.locale),
        ),
      );
      cell.appendChild(head);
      if (isBar) {
        const bar = createEl("div", "stat-bar");
        const fill = createEl("div", "stat-fill");
        fill.style.width = `${fillPct}%`;
        bar.appendChild(fill);
        cell.appendChild(bar);
      }
      const delta = view.turnDelta?.stats[stat.id];
      if (delta) {
        cell.appendChild(
          createEl(
            "span",
            delta > 0 ? "stat-delta pos" : "stat-delta neg",
            delta > 0 ? `+${delta}` : String(delta),
          ),
        );
      }
      bindStatTip(cell, stat);
      statsStrip.appendChild(cell);
    }
    ledger.appendChild(statsStrip);
    const activeTipStat = activeStatTipId
      ? (view.stats.find((s) => s.id === activeStatTipId && Boolean(s.description)) ?? null)
      : null;
    if (activeTipStat?.description) {
      const tipBar = createEl("div", "stat-desc-bar");
      tipBar.dataset.statDescFor = activeTipStat.id;
      tipBar.setAttribute("role", "status");
      tipBar.appendChild(createEl("strong", "stat-desc-title", activeTipStat.label));
      tipBar.appendChild(createEl("span", "stat-desc-text", activeTipStat.description));
      tipBar.addEventListener("click", () => {
        activeStatTipId = null;
        render(session.getView());
      });
      ledger.appendChild(tipBar);
    }
    return ledger;
  }

  function computeMediaStageKey(view: SessionView): string {
    const bgAsset = view.ending?.bgAsset ?? view.currentStorylet?.bgAsset ?? view.idleBgAsset;
    const bgUrl = view.ending?.bgUrl ?? view.currentStorylet?.bgUrl ?? view.idleBgUrl ?? "";
    const mcLayers = toCardLayers(view.characterLayers) ?? [];
    const mcKey = mcLayers.map((l) => `${l.url}@${l.x ?? 0},${l.y ?? 0}`).join("|");
    const npc = view.activeNpc;
    const npcLayers = npc
      ? (toCardLayers(npc.characterLayers, npc.characterCanvas, false) ?? [])
      : [];
    const npcKey = npc
      ? `${npc.id}:${npc.status}:${npc.affinity}:${npc.name}:${npcLayers.map((l) => `${l.url}@${l.x ?? 0},${l.y ?? 0}`).join("|")}`
      : "";
    const aspect =
      bgAsset?.kind === "image" && bgAsset.width > 0 && bgAsset.height > 0
        ? `${bgAsset.width}/${bgAsset.height}:${Boolean(bgAsset.pixelated)}`
        : `${manifest.defaultSceneAspect.width}/${manifest.defaultSceneAspect.height}`;
    const caption = view.persona?.subtitle || view.worldTitle;
    return [
      bgUrl,
      aspect,
      mcKey,
      npcKey,
      caption,
      ui("ui.character_btn"),
      view.locale,
      transitionBannerText ?? "",
    ].join("||");
  }

  function updateStoryMediaStage(view: SessionView): void {
    const nextKey = computeMediaStageKey(view);
    if (nextKey === lastMediaStageKey && storyMediaZoneEl.childElementCount > 0) {
      return;
    }
    lastMediaStageKey = nextKey;

    const bgAsset = view.ending?.bgAsset ?? view.currentStorylet?.bgAsset ?? view.idleBgAsset;
    const bgUrl = view.ending?.bgUrl ?? view.currentStorylet?.bgUrl ?? view.idleBgUrl;

    const stage = createEl("div", "scene-stage");
    if (bgAsset?.kind === "image" && bgAsset.width > 0 && bgAsset.height > 0) {
      stage.style.setProperty("--scene-aspect", `${bgAsset.width} / ${bgAsset.height}`);
    } else {
      const aspect = manifest.defaultSceneAspect;
      stage.style.setProperty("--scene-aspect", `${aspect.width} / ${aspect.height}`);
    }

    if (bgUrl) {
      const pixelated = bgAsset?.kind === "image" && Boolean(bgAsset.pixelated);
      const img = createEl("img", pixelated ? "scene-svg pixelated" : "scene-svg");
      img.src = bgUrl;
      img.alt = "";
      stage.appendChild(img);
    }

    const stageTop = createEl("div", "stage-top-bar");
    stageTop.appendChild(
      createEl("span", "stage-caption", view.persona?.subtitle || view.worldTitle),
    );
    const charBtn = createEl("button", "stage-pill-btn", ui("ui.character_btn"));
    charBtn.type = "button";
    charBtn.dataset.action = "open-character-view";
    charBtn.addEventListener("click", () => {
      cancelFocusTimer();
      activeTab = "character";
      compendiumOpen = false;
      render(session.getView());
    });
    stageTop.appendChild(charBtn);
    stage.appendChild(stageTop);

    if (transitionBannerText) {
      const banner = createEl("div", "era-transition-banner", transitionBannerText);
      banner.dataset.eraTransition = "true";
      banner.setAttribute("role", "status");
      stage.appendChild(banner);
    }

    const hasMcPortrait = Boolean(
      characterPack && view.characterLayers && view.characterLayers.length > 0 && !characterFailed,
    );
    const activeNpc = view.activeNpc;
    const hasNpcPortrait = Boolean(
      activeNpc?.characterLayers && activeNpc.characterLayers.length > 0,
    );

    if (hasMcPortrait && hasNpcPortrait && activeNpc) {
      const pair = createEl("div", "stage-portrait-pair");
      const mcBtn = createEl("button", "avatar-badge avatar-badge-static pair-mc");
      mcBtn.type = "button";
      mcBtn.setAttribute("aria-label", ui("ui.character_btn", "Character"));
      mcBtn.addEventListener("click", () => {
        cancelFocusTimer();
        activeTab = "character";
        compendiumOpen = false;
        render(session.getView());
      });
      const mcRig = buildCharacterRigEl(view.characterLayers);
      if (mcRig) {
        mcBtn.appendChild(mcRig);
        pair.appendChild(mcBtn);
      }

      const npcWrap = createEl("button", `stage-npc-wrap status-${activeNpc.status}`);
      npcWrap.type = "button";
      npcWrap.dataset.action = "open-npc-detail";
      npcWrap.dataset.npcId = activeNpc.id;
      npcWrap.setAttribute("aria-label", `${activeNpc.name} (${activeNpc.role})`);
      npcWrap.addEventListener("click", () => {
        cancelFocusTimer();
        detailNpcId = activeNpc.id;
        render(session.getView());
      });
      const npcAvatar = createEl("div", "avatar-badge pair-npc");
      const npcRig = buildCharacterRigEl(
        activeNpc.characterLayers,
        activeNpc.characterCanvas,
        false,
      );
      if (npcRig) npcAvatar.appendChild(npcRig);
      npcWrap.appendChild(npcAvatar);
      npcWrap.appendChild(
        createEl("span", "stage-npc-pill", `${activeNpc.name} · ${activeNpc.affinity}`),
      );
      pair.appendChild(npcWrap);
      stage.appendChild(pair);
    } else if (hasNpcPortrait && activeNpc) {
      const npcWrap = createEl(
        "button",
        `stage-npc-wrap stage-npc-solo status-${activeNpc.status}`,
      );
      npcWrap.type = "button";
      npcWrap.dataset.action = "open-npc-detail";
      npcWrap.dataset.npcId = activeNpc.id;
      npcWrap.setAttribute("aria-label", `${activeNpc.name} (${activeNpc.role})`);
      npcWrap.addEventListener("click", () => {
        cancelFocusTimer();
        detailNpcId = activeNpc.id;
        render(session.getView());
      });
      const npcAvatar = createEl("div", "avatar-badge pair-npc");
      const npcRig = buildCharacterRigEl(
        activeNpc.characterLayers,
        activeNpc.characterCanvas,
        false,
      );
      if (npcRig) npcAvatar.appendChild(npcRig);
      npcWrap.appendChild(npcAvatar);
      npcWrap.appendChild(
        createEl("span", "stage-npc-pill", `${activeNpc.name} · ${activeNpc.affinity}`),
      );
      stage.appendChild(npcWrap);
    } else if (hasMcPortrait) {
      const badge = createEl("button", "avatar-badge avatar-badge-static");
      badge.type = "button";
      badge.setAttribute("aria-label", ui("ui.character_btn", "Character"));
      badge.addEventListener("click", () => {
        cancelFocusTimer();
        activeTab = "character";
        compendiumOpen = false;
        render(session.getView());
      });
      const rigEl = buildCharacterRigEl(view.characterLayers);
      if (rigEl) {
        badge.appendChild(rigEl);
        stage.appendChild(badge);
      }
    }

    storyMediaZoneEl.replaceChildren(stage);
  }

  function buildEffectChipsEl(
    effects: ReadonlyArray<{ statId: string; label: string; delta: number }> | undefined,
    extraClass?: string,
  ): HTMLElement | null {
    if (!effects || effects.length === 0) return null;
    const row = createEl("div", extraClass ? `effect-chips ${extraClass}` : "effect-chips");
    for (const effect of effects) {
      const sign = effect.delta > 0 ? `+${effect.delta}` : String(effect.delta);
      const chip = createEl(
        "span",
        effect.delta > 0 ? "effect-chip pos" : "effect-chip neg",
        `${effect.label} ${sign}`,
      );
      chip.dataset.effectStat = effect.statId;
      row.appendChild(chip);
    }
    return row;
  }

  function renderFocusControls(view: SessionView): HTMLElement {
    const bar = createEl("div", "focus-bar");
    bar.dataset.focusBar = "true";

    const modesRow = createEl("div", "focus-modes-row");
    const sortedModes = [...(view.focusModes ?? [])].sort(
      (a, b) => Number(b.available) - Number(a.available),
    );
    for (const mode of sortedModes) {
      const btn = createEl("button", mode.active ? "focus-pill active" : "focus-pill");
      btn.type = "button";
      btn.disabled = busy || !mode.available;
      btn.dataset.focusMode = mode.id;
      btn.setAttribute("aria-pressed", String(mode.active));
      btn.appendChild(createEl("span", "focus-pill-label", mode.label));
      if (mode.available) {
        const chips = buildEffectChipsEl(mode.statEffects, "focus-pill-effects");
        if (chips) btn.appendChild(chips);
      }
      btn.addEventListener("click", () => {
        if (busy || !mode.available) return;
        const prevFocusId = view.activeFocusId;
        const nextView = session.setActiveFocus(mode.id);
        if (prevFocusId !== mode.id) {
          eventLog.push({
            kind: "focus",
            phase: nextView.phase,
            tick: nextView.tick,
            turn: nextView.turn,
            title: `${logText(nextView.locale, "ui.logs.focus_switched", "Focus", "โฟกัส")} → ${mode.label}`,
            tags: ["focus_mode", mode.id],
            deltas: [],
          });
        }
        audio.syncScene(nextView);
        render(nextView);
      });
      modesRow.appendChild(btn);
    }
    bar.appendChild(modesRow);

    const speedRow = createEl("div", "focus-speed-row");
    const stepBtn = createEl("button", "speed-btn step-btn", ui("ui.focus.step", "Step"));
    stepBtn.type = "button";
    stepBtn.disabled = busy || view.currentStorylet !== null || view.isGameOver;
    stepBtn.dataset.focusStep = "true";
    stepBtn.addEventListener("click", () => {
      cancelFocusTimer();
      void handleFocusTick();
    });
    speedRow.appendChild(stepBtn);

    const speeds: Array<{ id: FocusSpeed; label: string }> = [
      { id: "pause", label: ui("ui.focus.pause", "Pause") },
      { id: "7s", label: ui("ui.focus.slow", "7s") },
      { id: "4s", label: ui("ui.focus.normal", "4s") },
      { id: "2s", label: ui("ui.focus.fast", "2s") },
    ];
    for (const sp of speeds) {
      const isTicking =
        desiredSpeed === sp.id && sp.id !== "pause" && activeTimerId !== null && !busy;
      const btn = createEl(
        "button",
        desiredSpeed === sp.id
          ? isTicking
            ? "speed-btn active is-ticking"
            : "speed-btn active"
          : "speed-btn",
        sp.label,
      );
      btn.type = "button";
      btn.dataset.focusSpeed = sp.id;
      if (isTicking && sp.id !== "pause") {
        btn.dataset.ticking = "true";
        btn.style.setProperty("--focus-duration", `${SPEED_DELAY_MS[sp.id]}ms`);
      }
      btn.setAttribute("aria-pressed", String(desiredSpeed === sp.id));
      btn.addEventListener("click", () => {
        desiredSpeed = sp.id;
        if (sp.id === "pause") {
          cancelFocusTimer();
        } else {
          scheduleFocusTick(0);
        }
        render(session.getView());
      });
      speedRow.appendChild(btn);
    }
    bar.appendChild(speedRow);
    return bar;
  }

  function renderJournalFeed(view: SessionView): HTMLElement | null {
    if (view.journal.length === 0) return null;
    const feed = createEl("div", "journal-feed");
    feed.dataset.journalFeed = "true";
    for (const entry of [...view.journal].reverse()) {
      const row = createEl("div", "journal-entry");
      row.dataset.journalTick = String(entry.focusTicks);
      const meta = createEl("div", "journal-meta");
      meta.appendChild(createEl("span", undefined, entry.focusLabel));
      meta.appendChild(
        createEl(
          "span",
          undefined,
          `${ui("ui.phase_label", "Phase")} ${entry.phase} · ${entry.tick}`,
        ),
      );
      row.appendChild(meta);
      row.appendChild(createEl("p", "journal-text", entry.text));
      if (entry.statDeltas && Object.keys(entry.statDeltas).length > 0) {
        const deltas = createEl("div", "journal-deltas");
        for (const [statId, delta] of Object.entries(entry.statDeltas)) {
          const statLabel = view.stats.find((s) => s.id === statId)?.label ?? statId;
          deltas.appendChild(
            createEl(
              "span",
              delta > 0 ? "journal-delta-chip pos" : "journal-delta-chip neg",
              `${statLabel} ${delta > 0 ? `+${delta}` : String(delta)}`,
            ),
          );
        }
        row.appendChild(deltas);
      }
      feed.appendChild(row);
    }
    return feed;
  }

  function updateStorySheet(view: SessionView): void {
    const sheet = createEl("section", "story-sheet");
    if (errorMessage) {
      const banner = createEl("div", "banner");
      banner.appendChild(createEl("span", undefined, errorMessage));
      if (retryHandler) {
        const retryBtn = createEl("button", "banner-btn", ui("ui.retry_btn"));
        retryBtn.type = "button";
        const handler = retryHandler;
        retryBtn.addEventListener("click", () => void handler());
        banner.appendChild(retryBtn);
      }
      sheet.appendChild(banner);
    }
    if (view.lastOutcomeText)
      sheet.appendChild(createEl("p", "outcome-note", view.lastOutcomeText));

    if (view.isGameOver && view.ending && view.resultCardPayload) {
      const badgeRow = createEl("div", "ending-badge-row");
      badgeRow.appendChild(
        createEl("span", `ending-badge ${view.ending.category}`, view.ending.categoryLabel),
      );
      if (newlyDiscoveredEndings.has(view.ending.id)) {
        const newPill = createEl(
          "span",
          "new-discovery-badge",
          logText(view.locale, "ui.discovery.new", "NEW!", "ใหม่!"),
        );
        newPill.dataset.newDiscovery = "ending";
        badgeRow.appendChild(newPill);
      }
      sheet.appendChild(badgeRow);
      sheet.appendChild(createEl("h1", "story-title", view.ending.title));
      const archLine = createEl("p", "archetype-line", view.resultCardPayload.archetypeTitle);
      if (
        view.resultCardPayload.archetypeId &&
        newlyDiscoveredArchetypes.has(view.resultCardPayload.archetypeId)
      ) {
        const archNew = createEl(
          "span",
          "new-discovery-badge inline",
          logText(view.locale, "ui.discovery.new", "NEW!", "ใหม่!"),
        );
        archNew.dataset.newDiscovery = "archetype";
        archLine.appendChild(archNew);
      }
      sheet.appendChild(archLine);
      sheet.appendChild(createEl("p", "story-body", view.ending.epilogue));
      if (view.resultCardPayload.topMilestones.length > 0) {
        const list = createEl("ul", "milestones-list");
        for (const m of view.resultCardPayload.topMilestones)
          list.appendChild(createEl("li", undefined, m));
        sheet.appendChild(list);
      }
      if (renderedCardUrl) {
        const preview = createEl("img", "card-preview");
        preview.src = renderedCardUrl;
        preview.alt = view.ending.title;
        preview.dataset.cardReady = "true";
        sheet.appendChild(preview);
      }
      const actions = createEl("div", "actions-list");
      const shareBtn = createEl("button", "action-btn primary", ui("ui.share_btn"));
      shareBtn.type = "button";
      shareBtn.disabled = !renderedCardFile;
      shareBtn.dataset.action = "share-card";
      shareBtn.addEventListener("click", () => {
        if (renderedCardFile) shareResultCard(renderedCardFile);
      });
      actions.appendChild(shareBtn);

      const copySeedBtn = createEl(
        "button",
        "action-btn secondary",
        seedLinkCopied
          ? logText(
              view.locale,
              "ui.seed.linkCopied",
              `Copied #${view.state.seed} link!`,
              `คัดลอกลิงก์ #${view.state.seed} แล้ว!`,
            )
          : logText(
              view.locale,
              "ui.seed.copyLink",
              `Copy #${view.state.seed} Challenge Link`,
              `คัดลอกลิงก์ท้าดวล #${view.state.seed}`,
            ),
      );
      copySeedBtn.type = "button";
      copySeedBtn.dataset.action = "copy-seed-link";
      copySeedBtn.dataset.copied = String(seedLinkCopied);
      copySeedBtn.addEventListener("click", () => {
        const shareUrl = buildSeedShareUrl(view);
        try {
          void navigator.clipboard?.writeText(shareUrl)?.catch(() => {
            // Ignore restricted clipboard environments
          });
        } catch {
          // Ignore restricted clipboard environments
        }
        seedLinkCopied = true;
        if (seedCopyTimerId !== null) window.clearTimeout(seedCopyTimerId);
        seedCopyTimerId = window.setTimeout(() => {
          seedCopyTimerId = null;
          seedLinkCopied = false;
          render(session.getView());
        }, 1800);
        render(session.getView());
      });
      actions.appendChild(copySeedBtn);

      const compBtn = createEl(
        "button",
        "action-btn secondary",
        ui("ui.compendium.title", "Compendium"),
      );
      compBtn.type = "button";
      compBtn.dataset.action = "open-compendium";
      compBtn.addEventListener("click", () => {
        cancelFocusTimer();
        compendiumOpen = true;
        render(session.getView());
      });
      actions.appendChild(compBtn);

      const replayBtn = createEl("button", "action-btn secondary", ui("ui.play_again_btn"));
      replayBtn.type = "button";
      replayBtn.disabled = busy;
      replayBtn.dataset.action = "play-again";
      replayBtn.addEventListener("click", () => void handleReset());
      actions.appendChild(replayBtn);
      sheet.appendChild(actions);
      void prepareResultCard(view);
    } else if (view.currentStorylet) {
      sheet.appendChild(createEl("h1", "story-title", view.currentStorylet.title));
      sheet.appendChild(createEl("p", "story-body", view.currentStorylet.body));
      const actions = createEl("div", "actions-list");
      for (const action of view.currentStorylet.actions) {
        const btn = createEl("button", "action-btn");
        btn.type = "button";
        btn.disabled = busy;
        btn.dataset.actionId = action.id;
        const content = createEl("span", "action-btn-content");
        content.appendChild(createEl("span", "action-btn-label", action.label));
        const chips = buildEffectChipsEl(action.statEffects, "action-btn-effects");
        if (chips) content.appendChild(chips);
        btn.appendChild(content);
        btn.appendChild(createIconSvg(ICON_CHEVRON, "action-btn-chevron"));
        btn.addEventListener("click", () => void handleChoice(action.id));
        actions.appendChild(btn);
      }
      sheet.appendChild(actions);
      if (view.focusModes) {
        sheet.appendChild(renderFocusControls(view));
      }
    } else if (view.focusModes) {
      sheet.appendChild(renderFocusControls(view));
      const feed = renderJournalFeed(view);
      if (feed) {
        sheet.appendChild(feed);
      }
    }

    storySheetZoneEl.replaceChildren(sheet);
  }

  function renderCastView(view: SessionView): HTMLElement {
    const wrap = createEl("section", "cast-view");
    wrap.setAttribute("aria-label", ui("ui.cast_heading", "Cast & Bonds"));

    const header = createEl("div", "cast-header");
    header.appendChild(createEl("h1", "cast-title", ui("ui.cast_heading", "Cast & Bonds")));
    const budgetBadge = createEl(
      "span",
      "cast-budget-pill",
      `${ui("ui.cast_budget", "Social Actions")}: ${view.remainingSocialActions}`,
    );
    budgetBadge.dataset.castBudget = String(view.remainingSocialActions);
    header.appendChild(budgetBadge);
    wrap.appendChild(header);

    if (view.lastOutcomeText) {
      wrap.appendChild(createEl("p", "outcome-note", view.lastOutcomeText));
    }

    const ownedGifts = view.inventoryItems.filter((item) => item.kind === "gift" && item.qty > 0);
    const castList = view.cast ?? [];
    if (castList.length === 0) {
      const emptyCard = createEl(
        "div",
        "empty-cast-card",
        ui("ui.cast.empty", "No companions are available here right now."),
      );
      emptyCard.dataset.castEmpty = "true";
      wrap.appendChild(emptyCard);
      return wrap;
    }

    for (const npc of castList) {
      const card = createEl("article", `npc-card status-${npc.status}`);
      card.dataset.npcId = npc.id;
      card.dataset.npcCategory = npc.category;

      const top = createEl("div", "npc-card-top");
      const npcRig =
        npc.characterLayers && npc.characterLayers.length > 0
          ? buildCharacterRigEl(npc.characterLayers, npc.characterCanvas, false)
          : null;
      if (npcRig) {
        const portraitBtn = createEl("button", `npc-portrait-btn status-${npc.status}`);
        portraitBtn.type = "button";
        portraitBtn.dataset.action = "open-npc-detail";
        portraitBtn.dataset.npcId = npc.id;
        portraitBtn.setAttribute("aria-label", `${npc.name} details`);
        portraitBtn.addEventListener("click", () => {
          cancelFocusTimer();
          detailNpcId = npc.id;
          render(session.getView());
        });
        portraitBtn.appendChild(npcRig);
        top.appendChild(portraitBtn);
      } else {
        const badge = createEl("button", `npc-badge cat-${npc.category}`);
        badge.type = "button";
        badge.dataset.action = "open-npc-detail";
        badge.dataset.npcId = npc.id;
        badge.setAttribute("aria-label", `${npc.name} details`);
        badge.addEventListener("click", () => {
          cancelFocusTimer();
          detailNpcId = npc.id;
          render(session.getView());
        });
        badge.appendChild(createIconSvg(CATEGORY_ICONS[npc.category], "npc-badge-icon"));
        top.appendChild(badge);
      }

      const meta = createEl("div", "npc-meta");
      const nameRow = createEl("div", "npc-name-row");
      nameRow.appendChild(createEl("h2", "npc-name", npc.name));
      nameRow.appendChild(createEl("span", `npc-status-pill ${npc.status}`, npc.status));
      meta.appendChild(nameRow);
      meta.appendChild(createEl("p", "npc-role", npc.role));
      if (npc.traits.length > 0) {
        const traitRow = createEl("div", "npc-traits");
        for (const trait of npc.traits) {
          traitRow.appendChild(createEl("span", "dossier-tag", trait));
        }
        meta.appendChild(traitRow);
      }
      top.appendChild(meta);
      card.appendChild(top);

      const affRow = createEl("div", "npc-affinity-row");
      const affBar = createEl("div", "dossier-bar");
      const affFill = createEl("div", "dossier-bar-fill");
      affFill.style.width = `${Math.max(0, Math.min(100, npc.affinity))}%`;
      affBar.appendChild(affFill);
      affRow.appendChild(affBar);
      const affText = createEl("span", "npc-affinity-val", `${npc.affinity}/100`);
      const castDelta = view.turnDelta?.castDeltas[npc.id];
      if (castDelta) {
        affText.textContent = `${npc.affinity}/100 (${castDelta > 0 ? `+${castDelta}` : castDelta})`;
      }
      affRow.appendChild(affText);
      card.appendChild(affRow);

      if (npc.status === "alive") {
        const actionsRow = createEl("div", "npc-actions");
        for (const action of npc.actions) {
          const btn = createEl("button", "mini-btn");
          btn.type = "button";
          btn.disabled = busy || view.isGameOver || !action.available;
          btn.dataset.castAction = action.id;
          btn.dataset.npcId = npc.id;
          const labelText =
            action.cooldownRemainingPhases && action.cooldownRemainingPhases > 0
              ? `${action.label} (${ui("ui.cooldown_label", "Cooldown")} ${action.cooldownRemainingPhases})`
              : action.label;
          btn.appendChild(createEl("span", "mini-btn-label", labelText));
          const chips = buildEffectChipsEl(action.statEffects, "compact");
          if (chips) btn.appendChild(chips);
          btn.addEventListener(
            "click",
            () =>
              void handleOffStorylet({ kind: "cast_action", npcId: npc.id, actionId: action.id }),
          );
          actionsRow.appendChild(btn);
        }

        if (ownedGifts.length > 0) {
          const giftToggle = createEl("button", "mini-btn accent", ui("ui.give_gift", "Give Gift"));
          giftToggle.type = "button";
          giftToggle.disabled = busy || view.isGameOver || !npc.canGift;
          giftToggle.dataset.action = "toggle-gift-drawer";
          giftToggle.dataset.npcId = npc.id;
          giftToggle.addEventListener("click", () => {
            openGiftNpcId = openGiftNpcId === npc.id ? null : npc.id;
            render(session.getView());
          });
          actionsRow.appendChild(giftToggle);
        }
        card.appendChild(actionsRow);

        if (openGiftNpcId === npc.id && ownedGifts.length > 0) {
          const drawer = createEl("div", "gift-drawer");
          drawer.dataset.giftDrawer = npc.id;
          for (const gift of ownedGifts) {
            const giftBtn = createEl("button", "mini-btn");
            giftBtn.type = "button";
            giftBtn.disabled = busy || view.isGameOver || !npc.canGift;
            giftBtn.dataset.giftItem = gift.id;
            giftBtn.dataset.npcId = npc.id;
            giftBtn.textContent = `${gift.label} (×${gift.qty})`;
            giftBtn.addEventListener(
              "click",
              () => void handleOffStorylet({ kind: "gift_item", npcId: npc.id, itemId: gift.id }),
            );
            drawer.appendChild(giftBtn);
          }
          card.appendChild(drawer);
        }
      }

      wrap.appendChild(card);
    }

    return wrap;
  }

  function renderCompendiumSection(
    heading: string,
    sectionKey: string,
    section: CompendiumSectionView,
  ): HTMLElement {
    const box = createEl("div", "compendium-section");
    box.dataset.compendiumSection = sectionKey;
    const titleRow = createEl("div", "dossier-section-title");
    titleRow.appendChild(createEl("span", undefined, heading));
    const count = createEl(
      "span",
      "dossier-section-meta",
      `${section.unlockedCount} / ${section.totalCount}`,
    );
    count.dataset.compendiumCount = `${section.unlockedCount}/${section.totalCount}`;
    titleRow.appendChild(count);
    box.appendChild(titleRow);

    if (section.totalCount > 0) {
      const track = createEl("div", "compendium-progress-track");
      const fill = createEl("div", "compendium-progress-fill");
      const pct = Math.max(0, Math.min(100, (section.unlockedCount / section.totalCount) * 100));
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
      box.appendChild(track);
    }

    const list = createEl("div", "compendium-list");
    for (const entry of section.entries) {
      list.appendChild(renderCompendiumEntryCard(entry));
    }
    box.appendChild(list);
    return box;
  }

  function renderCompendiumEntryCard(entry: CompendiumEntryView): HTMLElement {
    const cls = entry.unlocked
      ? "compendium-card"
      : entry.masked
        ? "compendium-card is-locked is-secret"
        : "compendium-card is-locked";
    const card = createEl("div", cls);
    if (entry.masked) {
      // Strictly never emit secret IDs in visible text, aria-label, or data-* attributes
      card.setAttribute("aria-label", entry.title);
      card.dataset.secretMasked = "true";
    } else if (entry.displayId) {
      card.dataset.entryId = entry.displayId;
      card.setAttribute("aria-label", entry.title);
    }
    card.dataset.unlocked = String(entry.unlocked);
    card.appendChild(createEl("div", "compendium-card-title", entry.title));
    if (!entry.unlocked && !entry.masked && entry.hint) {
      card.appendChild(createEl("p", "compendium-hint", entry.hint));
    }
    return card;
  }

  function renderCompendiumView(view: SessionView): HTMLElement {
    const wrap = createEl("section", "compendium-view");
    wrap.dataset.compendiumView = "true";
    wrap.setAttribute("aria-label", ui("ui.compendium.title", "Compendium"));

    const head = createEl("div", "compendium-header");
    head.appendChild(createEl("h1", "compendium-title", ui("ui.compendium.title", "Compendium")));
    const closeBtn = createEl("button", "mini-btn", ui("ui.close", "Close"));
    closeBtn.type = "button";
    closeBtn.dataset.action = "close-compendium";
    closeBtn.addEventListener("click", () => {
      compendiumOpen = false;
      scheduleFocusTick(0);
      render(session.getView());
    });
    head.appendChild(closeBtn);
    wrap.appendChild(head);

    wrap.appendChild(
      renderCompendiumSection(
        ui("ui.compendium.endings", "Endings"),
        "endings",
        view.compendium.endings,
      ),
    );
    if (view.compendium.archetypes.totalCount > 0) {
      wrap.appendChild(
        renderCompendiumSection(
          ui("ui.compendium.archetypes", "Archetypes"),
          "archetypes",
          view.compendium.archetypes,
        ),
      );
    }
    if (view.compendium.milestones.totalCount > 0) {
      wrap.appendChild(
        renderCompendiumSection(
          ui("ui.compendium.milestones", "Milestones"),
          "milestones",
          view.compendium.milestones,
        ),
      );
    }

    const memBox = createEl("div", "compendium-section");
    memBox.dataset.compendiumSection = "memorial";
    const memHead = createEl("div", "dossier-section-title");
    memHead.appendChild(createEl("span", undefined, ui("ui.compendium.memorial", "Past Lives")));
    memHead.appendChild(
      createEl("span", "dossier-section-meta", String(view.compendium.memorialLog.length)),
    );
    memBox.appendChild(memHead);

    if (view.compendium.memorialLog.length === 0) {
      memBox.appendChild(
        createEl("p", "empty-note", ui("ui.empty_notes", "No completed runs yet.")),
      );
    } else {
      const memList = createEl("div", "compendium-list");
      const seedPrefix = ui("ui.card.seedPrefix", "#");
      for (const entry of view.compendium.memorialLog) {
        const card = createEl("div", "compendium-card memorial-card");
        card.dataset.memorialSeed = String(entry.seed);
        card.appendChild(createEl("div", "compendium-card-title", entry.endingTitle));
        const metaParts: string[] = [];
        if (entry.persona) metaParts.push(entry.persona.displayName);
        if (entry.archetypeTitle) metaParts.push(entry.archetypeTitle);
        metaParts.push(`${seedPrefix}${entry.seed}`);
        card.appendChild(createEl("p", "memorial-meta", metaParts.join(" · ")));
        if (entry.topMilestones.length > 0) {
          card.appendChild(createEl("p", "compendium-hint", entry.topMilestones.join(" • ")));
        }
        memList.appendChild(card);
      }
      memBox.appendChild(memList);
    }
    wrap.appendChild(memBox);

    return wrap;
  }

  function renderCharacterView(view: SessionView): HTMLElement {
    const wrap = createEl("section", "character-view");
    wrap.setAttribute("aria-label", ui("ui.dossier_heading"));
    const frame = createEl("div", "dossier-frame");
    const inner = createEl("div", "dossier-inner");

    const hero = createEl("div", "dossier-hero");
    const portrait = createEl("div", "dossier-portrait");
    const img = buildCharacterRigEl(view.characterLayers);
    portrait.appendChild(img ?? createIconSvg(ICON_USER, "dossier-monogram"));
    hero.appendChild(portrait);

    const idCol = createEl("div", "dossier-id");
    idCol.appendChild(createEl("h1", "dossier-name", view.persona?.displayName ?? view.worldTitle));
    idCol.appendChild(
      createEl("p", "dossier-subtitle", view.persona?.subtitle ?? view.uiPhaseLabel),
    );
    const tags = createEl("div", "dossier-tags");
    if (view.persona?.badge)
      tags.appendChild(createEl("span", "dossier-tag accent", view.persona.badge));
    if (view.characterState) {
      tags.appendChild(
        createEl("span", "dossier-tag", ui(`ui.age.${view.characterState.ageStage}`)),
      );
      tags.appendChild(createEl("span", "dossier-tag", ui(`ui.mood.${view.characterState.mood}`)));
    }
    if (tags.childElementCount > 0) idCol.appendChild(tags);
    hero.appendChild(idCol);
    inner.appendChild(hero);

    const compBtn = createEl(
      "button",
      "action-btn secondary",
      `${ui("ui.compendium.title", "Compendium")} (${view.compendium.endings.unlockedCount}/${view.compendium.endings.totalCount})`,
    );
    compBtn.type = "button";
    compBtn.dataset.action = "open-compendium";
    compBtn.addEventListener("click", () => {
      cancelFocusTimer();
      compendiumOpen = true;
      render(session.getView());
    });
    inner.appendChild(compBtn);

    if (!view.isGameOver) {
      const rebornBtn = createEl("button", "action-btn secondary", ui("ui.play_again_btn"));
      rebornBtn.type = "button";
      rebornBtn.dataset.action = "reborn-restart";
      rebornBtn.disabled = busy;
      rebornBtn.addEventListener("click", () => void handleReset());
      inner.appendChild(rebornBtn);
    }

    inner.appendChild(createEl("hr", "dossier-divider"));
    const statsList = createEl("div", "dossier-stats");
    for (const stat of view.stats) {
      if (stat.displayMode === "badge") {
        const row = createEl("div", "dossier-stat-row");
        row.dataset.dossierStatId = stat.id;
        const head = createEl("div", "dossier-stat-head");
        head.appendChild(createEl("span", "dossier-stat-label", stat.label));
        row.appendChild(head);
        if (stat.description) {
          row.appendChild(createEl("p", "dossier-stat-desc", stat.description));
        }
        statsList.appendChild(row);
        continue;
      }
      const isBar = stat.displayMode === "bar" && stat.max !== undefined;
      let pct = 0;
      if (isBar) {
        const span = Math.max(1, (stat.max ?? stat.min + 1) - stat.min);
        pct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
      }
      const row = createEl(
        "div",
        isBar && pct <= 25 ? "dossier-stat-row is-low" : "dossier-stat-row",
      );
      row.dataset.dossierStatId = stat.id;
      const head = createEl("div", "dossier-stat-head");
      head.appendChild(createEl("span", "dossier-stat-label", stat.label));
      head.appendChild(
        createEl(
          "span",
          "dossier-stat-num",
          isBar ? `${stat.value} / ${stat.max}` : stat.value.toLocaleString(view.locale),
        ),
      );
      row.appendChild(head);
      if (isBar) {
        const bar = createEl("div", "dossier-bar");
        const fill = createEl("div", "dossier-bar-fill");
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        row.appendChild(bar);
      }
      if (stat.description) {
        row.appendChild(createEl("p", "dossier-stat-desc", stat.description));
      }
      statsList.appendChild(row);
    }
    inner.appendChild(statsList);

    // Opt-in Possessions & Shop sections
    const hasItemsFeature = view.inventoryItems.length > 0 || view.shopItems.length > 0;
    if (hasItemsFeature) {
      inner.appendChild(createEl("hr", "dossier-divider"));
      const invSec = createEl("div", "dossier-section");
      const invTitle = createEl("div", "dossier-section-title");
      invTitle.appendChild(
        createEl("span", undefined, ui("ui.possessions_heading", "Possessions")),
      );
      invTitle.appendChild(
        createEl("span", "dossier-section-meta", String(view.inventoryItems.length)),
      );
      invSec.appendChild(invTitle);

      if (view.inventoryItems.length > 0) {
        const list = createEl("div", "inventory-list");
        for (const item of view.inventoryItems) {
          const row = createEl("div", "inventory-row");
          row.dataset.inventoryItem = item.id;
          const info = createEl("div", "inventory-info");
          const topLine = createEl("div", "inventory-top");
          topLine.appendChild(createEl("span", "inventory-label", item.label));
          topLine.appendChild(createEl("span", "qty-pill", `×${item.qty}`));
          info.appendChild(topLine);
          if (item.description) {
            info.appendChild(createEl("p", "inventory-desc", item.description));
          }
          const itemChips = buildEffectChipsEl(item.statEffects, "compact");
          if (itemChips) {
            info.appendChild(itemChips);
          }
          if (item.disabledReason === "use_condition_failed") {
            const note = createEl(
              "p",
              "item-unavailable-note",
              ui("ui.item.unavailable", "Unavailable right now"),
            );
            note.dataset.itemUnavailable = item.id;
            info.appendChild(note);
          }
          row.appendChild(info);
          if (item.kind === "consumable") {
            const useBtn = createEl("button", "mini-btn accent", ui("ui.use_item", "Use"));
            useBtn.type = "button";
            useBtn.disabled = busy || view.isGameOver || !item.canUse;
            useBtn.dataset.useItem = item.id;
            useBtn.addEventListener(
              "click",
              () => void handleOffStorylet({ kind: "use_item", itemId: item.id }),
            );
            row.appendChild(useBtn);
          }
          list.appendChild(row);
        }
        invSec.appendChild(list);
      } else {
        invSec.appendChild(
          createEl("p", "empty-note", ui("ui.empty_inventory", "No possessions yet.")),
        );
      }
      inner.appendChild(invSec);
    }

    if (view.shopItems.length > 0) {
      inner.appendChild(createEl("hr", "dossier-divider"));
      const shopDrawer = createEl("details", "shop-drawer");
      shopDrawer.dataset.shopDrawer = "true";
      shopDrawer.open = true;
      const summary = createEl("summary", "dossier-section-title");
      summary.appendChild(createEl("span", undefined, ui("ui.shop_heading", "Shop")));
      summary.appendChild(createEl("span", "dossier-section-meta", `${view.remainingItemActions}`));
      shopDrawer.appendChild(summary);

      const shopList = createEl("div", "inventory-list");
      for (const item of view.shopItems) {
        const row = createEl("div", "inventory-row");
        const info = createEl("div", "inventory-info");
        const topLine = createEl("div", "inventory-top");
        topLine.appendChild(createEl("span", "inventory-label", item.label));
        topLine.appendChild(
          createEl("span", "price-pill", `${item.priceAmount} ${item.priceLabel}`),
        );
        info.appendChild(topLine);
        if (item.description) {
          info.appendChild(createEl("p", "inventory-desc", item.description));
        }
        row.appendChild(info);

        const buyBtn = createEl("button", "mini-btn primary", ui("ui.buy_item", "Buy"));
        buyBtn.type = "button";
        buyBtn.disabled = busy || view.isGameOver || !item.canBuy;
        buyBtn.dataset.buyItem = item.id;
        buyBtn.addEventListener(
          "click",
          () => void handleOffStorylet({ kind: "buy_item", itemId: item.id }),
        );
        row.appendChild(buyBtn);
        shopList.appendChild(row);
      }
      shopDrawer.appendChild(shopList);
      inner.appendChild(shopDrawer);
    }

    inner.appendChild(createEl("hr", "dossier-divider"));
    const chronSec = createEl("div", "dossier-section");
    chronSec.appendChild(createEl("div", "dossier-section-title", ui("ui.key_milestones")));
    if (view.milestones.length > 0) {
      const list = createEl("ul", "chronicle-list");
      for (const m of [...view.milestones].reverse()) {
        list.appendChild(createEl("li", "chronicle-item", m));
      }
      chronSec.appendChild(list);
    } else {
      chronSec.appendChild(createEl("p", "empty-note", ui("ui.empty_notes")));
    }
    inner.appendChild(chronSec);

    const foot = createEl("div", "dossier-foot");
    foot.appendChild(
      createEl("span", undefined, `${ui("ui.card.seedPrefix", "#")}${view.state.seed}`),
    );
    inner.appendChild(foot);
    frame.appendChild(inner);
    wrap.appendChild(frame);

    const backBtn = createEl("button", "action-btn primary", ui("ui.nav_story"));
    backBtn.type = "button";
    backBtn.dataset.action = "return-to-story";
    backBtn.addEventListener("click", () => {
      activeTab = "story";
      compendiumOpen = false;
      scheduleFocusTick(0);
      render(session.getView());
    });
    wrap.appendChild(backBtn);
    return wrap;
  }

  function renderLogsView(view: SessionView): HTMLElement {
    const loc = view.locale;
    const allEntries = eventLog.getAll();
    const showFocusFilter = Boolean(view.focusModes) || eventLog.hasKind("focus");
    const showActionFilter =
      view.cast !== undefined ||
      view.shopItems.length > 0 ||
      view.inventoryItems.length > 0 ||
      eventLog.hasKind("action");

    if (logFilter === "focus" && !showFocusFilter) logFilter = "all";
    if (logFilter === "action" && !showActionFilter) logFilter = "all";

    const filtered = eventLog.filter(logFilter);

    const wrap = createEl("section", "logs-view");
    wrap.dataset.logsView = "true";
    wrap.setAttribute("aria-label", logText(loc, "ui.logs.heading", "Event Logs", "บันทึกเหตุการณ์"));

    const header = createEl("div", "logs-header");
    const titleGroup = createEl("div", "logs-title-group");
    titleGroup.appendChild(
      createEl("h1", "logs-title", logText(loc, "ui.logs.heading", "Event Logs", "บันทึกเหตุการณ์")),
    );
    const countPill = createEl("span", "logs-count-pill", String(allEntries.length));
    countPill.dataset.logsCount = String(allEntries.length);
    titleGroup.appendChild(countPill);
    header.appendChild(titleGroup);

    const controls = createEl("div", "logs-controls");
    const copyBtn = createEl(
      "button",
      "mini-btn",
      logsCopied
        ? logText(loc, "ui.logs.copied", "Copied", "คัดลอกแล้ว")
        : logText(loc, "ui.logs.copy", "Copy", "คัดลอก"),
    );
    copyBtn.type = "button";
    copyBtn.disabled = filtered.length === 0;
    copyBtn.dataset.action = "copy-logs";
    copyBtn.addEventListener("click", () => {
      const text = formatLogsPlainText(filtered, view.worldTitle, view.state.seed);
      try {
        void navigator.clipboard?.writeText(text)?.catch(() => {
          // Ignore restricted clipboard environments
        });
      } catch {
        // Ignore restricted clipboard environments
      }
      logsCopied = true;
      if (logsCopyTimerId !== null) window.clearTimeout(logsCopyTimerId);
      logsCopyTimerId = window.setTimeout(() => {
        logsCopyTimerId = null;
        logsCopied = false;
        if (activeTab === "logs") render(session.getView());
      }, 1500);
      render(session.getView());
    });
    controls.appendChild(copyBtn);

    const clearBtn = createEl("button", "mini-btn", logText(loc, "ui.logs.clear", "Clear", "ล้าง"));
    clearBtn.type = "button";
    clearBtn.disabled = allEntries.length === 0;
    clearBtn.dataset.action = "clear-logs";
    clearBtn.addEventListener("click", () => {
      eventLog.clear();
      if (logsCopyTimerId !== null) {
        window.clearTimeout(logsCopyTimerId);
        logsCopyTimerId = null;
      }
      logsCopied = false;
      render(session.getView());
    });
    controls.appendChild(clearBtn);
    header.appendChild(controls);
    wrap.appendChild(header);

    // Filter chips
    const filterRow = createEl("div", "logs-filters");
    filterRow.dataset.logsFilters = "true";
    filterRow.setAttribute("role", "group");
    filterRow.setAttribute(
      "aria-label",
      logText(loc, "ui.logs.filter_label", "Filter logs", "กรองบันทึก"),
    );
    const filterDefs: Array<{ id: GameLogFilter; label: string }> = [
      { id: "all", label: logText(loc, "ui.logs.filter_all", "All", "ทั้งหมด") },
      { id: "story", label: logText(loc, "ui.logs.filter_story", "Story", "เนื้อเรื่อง") },
    ];
    if (showFocusFilter) {
      filterDefs.push({
        id: "focus",
        label: logText(loc, "ui.logs.filter_focus", "Focus", "โฟกัส"),
      });
    }
    if (showActionFilter) {
      filterDefs.push({
        id: "action",
        label: logText(loc, "ui.logs.filter_action", "Actions", "คำสั่ง"),
      });
    }
    filterDefs.push({
      id: "system",
      label: logText(loc, "ui.logs.filter_system", "System", "ระบบ"),
    });

    for (const def of filterDefs) {
      const btn = createEl(
        "button",
        logFilter === def.id ? "logs-filter-btn active" : "logs-filter-btn",
        def.label,
      );
      btn.type = "button";
      btn.dataset.logFilter = def.id;
      btn.setAttribute("aria-pressed", String(logFilter === def.id));
      btn.addEventListener("click", () => {
        logFilter = def.id;
        render(session.getView());
      });
      filterRow.appendChild(btn);
    }
    wrap.appendChild(filterRow);

    // Collapsible live engine state snapshot
    const stateDrawer = createEl("details", "logs-state-drawer");
    stateDrawer.dataset.logsState = "true";
    stateDrawer.open = logsStateOpen;
    stateDrawer.addEventListener("toggle", () => {
      logsStateOpen = stateDrawer.open;
    });
    const stateSummary = createEl("summary", "logs-state-summary");
    stateSummary.appendChild(
      createEl(
        "span",
        "logs-state-summary-title",
        `${logText(loc, "ui.logs.state", "State", "สถานะ")} · #${view.state.seed}`,
      ),
    );
    stateSummary.appendChild(
      createEl(
        "span",
        "logs-state-summary-meta",
        `P${view.phase}·T${view.tick} · ${logText(loc, "ui.logs.flags", "Flags", "แฟล็ก")} ${view.state.flags.length}`,
      ),
    );
    stateDrawer.appendChild(stateSummary);

    const stateBody = createEl("div", "logs-state-body");
    const flagsGroup = createEl("div", "logs-state-group");
    flagsGroup.appendChild(
      createEl("span", "logs-state-label", logText(loc, "ui.logs.flags", "Flags", "แฟล็ก")),
    );
    if (view.state.flags.length === 0) {
      flagsGroup.appendChild(
        createEl("span", "empty-note", logText(loc, "ui.logs.none", "None", "ไม่มี")),
      );
    } else {
      const flagWrap = createEl("div", "logs-tag-row");
      for (const flag of view.state.flags) {
        flagWrap.appendChild(createEl("span", "log-tag", flag));
      }
      flagsGroup.appendChild(flagWrap);
    }
    stateBody.appendChild(flagsGroup);

    if (view.axes.length > 0) {
      const axesGroup = createEl("div", "logs-state-group");
      axesGroup.appendChild(
        createEl("span", "logs-state-label", logText(loc, "ui.logs.axes", "Axes", "แกน")),
      );
      const axisWrap = createEl("div", "logs-tag-row");
      for (const axis of view.axes) {
        axisWrap.appendChild(createEl("span", "log-tag", `${axis.label}: ${axis.value}`));
      }
      axesGroup.appendChild(axisWrap);
      stateBody.appendChild(axesGroup);
    }

    const metaGroup = createEl("div", "logs-state-group");
    metaGroup.appendChild(
      createEl("span", "logs-state-label", logText(loc, "ui.logs.runtime", "Runtime", "รันไทม์")),
    );
    const metaRow = createEl("div", "logs-tag-row");
    metaRow.appendChild(createEl("span", "log-tag", `turn:${view.turn}`));
    metaRow.appendChild(
      createEl("span", "log-tag", `visited:${Object.keys(view.state.visitedStorylets).length}`),
    );
    metaRow.appendChild(createEl("span", "log-tag", `chunks:${view.state.loadedChunkIds.length}`));
    if (view.state.focusTicks !== undefined) {
      metaRow.appendChild(createEl("span", "log-tag", `focusTicks:${view.state.focusTicks}`));
    }
    metaGroup.appendChild(metaRow);
    stateBody.appendChild(metaGroup);

    stateDrawer.appendChild(stateBody);
    wrap.appendChild(stateDrawer);

    // Event feed (newest first)
    const feed = createEl("div", "logs-feed");
    feed.dataset.logsFeed = "true";

    const kindLabels: Record<GameLogKind, string> = {
      session: logText(loc, "ui.logs.kind_session", "Session", "เซสชัน"),
      storylet: logText(loc, "ui.logs.kind_storylet", "Storylet", "เหตุการณ์"),
      choice: logText(loc, "ui.logs.kind_choice", "Choice", "ตัวเลือก"),
      focus: logText(loc, "ui.logs.kind_focus", "Focus", "โฟกัส"),
      action: logText(loc, "ui.logs.kind_action", "Action", "คำสั่ง"),
      ending: logText(loc, "ui.logs.kind_ending", "Ending", "ตอนจบ"),
      system: logText(loc, "ui.logs.kind_system", "System", "ระบบ"),
    };

    if (filtered.length === 0) {
      const empty = createEl(
        "p",
        "logs-empty",
        logText(loc, "ui.logs.empty", "No gameplay events recorded yet.", "ยังไม่มีบันทึกเหตุการณ์"),
      );
      empty.dataset.logsEmpty = "true";
      feed.appendChild(empty);
    } else {
      for (const entry of [...filtered].reverse()) {
        const card = createEl("article", `log-entry kind-${entry.kind}`);
        card.dataset.logKind = entry.kind;
        card.dataset.logId = String(entry.id);

        const meta = createEl("div", "log-entry-meta");
        meta.appendChild(
          createEl("span", `log-kind-pill kind-${entry.kind}`, kindLabels[entry.kind]),
        );
        meta.appendChild(
          createEl("span", "log-pos", `P${entry.phase}·T${entry.tick} · #${entry.turn}`),
        );
        card.appendChild(meta);

        card.appendChild(createEl("h2", "log-entry-title", entry.title));
        if (entry.subtitle) {
          card.appendChild(createEl("p", "log-entry-sub", entry.subtitle));
        }
        if (entry.detail) {
          card.appendChild(createEl("p", "log-entry-detail", entry.detail));
        }

        if (entry.deltas.length > 0) {
          const deltas = createEl("div", "journal-deltas");
          for (const d of entry.deltas) {
            deltas.appendChild(createEl("span", `journal-delta-chip ${d.tone}`, d.label));
          }
          card.appendChild(deltas);
        }

        if (entry.tags.length > 0) {
          const tags = createEl("div", "logs-tag-row");
          for (const tag of entry.tags) {
            tags.appendChild(createEl("span", "log-tag", tag));
          }
          card.appendChild(tags);
        }

        feed.appendChild(card);
      }
    }

    wrap.appendChild(feed);
    return wrap;
  }

  function renderBottomNav(view: SessionView): HTMLElement {
    const hasCast = view.cast !== undefined;
    const nav = createEl("nav", hasCast ? "bottom-nav four-tabs" : "bottom-nav three-tabs");

    const storyTab = createEl(
      "button",
      activeTab === "story" && !compendiumOpen ? "nav-tab active" : "nav-tab",
    );
    storyTab.type = "button";
    storyTab.dataset.tab = "story";
    storyTab.appendChild(createIconSvg(ICON_BOOK, "nav-icon"));
    storyTab.appendChild(createEl("span", undefined, ui("ui.nav_story")));
    storyTab.addEventListener("click", () => {
      activeTab = "story";
      compendiumOpen = false;
      scheduleFocusTick(0);
      render(session.getView());
    });
    nav.appendChild(storyTab);

    if (hasCast) {
      const castTab = createEl(
        "button",
        activeTab === "cast" && !compendiumOpen ? "nav-tab active" : "nav-tab",
      );
      castTab.type = "button";
      castTab.dataset.tab = "cast";
      castTab.appendChild(createIconSvg(ICON_CAST, "nav-icon"));
      castTab.appendChild(createEl("span", undefined, ui("ui.nav_cast", "Cast")));
      castTab.addEventListener("click", () => {
        cancelFocusTimer();
        activeTab = "cast";
        compendiumOpen = false;
        render(session.getView());
      });
      nav.appendChild(castTab);
    }

    const logsTab = createEl(
      "button",
      activeTab === "logs" && !compendiumOpen ? "nav-tab active" : "nav-tab",
    );
    logsTab.type = "button";
    logsTab.dataset.tab = "logs";
    logsTab.appendChild(createIconSvg(ICON_LOGS, "nav-icon"));
    logsTab.appendChild(
      createEl("span", undefined, logText(view.locale, "ui.nav_logs", "Logs", "บันทึก")),
    );
    logsTab.addEventListener("click", () => {
      cancelFocusTimer();
      activeTab = "logs";
      compendiumOpen = false;
      render(session.getView());
    });
    nav.appendChild(logsTab);

    const charTab = createEl(
      "button",
      activeTab === "character" || compendiumOpen ? "nav-tab active" : "nav-tab",
    );
    charTab.type = "button";
    charTab.dataset.tab = "character";
    charTab.appendChild(createIconSvg(ICON_USER, "nav-icon"));
    charTab.appendChild(createEl("span", undefined, ui("ui.nav_character")));
    charTab.addEventListener("click", () => {
      cancelFocusTimer();
      activeTab = "character";
      compendiumOpen = false;
      render(session.getView());
    });
    nav.appendChild(charTab);
    return nav;
  }

  function renderNpcDetailModal(view: SessionView): HTMLElement | null {
    if (!detailNpcId || !view.cast) return null;
    const npc = view.cast.find((n) => n.id === detailNpcId);
    if (!npc) return null;

    const backdrop = createEl("div", "npc-detail-backdrop");
    backdrop.dataset.npcDetailModal = npc.id;
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) {
        detailNpcId = null;
        scheduleFocusTick(0);
        render(session.getView());
      }
    });

    const modal = createEl("div", `npc-detail-modal status-${npc.status}`);
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", npc.name);

    const closeBtn = createEl("button", "npc-detail-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", ui("ui.close", "Close"));
    closeBtn.addEventListener("click", () => {
      detailNpcId = null;
      scheduleFocusTick(0);
      render(session.getView());
    });
    modal.appendChild(closeBtn);

    const portraitBox = createEl("div", `npc-detail-portrait status-${npc.status}`);
    const rigEl =
      npc.characterLayers && npc.characterLayers.length > 0
        ? buildCharacterRigEl(npc.characterLayers, npc.characterCanvas, false)
        : null;
    if (rigEl) {
      portraitBox.appendChild(rigEl);
    } else {
      portraitBox.appendChild(createIconSvg(CATEGORY_ICONS[npc.category], "npc-detail-icon"));
    }
    modal.appendChild(portraitBox);

    const head = createEl("div", "npc-detail-head");
    head.appendChild(createEl("h2", "npc-detail-name", npc.name));
    head.appendChild(createEl("p", "npc-detail-role", npc.role));
    const pills = createEl("div", "npc-detail-pills");
    pills.appendChild(createEl("span", `npc-status-pill ${npc.status}`, npc.status));
    pills.appendChild(createEl("span", "dossier-tag", npc.category));
    if (npc.characterState?.mood) {
      pills.appendChild(createEl("span", "dossier-tag", npc.characterState.mood));
    }
    if (npc.characterState?.ageStage) {
      pills.appendChild(createEl("span", "dossier-tag", npc.characterState.ageStage));
    }
    head.appendChild(pills);
    modal.appendChild(head);

    if (npc.traits.length > 0) {
      const traitRow = createEl("div", "npc-detail-traits");
      for (const trait of npc.traits) {
        traitRow.appendChild(createEl("span", "dossier-tag", trait));
      }
      modal.appendChild(traitRow);
    }

    const affRow = createEl("div", "npc-affinity-row");
    const affBar = createEl("div", "dossier-bar");
    const affFill = createEl("div", "dossier-bar-fill");
    affFill.style.width = `${Math.max(0, Math.min(100, npc.affinity))}%`;
    affBar.appendChild(affFill);
    affRow.appendChild(affBar);
    affRow.appendChild(createEl("span", "npc-affinity-val", `${npc.affinity}/100`));
    modal.appendChild(affRow);

    if (activeTab !== "cast" && view.cast !== undefined) {
      const goCastBtn = createEl(
        "button",
        "action-btn primary",
        ui("ui.view_in_cast", "Open in Cast"),
      );
      goCastBtn.type = "button";
      goCastBtn.addEventListener("click", () => {
        cancelFocusTimer();
        detailNpcId = null;
        activeTab = "cast";
        render(session.getView());
      });
      modal.appendChild(goCastBtn);
    }

    backdrop.appendChild(modal);
    return backdrop;
  }

  function render(view: SessionView): void {
    if (activeTab === "cast" && view.cast === undefined) {
      activeTab = "story";
    }
    document.documentElement.lang = view.locale;
    document.title = view.worldTitle;
    root.dataset.audioMuted = String(audio.isMuted());
    root.dataset.seed = String(view.state.seed);
    if (view.hasAudioAssets) {
      root.dataset.audioBgm = audio.getActiveBgmUrl() ?? "";
    } else {
      delete root.dataset.audioBgm;
    }
    applyThemeTokens(view);

    topLedgerSlot.replaceChildren(renderTopLedger(view));

    if (compendiumOpen) {
      viewportSlot.replaceChildren(renderCompendiumView(view));
    } else if (activeTab === "cast" && view.cast !== undefined) {
      viewportSlot.replaceChildren(renderCastView(view));
    } else if (activeTab === "logs") {
      viewportSlot.replaceChildren(renderLogsView(view));
    } else if (activeTab === "character") {
      viewportSlot.replaceChildren(renderCharacterView(view));
    } else {
      if (viewportSlot.firstElementChild !== storyZoneEl) {
        viewportSlot.replaceChildren(storyZoneEl);
      }
      updateStoryMediaStage(view);
      updateStorySheet(view);
    }

    const nextScreenKey = compendiumOpen
      ? "compendium"
      : activeTab !== "story"
        ? `tab:${activeTab}`
        : `story:${view.ending?.id ?? view.currentStorylet?.id ?? "focus"}`;
    if (lastRenderedScreenKey !== null && nextScreenKey !== lastRenderedScreenKey) {
      viewportSlot.scrollTop = 0;
    }
    lastRenderedScreenKey = nextScreenKey;

    bottomNavSlot.replaceChildren(renderBottomNav(view));

    const detailModal = renderNpcDetailModal(view);
    if (detailModal) {
      modalSlot.replaceChildren(detailModal);
    } else {
      modalSlot.replaceChildren();
    }
  }

  async function handleFocusTick(): Promise<void> {
    if (busy) return;
    cancelFocusTimer();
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
        if (!res.interrupted && res.sfxUrl) {
          audio.playSfx(res.sfxUrl);
        }
        audio.syncScene(res.view);
        trackBadgeTransitions(res.view, true);
        if (res.view.isGameOver) {
          desiredSpeed = "pause";
          detectNewDiscoveries(res.view);
        }
        if (!res.interrupted && !res.view.isGameOver && desiredSpeed !== "pause") {
          scheduleFocusTick(0);
        }
        render(res.view);
      } else {
        desiredSpeed = "pause";
        render(res.view);
      }
    } catch {
      busy = false;
      desiredSpeed = "pause";
      errorMessage = ui("ui.network_error", "Network error.");
      retryHandler = () => handleFocusTick();
      const cur = session.getView();
      eventLog.push({
        kind: "system",
        phase: cur.phase,
        tick: cur.tick,
        turn: cur.turn,
        title: errorMessage,
        tags: ["error", "focus_tick"],
        deltas: [],
      });
      render(cur);
    }
  }

  async function handleChoice(actionId: string): Promise<void> {
    if (busy) return;
    cancelFocusTimer();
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
      trackBadgeTransitions(nextView, true);
      if (nextView.isGameOver) {
        desiredSpeed = "pause";
        detectNewDiscoveries(nextView);
      }
      if (
        nextView.focusModes &&
        !nextView.isGameOver &&
        nextView.currentStorylet === null &&
        desiredSpeed !== "pause"
      ) {
        scheduleFocusTick(CHOOSE_RESUME_GRACE_MS);
      }
      render(nextView);
    } catch {
      busy = false;
      desiredSpeed = "pause";
      errorMessage = ui("ui.network_error", "Network error.");
      retryHandler = () => handleChoice(actionId);
      const cur = session.getView();
      eventLog.push({
        kind: "system",
        phase: cur.phase,
        tick: cur.tick,
        turn: cur.turn,
        title: errorMessage,
        tags: ["error", "choice", actionId],
        deltas: [],
      });
      render(cur);
    }
  }

  async function handleOffStorylet(cmd: OffStoryletCommand): Promise<void> {
    if (busy) return;
    cancelFocusTimer();
    const prevView = session.getView();
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(prevView);
    try {
      const res = await session.dispatchOffStorylet(cmd);
      recordOffStoryletEvent(prevView, cmd, res);
      if (res.ok) {
        trackBadgeTransitions(res.view, true);
        if (cmd.kind === "gift_item") {
          openGiftNpcId = null;
        }
        if (res.view.isGameOver) {
          desiredSpeed = "pause";
          activeTab = "story";
          compendiumOpen = false;
          detectNewDiscoveries(res.view);
          audio.syncScene(res.view);
        }
      }
      busy = false;
      render(res.view);
    } catch {
      busy = false;
      desiredSpeed = "pause";
      errorMessage = ui("ui.network_error", "Network error.");
      const cur = session.getView();
      eventLog.push({
        kind: "system",
        phase: cur.phase,
        tick: cur.tick,
        turn: cur.turn,
        title: errorMessage,
        tags: ["error", cmd.kind],
        deltas: [],
      });
      render(cur);
    }
  }

  async function handleSwitchLocale(lang: string): Promise<void> {
    if (busy) return;
    const prevLocale = session.getView().locale;
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(session.getView());
    try {
      const nextView = await session.switchLocale(lang);
      busy = false;
      if (prevLocale !== nextView.locale) {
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

  async function handleReset(): Promise<void> {
    if (busy) return;
    cancelFocusTimer();
    clearUiTimers();
    desiredSpeed = "pause";
    busy = true;
    errorMessage = null;
    retryHandler = null;
    activeTab = "story";
    compendiumOpen = false;
    activeStatTipId = null;
    openGiftNpcId = null;
    detailNpcId = null;
    lastMediaStageKey = null;
    seedLinkCopied = false;
    transitionBannerText = null;
    newlyDiscoveredEndings.clear();
    newlyDiscoveredArchetypes.clear();
    clearCardCache();
    audio.reset();
    try {
      storage.removeItem(saveKey);
      const nextView = await session.reset(randomSeed());
      busy = false;
      eventLog.clear();
      logsCopied = false;
      snapshotCompendiumKnown(nextView);
      trackBadgeTransitions(nextView, false);
      recordInitialSession(nextView, true);
      audio.syncScene(nextView);
      render(nextView);
    } catch {
      busy = false;
      errorMessage = ui("ui.retry_btn");
      render(session.getView());
    }
  }

  const initialView = session.getView();
  snapshotCompendiumKnown(initialView);
  trackBadgeTransitions(initialView, false);
  recordInitialSession(initialView, false);
  audio.syncScene(initialView);
  render(initialView);
}

void boot();
