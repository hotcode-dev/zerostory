<script lang="ts">
import { type ProjectSummary, studioApi } from "$lib/api";
import { onMount } from "svelte";

let projects = $state<ProjectSummary[]>([]);
let newSlug = $state("");
let newTitle = $state("");
let status = $state("");
let error = $state("");

async function refresh(): Promise<void> {
  error = "";
  try {
    const res = await studioApi.listProjects();
    projects = res.projects;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}

async function handleCreate(e: Event): Promise<void> {
  e.preventDefault();
  error = "";
  status = "";
  try {
    await studioApi.createProject(newSlug.trim(), newTitle.trim());
    status = `Created project "${newSlug.trim()}"`;
    newSlug = "";
    newTitle = "";
    await refresh();
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
}

onMount(() => {
  void refresh();
});
</script>

<h1>Worlds</h1>

<form class="create-form" onsubmit={handleCreate}>
  <input
    type="text"
    placeholder="slug (e.g. cyber-metro)"
    bind:value={newSlug}
    pattern="^[a-z0-9-]+$"
    required
  />
  <input type="text" placeholder="World Title" bind:value={newTitle} required />
  <button type="submit">Create World</button>
</form>

{#if status}<p class="ok">{status}</p>{/if}
{#if error}<p class="err">{error}</p>{/if}

<div class="grid">
  {#each projects as project}
    <article class="card">
      <h2>{project.title}</h2>
      <p class="slug">worlds/{project.slug}</p>
      <div class="badges">
        <span class:ready={project.hasDist}>{project.hasDist ? "Built" : "Not Built"}</span>
        <span class:ready={project.hasReport}>{project.hasReport ? "Report Ready" : "No Report"}</span>
      </div>
      <div class="links">
        <a href="/projects/{project.slug}/recipe">Recipe</a>
        <a href="/projects/{project.slug}/run">Run</a>
        <a href="/projects/{project.slug}/coverage">Coverage</a>
        <a href="/projects/{project.slug}/preview">Preview &amp; Export</a>
      </div>
    </article>
  {:else}
    <p class="muted">No worlds found yet. Create one above.</p>
  {/each}
</div>

<style>
  .create-form {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 20px;
  }
  input {
    background: #1c2541;
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #f8fafc;
    padding: 8px 12px;
    border-radius: 8px;
    font: inherit;
  }
  button {
    background: #f4a261;
    color: #0b132b;
    border: none;
    padding: 8px 16px;
    border-radius: 8px;
    font-weight: 700;
    cursor: pointer;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    gap: 16px;
  }
  .card {
    background: #1c2541;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 12px;
    padding: 16px;
  }
  .slug {
    color: #94a3b8;
    font-size: 0.85rem;
    margin: 4px 0 10px;
  }
  .badges {
    display: flex;
    gap: 8px;
    margin-bottom: 12px;
    font-size: 0.78rem;
  }
  .badges span {
    background: rgba(255, 255, 255, 0.08);
    padding: 2px 8px;
    border-radius: 99px;
    color: #cbd5e1;
  }
  .badges span.ready {
    background: rgba(91, 192, 190, 0.2);
    color: #5bc0be;
  }
  .links {
    display: flex;
    gap: 12px;
    flex-wrap: wrap;
  }
  .links a {
    color: #f4a261;
    text-decoration: none;
    font-weight: 600;
    font-size: 0.88rem;
  }
  .ok { color: #5bc0be; }
  .err { color: #ffb4a2; }
  .muted { color: #94a3b8; }
</style>
