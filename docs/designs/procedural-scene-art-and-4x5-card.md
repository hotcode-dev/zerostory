# Procedural Scene Art & 4:5 Two-Band Share Card (Milestone 1)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

ZeroStory compiles LLM-authored Quality-Based Narrative (QBN) worlds into static, zero-backend mobile web games (`apps/web`) with a client-side PNG result card exporter (`card-renderer.ts`) and a local SvelteKit authoring dashboard (`apps/studio`). Today, Forge Stage 3 asks a text LLM to emit raw `1080x1920` SVG `<path>` markup for each scene tag (`bgTag`), and both the in-game mobile shell (`apps/web/src/styles.css`) and the result card cover the artwork with a heavy dark scrim.

This design document covers **Milestone 1** of a three-part visual and persona overhaul. Sibling design documents cover Milestone 2 ([reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md)) and Milestone 3 ([faker-identity-pools.md](./faker-identity-pools.md)). Milestone 1 replaces raw LLM vector drawing with a build-time, pluggable `2:1` (`1280x640` vector / `640x320` pixel-grid) scene art pipeline supporting built-in `"vector"` and `"pixel"` procedural renderers plus a portable `pack.json` contract. It also restructures the `9:16` mobile shell into a split-panel layout with unobstructed scene art, redesigns the shareable result card to a two-band `4:5` (`1080x1350`) layout, and adds a build-time `1200x630` `og:image` export.

## The Problem

ZeroStory's current visual pipeline has five concrete defects:

1. **Low-Detail Raw LLM Vector Art & Token Overhead:** Asking a text LLM (especially local models like `qwen4-35B-A3B`) to output raw `<svg>` geometry in a single shot produces low-detail geometric shapes with inconsistent composition, consumes 2,000–4,000 output tokens per scene, and triggers XML sanitization retries (`packages/forge/src/svg-sanitizer.ts`) with no visual quality check beyond `drawableCount > 0`.
2. **Art Obscured by Heavy Scrims:** Both the active gameplay view (`.scene-scrim` at 72%–98% opacity in `apps/web/src/styles.css`) and the `1080x1920` result card (45%–98% dark gradient scrim in `apps/web/src/card-renderer.ts`) obscure most of the background art to keep white text legible.
3. **Feed Cropping & Missing Link Preview:** A `9:16` (`1080x1920`) result card exceeds standard `4:5` portrait feed aspect ratios on social feeds, causing preview crops of the top or bottom until tapped. Exported worlds also lack a dedicated `1.91:1` (`1200x630`) `og:image` preview.
4. **Hardcoded Card & HUD Chrome:** `apps/web/src/main.ts` and `apps/web/src/card-renderer.ts` hardcode English/Thai `"DAY X/Y"` phase labels, `"KEY MILESTONES"`, and fixed dark-navy colors instead of using the world's `svgPalette` and localized UI strings, and lack vertical collision checks between wrapped Thai/English prose and the stats footer.
5. **No Path for Alternative or Community Art Packs:** Stage 3 is hardcoded to raw LLM SVG strings, preventing authors from plugging in local `.webp` scene art or future community-shared art packs.

## Goals

*   **Eliminate Raw LLM `<path>` Generation in Stage 3:** Stage 3 outputs a closed-vocabulary `SceneSpec` JSON object (`biome`, `timeOfDay`, `weather`, `lighting`, `motif`, `accentHex`) compiled deterministically at build time into `2:1` (`1280x640` vector or `640x320` pixel-grid, with primary focal motifs inside the center `4:3` safe zone) `assets/<bgTag>.svg` files, reducing Stage 3 output from ~2–4k tokens to ~150 tokens per scene.
*   **Pluggable `SceneArtProvider` & Portable `pack.json` Contract:** Define a versioned `pack.json` asset pack manifest (`schemaVersion`, `id`, `kind: "scene" | "avatar"`, `format: "svg" | "webp"`, `width`, `height`, `pixelated?`, `license`, `entries`) and a build-time `SceneArtProvider` interface. Ship built-in local `"vector"` and `"pixel"` procedural renderers selectable per `WorldRecipe`, while allowing local `2:1` `.svg` or `.webp` scene packs without changing `apps/web`.
*   **Unobstructed Split-Panel Mobile Shell (`9:16`):** Restructure `apps/web` so the `2:1` scene renders at the top of the viewport (`180px` tall on a `360x640` compact phone) with no dark scrim, while the HUD, storylet prose, and choice buttons occupy a solid, high-contrast bottom panel without overflow.
*   **Two-Band `4:5` (`1080x1350`) Shareable Card & Build-Time `1200x630` `og:image`:** Redesign `card-renderer.ts` into a two-band layout (top 40% `2:1` scene scaled to `1080x540`; bottom 60% `1080x810` solid palette-themed typography band with WCAG AA `>= 4.5:1` contrast, localized phase labels, vertical overflow truncation, zero Safari/WebKit Canvas taint, and a right-side visual margin on the top typography row for Milestone 2's future avatar badge). Omit `endingEpilogue` from the `4:5` share card (it remains in the in-game ending panel) to keep the card scannable and prevent vertical overflow. Bake a text-free `dist/og-image.png` (`1200x630`) from the hero `2:1` scene at export time.
*   **Preserve `<= 20 KB` Gzipped Shell Budget:** Keep `apps/web/dist-shell/app.js` `<= 20 KB` gzipped (`0 KB` runtime scene generator). Backward compatibility with previously generated `1080x1920` worlds is dropped (`SCHEMA_VERSION = 2`); worlds must be re-forged.
*   **Stage 3 & Client Observability:** Emit existing `inner_gate` pipeline events (structured retry notifications consumed by CLI and Studio's Run view) during Stage 3 `SceneSpec` retries, and replace silent client `catch {}` blocks in `card-renderer.ts` and `main.ts` with structured `console.error` diagnostics.

## Non-Goals

*   **Milestone 2 — Opt-In CC0 Reactive Avatars:** Designed in [reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md). Milestone 1 adds no avatar fields or conditional rendering code to `ResultCardPayload` or `card-renderer.ts`, reserving only visual layout margin.
*   **Milestone 3 — Opt-In Build-Time Faker Identity Pools:** Designed in [faker-identity-pools.md](./faker-identity-pools.md). Milestone 1 adds no identity fields or conditional code to `ResultCardPayload` or `card-renderer.ts`.
*   **Animated Spritesheet Scenes (`format: "spritesheet"`, `frames`, `fps`):** Deferred until a built-in spritesheet producer or shipping pack exists; Milestone 1 supports `format: "svg" | "webp"` only.
*   **Runtime CSS Ambient Weather Overlays (`rain`, `fog`, `flicker`):** Deferred out of Milestone 1; `SceneSpec.weather` is baked into the build-time SVG only and is not plumbed into `manifest.json` or `apps/web`.
*   **Hosted Community Art Platform:** User accounts, uploads, moderation, and CDN hosting are out of scope; Milestone 1 only defines the local/Git-portable `pack.json` format.
*   **Paid Art API Integration in v1:** Built-in PixelLab or paid image-generation clients are out of scope for Milestone 1.
*   **Open-Ended JSON-to-SVG Drawing DSL or Runtime Procedural Scene Rendering:** The LLM never emits vector coordinates/paths, and all procedural scenes compile at Forge build time.

## Open Questions

None. (Ambient CSS weather overlays are explicitly deferred to Future Improvements.)

## Critical User Journeys (CUJs)

### CUJ 1: Author Forges a World with Built-In Procedural Scene Art

*   **Given**: A world author has a `WorldRecipe` (e.g., `worlds/lighthouse-test/recipe.json`) and a local text-only LLM endpoint with no image-generation API configured.
*   **When**: The author runs `bun run forge --world worlds/lighthouse-test/recipe.json` (or triggers a build in Studio).
*   **Then**:
    *   Stage 3 requests structured `SceneSpec` JSON per `bgTag` (emitting `inner_gate` events on validation retries) and compiles each spec into a sanitized, self-contained `2:1` (`1280x640` vector or `640x320` pixel-grid) `assets/<bgTag>.svg` with explicit `width`/`height` and zero external URLs.
    *   Export writes a text-free `1200x630` `dist/og-image.png` derived from the hero scene (~4.8% horizontal trim) and injects Open Graph / Twitter meta tags into `dist/index.html`.
    *   Playwright smoke tests pass with `app.js <= 20 KB` gzipped, zero runtime errors, and verified `1080x1350` card output.

### CUJ 2: Player Plays on a Compact Mobile Screen (`9:16`)

*   **Given**: A player opens an exported ZeroStory world on a mobile browser (`360x640` or `390x844` viewport) in English or Thai, optionally with a stale `SCHEMA_VERSION = 1` save in `localStorage`.
*   **When**: The player loads the page, reads storylets, switches locale (`EN` ↔ `TH`), and taps choice buttons across phases.
*   **Then**:
    *   Any stale `SCHEMA_VERSION = 1` `localStorage` save resets to a fresh run without crashing.
    *   The `2:1` scene renders unobstructed at the top of the viewport (`180px` tall on `360x640`) with no dark scrim hiding the illustration.
    *   The bottom panel displays the localized phase label (not hardcoded `"DAY"`), stats, wrapped storylet prose, and choice buttons with WCAG AA contrast and zero horizontal or button text overflow.

### CUJ 3: Player Exports & Shares a `4:5` Result Card

*   **Given**: A player reaches any ending in the web shell (on Chromium, iOS Safari, or an in-app social WebView).
*   **When**: The player taps the Share / Save Result Card button.
*   **Then**:
    *   `card-renderer.ts` rasterizes the `2:1` ending scene into the top `1080x540` band and renders the world's palette-themed bottom band (`1080x810`: ending title, category badge, localized phase/turn metadata, milestones, and stats) into a `1080x1350` (`4:5`) PNG with zero Canvas taint errors, non-blank pixel luminance (`variance > 25`), and zero text overlap with the footer.
    *   `dist/index.html` exposes the `1200x630` `og:image` meta tag for link previews.

### CUJ 4: Author Overrides Scenes with a Local `pack.json` Art Pack

*   **Given**: An author has a local folder inside the world directory or `<repo>/packs/` containing a `pack.json` manifest (`kind: "scene"`, `format: "svg" | "webp"`, `license`, and `bgTag`-mapped `2:1` assets).
*   **When**: The author references the relative `packPath` in `WorldRecipe` (or Studio) and runs Forge export.
*   **Then**:
    *   Forge validates `pack.json`, rejects any path traversal (`..` or paths escaping the allowed pack root) or invalid `.webp` binary with an explicit error, copies only the referenced scene assets into `dist/assets/` without re-running Stage 1 (WorldBible) or Stage 2 (storylet) LLM checkpoints, and renders them in `apps/web` and `card-renderer.ts`.

## Technical Plan (Architecture)

*Context note:* Forge compiles a `WorldRecipe` across sequential stages: Stage 1 generates the `WorldBible` (including `bgTags`, each with a `bgBrief` describing the scene), Stage 2 expands individual storylets, Stage 3 generates scene art per `bgTag`, Stage 4 fills reachability gaps, and Stage 5 translates locale strings (using `thExemplars` for Thai voice).

### High-Level Data Flow

```text
WorldRecipe (sceneArt: { renderer: "vector" | "pixel", packPath? }, publicUrl?)
   │
   ▼  Forge Stage 3 (Build Time — 0 KB runtime scene code in apps/web)
┌──────────────────────────────────────────────────────────────────────┐
│  packPath set? ──YES──► LocalPackSceneProvider                       │
│       │                 (bypasses LLM cache; confines packPath;      │
│      NO                  validates pack.json, license, 2:1 dims,     │
│       ▼                  SVG sanitization or WebP magic bytes/size)  │
│  LLM completeStructured() ──► SceneSpec JSON (~150 tokens/bgTag)     │
│       │ (retry emits inner_gate; 3-fail falls back to default spec)  │
│       ▼                                                              │
│  ProceduralVectorSceneProvider (1280x640 SVG)                        │
│  OR ProceduralPixelSceneProvider (640x320 pattern-dithered SVG)      │
│       │ (all SVGs pass sanitizeSvg())                                │
└──────────────────────────────────────────────────────────────────────┘
   │
   ├──► dist/assets/<bgTag>.(svg|webp) + manifest.json (AssetManifestEntry)
   ├──► dist/og-image.png (1200x630 text-free PNG via @resvg/resvg-js)
   ├──► dist/index.html (OG + Twitter meta tags injected at export time)
   └──► apps/web (9:16 split-panel shell + 4:5 1080x1350 Canvas card-renderer.ts)
```

### 1. Schema Contracts (`packages/schema`)

Bump `SCHEMA_VERSION = 2` (breaking change — previously exported `1080x1920` worlds are not supported and must be re-forged, automatically resetting stale `localStorage` saves).

*   **`SceneSpecSchema` (`packages/schema/src/scene.ts`):** Closed-vocabulary Zod schema for Stage 3 structured output (`biome`, `timeOfDay`, `weather`, `lighting`, `motif`, optional `accentHex` matching `#RRGGBB`). Exact enum members are enumerated in the Detailed Implementation Plan.
*   **`AssetPackManifestSchema` (`pack.json`, `packages/schema/src/scene.ts`):** Portable local/Git manifest (`schemaVersion: 1`, `id`, `kind: "scene" | "avatar"`, `format: "svg" | "webp"`, `width`, `height`, `pixelated?: boolean`, `license`, `entries: Record<string, { path: string }>`).
*   **`WorldRecipeSchema`, `AssetManifestEntrySchema`, `GlobalChunkSchema` (`packages/schema/src/world.ts`):**
    *   `WorldRecipeSchema` adds optional `sceneArt?: { renderer: "vector" | "pixel", packPath?: string }` and optional `publicUrl?: string` (for absolute `https://` `og:image` tags). `computeStage1Hash()` excludes `sceneArt` and `publicUrl` so art or deployment edits never invalidate Stage 1/2 LLM caches.
    *   `AssetManifestEntrySchema` extends `{ path, width, height }` with optional `format?: "svg" | "webp"` and `pixelated?: boolean`.
    *   `GlobalChunkSchema` adds optional `palette?: string[]` copied from `recipe.svgPalette`. Positional convention: `palette[0]` = primary dark surface (darkened if luminance is too high), `palette[1]` = secondary/teal highlight, `palette[2]` = primary accent; missing slots fall back to the shell's default CSS tokens.

### 2. Build-Time `SceneArtProvider` & Stage 3 Pipeline (`packages/forge`)

*   **`SceneArtProvider` Interface (`packages/forge/src/scene-art/provider.ts`):** Pluggable build-time contract returning `{ buffer: Buffer | string; format: "svg" | "webp"; width: number; height: number; pixelated?: boolean }`.
*   **Built-In Offline Procedural Providers:**
    *   **`ProceduralVectorSceneProvider` (`1280x640` SVG):** Seeded from `bgBrief.id + recipe.slug`, composes layered sky gradients, celestial body, 3-depth biome horizon silhouettes, atmospheric haze, weather lines, and the closed-vocabulary CC0 focal motif inside the center `4:3` safe zone.
    *   **`ProceduralPixelSceneProvider` (`640x320` SVG):** Uses the same `SceneSpec` and seed, composing 2–3 SVG `<pattern>` 4×4 Bayer dither tiles applied to sky/water `<rect>` bands plus stepped per-color `<path>` silhouettes and pixel motifs (`shape-rendering="crispEdges"`, `pixelated: true`). Using `<pattern>` tiles keeps element counts to ~25–45 (well below `MAX_ELEMENTS = 300` and `<= 20 KB` uncompressed) with zero native image-encoder dependency.
    *   Both procedural providers route output through `sanitizeSvg()` (`packages/forge/src/svg-sanitizer.ts`, updated to allow `pattern`, `patternUnits`, `patternTransform`, `shape-rendering`, and `preserveAspectRatio`).
*   **`LocalPackSceneProvider` (`packages/forge/src/scene-art/local-pack.ts`):**
    *   Confines relative `packPath` strictly inside `worldDir` or `<repo>/packs/` (rejecting absolute paths and `..`), validates `pack.json`, resolves `entries[bgTag] ?? entries["default"]` (failing fast at build time if unmapped), verifies `2:1` aspect ratio, sanitizes `.svg` entries via `sanitizeSvg()`, and validates `.webp` entries via `RIFF....WEBP` magic bytes and a `<= 512 KB` byte cap.
    *   Bypasses `CheckpointStore` (avoiding JSON serialization of binary `Buffer`s) and hashes referenced pack file bytes directly into `worldHash`.
*   **Stage 3 Caching, Retries & `og:image` (`pipeline.ts`, `exporter.ts`, `og-image.ts`):**
    *   Procedural providers call `llm.completeStructured()` with `SceneSpecSchema`, caching `{ spec, svg }` (UTF-8 only) keyed by `SCENE_RENDERER_VERSION` + `recipe.sceneArt.renderer`. Retries emit `{ type: "inner_gate", itemId: bgBrief.id, attempt, passed: false, reason }` (matching `PipelineEventSchema`). If all 3 attempts fail, Stage 3 falls back to a deterministic default `SceneSpec` and logs a warning rather than aborting the build.
    *   `exporter.ts` bakes a text-free `1200x630` `dist/og-image.png` from the hero `2:1` SVG scene via `@resvg/resvg-js` (using a pure-SVG palette fallback frame when the hero asset is `.webp`), and injects `og:title`, `og:description`, `og:image` (absolute `${publicUrl}/og-image.png` when `recipe.publicUrl` is set, else `./og-image.png`), and `twitter:card` into `dist/index.html`.

### 3. Split-Panel Mobile Shell & Engine Updates (`packages/engine`, `apps/web`)

*   **Engine & Localized Chrome (`packages/engine`):**
    *   `ChunkLoader` exposes `getAssetEntry(bgTag)` and branches `prefetchForChunk()` on `asset.format` so `.webp` assets are never fetched as UTF-8 SVG text.
    *   `GameSession` exposes `bgAsset`, `bgUrl`, `palette`, and localized `uiPhaseLabel` / `milestonesHeading` (assembled from plain word prefixes `ui.phase_label` and `ui.turn_label` seeded in Stage 1 before Stage 5 translation).
*   **Split-Panel `9:16` Layout (`apps/web/src/styles.css`, `apps/web/src/main.ts`):**
    *   `.shell` uses a vertical flex layout: top `.scene-stage` (`aspect-ratio: 2 / 1`, holding `<img class="scene-svg">` with `.pixelated` when `bgAsset.pixelated` is true, and floating corner controls for phase pill top-left and locale toggle top-right — zero dark scrim) + bottom `.play-panel` (`flex: 1; min-height: 0; overflow-y: auto` with solid high-contrast surface for stats, prose, and choice buttons).
    *   `prepareResultCard()` branches on `bgAsset.format` to pass `{ kind: "svg", svgText }` or `{ kind: "url", url }` into `renderResultCardPng()`. Silent `catch {}` blocks are replaced with structured `console.error("[zerostory]", ...)` logging.

### 4. Two-Band `4:5` (`1080x1350`) Shareable Card (`apps/web/src/card-renderer.ts`)

*   **Two-Band Geometry (Zero Scrim Over Art):**
    *   **Top Scene Band (40%, `1080x540`):** Draws the `2:1` scene (`imageSmoothingEnabled = !pixelated`) via a dedicated `drawImage()` pass with zero external URLs so Safari/WebKit never taints the canvas.
    *   **Bottom Typography Band (60%, `1080x810`):** Solid background derived from `palette[0]` with computed WCAG AA (`>= 4.5:1`) foreground text color (`#F8FAFC` or `#0B132B`). Reserving a right-side visual margin on the top row keeps space open for Milestone 2's future horizon avatar without adding dead fields or code in Milestone 1. Milestones truncate with `…` at a strict vertical ceiling before the stats footer. `endingEpilogue` is intentionally omitted from the share card.

### 5. Harness & Studio Updates (`packages/harness`, `apps/studio`)

*   **Playwright Smoke (`packages/harness/src/playwright-smoke.ts`):** Updates expected card dimensions from `1080x1920` to `1080x1350` at the existing `360x640` and `390x844` viewports (preserving pixel luminance `variance > 25`, non-zero `.scene-svg` bounding box, `SMOKE_TEXT_OVERFLOW`, and `SMOKE_RUNTIME_ERRORS`), adds `.webp` MIME support, and checks `dist/og-image.png` (`SMOKE_MISSING_OG_IMAGE`).
*   **Studio (`apps/studio`, `packages/forge/src/chat-assistant.ts`):** Exposes `sceneArt.renderer`, `sceneArt.packPath`, and `publicUrl` in the Recipe editor, `defaultRecipeForSlug()`, `describeRecipeDiff()`, and `buildStudioChatSystemPrompt()`.

## Alternatives Considered

### Alternative A: Improve Raw LLM SVG Prompts & Raise Byte/Element Limits

*   **Pros**: Minimal changes to Stage 3 pipeline, `svg-sanitizer.ts`, or `WorldManifest` schemas.
*   **Cons**: Single-shot text LLMs still emit low-detail geometric shapes with inconsistent composition regardless of prompt length, while higher limits increase Stage 3 token spend (2,000–4,000+ output tokens per scene) and XML sanitization retries.
*   **Reason for Rejection**: Raw LLM vector generation does not solve composition reliability or Stage 3 token cost.

### Alternative B: Run the Procedural Scene Renderer at Browser Runtime in `apps/web`

*   **Pros**: Smaller static asset payloads per `bgTag` (shipping JSON specs instead of compiled SVGs).
*   **Cons**: Adds procedural rendering code to `apps/web/dist-shell/app.js` (threatening the `<= 20 KB` gzipped budget), risks DOM-vs-Canvas visual drift between gameplay and `card-renderer.ts`, and prevents Studio and `og:image` from consuming static compiled SVGs.
*   **Reason for Rejection**: Scenes are static per `bgTag`; compiling `SceneSpec -> SVG` at Forge build time adds `0 KB` to `apps/web` and ensures gameplay, Studio, `card-renderer.ts`, and `og:image` all consume the same compiled SVG source asset.

### Alternative C: Keep `9:16` (`1080x1920`) or Use `3:4` (`1080x1440`) for the Shareable Result Card

*   **Pros**: `9:16` fills Stories edge-to-edge; `3:4` adds `90px` of vertical room over `4:5`.
*   **Cons**: `9:16` exceeds `4:5` portrait feed aspect limits, causing top/bottom preview cropping on social feeds; `3:4` can still receive ~45px top/bottom trims on `4:5`-locked preview widgets.
*   **Reason for Rejection**: `4:5` (`1080x1350`) fits standard portrait feed limits without vertical cropping and displays letterboxed without clipping in `9:16` Stories.

### Alternative D: Use `1:1` (`320x320`) Full-Width Scenes Instead of `2:1` (`640x320` / `1280x640`)

*   **Pros**: Matches square `320x320` generation tiles without tiling or outpainting.
*   **Cons**: On a `360x640` mobile screen, a full-width `1:1` scene consumes `360px` (56% of viewport height), starving the HUD, prose, and choice buttons; on a `4:5` card it leaves only `270px` for typography; and on a `1200x630` `og:image` it loses 48% of its height to center cropping.
*   **Reason for Rejection**: `2:1` (`640x320` pixel = two `320x320` tiles side-by-side; `1280x640` vector) fits the mobile top header (`180px` on `360x640`), the top 40% of the `4:5` card (`1080x540`), and `1200x630` `og:image` (~4.8% edge trim) in one continuous canvas.

### Alternative E: Require a Paid Pixel-Art / Image-Generation API (e.g., PixelLab) in Stage 3

*   **Pros**: Produces bespoke pixel-art sprites and arbitrary scene props without fixed motif templates.
*   **Cons**: Requires paid API keys, per-world generation credits, and async job polling, breaking ZeroStory's offline local-first workflow.
*   **Reason for Rejection**: Milestone 1 ships built-in offline `"vector"` and `"pixel"` procedural renderers by default and uses a pluggable `SceneArtProvider` + `pack.json` contract so external `.webp` packs can plug in without requiring paid APIs.

### Alternative F: Build a Hosted Community Art-Sharing Platform in Milestone 1

*   **Pros**: Enables browsing and installing community SVG/pixel packs directly inside Studio.
*   **Cons**: Requires backend infrastructure, user accounts, moderation, copyright handling, and CDN hosting — stalling the core visual overhaul.
*   **Reason for Rejection**: Defining the portable `pack.json` manifest (with explicit `license` metadata) lets local/Git-hosted packs work now and enables a community index later without changing the engine.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   `LocalPackSceneProvider` confines `packPath` to relative paths inside `worldDir` or `<repo>/packs/` (rejecting absolute paths and `..`), and verifies every resolved entry path satisfies `resolvedTarget.startsWith(resolvedPackRoot + sep)` to prevent sibling-prefix path-traversal bypasses.
    *   All `.svg` assets (both procedural and local-pack) pass `sanitizeSvg()` with zero `<script>`, `<foreignObject>`, inline `style`, event handlers, or external URLs, and explicit `width`/`height` attributes to prevent XSS and Safari/WebKit Canvas taint (`SecurityError` on `canvas.toBlob`).
    *   Local `.webp` assets are validated by extension, `RIFF....WEBP` magic bytes, and a `<= 512 KB` byte cap; `pack.json` requires an explicit `license` field.
*   **Performance & Bundle Budget:**
    *   `apps/web/dist-shell/app.js` stays `<= 20 KB` gzipped (enforced by `apps/web/build.ts`).
    *   Stage 3 LLM output drops from ~2,000–4,000 tokens per scene to ~150 tokens (`SceneSpec` JSON).
    *   `ProceduralPixelSceneProvider` uses SVG `<pattern>` 4×4 Bayer tiles + stepped `<path>` silhouettes (`~25–45` elements total) to stay well within `MAX_ELEMENTS = 300` and `<= 20 KB` uncompressed (`<= 4 KB` gzipped) with zero native image-encoder dependency.
    *   `dist/og-image.png` (`1200x630`) is rasterized once at build time via `@resvg/resvg-js` so `--skip-playwright` runs still emit a valid PNG.
*   **Rollout & Rollback:**
    *   Breaking schema bump (`SCHEMA_VERSION = 2`); stale `SCHEMA_VERSION = 1` `localStorage` saves auto-reset on load, and worlds are re-forged.
    *   `computeStage1Hash()` excludes `sceneArt` and `publicUrl`, while `computeStage3Hash()` includes `SCENE_RENDERER_VERSION` + `sceneArt`, allowing authors to switch between `"vector"`, `"pixel"`, and local packs without invalidating Stage 1/2 LLM caches.

## Risks & Mitigations

*   **Stage 3 LLM Structured Output Failure (3 Retries Exhausted):** If a local model fails `SceneSpecSchema` validation on all 3 attempts, Stage 3 emits the final `inner_gate` failure event, logs a warning, and falls back to a deterministic default `SceneSpec` (`{ biome: "coast", timeOfDay: "dusk", weather: "clear", lighting: "warm", motif: "none" }`) so builds never crash on a single malformed scene tag.
*   **Missing `bgTag` in Local `pack.json`:** `LocalPackSceneProvider` looks up exact `entries[bgTag]`, falling back to `entries["default"]` if declared; if neither exists, Forge fails fast with an explicit error listing the missing `bgTag`s.
*   **Relative `og:image` URLs on Static Hosts:** Social scrapers (X, Facebook, LINE) require absolute `https://` URLs for `og:image`. When `recipe.publicUrl` is configured, `exporter.ts` emits `${publicUrl}/og-image.png`; when omitted (local preview), it falls back to `./og-image.png` and logs a build notice reminding deployers to set `publicUrl` before publishing.
*   **Headless Font Availability for `og:image`:** Omitting `<text>` elements from `dist/og-image.png` eliminates Thai/Unicode font-loading failures in headless CI environments (social platforms render `og:title` natively beneath the image).

--------------------------------------------------------------------------------

## Future Improvements

*   **Milestone 2 ([reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md)):** Opt-in CC0 mood- and aging-reactive character avatars and local pixel-art portrait packs composited into the reserved horizon-right margin of the `4:5` share card and mobile HUD.
*   **Milestone 3 ([faker-identity-pools.md](./faker-identity-pools.md)):** Opt-in build-time `@faker-js/faker` compiled compact identity pools for per-playthrough random nationality, English/Latin names, localized cities/jobs, and body-only prose interpolation.
*   **Spritesheet & Ambient Weather Motion:** Add `format: "spritesheet"` (`frames`, `fps`, frame-0 card cropping) and optional CSS ambient weather overlays (`rain`, `fog`, `flicker`) once a spritesheet producer ships.
*   **Community Asset Pack Hub:** Static Git-indexed registry for discovering and installing `pack.json` SVG/pixel-art packs directly in Studio.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

The implementation is sequenced into **4 incremental, buildable phases** so the `SCHEMA_VERSION = 2` bump and downstream fixture updates stay green at every checkpoint.

### Phase 1: Schema, Engine & Shared Test Fixtures

*Checkpoint after Phase 1:* `bunx tsc --noEmit -p packages/schema/tsconfig.json && bunx tsc --noEmit -p packages/engine/tsconfig.json && bun test packages/schema packages/engine`

#### 1. `packages/schema/src/scene.ts` (Create)

*   **Type / Scope**: TypeScript / Zod v4 Schema Module
*   **Proposed Changes**: Define and export closed-vocabulary schemas:
    *   `SceneBiomeSchema`: `z.enum(["coast", "ocean", "jungle", "forest", "mountain", "desert", "city", "village", "interior", "ruins", "lighthouse", "storm_sea"])`
    *   `SceneTimeOfDaySchema`: `z.enum(["dawn", "day", "dusk", "night", "eclipse"])`
    *   `SceneWeatherSchema`: `z.enum(["clear", "cloudy", "rain", "storm", "fog", "snow", "ash"])`
    *   `SceneLightingSchema`: `z.enum(["warm", "cool", "moonlit", "harsh", "eerie"])`
    *   `SceneMotifSchema` (exact 16-member closed list): `z.enum(["lighthouse", "wrecked_boat", "campfire", "cabin", "shrine", "tower", "pine_grove", "palm_grove", "waves", "dock", "cliff_arch", "lantern", "ruin_pillar", "skyline", "moon_gate", "none"])`
    *   `SceneSpecSchema`: `z.object({ biome: SceneBiomeSchema, timeOfDay: SceneTimeOfDaySchema, weather: SceneWeatherSchema, lighting: SceneLightingSchema, motif: SceneMotifSchema, accentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() })`
    *   `SceneArtConfigSchema`: `z.object({ renderer: z.enum(["vector", "pixel"]).default("vector"), packPath: z.string().min(1).optional() })`
    *   `AssetPackManifestSchema`: `z.object({ schemaVersion: z.literal(1), id: z.string().min(1), kind: z.enum(["scene", "avatar"]), format: z.enum(["svg", "webp"]), width: z.number().int().positive(), height: z.number().int().positive(), pixelated: z.boolean().optional(), license: z.enum(["CC0-1.0", "MIT", "Apache-2.0", "CC-BY-4.0", "custom"]), entries: z.record(z.string().min(1), z.object({ path: z.string().min(1) })) })`

#### 2. `packages/schema/src/world.ts` (Modify)

*   **Type / Scope**: TypeScript / Zod v4 Schema Module
*   **Proposed Changes**:
    *   Bump `SCHEMA_VERSION = 2`.
    *   Extend `AssetManifestEntrySchema` with optional `format: z.enum(["svg", "webp"]).optional()` and `pixelated: z.boolean().optional()`.
    *   Extend `GlobalChunkSchema` with optional `palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).optional()`.
    *   Extend `WorldRecipeSchema` with optional `sceneArt: SceneArtConfigSchema.optional()` and `publicUrl: z.string().url().optional()`.

#### 3. `packages/schema/src/index.ts` (Modify)

*   **Type / Scope**: TypeScript Barrel Export
*   **Proposed Changes**: Re-export all types and schemas from `./scene.ts`.

#### 4. `packages/schema/tests/schema.test.ts` (Modify)

*   **Type / Scope**: Unit Test
*   **Proposed Changes**: Add validation tests for `SceneSpecSchema` (valid specs, rejected out-of-enum biomes/motifs/hex), `AssetPackManifestSchema` (valid packs, invalid license or dimensions), and updated `SCHEMA_VERSION = 2` `WorldRecipe` / `WorldManifest` / `GlobalChunk` fixtures.

#### 5. `packages/engine/src/chunk-loader.ts` (Modify)

*   **Type / Scope**: TypeScript Engine Runtime Module
*   **Proposed Changes**:
    *   Expose `getAssetEntry(bgTag): AssetManifestEntry | undefined`.
    *   Branch `prefetchForChunk()` and `prefetchSvg()` on `entry.format`: skip `getAssetSvg()` for `format === "webp"` (which loads via `getAssetUrl(bgTag)` in `<img>`), and log structured `console.error("[zerostory]", { assetKind, bgTag, err })` on fetch failures.

#### 6. `packages/engine/src/session.ts` (Modify)

*   **Type / Scope**: TypeScript Engine Session Module
*   **Proposed Changes**:
    *   Add optional `bgAsset?: AssetManifestEntry` to `StoryletView` and `EndingView`.
    *   Extend `ResultCardPayload` with `bgUrl: string`, optional `bgAsset?: AssetManifestEntry`, optional `palette?: string[]`, `phaseLabel: string`, and `milestonesHeading: string`.
    *   Assemble `uiPhaseLabel` on `SessionView` and `phaseLabel` on `ResultCardPayload` from plain word prefixes `ui.phase_label` (default `"Day"` / `"วันที่"`) and `ui.turn_label` (default `"Turn"` / `"ตา"`) in `locales/<lang>/global.json` as `${phaseWord} ${state.phase}/${globalChunk.maxPhase} • ${turnWord} ${state.turn}`, plus `milestonesHeading` from `ui.key_milestones` (default `"KEY MILESTONES"` / `"เหตุการณ์สำคัญ"`). Expose `palette` on `SessionView`.

#### 7. `packages/engine/tests/fixtures/mini-island/{manifest.json,chunks/global.json,assets/beach_day.svg,assets/jungle_night.svg}` (Modify)

*   **Type / Scope**: Shared Engine / Web / Harness Test Fixtures
*   **Proposed Changes**: Update `schemaVersion` to `2`, update `manifest.json` asset entries to `width: 1280, height: 640, format: "svg"`, add `palette` to `chunks/global.json`, and update fixture SVGs to `1280x640` `viewBox="0 0 1280 640"`.

#### 8. `packages/engine/tests/engine.test.ts` (Modify)

*   **Type / Scope**: Unit Test
*   **Proposed Changes**: Verify `SessionView` and `ResultCardPayload` populate `bgAsset`, `bgUrl`, `palette`, and localized `uiPhaseLabel` / `milestonesHeading` (including EN/TH fallbacks) and that `ChunkLoader` skips `getAssetSvg()` for `.webp` assets.

---

### Phase 2: Forge Scene Art Providers, Mock LLM, Exporter & OG Image

*Checkpoint after Phase 2:* `bunx tsc --noEmit -p packages/forge/tsconfig.json && bun test packages/forge`

#### 9. `packages/forge/package.json` (Modify)

*   **Type / Scope**: Package Configuration
*   **Proposed Changes**: Add `@resvg/resvg-js` dependency for offline build-time rasterization of `dist/og-image.png` (`1200x630`). Retain `fast-xml-parser` for `sanitizeSvg()` across both procedural and local-pack `.svg` assets.

#### 10. `packages/forge/src/svg-sanitizer.ts` (Modify)

*   **Type / Scope**: TypeScript XML/SVG Sanitizer
*   **Proposed Changes**:
    *   Add `"pattern"` to `ALLOWED_TAGS` and `"patternUnits"`, `"patternTransform"`, `"shape-rendering"`, `"preserveAspectRatio"` to `ALLOWED_ATTRS`.
    *   Add optional `targetDimensions?: { width: number; height: number }` parameter to `sanitizeSvg()`. When omitted, preserve numeric `width`/`height` or `viewBox` dimensions from the root `<svg>` and return `{ ok: false, reason: "Missing numeric width/height or viewBox" }` if neither is valid.

#### 11. `packages/forge/src/scene-art/provider.ts` (Create)

*   **Type / Scope**: TypeScript Forge Interface & Factory
*   **Proposed Changes**: Define `SCENE_RENDERER_VERSION = "v1"`, `CompiledSceneAsset` (`{ buffer: Buffer | string; format: "svg" | "webp"; width: number; height: number; pixelated?: boolean }`), `SceneArtProvider`, and `createSceneArtProvider(recipe, worldDir)` selecting `LocalPackSceneProvider` when `recipe.sceneArt?.packPath` is set, else `ProceduralPixelSceneProvider` or `ProceduralVectorSceneProvider`.

#### 12. `packages/forge/src/scene-art/motifs.ts` (Create)

*   **Type / Scope**: TypeScript CC0 Vector & Pixel Motif Registry
*   **Proposed Changes**: Define all 16 exact `SceneMotifSchema` silhouettes in both vector `<path>` form (`1280x640`, anchored inside the center `4:3` safe zone `x: 213..1067`) and stepped pixel `<path>` form (`640x320`, 4px grid aligned inside `x: 106..534`).

#### 13. `packages/forge/src/scene-art/procedural-vector.ts` (Create)

*   **Type / Scope**: TypeScript Build-Time Procedural Vector Renderer
*   **Proposed Changes**: Implement `ProceduralVectorSceneProvider` converting `SceneSpec` + `svgPalette` + deterministic seed (`bgBrief.id + recipe.slug`) into a self-contained `1280x640` (`2:1`) SVG (layered `<linearGradient>` sky, sun/moon/stars, 3-depth biome horizon silhouettes, haze, weather lines, center-safe focal motif, explicit `width="1280" height="640" viewBox="0 0 1280 640"`), validated through `sanitizeSvg()`.

#### 14. `packages/forge/src/scene-art/procedural-pixel.ts` (Create)

*   **Type / Scope**: TypeScript Build-Time Procedural Pixel-Art Renderer
*   **Proposed Changes**: Implement `ProceduralPixelSceneProvider` converting `SceneSpec` + `svgPalette` + deterministic seed into a `640x320` (`2:1`) SVG (`<= 20 KB` uncompressed, ~25–45 elements total) using 2–3 SVG `<pattern>` 4×4 Bayer dither tiles applied to sky/water `<rect>` bands, stepped per-color `<path>` horizon silhouettes, pixel stars/weather, and pixel motifs with `shape-rendering="crispEdges"`, `width="640" height="320" viewBox="0 0 640 320"`, and `pixelated: true`, validated through `sanitizeSvg()`.

#### 15. `packages/forge/src/scene-art/local-pack.ts` (Create)

*   **Type / Scope**: TypeScript Local `pack.json` Loader & Validator
*   **Proposed Changes**: Implement `LocalPackSceneProvider(packPath, worldDir)`:
    *   Reject absolute `packPath` or `..` segments; confine resolved `packRoot` inside `worldDir` or `<repo>/packs/`.
    *   Validate `pack.json` against `AssetPackManifestSchema` (`kind === "scene"`, `width === height * 2`).
    *   Resolve `entries[bgTag] ?? entries["default"]` (throw explicit error listing missing `bgTag` if neither exists).
    *   Enforce `resolvedTarget.startsWith(resolvedPackRoot + sep)` per entry.
    *   Sanitize `.svg` entries through `sanitizeSvg()`; validate `.webp` entries via `RIFF....WEBP` magic bytes and `<= 512 KB` byte cap.

#### 16. `packages/forge/src/scene-art/og-image.ts` (Create)

*   **Type / Scope**: TypeScript Build-Time OG Image Generator
*   **Proposed Changes**: Compose a text-free `1200x630` (`1.91:1`) SVG wrapper from the world's hero `2:1` SVG scene (center-cropping ~4.8% horizontally via `viewBox` offset) and rasterize to PNG via `@resvg/resvg-js` into `dist/og-image.png`. Fall back to a palette-themed pure-SVG frame when the hero asset is `.webp`.

#### 17. `packages/forge/src/prompts.ts` (Modify)

*   **Type / Scope**: TypeScript Forge LLM Prompts
*   **Proposed Changes**: Replace `buildStage3Messages()` raw-SVG prompt with a structured `SceneSpec` JSON prompt enumerating all closed enum values (`biome`, `timeOfDay`, `weather`, `lighting`, `motif`, optional `accentHex` from `svgPalette`), targeting ~150 completion tokens.

#### 18. `packages/forge/src/checkpoint-store.ts` (Modify)

*   **Type / Scope**: TypeScript Forge Checkpoint Hashing
*   **Proposed Changes**:
    *   Exclude `sceneArt` and `publicUrl` from `computeStage1Hash()` alongside `svgPalette` and `thExemplars`.
    *   Update `computeStage3Hash(svgBrief, svgPalette, promptVersion, modelId, rendererVersion, renderer)` to include `SCENE_RENDERER_VERSION` and `sceneArt.renderer`.

#### 19. `packages/forge/src/pipeline.ts` (Modify)

*   **Type / Scope**: TypeScript Forge Pipeline Orchestrator
*   **Proposed Changes**:
    *   Seed default `ui.phase_label` (`"Day"`), `ui.turn_label` (`"Turn"`), and `ui.key_milestones` (`"KEY MILESTONES"`) in Stage 1 (`pipeline.ts:323-331`) so Stage 5 translates them into all configured locales before export.
    *   Update Stage 3: when `recipe.sceneArt?.packPath` is set, load via `LocalPackSceneProvider` (bypassing `CheckpointStore` to avoid binary `Buffer` JSON corruption); otherwise call `llm.completeStructured()` with `SceneSpecSchema`, caching `{ spec, svg }`.
    *   On Stage 3 validation retry, emit `{ type: "inner_gate", itemId: bgBrief.id, attempt, passed: false, reason }` (matching `PipelineEventSchema`). On 3rd failure, fall back to a deterministic default `SceneSpec` and log a warning.
    *   Update `inspectForgeProgress()` (accepting optional `worldDir`) to read `{ spec, svg }` for procedural providers and count local-pack entries as resolved when `packPath` is configured.
    *   Update `buildInMemoryBundle()` (`pipeline.ts:595-600`) to map `scenes` (with actual `width`, `height`, `format`, `pixelated`) and `globalChunk.palette`.

#### 20. `packages/forge/src/exporter.ts` (Modify)

*   **Type / Scope**: TypeScript Static Bundle Exporter
*   **Proposed Changes**:
    *   Replace `svgs: Record<string, string>` input with `scenes: Record<string, CompiledSceneAsset>` (no legacy `svgs` shim).
    *   Write `.svg` (UTF-8) or `.webp` (`Buffer`) files to `dist/assets/<bgTag>.<ext>` and emit `AssetManifestEntry` (`path`, `width`, `height`, `format`, `pixelated`) into `manifest.json`.
    *   Write `palette: recipe.svgPalette` into `chunks/global.json` and hash scene bytes + `palette` into `worldHash`.
    *   Generate `dist/og-image.png` (`1200x630`) via `og-image.ts` and replace `__OG_TITLE__`, `__OG_DESCRIPTION__` (escaped `recipe.themePrompt` truncated to 160 chars), and `__OG_IMAGE__` (`${recipe.publicUrl}/og-image.png` or `./og-image.png`) in `dist/index.html`.

#### 21. `packages/forge/src/chat-assistant.ts` (Modify)

*   **Type / Scope**: TypeScript Studio AI Assistant Prompt & Diff Helper
*   **Proposed Changes**: Include `sceneArt.renderer`, `sceneArt.packPath`, and `publicUrl` in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`.

#### 22. `packages/forge/src/index.ts` (Modify)

*   **Type / Scope**: TypeScript Package Entrypoint Barrel
*   **Proposed Changes**: Re-export `SCENE_RENDERER_VERSION`, `CompiledSceneAsset`, `SceneArtProvider`, `createSceneArtProvider`, `ProceduralVectorSceneProvider`, `ProceduralPixelSceneProvider`, `LocalPackSceneProvider`, and `generateOgImagePng`.

#### 23. `packages/forge/tests/mock-llm.ts` (Modify)

*   **Type / Scope**: Shared Forge & Studio Mock LLM Test Helper
*   **Proposed Changes**: Update Stage 3 handler (`mock-llm.ts:232-233`) to return a valid `SceneSpec` JSON payload instead of raw `1080x1920` XML so `forge.test.ts` and `apps/studio/tests/server.test.ts` pass against `completeStructured(SceneSpecSchema)`.

#### 24. `packages/forge/tests/forge.test.ts` (Modify)

*   **Type / Scope**: Unit & Integration Test
*   **Proposed Changes**:
    *   Update `exportStaticWorld()` call at line 216 (`svgs: {}` → `scenes`) and `sanitizeSvg()` dimension test at lines 77–79.
    *   Add unit tests for `ProceduralVectorSceneProvider` (`1280x640`, explicit `width`/`height`, deterministic, zero external URLs), `ProceduralPixelSceneProvider` (`640x320`, `<pattern>` Bayer tiles, `<= 300` elements, `<= 20 KB`), `LocalPackSceneProvider` (valid `.svg`/`.webp` pack, sibling-prefix path-traversal rejection, invalid magic bytes, missing `bgTag` error), `computeStage1Hash()` stability on `sceneArt` edits, `inner_gate` emission with `attempt` on Stage 3 retry, 3-retry default fallback, and `exportStaticWorld()` emitting `dist/og-image.png` + escaped OG meta tags.

---

### Phase 3: Web Shell Split-Panel Layout & `4:5` Two-Band Card

*Checkpoint after Phase 3:* `bun run build:web && bunx tsc --noEmit -p apps/web/tsconfig.json && bun test apps/web`

#### 25. `apps/web/index.html` (Modify)

*   **Type / Scope**: HTML Web Shell Template
*   **Proposed Changes**: Add placeholder Open Graph / Twitter meta tags using `__OG_TITLE__`, `__OG_DESCRIPTION__`, and `__OG_IMAGE__` (plus `twitter:card="summary_large_image"`), replaced by `exporter.ts` at build time.

#### 26. `apps/web/src/styles.css` (Modify)

*   **Type / Scope**: CSS Mobile Shell Stylesheet
*   **Proposed Changes**:
    *   Convert `.shell` into a vertical flex split-panel layout: top `.scene-stage` (`aspect-ratio: 2 / 1`, unobstructed scene, `.pixelated { image-rendering: pixelated; }`, floating top-left phase pill and top-right locale toggle) + bottom `.play-panel` (`flex: 1; min-height: 0; overflow-y: auto` with solid high-contrast surface for stats, storylet card, and choice buttons).
    *   Remove `.scene-scrim` and full-bleed `.scene-layer` positioning.
    *   Apply world palette CSS variables (`--bg` from darkened `palette[0]`, `--teal` from `palette[1]`, `--accent` from `palette[2]`) when `view.palette` is present.

#### 27. `apps/web/src/main.ts` (Modify)

*   **Type / Scope**: TypeScript Mobile Shell Entrypoint
*   **Proposed Changes**:
    *   Render `.scene-stage` holding `<img class="scene-svg">` (applying `.pixelated` when `bgAsset?.pixelated` is true).
    *   Replace hardcoded `"Day ${phase}/${maxPhase}"` / `"วันที่..."` with `view.uiPhaseLabel`.
    *   Branch `prepareResultCard()` on `payload.bgAsset?.format`: pass `{ kind: "svg", svgText: await session.getAssetSvg(payload.bgTag) }` for SVGs or `{ kind: "url", url: payload.bgUrl }` for `.webp` scenes into `renderResultCardPng()`.
    *   Replace silent `catch {}` with `console.error("[zerostory]", { assetKind: "card", bgTag: payload.bgTag, locale: payload.locale, err })`.

#### 28. `apps/web/src/card-renderer.ts` (Modify)

*   **Type / Scope**: TypeScript Canvas 2D Share Card Exporter
*   **Proposed Changes**:
    *   Change `CARD_WIDTH = 1080`, `CARD_HEIGHT = 1350` (`4:5`) and update signature to `renderResultCardPng(payload: ResultCardPayload, sceneSource: { kind: "svg"; svgText: string } | { kind: "url"; url: string }): Promise<File>`.
    *   Export pure testable helpers: `selectReadableTextColor(surfaceHex)` (WCAG AA `>= 4.5:1`, selecting `#F8FAFC` or `#0B132B`), `normalizeCardSurface(palette?)` (darkens overly bright `palette[0]` values), and `truncateMilestonesToHeight(lines, lineHeight, startY, maxY)` (truncates with `…` at `maxY = 1090`).
    *   Draw the `2:1` scene into the top band (`0, 0, 1080, 540`) with `ctx.imageSmoothingEnabled = !payload.bgAsset?.pixelated`.
    *   Draw the bottom typography band (`y: 540..1350`): thin accent divider at `y: 540`, top row (`y: 584`, `maxWidth <= 740` keeping `x < 820` clear for Milestone 2's future horizon avatar), ending title (`y: 650..820`, max 2 lines via `Intl.Segmenter`), archetype subtitle, localized milestones (`y: 860..1090`, omitting `endingEpilogue`), and stats + `payload.phaseLabel` footer (`y: 1120..1310`).
    *   Replace silent `catch {}` with structured `console.error`.

#### 29. `apps/web/tests/smoke.test.ts` (Modify)

*   **Type / Scope**: Unit & Playwright Shell Test
*   **Proposed Changes**:
    *   Update existing `expect(cardStats?.height).toBe(1920)` at line 194 to `1350` and add `.webp` (`image/webp`) to `MIME_TYPES`.
    *   Add headless `bun test` unit assertions against exported pure helpers from `card-renderer.ts` (`selectReadableTextColor`, `normalizeCardSurface`, and `truncateMilestonesToHeight` with long Thai strings).

---

### Phase 4: Harness Smoke Runner & Studio Integration

*Checkpoint after Phase 4:* `bun run typecheck && bun run build:studio && bun run lint && bun test`

#### 30. `packages/harness/src/playwright-smoke.ts` (Modify)

*   **Type / Scope**: Playwright E2E Smoke Runner
*   **Proposed Changes**:
    *   Update `SMOKE_INVALID_CARD_PNG` expected dimensions from `1080x1920` to `1080x1350` (keeping existing `360x640` and `390x844` viewports, pixel luminance `variance > 25`, non-zero `.scene-svg` bounding box, `SMOKE_TEXT_OVERFLOW`, and `SMOKE_RUNTIME_ERRORS`).
    *   Add `.webp` (`image/webp`) to the local static server MIME map.
    *   Check `dist/og-image.png` exists with non-zero byte size when referenced in `index.html`, emitting diagnostic `code: "SMOKE_MISSING_OG_IMAGE"`, `severity: "error"` on failure.

#### 31. `packages/harness/tests/harness.test.ts` (Modify)

*   **Type / Scope**: Integration Test
*   **Proposed Changes**: Update Playwright smoke fixture expectations to `2:1` scene assets and `1080x1350` result card PNGs.

#### 32. `apps/studio/server/routes.ts` (Modify)

*   **Type / Scope**: TypeScript Studio HTTP Server
*   **Proposed Changes**: Add `.webp` (`image/webp`) to the static preview MIME map, include default `sceneArt: { renderer: "vector" }` in `defaultRecipeForSlug()`, and pass `worldDir` to `inspectForgeProgress()` at lines 504 and 608.

#### 33. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Modify)

*   **Type / Scope**: SvelteKit Studio Recipe Form
*   **Proposed Changes**: Add a **Scene Art** control group for `sceneArt.renderer` (`"vector"` vs `"pixel"`), optional relative `sceneArt.packPath`, and optional `publicUrl`.

#### 34. `apps/studio/tests/server.test.ts` (Modify)

*   **Type / Scope**: Studio Server Test
*   **Proposed Changes**: Verify Studio recipe creation/update persists `sceneArt` and `publicUrl`, serves `.webp` preview assets with `image/webp`, and passes against the updated `mock-llm.ts`.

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
    *   `bun run forge --world worlds/lighthouse-test/recipe.json` (with Playwright enabled, testing both `renderer: "vector"` and `renderer: "pixel"`): verify non-zero `.scene-svg` bounding box, zero `SMOKE_TEXT_OVERFLOW` at `360x640` and `390x844` in `en` and `th`, `1080x1350` non-blank PNG card export (luminance `variance > 25`), zero console/network errors, and non-empty `1200x630` `dist/og-image.png`.

--------------------------------------------------------------------------------

*Drafted with EGM*
