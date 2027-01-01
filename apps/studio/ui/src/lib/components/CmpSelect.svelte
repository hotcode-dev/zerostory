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