<script lang="ts">
import PredicateView from "$lib/components/PredicateView.svelte";
import type { CmpOp, Predicate } from "@zerostory/schema";

const {
  predicate,
  statLabels = {},
  axisLabels = {},
  itemLabels = {},
  onSelectEntity,
  depth = 0,
}: {
  predicate: Predicate;
  statLabels?: Record<string, string>;
  axisLabels?: Record<string, string>;
  itemLabels?: Record<string, string>;
  onSelectEntity?: (kind: "flag" | "item", id: string) => void;
  depth?: number;
} = $props();

const CMP_SYMBOLS: Record<CmpOp, string> = {
  lt: "<",
  lte: "≤",
  eq: "=",
  gte: "≥",
  gt: ">",
};

function labelFor(map: Record<string, string>, id: string): string {
  return map[id] ? `${map[id]} (${id})` : id;
}
</script>

{#if predicate.op === "and" || predicate.op === "or"}
  <div class="logic-group" class:nested={depth > 0}>
    <span class="logic-op mono">{predicate.op.toUpperCase()}</span>
    <div class="logic-children">
      {#each predicate.predicates as child}
        <PredicateView
          predicate={child}
          {statLabels}
          {axisLabels}
          {itemLabels}
          {onSelectEntity}
          depth={depth + 1}
        />
      {/each}
    </div>
  </div>
{:else if predicate.op === "not"}
  <div class="logic-group logic-not" class:nested={depth > 0}>
    <span class="logic-op mono">NOT</span>
    <div class="logic-children">
      <PredicateView
        predicate={predicate.predicate}
        {statLabels}
        {axisLabels}
        {itemLabels}
        {onSelectEntity}
        depth={depth + 1}
      />
    </div>
  </div>
{:else if predicate.op === "cmp"}
  <span class="pred-pill">
    <span class="pred-kind">{predicate.target}</span>
    <span class="pred-name">
      {predicate.target === "stat"
        ? labelFor(statLabels, predicate.id)
        : labelFor(axisLabels, predicate.id)}
    </span>
    <span class="pred-op mono">{CMP_SYMBOLS[predicate.cmp]}</span>
    <span class="pred-val mono tabular">{predicate.value}</span>
  </span>
{:else if predicate.op === "cmp_phase"}
  <span class="pred-pill">
    <span class="pred-kind">phase</span>
    <span class="pred-op mono">{CMP_SYMBOLS[predicate.cmp]}</span>
    <span class="pred-val mono tabular">{predicate.value}</span>
  </span>
{:else if predicate.op === "cmp_age"}
  <span class="pred-pill">
    <span class="pred-kind">age</span>
    <span class="pred-op mono">{CMP_SYMBOLS[predicate.cmp]}</span>
    <span class="pred-val mono tabular">{predicate.value}</span>
  </span>
{:else if predicate.op === "tick_between"}
  <span class="pred-pill">
    <span class="pred-kind">tick</span>
    <span class="pred-val mono tabular">{predicate.min}..{predicate.max}</span>
  </span>
{:else if predicate.op === "has_flag"}
  {#if onSelectEntity}
    <button
      type="button"
      class="pred-pill pred-clickable"
      title="Filter storylets by flag {predicate.flag}"
      onclick={() => onSelectEntity("flag", predicate.flag)}
    >
      <span class="pred-kind">flag</span>
      <span class="pred-val mono">{predicate.flag}</span>
    </button>
  {:else}
    <span class="pred-pill">
      <span class="pred-kind">flag</span>
      <span class="pred-val mono">{predicate.flag}</span>
    </span>
  {/if}
{:else if predicate.op === "has_item"}
  {#if onSelectEntity}
    <button
      type="button"
      class="pred-pill pred-clickable"
      title="Filter storylets by item {predicate.item}"
      onclick={() => onSelectEntity("item", predicate.item)}
    >
      <span class="pred-kind">item</span>
      <span class="pred-name">{labelFor(itemLabels, predicate.item)}</span>
      {#if predicate.minQty && predicate.minQty > 1}
        <span class="pred-val mono tabular">×{predicate.minQty}+</span>
      {/if}
    </button>
  {:else}
    <span class="pred-pill">
      <span class="pred-kind">item</span>
      <span class="pred-name">{labelFor(itemLabels, predicate.item)}</span>
      {#if predicate.minQty && predicate.minQty > 1}
        <span class="pred-val mono tabular">×{predicate.minQty}+</span>
      {/if}
    </span>
  {/if}
{:else if predicate.op === "npc_exists"}
  <span class="pred-pill">
    <span class="pred-kind">npc</span>
    <span class="pred-name">
      exists{#if predicate.category} · {predicate.category}{/if}{#if predicate.templateId} · {predicate.templateId}{/if}{#if predicate.status} · {predicate.status}{/if}{#if predicate.minAffinity !== undefined} · affinity ≥ {predicate.minAffinity}{/if}
    </span>
  </span>
{:else if predicate.op === "npc_affinity"}
  <span class="pred-pill">
    <span class="pred-kind">npc affinity</span>
    <span class="pred-name mono">{predicate.target}</span>
    <span class="pred-op mono">{CMP_SYMBOLS[predicate.cmp]}</span>
    <span class="pred-val mono tabular">{predicate.value}</span>
  </span>
{:else if predicate.op === "npc_status"}
  <span class="pred-pill">
    <span class="pred-kind">npc status</span>
    <span class="pred-name mono">{predicate.target}</span>
    <span class="pred-op mono">=</span>
    <span class="pred-val mono">{predicate.status}</span>
  </span>
{/if}

<style>
  .logic-group {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .logic-group.nested {
    padding-left: 10px;
    border-left: 1px solid var(--border-default);
  }
  .logic-op {
    flex-shrink: 0;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.04em;
    padding: 3px 7px;
    border-radius: 4px;
    background: var(--bg-recessed);
    color: var(--ink-secondary);
    border: 1px solid var(--border-subtle);
    line-height: 1.4;
  }
  .logic-not > .logic-op {
    background: var(--warning-soft);
    color: var(--warning);
    border-color: var(--warning-border);
  }
  .logic-children {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }
  .pred-pill {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    width: fit-content;
    max-width: 100%;
    padding: 3px 9px;
    border-radius: var(--radius-sm);
    background: var(--bg-ground);
    border: 1px solid var(--border-subtle);
    font-size: 12.5px;
    color: var(--ink-primary);
    line-height: 1.4;
    text-align: left;
    overflow-wrap: anywhere;
  }
  .pred-clickable {
    cursor: pointer;
    transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast)
      var(--ease-out);
  }
  .pred-clickable:hover {
    background: var(--accent-soft);
    border-color: rgba(194, 82, 40, 0.35);
    color: var(--ink-primary);
  }
  .pred-kind {
    font-size: 11px;
    font-weight: 600;
    color: var(--ink-muted);
    text-transform: lowercase;
  }
  .pred-name {
    font-weight: 500;
    color: var(--ink-primary);
  }
  .pred-op {
    color: var(--ink-secondary);
    font-weight: 600;
  }
  .pred-val {
    font-weight: 600;
    color: var(--ink-primary);
  }
</style>
