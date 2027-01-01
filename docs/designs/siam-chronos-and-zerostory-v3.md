# ZeroStory v3/v5 Multi-Era Life-Sim Platform Upgrade

*   **Author**: ntsd
*   **Status**: Implemented (Track 0 & Track 1 shipped in `v0.2.0` on `SOURCE_SCHEMA_VERSION = 3` / `SCHEMA_VERSION = 5`, including per-asset `sha256` `?v=` cache-busting and the Studio Focus Loop Sandbox Inspector; world-level `theme` / `themeRules[]` / `resultCard.stampRules[]` / OG-image config were subsequently removed in commit `134f79a` so `world.json` stays presentation-agnostic while `apps/web` uses `PREVIEW_THEME`. Deferred: standalone `siam-chronos` content/media in `<siam-chronos-repo>` and optional tightening of `MAX_SHELL_GZIP_BYTES` below `1 MB`.)
*   **Date**: 2026-12-26

--------------------------------------------------------------------------------

## Overview

This document defines the platform upgrades for **ZeroStory v3/v5**—bumping the authored source schema (`SOURCE_SCHEMA_VERSION = 3`) and compiled runtime pack schema (`SCHEMA_VERSION = 5`)—to support multi-era, non-English-default Quality-Based Narrative (QBN) life-simulation web games.

The upgrades are motivated by authoring a production Thai-default (`th` inline prose, `en` overlay) multi-era game (`siam-chronos`, *สามกาลแห่งสยาม* — "Three Eras of Siam") stored in a separate external Git repository and linked into this monorepo via a local symlink (`worlds/siam-chronos-local`). Per scope separation, this document covers only the **ZeroStory platform changes** in `<monorepo-root>`; the `siam-chronos` narrative, world catalog, and Phase 3 media roadmap live in the standalone `<siam-chronos-repo>` repository.

Execution is split into two ordered tracks inside `<monorepo-root>`:

1.  **Track 0 — Non-Breaking Tooling, Determinism & Bugfix Release**: Ships immediately with zero schema version bump, fixing symlinked external world repos, browser prefetch nondeterminism, Thai-default QA/dedup blind spots, unsafe `?seed=` overwrite behavior, and Result Card label clamping.
2.  **Track 1 — ZeroStory v3/v5 Multi-Era Life-Sim Platform Release**: Makes a breaking bump to `SOURCE_SCHEMA_VERSION = 3` and `SCHEMA_VERSION = 5` (migrating in-repo `worlds/lighthouse-test` and `worlds/island-7-days` directly with zero v2/v4 fallback shims) to add multi-era stat/theme/NPC/item primitives, an optional deterministic Focus Auto-Tick layer, era-balanced milestone curation, and a cross-run `localStorage` Compendium & Past-Lives Memorial Log. `@zerostory/engine` stays pure TypeScript with zero runtime dependencies, and `apps/web` never bundles runtime Zod.

--------------------------------------------------------------------------------

## The Problem

ZeroStory v2/v4 validates, simulates, and compiles deterministic QBN worlds with basic life-sim tables (`cast` and `items`), but authoring a multi-era, Thai-default life-simulation game exposes seven concrete platform blockers:

1.  **No multi-era state or presentation primitives**: Stats have static labels, static initial values, and always render as bars or raw numbers (so an `era` tracker renders as `1/3`, a currency stat cannot shift across era names, and a starting trait cannot auto-roll deterministically from `seed`). `EffectSchema` lacks an absolute `stat_set` for jumping directly to an era, `apps/web` hardcodes light-paper CSS tokens that fail WCAG contrast on dark themes, and `cast` NPCs and usable `items` remain globally active across eras.
2.  **No life-sim focus pacing layer**: Web life-sims such as *หนึ่งชีวิต ณ กรุงศรี* ("One Life in Ayutthaya") and *1 in 8 Billion* use standing Focus modes and optional Manual / Slow (`7s`) / Normal (`4s`) / Fast (`2s`) pacing that pauses when interactive decision cards interrupt. ZeroStory assumes every turn is an illustrated storylet and rejects off-storylet Cast/Shop actions whenever `currentStorylet === null`.
3.  **Browser prefetch nondeterminism**: `ChunkLoader.getAllLoadedStorylets()` iterates every chunk cached in memory—including chunks fetched in the background via `prefetchNext`—rather than filtering by `state.loadedChunkIds`, causing browser candidate pools to diverge from CLI `replay` and `monte-carlo` runs.
4.  **No cross-run collection or era-balanced memorial curation**: `GlobalChunk` omits compiled `milestones[]` metadata, `selectTopMilestones` returns only the last 3 earned milestones (dropping early-era achievements), and `apps/web` has no `localStorage` Compendium or Past-Lives Memorial Log to support repeat runs across collectible Archetypes (*ฉายา* — titles) and Rare Milestones (*เรื่องเล่าหายาก* — rare stories).
5.  **Unsafe `?seed=` sharing & incomplete Result Card**: `apps/web` runs session initialization twice and unconditionally overwrites `?seed=` links with existing `localStorage` saves; `ResultCardPayload` omits `seed` and `archetypeId`; the Canvas card renderer lacks horizontal label clamping, hardcodes dark-only card surfaces, prints raw English category strings (`RESCUE`/`DEATH`), and lacks generic stamp hooks for HUD-hidden traits or routes.
6.  **Non-English-default (`defaultLocale: "th"`) QA and dedup blind spots**: `i18n-qa` skips Thai script-ratio and Latin-leak checks on `defaultLocale`, hardcodes a 6-word Latin allowlist that rejects common 3+ letter abbreviations such as `BTS` and `MRT`, and `dedup` strips only English stop-words—inflating cosine similarity across Thai storylets under `--strict`.
7.  **Symlinked external world repos break Git, Compiler, and Studio**: `.gitignore` uses a trailing slash on `worlds/*-local/` (which does not ignore Git symlinks), compiler cleanup fails path-prefix checks when `outDir` does not yet exist under a symlinked `worldDir`, and Studio world discovery skips top-level symlinks altogether.

--------------------------------------------------------------------------------

## Goals

### Track 0: Non-Breaking Tooling, Determinism & Bugfix Release (v2/v4 Compatible)

*   **Symlink-safe external world development**: Ignore top-level `worlds/*-local` symlinks in Git, harden compiler clean-target checks against interior symlinks while accepting a symlinked `worldDir` root, canonicalize CLI world paths once, and allow Studio to discover `*-local` symlinked worlds safely with canonical-path deduplication and write locking.
*   **Deterministic chunk pool filtering**: Filter `ChunkLoader.getAllLoadedStorylets()` strictly by `state.loadedChunkIds` so background `prefetchNext` caching never alters storylet selection.
*   **Thai-default QA & deduplication**: Run Thai script and Latin-leak checks on `defaultLocale`, add configurable per-locale `latinAllowlist`, and strip common Thai function stop-words during TF-IDF deduplication.
*   **Safe `?seed=` sharing & Result Card hygiene**: Eliminate duplicate boot initialization, prompt via an in-app localized modal before overwriting an active mid-run save with a different `?seed=`, preserve `?lang=` when stripping `?seed=`, clamp Result Card stat labels to column width, and display `#<seed>` in the card footer.

### Track 1: ZeroStory v3/v5 Multi-Era Life-Sim Platform Release

*   **Zero-dependency v3/v5 schema & boundary hygiene**: Bump `SOURCE_SCHEMA_VERSION = 3` and `SCHEMA_VERSION = 5`, centralize engine-owned `ENGINE_SCHEMA_VERSION = 5` and pure theme/contrast math inside `@zerostory/engine` (zero runtime `@zerostory/schema` imports in engine or web), enforce zero bundled Zod in `apps/web`, and migrate `worlds/lighthouse-test`, `worlds/island-7-days` (including Thai overlays and lockfiles), `apps/studio/ui`, test fixtures, and skill docs directly.
*   **Multi-era state, presentation & cast/item primitives**: Add storylet-only `stat_set`, deterministic `initialRange` stat rolls, first-match-wins `labelRules[]` + `displayMode` (`bar | value | badge | hidden`), optional 4-color WCAG-verified `theme` + `themeRules[]`, `resultCard.stampRules[]`, `NpcTemplate.availableCondition` (preserving global `npc_exists`), and `ItemDefinition.useCondition`.
*   **Deterministic Focus Auto-Tick layer**: Ship optional `focusLoop` / `focusModes[]` backed by a two-stage pure pipeline (`advanceFocusTick()` → transactional `ensureChunksForState()` → `resolveFocusInterrupt()`), explicit `phase > maxPhase` fallback termination, auto-reconciled `activeFocusId` across era jumps, transient 30-entry in-memory journal feed, 2-zone Story DOM mounting, chained `setTimeout` auto-tick with auto-resume (`2000ms` grace delay), and focus-aware Monte Carlo bots and Markdown transcripts.
*   **Cross-run Compendium, Past-Lives Log & milestone curation**: Ship bare-ID `GlobalChunk.milestones[]`, era-balanced `selectTopMilestones()`, `slug`-keyed `localStorage` Compendium (`20`-run `memorialLog`, `< 4 KB`, live-localized from `seed`, `secret === true` `???` masking, symmetrical `.hint` clues on endings/archetypes/milestones), and localized `uiLabels` for all remaining English chrome.

--------------------------------------------------------------------------------

## Non-Goals

*   **Backward compatibility with ZeroStory v2/v4**: Track 1 ships zero compatibility shims for `sourceSchemaVersion: 2`, `schemaVersion: 4`, positional `palette[0..2]`, or pre-v5 browser autosaves.
*   **Non-deterministic engine timers or randomness**: Zero `setTimeout`/`setInterval` or wall-clock logic inside `@zerostory/engine`.
*   **Game-specific engine coupling**: No Thai- or Siam-specific identifiers (such as `birth_day` or `ayutthaya`) in `@zerostory/schema`, `@zerostory/engine`, `@zerostory/harness`, `apps/studio`, or `apps/web`.
*   **Runtime dependencies in engine or browser shell**: `@zerostory/engine` stays zero-dependency pure TypeScript; `apps/web` never bundles runtime Zod.
*   **`siam-chronos` narrative authoring & production media**: Storylets, bilingual prose, PixelLab pixel art, and ElevenLabs audio belong to the standalone `<siam-chronos-repo>` repository and its own spec.
*   **Backend accounts, servers, or cloud leaderboards**: Compiled World Packs remain static, client-only deterministic web apps.
*   **Weakening internal path security**: `confinePath` and `assertSafeCleanTarget` continue strictly rejecting any symlinks located *inside* a world directory.

--------------------------------------------------------------------------------

## Open Questions

None — all architectural and scope questions have been resolved and reflected in the Technical Plan below.

--------------------------------------------------------------------------------

## Critical User Journeys (CUJs)

### CUJ 1: Multi-Era Playthrough With Focus Auto-Tick & Era Shift

*   **Given**: A player opens a compiled multi-era Thai-default `focusLoop` World Pack on a `360×640` mobile screen with empty `localStorage`.
*   **When**: The run opens with deterministic `initialRange` starting traits and an opening beat checkpoint. The player runs Focus ticks (Manual Step or `4s` Normal speed); the clock pauses automatically when an interactive storylet interrupts; the player picks a branch that jumps to a new era via `stat_set`.
*   **Then**: `activeFocusId` reconciles automatically to an eligible focus mode in the new era (avoiding error stops), stat labels switch immediately to the destination era's `labelRules[]`, the era `badge` updates without displaying raw enum numbers, the UI switches to the era's WCAG-verified light or dark theme, only eligible `cast` NPCs appear in the Cast tab, items failing `useCondition` show a localized unavailable reason, and the Story media stage updates without `<img>` flicker during passive ticks.

### CUJ 2: Ending, Shareable `1080×1920` Memorial Card & `?seed=` Friend Challenge

*   **Given**: A player completes a 4–6 minute run and shares their generated `1080×1920` PNG card and `?seed=48291` URL with a friend who already has an active mid-run save in `localStorage`.
*   **When**: The first player saves the PNG card, and the friend opens `?seed=48291` in a mobile browser or social in-app webview.
*   **Then**: The `1080×1920` PNG renders Thai typography without diacritic clipping or column overlap, displays the `1:1` scene, layered character rig, localized ending category, `resultCard.stampRules[]` badges, an era-balanced 3-step milestone trail in chronological earned order, era-adapted final stats, and `#48291`. On the friend's device, the app loads the manifest once, detects the active save's different seed, prompts using an in-app localized modal (not `window.confirm()`), starts seed `48291` on confirmation, and strips `?seed=` while preserving `?lang=`.

### CUJ 3: Multi-Run Compendium, Secret Masking & Live `TH ↔ EN` Switching Across World Updates

*   **Given**: A player has completed multiple runs (targeting 15–60+ minute multi-run collection sessions), unlocking several Endings, Archetypes (*ฉายา*), and Rare Milestones (*เรื่องเล่าหายาก*), and later reloads after a content update changes `worldHash`.
*   **When**: The player opens the Compendium & Past-Lives Memorial sub-view from the Dossier tab or Ending screen, refreshes the ending screen, and toggles language between `th` and `en`.
*   **Then**: All prior unlocks persist under `zerostory:compendium:${manifest.slug}`, refreshing the ending screen does not duplicate the Past-Lives entry, locked `secret: true` entries count in the visible denominator (`3 / 12`) and render `???` across visible text and ARIA attributes, locked non-secret entries display their title and optional localized unlock hint, and toggling `th ↔ en` re-localizes both past-life entries and active in-memory journal entries with zero stale-language strings.

### CUJ 4: Authoring, Validating & Simulating a Symlinked External World Inside the Monorepo

*   **Given**: An external world repository is symlinked at `worlds/<name>-local` inside `<monorepo-root>`.
*   **When**: The author verifies Git ignore status, runs Studio server discovery, and runs `validate --strict`, `i18n diff --all-locales --update-lock`, `simulate --runs 1500 --seed 42 --report`, and `build --with-web --strict` against `worlds/<name>-local`.
*   **Then**: `git check-ignore -v worlds/<name>-local` exits `0` and `git status --short` stays clean, Studio discovers and locks the world by canonical path without exposing arbitrary non-`-local` symlinks, compiler path guards block any interior symlinks, strict Thai-default validation passes without false-positive dedup or allowlisted-abbreviation errors, simulation reports reachability across endings/archetypes/milestones/focus modes, and the web build succeeds with zero bundled Zod.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Terminology

*   **`EffectSchema` vs `AtomicEffectSchema`**: `EffectSchema` is the full set of effects allowed on interactive storylet action outcomes; `AtomicEffectSchema` is the restricted subset allowed on off-storylet actions (Cast actions, item uses, shop purchases, and Focus modes) so off-storylet commands cannot break storylet invariants.
*   **`softlock_guard`**: A safety check inside `command-reducer.ts` that rejects an off-storylet action if its effects would render every action on the currently active storylet unselectable.
*   **`SHOP_NET_POSITIVE_LOOP`**: A static-validator check preventing infinite currency farming via buy/use item loops.
*   **`$active` (NPC-bound context)**: A special NPC selector referencing the specific NPC bound to the currently executing storylet (`targetNpc`) or Cast action; invalid outside NPC-bound contexts.
*   **Clock (`phase`, `tick`, `maxPhase`, `turn`, `phaseActionCounts`)**: ZeroStory's in-world calendar advances in `tick`s that roll over into `phase`s (up to `maxPhase`), resetting per-phase off-storylet action budgets (`phaseActionCounts`) on each rollover; `turn` counts resolved interactive storylets (used for storylet `cooldownTurns`).
*   **`isBeatCheckpoint` & `getFallbackEnding()`**: Storylets marked `isBeatCheckpoint: true` represent priority narrative milestones; `getFallbackEnding()` returns a deterministic default ending when a run runs out of phases or eligible storylets in classic QBN mode.
*   **`axis_delta`**: An effect mutating a bipolar narrative alignment axis (e.g., order vs. chaos), distinct from bounded stats and boolean flags.
*   **Five Monte Carlo Bot Strategies**: The harness's deterministic simulation agents—`random` (uniform choice), `greedy` (maximizes positive stat gains), `reckless` (prefers high-variance/risk choices), `cautious` (prioritizes survival/health safety), and `explorer` (favors unvisited storylets, choices, and focus modes).

### 2. System Overview & Data Flow

```text
<external-world-repo> (e.g., siam-chronos)
       ▲  (symlink: worlds/<name>-local; ignored by worlds/*-local)
       │
┌──────┴───────────────────────────────────────────────────────────────┐
│ ZeroStory v3/v5 Toolchain (@zerostory/cli, compiler, harness, studio)│
│  1. Boundary-only realpath(worldDir); interior symlinks rejected     │
│  2. source-loader -> GlobalChunk (v5) + Chunks + Locales + Manifest  │
│  3. static-validator: WCAG AA contrast, NO_UNCONDITIONAL_FOCUS_MODE, │
│     predicate/effect refs, Thai-default i18n-qa, Thai-stopword dedup │
│  4. monte-carlo: 2-stage focus pipeline, sticky focus bots,          │
│     ending/archetype/milestone/focus coverage + transcript rendering │
└──────┬───────────────────────────────────────────────────────────────┘
       │  dist/ (World Pack) + dist-web/ (0 Zod bytes)
       ▼
┌──────────────────────────────────────────────────────────────────────┐
│ @zerostory/engine (pure TS, 0 runtime deps, deterministic)           │
│  • ENGINE_SCHEMA_VERSION = 5 + theme.ts (contrast & derived tokens)  │
│  • GameSession (inFlight mutex, no timers, idempotent loader init)   │
│  • advanceFocusTick() -> caller hydrate -> resolveFocusInterrupt()   │
│  • isNpcAvailable() (above predicate-eval) + selectTopMilestones()   │
│  • compendium-store (slug-keyed, 20-run memorial log, < 4 KB)        │
└──────┬───────────────────────────────────────────────────────────────┘
       │  SessionView + ResultCardPayload
       ▼
┌──────────────────────────────────────────────────────────────────────┐
│ apps/web (9:16 Mobile Shell + 1080x1920 Canvas Result Card)          │
│  • Focus Bar (Manual / Pause / 7s / 4s / 2s): chained setTimeout +   │
│    timerEpoch + auto-resume after choose() (min 2s grace delay)      │
│  • 2-Zone Story Mount: Media Stage (URL-diffed) + clean sheet render │
│  • Resolved paired light/dark tokens + Dossier Compendium sub-view   │
│  • localStorage: active save (slug, worldHash-checked) + Compendium  │
│    (slug, survives worldHash updates) + in-app ?seed= modal          │
└──────────────────────────────────────────────────────────────────────┘
```

### 3. Breaking Schema & Package Boundary Consolidation (`v3` Source / `v5` Runtime)

To keep `@zerostory/engine` strictly zero-dependency and `apps/web` free of runtime Zod, runtime code in `@zerostory/engine` and `apps/web` must **never** import value exports from `@zerostory/schema` (which re-exports top-level Zod v4 builders from a single entry point). Instead:

*   `@zerostory/engine` exports `ENGINE_SCHEMA_VERSION = 5 as const` and pure theme/contrast math in `packages/engine/src/theme.ts` (reusing existing contrast helpers from `apps/web`), imported at runtime by both `@zerostory/harness` and `apps/web`. A unit test asserts `ENGINE_SCHEMA_VERSION === SCHEMA_VERSION`.
*   `EndingSchema.trigger` stays unchanged in compiled runtime output (`SourceEndingSchema` keeps `condition`), avoiding unnecessary breaking churn.
*   **First-class compiled metadata & optional opt-in state**:
    *   `WorldManifest.slug` is required (`EntityIdSchema`).
    *   `GlobalChunk.milestones: MilestoneDefinition[]` is a required compiled array (empty `[]` if none), where each entry has `{ id, labelKey, priority?, era?, rare?, secret?, hintKey? }`. `add_milestone` effects and `state.milestones` standardize on **bare `milestoneId`** (resolved via `GlobalChunk.milestones[]` → `labelKey` and validated by `static-validator`).
    *   `EndingSchema.secret?: boolean` already exists in v2/v4; add optional `hintKey?: string` (`hint?: string` in source, compiled to `ending.<id>.hint`). Add optional `secret?: boolean` and `hintKey?: string` to `ArchetypeRuleSchema` (`arch.<id>.hint`, matching existing `arch.<id>`) and `MilestoneDefinitionSchema` (`m.<id>.hint`).
    *   `GameState` (v5) keeps Focus fields optional (`focusTicks?`, `ticksSinceLastStorylet?`, `activeFocusId?`), matching ZeroStory's established opt-in pattern for `cast?` and `phaseActionCounts?`, and omits ephemeral `journal` and `runId`.
*   **Multi-era state & presentation primitives**:
    *   **Storylet-only `stat_set`**: `{ op: "stat_set", stat: EntityId, value: number }` in `EffectSchema` **only** (never `AtomicEffectSchema`), preventing off-storylet `softlock_guard` rejects and `SHOP_NET_POSITIVE_LOOP` currency resets. Runtime clamps to `[min, max]`, and both `stat_set` and `stat_delta` omit `badge`/`hidden` stats from `TurnDelta.stats`.
    *   **Deterministic `initialRange`**: Optional `initialRange?: [number, number]` on `SourceStatSchema` and `StatDefinitionSchema` (validated as integers within `[stat.min, stat.max]`). `createInitialState()` deterministically rolls the starting value via a pure 32-bit FNV-1a hash of `(seed, stat.id)` without consuming gameplay `rngState`.
    *   **Conditional stat presentation**: `StatDefinition` adds optional `displayMode?: "bar" | "value" | "badge" | "hidden"` (default `"bar"` when `max !== undefined`, else `"value"`; Zod rejects `"bar"` without `max`) and first-match-wins `labelRules?: Array<{ id, condition, labelKey, displayMode? }>` (compiled to `stat.<statId>.label.<ruleId>`).
    *   **Paired light/dark `theme` & `themeRules[]`**: Replace positional `palette[0..2]` with optional `theme?: ThemeTokens` (falling back to a built-in WCAG-verified `DEFAULT_THEME`) and optional first-match-wins `themeRules?: Array<{ id, condition, theme: ThemeTokens }>`. `ThemeTokens` has 4 required `#RRGGBB` fields (`surface`, `ink`, `accent`, `secondary`); pure `resolveThemeTokens(theme)` in `packages/engine/src/theme.ts` deterministically derives concrete `#RRGGBB` values for `surfaceElevated`, `surfaceSunk`, `inkMuted`, `rule`, `cardSurface`, and `statsBoxFill` so `static-validator`, CSS custom properties, and Canvas 2D share identical resolved colors without CSS `color-mix()` drift. `validateThemeContrast(resolvedTheme)` enforces WCAG AA (`>= 4.5:1` for `ink` on `surface` and `cardSurface`; `>= 3.0:1` for `accent` and `secondary` on `surface`).
    *   **Era-gated `cast` & `items`**: Optional `NpcTemplate.availableCondition?: Predicate` and `ItemDefinition.useCondition?: Predicate`.
    *   **Result Card stamp rules**: Optional `resultCard?: { stampRules?: Array<{ id, condition, labelKey }> }` (compiled to `card.stamp.<ruleId>`, collecting up to 2 matching stamps in array order) so HUD-hidden stats or route flags can render as stamps on the Result Card. The card milestone trail stays fixed at 3 slots.
    *   **Optional `focusLoop` config**: `{ defaultFocusId, bgTag?, audioTag?, defaultInterruptChance, minTicksBetweenInterrupts, maxTicksWithoutInterrupt, maxJournalEntries (default 30), modes: FocusMode[] }`, where `minTicksBetweenInterrupts <= maxTicksWithoutInterrupt`, `defaultFocusId` exists and has no `condition` (`NO_UNCONDITIONAL_FOCUS_MODE`), and each `FocusMode` has `{ id, labelKey, condition?, timeCost (int >= 1, default 1), effects: AtomicEffect[], logTextKeys (min 1), interruptChance?, bgTag?, audioTag?, sfxTag? }`. `sfxTag` plays on each non-interrupting focus tick.

### 4. Deterministic Focus Auto-Tick Engine & Web Scheduler

*   **Idle-focus lifecycle**:
    *   On fresh `init()` / `reset()` in a `focusLoop` world, `GameSession` checks only `isBeatCheckpoint: true` storylets eligible at `phase === 1, tick === 0`. If one matches, it displays immediately; otherwise the run begins in focus-idle (`currentStoryletId === undefined`).
    *   Restoring a saved idle-focus run stays in focus-idle without calling `selectNextStorylet()` or mutating `rngState`.
    *   Off-storylet commands (`cast_action`, `use_item`, `gift_item`, `buy_item`) are permitted during focus-idle (skipping only the `currentStorylet` softlock guard), do not advance `tick` or trigger interrupts, and evaluate endings/termination cleanly.
    *   Whenever any state mutation (`choose`, `dispatchOffStorylet`, `tickFocus`) makes `activeFocusId` ineligible (such as an era jump), the engine deterministically reconciles `activeFocusId` to the first eligible mode in `focusLoop.modes[]` (falling back to the unconditional `defaultFocusId`) so Auto mode never crashes into a runtime error across era transitions.
*   **Transactional two-stage pure pipeline**:
    *   To avoid mixing async chunk hydration into a pure reducer while ensuring newly unlocked chunks hydrate before beat-checkpoint checks, focus ticks run as two pure synchronous functions separated by caller-owned hydration (`GameSession`, `replay`, and `monte-carlo` compose the exact same stages):
        1.  **Stage 1 (`advanceFocusTick(state, focusId, globalChunk)`)**: Validates guards (`no_focus_loop | game_over | storylet_active | unknown_focus | focus_condition_failed`), applies `focusMode.effects`, advances the clock via shared `advanceClock(state, timeCost, ticksPerPhase)` (incrementing `focusTicks` and `ticksSinceLastStorylet`, never storylet `turn`), selects `logKey` via a pure 32-bit FNV-1a hash of `(state.seed, nextFocusTicks, focusId)` (zero `rngState` consumption) returning a transient `journalEntry`, and checks `evaluateEnding()` plus `phase > globalChunk.maxPhase` (falling back to `getFallbackEnding(globalChunk)` if no ending predicate matched).
        2.  **Hydration boundary**: Caller executes `await ensureChunksForState(candidateState)` transactionally—if network hydration fails, `this.state` is left untouched and no partial tick commits.
        3.  **Stage 2 (`resolveFocusInterrupt(candidateState, focusId, globalChunk, loadedStorylets, rng)`)**: Scans eligible `isBeatCheckpoint: true` storylets first (skipping `minTicksBetweenInterrupts`, zero interrupt-roll RNG); otherwise, once `ticksSinceLastStorylet >= minTicksBetweenInterrupts`, rolls `rng.nextFloat() < effectiveInterruptChance` (or forces interrupt at `maxTicksWithoutInterrupt`) against non-beat storylets. An empty pool stays in focus-idle (never calling `getFallbackEnding()` early). Resets `ticksSinceLastStorylet = 0` when a storylet binds and commits the final state.
    *   `choose()` and `dispatchOffStorylet()` also check `phase > globalChunk.maxPhase` and fall back to `getFallbackEnding(globalChunk)` if no ending matched.
*   **Race-free web scheduler & 2-zone Story mount**:
    *   `GameSession` guards async mutations (`init`, `reset`, `choose`, `tickFocus`, `dispatchOffStorylet`) with an internal `inFlight` mutex.
    *   `GameSession` retains a transient in-memory ring buffer (`maxJournalEntries`, default `30`) of `journalEntry` objects—never serialized into `GameState` and discarded with zero allocations during Monte Carlo simulation.
    *   `apps/web` tracks `desiredSpeed: "pause" | "7s" | "4s" | "2s"` separately from suspension state, boots in `"pause"`, and uses chained `setTimeout` guarded by a monotonic `timerEpoch` (incremented on pause, tab switch, modal/drawer open, page hidden/unload, storylet interrupt, reset, or error). Auto-resumes `desiredSpeed` after `choose()` with a minimum `2000ms` grace delay; hard-stops on `isGameOver` or network error.
    *   On the Story tab, `apps/web` mounts two stable containers once: (1) a **Media Stage container** that updates only when `bgUrl` or resolved character rig layer URLs change (preventing `<img>` flicker), and (2) the **HUD/Controls/Journal/Storylet sheet** that re-renders cleanly on state updates so phase/tick pills, `labelRules[]`, `themeRules[]`, character rigs, and focus buttons never desync.
    *   Focus-idle scene/audio fallback order: `ending → currentStorylet → activeFocus → focusLoop.bgTag/audioTag`.

### 5. Era-Gated Cast, Items & Presentation Resolvers

*   **Cycle-free `isNpcAvailable(npc, state, castConfig)`**: `findMatchingNpcs(state, filter)` in `cast-resolver.ts` remains global when `castConfig` is omitted so `predicate-eval.ts` (`npc_exists` and deceased/departed queries) continues working across eras with zero circular imports. A higher-layer helper (`isNpcAvailable` + `findAvailableMatchingNpcs`, respecting explicit `filter.status`) enforces `availableCondition` uniformly across `selectNextStorylet`, `selectBeatCheckpointOnly`, `resolveNpcTarget`, `canRestoreStorylet`, `softlock_guard`, `dispatchOffStoryletCommand` (`npc_unavailable`), `buildCastViews` (rendering a localized empty-Cast notice when 0 NPCs are visible), and `enumerateValidOffStoryletCommands`.
*   **Item `useCondition`**: Checked in `command-reducer.ts` on `use_item` (`use_condition_failed`), validated statically (`$active` forbidden), and surfaced in `apps/web` via a single generic localized `uiLabels` key (`ui.item.unavailable`).
*   **Shared presentation resolvers**: `resolveStatPresentation(def, state)` and `resolveTheme(globalChunk, state)` drive HUD, Dossier, Shop views, and `ResultCardPayload` identically.

### 6. Cross-Run Compendium, Past-Lives Memorial Log, Milestone Curation & Safe `?seed=` Boot

*   **Storage contracts**:
    *   Active run save: `zerostory:save:${manifest.slug}` (invalidated when `worldHash` changes; legacy `slug ?? worldHash` fallback removed).
    *   Compendium: `zerostory:compendium:${manifest.slug}` (`v: 1`), independent of `worldHash` so content updates preserve live player unlocks:
        ```text
        CompendiumState {
          v: 1,
          unlockedEndings: string[],       // cap 256
          unlockedArchetypes: string[],    // cap 256
          unlockedMilestones: string[],    // cap 256 (bare milestoneId)
          memorialLog: MemorialEntry[]     // FIFO cap 20 (< 4 KB total)
        }
        MemorialEntry {
          seed, endedAt, endingId, archetypeId?,
          topMilestoneIds: string[], finalPhase, finalTurn,
          finalFocusTicks, choiceTraceLength
        }
        ```
    *   Capping `memorialLog` at `20` entries keeps total Compendium size under `4 KB`, avoiding `QuotaExceededError` shrink-retry machinery and `GameState.runId`.
    *   Terminal completion records once inside terminal transitions via fresh read-sanitize-merge-write from `localStorage` (preventing multi-tab `?seed=` lost updates), guarded against ending-screen reloads by an in-memory session flag plus matching `memorialLog[0]` completion signature `(seed, endingId, finalPhase, finalTurn, choiceTraceLength)`.
    *   Hand-written partial-salvage sanitization shares `UNSAFE_KEYS`/`isRecord` helpers with `state-store.ts`, retains unknown IDs across rollbacks (filtering against `GlobalChunk` at render time), and re-derives persona display from `entry.seed` in the active locale so toggling `th ↔ en` never leaves stale localized strings.
*   **Secret masking & unlock hints**:
    *   Masking keys strictly on `secret === true` across endings, archetypes, and milestones (never on `ending.category === "secret"`).
    *   Locked `secret: true` entries count in the visible total (`3 / 12`) and render `???` across visible text, `aria-label`, and `data-*` attributes until unlocked. Locked non-secret entries show their title and optional localized unlock hint (`ending.<id>.hint`, `arch.<id>.hint`, `m.<id>.hint`).
    *   Mounted as a sub-view accessible from the Dossier tab and Ending screen (preserving the existing 2/3-tab mobile bottom nav on `360×640`).
*   **Deterministic `selectTopMilestones(milestoneIds, limit = 3, catalog?)`**:
    *   Default omitted `priority` to `0`; group earned milestones by `catalog[id].era ?? "_default"`.
    *   Select the lowest-`priority` milestone (tie-break: earliest earned) per distinct era bucket. If more than `limit` buckets exist, keep the `limit` buckets with the lowest winning `priority` (tie-break: earliest earned).
    *   If fewer than `limit` buckets exist, backfill remaining slots from unselected earned milestones ordered by lowest `priority` then most recent. Return selected IDs in **chronological earned order**.
*   **Result Card & safe `?seed=` boot**:
    *   `ResultCardPayload` exposes `seed`, `archetypeId`, `milestoneIds`, `stamps` (from `resultCard.stampRules[]`), resolved `ThemeTokens`, and `displayMode`-filtered `stats`.
    *   `ChunkLoader.init()` is idempotent when already loaded so `apps/web` fetches `manifest.json` and `chunks/global.json` once, inspects `zerostory:save:${manifest.slug}` and checks `isGameOver` via `evaluateEnding()`, renders an in-app localized confirmation modal when an active mid-run save has a different seed (safe in mobile social in-app browsers where `window.confirm()` is blocked), strips `?seed=` while preserving `?lang=` on both confirm and cancel, and calls `session.init()` once.

### 7. Symlink-Safe Tooling, Thai-Default QA/Dedup & Simulation Harness

*   **Symlink boundary**: `.gitignore` ignores `worlds/*-local`; CLI canonicalizes top-level `worldDir` once; compiler `assertSafeCleanTarget()` walks every segment strictly below canonical `worldDir` rejecting any interior symlink before checking protected source directories; Studio `discoverWorlds()` follows only top-level `*-local` symlinks containing `world.json`, deduplicates by `realpathSync`, and keys write locks (`activeWorldOps`) by canonical path.
*   **Chunk loading determinism**: `ChunkLoader.getAllLoadedStorylets(loadedChunkIds)` filters strictly by `state.loadedChunkIds`, preventing background `prefetchNext` chunks from leaking into storylet selection.
*   **Thai-default QA & dedup**: `i18n-qa` runs Thai script-ratio and Latin-leak checks on `defaultLocale`, honors per-locale `latinAllowlist` (for 3+ letter abbreviations such as `BTS`/`MRT`; 2-letter tokens like `AI` are already ignored by the 3+ letter regex), and keeps `focus.<modeId>.log.<index>` validated as prose while treating `card.stamp.` and `.hint` as short labels. `dedup` strips common Thai function stop-words alongside English stop-words.
*   **Simulation, transcripts & bundle guard**: `ReplayTurnSchema` adds `kind: "focus_tick"` (rendered in Markdown transcripts); simulation splits caps into `maxStoryletTurns` (default `100`) and `maxFocusTicks` (default `240`, raising `FOCUS_TICK_BUDGET_EXCEEDED`), prunes unavailable NPCs and failing `useCondition` items before probing, adds `stat_set`/`axis_delta` scoring and sticky focus horizons across all 5 bot strategies, and reports `archetypeCoverage`, `milestoneCoverage`, and `focusVisits`. `apps/web` retains its `1 MB` gzip ceiling and adds a build-metafile check rejecting any bundled `zod` module.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative 1: Preserve ZeroStory v2/v4 Backward Compatibility via Optional Additive Fields
*   **Pros**: Existing v2/v4 worlds and pre-v5 browser autosaves continue loading without updating `world.json` files or schema version checks.
*   **Cons**: Forces dual codepaths across `source.ts`, `world.ts`, `state-store.ts`, `chunk-loader.ts`, and `apps/web`—keeping legacy positional `palette[0..2]` alongside `ThemeTokens`, `"m.<id>"` milestone strings alongside bare IDs, and legacy `slug ?? worldHash` save fallbacks.
*   **Reason for Rejection**: No external production worlds depend on ZeroStory v2/v4 yet, and the two in-repo reference worlds (`lighthouse-test`, `island-7-days`) migrate directly in Track 1, avoiding permanent dual-path maintenance debt.

### Alternative 2: Ship Only Bugfixes and Defer All Multi-Era & Compendium Engine Primitives
*   **Pros**: Minimal initial changes to `@zerostory/schema`, `@zerostory/engine`, and `apps/web`.
*   **Cons**: Leaves ZeroStory without era-adaptive stat labels, dark-mode theme support, Focus Auto-Tick pacing, compiled milestone catalogs, or cross-run Compendium persistence.
*   **Reason for Rejection**: Upgrading ZeroStory into a production multi-era life-sim platform is a primary objective of this work; sequencing Track 0 (non-breaking bugfixes) ahead of Track 1 (v3/v5 platform upgrades) delivers immediate bugfix value without sacrificing platform capabilities.

### Alternative 3: Keep ZeroStory Pure Turn-Based QBN Without a Focus Auto-Tick Layer
*   **Pros**: Smaller engine and web scope; avoids idle-focus transitions, chained timers, and focus bot strategies.
*   **Cons**: Cannot support standing-Focus + `7s`/`4s`/`2s` auto-tick life-sim pacing where routine cycles glide automatically and pause on interactive crises.
*   **Reason for Rejection**: Keeping `focusLoop` strictly optional and pure in `@zerostory/engine` (with timers confined to `apps/web`) enables life-sim pacing for worlds that opt in while leaving classic QBN worlds untouched.

### Alternative 4: Drive Auto-Tick With `setInterval` and Full-Tree Re-Renders (or a 2-Widget Surgical Patcher)
*   **Pros**: Minimal diff against the existing full-tree render path (`setInterval` + full rebuild), or slightly fewer DOM writes (narrow 2-widget patcher).
*   **Cons**: `setInterval` overlaps async chunk hydration retries (`[500, 1500]` ms) at `2s` Fast speed; full-tree replacement flickers `<img>` stages and drops mobile focus; a narrow 2-widget patcher desynchronizes phase pills, `labelRules[]`, `themeRules[]`, rig layers, and focus buttons on non-interrupting ticks.
*   **Reason for Rejection**: Chained `setTimeout` + monotonic `timerEpoch` + `inFlight` mutex eliminates async races, and a 2-zone Story mount (URL-diffed Media Stage + clean sheet re-render) prevents `<img>` flicker while keeping every reactive UI surface synchronized.

### Alternative 5: Increment `state.turn` on Passive Focus Ticks
*   **Pros**: Avoids adding a separate `focusTicks` counter to `GameState`.
*   **Cons**: Expires storylet `cooldownTurns` in seconds of Fast ticks and triggers false `MONTE_CARLO_SOFT_LOCK` failures against `maxStoryletTurns`.
*   **Reason for Rejection**: Separating `focusTicks` from storylet `turn` preserves storylet cooldown math and enables distinct `maxStoryletTurns` vs `maxFocusTicks` simulation budgets.

### Alternative 6: Always Stay on `Pause` After Resolving a Storylet Interrupt
*   **Pros**: Simpler timer state and zero risk of advancing before the player reads outcome prose.
*   **Cons**: Forces an extra manual tap after every storylet choice, breaking continuous auto-tick life-sim pacing.
*   **Reason for Rejection**: Auto-resuming `desiredSpeed` after `choose()` with a minimum `2000ms` grace delay preserves continuous flow while giving players readable outcome visibility and time to tap Pause.

### Alternative 7: Always Boot Fresh `focusLoop` Runs in Focus-Idle Until First Tick
*   **Pros**: Single uniform storylet entry point (storylets only fire during focus ticks).
*   **Cons**: Lands first-time players on an empty journal with only a Focus bar and no opening narrative hook or birth-origin reveal.
*   **Reason for Rejection**: Popping an eligible opening `isBeatCheckpoint` storylet on fresh start (falling back to focus-idle if none matches) enables immediate narrative framing before ticking Focus.

### Alternative 8: Persist Focus `journal` Inside Canonical `GameState` (or a Third `localStorage` Key)
*   **Pros**: Preserves prior passive focus flavor lines across a full browser tab reload mid-run.
*   **Cons**: Storing 30–40 entries inside `GameState` bloats 2s autosaves, widens hand-written `isValidGameState()` failure modes, and wastes allocations across 1,500-run Monte Carlo simulations; adding a third `localStorage` key adds another serialization/reset lifecycle.
*   **Reason for Rejection**: Runs target 4–6 minutes and stats/era/flags/active storylets already persist across reloads; emitting transient `journalEntry` into an in-memory 30-entry ring buffer avoids save bloat and simulation overhead.

### Alternative 9: Keep `GameState.runId`, 80-Run `memorialLog`, and `QuotaExceededError` Shrink-Retry Loops
*   **Pros**: Displays up to 80 historical runs in the scrollable Past-Lives list.
*   **Cons**: `runId` inside `createInitialState()` contradicts pure determinism vs. `?seed=` replay uniqueness; `SafeStorage.setItem` swallows exceptions (making shrink-retry dead code without a throwing storage refactor); 80 entries require 64 KB quota management.
*   **Reason for Rejection**: Permanent unlock sets (`cap 256`) already retain every earned Ending, Archetype, and Rare Milestone; capping `memorialLog` at 20 recent runs keeps the Compendium under `4 KB` and eliminates `runId` and quota-retry complexity.

### Alternative 10: Add `priority` Integers to `labelRules[]` and `themeRules[]`
*   **Pros**: Mirrors `Ending` and `ArchetypeRule` numeric priority fields.
*   **Cons**: Compounds ZeroStory's split priority conventions (ascending in `matcher.ts` vs descending in `character-resolver.ts`).
*   **Reason for Rejection**: First-match-wins in array declaration order removes priority-direction ambiguity for presentation rules.

### Alternative 11: Allow `stat_set` Inside `AtomicEffectSchema`
*   **Pros**: Allows items or Cast actions to hard-set stats directly.
*   **Cons**: Triggers `softlock_guard` rejects on off-storylet era changes and allows currency-reset exploits bypassing `SHOP_NET_POSITIVE_LOOP`.
*   **Reason for Rejection**: Restricting `stat_set` to storylet `EffectSchema` eliminates both off-storylet hazards while covering all era-jump needs.

### Alternative 12: Add a 4th Bottom-Nav Tab for Compendium
*   **Pros**: Makes Compendium one tap from every screen.
*   **Cons**: Crowds `360×640` mobile viewports, especially with Thai labels.
*   **Reason for Rejection**: Opening Compendium from the Dossier tab and Ending screen preserves the proven 2/3-tab mobile shell layout.

### Alternative 13: Key Compendium Storage on `worldHash`
*   **Pros**: Reuses the exact cache-invalidation pattern of active-run saves.
*   **Cons**: Wipes every player's unlocked Endings, Archetypes, and Rare Milestones whenever a world ships a typo fix or content expansion.
*   **Reason for Rejection**: Keying Compendium on `manifest.slug` with bare IDs preserves collection progress seamlessly across content updates and rollbacks.

### Alternative 14: Exclude Locked `secret: true` Entries From the Visible Compendium Total
*   **Pros**: Hides how many secret unlocks exist in a world.
*   **Cons**: Reduces completionist visibility (players cannot tell whether `10 / 10` means everything is discovered or hidden unlocks remain).
*   **Reason for Rejection**: Counting locked `secret: true` entries in the visible denominator while masking all text and ARIA attributes as `???` communicates remaining secrets without leaking spoilers.

### Alternative 15: Export Contrast Math and `SCHEMA_VERSION` From `@zerostory/schema` Into Engine and Web
*   **Pros**: Keeps all schema constants and theme validation utilities in one package.
*   **Cons**: `@zerostory/schema` depends on Zod v4 and exposes a single top-level barrel without `"sideEffects": false`; runtime value imports from `@zerostory/schema` break `@zerostory/engine`'s zero-dependency guarantee and bundle Zod into `apps/web`.
*   **Reason for Rejection**: Placing `ENGINE_SCHEMA_VERSION` and pure `theme.ts` contrast/derivation helpers inside `@zerostory/engine` (reusing existing `card-renderer.ts` math) satisfies zero-dep engine and zero-Zod web constraints with zero extra package entry points.

### Alternative 16: Add Chunk-Level `activeCondition` / Unloading Semantics Instead of Filtering `getAllLoadedStorylets()`
*   **Pros**: Automatically hides all storylets in a chunk when `loadTrigger` turns false without per-storylet conditions.
*   **Cons**: Introduces chunk unloading/re-loading lifecycles, complicates replay state reconstruction, and still fails to fix `prefetchNext` leaking unloaded chunks into selection.
*   **Reason for Rejection**: Filtering `ChunkLoader.getAllLoadedStorylets(state.loadedChunkIds)` fixes prefetch nondeterminism directly in ~5 lines, while explicit storylet `condition` guards keep QBN eligibility transparent and locally inspectable.

--------------------------------------------------------------------------------

## Risks & Mitigations

| Risk / Failure Mode | Impact & Limits | Mitigation |
| :--- | :--- | :--- |
| **Network error during Focus Auto-Tick chunk hydration** | Could leave `this.state` half-mutated or double-apply focus effects on retry. | Two-stage pure pipeline (`advanceFocusTick()` → `await ensureChunksForState(candidateState)` → `resolveFocusInterrupt()`) commits `this.state` and persists only after hydration and Stage 2 succeed; network error hard-stops Auto mode (`desiredSpeed = "pause"`). |
| **Multi-tab `localStorage` contention (`?seed=` opened in new tab)** | Simultaneous tabs writing stale in-memory Compendium snapshots overwrite each other's unlocks. | `recordCompletedRun()` performs a fresh read-sanitize-merge-write from `localStorage` right at terminal transition, merging unlock sets as unions. |
| **Mobile social webviews (LINE / Facebook in-app browser) & Private Browsing** | `window.confirm()` is blocked or unstyled in in-app webviews; private browsing can disable or cap `localStorage`. | Use an in-DOM localized confirmation modal for `?seed=` overwrites; `SafeStorage` falls back to in-memory `Map` when `localStorage` is unavailable; capping `memorialLog` at `20` entries keeps Compendium `< 4 KB`. |
| **Symlink escape or Studio lock bypass** | An interior symlink under `outDir` could escape `rmSync` protection; two aliases to one world could bypass Studio write locks; arbitrary symlinks under `worlds/` could expose host directories. | `assertSafeCleanTarget()` walks every segment strictly below canonical `worldDir` rejecting any interior symlink; Studio restricts top-level symlinks to `*-local`, deduplicates by `realpathSync`, and keys `activeWorldOps` by canonical path. |
| **Breaking v3/v5 cutover across monorepo packages (`apps/studio/ui`, fixtures, harness)** | Removing `palette` and bumping `SCHEMA_VERSION = 5` breaks Svelte typechecks, transcript rendering, and shared test fixtures if any consumer is missed. | Explicitly include all three `apps/studio/ui` Svelte files, `transcript.ts`, `mini-island` fixtures, `generators.test.ts`, and reference-world Thai overlays/lockfiles in Track 1 Target Files, gated by `typecheck`, `lint`, `test`, `build:studio`, `build:web`, and `smoke:web`. |
| **Runtime Zod regression into `apps/web` or `@zerostory/engine`** | An accidental value import from `@zerostory/schema` bloats mobile shell bundle size and violates zero-dep engine contract. | Place `theme.ts` and `ENGINE_SCHEMA_VERSION` in `@zerostory/engine`; enforce a build-time `Bun.build({ metafile: true })` check in `apps/web/build.ts` failing if any `zod` module enters `app.js`. |
| **Simulation throughput degradation on large focus-loop worlds** | 1,500–2,000 runs with up to 240 focus ticks each could slow down interactive CLI validation. | Prune unavailable NPCs and failing `useCondition` items before probing off-storylet commands, scan only `isBeatCheckpoint: true` storylets on non-interrupt ticks, and emit transient journal entries discarded with zero allocations during simulation (targeting `< 10s` per 1,500 runs on local Bun). |

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy**:
    *   *Path traversal boundary*: Top-level `worldDir` symlinks canonicalize once at CLI/Compiler/Studio entry; `confinePath()` and `assertSafeCleanTarget()` strictly reject any symlink or `..` escape *inside* `worldDir`. Studio accepts only top-level `*-local` symlinks and deduplicates/locks by canonical path.
    *   *Client storage sanitization*: `compendium-store.ts` and `state-store.ts` validate `localStorage` JSON using shared hand-written `UNSAFE_KEYS` (`__proto__`, `constructor`, `prototype`) and `isRecord` guards (`packages/engine/src/json-guards.ts`) with zero `innerHTML` injection.
    *   *Privacy*: All state (active autosave and Compendium) remains strictly client-local in browser `localStorage`; zero telemetry or backend transmission.
*   **Performance, Storage & Bundle Budgets**:
    *   *Web bundle*: `apps/web/build.ts` retains `MAX_SHELL_GZIP_BYTES = 1024 * 1024`, logs measured gzipped bytes on every build, and fails if `metafile.inputs` contains any `zod` module. `@zerostory/engine` has zero runtime dependencies.
    *   *`localStorage` footprint*: `CompendiumState` caps `memorialLog` at `20` entries (`< 4 KB` serialized); Focus `journal` stays strictly in memory (`30` entries default) with zero `localStorage` footprint.
    *   *Simulation throughput*: Pruning unavailable NPCs/items before probing, scanning only `isBeatCheckpoint: true` on non-interrupt ticks, and discarding transient journal entries target `< 10s` per 1,500 runs on local Bun.
*   **Rollout & Rollback**:
    *   *Two-track staging*: Track 0 (non-breaking bugfixes & tooling) lands and passes all gates before Track 1 (v3/v5 breaking platform release).
    *   *Compendium rollback safety*: Retaining unknown IDs in `localStorage` (filtering against `GlobalChunk` only at render time) ensures rolling back a world deployment never destroys unlocked player Compendium progress.

--------------------------------------------------------------------------------

## Additional Resources

*   [skills/zerostory/SKILL.md](../../skills/zerostory/SKILL.md) — ZeroStory authoring contract (updated for v3/v5 in Track 1).
*   [.agents/skills/ui/SKILL.md](../../.agents/skills/ui/SKILL.md) — ZeroStory mobile shell, Canvas Result Card, and Studio UI standards.
*   [life-sim-cast-and-inventory.md](./life-sim-cast-and-inventory.md) — Existing Life-Sim cast and inventory design.
*   [dynamic-character-rig.md](./dynamic-character-rig.md) — Existing v2 layered character rig design.
*   [worlds/lighthouse-test/world.json](../../worlds/lighthouse-test/world.json) & [worlds/island-7-days/world.json](../../worlds/island-7-days/world.json) — In-repo reference worlds migrated in Track 1.
*   External motivating game repository: [github.com/ntsd/siam-chronos](https://github.com/ntsd/siam-chronos) (`<siam-chronos-repo>`, linked locally at `worlds/siam-chronos-local`).

--------------------------------------------------------------------------------

## Future Improvements

*   **Standalone `siam-chronos` Content & Media Spec (`<siam-chronos-repo>`)**: Author the `siam-chronos` World Data Spec (3 WCAG era themes, immutable Phase 2 ending/archetype/milestone/focus/cast/item IDs and predicates, 42–48 v1 Core storylets with `>= 25%` route split across Route A/B, geometry-only `1:1` placeholder SVGs + v2 rig + synth audio stubs) and subsequent Content Expansion (80–100 storylets, PixelLab pixel art with `pixelated: true`, ElevenLabs audio) inside `<siam-chronos-repo>`.
*   **Per-Asset `sha256` Media Cache-Busting (Post-Track-1)**: Once heavy PixelLab raster sprites and ElevenLabs audio tracks land, thread per-asset `sha256` prefixes through both `ChunkLoader.buildUrl()` and `ResolvedCharacterLayer` so prose edits do not bust browser media caches.
*   **Post-Measurement Web Shell Cap Tightening**: After measuring the actual post-Track-1 gzipped `apps/web/dist-shell/app.js` size, optionally tighten `MAX_SHELL_GZIP_BYTES` in `apps/web/build.ts` to match measured footprint + headroom.
*   **Studio Live Focus-Loop & Theme Preview**: Extend `apps/studio` UI to preview era `themeRules[]` contrast ratios and step through `focusModes[]` interactively.
*   **Dedicated Game UX/UI Polish Pass**: Apply `impeccable` and an external browser-game HUD skill to ZeroStory's 9:16 shell after `siam-chronos` simulation gates pass.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

All changes execute in `<monorepo-root>` in two sequential tracks: **Track 0** ships non-breaking tooling, symlink, determinism, QA, and `?seed=` bugfixes on v2/v4; **Track 1** ships the breaking ZeroStory v3/v5 platform upgrades and migrates the in-repo reference worlds, Studio UI, fixtures, and skills.

### Target Files to Create/Modify

#### Track 0 — Non-Breaking Tooling, Determinism & Bugfix Release (`<monorepo-root>`)

##### 1. `.gitignore` (Modify)
*   **Type / Scope**: Git configuration.
*   **Proposed Changes**: Replace `worlds/*-local/` with `worlds/*-local` (removing the trailing slash) so Git ignores mode `120000` symlinks such as `worlds/siam-chronos-local` alongside real directories.

##### 2. `packages/compiler/src/fs-security.ts` & `packages/compiler/tests/fs-security.test.ts` (Modify)
*   **Type / Scope**: Compiler filesystem boundary security & tests.
*   **Proposed Changes**: In `assertSafeCleanTarget()`, canonicalize `worldDir` once via `realpathSync`, then walk every path segment of `outDir` strictly below the canonical `worldDir` root (reusing `confinePath()`'s segment-by-segment symlink rejection) so an interior symlink (`worlds/siam-chronos-local/evil-link/sub`) can never escape `PROTECTED_SOURCE_DIRS` before `rmSync`, while allowing a symlinked top-level `worldDir` with a non-existent `dist/` directory. Add tests covering both top-level symlinked `worldDir` cleanup and interior symlink rejection.

##### 3. `packages/cli/src/envelope.ts` & `packages/cli/tests/cli.test.ts` (Modify)
*   **Type / Scope**: CLI path canonicalization & integration tests.
*   **Proposed Changes**: Canonicalize top-level `worldDir` via `realpathSync` when it exists inside `resolveWorldDir()`, and add a symlinked-world CLI test in `cli.test.ts`.

##### 4. `apps/studio/server/routes.ts` & `apps/studio/tests/server.test.ts` (Modify)
*   **Type / Scope**: Local Studio server world discovery, write locking & tests.
*   **Proposed Changes**: Update `discoverWorlds()` to follow top-level symlinked directories whose basename ends in `-local` and contain `world.json`, deduplicate discovered worlds by `realpathSync` (with cycle guard), and key `activeWorldOps` by canonical realpath (preventing lock bypass via duplicate aliases). Add symlink discovery and duplicate-alias lock tests in `server.test.ts`.

##### 5. `packages/engine/src/chunk-loader.ts` (Modify — Track 0 part)
*   **Type / Scope**: Pure TS World Pack loader determinism & idempotent init.
*   **Proposed Changes**:
    *   Update `getAllLoadedStorylets(loadedChunkIds: readonly string[])` to iterate only `globalStorylets` plus chunks whose ID is in `loadedChunkIds` (preventing background `prefetchNext` chunks from leaking into storylet selection). Update `GameSession` and `monte-carlo.ts` callers to pass `state.loadedChunkIds`.
    *   Make `ChunkLoader.init(locale)` idempotent when `manifest` and `globalChunk` are already loaded so `apps/web/src/main.ts` can inspect `manifest.slug` and `globalChunk` before `session.init()` without double-fetching.

##### 6. `packages/harness/src/i18n-qa.ts`, `packages/harness/src/dedup.ts` & `packages/schema/src/source.ts` (Modify — Track 0 part)
*   **Type / Scope**: Bilingual QA and Unicode TF-IDF deduplication.
*   **Proposed Changes**:
    *   Add optional `latinAllowlist?: string[]` to `LocaleQaRuleSchema` in `packages/schema/src/source.ts`.
    *   In `i18n-qa.ts`, run `checkThaiScript` and `localeRules[defaultLocale]` on `defaultLocale` inside `validateAllLocales`, and honor per-locale `latinAllowlist` (covering 3+ letter abbreviations such as `BTS`/`MRT`; `LATIN_WORD_REGEX` `/\b[A-Za-z]{3,}\b/g` already ignores 2-letter tokens like `AI`).
    *   In `dedup.ts`, strip common Thai function stop-words (`ที่`, `ของ`, `และ`, `ใน`, `ไม่`, `ได้`, `คุณ`, `จะ`, `เป็น`, `มี`, `กับ`, `ให้`, `แต่`, `จาก`, `นี้`, `นั้น`, `ก็`, `แล้ว`, `อยู่`, `คือ`) alongside English stop-words so Thai TF-IDF dedup avoids false positives under `--strict`.

##### 7. `apps/web/src/card-renderer.ts` & `apps/web/src/main.ts` (Modify — Track 0 part)
*   **Type / Scope**: Result Card label clamping & safe `?seed=` boot.
*   **Proposed Changes**:
    *   In `card-renderer.ts`, clamp stat labels with `maxWidth = colW - 32` and render `#${payload.seed}` in the card footer.
    *   In `main.ts`, remove the duplicate `session.init()` and redundant `storage.setItem()`, initialize `ChunkLoader` once, inspect `zerostory:save:${manifest.slug}` (checking `worldHash` and `evaluateEnding()`), render an in-DOM confirmation modal (`data-action="seed-confirm"` / `"seed-cancel"`) if an active mid-run save has a different seed, and strip `?seed=` via `history.replaceState` while preserving `?lang=` on both confirm and cancel.

---

#### Track 1 — ZeroStory v3/v5 Multi-Era Life-Sim Platform Upgrade (`<monorepo-root>`)

##### 8. `packages/schema/src/theme.ts` (Create)
*   **Type / Scope**: Zod v4 schema module.
*   **Proposed Changes**: Define `ThemeTokensSchema` (`surface`, `ink`, `accent`, `secondary` — all `#RRGGBB`), `ThemeRuleSchema` (`{ id: EntityIdSchema, condition: PredicateSchema, theme: ThemeTokensSchema }`), and `SourceResultCardConfigSchema` / `ResultCardConfigSchema` (`stampRules?: Array<{ id: EntityIdSchema, condition: PredicateSchema, label | labelKey }>`).

##### 9. `packages/schema/src/focus.ts` (Create)
*   **Type / Scope**: Zod v4 schema module.
*   **Proposed Changes**: Define `SourceFocusModeSchema` / `FocusModeSchema` (`id`, `label`/`labelKey`, `condition?`, `timeCost: z.number().int().min(1).default(1)`, `effects: AtomicEffect[]`, `logTexts`/`logTextKeys` min 1, `interruptChance?`, `bgTag?`, `audioTag?`, `sfxTag?`), `SourceFocusLoopSchema` / `FocusLoopConfigSchema` (`defaultFocusId`, `bgTag?`, `audioTag?`, `defaultInterruptChance` in `[0, 1]`, `minTicksBetweenInterrupts` int `>= 0`, `maxTicksWithoutInterrupt` int `>= 1` with `superRefine` enforcing `min <= max`, `maxJournalEntries` int `>= 1` default `30`, `modes` min 1), and `JournalEntrySchema` (`focusTicks`, `phase`, `tick`, `focusId`, `logKey`, `statDeltas?: Record<string, number>`).

##### 10. `packages/schema/src/predicate.ts` (Modify)
*   **Type / Scope**: Zod v4 effect schema.
*   **Proposed Changes**: Add `StatSetEffectSchema` (`{ op: "stat_set", stat: EntityIdSchema, value: z.number().finite() }`) to `EffectSchema` **only** (never `AtomicEffectSchema`). Standardize `AddMilestoneEffectSchema` on bare `milestoneId: EntityIdSchema` (`milestone` field holding bare ID rather than `"m.<id>"`).

##### 11. `packages/schema/src/cast.ts` & `packages/schema/src/item.ts` (Modify)
*   **Type / Scope**: Zod v4 cast and item schemas.
*   **Proposed Changes**: Add optional `availableCondition: PredicateSchema.optional()` to `SourceNpcTemplateSchema` and `NpcTemplateSchema`; add optional `useCondition: PredicateSchema.optional()` to `SourceItemDefinitionSchema` and `ItemDefinitionSchema`.

##### 12. `packages/schema/src/world.ts`, `packages/schema/src/source.ts`, `packages/schema/src/state.ts`, `packages/schema/src/events.ts`, `packages/schema/src/index.ts` & `packages/schema/tests/schema.test.ts` (Modify)
*   **Type / Scope**: Core Zod v4 schemas, exports & unit tests.
*   **Proposed Changes**:
    *   `world.ts`: Bump `SCHEMA_VERSION = 5`. Keep `EndingSchema.trigger` unchanged and `EndingSchema.secret?: boolean` intact; add optional `hintKey?: string` to `EndingSchema`. Add optional `secret?: boolean` and `hintKey?: string` to `ArchetypeRuleSchema`. Add `StatDisplayModeSchema` (`"bar" | "value" | "badge" | "hidden"`), `StatLabelRuleSchema`, and optional `initialRange?: [number, number]` to `StatDefinitionSchema` (with `superRefine` rejecting `displayMode: "bar"` without `max`, and verifying integer `initialRange` bounds within `[min, max]`). Add `MilestoneDefinitionSchema` (`{ id, labelKey, priority?, era?, rare?, secret?, hintKey? }`) and required `milestones: z.array(MilestoneDefinitionSchema)` on `GlobalChunkSchema`. Replace `palette` with optional `theme?: ThemeTokensSchema`, `themeRules?`, `resultCard?`, and `focusLoop?` on `GlobalChunkSchema`. Make `WorldManifestSchema.slug` required (`EntityIdSchema`).
    *   `source.ts`: Bump `SOURCE_SCHEMA_VERSION = 3`. Create `SourceMilestoneSchema` (`{ id, label, priority?, era?, rare?, secret?, hint? }`) replacing `SourceLabelEntrySchema` on `WorldSourceConfigSchema.milestones`. Add optional `hint?: string` on `SourceEndingSchema`, and `secret?`/`hint?` on `SourceArchetypeSchema`. Add `displayMode?`, `labelRules?`, and `initialRange?` (with matching `superRefine`) to `SourceStatSchema`. Replace `palette` with optional `theme?`, `themeRules?`, `resultCard?`, and `focusLoop?` on `WorldSourceConfigSchema` (validating `focusLoop.defaultFocusId` matches a declared mode).
    *   `state.ts`: Use imported `SCHEMA_VERSION` (`5`), add optional `focusTicks?: number`, `ticksSinceLastStorylet?: number`, and `activeFocusId?: EntityIdSchema` (keeping `journal` and `runId` out of `GameState`).
    *   `events.ts`: Extend `ReplayTurnSchema` `kind` enum with `"focus_tick"` and add optional `focusId`, `interrupted`, `tick`, and `focusTicks` fields.
    *   `index.ts` & `schema.test.ts`: Re-export `theme.ts` and `focus.ts`; migrate fixtures to v3/v5 and add tests for `stat_set` exclusion from `AtomicEffectSchema`, `initialRange` bounds, `displayMode: "bar"` without `max` rejection, `focusLoop` bounds, and v5 `GameState`.

##### 13. `packages/compiler/src/source-loader.ts`, `packages/compiler/src/scaffold.ts`, `packages/compiler/src/exporter.ts` & `packages/compiler/tests/{source-loader,exporter,i18n-diff,generators}.test.ts` (Modify)
*   **Type / Scope**: Compiler transform, initializer, exporter & tests.
*   **Proposed Changes**:
    *   `source-loader.ts`: Compile `SourceStat.labelRules[]` → `stat.<statId>.label.<ruleId>`, `SourceResultCardConfig.stampRules[]` → `card.stamp.<ruleId>`, `SourceEnding.hint` → `ending.<id>.hint`, `SourceArchetype.hint` → `arch.<id>.hint`, `SourceMilestone` → `GlobalChunk.milestones[]` (`m.<id>`, optional `m.<id>.hint`), and `SourceFocusLoop.modes[]` → `focus.<modeId>.label` + `focus.<modeId>.log.<index>` into `locales[defaultLocale].global` with `provenance`. Normalize `add_milestone` to bare `milestoneId`. Compile `theme?`, `themeRules?`, `NpcTemplate.availableCondition`, `ItemDefinition.useCondition`, `initialRange`, `focusLoop?`, and required `WorldManifest.slug`.
    *   `scaffold.ts`: Update the inline `minimal` template to emit `sourceSchemaVersion: 3` (dropping legacy `palette`).
    *   `exporter.ts` & tests: Verify symlinked `worldDir` export; migrate `makeValidWorld` in `exporter.test.ts`, inline v2 fixture in `generators.test.ts`, and add v3→v5 key/provenance/i18n-diff coverage.

##### 14. `packages/engine/src/theme.ts` & `packages/engine/src/json-guards.ts` (Create)
*   **Type / Scope**: Pure zero-dependency engine utilities.
*   **Proposed Changes**:
    *   `theme.ts`: Export `ENGINE_SCHEMA_VERSION = 5 as const`, WCAG-verified `DEFAULT_THEME` (`{ surface, ink, accent, secondary }`), pure contrast helpers moved from `apps/web/src/card-renderer.ts` (`parseHexRgb`, `toHexRgb`, `relativeLuminance`, `contrastRatio`, `selectReadableTextColor`), `resolveThemeTokens(theme?: ThemeTokens): ResolvedThemeTokens` (deriving concrete `#RRGGBB` `surfaceElevated`, `surfaceSunk`, `inkMuted`, `rule`, `cardSurface`, `statsBoxFill`), and `validateThemeContrast(theme: ResolvedThemeTokens): ThemeContrastViolation[]` (checking `ink` on `surface` and `cardSurface` `>= 4.5:1`, `accent` and `secondary` on `surface` `>= 3.0:1`).
    *   `json-guards.ts`: Extract shared `UNSAFE_KEYS` and `isRecord` helpers from `state-store.ts` for reuse by `state-store.ts` and `compendium-store.ts`.

##### 15. `packages/engine/src/state-store.ts` (Modify)
*   **Type / Scope**: Pure TS deterministic state store.
*   **Proposed Changes**:
    *   Use `ENGINE_SCHEMA_VERSION` (`5`) in `createInitialState()` and `isValidGameState()` (removing legacy v4 literals).
    *   In `createInitialState()`, roll any stat with `initialRange: [minInt, maxInt]` via a pure 32-bit FNV-1a hash of `(seed, stat.id)` mapped into `[minInt, maxInt]` (consuming zero `rngState`); initialize `focusTicks: 0`, `ticksSinceLastStorylet: 0`, and `activeFocusId: globalChunk.focusLoop.defaultFocusId` only when `globalChunk.focusLoop` is defined.
    *   Extract shared `advanceClock(draft, timeCost, ticksPerPhase)` so storylets and focus ticks roll `tick` into `phase` and reset `phaseActionCounts` identically.
    *   Handle `stat_set` in `applyEffects()` with `[min, max]` clamping; update `projectTurnDelta(diffLog, globalChunk)` so both `stat_set` and `stat_delta` omit `badge`/`hidden` stats from `TurnDelta.stats`.
    *   Validate optional `focusTicks`, `ticksSinceLastStorylet`, and `activeFocusId` in `isValidGameState()` using `json-guards.ts`.

##### 16. `packages/engine/src/focus-reducer.ts` (Create)
*   **Type / Scope**: Pure TS two-stage deterministic Focus Auto-Tick pipeline.
*   **Proposed Changes**:
    *   Export `reconcileActiveFocus(state, globalChunk): string | undefined` selecting the first eligible mode in `focusLoop.modes[]` (falling back to unconditional `defaultFocusId`) whenever `activeFocusId` is missing or its `condition` is false.
    *   Export Stage 1 `advanceFocusTick(state, focusId, globalChunk): FocusAdvanceResult` (`ok: false, reason: "no_focus_loop" | "game_over" | "storylet_active" | "unknown_focus" | "focus_condition_failed"` or `ok: true, candidateState, journalEntry, triggeredEnding?, turnDelta`): applies `focusMode.effects`, calls `advanceClock()`, increments `focusTicks` and `ticksSinceLastStorylet` (never `turn`), selects `logKey` via FNV-1a 32-bit hash of `(seed, nextFocusTicks, focusId)`, evaluates `evaluateEnding()`, and triggers `getFallbackEnding(globalChunk)` if `phase > globalChunk.maxPhase` with no matching ending.
    *   Export Stage 2 `resolveFocusInterrupt(candidateState, focusId, globalChunk, loadedStorylets, rng): FocusInterruptResult` (`state`, `interrupted: boolean`, `storyletId?: string`): scans eligible `isBeatCheckpoint: true` storylets first (zero interrupt-roll RNG), else checks `minTicksBetweenInterrupts` / `maxTicksWithoutInterrupt` + `rng.nextFloat() < effectiveInterruptChance` against non-beat storylets (staying in focus-idle on empty pool), resets `ticksSinceLastStorylet = 0` on bind, and reconciles `activeFocusId`.

##### 17. `packages/engine/src/cast-resolver.ts`, `packages/engine/src/npc-availability.ts` (Create) & `packages/engine/src/command-reducer.ts` (Modify)
*   **Type / Scope**: Cycle-free NPC availability and off-storylet command reducer.
*   **Proposed Changes**:
    *   Keep `findMatchingNpcs(state, filter)` in `cast-resolver.ts` global (zero import of `predicate-eval.ts`) so `predicate-eval.ts` `npc_exists` remains cross-era and cycle-free.
    *   Create `packages/engine/src/npc-availability.ts` importing both `cast-resolver.ts` and `predicate-eval.ts`, exporting `isNpcAvailable(npc, state, castConfig)` and `findAvailableMatchingNpcs(state, filter, castConfig)` (respecting explicit `filter.status`).
    *   In `command-reducer.ts`, permit off-storylet commands when `globalChunk.focusLoop` is defined and `currentStorylet === null` (skipping only the `currentStorylet` softlock guard), enforce `isNpcAvailable` on `cast_action`, `gift_item`, `resolveNpcTarget`, and `softlock_guard` (`"npc_unavailable"`), enforce `item.useCondition` on `use_item` (`"use_condition_failed"`), check `phase > maxPhase` fallback termination, and reconcile `activeFocusId` after mutation.

##### 18. `packages/engine/src/matcher.ts` (Modify)
*   **Type / Scope**: Pure TS storylet, ending, archetype, and milestone evaluator.
*   **Proposed Changes**:
    *   Accept optional `castConfig?: CastConfig` in `selectNextStorylet()` and new `selectBeatCheckpointOnly(state, storylets, rng, castConfig?)` using `findAvailableMatchingNpcs()` for `targetNpc` binding.
    *   Upgrade `selectTopMilestones(milestoneIds, limit = 3, catalog?)` with exact deterministic tie-breakers: default `priority = 0`, lowest `priority` (earliest earned tie-break) per `era ?? "_default"`, top `limit` buckets by lowest winning `priority` (earliest earned tie-break) when `> limit` eras exist, backfill by lowest `priority` then most recent, returning IDs in chronological earned order.

##### 19. `packages/engine/src/compendium-store.ts` (Create)
*   **Type / Scope**: Pure TS client Compendium & Past-Lives persistence module.
*   **Proposed Changes**: Export `getCompendiumKey(slug)` (`zerostory:compendium:${slug}`), `loadCompendium(storage, slug)` (partial-salvage sanitizer reusing `json-guards.ts`), `recordCompletedRun(storage, slug, summary)` (fresh read-sanitize-merge-write, FIFO cap `20` on `memorialLog`, union merge on unlock sets capped at `256`, deduplicating against `memorialLog[0]` completion signature `(seed, endingId, finalPhase, finalTurn, choiceTraceLength)`), and `projectCompendiumView(compendium, globalChunk, loader): CompendiumView` (filtering unknown IDs at render time, masking locked `secret: true` entries as `???` while counting them in the visible denominator, resolving optional `.hint` keys for locked non-secret entries, and re-deriving past-life persona display from `entry.seed` in active locale).

##### 20. `packages/engine/src/chunk-loader.ts` (Modify — Track 1 part)
*   **Type / Scope**: Pure TS World Pack loader.
*   **Proposed Changes**: Update `assertWorldManifest` and `assertGlobalChunk` to validate `ENGINE_SCHEMA_VERSION` (`5`), required `slug`, optional `theme`, and required `milestones[]`.

##### 21. `packages/engine/src/session.ts`, `packages/engine/src/index.ts`, `packages/engine/tests/engine.test.ts` & `packages/engine/tests/fixtures/mini-island/{manifest,chunks/global}.json` (Modify)
*   **Type / Scope**: Core session orchestrator, exports, fixtures & unit tests.
*   **Proposed Changes**:
    *   Add `inFlight` async mutex across `init`, `reset`, `choose`, `tickFocus`, and `dispatchOffStorylet`.
    *   Add `resolveStatPresentation(def, state)` and `resolveTheme(globalChunk, state)` (returning `ResolvedThemeTokens`).
    *   Implement `tickFocus(focusId)` executing Stage 1 `advanceFocusTick()` → transactional `await ensureChunksForState(candidateState)` → Stage 2 `resolveFocusInterrupt()`, appending `journalEntry` to an in-memory ring buffer (`maxJournalEntries`, default `30`), and committing `this.state` only on success.
    *   Implement fresh-start opening `isBeatCheckpoint` check (fallback focus-idle), idempotent idle-focus restore without mutating `rngState`, `canRestoreStorylet()` check against `isNpcAvailable()`, `phase > maxPhase` fallback termination in `choose()`, and `reconcileActiveFocus()` after `choose()`.
    *   Record terminal run completions via `compendium-store` guarded by an in-memory `recordedTerminalRun` flag + `memorialLog[0]` signature (accepting optional `now?: number` defaulting to `0` for `endedAt`; returning empty unlocked `CompendiumView` when `storage` is omitted).
    *   Partition view contracts cleanly: `StatView` (`displayMode`), `ResultCardPayload` (`seed`, `archetypeId`, `milestoneIds`, `stamps`, `theme: ResolvedThemeTokens`, `displayMode`-filtered `stats`), `SessionView` (`theme: ResolvedThemeTokens`, `focusModes`, `activeFocusId`, `journal`, `compendium: CompendiumView`, focus-idle `bgUrl`/`audioUrl` fallbacks).
    *   Re-export `theme.ts`, `focus-reducer.ts`, `npc-availability.ts`, and `compendium-store.ts` in `index.ts`. Migrate `mini-island/{manifest,chunks/global}.json` to v5 and add unit tests asserting `ENGINE_SCHEMA_VERSION === SCHEMA_VERSION` plus full coverage of Track 1 engine behaviors.

##### 22. `packages/harness/src/static-validator.ts` & `packages/harness/src/i18n-qa.ts` (Modify — Track 1 part)
*   **Type / Scope**: Static world validator, inspect analyzer & i18n QA.
*   **Proposed Changes**:
    *   `static-validator.ts`: Validate `stat_set` in `collectEffectRefs` and `inspectEntity` (unknown stat `error`, out-of-bounds `STAT_SET_OUT_OF_BOUNDS` `warning`), validate bare `milestoneId` in `add_milestone` (`UNKNOWN_MILESTONE_ID` `error`), validate all new predicate surfaces (`labelRules`, `themeRules`, `stampRules`, `availableCondition`, `useCondition`, `focusModes`) forbidding `$active` (`OFF_STORYLET_ACTIVE_NPC_FORBIDDEN` `error`), register `focusModes` producers/consumers in `inspectEntity`, enforce `THEME_CONTRAST_LOW` (`error`) via `validateThemeContrast(resolveThemeTokens(t))` on `world.theme` and every `themeRules[]` entry, and enforce `NO_UNCONDITIONAL_FOCUS_MODE` (`error`: `defaultFocusId` must exist with `condition === undefined`) plus `focusLoop` tag validation.
    *   `i18n-qa.ts`: Add `card.stamp.` and `.hint` to `isShortLabelKey` — explicitly **excluding** `focus.` so `focus.<modeId>.log.<index>` prose remains under Thai script-ratio QA (`focus.<modeId>.label` already matches `.label`).

##### 23. `packages/harness/src/monte-carlo.ts`, `packages/harness/src/transcript.ts`, `packages/harness/src/report-html.ts`, `packages/cli/src/commands/simulate.ts` & `packages/harness/tests/harness.test.ts` (Modify)
*   **Type / Scope**: Monte Carlo simulator, Markdown transcript renderer, HTML heatmap, CLI output & tests.
*   **Proposed Changes**:
    *   `monte-carlo.ts`: Compose Stage 1 `advanceFocusTick()` → sync chunk hydration → Stage 2 `resolveFocusInterrupt()` in `replayChoiceTrace`, `replayRun`, and `runMonteCarlo`; parse `focus:<focusId>` tokens; pass `globalChunk.cast` into `selectNextStorylet` / `selectBeatCheckpointOnly`; prune unavailable NPCs (`isNpcAvailable`) and failing `useCondition` items before probing. Split caps into `maxStoryletTurns = 100` (keeping `maxTurns` alias) and `maxFocusTicks = 240` (`FOCUS_TICK_BUDGET_EXCEEDED` increments `softLockCount` as an error). Score `stat_set` as `effect.value - currentVal` and `axis_delta` by strategy preference; implement sticky focus horizon `min(3 ticks, end of phase)` (breaking early if invalidated or health critical) across all 5 strategies (`random` uniform, `greedy` max positive stat sum, `reckless` max risk/reward, `cautious` max survival/health, `explorer` least-visited eligible mode). Expose `archetypeCoverage` / `milestoneCoverage` (`Record<string, { hits: number; share: number; secret: boolean }>`) and `focusVisits` (`Record<string, number>`).
    *   `transcript.ts`: Handle `step.kind === "focus_tick"` cleanly in `renderLocaleTranscript()`.
    *   `report-html.ts`, `simulate.ts`, `apps/studio/server/routes.ts` (`POST /api/projects/:slug/simulate`), & `harness.test.ts`: Surface new coverage metrics and test all Track 1 diagnostics and focus traces.

##### 24. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte`, `apps/studio/ui/src/lib/components/CharacterRigPreview.svelte` & `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte` (Modify)
*   **Type / Scope**: Studio Svelte UI v3/v5 compatibility.
*   **Proposed Changes**:
    *   `recipe/+page.svelte`: Replace `draft.palette` controls with 4 optional `draft.theme` hex color inputs (`surface`, `ink`, `accent`, `secondary`).
    *   `CharacterRigPreview.svelte`: Update `simState` literal to `SCHEMA_VERSION = 5`.
    *   `preview/+page.svelte`: Update stale `manifest.schemaVersion < 4` check and rebuild prompt copy to `5`.

##### 25. `apps/web/build.ts`, `apps/web/src/styles.css`, `apps/web/src/card-renderer.ts`, `apps/web/src/audio-player.ts`, `apps/web/src/main.ts` & `apps/web/tests/smoke.test.ts` (Modify — Track 1 part)
*   **Type / Scope**: Mobile 9:16 web shell, 1080×1920 Canvas Result Card, build guard & Playwright E2E smoke tests.
*   **Proposed Changes**:
    *   `build.ts`: Retain `MAX_SHELL_GZIP_BYTES = 1024 * 1024`, pass `metafile: true` to `Bun.build()`, and fail the build if any key in `buildResult.metafile.inputs` resolves inside `zod`.
    *   `styles.css`: Replace hardcoded light-paper tokens (`--ink`, `--paper-elevated`, `--paper-sunk`, `#fffdf8` hover) with resolved `ResolvedThemeTokens` CSS custom properties; add compact Focus bar, newest-first journal feed, in-app `?seed=` confirmation modal, and Dossier Compendium drawer styles verified at `360×640` in `th` and `en`.
    *   `card-renderer.ts`: Import contrast helpers from `@zerostory/engine` (removing local duplicate helpers and removing `normalizeCardSurface()`'s luminance-darkening loop so light parchment themes stay light); render resolved `theme`, `stamps[]` at `y = 1136` above title (keeping title/milestones/stats cleanly inside `1084..1860`, clear of the `168×168` character rig at `(848, 996)`), `displayMode`-filtered stats with `maxWidth = colW - 32`, localized ending categories via `uiLabels`, and `#${payload.seed}` footer.
    *   `audio-player.ts`: Support focus-idle BGM fallback and per-tick `FocusMode.sfxTag`.
    *   `main.ts`:
        *   Implement chained `setTimeout` + monotonic `timerEpoch` + auto-resume `desiredSpeed` after `choose()` (min `2000ms` grace delay) + auto-pause matrix (`isGameOver`, tab switch, modal/drawer open, `visibilitychange`, `pagehide`, network error).
        *   Mount 2 stable Story containers (Media Stage updated only on `bgUrl`/rig-layer URL diff + clean sheet re-render).
        *   Render `badge` stats, `data-focus-mode` / `data-focus-speed` / `data-focus-step` attributes, Dossier/Ending Compendium sub-view (`???` masking in text + ARIA, localized `.hint` lines on locked non-secret entries), empty-Cast notice, and generic `ui.item.unavailable` on disabled items.
        *   Route all remaining English chrome through explicit `uiLabels` keys (`ui.ending.rescue`, `ui.ending.secret`, `ui.ending.death`, `ui.item.unavailable`, `ui.cast.empty`, `ui.focus.step`, `ui.focus.pause`, `ui.focus.slow`, `ui.focus.normal`, `ui.focus.fast`, `ui.compendium.title`, `ui.compendium.endings`, `ui.compendium.archetypes`, `ui.compendium.milestones`, `ui.compendium.memorial`, `ui.compendium.lockedSecret`, `ui.seed.promptTitle`, `ui.seed.promptBody`, `ui.seed.confirm`, `ui.seed.cancel`, `ui.card.seedPrefix`).
    *   `smoke.test.ts`: Update the `normalizeCardSurface` unit test to test `resolveThemeTokens`/`validateThemeContrast`; add Playwright `page.clock.install()` + `page.clock.runFor()` E2E tests for Focus Auto-Tick (`data-focus-*`), `?seed=` in-app overwrite modal vs same-seed reload + `?lang=` preservation, multi-run Compendium persistence + `???` masking + live `TH ↔ EN` switching, and `360×640` Thai overflow checks.

##### 26. `skills/zerostory/SKILL.md`, `.agents/skills/zerostory/SKILL.md`, `.agents/skills/ui/SKILL.md`, `worlds/lighthouse-test/{world.json,locales/th/global.json,.zerostory-i18n/th.lock.json}` & `worlds/island-7-days/{world.json,locales/th/global.json,.zerostory-i18n/th.lock.json}` (Modify)
*   **Type / Scope**: Agent documentation and in-repo reference worlds.
*   **Proposed Changes**: Update `skills/zerostory/SKILL.md` for v3/v5, sync `.agents/skills/zerostory/SKILL.md` via `bun run zerostory skills install --harness agents --force --json`, update `.agents/skills/ui/SKILL.md` (removing stale `< 20 KB` cap and v1 `@zerostory/forge` references), and migrate both reference worlds (plus their Thai overlays and lockfiles for any added `uiLabels`) to `sourceSchemaVersion: 3` with named `theme` tokens and bare `milestoneId` effects.

---

### Verification Plan

*   **Track 0 Gates (before starting Track 1)**:
    *   `git check-ignore -v worlds/siam-chronos-local` exits `0` and `git status --short` omits `worlds/*-local` symlinks.
    *   `bun run typecheck && bun run lint && bun test` exits `0` (covering `fs-security.test.ts` interior symlink rejection, `apps/studio/tests/server.test.ts` symlink discovery + canonical-path locking, `cli.test.ts` symlinked world commands, Thai-default `i18n-qa`/`dedup`, and `getAllLoadedStorylets` prefetch isolation).
*   **Track 1 Gates (ZeroStory v3/v5 release)**:
    *   Static typing, lint & unit tests: `bun run typecheck && bun run lint && bun test` (exit `0`, including `svelte-check`, `ENGINE_SCHEMA_VERSION === SCHEMA_VERSION`, two-stage focus pipeline, `initialRange`, `isNpcAvailable`, `selectTopMilestones`, and `compendium-store`).
    *   Package, Studio & Web builds (verifying zero bundled `zod` via metafile): `bun run build:packages && bun run build:studio && bun run build:web` (exit `0`).
    *   Reference world validation, i18n parity & rebuild (required before `smoke:web`):
        *   `bun run zerostory validate worlds/lighthouse-test --strict --json && bun run zerostory i18n diff worlds/lighthouse-test --all-locales --json && bun run zerostory build worlds/lighthouse-test --strict --json` (exit `0`).
        *   `bun run zerostory validate worlds/island-7-days --strict --json && bun run zerostory i18n diff worlds/island-7-days --all-locales --json && bun run zerostory build worlds/island-7-days --strict --json` (exit `0`).
    *   E2E browser verification: `bun run smoke:web` (exit `0` across `360×640` & `390×844` in `th` and `en`, covering Focus Auto-Tick via `page.clock`, `?seed=` in-app confirmation modal + `?lang=` preservation, Compendium `???` masking + hints + live `TH ↔ EN` switching, and WCAG light/dark theme rendering).

--------------------------------------------------------------------------------

*Drafted and resolved with EGM*
