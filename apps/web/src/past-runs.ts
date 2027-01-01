import type {
  ArchivedRunView,
  MemorialEntryView,
  RunArchiveRecord,
  RunArchiveState,
} from "@zerostory/engine";
import { RUN_ARCHIVE_VERSION, findRunArchive } from "@zerostory/engine";
import { createEl } from "./dom.ts";
import { formatPhaseLabel } from "./preview-i18n.ts";

export interface PastRunRow {
  seed: number;
  endingTitle: string;
  endedAt: number;
  finalPhase: number;
  finalTurn: number;
  hasArchive: boolean;
  hasSlides: boolean;
}

/**
 * Build Past Runs list rows from the engine-localized memorial log, annotated
 * with archive/slide availability using the engine's own archive matcher.
 *
 * `archivedRuns` is the `RunArchiveRecord[]` returned by
 * `GameSession.getArchivedRuns()` (which returns `.runs` directly, not the
 * wrapped state). `findRunArchive` expects a `RunArchiveState` (`{ v, runs }`),
 * so the record array is wrapped into a state literal here — one pinned
 * resolution, no raw-array/type mismatch at the call site.
 */
export function buildPastRunRows(
  memorialLog: readonly MemorialEntryView[],
  archivedRuns: readonly RunArchiveRecord[],
): PastRunRow[] {
  const archives: RunArchiveState = { v: RUN_ARCHIVE_VERSION, runs: [...archivedRuns] };
  return memorialLog.map((entry) => {
    const matched = findRunArchive(archives, {
      seed: entry.seed,
      endingId: entry.endingId,
      endedAt: entry.endedAt,
      finalPhase: entry.finalPhase,
      finalTurn: entry.finalTurn,
    });
    return {
      seed: entry.seed,
      endingTitle: entry.endingTitle,
      endedAt: entry.endedAt,
      finalPhase: entry.finalPhase,
      finalTurn: entry.finalTurn,
      hasArchive: matched !== null,
      hasSlides: Boolean(matched && matched.slides.length > 0),
    };
  });
}

export interface PastRunsRenderContext {
  ui: (key: string, fallback?: string) => string;
  locale: string;
  seedPrefix: string;
  maxPhase: number;
  errorMessage: string | null;
  rows: PastRunRow[];
  onSelectRun: (index: number) => void;
  onClose: () => void;
}

function formatRunDate(locale: string, epochMs: number): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(epochMs));
}

/**
 * Past Runs browser sub-view: one row per memorial-log entry (ending title,
 * `#seed`, medium-style date, phase/turn meta, slides indicator). Rows are
 * plain buttons; selection triggers the single lazy projection in main.ts.
 */
export function renderPastRunsView(ctx: PastRunsRenderContext): HTMLElement {
  const wrap = createEl("section", "past-runs-view");
  wrap.dataset.pastRunsView = "true";
  wrap.setAttribute("aria-label", ctx.ui("ui.pastRuns.title", "Past Runs"));

  const head = createEl("div", "past-runs-header");
  head.appendChild(createEl("h1", "past-runs-title", ctx.ui("ui.pastRuns.title", "Past Runs")));
  const closeBtn = createEl("button", "mini-btn", ctx.ui("ui.close", "Close"));
  closeBtn.type = "button";
  closeBtn.dataset.action = "close-past-runs";
  closeBtn.addEventListener("click", ctx.onClose);
  head.appendChild(closeBtn);
  wrap.appendChild(head);

  if (ctx.errorMessage) {
    const banner = createEl("div", "banner");
    banner.appendChild(createEl("span", undefined, ctx.errorMessage));
    wrap.appendChild(banner);
  }

  if (ctx.rows.length === 0) {
    wrap.appendChild(createEl("p", "empty-note", ctx.ui("ui.pastRuns.empty", "No past runs yet.")));
    return wrap;
  }

  const list = createEl("div", "past-run-list");
  ctx.rows.forEach((row, index) => {
    const rowBtn = createEl("button", "past-run-row");
    rowBtn.type = "button";
    rowBtn.dataset.action = "select-past-run";
    rowBtn.dataset.runIndex = String(index);
    const titleRow = createEl("div", "past-run-row-head");
    titleRow.appendChild(createEl("span", "past-run-row-title", row.endingTitle));
    if (row.hasSlides) {
      const hint = createEl("span", "past-run-reel-hint", "▶");
      hint.setAttribute("aria-hidden", "true");
      titleRow.appendChild(hint);
    }
    rowBtn.appendChild(titleRow);
    const metaParts = [
      formatRunDate(ctx.locale, row.endedAt),
      formatPhaseLabel({
        locale: ctx.locale,
        phase: row.finalPhase,
        maxPhase: ctx.maxPhase,
        turn: row.finalTurn,
      }),
      `${ctx.seedPrefix}${row.seed}`,
    ];
    rowBtn.appendChild(createEl("p", "memorial-meta", metaParts.join(" · ")));
    rowBtn.addEventListener("click", () => ctx.onSelectRun(index));
    list.appendChild(rowBtn);
  });
  wrap.appendChild(list);
  return wrap;
}

export interface PastRunDetailRenderContext {
  ui: (key: string, fallback?: string) => string;
  seedPrefix: string;
  errorMessage: string | null;
  pendingEntry: MemorialEntryView | null;
  run: ArchivedRunView | null;
  cardUrl: string | null;
  cardReady: boolean;
  onShareCard: () => void;
  onPlayReel: () => void;
  onBack: () => void;
}

/**
 * Past-run detail view: the lazily projected run (ending title, archetype,
 * epilogue, phase meta, reshareable card preview) or a pending placeholder
 * while `session.projectPastRun` is in flight.
 */
export function renderPastRunDetailView(ctx: PastRunDetailRenderContext): HTMLElement {
  const wrap = createEl("section", "past-run-detail");
  wrap.dataset.pastRunDetail = "true";

  const head = createEl("div", "past-runs-header");
  const backBtn = createEl("button", "mini-btn", ctx.ui("ui.close", "Close"));
  backBtn.type = "button";
  backBtn.dataset.action = "back-past-runs";
  backBtn.addEventListener("click", ctx.onBack);
  head.appendChild(backBtn);
  head.appendChild(createEl("h1", "past-runs-title", ctx.ui("ui.pastRuns.title", "Past Runs")));
  wrap.appendChild(head);

  if (ctx.errorMessage) {
    const banner = createEl("div", "banner");
    banner.appendChild(createEl("span", undefined, ctx.errorMessage));
    wrap.appendChild(banner);
  }

  if (ctx.pendingEntry && !ctx.run) {
    // Projection in flight: show the localized row identity plus a busy
    // placeholder (CSS shimmer, no new strings).
    wrap.setAttribute("aria-busy", "true");
    const titleRow = createEl("div", "past-run-row-head");
    titleRow.appendChild(createEl("span", "past-run-row-title", ctx.pendingEntry.endingTitle));
    wrap.appendChild(titleRow);
    wrap.appendChild(createEl("p", "memorial-meta", `${ctx.seedPrefix}${ctx.pendingEntry.seed}`));
    const shimmer = createEl("div", "past-run-pending");
    shimmer.setAttribute("aria-hidden", "true");
    wrap.appendChild(shimmer);
    return wrap;
  }

  const run = ctx.run;
  if (!run) return wrap;

  wrap.appendChild(createEl("h1", "past-run-title", run.ending.title));
  const archTitle = run.ending.archetype?.title ?? ctx.ui("ui.default_archetype", "Wanderer");
  wrap.appendChild(createEl("p", "archetype-line", archTitle));
  wrap.appendChild(createEl("p", "story-body", run.ending.epilogue));
  const metaParts = [formatPhaseLabel(run)];
  if (run.endedAt !== undefined) metaParts.push(formatRunDate(run.locale, run.endedAt));
  wrap.appendChild(createEl("p", "memorial-meta", metaParts.join(" · ")));
  if (run.ending.topMilestones.length > 0) {
    const milestones = createEl("ul", "milestones-list");
    for (const m of run.ending.topMilestones) {
      milestones.appendChild(createEl("li", undefined, m));
    }
    wrap.appendChild(milestones);
  }

  if (ctx.cardUrl) {
    const preview = createEl("img", "card-preview past-run-card-preview");
    preview.src = ctx.cardUrl;
    preview.alt = run.ending.title;
    preview.dataset.cardReady = "true";
    wrap.appendChild(preview);
  }

  const actions = createEl("div", "actions-list");
  const shareBtn = createEl("button", "action-btn primary", ctx.ui("ui.share_btn", "Save Card"));
  shareBtn.type = "button";
  shareBtn.disabled = !ctx.cardReady;
  shareBtn.dataset.action = "share-past-run-card";
  shareBtn.addEventListener("click", ctx.onShareCard);
  actions.appendChild(shareBtn);

  if (run.slides.length > 0) {
    const reelBtn = createEl(
      "button",
      "action-btn secondary",
      `▶ ${ctx.ui("ui.reel.playBtn", "Play Story Reel")} (${run.slides.length})`,
    );
    reelBtn.type = "button";
    reelBtn.dataset.action = "play-past-run-reel";
    reelBtn.addEventListener("click", ctx.onPlayReel);
    actions.appendChild(reelBtn);
  }

  wrap.appendChild(actions);
  return wrap;
}
