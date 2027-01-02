<script lang="ts">
import type { Snippet } from "svelte";

// Shared compact checkbox toggle row (recipe page: ending secret, item "Sold in
// Shop", scene media, QA, MC character, identity, cast enables). Svelte 5 has
// no attribute fallthrough, and one site's label carries inline <code> markup,
// so the label content is passed as the children snippet. The styles mirror the
// recipe page's .toggle-row rules: Svelte scopes styles per component (see
// NumberField), and the label now renders from here.
let {
  checked,
  onchange,
  children,
}: {
  checked: boolean;
  onchange: (checked: boolean) => void;
  children: Snippet;
} = $props();
</script>

<label class="toggle-row compact">
  <input
    type="checkbox"
    {checked}
    onchange={(e) => onchange((e.currentTarget as HTMLInputElement).checked)}
  />
  <span>{@render children()}</span>
</label>

<style>
  .toggle-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--ink-primary);
    cursor: pointer;
    flex-wrap: wrap;
  }
  .toggle-row.compact {
    font-size: 12.5px;
    color: var(--ink-secondary);
  }
</style>