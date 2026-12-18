<script lang="ts">
import { studioApi } from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import { onMount } from "svelte";

let baseUrl = $state("http://127.0.0.1:8000/v1");
let model = $state("qwen4-35B-A3B");
let structuredOutputMode = $state<"json_schema" | "json_object">("json_schema");
let extraBodyText = $state("");
let timeoutMs = $state(120000);
let maxCalls = $state<number | undefined>(undefined);
let hasApiKey = $state(false);
let loading = $state(true);
let saving = $state(false);
let testing = $state(false);
let models = $state<string[]>([]);
let tokensPerSec = $state<number | null>(null);
let testSummary = $state("");
let status = $state("");
let error = $state("");

onMount(async () => {
  try {
    const res = await studioApi.getSettings();
    baseUrl = res.config.baseUrl;
    model = res.config.model;
    structuredOutputMode = res.config.structuredOutputMode;
    extraBodyText = res.config.extraBody ? JSON.stringify(res.config.extraBody, null, 2) : "";
    timeoutMs = res.config.timeoutMs;
    maxCalls = res.config.maxCalls;
    hasApiKey = res.hasApiKey;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
});

async function save(e: Event): Promise<void> {
  e.preventDefault();
  error = "";
  status = "";
  saving = true;
  try {
    const extraBody = extraBodyText.trim()
      ? (JSON.parse(extraBodyText) as Record<string, unknown>)
      : undefined;
    await studioApi.saveSettings({
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      structuredOutputMode,
      extraBody,
      timeoutMs: Number(timeoutMs),
      maxCalls: maxCalls ? Number(maxCalls) : undefined,
    });
    status = "Saved to .zerostory/settings.json. API keys remain read-only from server env.";
    await workspace.refreshSettings();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    saving = false;
  }
}

async function testConnection(): Promise<void> {
  error = "";
  testSummary = "";
  tokensPerSec = null;
  testing = true;
  try {
    const res = await studioApi.testProvider();
    models = res.models;
    tokensPerSec = res.tokensPerSec;
    testSummary = `Connected — ${res.models.length} model(s) discovered.`;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    testing = false;
  }
}
</script>

<div class="page">
  <header class="page-header">
    <div>
      <h1>Provider Settings</h1>
      <p class="page-desc">
        Configure the OpenAI-compatible local or remote LLM endpoint used by Forge runs.
      </p>
    </div>
    <span class="badge" class:badge-success={hasApiKey}>
      OPENAI_API_KEY: {hasApiKey ? "Configured in env" : "Not set (optional for local)"}
    </span>
  </header>

  {#if status}
    <div class="banner banner-success" role="status">{status}</div>
  {/if}
  {#if error}
    <div class="banner banner-danger" role="alert">{error}</div>
  {/if}

  <div class="settings-grid">
    <section class="panel">
      <div class="panel-header">
        <h2>Endpoint Configuration</h2>
      </div>
      <div class="panel-body">
        {#if loading}
          <div class="skeleton-stack">
            <div class="skeleton" style="height: 44px;"></div>
            <div class="skeleton" style="height: 44px;"></div>
            <div class="skeleton" style="height: 88px;"></div>
          </div>
        {:else}
          <form class="form" onsubmit={save}>
            <div class="field">
              <label class="field-label" for="provider-url">Base URL</label>
              <input
                id="provider-url"
                class="input mono"
                type="url"
                bind:value={baseUrl}
                required
              />
            </div>

            <div class="field">
              <label class="field-label" for="provider-model">Model ID</label>
              <input
                id="provider-model"
                class="input mono"
                type="text"
                bind:value={model}
                required
              />
            </div>

            <div class="field-row">
              <div class="field">
                <label class="field-label" for="provider-mode">Structured Output Mode</label>
                <select id="provider-mode" class="select" bind:value={structuredOutputMode}>
                  <option value="json_schema">json_schema (strict depth-2)</option>
                  <option value="json_object">json_object (prompt-inlined schema)</option>
                </select>
              </div>

              <div class="field">
                <label class="field-label" for="provider-timeout">Timeout (ms)</label>
                <input
                  id="provider-timeout"
                  class="input mono tabular"
                  type="number"
                  min="1000"
                  step="1000"
                  bind:value={timeoutMs}
                  required
                />
              </div>
            </div>

            <div class="field">
              <label class="field-label" for="provider-max-calls">
                Max Calls Circuit Breaker (optional)
              </label>
              <input
                id="provider-max-calls"
                class="input mono tabular"
                type="number"
                min="1"
                placeholder="Unlimited"
                bind:value={maxCalls}
              />
              <span class="field-hint">
                Stops a Forge run automatically if total LLM requests exceed this limit.
              </span>
            </div>

            <div class="field">
              <label class="field-label" for="provider-extra">Extra Body JSON (optional)</label>
              <textarea
                id="provider-extra"
                class="textarea mono"
                rows="4"
                placeholder={`{"chat_template_kwargs":{"enable_thinking":false}}`}
                bind:value={extraBodyText}
              ></textarea>
            </div>

            <div class="actions">
              <button type="submit" class="btn btn-primary" disabled={saving}>
                <Icon name="check" size={14} />
                <span>{saving ? "Saving..." : "Save Settings"}</span>
              </button>
              <button type="button" class="btn" onclick={testConnection} disabled={testing}>
                <Icon name="bolt" size={14} />
                <span>{testing ? "Testing..." : "Test Connection"}</span>
              </button>
            </div>
          </form>
        {/if}
      </div>
    </section>

    <aside class="panel diag-panel">
      <div class="panel-header">
        <h2>Connection Diagnostics</h2>
      </div>
      <div class="panel-body diag-body">
        <div class="metric-tile">
          <div class="metric-value tabular">
            {tokensPerSec !== null ? `${tokensPerSec.toFixed(1)} tok/s` : "—"}
          </div>
          <div class="metric-label">Measured Generation Speed</div>
        </div>

        {#if testSummary}
          <div class="banner banner-success">{testSummary}</div>
        {:else}
          <p class="diag-hint">
            Save your endpoint settings, then run <strong>Test Connection</strong> to verify
            reachability, measure generation throughput, and list available models.
          </p>
        {/if}

        {#if models.length > 0}
          <div class="models-block">
            <div class="field-label">Discovered Models (click to select)</div>
            <div class="model-list">
              {#each models as m}
                <button
                  type="button"
                  class="model-item mono"
                  class:selected={model === m}
                  onclick={() => (model = m)}
                >
                  <span>{m}</span>
                  {#if model === m}
                    <Icon name="check" size={13} />
                  {/if}
                </button>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    </aside>
  </div>
</div>

<style>
  .page {
    padding: 28px 32px 48px;
    max-width: 1120px;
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
    max-width: 65ch;
  }

  .settings-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(280px, 0.9fr);
    gap: 20px;
    align-items: start;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: 15px;
  }

  .field-row {
    display: grid;
    grid-template-columns: 1.2fr 0.8fr;
    gap: 12px;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    padding-top: 4px;
  }

  .skeleton-stack {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .diag-body {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .metric-tile {
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    padding: 14px 16px;
  }

  .metric-value {
    font-size: 1.5rem;
    font-weight: 700;
    color: var(--ink-primary);
    letter-spacing: -0.02em;
  }

  .metric-label {
    font-size: 12px;
    color: var(--ink-muted);
    margin-top: 2px;
  }

  .diag-hint {
    margin: 0;
    font-size: 13px;
    color: var(--ink-secondary);
    line-height: 1.55;
  }

  .models-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .model-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    max-height: 280px;
    overflow-y: auto;
  }

  .model-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    width: 100%;
    text-align: left;
    padding: 7px 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-input);
    color: var(--ink-primary);
    font-size: 12px;
    cursor: pointer;
    transition: border-color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
  }

  .model-item:hover {
    border-color: var(--border-strong);
    background: var(--bg-ground);
  }

  .model-item.selected {
    border-color: var(--success);
    background: var(--success-soft);
    color: var(--success);
    font-weight: 600;
  }

  @media (max-width: 900px) {
    .settings-grid {
      grid-template-columns: 1fr;
    }
  }

  @media (max-width: 720px) {
    .page {
      padding: 18px 16px 36px;
    }

    .field-row {
      grid-template-columns: 1fr;
    }
  }
</style>
