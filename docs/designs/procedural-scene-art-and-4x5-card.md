# Procedural Scene Art & 4:5 Two-Band Share Card (Milestone 1)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

ZeroStory compiles LLM-authored Quality-Based Narrative (QBN) worlds into static, zero-backend mobile web games (`apps/web`) with a client-side PNG result card exporter (`card-renderer.ts`) and a local SvelteKit authoring dashboard (`apps/studio`). Today, Forge Stage 3 asks a text LLM to emit raw `1080x1920` SVG `<path>` markup for each scene tag (`bgTag`), and both the in-game mobile shell (`apps/web/src/styles.css`) and the result card cover the artwork with a heavy dark scrim.

This design document covers **Milestone 1** of a three-part visual and persona overhaul. Sibling design documents cover Milestone 2 ([reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md)) and Milestone 3 ([faker-identity-pools.md](./faker-identity-pools.md)). Milestone 1 replaces raw LLM vector drawing with a build-time `2:1` (`1280x640`) procedural vector scene renderer plus a portable local `pack.json` contract for `.svg` and `.webp` scene packs. It also restructures the `9:16` mobile shell into a split-panel layout with unobstructed scene art, redesigns the shareable result card to a two-band `4:5` (`1080x1350`) layout, and injects escaped Open Graph / Twitter metadata into `dist/index.html`.

## The Problem

ZeroStory's current visual pipeline has five defects:

1. **Low-Detail Raw LLM Vector Art & Token Overhead:** Asking a text LLM (such as local `qwen4-35B-A3B`) to output raw `<svg>` geometry in a single shot produces low-detail geometric shapes with inconsistent composition, consumes 2,000–4,000 output tokens per scene, and triggers XML sanitization retries (`packages/forge/src/svg-sanitizer.ts`) with no visual quality check beyond `drawableCount > 0`.
2. **Art Obscured by Heavy Scrims:** Both the active gameplay view (`.scene-scrim` at 72%–98% opacity in `apps/web/src/styles.css`) and the `1080x1920` result card (45%–98% dark gradient scrim in `apps/web/src/card-renderer.ts`) obscure most of the background art to keep white text legible.
3. **Feed Cropping & Missing Social Metadata:** A `9:16` (`1080x1920`) result card exceeds standard `4:5` portrait feed aspect ratios on social feeds, causing preview crops of the top or bottom until tapped. Exported worlds also lack Open Graph / Twitter title and description meta tags.
4. **Hardcoded Card & HUD Chrome:** `apps/web/src/main.ts` and `apps/web/src/card-renderer.ts` hardcode English/Thai `"DAY X/Y"` phase labels, `"KEY MILESTONES"`, and fixed dark-navy colors instead of using the world's `svgPalette` and localized UI strings, and lack vertical collision checks between wrapped Thai/English prose and the stats footer.
5. **No Path for Alternative or Community Art Packs:** Stage 3 is hardcoded to raw LLM SVG strings, preventing authors from plugging in local `.svg` or `.webp` scene art packs.

## Goals

*   **Eliminate Raw LLM `<path>` Generation in Stage 3:** Stage 3 outputs a closed-vocabulary `SceneSpec` JSON object (`biome`, `timeOfDay`, `weather`, `lighting`, `motif`, `accentHex`), reducing Stage 3 output from 2,000–4,000 tokens to ~150 tokens per scene. At build time, a deterministic procedural vector renderer compiles each `SceneSpec` into a `2:1` (`1280x640`) `assets/<bgTag>.svg` file with primary focal motifs anchored inside the center safe zone.
*   **Portable Local `pack.json` Scene Contract:** Define a versioned `pack.json` asset pack manifest (`schemaVersion`, `id`, `kind: "scene"`, `format: "svg" | "webp"`, `width`, `height`, `pixelated?`, `license`, `entries`) so authors can supply local `2:1` `.svg` or `.webp` scene packs (including pixel-art `.webp` packs) without modifying `apps/web`.
*   **Unobstructed Split-Panel Mobile Shell (`9:16`):** Restructure `apps/web` so the `2:1` scene renders at the top of the viewport (`180px` tall on a `360x640` compact phone) with no dark scrim or floating overlays, while the localized phase/turn bar, locale toggle, stats, storylet prose, and choice buttons occupy a solid bottom panel with WCAG AA (`>= 4.5:1`) contrast and zero overflow.
*   **Two-Band `4:5` (`1080x1350`) Shareable Card:** Redesign `card-renderer.ts` into a two-band layout (top 40% `2:1` scene at `1080x540`; bottom 60% `1080x810` palette-themed typography band) with WCAG AA (`>= 4.5:1`) contrast, localized phase labels, vertical overflow truncation, and a reserved horizon avatar slot (`x >= 830` on the top typography row) for Milestone 2. Omit `endingEpilogue` from the `4:5` share card (it remains in the in-game ending panel) to keep the card scannable and prevent vertical overflow.
*   **Preserve `<= 20 KB` Gzipped Shell Budget:** Keep `apps/web/dist-shell/app.js` `<= 20 KB` gzipped (`0 KB` runtime scene generator) and keep `packages/forge` 100% pure JS with zero native binary dependencies. Backward compatibility with previously generated `1080x1920` worlds is dropped (`SCHEMA_VERSION = 2`); authors must re-forge existing worlds.
*   **Stage 3 & Client Observability:** Emit existing `inner_gate` pipeline events (structured retry notifications consumed by CLI and Studio's Run view) during Stage 3 `SceneSpec` retries, and replace silent card-export/asset-fetch `catch {}` blocks in `card-renderer.ts` and `main.ts` with structured `console.error` diagnostics while keeping expected restricted-WebView `SafeStorage` fallbacks silent.

## Non-Goals

*   **Milestone 2 — Opt-In CC0 Reactive Avatars:** Designed in [reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md). Milestone 1 adds no avatar fields, `kind: "avatar"`, or conditional rendering code to `ResultCardPayload`, `AssetPackManifestSchema`, or `card-renderer.ts`, reserving only the visual horizon avatar slot (`x >= 830` on the top typography row).
*   **Milestone 3 — Opt-In Build-Time Faker Identity Pools:** Designed in [faker-identity-pools.md](./faker-identity-pools.md). Milestone 1 adds no identity fields or conditional rendering code to `ResultCardPayload` or `card-renderer.ts`; Milestone 3 introduces `ResultCardPayload.identity` and its header layout.
*   **Built-In Procedural Pixel-Art SVG Renderer:** Deferred to a follow-up change; Milestone 1 ships the procedural vector renderer and supports pixel-art worlds through local `.webp` `pack.json` packs (keeping `svg-sanitizer.ts` free of `<pattern>` DoS surface).
*   **Build-Time `dist/og-image.png` Rasterization (`@resvg/resvg-js`):** Deferred to a follow-up change to keep `packages/forge` free of native Rust/N-API binary dependencies; Milestone 1 injects escaped `og:title`, `og:description`, and `twitter:card` meta tags into `dist/index.html`.
*   **Animated Spritesheet Scenes (`format: "spritesheet"`, `frames`, `fps`):** Deferred until a built-in spritesheet producer or shipping pack exists; Milestone 1 supports `format: "svg" | "webp"` only.
*   **Runtime CSS Ambient Weather Overlays (`rain`, `fog`, `flicker`):** Deferred out of Milestone 1; `SceneSpec.weather` is baked into the build-time SVG only and is not plumbed into `manifest.json` or `apps/web`.
*   **Hosted Community Art Platform & Paid Art APIs:** User accounts, uploads, moderation, CDN hosting, and paid image-generation API clients (e.g., PixelLab) are out of scope for Milestone 1.
*   **Open-Ended JSON-to-SVG Drawing DSL or Runtime Procedural Scene Rendering:** The LLM never emits vector coordinates/paths, and all procedural scenes compile at Forge build time.

## Open Questions

None.

## Critical User Journeys (CUJs)

### CUJ 1: Author Forges a World with Built-In Procedural Scene Art

*   **Given:** A world author has a `WorldRecipe` (e.g., `worlds/lighthouse-test/recipe.json`) and a local text-only LLM endpoint with no image-generation API configured.
*   **When:** The author runs `bun run forge --world worlds/lighthouse-test/recipe.json` (or triggers a build in Studio).
*   **Then:**
    *   Stage 3 requests structured `SceneSpec` JSON per `bgTag` (emitting `inner_gate` events on validation retries), caches the `SceneSpec` JSON in `CheckpointStore`, and compiles each spec deterministically into a self-contained `2:1` (`1280x640`) `assets/<bgTag>.svg` with explicit `width`/`height` and zero external URLs.
    *   Export injects HTML-attribute-escaped `og:title`, `og:description`, and `twitter:card` meta tags into `dist/index.html`.
    *   Playwright smoke tests pass with `app.js <= 20 KB` gzipped, zero runtime errors, and verified `1080x1350` card output.

### CUJ 2: Player Plays on a Compact Mobile Screen (`9:16`)

*   **Given:** A player opens an exported ZeroStory world on a mobile browser (`360x640` or `390x844` viewport) in English or Thai, optionally with a stale `SCHEMA_VERSION = 1` save in `localStorage`.
*   **When:** The player loads the page, reads storylets, switches locale (`EN` ↔ `TH`), and taps choice buttons across phases.
*   **Then:**
    *   Any stale `SCHEMA_VERSION = 1` `localStorage` save resets to a fresh run without crashing (the existing engine save validator rejects saves whose `schemaVersion` does not match `SCHEMA_VERSION`).
    *   The `2:1` scene renders unobstructed at the top of the viewport (`180px` tall on `360x640`) with no dark scrim or floating overlays hiding the illustration.
    *   The solid bottom panel displays the localized phase/turn label (not hardcoded `"DAY"`), locale toggle, stats, wrapped storylet prose, and choice buttons with WCAG AA (`>= 4.5:1`) contrast and zero horizontal or button text overflow.

### CUJ 3: Player Exports & Shares a `4:5` Result Card

*   **Given:** A player reaches any ending in the web shell (served over HTTP/HTTPS).
*   **When:** The player taps the Share / Save Result Card button.
*   **Then:**
    *   `card-renderer.ts` loads the ending scene via `fetch(bgUrl)` → `Blob` → `URL.createObjectURL()`, rasterizes the `2:1` scene into the top `1080x540` band, and renders the world's palette-themed bottom band (`1080x810`: ending category badge, ending title, localized milestones, stats, and localized phase/turn metadata) into a `1080x1350` (`4:5`) PNG.
    *   Because the asset is loaded as a same-origin `Blob` and SVG assets are self-contained with explicit `width`/`height`, the export avoids cross-origin and WebKit SVG Canvas taint vectors (note: opening `index.html` directly from `file://` remains subject to browser origin restrictions). Headless Playwright smoke tests verify `1080x1350` output, non-blank pixel luminance (`variance > 25`), and zero text overlap with the footer.

### CUJ 4: Author Overrides Scenes with a Local `pack.json` Art Pack

*   **Given:** An author has a local folder inside the world directory (`worldDir`) containing a `pack.json` manifest (`kind: "scene"`, `format: "svg" | "webp"`, `license`, and `bgTag`-mapped `2:1` assets).
*   **When:** The author references the relative `packPath` in `WorldRecipe` (or Studio) and runs Forge export.
*   **Then:**
    *   Forge canonicalizes `worldDir`, `packRoot`, and each entry path via `realpathSync()`, rejects any path traversal (`..`, absolute paths, or symlinks escaping `worldDir`/`packRoot`) or invalid `.webp` binary with an explicit error, copies only the referenced scene assets into `dist/assets/` without re-running Stage 1 (WorldBible) or Stage 2 (storylet) LLM checkpoints, and renders them in `apps/web` and `card-renderer.ts`.

## Technical Plan (Architecture)

*Context note:* Forge compiles a `WorldRecipe` across sequential stages using a disk-backed `CheckpointStore` (caching per-stage JSON outputs by content hash so unchanged stages are skipped on rebuild): Stage 1 generates the `WorldBible` (including `bgTags`, each with a `bgBrief` describing the scene, and `premise`), Stage 2 expands individual storylets, Stage 3 generates scene art per `bgTag`, Stage 4 fills reachability gaps, and Stage 5 translates locale strings (using `thExemplars` for Thai voice). Studio polls `inspectForgeProgress()` to read checkpoint completion counts, and `buildInMemoryBundle()` assembles the compiled bundle passed to Playwright smoke verification (`--skip-playwright` disables browser verification during fast local builds).

### High-Level Data Flow

```text
WorldRecipe (sceneArt?: { packPath?: string })
   │
   ▼  Forge Stage 3 (Build Time — 0 KB runtime scene code in apps/web)
┌──────────────────────────────────────────────────────────────────────┐
│  packPath set? ──YES──► loadLocalScenePack(packPath, worldDir)       │
│       │                 (bypasses CheckpointStore; realpathSync()    │
│      NO                  confines inside worldDir; validates         │
│       ▼                  pack.json, license, 2:1 dims, sanitizeSvg() │
│  LLM completeStructured() ──► SceneSpec JSON (~150 tokens/bgTag)     │
│       │ (cached as SceneSpec JSON only; retry emits inner_gate;      │
│       │  3-fail falls back to default spec without caching)          │
│       ▼                                                              │
│  renderProceduralVectorScene(spec, palette, seed) ──► 1280x640 SVG   │
└──────────────────────────────────────────────────────────────────────┘
   │
   ├──► dist/assets/<bgTag>.(svg|webp) + manifest.json (AssetManifestEntry)
   ├──► dist/index.html (HTML-escaped og:title, og:description, twitter:card)
   └──► apps/web (9:16 split-panel shell + 4:5 1080x1350 Canvas card-renderer.ts)
```

### 1. Schema Contracts (`packages/schema`)

Bump `SCHEMA_VERSION = 2` (breaking change — authors must re-forge existing `1080x1920` worlds; stale `SCHEMA_VERSION = 1` `localStorage` saves reset automatically because the engine rejects saves whose `schemaVersion` differs from `SCHEMA_VERSION`).

*   **`SceneSpecSchema` (`packages/schema/src/scene.ts`):** Closed-vocabulary Zod schema for Stage 3 structured output (`biome`, `timeOfDay`, `weather`, `lighting`, `motif`, optional `accentHex` matching `#RRGGBB`). Enum members are listed in the Detailed Implementation Plan.
*   **`AssetPackManifestSchema` (`pack.json`, `packages/schema/src/scene.ts`):** Portable local/Git manifest (`schemaVersion: 1`, `id`, `kind: "scene"`, `format: "svg" | "webp"`, `width`, `height`, `pixelated?: boolean`, `license`, `entries: Record<string, { path: string }>`).
*   **`WorldRecipeSchema`, `AssetManifestEntrySchema`, `GlobalChunkSchema` (`packages/schema/src/world.ts`):**
    *   `WorldRecipeSchema` adds optional `sceneArt?: { packPath?: string }`. `computeStage1Hash()` excludes `sceneArt` so art-pack edits never invalidate Stage 1/2 LLM caches.
    *   `AssetManifestEntrySchema` extends `{ path, width, height }` with optional `format?: "svg" | "webp"` and `pixelated?: boolean`.
    *   `GlobalChunkSchema` adds optional `palette?: string[]` copied from `recipe.svgPalette`. Positional convention: `palette[0]` = primary dark surface (normalized via `normalizeCardSurface()` so WCAG relative luminance is `<= 0.12`, ensuring `>= 4.5:1` contrast with light foreground text `#F8FAFC`), `palette[1]` = secondary/teal highlight, `palette[2]` = primary accent; missing slots fall back to the shell's default CSS tokens.

### 2. Build-Time Scene Art & Stage 3 Pipeline (`packages/forge`)

Instead of a shared provider interface across incompatible lifecycles, Stage 3 dispatches directly to two focused functions:

*   **`renderProceduralVectorScene(spec, palette, seed)` (`packages/forge/src/scene-art/procedural-vector.ts`):**
    *   Reuses `SeededRNG` from `@zerostory/engine` (`packages/engine/src/rng.ts`) seeded from `bgBrief.id + recipe.slug`.
    *   Composes a self-contained `1280x640` (`2:1`) SVG with layered sky gradients, celestial body, 3-depth biome horizon silhouettes, atmospheric haze, weather lines, and one of 16 CC0 focal motifs anchored inside the center safe zone (`x: 213..1067`, keeping primary focal subjects clear of edge margins and Milestone 2's right-side horizon avatar slot).
    *   Because output is deterministic TypeScript markup, runtime `sanitizeSvg()` parsing is reserved for untrusted external pack SVGs; procedural vector output is verified against `sanitizeSvg()` in unit tests.
*   **`loadLocalScenePack(packPath, worldDir)` (`packages/forge/src/scene-art/local-pack.ts`):**
    *   Confines relative `packPath` strictly inside `worldDir` (rejecting absolute paths and `..` segments), canonicalizing `worldDir`, `packRoot`, and every resolved entry path via `realpathSync()` before enforcing `realTarget.startsWith(realPackRoot + sep)` to block sibling-prefix and symlink escapes.
    *   Validates `pack.json` against `AssetPackManifestSchema` (`kind === "scene"`, `width === height * 2`), resolves `entries[bgTag] ?? entries["default"]` (failing fast at build time listing missing `bgTag`s), sanitizes `.svg` entries via `sanitizeSvg()` (updated to extract/synthesize explicit numeric `width`, `height`, and `viewBox` rather than hardcoding `1080x1920`), and validates `.webp` entries via `RIFF....WEBP` magic bytes and a `<= 512 KB` byte cap.
    *   Bypasses `CheckpointStore` (avoiding JSON serialization of binary `Buffer`s) and hashes raw scene bytes + `recipe.svgPalette` directly into `worldHash`.
*   **Stage 3 Caching, Retries & Metadata (`pipeline.ts`, `exporter.ts`):**
    *   Procedural builds call `llm.completeStructured()` with `SceneSpecSchema` and cache **only** the `SceneSpec` JSON in `CheckpointStore` using the existing 4-argument `computeStage3Hash(svgBrief, svgPalette, promptVersion, modelId)` — decoupling slow LLM extraction from fast deterministic SVG compilation.
    *   On Stage 3 validation retry, emit `{ type: "inner_gate", itemId: bgBrief.id, attempt, passed: false, reason }` (and `passed: true` on success). If all 3 attempts fail, fall back to a deterministic default `SceneSpec`, log a warning, and do **not** write the fallback to `CheckpointStore` so subsequent runs can retry.
    *   Backfill missing `ui.phase_label` (mapped from `recipe.chunkStrategy`: `by_day` → `"Day"`, `by_chapter` → `"Chapter"`, `by_region` → `"Region"`, `by_phase` → `"Phase"`), `ui.turn_label` (`"Turn"`), and `ui.key_milestones` (`"KEY MILESTONES"`) onto `globalEn` *after* reading the Stage 1 cache and *before* Stage 5 translation so cached Stage 1 checkpoints still receive localized chrome.
    *   `exporter.ts` injects HTML-attribute-escaped (`&`, `"`, `'`, `<`, `>`) `og:title` (`recipe.title`), `og:description` (single-line `WorldBible.premise` capped at 160 chars, falling back to `recipe.title`), and `twitter:card="summary"` into `dist/index.html`.

### 3. Split-Panel Mobile Shell & Engine Updates (`packages/engine`, `apps/web`)

*   **Engine & Localized Chrome (`packages/engine`):**
    *   `ChunkLoader` exposes `getAssetEntry(bgTag)` and `tryTranslate(key, state): string | undefined` (returning `undefined` on missing keys instead of the raw key string), and skips `prefetchSvg()` for `.webp` assets.
    *   `GameSession` exposes `bgAsset`, `bgUrl`, `palette`, and localized `uiPhaseLabel` / `milestonesHeading` (falling back to EN/TH defaults when `tryTranslate()` returns `undefined`).
*   **Split-Panel `9:16` Layout (`apps/web/src/styles.css`, `apps/web/src/main.ts`):**
    *   `.shell` uses a vertical flex layout: top `.scene-stage` (`aspect-ratio: 2 / 1`, holding `<img class="scene-svg">` with `.pixelated` when `bgAsset.pixelated` is true, zero dark scrim and zero floating controls) + bottom `.play-panel` (`flex: 1; min-height: 0; overflow-y: auto` on a solid surface meeting WCAG AA `>= 4.5:1` contrast, containing the header bar with `.phase-pill` + locale toggle, stats, storylet prose, and choice buttons).
    *   `main.ts` applies `--bg` (from `normalizeCardSurface(view.palette)`), `--teal` (`palette[1]`), and `--accent` (`palette[2]`) via `root.style.setProperty(...)`.
    *   `prepareResultCard()` passes `payload` directly to `renderResultCardPng(payload)`; structured `console.error("[zerostory]", ...)` replaces silent `catch {}` blocks for card export and asset fetches while keeping expected `SafeStorage` `catch {}` blocks silent.

### 4. Two-Band `4:5` (`1080x1350`) Shareable Card (`apps/web/src/card-renderer.ts`)

*   **Unified Scene Loading:** `renderResultCardPng(payload)` fetches `payload.bgUrl` via `fetch()` → `Blob` → `URL.createObjectURL()` and draws it into an `Image` once, eliminating `.svg` vs. `.webp` format branching and avoiding cross-origin Canvas taint under HTTP/HTTPS.
*   **Two-Band Geometry (Zero Scrim Over Art):**
    *   **Top Scene Band (40%, `1080x540`):** Draws the `2:1` scene with `imageSmoothingEnabled = !payload.bgAsset?.pixelated` using cover-crop scaling so any slight aspect mismatch never stretches.
    *   **Bottom Typography Band (60%, `1080x810`):** Solid surface normalized via `normalizeCardSurface(payload.palette)` (`<= 0.12` relative luminance, default `#0B132B`) with computed WCAG AA (`>= 4.5:1`) foreground text color (`#F8FAFC` or `#0B132B`). The top typography row displays the ending category badge constrained to `x < 820` to keep the **reserved horizon avatar slot** (`x >= 830`) clear for Milestone 2 without adding dead fields or code in Milestone 1. Milestones truncate with `…` above the stats + localized phase/turn footer. `endingEpilogue` is omitted from the share card.

### 5. Harness & Studio Updates (`packages/harness`, `apps/studio`)

*   **Playwright Smoke (`packages/harness/src/playwright-smoke.ts`):** Updates expected card dimensions from `1080x1920` to `1080x1350` at `360x640` and `390x844` viewports (preserving pixel luminance `variance > 25`, non-zero `.scene-svg` bounding box, `SMOKE_TEXT_OVERFLOW`, and `SMOKE_RUNTIME_ERRORS`) and serves `.webp` assets with `image/webp`.
*   **Studio (`apps/studio`, `packages/forge/src/chat-assistant.ts`):** Exposes optional relative `sceneArt.packPath` in the Recipe editor (normalizing empty/whitespace strings to `undefined`), `describeRecipeDiff()`, and `buildStudioChatSystemPrompt()`, and passes `worldDir` to `inspectForgeProgress()`.

## Alternatives Considered

### Alternative A: Improve Raw LLM SVG Prompts & Raise Byte/Element Limits

*   **Pros:** Minimal changes to Stage 3 pipeline, `svg-sanitizer.ts`, or `WorldManifest` schemas.
*   **Cons:** Observed local-model output still produces sparse geometric shapes with inconsistent composition while spending 2,000–4,000 output tokens per scene and incurring XML sanitization retry overhead.
*   **Reason for Rejection:** Raw LLM vector generation does not solve composition reliability or Stage 3 token cost.

### Alternative B: Run the Procedural Scene Renderer at Browser Runtime in `apps/web`

*   **Pros:** Smaller static asset payloads per `bgTag` (shipping JSON specs instead of compiled SVGs).
*   **Cons:** Adds procedural rendering code to `apps/web/dist-shell/app.js` (threatening the `<= 20 KB` gzipped budget), risks DOM-vs-Canvas visual drift between gameplay and `card-renderer.ts`, and prevents Studio from consuming static compiled SVGs.
*   **Reason for Rejection:** Scenes are static per `bgTag`; compiling `SceneSpec -> SVG` at Forge build time adds `0 KB` to `apps/web` and ensures gameplay, Studio, and `card-renderer.ts` consume the same compiled asset.

### Alternative C: Keep `9:16` (`1080x1920`) or Use `3:4` (`1080x1440`) for the Shareable Result Card

*   **Pros:** `9:16` fills Stories edge-to-edge; `3:4` adds `90px` of vertical room over `4:5`.
*   **Cons:** `9:16` exceeds `4:5` portrait feed aspect limits, causing top/bottom preview cropping on social feeds; `3:4` can still receive ~45px top/bottom trims on `4:5`-locked preview widgets.
*   **Reason for Rejection:** `4:5` (`1080x1350`) fits standard portrait feed limits without vertical cropping and displays letterboxed without clipping in `9:16` Stories.

### Alternative D: Use `1:1` (`320x320`) Full-Width Scenes Instead of `2:1` (`1280x640`)

*   **Pros:** Matches square `320x320` generation tiles without tiling or outpainting.
*   **Cons:** On a `360x640` mobile screen, a full-width `1:1` scene consumes `360px` (56% of viewport height), starving the HUD, prose, and choice buttons; on a `4:5` card it leaves only `270px` for typography.
*   **Reason for Rejection:** `2:1` (`1280x640`) fits both the mobile top header (`180px` on `360x640`) and the top 40% of the `4:5` card (`1080x540`) in one continuous canvas.

### Alternative E: Ship Built-In Procedural Pixel-Art SVG Renderer & `@resvg/resvg-js` `og:image` in Milestone 1

*   **Pros:** Offers two built-in procedural aesthetics out of the box and generates a static `1200x630` `dist/og-image.png` during `--skip-playwright` runs.
*   **Cons:** Doubles Milestone 1's procedural art surface, requires widening `svg-sanitizer.ts` to allow `<pattern>` (introducing a nested `url(#...)` DoS surface for untrusted packs), pulls a Rust N-API native addon into pure-JS `packages/forge`, and still degrades `.webp` local packs to a generic palette-only `og:image` frame.
*   **Reason for Rejection:** Local `.webp` packs already support pixel-art worlds in Milestone 1 without widening `svg-sanitizer.ts` or adding native N-API dependencies to `packages/forge`.

### Alternative F: Build a Hosted Community Art-Sharing Platform or Paid Art API Client in Milestone 1

*   **Pros:** Enables browsing community packs inside Studio or generating bespoke raster sprites via paid APIs (e.g., PixelLab).
*   **Cons:** Requires backend infrastructure, accounts, moderation, CDN hosting, or paid API keys — delaying Milestone 1 and breaking ZeroStory's offline local-first workflow.
*   **Reason for Rejection:** Defining the portable local `pack.json` manifest (with explicit `license` metadata) supports offline/Git-hosted packs now and enables a community index later without changing the engine.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   `loadLocalScenePack()` enforces `realpathSync()` confinement inside `worldDir` (no `..`, absolute paths, or symlink escapes), validates `.webp` magic bytes (`RIFF....WEBP`) and a `<= 512 KB` byte cap, requires `pack.json` `license`, and runs untrusted `.svg` entries through `sanitizeSvg()` (zero `<script>`, `<foreignObject>`, `<pattern>`, inline `style`, event handlers, or external URLs; explicit numeric `width`/`height`).
    *   `exporter.ts` HTML-attribute-escapes all interpolated meta tag values written into `dist/index.html`.
*   **Performance & Bundle Budget:**
    *   `apps/web/dist-shell/app.js` stays `<= 20 KB` gzipped (enforced by `apps/web/build.ts`).
    *   `packages/forge` remains 100% pure JS with zero native binary dependencies.
    *   Stage 3 LLM output drops from 2,000–4,000 tokens per scene to ~150 tokens (`SceneSpec` JSON).
*   **Rollout:**
    *   Breaking schema bump (`SCHEMA_VERSION = 2`); authors must re-forge existing worlds, and stale `SCHEMA_VERSION = 1` `localStorage` saves auto-reset on load.
    *   `computeStage1Hash()` excludes `sceneArt`, and Stage 3 caches only the `SceneSpec` JSON, so art-pack or renderer changes never invalidate Stage 1/2/3 LLM caches.

## Risks & Mitigations

*   **Stage 3 LLM Structured Output Failure (3 Retries Exhausted):** If a local model fails `SceneSpecSchema` validation on all 3 attempts, Stage 3 emits the final `inner_gate` failure event, logs a warning, leaves the scene uncached in `CheckpointStore`, and falls back to a deterministic default `SceneSpec` (`{ biome: "coast", timeOfDay: "dusk", weather: "clear", lighting: "warm", motif: "none" }`) so a malformed `SceneSpec` response does not abort the build.
*   **Missing `bgTag` in Local `pack.json`:** `loadLocalScenePack()` resolves `entries[bgTag] ?? entries["default"]`; if neither exists, Forge fails fast with an explicit error listing the missing `bgTag`s.
*   **`file://` Origin Canvas Taint:** Loading `bgUrl` via `fetch()` → `Blob` works cleanly over HTTP/HTTPS (including Playwright smoke and static hosts), but browsers restrict `fetch()`/`toBlob()` on `file://` URLs; `main.ts` logs a structured error and displays the existing share-fallback message when `file://` blocks export.

--------------------------------------------------------------------------------

## Future Improvements

*   **Milestone 2 ([reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md)):** Opt-in CC0 mood- and aging-reactive character avatars and local pixel-art portrait packs composited into the reserved horizon avatar slot (`x >= 830`) of the `4:5` share card and mobile HUD.
*   **Milestone 3 ([faker-identity-pools.md](./faker-identity-pools.md)):** Opt-in build-time `@faker-js/faker` compiled compact identity pools adding `ResultCardPayload.identity` and body-only prose interpolation.
*   **Build-Time `dist/og-image.png` (`1200x630`):** Generate a `1200x630` social preview PNG from the hero scene (`bible.bgTags[0]` / opening storylet `bgTag`) during Playwright runs (supporting both `.svg` and `.webp` hero scenes without adding native N-API addons to `packages/forge`) once `publicUrl` deployment config is added.
*   **Procedural Pixel-Art Renderer, Spritesheets & Ambient Weather:** Add an optional procedural pixel renderer, `format: "spritesheet"` (`frames`, `fps`), and optional CSS ambient weather overlays (`rain`, `fog`, `flicker`) in a follow-up milestone.
*   **Community Asset Pack Hub:** Static Git-indexed registry for discovering and installing `pack.json` packs directly in Studio.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

The implementation is sequenced into **4 incremental, buildable phases** so `SCHEMA_VERSION = 2` and downstream fixture updates pass typecheck and tests at every checkpoint.

### Phase 1: Schema, Engine & Shared Test Fixtures

*Checkpoint after Phase 1:* `bunx tsc --noEmit -p packages/schema/tsconfig.json && bunx tsc --noEmit -p packages/engine/tsconfig.json && bun test packages/schema packages/engine`

#### 1. `packages/schema/src/scene.ts` (Create)

*   **Type / Scope:** TypeScript / Zod v4 Schema Module
*   **Proposed Changes:** Define and export closed-vocabulary schemas:
    *   `SceneBiomeSchema`: `z.enum(["coast", "ocean", "jungle", "forest", "mountain", "desert", "city", "village", "interior", "ruins", "lighthouse", "storm_sea"])`
    *   `SceneTimeOfDaySchema`: `z.enum(["dawn", "day", "dusk", "night", "eclipse"])`
    *   `SceneWeatherSchema`: `z.enum(["clear", "cloudy", "rain", "storm", "fog", "snow", "ash"])`
    *   `SceneLightingSchema`: `z.enum(["warm", "cool", "moonlit", "harsh", "eerie"])`
    *   `SceneMotifSchema` (16-member closed enum): `z.enum(["lighthouse", "wrecked_boat", "campfire", "cabin", "shrine", "tower", "pine_grove", "palm_grove", "waves", "dock", "cliff_arch", "lantern", "ruin_pillar", "skyline", "moon_gate", "none"])`
    *   `SceneSpecSchema`: `z.object({ biome: SceneBiomeSchema, timeOfDay: SceneTimeOfDaySchema, weather: SceneWeatherSchema, lighting: SceneLightingSchema, motif: SceneMotifSchema, accentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() })`
    *   `SceneArtConfigSchema`: `z.object({ packPath: z.string().min(1).optional() })`
    *   `AssetPackManifestSchema`: `z.object({ schemaVersion: z.literal(1), id: z.string().min(1), kind: z.literal("scene"), format: z.enum(["svg", "webp"]), width: z.number().int().positive(), height: z.number().int().positive(), pixelated: z.boolean().optional(), license: z.enum(["CC0-1.0", "MIT", "Apache-2.0", "CC-BY-4.0", "custom"]), entries: z.record(z.string().min(1), z.object({ path: z.string().min(1) })) })`

#### 2. `packages/schema/src/world.ts` (Modify)

*   **Type / Scope:** TypeScript / Zod v4 Schema Module
*   **Proposed Changes:**
    *   Bump `SCHEMA_VERSION = 2`.
    *   Extend `AssetManifestEntrySchema` with optional `format: z.enum(["svg", "webp"]).optional()` and `pixelated: z.boolean().optional()`.
    *   Extend `GlobalChunkSchema` with optional `palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).optional()`.
    *   Extend `WorldRecipeSchema` with optional `sceneArt: SceneArtConfigSchema.optional()`.

#### 3. `packages/schema/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Barrel Export
*   **Proposed Changes:** Re-export all types and schemas from `./scene.ts`.

#### 4. `packages/schema/tests/schema.test.ts` (Modify)

*   **Type / Scope:** Unit Test
*   **Proposed Changes:** Add validation tests for `SceneSpecSchema` (valid specs, rejected out-of-enum biomes/motifs/hex), `AssetPackManifestSchema` (valid packs, rejected `kind` / license / dimensions), and updated `SCHEMA_VERSION = 2` `WorldRecipe` / `WorldManifest` / `GlobalChunk` fixtures.

#### 5. `packages/engine/src/chunk-loader.ts` (Modify)

*   **Type / Scope:** TypeScript Engine Runtime Module
*   **Proposed Changes:**
    *   Expose `getAssetEntry(bgTag): AssetManifestEntry | undefined`.
    *   Add `tryTranslate(key: string, state?: GameState): string | undefined` returning `undefined` when the key is absent from the active locale table (leaving `translate()`'s existing `raw ?? key` behavior intact).
    *   Skip `prefetchSvg()` for entries with `format === "webp"`, and log structured `console.error("[zerostory]", { assetKind, bgTag, err })` on asset fetch failures.

#### 6. `packages/engine/src/session.ts` (Modify)

*   **Type / Scope:** TypeScript Engine Session Module
*   **Proposed Changes:**
    *   Add optional `bgAsset?: AssetManifestEntry` to `StoryletView` and `EndingView`.
    *   Extend `ResultCardPayload` with `bgUrl: string`, optional `bgAsset?: AssetManifestEntry`, optional `palette?: string[]`, `phaseLabel: string`, and `milestonesHeading: string`.
    *   Assemble `uiPhaseLabel` on `SessionView` and `phaseLabel` on `ResultCardPayload` via `loader.tryTranslate("ui.phase_label")` (fallback `"Day"` / `"วันที่"`) and `loader.tryTranslate("ui.turn_label")` (fallback `"Turn"` / `"ตา"`) as `${phaseWord} ${state.phase}/${globalChunk.maxPhase} • ${turnWord} ${state.turn}`, plus `milestonesHeading` via `loader.tryTranslate("ui.key_milestones")` (fallback `"KEY MILESTONES"` / `"เหตุการณ์สำคัญ"`). Expose `palette` on `SessionView`.

#### 7. `packages/engine/tests/fixtures/mini-island/{manifest.json,chunks/global.json,assets/beach_day.svg,assets/jungle_night.svg}` (Modify)

*   **Type / Scope:** Shared Engine / Web / Harness Test Fixtures
*   **Proposed Changes:** Update `schemaVersion` to `2`, update `manifest.json` asset entries to `width: 1280, height: 640, format: "svg"`, add `palette` to `chunks/global.json`, and update fixture SVGs to `1280x640` `viewBox="0 0 1280 640"`.

#### 8. `packages/engine/tests/engine.test.ts` (Modify)

*   **Type / Scope:** Unit Test
*   **Proposed Changes:** Verify `SessionView` and `ResultCardPayload` populate `bgAsset`, `bgUrl`, `palette`, and localized `uiPhaseLabel` / `milestonesHeading` (including EN/TH fallbacks when `ui.*` keys are absent in `mini-island`), and that `ChunkLoader` skips `prefetchSvg()` for `.webp` assets.

---

### Phase 2: Forge Procedural Vector Renderer, Local Pack Loader, Mock LLM & Exporter

*Checkpoint after Phase 2:* `bunx tsc --noEmit -p packages/forge/tsconfig.json && bun test packages/forge`

#### 9. `packages/forge/src/svg-sanitizer.ts` (Modify)

*   **Type / Scope:** TypeScript XML/SVG Sanitizer
*   **Proposed Changes:**
    *   Keep `ALLOWED_TAGS` free of `<pattern>` (no DoS surface expansion). Add `"preserveAspectRatio"` to `ALLOWED_ATTRS`.
    *   Add optional `targetDimensions?: { width: number; height: number }` parameter to `sanitizeSvg()` and return parsed `{ width, height }` on `{ ok: true }`.
    *   When `targetDimensions` is omitted, extract numeric dimensions from root `width`/`height` or `viewBox`, synthesize missing explicit numeric `width`/`height` from `viewBox` (and missing `viewBox` from numeric `width`/`height`), overwrite non-numeric `%` dimensions when `viewBox` is valid, and return `{ ok: false, reason: "Missing numeric width/height or viewBox" }` if neither is valid.

#### 10. `packages/forge/src/scene-art/types.ts` (Create)

*   **Type / Scope:** TypeScript Forge Scene Art Contract
*   **Proposed Changes:** Define `CompiledSceneAsset` (`{ buffer: Buffer | string; format: "svg" | "webp"; width: number; height: number; pixelated?: boolean }`).

#### 11. `packages/forge/src/scene-art/motifs.ts` (Create)

*   **Type / Scope:** TypeScript CC0 Vector Motif Registry
*   **Proposed Changes:** Define all 16 `SceneMotifSchema` silhouettes in vector `<path>` form for the `1280x640` canvas, anchored inside the center safe zone (`x: 213..1067`) so focal subjects stay clear of edges and Milestone 2's reserved horizon avatar slot (`x >= 830`).

#### 12. `packages/forge/src/scene-art/procedural-vector.ts` (Create)

*   **Type / Scope:** TypeScript Build-Time Procedural Vector Renderer
*   **Proposed Changes:** Export `renderProceduralVectorScene(spec: SceneSpec, palette: readonly string[], seed: string): CompiledSceneAsset` reusing `SeededRNG` from `@zerostory/engine` to deterministically compose a self-contained `1280x640` (`2:1`) SVG (layered `<linearGradient>` sky, celestial body, 3-depth biome horizon silhouettes, haze, weather lines, center-safe focal motif, explicit `width="1280" height="640" viewBox="0 0 1280 640"`).

#### 13. `packages/forge/src/scene-art/local-pack.ts` (Create)

*   **Type / Scope:** TypeScript Local `pack.json` Loader & Validator
*   **Proposed Changes:** Export `loadLocalScenePack(packPath: string, worldDir: string): { manifest: AssetPackManifest; resolveScene(bgTag: string): CompiledSceneAsset }`:
    *   Reject absolute `packPath` or `..` segments; canonicalize `worldDir` and `packRoot` via `realpathSync()` and enforce `realPackRoot.startsWith(realWorldDir + sep)`.
    *   Validate `pack.json` against `AssetPackManifestSchema` (`kind === "scene"`, `width === height * 2`).
    *   Resolve `entries[bgTag] ?? entries["default"]` (throw explicit error listing missing `bgTag` if neither exists).
    *   Canonicalize every resolved entry path via `realpathSync()` and enforce `realTarget.startsWith(realPackRoot + sep)` to block symlink escapes.
    *   Sanitize `.svg` entries through `sanitizeSvg(rawSvg, { width: manifest.width, height: manifest.height })`; validate `.webp` entries via `RIFF....WEBP` magic bytes and `<= 512 KB` byte cap.

#### 14. `packages/forge/src/prompts.ts` (Modify)

*   **Type / Scope:** TypeScript Forge LLM Prompts
*   **Proposed Changes:** Replace `buildStage3Messages()` raw-SVG prompt with a structured `SceneSpec` JSON prompt enumerating all closed enum values (`biome`, `timeOfDay`, `weather`, `lighting`, `motif`, optional `accentHex` from `svgPalette`), targeting ~150 completion tokens, while retaining `"Stage 3"` in the system message so `mock-llm.ts` routing remains intact.

#### 15. `packages/forge/src/checkpoint-store.ts` (Modify)

*   **Type / Scope:** TypeScript Forge Checkpoint Hashing
*   **Proposed Changes:**
    *   Exclude `sceneArt` from `computeStage1Hash()` alongside `svgPalette` and `thExemplars`.
    *   Keep `computeStage3Hash(svgBrief, svgPalette, promptVersion, modelId)` unchanged (4 arguments) because `CheckpointStore` caches only the renderer-agnostic `SceneSpec` JSON.

#### 16. `packages/forge/src/pipeline.ts` (Modify)

*   **Type / Scope:** TypeScript Forge Pipeline Orchestrator
*   **Proposed Changes:**
    *   Backfill missing `ui.phase_label` (mapped from `recipe.chunkStrategy`: `by_day` → `"Day"`, `by_chapter` → `"Chapter"`, `by_region` → `"Region"`, `by_phase` → `"Phase"`), `ui.turn_label` (`"Turn"`), and `ui.key_milestones` (`"KEY MILESTONES"`) onto `globalEn` *after* reading the Stage 1 cache and *before* Stage 5 translation.
    *   Update Stage 3: when `recipe.sceneArt?.packPath` is set, call `loadLocalScenePack(packPath, worldDir)` (bypassing `CheckpointStore`); otherwise read/write `SceneSpec` JSON in `CheckpointStore` via `llm.completeStructured(SceneSpecSchema)` and compile deterministically via `renderProceduralVectorScene()`.
    *   Emit `{ type: "inner_gate", itemId: bgBrief.id, attempt, passed: false, reason }` on Stage 3 validation retry and `passed: true` on success. On 3rd failure, log a warning, do **not** cache the fallback in `CheckpointStore`, and render the deterministic default `SceneSpec`.
    *   Update `inspectForgeProgress()` (accepting optional `worldDir`) to validate `loadLocalScenePack()` inside `try/catch` when `packPath` + `worldDir` are provided (counting resolvable `bgTags`, returning `0` on invalid pack or omitted `worldDir`), and read cached `SceneSpec` entries for procedural builds.
    *   Update `buildInMemoryBundle()` to map `scenes` (with actual `width`, `height`, `format`, `pixelated`) and `globalChunk.palette`.

#### 17. `packages/forge/src/exporter.ts` (Modify)

*   **Type / Scope:** TypeScript Static Bundle Exporter
*   **Proposed Changes:**
    *   Replace `svgs: Record<string, string>` input with `scenes: Record<string, CompiledSceneAsset>` (no legacy `svgs` shim).
    *   Write `.svg` (UTF-8) or `.webp` (`Buffer`) files to `dist/assets/<bgTag>.<ext>` and emit `AssetManifestEntry` (`path`, `width`, `height`, `format`, `pixelated`) into `manifest.json`.
    *   Write `palette: recipe.svgPalette` into `chunks/global.json`, and update `worldHash` by feeding sorted `bgTag` keys, raw `asset.buffer` bytes (avoiding `JSON.stringify()` on binary `Buffer`s), and `recipe.svgPalette` directly into `createHash("sha256")`.
    *   HTML-attribute-escape (`&`, `"`, `'`, `<`, `>`) and replace `__OG_TITLE__` (`recipe.title`) and `__OG_DESCRIPTION__` (single-line `WorldBible.premise` truncated to 160 chars, falling back to `recipe.title`) in `dist/index.html`.

#### 18. `packages/forge/src/chat-assistant.ts` (Modify)

*   **Type / Scope:** TypeScript Studio AI Assistant Prompt & Diff Helper
*   **Proposed Changes:** Include `sceneArt.packPath` in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`.

#### 19. `packages/forge/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Package Entrypoint Barrel
*   **Proposed Changes:** Re-export `CompiledSceneAsset`, `renderProceduralVectorScene`, and `loadLocalScenePack`.

#### 20. `packages/forge/tests/mock-llm.ts` (Modify)

*   **Type / Scope:** Shared Forge & Studio Mock LLM Test Helper
*   **Proposed Changes:**
    *   Update the Stage 3 handler to return a valid `SceneSpec` JSON payload instead of raw `1080x1920` XML, and delete the unused `VALID_SVG` constant so `bun run lint` passes.
    *   Update `translateMockToThai()` to return concise Thai strings for `ui.phase_label` (`"วันที่"`), `ui.turn_label` (`"ตา"`), and `ui.key_milestones` (`"เหตุการณ์สำคัญ"`) so `forge.test.ts`'s Playwright smoke run does not trip `SMOKE_TEXT_OVERFLOW`.

#### 21. `packages/forge/tests/forge.test.ts` (Modify)

*   **Type / Scope:** Unit & Integration Test
*   **Proposed Changes:**
    *   Update existing `exportStaticWorld()` (`svgs: {}` → `scenes: {}`) and `sanitizeSvg()` dimension assertions.
    *   Add unit tests covering:
        *   `renderProceduralVectorScene()`: `1280x640`, explicit `width`/`height`, deterministic via `SeededRNG`, zero external URLs, passes `sanitizeSvg()`.
        *   `loadLocalScenePack()`: valid `.svg`/`.webp` pack, sibling-prefix and symlink path-traversal rejection (`realpathSync()`), invalid `.webp` magic bytes, missing `bgTag` error.
        *   Stage 1/3 caching: `computeStage1Hash()` stability on `sceneArt` edits, post-cache `ui.*` backfill, `inner_gate` emission (`passed: false` on retry, `passed: true` on success), and uncached 3-retry default fallback.
        *   `exportStaticWorld()`: HTML-attribute escaping of `__OG_TITLE__` / `__OG_DESCRIPTION__` and `worldHash` sensitivity to `recipe.svgPalette`.

---

### Phase 3: Web Shell Split-Panel Layout & `4:5` Two-Band Card

*Checkpoint after Phase 3:* `bun run build:web && bunx tsc --noEmit -p apps/web/tsconfig.json && bunx tsc --noEmit -p apps/web/tsconfig.build.json && bun test apps/web`

#### 22. `apps/web/index.html` (Modify)

*   **Type / Scope:** HTML Web Shell Template
*   **Proposed Changes:** Add Open Graph / Twitter meta tags (`og:title="__OG_TITLE__"`, `og:description="__OG_DESCRIPTION__"`, `twitter:card="summary"`), replaced and HTML-attribute-escaped by `exporter.ts` at build time.

#### 23. `apps/web/src/styles.css` (Modify)

*   **Type / Scope:** CSS Mobile Shell Stylesheet
*   **Proposed Changes:**
    *   Convert `.shell` into a vertical flex split-panel layout: top `.scene-stage` (`aspect-ratio: 2 / 1`, unobstructed scene, `.pixelated { image-rendering: pixelated; }`, zero overlays) + bottom `.play-panel` (`flex: 1; min-height: 0; overflow-y: auto`, solid surface meeting WCAG AA `>= 4.5:1` contrast containing the top controls bar with `.phase-pill` + locale toggle, stats, storylet card, and choice buttons).
    *   Protect `.phase-pill` with `max-width` and `overflow: hidden; text-overflow: ellipsis` so long localized strings never overflow `360x640`.
    *   Remove `.scene-scrim` and full-bleed `.scene-layer` positioning.
    *   Bind `--bg`, `--teal`, and `--accent` CSS variables with safe dark defaults.

#### 24. `apps/web/src/main.ts` (Modify)

*   **Type / Scope:** TypeScript Mobile Shell Entrypoint
*   **Proposed Changes:**
    *   Render `.scene-stage` holding `<img class="scene-svg">` (applying `.pixelated` when `bgAsset?.pixelated` is true) and place the phase pill (`view.uiPhaseLabel`) and locale toggle inside `.play-panel`'s header row.
    *   Apply world palette CSS variables on render (`--bg` from `normalizeCardSurface(view.palette)`, `--teal` from `palette[1]`, `--accent` from `palette[2]`) via `root.style.setProperty(...)`.
    *   Update `prepareResultCard()` to call `renderResultCardPng(payload)` directly (no `.svg` vs. `.webp` branching).
    *   Replace silent card-export/asset-fetch `catch {}` blocks with `console.error("[zerostory]", { assetKind, bgTag, locale, err })`, while keeping `SafeStorage` `catch {}` blocks silent so restricted-WebView fallbacks do not trip `SMOKE_RUNTIME_ERRORS`.

#### 25. `apps/web/src/card-renderer.ts` (Modify)

*   **Type / Scope:** TypeScript Canvas 2D Share Card Exporter
*   **Proposed Changes:**
    *   Change `CARD_WIDTH = 1080`, `CARD_HEIGHT = 1350` (`4:5`) and update signature to `renderResultCardPng(payload: ResultCardPayload): Promise<File>`, loading `payload.bgUrl` uniformly via `fetch()` → `Blob` → `URL.createObjectURL()`.
    *   Export pure testable helpers for color/layout contracts:
        *   `normalizeCardSurface(palette?)`: defaults to `"#0B132B"`, computes WCAG relative luminance of `palette[0]`, and proportionally scales RGB channels down until relative luminance `<= 0.12`.
        *   `selectReadableTextColor(surfaceHex)`: returns `"#F8FAFC"` or `"#0B132B"` guaranteeing WCAG AA `>= 4.5:1` contrast.
        *   `truncateMilestonesToHeight(lines, lineHeight, startY, maxY)`: truncates overflow lines with `…` before the stats footer.
    *   Draw the `2:1` scene into the top band (`1080x540`, cover-cropped) with `ctx.imageSmoothingEnabled = !payload.bgAsset?.pixelated`, separated from the bottom typography band (`1080x810`) by a `3px` accent divider.
    *   Enforce typography band layout invariants: top row renders the ending category badge constrained to `x < 820` (preserving the reserved horizon avatar slot `x >= 830` for Milestone 2), followed by the 2-line `Intl.Segmenter`-wrapped ending title, localized milestones (omitting `endingEpilogue`), and stats + `payload.phaseLabel` footer.
    *   Replace silent `catch {}` blocks with structured `console.error`.

#### 26. `apps/web/tests/smoke.test.ts` (Modify)

*   **Type / Scope:** Unit & Playwright Shell Test
*   **Proposed Changes:**
    *   Update the expected exported card height assertion from `1920` to `1350` and support `.webp` (`image/webp`) in the local test server (using `Bun.file()` MIME inference or explicit `.webp` mapping).
    *   Add headless `bun test` unit assertions against `normalizeCardSurface`, `selectReadableTextColor`, and `truncateMilestonesToHeight` (including long Thai strings).

---

### Phase 4: Harness Smoke Runner & Studio Integration

*Checkpoint after Phase 4:* `bun run typecheck && bun run build:studio && bun run lint && bun test`

#### 27. `packages/harness/src/playwright-smoke.ts` (Modify)

*   **Type / Scope:** Playwright E2E Smoke Runner
*   **Proposed Changes:**
    *   Update `SMOKE_INVALID_CARD_PNG` expected dimensions from `1080x1920` to `1080x1350` (keeping existing `360x640` and `390x844` viewports, pixel luminance `variance > 25`, non-zero `.scene-svg` bounding box, `SMOKE_TEXT_OVERFLOW`, and `SMOKE_RUNTIME_ERRORS`).
    *   Serve `.webp` (`image/webp`) in the local static server (via `Bun.file()` MIME inference or MIME map).

#### 28. `apps/studio/server/routes.ts` (Modify)

*   **Type / Scope:** TypeScript Studio HTTP Server
*   **Proposed Changes:** Serve `.webp` (`image/webp`) in preview asset routes, and pass `worldDir` to both `inspectForgeProgress()` call sites.

#### 29. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Modify)

*   **Type / Scope:** SvelteKit Studio Recipe Form
*   **Proposed Changes:** Add a **Scene Art** control for optional relative `sceneArt.packPath`, normalizing empty or whitespace-only input to `undefined` before `WorldRecipeSchema.safeParse()`.

#### 30. `apps/studio/tests/server.test.ts` (Modify)

*   **Type / Scope:** Studio Server Test
*   **Proposed Changes:** Verify Studio recipe creation/update persists `sceneArt.packPath`, serves `.webp` preview assets with `image/webp`, and passes against the updated `mock-llm.ts`.

### Verification Plan

*   **Compilation/Build:**
    *   `bun run typecheck` (all 6 packages + Studio SvelteKit UI)
    *   `bun run build:web` (enforces `<= 20 KB` gzipped budget on `apps/web/dist-shell/app.js`)
    *   `bun run build:studio`
*   **Static Analysis & Linting:**
    *   `bun run lint` (`bunx biome check .` with zero warnings/errors)
*   **Unit Tests:**
    *   `bun test` across `packages/schema`, `packages/engine`, `packages/forge`, `packages/harness`, `apps/web`, and `apps/studio`.
*   **E2E / Browser Smoke:**
    *   `bun run forge --world worlds/lighthouse-test/recipe.json` (with Playwright enabled): verify non-zero `.scene-svg` bounding box, zero `SMOKE_TEXT_OVERFLOW` at `360x640` and `390x844` in `en` and `th`, `1080x1350` non-blank PNG card export (luminance `variance > 25`), and zero console/network errors.

--------------------------------------------------------------------------------

*Drafted with EGM*
