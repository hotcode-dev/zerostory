<script lang="ts">
import { page } from "$app/state";
import { connectRunEvents, studioApi } from "$lib/api";
import type { PipelineEvent } from "@zerostory/schema";
import { onDestroy, onMount } from "svelte";

const slug = $derived(page.params.slug ?? "");
let connected = $state(false);
let activeStage = $state("idle");
let lastTokPerSec = $state(0);
let innerPassed = $state(0);
let innerFailed = $state(0);
let lastWinRate = $state<number | null>(null);
let lastMaxShare = $state<number | null>(null);
let cleanCache = $state(false);
let events = $state<PipelineEvent[]>([]);
let error = $state("");

let disconnect: (() => void) | null = null;

onMount(() => {
  disconnect = connectRunEvents(
    (ev) => {
      events = [...events.slice(-199), ev];
      if (ev.type === "stage_start") activeStage = ev.stage;
      else if (ev.type === "llm_metrics") lastTokPerSec = ev.tokensPerSec;
      else if (ev.type === "inner_gate") {
        if (ev.passed) innerPassed++;
        else innerFailed++;
      } else if (ev.type === "monte_carlo") {
        lastWinRate = ev.winRate;
        lastMaxShare = ev.maxEndingShare;
      } else if (ev.type === "complete") {
        activeStage = "complete";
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
  events = [];
  innerPassed = 0;
  innerFailed = 0;
  lastWinRate = null;
  lastMaxShare = null;
  try {
    await studioApi.startRun(slug, { cleanCache });
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}

async function cancelRun(): Promise<void> {
  try {
    await studioApi.cancelRun(slug);
  } catch {
    // Ignore if no active run
  }
}
</script>

<div class="header">
  <h1>Forge &amp; Harness Run: {slug}</h1>
  <span class="ws-pill" class:on={connected}>{connected ? "WS Live" : "Reconnecting..."}</span>
</div>

<div class="controls">
  <button type="button" onclick={startRun}>Start Forge + Harness</button>
  <button type="button" class="danger" onclick={cancelRun}>Cancel</button>
  <label class="chk"><input type="checkbox" bind:checked={cleanCache} /> Clean cache</label>
  <a href="/projects/{slug}/coverage">Coverage Heatmap</a>
  <a href="/projects/{slug}/preview">9:16 Preview</a>
</div>

{#if error}<p class="err">{error}</p>{/if}

<div class="kpis">
  <div class="kpi"><div class="val">{activeStage}</div><div class="lbl">Active Stage</div></div>
  <div class="kpi"><div class="val">{lastTokPerSec.toFixed(1)}</div><div class="lbl">tok/s</div></div>
  <div class="kpi"><div class="val">{innerPassed} / {innerFailed}</div><div class="lbl">Inner Gate Pass / Retry</div></div>
  <div class="kpi"><div class="val">{lastWinRate !== null ? `${(lastWinRate * 100).toFixed(1)}%` : "—"}</div><div class="lbl">MC Win Rate</div></div>
  <div class="kpi"><div class="val">{lastMaxShare !== null ? `${(lastMaxShare * 100).toFixed(1)}%` : "—"}</div><div class="lbl">Max Ending Share</div></div>
</div>

<div class="log">
  {#each events as ev}
    <div class="log-row"><code>{JSON.stringify(ev)}</code></div>
  {:else}
    <p class="muted">No events yet. Click "Start Forge + Harness" to begin.</p>
  {/each}
</div>

<style>
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
  .ws-pill { padding: 4px 10px; border-radius: 99px; font-size: 0.78rem; background: rgba(231, 111, 81, 0.25); color: #ffb4a2; }
  .ws-pill.on { background: rgba(91, 192, 190, 0.2); color: #5bc0be; }
  .controls { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-bottom: 18px; }
  .controls a { color: #5bc0be; text-decoration: none; font-weight: 600; }
  button { background: #f4a261; color: #0b132b; border: none; padding: 9px 16px; border-radius: 8px; font-weight: 700; cursor: pointer; }
  button.danger { background: #e76f51; color: #fff; }
  .chk { display: flex; align-items: center; gap: 6px; font-size: 0.9rem; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .kpi { background: #1c2541; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 10px; padding: 12px; }
  .val { font-size: 1.35rem; font-weight: 700; color: #5bc0be; }
  .lbl { font-size: 0.78rem; color: #cbd5e1; }
  .log { background: #050914; border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 10px; padding: 12px; max-height: 420px; overflow: auto; font-size: 0.78rem; }
  .log-row { padding: 3px 0; border-bottom: 1px solid rgba(255, 255, 255, 0.05); }
  .err { color: #ffb4a2; }
  .muted { color: #94a3b8; }
</style>
