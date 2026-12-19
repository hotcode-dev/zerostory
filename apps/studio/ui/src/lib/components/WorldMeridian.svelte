<script lang="ts">
import Icon, { type IconName } from "$lib/components/Icon.svelte";
import WorldChatDrawer from "$lib/components/WorldChatDrawer.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type { Snippet } from "svelte";

type StageId = "recipe" | "run" | "coverage" | "preview";

const {
  slug,
  activeStage,
  subtitle,
  actions,
}: {
  slug: string;
  activeStage: StageId;
  subtitle?: string;
  actions?: Snippet;
} = $props();

const project = $derived(workspace.findProject(slug));
const displayTitle = $derived(project?.title ?? slug);

const stages: Array<{ id: StageId; label: string; icon: IconName; href: string; ready: boolean }> =
  $derived([
    {
      id: "recipe",
      label: "Recipe",
      icon: "recipe",
      href: `/projects/${slug}/recipe`,
      ready: true,
    },
    {
      id: "run",
      label: "Forge Run",
      icon: "play",
      href: `/projects/${slug}/run`,
      ready: Boolean(project?.hasDist),
    },
    {
      id: "coverage",
      label: "Coverage",
      icon: "coverage",
      href: `/projects/${slug}/coverage`,
      ready: Boolean(project?.hasReport),
    },
    {
      id: "preview",
      label: "9:16 Preview",
      icon: "phone",
      href: `/projects/${slug}/preview`,
      ready: Boolean(project?.hasDist),
    },
  ]);
</script>

<header class="meridian">
  <div class="meridian-top">
    <div class="identity">
      <div class="crumb">
        <a href="/">Worlds</a>
        <Icon name="chevron-right" size={13} />
        <span class="mono">{slug}</span>
      </div>
      <h1>{displayTitle}</h1>
      {#if subtitle}
        <p class="subtitle">{subtitle}</p>
      {/if}
    </div>

    <div class="meridian-actions">
      {#if actions}
        {@render actions()}
      {/if}
      <button
        type="button"
        class="btn"
        onclick={() => (workspace.chatOpen = !workspace.chatOpen)}
      >
        <Icon name="message" size={14} />
        <span>Ask to Fix / Edit</span>
      </button>
    </div>
  </div>

  <nav class="stage-track" aria-label="World workflow stages">
    {#each stages as stage}
      <a
        href={stage.href}
        class="stage-link"
        class:current={activeStage === stage.id}
        aria-current={activeStage === stage.id ? "page" : undefined}
      >
        <span class="stage-pip" class:ready={stage.ready}></span>
        <Icon name={stage.icon} size={14} />
        <span>{stage.label}</span>
      </a>
    {/each}
  </nav>
</header>

<WorldChatDrawer {slug} />

<style>
  .meridian {
    position: sticky;
    top: 0;
    z-index: 20;
    background: var(--bg-surface);
    border-bottom: 1px solid var(--border-subtle);
    padding: 16px 28px 14px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .meridian-top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }

  .identity {
    min-width: 0;
  }

  .crumb {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 12px;
    color: var(--ink-muted);
    margin-bottom: 3px;
  }

  .crumb a {
    text-decoration: none;
    color: var(--ink-secondary);
    font-weight: 500;
  }

  .crumb a:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  h1 {
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.25;
  }

  .subtitle {
    margin: 2px 0 0;
    font-size: 12.5px;
    color: var(--ink-muted);
  }

  .meridian-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .stage-track {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px;
    background: var(--bg-recessed);
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    width: fit-content;
    max-width: 100%;
    overflow-x: auto;
  }

  .stage-link {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 6px 13px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-secondary);
    text-decoration: none;
    white-space: nowrap;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .stage-link:hover {
    color: var(--ink-primary);
    background: rgba(24, 38, 46, 0.05);
  }

  .stage-link.current {
    background: var(--rail-bg);
    color: var(--bg-surface);
  }

  .stage-pip {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--border-strong);
    flex-shrink: 0;
  }

  .stage-pip.ready {
    background: var(--success);
  }

  .stage-link.current .stage-pip.ready {
    background: #56cbb2;
  }

  @media (max-width: 860px) {
    .meridian {
      padding: 14px 16px 12px;
      position: static;
    }

    .stage-track {
      width: 100%;
    }
  }
</style>
