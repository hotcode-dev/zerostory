# Opt-In Reactive Avatars: CC0 Vector & Local Portrait Packs (Milestone 2)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

Milestone 1 ([procedural-scene-art-and-4x5-card.md](./procedural-scene-art-and-4x5-card.md)) established build-time `2:1` procedural scenes, a portable `pack.json` asset-pack contract for local scene packs, a split-panel mobile shell, and a `4:5` (`1080x1350`) editorial share card with a reserved horizon avatar slot. However, ZeroStory games still lack a visible protagonist portrait that reacts to the player's journey.

This design document covers **Milestone 2**: an **opt-in, mood- and aging-reactive protagonist avatar system** supporting two author-selectable modes behind one provider-agnostic semantic interface:
1. **Parametric CC0 Vector Avatars** (`@dicebear/open-peeps` and `@dicebear/notionists`), dynamically updated at runtime from `GameState` using a deterministic seed and declarative mood/aging trait rules.
2. **Optional Local Avatar Packs** extending Milestone 1's `pack.json` contract with `kind: "avatar"` and static `format: "webp"` portraits, swapping images by `(ageStage, mood)` for pixel-art or illustrated worlds (such as PixelLab exports or custom portrait sets).

## The Problem

1. **Missing Protagonist Identity & Share-Card Anchor:** Life-sim and survival games (such as *1 in 8 Billion* and *หนึ่งชีวิต ณ กรุงศรี*) anchor player identity around a character portrait that visibly reflects stress, health, triumph, and aging across the run. Without a portrait on the HUD and the reserved `4:5` share-card slot, runs lack a visual protagonist anchor.
2. **Risk of Genre Lock-In:** Not every ZeroStory world is a multi-decade life-sim. Short 2–7 day survival worlds (`island-7-days`, `lighthouse-test`) need the ability to enable mood-only reactivity or disable avatars without forcing aging or hardcoded stat names (`health`/`stress`).
3. **Bundle Budget & Licensing Hazards:**
    *   Importing `@dicebear/core` + multiple styles directly into `apps/web/src/main.ts` breaks `apps/web`'s `<= 20 KB` gzipped `app.js` budget, and `exporter.ts`'s blind `cpSync` would ship unused avatar styles into every world.
    *   Non-CC0 avatar packs (`@dicebear/micah` under CC BY 4.0, `avataaars` under custom artist terms) create mandatory attribution obligations on every exported game and shared PNG card.
4. **No Native Aging Parameter in Vector Avatar Libraries:** DiceBear styles expose discrete facial features (hair color, facial hair, glasses, mouth/eyes) rather than a numeric age slider, requiring an explicit, testable ZeroStory trait-mapping layer so aging behaves predictably without applying facial hair to child or non-bearded presets.

## Goals

*   **Opt-In per `WorldRecipe`:** Worlds without `recipe.avatar` ship zero avatar code and zero avatar assets, keeping `apps/web/dist-shell/app.js` `<= 20 KB` gzipped.
*   **Provider-Agnostic Semantic Boundary:** `packages/schema` and `packages/engine` never import DiceBear or store vendor option keys in `GlobalChunk`. `packages/engine` deterministically resolves `(seed, mood, ageStage)` from `GameState` using declarative `PredicateSchema` rules declared in `WorldRecipe` (with explicit precedence and defaults).
*   **CC0-1.0 Built-In Vector Styles (v1):** Support two CC0-1.0 parametric styles (`open-peeps` and `notionists`) behind a shared `AvatarPackModule` interface with zero attribution overhead under ZeroStory's Apache-2.0 license.
*   **Optional Local Avatar Pack Mode:** Extend Milestone 1's `pack.json` manifest with `kind: "avatar"` and static `format: "webp"` portraits keyed by `ageStage` and `mood` (with deterministic fallback to `"default"`), aligning with Milestone 1's local `.webp` scene packs and sharing the same path-confinement and binary validation primitives.
*   **Selective Per-World Lazy Export & Budget Guard:** Build each vector avatar style as an isolated ESM chunk (`apps/web/dist-avatars/<styleId>.js`) and update Forge to copy only the single selected style (or only the referenced local avatar pack images) into `dist/assets/`. Enforce a `<= 140 KB` gzipped secondary ceiling on avatar chunks during build/export (empirically grounded: `open-peeps.js` = `105.89 KB` gzip, `notionists.js` = `120.87 KB` gzip).
*   **Live HUD & `4:5` Share Card Integration:** Render the reactive portrait in the mobile shell's `.scene-stage` badge and composite it into the Milestone 1 reserved horizon avatar slot on the `1080x1350` `card-renderer.ts` Canvas PNG via a separate `drawImage()` pass (avoiding `<defs>` ID collisions and known SVG/cross-origin Canvas taint vectors over HTTP/HTTPS).
*   **Preserve Stage 1/2 LLM Checkpoints:** Exclude `recipe.avatar` from `computeStage1Hash()` so switching avatar styles, mood rules, or local avatar packs in Studio never invalidates Stage 1/2 LLM checkpoints.

## Non-Goals

*   **CC BY 4.0 / Custom-License Avatar Styles in v1:** `@dicebear/micah` (`vue-color-avatar`), `avataaars`, and any non-CC0 art packs are excluded from v1 built-ins to avoid automated attribution plumbing.
*   **Bespoke Third Vector Style (`noto-avatar`) in v1:** Vendoring and aligning raw SVG layers for a third monochrome style overlaps with `@dicebear/notionists` and lacks verified CC0-1.0 upstream provenance.
*   **Animated Multi-Frame Spritesheets in v1:** Multi-frame sprite-sheet avatar packs (`frames`, `fps`, CSS `steps()` animation, and Canvas frame-0 cropping) are deferred until a shipping producer/pack exists, matching Milestone 1's deferral.
*   **Standalone Studio Recipe Live-Avatar Preview Widget in v1:** Studio Recipe editing persists `recipe.avatar` configuration and relies on Studio's existing **Preview** tab (which serves `worlds/<slug>/dist/`) rather than adding a dedicated avatar-chunk preview server route and Svelte simulator.
*   **Calling Hosted Avatar APIs at Runtime:** DiceBear's public HTTP API is non-commercial and breaks offline play (`playwright-smoke.ts` fails on external network requests).
*   **Milestone 3 — Build-Time Faker Identity Pools:** Random nationalities, localized names, and `{{persona.*}}` prose interpolation are designed in [faker-identity-pools.md](./faker-identity-pools.md).
*   **Importing React (`notion-avatar`) or Vue (`vue-color-avatar`) Frameworks:** Only plain TypeScript/SVG adapters or static `.webp` packs are permitted in `apps/web`.
*   **Custom End-User Avatar Editor UI:** Players receive a deterministic seed-derived avatar per playthrough (consistent across reloads); building a manual character-creator screen is out of scope for v1.

## Open Questions

None.

## Critical User Journeys (CUJs)

### CUJ 1: Author Enables a CC0 Parametric Avatar in Studio

*   **Given:** A world author opens an existing `WorldRecipe` in Studio (or edits `recipe.json`).
*   **When:** The author enables `avatar`, selects a CC0 style (`open-peeps` or `notionists`), configures mood rules (e.g., `health <= 25 -> "distressed"`, `morale >= 75 -> "happy"`) and optional aging stages (`phase >= 5 -> "elder"`), and exports the world.
*   **Then:**
    *   Stage 1 and Stage 2 LLM checkpoints remain cached (zero LLM re-generation).
    *   Forge copies only the selected avatar chunk (`dist/assets/avatar-pack.js`) into `dist/` and checks its gzip size against the secondary chunk budget.
    *   `apps/web/dist-shell/app.js` remains `<= 20 KB` gzipped.

### CUJ 2: Player Sees Avatar React to Status & Aging During Play

*   **Given:** A player starts a playthrough of an avatar-enabled world on a `9:16` mobile browser.
*   **When:** The player makes choices that change stats (crossing a mood threshold) or advance phases (crossing an aging stage), then reloads the browser tab.
*   **Then:**
    *   The HUD avatar badge updates immediately to reflect the resolved `(mood, ageStage)` while preserving the player's consistent seed-based base identity (hair shape, skin tone, face structure).
    *   Reloading the tab restores the same avatar from the persisted `GameState.seed` and current state with zero layout shift (fixed `56x56` frame).

### CUJ 3: Player Exports a `4:5` Share Card Featuring Their Final Avatar

*   **Given:** A player reaches an ending in an avatar-enabled world (vector or local avatar pack) served over HTTP/HTTPS.
*   **When:** The player generates the `1080x1350` (`4:5`) shareable PNG result card.
*   **Then:**
    *   `card-renderer.ts` rasterizes the `2:1` scene and the player's final `(mood, ageStage)` avatar in separate `drawImage()` passes into the reserved horizon avatar slot (`imageSmoothingEnabled = false` when `pixelated === true`).
    *   The exported PNG passes Playwright headless Chromium `1080x1350` non-blank and zero-taint checks with no `<defs>` ID corruption.

### CUJ 4: Author Uses an Optional Local Avatar Pack (`pack.json`)

*   **Given:** An author has a local folder inside the world directory with `pack.json` (`kind: "avatar"`, `format: "webp"`, `license: "CC0-1.0"`, entries keyed by `default`, `happy`, `distressed`, `elder_neutral`, etc.).
*   **When:** The author sets `recipe.avatar.mode = "pack"` and `recipe.avatar.packPath` and runs Forge export.
*   **Then:**
    *   Forge validates `pack.json`, enforces `realpathSync()` path confinement and `.webp` binary checks via the shared asset-pack loader, copies only the pack's portrait images into `dist/assets/avatars/`, and ships zero vector avatar JS to `dist/`.
    *   `apps/web` renders the matching portrait inside `<img class="avatar-img">` (with `image-rendering: pixelated` when `pixelated === true`), falling back to `"default"` for unmapped states.

## Technical Plan (Architecture)

### High-Level Data Flow

```text
WorldRecipe (optional avatar: { mode: "vector" | "pack", moodRules, ageStages?, defaultMood? })
   │
   ├── Build Time (apps/web/build.ts)
   │    ├── dist-shell/app.js (<= 20 KB gzipped, ZERO DiceBear imports)
   │    └── dist-avatars/{open-peeps,notionists}.js (isolated ESM chunks)
   │
   ├── Forge Pipeline & Export (packages/forge/src/pipeline.ts + exporter.ts)
   │    ├── avatar unset   ──► copies NOTHING (0 KB overhead)
   │    ├── mode: "vector" ──► copies ONLY dist-avatars/<styleId>.js → dist/assets/avatar-pack.js
   │    └── mode: "pack"   ──► pipeline.ts calls loadLocalAvatarPack() → exporter copies dist/assets/avatars/*
   │
   └── Runtime (packages/engine + apps/web)
        ├── engine/avatar-resolver.ts: pure resolveAvatarState(GameState, GlobalAvatarConfig)
        │     ──► { seed, mood, ageStage }  (0 rendering/vendor deps)
        ├── apps/web/src/main.ts:
        │     ├── vector: dynamic import(manifest.avatarAsset.scriptPath + "?v=" + worldHash) → <img src="data:image/svg+xml,...">
        │     └── pack:   lookup entries["${ageStage}_${mood}"] ?? entries[mood] ?? entries[ageStage] ?? default → <img src="...">
        └── apps/web/src/card-renderer.ts:
              └── separate drawImage() pass into Milestone 1 reserved horizon avatar slot (non-fatal fallback)
```

### 1. Schema Contracts (`packages/schema`)

All avatar contracts live in a new file `packages/schema/src/avatar.ts` and are optional on `WorldRecipeSchema`, `GlobalChunkSchema`, and `WorldManifestSchema` (remaining on `SCHEMA_VERSION = 2` from Milestone 1).

*   **Semantic Enums (`packages/schema/src/avatar.ts`):**
    *   `AvatarMoodSchema`: `"neutral" | "happy" | "stressed" | "distressed" | "triumphant" | "dead"`
    *   `AvatarAgeStageSchema`: `"child" | "young" | "adult" | "elder"`
    *   `AvatarStyleIdSchema`: `"open-peeps" | "notionists"` (CC0-1.0)
*   **Declarative Rule & Pack Schemas (`packages/schema/src/avatar.ts`):**
    *   `AvatarMoodRuleSchema`: `{ mood: AvatarMood, priority: int, condition: Predicate }` (reuses existing `PredicateSchema` so authors bind arbitrary world stats/axes/flags/items).
    *   `AvatarAgeStageRuleSchema`: `{ stage: AvatarAgeStage, minPhase: int >= 1 }`.
    *   `AvatarConfigSchema`: discriminated union:
        *   `{ mode: "vector", styleId: AvatarStyleId, moodRules: AvatarMoodRule[] (default []), ageStages?: AvatarAgeStageRule[], defaultMood: AvatarMood (default "neutral") }`
        *   `{ mode: "pack", packPath: string, moodRules: AvatarMoodRule[] (default []), ageStages?: AvatarAgeStageRule[], defaultMood: AvatarMood (default "neutral") }`
    *   `GlobalAvatarConfigSchema`: provider-agnostic runtime config `{ moodRules: AvatarMoodRule[], ageStages?: AvatarAgeStageRule[], defaultMood: AvatarMood }` (strips `mode`, `styleId`, and `packPath`).
    *   `AvatarPackManifestSchema`: input schema for local `<packPath>/pack.json` extending Milestone 1's pack structure (`schemaVersion: 1`, `id`, `kind: "avatar"`, `format: "webp"`, `width`, `height`, `pixelated?: boolean`, `license: AssetPackLicenseSchema`, `entries: Record<string, { path: string }>` requiring a `"default"` key).
    *   `AvatarAssetManifestSchema`: discriminated union for `WorldManifest.avatarAsset`:
        *   `{ mode: "vector", scriptPath: string, styleId: AvatarStyleId }`
        *   `{ mode: "pack", format: "webp", pixelated: boolean, entries: Record<string, { path: string }> }`
*   **Manifest & Chunk Wiring (`packages/schema/src/world.ts`):**
    *   `WorldRecipeSchema`: add optional `avatar?: AvatarConfigSchema`. Exclude `avatar` from `computeStage1Hash()` in `packages/forge/src/checkpoint-store.ts`.
    *   `GlobalChunkSchema`: add optional `avatar?: GlobalAvatarConfigSchema`.
    *   `WorldManifestSchema`: add optional `avatarAsset?: AvatarAssetManifestSchema`.

### 2. Pure Semantic Resolver (`packages/engine`)

*   **`packages/engine/src/avatar-resolver.ts` (New, zero DOM/DiceBear imports):**
    *   `deriveAvatarSeed(gameSeed: number): number`: derives a deterministic unsigned 32-bit avatar seed from `GameState.seed` without advancing or perturbing `GameState.rngState`.
    *   `resolveAvatarState(state, config, endingCategory?) -> { seed, mood, ageStage }`:
        *   `mood`: if `endingCategory === "death"` -> `"dead"`; if `endingCategory === "rescue" || endingCategory === "secret"` -> `"triumphant"`; for any other `endingCategory` or active play, evaluate `config.moodRules` sorted by descending `priority` (preserving declaration order on ties) via `evaluatePredicate(rule.condition, state)` and return the first match (or `config.defaultMood`, defaulting to `"neutral"`).
        *   `ageStage`: if `config.ageStages` is defined and non-empty, pick the rule with the highest `minPhase <= state.phase`, falling back to the lowest-`minPhase` rule if `state.phase` is below all configured thresholds (preventing reverse aging); if `config.ageStages` is omitted or empty, return `"adult"` (preventing unintended age progression in 2–7 day worlds).
*   **`SessionView` & `ResultCardPayload` (`packages/engine/src/session.ts`):**
    *   Add optional `avatarState?: { seed: number; mood: AvatarMood; ageStage: AvatarAgeStage }` to `SessionView` and `ResultCardPayload` (populated in `getView()` and `getResultCardPayload()`). Static `avatarAsset` remains exclusively on `WorldManifest`.

### 3. Isolated Lazy Avatar Chunk Build & Trait Adapters (`apps/web`)

*   **Standalone Adapter Entrypoints (`apps/web/src/avatars/`):**
    *   Shared contract `AvatarPackModule`: `{ renderAvatarSvg(state: AvatarResolvedState): string }`.
    *   `apps/web/src/avatars/open-peeps.ts` and `apps/web/src/avatars/notionists.ts`: wrap `@dicebear/core` + `@dicebear/open-peeps` / `@dicebear/notionists` (CC0-1.0), mapping `mood` to package-supported facial expression options and `ageStage` to hair-greying and age-gated accessory/facial-hair rules while keeping base identity traits stable for a fixed `seed`.
    *   Shared `normalizeAvatarSvg(svg)` helper enforces explicit `256x256` dimensions/viewBox and rejects external URLs or `<foreignObject>` so Canvas rasterization avoids known SVG taint vectors over HTTP/HTTPS.
*   **Split Build & Secondary Budget Gate (`apps/web/build.ts`):**
    *   Keep `src/main.ts -> dist-shell/app.js` single-file with the `<= 20 KB` gzipped gate unchanged.
    *   Add a second build pass cleaning `apps/web/dist-avatars/` and compiling each adapter (`open-peeps`, `notionists`) as a standalone ESM bundle into `apps/web/dist-avatars/<styleId>.js`, enforcing a `<= 140 KB` gzipped secondary ceiling (measured: `open-peeps.js` = `105.89 KB` gzip, `notionists.js` = `120.87 KB` gzip).
*   **Runtime Integration (`apps/web/src/main.ts`, `apps/web/src/styles.css`, `apps/web/src/card-renderer.ts`):**
    *   **Unified `<img>` Rendering & Single-Slot Memoization:** Both modes render `<img class="avatar-img">` inside a fixed `56x56` circular `.avatar-badge` anchored inside `.scene-stage` bounds (avoiding `.scene-stage { overflow: hidden; }` clipping and `.play-panel` overlap). Vector mode loads the ESM chunk via dynamic `import()` using a runtime URL constructed from `manifest.avatarAsset.scriptPath`, memoizes the single active `${seed}:${ageStage}:${mood}` key, and encodes the SVG as a UTF-8 `data:image/svg+xml;charset=utf-8,...` URI (zero `ObjectURL` leaks, no multi-entry cache subsystem).
    *   **Local Avatar Pack Mode:** Resolves portrait key via `${ageStage}_${mood}` -> `${mood}` -> `${ageStage}` -> `"default"`, setting `.pixelated` (`image-rendering: pixelated`) when `manifest.avatarAsset.pixelated` is true.
    *   **Non-Fatal Degradation & `4:5` Share Card Compositing (`card-renderer.ts`):** If avatar chunk or image loading fails, `.avatar-badge` collapses and logs a structured `console.error` without interrupting gameplay. `renderResultCardPng(payload, avatarSource?)` awaits any in-flight vector chunk promise inside `try/catch` and draws the avatar in a separate `ctx.drawImage()` pass into the Milestone 1 reserved horizon avatar slot (falling back to the Milestone 1 `4:5` card without avatar on failure). Never concatenate backdrop and avatar SVG markup.

### 4. Forge Selective Export & Shared Local Pack Validation (`packages/forge`)

*   **Shared Asset-Pack Boundary (`packages/forge/src/asset-pack.ts` + `avatar-pack.ts`):**
    *   Extract `assertRelativeNoTraversal()`, `realpathSync()` confinement (`packPath` inside `worldDir` and entries inside `packRoot`), and `assertWebpMagicAndSize()` (`RIFF....WEBP` magic bytes + `<= 512 KB` per-file cap) from `packages/forge/src/scene-art/local-pack.ts` into `packages/forge/src/asset-pack.ts`.
    *   Implement `loadLocalAvatarPack(packPath, worldDir)` in `packages/forge/src/avatar-pack.ts` reusing those helpers, validating `AvatarPackManifestSchema` and square `width === height` portrait dimensions.
*   **Pipeline & Selective Export (`packages/forge/src/pipeline.ts` + `exporter.ts`):**
    *   In `pipeline.ts`: call `loadLocalAvatarPack(recipe.avatar.packPath, worldDir)` when `mode === "pack"` (mirroring `loadLocalScenePack`), populate `globalChunk.avatar` inside `buildInMemoryBundle()` so Stage 4 static validation checks `moodRules`, and pass compiled avatar assets + `avatarsDir` into `exportStaticWorld()`.
    *   In `exporter.ts`: copy nothing when `recipe.avatar` is omitted (`0 KB` added); copy only `dist-avatars/<styleId>.js` to `dist/assets/avatar-pack.js` (checking gzip size) when `mode === "vector"`; write pre-validated local pack `.webp` files to `dist/assets/avatars/` when `mode === "pack"`; emit `manifest.avatarAsset`, write semantic `globalChunk.avatar`, and include `recipe.avatar` + avatar asset content hash in `worldHash`.

### 5. Harness Validation, Chat Assistant & Studio UI (`packages/harness`, `packages/forge`, `apps/studio`)

*   **Static Validator (`packages/harness/src/static-validator.ts`):** Validate every `Predicate` inside `globalChunk.avatar?.moodRules` via `collectPredicateRefs()` (emitting `tier: 2` diagnostics `UNKNOWN_STAT`, `UNKNOWN_AXIS`, `MISSING_FLAG_PRODUCER`, `MISSING_ITEM_PRODUCER` and registering flag/item consumers in `producerConsumerMap`).
*   **Playwright Smoke (`packages/harness/src/playwright-smoke.ts`):** Serve `.js` assets with `Content-Type: application/javascript`. When `manifest.avatarAsset` is present, assert `.avatar-badge img` has a non-zero bounding box (`SMOKE_AVATAR_ZERO_BOX` on failure), zero `SMOKE_RUNTIME_ERRORS`, and valid `1080x1350` PNG card export.
*   **Studio & Chat Assistant (`apps/studio`, `packages/forge/src/chat-assistant.ts`):** Add an opt-in **Avatar** section to the Studio Recipe form (`Disabled` / `CC0 Vector` / `Local Avatar Pack`, style/packPath input, structured `moodRules` predicate editor, optional `ageStages` editor), wire `avatarsDir` in `apps/studio/server/index.ts` -> `routes.ts` -> `runForgePipeline()`, and expose `recipe.avatar` in `chat-assistant.ts`. Authors preview exported avatars in Studio's existing **Preview** tab.

## Alternatives Considered

### Alternative A: Curated Minimal CC0 Part-Layer Sheets (`<12 KB` Gzipped) Instead of Full `@dicebear/*` Chunks

*   **Pros:** Smaller secondary download (`<12 KB` vs full package bundles), uniform semantic part keys across styles, and zero runtime `@dicebear/core` dependency.
*   **Cons:** Fewer hairstyle, face, and accessory permutations per seed, plus upfront manual effort to extract, align, and maintain SVG part layers.
*   **Reason for Rejection:** Full lazy-loaded `@dicebear/*` ESM chunks preserve the full upstream trait catalog per playthrough while keeping `app.js <= 20 KB` gzipped and avoiding custom SVG asset maintenance.

### Alternative B: Include Non-CC0 Avatar Styles (`@dicebear/micah` / `vue-color-avatar`, `@dicebear/avataaars`) in v1

*   **Pros:** Adds flat-color portraits (`micah`, CC BY 4.0) and cartoon portraits (`avataaars`, custom artist terms).
*   **Cons:** CC BY 4.0 legally mandates visible creator attribution, license links, and modification notices on every exported static bundle and shared PNG result card; `avataaars` uses non-OSI custom terms.
*   **Reason for Rejection:** Restricting v1 built-in styles to CC0-1.0 (`open-peeps`, `notionists`) eliminates licensing compliance and attribution-rendering overhead under ZeroStory's Apache-2.0 license.

### Alternative C: Import `Mayandev/notion-avatar` (React) and `Codennnn/vue-color-avatar` (Vue 3) Directly

*   **Pros:** Reuses upstream UI components directly.
*   **Cons:** Pulls React and Vue 3 runtimes into a zero-framework `<= 20 KB` TypeScript web shell just to stack static SVG layers, and `Mayandev/notion-avatar` lacks verified CC0-1.0 artwork provenance.
*   **Reason for Rejection:** `@dicebear/notionists` (CC0-1.0) delivers the Notion-style monochrome portrait aesthetic via plain TypeScript/SVG with zero framework runtime overhead.

### Alternative D: Pre-Render a Finite Matrix of Avatar SVGs at Forge Build Time

*   **Pros:** Zero runtime avatar JS in `apps/web` (`0 KB` secondary chunk).
*   **Cons:** Every player sees the same pre-baked character (or a tiny fixed pool), losing seed-derived per-playthrough character identity.
*   **Reason for Rejection:** Seed-derived per-playthrough character identity with live mood and aging reactivity is a core Milestone 2 requirement.

### Alternative E: Fetch Avatars from DiceBear's Public HTTP API at Runtime

*   **Pros:** Zero local avatar bundle size.
*   **Cons:** DiceBear's hosted API is non-commercial only, breaks ZeroStory's zero-backend offline architecture, taints `<canvas>` on cross-origin/WebKit loads, and fails `playwright-smoke.ts` (`SMOKE_RUNTIME_ERRORS`).
*   **Reason for Rejection:** Violates ZeroStory's static offline-first contract and Apache-2.0 commercial redistribution goals.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Licensing:**
    *   All built-in v1 vector styles (`open-peeps`, `notionists`) are CC0-1.0; zero external network requests at runtime.
    *   `loadLocalAvatarPack(packPath, worldDir)` enforces `realpathSync()` confinement (`packPath` inside `worldDir`, portrait files inside `packRoot`), `RIFF....WEBP` magic-byte and `<= 512 KB` per-file checks, `width === height` validation, and `pack.json` `license` metadata.
    *   `normalizeAvatarSvg()` enforces explicit `256x256` dimensions/viewBox and rejects `<foreignObject>` or external `http(s)://` URLs to avoid known SVG Canvas taint vectors over HTTP/HTTPS.
*   **Performance & Bundle Budget:**
    *   `apps/web/dist-shell/app.js` stays `<= 20 KB` gzipped; worlds without `recipe.avatar` ship `0 KB` of avatar code/assets.
    *   Each isolated ESM avatar chunk in `apps/web/dist-avatars/<styleId>.js` is gated at `<= 140 KB` gzipped in `apps/web/build.ts` and `exporter.ts` (measured: `open-peeps.js` = `105.89 KB`, `notionists.js` = `120.87 KB`).
    *   Fixed `56x56` circular `.avatar-badge` reservation prevents Cumulative Layout Shift (CLS) while the lazy chunk or `.webp` portrait loads.
*   **Rollout & Rollback:**
    *   `WorldRecipe.avatar`, `GlobalChunk.avatar`, and `WorldManifest.avatarAsset` are optional under `SCHEMA_VERSION = 2`.
    *   `computeStage1Hash()` excludes `avatar`, allowing authors to toggle or change avatar modes/styles without re-running Stage 1/2 LLM generation.

--------------------------------------------------------------------------------

## Risks & Mitigations

*   **Dynamic `import()` Failure on `file://` Origins or Intermittent Offline Networks:** ESM dynamic `import()` fails when exported HTML is opened directly from `file://` (CORS) or when mobile connectivity drops after initial shell load. *Mitigation:* Wrap dynamic `import()` and image loading in `try/catch`, collapse `.avatar-badge` cleanly with structured `console.error`, and keep gameplay and `4:5` PNG export functional (falling back to the Milestone 1 card without avatar).
*   **`@dicebear/*` Chunk Size Exceeding `85 KB` Gzipped:** DiceBear styles bundle full SVG path dictionaries that bundlers cannot tree-shake. *Mitigation:* Measure actual gzipped sizes of `@dicebear/core` + `open-peeps` and `notionists` on the first Phase 2 `bun run build:web` run; if either exceeds `85 KB`, either update the documented secondary ceiling to the measured bound after review or revisit Alternative A (do not add a custom SVGO/vendoring pipeline).
*   **Canvas Share-Card Export Racing with Lazy Chunk Load:** A player could trigger PNG export before the lazy `avatar-pack.js` import finishes. *Mitigation:* `card-renderer.ts` awaits the already-started `import()` promise inside `try/catch` and falls back to the Milestone 1 `4:5` card layout on rejection.
*   **Local Avatar Pack Path Traversal, Symlink Escape, or Malformed `.webp` Binaries:** Untrusted or edited `packPath` / `pack.json` entries could reference files outside `worldDir` or non-WebP payloads. *Mitigation:* Share Milestone 1's hardened `realpathSync()` confinement and `assertWebpMagicAndSize()` helpers via `packages/forge/src/asset-pack.ts`, plus `width === height` validation.
*   **DiceBear PRNG Drift Across Mood/Age Transitions:** Overriding optional trait arrays or probabilities in `@dicebear/core` can perturb internal PRNG consumption and mutate unrelated base identity traits. *Mitigation:* Derive `facialHairProbability` deterministically from `seed` (`0` for `child`/`young`, deterministic seed bit for `adult`/`elder`) and add unit tests asserting base-trait stability for a fixed `seed` across all 6 moods × 4 age stages.

--------------------------------------------------------------------------------

## Future Improvements

*   **Automated CC-BY Attribution Pipeline:** Allow opting into CC BY 4.0 styles (`@dicebear/micah`) once automated attribution rendering is added to the exported web shell footer and `4:5` card metadata.
*   **Milestone 3 Integration:** Pair the Milestone 2 reactive avatar with Milestone 3's Faker-compiled localized identity header (`name`, `country`, `city`) on both the HUD and `4:5` share card ([faker-identity-pools.md](./faker-identity-pools.md)).
*   **Animated Pixel-Art Expressions:** Extend `pack.json` avatar packs with `format: "spritesheet"` (`frames`, `fps`), wrapper-clipped CSS `steps()` animation, and frame-0 Canvas cropping once a shipping sprite-sheet producer or pack exists.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Phase 1: Schema Contracts & Pure Engine Resolver

#### 1. `packages/schema/src/avatar.ts` (Create)

*   **Type / Scope:** TypeScript / Zod v4 Schema Module
*   **Proposed Changes:** Import `AssetPackLicenseSchema` from `./scene.ts` and `PredicateSchema` from `./predicate.ts`. Define and export:
    *   `AvatarMoodSchema = z.enum(["neutral", "happy", "stressed", "distressed", "triumphant", "dead"])`
    *   `AvatarAgeStageSchema = z.enum(["child", "young", "adult", "elder"])`
    *   `AvatarStyleIdSchema = z.enum(["open-peeps", "notionists"])`
    *   `AvatarMoodRuleSchema = z.object({ mood: AvatarMoodSchema, priority: z.number().int(), condition: PredicateSchema })`
    *   `AvatarAgeStageRuleSchema = z.object({ stage: AvatarAgeStageSchema, minPhase: z.number().int().min(1) })`
    *   `AvatarConfigSchema = z.discriminatedUnion("mode", [...])` with `moodRules: z.array(AvatarMoodRuleSchema).default([])`, `ageStages: z.array(AvatarAgeStageRuleSchema).optional()`, `defaultMood: AvatarMoodSchema.default("neutral")` for both `mode: "vector"` (`styleId: AvatarStyleIdSchema`) and `mode: "pack"` (`packPath: z.string().min(1)`).
    *   `GlobalAvatarConfigSchema = z.object({ moodRules: z.array(AvatarMoodRuleSchema), ageStages: z.array(AvatarAgeStageRuleSchema).optional(), defaultMood: AvatarMoodSchema })` (provider-agnostic; no `mode`, `styleId`, or `packPath`).
    *   `AvatarPackManifestSchema = z.object({ schemaVersion: z.literal(1), id: z.string().min(1), kind: z.literal("avatar"), format: z.literal("webp"), width: z.number().int().positive(), height: z.number().int().positive(), pixelated: z.boolean().default(false), license: AssetPackLicenseSchema, entries: z.record(z.string(), z.object({ path: z.string().min(1) })).refine((e) => "default" in e, "Avatar pack must define a 'default' entry") })`.
    *   `AvatarAssetManifestSchema = z.discriminatedUnion("mode", [z.object({ mode: z.literal("vector"), scriptPath: z.string().min(1), styleId: AvatarStyleIdSchema }), z.object({ mode: z.literal("pack"), format: z.literal("webp"), pixelated: z.boolean(), entries: z.record(z.string(), z.object({ path: z.string().min(1) })) })])`.
    *   `AvatarResolvedStateSchema = z.object({ seed: z.number().int().nonnegative(), mood: AvatarMoodSchema, ageStage: AvatarAgeStageSchema })`.

#### 2. `packages/schema/src/world.ts` (Modify)

*   **Type / Scope:** TypeScript / Zod v4 Schema Module
*   **Proposed Changes:** Add optional `avatar: AvatarConfigSchema.optional()` to `WorldRecipeSchema`, optional `avatar: GlobalAvatarConfigSchema.optional()` to `GlobalChunkSchema`, and optional `avatarAsset: AvatarAssetManifestSchema.optional()` to `WorldManifestSchema` (remaining on `SCHEMA_VERSION = 2`).

#### 3. `packages/schema/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Barrel Export
*   **Proposed Changes:** Re-export all schemas and inferred types from `./avatar.ts`.

#### 4. `packages/schema/tests/schema.test.ts` (Modify)

*   **Type / Scope:** Unit Test
*   **Proposed Changes:** Validate `AvatarConfigSchema` (`vector` and `pack` modes, default `defaultMood = "neutral"`, default `moodRules = []`, rejecting unknown `styleId` or `minPhase < 1`), `AvatarPackManifestSchema` (requiring `"default"` entry), `AvatarAssetManifestSchema`, and `WorldRecipe` / `GlobalChunk` / `WorldManifest` with and without `avatar`.

#### 5. `packages/engine/src/avatar-resolver.ts` (Create)

*   **Type / Scope:** Pure TypeScript Engine Module (zero DOM/DiceBear dependencies)
*   **Proposed Changes:** Implement:
    *   `deriveAvatarSeed(gameSeed: number): number` returning `((gameSeed ^ 0x41564154) >>> 0)`.
    *   `resolveAvatarState(state: GameState, config: GlobalAvatarConfig, endingCategory?: EndingCategory): AvatarResolvedState`:
        *   `mood`: `"dead"` if `endingCategory === "death"`; `"triumphant"` if `endingCategory === "rescue" || endingCategory === "secret"`; otherwise evaluate `config.moodRules` sorted by descending `priority` (preserving declaration order on ties) via `evaluatePredicate(rule.condition, state)`, falling back to `config.defaultMood`.
        *   `ageStage`: if `config.ageStages` is defined and non-empty, sort ascending by `minPhase`, pick the rule with the highest `minPhase <= state.phase`, or fall back to the lowest-`minPhase` rule if `state.phase` is below all thresholds; otherwise return `"adult"`.

#### 6. `packages/engine/src/session.ts` (Modify)

*   **Type / Scope:** TypeScript Engine Session Module
*   **Proposed Changes:** Add optional `avatarState?: AvatarResolvedState` to `SessionView` and `ResultCardPayload`. Call `resolveAvatarState(this.state, globalChunk.avatar, this.currentEnding?.category)` inside `getView()` and `resolveAvatarState(this.state, globalChunk.avatar, ending.category)` inside `getResultCardPayload()` when `globalChunk.avatar` is defined. Do not duplicate `avatarAsset` onto `SessionView` or `ResultCardPayload`.

#### 7. `packages/engine/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Barrel Export
*   **Proposed Changes:** Re-export `deriveAvatarSeed` and `resolveAvatarState` from `./avatar-resolver.ts`.

#### 8. `packages/engine/tests/engine.test.ts` (Modify)

*   **Type / Scope:** Unit Test
*   **Proposed Changes:** Test deterministic seed derivation across reloads (verifying `state.rngState` is unaffected), descending priority and declaration-order tie-breaking in `moodRules`, ending category overrides (`death`, `rescue`, `secret`) and fallthrough for other ending categories, `ageStages` progression + lowest-`minPhase` fallback (no reverse aging), default `"adult"` when `ageStages` is omitted, and `undefined` `avatarState` when `globalChunk.avatar` is omitted.

*   **Phase 1 Checkpoint:** `bun run typecheck && bun test packages/schema packages/engine`

---

### Phase 2: Isolated Web Avatar Adapters, Split Build, Shell UI & Card Compositing

#### 9. `apps/web/package.json` (Modify)

*   **Type / Scope:** Package Configuration
*   **Proposed Changes:** Add `@dicebear/core`, `@dicebear/open-peeps`, and `@dicebear/notionists` (`^9.x`, CC0-1.0 / MIT) as build-time dependencies for the isolated avatar chunk build pass.

#### 10. `apps/web/src/avatars/types.ts` (Create)

*   **Type / Scope:** TypeScript Shared Avatar Adapter Contract
*   **Proposed Changes:** Export `AvatarPackModule` (`{ renderAvatarSvg(state: AvatarResolvedState): string }`) and `normalizeAvatarSvg(svg: string): string` which rewrites the root `<svg>` tag to include explicit `width="256" height="256" viewBox="0 0 256 256"` and throws an error if the SVG contains `<foreignObject` or external `http://` / `https://` URLs.

#### 11. `apps/web/src/avatars/open-peeps.ts` (Create)

*   **Type / Scope:** TypeScript Standalone ESM Avatar Adapter (`open-peeps`, CC0-1.0)
*   **Proposed Changes:** Wrap `@dicebear/core` + `@dicebear/open-peeps`. Map `mood` to schema-valid `@dicebear/open-peeps` `face` enum values (`neutral: ["calm"]`, `happy: ["smile"]`, `stressed: ["concerned"]`, `distressed: ["fear"]`, `triumphant: ["smileBig"]`, `dead: ["eyesClosed"]` — verified against `@dicebear/open-peeps` TypeScript option types on install). For `ageStage`: set `facialHairProbability: 0` for `child`/`young`, and for `adult`/`elder` derive `facialHairProbability` deterministically from `seed` (`(seed & 1) === 1 ? 100 : 0` so non-bearded seeds never gain beards on aging); on `elder`, override `headContrastColor` / hair color to grey palette values (`["9e9e9e", "bdbdbd"]`) and set `accessoriesProbability: 50`. Return `normalizeAvatarSvg(avatar.toString())`.

#### 12. `apps/web/src/avatars/notionists.ts` (Create)

*   **Type / Scope:** TypeScript Standalone ESM Avatar Adapter (`notionists`, CC0-1.0)
*   **Proposed Changes:** Wrap `@dicebear/core` + `@dicebear/notionists`. Map all 6 `AvatarMood` values to schema-valid `@dicebear/notionists` `eyes`/`brows`/`lips` enum subsets (verified against `@dicebear/notionists` TypeScript option types on install). For `ageStage`: set `beardProbability: 0` for `child`/`young` and deterministic `(seed & 1) === 1 ? 100 : 0` for `adult`/`elder`; on `elder`, enable `glassesProbability: 60`. Return `normalizeAvatarSvg(avatar.toString())`.

#### 13. `apps/web/build.ts`, `.gitignore`, `biome.json` (Modify)

*   **Type / Scope:** Bun Build Script, Git Ignore & Linter Config
*   **Proposed Changes:**
    *   In `apps/web/build.ts`: keep `src/main.ts -> dist-shell/app.js` gated at `<= 20 KB` gzipped. Clean `apps/web/dist-avatars/` via `rmSync(DIST_AVATARS_DIR, { recursive: true, force: true })` before rebuilding, then compile `src/avatars/{open-peeps,notionists}.ts` as standalone ESM bundles into `apps/web/dist-avatars/<styleId>.js`. Print measured gzipped sizes and fail the build if any chunk exceeds the initial `85 KB` gzipped ceiling (empirically verified on first build; adjust documented ceiling if needed rather than adding an SVGO pipeline).
    *   Add `apps/web/dist-avatars/` to `.gitignore` and `"dist-avatars"` to `biome.json` `files.includes` exclusions so `bun run lint` passes after `bun run build:web`.

#### 14. `apps/web/src/styles.css` (Modify)

*   **Type / Scope:** CSS Mobile Shell Stylesheet
*   **Proposed Changes:** Add fixed `56x56` circular `.avatar-badge` styling positioned fully inside `.scene-stage` (`position: absolute; bottom: 8px; right: 10px; z-index: 2; border: 2px solid var(--surface); border-radius: 50%; overflow: hidden;`) so `.scene-stage { overflow: hidden; }` never clips it and `.play-panel` header controls remain clear on `360x640` screens. Add `.avatar-badge[hidden] { display: none; }` for collapse on load failure, and `.avatar-img.pixelated { image-rendering: pixelated; }`.

#### 15. `apps/web/src/main.ts` (Modify)

*   **Type / Scope:** TypeScript Mobile Shell Entrypoint
*   **Proposed Changes:**
    *   Read `manifest.avatarAsset` from the loaded `WorldManifest` and `view.avatarState` from `SessionView`.
    *   Render `<img class="avatar-img">` inside `.avatar-badge` for **both** modes.
    *   When `manifest.avatarAsset?.mode === "vector"`: start a single dynamic `import()` using a runtime-constructed URL (`new URL(manifest.avatarAsset.scriptPath + "?v=" + encodeURIComponent(manifest.worldHash), window.location.href).href`, preventing `Bun.build()` static bundling). Memoize the single active `${seed}:${ageStage}:${mood}` key and set `img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg)`. On `import()` or render failure, log structured `console.error("[zerostory]", ...)` and hide `.avatar-badge`.
    *   When `manifest.avatarAsset?.mode === "pack"`: resolve portrait URL via `${ageStage}_${mood}` -> `${mood}` -> `${ageStage}` -> `"default"`, set `img.src` and toggle `.pixelated` from `manifest.avatarAsset.pixelated`.
    *   Pass resolved `avatarSource` (or `undefined` if unavailable) into `renderResultCardPng(payload, avatarSource)`.

#### 16. `apps/web/src/card-renderer.ts` (Modify)

*   **Type / Scope:** TypeScript Canvas 2D Share Card Exporter
*   **Proposed Changes:** Update signature to `renderResultCardPng(payload: ResultCardPayload, avatarSource?: { kind: "svg"; svg: string } | { kind: "image"; url: string; pixelated: boolean }): Promise<Blob>`. When `avatarSource` is provided, rasterize and composite it in a separate `ctx.drawImage()` pass into the Milestone 1 reserved horizon avatar slot (`x: 848, y: 456, size: 168x168`, circular clip + `6px` `accentColor` border ring; `ctx.imageSmoothingEnabled = false` when `pixelated` is true). Wrap avatar rasterization in `try/catch`: on failure, log structured `console.error("[zerostory]", ...)` and fall back to the Milestone 1 `4:5` card without avatar. Never concatenate backdrop and avatar SVG markup.

#### 17. `apps/web/tests/smoke.test.ts` (Modify)

*   **Type / Scope:** Unit / Adapter Test
*   **Proposed Changes:** Verify `open-peeps` and `notionists` adapters produce valid `256x256` SVGs with explicit `width`/`height` and zero external URLs across all 6 moods × 4 age stages, verify base-trait stability across mood/age changes for a fixed seed, verify `normalizeAvatarSvg()` rejects `<foreignObject>` and `https://` URLs, and verify local avatar pack fallback key resolution (`elder_distressed` -> `distressed` -> `default`).

*   **Phase 2 Checkpoint:** `bun run typecheck && bun run build:web && bun run lint && bun test apps/web`

---

### Phase 3: Shared Forge Asset-Pack Loader, Pipeline, Selective Exporter & Chat Assistant

#### 18. `packages/forge/src/asset-pack.ts` (Create) & `packages/forge/src/scene-art/local-pack.ts` (Modify)

*   **Type / Scope:** TypeScript Shared Forge Pack Security & I/O Helper
*   **Proposed Changes:** Extract `assertRelativeNoTraversal()`, `confinePackRoot(packPath, worldDir)` (`realpathSync()` confinement inside `worldDir`), `confinePackEntry(entryPath, realPackRoot)` (`realpathSync()` confinement inside `packRoot`), and `assertWebpMagicAndSize()` (`RIFF....WEBP` magic bytes + `<= 512 KB` per-file cap) from `packages/forge/src/scene-art/local-pack.ts` into `packages/forge/src/asset-pack.ts`, and update `local-pack.ts` to import them.

#### 19. `packages/forge/src/avatar-pack.ts` (Create)

*   **Type / Scope:** TypeScript Forge Local Avatar Pack Loader
*   **Proposed Changes:** Export `loadLocalAvatarPack(packPath: string, worldDir: string)` reusing `packages/forge/src/asset-pack.ts`. Validate `<packPath>/pack.json` against `AvatarPackManifestSchema`, enforce `manifest.width === manifest.height` (`1:1`), validate every `.webp` entry with `confinePackEntry()` and `assertWebpMagicAndSize()`, and return `{ manifest: AvatarAssetManifest, files: Map<string, Uint8Array>, contentHash: string }`.

#### 20. `packages/forge/src/checkpoint-store.ts` (Modify)

*   **Type / Scope:** TypeScript Forge Checkpoint Hashing
*   **Proposed Changes:** Exclude `avatar` from `computeStage1Hash()` so switching avatar styles, mood rules, or local avatar packs never invalidates Stage 1/2 LLM checkpoints.

#### 21. `packages/forge/src/pipeline.ts` (Modify)

*   **Type / Scope:** TypeScript Forge Pipeline Orchestrator
*   **Proposed Changes:**
    *   Accept optional `avatarsDir?: string` on `ForgePipelineOptions` (defaulting to `resolve(repoRoot, "apps/web/dist-avatars")`).
    *   When `recipe.avatar?.mode === "pack"`, call `loadLocalAvatarPack(recipe.avatar.packPath, worldDir)` before export (mirroring `loadLocalScenePack()`).
    *   Populate semantic `globalChunk.avatar` (`{ moodRules, ageStages, defaultMood }`) inside `buildInMemoryBundle()` so Stage 4's `validateWorldStatic()` validates `moodRules` predicates.
    *   Pass compiled `avatarPack` (for `mode === "pack"`) and `avatarsDir` into `exportStaticWorld()`.

#### 22. `packages/forge/src/exporter.ts` (Modify)

*   **Type / Scope:** TypeScript Static Bundle Exporter
*   **Proposed Changes:** Extend `ExportWorldInput` with optional `avatarsDir?: string` and `avatarPack?: LoadedAvatarPack`.
    *   When `recipe.avatar` is unset: export zero avatar chunks/assets.
    *   When `recipe.avatar.mode === "vector"`: read `${avatarsDir}/${styleId}.js`, verify gzipped size via `gzipSync()` against the secondary ceiling, copy only that chunk to `dist/assets/avatar-pack.js`, and emit `manifest.avatarAsset = { mode: "vector", scriptPath: "./assets/avatar-pack.js", styleId }`.
    *   When `recipe.avatar.mode === "pack"`: write pre-validated `avatarPack.files` to `dist/assets/avatars/` and emit `manifest.avatarAsset`.
    *   Write semantic `globalChunk.avatar` (no `mode`, `styleId`, or `packPath`) and include `recipe.avatar` + avatar chunk/pack hash in `worldHash`.

#### 23. `packages/forge/src/chat-assistant.ts` & `packages/forge/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Studio AI Assistant & Forge Barrel Export
*   **Proposed Changes:** Expose optional `avatar` (`mode`, `styleId`, `packPath`, `moodRules`, `ageStages`, `defaultMood`) in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`. Re-export `loadLocalAvatarPack` from `packages/forge/src/index.ts`.

#### 24. `packages/forge/tests/forge.test.ts` (Modify)

*   **Type / Scope:** Unit & Integration Test
*   **Proposed Changes:** Test selective vector avatar chunk export (only 1 style copied; 0 copied when disabled), `loadLocalAvatarPack()` validation + `realpathSync()` path-traversal/symlink-escape rejection + `.webp` magic-byte/square-dimension checks, `computeStage1Hash()` stability when `recipe.avatar` changes, and `worldHash` invalidation on avatar updates.

*   **Phase 3 Checkpoint:** `bun run typecheck && bun test packages/forge`

---

### Phase 4: Harness Validation & Studio Recipe Form

#### 25. `packages/harness/src/static-validator.ts` (Modify)

*   **Type / Scope:** Tier 2 Static Validator
*   **Proposed Changes:** Validate every `Predicate` in `globalChunk.avatar?.moodRules` via `collectPredicateRefs()`, emitting `tier: 2` diagnostics (`UNKNOWN_STAT`, `UNKNOWN_AXIS`, `MISSING_FLAG_PRODUCER`, `MISSING_ITEM_PRODUCER`) and registering flag/item references as consumers in `producerConsumerMap`.

#### 26. `packages/harness/src/playwright-smoke.ts` (Modify)

*   **Type / Scope:** Playwright E2E Smoke Runner
*   **Proposed Changes:** Confirm static HTTP server returns `Content-Type: application/javascript; charset=utf-8` for `.js` files. When `manifest.avatarAsset` is present, assert `.avatar-badge img` renders with a non-zero bounding box (emitting `SMOKE_AVATAR_ZERO_BOX` on failure), zero `SMOKE_RUNTIME_ERRORS`, and valid `1080x1350` PNG card export with avatar composited.

#### 27. `packages/harness/tests/harness.test.ts` (Modify)

*   **Type / Scope:** Integration Test
*   **Proposed Changes:** Add static-validator test rejecting an undeclared stat in `avatar.moodRules` (`UNKNOWN_STAT`, `tier: 2`), plus Playwright smoke test covering an avatar-enabled world.

#### 28. `apps/studio/server/index.ts` & `apps/studio/server/routes.ts` (Modify)

*   **Type / Scope:** TypeScript Studio HTTP Server
*   **Proposed Changes:** Add optional `avatarsDir?: string` to `StartStudioOptions` (`index.ts`, defaulting to `resolve(rootDir, "apps/web/dist-avatars")`) and `StudioContext` (`routes.ts`), forwarding `avatarsDir` to `runForgePipeline()`. Existing `WorldRecipeSchema.safeParse(body)` validates `recipe.avatar` on recipe save; no separate avatar-chunk preview route is added in v1.

#### 29. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Modify)

*   **Type / Scope:** SvelteKit Studio Recipe Form
*   **Proposed Changes:** Add an opt-in **Avatar** section (`Disabled` / `CC0 Vector` / `Local Avatar Pack`) with `styleId` dropdown (`open-peeps` / `notionists`) or `packPath` input, structured `moodRules` editor rows (target `mood`, integer `priority`, `Predicate` target kind/id/operator/value), optional `ageStages` rows (`stage`, `minPhase >= 1`), and defaults `defaultMood = "neutral"`, `moodRules = []` when enabled.

#### 30. `apps/studio/tests/server.test.ts` (Modify)

*   **Type / Scope:** Studio Server Test
*   **Proposed Changes:** Verify Studio persists and validates `recipe.avatar` (`vector` and `pack` modes) on recipe save and passes `avatarsDir` through `StartStudioOptions`.

*   **Phase 4 Checkpoint:** `bun run typecheck && bun run build:studio && bun test packages/harness apps/studio`

---

### Verification Plan

*   **Compilation/Build:**
    *   `bun run typecheck` (all 6 workspaces + Studio UI)
    *   `bun run build:web` (enforces `apps/web/dist-shell/app.js <= 20 KB` gzipped and measures/gates each `dist-avatars/<styleId>.js` against the secondary ceiling)
    *   `bun run build:studio`
*   **Static Analysis & Linting:**
    *   `bun run lint` (`bunx biome check .` with zero warnings/errors, confirming `dist-avatars` is ignored)
*   **Unit Tests:**
    *   `bun test` across all workspaces (`avatar-resolver` determinism, priority & lowest-`minPhase` fallback; `open-peeps` and `notionists` adapters across 6 moods × 4 age stages; selective `exporter.ts` copy; `loadLocalAvatarPack` confinement & `.webp` validation; Stage 1 cache stability; Tier 2 `moodRules` predicate validation).
*   **E2E / Browser Smoke:**
    *   `bun run forge --world worlds/lighthouse-test/recipe.json` with `avatar.mode = "vector"` (`open-peeps` and `notionists`) and with `avatar.mode = "pack"` (local `.webp` test pack): verify `.avatar-badge img` bounding box, zero runtime/network errors, zero text overflow at `360x640` / `390x844` (`en`), and valid `1080x1350` PNG card export with avatar composited.

--------------------------------------------------------------------------------

*Drafted with EGM*
