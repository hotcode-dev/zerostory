# Opt-In Build-Time Faker Identity Pools (Milestone 3)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

Milestone 1 ([procedural-scene-art-and-4x5-card.md](./procedural-scene-art-and-4x5-card.md)) introduced `2:1` procedural scenes and a `4:5` (`1080x1350`) editorial share card with a reserved identity header slot; Milestone 2 ([reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md)) added opt-in mood- and aging-reactive avatars. However, every playthrough of a ZeroStory world still shares the same anonymous 2nd-person protagonist with no randomized birthplace, nationality, name, or personal profile.

This design document covers **Milestone 3**: an **opt-in, build-time `@faker-js/faker` identity pool compiler and deterministic runtime persona system** (inspired by viral life-sim games such as *1 in 8 Billion*). At build time, `packages/forge` compiles a compact, character-capped JSON identity pool of weighted countries, English/Latin names, localized cities, and localized occupations. At runtime, `packages/engine` rolls a deterministic identity per playthrough from an isolated sub-seed, displays it in the mobile HUD and `4:5` share card, and optionally interpolates `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in storylet body prose with live `EN` ↔ `TH` locale switching.

## The Problem

1. **Anonymous Runs Hurt Replayability & Sharing:** Viral life-sim share cards spread because every player rolls a distinct, relatable starting identity (e.g., *"Born in Osaka, Japan — Kenji Sato"* vs. *"Born in Chiang Mai, Thailand — Niran Chai"*) and shares how that specific life turned out. Without per-playthrough identity data, ZeroStory share cards lack personal hooks.
2. **Runtime `@faker-js/faker` Violates Bundle & Determinism Constraints:**
   * `@faker-js/faker` is multi-megabyte across locales and cannot be bundled into `apps/web` (`<= 20 KB` gzipped `app.js` budget).
   * Rolling identity traits from the main storylet `SeededRNG` would shift `rngState` and break deterministic Monte Carlo replay traces.
3. **Live `EN` ↔ `TH` Switching & Overflow Hazards:**
   * Storing resolved English strings inside `GameState` leaves untranslated country/city/job strings on the HUD and share card when a player switches to Thai mid-run.
   * Native-script Faker names (e.g., Cyrillic, Arabic, Kanji) or long unbounded strings interpolated into storylets can look jarring in Thai prose or trigger Playwright `SMOKE_TEXT_OVERFLOW` failures on 48-character choice buttons.
4. **Genre Over-Fitting Risk:** Non-life-sim worlds (e.g., a 2-night lighthouse horror or fantasy dungeon) should not be forced to display modern real-world nationalities or occupations.

## Goals

*   **Strictly Opt-In per `WorldRecipe`:** Worlds without `recipe.identity` ship zero identity pool files and zero identity UI chrome, preserving `app.js <= 20 KB` gzipped.
*   **Build-Time `@faker-js/faker` Pool Compilation (Forge Only):** Install `@faker-js/faker` strictly in `packages/forge` (never `packages/engine` or `apps/web`). Compile a compact, verified JSON pool (`<= 25 KB` gzipped) covering a curated tier of countries with verified Faker coverage, population/author weights, strict per-field character caps (`name <= 24`, `city <= 20`, `country <= 22`, `job <= 24`), English/Latin names, and localized `en`/`th` labels for countries, cities, and occupations.
*   **Deterministic Index-Based `GameState.persona` & Live Locale Switching:** Roll persona indices (`countryIndex`, `nameIndex`, `cityIndex`, `jobIndex`) once on session initialization using an isolated PRNG sub-seed (`(seed ^ 0x5f3759df) >>> 0`) so core storylet `rngState` is untouched. Store only integer indices in `GameState.persona` (and `isValidGameState()` in `state-store.ts`) so reloading preserves the exact identity and switching `EN` ↔ `TH` immediately re-localizes `country`, `city`, and `job` while keeping `name` in English/Latin script.
*   **UI/Card Display + Optional Body-Only Prose Interpolation:**
    *   Display the resolved identity badge in the mobile HUD and inside the Milestone 1 reserved identity header slot on the `4:5` (`1080x1350`) share card.
    *   Support `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in `packages/engine/src/interpolate.ts` for storylet **body** and **epilogue** prose (explicitly disallowed in 48-char button labels and 60-char titles by Tier 1 / i18n QA to prevent overflow).
*   **Automated Harness & i18n QA Gates:** Extend `packages/harness/src/i18n-qa.ts` and `static-validator.ts` to verify `{{persona.*}}` tokens only appear in allowed fields when `identity` is enabled, have matching EN/TH token parity, and never resolve to empty strings.
*   **Preserve Stage 1/2 LLM Checkpoints (When Disabled):** Keep `computeStage1Hash()` unchanged for worlds without `identity`, and include `identity.enableProseTokens` in Stage 1/2 hashing only when prose interpolation is toggled so Stage 2 prompts advertise `{{persona.*}}` tokens accurately.

## Non-Goals

*   **Bundling `@faker-js/faker` in `packages/engine` or `apps/web`:** All Faker execution happens exclusively at Forge build time.
*   **Custom Historical / Fictional Identity Pool Authoring UI in v1:** Milestone 3 focuses on `@faker-js/faker`-compiled modern real-world pools; custom non-Faker pool editors (e.g., Ayutthaya historical birth-role tables) are deferred to a future improvement.
*   **Storylet Predicate Branching on Persona Fields (`has_country`, `has_job`):** Predicates remain scoped to `stat | axis | phase | flag | item | tick` in v1; identity fields drive HUD/card presentation and prose personalization rather than QBN graph branching.
*   **Player-Editable Name/Nationality Screen:** Players receive a deterministic seed-rolled identity per playthrough (matching *1 in 8 Billion*'s "you don't choose your birth" premise); manual identity editing is out of scope for v1.
*   **Gendered Thai Honorific/Pronoun Agreement (`ครับ`/`ค่ะ`):** Stage 2/5 prompts enforce neutral 2nd-person phrasing around `{{persona.*}}` tokens rather than introducing gendered grammar branching.

## Open Questions

None. (Q1 resolved by author: compiled identity pools are stored as a separate `dist/assets/identity-pool.json` file fetched in parallel with `chunks/global.json` during `ChunkLoader.init()`.)

## Critical User Journeys (CUJs)

### CUJ 1: Author Enables Build-Time Faker Identity Pools in Studio

*   **Given**: A world author configures a modern life-sim or survival `WorldRecipe` in Studio with `identity.enabled = true`, a weighting mode (`"population"` or `"uniform"`), optional country filter (e.g., `["TH", "JP", "US", "GB", "DE", ...]`), and `enableProseTokens: true`.
*   **When**: The author runs Forge build/export.
*   **Then**:
    *   Forge runs `@faker-js/faker` at build time, compiles a compact, character-capped identity pool (`<= 25 KB` gzipped), and translates country/city/job labels for every configured world locale (`en`, `th`).
    *   Stage 2/5 prompts advertise `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` for body/epilogue prose only, and `i18n-qa.ts` rejects any persona token placed inside a choice button label.
    *   `apps/web/dist-shell/app.js` stays `<= 20 KB` gzipped.

### CUJ 2: Player Rolls a Deterministic Localized Identity & Switches `EN` ↔ `TH`

*   **Given**: A player starts a new playthrough of an identity-enabled world in English (`?lang=en&seed=42`).
*   **When**: The player views the opening storylet, switches locale to Thai (`TH`), and reloads the browser tab.
*   **Then**:
    *   The HUD profile chip displays the rolled English/Latin name plus localized `city, country` and `job` (switching cleanly between English and Thai on locale toggle).
    *   Storylet body prose containing `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` renders with zero missing tokens or overflow.
    *   Reloading the tab restores the exact same `GameState.persona` indices from `localStorage`.

### CUJ 3: Player Exports a `4:5` Share Card with Identity Header + Reactive Avatar

*   **Given**: A player reaches an ending in a world with both Milestone 2 (`avatar`) and Milestone 3 (`identity`) enabled.
*   **When**: The player taps Share / Save Result Card.
*   **Then**:
    *   `card-renderer.ts` renders the `2:1` ending scene at the top, the reactive avatar on the horizon anchor, and the player's identity (`displayName`, localized `city, country`, and `job` badge) cleanly in the reserved editorial header slot of the `1080x1350` (`4:5`) PNG with WCAG AA contrast and zero footer collision.

## Technical Plan (Architecture)

### High-Level Data Flow

```text
WorldRecipe (optional identity: { enabled, weighting, countries?, enableProseTokens })
   │
   ├── Build Time (packages/forge/src/identity-compiler.ts — ONLY place @faker-js/faker runs)
   │    ├── Seeded Faker sampling across curated country tiers (en names <= 24 chars,
   │    │   cities <= 20 chars, jobs <= 24 chars)
   │    ├── Localize country/city/job labels for recipe.locales (en, th)
   │    ├── Enforce <= 25 KB gzipped cap → write dist/assets/identity-pool.json
   │    └── Record manifest.identityPoolPath = "assets/identity-pool.json"
   │
   └── Runtime (packages/engine + apps/web — ZERO Faker code)
        ├── ChunkLoader.init(): Promise.all([global.json, identity-pool.json])
        ├── engine/identity-resolver.ts:
        │     ├── rollPersonaIndices(seed ^ 0x5f3759df, pool) → { countryIndex, nameIndex, cityIndex, jobIndex }
        │     └── resolvePersonaView(indices, pool, locale) → { displayName, country, city, job }
        ├── state-store.ts: persists integer indices in GameState.persona (live EN ↔ TH switching)
        ├── interpolate.ts: resolves {{persona.name|city|country}} in storylet body & epilogue
        └── apps/web: renders HUD .persona-chip + Milestone 1 reserved 4:5 card identity slot
```

### 1. Schema Contracts (`packages/schema`)

*   **`packages/schema/src/identity.ts` (New):**
    *   `IdentityWeightingSchema`: `"population" | "uniform"`
    *   `IdentityConfigSchema` (for `WorldRecipe`): `{ enabled: boolean, weighting: IdentityWeighting, countries?: string[] (ISO-2 codes), entriesPerCountry: number (default 12, min 4, max 24), enableProseTokens: boolean (default false) }`.
    *   `IdentityPoolCountrySchema`: `{ code: string, weight: number, labels: Record<string, string>, names: string[], cities: Record<string, string[]> }` (all `names` English/Latin `<= 24` chars; `cities[lang]` arrays strictly equal-length across locales so `cityIndex` stays aligned).
    *   `IdentityPoolSchema`: `{ schemaVersion: 1, countries: IdentityPoolCountry[], jobs: Record<string, string[]> }` (all `jobs[lang]` arrays strictly equal-length across locales, each `<= 24` chars).
    *   `PersonaIndicesSchema`: `{ countryIndex: number, nameIndex: number, cityIndex: number, jobIndex: number }` (non-negative integers).
*   **Wiring (`packages/schema/src/world.ts`, `packages/schema/src/state.ts`):**
    *   `WorldRecipeSchema`: add optional `identity?: IdentityConfigSchema`.
    *   `WorldManifestSchema`: add optional `identityPoolPath?: string`.
    *   `GameStateSchema`: add optional `persona?: PersonaIndicesSchema` (staying on `SCHEMA_VERSION = 2`).

### 2. Build-Time `@faker-js/faker` Pool Compiler (`packages/forge`)

*   **Dependency Boundary (`packages/forge/package.json`):** Install `@faker-js/faker` strictly in `packages/forge` (never in `packages/engine` or `apps/web`).
*   **`packages/forge/src/identity-compiler.ts` (New):**
    *   Maintains a curated, verified tier of ~30 countries (`TH`, `JP`, `KR`, `US`, `GB`, `IN`, `CN`, `ID`, `BR`, `NG`, `DE`, `FR`, `VN`, `PH`, `MX`, `EG`, `TR`, `IT`, `ES`, `AU`, `CA`, etc.) with real-world population weights, verified `en`/`th` country names, and Faker locale bindings (using Latinized/English name generators so `names` remain clean Latin script across all locales).
    *   Seeds Faker deterministically from `recipe.slug` so builds are reproducible.
    *   Generates `entriesPerCountry` unique `names` (`<= 24` chars) and `cities` (`<= 20` chars) per selected country, plus `30` `jobs` (`<= 24` chars), rejecting/resampling any string exceeding its character cap.
    *   For non-English locales in `recipe.locales` (e.g., `th`), translates the compact deduplicated city + job string map via Stage 5's `translator.ts` (cached by content hash in `CheckpointStore`) and validates equal array lengths across locales.
    *   Serializes the compiled `IdentityPool` JSON and asserts gzipped size `<= 25 KB` (failing export with a clear diagnostic if exceeded).
*   **Stage 1/2/5 Prompts & Cache Hashing (`packages/forge/src/prompts.ts`, `packages/forge/src/checkpoint-store.ts`):**
    *   In `computeStage1Hash()`, strip `identity` *except* `identity?.enableProseTokens` so changing country filters or weighting never invalidates Stage 1/2 LLM caches, while toggling prose tokens properly regenerates Stage 2 storylets.
    *   When `identity?.enabled && identity.enableProseTokens`, append a rule to `buildStage2Prefix()` and `buildStage5Messages()` allowing `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in **storylet body and ending epilogue only** (explicitly forbidding persona tokens in titles and 48-char button labels, and requiring gender-neutral 2nd-person phrasing).
*   **Static Export (`packages/forge/src/exporter.ts`):**
    *   When `identityPool` is present: write `dist/assets/identity-pool.json`, set `manifest.identityPoolPath = "assets/identity-pool.json"`, and include the pool JSON in `worldHash` SHA-256 input.

### 3. Deterministic Runtime Roll, Persistence & Interpolation (`packages/engine`)

*   **`packages/engine/src/identity-resolver.ts` (New, zero Faker imports):**
    *   `rollPersonaIndices(gameSeed: number, pool: IdentityPool): PersonaIndices`: creates an isolated `new SeededRNG((gameSeed ^ 0x5f3759df) >>> 0)`, picks `countryIndex` via weighted cumulative sum over `pool.countries`, and picks uniform `nameIndex`, `cityIndex`, and `jobIndex` (zero impact on core `state.rngState`).
    *   `resolvePersonaView(indices, pool, locale) -> ResolvedPersonaView`: returns `{ displayName, country, city, job, subtitle: "${city}, ${country}", badge: job }` with bounds clamping and `"en"` fallback if a locale key is missing.
*   **`packages/engine/src/state-store.ts`:**
    *   Update `createInitialState()` to accept optional `persona?: PersonaIndices`.
    *   Update hand-rolled `isValidGameState()` (preserving zero-Zod browser bundle) to validate optional `persona` as 4 non-negative finite integers.
*   **`packages/engine/src/chunk-loader.ts`:**
    *   In `ChunkLoader.init()`, when `manifest.identityPoolPath` is defined, fetch `identity-pool.json` in parallel (`Promise.all`) with `chunks/global.json` and expose `getIdentityPool(): IdentityPool | null`.
*   **`packages/engine/src/interpolate.ts`:**
    *   Extend `interpolateText(template, state, persona?)` to resolve `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` when `persona` is provided.
*   **`packages/engine/src/session.ts`:**
    *   On new run (`init()` / `restart()`), if `loader.getIdentityPool()` is non-null and no valid saved `state.persona` exists, call `rollPersonaIndices(seed, pool)` and persist inside `GameState.persona`.
    *   On `buildView()` and `switchLocale(lang)`, re-resolve `ResolvedPersonaView` against the active `locale` so `country`, `city`, and `job` switch cleanly between `EN` and `TH` while `displayName` stays in English/Latin script.
    *   Pass `persona` to `interpolateText()` for storylet body and ending epilogue, populate `SessionView.persona`, and populate Milestone 1's reserved `ResultCardPayload.identity` (`{ displayName, subtitle, badge }`).

### 4. Mobile HUD, `4:5` Share Card, Harness & Studio (`apps/web`, `packages/harness`, `apps/studio`)

*   **`apps/web/src/main.ts` & `apps/web/src/styles.css`:**
    *   When `view.persona` is present, render a compact single-line `.persona-chip` (`displayName · city, country`) above the stat chips in `.play-panel` (with `text-overflow: ellipsis` safety).
    *   `apps/web/src/card-renderer.ts` renders `payload.identity` in the Milestone 1 reserved identity header slot (`displayName` + localized `subtitle` + `badge` pill) with WCAG AA contrast and `Intl.Segmenter` wrapping.
*   **Harness QA (`packages/harness/src/i18n-qa.ts`, `packages/harness/src/playwright-smoke.ts`):**
    *   Add `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` error in `i18n-qa.ts` whenever `{{persona.*}}` appears in action button labels (`action.*.label`) or storylet titles (`storylet.*.title`), or anywhere when `identity.enableProseTokens` is false. Existing `validateLocalePair()` automatically enforces `EN`/`TH` token parity.
    *   In `playwright-smoke.ts`, when `manifest.identityPoolPath` is present, verify `.persona-chip` renders non-empty text in both `en` and `th` without triggering `SMOKE_TEXT_OVERFLOW` at `375x667` / `390x844`.
*   **Studio UI (`apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` & `packages/forge/src/chat-assistant.ts`):**
    *   Add an opt-in **Identity Pool** section to the Recipe editor (`enabled`, `weighting: population | uniform`, `enableProseTokens`, optional country filter) and expose `identity` in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`.

## Alternatives Considered

### Alternative A: Bundle `@faker-js/faker` at Browser Runtime in `apps/web`

*   **Pros**: Unlimited dynamic name/city generation without a build-time pool compiler.
*   **Cons**: `@faker-js/faker` is multi-megabyte across locales, immediately violating `apps/web`'s hard `<= 20 KB` gzipped `app.js` budget and slowing mobile webview startup.
*   **Reason for Rejection**: Rejected by author: compiling a compact `<= 25 KB` gzipped JSON pool at Forge build time delivers per-playthrough variety with zero runtime Faker bloat.

### Alternative B: Inline `identityPool` Inside `dist/chunks/global.json`

*   **Pros**: Saves one parallel HTTP request on initial page load.
*   **Cons**: Mixes localized string tables into the structural QBN `global.json` chunk, inflates parsing for both browser startup and headless Monte Carlo runs, and hides the pool's standalone byte budget.
*   **Reason for Rejection**: Rejected by author: storing the pool in `dist/assets/identity-pool.json` (fetched via `Promise.all` alongside `global.json` only when enabled) keeps `global.json` clean and structural.

### Alternative C: Store Resolved Localized Strings Instead of Pool Indices in `GameState.persona`

*   **Pros**: Simpler `GameState` reader (no pool lookup on render).
*   **Cons**: Switching `EN` ↔ `TH` mid-playthrough leaves untranslated English country, city, and job labels frozen in the HUD, prose, and `4:5` share card.
*   **Reason for Rejection**: Rejected during Goldfish review and confirmed by author: persisting integer indices (`countryIndex`, `nameIndex`, `cityIndex`, `jobIndex`) enables instant re-localization on locale switch while keeping `name` in English/Latin script.

### Alternative D: Restrict Identity Fields Strictly to HUD & Result Card (No Prose Interpolation)

*   **Pros**: Avoids touching `interpolate.ts`, Stage 2/5 prompts, and `i18n-qa.ts`.
*   **Cons**: Storylets cannot mention the player's rolled name, hometown, or country, weakening the *1 in 8 Billion* immersion.
*   **Reason for Rejection**: Rejected by author: Milestone 3 supports both UI/card display and optional body-only `{{persona.name|city|country}}` prose interpolation (disallowed in button labels and titles, with English/Latin names avoiding broken transliterations in Thai prose).

### Alternative E: Build Custom Historical / Fictional Identity Pool Authoring in v1

*   **Pros**: Supports non-modern worlds (such as historical Ayutthaya or fantasy realms) out of the box.
*   **Cons**: Adds custom weighted-table authoring UI, schema validation, and translation workflows before proving the core Faker-compiled pool pipeline.
*   **Reason for Rejection**: Rejected by author for v1: Milestone 3 scopes to `@faker-js/faker`-compiled pools first, while keeping `IdentityPoolSchema` clean enough to accept custom authored pools later.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   All names, cities, and occupations are synthetic Faker outputs compiled at build time; zero real user PII is collected or transmitted.
    *   `isValidGameState()` in `packages/engine/src/state-store.ts` strictly validates `persona` indices from `localStorage` as non-negative finite integers, and `resolvePersonaView()` clamps out-of-bounds indices cleanly.
*   **Performance & Bundle Budget:**
    *   `@faker-js/faker` is installed strictly in `packages/forge` (`0 KB` added to `packages/engine` or `apps/web`).
    *   `apps/web/dist-shell/app.js` stays strictly `<= 20 KB` gzipped; worlds without `recipe.identity.enabled` fetch zero pool files.
    *   Compiled `dist/assets/identity-pool.json` is gated at `<= 25 KB` gzipped in `identity-compiler.ts` and `exporter.ts`.
    *   `ChunkLoader.init()` fetches `identity-pool.json` in parallel (`Promise.all`) with `chunks/global.json` so startup latency is not serialized.
*   **Determinism & Rollback:**
    *   Persona rolls use an isolated sub-seed (`(seed ^ 0x5f3759df) >>> 0`) so core storylet `rngState` and Monte Carlo replay traces remain byte-identical whether `identity` is enabled or not.
    *   `identityPool` JSON is included in `worldHash` so changing pool settings cleanly invalidates stale `localStorage` saves.

--------------------------------------------------------------------------------

### Future Improvements

*   **Custom / Historical Weighted Identity Pools:** Allow world authors to supply custom JSON tables (e.g., historical social classes, sci-fi factions, fantasy lineages) conforming to the same `IdentityPoolSchema` without changing `engine` or `apps/web`.
*   **Optional Predicate Branching on Persona:** Extend `PredicateSchema` (`has_country`, `has_job`) if future life-sim worlds want storylets or endings to branch on birthplace or occupation.
*   **Localized Native-Script Transliteration Option:** Optional recipe flag to transliterate `{{persona.name}}` into Thai script when desired for local-flavor worlds.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `packages/schema/src/identity.ts` (Create)

*   **Type / Scope**: TypeScript / Zod v4 Schema Module
*   **Proposed Changes**: Define and export `IdentityWeightingSchema` (`"population" | "uniform"`), `IdentityConfigSchema` (`enabled`, `weighting`, optional `countries`, `entriesPerCountry`, `enableProseTokens`), `IdentityPoolCountrySchema` (`code`, `weight`, `labels`, `names`, `cities` with strict character-length caps and equal-length locale arrays), `IdentityPoolSchema`, `PersonaIndicesSchema` (`countryIndex`, `nameIndex`, `cityIndex`, `jobIndex`), and `ResolvedPersonaViewSchema` (`displayName`, `country`, `city`, `job`, `subtitle`, `badge`).

#### 2. `packages/schema/src/world.ts` (Modify)

*   **Type / Scope**: TypeScript / Zod v4 Schema Module
*   **Proposed Changes**: Add optional `identity?: IdentityConfigSchema` to `WorldRecipeSchema` and optional `identityPoolPath?: string` to `WorldManifestSchema` (staying on `SCHEMA_VERSION = 2`).

#### 3. `packages/schema/src/state.ts` (Modify)

*   **Type / Scope**: TypeScript / Zod v4 Schema Module
*   **Proposed Changes**: Add optional `persona?: PersonaIndicesSchema` to `GameStateSchema`.

#### 4. `packages/schema/src/index.ts` (Modify)

*   **Type / Scope**: TypeScript Barrel Export
*   **Proposed Changes**: Re-export all schemas and inferred types from `./identity.ts`.

#### 5. `packages/schema/tests/schema.test.ts` (Modify)

*   **Type / Scope**: Unit Test
*   **Proposed Changes**: Add validation tests for `IdentityConfigSchema`, `IdentityPoolSchema` (rejecting oversized strings or mismatched locale array lengths), and `GameStateSchema` with and without `persona`.

#### 6. `packages/engine/src/identity-resolver.ts` (Create)

*   **Type / Scope**: Pure TypeScript Engine Module (zero Faker/DOM dependencies)
*   **Proposed Changes**: Implement `rollPersonaIndices(gameSeed: number, pool: IdentityPool): PersonaIndices` using an isolated `SeededRNG((gameSeed ^ 0x5f3759df) >>> 0)` (weighted country draw + uniform name/city/job indices), and `resolvePersonaView(indices, pool, locale): ResolvedPersonaView` with index bounds clamping and `"en"` fallback.

#### 7. `packages/engine/src/state-store.ts` (Modify)

*   **Type / Scope**: TypeScript Engine State Store & Hand-Rolled Validator
*   **Proposed Changes**: Extend `createInitialState()` to accept optional `persona?: PersonaIndices`, and update hand-rolled `isValidGameState()` (zero-Zod browser bundle) to validate optional `persona` as 4 non-negative finite integers.

#### 8. `packages/engine/src/chunk-loader.ts` (Modify)

*   **Type / Scope**: TypeScript Engine Runtime Loader
*   **Proposed Changes**: When `manifest.identityPoolPath` is present, fetch `identity-pool.json` in parallel (`Promise.all`) with `chunks/global.json` during `init()` and expose `getIdentityPool(): IdentityPool | null`.

#### 9. `packages/engine/src/interpolate.ts` (Modify)

*   **Type / Scope**: TypeScript Engine Template Interpolator
*   **Proposed Changes**: Extend `interpolateText(template, state, persona?)` to resolve `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` when `persona` is provided, leaving all existing `phase`/`turn`/`tick`/`stat.*`/`axis.*` tokens unchanged.

#### 10. `packages/engine/src/session.ts` (Modify)

*   **Type / Scope**: TypeScript Engine Session Module
*   **Proposed Changes**:
    *   Roll `persona` indices on new run (`init()` / `restart()`) when `loader.getIdentityPool()` is non-null and no valid persisted `state.persona` exists; preserve `state.persona` in the manual field copy inside `init()`.
    *   Resolve `ResolvedPersonaView` against the active `locale` inside `buildView()` (automatically re-localizing on `switchLocale(lang)`).
    *   Pass `persona` to `interpolateText()` for storylet body and ending epilogue; populate `SessionView.persona` and Milestone 1's reserved `ResultCardPayload.identity` (`{ displayName, subtitle, badge }`).

#### 11. `packages/engine/src/index.ts` (Modify)

*   **Type / Scope**: TypeScript Barrel Export
*   **Proposed Changes**: Re-export `rollPersonaIndices` and `resolvePersonaView` from `./identity-resolver.ts`.

#### 12. `packages/engine/tests/engine.test.ts` (Modify)

*   **Type / Scope**: Unit Test
*   **Proposed Changes**: Test isolated sub-seed determinism (confirming core `state.rngState` is unchanged), `isValidGameState()` acceptance/rejection of `persona`, live `EN` ↔ `TH` re-localization of `country`/`city`/`job` while `displayName` stays English/Latin, and `{{persona.name|city|country}}` interpolation.

#### 13. `packages/forge/package.json` (Modify)

*   **Type / Scope**: Package Configuration
*   **Proposed Changes**: Add `@faker-js/faker` strictly as a `packages/forge` dependency (never in `packages/engine` or `apps/web`).

#### 14. `packages/forge/src/identity-compiler.ts` (Create)

*   **Type / Scope**: TypeScript Build-Time Faker Pool Compiler
*   **Proposed Changes**: Maintain a curated ~30-country tier table (ISO-2 code, population weight, verified `en`/`th` country labels, Faker locale mapping), deterministically seed Faker from `recipe.slug`, sample character-capped English/Latin `names` (`<= 24` chars), `cities` (`<= 20` chars), and `jobs` (`<= 24` chars), translate deduplicated city/job lists for non-English `recipe.locales` via `translator.ts`, validate with `IdentityPoolSchema`, and enforce the `<= 25 KB` gzipped ceiling.

#### 15. `packages/forge/src/checkpoint-store.ts` (Modify)

*   **Type / Scope**: TypeScript Forge Checkpoint Hashing
*   **Proposed Changes**: Exclude `identity` from `computeStage1Hash()` except `identity?.enableProseTokens` so country filter or weighting edits do not invalidate Stage 1/2 caches, while toggling prose interpolation cleanly invalidates Stage 2 storylets. Add `computeIdentityPoolHash()` for caching compiled pools.

#### 16. `packages/forge/src/prompts.ts` (Modify)

*   **Type / Scope**: TypeScript Forge LLM Prompts
*   **Proposed Changes**: When `recipe.identity?.enabled && recipe.identity.enableProseTokens`, append prompt rules to `buildStage2Prefix()` and `buildStage5Messages()` allowing `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in storylet body and ending epilogue only (forbidding them in titles and 48-char button labels, and requiring neutral 2nd-person phrasing).

#### 17. `packages/forge/src/pipeline.ts` (Modify)

*   **Type / Scope**: TypeScript Forge Pipeline Orchestrator
*   **Proposed Changes**: When `recipe.identity?.enabled` is true, invoke `compileIdentityPool()` (cached via `CheckpointStore`) and pass the compiled `IdentityPool` into `exportStaticWorld()`.

#### 18. `packages/forge/src/exporter.ts` (Modify)

*   **Type / Scope**: TypeScript Static Bundle Exporter
*   **Proposed Changes**: When `identityPool` is provided, write `dist/assets/identity-pool.json`, enforce the `<= 25 KB` gzipped size check, set `manifest.identityPoolPath = "assets/identity-pool.json"`, and include `identityPool` in `worldHash` SHA-256 input.

#### 19. `packages/forge/src/chat-assistant.ts` (Modify)

*   **Type / Scope**: TypeScript Studio AI Assistant Prompt & Diff Helper
*   **Proposed Changes**: Expose optional `identity` (`enabled`, `weighting`, `countries`, `enableProseTokens`) in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`.

#### 20. `packages/forge/tests/forge.test.ts` (Modify)

*   **Type / Scope**: Unit & Integration Test
*   **Proposed Changes**: Test `compileIdentityPool()` determinism, character-length enforcement, `<= 25 KB` gzipped budget, `computeStage1Hash()` behavior with `enableProseTokens` on vs off, and `exportStaticWorld()` writing `dist/assets/identity-pool.json` + updating `worldHash`.

#### 21. `packages/harness/src/i18n-qa.ts` (Modify)

*   **Type / Scope**: Tier 1/2 i18n QA Validator
*   **Proposed Changes**: Add `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` error when `{{persona.*}}` appears in action button labels (`action.*.label`), storylet titles (`storylet.*.title`), or anywhere when `identity.enableProseTokens` is false. Reuse `validateLocalePair()` to verify `{{persona.*}}` parity across `en`/`th`.

#### 22. `packages/harness/src/playwright-smoke.ts` (Modify)

*   **Type / Scope**: Playwright E2E Smoke Runner
*   **Proposed Changes**: When `manifest.identityPoolPath` is present, assert `.persona-chip` renders non-empty text in both `en` and `th` without triggering `SMOKE_TEXT_OVERFLOW` at `375x667` / `390x844`, and verify `1080x1350` PNG card export succeeds.

#### 23. `packages/harness/tests/harness.test.ts` (Modify)

*   **Type / Scope**: Integration Test
*   **Proposed Changes**: Add `i18n-qa` test confirming `{{persona.name}}` passes in storylet body and fails with `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` in a choice button label.

#### 24. `apps/web/src/styles.css` (Modify)

*   **Type / Scope**: CSS Mobile Shell Stylesheet
*   **Proposed Changes**: Add compact single-line `.persona-chip` styling (`overflow: hidden; text-overflow: ellipsis; white-space: nowrap`) above `.stats-row` inside `.play-panel`.

#### 25. `apps/web/src/main.ts` (Modify)

*   **Type / Scope**: TypeScript Mobile Shell Entrypoint
*   **Proposed Changes**: Render `.persona-chip` (`${persona.displayName} · ${persona.subtitle}`) when `view.persona` is present, and pass `payload.identity` to `renderResultCardPng()`.

#### 26. `apps/web/src/card-renderer.ts` (Modify)

*   **Type / Scope**: TypeScript Canvas 2D Share Card Exporter
*   **Proposed Changes**: Render `payload.identity` (`displayName`, localized `subtitle`, and `badge` job pill) inside the Milestone 1 reserved editorial header slot of the `1080x1350` (`4:5`) card with WCAG AA contrast and `Intl.Segmenter` wrapping.

#### 27. `apps/web/tests/smoke.test.ts` (Modify)

*   **Type / Scope**: Unit / Shell Test
*   **Proposed Changes**: Verify `card-renderer.ts` renders `payload.identity` cleanly without colliding with the ending title or stats footer in both `en` and `th`.

#### 28. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Modify)

*   **Type / Scope**: SvelteKit Studio Recipe Form
*   **Proposed Changes**: Add an opt-in **Identity Pool** section (`enabled`, `weighting`, `enableProseTokens`, optional ISO-2 country filter).

#### 29. `apps/studio/tests/server.test.ts` (Modify)

*   **Type / Scope**: Studio Server Test
*   **Proposed Changes**: Verify Studio recipe creation/update persists `recipe.identity` configuration.

### Verification Plan

*   **Compilation/Build:**
    *   `bun run typecheck` (all 6 workspaces + Studio UI)
    *   `bun run build:web` (must enforce `apps/web/dist-shell/app.js <= 20 KB` gzipped with zero `@faker-js/faker` imports)
    *   `bun run build:studio`
*   **Static Analysis & Linting:**
    *   `bun run lint` (`bunx biome check .` with zero warnings/errors)
*   **Unit Tests:**
    *   `bun test` across all workspaces (`compileIdentityPool` determinism + char caps + `<= 25 KB` gzip gate, isolated sub-seed `rollPersonaIndices`, `isValidGameState` validation, live `EN`/`TH` switching, `interpolateText` persona tokens, and `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` QA rejection).
*   **E2E / Browser Smoke:**
    *   `bun run forge --world worlds/lighthouse-test/recipe.json` with `identity.enabled = true` and `enableProseTokens = true`: verify `dist/assets/identity-pool.json <= 25 KB` gzipped, `.persona-chip` renders cleanly in `en` and `th` at `375x667` / `390x844` with zero `SMOKE_TEXT_OVERFLOW`, reloading preserves identical persona indices, and `1080x1350` PNG card export includes the identity header.

--------------------------------------------------------------------------------

*Drafted with EGM*
