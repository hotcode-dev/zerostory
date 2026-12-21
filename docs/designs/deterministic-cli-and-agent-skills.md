# Deterministic ZeroStory Engine, CLI, Agent Skills, and Studio Refactor

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-21

--------------------------------------------------------------------------------

## Overview

ZeroStory is a local-first Quality-Based Narrative (QBN) game framework that compiles branching storylet worlds into static, chunked, data-only **World Packs** (JSON and static media assets, with optional web shell output) for deterministic gameplay and zero runtime LLM cost.

This design specifies ZeroStory v2 as a clean-slate breaking release with **no backwards compatibility** for v1 `recipe.json`, `.zerostory-cache`, `SCHEMA_VERSION = 2` packs, or v1 `localStorage` saves. All internal LLM generation (`packages/forge`), Studio chat, `.env` API-key management, procedural SVG scene generation, checkpoint-archive rewriting (`packages/forge/src/active-world-compiler.ts`), and repo-local LLM settings/cache state (`.zerostory/settings.json`, `.zerostory-cache/`) will be removed. Six packages will be published publicly under `@zerostory/*` (`schema`, `engine`, `harness`, `compiler`, `studio`, and `cli` providing the `zerostory` binary), paired with the portable `skills/zerostory/SKILL.md` guide and the opt-in `apps/web` preview shell. External agent harnesses (Claude Code, Antigravity, Pi, Codex, and others) author and edit plain Git-tracked world files while ZeroStory validates, simulates, sanitizes assets, and compiles headless World Packs for custom Web UIs and HUDs.

## The Problem

ZeroStory v1 couples two conflicting responsibilities inside one monorepo:

1.  **Internal LLM orchestration:** `packages/forge` owns OpenAI-compatible HTTP calls, prompt templates, sequential stage generation, translation runners, `.zerostory-cache` checkpoint snapshots, and a Studio chat assistant. Maintaining this internal AI orchestration duplicates capabilities that external coding agents provide (multi-file editing, subagent fan-out, diff review, user-managed model billing, and image generation via external tools) and creates prompt/schema drift whenever the narrative format evolves.
2.  **No Git-native source format:** Existing worlds under `worlds/` contain only generation-era `recipe.json` files (`themePrompt`, `enExemplars`, `thExemplars`, `targetStorylets`). Storylets, bibles, scenes, and translations lived only inside `.zerostory-cache` checkpoint blobs, paired with `packages/forge/src/active-world-compiler.ts` (701 lines) predicate rewriting designed to avoid regenerating LLM checkpoints. External agents cannot author, diff, or version-control worlds directly in Git.
3.  **Coupled output and packaging boundaries for custom Web UIs:** `exportStaticWorld` requires `apps/web/dist-shell` and mixes `apps/web` HTML/JS/CSS (plus runtime browser DiceBear JS wrappers) into `dist/`. `@zerostory/engine` and `@zerostory/schema` are marked `private: true` with raw `.ts` `workspace:*` exports, `ChunkLoader` (`packages/engine/src/chunk-loader.ts`) treats every non-`webp` asset as UTF-8 SVG text, scene art is hardcoded to `2:1` in preview/gallery/card CSS and code, procedural SVG scene generation uses a fixed motif vocabulary that cannot match arbitrary custom art styles, and `packages/harness/package.json` declares a runtime dependency on `playwright`.
4.  **Local security and global-path hazards:** Current Studio and exporter routes assume repo-local `worlds/<slug>/` paths, resolve `apps/web/dist-shell` from `process.cwd()`, follow symlinks during `/export`, omit trailing-separator `realpathSync` checks in `/preview/*`, compare `Host`/`Origin` without ports, allow missing `Origin` on mutating endpoints, and serve preview HTML/SVG in the same origin as authenticated Studio APIs.

## Goals

*   **Zero internal LLM code:** Remove OpenAI-compatible LLM clients, prompt templates, sequential forge pipelines, built-in translation runners, `.env` provider key storage, Studio Forge/Chat UI, `packages/forge/src/active-world-compiler.ts`, and procedural SVG scene generation (`packages/forge/src/scene-art/procedural-vector.ts`, `motifs.ts`, `local-pack.ts`).
*   **No backwards compatibility burden:** Ship v2 as a clean-slate breaking release (`SOURCE_SCHEMA_VERSION = 1`, `SCHEMA_VERSION = 3`) without shims for v1 `recipe.json`, `.zerostory-cache`, `SCHEMA_VERSION = 2` packs, or v1 `localStorage` saves.
*   **Agent-agnostic Git authoring:** Let external agent harnesses with local file and shell access author, translate, validate, simulate, and build worlds using Git-tracked files (`world.json`, `storylets/<chunkId>/<id>.json`, `locales/<lang>/`, `.zerostory-i18n/<locale>.lock.json`, `identity-pool.json`, and `assets/`), guided by `skills/zerostory/SKILL.md` and `zerostory schema --json`.
*   **Bounded deterministic CLI feedback:** Provide a path-driven `zerostory` CLI (CWD-first, no `~/.zerostory` global registry) returning `stdout` JSON envelopes with file paths, JSON Pointers, bounded diagnostic counts, deterministic exit codes, per-locale `zerostory i18n diff --json`, `Intl.Segmenter` TF-IDF deduplication, and seeded Monte Carlo simulation/replay (`validate`, `simulate`, `replay`, `inspect`) targeting `< 500ms` validation on a 150-storylet world.
*   **Headless World Packs and six public packages:** Emit only `manifest.json`, `chunks/*.json`, `locales/<lang>/*.json`, and validated/sanitized `assets/*` from `zerostory build`. Publish `@zerostory/schema`, `@zerostory/engine` (zero runtime dependencies), `@zerostory/harness`, `@zerostory/compiler`, `@zerostory/studio` (owning `ui/build/`), and `@zerostory/cli` (`zerostory`) as public ESM packages supporting both workspace and global `bun add -g` / `bunx` installs.
*   **Static media assets, `1:1` default, and reserved audio slot:** Accept SVG, WebP, PNG, and JPEG assets defaulting to `1:1`, validated via pure-TS binary header probing and SVG sanitization diagnostics. Restrict `ChunkLoader` text fetches to SVGs only. Reserve `kind: "audio"` in `manifest.assets` (`.mp3`/`.ogg`/`.wav` magic-byte checks + `audioTag` references) for upcoming audio playback. Keep DiceBear and `@faker-js/faker` as lazily imported CLI pre-generators writing static files.
*   **Decoupled preview shell with localized chrome and `1080×1920` result cards:** Mount `apps/web` over headless World Packs via one shared virtual-overlay server for `zerostory preview`, Studio Preview, and `apps/web` Playwright smoke tests (removing `playwright` from `@zerostory/harness` and root `package.json`). Migrate hardcoded EN/TH chrome strings in `apps/web/src/main.ts` to `ui.*` locale keys. Update `apps/web/src/card-renderer.ts` to `1080×1920` (9:16) with a full-bleed `1080×1080` scene stage.
*   **Hardened local Studio with distinct preview host:** Keep `apps/studio` as a path-driven local dashboard with whole-file RFC 9110 `ETag`/`If-Match` (`412 Precondition Failed`) `world.json` editing, SSE file-staleness watching, symlink-confined `fflate.zipSync` export, and a second cookie-free loopback host (`localhost:<previewPort>`) serving `/preview/:slug/*` and `/report/:slug`.
*   **Committed deterministic reference world:** Replace `worlds/lighthouse-test/recipe.json` with a Git-tracked deterministic reference world (`1:1` assets) so unit tests, Studio, `apps/web` preview, and documented CLI workflows in `skills/zerostory/SKILL.md` run with zero LLM calls.

## Non-Goals

*   Backwards compatibility with v1 `recipe.json`, `.zerostory-cache`, `SCHEMA_VERSION = 2` packs, or v1 `localStorage` saves.
*   Built-in LLM API calling, prompt orchestration, automated LLM translation, or a Studio AI chat drawer.
*   A global `~/.zerostory` linked-world registry or `.env` provider secret store.
*   An MCP server in v2.
*   Procedural SVG scene art generation (`SceneSpec` / `procedural-vector.ts`) or native image resizing/cropping dependencies (such as `sharp`).
*   Procedural music/audio synthesis, audio mixing, or runtime audio playback engine in v2 (v2 reserves the static `manifest.assets` `kind: "audio"` slot and `audioTag` references only).
*   Compile-time phase/stat soft-archiving (`active-world-compiler.ts` predicate rewriting).
*   Editable storylet, locale, or asset forms inside Studio (authored in Git via external agents or editors).
*   Runtime per-player LLM generation or hosted backend services.

## Open Questions

None.

## Critical User Journeys (CUJs)

### CUJ 1: External Agent Authoring and Iterative Repair Loop

*   **Given:** A creator has installed the public `zerostory` CLI (via `bun add -g @zerostory/cli`, `bunx`, or workspace script) and `skills/zerostory/SKILL.md` in a Git repository and opens Claude Code, Antigravity, Pi, or Codex.
*   **When:** The agent runs `zerostory init`, inspects live schemas via `zerostory schema <target> --json`, writes `world.json`, per-storylet files (`storylets/<chunkId>/<id>.json`), `1:1` scene assets, and secondary-locale translations (`locales/<lang>/`), then runs `zerostory validate --json`, `zerostory i18n diff --json`, `zerostory simulate --json`, and `zerostory build --json`.
*   **Then:** Each validation or simulation check finishes deterministically with parseable `stdout` JSON containing exact source file paths, JSON Pointers, bounded diagnostic counts, and repair hints (including `BridgeBrief` reachability gaps, duplicate pairs, missing/stale translation keys, SVG sanitization warnings, or dimension mismatches). Once gates pass, `zerostory build` emits a data-only headless World Pack in `dist/`.

### CUJ 2: Frontend Developer Embedding the Headless World Pack into a Custom Web UI/HUD

*   **Given:** A compiled headless World Pack (`manifest.json`, `chunks/`, `locales/`, `assets/`) copied or built via `zerostory build --out ../web/public/world` into a React, Next.js, SvelteKit, Vite, or plain HTML application that installs `@zerostory/engine` and `@zerostory/schema`.
*   **When:** The frontend initializes a game session with a pack URL using the default `globalThis.fetch` loader, restores an optional saved `GameState` from `zerostory:save:<slug>`, renders custom HUD components from `SessionView` (stats, axes, inventory, milestones, `1:1` or custom-aspect scene asset metadata, turn-over-turn deltas), and submits player choices via `GameSession.choose` / `ActionRouter` (`packages/engine/src/router.ts`).
*   **Then:** `@zerostory/engine` loads as compiled ESM with `.d.ts` types and zero runtime dependencies, never fetches raster or audio assets as UTF-8 text, reports explicit save-hydration status (`fresh` | `restored` | `reset_world_changed` | `invalid`), and runs deterministic transitions without pulling in `apps/web` HTML/CSS/JS or hardcoded EN/TH UI strings.

### CUJ 3: Creator Inspecting, Editing `world.json`, and Previewing in Local Studio

*   **Given:** A local Git world directory containing `world.json`, source storylets, locales, and assets, while an external coding agent may also edit files in the same directory.
*   **When:** The creator runs `zerostory studio [dir]` from any terminal directory, opens the printed `/auth?token=<launchSecret>` URL, edits world settings in the `world.json` form, triggers `Validate` / `Simulate` / `Build`, inspects the Coverage Heatmap and diagnostics, previews the game on the cookie-free `localhost:<previewPort>` iframe host, and exports a zip bundle.
*   **Then:** Studio resolves its own bundled `ui/build/` via `import.meta.dir`, enforces symlink and `realpathSync` confinement, isolates preview and report content on `localhost:<previewPort>` (keeping real same-origin `fetch()`, untainted Canvas export, and `localStorage` save testing), detects concurrent edits to `world.json` via quoted RFC 9110 `ETag`/`412 Precondition Failed`, emits SSE `source_changed` staleness notices when files change on disk, and returns a confined `fflate.zipSync` archive for either a headless World Pack or a playable web bundle.

### CUJ 4: Deterministic Avatar & Identity Pre-Generation Alongside Agent-Supplied Packs

*   **Given:** A world directory whose `world.json` configures character avatars and optional persona identities.
*   **When:** The creator or agent runs `zerostory generate avatars` / `zerostory generate identity` to populate static DiceBear SVG character assets (`assets/avatars/`) and `identity-pool.json`—or replaces either with artist/agent-supplied SVG/raster avatar assets and hand-edited `identity-pool.json`—and runs `zerostory build`.
*   **Then:** Both pre-generated packs and agent-supplied packs conform to the same static asset and manifest contract, producing a data-only headless World Pack with verified asset dimensions, sanitized SVGs, and deterministic persona/avatar resolution across configured locales.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Package Dependency Topology

Remove `packages/forge`. All six toolchain packages drop `"private": true` and publish ESM builds (`.js` + `.d.ts`) publicly under `@zerostory/*` with `"files": ["dist"]` (plus `"ui/build"` in `@zerostory/studio` and `"assets"` in `@zerostory/cli`). `@zerostory/cli` (`zerostory`) imports `@zerostory/studio` dynamically inside `commands/studio.ts` so headless CLI commands do not load Studio server modules at startup.

```text
packages/schema (@zerostory/schema)         [Public ESM + .d.ts, Zod v4 only, files: ["dist"]]
   ^         ^              ^
   |         |              |
packages/engine             |               [Public ESM + .d.ts, zero runtime deps, files: ["dist"]]
(@zerostory/engine)         |
   ^         ^              |
   |         |              |
apps/web   packages/harness |               [Public ESM + .d.ts, headless QA, NO Playwright, files: ["dist"]]
(opt-in    (@zerostory/harness)
 shell +      ^             |
 Playwright)  |             |
              +---+   +-----+
                  |   |
        packages/compiler (@zerostory/compiler)  [Public ESM + .d.ts, files: ["dist"],
                  ^                               FS source loader, prose splitter, sanitizer,
                  |                               header probe, lazy optional DiceBear/Faker,
         +--------+--------+                      exporter, virtual preview server]
         |                 |
  packages/cli ·····> apps/studio                [Both public ESM + .d.ts; one-way dynamic import
  (@zerostory/cli,      (@zerostory/studio)       from cli -> studio on `studio` command;
   bin: zerostory,       files: ["dist",          studio owns ui/build; cli stages only
   files: ["dist",        "ui/build"])            SKILL.md + apps/web/dist-shell]
    "assets"])
```

*   **`@zerostory/schema`:** Exports source schemas (`SOURCE_SCHEMA_VERSION = 1`), runtime World Pack schemas (`SCHEMA_VERSION = 3`), engine state/predicate/router contracts, diagnostic/CLI envelope schemas, and `SCHEMA_REGISTRY` for `z.toJSONSchema()`. Removes LLM/provider/stage-stream types (`ProviderConfigSchema`, `StudioSettingsSchema`, `LlmTraceMessageSchema`, `PipelineEventSchema`), procedural SVG enums (`SceneSpecSchema`, `SceneBiomeSchema`, `SceneMotifSchema`, `SceneArtConfigSchema`), dead `AssetPackManifestSchema`, and non-recursive depth-2 predicate wrappers (`Depth1PredicateSchema`, `Depth2PredicateSchema`, `BoundedPredicateSchema`).
*   **`@zerostory/engine`:** Pure TypeScript QBN runtime compiled to ESM `.js` + `.d.ts` with `@zerostory/schema` in `devDependencies` and optional `peerDependencies` (type-only imports enforced via `verbatimModuleSyntax` so zero runtime dependencies ship; note TypeScript consumers reading `.d.ts` files that reference `@zerostory/schema` types must install `@zerostory/schema`). Retains `ActionRouter` (`packages/engine/src/router.ts`) and extends existing `isValidGameState()` / `deserializeState()` in `packages/engine/src/state-store.ts`.
*   **`@zerostory/harness`:** Headless verification engine (static graph checks, `Intl.Segmenter` Unicode TF-IDF dedup, seeded Monte Carlo simulator with `BridgeBrief` & `ReplayTrace`, locale-agnostic i18n QA, HTML + JSON report generator, markdown transcript exporter). Removes `playwright` and moves `playwright-smoke.ts` to `apps/web/src/smoke-runner.ts`. Rehomes `loadWorldBundleFromDir` into `packages/harness/src/bundle-loader.ts`.
*   **`@zerostory/compiler`:** Moves deterministic build tooling from `packages/forge`: canonical Git source loader (rehoming `buildChunkTrigger` from `packages/forge/src/exporter.ts`), prose splitter with `SourceProvenanceMap`, per-locale `i18n diff`, SVG sanitizer with `<!DOCTYPE`/depth rejection and warning diagnostics, pure-TS PNG/WebP/JPEG/audio header validator, path-confined filesystem/atomic-write utilities (refactored from `packages/forge/src/asset-pack.ts`), asset bundler (superseding `asset-pack.ts`, `avatar-pack.ts`, and `packages/forge/src/scene-art/local-pack.ts`), lazy `optionalDependencies` DiceBear/Faker pre-generators, headless + `--with-web` exporter, and the shared Virtual Preview Mount server.
*   **`@zerostory/studio`:** Public path-driven local dashboard package (`"engines": { "bun": ">=1.2" }`, `"files": ["dist", "ui/build"]`) exporting `startStudioServer`. Serves Studio APIs on `127.0.0.1:<studioPort>` and preview/report routes on a cookie-free second loopback host (`localhost:<previewPort>`).
*   **`@zerostory/cli` (`zerostory`):** Public CLI package (`"bin": { "zerostory": "./dist/cli.js" }`, `"engines": { "bun": ">=1.2" }`, `"files": ["dist", "assets"]`). Its `scripts/stage-assets.ts` (`prepack`) copies `skills/zerostory/SKILL.md` and `apps/web/dist-shell/` into `packages/cli/assets/`. A single asset-resolver helper checks `path.resolve(import.meta.dir, "../assets/...")` first (packaged install) and falls back to the monorepo sibling path during workspace development.
*   **`apps/web`:** Opt-in preview and `--with-web` static shell (`private: true`; built into `dist-shell/` and staged by `@zerostory/cli`). Owns Playwright smoke tests and removes v1 `@dicebear/*` browser wrapper modules.

### 2. Canonical Git-Tracked World Source Format

Replace `.zerostory-cache` checkpoints and duplicated `recipe.json` + `bible.json` with a normalized, line-diffable Git source layout:

```text
<worldDir>/
├── world.json                       # Single config file (SOURCE_SCHEMA_VERSION = 1)
├── storylets/
│   ├── global/                      # Optional reserved chunkId (excluded from world.json chunks[])
│   │   └── g01_intro_event.json
│   └── <chunkId>/
│       ├── s01_storm_watch.json     # Atomic storylet logic + inline default-locale prose
│       └── s02_fog_horn.json
├── locales/                         # Optional secondary-language overlays (non-default locales only)
│   └── th/
│       ├── global.json              # Flat Record<string, string>
│       └── <chunkId>.json           # Flat Record<string, string>
├── .zerostory-i18n/                 # Git-tracked per-locale source hash snapshots
│   └── th.lock.json                 # { version: 1, locale: "th", hashes: Record<string, string> }
├── identity-pool.json               # Optional Git-tracked deterministic or agent-authored persona pool
├── assets/
│   ├── scenes/                      # Static SVG/WebP/PNG/JPEG keyed by filename stem (<bgTag>.<ext>)
│   │   ├── lantern_room.svg
│   │   └── cliff_storm.webp
│   ├── avatars/                     # DiceBear pre-generated OR agent-supplied static pack
│   │   ├── pack.json                # Source AvatarPackManifest (optional if default.<ext> exists)
│   │   └── *.svg | *.webp | *.png | *.jpeg
│   └── audio/                       # Optional static .mp3/.ogg/.wav keyed by stem (<audioTag>.<ext>)
├── dist/                            # Gitignored compiled headless World Pack
└── dist-web/                        # Gitignored opt-in playable bundle (`zerostory build --with-web`)
```

Identifier and tag validation rules (enforced in Zod schemas):

*   **Locale tags (`defaultLocale`, `locales[]`, `locales/<lang>/`):** BCP-47 subset matching `/^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|-[0-9]{3})?$/`.
*   **Entity IDs (`slug`, `chunkId`, `storylet.id`, `action.id`, `stat.id`, `axis.id`, `ending.id`, `archetype.id`, `milestone.id`, `item.id`):** `/^[a-z0-9][a-z0-9_-]{0,63}$/`.
*   **Asset tags (`bgTag`, `audioTag`):** `/^[a-z0-9][a-z0-9_-]{0,63}$/`. Duplicate filename stems within the same folder (e.g., `foo.svg` and `foo.webp`) or across `assets/scenes/` and `assets/audio/` fail validation because both compile into the unified `manifest.assets` map.
*   **`locales` array invariant:** `world.json`'s `locales` **includes** `defaultLocale` (deduplicated, non-empty). Having a `locales/<defaultLocale>/` directory on disk fails validation (`LOCALE_DEFAULT_OVERLAY_CONFLICT`).
*   **Reserved `chunkId`:** `global` maps to `GlobalChunk.globalStorylets` (always eligible regardless of active chunk) and is disallowed inside `world.json`'s `chunks[]`. `initialChunkId` defaults to `chunks[0].id`.
*   **Git tracking:** `world.json`, `storylets/`, `locales/`, `.zerostory-i18n/`, `identity-pool.json`, and `assets/` are tracked in Git. `dist/`, `dist-web/`, `report.html`, and `report.json` are ignored in `.gitignore`.

#### `world.json` (`WorldSourceConfigSchema`, `sourceSchemaVersion: 1`)

*   `stats` are player resources displayed as primary meters (`health`, `fuel`, `sanity`); `axes` are bipolar/personality spectrum metrics (`caution`, `mercy`, `resolve`). Both validate `min <= initial <= max`.
*   `LoadTrigger` reuses `Predicate` (`packages/schema/src/predicate.ts`: recursive comparison/flag/item/and/or/not tree over `stats`, `axes`, `flags`, `inventory`, `phase`, `turn`). `Effect` (`packages/schema/src/predicate.ts`) defines `add_stat`, `set_stat`, `add_axis`, `set_flag`, `clear_flag`, `add_item`, `remove_item`, `add_milestone`, and `advance_phase`.
*   `AvatarMoodRule` (`{ id: string; condition: Predicate; priority: number }`) and `AvatarAgeStage` (`{ id: string; minPhase: number; maxPhase: number }`) are retained from `packages/schema/src/avatar.ts`.

```ts
interface WorldSourceConfig {
  sourceSchemaVersion: 1;
  slug: string;
  defaultLocale: string;          // Must be included in `locales`
  locales: string[];              // Includes defaultLocale, e.g. ["en", "th"]
  title: string;                  // Default-locale world title -> ui.world_title
  allowFreeText?: boolean;        // Default false; true warns unless a custom ActionRouter is provided
  uiLabels?: Record<string, string>; // Default-locale overrides (keys must start with "ui.")
  chunkStrategy: "by_phase" | "by_day" | "by_chapter" | "by_region" | "single";
  ticksPerPhase: number;          // Ticks per phase before advancing phase toward maxPhase
  maxPhase: number;
  chunks: Array<{                 // Ordered; "global" is reserved and excluded here
    id: string;
    loadTrigger?: LoadTrigger;    // Predicate; inferred via buildChunkTrigger() when omitted
    prefetchNext?: boolean | string[]; // Default true (projects to next chunkId array; false -> [])
  }>;
  stats: Array<{ id: string; label: string; initial: number; min: number; max: number }>;
  axes: Array<{ id: string; label: string; initial: number; min: number; max: number }>;
  milestones?: Array<{ id: string; label: string }>; // Projects to m.<id>
  items?: Array<{ id: string; label: string }>;      // Projects to item.<id> (optional labels; raw ID fallback)
  endings: Array<{
    id: string;
    title: string;
    epilogue: string;
    category: "rescue" | "secret" | "death"; // winRate = (rescue + secret) / totalRuns
    secret?: boolean;             // Exempts secret endings from BridgeBrief unreachable warnings
    condition: Predicate;         // Projects to EndingSchema.trigger
    priority: number;
    bgTag: string;
    audioTag?: string;
    archetypeId?: string;
  }>;
  fallbackEndingId: string;
  archetypes: Array<{
    id: string;
    title: string;
    priority: number;             // Higher wins; array order breaks ties
    condition?: Predicate;        // Omitted condition acts as fallback
  }>;
  palette?: string[];
  media?: {
    sceneAspect: { width: number; height: number; tolerance: number }; // Default { 1, 1, 0.05 }; relative tolerance
    pixelated?: boolean;          // Default false; sets pixelated rendering for scene assets
    maxSvgBytes: number;          // Default 32768 (32 KB)
    maxSvgElements: number;       // Default 300
    maxRasterBytes: number;       // Default 524288 (512 KB)
    maxImageDimension: number;    // Default 4096 px (width or height)
    maxImagePixels: number;       // Default 16777216 (4096 * 4096)
    maxAudioBytes: number;        // Default 5242880 (5 MB)
  };
  qa?: {
    winRateBand?: [number, number]; // Gate threshold; omission logs advisory stats only
    maxEndingShare?: number;        // Gate threshold for non-secret endings
    i18nProfile?: "generic" | "mobile-compact"; // Default "generic"
    dedupThreshold?: number;        // Default 0.78
    localeRules?: Record<string, { maxTitleChars?: number; maxLabelChars?: number; maxBodyChars?: number; checkScriptRatio?: boolean }>;
  };
  avatar?: {
    moodRules: AvatarMoodRule[];
    ageStages: AvatarAgeStage[];
    defaultMood: string;
    packPath?: string;            // Default "assets/avatars"
    generator?: { kind: "dicebear"; styleId: "open-peeps" | "notionists"; seed: string; variants?: number }; // Used only by explicit `zerostory generate avatars`, never implicitly by `build`
  };
  identity?: {
    weighting?: "uniform" | "population"; // Default "population"
    countries?: string[];         // ISO 3166-1 alpha-2 codes from COUNTRY_CATALOG (default all)
    enableProseTokens?: boolean;  // Default false; enables {{persona.name|city|job|country}}
  };
  authorNotes?: string;           // Freeform metadata for external skills; ignored by engine/worldHash
}
```

Removes generation-era, English-hardcoded, and soft-archiving fields (`themePrompt`, `enExemplars`, `thExemplars`, `labelEn`, `targetStorylets`, `targetEndings`, `archivedPhases`, `phaseOrder`, `archivePolicy`).

#### Per-Storylet Source Files (`StoryletSourceSchema`)

Stored at `storylets/<chunkId>/<id>.json` (`storylet.id` must equal filename stem; parent folder sets `chunkId`).

```ts
interface StoryletSource {
  id: string;
  bgTag: string;
  audioTag?: string;              // Optional reference to assets/audio/<audioTag>.<ext>
  condition?: Predicate;
  isBeatCheckpoint?: boolean;     // Default false; marks mandatory story-beat pacing checkpoints
  priority?: number;              // Default 0; higher priority tiers are selected before weighted draw
  weight?: number;                // Default 1; relative draw probability inside the same priority tier
  cooldownTurns?: number;         // Default 0
  repeatable?: boolean;           // Default false
  title: string;                  // Inline default-locale prose
  body: string;                   // Inline default-locale prose
  actions: Array<{
    id: string;
    label: string;
    outcomeText: string;
    timeCost?: number;            // Default 1
    condition?: Predicate;
    effects?: Effect[];
  }>;
}
```

#### Build-Time Projection, Locale Files, Lockfiles & `SourceProvenanceMap`

*   `LocaleChunkSchema` (both `locales/<lang>/global.json` and `locales/<lang>/<chunkId>.json`): flat `Record<string, string>`.
*   `I18nLockSchema` (`.zerostory-i18n/<locale>.lock.json`): `{ version: 1, locale: string, hashes: Record<string, string> }` mapping projected locale keys to default-locale SHA-256 hashes.
*   `SourceProvenanceMap` (`Map<string, { file: string; pointer: string }>`): keyed by `storylet:<id>`, `ending:<id>`, `stat:<id>`, `axis:<id>`, `arch:<id>`, `m:<id>`, `item:<id>`, `locale:<key>`, and `asset:<tag>`. For non-JSON assets (SVG/raster/audio), `pointer` is omitted.

| Prefix Pattern | Source Field |
| :--- | :--- |
| `storylet.<id>.title` / `.body` | `storylets/<chunkId>/<id>.json` `title`, `body` |
| `storylet.<id>.action.<actionId>.label` / `.outcome` | `storylets/<chunkId>/<id>.json` `actions[].label`, `outcomeText` |
| `ending.<id>.title` / `.epilogue` | `world.json` `endings[].title`, `epilogue` |
| `stat.<id>` | `world.json` `stats[].label` |
| `axis.<id>` | `world.json` `axes[].label` |
| `arch.<id>` | `world.json` `archetypes[].title` (matches `packages/harness/src/i18n-qa.ts`) |
| `m.<id>` | `world.json` `milestones[].label` (matches `i18n-qa.ts`) |
| `item.<id>` | `world.json` `items[].label` |
| `ui.world_title` | `world.json` `title` (matches `packages/engine/src/session.ts`) |
| `ui.*` | `world.json` `uiLabels` (including `ui.phase_label`, `ui.turn_label`, `ui.key_milestones`, `ui.default_archetype`, `ui.free_text_disabled`, `ui.invalid_action`, and `apps/web` chrome keys) |

### 3. End-to-End Data Flow

```text
External Agent (Claude / Antigravity / Pi / Codex)
   │  reads SKILL.md (<= 100 lines) + runs `zerostory schema --json`
   │  edits Git files (world.json, storylets/*, locales/*, assets/*)
   ▼
┌──────────────────────────────────────────────────────────────────────┐
│  zerostory CLI  /  @zerostory/compiler + @zerostory/harness          │
│                                                                      │
│  1. Source Loader & Prose Splitter  ──► SourceProvenanceMap          │
│  2. Media Validator (SVG Sanitizer + Image/Audio Header Probe)       │
│  3. Static Validator + Intl.Segmenter TF-IDF + Locale-Agnostic i18n  │
│  4. Seeded Monte Carlo Simulator ──► BridgeBrief + ReplayTrace       │
│  5. Headless Exporter ──► 12-char worldHash + dist/ (+ dist-web/)    │
└──────────────┬───────────────────────────────────────────────────────┘
               │
               ▼  Data-Only Headless World Pack (dist/)
               │  manifest.json | chunks/*.json | locales/*/*.json
               │  assets/{scenes/*, audio/*, avatars/pack.json, avatars/*, identity-pool.json}
               │
       ┌───────┼──────────────────────────────┐
       ▼       ▼                              ▼
Custom Web UI  Virtual Preview Mount Server   Opt-in Web Export
(@zerostory/   (serves apps/web/dist-shell    (`zerostory build --with-web`
 engine ESM)   at / and dist/ at /__pack__/)   emits BOTH dist/ and dist-web/__pack__/)
                 ├── zerostory preview
                 ├── apps/studio (cookie-free localhost:<previewPort>)
                 └── apps/web Playwright smoke
```

### 4. Runtime World Pack (`SCHEMA_VERSION = 3`) & `@zerostory/engine` Upgrades

*   **Unified `manifest.assets` (discriminated union):**
    *   `ImageAssetManifestEntry`: `{ kind: "image", path: string, format: "svg" | "webp" | "png" | "jpeg", width: number, height: number, bytes: number, sha256: string, pixelated?: boolean }`.
    *   `AudioAssetManifestEntry` (reserved v2 slot): `{ kind: "audio", path: string, format: "mp3" | "ogg" | "wav", bytes: number, sha256: string, loop?: boolean }`.
    *   Compiled `dist/assets/` preserves subdirectories (`assets/scenes/<file>`, `assets/audio/<file>`, `assets/avatars/<file>`, `assets/avatars/pack.json`, `assets/identity-pool.json`).
    *   `StoryletSchema` and `EndingSchema` carry optional `audioTag?: string`, validated against `manifest.assets[audioTag]` with `kind === "audio"`.
*   **`WorldManifestSchema` (`schemaVersion: z.literal(3)`):**
    *   Retained: `worldHash` (12-char SHA-256 hex prefix), `allowFreeText`, `assets`, `defaultLocale`, `locales`, `chunks`.
    *   Renamed/replaced: `avatarAsset` → `avatarPack?: { path: string }` (`"assets/avatars/pack.json"`), `identityPoolPath` → `identityPool?: { path: string }` (`"assets/identity-pool.json"`).
    *   Added: `enableProseTokens: boolean`, `defaultSceneAspect: { width: number; height: number }`.
    *   `prefetchNext` projects from boolean (`true` → next chunk ID array, `false` → `[]`) or explicit `string[]` directly into `WorldManifest.chunks[id].prefetchNext`.
*   **Canonical `worldHash` & `localStorage` Save Key:**
    *   Single shared helper computes a **12-char SHA-256 hex prefix** (`sha256.slice(0, 12)`, matching `packages/forge/src/exporter.ts:169`) over lexicographically sorted relative file paths and SHA-256 digests of normalized compiled `dist/` contents (excluding `manifest.json`'s own `worldHash` field, absolute paths, and timestamps).
    *   Chunk/locale/asset fetches retain `?v=<worldHash>` query strings for CDN cache-busting.
    *   Default `localStorage` save key changes from `zerostory:save:<worldHash>` to **`zerostory:save:<slug>`** so rebuilds read the previous save and trigger `hydrationStatus: "reset_world_changed"` instead of `"fresh"` or leaking stale keys.
*   **Avatar Schemas (`packages/schema/src/avatar.ts` — flat objects, no `mode: "vector" | "pack"` union):**
    *   `AvatarConfigSchema`: `{ moodRules, ageStages, defaultMood, packPath?, generator? }`.
    *   Source `assets/avatars/pack.json` (`AvatarPackManifestSchema`): `{ format?, width?, height?, pixelated?, entries: Record<string, { path: string; format?: "svg" | "webp" | "png" | "jpeg"; width?: number; height?: number; pixelated?: boolean }> }`. If `pack.json` is absent and `assets/avatars/default.<ext>` exists, the compiler synthesizes a single-entry manifest keyed `"default"`.
    *   Compiled `dist/assets/avatars/pack.json` (`AvatarAssetManifestSchema`): derives from source entry schema with required `{ path, format, width, height, pixelated, bytes, sha256 }` per entry (supporting mixed artist-supplied formats).
    *   `zerostory build` never invokes DiceBear implicitly; `zerostory generate avatars` writes static SVGs into `assets/avatars/` and `assets/avatars/pack.json`.
*   **Deterministic Pre-Generators (lazy `optionalDependencies` in `@zerostory/compiler`):**
    *   `zerostory generate avatars [worldDir]`: Dynamically imports `@dicebear/core`, `@dicebear/open-peeps`, and `@dicebear/notionists` (`9.2.2`), renders sanitized SVGs for every `(variant, ageStage, mood)` matrix entry into `assets/avatars/`, and writes `pack.json`. Exits `2` with an install hint if optional dependencies are missing (`--omit=optional`).
    *   `zerostory generate identity [worldDir]`: Dynamically imports `@faker-js/faker` (`^10.6.0`), writes `<worldDir>/identity-pool.json` (preserving `MAX_IDENTITY_POOL_GZIP_BYTES = 25 KB`). Bundled `COUNTRY_CATALOG` (`packages/compiler/src/generators/identity-pool.ts`, 24 countries) provides `en`/`th` city labels and falls back to `city.en` for other locales; creators can edit `identity-pool.json` directly for localized city/job names.
*   **`ActionRouter` & `enableProseTokens`:**
    *   `ActionRouter` (`packages/engine/src/router.ts`) validates choice IDs and deflects free-text input (`ui.free_text_disabled` when `allowFreeText: false`, `ui.invalid_action` on bad choice IDs). When `allowFreeText: true` without a custom `ActionRouter`, `validate` emits a warning and the default router still deflects free text.
    *   Persona token substitution (`{{persona.name}}`, `{{persona.city}}`, `{{persona.job}}`, `{{persona.country}}`) lives in `packages/engine/src/interpolate.ts` (extended to handle `persona.job`) and is applied to both storylet bodies and ending epilogues in `session.ts`. `packages/harness/src/i18n-qa.ts` adds `persona.job` to `ALLOWED_PERSONA_TOKENS`, allows `*.epilogue` alongside `*.body`, and emits a `warning` when `enableProseTokens: false` and persona tokens appear.
*   **`@zerostory/engine` API upgrades (zero Zod runtime):**
    *   Fix `ChunkLoader.prefetchSvg`, `getAssetSvg`, and `getAssetUrl` to require `asset.kind === "image" && asset.format === "svg"` for text fetches (removing all implicit `assets/${bgTag}.svg` fallbacks). Reuse existing `getAssetEntry(tag)`; add `getAudioAsset(tag)`. Update `manifest.identityPoolPath` → `manifest.identityPool?.path`.
    *   Add `createGameSession({ packUrl, fetcher?, router?, seed?, preferredLocale?, savedState?, storage? })` using a minimal `StateStorage` interface (`{ getItem(key: string): string | null; setItem(key: string, value: string): void }`, avoiding DOM `Storage` in `packages/engine/tsconfig.json`).
    *   Remove hardcoded EN/TH labels from `session.ts`; missing `ui.*` keys fall back to the key string itself (e.g., `"ui.turn_label"`).
    *   Thread required `defaultLocale` through `pickLocalizedValue`, `rollPersonaIndices`, and `resolvePersonaView` in `packages/engine/src/identity-resolver.ts` (and callers in `session.ts` and `monte-carlo.ts`).
    *   Extend existing `isValidGameState()` and `deserializeState()` in `packages/engine/src/state-store.ts` (instead of duplicating guards in `session.ts`) to reject own-property `__proto__`, `constructor`, and `prototype` keys and return `hydrationStatus: "fresh" | "restored" | "reset_world_changed" | "invalid"`. Validate object `savedState` inputs via `isValidGameState()`.
    *   Project `turnDelta: TurnDelta | null` (`{ stats: Record<string, number>; axes: Record<string, number>; addedFlags: string[]; removedFlags: string[]; addedItems: string[]; removedItems: string[]; addedMilestones: string[]; phaseAdvanced: boolean }`) from existing `diffLog: StateDiffEntry[]` in `state-store.ts` (reset to `null` on `init` and `switchLocale`).
    *   Expose `hydrationStatus`, `turnDelta`, `axes: StatView[]`, `inventory: string[]`, and `milestones: string[]` on `SessionView`, and optional `audioTag`/`audioAsset` on `StoryletView`/`EndingView`.
    *   Add `resolveAvatarAssetPath(avatarState, avatarAssetManifest, variantIndex?): string | null` checking `v${variantIndex}_${ageStage}_${mood}` (when `variantIndex !== undefined`) → `${ageStage}_${mood}` → `${ageStage}` → `${mood}` → `"default"`.

### 5. Deterministic Media Validation & `apps/web` Adaptation

*   **Pure-TS Media Probe (`packages/compiler/src/media/image-probe.ts`):**
    *   Parses pixel `(width, height)` for PNG (`IHDR`), WebP (`VP8`, `VP8L`, `VP8X`), and JPEG (bounds-checked segment scan for `SOF0`/`SOF1`/`SOF2`, stopping at `SOS`/`EOI`, rejecting `segmentLength < 2` or zero dimensions). Enforces `maxImageDimension` (`4096`) and `maxImagePixels` (`16777216`).
    *   Validates reserved audio files via header magic bytes (`.mp3`: `ID3` or MPEG sync `FF FB`/`FF F3`/`FF F2`; `.ogg`: `OggS`; `.wav`: `RIFF`+`WAVE`) and `maxAudioBytes`.
*   **SVG Sanitizer (`packages/compiler/src/media/svg-sanitizer.ts`):**
    *   Retains existing `fast-xml-parser` (`^4.5.0`) settings (`processEntities: false`, `style` attribute stripping, `LOCAL_URL_REGEX` restriction).
    *   **Adds** explicit `<!DOCTYPE` rejection (`SVG_DOCTYPE`) and max nesting-depth enforcement (`MAX_SVG_DEPTH = 32`, `SVG_DEPTH_EXCEEDED`), plus derives missing root `width`/`height` from `viewBox` when present.
    *   Hard-rejects disallowed active-content constructs (`SVG_SCRIPT_TAG`, `SVG_FOREIGN_OBJECT`, `SVG_EVENT_HANDLER`, `SVG_EXTERNAL_REF`, `SVG_DOCTYPE`, `SVG_DEPTH_EXCEEDED`, `SVG_SIZE_EXCEEDED`, `SVG_ELEMENT_LIMIT`, `SVG_MISSING_DIMENSIONS`).
    *   Strips non-rendering elements/attributes outside the allowlist (e.g., `<metadata>`, XML comments, editor namespaces) with `warnings[]` (`{ code: "SVG_STRIPPED_TAG" | "SVG_STRIPPED_ATTR", tag?, attr?, message }`).
*   **Aspect Ratio & Pixel-Art Policy:** Default `1:1` (`tolerance: 0.05`, relative: `|actual - target| / target <= tolerance`) matches PixelLab and standard square image-generation outputs and avoids cropping inside the `1080×1080` result-card stage. Mismatches warn by default and fail under `--strict`. No auto-resizing or cropping occurs. When `pixelated: true` on a scene or avatar asset, `apps/web` applies `image-rendering: pixelated` in CSS and `ctx.imageSmoothingEnabled = false` in Canvas 2D.
*   **`apps/web` Framing, Localization & `1080×1920` Result Card:**
    *   `.scene-stage` uses `aspect-ratio: var(--scene-aspect, 1 / 1)` set from `bgAsset.width / bgAsset.height`. All scenes and avatars render via `<img src="...">` (never inline `innerHTML` SVG).
    *   `apps/web/src/card-renderer.ts` moves from `1080×1350` (4:5) to `1080×1920` (9:16, suited for vertical Stories/Reels framing): full-bleed `1080×1080` square scene stage (`y = 0..1080`, `contain` over palette background color for non-`1:1` art), `168×168` circular-masked horizon avatar (`x = 848, y = 996`, `4px` border), and `840px` below (`y = 1080..1920`) for ending badge, persona row, ending title, archetype, milestones, stats footer, and metadata.
    *   Migrate hardcoded EN/TH UI chrome strings in `apps/web/src/main.ts` to `ui.*` locale keys (`ui.turn_label`, `ui.character_btn`, `ui.retry_btn`, `ui.share_btn`, `ui.play_again_btn`, `ui.dossier_heading`, `ui.empty_notes`, `ui.nav_story`, `ui.nav_character`, `ui.mood.<id>`, `ui.age.<id>`) with key-string fallback.
    *   Add `<meta name="zerostory-pack-base" content="." />` to `apps/web/index.html` (rewritten to `./__pack__` in `dist-web/`, `/__pack__` in `zerostory preview`, and `/preview/${slug}/__pack__` on Studio's preview host).
    *   Move `packages/harness/src/playwright-smoke.ts` to `apps/web/src/smoke-runner.ts` and remove `playwright` from `packages/harness/package.json` and root `package.json`.

### 6. CLI (`zerostory`), `--json` Envelope & Portable `SKILL.md`

*   **Commands (default `[worldDir]` to `process.cwd()`):**
    *   `zerostory init [dir] [--template minimal|lighthouse] [--json]` — writes `world.json`, starter storylet, `1:1` SVG, and `.gitignore` (`minimal`), or copies the reference world template (`lighthouse`).
    *   `zerostory schema <world|storylet|locale|identity|manifest|diagnostics|all> --json` — exports live JSON Schema from `SCHEMA_REGISTRY` via Zod v4 `z.toJSONSchema()`.
    *   `zerostory validate [worldDir] [--only static,dedup,i18n,media] [--chunk <id>] [--storylet <id>] [--locale <lang>] [--limit 50|--all] [--strict] [--json]` — validates source, media, Unicode TF-IDF dedup (`Intl.Segmenter(defaultLocale, { granularity: "word" })`, default cosine threshold `0.78`, cross-chunk over `title + body`), and locale-agnostic i18n QA. (`--only i18n` still performs Tier 1 source loading first.) All world-reading commands exit `2` (emitting a valid `CliJsonEnvelope` when `--json` is passed) on `recipe.json`-only legacy directories and log a notice if `.zerostory-cache` exists.
    *   `zerostory i18n diff [worldDir] [--locale <lang>] [--update-lock] [--all-locales] [--allow-partial] [--json]` — compares default-locale string SHA-256 hashes against `.zerostory-i18n/<locale>.lock.json` and `locales/<lang>/*.json`, reporting `missingKeys`, `staleKeys`, and `orphanedKeys`. Missing lockfiles emit a warning and treat all keys as missing baseline. `--update-lock` requires `--locale <lang>` or `--all-locales` and refuses to overwrite when `missingKeys` is non-empty unless `--allow-partial` is passed (updating only present keys).
    *   `zerostory simulate [worldDir] [--runs 250] [--seed 1] [--report] [--include-traces] [--max-traces 3] [--limit 50|--all] [--json]` — runs seeded Monte Carlo simulation (default `250` runs total for inner-loop checks — `±6.2%` 95% binomial CI at `p=0.50`, so `1000` is recommended for release gates; cap `10000`). Writes `report.json` and `report.html` into `[worldDir]` only when `--report` is passed.
    *   `zerostory replay [worldDir] --seed <n> [--strategy random|greedy|reckless|cautious|explorer] [--choices <id,id,...>] [--json]` — deterministic single-run playthrough outputting `ReplayTrace`. Invalid/unavailable choice IDs return exit code `2` with diagnostic; when valid `choices` end before an ending, falls back to `--strategy`.
    *   `zerostory inspect [worldDir] --id <id> [--kind storylet|ending|flag|item|bgTag|audioTag|stat|axis|archetype|milestone] --json` — 1-hop producer/consumer graph lookup over compiled source (`InspectEntityResult`). Returns ambiguous-match error listing candidate kinds when `--kind` is omitted and IDs collide.
    *   `zerostory generate <avatars|identity> [worldDir] [--json]` — runs lazy optional DiceBear or Faker pre-generators.
    *   `zerostory build [worldDir] [--out <dir>] [--with-web] [--web-out <dir>] [--force] [--json]` — runs validation (aborting on errors), emits headless World Pack to `dist/` (or `--out`). When `--with-web` is set, emits **both** `dist/` and `dist-web/` (with `dist-web/__pack__/` + `<meta name="zerostory-pack-base" content="./__pack__">` and OG placeholder replacement). `assertSafeCleanTarget` rejects `/`, `$HOME`, `worldDir`, ancestors of `worldDir`, protected source subdirs (`storylets/`, `locales/`, `assets/`, `.zerostory-i18n/`) even under `--force`, symlinks, and non-empty dirs lacking `manifest.json` unless `--force`.
    *   `zerostory preview [worldDir] [--port 4174] [--no-open]` — starts Virtual Preview Mount over `dist/` (auto-builds only if `dist/manifest.json` is missing; logs stale-build notice if `worldHash` differs).
    *   `zerostory studio [dir] [--port 4173] [--no-open]` — dynamically imports `@zerostory/studio` and starts the dashboard (`127.0.0.1:<port>`) + cookie-free preview host (`localhost:<previewPort>`).
    *   `zerostory skills install [--target <path>] [--harness agents|claude|codex|antigravity|pi|all] [--force] [--json]` — copies `skills/zerostory/SKILL.md`. Default targets: `agents` (`.agents/skills/zerostory/SKILL.md`), `claude` (`.claude/skills/zerostory/SKILL.md`), `codex` (`.codex/skills/zerostory/SKILL.md`), `antigravity` (`~/.gemini/antigravity/skills/zerostory/SKILL.md` — external harness user-global convention, not ZeroStory global state), `pi` (`.pi/skills/zerostory/SKILL.md`). `--target` overrides `--harness` (directory appends `SKILL.md`, file writes directly). Compares target bytes against bundled `SKILL.md` (no YAML frontmatter parser); warns and skips differing targets unless `--force` is passed.
*   **`--json` Envelope & Exit Codes:**

```ts
interface CliJsonEnvelope<T = unknown> {
  ok: boolean;
  command: string;
  cliVersion: string;             // Read from packages/cli/package.json
  sourceSchemaVersion: number;
  runtimeSchemaVersion: number;
  worldDir: string;
  worldHash?: string;             // 12-char SHA-256 hex prefix
  summary: {                      // Pre-truncation totals across all diagnostics
    errorCount: number;
    warningCount: number;
    countsByCode: Record<string, number>;
    totalDiagnostics: number;
    truncated: boolean;
  };
  diagnostics: Diagnostic[];      // Capped at --limit (default 50)
  data?: T;
}

interface BridgeBrief {
  kind: "unreachable_ending" | "low_ending_share" | "dead_end";
  targetId: string;
  chunkId?: string;
  missingPredicates: string[];
  suggestedAction: string;
}

interface ReplayTrace {
  seed: number;
  strategy: "random" | "greedy" | "reckless" | "cautious" | "explorer";
  endingId: string;
  choiceTrace: string[];
  turns: Array<{
    turn: number;
    phase: number;
    storyletId: string;
    choiceId: string;
    predicateChecks: Array<{ expr: string; passed: boolean }>;
    statsAfter: Record<string, number>;
    axesAfter: Record<string, number>;
  }>;
}

interface Diagnostic {
  severity: "error" | "warning";
  code: string;
  tier: 1 | 2 | 3;                // 1: schema/syntax/media, 2: static graph/dedup/i18n, 3: Monte Carlo balance
  file?: string;
  pointer?: string;               // RFC 6901 JSON Pointer (omitted for non-JSON assets)
  entityId?: string;
  chunkId?: string;
  locale?: string;
  message: string;
  hint?: string;
  bridgeBrief?: BridgeBrief;
  replayTrace?: ReplayTrace;      // Included only with --include-traces (capped at --max-traces, default 3)
}
```

`stderr` carries human progress/debug text only. Exit codes: `0` (pass; warnings allowed unless `--strict`), `1` (validation/simulation gate failure), `2` (usage error, missing path, `recipe.json`-only legacy directory, missing optional dependency, or I/O error).

*   **`i18nProfile` Rules:**
    *   `"generic"` (default): parity against `manifest.defaultLocale`, placeholder/prose-token preservation, and non-empty values. Thai-specific checks (`I18N_THAI_MISSING`, `I18N_THAI_RATIO_LOW`, `I18N_LATIN_LEAK` using exported `DEFAULT_THAI_LATIN_ALLOWLIST`) and mobile character budgets are skipped unless enabled via `localeRules[lang]`.
    *   `"mobile-compact"`: enforces mobile character budgets (`title: 60`, `label: 48`, `body: 320` for non-Latin dense scripts / `360` for Latin scripts) and Thai script-ratio checks (`>= 50%` prose, `>= 1` Thai char label) as errors.
*   **`skills/zerostory/SKILL.md`:** Targets ~100 lines, documenting the authoring loop (`init` → `schema --json` → edit small files → `validate --json` → `i18n diff --json` → `simulate --json` → `build --json`) and `1:1` media conventions without duplicating Zod field lists.

### 7. Stateless Local Studio Security, Concurrency & SSE

*   **Path-Driven Discovery & Slug Disambiguation:** `zerostory studio [dir]` scans depth-0 if `[dir]/world.json` exists; otherwise depth-1 child directories containing `world.json`. Duplicate slugs across sibling folders are disambiguated deterministically as `<slug>-<sanitizedDirBasename>` (lowercased, non-`[a-z0-9_-]` replaced with `-`, trimmed to 64 chars) with a UI badge.
*   **Auth Flow (`/auth?token=` → `zerostory_session`):** On startup, Studio generates a per-launch random `launchSecret`, prints `http://127.0.0.1:<studioPort>/auth?token=<launchSecret>`, and notes that restarting Studio generates a new `launchSecret` if the browser cookie is cleared or lost. `/auth` validates `token` using existing `safeTokenEquals` (`timingSafeEqual` in `apps/studio/server/routes.ts:101-105`), sets `HttpOnly; SameSite=Strict` `zerostory_session`, sends `Referrer-Policy: no-referrer`, and redirects to `/`. Both `isLocalHostHeader` and `isLocalOriginHeader` match exact bound `scheme + host + port` (rejecting missing `Origin` on mutating endpoints).
*   **Cookie-Free Second Loopback Host for Preview & Report:**
    *   Studio spawns a second cookie-free HTTP listener bound to `localhost:<previewPort>` (distinct RFC 6265 cookie domain from `127.0.0.1:<studioPort>`, zero Studio API routes, zero auth cookies) serving `/preview/:slug/*` (via `createVirtualPreviewServer` rewriting `<meta name="zerostory-pack-base">` to `/preview/${slug}/__pack__`) and `/report/:slug`.
    *   Because the iframe runs on a real same-origin `http://localhost:<previewPort>` origin (not opaque `null`), `fetch()` to `/preview/:slug/__pack__/`, `localStorage` save hydration testing, and Canvas 2D `toBlob()`/`toDataURL()` export all work without CORS workarounds, while Studio's `127.0.0.1` `zerostory_session` cookie is never sent to `localhost`.
    *   Response headers on the preview host include `X-Content-Type-Options: nosniff` and `Content-Security-Policy: frame-ancestors http://127.0.0.1:<studioPort>; default-src 'self'; script-src 'self' 'sha256-<perResponse>'; style-src 'self' 'sha256-<perResponse>'; img-src 'self' data: blob:; connect-src 'self'`. `report-html.ts` replaces inline `style="..."` attributes with classes/CSS variables and Studio computes the `<script>`/`<style>` SHA-256 hashes per served `report.html` response.
*   **Studio REST Endpoints (all `/api/*` require `zerostory_session`):**

| Method & Path | Purpose | Status Codes / Notes |
| :--- | :--- | :--- |
| `GET /auth?token=<secret>` | Sets session cookie & redirects to `/` | `302`, `401`, `Referrer-Policy: no-referrer` |
| `GET /api/projects` | Lists discovered worlds (`slug`, `title`, `dir`, `stale`) | `200` |
| `GET /api/projects/:slug/world` | Reads `world.json`, raw-byte `ETag: "<sha256>"`, `stale`, `sourceHash` | `200`, `404` |
| `PUT /api/projects/:slug/world` | Requires strong quoted `If-Match` (rejects weak `W/` and `*`); validates `WorldSourceConfigSchema`; checks `lstatSync`; writes atomic temp file in same dir; returns cross-file `diagnostics` | `200`, `400`, `412` (mismatch + latest disk payload/ETag), `428` (missing `If-Match`) |
| `POST /api/projects/:slug/validate` | Runs deterministic validation | `200` (`CliJsonEnvelope`), `409` if busy |
| `POST /api/projects/:slug/simulate` | Runs Monte Carlo (`runs <= 10000`) & writes reports | `200` (`CliJsonEnvelope`), `400`, `409` if busy |
| `POST /api/projects/:slug/build` | Compiles `dist/` (or `dist/` + `dist-web/`) | `200` (`CliJsonEnvelope`), `409` if build/export active |
| `GET /api/projects/:slug/events` | SSE stream (`source_changed`, `validation_completed`, `simulation_completed`, `build_started`, `build_completed`) | `200` (`text/event-stream`) |
| `GET /api/projects/:slug/export?target=pack\|web` | Returns symlink-confined `fflate.zipSync` archive under per-world mutex | `200`, `404` (missing `dist/`), `409` (build active), `500` (missing `shellDir`) |
| `GET /api/projects/:slug/preview-url` | Returns `{ previewUrl, reportUrl, manifestUrl }` pointing at `localhost:<previewPort>` | `200`, `404` |

*   **SSE Watcher:** Replaces `apps/studio/server/ws.ts` with `apps/studio/server/events.ts`. Debounced `fs.watch` (trailing 250ms, ignoring `dist/`, `dist-web/`, `.git/`, `node_modules/`, `report.html`, `report.json`, and `*.tmp`) emits `source_changed` (comparing current compiled 12-char `worldHash` against `dist/manifest.json`). On Linux `inotify` failure, logs a warning and leaves manual `Validate`/`Build` buttons active.
*   **Zip Export:** Retains existing `fflate.zipSync` (`fflate` `^0.8.2` in `apps/studio/package.json`) hardened with `fs-security.ts` symlink rejection and `realpathSync` + `root + path.sep` checks, guarded by the per-world build/export mutex.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Keep Built-in LLM Forge and Studio Chat Alongside External Agents

*   **Pros:** Preserves one-click Studio generation and unattended local Ollama/vLLM builds without installing an external agent CLI.
*   **Cons:** Maintains two parallel authoring systems (internal prompts, JSON-repair loops, `.zerostory-cache` checkpoints, provider settings, and Studio chat) that drift whenever schemas evolve, duplicating external coding agents.
*   **Reason for Rejection:** Maintaining internal LLM orchestration creates ongoing schema/prompt drift and duplicates external agent harnesses; offline automation can drive the deterministic CLI externally.

### Alternative B: Build an MCP Server as the Primary Agent Interface in v2

*   **Pros:** Works inside sandboxed chat clients that lack local shell and file-editing access, and exposes typed tools over JSON-RPC.
*   **Cons:** Adds MCP server lifecycle management, per-harness configuration drift, and upfront tool-schema context overhead across Claude Code, Antigravity, Pi, and Codex—all of which natively edit local files and run shell commands.
*   **Reason for Rejection:** Local file edits + `--json` CLI + `SKILL.md` cover target harnesses with lower lifecycle complexity and lower upfront context overhead.

### Alternative C: Move All Worlds and Config into a Global `~/.zerostory` Registry

*   **Pros:** Launching Studio or CLI from any directory automatically discovers previously linked worlds across repositories.
*   **Cons:** Introduces machine-global state outside Git, breaks on duplicate slugs across repos and Git worktrees, accumulates stale moved/deleted paths, creates write races, and complicates CI/sandbox isolation.
*   **Reason for Rejection:** Path-driven CLI and Studio commands (`zerostory build [dir]`, `zerostory studio [dir]`) avoid hidden machine-global state and cross-repo slug collisions.

### Alternative D: Keep Split `recipe.json` + `bible.json`, Hand-Wired `*Key`/`locales/en/`, and `active-world-compiler.ts`

*   **Pros:** Source files mirror compiled runtime `dist/` closely, and soft-archiving phases/stats avoids deleting entries manually.
*   **Cons:** Agents must synchronize logic files and default-locale strings across multiple files, dual metadata (`recipe` vs. `bible`) drifts, and 701 lines of predicate rewriting (`ALWAYS_FALSE_PREDICATE`) mask dead or broken references; removed storylets remain recoverable in Git history.
*   **Reason for Rejection:** Co-locating default-locale prose in `storylets/<chunkId>/<id>.json` and unifying `world.json` cuts cross-file edits and removes `active-world-compiler.ts` complexity.

### Alternative E: Keep the Deterministic Procedural SVG Scene Generator (`procedural-vector.ts`)

*   **Pros:** Generates placeholder scene art automatically from `SceneSpec` JSON with zero external art tools.
*   **Cons:** Adds fixed motif/biome code and dead schema enums supporting only fixed motifs/biomes rather than arbitrary custom or PixelLab assets.
*   **Reason for Rejection:** Removing procedural generation eliminates unused enums and lets creators/agents supply SVG or raster image files directly, with ZeroStory validating and sanitizing them.

### Alternative F: Keep `apps/web` Bundled in Default Builds

*   **Pros:** Smaller short-term refactor diff across `exporter.ts` and `apps/web`.
*   **Cons:** Bundles `apps/web` HTML/JS/CSS into World Packs and forces Playwright/shell dependencies on headless custom-UI consumers.
*   **Reason for Rejection:** Default builds emit data-only headless World Packs consumable via public compiled ESM `@zerostory/engine`.

### Alternative G: Make Studio Strictly Read-Only (No `world.json` Editing)

*   **Pros:** Eliminates all Studio write endpoints and concurrent-edit conflict handling.
*   **Cons:** Forces creators to edit structured stats, axes, endings, and media settings manually in JSON or through an agent while inspecting previews.
*   **Reason for Rejection:** Adding one `PUT /api/projects/:slug/world` endpoint with `ETag`/`If-Match` preserves quick `world.json` editing while keeping storylets, locales, and assets read-only.

### Alternative H: Delete DiceBear Avatars and `@faker-js/faker` Identity Compiler Completely

*   **Pros:** Removes `@dicebear/*` and `@faker-js/faker` packages completely (including install-time downloads).
*   **Cons:** Removes deterministic zero-LLM generators for bootstrapping character avatar sets and multi-country persona pools before custom art is commissioned.
*   **Reason for Rejection:** Keeping both as lazily imported `optionalDependencies` preserves deterministic bootstrapping with zero runtime or import cost when not invoked (note `bun install` downloads `optionalDependencies` unless `--omit=optional` is passed).

### Alternative I: Use YAML or Markdown + Frontmatter Instead of JSON for Storylets

*   **Pros:** Allows comments and avoids escaping quotes/newlines in long narrative prose.
*   **Cons:** Requires adding a YAML parser dependency, loses native `JSON.parse`/`JSON.stringify` tooling and RFC 6901 JSON Pointer diagnostics, and increases whitespace/indentation syntax failures across languages.
*   **Reason for Rejection:** JSON integrates natively with Zod v4 `z.toJSONSchema()`, RFC 6901 pointers, and standard JS/Bun tooling without adding a YAML dependency.

### Alternative J: Single-Server `<iframe sandbox="allow-scripts">` Preview Isolation

*   **Pros:** Avoids binding a second local port for Studio previews.
*   **Cons:** Omitting `allow-same-origin` places the iframe in an opaque `null` origin, breaking CSP `'self'`, withholding `SameSite=Strict` cookies on `/api/*` subresource fetches, breaking `fetch()` and Canvas 2D export (`toBlob`/`toDataURL`) without CORS, and throwing `SecurityError` on `localStorage` save hydration tests.
*   **Reason for Rejection:** A second cookie-free loopback host (`localhost:<previewPort>` vs. `127.0.0.1:<studioPort>`) provides distinct RFC 6265 cookie isolation while keeping working same-origin `fetch()`, `localStorage`, and untainted Canvas export.

### Alternative K: Retain WebSockets (`ws.ts`) Instead of SSE (`events.ts`)

*   **Pros:** Reuses the existing bidirectional WebSocket hub in `apps/studio/server/ws.ts`.
*   **Cons:** Studio v2 only broadcasts unidirectional server-to-UI staleness and completion events (no LLM chat streaming or bidirectional run cancellation).
*   **Reason for Rejection:** SSE over standard HTTP (`EventSource`) matches the unidirectional event model without custom WebSocket reconnection/upgrade plumbing.

### Alternative L: Split `worldHash` into `structureHash` + `contentHash`

*   **Pros:** Preserves player `localStorage` saves across prose typos, translations, or image updates.
*   **Cons:** Doubles hash computation, manifest fields, and test surface before save-reset friction is observed.
*   **Reason for Rejection:** Accepted trade-off for v2: one canonical 12-char `worldHash` paired with `zerostory:save:<slug>` keeps save validation and staleness checks unified.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Isolation:**
    *   Reject symlinks (`lstatSync().isSymbolicLink()`) and enforce `realpathSync` + `root + path.sep` containment in every source reader, asset bundler, Studio `/export` zip streamer, and Virtual Preview Mount server.
    *   Serve Studio `/preview/:slug/*` and `/report/:slug` from the cookie-free `localhost:<previewPort>` host with per-response CSP hashes (full header in §7) and `X-Content-Type-Options: nosniff`. Require exact `Host` and `Origin` (including port; reject missing `Origin`) on mutating Studio routes.
    *   Sanitize SVGs per §5 (`processEntities: false`, `<!DOCTYPE` rejection, `MAX_SVG_DEPTH = 32`, `style` ban, `LOCAL_URL_REGEX`, `<img src>`-only rendering).
*   **Performance & Agent Token Economics:**
    *   `zerostory validate --json` target: `< 500ms` (warm process) on a 150-storylet world.
    *   CLI `--json` responses cap `diagnostics` at 50 items by default (`--limit`) and omit `replayTrace` unless `--include-traces` is passed (further capped at `--max-traces 3`), keeping 50-diagnostic responses without traces under ~4,000 tokens (estimated).
    *   `@zerostory/engine` retains zero runtime dependencies; `apps/web/dist-shell/app.js` stays under `20 KB` gzipped JS.
*   **Compatibility & Rollout:**
    *   No backwards compatibility with v1 `recipe.json`, `.zerostory-cache`, `SCHEMA_VERSION = 2` packs, or v1 `localStorage` saves.
    *   `@zerostory/schema` and `@zerostory/engine` publish standard ESM `.js` + `.d.ts` without Bun-only globals (targeting Node, Bun, Vite, Next.js, SvelteKit, and browser bundlers; TypeScript consumers of `@zerostory/engine` must install `@zerostory/schema` for `.d.ts` types). `@zerostory/cli` and `@zerostory/studio` declare `"engines": { "bun": ">=1.2" }`.
    *   `worlds/lighthouse-test` ships as the runnable deterministic reference world; `worlds/island-7-days` ships as a schema-valid starter `world.json` with zero storylets awaiting external-agent authoring; `worlds/mountain-shrine` is deleted.

## Risks & Mitigations

*   **Partial/concurrent external agent writes during Studio watching:** External agents may save truncated JSON mid-write. *Mitigation:* Debounced watcher catches JSON parse failures as non-fatal `source_changed` diagnostics, ignores `*.tmp`, and enforces RFC 9110 `ETag`/`If-Match` (`412 Precondition Failed` / `428 Precondition Required`) on `PUT /api/projects/:slug/world`.
*   **Platform `fs.watch` limits & duplicate events:** Recursive watchers can hit `inotify` limits on Linux or emit duplicate events. *Mitigation:* Ignore `dist/`, `dist-web/`, `.git/`, `node_modules/`, `report.html`, `report.json`, and `*.tmp`; debounce trailing 250ms; log a warning and keep manual `Validate`/`Build` buttons active if watching fails.
*   **Malformed binary images / decompression bombs / SVG XML attacks:** Small compressed rasters can declare huge dimensions; malicious SVGs can attempt XXE or XSS. *Mitigation:* Pure-TS bounds-checked header probing enforces `maxImageDimension` (`4096`) and `maxImagePixels` (`16777216`); SVG sanitizer enforces `processEntities: false`, `<!DOCTYPE` rejection, `MAX_SVG_DEPTH = 32`, and `<img src>`-only rendering with `nosniff`.
*   **Single `worldHash` save invalidation:** Accepted trade-off — any prose, translation, or media edit changes the 12-char `worldHash`, triggering `hydrationStatus: "reset_world_changed"` on `zerostory:save:<slug>`.
*   **Bun-only CLI runtime:** Publishing `@zerostory/cli` with `"engines": { "bun": ">=1.2" }` (`import.meta.dir`) prevents running via Node-only `npx` without Bun installed. *Mitigation:* Declared explicitly in `package.json` `"engines"` and `README.md`.
*   **No v1→v2 migration tooling:** Removing `packages/forge` cuts off existing `.zerostory-cache` blobs and `worlds/island-7-days/recipe.json`. *Mitigation:* World-reading CLI commands exit `2` with an explicit notice on `recipe.json`-only directories; update `README.md` to position `worlds/lighthouse-test` as the runnable reference world.
*   **Scalability ceilings beyond 150 storylets:** Pairwise TF-IDF scales as $O(N^2)$ and large media packs increase hashing cost. *Mitigation:* `--runs` is capped at `10000`; revisit caching/inverted-index dedup if validation latency exceeds `500ms` on target worlds.

--------------------------------------------------------------------------------

## Future Improvements

*   **Thin MCP Wrapper Over `zerostory` CLI:** If shell-less cloud/desktop agent harnesses become a primary target, wrap the `--json` CLI subcommands behind an optional MCP server package without changing core.
*   **Audio Playback Runtime & Optional Deterministic SFX Plugin:** Build runtime BGM/SFX playback helpers over the reserved `manifest.assets` `kind: "audio"` entries and `audioTag` fields, plus an optional seeded SFX CLI plugin (`zzfx`/PCM `.wav`).
*   **Offline Player-Feedback Updater:** Add an optional external CI/cron worker feeding anonymized player telemetry into a headless agent harness driving `zerostory validate` / `simulate` / `build` to open Git PRs.
*   **Author Full `worlds/island-7-days` Source Tree:** After `worlds/lighthouse-test` validates the v2 workflow end-to-end, author and commit the full 150-storylet `worlds/island-7-days` world using an external agent and `skills/zerostory/SKILL.md`.

## Additional Resources

*   [ZeroStory v1 Design Doc](./zerostory-v1/design.md) — Original ZeroStory v1 architecture
*   [README.md](../../README.md) — Current workspace overview and scripts

--------------------------------------------------------------------------------

## Detailed Implementation Plan

Changes are organized into **5 incremental phases**, each leaving the packages modified in that phase buildable and testable (unmigrated downstream packages update by Phase 5). Checkpoints use direct commands so they do not depend on Phase 5 root script updates.

### Phase 1: Public `@zerostory/schema` and Zero-Dependency `@zerostory/engine`

1.  `packages/schema/package.json` (**Modify**)
    *   **Scope:** Remove `"private": true`; add `"files": ["dist"]`; configure `exports` (`".": { "types": "./dist/index.d.ts", "import": "./dist/index.js", "default": "./dist/index.js" }`); add `"build": "tsc -p tsconfig.build.json"`; keep `"zod": "^4.0.0"` as sole dependency.
2.  `packages/schema/tsconfig.json` & `packages/schema/tsconfig.build.json` (**Modify / Create**)
    *   **Scope:** `tsconfig.build.json` extends `tsconfig.json` with `"noEmit": false`, `"declaration": true`, `"emitDeclarationOnly": false`, `"rootDir": "./src"`, `"outDir": "./dist"`, `"include": ["src/**/*.ts"]`, and `"rewriteRelativeImportExtensions": true`.
3.  `packages/schema/src/world.ts` (**Modify**)
    *   **Scope:** Bump `SCHEMA_VERSION` from `2` to `3` and lock `WorldManifestSchema.schemaVersion` / `GlobalChunkSchema.schemaVersion` to `z.literal(3)`. Replace `AssetManifestEntrySchema` with discriminated union `kind: "image"` (`svg|webp|png|jpeg`, `width`, `height`, `bytes`, `sha256`, `pixelated?`) and `kind: "audio"` (`mp3|ogg|wav`, `bytes`, `sha256`, `loop?`). Add optional `audioTag` (identifier regex) to `StoryletSchema` and `EndingSchema`. Add `"single"` to `ChunkStrategySchema`. On `WorldManifestSchema`: retain `worldHash` (12-char hex), `allowFreeText`, `assets`; replace `avatarAsset` → `avatarPack?: { path: string }` and `identityPoolPath` → `identityPool?: { path: string }`; add `enableProseTokens: boolean` and `defaultSceneAspect: { width, height }`. Remove `LocaleChunkSchema` / `type LocaleChunk` (moved to `source.ts`), `WorldRecipeSchema`, `RecipeStatSchema`, `WorldBibleSchema`, `OutlineItemSchema`, and `BgTagBriefSchema`.
4.  `packages/schema/src/source.ts` (**Create**)
    *   **Scope:** Define `SOURCE_SCHEMA_VERSION = 1`, `WorldSourceConfigSchema` (nested `media.sceneAspect`, `pixelated?`, BCP-47/ID regexes, `locales` contains `defaultLocale`, `min <= initial <= max` on `stats`/`axes`, `endings` with `category`/`secret?`/`condition`/`archetypeId?`, `archetypes` with `priority`/`condition?`, `milestones?`, `items?`, `allowFreeText?`), `StoryletSourceSchema` (with defaults documented in §2), `LocaleChunkSchema` (flat `Record<string, string>`), and `I18nLockSchema` (`{ version: 1, locale: string, hashes: Record<string, string> }`).
5.  `packages/schema/src/scene.ts` (**Modify**)
    *   **Scope:** Delete `SceneBiomeSchema`, `SceneTimeOfDaySchema`, `SceneWeatherSchema`, `SceneLightingSchema`, `SceneMotifSchema`, `SceneSpecSchema`, `SceneArtConfigSchema`, and dead `AssetPackManifestSchema`. Move `AssetPackLicenseSchema` to `avatar.ts` (or re-export if retained). Add `SceneMediaConfigSchema` (`sceneAspect: { width, height, tolerance }`, `pixelated?`, `maxSvgBytes`, `maxSvgElements`, `maxRasterBytes`, `maxImageDimension`, `maxImagePixels`, `maxAudioBytes`).
6.  `packages/schema/src/avatar.ts` (**Modify**)
    *   **Scope:** Remove `mode: "vector" | "pack"` discriminated unions from `AvatarConfigSchema` and `AvatarAssetManifestSchema`. Define flat `AvatarConfigSchema` (`moodRules`, `ageStages`, `defaultMood`, `packPath?`, `generator?`), `AvatarPackManifestSchema` (source `pack.json`: optional root defaults `format?`/`width?`/`height?`/`pixelated?`, `entries: Record<string, { path, format?, width?, height?, pixelated? }>`), and `AvatarAssetManifestSchema` (compiled: extends entry schema with required `{ path, format, width, height, pixelated, bytes, sha256 }`).
7.  `packages/schema/src/identity.ts` (**Modify**)
    *   **Scope:** Remove hardcoded `"en"` checks inside `IdentityPoolCountrySchema.superRefine` and `IdentityPoolSchema.superRefine`; validate equal length and non-empty strings across all present locale arrays.
8.  `packages/schema/src/predicate.ts` (**Modify**)
    *   **Scope:** Retain core recursive `PredicateSchema` and `EffectSchema`. Mark `Depth1PredicateSchema`, `Depth2PredicateSchema`, and `BoundedPredicateSchema` for removal in Phase 5 (non-recursive depth-2 JSON-Schema grammar workarounds used only by `packages/forge`).
9.  `packages/schema/src/events.ts` (**Modify**)
    *   **Scope:** Delete `LlmTraceMessageSchema`, `ProviderConfigSchema`, `StudioSettingsSchema`, and `PipelineEventSchema` in full (including `stopped`, `llm_stream`, `llm_metrics`, `inner_gate`). Update `BridgeBriefSchema` and `ReplayTraceSchema` to match §6. On `HarnessDiagnosticSchema`: retain `tier: 1 | 2 | 3` and `replayTrace?`; add `file?`, `pointer?`, `entityId?`, `hint?`, `bridgeBrief?`. Add `CliJsonEnvelopeSchema` and `StudioEventSchema`.
10. `packages/schema/src/index.ts` (**Modify**)
    *   **Scope:** Export `source.ts`, drop deleted exports, and expose `SCHEMA_REGISTRY` (`{ world, storylet, locale, identity, manifest, diagnostics }`).
11. `packages/schema/tests/schema.test.ts` (**Modify**)
    *   **Scope:** Test `SCHEMA_VERSION = 3`, `WorldSourceConfigSchema` (`category`/`secret`/`priority`, `locales` contains `defaultLocale`, `min <= initial <= max`), `StoryletSourceSchema`, `LocaleChunkSchema`, `I18nLockSchema`, discriminated `AssetManifestEntrySchema`, flat `AvatarConfigSchema`/`AvatarPackManifestSchema`/`AvatarAssetManifestSchema`, locale-agnostic `IdentityPoolSchema`, and `z.toJSONSchema()` across `SCHEMA_REGISTRY`.
12. `packages/engine/package.json`, `packages/engine/tsconfig.json`, `packages/engine/tsconfig.build.json` (**Modify / Create**)
    *   **Scope:** Remove `"private": true`; add `"files": ["dist"]`; move `@zerostory/schema` to `devDependencies` + optional `peerDependencies`; verify zero runtime deps with `verbatimModuleSyntax`; configure `exports` (`./dist/index.js`, `./dist/index.d.ts`) and `tsconfig.build.json` (`rootDir: "./src"`, `outDir: "./dist"`, `include: ["src/**/*.ts"]`, `rewriteRelativeImportExtensions: true`).
13. `packages/engine/src/state-store.ts` (**Modify**)
    *   **Scope:** Change default save key helper to `zerostory:save:<slug>`. Extend `isRecord`/`isNumberRecord`/`isValidGameState()` to reject own-property `__proto__`, `constructor`, and `prototype` keys. Update `deserializeState()` to return `hydrationStatus: "fresh" | "restored" | "reset_world_changed" | "invalid"` alongside state. Add `TurnDelta` projection helper from `diffLog: StateDiffEntry[]` and define minimal `StateStorage` interface (no DOM `Storage`).
14. `packages/engine/src/interpolate.ts` (**Modify**)
    *   **Scope:** Add `persona.job` substitution alongside `persona.name`, `persona.city`, and `persona.country`.
15. `packages/engine/src/chunk-loader.ts` (**Modify**)
    *   **Scope:** Require `asset.kind === "image" && asset.format === "svg"` in `prefetchSvg`, `getAssetSvg`, and `getAssetUrl` (removing all `assets/${bgTag}.svg` fallbacks). Reuse existing `getAssetEntry(tag)`; add `getAudioAsset(tag)` and `createFetchFetcher(baseUrl)`. Update `manifest.identityPoolPath` → `manifest.identityPool?.path` and retain `?v=<worldHash>` query strings.
16. `packages/engine/src/session.ts` (**Modify**)
    *   **Scope:** Remove hardcoded EN/TH labels (missing `ui.*` keys fall back to the raw key string). Add `createGameSession({ packUrl, fetcher?, router?, seed?, preferredLocale?, savedState?, storage? })` loading optional `avatarPack` and `identityPool` from `manifest.json`. Delegate save validation (for both JSON strings and object `savedState`) to `state-store.ts`. Pass `persona` when translating ending epilogues and `ResultCardPayload.endingEpilogue`. Pass `manifest.defaultLocale` to `identity-resolver.ts`. Expose `hydrationStatus`, `turnDelta` (reset to `null` on `init`/`switchLocale`), `axes: StatView[]`, `inventory: string[]`, `milestones: string[]` on `SessionView`, and optional `audioTag`/`audioAsset` on `StoryletView`/`EndingView`.
17. `packages/engine/src/avatar-resolver.ts` (**Modify**)
    *   **Scope:** Add `resolveAvatarAssetPath(avatarState, avatarAssetManifest, variantIndex?): string | null` checking `v${variantIndex}_${ageStage}_${mood}` (when `variantIndex !== undefined`) → `${ageStage}_${mood}` → `${ageStage}` → `${mood}` → `"default"` (intentionally placing `${ageStage}` before `${mood}`, superseding `card-renderer.ts`'s old order).
18. `packages/engine/src/identity-resolver.ts` (**Modify**)
    *   **Scope:** Add required `defaultLocale: string` parameter to `pickLocalizedValue`, `rollPersonaIndices`, and `resolvePersonaView` (replacing hardcoded `"en"` checks and falling back to the first available locale key).
19. `packages/engine/src/index.ts` (**Modify**)
    *   **Scope:** Export `createGameSession`, `createFetchFetcher`, `resolveAvatarAssetPath`, `TurnDelta`, `HydrationStatus`, and `StateStorage`.
20. `packages/engine/tests/engine.test.ts` & fixture files (**Modify**)
    *   **Scope:** Upgrade inline mock `manifest.assets.beach_day` (`engine.test.ts:511-517`) and all 12 files under `packages/engine/tests/fixtures/mini-island/` (`manifest.json`, `chunks/chunk-1.json`, `chunks/chunk-2.json`, `chunks/global.json`, `locales/en/chunk-1.json`, `locales/en/chunk-2.json`, `locales/en/global.json`, `locales/th/chunk-1.json`, `locales/th/chunk-2.json`, `locales/th/global.json`, `assets/beach_day.svg`, `assets/jungle_night.svg`) to `SCHEMA_VERSION = 3` (adding PNG/WebP and audio entries). Test `createGameSession`, `state-store.ts` prototype-key rejection and `zerostory:save:<slug>` `"reset_world_changed"`, `persona.job` interpolation on endings, `turnDelta` projection, `defaultLocale` identity resolution, and static avatar fallback order.

*   **Phase 1 Checkpoint:** `bunx tsc -p packages/schema/tsconfig.build.json && bunx tsc -p packages/engine/tsconfig.build.json && bun test packages/schema packages/engine`

### Phase 2: Public `@zerostory/harness` and `@zerostory/compiler`

21. `packages/harness/package.json`, `packages/harness/tsconfig.json`, `packages/harness/tsconfig.build.json` (**Modify / Create**)
    *   **Scope:** Remove `"private": true`, add `"files": ["dist"]`, remove `playwright`, configure `tsconfig.build.json` (`noEmit: false`, `declaration: true`, `emitDeclarationOnly: false`, `rootDir: "./src"`, `outDir: "./dist"`, `include: ["src/**/*.ts"]`, `rewriteRelativeImportExtensions: true`).
22. `packages/harness/src/bundle-loader.ts` (**Create — moved from `packages/harness/src/cli.ts`**)
    *   **Scope:** Move `loadWorldBundleFromDir(distDir)` and update `manifest.identityPoolPath` → `manifest.identityPool?.path`.
23. `packages/harness/src/dedup.ts` (**Modify**)
    *   **Scope:** Tokenize via `Intl.Segmenter(defaultLocale, { granularity: "word" })` (default cosine threshold `0.78`, cross-chunk over `title + body`); emit `HarnessDiagnostic` items.
24. `packages/harness/src/i18n-qa.ts` (**Modify**)
    *   **Scope:** Anchor parity checks to `manifest.defaultLocale`. Add options objects for `validateLocalePair` and `validateAllLocales`. Implement `i18nProfile: "generic" | "mobile-compact"` (`"generic"` skips Thai-specific checks and mobile char budgets unless enabled via `localeRules[lang]`). Keep `DEFAULT_THAI_LATIN_ALLOWLIST` exported. Add `"persona.job"` to `ALLOWED_PERSONA_TOKENS`, allow `*.epilogue` alongside `*.body`, and emit `"warning"` when `enableProseTokens: false`.
25. `packages/harness/src/static-validator.ts` (**Modify**)
    *   **Scope:** Remove `WorldBible` import and delete `validateStoryletAgainstBible`. Accept optional `SourceProvenanceMap` to attach `file`, `pointer`, and `hint`. Validate `audioTag` against `manifest.assets` (`kind === "audio"`). Export `inspectEntity(bundle, id, kind?): InspectEntityResult` (returning ambiguous-match error if `kind` is omitted and IDs collide).
26. `packages/harness/src/monte-carlo.ts` (**Modify**)
    *   **Scope:** Pass `bundle.manifest.defaultLocale` to `rollPersonaIndices`. Keep `replayChoiceTrace` exported for `packages/harness/src/transcript.ts`. Export `replayRun(bundle, { seed, strategy, choices })` using `BotStrategy = "random" | "greedy" | "reckless" | "cautious" | "explorer"` (falling back to `strategy` when valid `choices` end early). Attach `BridgeBrief` directives (exempting `secret: true` endings).
27. `packages/harness/src/report-html.ts` (**Modify**)
    *   **Scope:** Replace inline `style="..."` attributes on heatmap cells/progress bars with CSS classes/custom properties so per-response CSP style hashes validate. Export `buildCoverageReportData()` alongside `generateCoverageReportHtml()`.
28. `packages/harness/src/playwright-smoke.ts` & `packages/harness/src/cli.ts` (**Delete**)
    *   **Scope:** Delete after moving `playwright-smoke.ts` (Phase 4) and `loadWorldBundleFromDir` (Item 22).
29. `packages/harness/src/index.ts` & `packages/harness/tests/harness.test.ts` (**Modify**)
    *   **Scope:** Drop `runPlaywrightSmoke` export and remove `runPlaywrightSmoke` import/test (`harness.test.ts:23`) and `WorldBible` tests. Export `loadWorldBundleFromDir`, `replayRun`, `inspectEntity`, and `buildCoverageReportData`. Add tests for `Intl.Segmenter` dedup, `generic` vs. `mobile-compact`, `persona.job`/`*.epilogue`, `audioTag`, `replayRun`, `inspectEntity`, and provenance mapping.
30. `packages/compiler/package.json`, `packages/compiler/tsconfig.json`, `packages/compiler/tsconfig.build.json` (**Create**)
    *   **Scope:** Public package (`"files": ["dist"]`, `exports` to `./dist/index.js` + `./dist/index.d.ts`, `rootDir: "./src"`, `outDir: "./dist"`, `include: ["src/**/*.ts"]`, `rewriteRelativeImportExtensions: true`, `lib: ["ES2022"]`, `types: ["bun"]`). Dependencies: `@zerostory/schema`, `@zerostory/engine`, `@zerostory/harness`, `fast-xml-parser` (`^4.5.0`), `zod` (`^4.0.0`). `optionalDependencies`: `@dicebear/core` (`9.2.2`), `@dicebear/open-peeps` (`9.2.2`), `@dicebear/notionists` (`9.2.2`), `@faker-js/faker` (`^10.6.0`).
31. `packages/compiler/src/fs-security.ts` (**Create — refactored from `packages/forge/src/asset-pack.ts`**)
    *   **Scope:** Keep `assertRelativeNoTraversal`, `confinePackRoot`, `confinePackEntry`; add `lstatSync` symlink rejection, `confinePath` (handling non-existent write targets via parent `realpathSync`), `assertSafeCleanTarget` (protecting `/`, `$HOME`, `worldDir`, ancestors, `storylets/`, `locales/`, `assets/`, `.zerostory-i18n/` even under `--force`, symlinks, and non-empty dirs without `manifest.json` unless `--force`), and `writeFileAtomic`.
32. `packages/compiler/src/source-loader.ts` (**Create**)
    *   **Scope:** Load `world.json`, `storylets/<chunkId>/<id>.json` (reject `id !== filenameStem`), `locales/<lang>/*.json` (reject `locales/<defaultLocale>/` overlay), optional `identity-pool.json`, and `assets/`. Emit coded exit-2 error on `recipe.json`-only dirs and notice `.zerostory-cache`. Move `buildChunkTrigger` from `packages/forge/src/exporter.ts:59` into this module (adding `"single"` → `{ op: "cmp_phase", cmp: "gte", value: 1 }`). Export shared 12-char `computeWorldHash()` and generate `SourceProvenanceMap`.
33. `packages/compiler/src/media/image-probe.ts` (**Create**)
    *   **Scope:** Pure-TS PNG (`IHDR`), WebP (`VP8`/`VP8L`/`VP8X`), JPEG (bounds-checked `SOF0`/`SOF1`/`SOF2`, stop at `SOS`/`EOI`, reject `segmentLength < 2` or `0` dims), `maxImageDimension`/`maxImagePixels`, and `.mp3`/`.ogg`/`.wav` magic-byte checks (`ID3`/MPEG sync, `OggS`, `RIFF`+`WAVE`).
34. `packages/compiler/src/media/svg-sanitizer.ts` (**Create — refactored from `packages/forge/src/svg-sanitizer.ts`**)
    *   **Scope:** Retain `processEntities: false`, `style` ban, and `LOCAL_URL_REGEX`. **Add** `<!DOCTYPE` rejection (`SVG_DOCTYPE`) and nesting-depth enforcement (`MAX_SVG_DEPTH = 32`, `SVG_DEPTH_EXCEEDED`), plus `viewBox`→`width`/`height` derivation. Hard-reject disallowed active-content constructs (`XSS`/`XXE`) and missing dimensions; strip non-rendering editor metadata with `warnings[]`.
35. `packages/compiler/src/media/asset-bundler.ts` (**Create — refactored from `asset-pack.ts`, `avatar-pack.ts`, `scene-art/local-pack.ts`**)
    *   **Scope:** Discover `assets/scenes/`, `assets/avatars/`, `assets/audio/`. Reject duplicate filename stems within or across `scenes/` and `audio/`. Synthesize `"default"` avatar manifest when `pack.json` is absent and `default.<ext>` exists (default `pixelated: false`, derived dimensions/bytes/sha256). Check `media.sceneAspect` (default `1:1 ± 5%` relative), emitting warnings by default and failing under `--strict`. Propagate `pixelated` flag onto manifest entries.
36. `packages/compiler/src/generators/dicebear-avatars.ts` (**Create**)
    *   **Scope:** Dynamically import `@dicebear/*` (`9.2.2`), render sanitized SVGs for every `(variant, ageStage, mood)` combination using deterministic seed `${seed}_${variant}_${ageStage}_${mood}` into `assets/avatars/`, and write `pack.json`. Throw coded exit-2 error with install hint if optional dependencies are missing.
37. `packages/compiler/src/generators/identity-pool.ts` (**Create — refactored from `packages/forge/src/identity-compiler.ts`**)
    *   **Scope:** Dynamically import `@faker-js/faker`, generate `<worldDir>/identity-pool.json` preserving `MAX_IDENTITY_POOL_GZIP_BYTES = 25 KB` (with `city.en` fallback for non-`en`/`th` locales in `COUNTRY_CATALOG`). Throw coded exit-2 error if missing.
38. `packages/compiler/src/i18n-diff.ts` (**Create**)
    *   **Scope:** Compare default-locale SHA-256 hashes against `.zerostory-i18n/<locale>.lock.json` and `locales/<lang>/*.json`. Require `--locale <lang>` or `--all-locales` on `--update-lock`; fail when `missingKeys` is non-empty unless `--allow-partial` is passed.
39. `packages/compiler/src/exporter.ts` (**Create — refactored from `packages/forge/src/exporter.ts`**)
    *   **Scope:** Emit data-only headless World Packs to `dist/` (preserving `assets/scenes/`, `assets/audio/`, `assets/avatars/`, `assets/identity-pool.json`). When `withWebShell` is set, emit **both** `dist/` and `dist-web/` (placing World Pack in `dist-web/__pack__/`, rewriting `index.html` OG tags and `<meta name="zerostory-pack-base" content="./__pack__">`). Validate `assertSafeCleanTarget` before cleaning.
40. `packages/compiler/src/preview-server.ts` (**Create**)
    *   **Scope:** Export `createVirtualPreviewServer({ distDir, shellDir, host, port, mountPrefix?, cspHeader? }): VirtualPreviewServerHandle` (`{ url, port, stop() }`), explicit MIME map (`.html`, `.js`, `.css`, `.json`, `.svg`, `.webp`, `.png`, `.jpeg`, `.mp3`, `.ogg`, `.wav`), `nosniff`, and injecting/rewriting `<meta name="zerostory-pack-base">` (error if `index.html` is unreadable).
41. `packages/compiler/src/scaffold.ts` (**Create**)
    *   **Scope:** Implement `initWorld(targetDir, { template: "minimal" | "lighthouse" })` writing `world.json`, starter storylet, `1:1` SVG, and `.gitignore` (`minimal`), or copying the reference world template (`lighthouse`).
42. `packages/compiler/src/index.ts` (**Create**) & compiler tests (**Create**):
    *   `packages/compiler/tests/fs-security.test.ts`
    *   `packages/compiler/tests/image-probe.test.ts`
    *   `packages/compiler/tests/svg-sanitizer.test.ts`
    *   `packages/compiler/tests/source-loader.test.ts`
    *   `packages/compiler/tests/i18n-diff.test.ts`
    *   `packages/compiler/tests/generators.test.ts`
    *   `packages/compiler/tests/exporter.test.ts`

*   **Phase 2 Checkpoint:** `bunx tsc -p packages/harness/tsconfig.build.json && bunx tsc -p packages/compiler/tsconfig.build.json && bun test packages/harness packages/compiler`

### Phase 3: Public `@zerostory/cli`, `skills/zerostory/SKILL.md`, and `worlds/lighthouse-test/`

43. `packages/cli/package.json`, `packages/cli/tsconfig.json`, `packages/cli/tsconfig.build.json`, `packages/cli/scripts/stage-assets.ts` (**Create**)
    *   **Scope:** Public package (`"name": "@zerostory/cli"`, `"bin": { "zerostory": "./dist/cli.js" }`, `"engines": { "bun": ">=1.2" }`, `"files": ["dist", "assets"]`). `tsconfig.build.json` (`rootDir: "./src"`, `outDir: "./dist"`, `include: ["src/**/*.ts"]`, `lib: ["ES2022"]`, `types: ["bun"]`). Dependencies: `@zerostory/schema`, `@zerostory/engine`, `@zerostory/harness`, `@zerostory/compiler`, `@zerostory/studio`. `scripts/stage-assets.ts` (`prepack`, assuming `apps/web/dist-shell` exists) copies `skills/zerostory/SKILL.md` and `apps/web/dist-shell/` into `packages/cli/assets/` (does **not** copy `apps/studio/ui/build/`, which `@zerostory/studio` owns). Preserve `#!/usr/bin/env bun` shebang and executable bit on `dist/cli.js`.
44. `packages/cli/src/assets.ts` (**Create**)
    *   **Scope:** Dual-mode `import.meta.dir` resolver checking `../assets/...` first and monorepo sibling paths second.
45. `packages/cli/src/cli.ts` (**Create**)
    *   **Scope:** Stateless dispatcher reading `cliVersion` from `packages/cli/package.json`, defaulting `[worldDir]` to `process.cwd()`, emitting pre-truncation `summary` counts in `CliJsonEnvelope` on `stdout` (`stderr` for human logs), `--limit 50`/`--all`, and exit codes `0`/`1`/`2`.
46. `packages/cli/src/commands/` (**Create**):
    *   `init.ts`, `schema.ts`, `validate.ts`, `i18n.ts`, `simulate.ts`, `replay.ts`, `inspect.ts`, `generate.ts`, `build.ts`, `preview.ts`, `studio.ts` (dynamically imports `@zerostory/studio`), `skills.ts` (byte-level comparison, no YAML frontmatter parser).
47. `packages/cli/tests/cli.test.ts` (**Create**)
    *   **Scope:** Verify `--json` envelope contract, exit codes `0`/`1`/`2` (including `recipe.json`-only dir and missing optional dep), `--limit` truncation, `--include-traces` `--max-traces` cap, `schema --json`, `skills install` byte-diff conflict handling, and execution from `/tmp`.
48. `skills/zerostory/SKILL.md` (**Create**)
    *   **Scope:** Concise (~100 lines) portable guide documenting the authoring loop, `1:1` media defaults, and optional `generate` commands without duplicating Zod schemas.
49. `worlds/lighthouse-test/recipe.json` (**Delete**) & deterministic reference world files (**Create**)
    *   **Scope:** `world.json` (`defaultLocale: "en"`, `locales: ["en", "th"]`, stats `lantern`/`sanity`, axes `resolve`, milestones `first_watch`/`storm_held`, endings `ending_beacon_lit` [`category: "rescue"`], `ending_dark_watch` [`category: "death"`], `ending_lost_at_sea` [`category: "death"`], `fallbackEndingId: "ending_lost_at_sea"`, `archetypes` with `priority`, `media.sceneAspect: { width: 1, height: 1, tolerance: 0.05 }`, `winRateBand: [0.15, 0.85]`); `storylets/chunk_day1/` (`s01_arrival.json` .. `s06_nightfall.json`); `storylets/chunk_day2/` (`s07_oil_leak.json` .. `s12_dawn_horizon.json`); `locales/th/{global,chunk_day1,chunk_day2}.json`; `.zerostory-i18n/th.lock.json`; `assets/scenes/{lantern_room,generator_room,lighthouse_interior,rocky_base}.svg`; `assets/avatars/pack.json` + generated DiceBear SVGs; `identity-pool.json`. Verify `simulate --runs 1000` exits `0`.

*   **Phase 3 Checkpoint:** `bunx tsc -p packages/cli/tsconfig.build.json && bun test packages/cli`, then run `validate`/`i18n diff`/`simulate --runs 1000`/`build` on `worlds/lighthouse-test` from `/tmp`.

### Phase 4: `apps/web` and Public `@zerostory/studio`

50. `apps/web/package.json` (**Modify**)
    *   **Scope:** Remove `@dicebear/core`, `@dicebear/open-peeps`, `@dicebear/notionists`. Keep existing `playwright` (`^1.51.0`) in `devDependencies`; add `"smoke": "bun test tests/smoke.test.ts"`.
51. `apps/web/index.html` (**Modify**)
    *   **Scope:** Add `<meta name="zerostory-pack-base" content="." />` marker for `exporter.ts`, `preview-server.ts`, and Studio's preview host.
52. `apps/web/src/avatars/notionists.ts`, `apps/web/src/avatars/open-peeps.ts`, `apps/web/src/avatars/types.ts` (**Delete**)
    *   **Scope:** Remove v1 browser `@dicebear/*` wrapper modules.
53. `apps/web/build.ts` (**Modify**)
    *   **Scope:** Remove `dist-avatars/*.js` bundling loop; enforce `< 20 KB` gzipped JS budget on `apps/web/dist-shell/app.js`.
54. `apps/web/src/main.ts` (**Modify**)
    *   **Scope:** Read pack base from `<meta name="zerostory-pack-base">` (default `"."`); read `manifest.avatarPack?.path` (replacing `manifest.avatarAsset` at line 910); use `createGameSession` and `resolveAvatarAssetPath` rendering `<img src="...">` (never inline `innerHTML` SVG); set CSS `--scene-aspect` and `image-rendering: pixelated` when `pixelated: true`; migrate hardcoded EN/TH UI chrome strings to `ui.*` locale keys with key-string fallback.
55. `apps/web/src/styles.css` (**Modify**)
    *   **Scope:** Replace `.scene-stage { aspect-ratio: 2 / 1; }` with `aspect-ratio: var(--scene-aspect, 1 / 1);` and frame `1:1`, `16:9`, and `9:16` assets without unintended cropping or viewport overflow; add `.pixelated { image-rendering: pixelated; }`.
56. `apps/web/src/card-renderer.ts` (**Modify**)
    *   **Scope:** Delete duplicate `resolveAvatarPackEntryPath` (reuse `resolveAvatarAssetPath` from `@zerostory/engine`). Update canvas from `1080×1350` (4:5) to `1080×1920` (9:16): full-bleed `1080×1080` square scene stage (`y = 0..1080`, `contain` over palette background for non-`1:1` art, `imageSmoothingEnabled = false` when `pixelated`), circular-masked `168×168` horizon avatar (`x = 848, y = 996`, `4px` border), and `840px` below (`y = 1080..1920`) for ending badge, persona row, title, archetype, milestones, stats footer, and metadata.
57. `apps/web/src/smoke-runner.ts` (**Create — moved from `packages/harness/src/playwright-smoke.ts`**) & `apps/web/tests/smoke.test.ts` (**Modify**)
    *   **Scope:** Remove `../src/avatars/*` imports and `dist-avatars/open-peeps.js` copy tests. Mount headless `worlds/lighthouse-test/dist` via `createVirtualPreviewServer` verifying `1:1` scene framing, static `<img>` avatars, locale switching, and `1080×1920` PNG card export.
58. `apps/studio/package.json`, `apps/studio/server/tsconfig.json`, `apps/studio/server/tsconfig.build.json` (**Modify / Create**)
    *   **Scope:** Remove `"private": true`; add `"files": ["dist", "ui/build"]` and `"exports": { ".": { "types": "./dist/server/index.d.ts", "import": "./dist/server/index.js", "default": "./dist/server/index.js" } }`; replace `@zerostory/forge` with `@zerostory/compiler` and `@zerostory/harness`; retain `fflate` (`^0.8.2`). `tsconfig.build.json`: `"noEmit": false`, `"declaration": true`, `"emitDeclarationOnly": false`, `"rootDir": ".."`, `"outDir": "../dist"`, `"include": ["./**/*.ts"]`, `"rewriteRelativeImportExtensions": true`.
59. `apps/studio/server/index.ts` (**Modify**)
    *   **Scope:** Export `startStudioServer({ rootDir, port, previewPort?, uiBuildDir?, shellDir? })`. Update `joinUiBuildDir()` to resolve `../../ui/build` from compiled `dist/server/index.js` (with `../ui/build` fallback for dev TS). Start the cookie-free preview listener on `localhost:<previewPort>` (`port: 0` default). Print `/auth?token=<launchSecret>` URL and restart recovery note.
60. `apps/studio/server/routes.ts` (**Modify**)
    *   **Scope:** Delete `/api/settings`, `/api/provider/models`, `/api/provider/test`, `/api/projects/:slug/runs*`, `/api/projects/:slug/chat*`, `/api/projects/:slug/stages*`, `/api/projects/:slug/plan`, and `/api/avatars/:style.js`. Reuse `safeTokenEquals`; tighten **both** `isLocalHostHeader` (`:126-135`) and `isLocalOriginHeader` (`:150`) to exact bound `scheme + host + port` (rejecting missing `Origin` on mutating endpoints). Implement the §7 REST table (sanitized duplicate slugs, `412 Precondition Failed` / `428 Precondition Required` raw-byte `ETag`/`If-Match`, per-world build/export mutex, `fflate.zipSync` with symlink confinement, `runs <= 10000`, `Referrer-Policy: no-referrer` on `/auth`, and per-response CSP hashes on `localhost:<previewPort>`).
61. `apps/studio/server/events.ts` (**Create**) & `apps/studio/server/ws.ts` (**Delete**)
    *   **Scope:** Replace LLM `RunEventHub` with trailing 250ms debounced `fs.watch` ignoring `dist/`, `dist-web/`, `.git/`, `node_modules/`, `report.html`, `report.json`, and `*.tmp`, streaming SSE events (`event:` + JSON `data:`). Log warning on `inotify` failure and leave manual buttons active.
62. `apps/studio/ui/src/routes/settings/+page.svelte`, `apps/studio/ui/src/routes/projects/[slug]/run/+page.svelte`, `apps/studio/ui/src/lib/components/WorldChatDrawer.svelte` (**Delete**)
    *   **Scope:** Remove Provider Settings, Forge LLM Run page, and AI Chat drawer.
63. `apps/studio/ui/src/lib/components/WorldMeridian.svelte` (**Modify**)
    *   **Scope:** Remove `WorldChatDrawer` import and render, `"Ask to Fix / Edit"` button, and `"Forge Run"` tab linking to `/projects/[slug]/run`.
64. `apps/studio/ui/src/lib/api.ts`, `apps/studio/ui/src/lib/stores/workspace.svelte.ts`, `apps/studio/ui/src/routes/+layout.svelte`, `apps/studio/ui/src/routes/+page.svelte` (**Modify**)
    *   **Scope:** Remove `/api/settings`, LLM model footer, chat drawer state, and both `/settings` links (`+layout.svelte:72` and `:113`). Switch live updates to SSE `EventSource`; surface target directory, staleness badges, and Validate/Simulate/Build action buttons.
65. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (**Modify**)
    *   **Scope:** Keep URL `/projects/[slug]/recipe` to preserve bookmarks/links. Remove `/api/avatars/${styleId}.js` loader (`:102`) and `/projects/[slug]/run` link (`:471`). Patch loaded `world` object on save (preserving unedited fields). Bind to `GET`/`PUT /api/projects/:slug/world` with quoted `ETag`/`If-Match`, conflict banner + reload button on `412`, and render returned cross-file `diagnostics`.
66. `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte` & `apps/studio/ui/src/routes/projects/[slug]/coverage/+page.svelte` (**Modify**)
    *   **Scope:** Point preview/report iframes to `localhost:<previewPort>` returned by `/api/projects/:slug/preview-url`. Remove `/projects/[slug]/run` links (`coverage/+page.svelte:47`, `preview/+page.svelte:109,125`). Update scene thumbnails to dynamic `bgAsset` aspect ratios (replacing hardcoded `2:1` text and `.scene-thumb-wrap` CSS); bump stale-schema banner from `< 2` to `< 3`; read locales dynamically from `manifest.locales`; keep State Debugger and add copyable CLI command (`zerostory validate "<worldDir>" --json`).
67. `apps/studio/tests/server.test.ts` (**Modify**)
    *   **Scope:** Remove `packages/forge/tests/mock-llm.ts` import (`:7-10`). Verify `Host`/`Origin` (`403`), missing/invalid `zerostory_session` cookie (`401`), missing `If-Match` (`428`), mismatched `If-Match` (`412`), weak/`*` `If-Match` rejection, invalid `world.json` (`400`), overlapping build/export (`409`), symlink rejection, `localhost:<previewPort>` cookie isolation + per-response `report.html` CSP hash + `nosniff`, `fflate.zipSync` (`pack` vs. `web`), duplicate slug sanitization, watcher ignore rules, and `rootDir` outside repo cwd.

*   **Phase 4 Checkpoint:** `bun run build:web && bun run build:studio && bun run --cwd apps/web smoke && bun test apps/studio`

### Phase 5: Remove `packages/forge`, Legacy Cleanup, Root Scripts & Docs

68. `packages/schema/src/predicate.ts` (**Modify**)
    *   **Scope:** Delete `Depth1PredicateSchema`, `Depth2PredicateSchema`, and `BoundedPredicateSchema`.
69. `packages/forge/` (**Delete directory**)
    *   **Scope:** Delete all 29 files after Phase 2–4 migration completes:
        *   4 base: `package.json`, `tsconfig.json`, `src/index.ts`, `src/cli.ts`
        *   11 LLM/checkpoint: `src/llm-client.ts`, `src/prompts.ts`, `src/pipeline.ts`, `src/translator.ts`, `src/chat-assistant.ts`, `src/env-store.ts`, `src/run-logger.ts`, `src/checkpoint-store.ts`, `src/stage-artifacts.ts`, `src/impact-planner.ts`, `src/active-world-compiler.ts`
        *   4 scene-art: `src/scene-art/procedural-vector.ts`, `src/scene-art/motifs.ts`, `src/scene-art/local-pack.ts`, `src/scene-art/types.ts`
        *   5 deterministic (moved in Phase 2): `src/exporter.ts`, `src/svg-sanitizer.ts`, `src/asset-pack.ts`, `src/avatar-pack.ts`, `src/identity-compiler.ts`
        *   5 tests: `tests/active-world-compiler.test.ts`, `tests/chat-stream.test.ts`, `tests/forge.test.ts`, `tests/impact-planner.test.ts`, `tests/mock-llm.ts`
70. `worlds/mountain-shrine/` (**Delete directory**)
    *   **Scope:** Remove legacy `worlds/mountain-shrine/` (`recipe.json`, `report.html`, `dist/`).
71. `worlds/island-7-days/recipe.json` (**Delete**) & `worlds/island-7-days/world.json` (**Create**)
    *   **Scope:** Write a schema-valid starter `world.json` (`defaultLocale: "en"`, `locales: ["en", "th"]`, minimal `chunks`/`stats`/`axes`/`endings`/`fallbackEndingId`, zero storylets; passes `WorldSourceConfigSchema` but not full simulation gates until authored).
72. `package.json` (**Modify**)
    *   **Scope:** Remove `forge` script and remove `playwright` from root `devDependencies`. Update scripts:
        *   `"build:packages": "bunx tsc -p packages/schema/tsconfig.build.json && bunx tsc -p packages/engine/tsconfig.build.json && bunx tsc -p packages/harness/tsconfig.build.json && bunx tsc -p packages/compiler/tsconfig.build.json && bunx tsc -p apps/studio/server/tsconfig.build.json && bunx tsc -p packages/cli/tsconfig.build.json"`
        *   `"typecheck"`: replace `packages/forge` with `packages/compiler` and `packages/cli`
        *   `"zerostory": "bun run packages/cli/src/cli.ts"`
        *   `"harness": "bun run packages/cli/src/cli.ts simulate"`
        *   `"studio": "bun run packages/cli/src/cli.ts studio"`
        *   `"smoke:web": "bun run --cwd apps/web smoke"`
        *   Retain `"build:web"` and `"build:studio"`.
73. `.gitignore` (**Modify**)
    *   **Scope:** Retain existing `dist/` and `worlds/*/report.html`; add `worlds/*/dist-web`, `worlds/*/report.json`, and `packages/cli/assets`.
74. `README.md` (**Modify**)
    *   **Scope:** Update quick start, architecture diagram, CLI reference, custom Web UI ESM guide, Bun `>= 1.2` CLI requirement, position `worlds/lighthouse-test` as the runnable reference world, `1:1` scene art default, and `1080×1920` result card dimensions.

### Verification Plan

*   **Builds & Zero-Dependency Check:**
    *   `bun run build:packages` — compiles `schema`, `engine`, `harness`, `compiler`, `studio`, and `cli` to ESM `.js` + `.d.ts`.
    *   Verify zero runtime deps in `@zerostory/engine`: `bun -e 'const p = await Bun.file("packages/engine/package.json").json(); if (Object.keys(p.dependencies ?? {}).length) process.exit(1);'`.
    *   `bun run build:web` — builds `apps/web/dist-shell/` and enforces `< 20 KB` gzipped `app.js`.
    *   `bun run build:studio` — builds Studio SvelteKit static UI (`apps/studio/ui/build/`).
    *   `bun run --cwd packages/cli prepack` — stages `SKILL.md` and `dist-shell/` into `packages/cli/assets/`.
*   **Typecheck & Lint:**
    *   `bun run typecheck` — passes across all packages, `apps/web`, and `apps/studio` (server + `svelte-check`).
    *   `bun run lint` — `bunx biome check .` passes with zero warnings/errors.
*   **Tests & Removed-Symbol Check:**
    *   `bun test` — passes across `schema`, `engine`, `harness`, `compiler`, `cli`, and `studio`.
    *   Search `packages/`, `apps/`, and `skills/` (excluding negative-assertion test strings) confirming zero remaining references to `LlmClient`, `OPENAI_API_KEY`, `active-world-compiler`, `procedural-vector`, `WorldBible`, or `BoundedPredicateSchema`.
*   **End-to-End Offline Zero-LLM CLI & Browser Smoke:**
    *   From `/tmp`, run `zerostory validate <repo>/worlds/lighthouse-test --json`, `zerostory i18n diff <repo>/worlds/lighthouse-test --json`, `zerostory simulate <repo>/worlds/lighthouse-test --runs 1000 --json`, and `zerostory build <repo>/worlds/lighthouse-test --json` verifying valid JSON envelopes on `stdout` (no non-JSON text on `stdout`) and exit code `0`.
    *   Verify `worlds/lighthouse-test/dist/` contains zero `.html`, `.js`, or `.css` files.
    *   Run `bun run smoke:web` verifying `1:1` scene framing, static `<img>` avatars, locale switching, and `1080×1920` PNG result card export.
    *   Verify `zerostory skills install --target /tmp/test-skills` exits `0` and writes `SKILL.md` to `/tmp/test-skills`.

--------------------------------------------------------------------------------

*Drafted with EGM*
