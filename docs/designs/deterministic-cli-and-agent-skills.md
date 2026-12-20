# Deterministic ZeroStory Engine, CLI, Agent Skills, and Studio Refactor

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-21

--------------------------------------------------------------------------------

## Overview

ZeroStory is a local-first Quality-Based Narrative (QBN) game framework that compiles branching storylet worlds into static, chunked, lazy-loaded browser bundles with deterministic gameplay and zero runtime LLM cost.

This design refactors ZeroStory into a strictly deterministic, stateless, path-driven toolchain (`@zerostory/schema`, `@zerostory/engine`, `@zerostory/harness`, `@zerostory/compiler`, `zerostory` CLI, portable `SKILL.md` skills, opt-in `apps/web` preview shell, and `apps/studio` local dashboard). All internal LLM generation (`packages/forge`), Studio chat, `.env` API-key management, procedural SVG scene generation, checkpoint-archive rewriting (`active-world-compiler.ts`), and global `~/.zerostory` state are removed. External agent harnesses (Claude Code, Antigravity, Pi, Codex, and others) author and edit plain Git-tracked world files while ZeroStory validates, simulates, sanitizes assets, and compiles a pure zero-JS headless **World Pack** that creators can embed into their own custom Web UIs and HUDs.

## The Problem

ZeroStory currently bundles two conflicting responsibilities inside one monorepo:

1. **Tight coupling to an internal LLM runner:** `packages/forge` owns OpenAI-compatible HTTP calls, prompt templates, sequential stage generation, translation runners, `.zerostory-cache` checkpoint snapshots, and a Studio chat assistant. Maintaining this internal AI orchestration duplicates capabilities that external coding agents already handle (multi-file editing, subagent fan-out, diff review, image generation, and user-managed model billing) and creates prompt/schema drift whenever the narrative format evolves.
2. **No Git-native source format:** Existing worlds under `worlds/` contain only LLM-era `recipe.json` files (`themePrompt`, `enExemplars`, `thExemplars`, `targetStorylets`). Storylets, bibles, scenes, and translations only lived inside opaque `.zerostory-cache` checkpoint blobs, paired with 701 lines of `active-world-compiler.ts` archive rewriting designed solely to avoid regenerating expensive LLM checkpoints. External agents cannot cleanly author, diff, or version-control worlds in Git.
3. **Hostile output and packaging boundaries for custom Web UIs:** `exportStaticWorld` hard-requires `apps/web/dist-shell` and mixes `apps/web` HTML/JS/CSS (plus 140 KB browser JS DiceBear bundles) into `dist/`. Meanwhile, `@zerostory/engine` and `@zerostory/schema` are marked `private: true` with raw `.ts` `workspace:*` exports, `ChunkLoader` treats every non-`webp` asset as UTF-8 SVG text, scene art is hardcoded to `2:1` across five locations, procedural SVG scene generation produces low-quality visuals, and `@zerostory/harness` carries a hard runtime dependency on `playwright`.
4. **Local security and global-path hazards:** Current Studio and exporter routes assume repo-local `worlds/<slug>/` paths, resolve `apps/web/dist-shell` from `process.cwd()`, follow symlinks during `/export`, omit trailing-separator `realpathSync` checks in `/preview/*`, and serve untrusted world HTML/SVG on the same loopback origin as authenticated Studio APIs.

**Proposed solution:** Strip all LLM and procedural-SVG generation out of ZeroStory core, define a canonical Git-tracked world source layout (`world.json`, per-storylet files with co-located default-locale prose, secondary `locales/<lang>/` overlays, and direct media assets defaulting to `1:1`), expose a stateless path-driven `zerostory` CLI with bounded `--json` diagnostics and live Zod v4 JSON Schema introspection backed by thin portable `SKILL.md` skills, emit pure zero-JS headless World Packs consumable via compiled ESM `@zerostory/engine` builds, and refocus `apps/studio` as a safe, path-driven local dashboard with ETag-guarded `world.json` editing and isolated virtual-overlay preview.

## Goals

*   **Zero internal LLM code:** Delete all OpenAI-compatible LLM clients, prompt templates, sequential forge pipelines, built-in translation runners, `.env` provider key storage, Studio Forge/Chat UI, `active-world-compiler.ts` archive rewriting, and procedural SVG scene generation (`procedural-vector.ts`, `motifs.ts`).
*   **Agent-agnostic Git authoring:** Enable any external agent harness with local file and shell access to create, edit, translate, validate, simulate, and build worlds using plain Git-tracked files (`world.json`, `storylets/<chunkId>/<id>.json` with co-located default-locale prose, `locales/<lang>/`, and `assets/`), guided by thin portable `SKILL.md` skills and live `zerostory schema --json` output.
*   **Fast, bounded deterministic feedback loops:** Provide a stateless, path-driven `zerostory` CLI (`[worldDir]` / CWD-first, no `~/.zerostory` global registry) returning strict `stdout` JSON envelopes with exact source file paths, JSON Pointers, bounded item limits, deterministic exit codes, incremental `zerostory i18n diff --json`, wired Unicode-safe TF-IDF deduplication, and seeded Monte Carlo simulation/replay (`validate`, `simulate`, `replay`, `inspect`).
*   **Pure zero-JS headless World Packs and publishable runtime:** Make `zerostory build` emit only `manifest.json`, `chunks/*.json`, `locales/<lang>/*.json`, and validated/sanitized `assets/*` by default. Publish compiled ESM `.js` + `.d.ts` builds for `@zerostory/schema` and `@zerostory/engine` (zero runtime dependencies in `engine`) with custom-HUD primitives (default `fetch` loader, turn deltas, explicit save-hydration status) and zero hardcoded EN/TH assumptions.
*   **Direct media assets plus deterministic pre-generators:** Accept direct SVG, WebP, PNG, and JPEG scene/avatar assets with configurable scene dimensions defaulting to `1:1` (validated via pure-TS binary header parsing and explicit SVG sanitization warnings; `ChunkLoader` fixed to text-fetch SVGs only), reserve a clean static `kind: "image" | "audio"` manifest union for `.mp3`/`.ogg`/`.wav` assets, and keep DiceBear and `identity-compiler.ts` strictly as CLI/build-time deterministic pre-generators producing static files (`assets/avatars/*.svg`, `identity-pool.json`) alongside direct agent-supplied packs.
*   **Decoupled preview shell and hardened local Studio:** Mount `apps/web` over headless World Packs via one shared virtual-overlay server for `zerostory preview`, Studio Preview, and `apps/web` Playwright smoke tests (moving `playwright` out of `@zerostory/harness` into `apps/web`), update `apps/web` and its result card renderer for `1:1`/configurable scene ratios, and keep `apps/studio` as a stateless path-driven dashboard with ETag/`409 Conflict` `world.json` editing, file-staleness watching, streaming export, `import.meta.dir` asset resolution, strict symlink/path confinement, and isolated preview/report origin or CSP.
*   **Committed deterministic reference world:** Convert `worlds/lighthouse-test` into a complete Git-tracked deterministic reference world with `1:1` assets so unit tests, Studio, `apps/web` preview, and `SKILL.md` examples pass end-to-end with zero LLM calls.

## Non-Goals

*   Built-in LLM API calling, prompt orchestration, automated LLM translation, or a Studio AI chat drawer.
*   A global `~/.zerostory` linked-world registry or `.env` provider secret store.
*   An MCP server in v1 (may be wrapped over the CLI later if shell-less harnesses become a target).
*   Procedural SVG scene art generation (`SceneSpec` / `procedural-vector.ts`) or native image resizing/cropping dependencies (such as `sharp`).
*   Built-in procedural music/audio synthesis, audio mixing, or runtime audio playback engine in v1 (v1 reserves static manifest support for direct audio files only).
*   Compile-time phase/stat soft-archiving (`active-world-compiler.ts` predicate rewriting).
*   Editable storylet, locale, or asset forms inside Studio (authored in Git via external agents or editors).
*   Runtime per-player LLM generation or hosted backend services.

## Open Questions

None — all open questions from Step 2 were resolved into the Technical Plan below (runtime `SCHEMA_VERSION` bumped to `3` with independent `SOURCE_SCHEMA_VERSION = 1`; DiceBear unified onto build/CLI-time static SVG packs under `assets/avatars/`; canonical `skills/zerostory/SKILL.md` installed via `zerostory skills install` with CLI version-skew detection).

## Critical User Journeys (CUJs)

### CUJ 1: External Agent Authoring and Iterative Repair Loop

*   **Given**: A creator has installed the `zerostory` CLI and `SKILL.md` in a Git repository and opens Claude Code, Antigravity, Pi, or Codex.
*   **When**: The agent runs `zerostory init`, inspects live schemas via `zerostory schema <target> --json`, writes `world.json`, per-storylet files (`storylets/<chunkId>/<id>.json`), `1:1` scene assets, and secondary-locale translations (`locales/<lang>/`), then runs `zerostory validate --json`, `zerostory i18n diff --json`, `zerostory simulate --json`, and `zerostory build --json`.
*   **Then**: Each validation or simulation check finishes deterministically with parseable `stdout` JSON containing exact source file paths, JSON Pointers, bounded error counts, and actionable repair hints (`BridgeBrief` gaps, duplicate pairs, missing/stale translation keys, SVG sanitization warnings, or dimension mismatches). Once gates pass, `zerostory build` emits a deterministic zero-JS headless World Pack in `dist/`.

### CUJ 2: Frontend Developer Embedding the Headless World Pack into a Custom Web UI/HUD

*   **Given**: A compiled headless World Pack (`manifest.json`, `chunks/`, `locales/`, `assets/`) copied into `public/world/` of a React, Next.js, SvelteKit, Vite, or plain HTML application that installs `@zerostory/engine` and `@zerostory/schema`.
*   **When**: The frontend initializes a game session with a pack URL using the default `globalThis.fetch` loader, restores an optional saved `GameState`, renders custom HUD components from `SessionView` (stats, axes, inventory, milestones, `1:1`/custom-aspect scene asset metadata, turn-over-turn deltas), and submits player choices via `ActionRouter`.
*   **Then**: `@zerostory/engine` loads as standard compiled ESM with `.d.ts` types and zero runtime dependencies, never fetches raster or audio assets as UTF-8 text, reports explicit save-hydration status (`restored` | `reset_world_changed` | `invalid`), and runs deterministic transitions without pulling in `apps/web` HTML/CSS/JS or hardcoded EN/TH fallback strings.

### CUJ 3: Creator Inspecting, Editing `world.json`, and Previewing in Local Studio

*   **Given**: A local Git world directory containing `world.json`, source storylets, locales, and assets, while an external coding agent may also be editing files in the same directory.
*   **When**: The creator runs `zerostory studio [worldDir]` from any terminal directory, edits world settings in the `world.json` form, triggers deterministic `Validate` / `Simulate` / `Build`, inspects the Coverage Heatmap and diagnostics, previews the game in the virtual-mounted `apps/web` preview, and exports a zip bundle.
*   **Then**: Studio resolves bundled UI assets via `import.meta.dir`, enforces strict `realpathSync`/symlink confinement, isolates preview and report content from authenticated Studio APIs, detects concurrent edits to `world.json` via ETag/`409 Conflict`, flags stale `dist/`/`report.html` builds when external agents touch files, and exports either a headless World Pack zip or a playable `--with-web` zip without blocking memory.

### CUJ 4: Deterministic Avatar & Identity Pre-Generation Alongside Agent-Supplied Packs

*   **Given**: A world directory whose `world.json` configures character avatars and optional persona identities.
*   **When**: The creator or agent runs the deterministic CLI pre-generator to populate static DiceBear SVG character assets (`assets/avatars/`) and `identity-pool.json`—or replaces either with custom agent/artist-supplied SVG/raster avatar assets and hand-edited `identity-pool.json`—and runs `zerostory build`.
*   **Then**: Both deterministic pre-generated packs and agent-supplied packs conform to the exact same static asset and manifest contract, producing a zero-JS headless World Pack with verified asset dimensions, sanitized SVGs, and deterministic persona/avatar resolution across any locale.

## Technical Plan (Architecture)

### 1. Package Dependency Topology

Retire `packages/forge` completely. Organize the monorepo into five clean packages plus two opt-in applications with strict runtime boundaries (pure JS runtime vs. filesystem compiler/CLI vs. browser shell):

```text
packages/schema (@zerostory/schema)         [Pure ESM + .d.ts, Zod v4 only]
   ^         ^              ^
   |         |              |
packages/engine             |               [Pure ESM + .d.ts, zero runtime deps]
(@zerostory/engine)         |
   ^         ^              |
   |         |              |
apps/web   packages/harness |               [Pure headless QA, NO Playwright]
(opt-in    (@zerostory/harness)
 shell +      ^             |
 Playwright)  |             |
              +---+   +-----+
                  |   |
        packages/compiler (@zerostory/compiler)  [FS source loader, prose splitter,
                  ^                               sanitizer, binary header parser,
                  |                               DiceBear/Faker pre-generators,
         +--------+--------+                      headless exporter, preview server]
         |                 |
  packages/cli        apps/studio                [Stateless path-driven adapters]
  (zerostory bin)     (@zerostory/studio)
```

*   **`@zerostory/schema`**: Exports source schemas (`SOURCE_SCHEMA_VERSION = 1`), runtime World Pack schemas (`SCHEMA_VERSION = 3`), engine state/predicate/router contracts, and structured diagnostic contracts. Strips all LLM/provider/stage-stream types (`ProviderConfigSchema`, `StudioSettingsSchema`, `LlmTraceMessageSchema`, LLM `PipelineEvent` variants) and procedural SVG enums (`SceneSpecSchema`, `SceneBiomeSchema`, `SceneMotifSchema`).
*   **`@zerostory/engine`**: Pure TypeScript QBN runtime compiled to standard ESM `.js` + `.d.ts` with `@zerostory/schema` as a type-only dev/peer reference so external React/Next/Vite/Svelte/plain-HTML apps incur zero Zod runtime weight.
*   **`@zerostory/harness`**: Pure headless verification engine (static graph checks, Unicode-safe TF-IDF dedup, seeded Monte Carlo reachability/diversity simulator with `BridgeBrief` & `ReplayTrace`, locale-agnostic i18n QA, HTML + JSON report generator, markdown transcript exporter). Removes `playwright` and `playwright-smoke.ts`.
*   **`@zerostory/compiler`**: Rehomes and refactors all retained deterministic build tooling from `packages/forge`: canonical Git source loader, source-to-pack prose splitter with provenance map, `i18n diff`, SVG sanitizer with stripped-element warnings, pure-TS PNG/WebP/JPEG binary header dimension parser, path-confined asset validator, DiceBear static SVG pre-generator, locale-agnostic `@faker-js/faker` identity-pool pre-generator, headless World Pack exporter, and the shared Virtual Preview Mount server.
*   **`packages/cli` (`zerostory`)**: Stateless path-driven CLI binary parsing flags, formatting human vs. `--json` stdout envelopes, enforcing exit codes, bundling `skills/zerostory/SKILL.md`, and resolving bundled `apps/web/dist-shell` and `apps/studio/ui/build` relative to `import.meta.dir`.
*   **`apps/web`**: Opt-in `9:16` / responsive preview and `--with-web` static shell. Owns its own Playwright smoke suite (mounted over headless World Packs via `@zerostory/compiler`'s Virtual Preview Mount). Removes `@dicebear/*` browser runtime bundles (`apps/web/src/avatars/*`, `dist-avatars/*.js`).
*   **`apps/studio`**: Stateless path-driven local dashboard (`zerostory studio [dir]`) over `@zerostory/compiler` + `@zerostory/harness`, with ETag-guarded `world.json` editing, file-staleness watching, streaming zip export, strict symlink confinement, and isolated preview/report origin.

### 2. Canonical Git-Tracked World Source Format

Replace `.zerostory-cache` checkpoints and duplicated `recipe.json` + `bible.json` with one flat, Git-friendly source layout:

```text
<worldDir>/
├── world.json                       # Single authoritative config (SOURCE_SCHEMA_VERSION = 1)
├── storylets/
│   └── <chunkId>/
│       ├── s01_storm_watch.json     # Atomic storylet logic + inline default-locale prose
│       └── s02_fog_horn.json
├── locales/                         # Optional secondary-language overlays only (non-default locales)
│   └── th/
│       ├── global.json              # World title, UI labels, stats, axes, endings, archetypes
│       └── <chunkId>.json           # Translated storylet/action keys for <chunkId>
├── identity-pool.json               # Optional deterministic or agent-authored persona pool
├── assets/
│   ├── scenes/                      # Direct SVG/WebP/PNG/JPEG keyed by filename stem (<bgTag>.<ext>)
│   │   ├── lantern_room.svg
│   │   └── cliff_storm.webp
│   ├── avatars/                     # DiceBear pre-generated OR agent-supplied static pack
│   │   ├── pack.json                # Standard static AvatarPackManifest (svg/webp/png/jpeg)
│   │   └── *.svg | *.webp | *.png
│   └── audio/                       # Optional direct .mp3/.ogg/.wav assets (reserved v1 slot)
├── .zerostory-i18n.lock.json        # Optional deterministic default-locale string hash snapshot
└── dist/                            # Gitignored compiled headless World Pack output
```

#### `world.json` (`WorldSourceConfigSchema`, `sourceSchemaVersion: 1`)
*   Unifies structural world configuration into one schema: `sourceSchemaVersion`, `slug`, `defaultLocale`, `locales`, `title`, `uiLabels` (optional map for `phase_label`, `turn_label`, `key_milestones`, `default_archetype` in default locale), `chunkStrategy`, `ticksPerPhase`, `maxPhase`, `chunks` (ordered chunk definitions with optional custom `loadTrigger`/`prefetchNext`), `stats` (`id`, `label`, `initial`, `min`, `max`), `axes`, `endings` (with inline default-locale `title` and `epilogue`), `fallbackEndingId`, `archetypes` (with inline default-locale `title`), `palette` (optional hex array), `media` (`sceneAspect`: default `{ width: 1, height: 1, tolerance: 0.05 }`, `maxSvgBytes`: default `65536`, `maxSvgElements`: default `500`, `maxRasterBytes`: default `1048576`, `maxAudioBytes`: default `5242880`), `qa` (`winRateBand`, `maxEndingShare`, optional `i18nProfile`: `"generic" | "mobile-compact"`, optional per-locale rules), `avatar` (`moodRules`, `ageStages`, `defaultMood`, optional `generator: { kind: "dicebear", styleId, seed, variants }`), `identity` (`weighting`, `countries`, `enableProseTokens`), and optional `authorNotes` (freeform metadata for external agent skills, never required by schema).
*   Removes all LLM-only required fields (`themePrompt`, `enExemplars`, `thExemplars`, `labelEn`, `targetStorylets`, `targetEndings`, `archivedPhases`, `phaseOrder`, `archivePolicy`).

#### Per-Storylet Source Files (`StoryletSourceSchema`)
*   Stored at `storylets/<chunkId>/<id>.json` (filename stem must match `id`; parent folder sets `chunkId`).
*   Contains `id`, `bgTag`, optional `audioTag`, `condition`, `isBeatCheckpoint`, `priority`, `weight`, `cooldownTurns`, `repeatable`, `title` (inline default-locale string), `body` (inline default-locale string), and `actions[]` (`id`, `label`, `outcomeText`, `timeCost`, `condition`, `effects`).
*   **Build-Time Projection:** During `zerostory build`, `@zerostory/compiler` generates deterministic keys (`storylet.<id>.title`, `storylet.<id>.body`, `storylet.<id>.action.<actionId>.label`, `storylet.<id>.action.<actionId>.outcome`, `ending.<id>.title`, `ending.<id>.epilogue`, `stat.<id>`, `axis.<id>`, `archetype.<id>.title`, `ui.*`), emits split `dist/chunks/<chunkId>.json` + `dist/locales/<defaultLocale>/<chunkId>.json`, and maintains an in-memory `SourceProvenanceMap` mapping every compiled `storyletId`/`localeKey`/`bgTag` back to its exact repo-relative `file` and RFC 6901 `pointer` so every validator and simulator diagnostic points directly at the source file an agent must edit.

### 3. End-to-End Data Flow

```text
External Agent (Claude / Antigravity / Pi / Codex)
   │  reads thin SKILL.md + runs `zerostory schema --json`
   │  edits plain Git files (world.json, storylets/*, locales/*, assets/*)
   ▼
┌──────────────────────────────────────────────────────────────────────┐
│  zerostory CLI  /  @zerostory/compiler + @zerostory/harness          │
│                                                                      │
│  1. Source Loader & Prose Splitter  ──► SourceProvenanceMap          │
│  2. Media Validator (SVG Sanitizer + Pure-TS PNG/WebP/JPEG Headers)  │
│  3. Static Validator + Unicode TF-IDF Dedup + Locale-Agnostic i18n   │
│  4. Seeded Monte Carlo Simulator ──► BridgeBrief + ReplayTrace       │
│  5. Headless Exporter ──► deterministic worldHash + dist/            │
└──────────────┬───────────────────────────────────────────────────────┘
               │
               ▼  Pure Zero-JS Headless World Pack (dist/)
               │  manifest.json | chunks/*.json | locales/*/*.json | assets/*
               │
       ┌───────┼──────────────────────────────┐
       ▼       ▼                              ▼
Custom Web UI  Virtual Preview Mount Server   Opt-in Web Export
(@zerostory/   (serves dist/ + overlays       (`zerostory build --with-web`)
 engine ESM)   apps/web/dist-shell in RAM)    materializes dist-web/
                 ├── zerostory preview
                 ├── apps/studio /preview/* (isolated loopback origin)
                 └── apps/web Playwright smoke
```

### 4. Runtime World Pack (`SCHEMA_VERSION = 3`) & `@zerostory/engine` Upgrades

*   **Discriminated `AssetManifestEntrySchema`:**
    *   Image entry: `{ kind: "image", path: string, format: "svg" | "webp" | "png" | "jpeg", width: number, height: number, bytes: number, sha256: string, pixelated?: boolean }`.
    *   Audio entry (reserved v1 slot): `{ kind: "audio", path: string, format: "mp3" | "ogg" | "wav", bytes: number, sha256: string, loop?: boolean }`.
*   **Unified Static `AvatarAssetManifestSchema`:** Removes `mode: "vector"` JS script loading. All compiled avatar packs use `{ format: "svg" | "webp" | "png" | "jpeg", width: number, height: number, pixelated: boolean, entries: Record<string, { path: string }> }` keyed by `${ageStage}_${mood}` (or variant-prefixed `v${variantIndex}_${ageStage}_${mood}`), falling back to `${mood}` and `"default"`.
*   **Deterministic Pre-Generators:**
    *   `zerostory generate avatars [worldDir]`: Uses `@dicebear/core` + `@dicebear/open-peeps` / `@dicebear/notionists` in `@zerostory/compiler` to deterministically render static sanitized SVGs into `assets/avatars/` and write `assets/avatars/pack.json`. External agents/artists can replace `assets/avatars/` with custom SVG/raster files using the exact same `pack.json` format (or drop `assets/avatars/default.<ext>` for convention-based single-portrait worlds).
    *   `zerostory generate identity [worldDir]`: Runs refactored `identity-compiler.ts` (`@faker-js/faker`) to write `identity-pool.json`, accepting any configured `defaultLocale` instead of mandating `"en"` + `"th"`.
*   **`WorldManifestSchema` additions:** Adds `enableProseTokens: boolean`, `defaultSceneAspect: { width: number, height: number }`, and optional `audioAssets?: Record<string, AudioAssetManifestEntry>` (or unified `assets` map filtered by `kind`).
*   **`@zerostory/engine` API improvements:**
    *   Fix `ChunkLoader.prefetchSvg` to strictly check `asset.kind === "image" && asset.format === "svg"` (never fetching binary raster or audio files as UTF-8 text).
    *   Add convenience factory `createGameSession({ packUrl, fetcher?, router?, seed?, preferredLocale? })` defaulting `fetcher` to a thin `globalThis.fetch` wrapper.
    *   Remove hardcoded English/Thai strings (`"Day"`/`"วันที่"`, `"Turn"`/`"ตา"`, `"KEY MILESTONES"`/`"เหตุการณ์สำคัญ"`) from `session.ts`; read all UI labels strictly from locale chunks with neutral key fallbacks.
    *   Extend `SessionView` with `hydrationStatus: "fresh" | "restored" | "reset_world_changed" | "invalid"`, `turnDelta: { stats: Record<string, number>, axes: Record<string, number>, addedFlags: string[], removedFlags: string[], addedItems: string[], removedItems: string[], addedMilestones: string[] } | null`, localized `axes: StatView[]`, `inventory: string[]`, and `milestones: string[]`.
    *   Configure `tsup` / `tsc` build scripts on `@zerostory/schema` and `@zerostory/engine` to emit compiled ESM (`dist/index.js`) and declaration files (`dist/index.d.ts`), removing `"private": true` and `workspace:*` leakage in published manifests.

### 5. Deterministic Media Validation & `apps/web` `1:1` Adaptation

*   **Pure-TS Raster Dimension Parser (`@zerostory/compiler/src/media/image-probe.ts`):** Reads real `(width, height)` directly from binary headers with zero native dependencies:
    *   PNG: magic bytes `89 50 4E 47 0D 0A 1A 0A` + big-endian `IHDR` width/height at offsets 16–23.
    *   WebP: `RIFF` + `WEBP` + `VP8 ` / `VP8L` / `VP8X` chunk header dimensions.
    *   JPEG: `FF D8` + scan for `SOF0` (`FF C0`) / `SOF2` (`FF C2`) frame height/width markers.
    *   SVG: read `viewBox` (or `width`/`height` attributes) after running `svg-sanitizer.ts`.
*   **Explicit SVG Sanitizer Diagnostics:** Refactor `svg-sanitizer.ts` to return `{ svg, elementCount, rawBytes, width, height, warnings: Array<{ code, tag?, attr?, message }> }` instead of silently dropping disallowed markup, so external agents see immediately when `<style>`, `<filter>`, `<text>`, or `<script>` was rejected or stripped.
*   **Aspect Ratio Policy:** Validate scene assets against `world.json`'s `media.sceneAspect` (default `1:1` ± `5%` tolerance) emitting a configurable diagnostic (`warning` or `error` under `--strict`), without auto-resizing or cropping files.
*   **`apps/web` Framing & Result Card:**
    *   Update `apps/web/src/styles.css` so `.scene-stage` uses CSS custom property `--scene-aspect` (default `1 / 1`, dynamically set from `bgAsset.width / bgAsset.height` in `apps/web/src/main.ts`).
    *   Update `apps/web/src/card-renderer.ts` (`1080x1350` 4:5 share card) to reserve a clean `1:1` / aspect-aware scene framing area (`object-fit: cover` inside a taller stage or padded frame matching `bgAsset` ratio) so square `1:1` art is not cropped by 50%.
    *   Support configurable `window.__ZEROSTORY_PACK_BASE__` (default `"."`) so the shared Virtual Preview Mount server can serve `apps/web/dist-shell` from memory against any headless `dist/` directory.
    *   Move `packages/harness/src/playwright-smoke.ts` into `apps/web/src/smoke-runner.ts` and move `playwright` out of `packages/harness/package.json` into `apps/web/package.json`.

### 6. Stateless CLI (`zerostory`), Bounded `--json` Contract & Portable `SKILL.md`

*   **Commands (all stateless, defaulting `[worldDir]` to `process.cwd()`):**
    *   `zerostory init [dir] [--template minimal|lighthouse]` — scaffolds a valid Git-tracked world directory (`world.json`, starter storylet, placeholder `1:1` SVG, `.gitignore`).
    *   `zerostory schema <world|storylet|locale|identity|manifest|diagnostics|all> --json` — exports live JSON Schema directly from Zod v4 (`z.toJSONSchema()`) with `sourceSchemaVersion` and `runtimeSchemaVersion`.
    *   `zerostory validate [worldDir] [--stage world|draft|assets|i18n|release] [--only static,dedup,i18n,media] [--chunk <id>] [--storylet <id>] [--locale <lang>] [--limit 50|--all] [--strict] [--json]` — fast (<500ms) deterministic validation including wired Unicode-safe TF-IDF dedup (`\p{L}\p{N}` / `Intl.Segmenter`) and media checks.
    *   `zerostory i18n diff [worldDir] [--locale <lang>] [--update-lock] [--json]` — computes SHA-256 hashes of default-locale source strings against `.zerostory-i18n.lock.json` and secondary locale files, reporting exact `missingKeys`, `staleKeys`, and `orphanedKeys` per chunk/locale.
    *   `zerostory simulate [worldDir] [--runs 250] [--seed 1] [--report] [--limit 50|--all] [--json]` — runs seeded Monte Carlo simulation, writes `report.json` + `report.html`, and emits structured `BridgeBrief` repair directives and `ReplayTrace` payloads.
    *   `zerostory replay [worldDir] --seed <n> [--strategy <name>] [--choices <id,id,...>] [--json]` — deterministic single-run playthrough debugger outputting per-turn state, matched storylet, and predicate evaluations.
    *   `zerostory inspect [worldDir] --id <storylet|ending|flag|item|bgTag> --json` — 1-hop producer/consumer graph lookup with source file paths.
    *   `zerostory generate <avatars|identity> [worldDir] [--json]` — deterministic build-time pre-generators for static DiceBear SVG avatar packs and `identity-pool.json`.
    *   `zerostory build [worldDir] [--out <dir>] [--with-web] [--web-out <dir>] [--json]` — compiles headless World Pack (or separate `dist-web/` when `--with-web` is set), validating output path confinement before cleaning.
    *   `zerostory preview [worldDir] [--port 4174] [--no-open]` — starts the Virtual Preview Mount server over `dist/` (auto-building if needed).
    *   `zerostory studio [dir] [--port 4173] [--no-open]` — starts the stateless path-driven local Studio dashboard over `[dir]` (single world dir or directory containing multiple world folders).
    *   `zerostory skills install [--target <path>] [--harness agents|claude|codex|all]` — installs/updates the thin canonical `SKILL.md` and checks CLI/skill version alignment.
    *   `zerostory doctor [worldDir] --json` — verifies runtime environment, bundled preview/Studio assets (`import.meta.dir`), world schema versions, and optional Playwright availability.
*   **Strict `--json` Envelope & Exit Codes:**
    *   `stdout` emits only one JSON object: `{ ok: boolean, command: string, cliVersion: string, sourceSchemaVersion: number, runtimeSchemaVersion: number, worldDir: string, worldHash?: string, summary: { errorCount: number, warningCount: number, countsByCode: Record<string, number>, totalDiagnostics: number, truncated: boolean }, diagnostics: Diagnostic[], nextWork?: NextWorkItem[], data?: unknown }`.
    *   `Diagnostic`: `{ severity: "error" | "warning", code: string, tier: 1 | 2 | 3, file?: string, pointer?: string, entityId?: string, chunkId?: string, locale?: string, message: string, hint?: string, replayTrace?: ReplayTrace }`.
    *   `stderr` carries only human progress/debug messages; exit codes are strictly `0` (pass / warnings unless `--strict`), `1` (validation/simulation gate failure), and `2` (CLI usage, missing path, or I/O error).
*   **Thin Portable `SKILL.md` (`skills/zerostory/SKILL.md`):** Kept under ~100 lines, describing only the deterministic workflow loop (`init` -> `schema --json` -> edit small files -> `validate --json` -> `i18n diff --json` -> `simulate --json` -> `build --json`), narrative craft invariants, and CLI version stamp—never duplicating Zod field lists in Markdown prose.

### 7. Stateless Local Studio Security, Concurrency & Live Staleness

*   **Path-Driven Discovery:** `zerostory studio [dir]` accepts either a single world directory (containing `world.json`) or a parent directory of worlds (reusing directory scanning without any `~/.zerostory` registry). Resolves `apps/web/dist-shell` and `apps/studio/ui/build` relative to `import.meta.dir`.
*   **Optimistic Concurrency for Editable `world.json`:**
    *   `GET /api/projects/:slug/world` returns `{ world, etag: sha256Hex, filePath }` (and `ETag` HTTP header).
    *   `PUT /api/projects/:slug/world` requires `If-Match` (or body `baseEtag`), validates against `WorldSourceConfigSchema`, rejects with `409 Conflict` + current disk payload if the file changed since load, and writes atomically via temp-file + `renameSync`.
    *   All storylets, locales, and assets remain strictly read-only in Studio.
*   **Filesystem Watching & Staleness Channel:** Replace LLM `/ws/runs` with a lightweight SSE/WebSocket event stream (`/api/projects/:slug/events`) powered by a debounced watcher (250ms, ignoring `dist/`, `.git/`, `node_modules/`, `report.html`) emitting `source_changed`, `build_completed`, and `validation_completed`, comparing source input hash against `dist/manifest.json` so Studio displays an explicit "Build Stale" banner whenever an external agent edits files.
*   **Security Hardening:**
    *   Every filesystem read, zip entry, and static preview serve resolves via `lstatSync` (rejecting symlinks) and `realpathSync` checked against `canonicalRoot + path.sep`.
    *   Studio spawns a **separate ephemeral loopback origin** (e.g., `127.0.0.1:<ephemeralPort>`) with strict `Content-Security-Policy` headers to host `/preview/*` and `/report` inside sandboxed iframes, completely isolating untrusted world HTML/SVG from Studio's `zerostory_session` cookie and `PUT /api/projects/:slug/world` API.
    *   Replace synchronous `readFileSync` + `fflate.zipSync` in `/export` with asynchronous streaming zip (`fflate.Zip` chunked into a Web `ReadableStream`), offering both `?target=pack` (headless World Pack) and `?target=web` (virtual-overlaid playable web zip).

## Alternatives Considered

### Alternative A: Keep Built-in LLM Forge and Studio Chat Alongside External Agents

*   **Pros**: Preserves one-click Studio generation and unattended local Ollama/vLLM builds without installing an external agent CLI.
*   **Cons**: Forces maintaining two parallel authoring systems (internal prompts, JSON-repair loops, `.zerostory-cache` checkpoints, provider settings, and Studio chat) that constantly drift whenever schemas or asset types evolve, and duplicates capabilities external coding agents already handle better.
*   **Reason for Rejection**: Rejected by author: ZeroStory core should be 100% deterministic with zero LLM code; future offline player-feedback automation can drive the same deterministic CLI via a headless agent or separate external worker.

### Alternative B: Build an MCP Server as the Primary Agent Interface in v1

*   **Pros**: Works inside sandboxed chat clients that lack local shell and file-editing access, and exposes typed tools over JSON-RPC.
*   **Cons**: Adds MCP server lifecycle management, per-harness configuration drift, and upfront tool-schema context-window overhead across Claude Code, Antigravity, Pi, and Codex—all of which already excel at editing local files and running shell commands.
*   **Reason for Rejection**: Rejected by author: all target agent harnesses have native local file and shell access, making plain Git files + deterministic `--json` CLI + thin `SKILL.md` simpler and more token-efficient in v1.

### Alternative C: Move All Worlds and Config into a Global `~/.zerostory` Registry

*   **Pros**: Launching Studio or CLI from any directory automatically discovers previously linked worlds across repositories.
*   **Cons**: Introduces hidden machine-global state outside Git, breaks on duplicate slugs across repos and Git worktrees, accumulates stale moved/deleted paths, creates concurrent write races, complicates CI/sandbox isolation, and offers little value once LLM provider keys in `.env` are removed.
*   **Reason for Rejection**: Rejected by author: worlds live in normal Git directories alongside custom web UIs, and stateless path-driven CLI and Studio (`zerostory build [dir]`, `zerostory studio [dir]`) avoid global state and collision bugs.

### Alternative D: Keep Split `recipe.json` + `bible.json`, Hand-Wired `*Key`/`locales/en/`, and `active-world-compiler.ts`

*   **Pros**: Source files mirror compiled runtime `dist/` closely, and soft-archiving phases/stats avoids deleting entries manually.
*   **Cons**: External agents burn roughly 2× tokens keeping split logic and default-locale strings synchronized, dual metadata (`recipe` vs. `bible`) drifts, and 701 lines of compile-time predicate rewriting (`ALWAYS_FALSE_PREDICATE`) hide bugs instead of failing fast when Git already handles history and rollback.
*   **Reason for Rejection**: Rejected by author: unified `world.json` with per-storylet files and co-located default-locale prose reduces agent edits and key-mismatch errors while deleting `active-world-compiler.ts` complexity.

### Alternative E: Keep the Deterministic Procedural SVG Scene Generator (`procedural-vector.ts`)

*   **Pros**: Generates placeholder scene art automatically from `SceneSpec` JSON with zero external art tools.
*   **Cons**: Visual quality is poor, adds 17 KB+ of rigid motif/biome code and dead schema enums, and does not fit creators using real raster or custom SVG art in custom web UIs.
*   **Reason for Rejection**: Rejected by author: procedural SVG quality is unacceptable; creators and external agents supply SVG or raster image files directly, with ZeroStory validating and sanitizing them.

### Alternative F: Keep `apps/web` Bundled in Default Builds or Apply Only a Minimal `2:1` Patch

*   **Pros**: Smaller short-term refactor diff across `exporter.ts`, `apps/web`, and `packages/harness`.
*   **Cons**: Pollutes World Packs with unwanted HTML/JS/CSS, prevents non-Bun custom web frontends from importing raw `.ts` workspace `@zerostory/engine`, breaks `ChunkLoader` on PNG/JPEG assets, crops `1:1` scene art by 50% on result cards, and forces Playwright onto headless CLI installs.
*   **Reason for Rejection**: Rejected by author: default builds must emit a clean zero-JS headless World Pack consumable via compiled ESM `@zerostory/engine`, with `1:1`-capable framing and Playwright decoupled into `apps/web`.

### Alternative G: Make Studio Strictly Read-Only (No `world.json` Editing)

*   **Pros**: Eliminates all Studio write endpoints and concurrent-edit conflict handling.
*   **Cons**: Forces creators to edit structured stats, axes, endings, and media settings manually in JSON or through an agent even for minor tweaks while inspecting coverage and previews in Studio.
*   **Reason for Rejection**: Rejected by author: Studio keeps an editable form specifically for `world.json` (world recipe/config), guarded by ETag/`409 Conflict` optimistic concurrency, while storylets, locales, and assets remain read-only.

### Alternative H: Delete DiceBear Avatars and `@faker-js/faker` Identity Compiler Completely

*   **Pros**: Removes `@dicebear/*` and `@faker-js/faker` dependencies entirely.
*   **Cons**: Removes useful zero-LLM deterministic generators for quickly bootstrapping character avatar sets and multi-country persona pools before custom art is commissioned.
*   **Reason for Rejection**: Rejected by author: both are kept as deterministic CLI/build-time pre-generators outputting static assets (`assets/avatars/*.svg`, `identity-pool.json`) using the exact same contract as agent/artist-supplied packs.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Isolation:**
    *   Reject all symlinks (`lstatSync().isSymbolicLink()`) and enforce canonical `realpathSync` + `root + path.sep` containment in every source reader, asset bundler, `rmSync` build-output cleaner, Studio `/export` zip streamer, and Virtual Preview Mount server.
    *   Isolate Studio `/preview/*` and `/report` on a separate ephemeral loopback origin with strict CSP (`frame-ancestors http://127.0.0.1:<studioPort>`) so untrusted HTML/SVG inside a cloned world cannot access the `zerostory_session` cookie or call `PUT /api/projects/:slug/world`.
    *   Maintain strict `svg-sanitizer.ts` allowlists blocking `<script>`, `on*` event handlers, `javascript:` URLs, external `href`/`url()`, and `<foreignObject>`, emitting explicit warnings for stripped elements.
*   **Performance & Agent Token Economics:**
    *   `zerostory validate --json` must complete in `< 500ms` on a 150-storylet world.
    *   CLI `--json` responses cap `diagnostics` at 50 items by default (`--limit`), keeping standard error outputs under ~4K tokens to prevent agent context-window compaction loops.
    *   `@zerostory/engine` retains zero runtime dependencies and stays within `< 20 KB` gzipped JS when bundled with `apps/web`.
    *   Studio `/export` streams zip archives asynchronously without buffering entire raster/audio `dist/` trees in memory.
*   **Compatibility & Rollout:**
    *   Runtime `SCHEMA_VERSION` bumps from `2` to `3`; `GameSession.init()` detects older saved states and returns `hydrationStatus: "reset_world_changed"` instead of crashing.
    *   `packages/schema` and `packages/engine` publish standard ESM `.js` + `.d.ts` compatible with Node, Bun, Vite, Next.js, SvelteKit, and browser bundlers; `packages/cli` and `apps/studio` target Bun `>= 1.2`.
    *   `worlds/lighthouse-test` ships as a complete deterministic Git-tracked reference world; legacy `.zerostory-cache` directories are ignored with a clear `zerostory doctor` notice if detected.

--------------------------------------------------------------------------------

### Additional Resources

*   Synthesized 7-lens Goldfish brainstorm brief (concepts_brief.md)
*   [ZeroStory v1 Design Doc](./zerostory-v1/design.md) — Original ZeroStory v1 architecture
*   [README.md](../../README.md) — Current workspace overview and scripts

### Future Improvements

*   **Thin MCP Wrapper Over `zerostory` CLI:** If shell-less cloud/desktop agent harnesses become a primary target, wrap the exact `--json` CLI subcommands behind an optional MCP server package without changing core.
*   **Audio Playback Runtime & Optional Deterministic SFX Plugin:** Once a web/custom UI audio playback contract is designed, add optional BGM/SFX playback helpers to `@zerostory/engine` (or an add-on package) and an optional seeded SFX CLI plugin (`zzfx`/PCM `.wav`) writing into the already-reserved `assets/audio/` slot.
*   **Offline Player-Feedback Updater:** Build an optional external CI/cron automation script that feeds anonymized player telemetry into a headless agent harness (`claude -p`, Pi CLI, Codex CLI) driving `zerostory validate` / `simulate` / `build` to propose Git PRs.
*   **Migrate `worlds/island-7-days` to Full Committed Git Source:** After `worlds/lighthouse-test` proves the v2 workflow end-to-end, author and commit the full 150-storylet `worlds/island-7-days` source tree using an external agent and `skills/zerostory/SKILL.md`.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

All changes are enumerated below in one unified list grouped by package/area (no implementation code; schemas and API signatures only).

### Target Files to Delete, Create, and Modify

#### 1. Root Workspace Configuration & Documentation

1.  `package.json` (**Modify**)
    *   **Type / Scope**: Bun Workspace Configuration
    *   **Proposed Changes**: Remove `forge` script; update `typecheck` to remove `packages/forge` and include `packages/compiler` and `packages/cli`; add `build:packages` (compiling `@zerostory/schema` and `@zerostory/engine` ESM + `.d.ts`), `zerostory` (invoking `packages/cli/src/cli.ts`), and `smoke:web` (running `apps/web` Playwright smoke); update `harness` and `studio` scripts to route through the unified CLI/new entrypoints.
2.  `.gitignore` (**Modify**)
    *   **Type / Scope**: Git Configuration
    *   **Proposed Changes**: Ignore compiled package `dist/` folders (`packages/*/dist`, `worlds/*/dist`, `worlds/*/dist-web`, `worlds/*/report.html`, `worlds/*/report.json`) while ensuring committed source trees under `worlds/*` (`world.json`, `storylets/`, `locales/`, `assets/`) are tracked.
3.  `README.md` (**Modify**)
    *   **Type / Scope**: Root Documentation
    *   **Proposed Changes**: Rewrite quick start, architecture diagram, CLI reference, and custom Web UI integration guide around the 100% deterministic workflow (`zerostory` CLI, `skills/zerostory/SKILL.md`, headless World Pack + `@zerostory/engine` ESM usage, stateless `zerostory studio [dir]`, `1:1` scene art default, and `1080x1350` card dimensions).

#### 2. `packages/forge` (Retire Entire Package)

4.  `packages/forge/` — **Delete entire directory** (all 26 files):
    *   `packages/forge/package.json`, `packages/forge/tsconfig.json`, `packages/forge/src/index.ts`, `packages/forge/src/cli.ts`
    *   LLM & checkpoint modules deleted permanently: `packages/forge/src/llm-client.ts`, `packages/forge/src/prompts.ts`, `packages/forge/src/pipeline.ts`, `packages/forge/src/translator.ts`, `packages/forge/src/chat-assistant.ts`, `packages/forge/src/env-store.ts`, `packages/forge/src/run-logger.ts`, `packages/forge/src/checkpoint-store.ts`, `packages/forge/src/stage-artifacts.ts`, `packages/forge/src/impact-planner.ts`, `packages/forge/src/active-world-compiler.ts`
    *   Procedural SVG modules deleted permanently: `packages/forge/src/scene-art/procedural-vector.ts`, `packages/forge/src/scene-art/motifs.ts`, `packages/forge/src/scene-art/local-pack.ts`, `packages/forge/src/scene-art/types.ts`
    *   Deterministic modules rehomed into `packages/compiler` (listed in §6 below): `exporter.ts`, `svg-sanitizer.ts`, `asset-pack.ts`, `avatar-pack.ts`, `identity-compiler.ts`
    *   Obsolete tests deleted (deterministic coverage migrated to `packages/compiler/tests/`): `packages/forge/tests/active-world-compiler.test.ts`, `packages/forge/tests/chat-stream.test.ts`, `packages/forge/tests/forge.test.ts`, `packages/forge/tests/impact-planner.test.ts`, `packages/forge/tests/mock-llm.ts`

#### 3. `packages/schema` (`@zerostory/schema`)

5.  `packages/schema/package.json` (**Modify**)
    *   **Type / Scope**: Publishable Package Manifest
    *   **Proposed Changes**: Remove `"private": true`; configure ESM `exports` pointing to compiled `./dist/index.js` and `./dist/index.d.ts` (with dev/source conditions for workspace testing); add `build` script emitting ESM + declarations; keep `zod` (`^4.0.0`) as the sole dependency.
6.  `packages/schema/tsconfig.json` & `packages/schema/tsconfig.build.json` (**Modify / Create**)
    *   **Type / Scope**: TypeScript Build Config
    *   **Proposed Changes**: Add declaration emit config (`declaration: true`, `emitDeclarationOnly` or full JS+`.d.ts` emit to `dist/`) for external consumers.
7.  `packages/schema/src/world.ts` (**Modify**)
    *   **Type / Scope**: Runtime World Pack & Core Contracts
    *   **Proposed Changes**: Bump `SCHEMA_VERSION` from `2` to `3`. Replace `AssetManifestEntrySchema` with discriminated union `kind: "image"` (`format: "svg" | "webp" | "png" | "jpeg"`, `width`, `height`, `bytes`, `sha256`, `pixelated?`) and `kind: "audio"` (`format: "mp3" | "ogg" | "wav"`, `bytes`, `sha256`, `loop?`). Add optional `audioTag` to `StoryletSchema` and `EndingSchema`. Add `enableProseTokens: boolean` and `defaultSceneAspect: { width, height }` to `WorldManifestSchema`. Remove legacy `WorldRecipeSchema`, `RecipeStatSchema`, `WorldBibleSchema`, `OutlineItemSchema`, and `BgTagBriefSchema` (replaced by `source.ts`).
8.  `packages/schema/src/source.ts` (**Create**)
    *   **Type / Scope**: Canonical Git Source Schemas
    *   **Proposed Changes**: Define `SOURCE_SCHEMA_VERSION = 1`, `WorldSourceConfigSchema` (`world.json`: `slug`, `defaultLocale`, `locales`, `title`, `uiLabels`, `chunkStrategy`, `ticksPerPhase`, `maxPhase`, `chunks`, `stats`, `axes`, `endings` with inline text, `fallbackEndingId`, `archetypes` with inline text, `palette?`, `media` defaulting scene aspect to `1:1`, `qa`, `avatar?`, `identity?`, `authorNotes?`), `StoryletSourceSchema` (inline `title`, `body`, `actions[].label`, `actions[].outcomeText`, optional `audioTag`), and `I18nLockSchema` (`.zerostory-i18n.lock.json`).
9.  `packages/schema/src/scene.ts` (**Modify**)
    *   **Type / Scope**: Asset Pack Licensing & Media Config Schema
    *   **Proposed Changes**: Delete `SceneBiomeSchema`, `SceneTimeOfDaySchema`, `SceneWeatherSchema`, `SceneLightingSchema`, `SceneMotifSchema`, and `SceneSpecSchema`. Keep `AssetPackLicenseSchema`; widen `AssetPackManifestSchema` `format` to `"svg" | "webp" | "png" | "jpeg"`; add `SceneMediaConfigSchema` (`aspectWidth`, `aspectHeight`, `aspectTolerance`, byte/element caps).
10. `packages/schema/src/avatar.ts` (**Modify**)
    *   **Type / Scope**: Avatar Config & Static Manifest Schema
    *   **Proposed Changes**: Replace `AvatarAssetManifestSchema` discriminated union with one unified static pack schema (`format: "svg" | "webp" | "png" | "jpeg"`, `width`, `height`, `pixelated`, `entries`). Widen `AvatarPackManifestSchema.format` from `z.literal("webp")` to `"svg" | "webp" | "png" | "jpeg"`. Update `AvatarConfigSchema` so `generator?: { kind: "dicebear", styleId, seed, variants }` configures build/CLI-time pre-generation into `assets/avatars/` alongside direct `packPath`.
11. `packages/schema/src/identity.ts` (**Modify**)
    *   **Type / Scope**: Locale-Agnostic Identity Pool Schema
    *   **Proposed Changes**: Remove hardcoded `"en"` locale checks inside `IdentityPoolCountrySchema.superRefine` and `IdentityPoolSchema.superRefine`; validate instead that all provided locale arrays within each country/jobs record share equal length and non-empty strings (anchored to the first/reference locale or world `defaultLocale`).
12. `packages/schema/src/events.ts` (**Modify**)
    *   **Type / Scope**: Diagnostics, CLI Envelope & Deterministic Studio Events
    *   **Proposed Changes**: Delete `LlmTraceMessageSchema`, `ProviderConfigSchema`, `StudioSettingsSchema`, and LLM variants of `PipelineEventSchema` (`llm_stream`, `llm_metrics`, `inner_gate`). Extend `HarnessDiagnosticSchema` with optional `file`, `pointer`, `entityId`, and `hint`. Add `CliJsonEnvelopeSchema`, `NextWorkItemSchema` (wrapping `BridgeBriefSchema`, missing assets, and stale i18n keys), and deterministic `StudioEventSchema` (`source_changed`, `validation_completed`, `simulation_completed`, `build_completed`).
13. `packages/schema/src/index.ts` (**Modify**)
    *   **Type / Scope**: Barrel Exports
    *   **Proposed Changes**: Export `source.ts`, remove deleted procedural/LLM exports, and expose a named `SCHEMA_REGISTRY` map for `zerostory schema <target> --json` (`z.toJSONSchema()`).
14. `packages/schema/tests/schema.test.ts` (**Modify**)
    *   **Type / Scope**: Unit Tests
    *   **Proposed Changes**: Update tests for `SCHEMA_VERSION = 3`, `WorldSourceConfigSchema`, `StoryletSourceSchema`, discriminated `AssetManifestEntrySchema` (`image` + `audio`), unified static `AvatarAssetManifestSchema`, locale-agnostic `IdentityPoolSchema`, and Zod v4 `z.toJSONSchema()` generation.

#### 4. `packages/engine` (`@zerostory/engine`)

15. `packages/engine/package.json`, `packages/engine/tsconfig.json`, `packages/engine/tsconfig.build.json` (**Modify / Create**)
    *   **Type / Scope**: Publishable Zero-Dependency ESM Package
    *   **Proposed Changes**: Remove `"private": true`; move `@zerostory/schema` to `peerDependencies`/`devDependencies` (type-only imports verified with `verbatimModuleSyntax` so zero runtime dependencies ship); configure ESM `./dist/index.js` + `./dist/index.d.ts` exports and `build` script.
16. `packages/engine/src/chunk-loader.ts` (**Modify**)
    *   **Type / Scope**: Asset & Chunk Loader
    *   **Proposed Changes**: Fix `prefetchSvg` and `getAssetSvg` to positive-match `asset.kind === "image" && asset.format === "svg"` only (never fetching raster or audio files as text). Add `createFetchFetcher(baseUrl)` helper defaulting to `globalThis.fetch` and expose format-agnostic `getAssetEntry(tag)` / `getAudioAsset(tag)` accessors.
17. `packages/engine/src/session.ts` (**Modify**)
    *   **Type / Scope**: Core QBN Session & Custom-HUD View
    *   **Proposed Changes**: Remove hardcoded EN/TH fallback labels (`"Day"`/`"วันที่"`, `"Turn"`/`"ตา"`, `"KEY MILESTONES"`/`"เหตุการณ์สำคัญ"`). Add `createGameSession({ packUrl, fetcher?, router?, seed?, preferredLocale? })` convenience entrypoint. Extend `SessionView` with `hydrationStatus` (`"fresh" | "restored" | "reset_world_changed" | "invalid"`), `turnDelta` (stat/axis diffs and added/removed flags, items, milestones), `axes: StatView[]`, `inventory: string[]`, `milestones: string[]`, and optional `audioTag`/`audioAsset` on `StoryletView` and `EndingView`.
18. `packages/engine/src/avatar-resolver.ts` (**Modify**)
    *   **Type / Scope**: Static Avatar Pack Resolution
    *   **Proposed Changes**: Add deterministic `resolveAvatarAssetPath(avatarState, avatarAssetManifest)` resolving `${ageStage}_${mood}` (or seeded variant slot) -> `${mood}` -> `"default"` onto the unified static `AvatarAssetManifest`, replacing client-side JS bundle assumptions.
19. `packages/engine/src/identity-resolver.ts` (**Modify**)
    *   **Type / Scope**: Locale-Agnostic Persona Resolver
    *   **Proposed Changes**: Replace hardcoded `"en"` fallback in `resolvePersonaView` with `defaultLocale` parameter (falling back to the first available locale key in the pool).
20. `packages/engine/src/index.ts` (**Modify**)
    *   **Type / Scope**: Barrel Exports
    *   **Proposed Changes**: Export `createGameSession`, `createFetchFetcher`, `resolveAvatarAssetPath`, and new HUD view types (`TurnDelta`, `HydrationStatus`).
21. `packages/engine/tests/engine.test.ts` & `packages/engine/tests/fixtures/mini-island/**` (**Modify**)
    *   **Type / Scope**: Engine Unit & Fixture Tests
    *   **Proposed Changes**: Upgrade fixture manifest/chunks to `SCHEMA_VERSION = 3` (including a PNG/WebP and reserved audio entry to prove `ChunkLoader` never text-fetches non-SVG binaries); add unit tests for `createGameSession`, `hydrationStatus`, `turnDelta`, `axes`/`inventory`/`milestones`, locale-agnostic persona resolution, and static avatar resolution.

#### 5. `packages/harness` (`@zerostory/harness`)

22. `packages/harness/package.json` (**Modify**)
    *   **Type / Scope**: Pure Headless QA Package Manifest
    *   **Proposed Changes**: Remove `playwright` dependency completely so `@zerostory/harness` has zero browser dependencies.
23. `packages/harness/src/playwright-smoke.ts` (**Delete**)
    *   **Type / Scope**: Browser Smoke Runner
    *   **Proposed Changes**: Delete from `@zerostory/harness` (rehomed to `apps/web/src/smoke-runner.ts`).
24. `packages/harness/src/dedup.ts` (**Modify**)
    *   **Type / Scope**: Unicode-Safe TF-IDF Deduplicator
    *   **Proposed Changes**: Replace ASCII+Thai regex stripping with Unicode property escapes (`\p{L}\p{N}`) and `Intl.Segmenter` word segmentation so all languages (EN, TH, JA, ZH, KO, ES, etc.) tokenize accurately; emit structured `HarnessDiagnostic` items with duplicate storylet IDs and similarity scores.
25. `packages/harness/src/i18n-qa.ts` (**Modify**)
    *   **Type / Scope**: Locale-Agnostic i18n QA
    *   **Proposed Changes**: Anchor parity checks to `manifest.defaultLocale` instead of hardcoded `"en"`. Move Thai script-ratio checks and mobile character budgets (`title: 60`, `label: 48`, `body: 320/360`) behind explicit opt-in profile options (warnings by default for headless custom-UI worlds, strict under `mobile-compact` profile). Honor `manifest.enableProseTokens` automatically.
26. `packages/harness/src/static-validator.ts` (**Modify**)
    *   **Type / Scope**: Static Graph & Provenance Validator
    *   **Proposed Changes**: Accept optional `SourceProvenanceMap` to attach repo-relative `file`, `pointer`, and actionable `hint` to every diagnostic; validate optional `audioTag` references against `manifest.assets` (`kind: "audio"`); add 1-hop `inspectEntity(bundle, id)` helper returning producer/consumer edges for `zerostory inspect`.
27. `packages/harness/src/monte-carlo.ts` (**Modify**)
    *   **Type / Scope**: Seeded Simulator & Single-Run Replayer
    *   **Proposed Changes**: Export deterministic `replayRun(bundle, { seed, strategy, choices })` returning turn-by-turn state/storylet/predicate trace for `zerostory replay`, and ensure `BridgeBrief` diagnostics carry actionable hints.
28. `packages/harness/src/report-html.ts` (**Modify**)
    *   **Type / Scope**: Coverage Heatmap HTML + JSON Reporter
    *   **Proposed Changes**: Export `buildCoverageReportData()` alongside `generateCoverageReportHtml()` so CLI and Studio persist machine-readable `report.json` alongside `report.html`.
29. `packages/harness/src/cli.ts` (**Delete**)
    *   **Type / Scope**: Legacy Harness CLI
    *   **Proposed Changes**: Delete standalone harness argv parser (superseded by unified `packages/cli` `zerostory validate` / `simulate` / `replay` / `inspect`).
30. `packages/harness/src/index.ts` & `packages/harness/tests/harness.test.ts` (**Modify**)
    *   **Type / Scope**: Exports & Verification Tests
    *   **Proposed Changes**: Remove `runPlaywrightSmoke` exports; export `replayRun`, `inspectEntity`, `buildCoverageReportData`, and updated `dedup`/`i18n-qa` helpers; add tests covering Unicode dedup, locale-agnostic i18n QA, `enableProseTokens`, `replayRun`, `inspectEntity`, and provenance mapping.

#### 6. `packages/compiler` (`@zerostory/compiler` — New Deterministic Core Package)

31. `packages/compiler/package.json`, `packages/compiler/tsconfig.json` (**Create**)
    *   **Type / Scope**: Deterministic Compiler Package Config
    *   **Proposed Changes**: Depend on `@zerostory/schema`, `@zerostory/engine`, `@zerostory/harness`, `fast-xml-parser`, `@dicebear/core`, `@dicebear/open-peeps`, `@dicebear/notionists`, and `@faker-js/faker` (all strictly deterministic build-time tools; zero LLM or Playwright deps).
32. `packages/compiler/src/fs-security.ts` (**Create**)
    *   **Type / Scope**: Filesystem Confinement & Atomic Write Utilities
    *   **Proposed Changes**: Provide `confinePath(rootDir, relPath)` using `lstatSync` (rejecting symlinks) and `realpathSync` checked against `canonicalRoot + path.sep`, `assertSafeCleanTarget(worldDir, outDir)` preventing unsafe `rmSync` deletions, and `writeFileAtomic(path, content)` via temp-file + `renameSync`.
33. `packages/compiler/src/source-loader.ts` (**Create**)
    *   **Type / Scope**: Canonical Git World Loader & Prose Splitter
    *   **Proposed Changes**: Load and validate `world.json`, `storylets/<chunkId>/<id>.json`, secondary `locales/<lang>/*.json`, optional `identity-pool.json`, and `assets/` from `[worldDir]`. Split co-located default-locale prose into runtime `chunks/*.json` + `locales/<defaultLocale>/*.json`, infer chunk `loadTrigger`/`prefetchNext`, generate `SourceProvenanceMap`, and compute deterministic source content hash.
34. `packages/compiler/src/media/image-probe.ts` (**Create**)
    *   **Type / Scope**: Pure-TS Binary Image & Audio Header Validator
    *   **Proposed Changes**: Inspect magic bytes and parse real `(width, height)` for PNG (`IHDR`), WebP (`VP8`/`VP8L`/`VP8X`), and JPEG (`SOF0`/`SOF2`), plus validate `.mp3`/`.ogg`/`.wav` headers and byte caps with zero native dependencies.
35. `packages/compiler/src/media/svg-sanitizer.ts` (**Create — refactored from `packages/forge/src/svg-sanitizer.ts`**)
    *   **Type / Scope**: SVG Sanitizer with Explicit Diagnostics
    *   **Proposed Changes**: Preserve strict `fast-xml-parser` XSS allowlist, read intrinsic `viewBox`/`width`/`height`, support configurable byte/element budgets from `world.json`, and return explicit `warnings[]` listing every stripped tag or attribute rather than dropping silently.
36. `packages/compiler/src/media/asset-bundler.ts` (**Create — refactored from `asset-pack.ts` & `avatar-pack.ts`**)
    *   **Type / Scope**: Direct Scene, Avatar & Audio Asset Loader
    *   **Proposed Changes**: Discover direct files in `assets/scenes/`, `assets/avatars/`, and `assets/audio/` (with optional `pack.json` manifest support), enforce `fs-security.ts` confinement, validate scene aspect ratio against `world.json` `media.sceneAspect` (default `1:1` ± tolerance), and build `SCHEMA_VERSION = 3` `AssetManifestEntry` and unified static `AvatarAssetManifest` records with SHA-256 hashes and byte metrics.
37. `packages/compiler/src/generators/dicebear-avatars.ts` (**Create**)
    *   **Type / Scope**: Deterministic Build-Time DiceBear Pre-Generator
    *   **Proposed Changes**: Render static sanitized SVG character assets for active `(ageStage, mood)` combinations (and optional variant count) using `@dicebear/core` + `@dicebear/open-peeps` / `@dicebear/notionists` into `<worldDir>/assets/avatars/` and emit `<worldDir>/assets/avatars/pack.json`.
38. `packages/compiler/src/generators/identity-pool.ts` (**Create — refactored from `packages/forge/src/identity-compiler.ts`**)
    *   **Type / Scope**: Deterministic Identity Pool Pre-Generator
    *   **Proposed Changes**: Generate plain `<worldDir>/identity-pool.json` using seeded `@faker-js/faker` for the locales configured in `world.json`, removing the hardcoded `"en"`/`"th"` requirement while preserving direct agent/creator editability.
39. `packages/compiler/src/i18n-diff.ts` (**Create**)
    *   **Type / Scope**: Incremental Translation Diff Engine
    *   **Proposed Changes**: Hash current default-locale projected keys, compare against `.zerostory-i18n.lock.json` and each secondary `locales/<lang>/*.json`, report `missingKeys`, `staleKeys`, and `orphanedKeys` per file/locale, and support `--update-lock`.
40. `packages/compiler/src/exporter.ts` (**Create — refactored from `packages/forge/src/exporter.ts`**)
    *   **Type / Scope**: Headless World Pack & Opt-in Web Exporter
    *   **Proposed Changes**: Emit zero-JS headless World Packs (`manifest.json`, `chunks/*.json`, `locales/<lang>/*.json`, `assets/*`, optional `assets/identity-pool.json`) by default with zero dependency on `apps/web/dist-shell`. When `withWebShell` is explicitly requested, write into a separate output directory (`webOutDir`, default `dist-web/`) overlaying prebuilt `apps/web/dist-shell` resolved via explicit `shellDir` (never `process.cwd()`). Validate `assertSafeCleanTarget` before cleaning output directories.
41. `packages/compiler/src/preview-server.ts` (**Create**)
    *   **Type / Scope**: Shared Virtual Preview Mount Server
    *   **Proposed Changes**: Provide `createVirtualPreviewServer({ distDir, shellDir, host, port, cspHeader? })` serving `distDir` data/assets (strictly confined via `fs-security.ts`) and virtually overlaying `shellDir` (`index.html` with runtime OG metadata & `window.__ZEROSTORY_PACK_BASE__`, `app.js`, `app.css`) in memory. Reused by `zerostory preview`, Studio isolated preview origin, and `apps/web` Playwright smoke tests.
42. `packages/compiler/src/scaffold.ts` (**Create**)
    *   **Type / Scope**: World Scaffolding Utility
    *   **Proposed Changes**: Implement `initWorld(targetDir, { template })` generating a minimal valid Git-tracked world (`world.json`, starter storylets, `1:1` placeholder SVG, `.gitignore`) with zero LLM dependencies.
43. `packages/compiler/src/index.ts` & `packages/compiler/tests/*.test.ts` (**Create**)
    *   **Type / Scope**: Compiler Exports & Unit/Integration Tests
    *   **Proposed Changes**: Export all compiler APIs; add tests for source loading/prose splitting, provenance pointers, pure-TS PNG/WebP/JPEG header probing, SVG sanitizer warnings, symlink/traversal rejection, `i18n diff`, DiceBear static SVG pre-generation, identity pool generation, headless vs. `--with-web` export, and Virtual Preview Mount serving.

#### 7. `packages/cli` (`zerostory` CLI) & Portable Agent Skill

44. `packages/cli/package.json` & `packages/cli/tsconfig.json` (**Create**)
    *   **Type / Scope**: Standalone CLI Package (`bin: { zerostory: "./src/cli.ts" }`)
    *   **Proposed Changes**: Depend on `@zerostory/schema`, `@zerostory/engine`, `@zerostory/harness`, `@zerostory/compiler`, and `@zerostory/studio` (server launch); declare package `files` bundling `skills/zerostory/SKILL.md` and prebuilt UI assets for global installation via `bun add -g` / `bunx`.
45. `packages/cli/src/cli.ts` (**Create**)
    *   **Type / Scope**: Main Stateless CLI Dispatcher
    *   **Proposed Changes**: Parse commands (`init`, `schema`, `validate`, `i18n diff`, `simulate`, `replay`, `inspect`, `generate`, `build`, `preview`, `studio`, `skills install`, `doctor`), default `[worldDir]` to `process.cwd()`, enforce strict `stdout` JSON envelope vs. `stderr` logs, apply `--limit 50` / `--all` diagnostic truncation, and enforce exit codes `0` / `1` / `2`.
46. `packages/cli/src/commands/*.ts` (**Create**: `init.ts`, `schema.ts`, `validate.ts`, `i18n.ts`, `simulate.ts`, `replay.ts`, `inspect.ts`, `generate.ts`, `build.ts`, `preview.ts`, `studio.ts`, `skills.ts`, `doctor.ts`)
    *   **Type / Scope**: Individual Deterministic Command Modules
    *   **Proposed Changes**: Implement each subcommand as a thin adapter over `@zerostory/compiler`, `@zerostory/harness`, and `@zerostory/schema`, resolving bundled `apps/web/dist-shell`, `apps/studio/ui/build`, and `skills/zerostory/SKILL.md` relative to `import.meta.dir`.
47. `packages/cli/tests/cli.test.ts` (**Create**)
    *   **Type / Scope**: CLI End-to-End & Contract Tests
    *   **Proposed Changes**: Test every subcommand's `--json` envelope schema, exit codes (`0`, `1`, `2`), `--limit` truncation, `schema --json` output, `skills install`, and execution from a temporary directory outside the monorepo (verifying `import.meta.dir` asset resolution).
48. `skills/zerostory/SKILL.md` (**Create**)
    *   **Type / Scope**: Thin Portable Agent Skill (<100 lines)
    *   **Proposed Changes**: Document the deterministic authoring loop (`init` -> `schema --json` -> edit `world.json` & `storylets/<chunkId>/<id>.json` -> `validate --json` -> `i18n diff --json` -> `simulate --json` -> `build --json`), media conventions (`1:1` default, direct SVG/raster/audio, optional `generate avatars|identity`), and CLI version stamp without hand-copying Zod field schemas.

#### 8. `apps/web` (`@zerostory/web` — Opt-In Preview & Export Shell)

49. `apps/web/package.json` (**Modify**)
    *   **Type / Scope**: Web Shell Package Manifest
    *   **Proposed Changes**: Remove `@dicebear/core`, `@dicebear/open-peeps`, and `@dicebear/notionists` (moved to `@zerostory/compiler`); move `playwright` dev/optional dependency here for `apps/web` smoke tests; add `smoke` script.
50. `apps/web/src/avatars/notionists.ts`, `apps/web/src/avatars/open-peeps.ts`, `apps/web/src/avatars/types.ts` (**Delete**)
    *   **Type / Scope**: Legacy Runtime DiceBear Bundles
    *   **Proposed Changes**: Delete runtime avatar JS bundles (avatars are now unified static SVG/raster assets in `assets/avatars/`).
51. `apps/web/build.ts` (**Modify**)
    *   **Type / Scope**: Static Shell Bundler
    *   **Proposed Changes**: Remove `dist-avatars/*.js` DiceBear bundling loop; retain `< 20 KB` gzipped JS budget check for `apps/web/dist-shell/app.js`.
52. `apps/web/src/main.ts` (**Modify**)
    *   **Type / Scope**: Preview Shell Runtime
    *   **Proposed Changes**: Read configurable `window.__ZEROSTORY_PACK_BASE__` (default `"."`); use `createGameSession` and static `resolveAvatarAssetPath` (rendering static `<img src=...>` or sanitized inline SVG without dynamic `import("./assets/avatar-pack.js")`); set CSS `--scene-aspect` dynamically from `bgAsset.width / bgAsset.height`; remove hardcoded EN/TH mood/age label tuples (read from locale keys with neutral fallbacks).
53. `apps/web/src/styles.css` (**Modify**)
    *   **Type / Scope**: Preview Shell Styling
    *   **Proposed Changes**: Replace hardcoded `.scene-stage { aspect-ratio: 2 / 1; }` with `aspect-ratio: var(--scene-aspect, 1 / 1);` and ensure responsive framing for `1:1`, `16:9`, and `9:16` scene images.
54. `apps/web/src/card-renderer.ts` (**Modify**)
    *   **Type / Scope**: `1080x1350` Canvas Result Card Renderer
    *   **Proposed Changes**: Update scene band layout to frame `1:1` (and arbitrary aspect-ratio) scene art cleanly without 50% vertical center-cropping, and render static SVG/raster avatars via `Image` instead of dynamic JS DiceBear modules.
55. `apps/web/src/smoke-runner.ts` (**Create — migrated from `packages/harness/src/playwright-smoke.ts`**) & `apps/web/tests/smoke.test.ts` (**Modify**)
    *   **Type / Scope**: Browser Smoke Verification
    *   **Proposed Changes**: Mount headless World Packs through `@zerostory/compiler`'s `createVirtualPreviewServer` (closing path-traversal gaps), verify `1:1` scene rendering, static avatar display, locale switching, and `1080x1350` PNG card export.

#### 9. `apps/studio` (`@zerostory/studio` — Stateless Local Dashboard)

56. `apps/studio/package.json` (**Modify**)
    *   **Type / Scope**: Studio Package Manifest
    *   **Proposed Changes**: Replace `@zerostory/forge` dependency with `@zerostory/compiler` and `@zerostory/harness`.
57. `apps/studio/server/index.ts` (**Modify**)
    *   **Type / Scope**: Stateless Studio Server Bootstrap
    *   **Proposed Changes**: Accept target `rootDir` (`[dir]` from `zerostory studio [dir]`, defaulting to `process.cwd()`), resolve `uiBuildDir` and `shellDir` relative to `import.meta.dir`, start the separate ephemeral loopback **Isolated Preview/Report Server** (via `createVirtualPreviewServer` + strict CSP), and print a clear local recovery hint for the per-launch `launchSecret` URL.
58. `apps/studio/server/routes.ts` (**Modify**)
    *   **Type / Scope**: Hardened Deterministic Studio HTTP API
    *   **Proposed Changes**: Delete `/api/settings`, `/api/provider/models`, `/api/provider/test`, `/api/projects/:slug/runs*` (LLM forge), `/api/projects/:slug/chat*`, `/api/projects/:slug/stages*`, `/api/projects/:slug/plan`, and `/api/avatars/:style.js`. Implement:
        *   Path-driven world discovery (single `world.json` dir or parent folder of worlds, no `~/.zerostory` registry).
        *   `GET /api/projects/:slug/world` (returns `world.json` + SHA-256 `etag` + staleness flag vs. `dist/manifest.json`).
        *   `PUT /api/projects/:slug/world` (validates `WorldSourceConfigSchema`, requires `If-Match` / `baseEtag`, returns `409 Conflict` with latest disk state on mismatch, writes atomically).
        *   `POST /api/projects/:slug/validate`, `/simulate`, `/build` (triggers deterministic `@zerostory/compiler` + `@zerostory/harness` runs).
        *   `GET /api/projects/:slug/export?target=pack|web` (asynchronous streaming zip with `fs-security.ts` symlink rejection & `realpathSync` confinement).
        *   `GET /api/projects/:slug/preview-url` & `/report-url` pointing the UI iframe to the isolated ephemeral loopback origin.
59. `apps/studio/server/ws.ts` (**Modify**)
    *   **Type / Scope**: Debounced File Watcher & Deterministic Event Stream
    *   **Proposed Changes**: Replace LLM `RunEventHub` with a debounced (250ms) filesystem watcher ignoring `dist/`, `.git/`, `node_modules/`, `report.html`, and `report.json`, broadcasting `source_changed`, `validation_completed`, `simulation_completed`, and `build_completed` events.
60. `apps/studio/ui/src/routes/settings/+page.svelte`, `apps/studio/ui/src/routes/projects/[slug]/run/+page.svelte`, `apps/studio/ui/src/lib/components/WorldChatDrawer.svelte` (**Delete**)
    *   **Type / Scope**: Obsolete LLM / Chat Studio UI
    *   **Proposed Changes**: Delete Provider Settings page, Forge LLM Run streaming page, and Studio AI Chat drawer.
61. `apps/studio/ui/src/lib/api.ts`, `apps/studio/ui/src/lib/stores/workspace.svelte.ts`, `apps/studio/ui/src/routes/+layout.svelte`, `apps/studio/ui/src/routes/+page.svelte` (**Modify**)
    *   **Type / Scope**: Studio Navigation & Workspace Store
    *   **Proposed Changes**: Remove `GET /api/settings`, LLM model footer card, and chat drawer state; surface current target directory path, live source-staleness badges, deterministic Validate/Simulate/Build triggers, and actionable empty-state / auth-recovery notices.
62. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (**Modify**)
    *   **Type / Scope**: Editable `world.json` Form
    *   **Proposed Changes**: Bind directly to `GET`/`PUT /api/projects/:slug/world` with `ETag`/`If-Match`; handle `409 Conflict` by displaying a conflict banner with reload action; edit stats, axes, phases, endings, locales, `1:1`/custom media aspect ratio, and DiceBear/identity generator config; remove LLM prompt/exemplar inputs.
63. `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte` & `apps/studio/ui/src/routes/projects/[slug]/coverage/+page.svelte` (**Modify**)
    *   **Type / Scope**: Isolated Virtual Preview, State Debugger & Coverage Views
    *   **Proposed Changes**: Render preview and coverage report iframes from the isolated loopback origin; read available locales dynamically from `manifest.locales` (remove hardcoded `"en" | "th"` toggle); update scene thumbnails from hardcoded `"Compiled Scenes (2:1)"` to dynamic `bgAsset` aspect ratios (default `1:1`); add Headless World Pack vs. Playable Web Bundle export buttons and copyable CLI diagnostics.
64. `apps/studio/tests/server.test.ts` (**Modify**)
    *   **Type / Scope**: Studio Server Security & Concurrency Tests
    *   **Proposed Changes**: Replace Forge/Chat/Settings tests with tests verifying ETag `409 Conflict` protection on `PUT /world`, symlink rejection on `/export` and preview, separate preview origin isolation, streaming zip export (`pack` vs. `web`), and path-driven startup outside repo cwd.

#### 10. Reference Worlds (`worlds/`)

65. `worlds/lighthouse-test/` (**Modify / Create**)
    *   **Type / Scope**: Committed Deterministic Reference World
    *   **Proposed Changes**: Replace LLM-era `worlds/lighthouse-test/recipe.json` with a complete Git-tracked deterministic world (`world.json`, 12 storylets in `storylets/night_1/*.json` and `storylets/night_2/*.json` with co-located English prose, `locales/th/*.json`, `assets/scenes/*.svg` in `1:1`, deterministic `assets/avatars/` static pack, and `identity-pool.json`) that passes `zerostory validate`, `simulate`, `build`, and `apps/web` Playwright smoke with zero LLM calls.
66. `worlds/island-7-days/recipe.json` & `worlds/mountain-shrine/**` (**Modify / Delete**)
    *   **Type / Scope**: Legacy World Cleanup
    *   **Proposed Changes**: Convert `worlds/island-7-days/recipe.json` to a starter `world.json` (marked clearly as starter config awaiting external-agent authoring) and remove generated build/transcript leftovers under `worlds/mountain-shrine/` (or convert its config to `world.json` without stale generated `report.html`/`transcripts/`).

### Verification Plan

*   **Compilation & Package Builds**:
    *   `bun run build:packages` — compiles `@zerostory/schema` and `@zerostory/engine` to ESM `.js` + `.d.ts` and verifies `@zerostory/engine`'s published manifest has zero runtime dependencies.
    *   `bun run build:web` — builds `apps/web/dist-shell/` and enforces the `< 20 KB` gzipped JS budget.
    *   `bun run build:studio` — builds Studio SvelteKit static UI.
*   **Typechecking & Static Analysis**:
    *   `bun run typecheck` — passes across `packages/schema`, `packages/engine`, `packages/harness`, `packages/compiler`, `packages/cli`, `apps/web`, and `apps/studio` (server + `svelte-check`).
    *   `bun run lint` — `bunx biome check .` passes with zero warnings/errors.
*   **Unit & Integration Tests**:
    *   `bun test` — runs all tests across `schema`, `engine`, `harness`, `compiler`, `cli`, and `studio` (targeting >= 85% branch coverage on new compiler, header-probe, security-confinement, and CLI modules).
    *   Verify zero remaining references to `LlmClient`, `OPENAI_API_KEY`, `active-world-compiler`, `procedural-vector`, or `.zerostory-cache` in source code.
*   **End-to-End Deterministic CLI & Browser Smoke**:
    *   Run `zerostory validate worlds/lighthouse-test --json`, `zerostory i18n diff worlds/lighthouse-test --json`, `zerostory simulate worlds/lighthouse-test --json`, and `zerostory build worlds/lighthouse-test --json` from `/tmp` (proving `cwd`-independence and valid `stdout`-only JSON envelopes with exit code `0`).
    *   Verify `worlds/lighthouse-test/dist/` contains zero `.html`, `.js`, or `.css` files (pure zero-JS headless World Pack).
    *   Run `bun run smoke:web` (Playwright smoke over Virtual Preview Mount against headless `worlds/lighthouse-test/dist/`) verifying `1:1` scene framing, static avatars, locale switching, and `1080x1350` PNG result card generation.
    *   Verify `zerostory skills install --target /tmp/test-skills` installs `SKILL.md` cleanly and `zerostory doctor worlds/lighthouse-test --json` passes.

--------------------------------------------------------------------------------

*Drafted with EGM*
