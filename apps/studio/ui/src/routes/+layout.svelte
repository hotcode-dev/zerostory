<script lang="ts">
import "$lib/styles/tokens.css";
import { page } from "$app/state";
import Icon from "$lib/components/Icon.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import { type Snippet, onMount } from "svelte";

const { children }: { children: Snippet } = $props();

let drawerOpen = $state(false);
const pathname = $derived(page.url.pathname);
const activeSlug = $derived(page.params.slug ?? "");

onMount(() => {
  void workspace.refreshProjects();
});

function closeDrawer(): void {
  drawerOpen = false;
}
</script>

<div class="studio-shell">
  <header class="mobile-bar">
    <a class="mobile-brand" href="/" onclick={closeDrawer}>
      <span>ZeroStory</span><span class="brand-slash" aria-hidden="true">/</span><span>Studio</span>
    </a>
    <button
      type="button"
      class="mobile-toggle"
      aria-label={drawerOpen ? "Close navigation" : "Open navigation"}
      aria-expanded={drawerOpen}
      onclick={() => (drawerOpen = !drawerOpen)}
    >
      <Icon name={drawerOpen ? "close" : "menu"} size={20} />
    </button>
  </header>

  {#if drawerOpen}
    <button
      type="button"
      class="drawer-backdrop"
      aria-label="Close navigation"
      onclick={closeDrawer}
    ></button>
  {/if}

  <aside class="rail" class:open={drawerOpen} aria-label="Studio navigation">
    <div class="rail-brand">
      <a class="brand-link" href="/" onclick={closeDrawer}>
        <span>ZeroStory</span><span class="brand-slash" aria-hidden="true">/</span><span>Studio</span>
      </a>
    </div>

    <div class="rail-scroll">
      <nav class="rail-section" aria-label="Primary">
        <div class="rail-heading">Workspace</div>
        <a href="/" class="rail-item" class:active={pathname === "/"} onclick={closeDrawer}>
          <span class="rail-item-left">
            <Icon name="worlds" size={16} />
            <span>Worlds</span>
          </span>
          {#if workspace.projects.length > 0}
            <span class="rail-count tabular">{workspace.projects.length}</span>
          {/if}
        </a>
      </nav>

      <nav class="rail-section" aria-label="Worlds">
        <div class="rail-heading">Discovered Worlds</div>
        {#if workspace.loadingProjects && workspace.projects.length === 0}
          <div class="rail-skeleton"></div>
          <div class="rail-skeleton short"></div>
        {:else if workspace.projects.length === 0}
          <p class="rail-empty">No worlds discovered</p>
        {:else}
          {#each workspace.projects as project}
            <a
              href="/projects/{project.slug}/recipe"
              class="rail-item"
              class:active={activeSlug === project.slug}
              onclick={closeDrawer}
            >
              <span class="rail-world-name" title={project.title}>{project.title}</span>
              <span
                class="rail-pip"
                class:built={project.hasDist && !project.stale}
                class:stale={project.hasDist && project.stale}
                title={project.hasDist ? (project.stale ? "Stale build" : "Fresh build") : "Unbuilt"}
              ></span>
            </a>
          {/each}
        {/if}
      </nav>
    </div>

    <div class="rail-footer">
      <div class="mode-card">
        <div class="mode-title">Local Deterministic Mode</div>
        <div class="mode-meta mono">CLI + Git files</div>
      </div>
    </div>
  </aside>

  <main class="main-column">
    {@render children()}
  </main>
</div>

<style>
  .studio-shell {
    min-height: 100vh;
    display: grid;
    grid-template-columns: 248px minmax(0, 1fr);
    background: var(--bg-ground);
  }
  .mobile-bar,
  .drawer-backdrop {
    display: none;
  }
  .rail {
    position: sticky;
    top: 0;
    height: 100vh;
    background: var(--rail-bg);
    color: var(--rail-ink);
    border-right: 1px solid #101b21;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .rail-brand {
    padding: 18px 18px 16px;
    border-bottom: 1px solid var(--rail-border);
  }
  .brand-link,
  .mobile-brand {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    text-decoration: none;
    color: var(--rail-ink);
    font-weight: 800;
    font-size: 14px;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  .brand-slash {
    color: #e06c42;
  }
  .rail-scroll {
    flex: 1;
    overflow-y: auto;
    padding: 14px 12px;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .rail-section {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .rail-heading {
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--rail-muted);
    padding: 4px 10px 6px;
  }
  .rail-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 6px;
    color: #c7d5dd;
    text-decoration: none;
    font-size: 13.5px;
    font-weight: 500;
  }
  .rail-item:hover {
    background: var(--rail-bg-hover);
    color: #fff;
  }
  .rail-item.active {
    background: var(--rail-bg-active);
    color: #fff;
    font-weight: 600;
  }
  .rail-item-left {
    display: inline-flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }
  .rail-count {
    font-size: 11.5px;
    color: var(--rail-muted);
    background: rgba(255, 255, 255, 0.08);
    padding: 1px 7px;
    border-radius: 99px;
  }
  .rail-world-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rail-pip {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.22);
    flex-shrink: 0;
  }
  .rail-pip.built {
    background: #56cbb2;
  }
  .rail-pip.stale {
    background: #f4a261;
  }
  .rail-empty {
    margin: 4px 10px;
    font-size: 12.5px;
    color: var(--rail-muted);
  }
  .rail-skeleton {
    height: 30px;
    margin: 4px 8px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.07);
  }
  .rail-skeleton.short {
    width: 68%;
  }
  .rail-footer {
    padding: 12px;
    border-top: 1px solid var(--rail-border);
  }
  .mode-card {
    padding: 9px 10px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.07);
  }
  .mode-title {
    font-size: 12px;
    color: var(--rail-ink);
    font-weight: 600;
  }
  .mode-meta {
    font-size: 11px;
    color: var(--rail-muted);
    margin-top: 2px;
  }
  .main-column {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  @media (max-width: 860px) {
    .studio-shell {
      grid-template-columns: 1fr;
      grid-template-rows: auto 1fr;
    }
    .mobile-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 16px;
      background: var(--rail-bg);
      color: var(--rail-ink);
      position: sticky;
      top: 0;
      z-index: 40;
    }
    .mobile-toggle {
      width: 36px;
      height: 36px;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.06);
      color: var(--rail-ink);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
    }
    .drawer-backdrop {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 45;
      background: rgba(15, 24, 30, 0.5);
      border: none;
    }
    .rail {
      position: fixed;
      inset: 0 auto 0 0;
      width: 268px;
      z-index: 50;
      transform: translateX(-100%);
      transition: transform var(--dur-med) var(--ease-out);
    }
    .rail.open {
      transform: translateX(0);
    }
  }
</style>
