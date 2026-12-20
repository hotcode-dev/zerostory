<script lang="ts">
import { page } from "$app/state";
import {
  type EditableStage,
  type ForgeStage,
  type RunStatusResponse,
  type StageArtifactSummary,
  type StageProgressStats,
  connectRunEvents,
  studioApi,
} from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type { PipelineEvent } from "@zerostory/schema";
import { onDestroy, onMount } from "svelte";

type EventFilter = "all" | "stages" | "llm" | "inner_gate" | "monte_carlo" | "diagnostics";

const ALL_STAGES: ReadonlyArray<{
  id: ForgeStage;
  num: number;
  label: string;
  editable: boolean;
}> = [
  { id: "stage1", num: 1, label: "World Bible", editable: true },
  { id: "stage2", num: 2, label: "Storylets", editable: true },
  { id: "stage3", num: 3, label: "Scene Art", editable: true },
  { id: "stage4", num: 4, label: "Harness", editable: false },
  { id: "stage5", num: 5, label: "Translation", editable: true },
  { id: "stage6", num: 6, label: "Export", editable: false },
];

interface StageRecord {
  stage: string;
  status: "running" | "done";
  durationMs?: number;
}

interface EventEntry {
  id: number;
  timestamp: number;
  event: PipelineEvent;
}

const slug = $derived(page.params.slug ?? "");
let connected = $state(false);
let starting = $state(false);
let stopping = $state(false);
let activeStage = $state("idle");
let stoppedStage = $state("");
let runStatus = $state<RunStatusResponse | null>(null);
let stageArtifacts = $state<StageArtifactSummary | null>(null);
let selectedStages = $state<ForgeStage[]>([]);
let filterMissing = $state(true);
let filterError = $state(true);
let filterChanged = $state(true);
let filterAll = $state(false);
let preserveCheckpoints = $state(true);
let lastTokPerSec = $state(0);
let liveTokens = $state<number | null>(null);
let liveItem = $state("");
let innerPassed = $state(0);
let innerFailed = $state(0);
let lastWinRate = $state<number | null>(null);
let lastMaxShare = $state<number | null>(null);
let unreachableCount = $state<number | null>(null);
let cleanCache = $state(false);
let showRawJson = $state(false);
let filter = $state<EventFilter>("all");
let stages = $state<StageRecord[]>([]);
let events = $state<EventEntry[]>([]);
let expandedEvents = $state<Record<number, boolean>>({});
let nextEventId = 1;
let error = $state("");

// Inline Stage Artifact Editor state
let editingStage = $state<EditableStage | null>(null);
let editingItem = $state<string>("");
let editorText = $state("");
let editorIsOverride = $state(false);
let editorLoading = $state(false);
let editorSaving = $state(false);
let editorError = $state("");
let editorNotice = $state("");

let disconnect: (() => void) | null = null;

const hasStageFilter = $derived(filterAll || filterMissing || filterError || filterChanged);
const stageTotals = $derived.by(() => {
  const stats = runStatus?.progress.stageStats;
  if (!stats) return { missing: 0, error: 0, changed: 0 };
  const list = [stats.stage1, stats.stage2, stats.stage3, stats.stage5];
  return {
    missing: list.reduce((acc, s) => acc + s.missing, 0),
    error: list.reduce((acc, s) => acc + s.error, 0),
    changed: list.reduce((acc, s) => acc + s.changed, 0),
  };
});

function stageStatsFor(stage: ForgeStage): StageProgressStats | null {
  const stats = runStatus?.progress.stageStats;
  if (!stats) return null;
  if (stage === "stage1" || stage === "stage2" || stage === "stage3" || stage === "stage5") {
    return stats[stage];
  }
  return null;
}

const isRunning = $derived(
  activeStage !== "idle" &&
    activeStage !== "complete" &&
    activeStage !== "stopped" &&
    activeStage !== "failed",
);
const canContinue = $derived(
  Boolean(
    runStatus?.progress.hasCheckpoint ||
      (runStatus?.progress.hasLatestCheckpoint && preserveCheckpoints),
  ) && !cleanCache,
);
const runButtonLabel = $derived.by(() => {
  if (starting) return "Starting...";
  if (selectedStages.length === 1) {
    return `Run ${formatStageLabel(selectedStages[0] as string)}`;
  }
  if (selectedStages.length > 1) {
    return `Run ${selectedStages.length} Stages`;
  }
  return canContinue ? "Continue Forge" : "Start Forge + Harness";
});

async function refreshRunStatus(currentSlug = slug): Promise<void> {
  if (!currentSlug) return;
  try {
    const [status, artifactRes] = await Promise.all([
      studioApi.getRunStatus(currentSlug),
      studioApi.listStages(currentSlug).catch(() => null),
    ]);
    runStatus = status;
    if (artifactRes) {
      stageArtifacts = artifactRes.stages;
    }
    if (status.active && !isRunning) {
      activeStage = status.activeStage ?? "starting";
    } else if (!status.active && isRunning) {
      activeStage = "idle";
    }
  } catch {
    // Ignore transient status fetch errors
  }
}

function toggleStageSelection(stageId: ForgeStage): void {
  if (selectedStages.includes(stageId)) {
    selectedStages = selectedStages.filter((s) => s !== stageId);
  } else {
    const next = [...selectedStages, stageId];
    next.sort(
      (a, b) => ALL_STAGES.findIndex((s) => s.id === a) - ALL_STAGES.findIndex((s) => s.id === b),
    );
    selectedStages = next;
  }
}

function stageItemKeys(stage: EditableStage): string[] {
  if (!stageArtifacts) return [];
  if (stage === "stage1") return stageArtifacts.stage1.exists ? ["world_bible"] : [];
  return stageArtifacts[stage].items;
}

function stageHasCachedArtifact(stage: ForgeStage): boolean {
  if (!stageArtifacts) return false;
  if (stage === "stage1") return stageArtifacts.stage1.exists;
  if (stage === "stage2") return stageArtifacts.stage2.items.length > 0;
  if (stage === "stage3") return stageArtifacts.stage3.items.length > 0;
  if (stage === "stage5") return stageArtifacts.stage5.items.length > 0;
  return false;
}

function stageHasOverride(stage: ForgeStage): boolean {
  if (!stageArtifacts) return false;
  if (stage === "stage1") return stageArtifacts.stage1.isOverride;
  if (stage === "stage2") return stageArtifacts.stage2.overrides.length > 0;
  if (stage === "stage3") return stageArtifacts.stage3.overrides.length > 0;
  if (stage === "stage5") return stageArtifacts.stage5.overrides.length > 0;
  return false;
}

function stageCachedLabel(stage: ForgeStage): string {
  const p = runStatus?.progress;
  if (stage === "stage1") {
    if (!p?.hasLatestCheckpoint) return "Not built";
    return p.stage1Stale ? "Saved (edited)" : "Cached";
  }
  if (stage === "stage2") {
    const count = stageArtifacts?.stage2.items.length ?? p?.stage2Done ?? 0;
    const total = p?.stage2Total ?? 0;
    return total > 0 ? `${count}/${total}` : count > 0 ? `${count} cached` : "Not built";
  }
  if (stage === "stage3") {
    const count = stageArtifacts?.stage3.items.length ?? p?.stage3Done ?? 0;
    const total = p?.stage3Total ?? 0;
    return total > 0 ? `${count}/${total}` : count > 0 ? `${count} cached` : "Not built";
  }
  if (stage === "stage4") {
    return "Local QA";
  }
  if (stage === "stage5") {
    const count = stageArtifacts?.stage5.items.length ?? p?.stage5Done ?? 0;
    const total = p?.stage5Total ?? 0;
    return total > 0 ? `${count}/${total}` : count > 0 ? `${count} cached` : "Optional";
  }
  return "Static zip";
}

async function openStageEditor(stage: EditableStage, item?: string): Promise<void> {
  editingStage = stage;
  editorError = "";
  editorNotice = "";
  const items = stageItemKeys(stage);
  const resolvedItem = stage === "stage1" ? "" : (item ?? items[0] ?? "");
  editingItem = resolvedItem;
  await loadEditingArtifact(stage, resolvedItem);
}

async function loadEditingArtifact(stage: EditableStage, item: string): Promise<void> {
  if (stage !== "stage1" && !item) {
    editorText = "";
    editorIsOverride = false;
    editorError = `No cached items found for ${formatStageLabel(stage)}. Run this stage first.`;
    return;
  }
  editorLoading = true;
  editorError = "";
  editorNotice = "";
  try {
    const res = await studioApi.getStageArtifact(
      slug,
      stage,
      stage === "stage1" ? undefined : item,
    );
    editorText = JSON.stringify(res.data, null, 2);
    editorIsOverride = res.isOverride;
  } catch (err) {
    editorError = err instanceof Error ? err.message : String(err);
    editorText = "";
  } finally {
    editorLoading = false;
  }
}

function formatEditorJson(): void {
  editorError = "";
  try {
    editorText = JSON.stringify(JSON.parse(editorText), null, 2);
  } catch (err) {
    editorError = err instanceof Error ? `Invalid JSON: ${err.message}` : "Invalid JSON";
  }
}

async function saveStageEdit(andExport = false): Promise<void> {
  if (!editingStage) return;
  editorError = "";
  editorNotice = "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(editorText);
  } catch (err) {
    editorError = err instanceof Error ? `Invalid JSON: ${err.message}` : "Invalid JSON";
    return;
  }
  editorSaving = true;
  try {
    await studioApi.saveStageArtifact(
      slug,
      editingStage,
      parsed,
      editingStage === "stage1" ? undefined : editingItem,
    );
    editorIsOverride = true;
    editorNotice = andExport
      ? "Saved override. Exporting updated bundle..."
      : "Saved override to checkpoint cache.";
    await refreshRunStatus();
    if (andExport && !isRunning) {
      await startRun(["stage6"]);
    }
  } catch (err) {
    editorError = err instanceof Error ? err.message : String(err);
  } finally {
    editorSaving = false;
  }
}

function closeStageEditor(): void {
  editingStage = null;
  editingItem = "";
  editorText = "";
  editorError = "";
  editorNotice = "";
}

$effect(() => {
  const currentSlug = slug;
  if (!currentSlug) return;
  void refreshRunStatus(currentSlug);
});

const filteredEvents = $derived(
  events.filter(({ event: ev }) => {
    if (filter === "all") return true;
    if (filter === "stages")
      return (
        ev.type === "stage_start" ||
        ev.type === "stage_done" ||
        ev.type === "stopped" ||
        ev.type === "complete"
      );
    if (filter === "llm") return ev.type === "llm_metrics";
    if (filter === "inner_gate") return ev.type === "inner_gate";
    if (filter === "monte_carlo") return ev.type === "monte_carlo" || ev.type === "bridge_brief";
    if (filter === "diagnostics") return ev.type === "diagnostic";
    return true;
  }),
);

function hasLlmTrace(ev: PipelineEvent): boolean {
  return ev.type === "llm_metrics" && Boolean((ev.prompt && ev.prompt.length > 0) || ev.response);
}

function toggleEventTrace(id: number): void {
  expandedEvents = { ...expandedEvents, [id]: !expandedEvents[id] };
}

function formatResponseBody(raw: string | undefined): string {
  if (!raw) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function recordStageStart(stage: string): void {
  const existing = stages.find((s) => s.stage === stage);
  if (existing) {
    stages = stages.map((s) => (s.stage === stage ? { ...s, status: "running" } : s));
  } else {
    stages = [...stages, { stage, status: "running" }];
  }
}

function recordStageDone(stage: string, durationMs: number): void {
  const existing = stages.find((s) => s.stage === stage);
  if (existing) {
    stages = stages.map((s) => (s.stage === stage ? { ...s, status: "done", durationMs } : s));
  } else {
    stages = [...stages, { stage, status: "done", durationMs }];
  }
}

const STAGE_LABELS: Record<string, string> = {
  idle: "Idle",
  starting: "Starting",
  stage1: "World Bible",
  stage2: "Storylets",
  stage3: "Scene Art",
  stage4: "Harness",
  stage5: "Translation",
  stage6: "Export",
  stopped: "Stopped",
  failed: "Failed",
  complete: "Complete",
};

function formatStageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage;
}

function formatEventTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function summarizeEvent(ev: PipelineEvent): { tag: string; tone: string; summary: string } {
  switch (ev.type) {
    case "stage_start":
      return { tag: "STAGE", tone: "accent", summary: `Started ${formatStageLabel(ev.stage)}` };
    case "stage_done":
      return {
        tag: "DONE",
        tone: "success",
        summary: `Finished ${formatStageLabel(ev.stage)} in ${formatDuration(ev.durationMs)}`,
      };
    case "llm_stream":
      return {
        tag: "STREAM",
        tone: "accent",
        summary: `${formatStageLabel(ev.stage)} / ${ev.itemId} · ${ev.tokensPerSec.toFixed(1)} tok/s (${ev.completionTokens} tok)`,
      };
    case "llm_metrics":
      return {
        tag: "LLM",
        tone: "neutral",
        summary: `${formatStageLabel(ev.stage)} / ${ev.itemId} · ${ev.tokensPerSec.toFixed(1)} tok/s (${ev.promptTokens}p / ${ev.completionTokens}c)`,
      };
    case "inner_gate":
      return {
        tag: ev.passed ? "PASS" : "RETRY",
        tone: ev.passed ? "success" : "warning",
        summary: `${ev.itemId} (attempt ${ev.attempt})${ev.reason ? ` — ${ev.reason}` : ""}`,
      };
    case "monte_carlo":
      return {
        tag: "MC",
        tone: ev.unreachableEndings.length > 0 ? "warning" : "success",
        summary: `Round ${ev.round} (${ev.runs} runs) · win ${(ev.winRate * 100).toFixed(1)}% · max share ${(ev.maxEndingShare * 100).toFixed(1)}% · ${ev.unreachableEndings.length} unreachable`,
      };
    case "bridge_brief":
      return {
        tag: "BRIDGE",
        tone: "warning",
        summary: `Round ${ev.round} · ${ev.brief.chunkId} (${ev.brief.reason})`,
      };
    case "diagnostic":
      return {
        tag: `T${ev.diagnostic.tier} ${ev.diagnostic.severity.toUpperCase()}`,
        tone: ev.diagnostic.severity === "error" ? "danger" : "warning",
        summary: `${ev.diagnostic.code}: ${ev.diagnostic.message}`,
      };
    case "stopped":
      return {
        tag: "STOPPED",
        tone: "warning",
        summary: `Paused at ${formatStageLabel(ev.stage)} — checkpoint progress saved`,
      };
    case "complete":
      return {
        tag: "COMPLETE",
        tone: "success",
        summary: `Bundle built at ${ev.distDir}`,
      };
  }
}

onMount(() => {
  disconnect = connectRunEvents(
    (ev) => {
      if (ev.type === "llm_stream") {
        lastTokPerSec = ev.tokensPerSec;
        liveTokens = ev.completionTokens;
        liveItem = ev.itemId;
        return;
      }
      const eventTs =
        "timestamp" in ev && typeof ev.timestamp === "number" ? ev.timestamp : Date.now();
      events = [...events.slice(-249), { id: nextEventId++, timestamp: eventTs, event: ev }];
      if (ev.type === "stage_start") {
        activeStage = ev.stage;
        recordStageStart(ev.stage);
      } else if (ev.type === "stage_done") {
        liveTokens = null;
        liveItem = "";
        recordStageDone(ev.stage, ev.durationMs);
      } else if (ev.type === "llm_metrics") {
        lastTokPerSec = ev.tokensPerSec;
        liveTokens = null;
        liveItem = "";
      } else if (ev.type === "inner_gate") {
        if (ev.passed) innerPassed++;
        else innerFailed++;
      } else if (ev.type === "monte_carlo") {
        lastWinRate = ev.winRate;
        lastMaxShare = ev.maxEndingShare;
        unreachableCount = ev.unreachableEndings.length;
      } else if (ev.type === "diagnostic" && ev.diagnostic.code === "PIPELINE_FAILED") {
        activeStage = "failed";
        error = ev.diagnostic.message;
        stopping = false;
        liveTokens = null;
        liveItem = "";
        void refreshRunStatus();
      } else if (ev.type === "stopped") {
        activeStage = "stopped";
        stoppedStage = ev.stage;
        stopping = false;
        liveTokens = null;
        liveItem = "";
        void refreshRunStatus();
      } else if (ev.type === "complete") {
        activeStage = "complete";
        stoppedStage = "";
        stopping = false;
        liveTokens = null;
        liveItem = "";
        void refreshRunStatus();
        void workspace.refreshProjects();
      }
    },
    (status) => {
      connected = status;
    },
  );
});

onDestroy(() => {
  disconnect?.();
});

async function startRun(overrideStages?: ForgeStage[]): Promise<void> {
  const stagesToRun =
    overrideStages && overrideStages.length > 0
      ? overrideStages
      : selectedStages.length > 0
        ? selectedStages
        : undefined;
  const willCleanCache = !stagesToRun && cleanCache;
  if (
    willCleanCache &&
    runStatus?.progress.hasLatestCheckpoint &&
    typeof window !== "undefined" &&
    !window.confirm(
      "Clean cache will delete all cached checkpoints and manual overrides and regenerate the entire pipeline from Stage 1. Continue?",
    )
  ) {
    return;
  }

  error = "";
  stoppedStage = "";
  events = [];
  expandedEvents = {};
  stages = [];
  innerPassed = 0;
  innerFailed = 0;
  lastWinRate = null;
  lastMaxShare = null;
  unreachableCount = null;
  liveTokens = null;
  liveItem = "";
  activeStage = "starting";
  starting = true;
  try {
    await studioApi.startRun(slug, {
      cleanCache: willCleanCache,
      preserveCheckpoints: !cleanCache && preserveCheckpoints,
      ...(stagesToRun
        ? {
            stages: stagesToRun,
            stageRunFilter: {
              missing: filterMissing,
              error: filterError,
              changed: filterChanged,
              all: filterAll,
            },
          }
        : {}),
    });
  } catch (err) {
    activeStage = "idle";
    error = err instanceof Error ? err.message : String(err);
  } finally {
    starting = false;
  }
}

async function stopRun(): Promise<void> {
  stopping = true;
  try {
    await studioApi.stopRun(slug);
    activeStage = "stopped";
    void refreshRunStatus();
  } catch {
    // Ignore if no active run
  } finally {
    stopping = false;
  }
}
</script>

<WorldMeridian {slug} activeStage="run" subtitle="Live Forge &amp; Harness pipeline telemetry">
  {#snippet actions()}
    <span class="badge" class:badge-success={connected} class:badge-warning={!connected}>
      <span class="ws-dot" class:on={connected}></span>
      <span>{connected ? "WS Live" : "Reconnecting..."}</span>
    </span>

    <label
      class="cache-toggle"
      title="Deletes all cached checkpoints and manual overrides and regenerates the entire pipeline from Stage 1"
    >
      <input type="checkbox" bind:checked={cleanCache} />
      <span>Clean cache</span>
    </label>

    <button
      type="button"
      class="btn btn-primary"
      onclick={() => startRun()}
      disabled={starting || isRunning}
    >
      <Icon name="play" size={14} />
      <span>{runButtonLabel}</span>
    </button>

    <button
      type="button"
      class="btn btn-danger"
      onclick={stopRun}
      disabled={!isRunning || stopping}
    >
      <Icon name="pause" size={14} />
      <span>{stopping ? "Stopping..." : "Stop & Save"}</span>
    </button>
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if error}
    <div class="banner banner-danger" role="alert">{error}</div>
  {/if}

  {#if cleanCache && !isRunning}
    <div class="banner banner-warning" role="alert">
      <span>
        <strong>Clean cache enabled:</strong> Starting Forge will delete all cached checkpoints and
        manual overrides for this world and regenerate the entire pipeline from Stage 1 (World
        Bible).
      </span>
    </div>
  {/if}

  {#if activeStage === "stopped"}
    <div class="banner banner-warning" role="status">
      <span>
        Forge stopped{stoppedStage ? ` during ${formatStageLabel(stoppedStage)}` : ""}. Completed
        stages and items are saved in the checkpoint cache — click <strong>Continue Forge</strong> to
        resume later.
      </span>
    </div>
  {/if}

  {#if runStatus?.progress.hasLatestCheckpoint && !isRunning}
    <section class="panel checkpoint-card" aria-label="Saved checkpoint progress">
      {#if (runStatus.progress.hardErrors?.length ?? 0) > 0}
        <div class="banner banner-danger diagnostic-banner" role="alert">
          <strong>{runStatus.progress.hardErrors?.length} hard error(s) blocking export:</strong>
          {#each runStatus.progress.hardErrors ?? [] as err}
            <div class="diagnostic-line mono">[{err.code}] {err.message}</div>
          {/each}
        </div>
      {/if}
      {#if (runStatus.progress.softWarnings?.length ?? 0) > 0}
        <div class="banner banner-warning diagnostic-banner" role="status">
          <strong>{runStatus.progress.softWarnings?.length} warning(s):</strong>
          {#each (runStatus.progress.softWarnings ?? []).slice(0, 4) as warn}
            <div class="diagnostic-line mono">[{warn.code}] {warn.message}</div>
          {/each}
        </div>
      {/if}
      <div class="checkpoint-row">
        <div class="checkpoint-info">
          {#if (runStatus.progress.hardErrors?.length ?? 0) > 0}
            <span class="badge badge-danger">{runStatus.progress.hardErrors?.length} Hard Errors</span>
          {:else if runStatus.progress.stage1Stale}
            <span class="badge badge-warning">Recipe Edited</span>
          {:else}
            <span class="badge badge-success">Checkpoint Saved</span>
          {/if}
          {#if runStatus.progress.impactPlan}
            <span class="badge mono tabular">
              Est. {runStatus.progress.impactPlan.totalEstimatedLlmCalls} LLM calls
            </span>
          {/if}
          <span class="checkpoint-stats mono tabular">
            World Bible {runStatus.progress.stage1Done ? "✓" : "✗"} · Storylets {runStatus.progress.stage2Done}/{runStatus.progress.stage2Total} ·
            Scenes {runStatus.progress.stage3Done}/{runStatus.progress.stage3Total}
            {#if runStatus.progress.stage5Total > 0}
              · Locales {runStatus.progress.stage5Done}/{runStatus.progress.stage5Total}
            {/if}
          </span>
        </div>
        <div class="checkpoint-controls">
          {#if runStatus.progress.stage1Stale && !cleanCache}
            <label class="preserve-toggle">
              <input type="checkbox" bind:checked={preserveCheckpoints} />
              <span>Reuse saved stages (no restart)</span>
            </label>
          {/if}
          <span class="checkpoint-next">
            {cleanCache
              ? "Clean cache enabled (will start from scratch)"
              : selectedStages.length > 0
                ? `Selected: ${selectedStages.map((s) => formatStageLabel(s)).join(" → ")}`
                : runStatus.progress.stage1Stale && preserveCheckpoints
                  ? "Will reuse saved checkpoints without restarting Stage 1"
                  : `Next: ${formatStageLabel(runStatus.progress.nextStage)}`}
          </span>
        </div>
      </div>
    </section>
  {/if}

  {#if activeStage === "complete"}
    <div class="banner banner-success" role="status">
      <span>Build complete. Coverage report and playable bundle are ready to inspect.</span>
      <div class="complete-links">
        <a class="btn btn-sm" href="/projects/{slug}/coverage">Inspect Coverage</a>
        <a class="btn btn-sm btn-primary" href="/projects/{slug}/preview">Open Preview</a>
      </div>
    </div>
  {/if}

  <section class="kpi-strip" aria-label="Pipeline telemetry metrics">
    <div class="kpi">
      <div class="kpi-val" title={formatStageLabel(activeStage)}>{formatStageLabel(activeStage)}</div>
      <div class="kpi-lbl">Active Stage</div>
    </div>
    <div class="kpi">
      <div class="kpi-val tabular">{lastTokPerSec.toFixed(1)}</div>
      <div class="kpi-lbl">
        {#if liveTokens !== null}
          Tokens / sec · {liveTokens} tok{liveItem ? ` (${liveItem})` : ""}
        {:else}
          Tokens / sec
        {/if}
      </div>
    </div>
    <div class="kpi">
      <div class="kpi-val tabular">
        <span class="pass">{innerPassed}</span>
        <span class="sep">/</span>
        <span class="retry">{innerFailed}</span>
      </div>
      <div class="kpi-lbl">Inner Gate Pass / Retry</div>
    </div>
    <div class="kpi">
      <div class="kpi-val tabular">
        {lastWinRate !== null ? `${(lastWinRate * 100).toFixed(1)}%` : "—"}
      </div>
      <div class="kpi-lbl">MC Win Rate</div>
    </div>
    <div class="kpi">
      <div class="kpi-val tabular">
        {lastMaxShare !== null ? `${(lastMaxShare * 100).toFixed(1)}%` : "—"}
      </div>
      <div class="kpi-lbl">
        Max Ending Share{unreachableCount ? ` · ${unreachableCount} unreachable` : ""}
      </div>
    </div>
  </section>

  <section class="panel" aria-label="Pipeline stages">
    <div class="panel-header stage-panel-header">
      <div class="stream-title">
        <h2>Pipeline Stages</h2>
        <span class="stage-count tabular">
          {selectedStages.length > 0
            ? `${selectedStages.length} selected`
            : "Click stages to run selectively"}
        </span>
      </div>
      <div class="stage-header-actions">
        <div class="stage-filter-group" role="group" aria-label="Stage item run filter">
          <label
            class="stage-filter-opt"
            class:dimmed={filterAll}
            title="Run items that have not been generated yet"
          >
            <input
              type="checkbox"
              bind:checked={filterMissing}
              disabled={isRunning || filterAll}
            />
            <span>Unfinished</span>
            {#if stageTotals.missing > 0}
              <span class="filter-count mono tabular">{stageTotals.missing}</span>
            {/if}
          </label>
          <label
            class="stage-filter-opt"
            class:dimmed={filterAll}
            title="Re-run items that failed on their last run"
          >
            <input type="checkbox" bind:checked={filterError} disabled={isRunning || filterAll} />
            <span>Error</span>
            {#if stageTotals.error > 0}
              <span class="filter-count is-error mono tabular">{stageTotals.error}</span>
            {/if}
          </label>
          <label
            class="stage-filter-opt"
            class:dimmed={filterAll}
            title="Re-run items whose inputs changed since last checkpoint"
          >
            <input
              type="checkbox"
              bind:checked={filterChanged}
              disabled={isRunning || filterAll}
            />
            <span>Changed</span>
            {#if stageTotals.changed > 0}
              <span class="filter-count is-changed mono tabular">{stageTotals.changed}</span>
            {/if}
          </label>
          <label
            class="stage-filter-opt"
            title="Force re-run all items in selected stage(s), ignoring cache"
          >
            <input type="checkbox" bind:checked={filterAll} disabled={isRunning} />
            <span>Force all</span>
          </label>
        </div>
        {#if selectedStages.length > 0}
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => (selectedStages = [])}
            disabled={isRunning}
          >
            Clear
          </button>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            onclick={() => startRun(selectedStages)}
            disabled={starting || isRunning || !hasStageFilter}
          >
            <Icon name="play" size={12} />
            <span>Run Selected</span>
          </button>
        {/if}
      </div>
    </div>
    <div class="stage-grid">
      {#each ALL_STAGES as item}
        {@const live = stages.find((s) => s.stage === item.id)}
        {@const stageIsRunning = live?.status === "running"}
        {@const selected = selectedStages.includes(item.id)}
        {@const canEdit = item.editable && stageHasCachedArtifact(item.id)}
        {@const stats = stageStatsFor(item.id)}
        <div
          class="stage-card"
          class:selected
          class:running={live?.status === "running"}
          class:done={live?.status === "done"}
        >
          <div class="stage-card-top">
            <label class="stage-select-label">
              <input
                type="checkbox"
                checked={selected}
                onchange={() => toggleStageSelection(item.id)}
                disabled={isRunning}
              />
              <span class="stage-num mono">S{item.num}</span>
              <span class="stage-name">{item.label}</span>
            </label>
            {#if live?.status === "running"}
              <span class="chip-dot running-dot"></span>
            {:else if live?.status === "done" && live.durationMs !== undefined}
              <span class="chip-dur mono tabular">{formatDuration(live.durationMs)}</span>
            {:else if stageHasOverride(item.id)}
              <span class="stage-tag edited">Edited</span>
            {/if}
          </div>
          {#if stats && stats.total > 0}
            <div class="stage-stats-row mono tabular">
              {#if stats.missing === 0 && stats.error === 0 && stats.changed === 0}
                <span class="stat-pill is-done">{stats.done}/{stats.total} ok</span>
              {:else}
                {#if stats.missing > 0}
                  <span class="stat-pill is-missing">{stats.missing} unfinished</span>
                {/if}
                {#if stats.error > 0}
                  <span class="stat-pill is-error">{stats.error} error</span>
                {/if}
                {#if stats.changed > 0}
                  <span class="stat-pill is-changed">{stats.changed} changed</span>
                {/if}
              {/if}
            </div>
          {/if}
          <div class="stage-card-bottom">
            <span class="stage-meta mono tabular">{stageCachedLabel(item.id)}</span>
            <div class="stage-card-actions">
              {#if canEdit}
                <button
                  type="button"
                  class="stage-mini-btn"
                  onclick={() => openStageEditor(item.id as EditableStage)}
                  disabled={stageIsRunning}
                  title={stageIsRunning
                    ? `${item.label} is currently running`
                    : `Edit cached ${item.label} JSON`}
                >
                  Edit
                </button>
              {/if}
              <button
                type="button"
                class="stage-mini-btn primary"
                onclick={() => startRun([item.id])}
                disabled={starting || isRunning || (item.editable && !hasStageFilter)}
                title={filterAll
                  ? `Force re-run all items in ${item.label}`
                  : `Run matching items in ${item.label}`}
              >
                Run
              </button>
            </div>
          </div>
        </div>
      {/each}
    </div>
  </section>

  {#if editingStage}
    {@const items = stageItemKeys(editingStage)}
    {@const editingStageIsRunning = stages.some(
      (s) => s.stage === editingStage && s.status === "running",
    )}
    <section class="panel stage-editor-panel" aria-label="Stage artifact editor">
      <div class="panel-header stage-panel-header">
        <div class="stream-title">
          <h2>Edit {formatStageLabel(editingStage)}</h2>
          {#if editorIsOverride}
            <span class="badge badge-warning">Manual Override</span>
          {/if}
        </div>
        <div class="stage-header-actions">
          {#if editingStage !== "stage1" && items.length > 0}
            <select
              class="select mono stage-item-select"
              value={editingItem}
              onchange={(e) => {
                const next = (e.currentTarget as HTMLSelectElement).value;
                editingItem = next;
                if (editingStage) void loadEditingArtifact(editingStage, next);
              }}
              aria-label="Select cached item"
            >
              {#each items as itemKey}
                <option value={itemKey}>{itemKey}</option>
              {/each}
            </select>
          {/if}
          <button type="button" class="btn btn-sm" onclick={formatEditorJson} disabled={editorLoading}>
            Format
          </button>
          <button
            type="button"
            class="btn btn-sm"
            onclick={() => saveStageEdit(false)}
            disabled={editorLoading || editorSaving || editingStageIsRunning}
            title={editingStageIsRunning
              ? `${formatStageLabel(editingStage)} is currently running`
              : "Save edited JSON to checkpoint cache"}
          >
            {editorSaving ? "Saving..." : "Save"}
          </button>
          <button
            type="button"
            class="btn btn-sm btn-primary"
            onclick={() => saveStageEdit(true)}
            disabled={editorLoading || editorSaving || isRunning}
          >
            Save &amp; Export
          </button>
          <button type="button" class="btn btn-sm" onclick={closeStageEditor}>Close</button>
        </div>
      </div>
      <div class="panel-body stage-editor-body">
        {#if editorError}
          <div class="banner banner-danger" role="alert">{editorError}</div>
        {/if}
        {#if editorNotice}
          <div class="banner banner-success" role="status">{editorNotice}</div>
        {/if}
        {#if editorLoading}
          <div class="stage-editor-loading mono">Loading cached artifact...</div>
        {:else}
          <textarea
            class="stage-json-editor mono"
            rows="18"
            spellcheck="false"
            bind:value={editorText}
            aria-label="Stage artifact JSON"
          ></textarea>
        {/if}
      </div>
    </section>
  {/if}

  <section class="panel" aria-label="Live event stream">
    <div class="panel-header stream-header">
      <div class="stream-title">
        <h2>Event Stream</h2>
        <span class="stage-count tabular">{filteredEvents.length} / {events.length}</span>
      </div>

      <div class="stream-controls">
        <div class="segmented" role="tablist" aria-label="Filter events">
          <button type="button" class:active={filter === "all"} onclick={() => (filter = "all")}>
            All
          </button>
          <button
            type="button"
            class:active={filter === "stages"}
            onclick={() => (filter = "stages")}
          >
            Stages
          </button>
          <button type="button" class:active={filter === "llm"} onclick={() => (filter = "llm")}>
            LLM
          </button>
          <button
            type="button"
            class:active={filter === "inner_gate"}
            onclick={() => (filter = "inner_gate")}
          >
            Inner Gate
          </button>
          <button
            type="button"
            class:active={filter === "monte_carlo"}
            onclick={() => (filter = "monte_carlo")}
          >
            Monte Carlo
          </button>
          <button
            type="button"
            class:active={filter === "diagnostics"}
            onclick={() => (filter = "diagnostics")}
          >
            Diagnostics
          </button>
        </div>

        <label class="raw-toggle">
          <input type="checkbox" bind:checked={showRawJson} />
          <span>Raw JSON</span>
        </label>
      </div>
    </div>

    <div class="log-container">
      {#if filteredEvents.length === 0}
        <div class="log-empty">
          {events.length === 0
            ? 'No events yet. Click "Start Forge + Harness" to launch a run.'
            : "No events match the current filter."}
        </div>
      {:else}
        {#each filteredEvents as entry (entry.id)}
          {@const ev = entry.event}
          {@const item = summarizeEvent(ev)}
          {@const expandable = !showRawJson && hasLlmTrace(ev)}
          {@const isExpanded = Boolean(expandedEvents[entry.id])}
          <div class="log-row" class:has-trace={expandable}>
            <div class="log-row-main">
              {#if showRawJson}
                <div class="log-entry-inline">
                  <span class="log-time mono tabular">{formatEventTime(entry.timestamp)}</span>{" "}
                  <code class="raw-line mono">{JSON.stringify(ev)}</code>
                </div>
              {:else}
                <div class="log-entry-inline">
                  <span class="log-time mono tabular">{formatEventTime(entry.timestamp)}</span>{" "}
                  <span class="log-tag mono tone-{item.tone}">{item.tag}</span>{" "}
                  <span class="log-summary">{item.summary}</span>
                </div>
                {#if expandable}
                  <button
                    type="button"
                    class="trace-toggle mono"
                    aria-expanded={isExpanded}
                    onclick={() => toggleEventTrace(entry.id)}
                  >
                    {isExpanded ? "Hide Prompt / Response" : "Prompt / Response"}
                  </button>
                {/if}
              {/if}
            </div>

            {#if expandable && isExpanded && ev.type === "llm_metrics"}
              <div class="llm-trace">
                <div class="llm-trace-grid">
                  <div class="trace-pane">
                    <div class="trace-pane-header mono">
                      <span>Prompt</span>
                      <span>{ev.prompt?.length ?? 0} msg(s)</span>
                    </div>
                    <div class="trace-messages">
                      {#if ev.prompt && ev.prompt.length > 0}
                        {#each ev.prompt as msg}
                          <div class="trace-msg">
                            <span class="trace-role mono role-{msg.role}">{msg.role}</span>
                            <pre class="trace-pre mono">{msg.content}</pre>
                          </div>
                        {/each}
                      {:else}
                        <div class="trace-empty mono">No prompt captured</div>
                      {/if}
                    </div>
                  </div>

                  <div class="trace-pane">
                    <div class="trace-pane-header mono">
                      <span>Response</span>
                      <span>{ev.completionTokens} tok</span>
                    </div>
                    <div class="trace-messages">
                      {#if ev.response}
                        <pre class="trace-pre mono">{formatResponseBody(ev.response)}</pre>
                      {:else}
                        <div class="trace-empty mono">No response captured</div>
                      {/if}
                    </div>
                  </div>
                </div>
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </div>
  </section>
</div>

<style>
  .page {
    padding: 20px 28px 48px;
    max-width: 1280px;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }

  .ws-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--warning);
  }

  .ws-dot.on {
    background: var(--success);
  }

  .cache-toggle,
  .raw-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink-secondary);
    cursor: pointer;
    user-select: none;
  }

  .complete-links {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .checkpoint-card {
    padding: 12px 16px;
  }

  .checkpoint-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }

  .checkpoint-info {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .checkpoint-stats {
    font-size: 12.5px;
    color: var(--ink-primary);
  }

  .checkpoint-controls {
    display: flex;
    align-items: center;
    gap: 14px;
    flex-wrap: wrap;
  }

  .preserve-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-primary);
    cursor: pointer;
    user-select: none;
  }

  .checkpoint-next {
    font-size: 12px;
    color: var(--ink-muted);
    font-weight: 600;
  }

  .kpi-strip {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 12px;
  }

  .kpi {
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-lg);
    padding: 14px 16px;
    box-shadow: var(--shadow-sm);
  }

  .kpi-val {
    font-size: 1.45rem;
    font-weight: 700;
    color: var(--ink-primary);
    letter-spacing: -0.02em;
    line-height: 1.2;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .kpi-val .pass {
    color: var(--success);
  }

  .kpi-val .sep {
    color: var(--border-strong);
    margin: 0 2px;
  }

  .kpi-val .retry {
    color: var(--warning);
  }

  .kpi-lbl {
    font-size: 12px;
    color: var(--ink-muted);
    margin-top: 4px;
  }

  .stage-count {
    font-size: 12px;
    color: var(--ink-muted);
    font-weight: 600;
  }

  .stage-panel-header {
    flex-wrap: wrap;
    gap: 10px;
  }

  .stage-header-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .stage-filter-group {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    padding: 4px 10px;
    border-radius: var(--radius-md);
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
  }

  .stage-filter-opt {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-secondary);
    cursor: pointer;
    user-select: none;
  }

  .stage-filter-opt.dimmed {
    opacity: 0.45;
  }

  .filter-count {
    font-size: 10.5px;
    font-weight: 700;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    color: var(--ink-muted);
  }

  .filter-count.is-error {
    color: var(--danger);
    border-color: var(--danger-border, rgba(220, 38, 38, 0.35));
  }

  .filter-count.is-changed {
    color: var(--warning);
    border-color: var(--warning-border, rgba(217, 119, 6, 0.35));
  }

  .stage-stats-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .stat-pill {
    font-size: 10.5px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--ink-muted);
  }

  .stat-pill.is-done {
    color: var(--success);
    border-color: var(--success-border);
    background: var(--success-soft);
  }

  .stat-pill.is-missing {
    color: var(--ink-secondary);
  }

  .stat-pill.is-error {
    color: var(--danger);
    border-color: var(--danger-border, rgba(220, 38, 38, 0.35));
  }

  .stat-pill.is-changed {
    color: var(--warning);
    border-color: var(--warning-border, rgba(217, 119, 6, 0.35));
  }

  .stage-grid {
    padding: 14px 16px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
  }

  .stage-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 11px 12px;
    border-radius: var(--radius-md);
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    transition:
      border-color var(--dur-fast) var(--ease-out),
      background var(--dur-fast) var(--ease-out);
  }

  .stage-card.selected {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .stage-card.running {
    border-color: rgba(194, 82, 40, 0.45);
    background: var(--accent-soft);
  }

  .stage-card.done {
    border-color: var(--success-border);
    background: var(--success-soft);
  }

  .stage-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .stage-select-label {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--ink-primary);
    cursor: pointer;
    user-select: none;
    min-width: 0;
  }

  .stage-num {
    font-size: 11px;
    color: var(--ink-muted);
    font-weight: 700;
  }

  .stage-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .stage-card-bottom {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .stage-meta {
    font-size: 11.5px;
    color: var(--ink-muted);
  }

  .stage-card-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .stage-mini-btn {
    border: 1px solid var(--border-strong);
    background: var(--bg-surface);
    color: var(--ink-secondary);
    border-radius: var(--radius-sm);
    padding: 3px 8px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out),
      border-color var(--dur-fast) var(--ease-out);
  }

  .stage-mini-btn:hover:not(:disabled) {
    background: var(--bg-hover);
    color: var(--ink-primary);
  }

  .stage-mini-btn.primary {
    border-color: rgba(194, 82, 40, 0.35);
    color: var(--accent);
  }

  .stage-mini-btn.primary:hover:not(:disabled) {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }

  .stage-mini-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .stage-tag.edited {
    font-size: 10.5px;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(245, 185, 66, 0.2);
    color: var(--warning);
  }

  .chip-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--accent);
  }

  .chip-dur {
    font-size: 11px;
    color: var(--success);
    font-weight: 600;
  }

  .stage-editor-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .stage-item-select {
    max-width: 240px;
    font-size: 12px;
    padding: 4px 8px;
  }

  .stage-editor-loading {
    font-size: 12.5px;
    color: var(--ink-muted);
    padding: 12px 0;
  }

  .stage-json-editor {
    width: 100%;
    min-height: 280px;
    padding: 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    background: var(--bg-code);
    color: #dce6ee;
    font-size: 12px;
    line-height: 1.5;
    resize: vertical;
  }

  .stream-header {
    flex-wrap: wrap;
  }

  .stream-title {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .stream-controls {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .log-container {
    background: var(--bg-code);
    color: #dce6ee;
    border-radius: 0 0 var(--radius-lg) var(--radius-lg);
    padding: 12px 16px;
    max-height: 620px;
    overflow-y: auto;
    font-size: 12.5px;
  }

  .log-empty {
    padding: 28px 12px;
    text-align: center;
    color: #8ea3b0;
  }

  .log-row {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 6px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }

  .log-row:last-child {
    border-bottom: none;
  }

  .log-row-main {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }

  .diagnostic-banner {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    margin-bottom: 10px;
  }

  .diagnostic-line {
    font-size: 12px;
    line-height: 1.4;
  }

  .log-entry-inline {
    flex: 1;
    min-width: 0;
    line-height: 1.45;
    word-break: break-word;
  }

  .log-time {
    font-size: 11px;
    color: #7c93a3;
    margin-right: 4px;
  }

  .trace-toggle {
    margin-left: auto;
    flex-shrink: 0;
    user-select: none;
    background: rgba(255, 255, 255, 0.08);
    color: #cbd8e3;
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 4px;
    padding: 2px 8px;
    font-size: 11px;
    cursor: pointer;
    transition: background 120ms ease, color 120ms ease;
  }

  .trace-toggle:hover {
    background: rgba(255, 255, 255, 0.16);
    color: #ffffff;
  }

  .llm-trace {
    padding: 4px 0 6px;
  }

  .llm-trace-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }

  .trace-pane {
    background: rgba(0, 0, 0, 0.28);
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .trace-pane-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    font-size: 11px;
    font-weight: 600;
    color: #9fb3c4;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    background: rgba(255, 255, 255, 0.03);
  }

  .trace-messages {
    padding: 8px 10px;
    max-height: 320px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .trace-msg {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .trace-role {
    align-self: flex-start;
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    padding: 1px 6px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.1);
    color: #cbd5e1;
  }

  .trace-role.role-system {
    background: rgba(148, 163, 184, 0.22);
    color: #cbd5e1;
  }

  .trace-role.role-user {
    background: rgba(86, 203, 178, 0.2);
    color: #6ee7ce;
  }

  .trace-role.role-assistant {
    background: rgba(194, 82, 40, 0.28);
    color: #fdba99;
  }

  .trace-pre {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 11.5px;
    line-height: 1.45;
    color: #dce6ee;
  }

  .trace-empty {
    font-size: 11.5px;
    color: #8ea3b0;
  }

  .log-tag {
    display: inline-block;
    font-size: 10.5px;
    font-weight: 700;
    padding: 1px 6px;
    margin-right: 4px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.1);
    color: #cbd5e1;
  }

  .log-tag.tone-success {
    background: rgba(86, 203, 178, 0.18);
    color: #6ee7ce;
  }

  .log-tag.tone-warning {
    background: rgba(245, 185, 66, 0.18);
    color: #fcd34d;
  }

  .log-tag.tone-danger {
    background: rgba(239, 68, 68, 0.22);
    color: #fca5a5;
  }

  .log-tag.tone-accent {
    background: rgba(194, 82, 40, 0.28);
    color: #fdba99;
  }

  .log-summary {
    line-height: 1.45;
    word-break: break-word;
  }

  .raw-line {
    font-size: 12px;
    word-break: break-all;
    color: #cbd8e3;
  }

  @media (max-width: 1024px) {
    .kpi-strip {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .stage-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .llm-trace-grid {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 720px) {
    .page {
      padding: 16px 16px 36px;
    }

    .kpi-strip,
    .stage-grid {
      grid-template-columns: 1fr;
    }
  }
</style>
