<script lang="ts">
import Icon from "$lib/components/Icon.svelte";
import PredicateView from "$lib/components/PredicateView.svelte";
import { type Predicate, PredicateSchema } from "@zerostory/schema";

const {
  predicate,
  statLabels = {},
  axisLabels = {},
  itemLabels = {},
  firstStatId = "health",
  firstItemId = "item_id",
  firstFlagId = "flag_name",
  emptyHint = "Always eligible (no predicate).",
  onChange,
}: {
  predicate?: Predicate;
  statLabels?: Record<string, string>;
  axisLabels?: Record<string, string>;
  itemLabels?: Record<string, string>;
  firstStatId?: string;
  firstItemId?: string;
  firstFlagId?: string;
  emptyHint?: string;
  onChange: (next: Predicate | undefined) => void;
} = $props();

let jsonDraft = $state("");
let editing = $state(false);
let parseError = $state("");
let lastSyncedJson = "";

$effect(() => {
  const serialized = predicate ? JSON.stringify(predicate, null, 2) : "";
  if (serialized !== lastSyncedJson) {
    lastSyncedJson = serialized;
    jsonDraft = serialized;
    parseError = "";
    if (!predicate) editing = false;
  }
});

function applyPreset(next: Predicate): void {
  const serialized = JSON.stringify(next, null, 2);
  lastSyncedJson = serialized;
  jsonDraft = serialized;
  parseError = "";
  editing = true;
  onChange(next);
}

function clearPredicate(): void {
  lastSyncedJson = "";
  jsonDraft = "";
  parseError = "";
  editing = false;
  onChange(undefined);
}

function handleJsonInput(raw: string): void {
  jsonDraft = raw;
  const trimmed = raw.trim();
  if (!trimmed) {
    parseError = "";
    lastSyncedJson = "";
    onChange(undefined);
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    parseError = `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    return;
  }
  const res = PredicateSchema.safeParse(parsed);
  if (!res.success) {
    parseError = res.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    return;
  }
  parseError = "";
  lastSyncedJson = JSON.stringify(res.data, null, 2);
  onChange(res.data);
}
</script>

<div class="pred-editor">
  {#if predicate}
    <div class="pred-preview-bar">
      <div class="pred-preview-tree">
        <PredicateView {predicate} {statLabels} {axisLabels} {itemLabels} />
      </div>
      <div class="pred-bar-actions">
        <button type="button" class="btn btn-sm" onclick={() => (editing = !editing)}>
          <Icon name="code" size={12} />
          <span>{editing ? "Hide JSON" : "Edit JSON"}</span>
        </button>
        <button
          type="button"
          class="btn btn-sm btn-ghost"
          aria-label="Clear condition"
          onclick={clearPredicate}
        >
          <Icon name="trash" size={12} />
          <span>Clear</span>
        </button>
      </div>
    </div>
  {:else}
    <div class="pred-empty-row">
      <span class="pred-empty-hint">{emptyHint}</span>
      <div class="pred-presets">
        <button
          type="button"
          class="btn btn-sm"
          onclick={() =>
            applyPreset({ op: "cmp", target: "stat", id: firstStatId, cmp: "gte", value: 50 })}
        >
          + Stat check
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => applyPreset({ op: "has_flag", flag: firstFlagId })}
        >
          + Flag
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => applyPreset({ op: "has_item", item: firstItemId, minQty: 1 })}
        >
          + Item
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() => applyPreset({ op: "cmp_phase", cmp: "gte", value: 2 })}
        >
          + Phase
        </button>
        <button
          type="button"
          class="btn btn-sm"
          onclick={() =>
            applyPreset({
              op: "and",
              predicates: [
                { op: "has_flag", flag: firstFlagId },
                { op: "cmp", target: "stat", id: firstStatId, cmp: "gte", value: 40 },
              ],
            })}
        >
          + AND group
        </button>
      </div>
    </div>
  {/if}

  {#if editing || parseError}
    <div class="pred-json-wrap">
      <textarea
        class="textarea pred-json mono"
        rows={Math.min(12, Math.max(4, jsonDraft.split("\n").length + 1))}
        spellcheck="false"
        aria-label="Predicate JSON"
        value={jsonDraft}
        oninput={(e) => handleJsonInput((e.currentTarget as HTMLTextAreaElement).value)}
      ></textarea>
      {#if parseError}
        <div class="pred-err" role="alert">{parseError}</div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .pred-editor {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pred-preview-bar {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }
  .pred-preview-tree {
    flex: 1 1 220px;
    min-width: 0;
  }
  .pred-bar-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .pred-empty-row {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pred-empty-hint {
    font-size: 12.5px;
    color: var(--ink-muted);
  }
  .pred-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .pred-json-wrap {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .pred-json {
    background: var(--bg-code);
    color: #e6eef3;
    border-color: #243440;
    font-size: 12px;
    line-height: 1.5;
  }
  .pred-json:focus {
    border-color: var(--accent);
  }
  .pred-err {
    font-size: 12px;
    color: var(--danger);
    font-weight: 500;
  }
</style>
