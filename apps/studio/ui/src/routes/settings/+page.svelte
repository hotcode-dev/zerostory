<script lang="ts">
import { studioApi } from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import { onDestroy, onMount } from "svelte";

const CUSTOM_MODEL_VALUE = "__custom__";

let baseUrl = $state("http://127.0.0.1:8000/v1");
let model = $state("qwen4-35B-A3B");
let apiKeyInput = $state("");
let showApiKey = $state(false);
let editingApiKey = $state(false);
let structuredOutputMode = $state<"json_schema" | "json_object">("json_schema");
let extraBodyText = $state("");
let timeoutMs = $state(120000);
let maxCalls = $state<number | undefined>(undefined);
let maxContextTokens = $state<number | undefined>(undefined);
let hasApiKey = $state(false);
let apiKeySource = $state<"saved" | "env" | "none">("none");

// Optional Stage 5 Translation Provider (e.g., OpenThai 2.0 27B)
let useTranslationProvider = $state(false);
let trBaseUrl = $state("http://127.0.0.1:8001/v1");
let trModel = $state("openthaigpt-2.0-27b");
let trStructuredOutputMode = $state<"json_schema" | "json_object">("json_object");
let trTimeoutMs = $state(120000);
let trMaxContextTokens = $state<number | undefined>(undefined);
let trApiKeyInput = $state("");
let showTrApiKey = $state(false);
let editingTrApiKey = $state(false);
let hasTranslationApiKey = $state(false);
let translationApiKeySource = $state<"saved" | "env" | "none">("none");
let testingTranslation = $state(false);

let loading = $state(true);
let saving = $state(false);
let testing = $state(false);
let fetchingModels = $state(false);
let useCustomModel = $state(false);
let models = $state<string[]>([]);
let modelsFetchError = $state("");
let tokensPerSec = $state<number | null>(null);
let testSummary = $state("");
let baseTestError = $state("");
let trTokensPerSec = $state<number | null>(null);
let trTestSummary = $state("");
let trTestError = $state("");
let trModels = $state<string[]>([]);
let status = $state("");
let error = $state("");

let fetchingUrl = $state("");
let fetchDebounce: ReturnType<typeof setTimeout> | null = null;
let fetchSeq = 0;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function buildConfigFromForm() {
  const extraBody = extraBodyText.trim()
    ? (JSON.parse(extraBodyText) as Record<string, unknown>)
    : undefined;
  return {
    baseUrl: baseUrl.trim(),
    model: model.trim(),
    structuredOutputMode,
    extraBody,
    timeoutMs: Number(timeoutMs),
    maxCalls: maxCalls ? Number(maxCalls) : undefined,
    maxContextTokens: maxContextTokens ? Number(maxContextTokens) : undefined,
    ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
    ...(useTranslationProvider
      ? {
          translationProvider: {
            baseUrl: trBaseUrl.trim(),
            model: trModel.trim(),
            structuredOutputMode: trStructuredOutputMode,
            timeoutMs: Number(trTimeoutMs),
            maxContextTokens: trMaxContextTokens ? Number(trMaxContextTokens) : undefined,
          },
          ...(trApiKeyInput.trim() ? { translationApiKey: trApiKeyInput.trim() } : {}),
        }
      : { translationProvider: undefined }),
  };
}

async function fetchModelsNow(
  autoSelectIfMissing = false,
  urlOverride?: string,
  keyOverride?: string,
): Promise<void> {
  const trimmedUrl = (urlOverride ?? baseUrl).trim();
  const trimmedKey = (keyOverride ?? apiKeyInput).trim();
  if (!isValidHttpUrl(trimmedUrl)) {
    modelsFetchError = "";
    fetchingUrl = "";
    return;
  }
  const seq = ++fetchSeq;
  fetchingModels = true;
  fetchingUrl = `${trimmedUrl.replace(/\/+$/, "")}/models`;
  modelsFetchError = "";
  try {
    const res = await studioApi.fetchModels({
      baseUrl: trimmedUrl,
      apiKey: trimmedKey || undefined,
      timeoutMs: Math.min(Number(timeoutMs) || 15000, 15000),
    });
    if (seq !== fetchSeq) return;
    models = res.models;
    if (res.models.length > 0) {
      if (res.models.includes(model)) {
        useCustomModel = false;
      } else if (autoSelectIfMissing || !model.trim()) {
        model = res.models[0] ?? model;
        useCustomModel = false;
      }
    }
  } catch (err) {
    if (seq !== fetchSeq) return;
    models = [];
    const msg = err instanceof Error ? err.message : String(err);
    modelsFetchError =
      msg === "Not found" || msg.includes("404")
        ? "Studio server needs a restart (`bun run studio`) to enable /api/provider/models."
        : msg;
  } finally {
    if (seq === fetchSeq) {
      fetchingModels = false;
    }
  }
}

function scheduleModelFetch(urlOverride?: string, keyOverride?: string): void {
  if (fetchDebounce) clearTimeout(fetchDebounce);
  fetchSeq++;
  fetchingModels = false;
  const targetUrl = (urlOverride ?? baseUrl).trim();
  if (!isValidHttpUrl(targetUrl)) {
    models = [];
    modelsFetchError = "";
    fetchingUrl = "";
    return;
  }
  fetchDebounce = setTimeout(() => {
    void fetchModelsNow(true, targetUrl, keyOverride);
  }, 450);
}

function handleModelSelectChange(e: Event): void {
  const val = (e.currentTarget as HTMLSelectElement).value;
  if (val === CUSTOM_MODEL_VALUE) {
    useCustomModel = true;
  } else {
    useCustomModel = false;
    model = val;
  }
}

onMount(async () => {
  try {
    const res = await studioApi.getSettings();
    baseUrl = res.config.baseUrl;
    model = res.config.model;
    structuredOutputMode = res.config.structuredOutputMode;
    extraBodyText = res.config.extraBody ? JSON.stringify(res.config.extraBody, null, 2) : "";
    timeoutMs = res.config.timeoutMs;
    maxCalls = res.config.maxCalls;
    maxContextTokens = res.config.maxContextTokens;
    hasApiKey = res.hasApiKey;
    apiKeySource = res.apiKeySource ?? (res.hasApiKey ? "env" : "none");
    hasTranslationApiKey = Boolean(res.hasTranslationApiKey);
    translationApiKeySource = res.translationApiKeySource ?? "none";
    if (res.config.translationProvider) {
      useTranslationProvider = true;
      trBaseUrl = res.config.translationProvider.baseUrl;
      trModel = res.config.translationProvider.model;
      trStructuredOutputMode = res.config.translationProvider.structuredOutputMode;
      trTimeoutMs = res.config.translationProvider.timeoutMs;
      trMaxContextTokens = res.config.translationProvider.maxContextTokens;
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    loading = false;
  }
  if (isValidHttpUrl(baseUrl)) {
    void fetchModelsNow(false);
  }
});

onDestroy(() => {
  if (fetchDebounce) clearTimeout(fetchDebounce);
});

async function save(e: Event): Promise<void> {
  e.preventDefault();
  error = "";
  status = "";
  saving = true;
  try {
    const res = await studioApi.saveSettings(buildConfigFromForm());
    hasApiKey = res.hasApiKey;
    apiKeySource = res.apiKeySource ?? (res.hasApiKey ? "env" : "none");
    hasTranslationApiKey = Boolean(res.hasTranslationApiKey);
    translationApiKeySource = res.translationApiKeySource ?? "none";
    if (apiKeyInput.trim() || trApiKeyInput.trim()) {
      apiKeyInput = "";
      trApiKeyInput = "";
      editingApiKey = false;
      editingTrApiKey = false;
      showApiKey = false;
      showTrApiKey = false;
      status =
        "Settings saved to .zerostory/settings.json and API key(s) saved to .zerostory/.env.";
    } else {
      status = "Settings saved to .zerostory/settings.json.";
    }
    await workspace.refreshSettings();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    saving = false;
  }
}

async function clearSessionKey(): Promise<void> {
  error = "";
  status = "";
  saving = true;
  try {
    const res = await studioApi.saveSettings({
      ...buildConfigFromForm(),
      apiKey: undefined,
      clearApiKey: true,
    });
    apiKeyInput = "";
    editingApiKey = false;
    hasApiKey = res.hasApiKey;
    apiKeySource = res.apiKeySource ?? (res.hasApiKey ? "env" : "none");
    status = "Cleared saved API key from .zerostory/.env.";
    await workspace.refreshSettings();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    saving = false;
  }
}

async function clearTranslationSessionKey(): Promise<void> {
  error = "";
  status = "";
  saving = true;
  try {
    const res = await studioApi.saveSettings({
      ...buildConfigFromForm(),
      translationApiKey: undefined,
      clearTranslationApiKey: true,
    });
    trApiKeyInput = "";
    editingTrApiKey = false;
    hasTranslationApiKey = Boolean(res.hasTranslationApiKey);
    translationApiKeySource = res.translationApiKeySource ?? "none";
    status = "Cleared saved translation API key from .zerostory/.env.";
    await workspace.refreshSettings();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    saving = false;
  }
}

async function testTranslationConnection(): Promise<void> {
  trTestError = "";
  trTestSummary = "";
  trTokensPerSec = null;
  testingTranslation = true;
  try {
    const res = await studioApi.testProvider({
      baseUrl: trBaseUrl.trim(),
      model: trModel.trim(),
      structuredOutputMode: trStructuredOutputMode,
      timeoutMs: Number(trTimeoutMs),
      useTranslationKey: true,
      ...(trApiKeyInput.trim() ? { apiKey: trApiKeyInput.trim() } : {}),
    });
    trModels = res.models;
    trTokensPerSec = res.tokensPerSec;
    trTestSummary = `Connected — ${res.models.length} model(s) discovered.`;
  } catch (err) {
    trTestError = err instanceof Error ? err.message : String(err);
  } finally {
    testingTranslation = false;
  }
}

async function testConnection(): Promise<void> {
  baseTestError = "";
  testSummary = "";
  tokensPerSec = null;
  testing = true;
  try {
    const res = await studioApi.testProvider(buildConfigFromForm());
    models = res.models;
    if (res.models.includes(model)) {
      useCustomModel = false;
    }
    tokensPerSec = res.tokensPerSec;
    testSummary = `Connected — ${res.models.length} model(s) discovered.`;
  } catch (err) {
    baseTestError = err instanceof Error ? err.message : String(err);
  } finally {
    testing = false;
  }
}

const keyBadgeLabel = $derived(
  apiKeySource === "saved"
    ? "API Key: Saved (.zerostory/.env)"
    : apiKeySource === "env"
      ? "API Key: OPENAI_API_KEY env"
      : "API Key: Not set (optional for local)",
);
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
      {keyBadgeLabel}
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
                placeholder="https://spark.ntsd.dev:8001/v1"
                bind:value={baseUrl}
                oninput={(e) => scheduleModelFetch((e.currentTarget as HTMLInputElement).value)}
                required
              />
              <span class="field-hint">
                Models are fetched automatically from <code class="mono">/models</code> when the URL changes.
              </span>
            </div>

            <div class="field">
              <div class="label-row">
                <label class="field-label" for="provider-key">API Key (optional)</label>
                <div class="tr-key-meta">
                  {#if apiKeySource === "saved"}
                    <span class="badge badge-success">Saved in .zerostory/.env</span>
                  {:else if apiKeySource === "env"}
                    <span class="badge badge-success">Env key active</span>
                  {/if}
                </div>
              </div>
              {#if apiKeySource === "saved" && !editingApiKey}
                <div class="key-input-row">
                  <input
                    id="provider-key"
                    class="input mono"
                    type="password"
                    value="••••••••••••••••••••"
                    readonly
                    aria-label="Saved API key"
                  />
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={() => (editingApiKey = true)}
                    disabled={saving}
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    class="btn btn-sm btn-ghost"
                    onclick={clearSessionKey}
                    disabled={saving}
                  >
                    Clear
                  </button>
                </div>
              {:else}
                <div class="key-input-row">
                  <input
                    id="provider-key"
                    class="input mono"
                    type={showApiKey ? "text" : "password"}
                    autocomplete="off"
                    placeholder={apiKeySource === "env"
                      ? "Using OPENAI_API_KEY env var — enter to override"
                      : "sk-... (optional for local vLLM / sglang)"}
                    bind:value={apiKeyInput}
                    oninput={(e) =>
                      scheduleModelFetch(baseUrl, (e.currentTarget as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="btn btn-sm"
                    onclick={() => (showApiKey = !showApiKey)}
                  >
                    {showApiKey ? "Hide" : "Show"}
                  </button>
                  {#if editingApiKey}
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      onclick={() => {
                        editingApiKey = false;
                        apiKeyInput = "";
                      }}
                    >
                      Cancel
                    </button>
                  {/if}
                </div>
              {/if}
              <span class="field-hint">
                Saved persistently as <code class="mono">OPENAI_API_KEY</code> in
                <code class="mono">.zerostory/.env</code> (gitignored) — never written to
                <code class="mono">.zerostory/settings.json</code>.
              </span>
            </div>

            <div class="field">
              <div class="label-row">
                <label class="field-label" for="provider-model">Model ID</label>
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => fetchModelsNow(true)}
                  disabled={fetchingModels || !isValidHttpUrl(baseUrl)}
                >
                  <Icon name="refresh" size={13} />
                  <span>{fetchingModels ? "Fetching..." : "Fetch Models"}</span>
                </button>
              </div>

              {#if models.length > 0 && !useCustomModel}
                <select
                  id="provider-model"
                  class="select mono"
                  value={models.includes(model) ? model : CUSTOM_MODEL_VALUE}
                  onchange={handleModelSelectChange}
                >
                  {#if !models.includes(model) && model.trim()}
                    <option value={model}>{model} (saved)</option>
                  {/if}
                  {#each models as m}
                    <option value={m}>{m}</option>
                  {/each}
                  <option value={CUSTOM_MODEL_VALUE}>Custom model ID...</option>
                </select>
              {:else}
                <div class="custom-model-row">
                  <input
                    id="provider-model"
                    class="input mono"
                    type="text"
                    bind:value={model}
                    required
                  />
                  {#if models.length > 0}
                    <button
                      type="button"
                      class="btn btn-sm"
                      onclick={() => (useCustomModel = false)}
                    >
                      Use list
                    </button>
                  {/if}
                </div>
              {/if}

              {#if fetchingModels}
                <span class="field-hint">
                  Fetching models from <code class="mono">{fetchingUrl}</code>...
                </span>
              {:else if models.length > 0}
                <span class="field-hint ok-hint">
                  {models.length} model(s) loaded from <code class="mono">{fetchingUrl}</code>.
                </span>
              {:else if modelsFetchError}
                <span class="field-hint warn-hint">
                  Could not auto-fetch from <code class="mono">{fetchingUrl}</code> ({modelsFetchError}).
                </span>
              {/if}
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

            <div class="field-row">
              <div class="field">
                <label class="field-label" for="provider-max-context">
                  Max Context Size (tokens, optional)
                </label>
                <input
                  id="provider-max-context"
                  class="input mono tabular"
                  type="number"
                  min="1024"
                  step="1024"
                  placeholder="Default (25 keys/batch) — e.g. 32768"
                  bind:value={maxContextTokens}
                />
                <span class="field-hint">
                  Packs translation batches up to this context size to reduce LLM calls.
                </span>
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

            <div class="field">
              <label class="field-label" for="use-translation-provider">
                <input
                  id="use-translation-provider"
                  type="checkbox"
                  bind:checked={useTranslationProvider}
                />
                Use Separate Stage 5 Translation Provider (e.g., OpenThai 2.0 27B)
              </label>
              <span class="field-hint">
                Stages 1–4 generate English using the primary provider. Enable this to translate
                finished worlds with a separate OpenAI-compatible model in Stage 5.
              </span>
            </div>

            {#if useTranslationProvider}
              <div class="field-row">
                <div class="field">
                  <label class="field-label" for="tr-base-url">Translation Base URL</label>
                  <input
                    id="tr-base-url"
                    class="input mono"
                    type="url"
                    bind:value={trBaseUrl}
                    required
                  />
                </div>
                <div class="field">
                  <label class="field-label" for="tr-model">Translation Model ID</label>
                  <input
                    id="tr-model"
                    class="input mono"
                    type="text"
                    bind:value={trModel}
                    required
                  />
                </div>
              </div>

              <div class="field-row">
                <div class="field">
                  <label class="field-label" for="tr-mode">Translation Output Mode</label>
                  <select id="tr-mode" class="select" bind:value={trStructuredOutputMode}>
                    <option value="json_object">json_object (prompt-inlined schema)</option>
                    <option value="json_schema">json_schema (strict depth-2)</option>
                  </select>
                </div>
                <div class="field">
                  <label class="field-label" for="tr-timeout">Translation Timeout (ms)</label>
                  <input
                    id="tr-timeout"
                    class="input mono tabular"
                    type="number"
                    min="1000"
                    step="1000"
                    bind:value={trTimeoutMs}
                    required
                  />
                </div>
              </div>

              <div class="field">
                <label class="field-label" for="tr-max-context">
                  Translation Max Context Size (tokens, optional)
                </label>
                <input
                  id="tr-max-context"
                  class="input mono tabular"
                  type="number"
                  min="1024"
                  step="1024"
                  placeholder="Default (25 keys/batch) — e.g. 32768"
                  bind:value={trMaxContextTokens}
                />
                <span class="field-hint">
                  Packs Stage 5 translation batches up to this model's context limit to reduce LLM
                  calls.
                </span>
              </div>

              <div class="field">
                <div class="label-row">
                  <label class="field-label" for="tr-api-key">
                    Translation API Key (optional)
                  </label>
                  <div class="tr-key-meta">
                    {#if translationApiKeySource === "saved"}
                      <span class="badge badge-success">Saved in .zerostory/.env</span>
                    {:else if translationApiKeySource === "env"}
                      <span class="badge badge-success">Env key active</span>
                    {/if}
                  </div>
                </div>
                {#if translationApiKeySource === "saved" && !editingTrApiKey}
                  <div class="key-input-row">
                    <input
                      id="tr-api-key"
                      class="input mono"
                      type="password"
                      value="••••••••••••••••••••"
                      readonly
                      aria-label="Saved translation API key"
                    />
                    <button
                      type="button"
                      class="btn btn-sm"
                      onclick={() => (editingTrApiKey = true)}
                      disabled={saving}
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      class="btn btn-sm btn-ghost"
                      onclick={clearTranslationSessionKey}
                      disabled={saving}
                    >
                      Clear
                    </button>
                  </div>
                {:else}
                  <div class="key-input-row">
                    <input
                      id="tr-api-key"
                      class="input mono"
                      type={showTrApiKey ? "text" : "password"}
                      autocomplete="off"
                      placeholder={translationApiKeySource === "env"
                        ? "Using ZEROSTORY_TRANSLATION_API_KEY env var — enter to override"
                        : "Leave blank to reuse primary key or local server"}
                      bind:value={trApiKeyInput}
                    />
                    <button
                      type="button"
                      class="btn btn-sm"
                      onclick={() => (showTrApiKey = !showTrApiKey)}
                    >
                      {showTrApiKey ? "Hide" : "Show"}
                    </button>
                    {#if editingTrApiKey}
                      <button
                        type="button"
                        class="btn btn-sm btn-ghost"
                        onclick={() => {
                          editingTrApiKey = false;
                          trApiKeyInput = "";
                        }}
                      >
                        Cancel
                      </button>
                    {/if}
                  </div>
                {/if}
                <span class="field-hint">
                  Saved persistently as <code class="mono">ZEROSTORY_TRANSLATION_API_KEY</code> in
                  <code class="mono">.zerostory/.env</code> (falls back to process env or the
                  primary key) — never written to <code class="mono">.zerostory/settings.json</code>.
                </span>
              </div>

              <div class="actions">
                <button
                  type="button"
                  class="btn"
                  onclick={testTranslationConnection}
                  disabled={testingTranslation}
                >
                  <Icon name="bolt" size={14} />
                  <span>{testingTranslation ? "Testing..." : "Test Translation Provider"}</span>
                </button>
              </div>
            {/if}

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
        <div class="diag-section">
          <div class="diag-section-head">
            <span class="diag-section-title">Base Model</span>
            <span class="badge mono">Stages 1–4</span>
          </div>
          <div class="metric-tile">
            <div class="metric-value tabular">
              {tokensPerSec !== null ? `${tokensPerSec.toFixed(1)} tok/s` : "—"}
            </div>
            <div class="metric-label">Base Model Speed</div>
          </div>

          {#if baseTestError}
            <div class="banner banner-danger" role="alert">{baseTestError}</div>
          {:else if testSummary}
            <div class="banner banner-success">{testSummary}</div>
          {:else}
            <p class="diag-hint">
              Run <strong>Test Connection</strong> to verify completion latency and throughput using
              the current base model values.
            </p>
          {/if}

          {#if models.length > 0}
            <div class="models-block">
              <div class="field-label">Discovered Models ({models.length})</div>
              <div class="model-list">
                {#each models as m}
                  <button
                    type="button"
                    class="model-item mono"
                    class:selected={model === m}
                    onclick={() => {
                      model = m;
                      useCustomModel = false;
                    }}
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

        <hr class="diag-divider" />

        <div class="diag-section">
          <div class="diag-section-head">
            <span class="diag-section-title">Translation Model</span>
            <span class="badge mono" class:badge-success={useTranslationProvider}>
              {useTranslationProvider ? "Stage 5" : "Disabled"}
            </span>
          </div>

          {#if !useTranslationProvider}
            <p class="diag-hint">
              Using the Base Model for Stage 5 translations. Enable
              <strong>Separate Stage 5 Translation Provider</strong> to test a dedicated translation
              endpoint.
            </p>
          {:else}
            <div class="metric-tile">
              <div class="metric-value tabular">
                {trTokensPerSec !== null ? `${trTokensPerSec.toFixed(1)} tok/s` : "—"}
              </div>
              <div class="metric-label">Translation Model Speed</div>
            </div>

            {#if trTestError}
              <div class="banner banner-danger" role="alert">{trTestError}</div>
            {:else if trTestSummary}
              <div class="banner banner-success">{trTestSummary}</div>
            {:else}
              <p class="diag-hint">
                Run <strong>Test Translation Provider</strong> to verify translation endpoint
                latency and discovered models.
              </p>
            {/if}

            {#if trModels.length > 0}
              <div class="models-block">
                <div class="field-label">Discovered Translation Models ({trModels.length})</div>
                <div class="model-list">
                  {#each trModels as m}
                    <button
                      type="button"
                      class="model-item mono"
                      class:selected={trModel === m}
                      onclick={() => {
                        trModel = m;
                      }}
                    >
                      <span>{m}</span>
                      {#if trModel === m}
                        <Icon name="check" size={13} />
                      {/if}
                    </button>
                  {/each}
                </div>
              </div>
            {/if}
          {/if}
        </div>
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

  .label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .tr-key-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .key-input-row,
  .custom-model-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .ok-hint {
    color: var(--success);
  }

  .warn-hint {
    color: var(--warning);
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

  .diag-section {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .diag-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .diag-section-title {
    font-size: 13px;
    font-weight: 700;
    color: var(--ink-primary);
  }

  .diag-divider {
    border: none;
    border-top: 1px solid var(--border-subtle);
    margin: 4px 0;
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
