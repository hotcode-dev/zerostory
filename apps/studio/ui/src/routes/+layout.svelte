<script lang="ts">
import type { Snippet } from "svelte";

const { children }: { children: Snippet } = $props();
</script>

<div class="studio-app">
  <nav class="topbar">
    <a class="brand" href="/">ZeroStory Studio</a>
    <div class="nav-links">
      <a href="/">Projects</a>
      <a href="/settings">Provider Settings</a>
    </div>
  </nav>
  <main class="content">
    {@render children()}
  </main>
</div>

<style>
  :global(body) {
    margin: 0;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    background: #0b132b;
    color: #f8fafc;
    line-height: 1.5;
  }

  :global(*) {
    box-sizing: border-box;
  }

  .studio-app {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  .topbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 24px;
    background: #1c2541;
    border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  }

  .brand {
    font-weight: 800;
    color: #5bc0be;
    text-decoration: none;
    font-size: 1.05rem;
  }

  .nav-links {
    display: flex;
    gap: 16px;
  }

  .nav-links a {
    color: #e2e8f0;
    text-decoration: none;
    font-weight: 600;
    font-size: 0.9rem;
  }

  .nav-links a:hover {
    color: #f4a261;
  }

  .content {
    flex: 1;
    padding: 24px;
    max-width: 1200px;
    width: 100%;
    margin: 0 auto;
  }
</style>
