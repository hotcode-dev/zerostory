<script lang="ts">
import { CHARACTER_STYLE_IDS, buildGeneratorConfig, clampVariants } from "$lib/dicebear-generator";
import type { CharacterGeneratorConfig } from "@zerostory/schema";

// Shared DiceBear generator fields (style select + optional seed/variants),
// deduped from the recipe editor's MC tab and character-profile tab (two
// near-identical grid-3 blocks). The generator object is mutated in place for
// seed/variants — the same reference the parent holds — while a style change
// emits a fresh config (or undefined for "None (static pack)") via onChange,
// so the parent replaces `generator` wholesale. Preserves the original clamp
// semantics (variants 1–16) and undefined-on-empty-style behavior exactly.
let {
  generator,
  ariaPrefix,
  seedFallback,
  onChange,
}: {
  generator: CharacterGeneratorConfig | undefined;
  ariaPrefix: string;
  seedFallback: string;
  onChange: (next: CharacterGeneratorConfig | undefined) => void;
} = $props();

function setStyle(raw: string): void {
  onChange(buildGeneratorConfig(raw, generator?.seed, seedFallback));
}

function setVariants(raw: string): void {
  if (!generator) return;
  generator.variants = clampVariants(raw);
}
</script>

<div class="grid-3">
  <label class="field">
    <span class="field-label">DiceBear Generator</span>
    <select
      class="select mono"
      aria-label="{ariaPrefix} DiceBear style"
      value={generator?.styleId ?? ""}
      onchange={(e) => setStyle((e.currentTarget as HTMLSelectElement).value)}
    >
      <option value="">None (static pack)</option>
      {#each CHARACTER_STYLE_IDS as styleId}
        <option value={styleId}>{styleId}</option>
      {/each}
    </select>
  </label>
  {#if generator}
    <label class="field">
      <span class="field-label">Generator Seed</span>
      <input
        class="input mono"
        type="text"
        aria-label="{ariaPrefix} DiceBear seed"
        bind:value={generator.seed}
      />
    </label>
    <label class="field">
      <span class="field-label">Variants</span>
      <input
        class="input tabular"
        type="number"
        min="1"
        max="16"
        step="1"
        aria-label="{ariaPrefix} DiceBear variants"
        value={generator.variants ?? 1}
        oninput={(e) => setVariants((e.currentTarget as HTMLInputElement).value)}
      />
    </label>
  {/if}
</div>