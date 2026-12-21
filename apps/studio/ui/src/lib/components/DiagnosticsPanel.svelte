<script lang="ts">
import Icon from "$lib/components/Icon.svelte";
import type { HarnessDiagnostic } from "@zerostory/schema";

const {
  diagnostics,
  title = "Validator Diagnostics",
  subtitle,
  onDismiss,
}: {
  diagnostics: HarnessDiagnostic[];
  title?: string;
  subtitle?: string;
  onDismiss?: () => void;
} = $props();

let filter = $state<"all" | "error" | "warning">("all");

const errorCount = $derived(diagnostics.filter((d) => d.severity === "error").length);
const warningCount = $derived(diagnostics.filter((d) => d.severity === "warning").length);

const orderedDiagnostics = $derived.by(() => {
  const filtered =
    filter === "all" ? diagnostics : diagnostics.filter((d) => d.severity === filter);
  return [...filtered].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === "error" ? -1 : 1;
    return a.tier - b.tier;
  });
});

function formatLocation(d: HarnessDiagnostic): string {
  const parts: string[] = [];
  if (d.file) parts.push(`${d.file}${d.pointer ?? ""}`);
  if (d.chunkId) parts.push(`chunk:${d.chunkId}`);
  if (d.storyletId) parts.push(`storylet:${d.storyletId}`);
  if (d.entityId && d.entityId !== d.storyletId) parts.push(`entity:${d.entityId}`);
  if (d.locale) parts.push(`locale:${d.locale}`);
  return parts.join(" · ");
}

$effect(() => {
  if (filter === "error" && errorCount === 0) filter = "all";
  if (filter === "warning" && warningCount === 0) filter = "all";
});
</script>

{#if diagnostics.length > 0}
  <section
    class="panel diag-panel"
    class:has-errors={errorCount > 0}
    aria-label={title}
    role={errorCount > 0 ? "alert" : "status"}
  >
    <div class="panel-header diag-header">
      <div class="diag-title-group">
        <span class="diag-icon" class:error={errorCount > 0}>
          <Icon name="alert" size={16} />
        </span>
        <div>
          <h2>{title}</h2>
          {#if subtitle}
            <p class="diag-subtitle">{subtitle}</p>
          {/if}
        </div>
      </div>

      <div class="diag-controls">
        {#if errorCount > 0 && warningCount > 0}
          <div class="segmented" role="group" aria-label="Filter diagnostics">
            <button type="button" class:active={filter === "all"} onclick={() => (filter = "all")}>
              All ({diagnostics.length})
            </button>
            <button
              type="button"
              class:active={filter === "error"}
              onclick={() => (filter = "error")}
            >
              Errors ({errorCount})
            </button>
            <button
              type="button"
              class:active={filter === "warning"}
              onclick={() => (filter = "warning")}
            >
              Warnings ({warningCount})
            </button>
          </div>
        {:else}
          {#if errorCount > 0}
            <span class="badge badge-danger tabular">{errorCount} error{errorCount === 1 ? "" : "s"}</span>
          {/if}
          {#if warningCount > 0}
            <span class="badge badge-warning tabular">{warningCount} warning{warningCount === 1 ? "" : "s"}</span>
          {/if}
        {/if}

        {#if onDismiss}
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            aria-label="Dismiss diagnostics"
            onclick={onDismiss}
          >
            <Icon name="close" size={14} />
          </button>
        {/if}
      </div>
    </div>

    <div class="diag-list">
      {#each orderedDiagnostics as d}
        {@const location = formatLocation(d)}
        <div class="diag-row" class:error={d.severity === "error"} class:warning={d.severity === "warning"}>
          <div class="diag-badges">
            <span class="badge" class:badge-danger={d.severity === "error"} class:badge-warning={d.severity === "warning"}>
              {d.severity}
            </span>
            <span class="badge mono">{d.code}</span>
          </div>
          <div class="diag-content">
            <div class="diag-msg">{d.message}</div>
            {#if d.hint}
              <div class="diag-hint">{d.hint}</div>
            {/if}
            {#if location}
              <div class="diag-loc mono">{location}</div>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  </section>
{/if}

<style>
  .diag-panel {
    width: 100%;
    overflow: hidden;
  }
  .diag-panel.has-errors {
    border-color: var(--danger-border);
  }
  .diag-header {
    flex-wrap: wrap;
    gap: 10px;
  }
  .diag-title-group {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .diag-icon {
    color: var(--warning);
    display: inline-flex;
    align-items: center;
  }
  .diag-icon.error {
    color: var(--danger);
  }
  .diag-subtitle {
    margin: 1px 0 0;
    font-size: 12px;
    color: var(--ink-muted);
  }
  .diag-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .diag-list {
    display: flex;
    flex-direction: column;
    max-height: 360px;
    overflow-y: auto;
  }
  .diag-row {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    padding: 11px 18px;
    border-bottom: 1px solid var(--border-subtle);
    font-size: 13px;
  }
  .diag-row:last-child {
    border-bottom: none;
  }
  .diag-row.error {
    background: rgba(184, 50, 39, 0.045);
  }
  .diag-row.warning {
    background: rgba(154, 101, 8, 0.03);
  }
  .diag-badges {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
    flex-wrap: wrap;
    padding-top: 1px;
  }
  .diag-content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .diag-msg {
    color: var(--ink-primary);
    overflow-wrap: break-word;
  }
  .diag-hint {
    font-size: 12px;
    color: var(--ink-secondary);
    overflow-wrap: break-word;
  }
  .diag-loc {
    font-size: 11.5px;
    color: var(--ink-muted);
    overflow-wrap: break-word;
  }
  @media (max-width: 640px) {
    .diag-row {
      flex-direction: column;
      gap: 6px;
      padding: 10px 14px;
    }
  }
</style>
