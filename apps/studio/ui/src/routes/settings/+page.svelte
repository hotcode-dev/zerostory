<script lang="ts">
import { studioApi } from "$lib/api";
import { onMount } from "svelte";

let baseUrl = $state("http://127.0.0.1:8000/v1");
let model = $state("qwen4-35B-A3B");
let structuredOutputMode = $state<"json_schema" | "json_object">("json_schema");
let extraBodyText = $state("");
let timeoutMs = $state(120000);
let maxCalls = $state<number | undefined>(undefined);
let hasApiKey = $state(false);
let models = $state<string[]>([]);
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
  }
});

async function save(e: Event): Promise<void> {
  e.preventDefault();
  error = "";
  status = "";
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
    status = "Settings saved to .zerostory/settings.json (API keys are never written to disk).";
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}

async function testConnection(): Promise<void> {
  error = "";
  testSummary = "Testing connection...";
  try {
    const res = await studioApi.testProvider();
    models = res.models;
    testSummary = `Connected! ${res.models.length} model(s) found • ${res.tokensPerSec.toFixed(1)} tok/s`;
  } catch (err) {
    testSummary = "";
    error = err instanceof Error ? err.message : String(err);
  }
}
</script>

<h1>Provider Settings</h1>
<p class="env-badge">
  OPENAI_API_KEY env var: <strong>{hasApiKey ? "Configured" : "Not set (optional for local LLM)"}</strong>
</p>

<form class="form" onsubmit={save}>
  <label>
    Base URL
    <input type="url" bind:value={baseUrl} required />
  </label>
  <label>
    Model ID
    <input type="text" bind:value={model} required />
  </label>
  <label>
    Structured Output Mode
    <select bind:value={structuredOutputMode}>
      <option value="json_schema">json_schema (strict depth-2)</option>
      <option value="json_object">json_object (prompt-inlined schema)</option>
    </select>
  </label>
  <label>
    Timeout (ms)
    <input type="number" min="1000" bind:value={timeoutMs} required />
  </label>
  <label>
    Max Calls Circuit Breaker (optional)
    <input type="number" min="1" bind:value={maxCalls} />
  </label>
  <label>
    Extra Body JSON (optional, e.g. <code>{`{"chat_template_kwargs":{"enable_thinking":false}}`}</code>)
    <textarea rows="4" bind:value={extraBodyText}></textarea>
  </label>
  <div class="actions">
    <button type="submit">Save Settings</button>
    <button type="button" class="secondary" onclick={testConnection}>Test Connection (tok/s)</button>
  </div>
</form>

{#if status}<p class="ok">{status}</p>{/if}
{#if testSummary}<p class="ok">{testSummary}</p>{/if}
{#if error}<p class="err">{error}</p>{/if}

{#if models.length > 0}
  <h3>Available Models</h3>
  <ul>
    {#each models as m}<li>{m}</li>{/each}
  </ul>
{/if}

<style>
  .env-badge {
    background: #1c2541;
    padding: 8px 12px;
    border-radius: 8px;
    display: inline-block;
    margin-bottom: 16px;
  }
  .form {
    display: flex;
    flex-direction: column;
    gap: 14px;
    max-width: 640px;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-weight: 600;
    font-size: 0.9rem;
  }
  input, select, textarea {
    background: #1c2541;
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #f8fafc;
    padding: 8px 10px;
    border-radius: 8px;
    font: inherit;
  }
  .actions {
    display: flex;
    gap: 10px;
  }
  button {
    background: #f4a261;
    color: #0b132b;
    border: none;
    padding: 10px 16px;
    border-radius: 8px;
    font-weight: 700;
    cursor: pointer;
  }
  button.secondary {
    background: #3a506b;
    color: #f8fafc;
  }
  .ok { color: #5bc0be; }
  .err { color: #ffb4a2; }
</style>
