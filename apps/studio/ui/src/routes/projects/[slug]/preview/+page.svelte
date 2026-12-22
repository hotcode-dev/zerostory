<script lang="ts">
import { page } from "$app/state";
import { type PreviewUrlResponse, studioApi } from "$lib/api";
import CharacterRigPreview from "$lib/components/CharacterRigPreview.svelte";
import DiagnosticsPanel from "$lib/components/DiagnosticsPanel.svelte";
import Icon from "$lib/components/Icon.svelte";
import WorldMeridian from "$lib/components/WorldMeridian.svelte";
import { workspace } from "$lib/stores/workspace.svelte";
import type {
  AnyCharacterAssetManifest,
  HarnessDiagnostic,
  WorldManifest,
  WorldSourceConfig,
} from "@zerostory/schema";

const slug = $derived(page.params.slug ?? "");
const project = $derived(workspace.findProject(slug));

let viewport = $state<"mobile" | "desktop">("mobile");
let lang = $state("en");
let reloadKey = $state(0);
let urls = $state<PreviewUrlResponse | null>(null);
let manifest = $state<WorldManifest | null>(null);
let world = $state<WorldSourceConfig | null>(null);
let characterPack = $state<AnyCharacterAssetManifest | null>(null);
let building = $state(false);
let errorMsg = $state("");
let diagnostics = $state<HarnessDiagnostic[]>([]);

const isDesktop = $derived(viewport === "desktop");
const iframeSrc = $derived(
  urls ? `${urls.previewUrl}?lang=${encodeURIComponent(lang)}&r=${reloadKey}` : "",
);
const sceneEntries = $derived(
  manifest ? Object.entries(manifest.assets).filter(([, a]) => a.kind === "image") : [],
);
const availableLocales = $derived(manifest?.locales ?? ["en"]);

async function loadMeta(): Promise<void> {
  if (!slug) return;
  try {
    const [u, worldRes] = await Promise.all([
      studioApi.getPreviewUrls(slug),
      studioApi.getWorld(slug).catch(() => null),
    ]);
    urls = u;
    world = worldRes?.world ?? null;
    if (worldRes?.diagnostics) {
      diagnostics = worldRes.diagnostics;
    }

    const res = await fetch(u.manifestUrl);
    if (res.ok) {
      const m = (await res.json()) as WorldManifest;
      manifest = m;
      if (!m.locales.includes(lang)) lang = m.defaultLocale;

      if (m.characterPack?.path) {
        const packRes = await fetch(
          `${u.previewUrl}__pack__/${m.characterPack.path}?v=${encodeURIComponent(m.worldHash)}`,
        );
        characterPack = packRes.ok ? ((await packRes.json()) as AnyCharacterAssetManifest) : null;
      } else {
        characterPack = null;
      }
    } else {
      manifest = null;
      characterPack = null;
    }
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  }
}

async function handleBuild(): Promise<void> {
  building = true;
  errorMsg = "";
  try {
    const res = await studioApi.build(slug, false);
    diagnostics = res.diagnostics;
    await workspace.refreshProjects();
    if (!res.ok) {
      errorMsg = `Build failed validation (${res.summary.errorCount} err, ${res.summary.warningCount} warn).`;
      return;
    }
    reloadKey++;
    await loadMeta();
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : String(err);
  } finally {
    building = false;
  }
}

$effect(() => {
  void slug;
  void reloadKey;
  void loadMeta();
});
</script>

<WorldMeridian
  {slug}
  activeStage="preview"
  subtitle="Cookie-free localhost preview host, dynamic aspect scenes &amp; 1080×1920 card export"
>
  {#snippet actions()}
    <div class="segmented" role="group" aria-label="Preview view">
      <button type="button" class:active={viewport === "mobile"} onclick={() => (viewport = "mobile")}>
        <Icon name="phone" size={13} />
        <span>Mobile</span>
      </button>
      <button type="button" class:active={viewport === "desktop"} onclick={() => (viewport = "desktop")}>
        <Icon name="monitor" size={13} />
        <span>Desktop</span>
      </button>
    </div>

    <div class="segmented" role="group" aria-label="Preview language">
      {#each availableLocales as loc}
        <button type="button" class:active={lang === loc} onclick={() => (lang = loc)}>{loc.toUpperCase()}</button>
      {/each}
    </div>

    <button type="button" class="btn" onclick={() => reloadKey++}>
      <Icon name="refresh" size={14} />
      <span>Restart</span>
    </button>

    <button type="button" class="btn" disabled={building} onclick={handleBuild}>
      {building ? "Building..." : "Build Pack"}
    </button>

    <a class="btn btn-primary" href="/api/projects/{slug}/export?target=pack" download="{slug}-pack.zip">
      <Icon name="download" size={14} />
      <span>Export Pack .zip</span>
    </a>
  {/snippet}
</WorldMeridian>

<div class="page">
  {#if errorMsg}
    <div class="banner banner-danger diag-wrap" role="alert"><span>{errorMsg}</span></div>
  {/if}
  {#if diagnostics.length > 0}
    <div class="diag-wrap">
      <DiagnosticsPanel {diagnostics} />
    </div>
  {/if}

  {#if !manifest && !project?.hasDist}
    <section class="panel empty-panel">
      <Icon name="phone" size={30} />
      <h2>No built pack yet</h2>
      <p>Build <code class="mono">{slug}</code> to preview <code class="mono">dist/</code> on the cookie-free preview host.</p>
      <button type="button" class="btn btn-primary" disabled={building} onclick={handleBuild}>Build Pack</button>
      <code class="mono cli-cmd">zerostory validate "{project?.dir ?? slug}" --json</code>
    </section>
  {:else}
    {#if manifest && manifest.schemaVersion < 4}
      <div class="banner banner-warning stale-banner" role="status">
        <span>This bundle uses schema v{manifest.schemaVersion}. Rebuild to upgrade to schema v4.</span>
        <button type="button" class="btn btn-sm" onclick={handleBuild}>Rebuild</button>
      </div>
    {/if}

    <div class="preview-layout" class:desktop={isDesktop}>
      <div class="device-shell" class:desktop={isDesktop}>
        {#if iframeSrc}
          <iframe
            title="ZeroStory Preview"
            src={iframeSrc}
            width={isDesktop ? 960 : 390}
            height={isDesktop ? 640 : 844}
            class="preview-frame"
          ></iframe>
        {/if}
      </div>

      {#if (characterPack && world && urls) || sceneEntries.length > 0}
        <aside class="preview-sidebar" aria-label="Rig preview and compiled scene assets">
          {#if characterPack && world && urls}
            <CharacterRigPreview
              {world}
              pack={characterPack}
              packBaseUrl="{urls.previewUrl}__pack__"
              cacheBust={manifest?.worldHash ?? reloadKey}
            />
          {/if}

          {#if sceneEntries.length > 0}
            <div class="panel scene-gallery">
              <div class="panel-header">
                <h2>Compiled Scenes</h2>
                <span class="badge mono tabular">{sceneEntries.length}</span>
              </div>
              <div class="gallery-list">
                {#each sceneEntries as [bgTag, asset]}
                  {#if asset.kind === "image" && urls}
                    <figure class="scene-card">
                      <div class="scene-thumb-wrap" style="aspect-ratio: {asset.width} / {asset.height};">
                        <img
                          class="scene-thumb"
                          class:pixelated={Boolean(asset.pixelated)}
                          src="{urls.previewUrl}__pack__/{asset.path}?v={manifest?.worldHash ?? reloadKey}"
                          alt={bgTag}
                          loading="lazy"
                        />
                      </div>
                      <figcaption class="scene-meta mono tabular">
                        <span>{bgTag}</span>
                        <span>{asset.format.toUpperCase()} · {asset.width}×{asset.height}</span>
                      </figcaption>
                    </figure>
                  {/if}
                {/each}
              </div>
            </div>
          {/if}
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
  .empty-panel {
    max-width: 560px;
    margin: 36px auto;
    padding: 36px 28px;
    text-align: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .cli-cmd {
    font-size: 12px;
    color: var(--ink-muted);
  }
  .stale-banner,
  .diag-wrap {
    width: 100%;
    max-width: 1080px;
  }
  .preview-layout {
    display: flex;
    gap: 20px;
    align-items: flex-start;
    flex-wrap: wrap;
    justify-content: center;
  }
  .preview-frame {
    border: 1px solid var(--border-default);
    border-radius: 12px;
    background: #0b132b;
  }
  .preview-sidebar {
    width: 320px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .scene-gallery {
    width: 100%;
  }
  .gallery-list {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .scene-card {
    margin: 0;
  }
  .scene-thumb-wrap {
    width: 100%;
    overflow: hidden;
    border-radius: 6px;
    background: #0b132b;
  }
  .scene-thumb {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .scene-thumb.pixelated {
    image-rendering: pixelated;
  }
  .scene-meta {
    display: flex;
    justify-content: space-between;
    font-size: 11px;
    color: var(--ink-muted);
    margin-top: 4px;
  }
</style>
