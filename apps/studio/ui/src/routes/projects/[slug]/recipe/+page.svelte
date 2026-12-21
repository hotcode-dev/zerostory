<script lang="ts">
import { page } from "$app/state";
import { ApiError, connectStudioEvents, studioApi } from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type { HarnessDiagnostic, WorldSourceConfig } from "@zerostory/schema";

const slug = $derived(page.params.slug ?? "");

let loading = $state(true);
let saving = $state(false);
let runningOp = $state("");
let etag = $state("");
let worldDir = $state("");
let world = $state<WorldSourceConfig | null>(null);
let jsonText = $state("");
let stale = $state(false);
let conflictMsg = $state("");
let errorMsg = $state("");
let statusMsg = $state("");
let diagnostics = $state<HarnessDiagnostic[]>([]);
let sseConnected = $state(false);

async function loadWorld(): Promise<void> {
  if (!slug) return;
  loading = true;
  errorMsg = "";
  conflictMsg = "";
  try {
    const res = await studioApi.getWorld(slug);
    world = res.world;
    etag = res.etag;
    worldDir = res.dir;
    stale = res.stale;
    jsonText = JSON.stringify(res.world, null, 2);
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
}

async function handleSave(): Promise<void> {
  if (!slug || !etag) return;
  errorMsg = "";
  conflictMsg = "";
  statusMsg = "";
  let parsed: WorldSourceConfig;
  try {
    parsed = JSON.parse(jsonText) as WorldSourceConfig;
  } catch (err) {
    errorMsg = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    return;
  }
  saving = true;
  try {
    const merged: WorldSourceConfig = { ...(world ?? ({} as WorldSourceConfig)), ...parsed };
    const res = await studioApi.saveWorld(slug, merged, etag);
    world = res.world;
    etag = res.etag;
    stale = res.stale;
    diagnostics = res.diagnostics;
    jsonText = JSON.stringify(res.world, null, 2);
    statusMsg = `Saved world.json (${res.diagnostics.filter((d) => d.severity === "error").length} error(s), ${res.diagnostics.filter((d) => d.severity === "warning").length} warning(s)).`;
    await workspace.refreshProjects();
  } catch (err) {
    if (err instanceof ApiError && err.status === 412) {
      conflictMsg =
        "world.json was modified on disk since you loaded it (412 Precondition Failed). Reload to inspect latest changes.";
    } else {
      errorMsg = err instanceof Error ? err.message : String(err);
    }
  } finally {
    saving = false;
  }
}

async function runOp(kind: "validate" | "simulate" | "build"): Promise<void> {
  if (!slug) return;
  runningOp = kind;
  errorMsg = "";
  statusMsg = "";
  try {
    const res =
      kind === "validate"
        ? await studioApi.validate(slug)
        : kind === "simulate"
          ? await studioApi.simulate(slug, 250, 1)
          : await studioApi.build(slug, false);
    diagnostics = res.diagnostics;
    statusMsg = `${kind}: ${res.ok ? "OK" : "FAILED"} (${res.summary.errorCount} err, ${res.summary.warningCount} warn)`;
    if (kind === "build" && res.ok) stale = false;
    await workspace.refreshProjects();
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    runningOp = "";
  }
}

$effect(() => {
  const current = slug;
  void workspace.worldVersion;
  if (!current) return;
  void loadWorld();
  return connectStudioEvents(
    current,
    (ev) => {
      if (ev.type === "source_changed") stale = ev.stale;
      if (ev.type === "build_completed" && ev.ok) stale = false;
    },
    (conn) => {
      sseConnected = conn;
    },
  );
});
</script>

<WorldMeridian
  {slug}
  activeStage="recipe"
  subtitle="Edit world.json with ETag concurrency safety and cross-file validation diagnostics"
>
  {#snippet actions()}
    <span class="badge mono">{sseConnected ? "SSE live" : "SSE offline"}</span>
    <button type="button" class="btn" disabled={Boolean(runningOp)} onclick={() => runOp("validate")}>Validate</button>
    <button type="button" class="btn" disabled={Boolean(runningOp)} onclick={() => runOp("simulate")}>Simulate (250)</button>
    <button type="button" class="btn" disabled={Boolean(runningOp)} onclick={() => runOp("build")}>Build</button>
    <button type="button" class="btn btn-primary" disabled={saving || loading} onclick={handleSave}>
      {saving ? "Saving..." : "Save world.json"}
    </button>
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if conflictMsg}
    <div class="banner banner-danger" role="alert">
      <span>{conflictMsg}</span>
      <button type="button" class="btn btn-sm" onclick={loadWorld}>Reload from disk</button>
    </div>
  {/if}
  {#if errorMsg}
    <div class="banner banner-danger" role="alert"><span>{errorMsg}</span></div>
  {/if}
  {#if statusMsg}
    <div class="banner banner-success" role="status"><span>{statusMsg}</span></div>
  {/if}
  {#if stale}
    <div class="banner banner-warning" role="status">
      <span>Source changes detected since last build. Run Build to refresh <code class="mono">dist/</code>.</span>
    </div>
  {/if}

  <section class="panel">
    <div class="panel-header">
      <h2>world.json</h2>
      <span class="badge mono">ETag: {etag ? etag.slice(0, 14) : "—"}</span>
    </div>
    <div class="editor-wrap">
      {#if loading}
        <p class="muted">Loading world.json...</p>
      {:else}
        <textarea class="json-editor mono" bind:value={jsonText} spellcheck="false"></textarea>
        <div class="cli-hint mono">
          <span>CLI:</span>
          <code>zerostory validate "{worldDir || slug}" --json</code>
        </div>
      {/if}
    </div>
  </section>

  {#if diagnostics.length > 0}
    <section class="panel">
      <div class="panel-header">
        <h2>Diagnostics</h2>
        <span class="badge tabular">{diagnostics.length}</span>
      </div>
      <div class="diag-list">
        {#each diagnostics as d}
          <div class="diag-row" class:error={d.severity === "error"}>
            <span class="badge mono">{d.code}</span>
            <span class="diag-msg">{d.message}</span>
            {#if d.file}
              <span class="diag-file mono">{d.file}{d.pointer ?? ""}</span>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {/if}
</div>

<style>
  .page {
    padding: 20px 28px 40px;
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 1180px;
    width: 100%;
  }
  .editor-wrap {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .json-editor {
    width: 100%;
    min-height: 460px;
    padding: 14px;
    font-size: 12.5px;
    line-height: 1.5;
    border-radius: 6px;
    border: 1px solid var(--border-default);
    background: var(--bg-recessed);
    color: var(--ink-primary);
    resize: vertical;
  }
  .cli-hint {
    font-size: 12px;
    color: var(--ink-muted);
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }
  .diag-list {
    display: flex;
    flex-direction: column;
  }
  .diag-row {
    display: flex;
    align-items: baseline;
    gap: 10px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--border-subtle);
    font-size: 13px;
    flex-wrap: wrap;
  }
  .diag-row.error {
    background: rgba(178, 55, 38, 0.06);
  }
  .diag-msg {
    flex: 1;
  }
  .diag-file {
    font-size: 11.5px;
    color: var(--ink-muted);
  }
  .muted {
    color: var(--ink-muted);
    font-size: 13px;
  }
</style>
