<script lang="ts">
import Icon from "$lib/components/Icon.svelte";

// Shared "remove row" trash button for list editors (recipe page: chunks, stats,
// axes, archetypes, milestones, items, age stages, profiles, name pools, NPC
// templates, cast actions). Svelte 5 has no attribute fallthrough, so the one
// site that needs inline styling (profile remove, align-self: flex-end) passes
// `style` explicitly. `withText` renders the trailing "Remove" label.
let {
  ariaLabel,
  onclick,
  disabled = false,
  iconSize = 14,
  withText = false,
  style,
}: {
  ariaLabel: string;
  onclick: () => void;
  disabled?: boolean;
  iconSize?: number;
  withText?: boolean;
  style?: string;
} = $props();
</script>

<button
  type="button"
  class="btn btn-ghost btn-sm"
  aria-label={ariaLabel}
  {disabled}
  {onclick}
  style={style}
>
  <Icon name="trash" size={iconSize} />{#if withText}{" Remove"}{/if}
</button>
