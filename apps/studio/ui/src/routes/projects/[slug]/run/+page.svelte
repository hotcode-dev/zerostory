<script lang="ts">
import { page } from "$app/state";
import { type RunStatusResponse, connectRunEvents, studioApi } from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type { PipelineEvent } from "@zerostory/schema";
import { onDestroy, onMount } from "svelte";

type EventFilter = "all" | "stages" | "llm" | "inner_gate" | "monte_carlo" | "diagnostics";

interface StageRecord {
  stage: string;
  status: "running" | "done";
  durationMs?: number;
}

interface EventEntry {
  id: number;
  event: PipelineEvent;
}

const slug = $derived(page.params.slug ?? "");
let connected = $state(false);
let starting = $state(false);
let stopping = $state(false);
let activeStage = $state("idle");
let stoppedStage = $state("");
let runStatus = $state<RunStatusResponse | null>(null);
let lastTokPerSec = $state(0);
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

let disconnect: (() => void) | null = null;

const isRunning = $derived(
  activeStage !== "idle" && activeStage !== "complete" && activeStage !== "stopped",
);
const canContinue = $derived(Boolean(runStatus?.progress.hasCheckpoint) && !cleanCache);

async function refreshRunStatus(currentSlug = slug): Promise<void> {
  if (!currentSlug) return;
  try {
    const status = await studioApi.getRunStatus(currentSlug);
    runStatus = status;
    if (status.active && !isRunning) {
      activeStage = status.activeStage ?? "starting";
    }
  } catch {
    // Ignore transient status fetch errors
  }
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
  complete: "Complete",
};

function formatStageLabel(stage: string): string {
  return STAGE_LABELS[stage] ?? stage;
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
      events = [...events.slice(-249), { id: nextEventId++, event: ev }];
      if (ev.type === "stage_start") {
        activeStage = ev.stage;
        recordStageStart(ev.stage);
      } else if (ev.type === "stage_done") {
        recordStageDone(ev.stage, ev.durationMs);
      } else if (ev.type === "llm_metrics") {
        lastTokPerSec = ev.tokensPerSec;
      } else if (ev.type === "inner_gate") {
        if (ev.passed) innerPassed++;
        else innerFailed++;
      } else if (ev.type === "monte_carlo") {
        lastWinRate = ev.winRate;
        lastMaxShare = ev.maxEndingShare;
        unreachableCount = ev.unreachableEndings.length;
      } else if (ev.type === "stopped") {
        activeStage = "stopped";
        stoppedStage = ev.stage;
        stopping = false;
        void refreshRunStatus();
      } else if (ev.type === "complete") {
        activeStage = "complete";
        stoppedStage = "";
        stopping = false;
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

async function startRun(): Promise<void> {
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
  activeStage = "starting";
  starting = true;
  try {
    await studioApi.startRun(slug, { cleanCache });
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

    <label class="cache-toggle">
      <input type="checkbox" bind:checked={cleanCache} />
      <span>Clean cache</span>
    </label>

    <button type="button" class="btn btn-primary" onclick={startRun} disabled={starting || isRunning}>
      <Icon name="play" size={14} />
      <span>
        {starting
          ? "Starting..."
          : canContinue
            ? "Continue Forge"
            : "Start Forge + Harness"}
      </span>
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

  {#if activeStage === "stopped"}
    <div class="banner banner-warning" role="status">
      <span>
        Forge stopped{stoppedStage ? ` during ${formatStageLabel(stoppedStage)}` : ""}. Completed
        stages and items are saved in the checkpoint cache — click <strong>Continue Forge</strong> to
        resume later.
      </span>
    </div>
  {/if}

  {#if runStatus?.progress.hasCheckpoint && !isRunning}
    <section class="panel checkpoint-card" aria-label="Saved checkpoint progress">
      <div class="checkpoint-row">
        <div class="checkpoint-info">
          <span class="badge badge-success">Checkpoint Saved</span>
          <span class="checkpoint-stats mono tabular">
            World Bible ✓ · Storylets {runStatus.progress.stage2Done}/{runStatus.progress.stage2Total} ·
            Scenes {runStatus.progress.stage3Done}/{runStatus.progress.stage3Total}
            {#if runStatus.progress.stage5Total > 0}
              · Locales {runStatus.progress.stage5Done}/{runStatus.progress.stage5Total}
            {/if}
          </span>
        </div>
        <span class="checkpoint-next">
          {cleanCache
            ? "Clean cache enabled (will start from scratch)"
            : `Next: ${formatStageLabel(runStatus.progress.nextStage)}`}
        </span>
      </div>
    </section>
  {/if}

  {#if activeStage === "complete"}
    <div class="banner banner-success" role="status">
      <span>Build complete. Coverage report and 9:16 mobile bundle are ready to inspect.</span>
      <div class="complete-links">
        <a class="btn btn-sm" href="/projects/{slug}/coverage">Inspect Coverage</a>
        <a class="btn btn-sm btn-primary" href="/projects/{slug}/preview">Open 9:16 Preview</a>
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
      <div class="kpi-lbl">Tokens / sec</div>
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

  {#if stages.length > 0}
    <section class="panel" aria-label="Stage progression">
      <div class="panel-header">
        <h2>Pipeline Stages</h2>
        <span class="stage-count tabular">{stages.length} stage(s)</span>
      </div>
      <div class="stage-strip">
        {#each stages as s}
          <div class="stage-chip" class:running={s.status === "running"} class:done={s.status === "done"}>
            <span class="chip-dot"></span>
            <span>{formatStageLabel(s.stage)}</span>
            {#if s.durationMs !== undefined}
              <span class="chip-dur mono tabular">{formatDuration(s.durationMs)}</span>
            {/if}
          </div>
        {/each}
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
                <code class="raw-line mono">{JSON.stringify(ev)}</code>
              {:else}
                <span class="log-tag mono tone-{item.tone}">{item.tag}</span>
                <span class="log-summary">{item.summary}</span>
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

  .stage-strip {
    padding: 14px 18px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .stage-chip {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 11px;
    border-radius: var(--radius-sm);
    font-size: 12.5px;
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    color: var(--ink-primary);
  }

  .stage-chip.running {
    background: var(--accent-soft);
    border-color: rgba(194, 82, 40, 0.35);
    color: var(--accent);
    font-weight: 600;
  }

  .stage-chip.done {
    background: var(--success-soft);
    border-color: var(--success-border);
    color: var(--success);
  }

  .chip-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: currentColor;
  }

  .chip-dur {
    font-size: 11px;
    opacity: 0.85;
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

  .trace-toggle {
    margin-left: auto;
    flex-shrink: 0;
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
    flex-shrink: 0;
    font-size: 10.5px;
    font-weight: 700;
    padding: 1px 6px;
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

    .llm-trace-grid {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 720px) {
    .page {
      padding: 16px 16px 36px;
    }

    .kpi-strip {
      grid-template-columns: 1fr;
    }
  }
</style>
