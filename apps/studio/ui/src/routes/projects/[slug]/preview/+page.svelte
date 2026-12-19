<script lang="ts">
import { page } from "$app/state";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type { WorldManifest } from "@zerostory/schema";

const slug = $derived(page.params.slug ?? "");
const project = $derived(workspace.findProject(slug));

type ViewportPreset = "360x640" | "390x844" | "desktop";

let viewport = $state<ViewportPreset>("390x844");
let lang = $state<"en" | "th">("en");
let reloadKey = $state(0);
let forceShowPreview = $state(false);
let manifest = $state<WorldManifest | null>(null);
let desktopFrameWidth = $state(0);
let desktopFrameHeight = $state(0);

const isDesktop = $derived(viewport === "desktop");
const dims = $derived(viewport === "360x640" ? { w: 360, h: 640 } : { w: 390, h: 844 });
const previewUrl = $derived(`/api/projects/${slug}/preview/index.html?lang=${lang}`);
const showEmptyState = $derived(!forceShowPreview && Boolean(project) && !project?.hasDist);
const sceneEntries = $derived(manifest ? Object.entries(manifest.assets) : []);

$effect(() => {
  const currentSlug = slug;
  const key = reloadKey;
  void key;
  if (!currentSlug || showEmptyState) {
    manifest = null;
    return;
  }
  let cancelled = false;
  void fetch(`/api/projects/${currentSlug}/preview/manifest.json`, {
    credentials: "same-origin",
  })
    .then(async (res) => {
      if (!res.ok) return null;
      return (await res.json()) as WorldManifest;
    })
    .then((loaded) => {
      if (!cancelled) manifest = loaded;
    })
    .catch(() => {
      if (!cancelled) manifest = null;
    });

  return () => {
    cancelled = true;
  };
});
</script>

<WorldMeridian
  {slug}
  activeStage="preview"
  subtitle="Static mobile &amp; desktop browser runtime, 2:1 scene gallery &amp; 4:5 card export"
>
  {#snippet actions()}
    <div class="segmented" role="group" aria-label="Viewport size">
      <button
        type="button"
        class:active={viewport === "360x640"}
        onclick={() => (viewport = "360x640")}
      >
        360×640
      </button>
      <button
        type="button"
        class:active={viewport === "390x844"}
        onclick={() => (viewport = "390x844")}
      >
        390×844
      </button>
      <button
        type="button"
        class:active={viewport === "desktop"}
        onclick={() => (viewport = "desktop")}
      >
        <Icon name="monitor" size={13} />
        <span>Desktop</span>
      </button>
    </div>

    <div class="segmented" role="group" aria-label="Preview language">
      <button type="button" class:active={lang === "en"} onclick={() => (lang = "en")}>EN</button>
      <button type="button" class:active={lang === "th"} onclick={() => (lang = "th")}>TH</button>
    </div>

    <button type="button" class="btn" onclick={() => reloadKey++} title="Reload preview iframe">
      <Icon name="refresh" size={14} />
      <span>Restart</span>
    </button>

    <a
      class="btn btn-primary"
      href="/api/projects/{slug}/export"
      download="{slug}.zip"
    >
      <Icon name="download" size={14} />
      <span>Export .zip</span>
    </a>
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if showEmptyState}
    <section class="panel empty-panel">
      <Icon name="phone" size={30} />
      <h2>No built bundle available yet</h2>
      <p>
        Run the Forge &amp; Harness pipeline for <code class="mono">{slug}</code> to compile
        <code class="mono">worlds/{slug}/dist/</code> before previewing or exporting.
      </p>
      <div class="empty-actions">
        <a class="btn btn-primary" href="/projects/{slug}/run">
          <Icon name="play" size={14} />
          <span>Go to Forge Run</span>
        </a>
        <button type="button" class="btn" onclick={() => (forceShowPreview = true)}>
          <span>Try Loading Preview</span>
        </button>
      </div>
    </section>
  {:else}
    {#if manifest && manifest.schemaVersion < 2}
      <div class="banner banner-warning stale-banner" role="status">
        <span>
          This bundle was built with schema v{manifest.schemaVersion}. Re-forge to upgrade to schema
          v2 (2:1 scenes &amp; 4:5 share cards).
        </span>
        <a class="btn btn-sm" href="/projects/{slug}/run">Re-Forge</a>
      </div>
    {/if}

    <div class="preview-layout" class:desktop={isDesktop}>
      <div class="device-shell" class:desktop={isDesktop}>
        <div class="device-meta mono tabular">
          {#if isDesktop}
            <span>Desktop</span>
            {#if desktopFrameWidth > 0 && desktopFrameHeight > 0}
              <span>·</span>
              <span>{desktopFrameWidth}×{desktopFrameHeight}</span>
            {/if}
          {:else}
            <span>{dims.w}×{dims.h}</span>
          {/if}
          <span>·</span>
          <span>?lang={lang}</span>
          {#if manifest}
            <span>·</span>
            <span>schema v{manifest.schemaVersion}</span>
          {/if}
        </div>
        <div class:browser-window={isDesktop} class:phone-wrap={!isDesktop}>
          {#if isDesktop}
            <div class="browser-chrome">
              <div class="browser-dots" aria-hidden="true">
                <span></span>
                <span></span>
                <span></span>
              </div>
              <div class="browser-address mono" title={previewUrl}>
                /preview/{slug}/?lang={lang}
              </div>
              <a
                class="browser-open"
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Open preview in a new browser tab"
                aria-label="Open preview in a new browser tab"
              >
                <Icon name="external" size={13} />
              </a>
            </div>
          {/if}
          <div
            class="iframe-host"
            class:desktop={isDesktop}
            bind:clientWidth={desktopFrameWidth}
            bind:clientHeight={desktopFrameHeight}
          >
            {#key `${slug}-${lang}-${reloadKey}`}
              <iframe
                title={isDesktop ? "ZeroStory Desktop Browser Preview" : "ZeroStory 9:16 Game Preview"}
                src={previewUrl}
                width={isDesktop ? undefined : dims.w}
                height={isDesktop ? undefined : dims.h}
                class={isDesktop ? "browser-frame" : "phone-frame"}
              ></iframe>
            {/key}
          </div>
        </div>
      </div>

      {#if sceneEntries.length > 0}
        <aside class="panel scene-gallery" aria-label="Compiled 2:1 scene assets">
          <div class="panel-header">
            <h2>Compiled Scenes (2:1)</h2>
            <span class="badge mono tabular">{sceneEntries.length}</span>
          </div>
          <div class="panel-body gallery-list">
            {#each sceneEntries as [bgTag, asset]}
              <figure class="scene-card">
                <div class="scene-thumb-wrap">
                  <img
                    class="scene-thumb"
                    class:pixelated={Boolean(asset.pixelated)}
                    src="/api/projects/{slug}/preview/{asset.path}?v={manifest?.worldHash ?? reloadKey}"
                    alt={bgTag}
                    loading="lazy"
                  />
                </div>
                <figcaption class="scene-meta mono tabular">
                  <span class="scene-tag">{bgTag}</span>
                  <span class="scene-dims">
                    {(asset.format ?? "svg").toUpperCase()} · {asset.width}×{asset.height}
                  </span>
                </figcaption>
              </figure>
            {/each}
          </div>
        </aside>
      {/if}
    </div>
  {/if}
</div>

<style>
  .page {
    padding: 20px 28px 40px;
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
  }

  .stale-banner {
    width: 100%;
    max-width: 960px;
  }

  .empty-panel {
    max-width: 560px;
    margin: 36px auto;
    padding: 36px 28px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    color: var(--ink-muted);
  }

  .empty-panel h2 {
    font-size: 1.15rem;
    color: var(--ink-primary);
  }

  .empty-panel p {
    margin: 0;
    font-size: 13.5px;
    max-width: 48ch;
  }

  .empty-actions {
    display: flex;
    gap: 10px;
    margin-top: 8px;
    flex-wrap: wrap;
    justify-content: center;
  }

  .preview-layout {
    width: 100%;
    max-width: 1040px;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 24px;
    flex-wrap: wrap;
    padding: 8px 0 16px;
  }

  .preview-layout.desktop {
    max-width: 1240px;
    flex-direction: column;
    align-items: center;
  }

  .device-shell {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    max-width: 100%;
  }

  .device-shell.desktop {
    width: 100%;
  }

  .device-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    color: var(--ink-muted);
  }

  .phone-wrap {
    max-width: 100%;
  }

  .phone-frame {
    max-width: 100%;
    border: 10px solid var(--rail-bg);
    border-radius: 28px;
    background: #0b132b;
    box-shadow: 0 22px 50px rgba(24, 38, 46, 0.22);
    display: block;
  }

  .browser-window {
    width: 100%;
    max-width: 1120px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-lg);
    overflow: hidden;
    background: #050914;
    box-shadow: 0 22px 50px rgba(24, 38, 46, 0.18);
    display: flex;
    flex-direction: column;
  }

  .browser-chrome {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    background: var(--rail-bg);
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  }

  .browser-dots {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .browser-dots span {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.22);
  }

  .browser-address {
    flex: 1;
    min-width: 0;
    padding: 4px 10px;
    border-radius: var(--radius-sm);
    background: rgba(255, 255, 255, 0.07);
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: var(--rail-muted);
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .browser-open {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border-radius: var(--radius-sm);
    color: var(--rail-muted);
    text-decoration: none;
    flex-shrink: 0;
    transition:
      background var(--dur-fast) var(--ease-out),
      color var(--dur-fast) var(--ease-out);
  }

  .browser-open:hover {
    background: var(--rail-bg-hover);
    color: var(--rail-ink);
  }

  .iframe-host.desktop {
    width: 100%;
    height: clamp(540px, calc(100vh - 240px), 780px);
    background: #050914;
  }

  .browser-frame {
    width: 100%;
    height: 100%;
    border: none;
    display: block;
    background: #050914;
  }

  .scene-gallery {
    flex: 1 1 320px;
    max-width: 440px;
    min-width: 280px;
  }

  .preview-layout.desktop .scene-gallery {
    flex: none;
    width: 100%;
    max-width: 1120px;
  }

  .gallery-list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-height: 760px;
    overflow-y: auto;
  }

  .preview-layout.desktop .gallery-list {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    max-height: none;
    overflow-y: visible;
  }

  .scene-card {
    margin: 0;
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
    overflow: hidden;
    background: var(--bg-recessed);
  }

  .scene-thumb-wrap {
    width: 100%;
    aspect-ratio: 2 / 1;
    background: #050914;
    overflow: hidden;
  }

  .scene-thumb {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .scene-thumb.pixelated {
    image-rendering: pixelated;
  }

  .scene-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    font-size: 11.5px;
  }

  .scene-tag {
    font-weight: 600;
    color: var(--ink-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .scene-dims {
    flex-shrink: 0;
    color: var(--ink-muted);
  }

  @media (max-width: 720px) {
    .page {
      padding: 16px 12px 32px;
    }

    .phone-frame {
      border-width: 6px;
      border-radius: 20px;
    }

    .iframe-host.desktop {
      height: 520px;
    }

    .scene-gallery {
      max-width: 100%;
    }
  }
</style>
