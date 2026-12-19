import {
  ChunkLoader,
  DeterministicButtonRouter,
  type Fetcher,
  GameSession,
  type SessionView,
  deriveAvatarSeed,
  getSaveKey,
} from "@zerostory/engine";
import type { AvatarAssetManifest, AvatarMood, AvatarResolvedState } from "@zerostory/schema";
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

  function render(view: SessionView): void {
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

    // Unobstructed 2:1 top scene stage (zero scrim, zero floating controls)
    const sceneStage = createEl("div", "scene-stage");
    const bgUrl = view.ending?.bgUrl ?? view.currentStorylet?.bgUrl;
    const bgAsset = view.ending?.bgAsset ?? view.currentStorylet?.bgAsset;
    if (bgUrl) {
      const img = createEl("img", bgAsset?.pixelated ? "scene-svg pixelated" : "scene-svg");
      img.src = bgUrl;
      img.alt = "";
      sceneStage.appendChild(img);
    }

    if (avatarAsset && view.avatarState && !avatarLoadFailed) {
      const canCustomize = avatarAsset.mode === "vector" && !view.isGameOver;
      const badge = canCustomize
        ? createEl("button", "avatar-badge")
        : createEl("div", "avatar-badge avatar-badge-static");
      if (canCustomize && badge instanceof HTMLButtonElement) {
        badge.type = "button";
        badge.dataset.action = "open-char-gen";
        badge.setAttribute("aria-label", view.locale === "th" ? "สุ่มตัวละคร" : "Character Generator");
        badge.title = view.locale === "th" ? "สุ่มตัวละคร" : "Character Generator";
        badge.addEventListener("click", () => {
          charGenSeed = view.state.seed;
          charGenMood = view.avatarState?.mood ?? "neutral";
          charGenOpen = true;
          render(session.getView());
        });
      }
      if (avatarAsset.mode === "vector") {
        void ensureVectorAvatarModule();
        const rendered = getCachedVectorAvatar(view.avatarState);
        if (rendered) {
          const avatarImg = createEl("img", "avatar-img");
          avatarImg.src = rendered.dataUri;
          avatarImg.alt = "";
          badge.appendChild(avatarImg);
        }
      } else {
        const relPath = resolveAvatarPackEntryPath(
          avatarAsset.entries,
          view.avatarState.ageStage,
          view.avatarState.mood,
        );
        if (relPath) {
          const avatarImg = createEl(
            "img",
            avatarAsset.pixelated ? "avatar-img pixelated" : "avatar-img",
          );
          avatarImg.src = `./${relPath}?v=${encodeURIComponent(avatarWorldHash)}`;
          avatarImg.alt = "";
          avatarImg.addEventListener("error", () => {
            avatarLoadFailed = true;
            badge.hidden = true;
          });
          badge.appendChild(avatarImg);
        } else {
          badge.hidden = true;
        }
      }
      sceneStage.appendChild(badge);
    }
    fragment.appendChild(sceneStage);

    // Solid bottom play panel (HUD + storylet/ending + choices)
    const playPanel = createEl("div", "play-panel");

    // HUD inside solid bottom panel
    const hud = createEl("header", "hud");
    const hudTop = createEl("div", "hud-top");
    hudTop.appendChild(createEl("div", "phase-pill", view.uiPhaseLabel));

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
    hudTop.appendChild(localeBar);
    hud.appendChild(hudTop);

    if (view.persona && !view.isGameOver) {
      const personaText = view.persona.subtitle
        ? `${view.persona.displayName} · ${view.persona.subtitle}`
        : view.persona.displayName;
      hud.appendChild(createEl("div", "persona-chip", personaText));
    }

    const statsRow = createEl("div", "stats-row");
    for (const stat of view.stats) {
      const chip = createEl("div", "stat-chip");
      const head = createEl("div", "stat-head");
      head.appendChild(createEl("span", undefined, stat.label));
      head.appendChild(createEl("span", "stat-value", String(stat.value)));
      chip.appendChild(head);

      const bar = createEl("div", "stat-bar");
      const fill = createEl("div", "stat-fill");
      const span = Math.max(1, stat.max - stat.min);
      const pct = Math.max(0, Math.min(100, ((stat.value - stat.min) / span) * 100));
      fill.style.width = `${pct}%`;
      bar.appendChild(fill);
      chip.appendChild(bar);
      statsRow.appendChild(chip);
    }
    hud.appendChild(statsRow);
    playPanel.appendChild(hud);

    // Error / retry banner
    if (errorMessage) {
      const banner = createEl("div", "banner");
      banner.appendChild(createEl("span", undefined, errorMessage));
      if (retryHandler) {
        const retryBtn = createEl(
          "button",
          "banner-btn",
          view.locale === "th" ? "ลองใหม่" : "Retry",
        );
        retryBtn.type = "button";
        const handler = retryHandler;
        retryBtn.addEventListener("click", () => {
          void handler();
        });
        banner.appendChild(retryBtn);
      }
      playPanel.appendChild(banner);
    }

    // Main Card Panel
    const panel = createEl("section", "card-panel");

    if (view.lastOutcomeText) {
      panel.appendChild(createEl("p", "outcome-note", view.lastOutcomeText));
    }

    if (view.isGameOver && view.ending && view.resultCardPayload) {
      const badge = createEl(
        "span",
        `ending-badge ${view.ending.category}`,
        view.ending.category.toUpperCase(),
      );
      panel.appendChild(badge);
      panel.appendChild(createEl("h1", "story-title", view.ending.title));
      panel.appendChild(createEl("p", "archetype-line", view.resultCardPayload.archetypeTitle));
      panel.appendChild(createEl("p", "story-body", view.ending.epilogue));

      if (view.resultCardPayload.topMilestones.length > 0) {
        const list = createEl("ul", "milestones-list");
        for (const m of view.resultCardPayload.topMilestones) {
          list.appendChild(createEl("li", undefined, m));
        }
        panel.appendChild(list);
      }

      if (renderedCardUrl) {
        const preview = createEl("img", "card-preview");
        preview.src = renderedCardUrl;
        preview.alt = view.ending.title;
        preview.dataset.cardReady = "true";
        panel.appendChild(preview);
      }

      const actions = createEl("div", "actions-list");
      const shareBtn = createEl(
        "button",
        "action-btn primary",
        renderedCardFile
          ? view.locale === "th"
            ? "แชร์ / บันทึกการ์ดผลลัพธ์"
            : "Share / Save Result Card"
          : view.locale === "th"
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
        view.locale === "th" ? "เล่นใหม่อีกครั้ง" : "Play Again",
      );
      replayBtn.type = "button";
      replayBtn.disabled = busy;
      replayBtn.dataset.action = "play-again";
      replayBtn.addEventListener("click", () => {
        void handleReset();
      });
      actions.appendChild(replayBtn);
      panel.appendChild(actions);

      void prepareResultCard(view);
    } else if (view.currentStorylet) {
      panel.appendChild(createEl("h1", "story-title", view.currentStorylet.title));
      panel.appendChild(createEl("p", "story-body", view.currentStorylet.body));

      const actions = createEl("div", "actions-list");
      for (const action of view.currentStorylet.actions) {
        const btn = createEl("button", "action-btn", action.label);
        btn.type = "button";
        btn.disabled = busy;
        btn.dataset.actionId = action.id;
        btn.addEventListener("click", () => {
          void handleChoice(action.id);
        });
        actions.appendChild(btn);
      }
      panel.appendChild(actions);
    }

    playPanel.appendChild(panel);
    fragment.appendChild(playPanel);

    if (charGenOpen && avatarAsset?.mode === "vector" && view.avatarState && !avatarLoadFailed) {
      const isTh = view.locale === "th";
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
          m,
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
    busy = true;
    errorMessage = null;
    retryHandler = null;
    render(session.getView());
    try {
      const nextView = await session.choose({ kind: "button", actionId });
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
    // Load manifest first via init; restore save if present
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
