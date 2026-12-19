# Opt-In Reactive Avatars: CC0 Vector & Pixel-Art Packs (Milestone 2)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

Milestone 1 ([procedural-scene-art-and-4x5-card.md](./procedural-scene-art-and-4x5-card.md)) established build-time `2:1` procedural scenes, a portable `pack.json` asset-pack contract, a split-panel mobile shell, and a `4:5` (`1080x1350`) editorial share card with a reserved horizon avatar slot. However, ZeroStory games still lack a visible protagonist portrait that reacts to the player's journey.

This design document covers **Milestone 2**: an **opt-in, mood- and aging-reactive protagonist avatar system** supporting two author-selectable modes behind one provider-agnostic semantic interface:
1. **Parametric CC0 Vector Avatars** (`@dicebear/open-peeps`, `@dicebear/notionists`, or CC0 Noto `notion-avatar` parts), dynamically updated at runtime from `GameState` using a deterministic seed and declarative mood/aging trait rules.
2. **Optional Pixel-Art / Static Portrait Packs** loaded via the Milestone 1 `pack.json` (`kind: "avatar"`, `.webp` or animated `spritesheet`) contract, swapping portraits by `(ageStage, mood)` for pixel-art or illustrated worlds (such as PixelLab exports or custom portrait sets).

## The Problem

1. **Weak Emotional Connection & Low Shareability:** Viral life-sim and survival games (such as *1 in 8 Billion* and *หนึ่งชีวิต ณ กรุงศรี*) anchor player identity around a character portrait that visibly reflects stress, health, triumph, and aging across the run. Without a portrait on the HUD and `4:5` share card, runs feel impersonal and visually interchangeable.
2. **Risk of Genre Lock-In:** Not every ZeroStory world is a multi-decade life-sim. Short 2–7 day survival worlds (`island-7-days`, `lighthouse-test`) should be able to enable mood-only reactivity or disable avatars completely without forcing aging or hardcoded stat names (`health`/`stress`).
3. **Bundle Budget & Licensing Hazards:**
   * Importing `@dicebear/core` + multiple styles directly into `apps/web/src/main.ts` breaks `apps/web`'s `<20 KB` gzipped `app.js` budget, and `exporter.ts`'s blind `cpSync` would ship unused avatar styles into every world.
   * Non-CC0 avatar packs (`@dicebear/micah` under CC BY 4.0, `avataaars` under custom artist terms) create mandatory attribution obligations on every exported game and shared PNG card.
4. **No Native Aging Parameter in Vector Avatar Libraries:** DiceBear styles and Noto parts expose discrete facial features (hair color, facial hair, glasses, mouth/eyes) rather than a numeric age slider, requiring an explicit, testable ZeroStory trait-mapping layer so aging behaves predictably without awkward artifacts (e.g., adding beards to children or female presets).

## Goals

*   **Strictly Opt-In per `WorldRecipe`:** Worlds without `recipe.avatar` ship zero avatar code and zero avatar assets, keeping `apps/web/dist-shell/app.js` strictly `<= 20 KB` gzipped.
*   **Provider-Agnostic Semantic Boundary:** `packages/schema` and `packages/engine` never import DiceBear or store vendor option keys. `engine` deterministically resolves `(seed, mood, ageStage)` from `GameState` using declarative `PredicateSchema` rules declared in `WorldRecipe` (with explicit precedence and safe defaults).
*   **CC0-Only Built-In Vector Styles (v1):** Support CC0-1.0 parametric styles (`open-peeps`, `notionists`, and CC0 Noto `notion-avatar` parts behind a shared `AvatarPackModule` interface) with zero attribution overhead under ZeroStory's Apache-2.0 license.
*   **Optional Pixel-Art / Static Portrait Pack Mode:** Allow authors to point `recipe.avatar.packPath` at a local `pack.json` (`kind: "avatar"`, `.webp` or `spritesheet` frames) keyed by `ageStage` and `mood` (with deterministic fallback to `default`), matching the pixel-art aesthetic of Milestone 1's `"pixel"` scene renderer.
*   **Selective Per-World Lazy Export & Budget Guard:** Build each vector avatar style as an isolated ESM chunk (`apps/web/dist-avatars/<style>.js`) and update `exporter.ts` to copy **only** the single selected style (or only the referenced pixel-art pack images) into `dist/assets/`. Enforce a secondary gzip budget gate (`<= 85 KB` gzipped) on avatar chunks during build/export.
*   **Live HUD & `4:5` Share Card Integration:** Render the reactive portrait in the mobile shell's scene/HUD horizon badge and composite it cleanly into the Milestone 1 reserved avatar anchor on the `1080x1350` `card-renderer.ts` Canvas PNG via a separate `drawImage` pass (zero `<defs>` ID collisions, zero Safari WebKit Canvas taint).
*   **Preserve Stage 1/2 LLM Checkpoints:** Exclude `recipe.avatar` from `computeStage1Hash()` so switching avatar styles, mood rules, or pixel packs in Studio never invalidates expensive LLM storylet caches.

## Non-Goals

*   **CC BY 4.0 / Custom-License Avatar Styles in v1:** `@dicebear/micah` (`vue-color-avatar`), `avataaars`, and any non-CC0 art packs are excluded from v1 built-ins to avoid automated attribution plumbing.
*   **Calling Hosted Avatar APIs at Runtime:** DiceBear's public HTTP API is non-commercial and breaks offline play (`playwright-smoke.ts` fails on external network requests).
*   **Milestone 3 — Build-Time Faker Identity Pools:** Random nationalities, localized names, and `{{persona.*}}` prose interpolation are designed in a separate sibling document.
*   **Importing React (`notion-avatar`) or Vue (`vue-color-avatar`) Frameworks:** Only plain SVG/JS adapters or static `.webp`/sprite-sheet packs are permitted in `apps/web`.
*   **Custom End-User Avatar Editor UI:** Players receive a deterministic seed-derived avatar per playthrough (consistent across reloads); building a manual character-creator screen is out of scope for v1.

## Open Questions

None. (Q1 resolved by author: built-in CC0 vector styles ship as isolated, per-world lazy-loaded `@dicebear/*` ESM chunks.)

## Critical User Journeys (CUJs)

### CUJ 1: Author Enables a CC0 Parametric Avatar in Studio

*   **Given**: A world author opens an existing `WorldRecipe` in Studio (or edits `recipe.json`).
*   **When**: The author enables `avatar`, selects a CC0 style (e.g., `open-peeps` or `notionists`), configures mood rules (e.g., `health <= 25 -> "distressed"`, `morale >= 75 -> "happy"`) and optional aging stages (`phase >= 5 -> "elder"`), and exports the world.
*   **Then**:
    *   Stage 1 and Stage 2 LLM checkpoints remain cached (zero LLM re-generation).
    *   `exporter.ts` copies only the selected avatar chunk (`dist/assets/avatar-pack.js`) into `dist/` and verifies its gzip size against the secondary chunk budget.
    *   `apps/web/dist-shell/app.js` remains `<= 20 KB` gzipped.

### CUJ 2: Player Sees Avatar React to Status & Aging During Play

*   **Given**: A player starts a playthrough of an avatar-enabled world on a `9:16` mobile browser.
*   **When**: The player makes choices that change stats (crossing a mood threshold) or advance phases (crossing an aging stage), then reloads the browser tab.
*   **Then**:
    *   The HUD avatar badge updates immediately to reflect the resolved `(mood, ageStage)` while preserving the player's consistent seed-based base identity (hair shape, skin tone, face structure).
    *   Reloading the tab restores the exact same avatar from the persisted `GameState.seed` and current state with zero visual flicker or layout shift (fixed aspect-ratio frame).

### CUJ 3: Player Exports a `4:5` Share Card Featuring Their Final Avatar

*   **Given**: A player reaches an ending in an avatar-enabled world (vector or pixel-art pack) on Chromium or iOS Safari.
*   **When**: The player generates the `1080x1350` (`4:5`) shareable PNG result card.
*   **Then**:
    *   `card-renderer.ts` rasterizes the `2:1` scene and the player's final `(mood, ageStage)` avatar in **separate** `drawImage` passes into the reserved horizon-overlap circular/framed badge (`imageSmoothingEnabled = false` for pixel-art packs).
    *   The exported PNG passes Playwright `1080x1350` non-blank and zero-taint checks with no `<defs>` ID corruption.

### CUJ 4: Author Uses an Optional Pixel-Art Avatar Pack (`pack.json`)

*   **Given**: An author has a local folder with `pack.json` (`kind: "avatar"`, `format: "webp" | "spritesheet"`, `license: "CC0-1.0"`, entries keyed by `default`, `happy`, `distressed`, `elder_neutral`, etc.).
*   **When**: The author sets `recipe.avatar.mode = "pack"` and `recipe.avatar.packPath` and runs Forge export.
*   **Then**:
    *   Forge validates `pack.json`, enforces anti-traversal path checks, copies only the pack's portrait images into `dist/assets/avatars/`, and ships **zero** vector avatar JS to `dist/`.
    *   `apps/web` renders the matching pixel portrait with `image-rendering: pixelated` (and CSS `steps()` animation if `format === "spritesheet"`), falling back cleanly to `default` for unmapped states.

## Technical Plan (Architecture)

### High-Level Data Flow

```text
WorldRecipe (optional avatar: { mode: "vector" | "pack", moodRules, ageStages? })
   │
   ├── Build Time (apps/web/build.ts)
   │    ├── dist-shell/app.js (<= 20 KB gzipped, ZERO DiceBear imports)
   │    └── dist-avatars/{open-peeps,notionists,noto-avatar}.js (isolated ESM chunks)
   │
   ├── Export Time (packages/forge/src/exporter.ts)
   │    ├── avatar unset   ──► copies NOTHING (0 KB overhead)
   │    ├── mode: "vector" ──► copies ONLY dist-avatars/<styleId>.js → dist/assets/avatar-pack.js
   │    └── mode: "pack"   ──► validates pack.json (kind: "avatar") → copies dist/assets/avatars/*
   │
   └── Runtime (packages/engine + apps/web)
        ├── engine/avatar-resolver.ts: pure resolveAvatarState(GameState, AvatarConfig)
        │     ──► { seed, mood, ageStage }  (0 rendering deps)
        ├── apps/web/src/main.ts:
        │     ├── vector: dynamic import("./assets/avatar-pack.js?v=<worldHash>") → SVG
        │     └── pack:   lookup entries["${ageStage}_${mood}"] ?? entries[mood] ?? default
        └── apps/web/src/card-renderer.ts:
              └── separate drawImage() pass into 4:5 card horizon anchor (168x168)
```

### 1. Schema Contracts (`packages/schema`)

All avatar contracts live in a new file `packages/schema/src/avatar.ts` and are **optional** on `WorldRecipeSchema`, `GlobalChunkSchema`, and `WorldManifestSchema` (remaining on `SCHEMA_VERSION = 2` from Milestone 1).

*   **Semantic Enums (`packages/schema/src/avatar.ts`):**
    *   `AvatarMoodSchema`: `"neutral" | "happy" | "stressed" | "distressed" | "triumphant" | "dead"`
    *   `AvatarAgeStageSchema`: `"child" | "young" | "adult" | "elder"`
    *   `AvatarStyleIdSchema`: `"open-peeps" | "notionists" | "noto-avatar"` (strictly CC0-1.0)
*   **Declarative Rule Schemas (`packages/schema/src/avatar.ts`):**
    *   `AvatarMoodRuleSchema`: `{ mood: AvatarMood, priority: number, condition: Predicate }` (reuses existing `PredicateSchema` so authors bind arbitrary world stats/axes/flags/items).
    *   `AvatarAgeStageRuleSchema`: `{ stage: AvatarAgeStage, minPhase: number }`.
    *   `AvatarConfigSchema`: discriminated union:
        *   `{ mode: "vector", styleId: AvatarStyleId, moodRules: AvatarMoodRule[], ageStages?: AvatarAgeStageRule[], defaultMood?: AvatarMood }`
        *   `{ mode: "pack", packPath: string, moodRules: AvatarMoodRule[], ageStages?: AvatarAgeStageRule[], defaultMood?: AvatarMood }`
*   **Manifest & Chunk Wiring (`packages/schema/src/world.ts`):**
    *   `WorldRecipeSchema`: add optional `avatar?: AvatarConfigSchema`. Exclude `avatar` from `computeStage1Hash()` in `packages/forge/src/checkpoint-store.ts` so changing avatar styles or rules never invalidates Stage 1/2 LLM checkpoints.
    *   `GlobalChunkSchema`: add optional `avatar?: { mode: "vector" | "pack", styleId?: AvatarStyleId, moodRules: AvatarMoodRule[], ageStages?: AvatarAgeStageRule[], defaultMood: AvatarMood }` (strips local `packPath` before export).
    *   `WorldManifestSchema`: add optional `avatarAsset?: { mode: "vector", scriptPath: string, styleId: AvatarStyleId } | { mode: "pack", format: "webp" | "spritesheet", pixelated: boolean, entries: Record<string, { path: string, frames?: number, fps?: number }> }`.

### 2. Pure Semantic Resolver (`packages/engine`)

*   **`packages/engine/src/avatar-resolver.ts` (New, zero DOM/DiceBear imports):**
    *   `deriveAvatarSeed(gameSeed: number): number`: computes deterministic unsigned 32-bit seed `((gameSeed ^ 0x41564154) >>> 0)` so avatar appearance is stable across page reloads without advancing or perturbing `GameState.rngState`.
    *   `resolveAvatarState(state, config, endingCategory?) -> { seed, mood, ageStage }`:
        *   `mood`: if `endingCategory === "death"` → `"dead"`; if `endingCategory === "rescue" || endingCategory === "secret"` → `"triumphant"`; otherwise evaluate `config.moodRules` sorted by descending `priority` using `evaluatePredicate(rule.condition, state)` and return the first match (or `config.defaultMood`).
        *   `ageStage`: if `config.ageStages` is defined and non-empty, pick the rule with the highest `minPhase <= state.phase`; otherwise return `"adult"` (prevents awkward aging in short 2–7 day worlds).
*   **`SessionView` & `ResultCardPayload` (`packages/engine/src/session.ts`):**
    *   Add optional `avatarState?: { seed: number; mood: AvatarMood; ageStage: AvatarAgeStage }` and `avatarAsset?: WorldManifest["avatarAsset"]` to `SessionView` and `ResultCardPayload`.

### 3. Isolated Lazy Avatar Chunk Build & Trait Adapters (`apps/web`)

*   **Standalone Adapter Entrypoints (`apps/web/src/avatars/`):**
    *   Shared contract `AvatarPackModule`: `{ renderAvatarSvg(state: { seed: number; mood: AvatarMood; ageStage: AvatarAgeStage }): string }`.
    *   `apps/web/src/avatars/open-peeps.ts`: wraps `@dicebear/core` + `@dicebear/open-peeps` (CC0-1.0), mapping `mood` to curated `face` variants (`smile`, `fear`, `rage`, `concerned`, `calm`, `eyesClosed`) and `ageStage` to safe hair/accessory/facial-hair rules (restricting facial hair to adult/elder seeds that already rolled facial-hair traits, and greying hair colors on `elder` without adding beards to non-bearded seeds).
    *   `apps/web/src/avatars/notionists.ts`: wraps `@dicebear/core` + `@dicebear/notionists` (CC0-1.0), mapping `mood` to verified `eyes`/`brows`/`lips` variant sets and `ageStage` to glasses/hair-grey rules.
    *   `apps/web/src/avatars/noto-avatar.ts`: thin CC0 Noto `notion-avatar` SVG layer composer (plain TS, zero React) mapping `mood` to expression layers and `ageStage` to hair/detail overlays.
    *   Every adapter enforces explicit `width="256" height="256" viewBox="0 0 256 256"` and zero external URLs so Safari/WebKit Canvas rasterization never fails or taints.
*   **Split Build & Secondary Budget Gate (`apps/web/build.ts`):**
    *   Keep `src/main.ts -> dist-shell/app.js` single-file with the hard `<= 20 KB` gzipped gate unchanged.
    *   Add a second build pass compiling each file in `apps/web/src/avatars/*.ts` as a standalone ESM bundle into `apps/web/dist-avatars/<styleId>.js`, failing the build if any single avatar chunk exceeds a `<= 85 KB` gzipped secondary ceiling.
*   **Runtime Integration (`apps/web/src/main.ts`, `apps/web/src/styles.css`, `apps/web/src/card-renderer.ts`):**
    *   **Dynamic Import & CLS Prevention:** When `manifest.avatarAsset?.mode === "vector"`, prefetch `import("./assets/avatar-pack.js?v=" + worldHash)` alongside initial chunk load. Render a fixed `56x56` circular `.avatar-badge` anchored cleanly at the bottom-right corner of `.scene-stage` (overlapping the horizon divider) so loading never shifts layout.
    *   **Pixel-Art Pack Mode:** When `manifest.avatarAsset?.mode === "pack"`, resolve portrait key via fallback chain: `${ageStage}_${mood}` → `${mood}` → `${ageStage}` → `"default"`, rendering `<img class="avatar-img pixelated">` (plus CSS `steps(N)` if `format === "spritesheet"`).
    *   **`4:5` Share Card Compositing (`card-renderer.ts`):** Draw the avatar inside the Milestone 1 reserved horizon anchor (`x: 848, y: 456, size: 168x168`, circular clip + 6px palette border ring) in a **separate** `ctx.drawImage()` pass after the `2:1` scene pass (`imageSmoothingEnabled = false` for pixel-art packs). Never concatenate backdrop and avatar SVG markup into one string.

### 4. Forge Selective Export & Local Pack Validation (`packages/forge`)

*   **`packages/forge/src/exporter.ts`:**
    *   When `recipe.avatar` is omitted: copy no avatar chunk or portrait directory (`0 KB` added to `dist/`).
    *   When `recipe.avatar.mode === "vector"`: copy **only** `apps/web/dist-avatars/${styleId}.js` into `dist/assets/avatar-pack.js`, log its gzip size, and fail export if it exceeds `85 KB` gzipped.
    *   When `recipe.avatar.mode === "pack"`: validate `<packPath>/pack.json` (`kind === "avatar"`, `license`, anti-traversal path check, at least a `"default"` entry), copy referenced `.webp` / sprite-sheet files into `dist/assets/avatars/`, and emit `manifest.avatarAsset`.
    *   Include `recipe.avatar` and resolved avatar pack hash in `worldHash`.

### 5. Harness Static Validation & Studio UI (`packages/harness`, `apps/studio`)

*   **Static Validator (`packages/harness/src/static-validator.ts`):** Validate every `Predicate` inside `globalChunk.avatar?.moodRules` via existing `collectPredicateRefs()` so referencing an undeclared stat/flag/item fails fast at Tier 1 before Playwright runs.
*   **Playwright Smoke (`packages/harness/src/playwright-smoke.ts`):** When `manifest.avatarAsset` is present, assert `.avatar-badge img` has a non-zero bounding box, zero `SMOKE_RUNTIME_ERRORS` (confirming local dynamic `import()` succeeded offline), and valid `1080x1350` PNG card export with avatar composited.
*   **Studio UI (`apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` & `apps/studio/server/routes.ts`):** Add an opt-in **Avatar** section to the Recipe editor (`Disabled` / `CC0 Vector` / `Local Pixel-Art Pack`), mood rule builder, optional age-stage phase thresholds, and live avatar preview.

## Alternatives Considered

### Alternative A: Curated Minimal CC0 Part-Layer Sheets (`<12 KB` Gzipped) Instead of Full `@dicebear/*` Chunks

*   **Pros**: Smaller secondary download (`<12 KB` vs `30–85 KB` gzipped), uniform semantic part keys across styles, and zero runtime `@dicebear/core` dependency.
*   **Cons**: Significantly fewer random hairstyle, face, and accessory permutations per seed, plus upfront manual effort to extract, align, and maintain SVG part layers.
*   **Reason for Rejection**: Rejected by author: full lazy-loaded `@dicebear/*` ESM chunks preserve maximum per-playthrough visual variety while keeping `app.js <= 20 KB` gzipped.

### Alternative B: Include Non-CC0 Avatar Styles (`@dicebear/micah` / `vue-color-avatar`, `@dicebear/avataaars`) in v1

*   **Pros**: Adds vibrant flat-color portraits (`micah`, CC BY 4.0) and cartoon portraits (`avataaars`, custom artist terms).
*   **Cons**: CC BY 4.0 legally mandates visible creator attribution, license links, and modification notices on every exported static bundle and shared PNG result card; `avataaars` uses non-OSI custom terms.
*   **Reason for Rejection**: Rejected by author: restricting v1 built-in styles to CC0-1.0 (`open-peeps`, `notionists`, CC0 Noto `notion-avatar` parts) eliminates licensing compliance overhead under ZeroStory's Apache-2.0 license.

### Alternative C: Import `Mayandev/notion-avatar` (React) and `Codennnn/vue-color-avatar` (Vue 3) Directly

*   **Pros**: Reuses upstream UI components directly.
*   **Cons**: Pulls React and Vue 3 runtimes into a zero-framework `<20 KB` TypeScript web shell just to stack static SVG layers.
*   **Reason for Rejection**: Rejected during Goldfish analysis and confirmed by author: wrapping plain CC0 SVG layers behind a thin TypeScript adapter (`noto-avatar.ts`) achieves the same look with zero framework runtime overhead.

### Alternative D: Pre-Render a Finite Matrix of Avatar SVGs at Forge Build Time

*   **Pros**: Zero runtime avatar JS in `apps/web` (`0 KB` secondary chunk).
*   **Cons**: Every player sees the same pre-baked character (or a tiny fixed pool), losing per-playthrough unique random character identity.
*   **Reason for Rejection**: Rejected by author: per-playthrough unique seed-derived avatars with live mood/aging reactivity are a core goal for Milestone 2.

### Alternative E: Fetch Avatars from DiceBear's Public HTTP API at Runtime

*   **Pros**: Zero local avatar bundle size.
*   **Cons**: DiceBear's hosted API is non-commercial only, breaks ZeroStory's zero-backend offline architecture, taints `<canvas>` on CORS/WebKit, and fails `playwright-smoke.ts` (`SMOKE_RUNTIME_ERRORS`).
*   **Reason for Rejection**: Rejected: violates ZeroStory's static offline-first contract and commercial/Apache-2.0 redistribution goals.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Licensing:**
    *   All built-in v1 vector styles (`open-peeps`, `notionists`, `noto-avatar`) are strictly **CC0-1.0**; zero external network requests at runtime.
    *   `LocalPackAvatarLoader` enforces path-traversal validation (resolved portrait files must stay inside `packPath`) and requires `pack.json` `license` metadata.
    *   Every vector avatar adapter emits explicit `width="256" height="256"` and zero `<foreignObject>` or external URLs so `card-renderer.ts` never taints `<canvas>` on Safari/iOS WebViews.
*   **Performance & Bundle Budget:**
    *   `apps/web/dist-shell/app.js` stays strictly `<= 20 KB` gzipped; worlds without `recipe.avatar` ship `0 KB` of avatar code/assets.
    *   Each isolated ESM avatar chunk in `apps/web/dist-avatars/<styleId>.js` is gated at `<= 85 KB` gzipped in `apps/web/build.ts` and `exporter.ts`.
    *   Fixed `56x56` circular `.avatar-badge` reservation prevents Cumulative Layout Shift (CLS) while the lazy chunk or `.webp` portrait loads.
*   **Rollout & Rollback:**
    *   `WorldRecipe.avatar`, `GlobalChunk.avatar`, and `WorldManifest.avatarAsset` are strictly optional under `SCHEMA_VERSION = 2`.
    *   `computeStage1Hash()` excludes `avatar`, allowing authors to toggle or change avatar modes/styles without re-running Stage 1/2 LLM generation.

--------------------------------------------------------------------------------

### Future Improvements

*   **Automated CC-BY Attribution Pipeline:** Allow opting into CC BY 4.0 styles (`@dicebear/micah`) once automated attribution rendering is added to the exported web shell footer and `4:5` card metadata.
*   **Milestone 3 Integration:** Pair the Milestone 2 reactive avatar with Milestone 3's Faker-compiled localized identity header (`name`, `country`, `city`) on both the HUD and `4:5` share card.
*   **Animated Pixel-Art Expressions:** Extend `pack.json` avatar packs with per-mood multi-frame sprite sheets (e.g., PixelLab idle/breathing/blinking loops).

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `packages/schema/src/avatar.ts` (Create)

*   **Type / Scope**: TypeScript / Zod v4 Schema Module
*   **Proposed Changes**: Define and export `AvatarMoodSchema`, `AvatarAgeStageSchema`, `AvatarStyleIdSchema` (`"open-peeps" | "notionists" | "noto-avatar"`), `AvatarMoodRuleSchema`, `AvatarAgeStageRuleSchema`, `AvatarConfigSchema` (discriminated union of `mode: "vector"` and `mode: "pack"`), `GlobalAvatarConfigSchema` (runtime config without local `packPath`), `AvatarAssetManifestSchema` (discriminated union of vector chunk entry and pixel/static pack entry map), and `AvatarResolvedStateSchema` (`{ seed, mood, ageStage }`).

#### 2. `packages/schema/src/world.ts` (Modify)

*   **Type / Scope**: TypeScript / Zod v4 Schema Module
*   **Proposed Changes**: Add optional `avatar?: AvatarConfigSchema` to `WorldRecipeSchema`, optional `avatar?: GlobalAvatarConfigSchema` to `GlobalChunkSchema`, and optional `avatarAsset?: AvatarAssetManifestSchema` to `WorldManifestSchema` (staying on `SCHEMA_VERSION = 2`).

#### 3. `packages/schema/src/index.ts` (Modify)

*   **Type / Scope**: TypeScript Barrel Export
*   **Proposed Changes**: Re-export all schemas and inferred types from `./avatar.ts`.

#### 4. `packages/schema/tests/schema.test.ts` (Modify)

*   **Type / Scope**: Unit Test
*   **Proposed Changes**: Add unit tests validating `AvatarConfigSchema` (`vector` and `pack` modes, rejecting unknown style IDs or negative `minPhase`), `AvatarAssetManifestSchema`, and `WorldRecipe` / `WorldManifest` with and without `avatar`.

#### 5. `packages/engine/src/avatar-resolver.ts` (Create)

*   **Type / Scope**: Pure TypeScript Engine Module (zero DOM/DiceBear dependencies)
*   **Proposed Changes**: Implement `deriveAvatarSeed(gameSeed)` (`(gameSeed ^ 0x41564154) >>> 0`) and `resolveAvatarState(state, config, endingCategory?) -> AvatarResolvedState` evaluating `moodRules` in descending priority via `evaluatePredicate()`, applying ending overrides (`death -> "dead"`, `rescue|secret -> "triumphant"`), and resolving `ageStage` from `ageStages` (defaulting to `"adult"` when omitted).

#### 6. `packages/engine/src/session.ts` (Modify)

*   **Type / Scope**: TypeScript Engine Session Module
*   **Proposed Changes**: Call `resolveAvatarState()` inside `buildView()` when `globalChunk.avatar` is defined; populate optional `avatarState` and `avatarAsset` on `SessionView` and `ResultCardPayload`.

#### 7. `packages/engine/src/index.ts` (Modify)

*   **Type / Scope**: TypeScript Barrel Export
*   **Proposed Changes**: Re-export `deriveAvatarSeed` and `resolveAvatarState` from `./avatar-resolver.ts`.

#### 8. `packages/engine/tests/engine.test.ts` (Modify)

*   **Type / Scope**: Unit Test
*   **Proposed Changes**: Test deterministic seed derivation across reloads (verifying `state.rngState` is unaffected), mood rule priority precedence, ending category mood overrides, optional `ageStages` progression, and `undefined` avatar state when `globalChunk.avatar` is omitted.

#### 9. `apps/web/package.json` (Modify)

*   **Type / Scope**: Package Configuration
*   **Proposed Changes**: Add `@dicebear/core`, `@dicebear/open-peeps`, and `@dicebear/notionists` (all CC0-1.0 / MIT) as build-time dependencies for the isolated avatar chunk build pass.

#### 10. `apps/web/src/avatars/types.ts` (Create)

*   **Type / Scope**: TypeScript Shared Avatar Adapter Contract
*   **Proposed Changes**: Export `AvatarPackModule` (`renderAvatarSvg(state: AvatarResolvedState): string`) and shared helper `normalizeAvatarSvg(svg: string)` guaranteeing explicit `width="256" height="256" viewBox="0 0 256 256"` and zero external URLs.

#### 11. `apps/web/src/avatars/open-peeps.ts` (Create)

*   **Type / Scope**: TypeScript Standalone ESM Avatar Adapter (`open-peeps`, CC0-1.0)
*   **Proposed Changes**: Wrap `@dicebear/core` + `@dicebear/open-peeps`, mapping `mood` to verified `face` variants and `ageStage` to safe hair-greying and age-appropriate accessory/facial-hair rules without forcing beards on non-bearded seeds.

#### 12. `apps/web/src/avatars/notionists.ts` (Create)

*   **Type / Scope**: TypeScript Standalone ESM Avatar Adapter (`notionists`, CC0-1.0)
*   **Proposed Changes**: Wrap `@dicebear/core` + `@dicebear/notionists`, mapping `mood` to verified `eyes`/`brows`/`lips` variant subsets and `ageStage` to hair-greying and glasses/detail rules.

#### 13. `apps/web/src/avatars/noto-avatar.ts` (Create)

*   **Type / Scope**: TypeScript Standalone ESM Avatar Adapter (`noto-avatar`, CC0-1.0)
*   **Proposed Changes**: Implement a zero-React CC0 Noto SVG part-layer composer mapping `seed` to base face/hair layers, `mood` to expression layers, and `ageStage` to hair-color and detail layers.

#### 14. `apps/web/build.ts` (Modify)

*   **Type / Scope**: Bun Build Script & Bundle Budget Gate
*   **Proposed Changes**: Keep the `src/main.ts -> dist-shell/app.js` single-file build gated at `<= 20 KB` gzipped. Add a second pass building each adapter in `src/avatars/{open-peeps,notionists,noto-avatar}.ts` as a standalone ESM chunk into `apps/web/dist-avatars/<styleId>.js`, printing gzip sizes and failing the build if any single chunk exceeds `85 KB` gzipped.

#### 15. `apps/web/src/styles.css` (Modify)

*   **Type / Scope**: CSS Mobile Shell Stylesheet
*   **Proposed Changes**: Add fixed `56x56` circular `.avatar-badge` styling anchored at the bottom-right horizon of `.scene-stage` (preventing CLS during lazy load), `.avatar-img.pixelated { image-rendering: pixelated; }`, and sprite-sheet frame animation support.

#### 16. `apps/web/src/main.ts` (Modify)

*   **Type / Scope**: TypeScript Mobile Shell Entrypoint
*   **Proposed Changes**:
    *   When `view.avatarAsset?.mode === "vector"`, dynamically prefetch `import("./assets/avatar-pack.js?v=" + worldHash)` once and render the generated SVG into `.avatar-badge` (with structured `console.error` on load failure).
    *   When `view.avatarAsset?.mode === "pack"`, resolve portrait URL via `${ageStage}_${mood}` → `${mood}` → `${ageStage}` → `"default"` and render `<img class="avatar-img pixelated">`.
    *   Pass resolved avatar SVG string or image URL into `renderResultCardPng()`.

#### 17. `apps/web/src/card-renderer.ts` (Modify)

*   **Type / Scope**: TypeScript Canvas 2D Share Card Exporter
*   **Proposed Changes**: Composite the resolved avatar into the Milestone 1 reserved horizon anchor (`x: 848, y: 456, size: 168x168`, circular clip + 6px palette border ring) in a separate `ctx.drawImage()` pass after the `2:1` scene pass (`ctx.imageSmoothingEnabled = false` for pixel-art packs). Never concatenate backdrop and avatar SVG markup.

#### 18. `apps/web/tests/smoke.test.ts` (Modify)

*   **Type / Scope**: Unit / Adapter Test
*   **Proposed Changes**: Verify all three CC0 vector adapters produce valid `256x256` SVGs with explicit `width`/`height` and zero external URLs across all 6 moods × 4 age stages, and verify pixel-pack fallback key resolution (`elder_distressed` → `distressed` → `default`).

#### 19. `packages/forge/src/checkpoint-store.ts` (Modify)

*   **Type / Scope**: TypeScript Forge Checkpoint Hashing
*   **Proposed Changes**: Exclude `avatar` from `computeStage1Hash()` so switching avatar styles, mood rules, or pixel packs never invalidates Stage 1/2 LLM caches.

#### 20. `packages/forge/src/avatar-pack.ts` (Create)

*   **Type / Scope**: TypeScript Forge Local Avatar Pack Validator & Copier
*   **Proposed Changes**: Validate `<packPath>/pack.json` (`kind === "avatar"`, `license`, anti-traversal path checks, required `"default"` entry), copy `.webp` / sprite-sheet portrait assets to `dist/assets/avatars/`, and return `AvatarAssetManifest` + content hash for `worldHash`.

#### 21. `packages/forge/src/exporter.ts` (Modify)

*   **Type / Scope**: TypeScript Static Bundle Exporter
*   **Proposed Changes**:
    *   When `recipe.avatar` is unset, export zero avatar chunks/assets.
    *   When `recipe.avatar.mode === "vector"`, copy only `apps/web/dist-avatars/${styleId}.js` to `dist/assets/avatar-pack.js`, enforce the `<= 85 KB` gzipped ceiling, and write `manifest.avatarAsset`.
    *   When `recipe.avatar.mode === "pack"`, delegate to `avatar-pack.ts` and write `manifest.avatarAsset`.
    *   Write `globalChunk.avatar` (stripped of `packPath`) and include avatar config + pack hash in `worldHash`.

#### 22. `packages/forge/src/chat-assistant.ts` (Modify)

*   **Type / Scope**: TypeScript Studio AI Assistant Prompt & Diff Helper
*   **Proposed Changes**: Expose optional `avatar` (`mode`, `styleId`, `packPath`, `moodRules`, `ageStages`) in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`.

#### 23. `packages/forge/tests/forge.test.ts` (Modify)

*   **Type / Scope**: Unit & Integration Test
*   **Proposed Changes**: Test selective vector avatar chunk export (only 1 style copied; 0 copied when disabled), local pixel-art avatar `pack.json` validation and path-traversal rejection, `computeStage1Hash()` stability when `recipe.avatar` changes, and `worldHash` invalidation on avatar updates.

#### 24. `packages/harness/src/static-validator.ts` (Modify)

*   **Type / Scope**: Tier 1 Static Validator
*   **Proposed Changes**: Validate all `Predicate`s in `globalChunk.avatar?.moodRules` via `collectPredicateRefs()` so undeclared stat/axis/flag/item references fail fast before Playwright runs.

#### 25. `packages/harness/src/playwright-smoke.ts` (Modify)

*   **Type / Scope**: Playwright E2E Smoke Runner
*   **Proposed Changes**: When `manifest.avatarAsset` is present, assert `.avatar-badge img` renders with non-zero bounding box, zero `SMOKE_RUNTIME_ERRORS` (verifying offline dynamic `import()`), and valid `1080x1350` PNG card export with avatar composited.

#### 26. `packages/harness/tests/harness.test.ts` (Modify)

*   **Type / Scope**: Integration Test
*   **Proposed Changes**: Add static-validator test rejecting an undeclared stat in `avatar.moodRules`, plus Playwright smoke test covering an avatar-enabled world.

#### 27. `apps/studio/server/routes.ts` (Modify)

*   **Type / Scope**: TypeScript Studio HTTP Server
*   **Proposed Changes**: Serve `apps/web/dist-avatars/*.js` for live Studio Recipe avatar preview and validate `avatar` config on recipe save.

#### 28. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Modify)

*   **Type / Scope**: SvelteKit Studio Recipe Form
*   **Proposed Changes**: Add an opt-in **Avatar** section (`Disabled` / `CC0 Vector` / `Local Pixel-Art Pack`), style/pack selector, mood rule editor, optional age-stage phase editor, and live mood/age preview widget.

#### 29. `apps/studio/tests/server.test.ts` (Modify)

*   **Type / Scope**: Studio Server Test
*   **Proposed Changes**: Verify Studio persists `recipe.avatar` (`vector` and `pack` modes) and serves avatar preview chunks cleanly.

### Verification Plan

*   **Compilation/Build:**
    *   `bun run typecheck` (all 6 workspaces + Studio UI)
    *   `bun run build:web` (must enforce `apps/web/dist-shell/app.js <= 20 KB` gzipped AND each `dist-avatars/<style>.js <= 85 KB` gzipped)
    *   `bun run build:studio`
*   **Static Analysis & Linting:**
    *   `bun run lint` (`bunx biome check .` with zero warnings/errors)
*   **Unit Tests:**
    *   `bun test` across all workspaces (semantic `avatar-resolver` determinism & priority, all 3 CC0 adapters across 6 moods × 4 age stages, selective `exporter.ts` copy, `pack.json` anti-traversal, Stage 1 cache stability, Tier 1 `moodRules` predicate validation).
*   **E2E / Browser Smoke:**
    *   `bun run forge --world worlds/lighthouse-test/recipe.json` with `avatar.mode = "vector"` (`open-peeps` and `notionists`) and with `avatar.mode = "pack"` (local `.webp` test pack): verify `.avatar-badge img` bounding box, zero runtime/network errors, zero text overflow at `375x667` / `390x844` (`en` and `th`), and valid `1080x1350` PNG card export with avatar composited.

--------------------------------------------------------------------------------

*Drafted with EGM*
