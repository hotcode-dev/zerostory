import {
  ChunkLoader,
  DeterministicButtonRouter,
  type Fetcher,
  GameSession,
  type SessionView,
  deriveAvatarSeed,
  getSaveKey,
} from "@zerostory/engine";
import type {
  AvatarAgeStage,
  AvatarAssetManifest,
  AvatarMood,
  AvatarResolvedState,
} from "@zerostory/schema";
import type { AvatarPackModule } from "./avatars/types.ts";
import {
  type AvatarCardSource,
  normalizeCardSurface,
  renderResultCardPng,
  resolveAvatarPackEntryPath,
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
      // Ignore SecurityError / QuotaExceededError in restricted webviews
    }
  }

  removeItem(key: string): void {
    this.memory.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage errors
    }
  }
}

const storage = new SafeStorage();

const browserFetcher: Fetcher = async (url) => {
  const res = await fetch(url);
  return {
    ok: res.ok,
    status: res.status,
    json: () => res.json(),
    text: () => res.text(),
  };
};

function getInitialLocaleParam(): string | undefined {
  const params = new URLSearchParams(window.location.search);
  return params.get("lang") ?? undefined;
}

function getInitialSeedParam(): number {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get("seed");
  if (raw !== null) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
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

function humanizeSlug(slug: string): string {
  return slug
    .replace(/[_-]+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatAgeStage(stage: AvatarAgeStage, isTh: boolean): string {
  const map: Record<AvatarAgeStage, [string, string]> = {
    child: ["Youth", "วัยเยาว์"],
    young: ["Young", "วัยหนุ่มสาว"],
    adult: ["Adult", "วัยผู้ใหญ่"],
    elder: ["Elder", "วัยชรา"],
  };
  return map[stage][isTh ? 1 : 0];
}

function formatMood(mood: AvatarMood, isTh: boolean): string {
  const map: Record<AvatarMood, [string, string]> = {
    neutral: ["Steady", "สงบนิ่ง"],
    happy: ["Bright", "แจ่มใส"],
    stressed: ["Tense", "ตึงเครียด"],
    distressed: ["Strained", "อ่อนล้า"],
    triumphant: ["Triumphant", "รุ่งโรจน์"],
    dead: ["Departed", "จากไป"],
  };
  return map[mood][isTh ? 1 : 0];
}

async function boot(): Promise<void> {
  const rootEl = document.getElementById("app");
  if (!rootEl) {
    return;
  }
  const root: HTMLElement = rootEl;

  root.replaceChildren(createEl("div", "loading-text", "Loading story..."));

  const loader = new ChunkLoader({ fetcher: browserFetcher, baseUrl: "." });
  const session = new GameSession({
    loader,
    router: new DeterministicButtonRouter(),
    seed: getInitialSeedParam(),
    preferredLocale: getInitialLocaleParam(),
  });

  let busy = false;
  let activeTab: "story" | "character" = "story";
  let errorMessage: string | null = null;
  let retryHandler: (() => Promise<void>) | null = null;
  let renderedCardFile: File | null = null;
  let renderedCardUrl: string | null = null;
  let renderedCardEndingId: string | null = null;
  let avatarAsset: AvatarAssetManifest | undefined;
  let avatarWorldHash = "";
  let avatarModulePromise: Promise<AvatarPackModule | null> | null = null;
  let avatarModule: AvatarPackModule | null = null;
  let avatarLoadFailed = false;
  let lastAvatarKey: string | null = null;
  let lastAvatarSvg: string | null = null;
  let lastAvatarDataUri: string | null = null;
  let charGenOpen = false;
  let charGenSeed = 0;
  let charGenMood: AvatarMood = "neutral";
  let lastStatDeltas: Record<string, number> = {};

  const CHAR_GEN_MOODS: AvatarMood[] = ["neutral", "happy", "stressed", "distressed"];

  function randomSeed(): number {
    return (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) & 0x7fffffff || 1;
  }

  function ensureVectorAvatarModule(): Promise<AvatarPackModule | null> {
    if (avatarModule) {
      return Promise.resolve(avatarModule);
    }
    if (avatarLoadFailed || avatarAsset?.mode !== "vector") {
      return Promise.resolve(null);
    }
    if (!avatarModulePromise) {
      const runtimeUrl = new URL(
        `${avatarAsset.scriptPath}?v=${encodeURIComponent(avatarWorldHash)}`,
        window.location.href,
      ).href;
      avatarModulePromise = (import(/* @vite-ignore */ runtimeUrl) as Promise<AvatarPackModule>)
        .then((mod) => {
          avatarModule = mod;
          render(session.getView());
          return mod;
        })
        .catch((err) => {
          avatarLoadFailed = true;
          console.error("[zerostory]", {
            assetKind: "avatar-chunk",
            scriptPath: avatarAsset?.mode === "vector" ? avatarAsset.scriptPath : undefined,
            err,
          });
          render(session.getView());
          return null;
        });
    }
    return avatarModulePromise;
  }

  function getCachedVectorAvatar(
    state: AvatarResolvedState,
  ): { svg: string; dataUri: string } | null {
    if (!avatarModule) return null;
    const key = `${state.seed}:${state.ageStage}:${state.mood}`;
    if (lastAvatarKey === key && lastAvatarSvg && lastAvatarDataUri) {
      return { svg: lastAvatarSvg, dataUri: lastAvatarDataUri };
    }
    try {
      const svg = avatarModule.renderAvatarSvg(state);
      const dataUri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
      lastAvatarKey = key;
      lastAvatarSvg = svg;
      lastAvatarDataUri = dataUri;
      return { svg, dataUri };
    } catch (err) {
      avatarLoadFailed = true;
      console.error("[zerostory]", { assetKind: "avatar-render", state, err });
      return null;
    }
  }

  function buildAvatarImg(
    state: AvatarResolvedState,
    onFail?: () => void,
  ): HTMLImageElement | null {
    if (!avatarAsset || avatarLoadFailed) return null;
    if (avatarAsset.mode === "vector") {
      void ensureVectorAvatarModule();
      const rendered = getCachedVectorAvatar(state);
      if (!rendered) return null;
      const img = createEl("img", "avatar-img");
      img.src = rendered.dataUri;
      img.alt = "";
      return img;
    }
    const relPath = resolveAvatarPackEntryPath(avatarAsset.entries, state.ageStage, state.mood);
    if (!relPath) return null;
    const img = createEl("img", avatarAsset.pixelated ? "avatar-img pixelated" : "avatar-img");
    img.src = `./${relPath}?v=${encodeURIComponent(avatarWorldHash)}`;
    img.alt = "";
    img.addEventListener("error", () => {
      avatarLoadFailed = true;
      onFail?.();
    });
    return img;
  }

  async function resolveCardAvatarSource(
    state: AvatarResolvedState | undefined,
  ): Promise<AvatarCardSource | undefined> {
    if (!state || !avatarAsset || avatarLoadFailed) {
      return undefined;
    }
    if (avatarAsset.mode === "vector") {
      const mod = await ensureVectorAvatarModule();
      if (!mod) return undefined;
      const rendered = getCachedVectorAvatar(state);
      return rendered ? { kind: "svg", svg: rendered.svg } : undefined;
    }
    const relPath = resolveAvatarPackEntryPath(avatarAsset.entries, state.ageStage, state.mood);
    if (!relPath) return undefined;
    return {
      kind: "image",
      url: `./${relPath}?v=${encodeURIComponent(avatarWorldHash)}`,
      pixelated: avatarAsset.pixelated,
    };
  }

  function clearCardCache(): void {
    renderedCardFile = null;
    renderedCardEndingId = null;
    if (renderedCardUrl) {
      URL.revokeObjectURL(renderedCardUrl);
      renderedCardUrl = null;
    }
  }

  function saveCurrentState(view: SessionView): void {
    const key = getSaveKey(view.state.worldHash);
    storage.setItem(key, session.getSerializedState());
  }

  async function prepareResultCard(view: SessionView): Promise<void> {
    const payload = view.resultCardPayload;
    if (!payload) return;
    if (renderedCardEndingId === `${payload.endingId}:${payload.locale}` && renderedCardFile) {
      return;
    }

    try {
      const avatarSource = await resolveCardAvatarSource(payload.avatarState);
      const file = await renderResultCardPng(payload, avatarSource);
      clearCardCache();
      renderedCardFile = file;
      renderedCardEndingId = `${payload.endingId}:${payload.locale}`;
      renderedCardUrl = URL.createObjectURL(file);
      render(session.getView());
    } catch (err) {
      console.error("[zerostory]", {
        assetKind: "card",
        bgTag: payload.bgTag,
        locale: payload.locale,
        err,
      });
      errorMessage = "Could not render result card PNG.";
      render(session.getView());
    }
  }

  function isAtStart(view: SessionView): boolean {
    return view.state.turn === 1 && Object.keys(view.state.visitedStorylets).length === 0;
  }

  function canCustomizeCharacter(view: SessionView): boolean {
    return (
      avatarAsset?.mode === "vector" &&
      Boolean(view.avatarState) &&
      !avatarLoadFailed &&
      !view.isGameOver &&
      isAtStart(view)
    );
  }

  function openCharGen(view: SessionView): void {
    if (!canCustomizeCharacter(view)) return;
    charGenSeed = view.state.seed;
    charGenMood = view.avatarState?.mood ?? "neutral";
    charGenOpen = true;
    render(session.getView());
  }

  function renderTopLedger(view: SessionView, isTh: boolean): HTMLElement {
    const ledger = createEl("header", "top-ledger");

    // Row 1: Identity / World Title + Locale Switcher
    const row1 = createEl("div", "ledger-row");
    const idCluster = createEl("div", "identity-cluster");
    if (view.persona && !view.isGameOver) {
      const personaText = view.persona.subtitle
        ? `${view.persona.displayName} · ${view.persona.subtitle}`
        : view.persona.displayName;
      idCluster.appendChild(createEl("div", "persona-chip", personaText));
      if (view.persona.badge) {
        idCluster.appendChild(createEl("span", "role-pill", view.persona.badge));
      }
    } else {
      idCluster.appendChild(createEl("div", "world-heading", view.worldTitle));
    }
    row1.appendChild(idCluster);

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
      btn.addEventListener("click", () => {
        void handleSwitchLocale(loc);
      });
      localeBar.appendChild(btn);
    }
    row1.appendChild(localeBar);
    ledger.appendChild(row1);

    // Row 2: Phase label + slim arc progress bar + turn tag
    const phaseRow = createEl("div", "phase-row");
    phaseRow.appendChild(createEl("div", "phase-pill", view.uiPhaseLabel));
    const arcTrack = createEl("div", "arc-track");
    const arcFill = createEl("div", "arc-fill");
    const totalTicks = Math.max(1, view.maxPhase * Math.max(1, view.ticksPerPhase));
    const elapsedTicks = (view.phase - 1) * Math.max(1, view.ticksPerPhase) + view.tick;
    const arcPct = view.isGameOver
      ? 100
      : Math.max(4, Math.min(100, (elapsedTicks / totalTicks) * 100));
    arcFill.style.width = `${arcPct}%`;
    arcTrack.appendChild(arcFill);
    phaseRow.appendChild(arcTrack);
    phaseRow.appendChild(
      createEl("span", "turn-tag", isTh ? `เทิร์น ${view.turn}` : `Turn ${view.turn}`),
    );
    ledger.appendChild(phaseRow);

    // Row 3: Ultra-slim horizontal stat strip with inline deltas
    const statsStrip = createEl("div", "stats-strip");
    for (const stat of view.stats) {
      const span = Math.max(1, stat.max - stat.min);
      const pct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
      const isLow = pct <= 25;
      const cell = createEl("div", isLow ? "stat-cell is-low" : "stat-cell");

      const head = createEl("div", "stat-head");
      head.appendChild(createEl("span", "stat-label", stat.label));
      head.appendChild(createEl("span", "stat-value", String(stat.value)));
      cell.appendChild(head);

      const bar = createEl("div", "stat-bar");
      const fill = createEl("div", "stat-fill");
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      cell.appendChild(bar);

      const delta = lastStatDeltas[stat.id];
      if (delta && delta !== 0) {
        const deltaEl = createEl(
          "span",
          delta > 0 ? "stat-delta pos" : "stat-delta neg",
          delta > 0 ? `+${delta}` : String(delta),
        );
        cell.appendChild(deltaEl);
      }

      statsStrip.appendChild(cell);
    }
    ledger.appendChild(statsStrip);

    return ledger;
  }

  function renderStoryView(view: SessionView, isTh: boolean): DocumentFragment {
    const frag = document.createDocumentFragment();

    // Framed 2:1 dark atmospheric stage
    const sceneStage = createEl("div", "scene-stage");
    const bgUrl = view.ending?.bgUrl ?? view.currentStorylet?.bgUrl;
    const bgAsset = view.ending?.bgAsset ?? view.currentStorylet?.bgAsset;
    if (bgUrl) {
      const img = createEl("img", bgAsset?.pixelated ? "scene-svg pixelated" : "scene-svg");
      img.src = bgUrl;
      img.alt = "";
      sceneStage.appendChild(img);
    }

    const stageTop = createEl("div", "stage-top-bar");
    const captionText = view.persona?.subtitle || view.worldTitle;
    stageTop.appendChild(createEl("span", "stage-caption", captionText));
    const charShortcut = createEl("button", "stage-pill-btn", isTh ? "ตัวละคร ›" : "Character ›");
    charShortcut.type = "button";
    charShortcut.dataset.action = "open-character-view";
    charShortcut.addEventListener("click", () => {
      activeTab = "character";
      render(session.getView());
    });
    stageTop.appendChild(charShortcut);
    sceneStage.appendChild(stageTop);

    if (avatarAsset && view.avatarState && !avatarLoadFailed) {
      const canCustomize = canCustomizeCharacter(view);
      const badge = canCustomize
        ? createEl("button", "avatar-badge")
        : createEl("div", "avatar-badge avatar-badge-static");
      if (canCustomize && badge instanceof HTMLButtonElement) {
        badge.type = "button";
        badge.dataset.action = "open-char-gen";
        badge.setAttribute("aria-label", isTh ? "สุ่มตัวละคร" : "Character Generator");
        badge.title = isTh ? "สุ่มตัวละคร" : "Character Generator";
        badge.addEventListener("click", () => openCharGen(view));
      }
      const avatarImg = buildAvatarImg(view.avatarState, () => {
        badge.hidden = true;
      });
      if (avatarImg) {
        badge.appendChild(avatarImg);
      } else if (avatarAsset.mode !== "vector") {
        badge.hidden = true;
      }
      sceneStage.appendChild(badge);
    }
    frag.appendChild(sceneStage);

    // Narrative & choices sheet
    const sheet = createEl("section", "story-sheet");

    if (errorMessage) {
      const banner = createEl("div", "banner");
      banner.appendChild(createEl("span", undefined, errorMessage));
      if (retryHandler) {
        const retryBtn = createEl("button", "banner-btn", isTh ? "ลองใหม่" : "Retry");
        retryBtn.type = "button";
        const handler = retryHandler;
        retryBtn.addEventListener("click", () => {
          void handler();
        });
        banner.appendChild(retryBtn);
      }
      sheet.appendChild(banner);
    }

    if (view.lastOutcomeText) {
      sheet.appendChild(createEl("p", "outcome-note", view.lastOutcomeText));
    }

    if (view.isGameOver && view.ending && view.resultCardPayload) {
      const badge = createEl(
        "span",
        `ending-badge ${view.ending.category}`,
        view.ending.category.toUpperCase(),
      );
      sheet.appendChild(badge);
      sheet.appendChild(createEl("h1", "story-title", view.ending.title));
      sheet.appendChild(createEl("p", "archetype-line", view.resultCardPayload.archetypeTitle));
      sheet.appendChild(createEl("p", "story-body", view.ending.epilogue));

      if (view.resultCardPayload.topMilestones.length > 0) {
        const list = createEl("ul", "milestones-list");
        for (const m of view.resultCardPayload.topMilestones) {
          list.appendChild(createEl("li", undefined, m));
        }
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
      const shareBtn = createEl(
        "button",
        "action-btn primary",
        renderedCardFile
          ? isTh
            ? "แชร์ / บันทึกการ์ดผลลัพธ์"
            : "Share / Save Result Card"
          : isTh
            ? "กำลังสร้างการ์ดผลลัพธ์..."
            : "Preparing Result Card...",
      );
      shareBtn.type = "button";
      shareBtn.disabled = !renderedCardFile;
      shareBtn.dataset.action = "share-card";
      shareBtn.addEventListener("click", () => {
        if (renderedCardFile) {
          shareResultCard(renderedCardFile);
        }
      });
      actions.appendChild(shareBtn);

      const replayBtn = createEl(
        "button",
        "action-btn secondary",
        isTh ? "เล่นใหม่อีกครั้ง" : "Play Again",
      );
      replayBtn.type = "button";
      replayBtn.disabled = busy;
      replayBtn.dataset.action = "play-again";
      replayBtn.addEventListener("click", () => {
        void handleReset();
      });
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
        btn.addEventListener("click", () => {
          void handleChoice(action.id);
        });
        actions.appendChild(btn);
      }
      sheet.appendChild(actions);
    }

    frag.appendChild(sheet);
    return frag;
  }

  function renderCharacterView(view: SessionView, isTh: boolean): HTMLElement {
    const wrap = createEl("section", "character-view");
    wrap.setAttribute("aria-label", isTh ? "ข้อมูลตัวละคร" : "Character Dossier");

    const frame = createEl("div", "dossier-frame");
    const inner = createEl("div", "dossier-inner");

    // Hero row: Portrait + Identity + Tags
    const hero = createEl("div", "dossier-hero");
    const portrait = createEl("div", "dossier-portrait");
    const avatarImg =
      view.avatarState && avatarAsset && !avatarLoadFailed
        ? buildAvatarImg(view.avatarState)
        : null;
    if (avatarImg) {
      portrait.appendChild(avatarImg);
    } else {
      portrait.appendChild(createIconSvg(ICON_USER, "dossier-monogram"));
    }
    hero.appendChild(portrait);

    const idCol = createEl("div", "dossier-id");
    const displayName = view.persona?.displayName ?? view.worldTitle;
    idCol.appendChild(createEl("h1", "dossier-name", displayName));
    if (view.persona?.subtitle) {
      idCol.appendChild(createEl("p", "dossier-subtitle", view.persona.subtitle));
    } else {
      idCol.appendChild(createEl("p", "dossier-subtitle", view.uiPhaseLabel));
    }

    const tags = createEl("div", "dossier-tags");
    if (view.persona?.badge) {
      tags.appendChild(createEl("span", "dossier-tag accent", view.persona.badge));
    }
    if (view.avatarState) {
      tags.appendChild(
        createEl("span", "dossier-tag", formatAgeStage(view.avatarState.ageStage, isTh)),
      );
      tags.appendChild(createEl("span", "dossier-tag", formatMood(view.avatarState.mood, isTh)));
    }
    if (tags.childElementCount > 0) {
      idCol.appendChild(tags);
    }
    hero.appendChild(idCol);
    inner.appendChild(hero);

    if (canCustomizeCharacter(view)) {
      const customBtn = createEl(
        "button",
        "action-btn secondary",
        isTh ? "ปรับแต่ง / สุ่มหน้าตาตัวละคร" : "Customize / Reroll Character",
      );
      customBtn.type = "button";
      customBtn.dataset.action = "open-char-gen";
      customBtn.addEventListener("click", () => openCharGen(view));
      inner.appendChild(customBtn);
    } else if (!view.isGameOver) {
      const rebornBtn = createEl(
        "button",
        "action-btn secondary",
        isTh ? "เกิดใหม่ (เริ่มจากต้น)" : "Reborn / Restart",
      );
      rebornBtn.type = "button";
      rebornBtn.dataset.action = "reborn-restart";
      rebornBtn.disabled = busy;
      rebornBtn.addEventListener("click", () => {
        void handleReset();
      });
      inner.appendChild(rebornBtn);
    }

    inner.appendChild(createEl("hr", "dossier-divider"));

    // Section 1: Detailed Vitals
    const vitalsSec = createEl("div", "dossier-section");
    const vitalsHead = createEl("div", "dossier-section-title");
    vitalsHead.appendChild(createEl("span", undefined, isTh ? "สถานะปัจจุบัน" : "Vitals"));
    vitalsHead.appendChild(createEl("span", "dossier-section-meta", view.uiPhaseLabel));
    vitalsSec.appendChild(vitalsHead);

    const statsList = createEl("div", "dossier-stats");
    for (const stat of view.stats) {
      const span = Math.max(1, stat.max - stat.min);
      const pct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
      const isLow = pct <= 25;
      const row = createEl("div", isLow ? "dossier-stat-row is-low" : "dossier-stat-row");

      const rowHead = createEl("div", "dossier-stat-head");
      rowHead.appendChild(createEl("span", "dossier-stat-label", stat.label));
      const delta = lastStatDeltas[stat.id];
      const deltaSuffix = delta ? ` (${delta > 0 ? `+${delta}` : delta})` : "";
      rowHead.appendChild(
        createEl("span", "dossier-stat-num", `${stat.value} / ${stat.max}${deltaSuffix}`),
      );
      row.appendChild(rowHead);

      const bar = createEl("div", "dossier-bar");
      const fill = createEl("div", "dossier-bar-fill");
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      row.appendChild(bar);
      statsList.appendChild(row);
    }
    vitalsSec.appendChild(statsList);
    inner.appendChild(vitalsSec);

    // Optional Playstyle Axes (shown when any axis is non-zero)
    const activeAxes = Object.entries(view.state.axes).filter(([, v]) => v !== 0);
    if (activeAxes.length > 0) {
      inner.appendChild(createEl("hr", "dossier-divider"));
      const axesSec = createEl("div", "dossier-section");
      const axesHead = createEl("div", "dossier-section-title");
      axesHead.appendChild(createEl("span", undefined, isTh ? "แนวโน้มนิสัย" : "Tendencies"));
      axesSec.appendChild(axesHead);

      const tagGrid = createEl("div", "tag-grid");
      for (const [axisId, val] of activeAxes) {
        const sign = val > 0 ? `+${val}` : String(val);
        tagGrid.appendChild(createEl("span", "item-pill", `${humanizeSlug(axisId)} ${sign}`));
      }
      axesSec.appendChild(tagGrid);
      inner.appendChild(axesSec);
    }

    inner.appendChild(createEl("hr", "dossier-divider"));

    // Section 2: Inventory / Belongings
    const invSec = createEl("div", "dossier-section");
    const invHead = createEl("div", "dossier-section-title");
    invHead.appendChild(createEl("span", undefined, isTh ? "สิ่งของติดตัว" : "Belongings"));
    invHead.appendChild(
      createEl("span", "dossier-section-meta", String(view.state.inventory.length)),
    );
    invSec.appendChild(invHead);

    if (view.state.inventory.length > 0) {
      const tagGrid = createEl("div", "tag-grid");
      for (const item of view.state.inventory) {
        tagGrid.appendChild(createEl("span", "item-pill", humanizeSlug(item)));
      }
      invSec.appendChild(tagGrid);
    } else {
      invSec.appendChild(
        createEl("p", "empty-note", isTh ? "ยังไม่มีสิ่งของติดตัว" : "No items carried yet."),
      );
    }
    inner.appendChild(invSec);

    inner.appendChild(createEl("hr", "dossier-divider"));

    // Section 3: Life Chronicle / Milestones
    const chronSec = createEl("div", "dossier-section");
    const chronHead = createEl("div", "dossier-section-title");
    chronHead.appendChild(createEl("span", undefined, isTh ? "บันทึกชีวิต" : "Life Chronicle"));
    chronHead.appendChild(
      createEl("span", "dossier-section-meta", String(view.state.milestones.length)),
    );
    chronSec.appendChild(chronHead);

    if (view.state.milestones.length > 0) {
      const list = createEl("ul", "chronicle-list");
      for (const m of [...view.state.milestones].reverse()) {
        list.appendChild(createEl("li", "chronicle-item", humanizeSlug(m)));
      }
      chronSec.appendChild(list);
    } else {
      chronSec.appendChild(
        createEl(
          "p",
          "empty-note",
          isTh ? "เรื่องราวสำคัญของชีวิตจะถูกจารึกไว้ที่นี่" : "Major turning points will be recorded here.",
        ),
      );
    }
    inner.appendChild(chronSec);

    inner.appendChild(createEl("hr", "dossier-divider"));

    // Footer metadata
    const visitedCount = Object.keys(view.state.visitedStorylets).length;
    const foot = createEl("div", "dossier-foot");
    foot.appendChild(
      createEl(
        "span",
        undefined,
        isTh ? `เหตุการณ์ที่ผ่าน: ${visitedCount}` : `Scenes lived: ${visitedCount}`,
      ),
    );
    foot.appendChild(createEl("span", undefined, `Seed #${view.state.seed}`));
    inner.appendChild(foot);

    frame.appendChild(inner);
    wrap.appendChild(frame);

    const backBtn = createEl(
      "button",
      "action-btn primary",
      isTh ? "กลับสู่เรื่องราว" : "Return to Story",
    );
    backBtn.type = "button";
    backBtn.dataset.action = "return-to-story";
    backBtn.addEventListener("click", () => {
      activeTab = "story";
      render(session.getView());
    });
    wrap.appendChild(backBtn);

    return wrap;
  }

  function renderBottomNav(isTh: boolean): HTMLElement {
    const nav = createEl("nav", "bottom-nav");
    nav.setAttribute("aria-label", isTh ? "แถบนำทางหลัก" : "Main navigation");

    const storyTab = createEl("button", activeTab === "story" ? "nav-tab active" : "nav-tab");
    storyTab.type = "button";
    storyTab.dataset.tab = "story";
    storyTab.setAttribute("aria-pressed", String(activeTab === "story"));
    storyTab.appendChild(createIconSvg(ICON_BOOK, "nav-icon"));
    storyTab.appendChild(createEl("span", undefined, isTh ? "เรื่องราว" : "Story"));
    storyTab.addEventListener("click", () => {
      if (activeTab !== "story") {
        activeTab = "story";
        render(session.getView());
      }
    });
    nav.appendChild(storyTab);

    const charTab = createEl("button", activeTab === "character" ? "nav-tab active" : "nav-tab");
    charTab.type = "button";
    charTab.dataset.tab = "character";
    charTab.setAttribute("aria-pressed", String(activeTab === "character"));
    charTab.appendChild(createIconSvg(ICON_USER, "nav-icon"));
    charTab.appendChild(createEl("span", undefined, isTh ? "ตัวละคร" : "Character"));
    charTab.addEventListener("click", () => {
      if (activeTab !== "character") {
        activeTab = "character";
        render(session.getView());
      }
    });
    nav.appendChild(charTab);

    return nav;
  }

  function render(view: SessionView): void {
    const isTh = view.locale === "th";
    document.documentElement.lang = view.locale;
    document.title = view.worldTitle;

    if (view.palette && view.palette.length > 0) {
      root.style.setProperty("--bg", normalizeCardSurface(view.palette));
      if (view.palette[1]) {
        root.style.setProperty("--teal", view.palette[1]);
      }
      if (view.palette[2]) {
        root.style.setProperty("--accent", view.palette[2]);
      }
    }

    const fragment = document.createDocumentFragment();
    fragment.appendChild(renderTopLedger(view, isTh));

    const viewport = createEl("div", "viewport-body");
    if (activeTab === "character") {
      viewport.appendChild(renderCharacterView(view, isTh));
    } else {
      viewport.appendChild(renderStoryView(view, isTh));
    }
    fragment.appendChild(viewport);
    fragment.appendChild(renderBottomNav(isTh));

    if (charGenOpen && canCustomizeCharacter(view) && view.avatarState) {
      const backdrop = createEl("div", "char-gen-backdrop");
      const modal = createEl("div", "char-gen-modal");
      modal.setAttribute("role", "dialog");
      modal.setAttribute("aria-modal", "true");
      modal.appendChild(
        createEl("h2", "char-gen-title", isTh ? "สร้างตัวละคร" : "Character Generator"),
      );

      const previewFrame = createEl("div", "char-gen-preview");
      if (avatarModule) {
        try {
          const previewSvg = avatarModule.renderAvatarSvg({
            seed: deriveAvatarSeed(charGenSeed),
            mood: charGenMood,
            ageStage: view.avatarState.ageStage,
          });
          const previewImg = createEl("img", "avatar-img");
          previewImg.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewSvg)}`;
          previewImg.alt = "";
          previewFrame.appendChild(previewImg);
        } catch (err) {
          console.error("[zerostory]", { assetKind: "char-gen-preview", err });
        }
      }
      modal.appendChild(previewFrame);
      modal.appendChild(createEl("div", "char-gen-seed", `Seed #${charGenSeed}`));

      const moodsRow = createEl("div", "char-gen-moods");
      for (const m of CHAR_GEN_MOODS) {
        const chip = createEl(
          "button",
          m === charGenMood ? "char-gen-chip active" : "char-gen-chip",
          formatMood(m, isTh),
        );
        chip.type = "button";
        chip.addEventListener("click", () => {
          charGenMood = m;
          render(session.getView());
        });
        moodsRow.appendChild(chip);
      }
      modal.appendChild(moodsRow);

      const actions = createEl("div", "char-gen-actions");
      const rerollBtn = createEl(
        "button",
        "action-btn secondary",
        isTh ? "สุ่มหน้าใหม่" : "Reroll Character",
      );
      rerollBtn.type = "button";
      rerollBtn.dataset.action = "char-gen-reroll";
      rerollBtn.addEventListener("click", () => {
        charGenSeed = randomSeed();
        render(session.getView());
      });
      actions.appendChild(rerollBtn);

      const row = createEl("div", "char-gen-row");
      const cancelBtn = createEl("button", "action-btn secondary", isTh ? "ยกเลิก" : "Cancel");
      cancelBtn.type = "button";
      cancelBtn.dataset.action = "char-gen-cancel";
      cancelBtn.addEventListener("click", () => {
        charGenOpen = false;
        render(session.getView());
      });
      row.appendChild(cancelBtn);

      const applyBtn = createEl(
        "button",
        "action-btn primary",
        isTh ? "ใช้ตัวละครนี้" : "Use Character",
      );
      applyBtn.type = "button";
      applyBtn.dataset.action = "char-gen-apply";
      applyBtn.addEventListener("click", () => {
        charGenOpen = false;
        void handleApplySeed(charGenSeed);
      });
      row.appendChild(applyBtn);
      actions.appendChild(row);

      modal.appendChild(actions);
      backdrop.appendChild(modal);
      fragment.appendChild(backdrop);
    }

    root.replaceChildren(fragment);
  }

  async function handleChoice(actionId: string): Promise<void> {
    if (busy) return;
    const prevStats: Record<string, number> = {};
    for (const s of session.getView().stats) {
      prevStats[s.id] = s.value;
    }
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(session.getView());
    try {
      const nextView = await session.choose({ kind: "button", actionId });
      const deltas: Record<string, number> = {};
      for (const s of nextView.stats) {
        const diff = s.value - (prevStats[s.id] ?? s.value);
        if (diff !== 0) deltas[s.id] = diff;
      }
      lastStatDeltas = deltas;
      saveCurrentState(nextView);
      busy = false;
      render(nextView);
    } catch {
      busy = false;
      errorMessage = "Network error loading the next chapter.";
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
      errorMessage = `Failed to load locale "${lang}".`;
      retryHandler = null;
      render(session.getView());
    }
  }

  async function handleReset(nextSeed?: number): Promise<void> {
    if (busy) return;
    busy = true;
    errorMessage = null;
    retryHandler = null;
    lastStatDeltas = {};
    activeTab = "story";
    clearCardCache();
    try {
      const current = session.getView();
      storage.removeItem(getSaveKey(current.state.worldHash));
      const nextView = await session.reset(nextSeed ?? randomSeed());
      saveCurrentState(nextView);
      busy = false;
      render(nextView);
    } catch {
      busy = false;
      errorMessage = "Failed to restart session.";
      render(session.getView());
    }
  }

  async function handleApplySeed(nextSeed: number): Promise<void> {
    await handleReset(nextSeed);
  }

  try {
    const initialView = await session.init();
    const manifest = loader.getManifest();
    avatarAsset = manifest.avatarAsset;
    avatarWorldHash = manifest.worldHash;
    const saveKey = getSaveKey(initialView.state.worldHash);
    const savedRaw = storage.getItem(saveKey);
    if (savedRaw) {
      const restoredView = await session.init(savedRaw);
      render(restoredView);
    } else {
      saveCurrentState(initialView);
      render(initialView);
    }
  } catch {
    root.replaceChildren(
      createEl("div", "loading-text", "Failed to load story assets. Please reload."),
    );
  }
}

void boot();
