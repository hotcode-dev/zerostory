<script lang="ts">
import { page } from "$app/state";

const slug = $derived(page.params.slug ?? "");
let viewport = $state<"360x640" | "390x844">("390x844");
let lang = $state<"en" | "th">("en");

const dims = $derived(viewport === "360x640" ? { w: 360, h: 640 } : { w: 390, h: 844 });
</script>

<div class="header">
  <h1>9:16 Preview &amp; Export: {slug}</h1>
  <a class="export-btn" href="/api/projects/{slug}/export" download="{slug}.zip">
    Download Static .zip Bundle
  </a>
</div>

<div class="toolbar">
  <button type="button" class:active={viewport === "360x640"} onclick={() => (viewport = "360x640")}>
    360×640
  </button>
  <button type="button" class:active={viewport === "390x844"} onclick={() => (viewport = "390x844")}>
    390×844
  </button>
  <button type="button" class:active={lang === "en"} onclick={() => (lang = "en")}>EN</button>
  <button type="button" class:active={lang === "th"} onclick={() => (lang = "th")}>TH</button>
</div>

<div class="stage">
  <iframe
    title="ZeroStory 9:16 Game Preview"
    src="/api/projects/{slug}/preview/index.html?lang={lang}"
    width={dims.w}
    height={dims.h}
    class="phone-frame"
  ></iframe>
</div>

<style>
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 14px;
    flex-wrap: wrap;
    gap: 10px;
  }
  .export-btn {
    background: #f4a261;
    color: #0b132b;
    padding: 9px 16px;
    border-radius: 8px;
    text-decoration: none;
    font-weight: 700;
  }
  .toolbar {
    display: flex;
    gap: 8px;
    margin-bottom: 16px;
  }
  button {
    background: #1c2541;
    color: #f8fafc;
    border: 1px solid rgba(255, 255, 255, 0.16);
    padding: 6px 14px;
    border-radius: 8px;
    font-weight: 600;
    cursor: pointer;
  }
  button.active {
    background: #5bc0be;
    color: #0b132b;
    border-color: #5bc0be;
  }
  .stage {
    display: flex;
    justify-content: center;
    padding: 12px;
  }
  .phone-frame {
    border: 8px solid #1c2541;
    border-radius: 24px;
    background: #0b132b;
    box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
  }
</style>
