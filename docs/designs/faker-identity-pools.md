# Opt-In Build-Time Faker Identity Pools (Milestone 3)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

Milestone 1 ([procedural-scene-art-and-4x5-card.md](./procedural-scene-art-and-4x5-card.md)) introduced `2:1` procedural scenes and a `4:5` (`1080x1350`) two-band editorial share card; Milestone 2 ([reactive-avatars-and-portrait-packs.md](./reactive-avatars-and-portrait-packs.md)) added opt-in mood- and aging-reactive avatars. However, every playthrough of a ZeroStory world still uses an anonymous 2nd-person protagonist with no randomized birthplace, nationality, name, or occupation.

This design document specifies **Milestone 3**: an **opt-in, build-time identity pool compiler using `@faker-js/faker` and a deterministic runtime persona system**. At build time, `packages/forge` compiles a compact, character-capped JSON identity pool (`dist/assets/identity-pool.json`, `<= 25 KB` gzipped) combining weighted countries, English/Latin names, and bilingual (`en`/`th`) cities and occupations. At runtime, `packages/engine` rolls four integer indices per playthrough from an isolated sub-seed, displays the resolved identity in the mobile HUD and on the `4:5` share card, and optionally interpolates `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in storylet body prose with live `EN` ↔ `TH` locale switching.

## The Problem

1. **Anonymous Playthroughs Lack Per-Run Identity Context:** Every playthrough of a life-sim world produces the same anonymous protagonist in the HUD and `4:5` share card, preventing per-run identity hooks (e.g., *"Kenji Sato · Osaka, Japan"* vs. *"Niran Chai · Chiang Mai, Thailand"*).
2. **Runtime `@faker-js/faker` Violates Bundle & Determinism Constraints:**
    *   `@faker-js/faker` is multi-megabyte across locales and cannot be bundled into `apps/web` (`<= 20 KB` gzipped `app.js` budget).
    *   Rolling identity traits from the main storylet `SeededRNG` would shift `rngState` and break deterministic Monte Carlo replay traces.
3. **Live `EN` ↔ `TH` Switching & Overflow Hazards:**
    *   Storing resolved English strings inside `GameState` leaves untranslated country, city, and job labels on the HUD and share card when a player switches to Thai mid-run.
    *   Non-Latin/non-Thai scripts (Cyrillic, Arabic, Kanji) break script consistency in Thai prose, and unbounded strings interpolated into 48-character choice buttons trigger Playwright `SMOKE_TEXT_OVERFLOW` failures.
4. **Genre Over-Fitting Risk:** Non-life-sim worlds (such as a 2-night lighthouse survival world or fantasy dungeon) must not display modern real-world nationalities or occupations unless opted in.

## Goals

*   **Opt-In per `WorldRecipe` (Field Presence):** Worlds omitting `recipe.identity` ship zero identity pool files and zero identity UI chrome, preserving `apps/web/dist-shell/app.js <= 20 KB` gzipped.
*   **Offline Build-Time Pool Compilation (`packages/forge` Only):** Install `@faker-js/faker` only in `packages/forge` (never `packages/engine` or `apps/web`). Compile a deterministic, character-capped JSON pool (`<= 25 KB` gzipped) combining `@faker-js/faker` Latin-script name sampling (for Latin-script locales) with static bilingual (`en`/`th`) tables for countries, real cities, occupations, and Romanized names for non-Latin countries — requiring zero LLM translation calls for `en`/`th` builds.
*   **Deterministic Index-Based `GameState.persona` & Live Locale Switching:** Roll persona indices (`countryIndex`, `nameIndex`, `cityIndex`, `jobIndex`) once per playthrough using an isolated deterministic sub-seed derived from `GameState.seed` (distinct from Milestone 2's avatar seed) so core storylet `rngState` is unchanged. Persist only integer indices in `GameState.persona` (validated by `isValidGameState()` in `state-store.ts`) so reloading preserves the identity and switching `EN` ↔ `TH` immediately re-localizes `country`, `city`, and `job` while keeping `name` in English/Latin script.
*   **Mobile HUD, `4:5` Share Card & Optional Storylet-Body Prose Interpolation:**
    *   Render a single-line `.persona-chip` (`displayName · city, country`) in the mobile HUD and an opt-in identity header row (`displayName`, `city, country`, and `job` badge pill) on the `4:5` (`1080x1350`) share card without overlapping the Milestone 2 horizon avatar (`x >= 830`).
    *   Support `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in storylet **body** prose (`*.body`) when `identity.enableProseTokens` is `true`, disallowing persona tokens in choice button labels (`*.label`), titles (`*.title`), and ending epilogues.
*   **Automated Stage 2 Inner-Gate & i18n QA Validation:** Validate allowed `{{persona.*}}` tokens and slot restrictions in both Stage 2's inner gate (before caching English storylets) and `packages/harness/src/i18n-qa.ts` (`validateAllLocales()` and `validateLocalePair()`), ensuring `EN`/`TH` token parity and non-empty resolved strings.
*   **Zero Stage 1 Cache Invalidation:** Exclude `identity` from `computeStage1Hash()` (matching `sceneArt` and `avatar`) so Stage 1 (`WorldBible` and outline) caches are never invalidated; hash `enableProseTokens` only in `computeStage2Hash()` and `computeStage5Hash()` when `true`.

## Non-Goals

*   **Bundling `@faker-js/faker` in `packages/engine` or `apps/web`:** All Faker execution occurs at Forge build time.
*   **Custom Historical / Fictional Identity Pool Authoring UI in v1:** Milestone 3 compiles modern real-world pools; custom non-Faker pool editors (e.g., historical birth-role tables) are deferred.
*   **Storylet Predicate Branching on Persona Fields (`has_country`, `has_job`):** Quality-Based Narrative (QBN) predicates remain scoped to `stat | axis | phase | flag | item | tick` in v1; identity fields drive HUD/card presentation and prose interpolation rather than graph branching.
*   **Interpolating `{{persona.job}}` or Ending Epilogues in v1:** `job` is displayed on the `4:5` share card badge pill rather than interpolated into prose (avoiding English `a`/`an` article agreement and Thai classifier mismatches). Ending epilogues are generated in Stage 1 (`globalEn`) and are excluded from v1 prose interpolation to avoid Stage 1 prompt churn and cache invalidation.
*   **Player-Editable Name/Nationality Screen:** Players receive a deterministic seed-rolled identity per playthrough; manual editing is out of scope for v1.
*   **Gendered Thai Honorific/Pronoun Agreement (`ครับ`/`ค่ะ`):** Stage 2 (storylet generation) and Stage 5 (locale translation) prompts enforce gender-neutral 2nd-person phrasing around `{{persona.*}}` tokens.

## Open Questions

None.

## Critical User Journeys (CUJs)

### CUJ 1: Author Enables Build-Time Identity Pools in Studio

*   **Given:** A world author configures a `WorldRecipe` in Studio with `recipe.identity` enabled, a weighting mode (`"population"` or `"uniform"`), optional ISO-2 country filter (e.g., `["TH", "JP", "US", "GB", "DE"]`), and `enableProseTokens: true`.
*   **When:** The author runs Forge build/export.
*   **Then:**
    *   Forge compiles `dist/assets/identity-pool.json` (`<= 25 KB` gzipped) deterministically offline for `en`/`th` with character-capped Latin names (`<= 24`), bilingual country labels (`<= 22`), real bilingual cities (`<= 20`), and bilingual occupations (`<= 24`).
    *   Stage 2 and Stage 5 prompts allow `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in storylet body prose (`*.body`) only; Stage 2's inner gate and `i18n-qa.ts` reject persona tokens placed in titles, button labels, or unknown `{{persona.*}}` keys.
    *   `apps/web/dist-shell/app.js` stays `<= 20 KB` gzipped.

### CUJ 2: Player Rolls a Deterministic Localized Identity & Switches `EN` ↔ `TH`

*   **Given:** A player starts a new playthrough of an identity-enabled world in English (`?lang=en&seed=42`).
*   **When:** The player views the opening storylet, switches locale to Thai (`TH`), and reloads the browser tab.
*   **Then:**
    *   The mobile HUD `.persona-chip` displays the rolled English/Latin name and localized `city, country` (`displayName · city, country`), updating `city, country` immediately on locale toggle without overflowing at `360x640` or `390x844`.
    *   Storylet body prose containing `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` renders resolved non-empty strings in both locales.
    *   Reloading the tab restores the exact `GameState.persona` indices from `localStorage`.

### CUJ 3: Player Exports a `4:5` Share Card with Identity Header + Reactive Avatar

*   **Given:** A player reaches an ending in a world with both Milestone 2 (`avatar`) and Milestone 3 (`identity`) enabled.
*   **When:** The player taps Share / Save Result Card.
*   **Then:**
    *   `card-renderer.ts` renders the `2:1` ending scene at the top, the Milestone 2 reactive avatar in its right-side horizon slot (`x >= 830`), and an opt-in identity header row (`displayName`, localized `city, country`, and `job` badge pill) constrained to `x < 820` on the `1080x1350` (`4:5`) PNG with WCAG AA contrast and zero collision with the avatar, ending title, or stats footer.

## Technical Plan (Architecture)

> **Terminology Note:** ZeroStory's Forge pipeline runs **Stage 1** (`WorldBible`, structural outline, and `globalEn` including ending epilogues), **Stage 2** (storylet generation and English prose), **Stage 3** (scene art), and **Stage 5** (non-English locale translation via `translator.ts`). Harness checks run at **Tier 1** (structural/schema/inner-gate rules) and **Tier 2** (i18n QA, Monte Carlo reachability, and Playwright browser smoke). Worlds use a **QBN** (Quality-Based Narrative) storylet graph.

### High-Level Data Flow

```text
WorldRecipe (optional identity: { weighting, countries?, enableProseTokens })
   │
   ├── Build Time (packages/forge/src/identity-compiler.ts — ONLY place @faker-js/faker runs)
   │    ├── Static 24-country catalog (ISO-2, population weight, en/th labels, 6 real en/th cities)
   │    │   + static 30-entry en/th job table
   │    ├── Seeded Latin-script name sampling (12/country, <= 24 chars):
   │    │   @faker-js/faker for verified Latin-script locales + curated Romanized tables for non-Latin locales
   │    ├── Enforce <= 25 KB gzipped cap → write dist/assets/identity-pool.json
   │    └── Record manifest.identityPoolPath = "assets/identity-pool.json"
   │
   └── Runtime (packages/engine + apps/web — ZERO Faker code)
        ├── ChunkLoader.init(): fetch identity-pool.json in parallel (isolated non-fatal fallback)
        ├── engine/identity-resolver.ts:
        │     ├── rollPersonaIndices(seed, pool) via isolated SeededRNG + pickWeighted()
        │     └── resolvePersonaView(indices, pool, locale) → { displayName, country, city, job, subtitle, badge }
        ├── state-store.ts: persists 4 integer indices in GameState.persona (live EN ↔ TH switching)
        ├── chunk-loader.ts → interpolate.ts: resolves {{persona.name|city|country}} in storylet body
        └── apps/web: renders HUD .persona-chip + opt-in 4:5 share card identity header row (x < 820)
```

### 1. Schema Contracts (`packages/schema`)

*   **`packages/schema/src/identity.ts` (New):**
    *   `IdentityWeightingSchema`: `"population" | "uniform"`.
    *   `IdentityCountryCodeSchema`: `z.enum([...])` matching the 24 static ISO-2 country codes supported by `identity-compiler.ts`.
    *   `IdentityConfigSchema` (for `WorldRecipe`): `{ weighting: IdentityWeighting (default "population"), countries?: IdentityCountryCode[] (min 1), enableProseTokens: boolean (default false) }`. Presence of `recipe.identity` enables the feature; omitting `recipe.identity` disables it (matching `sceneArt?` and `avatar?`).
    *   `IdentityPoolCountrySchema`: `{ code: IdentityCountryCode, weight: positive number, labels: Record<string, string> (values <= 22 chars, requires "en"), names: string[] (min 1, values <= 24 chars), cities: Record<string, string[]> (requires "en", values <= 20 chars, equal array length across all locales) }`.
    *   `IdentityPoolSchema`: `{ schemaVersion: 1, countries: IdentityPoolCountry[] (min 1), jobs: Record<string, string[]> (requires "en", values <= 24 chars, equal array length across all locales) }`.
    *   `PersonaIndicesSchema`: `{ countryIndex, nameIndex, cityIndex, jobIndex }` (4 non-negative integers).
    *   `ResolvedPersonaView` (plain TypeScript interface, no runtime Zod schema): `{ displayName: string; country: string; city: string; job: string; subtitle: string; badge: string }`.
*   **Wiring (`packages/schema/src/world.ts`, `packages/schema/src/state.ts`):**
    *   `WorldRecipeSchema`: add optional `identity?: IdentityConfigSchema`.
    *   `WorldManifestSchema`: add optional `identityPoolPath?: string`.
    *   `GameStateSchema`: add optional `persona?: PersonaIndicesSchema` (staying on `SCHEMA_VERSION = 2` because all new fields are optional and backward-compatible with existing v2 saves).

### 2. Build-Time Identity Pool Compiler (`packages/forge`)

*   **Dependency Boundary (`packages/forge/package.json`):** Install `@faker-js/faker` (`"^9.x"`) in `packages/forge` only (never `packages/engine` or `apps/web`).
*   **`packages/forge/src/identity-compiler.ts` (New):**
    *   Maintains a static 24-country catalog (`TH`, `JP`, `KR`, `CN`, `IN`, `ID`, `VN`, `PH`, `US`, `GB`, `CA`, `AU`, `DE`, `FR`, `IT`, `ES`, `BR`, `MX`, `NG`, `EG`, `TR`, `PL`, `NL`, `SE`) with UN population weights, ISO-3166/CLDR `en` and `th` country labels (`<= 22` chars), and 6 real iconic cities per country in both `en` and `th` (`<= 20` chars each), plus a static 30-entry bilingual `en`/`th` occupation table (`<= 24` chars each).
    *   When `weighting === "uniform"`, writes `weight: 1` for every selected country; when `"population"`, writes the catalog's population weight. When `countries` is omitted, includes all 24 countries.
    *   Generates 12 unique English/Latin `names` (`<= 24` chars, matching `/^[\p{Script=Latin}\s'-]+$/u`) per selected country deterministically seeded from `recipe.slug`:
        *   For Latin-script Faker locales (`US`, `GB`, `CA`, `AU`, `DE`, `FR`, `IT`, `ES`, `BR`, `MX`, `PL`, `NL`, `SE`, `ID`, `VN`, `NG`), samples via `@faker-js/faker`'s matching locale instance (`fakerEN_US`, `fakerDE`, `fakerFR`, etc.) with a hard `maxAttempts = 64` ceiling per slot and deterministic fallback to a static Latin name list if exhausted.
        *   For non-Latin-script countries (`TH`, `JP`, `KR`, `CN`, `IN`, `PH`, `EG`, `TR`) where Faker emits native non-Latin scripts or lacks a locale, draws deterministically from a static Romanized first/last name table (producing culturally grounded Latin names such as *"Kenji Sato"* and *"Niran Chai"*).
    *   Because `en`/`th` countries, cities, and jobs are pre-compiled statically, `en`/`th` builds execute offline in `<5 ms` with zero LLM calls and no new `CheckpointStore` stage. If a future recipe adds a locale outside `en`/`th`, `compileIdentityPool()` requires an `llm` provider and translates only the missing locale's deduplicated country/city/job strings via `translator.ts` (enforcing character caps by truncation fallback).
    *   Validates output with `IdentityPoolSchema` and asserts `gzipSync(json).byteLength <= 25 * 1024` (`25600` bytes), throwing an error with actual vs. ceiling byte counts if exceeded.
*   **Stage 2/5 Prompts & Cache Hashing (`packages/forge/src/prompts.ts`, `packages/forge/src/checkpoint-store.ts`, `packages/forge/src/translator.ts`):**
    *   Exclude `identity` completely from `computeStage1Hash()` (matching `sceneArt` and `avatar`).
    *   Compute `const proseTokensEnabled = Boolean(recipe.identity?.enableProseTokens)` and pass it into `computeStage2Hash()` (at all call sites in `pipeline.ts`, including `inspectForgeProgress()`) and `computeStage5Hash()`, hashing it only when `true` so worlds without prose tokens retain identical cache hashes.
    *   When `proseTokensEnabled` is `true`, append rules to `buildStage2Prefix()` and `buildStage5Messages()` allowing `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in **storylet body (`*.body`) prose only** (forbidding them in `*.title`, `*.label`, and other keys, and requiring gender-neutral 2nd-person phrasing).
    *   Thread `enableProseTokens?: boolean` through `TranslateChunkOptions` in `packages/forge/src/translator.ts` so `buildStage5Messages()` and `validateLocalePair()` receive it.
*   **Static Export (`packages/forge/src/exporter.ts`):**
    *   When `identityPool` is present: write `dist/assets/identity-pool.json`, enforce `gzipSync(json).byteLength <= 25600`, set `manifest.identityPoolPath = "assets/identity-pool.json"`, and include the pool JSON in `worldHash` SHA-256 input so pool updates invalidate stale `localStorage` saves.

### 3. Deterministic Runtime Roll, Persistence & Interpolation (`packages/engine`)

*   **`packages/engine/src/identity-resolver.ts` (New, zero Faker imports):**
    *   `rollPersonaIndices(gameSeed: number, pool: IdentityPool): PersonaIndices`: creates an isolated `SeededRNG` derived from `gameSeed`, picks `countryIndex` via `rng.pickWeighted()`, then picks `nameIndex`, `cityIndex`, and `jobIndex` via `rng.nextInt()` in that exact order (zero impact on core `state.rngState`).
    *   `resolvePersonaView(indices, pool, locale): ResolvedPersonaView`: clamps each index to `[0, len - 1]`, resolves `locale` → `"en"` → first available locale key, and returns `{ displayName, country, city, job, subtitle: "${city}, ${country}", badge: job }`.
*   **`packages/engine/src/state-store.ts`:**
    *   Update `createInitialState()` to accept optional `persona?: PersonaIndices`.
    *   Export and update hand-rolled `isValidGameState()` (preserving zero-Zod browser bundle) to validate optional `persona` as 4 non-negative finite integers.
*   **`packages/engine/src/chunk-loader.ts`:**
    *   In `ChunkLoader.init()`, when `manifest.identityPoolPath` is defined, fetch `identity-pool.json` in parallel with `chunks/global.json`, isolated in its own `try/catch` (non-fatal degradation matching Milestone 2 avatars: on network/parse error, log `console.error("[zerostory]", ...)` and set `identityPool = null`). Validate parsed JSON with a hand-rolled `assertIdentityPool()` guard.
    *   Support optional `identityPool?: IdentityPool` in `ChunkLoader.fromBundle()` / `WorldBundleData` for headless tests, and expose `getIdentityPool(): IdentityPool | null`.
    *   Update `tryTranslate(key, state?, persona?)` and `translate(key, state?, persona?)` to forward `persona` to `interpolateText()`.
*   **`packages/engine/src/interpolate.ts`:**
    *   Add optional 4th parameter `persona?: ResolvedPersonaView` to `interpolateText(template, state, onWarn = defaultWarn, persona?)` (preserving `onWarn` as the 3rd parameter for backward compatibility). Resolve `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}`; when `persona` is `undefined`, substitute `""` (empty string) and emit `onWarn`.
*   **`packages/engine/src/session.ts`:**
    *   On `init(savedState)`: shallow-clone `savedState.persona` if valid; if `loader.getIdentityPool()` is non-null and `state.persona` is absent, roll via `rollPersonaIndices(state.seed, pool)` and persist via `saveState()`.
    *   On `reset(seed?)`: always roll fresh `PersonaIndices` from the new run's `seed` when `loader.getIdentityPool()` is non-null.
    *   In `getView()` and `getResultCardPayload()`: resolve `ResolvedPersonaView` against `this.locale` (re-localizing on `switchLocale(lang)`), pass `persona` to `this.loader.translate()` for storylet `body` only, and populate `SessionView.persona` and `ResultCardPayload.persona` using the same `ResolvedPersonaView` interface.

### 4. Mobile HUD, `4:5` Share Card, Harness & Studio (`apps/web`, `packages/harness`, `apps/studio`)

*   **`apps/web/src/main.ts` & `apps/web/src/styles.css`:**
    *   When `view.persona` is present on the play screen, render a single-line `.persona-chip` (`${persona.displayName} · ${persona.subtitle}`) above `.stats-row` inside `.play-panel` (`font-size: 12px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`). Omit `.persona-chip` when `view.persona` is `undefined` (zero DOM nodes) and on the ending view.
    *   In `apps/web/src/card-renderer.ts`, when `payload.persona` is present, render an opt-in identity header row at `y = SCENE_BAND_HEIGHT + 86` (`626`, below `badgeY + 40 = 614`), constrained to `x: padX (72) .. 820` (`maxWidth = 748`) when `avatarSource` is present (or `contentWidth = 936` otherwise), rendering `displayName` (`700 28px`) + `· ${subtitle}` (`500 24px`, `mutedColor`) + `badge` job pill (`600 20px`, height `30px`, horizontal padding `12px`, WCAG AA foreground via `selectReadableTextColor()`), shifting Ending Title `cursorY` from `SCENE_BAND_HEIGHT + 136` (`676`) to `SCENE_BAND_HEIGHT + 184` (`724`). Existing `truncateMilestonesToHeight(..., milestonesCeiling)` prevents footer collision.
*   **Harness QA (`packages/harness/src/i18n-qa.ts`, `packages/harness/src/playwright-smoke.ts`):**
    *   Export `validatePersonaProseTokens(chunk, allowPersonaProseTokens, locale, chunkId?)` in `i18n-qa.ts`:
        *   Allowed tokens: `persona.name`, `persona.city`, `persona.country`.
        *   Allowed key slot: `key.endsWith(".body")` only (when `allowPersonaProseTokens === true`).
        *   Emit `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` (tier 1) if any `{{persona.*}}` appears in a non-`.body` key or when `allowPersonaProseTokens === false`, and `I18N_PERSONA_TOKEN_UNKNOWN` (tier 1) if an unsupported `{{persona.*}}` key (e.g., `{{persona.job}}`) appears.
    *   Invoke `validatePersonaProseTokens()` in Stage 2's inner gate (`packages/forge/src/pipeline.ts`) before caching storylets, and inside `validateAllLocales()` (covering `en`-only worlds). Existing `validateLocalePair()` enforces `EN`/`TH` token parity automatically.
    *   In `playwright-smoke.ts`, when `manifest.identityPoolPath` is present, assert `.persona-chip` renders non-empty text in both `en` and `th` without triggering `SMOKE_TEXT_OVERFLOW` at `360x640` and `390x844` (emitting `SMOKE_PERSONA_MISSING` if absent/empty), verify `.persona-chip` text is preserved across page reload, and verify `1080x1350` PNG card export succeeds.
*   **Studio UI (`apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` & `packages/forge/src/chat-assistant.ts`):**
    *   Add an opt-in **Identity Pool** section to the Recipe editor (checkbox toggling presence of `recipe.identity`, `weighting` select, `enableProseTokens` checkbox, and optional ISO-2 country filter normalizing empty input to `undefined`, synchronized bidirectionally with Raw JSON mode). Expose `identity` in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`.

## Alternatives Considered

### Alternative A: Bundle `@faker-js/faker` at Browser Runtime in `apps/web`

*   **Pros:** Unlimited dynamic name and city generation without a build-time pool compiler.
*   **Cons:** `@faker-js/faker` is multi-megabyte across locales, violating `apps/web`'s `<= 20 KB` gzipped `app.js` budget and increasing mobile webview startup latency.
*   **Reason for Rejection:** Violates the `<= 20 KB` gzipped browser shell budget; compiling a `<= 25 KB` gzipped JSON pool at Forge build time provides per-playthrough variety with zero runtime Faker bundle overhead.

### Alternative B: Inline `identityPool` Inside `dist/chunks/global.json`

*   **Pros:** Eliminates one parallel HTTP request on initial page load.
*   **Cons:** Mixes localized string tables into the structural QBN `global.json` chunk, increases JSON parsing overhead during browser boot and headless Monte Carlo simulation, and obscures the pool's standalone byte budget.
*   **Reason for Rejection:** Keeping `dist/assets/identity-pool.json` separate (fetched in parallel with `global.json` only when enabled) keeps `global.json` limited to structural QBN data and makes the `25 KB` gzipped budget independently enforceable.

### Alternative C: Store Resolved Localized Strings Instead of Pool Indices in `GameState.persona`

*   **Pros:** Removes pool lookup on render.
*   **Cons:** Switching `EN` ↔ `TH` mid-playthrough leaves untranslated English country, city, and job labels frozen in the HUD, prose, and `4:5` share card.
*   **Reason for Rejection:** Persisting integer indices (`countryIndex`, `nameIndex`, `cityIndex`, `jobIndex`) enables immediate re-localization on locale switch while keeping `displayName` in English/Latin script.

### Alternative D: Restrict Identity Fields to HUD & Result Card (No Prose Interpolation)

*   **Pros:** Avoids modifying `interpolate.ts`, Stage 2/5 prompts, and `i18n-qa.ts`.
*   **Cons:** Storylet prose cannot reference the rolled persona's name, city, or country.
*   **Reason for Rejection:** Making `enableProseTokens` opt-in and scoped to storylet body prose (`*.body`) supports prose personalization when desired without risking button/title overflow or Stage 1 cache invalidation.

### Alternative E: Build Custom Historical / Fictional Identity Pool Authoring in v1

*   **Pros:** Supports non-modern worlds (e.g., historical Ayutthaya or fantasy realms) out of the box.
*   **Cons:** Requires custom weighted-table authoring UI, schema validation, and translation workflows before validating the core runtime persona pipeline.
*   **Reason for Rejection:** Deferred to keep v1 scope bounded; `IdentityPoolSchema` is decoupled from Faker-specific metadata so custom authored pools can target the same runtime contract later.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   All names, cities, and occupations are synthetic build-time data; zero real user PII is collected or transmitted.
    *   `isValidGameState()` in `packages/engine/src/state-store.ts` validates `persona` indices from `localStorage` as 4 non-negative finite integers, and `resolvePersonaView()` clamps out-of-bounds indices to valid array bounds.
*   **Performance & Bundle Budget:**
    *   `@faker-js/faker` is installed in `packages/forge` only (`0 KB` added to `packages/engine` or `apps/web`).
    *   `apps/web/dist-shell/app.js` stays `<= 20 KB` gzipped; worlds omitting `recipe.identity` fetch zero pool files.
    *   Compiled `dist/assets/identity-pool.json` is gated at `<= 25 KB` (`25600` bytes) gzipped in `identity-compiler.ts` and `exporter.ts` (typical 24-country bilingual pool is ~6–10 KB gzipped).
    *   `ChunkLoader.init()` fetches `identity-pool.json` in parallel with `chunks/global.json` without serializing startup latency.
*   **Determinism & Rollback:**
    *   Persona rolls use an isolated deterministic sub-seed derived from `GameState.seed` so core storylet `rngState` and Monte Carlo replay traces remain byte-identical whether `identity` is enabled or omitted.
    *   `identityPool` JSON is included in `worldHash` so changing pool configuration invalidates stale `localStorage` saves.

--------------------------------------------------------------------------------

## Risks & Mitigations

| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **`identity-pool.json` fetch fails (offline / `file://` / transient network error)** | Core playthrough fails to boot if coupled via fail-fast `Promise.all`. | Isolate the fetch in `ChunkLoader.init()` with `try/catch`, emit `console.error("[zerostory]", ...)` (preserving Playwright `SMOKE_RUNTIME_ERRORS` detection), degrade `getIdentityPool()` to `null`, omit `.persona-chip` / card header, and substitute `""` in `interpolateText()`. |
| **Faker resampling exhaustion under `<= 24` char or Latin-script caps** | Build hangs in an infinite loop on a narrow Faker locale. | Bound every slot to `maxAttempts = 64` with deterministic fallback to a static Latin name list; use curated Romanized tables for all non-Latin countries (`TH`, `JP`, `KR`, `CN`, `IN`, `PH`, `EG`, `TR`). |
| **Stage 2 LLM emits `{{persona.*}}` in button labels, titles, or unknown tokens (`{{persona.job}}`)** | Cached English storylet breaks Stage 5 or triggers `SMOKE_TEXT_OVERFLOW`. | Run `validatePersonaProseTokens()` in Stage 2's inner gate before caching storylets, and again in `validateAllLocales()` (covering `en`-only worlds). |
| **Card identity header collides with Milestone 2 avatar (`x >= 830`) or stats footer** | Overlapping text/avatar or clipped milestones on `1080x1350` PNG export. | Constrain the identity row to `x < 820` (`maxWidth = 748`) when avatar is present, shift `cursorY` down by `48px` (`676 → 724`), and rely on `truncateMilestonesToHeight(..., milestonesCeiling)`. |
| **Pool size exceeds `25 KB` gzipped budget when adding future locales** | Bloated mobile startup payload. | Hardcode fixed pool dimensions (12 names, 6 cities per country, 30 jobs) and fail build in both `identity-compiler.ts` and `exporter.ts` with actual vs. `25600`-byte diagnostics if exceeded. |

--------------------------------------------------------------------------------

## Future Improvements

*   **Custom / Historical Weighted Identity Pools:** Allow world authors to supply custom JSON tables (e.g., historical social classes, sci-fi factions, fantasy lineages) conforming to `IdentityPoolSchema` without modifying `packages/engine` or `apps/web`.
*   **Playthrough Transcript Integration (`packages/harness/src/transcript.ts`):** Once `renderLocaleTranscript()` (specified in [narrative-consistency-and-i18n-qa.md](./narrative-consistency-and-i18n-qa.md)) is implemented, update it to roll/resolve `persona` from `trace.seed` when `identityPool` is present so exported Markdown transcripts interpolate `{{persona.*}}` tokens.
*   **Optional Predicate Branching on Persona:** Extend `PredicateSchema` (`has_country`, `has_job`) if future life-sim worlds require storylets or endings to branch on birthplace or occupation.
*   **Localized Native-Script Transliteration Option:** Optional recipe flag to transliterate `{{persona.name}}` into Thai script for Thai-locale worlds where Thai-script names are preferred.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Phase 1: Schema Contracts & Runtime Engine (`packages/schema`, `packages/engine`)

#### 1. `packages/schema/src/identity.ts` (Create)

*   **Type / Scope:** TypeScript / Zod v4 Schema Module
*   **Proposed Changes:** Define and export:
    *   `IDENTITY_COUNTRY_CODES = ["TH", "JP", "KR", "CN", "IN", "ID", "VN", "PH", "US", "GB", "CA", "AU", "DE", "FR", "IT", "ES", "BR", "MX", "NG", "EG", "TR", "PL", "NL", "SE"] as const`
    *   `IdentityCountryCodeSchema = z.enum(IDENTITY_COUNTRY_CODES)`
    *   `IdentityWeightingSchema = z.enum(["population", "uniform"])`
    *   `IdentityConfigSchema = z.object({ weighting: IdentityWeightingSchema.default("population"), countries: z.array(IdentityCountryCodeSchema).min(1).optional(), enableProseTokens: z.boolean().default(false) })`
    *   `IdentityPoolCountrySchema = z.object({ code: IdentityCountryCodeSchema, weight: z.number().positive(), labels: z.record(z.string().min(2), z.string().min(1).max(22)), names: z.array(z.string().min(1).max(24)).min(1), cities: z.record(z.string().min(2), z.array(z.string().min(1).max(20)).min(1)) }).superRefine(...)` enforcing `"en"` key presence in `labels` and `cities`, and equal `cities[lang].length` across all locale keys.
    *   `IdentityPoolSchema = z.object({ schemaVersion: z.literal(1), countries: z.array(IdentityPoolCountrySchema).min(1), jobs: z.record(z.string().min(2), z.array(z.string().min(1).max(24)).min(1)) }).superRefine(...)` enforcing `"en"` key presence in `jobs` and equal `jobs[lang].length` across all locale keys.
    *   `PersonaIndicesSchema = z.object({ countryIndex: z.number().int().nonnegative(), nameIndex: z.number().int().nonnegative(), cityIndex: z.number().int().nonnegative(), jobIndex: z.number().int().nonnegative() })`
    *   Plain TypeScript interface `ResolvedPersonaView` (`{ displayName: string; country: string; city: string; job: string; subtitle: string; badge: string }`) and inferred schema types (`IdentityCountryCode`, `IdentityWeighting`, `IdentityConfig`, `IdentityPoolCountry`, `IdentityPool`, `PersonaIndices`).

#### 2. `packages/schema/src/world.ts` (Modify)

*   **Type / Scope:** TypeScript / Zod v4 Schema Module
*   **Proposed Changes:** Add optional `identity: IdentityConfigSchema.optional()` to `WorldRecipeSchema` and optional `identityPoolPath: z.string().min(1).optional()` to `WorldManifestSchema` (staying on `SCHEMA_VERSION = 2` since all new fields are optional).

#### 3. `packages/schema/src/state.ts` (Modify)

*   **Type / Scope:** TypeScript / Zod v4 Schema Module
*   **Proposed Changes:** Add optional `persona: PersonaIndicesSchema.optional()` to `GameStateSchema`.

#### 4. `packages/schema/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Barrel Export
*   **Proposed Changes:** Re-export all schemas, constants, and types from `./identity.ts`.

#### 5. `packages/schema/tests/schema.test.ts` (Modify)

*   **Type / Scope:** Unit Test
*   **Proposed Changes:** Add tests for `IdentityConfigSchema` (validating ISO-2 enum and `.min(1)`), `IdentityPoolSchema` (rejecting oversized strings, missing `"en"`, or mismatched locale array lengths), and `GameStateSchema` with and without `persona`.

#### 6. `packages/engine/src/identity-resolver.ts` (Create)

*   **Type / Scope:** Pure TypeScript Engine Module (zero Faker/DOM dependencies)
*   **Proposed Changes:**
    *   Implement `rollPersonaIndices(gameSeed: number, pool: IdentityPool): PersonaIndices`: instantiate `new SeededRNG((gameSeed ^ 0x5f3759df) >>> 0)`, select `countryIndex` using `rng.pickWeighted(pool.countries.map((c, index) => ({ item: index, weight: c.weight }))) ?? 0`, then select `nameIndex = rng.nextInt(country.names.length)`, `cityIndex = rng.nextInt(enCities.length)`, and `jobIndex = rng.nextInt(enJobs.length)` in that exact order.
    *   Implement `resolvePersonaView(indices: PersonaIndices, pool: IdentityPool, locale: string): ResolvedPersonaView`: clamp each index via `Math.min(Math.max(0, Math.trunc(i)), arr.length - 1)`, resolve locale maps via `map[locale] ?? map.en ?? Object.values(map)[0]`, and return `{ displayName, country, city, job, subtitle: "${city}, ${country}", badge: job }`.

#### 7. `packages/engine/src/state-store.ts` (Modify)

*   **Type / Scope:** TypeScript Engine State Store & Hand-Rolled Validator
*   **Proposed Changes:** Extend `createInitialState()` to accept optional `persona?: PersonaIndices`. Export `isValidGameState()` and extend it to validate optional `persona` as an object whose 4 fields (`countryIndex`, `nameIndex`, `cityIndex`, `jobIndex`) are finite non-negative integers (`Number.isInteger(v) && v >= 0`).

#### 8. `packages/engine/src/chunk-loader.ts` (Modify)

*   **Type / Scope:** TypeScript Engine Runtime Loader
*   **Proposed Changes:**
    *   Add hand-rolled `assertIdentityPool(raw: unknown): IdentityPool` guard (zero-Zod browser bundle, matching `assertWorldManifest` / `assertGlobalChunk`).
    *   In `ChunkLoader.init()`, when `manifest.identityPoolPath` is defined, fetch `${baseUrl}/${manifest.identityPoolPath}` in parallel with `chunks/global.json` inside an isolated `try/catch`; on failure, log `console.error("[zerostory]", { assetKind: "identity-pool", path: manifest.identityPoolPath, err })` and set `this.identityPool = null`.
    *   Accept optional `identityPool?: IdentityPool` in `ChunkLoader.fromBundle()` and expose `getIdentityPool(): IdentityPool | null`.
    *   Update `tryTranslate(key: string, state?: GameState, persona?: ResolvedPersonaView)` and `translate(key: string, state?: GameState, persona?: ResolvedPersonaView)` to forward `persona` to `interpolateText(raw, state, undefined, persona)`.

#### 9. `packages/engine/src/interpolate.ts` (Modify)

*   **Type / Scope:** TypeScript Engine Template Interpolator
*   **Proposed Changes:** Extend `interpolateText(template: string, state: GameState, onWarn = defaultWarn, persona?: ResolvedPersonaView): string` (4th optional parameter, preserving `onWarn` as the 3rd parameter). Resolve `persona.name` (`persona.displayName`), `persona.city`, and `persona.country`; if `persona` is `undefined`, call `onWarn(...)` and return `""`. Leave `persona.job` unsupported (triggers `onWarn` as an unknown token).

#### 10. `packages/engine/src/session.ts` (Modify)

*   **Type / Scope:** TypeScript Engine Session Module
*   **Proposed Changes:**
    *   Add optional `persona?: ResolvedPersonaView` to both `SessionView` and `ResultCardPayload`.
    *   In `init(savedState)`: shallow-clone `savedState.persona` (`...(savedState.persona ? { persona: { ...savedState.persona } } : {})`). If `loader.getIdentityPool()` is non-null and `this.state.persona` is absent, roll via `rollPersonaIndices(this.state.seed, pool)` and persist immediately via `saveState()`.
    *   In `reset(seed?)`: always roll fresh `PersonaIndices` from the new run's `seed` when `loader.getIdentityPool()` is non-null.
    *   In `getView()` and `getResultCardPayload()`: resolve `persona = pool && state.persona ? resolvePersonaView(state.persona, pool, this.locale) : undefined` (re-localizing on `switchLocale(lang)`), pass `persona` to `this.loader.translate(storylet.bodyKey, this.state, persona)` for storylet body prose only, and attach `persona` to `SessionView` and `ResultCardPayload`.

#### 11. `packages/engine/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Barrel Export
*   **Proposed Changes:** Re-export `rollPersonaIndices` and `resolvePersonaView` from `./identity-resolver.ts`, and `isValidGameState` from `./state-store.ts`.

#### 12. `packages/engine/tests/engine.test.ts` (Modify)

*   **Type / Scope:** Unit Test
*   **Proposed Changes:** Test isolated sub-seed determinism (confirming `state.rngState` is byte-identical), `isValidGameState()` acceptance/rejection of `persona`, `reset()` re-rolling a new persona, live `EN` ↔ `TH` re-localization of `country`/`city`/`job` with English/Latin `displayName`, `interpolateText(template, state, onWarn, persona)` (including `persona === undefined` fallback and backward-compatible 3-arg `onWarn`), and non-fatal `ChunkLoader` fallback on missing `identity-pool.json`.

*   **Phase 1 Checkpoint:** `bun run typecheck && bun test packages/schema packages/engine`

---

### Phase 2: Build-Time Compiler, Prompts, Cache & Exporter (`packages/forge`)

#### 13. `packages/forge/package.json` & `bun.lock` (Modify)

*   **Type / Scope:** Package Configuration & Lockfile
*   **Proposed Changes:** Add `"@faker-js/faker": "^9.0.0"` to `packages/forge` dependencies only (not `packages/engine` or `apps/web`) and update `bun.lock`.

#### 14. `packages/forge/src/identity-compiler.ts` (Create)

*   **Type / Scope:** TypeScript Build-Time Identity Pool Compiler
*   **Proposed Changes:**
    *   Define static 24-country catalog (`IDENTITY_COUNTRY_CODES`) with UN population weights, ISO-3166/CLDR `en`/`th` country labels (`<= 22` chars), and 6 real iconic cities per country in `en`/`th` (`<= 20` chars), plus static 30-entry `en`/`th` job table (`<= 24` chars).
    *   Hash `recipe.slug` (FNV-1a 32-bit unsigned integer) to deterministically seed Faker and the fallback PRNG.
    *   Sample 12 unique English/Latin `names` (`<= 24` chars, matching `/^[\p{Script=Latin}\s'-]+$/u`) per selected country: use matching `@faker-js/faker` Latin-script locales for Latin-script countries (`maxAttempts = 64` per slot, falling back to a static Latin name pool if exhausted) and static Romanized first/last name tables for non-Latin countries (`TH`, `JP`, `KR`, `CN`, `IN`, `PH`, `EG`, `TR`).
    *   Apply `weighting`: `"population"` uses catalog weights; `"uniform"` sets `weight = 1` for every selected country. When `recipe.identity.countries` is omitted, include all 24 countries.
    *   For `en`/`th` locales, perform zero LLM calls. If `recipe.locales` contains a locale outside `en`/`th`, require an `llm` provider and translate only the missing locale's deduplicated country/city/job strings via `translator.ts` (truncating to cap if needed).
    *   Validate output with `IdentityPoolSchema` and assert `gzipSync(JSON.stringify(pool)).byteLength <= 25600`, throwing with actual vs. `25600` byte counts if exceeded.

#### 15. `packages/forge/src/checkpoint-store.ts` (Modify)

*   **Type / Scope:** TypeScript Forge Checkpoint Hashing
*   **Proposed Changes:**
    *   Exclude `identity: _identity` in `computeStage1Hash()` (matching `sceneArt` and `avatar`).
    *   Add optional `enableProseTokens?: boolean` parameter to `computeStage2Hash()` and `computeStage5Hash()`, including `enableProseTokens: true` in the hashed payload only when `true` (preserving identical hashes when omitted or `false`).

#### 16. `packages/forge/src/prompts.ts` (Modify)

*   **Type / Scope:** TypeScript Forge LLM Prompts
*   **Proposed Changes:** When `Boolean(recipe.identity?.enableProseTokens)` is `true`, append rules to `buildStage2Prefix()` and `buildStage5Messages()` allowing `{{persona.name}}`, `{{persona.city}}`, and `{{persona.country}}` in storylet body (`*.body`) prose only (forbidding them in `*.title`, `*.label`, and ending epilogues, and requiring neutral 2nd-person phrasing).

#### 17. `packages/forge/src/translator.ts` (Modify)

*   **Type / Scope:** TypeScript Stage 5 Locale Translator
*   **Proposed Changes:** Add optional `enableProseTokens?: boolean` to `TranslateChunkOptions` and thread it into `buildStage5Messages()` (line 40) and `validateLocalePair()` (line 63).

#### 18. `packages/forge/src/pipeline.ts` (Modify)

*   **Type / Scope:** TypeScript Forge Pipeline Orchestrator
*   **Proposed Changes:**
    *   Pass `proseTokensEnabled = Boolean(recipe.identity?.enableProseTokens)` to all `computeStage2Hash()` call sites (including `inspectForgeProgress()` at line 208), `computeStage5Hash()`, and `translateLocaleChunk()` (line 834).
    *   Call `validatePersonaProseTokens(chunkEn, proseTokensEnabled, "en", chunkId)` in Stage 2's inner gate so storylets with disallowed or unknown `{{persona.*}}` tokens retry before caching.
    *   When `recipe.identity` is present, invoke `compileIdentityPool(recipe)` (fast `<5 ms` offline call for `en`/`th`, no new `CheckpointStore` stage) and pass the compiled `IdentityPool` into `exportStaticWorld()`.

#### 19. `packages/forge/src/exporter.ts` (Modify)

*   **Type / Scope:** TypeScript Static Bundle Exporter
*   **Proposed Changes:** When `identityPool` is provided, write `dist/assets/identity-pool.json`, enforce `gzipSync(json).byteLength <= 25600`, set `manifest.identityPoolPath = "assets/identity-pool.json"`, and include `identityPool` JSON in `worldHash` SHA-256 input.

#### 20. `packages/forge/src/chat-assistant.ts` (Modify)

*   **Type / Scope:** TypeScript Studio AI Assistant Prompt & Diff Helper
*   **Proposed Changes:** Expose optional `identity` (`weighting`, `countries`, `enableProseTokens`) in `buildStudioChatSystemPrompt()` and `describeRecipeDiff()`.

#### 21. `packages/forge/src/index.ts` (Modify)

*   **Type / Scope:** TypeScript Barrel Export
*   **Proposed Changes:** Re-export `compileIdentityPool` from `./identity-compiler.ts`.

#### 22. `packages/forge/tests/forge.test.ts` (Modify)

*   **Type / Scope:** Unit & Integration Test
*   **Proposed Changes:** Test `compileIdentityPool()` determinism, Latin-script name guarantee across Latin and non-Latin countries, character caps, `"uniform"` vs. `"population"` weights, `<= 25600`-byte gzipped budget, `computeStage1Hash()` invariance when `identity` changes, `computeStage2Hash()` / `computeStage5Hash()` invalidation only when `enableProseTokens === true`, and `exportStaticWorld()` writing `dist/assets/identity-pool.json` + updating `worldHash`.

*   **Phase 2 Checkpoint:** `bun run typecheck && bun test packages/forge`

---

### Phase 3: Harness QA & Playwright Smoke (`packages/harness`)

#### 23. `packages/harness/src/static-validator.ts` (Modify)

*   **Type / Scope:** TypeScript Harness Static Validator
*   **Proposed Changes:** Add optional `identityPool?: IdentityPool` to `WorldBundleData` so in-memory test bundles carry the compiled pool.

#### 24. `packages/harness/src/i18n-qa.ts` (Modify)

*   **Type / Scope:** Tier 1/2 i18n QA Validator
*   **Proposed Changes:**
    *   Export `validatePersonaProseTokens(chunk: LocaleChunk, allowPersonaProseTokens: boolean, locale: string, chunkId?: string): I18nQaResult`:
        *   Allowed tokens: `persona.name`, `persona.city`, `persona.country`.
        *   Allowed key slot: `key.endsWith(".body")` only when `allowPersonaProseTokens === true`.
        *   Emit `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` (tier 1, added to `failedKeySet`) if `{{persona.*}}` appears in `*.label`, `*.title`, or any non-`.body` key (or anywhere when `allowPersonaProseTokens === false`).
        *   Emit `I18N_PERSONA_TOKEN_UNKNOWN` (tier 1, added to `failedKeySet`) if any unsupported `{{persona.*}}` token (such as `{{persona.job}}`) appears.
    *   Accept optional `allowPersonaProseTokens = false` in `validateLocalePair()` and `validateAllLocales()`, running `validatePersonaProseTokens()` across the default `"en"` locale chunks in `validateAllLocales()` so `en`-only worlds are validated too.

#### 25. `packages/harness/src/playwright-smoke.ts` (Modify)

*   **Type / Scope:** Playwright E2E Smoke Runner
*   **Proposed Changes:** When `manifest.identityPoolPath` is present, assert `.persona-chip` renders non-empty text in both `en` and `th` at `360x640` and `390x844` without triggering `SMOKE_TEXT_OVERFLOW` (emitting `SMOKE_PERSONA_MISSING` if missing/empty), assert `.persona-chip` text matches after page reload, and verify `1080x1350` PNG card export succeeds.

#### 26. `packages/harness/tests/harness.test.ts` (Modify)

*   **Type / Scope:** Integration Test
*   **Proposed Changes:** Test `validatePersonaProseTokens()` and `validateAllLocales()` confirming `{{persona.name}}` passes in `s1.body` when enabled, fails with `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` in `s1.a1.label` and `s1.title` (and in `s1.body` when disabled), and fails with `I18N_PERSONA_TOKEN_UNKNOWN` on `{{persona.job}}`.

*   **Phase 3 Checkpoint:** `bun run typecheck && bun test packages/harness`

---

### Phase 4: Mobile Shell, `4:5` Card Renderer & Studio UI (`apps/web`, `apps/studio`)

#### 27. `apps/web/src/styles.css` (Modify)

*   **Type / Scope:** CSS Mobile Shell Stylesheet
*   **Proposed Changes:** Add single-line `.persona-chip` styling (`font-size: 12px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap`) above `.stats-row` inside `.play-panel`.

#### 28. `apps/web/src/main.ts` (Modify)

*   **Type / Scope:** TypeScript Mobile Shell Entrypoint
*   **Proposed Changes:** Render `.persona-chip` (`${persona.displayName} · ${persona.subtitle}`) inside `.play-panel` only when `view.persona` is defined (zero DOM nodes otherwise), and forward `payload.persona` to `renderResultCardPng()`.

#### 29. `apps/web/src/card-renderer.ts` (Modify)

*   **Type / Scope:** TypeScript Canvas 2D Share Card Exporter
*   **Proposed Changes:** When `payload.persona` is present, render an opt-in identity header row at `y = SCENE_BAND_HEIGHT + 86` (`626`), constrained to `x: padX (72) .. 820` (`maxWidth = 748`) when `avatarSource` is present (or `contentWidth = 936` otherwise): draw `displayName` (`700 28px`), `· ${subtitle}` (`500 24px`, `mutedColor`), and a `badge` job pill (`600 20px`, height `30px`, `12px` horizontal padding, WCAG AA contrast via `selectReadableTextColor()`), truncating via `Intl.Segmenter` `wrapText()` if needed. Shift Ending Title `cursorY` from `SCENE_BAND_HEIGHT + 136` (`676`) to `SCENE_BAND_HEIGHT + 184` (`724`) when `payload.persona` is present.

#### 30. `apps/web/tests/smoke.test.ts` (Modify)

*   **Type / Scope:** Unit / Shell Test
*   **Proposed Changes:** Verify `card-renderer.ts` renders `payload.persona` with and without `avatarSource` in both `en` and `th` without exceeding `x = 820` (when avatar is present) or colliding with `footerY`.

#### 31. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Modify)

*   **Type / Scope:** SvelteKit Studio Recipe Form
*   **Proposed Changes:** Add an opt-in **Identity Pool** section: checkbox toggling presence of `recipe.identity` (unchecked removes `recipe.identity` to `undefined`), `weighting` select (`"population" | "uniform"`), `enableProseTokens` checkbox, and optional ISO-2 country filter (multi-select or comma-separated input normalized to trimmed uppercase `IdentityCountryCode[]`, normalizing empty input to `undefined`), synchronized bidirectionally with Raw JSON mode.

#### 32. `apps/studio/tests/server.test.ts` (Modify)

*   **Type / Scope:** Studio Server Test
*   **Proposed Changes:** Verify Studio recipe creation/update persists and clears optional `recipe.identity` configuration.

*   **Phase 4 Checkpoint:** `bun run typecheck && bun run build:web && bun run build:studio && bun test apps/web apps/studio`

---

### Final Verification Plan

*   **Compilation/Build:**
    *   `bun run typecheck` (all 6 workspaces + Studio UI)
    *   `bun run build:web` (enforces `apps/web/dist-shell/app.js <= 20 KB` gzipped with zero `@faker-js/faker` imports)
    *   `bun run build:studio`
*   **Static Analysis & Linting:**
    *   `bun run lint` (`bunx biome check .` with zero warnings/errors)
*   **Unit Tests:**
    *   `bun test` across all workspaces (`compileIdentityPool` determinism, Latin-script guarantee, char caps, `<= 25600`-byte gzip gate, isolated sub-seed `rollPersonaIndices`, `isValidGameState` validation, live `EN`/`TH` switching, `interpolateText` 4th-arg persona tokens, and `I18N_PERSONA_TOKEN_DISALLOWED_SLOT` / `I18N_PERSONA_TOKEN_UNKNOWN` rejection).
*   **E2E / Browser Smoke:**
    *   Using a copy of `worlds/lighthouse-test/recipe.json` with `"locales": ["en", "th"]` and `"identity": { "weighting": "population", "enableProseTokens": true }`, run `bun run forge --world <recipe-path>`: verify `dist/assets/identity-pool.json <= 25600` bytes gzipped, `.persona-chip` renders non-empty text in `en` and `th` at `360x640` and `390x844` with zero `SMOKE_TEXT_OVERFLOW`, reloading preserves persona indices, and `1080x1350` PNG card export includes the identity header row without overlapping the avatar or stats footer.

--------------------------------------------------------------------------------

*Drafted with EGM*
