import {
  DeterministicButtonRouter,
  type SessionView,
  createGameSession,
  getSaveKey,
} from "@zerostory/engine";
import type { AnyCharacterAssetManifest, ResolvedCharacterLayer } from "@zerostory/schema";
import { createAudioPlayer } from "./audio-player.ts";
import {
  type CharacterCardLayer,
  normalizeCardSurface,
  renderResultCardPng,
  shareResultCard,
} from "./card-renderer.ts";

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

function getPackBaseUrl(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="zerostory-pack-base"]');
  return (meta?.content?.trim() || ".").replace(/\/+$/, "") || ".";
}

function getParam(name: string): string | undefined {
  return new URLSearchParams(window.location.search).get(name) ?? undefined;
}

function getInitialSeedParam(): number {
  const raw = getParam("seed");
  if (raw !== undefined) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return Date.now() & 0x7fffffff;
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
const ICON_CHEVRON = ["M9 6l6 6-6 6"];
const ICON_AUDIO_ON = [
  "M11 5L6 9H2v6h4l5 4V5z",
  "M15.54 8.46a5 5 0 0 1 0 7.07",
  "M19.07 4.93a10 10 0 0 1 0 14.14",
];
const ICON_AUDIO_OFF = ["M11 5L6 9H2v6h4l5 4V5z", "M23 9l-6 6", "M17 9l6 6"];

async function boot(): Promise<void> {
  const rootEl = document.getElementById("app");
  if (!rootEl) return;
  const root: HTMLElement = rootEl;
  root.replaceChildren(createEl("div", "loading-text", "Loading..."));

  const packBase = getPackBaseUrl();
  const preferredLocale = getParam("lang");
  const seed = getInitialSeedParam();

  let created: Awaited<ReturnType<typeof createGameSession>>;
  try {
    created = await createGameSession({
      packUrl: packBase,
      router: new DeterministicButtonRouter(),
      seed,
      preferredLocale,
      storage,
    });
  } catch {
    root.replaceChildren(createEl("div", "loading-text", "Failed to load world pack."));
    return;
  }

  const { session } = created;
  const loader = session.getLoader();
  const manifest = loader.getManifest();
  const characterPack: AnyCharacterAssetManifest | null = loader.getCharacterPack();
  const saveKey = getSaveKey(manifest.slug ?? manifest.worldHash);
  const savedRaw = storage.getItem(saveKey);
  if (savedRaw) {
    await session.init(savedRaw);
  } else {
    storage.setItem(saveKey, session.getSerializedState());
  }

  let busy = false;
  let activeTab: "story" | "character" = "story";
  let errorMessage: string | null = null;
  let retryHandler: (() => Promise<void>) | null = null;
  let renderedCardFile: File | null = null;
  let renderedCardUrl: string | null = null;
  let renderedCardKey: string | null = null;
  let characterFailed = false;

  const ui = (key: string) => session.translateUi(key);
  const audio = createAudioPlayer(storage);
  const randomSeed = () => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) & 0x7fffffff || 1;

  function toCardLayers(layers?: ResolvedCharacterLayer[]): CharacterCardLayer[] | undefined {
    if (!characterPack || characterFailed || !layers || layers.length === 0) return undefined;
    const canvasW = characterPack.schemaVersion === 2 ? characterPack.canvas.width : undefined;
    const canvasH = characterPack.schemaVersion === 2 ? characterPack.canvas.height : undefined;
    return layers.map((layer) => ({
      url: `${packBase}/${layer.path.replace(/^\/+/, "")}?v=${encodeURIComponent(manifest.worldHash)}`,
      pixelated: layer.pixelated,
      x: layer.x,
      y: layer.y,
      canvasWidth: canvasW,
      canvasHeight: canvasH,
    }));
  }

  function buildCharacterRigEl(layers?: ResolvedCharacterLayer[]): HTMLElement | null {
    const cardLayers = toCardLayers(layers);
    if (!cardLayers || cardLayers.length === 0) return null;
    if (cardLayers.length === 1 && cardLayers[0]?.x === 0 && cardLayers[0]?.y === 0) {
      const only = cardLayers[0];
      const img = createEl("img", only.pixelated ? "avatar-img pixelated" : "avatar-img");
      img.src = only.url;
      img.alt = "";
      img.addEventListener("error", () => {
        characterFailed = true;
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
    const key = `${payload.endingId}:${payload.locale}`;
    if (renderedCardKey === key && renderedCardFile) return;
    try {
      const characterSource = toCardLayers(payload.characterLayers);
      const file = await renderResultCardPng(payload, characterSource);
      clearCardCache();
      renderedCardFile = file;
      renderedCardKey = key;
      renderedCardUrl = URL.createObjectURL(file);
      render(session.getView());
    } catch {
      errorMessage = ui("ui.card_error");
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
    for (const stat of view.stats) {
      const span = Math.max(1, stat.max - stat.min);
      const fillPct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
      const cell = createEl("div", fillPct <= 25 ? "stat-cell is-low" : "stat-cell");
      const head = createEl("div", "stat-head");
      head.appendChild(createEl("span", "stat-label", stat.label));
      head.appendChild(createEl("span", "stat-value", String(stat.value)));
      cell.appendChild(head);
      const bar = createEl("div", "stat-bar");
      const fill = createEl("div", "stat-fill");
      fill.style.width = `${fillPct}%`;
      bar.appendChild(fill);
      cell.appendChild(bar);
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
      statsStrip.appendChild(cell);
    }
    ledger.appendChild(statsStrip);
    return ledger;
  }

  function renderStoryView(view: SessionView): DocumentFragment {
    const frag = document.createDocumentFragment();
    const bgAsset = view.ending?.bgAsset ?? view.currentStorylet?.bgAsset;
    const bgUrl = view.ending?.bgUrl ?? view.currentStorylet?.bgUrl;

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
      activeTab = "character";
      render(session.getView());
    });
    stageTop.appendChild(charBtn);
    stage.appendChild(stageTop);

    if (
      characterPack &&
      view.characterLayers &&
      view.characterLayers.length > 0 &&
      !characterFailed
    ) {
      const badge = createEl("div", "avatar-badge avatar-badge-static");
      const rigEl = buildCharacterRigEl(view.characterLayers);
      if (rigEl) {
        badge.appendChild(rigEl);
        stage.appendChild(badge);
      }
    }
    frag.appendChild(stage);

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
      sheet.appendChild(
        createEl(
          "span",
          `ending-badge ${view.ending.category}`,
          view.ending.category.toUpperCase(),
        ),
      );
      sheet.appendChild(createEl("h1", "story-title", view.ending.title));
      sheet.appendChild(createEl("p", "archetype-line", view.resultCardPayload.archetypeTitle));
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
        btn.appendChild(createEl("span", undefined, action.label));
        btn.appendChild(createIconSvg(ICON_CHEVRON, "action-btn-chevron"));
        btn.addEventListener("click", () => void handleChoice(action.id));
        actions.appendChild(btn);
      }
      sheet.appendChild(actions);
    }

    frag.appendChild(sheet);
    return frag;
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
      const span = Math.max(1, stat.max - stat.min);
      const pct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
      const row = createEl("div", pct <= 25 ? "dossier-stat-row is-low" : "dossier-stat-row");
      const head = createEl("div", "dossier-stat-head");
      head.appendChild(createEl("span", "dossier-stat-label", stat.label));
      head.appendChild(createEl("span", "dossier-stat-num", `${stat.value} / ${stat.max}`));
      row.appendChild(head);
      const bar = createEl("div", "dossier-bar");
      const fill = createEl("div", "dossier-bar-fill");
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      row.appendChild(bar);
      statsList.appendChild(row);
    }
    inner.appendChild(statsList);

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
    foot.appendChild(createEl("span", undefined, `Seed #${view.state.seed}`));
    inner.appendChild(foot);
    frame.appendChild(inner);
    wrap.appendChild(frame);

    const backBtn = createEl("button", "action-btn primary", ui("ui.nav_story"));
    backBtn.type = "button";
    backBtn.dataset.action = "return-to-story";
    backBtn.addEventListener("click", () => {
      activeTab = "story";
      render(session.getView());
    });
    wrap.appendChild(backBtn);
    return wrap;
  }

  function renderBottomNav(): HTMLElement {
    const nav = createEl("nav", "bottom-nav");
    const storyTab = createEl("button", activeTab === "story" ? "nav-tab active" : "nav-tab");
    storyTab.type = "button";
    storyTab.dataset.tab = "story";
    storyTab.appendChild(createIconSvg(ICON_BOOK, "nav-icon"));
    storyTab.appendChild(createEl("span", undefined, ui("ui.nav_story")));
    storyTab.addEventListener("click", () => {
      activeTab = "story";
      render(session.getView());
    });
    nav.appendChild(storyTab);

    const charTab = createEl("button", activeTab === "character" ? "nav-tab active" : "nav-tab");
    charTab.type = "button";
    charTab.dataset.tab = "character";
    charTab.appendChild(createIconSvg(ICON_USER, "nav-icon"));
    charTab.appendChild(createEl("span", undefined, ui("ui.nav_character")));
    charTab.addEventListener("click", () => {
      activeTab = "character";
      render(session.getView());
    });
    nav.appendChild(charTab);
    return nav;
  }

  function render(view: SessionView): void {
    document.documentElement.lang = view.locale;
    document.title = view.worldTitle;
    root.dataset.audioMuted = String(audio.isMuted());
    if (view.hasAudioAssets) {
      root.dataset.audioBgm = audio.getActiveBgmUrl() ?? "";
    } else {
      delete root.dataset.audioBgm;
    }
    if (view.palette && view.palette.length > 0) {
      root.style.setProperty("--bg", normalizeCardSurface(view.palette));
      if (view.palette[1]) root.style.setProperty("--teal", view.palette[1]);
      if (view.palette[2]) root.style.setProperty("--accent", view.palette[2]);
    }
    const frag = document.createDocumentFragment();
    frag.appendChild(renderTopLedger(view));
    const viewport = createEl("div", "viewport-body");
    viewport.appendChild(
      activeTab === "character" ? renderCharacterView(view) : renderStoryView(view),
    );
    frag.appendChild(viewport);
    frag.appendChild(renderBottomNav());
    root.replaceChildren(frag);
  }

  async function handleChoice(actionId: string): Promise<void> {
    if (busy) return;
    const matchedAction = session.getView().currentStorylet?.actions.find((a) => a.id === actionId);
    audio.playSfx(matchedAction?.sfxUrl);
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(session.getView());
    try {
      const nextView = await session.choose({ kind: "button", actionId });
      storage.setItem(saveKey, session.getSerializedState());
      busy = false;
      audio.syncScene(nextView);
      render(nextView);
    } catch {
      busy = false;
      errorMessage = ui("ui.network_error");
      retryHandler = () => handleChoice(actionId);
      render(session.getView());
    }
  }

  async function handleSwitchLocale(lang: string): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(session.getView());
    try {
      const nextView = await session.switchLocale(lang);
      busy = false;
      render(nextView);
    } catch {
      busy = false;
      errorMessage = `Locale "${lang}"`;
      render(session.getView());
    }
  }

  async function handleReset(): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = null;
    retryHandler = null;
    activeTab = "story";
    clearCardCache();
    audio.reset();
    try {
      storage.removeItem(saveKey);
      const nextView = await session.reset(randomSeed());
      storage.setItem(saveKey, session.getSerializedState());
      busy = false;
      audio.syncScene(nextView);
      render(nextView);
    } catch {
      busy = false;
      errorMessage = ui("ui.retry_btn");
      render(session.getView());
    }
  }

  const initialView = session.getView();
  audio.syncScene(initialView);
  render(initialView);
}

void boot();
