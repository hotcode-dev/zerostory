<script lang="ts">
import { goto } from "$app/navigation";
import { studioApi } from "$lib/api";
import Icon from "$lib/components/Icon.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import { onMount } from "svelte";

let newTitle = $state("");
let newSlug = $state("");
let slugTouched = $state(false);
let creating = $state(false);
let status = $state("");
let error = $state("");

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function handleTitleInput(e: Event): void {
  const val = (e.currentTarget as HTMLInputElement).value;
  newTitle = val;
  if (!slugTouched) {
    newSlug = slugify(val);
  }
}

function handleSlugInput(e: Event): void {
  slugTouched = true;
  newSlug = (e.currentTarget as HTMLInputElement).value;
}

async function handleCreate(e: Event): Promise<void> {
  e.preventDefault();
  error = "";
  status = "";
  const slug = newSlug.trim();
  const title = newTitle.trim();
  if (!slug || !title) return;

  creating = true;
  try {
    await studioApi.createProject(slug, title);
    status = `Created world "${title}" at worlds/${slug}.`;
    newTitle = "";
    newSlug = "";
    slugTouched = false;
    await workspace.refreshProjects();
    await goto(`/projects/${slug}/recipe`);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  } finally {
    creating = false;
  }
}

onMount(() => {
  void workspace.refreshProjects();
});
</script>

<div class="page">
  <header class="page-header">
    <div>
      <h1>Worlds</h1>
      <p class="page-desc">
        Author WorldRecipe specs, run the Forge &amp; Harness pipeline, and export static mobile &amp; desktop builds.
      </p>
    </div>
    <button
      type="button"
      class="btn"
      onclick={() => workspace.refreshProjects()}
      disabled={workspace.loadingProjects}
    >
      <Icon name="refresh" size={14} />
      <span>Refresh</span>
    </button>
  </header>

  <section class="panel create-panel" aria-label="Create new world">
    <form class="create-form" onsubmit={handleCreate}>
      <div class="field title-field">
        <label class="field-label" for="new-world-title">World Title</label>
        <input
          id="new-world-title"
          class="input"
          type="text"
          placeholder="e.g. Cyber Metro 2099"
          value={newTitle}
          oninput={handleTitleInput}
          required
        />
      </div>

      <div class="field slug-field">
        <label class="field-label" for="new-world-slug">Directory Slug</label>
        <input
          id="new-world-slug"
          class="input mono"
          type="text"
          placeholder="cyber-metro-2099"
          value={newSlug}
          oninput={handleSlugInput}
          pattern="^[a-z0-9-]+$"
          title="Lowercase letters, numbers, and hyphens only"
          required
        />
      </div>

      <div class="create-action">
        <button type="submit" class="btn btn-primary" disabled={creating}>
          <Icon name="plus" size={15} />
          <span>{creating ? "Creating..." : "Create World"}</span>
        </button>
      </div>
    </form>
  </section>

  {#if status}
    <div class="banner banner-success" role="status">
      <span>{status}</span>
    </div>
  {/if}

  {#if error || workspace.projectsError}
    <div class="banner banner-danger" role="alert">
      <span>{error || workspace.projectsError}</span>
    </div>
  {/if}

  <section class="panel" aria-label="World inventory">
    <div class="panel-header">
      <h2>Local Workspace</h2>
      <span class="inventory-count tabular">
        {workspace.projects.length} {workspace.projects.length === 1 ? "world" : "worlds"}
      </span>
    </div>

    {#if workspace.loadingProjects && workspace.projects.length === 0}
      <div class="skeleton-list">
        <div class="skeleton" style="height: 58px;"></div>
        <div class="skeleton" style="height: 58px;"></div>
      </div>
    {:else if workspace.projects.length === 0}
      <div class="empty-state">
        <Icon name="worlds" size={28} />
        <h3>No worlds in this workspace yet</h3>
        <p>
          Create a world above to scaffold a starter <code class="mono">recipe.json</code> and open
          the Recipe editor.
        </p>
      </div>
    {:else}
      <div class="world-list">
        {#each workspace.projects as project}
          <article class="world-row">
            <div class="world-meta">
              <a class="world-title" href="/projects/{project.slug}/recipe">
                {project.title}
              </a>
              <div class="world-path mono">worlds/{project.slug}</div>
            </div>

            <div class="world-status">
              <span class="badge" class:badge-success={project.hasDist}>
                {project.hasDist ? "Built" : "Unbuilt"}
              </span>
              <span class="badge" class:badge-success={project.hasReport}>
                {project.hasReport ? "Report Ready" : "No Report"}
              </span>
            </div>

            <nav class="world-actions" aria-label="Stages for {project.title}">
              <a class="btn btn-sm" href="/projects/{project.slug}/recipe">
                <Icon name="recipe" size={13} />
                <span>Recipe</span>
              </a>
              <a class="btn btn-sm" href="/projects/{project.slug}/run">
                <Icon name="play" size={13} />
                <span>Run</span>
              </a>
              <a class="btn btn-sm" href="/projects/{project.slug}/coverage">
                <Icon name="coverage" size={13} />
                <span>Coverage</span>
              </a>
              <a class="btn btn-sm btn-primary" href="/projects/{project.slug}/preview">
                <Icon name="phone" size={13} />
                <span>Preview</span>
              </a>
            </nav>
          </article>
        {/each}
      </div>
    {/if}
  </section>
</div>

<style>
  .page {
    padding: 28px 32px 48px;
    max-width: 1120px;
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }

  .page-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }

  .page-header h1 {
    font-size: 1.6rem;
    font-weight: 700;
  }

  .page-desc {
    margin: 4px 0 0;
    color: var(--ink-muted);
    font-size: 13.5px;
    max-width: 65ch;
  }

  .create-panel {
    padding: 16px 18px;
  }

  .create-form {
    display: grid;
    grid-template-columns: 1.3fr 1fr auto;
    gap: 12px;
    align-items: end;
  }

  .create-action {
    display: flex;
  }

  .inventory-count {
    font-size: 12.5px;
    color: var(--ink-muted);
    font-weight: 600;
  }

  .skeleton-list {
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .empty-state {
    padding: 44px 24px;
    text-align: center;
    color: var(--ink-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
  }

  .empty-state h3 {
    font-size: 15px;
    color: var(--ink-primary);
    margin-top: 4px;
  }

  .empty-state p {
    margin: 0;
    max-width: 44ch;
    font-size: 13.5px;
  }

  .world-list {
    display: flex;
    flex-direction: column;
  }

  .world-row {
    display: grid;
    grid-template-columns: minmax(200px, 1.4fr) auto auto;
    align-items: center;
    gap: 16px;
    padding: 14px 18px;
    border-bottom: 1px solid var(--border-subtle);
    transition: background var(--dur-fast) var(--ease-out);
  }

  .world-row:last-child {
    border-bottom: none;
  }

  .world-row:hover {
    background: var(--bg-ground);
  }

  .world-meta {
    min-width: 0;
  }

  .world-title {
    display: inline-block;
    font-size: 15px;
    font-weight: 700;
    color: var(--ink-primary);
    text-decoration: none;
  }

  .world-title:hover {
    color: var(--accent);
    text-decoration: underline;
  }

  .world-path {
    font-size: 12px;
    color: var(--ink-muted);
    margin-top: 2px;
  }

  .world-status {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .world-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  @media (max-width: 960px) {
    .world-row {
      grid-template-columns: 1fr;
      gap: 10px;
    }
  }

  @media (max-width: 720px) {
    .page {
      padding: 18px 16px 36px;
    }

    .create-form {
      grid-template-columns: 1fr;
    }

    .create-action .btn {
      width: 100%;
    }
  }
</style>
