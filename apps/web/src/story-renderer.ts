import {
  type AutopilotPersonality,
  type CohortPercentileSummary,
  type SessionView,
  isDailyCompleted,
} from "@zerostory/engine";
import type { WorldManifest } from "@zerostory/schema";
import type { AudioPlayer } from "./audio-player.ts";
import {
  ICON_AUDIO_OFF,
  ICON_AUDIO_ON,
  ICON_CHEVRON,
  type RigRendererDeps,
  buildAxesSectionEl,
  buildCharacterRigEl,
  buildEffectChipsEl,
  createEl,
  createIconSvg,
  toCardLayers,
} from "./dom.ts";
import { type FocusSpeed, SPEED_DELAY_MS } from "./focus-scheduler.ts";
import {
  renderAutopilotBar,
  renderBirthRevealCard,
  renderCohortAndParallelLives,
  renderLifeChronicleAccordion,
} from "./life-sim-ui.ts";
import { formatEndingCategory, formatPhaseLabel } from "./preview-i18n.ts";
import {
  type CardShareController,
  buildSeedShareUrl,
  buildWordleShareCaption,
  copyTextToClipboard,
} from "./share-controller.ts";

export interface StoryRenderContext {
  manifest: WorldManifest;
  ui: (key: string, fallback?: string) => string;
  logText: (locale: string, key: string, en: string, th: string) => string;
  rigDeps: RigRendererDeps;
  audio: AudioPlayer;
  cardShare: CardShareController;
  busy: boolean;
  todayIso: string;
  activeStatTipId: string | null;
  errorMessage: string | null;
  retryHandler: (() => Promise<void>) | null;
  desiredSpeed: FocusSpeed;
  isFocusTicking: boolean;
  transitionBannerText: string | null;
  seedLinkCopied: boolean;
  shareCaptionCopied: boolean;
  newlyDiscoveredEndings: ReadonlySet<string>;
  newlyDiscoveredArchetypes: ReadonlySet<string>;
  newlyDiscoveredMilestones: ReadonlySet<string>;
  onToggleAudio: () => void;
  onSwitchLocale: (loc: string) => void;
  onToggleStatTip: (statId: string) => void;
  onOpenCharacter: () => void;
  onOpenNpcDetail: (npcId: string) => void;
  onSelectFocusMode: (modeId: string, label: string) => void;
  onStepFocus: () => void;
  onSelectFocusSpeed: (speed: FocusSpeed) => void;
  onChoice: (actionId: string) => void;
  onOpenCompendium: () => void;
  onCopySeedLink: () => void;
  onCopyShareCaption: () => void;
  onPlayAgain: () => void;
  onStartDaily: () => void;
  onPrepareCard: (view: SessionView) => void;
  birthRevealPending: boolean;
  onBirthBegin: () => void;
  onBirthReroll: () => void;
  autopilotEnabled: boolean;
  autopilotPersonality: AutopilotPersonality;
  onToggleAutopilot: () => void;
  onChangeAutopilotPersonality: (p: AutopilotPersonality) => void;
  cohortSummary: CohortPercentileSummary | null;
  cohortLoading: boolean;
  onPlaySeed: (seed: number) => void;
}

export function renderTopLedger(view: SessionView, ctx: StoryRenderContext): HTMLElement {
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
  if (view.dailyDate) {
    const dailyTag = createEl(
      "span",
      "daily-pill",
      ctx.logText(view.locale, "ui.daily.badge", "Daily", "รายวัน"),
    );
    dailyTag.dataset.dailyBadge = view.dailyDate;
    idCluster.appendChild(dailyTag);
  }
  row1.appendChild(idCluster);

  const controls = createEl("div", "ledger-controls");
  if (view.hasAudioAssets) {
    const muted = ctx.audio.isMuted();
    const muteBtn = createEl("button", muted ? "audio-btn is-muted" : "audio-btn");
    muteBtn.type = "button";
    muteBtn.dataset.action = "toggle-audio";
    muteBtn.dataset.muted = String(muted);
    muteBtn.setAttribute("aria-pressed", String(muted));
    muteBtn.setAttribute("aria-label", muted ? ctx.ui("ui.audio_unmute") : ctx.ui("ui.audio_mute"));
    muteBtn.appendChild(createIconSvg(muted ? ICON_AUDIO_OFF : ICON_AUDIO_ON, "audio-icon"));
    muteBtn.addEventListener("click", ctx.onToggleAudio);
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
    btn.disabled = ctx.busy;
    btn.dataset.locale = loc;
    btn.addEventListener("click", () => ctx.onSwitchLocale(loc));
    localeBar.appendChild(btn);
  }
  controls.appendChild(localeBar);
  row1.appendChild(controls);
  ledger.appendChild(row1);

  const phaseRow = createEl("div", "phase-row");
  if (view.age !== undefined) {
    const agePrefix = ctx.logText(view.locale, "ui.age.label", "Age", "อายุ");
    const ageUnit = ctx.logText(view.locale, "ui.age.unit", "", " ปี");
    const agePill = createEl("div", "phase-pill", `${agePrefix} ${view.age}${ageUnit}`);
    agePill.dataset.ageValue = String(view.age);
    phaseRow.appendChild(agePill);
  } else {
    phaseRow.appendChild(createEl("div", "phase-pill", formatPhaseLabel(view)));
  }
  const arcTrack = createEl("div", "arc-track");
  const arcFill = createEl("div", "arc-fill");
  const totalTicks = Math.max(1, view.maxPhase * Math.max(1, view.ticksPerPhase));
  const elapsedTicks = (view.phase - 1) * Math.max(1, view.ticksPerPhase) + view.tick;
  const pct = view.isGameOver ? 100 : Math.max(4, Math.min(100, (elapsedTicks / totalTicks) * 100));
  arcFill.style.width = `${pct}%`;
  arcTrack.appendChild(arcFill);
  phaseRow.appendChild(arcTrack);
  phaseRow.appendChild(createEl("span", "turn-tag", `${ctx.ui("ui.turn_label")} ${view.turn}`));
  ledger.appendChild(phaseRow);

  const statsStrip = createEl("div", "stats-strip");
  const bindStatTip = (cell: HTMLElement, stat: SessionView["stats"][number]) => {
    if (!stat.description) return;
    cell.classList.add("has-desc");
    if (ctx.activeStatTipId === stat.id) cell.classList.add("is-tip-open");
    cell.setAttribute("role", "button");
    cell.tabIndex = 0;
    cell.title = stat.description;
    cell.setAttribute("aria-label", `${stat.label}: ${stat.description}`);
    cell.setAttribute("aria-expanded", String(ctx.activeStatTipId === stat.id));
    cell.addEventListener("click", () => ctx.onToggleStatTip(stat.id));
    cell.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx.onToggleStatTip(stat.id);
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

  const activeTipStat = ctx.activeStatTipId
    ? (view.stats.find((s) => s.id === ctx.activeStatTipId && Boolean(s.description)) ?? null)
    : null;
  if (activeTipStat?.description) {
    const tipBar = createEl("div", "stat-desc-bar");
    tipBar.dataset.statDescFor = activeTipStat.id;
    tipBar.setAttribute("role", "status");
    tipBar.appendChild(createEl("strong", "stat-desc-title", activeTipStat.label));
    tipBar.appendChild(createEl("span", "stat-desc-text", activeTipStat.description));
    tipBar.addEventListener("click", () => ctx.onToggleStatTip(activeTipStat.id));
    ledger.appendChild(tipBar);
  }
  return ledger;
}

export function computeMediaStageKey(view: SessionView, ctx: StoryRenderContext): string {
  const bgAsset = view.ending?.bgAsset ?? view.currentStorylet?.bgAsset ?? view.idleBgAsset;
  const bgUrl = view.ending?.bgUrl ?? view.currentStorylet?.bgUrl ?? view.idleBgUrl ?? "";
  const mcLayers = toCardLayers(ctx.rigDeps, view.characterLayers) ?? [];
  const mcKey = mcLayers.map((l) => `${l.url}@${l.x ?? 0},${l.y ?? 0}`).join("|");
  const npc = view.activeNpc;
  const npcLayers = npc
    ? (toCardLayers(ctx.rigDeps, npc.characterLayers, npc.characterCanvas, false) ?? [])
    : [];
  const npcKey = npc
    ? `${npc.id}:${npc.status}:${npc.affinity}:${npc.name}:${npcLayers.map((l) => `${l.url}@${l.x ?? 0},${l.y ?? 0}`).join("|")}`
    : "";
  const aspect =
    bgAsset?.kind === "image" && bgAsset.width > 0 && bgAsset.height > 0
      ? `${bgAsset.width}/${bgAsset.height}:${Boolean(bgAsset.pixelated)}`
      : `${ctx.manifest.defaultSceneAspect.width}/${ctx.manifest.defaultSceneAspect.height}`;
  const caption = view.persona?.subtitle || view.worldTitle;
  return [
    bgUrl,
    aspect,
    mcKey,
    npcKey,
    caption,
    ctx.ui("ui.character_btn"),
    view.locale,
    ctx.transitionBannerText ?? "",
  ].join("||");
}

export function renderStoryMediaStage(view: SessionView, ctx: StoryRenderContext): HTMLElement {
  const bgAsset = view.ending?.bgAsset ?? view.currentStorylet?.bgAsset ?? view.idleBgAsset;
  const bgUrl = view.ending?.bgUrl ?? view.currentStorylet?.bgUrl ?? view.idleBgUrl;

  const stage = createEl(
    "div",
    ctx.transitionBannerText ? "scene-stage is-era-shifting" : "scene-stage",
  );
  if (bgAsset?.kind === "image" && bgAsset.width > 0 && bgAsset.height > 0) {
    stage.style.setProperty("--scene-aspect", `${bgAsset.width} / ${bgAsset.height}`);
  } else {
    const aspect = ctx.manifest.defaultSceneAspect;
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
  const charBtn = createEl("button", "stage-pill-btn", ctx.ui("ui.character_btn"));
  charBtn.type = "button";
  charBtn.dataset.action = "open-character-view";
  charBtn.addEventListener("click", ctx.onOpenCharacter);
  stageTop.appendChild(charBtn);
  stage.appendChild(stageTop);

  if (ctx.transitionBannerText) {
    const banner = createEl("div", "era-transition-banner", ctx.transitionBannerText);
    banner.dataset.eraTransition = "true";
    banner.setAttribute("role", "status");
    stage.appendChild(banner);
  }

  const hasMcPortrait = Boolean(
    ctx.rigDeps.characterPack &&
      view.characterLayers &&
      view.characterLayers.length > 0 &&
      !ctx.rigDeps.isCharacterFailed(),
  );
  const activeNpc = view.activeNpc;
  const hasNpcPortrait = Boolean(
    activeNpc?.characterLayers && activeNpc.characterLayers.length > 0,
  );

  if (hasMcPortrait && hasNpcPortrait && activeNpc) {
    const pair = createEl("div", "stage-portrait-pair");
    const mcBtn = createEl("button", "avatar-badge avatar-badge-static pair-mc");
    mcBtn.type = "button";
    mcBtn.setAttribute("aria-label", ctx.ui("ui.character_btn", "Character"));
    mcBtn.addEventListener("click", ctx.onOpenCharacter);
    const mcRig = buildCharacterRigEl(ctx.rigDeps, view.characterLayers);
    if (mcRig) {
      mcBtn.appendChild(mcRig);
      pair.appendChild(mcBtn);
    }

    const npcWrap = createEl("button", `stage-npc-wrap status-${activeNpc.status}`);
    npcWrap.type = "button";
    npcWrap.dataset.action = "open-npc-detail";
    npcWrap.dataset.npcId = activeNpc.id;
    npcWrap.setAttribute("aria-label", `${activeNpc.name} (${activeNpc.role})`);
    npcWrap.addEventListener("click", () => ctx.onOpenNpcDetail(activeNpc.id));
    const npcAvatar = createEl("div", "avatar-badge pair-npc");
    const npcRig = buildCharacterRigEl(
      ctx.rigDeps,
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
    const npcWrap = createEl("button", `stage-npc-wrap stage-npc-solo status-${activeNpc.status}`);
    npcWrap.type = "button";
    npcWrap.dataset.action = "open-npc-detail";
    npcWrap.dataset.npcId = activeNpc.id;
    npcWrap.setAttribute("aria-label", `${activeNpc.name} (${activeNpc.role})`);
    npcWrap.addEventListener("click", () => ctx.onOpenNpcDetail(activeNpc.id));
    const npcAvatar = createEl("div", "avatar-badge pair-npc");
    const npcRig = buildCharacterRigEl(
      ctx.rigDeps,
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
    badge.setAttribute("aria-label", ctx.ui("ui.character_btn", "Character"));
    badge.addEventListener("click", ctx.onOpenCharacter);
    const rigEl = buildCharacterRigEl(ctx.rigDeps, view.characterLayers);
    if (rigEl) {
      badge.appendChild(rigEl);
      stage.appendChild(badge);
    }
  }

  return stage;
}

function renderFocusControls(view: SessionView, ctx: StoryRenderContext): HTMLElement {
  const bar = createEl("div", "focus-bar");
  bar.dataset.focusBar = "true";

  const modesRow = createEl("div", "focus-modes-row");
  const sortedModes = [...(view.focusModes ?? [])].sort(
    (a, b) => Number(b.available) - Number(a.available),
  );
  for (const mode of sortedModes) {
    const btn = createEl("button", mode.active ? "focus-pill active" : "focus-pill");
    btn.type = "button";
    btn.disabled = ctx.busy || !mode.available;
    btn.dataset.focusMode = mode.id;
    btn.setAttribute("aria-pressed", String(mode.active));
    btn.appendChild(createEl("span", "focus-pill-label", mode.label));
    if (mode.available) {
      const chips = buildEffectChipsEl(mode.statEffects, "focus-pill-effects");
      if (chips) btn.appendChild(chips);
    }
    btn.addEventListener("click", () => {
      if (ctx.busy || !mode.available) return;
      ctx.onSelectFocusMode(mode.id, mode.label);
    });
    modesRow.appendChild(btn);
  }
  bar.appendChild(modesRow);

  const speedRow = createEl("div", "focus-speed-row");
  const stepBtn = createEl("button", "speed-btn step-btn", ctx.ui("ui.focus.step", "Step"));
  stepBtn.type = "button";
  stepBtn.disabled = ctx.busy || view.currentStorylet !== null || view.isGameOver;
  stepBtn.dataset.focusStep = "true";
  stepBtn.addEventListener("click", ctx.onStepFocus);
  speedRow.appendChild(stepBtn);

  const speeds: Array<{ id: FocusSpeed; label: string }> = [
    { id: "pause", label: ctx.ui("ui.focus.pause", "Pause") },
    { id: "7s", label: ctx.ui("ui.focus.slow", "7s") },
    { id: "4s", label: ctx.ui("ui.focus.normal", "4s") },
    { id: "2s", label: ctx.ui("ui.focus.fast", "2s") },
  ];
  for (const sp of speeds) {
    const isTicking =
      ctx.desiredSpeed === sp.id && sp.id !== "pause" && ctx.isFocusTicking && !ctx.busy;
    const btn = createEl(
      "button",
      ctx.desiredSpeed === sp.id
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
    btn.setAttribute("aria-pressed", String(ctx.desiredSpeed === sp.id));
    btn.addEventListener("click", () => ctx.onSelectFocusSpeed(sp.id));
    speedRow.appendChild(btn);
  }
  bar.appendChild(speedRow);
  return bar;
}

function renderJournalFeed(view: SessionView, ctx: StoryRenderContext): HTMLElement | null {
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
        `${ctx.ui("ui.phase_label", "Phase")} ${entry.phase} · ${entry.tick}`,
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

export function renderStorySheet(view: SessionView, ctx: StoryRenderContext): HTMLElement {
  const sheet = createEl("section", "story-sheet");
  if (ctx.errorMessage) {
    const banner = createEl("div", "banner");
    banner.appendChild(createEl("span", undefined, ctx.errorMessage));
    if (ctx.retryHandler) {
      const retryBtn = createEl("button", "banner-btn", ctx.ui("ui.retry_btn"));
      retryBtn.type = "button";
      const handler = ctx.retryHandler;
      retryBtn.addEventListener("click", () => void handler());
      banner.appendChild(retryBtn);
    }
    sheet.appendChild(banner);
  }
  const outcomeText =
    view.lastOutcomeText ??
    (view.lastDeflectionReason === "free_text_disabled"
      ? ctx.ui("ui.free_text_disabled")
      : view.lastDeflectionReason === "invalid_action"
        ? ctx.ui("ui.invalid_action")
        : null);
  if (outcomeText) sheet.appendChild(createEl("p", "outcome-note", outcomeText));

  if (view.isGameOver && view.ending) {
    const newBadgeText = ctx.logText(view.locale, "ui.compendium.newBadge", "NEW!", "ใหม่!");
    const badgeRow = createEl("div", "ending-badge-row");
    badgeRow.appendChild(
      createEl(
        "span",
        `ending-badge ${view.ending.category}`,
        formatEndingCategory(view.locale, view.ending.category),
      ),
    );
    if (view.dailyDate) {
      const dailyBadge = createEl(
        "span",
        "daily-pill",
        `${ctx.logText(view.locale, "ui.daily.badge", "Daily", "รายวัน")} · ${view.dailyDate}`,
      );
      dailyBadge.dataset.dailyBadge = view.dailyDate;
      badgeRow.appendChild(dailyBadge);
    }
    if (ctx.newlyDiscoveredEndings.has(view.ending.id)) {
      const newPill = createEl("span", "new-discovery-badge", newBadgeText);
      newPill.dataset.newDiscovery = "ending";
      badgeRow.appendChild(newPill);
    }
    sheet.appendChild(badgeRow);
    sheet.appendChild(createEl("h1", "story-title", view.ending.title));
    const archTitle = view.ending.archetype?.title ?? ctx.ui("ui.default_archetype");
    const archLine = createEl("p", "archetype-line", archTitle);
    if (view.ending.archetype?.id && ctx.newlyDiscoveredArchetypes.has(view.ending.archetype.id)) {
      const archNew = createEl("span", "new-discovery-badge inline", newBadgeText);
      archNew.dataset.newDiscovery = "archetype";
      archLine.appendChild(archNew);
    }
    sheet.appendChild(archLine);
    sheet.appendChild(createEl("p", "story-body", view.ending.epilogue));
    if (view.ending.topMilestones.length > 0) {
      const list = createEl("ul", "milestones-list");
      view.ending.topMilestones.forEach((m, i) => {
        const li = createEl("li", undefined, m);
        const msId = view.ending?.topMilestoneIds[i];
        if (msId && ctx.newlyDiscoveredMilestones.has(msId)) {
          const msNew = createEl("span", "new-discovery-badge inline", newBadgeText);
          msNew.dataset.newDiscovery = "milestone";
          li.appendChild(msNew);
        }
        list.appendChild(li);
      });
      sheet.appendChild(list);
    }
    const endingAxesEl = buildAxesSectionEl(view.axes, {
      heading: ctx.logText(view.locale, "ui.axes_heading", "Personality Compass", "เข็มทิศบุคลิก"),
      balancedLabel: ctx.logText(view.locale, "ui.axis_balanced", "Balanced", "สมดุล"),
      compact: true,
    });
    if (endingAxesEl) sheet.appendChild(endingAxesEl);
    const cardUrl = ctx.cardShare.getUrl();
    if (cardUrl) {
      const preview = createEl("img", "card-preview");
      preview.src = cardUrl;
      preview.alt = view.ending.title;
      preview.dataset.cardReady = "true";
      sheet.appendChild(preview);
    }
    const actions = createEl("div", "actions-list");
    const shareBtn = createEl("button", "action-btn primary", ctx.ui("ui.share_btn"));
    shareBtn.type = "button";
    shareBtn.disabled = !ctx.cardShare.getFile();
    shareBtn.dataset.action = "share-card";
    shareBtn.addEventListener("click", () => ctx.cardShare.share());
    actions.appendChild(shareBtn);

    const copyCaptionBtn = createEl(
      "button",
      "action-btn secondary",
      ctx.shareCaptionCopied
        ? ctx.logText(
            view.locale,
            "ui.share.captionCopied",
            "Copied Share Text!",
            "คัดลอกข้อความแชร์แล้ว!",
          )
        : ctx.logText(view.locale, "ui.share.copyCaption", "Copy Share Text", "คัดลอกข้อความแชร์"),
    );
    copyCaptionBtn.type = "button";
    copyCaptionBtn.dataset.action = "copy-share-text";
    copyCaptionBtn.dataset.copied = String(ctx.shareCaptionCopied);
    copyCaptionBtn.addEventListener("click", () => {
      const shareUrl = buildSeedShareUrl(view);
      copyTextToClipboard(buildWordleShareCaption(view, shareUrl));
      ctx.onCopyShareCaption();
    });
    actions.appendChild(copyCaptionBtn);

    const copySeedBtn = createEl(
      "button",
      "action-btn secondary",
      ctx.seedLinkCopied
        ? ctx.logText(
            view.locale,
            "ui.seed.linkCopied",
            `Copied #${view.state.seed} link!`,
            `คัดลอกลิงก์ #${view.state.seed} แล้ว!`,
          )
        : ctx.logText(
            view.locale,
            "ui.seed.copyLink",
            `Copy #${view.state.seed} Challenge Link`,
            `คัดลอกลิงก์ท้าดวล #${view.state.seed}`,
          ),
    );
    copySeedBtn.type = "button";
    copySeedBtn.dataset.action = "copy-seed-link";
    copySeedBtn.dataset.copied = String(ctx.seedLinkCopied);
    copySeedBtn.addEventListener("click", () => {
      copyTextToClipboard(buildSeedShareUrl(view));
      ctx.onCopySeedLink();
    });
    actions.appendChild(copySeedBtn);

    if (!view.dailyDate) {
      const dailyDone = isDailyCompleted(view.compendium, ctx.todayIso);
      const dailyLabel = ctx.logText(
        view.locale,
        "ui.daily.play",
        "Daily Challenge",
        "ชาเลนจ์รายวัน",
      );
      const dailyDoneLabel = ctx.logText(view.locale, "ui.daily.completed", "Completed", "พิชิตแล้ว");
      const dailyBtn = createEl(
        "button",
        "action-btn secondary",
        dailyDone ? `${dailyLabel} · ${dailyDoneLabel}` : dailyLabel,
      );
      dailyBtn.type = "button";
      dailyBtn.disabled = ctx.busy;
      dailyBtn.dataset.action = "start-daily";
      dailyBtn.addEventListener("click", ctx.onStartDaily);
      actions.appendChild(dailyBtn);
    }

    const compBtn = createEl(
      "button",
      "action-btn secondary",
      ctx.ui("ui.compendium.title", "Compendium"),
    );
    compBtn.type = "button";
    compBtn.dataset.action = "open-compendium";
    compBtn.addEventListener("click", ctx.onOpenCompendium);
    actions.appendChild(compBtn);

    const replayBtn = createEl("button", "action-btn secondary", ctx.ui("ui.play_again_btn"));
    replayBtn.type = "button";
    replayBtn.disabled = ctx.busy;
    replayBtn.dataset.action = "play-again";
    replayBtn.addEventListener("click", ctx.onPlayAgain);
    actions.appendChild(replayBtn);
    sheet.appendChild(actions);
    const chronicleEl = renderLifeChronicleAccordion(view, ctx.logText);
    if (chronicleEl) sheet.appendChild(chronicleEl);
    sheet.appendChild(
      renderCohortAndParallelLives(view, ctx.cohortSummary, ctx.cohortLoading, ctx.logText, {
        onPlaySeed: ctx.onPlaySeed,
      }),
    );
    ctx.onPrepareCard(view);
  } else if (ctx.birthRevealPending) {
    sheet.appendChild(
      renderBirthRevealCard(view, ctx.logText, {
        onBegin: ctx.onBirthBegin,
        onReroll: ctx.onBirthReroll,
        onStartDaily: ctx.onStartDaily,
        busy: ctx.busy,
      }),
    );
  } else if (view.currentStorylet) {
    sheet.appendChild(
      renderAutopilotBar(view.locale, ctx.autopilotEnabled, ctx.autopilotPersonality, ctx.logText, {
        onToggle: ctx.onToggleAutopilot,
        onChangePersonality: ctx.onChangeAutopilotPersonality,
      }),
    );
    sheet.appendChild(createEl("h1", "story-title", view.currentStorylet.title));
    sheet.appendChild(createEl("p", "story-body", view.currentStorylet.body));
    const actions = createEl("div", "actions-list");
    for (const action of view.currentStorylet.actions) {
      const btn = createEl("button", "action-btn");
      btn.type = "button";
      btn.disabled = ctx.busy;
      btn.dataset.actionId = action.id;
      const content = createEl("span", "action-btn-content");
      content.appendChild(createEl("span", "action-btn-label", action.label));
      const chips = buildEffectChipsEl(
        action.statEffects,
        "action-btn-effects",
        action.itemEffects,
      );
      if (chips) content.appendChild(chips);
      btn.appendChild(content);
      btn.appendChild(createIconSvg(ICON_CHEVRON, "action-btn-chevron"));
      btn.addEventListener("click", () => ctx.onChoice(action.id));
      actions.appendChild(btn);
    }
    sheet.appendChild(actions);
    if (view.focusModes) {
      sheet.appendChild(renderFocusControls(view, ctx));
    }
  } else if (view.focusModes) {
    sheet.appendChild(renderFocusControls(view, ctx));
    const feed = renderJournalFeed(view, ctx);
    if (feed) sheet.appendChild(feed);
  }

  return sheet;
}
