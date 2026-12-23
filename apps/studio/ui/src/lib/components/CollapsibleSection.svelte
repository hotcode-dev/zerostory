<script lang="ts">
import Icon from "$lib/components/Icon.svelte";
import type { Snippet } from "svelte";

let {
  id,
  title,
  open = $bindable(true),
  summary,
  actions,
  children,
}: {
  id?: string;
  title: string;
  open?: boolean;
  summary?: Snippet;
  actions?: Snippet;
  children: Snippet;
} = $props();
</script>

<section {id} class="panel collapsible" class:is-open={open}>
  <div class="collapsible-bar">
    <button
      type="button"
      class="collapsible-trigger"
      aria-expanded={open}
      onclick={() => (open = !open)}
    >
      <span class="chevron" class:rotated={open} aria-hidden="true">
        <Icon name="chevron-right" size={15} />
      </span>
      <h2 class="collapsible-title">{title}</h2>
      {#if summary}
        <span class="collapsible-summary">
          {@render summary()}
        </span>
      {/if}
    </button>

    {#if actions}
      <div class="collapsible-actions">
        {@render actions()}
      </div>
    {/if}
  </div>

  {#if open}
    <div class="collapsible-body">
      {@render children()}
    </div>
  {/if}
</section>

<style>
  .collapsible {
    overflow: hidden;
    transition: border-color var(--dur-fast) var(--ease-out);
  }
  .collapsible:hover {
    border-color: var(--border-default);
  }
  .collapsible-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 0 16px 0 0;
    min-height: 48px;
    background: var(--bg-surface);
  }
  .collapsible.is-open .collapsible-bar {
    border-bottom: 1px solid var(--border-subtle);
  }
  .collapsible-trigger {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 12px 12px 16px;
    border: none;
    background: transparent;
    color: var(--ink-primary);
    text-align: left;
    cursor: pointer;
    border-radius: var(--radius-lg) 0 0 var(--radius-lg);
  }
  .collapsible-trigger:hover .collapsible-title {
    color: var(--accent);
  }
  .collapsible-trigger:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .chevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 5px;
    color: var(--ink-muted);
    background: var(--bg-recessed);
    flex-shrink: 0;
    transition: transform var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }
  .chevron.rotated {
    transform: rotate(90deg);
    background: var(--accent-soft);
    color: var(--accent);
  }
  .collapsible-title {
    font-size: 14.5px;
    font-weight: 700;
    letter-spacing: -0.015em;
    white-space: nowrap;
    transition: color var(--dur-fast) var(--ease-out);
  }
  .collapsible-summary {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
    margin-left: 4px;
    font-size: 12px;
    color: var(--ink-muted);
  }
  .collapsible-actions {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    padding: 6px 0;
  }
  .collapsible-body {
    padding: 18px;
    animation: sectionReveal 180ms var(--ease-out);
  }

  @keyframes sectionReveal {
    from {
      opacity: 0;
      transform: translateY(-3px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  @media (max-width: 640px) {
    .collapsible-bar {
      flex-wrap: wrap;
      padding: 0 12px 0 0;
    }
    .collapsible-trigger {
      padding: 11px 10px 11px 12px;
    }
    .collapsible-actions {
      padding: 0 0 10px 42px;
    }
    .collapsible-body {
      padding: 14px;
    }
  }
</style>
