import { type SessionView, isDailyCompleted } from "@zerostory/engine";
import type { OffStoryletCommand } from "@zerostory/schema";
import {
  CATEGORY_ICONS,
  ICON_USER,
  type RigRendererDeps,
  buildAxesSectionEl,
  buildCharacterRigEl,
  buildEffectChipsEl,
  createEl,
  createIconSvg,
} from "./dom.ts";
import {
  type GameEventLog,
  type GameLogFilter,
  type GameLogKind,
  formatLogsPlainText,
} from "./event-log.ts";
import { formatPhaseLabel } from "./preview-i18n.ts";
import { copyTextToClipboard } from "./share-controller.ts";

export interface CastShopContext {
  ui: (key: string, fallback?: string) => string;
  logText: (locale: string, key: string, en: string, th: string) => string;
  rigDeps: RigRendererDeps;
  busy: boolean;
  todayIso: string;
  openGiftNpcId: string | null;
  detailNpcId: string | null;
  activeTab: "story" | "cast" | "logs" | "character";
  onToggleGiftDrawer: (npcId: string) => void;
  onOpenNpcDetail: (npcId: string) => void;
  onCloseNpcDetail: () => void;
  onGoCastTab: () => void;
  onOffStorylet: (cmd: OffStoryletCommand) => void;
  onOpenCompendium: () => void;
  onReset: () => void;
  onStartDaily: () => void;
  onReturnToStory: () => void;
}

export function renderCastView(view: SessionView, ctx: CastShopContext): HTMLElement {
  const wrap = createEl("section", "cast-view");
  wrap.setAttribute("aria-label", ctx.ui("ui.cast_heading", "Cast & Bonds"));

  const header = createEl("div", "cast-header");
  header.appendChild(createEl("h1", "cast-title", ctx.ui("ui.cast_heading", "Cast & Bonds")));
  const budgetBadge = createEl(
    "span",
    "cast-budget-pill",
    `${ctx.ui("ui.cast_budget", "Social Actions")}: ${view.remainingSocialActions}`,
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
      ctx.ui("ui.cast.empty", "No companions are available here right now."),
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
        ? buildCharacterRigEl(ctx.rigDeps, npc.characterLayers, npc.characterCanvas, false)
        : null;
    if (npcRig) {
      const portraitBtn = createEl("button", `npc-portrait-btn status-${npc.status}`);
      portraitBtn.type = "button";
      portraitBtn.dataset.action = "open-npc-detail";
      portraitBtn.dataset.npcId = npc.id;
      portraitBtn.setAttribute("aria-label", `${npc.name} details`);
      portraitBtn.addEventListener("click", () => ctx.onOpenNpcDetail(npc.id));
      portraitBtn.appendChild(npcRig);
      top.appendChild(portraitBtn);
    } else {
      const badge = createEl("button", `npc-badge cat-${npc.category}`);
      badge.type = "button";
      badge.dataset.action = "open-npc-detail";
      badge.dataset.npcId = npc.id;
      badge.setAttribute("aria-label", `${npc.name} details`);
      badge.addEventListener("click", () => ctx.onOpenNpcDetail(npc.id));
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
        btn.disabled = ctx.busy || view.isGameOver || !action.available;
        btn.dataset.castAction = action.id;
        btn.dataset.npcId = npc.id;
        const labelText =
          action.cooldownRemainingPhases && action.cooldownRemainingPhases > 0
            ? `${action.label} (${ctx.ui("ui.cooldown_label", "Cooldown")} ${action.cooldownRemainingPhases})`
            : action.label;
        btn.appendChild(createEl("span", "mini-btn-label", labelText));
        const chips = buildEffectChipsEl(action.statEffects, "compact");
        if (chips) btn.appendChild(chips);
        btn.addEventListener("click", () =>
          ctx.onOffStorylet({ kind: "cast_action", npcId: npc.id, actionId: action.id }),
        );
        actionsRow.appendChild(btn);
      }

      if (ownedGifts.length > 0) {
        const giftToggle = createEl(
          "button",
          "mini-btn accent",
          ctx.ui("ui.give_gift", "Give Gift"),
        );
        giftToggle.type = "button";
        giftToggle.disabled = ctx.busy || view.isGameOver || !npc.canGift;
        giftToggle.dataset.action = "toggle-gift-drawer";
        giftToggle.dataset.npcId = npc.id;
        giftToggle.addEventListener("click", () => ctx.onToggleGiftDrawer(npc.id));
        actionsRow.appendChild(giftToggle);
      }
      card.appendChild(actionsRow);

      if (ctx.openGiftNpcId === npc.id && ownedGifts.length > 0) {
        const drawer = createEl("div", "gift-drawer");
        drawer.dataset.giftDrawer = npc.id;
        for (const gift of ownedGifts) {
          const giftBtn = createEl("button", "mini-btn");
          giftBtn.type = "button";
          giftBtn.disabled = ctx.busy || view.isGameOver || !npc.canGift;
          giftBtn.dataset.giftItem = gift.id;
          giftBtn.dataset.npcId = npc.id;
          giftBtn.textContent = `${gift.label} (×${gift.qty})`;
          giftBtn.addEventListener("click", () =>
            ctx.onOffStorylet({ kind: "gift_item", npcId: npc.id, itemId: gift.id }),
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

export function renderCharacterView(view: SessionView, ctx: CastShopContext): HTMLElement {
  const wrap = createEl("section", "character-view");
  wrap.setAttribute("aria-label", ctx.ui("ui.dossier_heading"));
  const frame = createEl("div", "dossier-frame");
  const inner = createEl("div", "dossier-inner");

  const hero = createEl("div", "dossier-hero");
  const portrait = createEl("div", "dossier-portrait");
  const img = buildCharacterRigEl(ctx.rigDeps, view.characterLayers);
  portrait.appendChild(img ?? createIconSvg(ICON_USER, "dossier-monogram"));
  hero.appendChild(portrait);

  const idCol = createEl("div", "dossier-id");
  idCol.appendChild(createEl("h1", "dossier-name", view.persona?.displayName ?? view.worldTitle));
  idCol.appendChild(
    createEl("p", "dossier-subtitle", view.persona?.subtitle ?? formatPhaseLabel(view)),
  );
  const tags = createEl("div", "dossier-tags");
  if (view.persona?.badge)
    tags.appendChild(createEl("span", "dossier-tag accent", view.persona.badge));
  if (view.characterState) {
    tags.appendChild(
      createEl("span", "dossier-tag", ctx.ui(`ui.age.${view.characterState.ageStage}`)),
    );
    tags.appendChild(
      createEl("span", "dossier-tag", ctx.ui(`ui.mood.${view.characterState.mood}`)),
    );
  }
  if (tags.childElementCount > 0) idCol.appendChild(tags);
  hero.appendChild(idCol);
  inner.appendChild(hero);

  const compBtn = createEl(
    "button",
    "action-btn secondary",
    `${ctx.ui("ui.compendium.title", "Compendium")} (${view.compendium.endings.unlockedCount}/${view.compendium.endings.totalCount})`,
  );
  compBtn.type = "button";
  compBtn.dataset.action = "open-compendium";
  compBtn.addEventListener("click", ctx.onOpenCompendium);
  inner.appendChild(compBtn);

  const dailyDone = isDailyCompleted(view.compendium, ctx.todayIso);
  const dailyLabel = ctx.logText(view.locale, "ui.daily.play", "Daily Challenge", "ชาเลนจ์รายวัน");
  const dailyDoneLabel = ctx.logText(view.locale, "ui.daily.completed", "Completed", "พิชิตแล้ว");
  const dailyBtn = createEl(
    "button",
    "action-btn secondary",
    dailyDone ? `${dailyLabel} · ${dailyDoneLabel}` : dailyLabel,
  );
  dailyBtn.type = "button";
  dailyBtn.dataset.action = "start-daily";
  dailyBtn.dataset.dailyCompleted = String(dailyDone);
  dailyBtn.disabled = ctx.busy;
  dailyBtn.addEventListener("click", ctx.onStartDaily);
  inner.appendChild(dailyBtn);

  if (!view.isGameOver) {
    const rebornBtn = createEl("button", "action-btn secondary", ctx.ui("ui.play_again_btn"));
    rebornBtn.type = "button";
    rebornBtn.dataset.action = "reborn-restart";
    rebornBtn.disabled = ctx.busy;
    rebornBtn.addEventListener("click", ctx.onReset);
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

  const axesEl = buildAxesSectionEl(view.axes, {
    heading: ctx.logText(view.locale, "ui.axes_heading", "Personality Compass", "เข็มทิศบุคลิก"),
    balancedLabel: ctx.logText(view.locale, "ui.axis_balanced", "Balanced", "สมดุล"),
  });
  if (axesEl) {
    inner.appendChild(createEl("hr", "dossier-divider"));
    inner.appendChild(axesEl);
  }

  const hasItemsFeature = view.inventoryItems.length > 0 || view.shopItems.length > 0;
  if (hasItemsFeature) {
    inner.appendChild(createEl("hr", "dossier-divider"));
    const invSec = createEl("div", "dossier-section");
    const invTitle = createEl("div", "dossier-section-title");
    invTitle.appendChild(
      createEl("span", undefined, ctx.ui("ui.possessions_heading", "Possessions")),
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
        if (itemChips) info.appendChild(itemChips);
        if (item.disabledReason === "use_condition_failed") {
          const note = createEl(
            "p",
            "item-unavailable-note",
            ctx.ui("ui.item.unavailable", "Unavailable right now"),
          );
          note.dataset.itemUnavailable = item.id;
          info.appendChild(note);
        }
        row.appendChild(info);
        if (item.kind === "consumable") {
          const useBtn = createEl("button", "mini-btn accent", ctx.ui("ui.use_item", "Use"));
          useBtn.type = "button";
          useBtn.disabled = ctx.busy || view.isGameOver || !item.canUse;
          useBtn.dataset.useItem = item.id;
          useBtn.addEventListener("click", () =>
            ctx.onOffStorylet({ kind: "use_item", itemId: item.id }),
          );
          row.appendChild(useBtn);
        }
        list.appendChild(row);
      }
      invSec.appendChild(list);
    } else {
      invSec.appendChild(
        createEl("p", "empty-note", ctx.ui("ui.empty_inventory", "No possessions yet.")),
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
    summary.appendChild(createEl("span", undefined, ctx.ui("ui.shop_heading", "Shop")));
    summary.appendChild(createEl("span", "dossier-section-meta", `${view.remainingItemActions}`));
    shopDrawer.appendChild(summary);

    const shopList = createEl("div", "inventory-list");
    for (const item of view.shopItems) {
      const row = createEl("div", "inventory-row");
      const info = createEl("div", "inventory-info");
      const topLine = createEl("div", "inventory-top");
      topLine.appendChild(createEl("span", "inventory-label", item.label));
      topLine.appendChild(createEl("span", "price-pill", `${item.priceAmount} ${item.priceLabel}`));
      info.appendChild(topLine);
      if (item.description) {
        info.appendChild(createEl("p", "inventory-desc", item.description));
      }
      row.appendChild(info);

      const buyBtn = createEl("button", "mini-btn primary", ctx.ui("ui.buy_item", "Buy"));
      buyBtn.type = "button";
      buyBtn.disabled = ctx.busy || view.isGameOver || !item.canBuy;
      buyBtn.dataset.buyItem = item.id;
      buyBtn.addEventListener("click", () =>
        ctx.onOffStorylet({ kind: "buy_item", itemId: item.id }),
      );
      row.appendChild(buyBtn);
      shopList.appendChild(row);
    }
    shopDrawer.appendChild(shopList);
    inner.appendChild(shopDrawer);
  }

  inner.appendChild(createEl("hr", "dossier-divider"));
  const chronSec = createEl("div", "dossier-section");
  chronSec.appendChild(createEl("div", "dossier-section-title", ctx.ui("ui.key_milestones")));
  if (view.milestones.length > 0) {
    const list = createEl("ul", "chronicle-list");
    for (const m of [...view.milestones].reverse()) {
      list.appendChild(createEl("li", "chronicle-item", m));
    }
    chronSec.appendChild(list);
  } else {
    chronSec.appendChild(createEl("p", "empty-note", ctx.ui("ui.empty_notes")));
  }
  inner.appendChild(chronSec);

  const foot = createEl("div", "dossier-foot");
  foot.appendChild(
    createEl("span", undefined, `${ctx.ui("ui.card.seedPrefix", "#")}${view.state.seed}`),
  );
  if (view.dailyDate) {
    foot.appendChild(
      createEl(
        "span",
        "daily-pill",
        `${ctx.logText(view.locale, "ui.daily.badge", "Daily", "รายวัน")} · ${view.dailyDate}`,
      ),
    );
  }
  inner.appendChild(foot);
  frame.appendChild(inner);
  wrap.appendChild(frame);

  const backBtn = createEl("button", "action-btn primary", ctx.ui("ui.nav_story"));
  backBtn.type = "button";
  backBtn.dataset.action = "return-to-story";
  backBtn.addEventListener("click", ctx.onReturnToStory);
  wrap.appendChild(backBtn);
  return wrap;
}

export function renderNpcDetailModal(view: SessionView, ctx: CastShopContext): HTMLElement | null {
  if (!ctx.detailNpcId || !view.cast) return null;
  const npc = view.cast.find((n) => n.id === ctx.detailNpcId);
  if (!npc) return null;

  const backdrop = createEl("div", "npc-detail-backdrop");
  backdrop.dataset.npcDetailModal = npc.id;
  backdrop.addEventListener("click", (ev) => {
    if (ev.target === backdrop) ctx.onCloseNpcDetail();
  });

  const modal = createEl("div", `npc-detail-modal status-${npc.status}`);
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  modal.setAttribute("aria-label", npc.name);

  const closeBtn = createEl("button", "npc-detail-close", "×");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", ctx.ui("ui.close", "Close"));
  closeBtn.addEventListener("click", ctx.onCloseNpcDetail);
  modal.appendChild(closeBtn);

  const portraitBox = createEl("div", `npc-detail-portrait status-${npc.status}`);
  const rigEl =
    npc.characterLayers && npc.characterLayers.length > 0
      ? buildCharacterRigEl(ctx.rigDeps, npc.characterLayers, npc.characterCanvas, false)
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

  if (ctx.activeTab !== "cast" && view.cast !== undefined) {
    const goCastBtn = createEl(
      "button",
      "action-btn primary",
      ctx.ui("ui.view_in_cast", "Open in Cast"),
    );
    goCastBtn.type = "button";
    goCastBtn.addEventListener("click", ctx.onGoCastTab);
    modal.appendChild(goCastBtn);
  }

  backdrop.appendChild(modal);
  return backdrop;
}

export interface LogsViewContext {
  logText: (locale: string, key: string, en: string, th: string) => string;
  eventLog: GameEventLog;
  logFilter: GameLogFilter;
  logsStateOpen: boolean;
  logsCopied: boolean;
  onFilterChange: (next: GameLogFilter) => void;
  onToggleStateOpen: (open: boolean) => void;
  onCopyLogs: () => void;
  onClearLogs: () => void;
}

export function renderLogsView(view: SessionView, ctx: LogsViewContext): HTMLElement {
  const loc = view.locale;
  const allEntries = ctx.eventLog.getAll();
  const showFocusFilter = Boolean(view.focusModes) || ctx.eventLog.hasKind("focus");
  const showActionFilter =
    view.cast !== undefined ||
    view.shopItems.length > 0 ||
    view.inventoryItems.length > 0 ||
    ctx.eventLog.hasKind("action");

  let activeFilter = ctx.logFilter;
  if (activeFilter === "focus" && !showFocusFilter) activeFilter = "all";
  if (activeFilter === "action" && !showActionFilter) activeFilter = "all";

  const filtered = ctx.eventLog.filter(activeFilter);

  const wrap = createEl("section", "logs-view");
  wrap.dataset.logsView = "true";
  wrap.setAttribute("aria-label", ctx.logText(loc, "ui.logs.heading", "Event Logs", "บันทึกเหตุการณ์"));

  const header = createEl("div", "logs-header");
  const titleGroup = createEl("div", "logs-title-group");
  titleGroup.appendChild(
    createEl("h1", "logs-title", ctx.logText(loc, "ui.logs.heading", "Event Logs", "บันทึกเหตุการณ์")),
  );
  const countPill = createEl("span", "logs-count-pill", String(allEntries.length));
  countPill.dataset.logsCount = String(allEntries.length);
  titleGroup.appendChild(countPill);
  header.appendChild(titleGroup);

  const controls = createEl("div", "logs-controls");
  const copyBtn = createEl(
    "button",
    "mini-btn",
    ctx.logsCopied
      ? ctx.logText(loc, "ui.logs.copied", "Copied", "คัดลอกแล้ว")
      : ctx.logText(loc, "ui.logs.copy", "Copy", "คัดลอก"),
  );
  copyBtn.type = "button";
  copyBtn.disabled = filtered.length === 0;
  copyBtn.dataset.action = "copy-logs";
  copyBtn.addEventListener("click", () => {
    copyTextToClipboard(formatLogsPlainText(filtered, view.worldTitle, view.state.seed));
    ctx.onCopyLogs();
  });
  controls.appendChild(copyBtn);

  const clearBtn = createEl(
    "button",
    "mini-btn",
    ctx.logText(loc, "ui.logs.clear", "Clear", "ล้าง"),
  );
  clearBtn.type = "button";
  clearBtn.disabled = allEntries.length === 0;
  clearBtn.dataset.action = "clear-logs";
  clearBtn.addEventListener("click", ctx.onClearLogs);
  controls.appendChild(clearBtn);
  header.appendChild(controls);
  wrap.appendChild(header);

  const filterRow = createEl("div", "logs-filters");
  filterRow.dataset.logsFilters = "true";
  filterRow.setAttribute("role", "group");
  filterRow.setAttribute(
    "aria-label",
    ctx.logText(loc, "ui.logs.filter_label", "Filter logs", "กรองบันทึก"),
  );
  const filterDefs: Array<{ id: GameLogFilter; label: string }> = [
    { id: "all", label: ctx.logText(loc, "ui.logs.filter_all", "All", "ทั้งหมด") },
    { id: "story", label: ctx.logText(loc, "ui.logs.filter_story", "Story", "เนื้อเรื่อง") },
  ];
  if (showFocusFilter) {
    filterDefs.push({
      id: "focus",
      label: ctx.logText(loc, "ui.logs.filter_focus", "Focus", "โฟกัส"),
    });
  }
  if (showActionFilter) {
    filterDefs.push({
      id: "action",
      label: ctx.logText(loc, "ui.logs.filter_action", "Actions", "คำสั่ง"),
    });
  }
  filterDefs.push({
    id: "system",
    label: ctx.logText(loc, "ui.logs.filter_system", "System", "ระบบ"),
  });

  for (const def of filterDefs) {
    const btn = createEl(
      "button",
      activeFilter === def.id ? "logs-filter-btn active" : "logs-filter-btn",
      def.label,
    );
    btn.type = "button";
    btn.dataset.logFilter = def.id;
    btn.setAttribute("aria-pressed", String(activeFilter === def.id));
    btn.addEventListener("click", () => ctx.onFilterChange(def.id));
    filterRow.appendChild(btn);
  }
  wrap.appendChild(filterRow);

  const stateDrawer = createEl("details", "logs-state-drawer");
  stateDrawer.dataset.logsState = "true";
  stateDrawer.open = ctx.logsStateOpen;
  stateDrawer.addEventListener("toggle", () => ctx.onToggleStateOpen(stateDrawer.open));
  const stateSummary = createEl("summary", "logs-state-summary");
  stateSummary.appendChild(
    createEl(
      "span",
      "logs-state-summary-title",
      `${ctx.logText(loc, "ui.logs.state", "State", "สถานะ")} · #${view.state.seed}`,
    ),
  );
  stateSummary.appendChild(
    createEl(
      "span",
      "logs-state-summary-meta",
      `P${view.phase}·T${view.tick} · ${ctx.logText(loc, "ui.logs.flags", "Flags", "แฟล็ก")} ${view.state.flags.length}`,
    ),
  );
  stateDrawer.appendChild(stateSummary);

  const stateBody = createEl("div", "logs-state-body");
  const flagsGroup = createEl("div", "logs-state-group");
  flagsGroup.appendChild(
    createEl("span", "logs-state-label", ctx.logText(loc, "ui.logs.flags", "Flags", "แฟล็ก")),
  );
  if (view.state.flags.length === 0) {
    flagsGroup.appendChild(
      createEl("span", "empty-note", ctx.logText(loc, "ui.logs.none", "None", "ไม่มี")),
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
      createEl("span", "logs-state-label", ctx.logText(loc, "ui.logs.axes", "Axes", "แกน")),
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
    createEl("span", "logs-state-label", ctx.logText(loc, "ui.logs.runtime", "Runtime", "รันไทม์")),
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

  const feed = createEl("div", "logs-feed");
  feed.dataset.logsFeed = "true";

  const kindLabels: Record<GameLogKind, string> = {
    session: ctx.logText(loc, "ui.logs.kind_session", "Session", "เซสชัน"),
    storylet: ctx.logText(loc, "ui.logs.kind_storylet", "Storylet", "เหตุการณ์"),
    choice: ctx.logText(loc, "ui.logs.kind_choice", "Choice", "ตัวเลือก"),
    focus: ctx.logText(loc, "ui.logs.kind_focus", "Focus", "โฟกัส"),
    action: ctx.logText(loc, "ui.logs.kind_action", "Action", "คำสั่ง"),
    ending: ctx.logText(loc, "ui.logs.kind_ending", "Ending", "ตอนจบ"),
    system: ctx.logText(loc, "ui.logs.kind_system", "System", "ระบบ"),
  };

  if (filtered.length === 0) {
    const empty = createEl(
      "p",
      "logs-empty",
      ctx.logText(loc, "ui.logs.empty", "No gameplay events recorded yet.", "ยังไม่มีบันทึกเหตุการณ์"),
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
      if (entry.subtitle) card.appendChild(createEl("p", "log-entry-sub", entry.subtitle));
      if (entry.detail) card.appendChild(createEl("p", "log-entry-detail", entry.detail));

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
