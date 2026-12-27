<script lang="ts">
import { studioApi } from "$lib/api";
import DiagnosticsPanel from "$lib/components/DiagnosticsPanel.svelte";
import Icon from "$lib/components/Icon.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type { HarnessDiagnostic } from "@zerostory/schema";
import { onMount } from "svelte";

let busySlug = $state("");
let feedback = $state("");
let feedbackOk = $state(true);
let lastDiagnostics = $state<HarnessDiagnostic[]>([]);
let lastContext = $state("");
let error = $state("");

async function runAction(slug: string, kind: "validate" | "simulate" | "build"): Promise<void> {
  busySlug = `${slug}:${kind}`;
  error = "";
  feedback = "";
  lastDiagnostics = [];
  lastContext = "";
  try {
    const res =
      kind === "validate"
        ? await studioApi.validate(slug)
        : kind === "simulate"
          ? await studioApi.simulate(slug, 5000, 1)
          : await studioApi.build(slug, false);
    feedbackOk = res.ok;
    feedback = `${slug} ${kind}: ${res.ok ? "OK" : "FAILED"} (${res.summary.errorCount} err, ${res.summary.warningCount} warn)`;
    lastDiagnostics = res.diagnostics;
    lastContext = `${slug} · ${kind}`;
    await workspace.refreshProjects();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    busySlug = "";
  }
}

onMount(() => {
  void workspace.refreshProjects();
});
</script>

<div class="page">
  <header class="page-header">
    <div>
      <h1>Worlds</h1>
      <p class="page-desc">
        Inspect discovered <code class="mono">world.json</code> projects, run deterministic validation and Monte Carlo simulations, and preview headless World Packs.
      </p>
    </div>
    <button type="button" class="btn" onclick={() => workspace.refreshProjects()} disabled={workspace.loadingProjects}>
      <Icon name="refresh" size={14} />
      <span>Refresh</span>
    </button>
  </header>

  {#if feedback}
    <div
      class="banner"
      class:banner-success={feedbackOk}
      class:banner-danger={!feedbackOk}
      role={feedbackOk ? "status" : "alert"}
    >
      <span>{feedback}</span>
    </div>
  {/if}
  {#if error || workspace.projectsError}
    <div class="banner banner-danger" role="alert"><span>{error || workspace.projectsError}</span></div>
  {/if}
  <DiagnosticsPanel
    diagnostics={lastDiagnostics}
    subtitle={lastContext}
    onDismiss={() => (lastDiagnostics = [])}
  />

  <section class="panel" aria-label="World inventory">
    <div class="panel-header">
      <h2>Local Directory Scan</h2>
      <span class="badge tabular">{workspace.projects.length}</span>
    </div>

    {#if workspace.projects.length === 0}
      <div class="empty-state">
        <Icon name="worlds" size={28} />
        <h3>No worlds found</h3>
        <p>Run <code class="mono">zerostory init my-world</code> or launch Studio inside a folder containing <code class="mono">world.json</code>.</p>
      </div>
    {:else}
      <div class="world-list">
        {#each workspace.projects as project}
          <article class="world-row">
            <div class="world-meta">
              <a class="world-title" href="/projects/{project.slug}/recipe">{project.title}</a>
              <div class="world-path mono">{project.dir}</div>
            </div>

            <div class="world-status">
              {#if project.disambiguated}
                <span class="badge">disambiguated</span>
              {/if}
              {#if project.storyletCount !== undefined}
                <span class="badge tabular">{project.storyletCount} storylets</span>
              {/if}
              <span class="badge" class:badge-success={project.hasDist && !project.stale}>
                {!project.hasDist ? "Unbuilt" : project.stale ? "Stale" : "Built"}
              </span>
              <span class="badge" class:badge-success={project.hasReport}>
                {project.hasReport ? "Report" : "No Report"}
              </span>
            </div>

            <div class="world-actions">
              <button type="button" class="btn btn-sm" disabled={Boolean(busySlug)} onclick={() => runAction(project.slug, "validate")}>
                Validate
              </button>
              <button type="button" class="btn btn-sm" disabled={Boolean(busySlug)} onclick={() => runAction(project.slug, "simulate")}>
                Simulate
              </button>
              <button type="button" class="btn btn-sm" disabled={Boolean(busySlug)} onclick={() => runAction(project.slug, "build")}>
                Build
              </button>
              <a class="btn btn-sm" href="/projects/{project.slug}/recipe">Config</a>
              <a class="btn btn-sm" href="/projects/{project.slug}/storylets">Storylets</a>
              <a class="btn btn-sm" href="/projects/{project.slug}/coverage">Coverage</a>
              <a class="btn btn-sm btn-primary" href="/projects/{project.slug}/preview">Preview</a>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </section>
</div>

<style>
  .page {
    padding: 28px 32px 48px;
    max-width: 1180px;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .page-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }
  .page-header h1 {
    font-size: 1.6rem;
    font-weight: 700;
  }
  .page-desc {
    margin: 4px 0 0;
    color: var(--ink-muted);
    font-size: 13.5px;
    max-width: 68ch;
  }
  .empty-state {
    padding: 44px 24px;
    text-align: center;
    color: var(--ink-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }
  .world-list {
    display: flex;
    flex-direction: column;
  }
  .world-row {
    display: grid;
    grid-template-columns: minmax(220px, 1.4fr) auto auto;
    align-items: center;
    gap: 16px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border-subtle);
  }
  .world-row:last-child {
    border-bottom: none;
  }
  .world-title {
    font-size: 15px;
    font-weight: 700;
    color: var(--ink-primary);
    text-decoration: none;
  }
  .world-path {
    font-size: 11.5px;
    color: var(--ink-muted);
    margin-top: 2px;
    word-break: break-all;
  }
  .world-status,
  .world-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  @media (max-width: 960px) {
    .world-row {
      grid-template-columns: 1fr;
    }
  }
</style>
