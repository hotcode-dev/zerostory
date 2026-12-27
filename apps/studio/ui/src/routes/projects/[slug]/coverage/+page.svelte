<script lang="ts">
import { page } from "$app/state";
import { type SimulateStrategy, studioApi } from "$lib/api";
import DiagnosticsPanel from "$lib/components/DiagnosticsPanel.svelte";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type { HarnessDiagnostic } from "@zerostory/schema";

const STRATEGY_OPTIONS: ReadonlyArray<{ value: SimulateStrategy; label: string }> = [
  { value: "all", label: "All Bots (6)" },
  { value: "smart_human", label: "Smart Human" },
  { value: "cautious", label: "Cautious" },
  { value: "greedy", label: "Greedy" },
  { value: "explorer", label: "Explorer" },
  { value: "reckless", label: "Reckless" },
  { value: "random", label: "Random" },
];

const RUN_PRESETS: ReadonlyArray<number> = [300, 1000, 5000];

const slug = $derived(page.params.slug ?? "");
const project = $derived(workspace.findProject(slug));
let reloadKey = $state(0);
let reportUrl = $state("");
let simulating = $state(false);
let errorMsg = $state("");
let diagnostics = $state<HarnessDiagnostic[]>([]);
let selectedStrategy = $state<SimulateStrategy>("all");
let selectedRuns = $state<number>(5000);

const cliCmd = $derived(
  `zerostory simulate "${project?.dir ?? slug}" --runs ${selectedRuns}${selectedStrategy !== "all" ? ` --strategy ${selectedStrategy}` : ""} --report --json`,
);

function onStrategyChange(next: SimulateStrategy): void {
  selectedStrategy = next;
  if (next === "all" && selectedRuns === 300) {
    selectedRuns = 5000;
  } else if (next !== "all" && selectedRuns === 5000) {
    selectedRuns = 1000;
  }
}

async function loadUrl(): Promise<void> {
  if (!slug) return;
  try {
    const [res, worldRes] = await Promise.all([
      studioApi.getPreviewUrls(slug),
      studioApi.getWorld(slug).catch(() => null),
    ]);
    reportUrl = res.reportUrl;
    if (worldRes?.diagnostics) {
      diagnostics = worldRes.diagnostics;
    }
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  }
}

async function runSimulate(): Promise<void> {
  simulating = true;
  errorMsg = "";
  try {
    const res = await studioApi.simulate(slug, selectedRuns, 1, selectedStrategy);
    diagnostics = res.diagnostics;
    await workspace.refreshProjects();
    if (!res.ok) {
      errorMsg = `Simulation reported ${res.summary.errorCount} error(s) and ${res.summary.warningCount} warning(s).`;
    }
    reloadKey++;
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    simulating = false;
  }
}

$effect(() => {
  void slug;
  void loadUrl();
});
</script>

<WorldMeridian
  {slug}
  activeStage="coverage"
  subtitle="Cookie-free CSP-hashed coverage heatmap (report.html)"
>
  {#snippet actions()}
    <select
      class="select toolbar-select"
      aria-label="Simulation bot strategy"
      disabled={simulating}
      value={selectedStrategy}
      onchange={(e) => onStrategyChange((e.currentTarget as HTMLSelectElement).value as SimulateStrategy)}
    >
      {#each STRATEGY_OPTIONS as opt}
        <option value={opt.value}>{opt.label}</option>
      {/each}
    </select>
    <select
      class="select toolbar-select toolbar-runs mono"
      aria-label="Simulation run count"
      disabled={simulating}
      value={String(selectedRuns)}
      onchange={(e) => {
        selectedRuns = Number((e.currentTarget as HTMLSelectElement).value);
      }}
    >
      {#each RUN_PRESETS as count}
        <option value={String(count)}>{count} runs</option>
      {/each}
    </select>
    <button type="button" class="btn btn-primary" disabled={simulating} onclick={runSimulate}>
      {simulating ? "Simulating..." : "Run Simulate"}
    </button>
    <button type="button" class="btn" onclick={() => reloadKey++}>
      <Icon name="refresh" size={14} />
      <span>Reload</span>
    </button>
    {#if reportUrl}
      <a class="btn" href={reportUrl} target="_blank" rel="noopener noreferrer">
        <Icon name="external" size={14} />
        <span>Open Standalone</span>
      </a>
    {/if}
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if errorMsg}
    <div class="banner banner-danger" role="alert"><span>{errorMsg}</span></div>
  {/if}
  <DiagnosticsPanel {diagnostics} />
  {#if !project?.hasReport}
    <section class="panel empty-panel">
      <Icon name="coverage" size={30} />
      <h2>No coverage report generated yet</h2>
      <p>Run a simulation to generate <code class="mono">report.html</code> and <code class="mono">report.json</code>.</p>
      <button type="button" class="btn btn-primary" disabled={simulating} onclick={runSimulate}>
        Run Simulate ({selectedRuns})
      </button>
      <code class="mono cli-cmd">{cliCmd}</code>
    </section>
  {:else if reportUrl}
    <div class="frame-shell">
      {#key `${slug}-${reloadKey}`}
        <iframe class="report-frame" title="Coverage Heatmap" src="{reportUrl}?r={reloadKey}"></iframe>
      {/key}
    </div>
  {/if}
</div>

<style>
  .toolbar-select {
    width: auto;
    min-width: 136px;
    padding: 6px 28px 6px 10px;
    font-size: 12.5px;
    height: 32px;
  }
  .toolbar-runs {
    min-width: 102px;
  }
  .page {
    padding: 20px 28px 28px;
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .empty-panel {
    max-width: 560px;
    margin: 36px auto;
    padding: 36px 28px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .cli-cmd {
    font-size: 12px;
    color: var(--ink-muted);
  }
  .frame-shell {
    flex: 1;
    min-height: calc(100vh - 200px);
    border-radius: var(--radius-lg);
    overflow: hidden;
    border: 1px solid var(--border-default);
    display: flex;
  }
  .report-frame {
    width: 100%;
    height: 100%;
    min-height: calc(100vh - 200px);
    border: none;
    background: #0b132b;
  }
</style>
