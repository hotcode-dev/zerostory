<script lang="ts">
import type { CmpOp } from "@zerostory/schema";

let { value = $bindable(), ariaLabel }: { value: CmpOp; ariaLabel: string } = $props();

const CMP_OPS: CmpOp[] = ["lt", "lte", "eq", "gte", "gt"];
</script>

<select class="select select-sm mono cond-cmp" aria-label={ariaLabel} bind:value>
  {#each CMP_OPS as op}
    <option value={op}>{op}</option>
  {/each}
</select>

<style>
  /* Svelte does not propagate a parent's CSS scope to a child component's
     root element, so the width/compact styling for this select must live
     here (it was dropped when the select was extracted from
     CharacterRulesEditor.svelte). */
  .cond-cmp {
    width: 68px;
  }
  .select-sm {
    padding: 4px 8px;
    font-size: 12px;
  }
</style>
