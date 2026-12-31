<script lang="ts">
import type { TargetOption } from "$lib/target-picker";

let {
  options,
  value,
  ariaLabel,
  onPick,
  unknownSuffix = " (unknown)",
}: {
  options: readonly TargetOption[];
  value: string;
  ariaLabel: string;
  onPick: (next: string) => void;
  unknownSuffix?: string;
} = $props();

// Renders an "(unknown)" fallback option when the current value is not among
// the options; the NPC template picker passes unknownSuffix="" to drop the suffix.
const showUnknownOption = $derived(!options.some((option) => option.id === value));
</script>

{#if options.length > 0}
  <select
    class="select eff-target"
    aria-label={ariaLabel}
    {value}
    onchange={(e) => onPick((e.currentTarget as HTMLSelectElement).value)}
  >
    {#if showUnknownOption}
      <option value={value}>{value}{unknownSuffix}</option>
    {/if}
    {#each options as option}
      <option value={option.id}>{option.label} ({option.id})</option>
    {/each}
  </select>
{:else}
  <input
    type="text"
    class="input eff-target mono"
    aria-label={`${ariaLabel} ID`}
    {value}
    oninput={(e) => onPick((e.currentTarget as HTMLInputElement).value)}
  />
{/if}

<style>
  /* Mirrors .eff-target in EffectListEditor: Svelte scopes styles per
     component, and the picker elements now render from here. */
  .eff-target {
    flex: 1 1 140px;
    min-width: 0;
    padding: 5px 9px;
    font-size: 12.5px;
  }
</style>