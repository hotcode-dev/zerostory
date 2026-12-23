import {
  DeterministicButtonRouter,
  type SessionView,
  createGameSession,
  getSaveKey,
} from "@zerostory/engine";
import type {
  AnyCharacterAssetManifest,
  NpcCategory,
  OffStoryletCommand,
  ResolvedCharacterLayer,
} from "@zerostory/schema";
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
const ICON_CAST = [
  "M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M8 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  "M2.5 20a5.5 5.5 0 0 1 11 0",
  "M15 19.5a4.5 4.5 0 0 1 6.5-4",
];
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
  let activeTab: "story" | "cast" | "character" = "story";
  let openGiftNpcId: string | null = null;
  let detailNpcId: string | null = null;
  let errorMessage: string | null = null;
  let retryHandler: (() => Promise<void>) | null = null;
  let renderedCardFile: File | null = null;
  let renderedCardUrl: string | null = null;
  let renderedCardKey: string | null = null;
  let characterFailed = false;

  const ui = (key: string, fallback?: string) => {
    const val = session.translateUi(key);
    return val === key && fallback !== undefined ? fallback : val;
  };
  const audio = createAudioPlayer(storage);
  const randomSeed = () => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) & 0x7fffffff || 1;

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
      url: `${packBase}/${layer.path.replace(/^\/+/, "")}?v=${encodeURIComponent(manifest.worldHash)}`,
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
    for (const stat of view.stats) {
      const isBounded = stat.max !== undefined;
      let cellClass = "stat-cell";
      let fillPct = 0;
      if (isBounded) {
        const span = Math.max(1, (stat.max ?? stat.min + 1) - stat.min);
        fillPct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
        if (fillPct <= 25) cellClass = "stat-cell is-low";
      } else {
        cellClass = "stat-cell stat-unbounded";
      }
      const cell = createEl("div", cellClass);
      cell.dataset.statId = stat.id;
      const head = createEl("div", "stat-head");
      head.appendChild(createEl("span", "stat-label", stat.label));
      head.appendChild(
        createEl(
          "span",
          isBounded ? "stat-value" : "stat-value stat-unbounded-badge",
          isBounded ? String(stat.value) : stat.value.toLocaleString(view.locale),
        ),
      );
      cell.appendChild(head);
      if (isBounded) {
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
        activeTab = "character";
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
      const npcPill = createEl(
        "span",
        "stage-npc-pill",
        `${activeNpc.name} · ${activeNpc.affinity}`,
      );
      npcWrap.appendChild(npcPill);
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
      const npcPill = createEl(
        "span",
        "stage-npc-pill",
        `${activeNpc.name} · ${activeNpc.affinity}`,
      );
      npcWrap.appendChild(npcPill);
      stage.appendChild(npcWrap);
    } else if (hasMcPortrait) {
      const badge = createEl("button", "avatar-badge avatar-badge-static");
      badge.type = "button";
      badge.setAttribute("aria-label", ui("ui.character_btn", "Character"));
      badge.addEventListener("click", () => {
        activeTab = "character";
        render(session.getView());
      });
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
          btn.textContent = labelText;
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
      const isBounded = stat.max !== undefined;
      let pct = 0;
      if (isBounded) {
        const span = Math.max(1, (stat.max ?? stat.min + 1) - stat.min);
        pct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
      }
      const row = createEl(
        "div",
        isBounded && pct <= 25 ? "dossier-stat-row is-low" : "dossier-stat-row",
      );
      const head = createEl("div", "dossier-stat-head");
      head.appendChild(createEl("span", "dossier-stat-label", stat.label));
      head.appendChild(
        createEl(
          "span",
          "dossier-stat-num",
          isBounded ? `${stat.value} / ${stat.max}` : stat.value.toLocaleString(view.locale),
        ),
      );
      row.appendChild(head);
      if (isBounded) {
        const bar = createEl("div", "dossier-bar");
        const fill = createEl("div", "dossier-bar-fill");
        fill.style.width = `${pct}%`;
        bar.appendChild(fill);
        row.appendChild(bar);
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

  function renderBottomNav(view: SessionView): HTMLElement {
    const hasCast = view.cast !== undefined;
    const nav = createEl("nav", hasCast ? "bottom-nav three-tabs" : "bottom-nav");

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

    if (hasCast) {
      const castTab = createEl("button", activeTab === "cast" ? "nav-tab active" : "nav-tab");
      castTab.type = "button";
      castTab.dataset.tab = "cast";
      castTab.appendChild(createIconSvg(ICON_CAST, "nav-icon"));
      castTab.appendChild(createEl("span", undefined, ui("ui.nav_cast", "Cast")));
      castTab.addEventListener("click", () => {
        activeTab = "cast";
        render(session.getView());
      });
      nav.appendChild(castTab);
    }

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

  function renderNpcDetailModal(view: SessionView): HTMLElement | null {
    if (!detailNpcId || !view.cast) return null;
    const npc = view.cast.find((n) => n.id === detailNpcId);
    if (!npc) return null;

    const backdrop = createEl("div", "npc-detail-backdrop");
    backdrop.dataset.npcDetailModal = npc.id;
    backdrop.addEventListener("click", (ev) => {
      if (ev.target === backdrop) {
        detailNpcId = null;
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
    if (activeTab === "cast" && view.cast !== undefined) {
      viewport.appendChild(renderCastView(view));
    } else if (activeTab === "character") {
      viewport.appendChild(renderCharacterView(view));
    } else {
      viewport.appendChild(renderStoryView(view));
    }
    frag.appendChild(viewport);
    frag.appendChild(renderBottomNav(view));
    const detailModal = renderNpcDetailModal(view);
    if (detailModal) frag.appendChild(detailModal);
    root.replaceChildren(frag);
  }

  async function handleChoice(actionId: string): Promise<void> {
    if (busy) return;
    const matchedAction = session.getView().currentStorylet?.actions.find((a) => a.id === actionId);
    audio.playSfx(matchedAction?.sfxUrl);
    busy = true;
    errorMessage = null;
    retryHandler = null;
    openGiftNpcId = null;
    render(session.getView());
    try {
      const nextView = await session.choose({ kind: "button", actionId });
      storage.setItem(saveKey, session.getSerializedState());
      busy = false;
      audio.syncScene(nextView);
      render(nextView);
    } catch {
      busy = false;
      errorMessage = ui("ui.network_error", "Network error.");
      retryHandler = () => handleChoice(actionId);
      render(session.getView());
    }
  }

  async function handleOffStorylet(cmd: OffStoryletCommand): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(session.getView());
    try {
      const res = await session.dispatchOffStorylet(cmd);
      if (res.ok) {
        storage.setItem(saveKey, session.getSerializedState());
        if (cmd.kind === "gift_item") {
          openGiftNpcId = null;
        }
        if (res.view.isGameOver) {
          activeTab = "story";
          audio.syncScene(res.view);
        }
      }
      busy = false;
      render(res.view);
    } catch {
      busy = false;
      errorMessage = ui("ui.network_error", "Network error.");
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
    openGiftNpcId = null;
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
