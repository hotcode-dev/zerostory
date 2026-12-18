<script lang="ts">
import { page } from "$app/state";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";

const slug = $derived(page.params.slug ?? "");
const project = $derived(workspace.findProject(slug));
let reloadKey = $state(0);
let forceShowFrame = $state(false);

const showEmptyState = $derived(!forceShowFrame && Boolean(project) && !project?.hasReport);
</script>

<WorldMeridian
  {slug}
  activeStage="coverage"
  subtitle="Read-only Phase/Beat Matrix &amp; Coverage Heatmap (worlds/{slug}/report.html)"
>
  {#snippet actions()}
    <button type="button" class="btn" onclick={() => reloadKey++}>
      <Icon name="refresh" size={14} />
      <span>Reload Report</span>
    </button>
    <a
      class="btn"
      href="/api/projects/{slug}/report"
      target="_blank"
      rel="noopener noreferrer"
    >
      <Icon name="external" size={14} />
      <span>Open Standalone</span>
    </a>
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if showEmptyState}
    <section class="panel empty-panel">
      <Icon name="coverage" size={30} />
      <h2>No coverage report generated yet</h2>
      <p>
        Run the Forge &amp; Harness pipeline for <code class="mono">{slug}</code> to generate the
        Phase/Beat Matrix, Monte Carlo ending distribution, and 1-hop Flag/Item inspector.
      </p>
      <div class="empty-actions">
        <a class="btn btn-primary" href="/projects/{slug}/run">
          <Icon name="play" size={14} />
          <span>Go to Forge Run</span>
        </a>
        <button type="button" class="btn" onclick={() => (forceShowFrame = true)}>
          <span>Load Report Anyway</span>
        </button>
      </div>
    </section>
  {:else}
    <div class="frame-shell">
      {#key `${slug}-${reloadKey}`}
        <iframe
          class="report-frame"
          title="Phase/Beat Matrix and Coverage Heatmap"
          src="/api/projects/{slug}/report"
        ></iframe>
      {/key}
    </div>
  {/if}
</div>

<style>
  .page {
    padding: 20px 28px 28px;
    flex: 1;
    display: flex;
    flex-direction: column;
  }

  .empty-panel {
    max-width: 560px;
    margin: 36px auto;
    padding: 36px 28px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--ink-muted);
  }

  .empty-panel h2 {
    font-size: 1.15rem;
    color: var(--ink-primary);
  }

  .empty-panel p {
    margin: 0;
    font-size: 13.5px;
    max-width: 48ch;
  }

  .empty-actions {
    display: flex;
    gap: 10px;
    margin-top: 8px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .frame-shell {
    flex: 1;
    min-height: calc(100vh - 200px);
    border-radius: var(--radius-lg);
    overflow: hidden;
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
    box-shadow: var(--shadow-sm);
    display: flex;
  }

  .report-frame {
    width: 100%;
    height: 100%;
    min-height: calc(100vh - 200px);
    border: none;
    background: #0b132b;
  }

  @media (max-width: 720px) {
    .page {
      padding: 16px;
    }
  }
</style>
