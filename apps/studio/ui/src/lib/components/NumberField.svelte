<script lang="ts">
import { type NumberFieldMode, handleNumberFieldInput } from "$lib/number-field";

let {
  value,
  ariaLabel,
  onInput,
  step,
  min,
  max,
  placeholder,
  mode = "float",
  fallback = 0,
  clampMin,
  onClear,
}: {
  value: number | string;
  ariaLabel: string;
  onInput: (n: number) => void;
  step?: string;
  min?: string;
  max?: string;
  placeholder?: string;
  mode?: NumberFieldMode;
  fallback?: number;
  clampMin?: number;
  onClear?: () => void;
} = $props();
</script>

<input
  type="number"
  {step}
  {min}
  {max}
  {placeholder}
  class="input eff-num mono tabular"
  aria-label={ariaLabel}
  value={value}
  oninput={(e) => handleNumberFieldInput(e, { mode, fallback, clampMin, onClear }, onInput)}
/>

<style>
  /* Mirrors .eff-num in EffectListEditor: Svelte scopes styles per component,
     and the numeric inputs now render from here. */
  .eff-num {
    width: 92px;
    flex-shrink: 0;
    padding: 5px 8px;
    font-size: 12.5px;
  }
</style>
