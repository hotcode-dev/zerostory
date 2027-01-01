---
type: "Reference"
title: "Engine Runtime: Schema and Game Session"
description: "@zerostory/engine is a zero-runtime-dependency TypeScript game runtime with @zerostory/schema as the single Zod source of truth; GameSession serializes every mutating turn under a promise-chain mutex. Covers session init/hydration, choose and off-storylet dispatch, terminal-state finalization, deterministic seeded-RNG replay, storylet matching, the focus auto-tick loop, state-store persistence with prototype-pollution guards, the run-archive store, and slide/card projection primitives."
tags: [engine, runtime, game-session, schema, determinism, rng, storylet-matching, focus-loop, state-store, persistence]
verified:
  - by: openwiki/0.9.0
    at: 2027-01-01T06:27:13.944Z
sources:
  - id: openwiki-source-72d6773b0ee2f55fb7172cc3
    resource: repo://packages/engine/src/autopilot.ts
  - id: openwiki-source-81048b789a4aaf5a7a1b2bfa
    resource: repo://packages/engine/src/cohort.ts
  - id: openwiki-source-9555754335cdecba4860e754
    resource: repo://packages/engine/src/compendium-store.ts
  - id: openwiki-source-2ea42eae6ecae88539045e9b
    resource: repo://packages/engine/src/daily-seed.ts
  - id: openwiki-source-01dea87ad2459270d06242be
    resource: repo://packages/engine/src/focus-reducer.ts
  - id: openwiki-source-d605ed8948407b2d352263be
    resource: repo://packages/engine/src/json-guards.ts
  - id: openwiki-source-a5bb4bee425e41f5bf50ecee
    resource: repo://packages/engine/src/matcher.ts
  - id: openwiki-source-dd1f60980fa2cac7c959faa7
    resource: repo://packages/engine/src/rng.ts
  - id: openwiki-source-4bbdc73b9b2a7be5e61ea203
    resource: repo://packages/engine/src/run-archive-store.ts
  - id: openwiki-source-094dc5e3a6a79670aa73ef2e
    resource: repo://packages/engine/src/run-projection.ts
  - id: openwiki-source-f1c464dcb3ee1a862882c7ba
    resource: repo://packages/engine/src/session.ts
  - id: openwiki-source-e9e6820dcda0b51712a8f5e0
    resource: repo://packages/engine/src/state-store.ts
  - id: openwiki-source-21984faa7f0ddb512f67d459
    resource: repo://packages/schema/src/index.ts
  - id: openwiki-source-6d8155230146b2fbda9e25e5
    resource: repo://packages/schema/src/source.ts
  - id: openwiki-source-0ec4f7a4727350c93c486420
    resource: repo://packages/schema/src/world.ts
generated: { by: "hermes", at: "2027-01-01T06:27:13.944Z" }
---


# Engine Runtime: Schema and Game Session

`@zerostory/engine` is a pure TypeScript runtime with **zero runtime dependencies** — `@zerostory/schema` is an optional peer dependency used only for types at build time (repo://packages/engine/package.json#L17-L27).

## Schema: Single Source of Truth

`@zerostory/schema` exports every Zod schema for world source, compiled runtime, and CLI contracts, plus `SCHEMA_REGISTRY` mapping the seven exportable schema keys (`world`, `storylet`, `locale`, `identity`, `manifest`, `diagnostics`, `envelope`) used by `zerostory schema` (repo://packages/schema/src/index.ts#L22-L30). Version constants are pinned in three places: `SOURCE_SCHEMA_VERSION = 3` for author-facing source files (repo://packages/schema/src/source.ts#L19), `SCHEMA_VERSION = 5` for the compiled runtime (repo://packages/schema/src/world.ts#L17), and `ENGINE_SCHEMA_VERSION = 5` (repo://packages/engine/src/constants.ts#L1). Key schemas: `WorldSourceConfigSchema` (world.json, repo://packages/schema/src/source.ts#L218), `StoryletSourceSchema` (repo://packages/schema/src/source.ts#L312), `LocaleChunkSchema` (flat key→string record, repo://packages/schema/src/source.ts#L331), `WorldManifestSchema` / `GlobalChunkSchema` / `StoryletChunkSchema` (repo://packages/schema/src/world.ts#L214-L289), and `GameStateSchema` (repo://packages/schema/src/state.ts#L14).

## Session Lifecycle

`createGameSession({ packUrl, fetcher, router, seed, dailyDate, preferredLocale, savedState, storage, now })` builds a `ChunkLoader` over a fetcher, constructs a `GameSession`, runs `session.init(savedState)`, and returns `{ session, view }` (repo://packages/engine/src/session.ts#L369-L386). Every mutating method (`init`, `reset`, `choose`, `tickFocus`, `dispatchOffStorylet`, `switchLocale`) runs inside `withLock`, a promise-chain mutex that serializes concurrent turns (repo://packages/engine/src/session.ts#L421-L428).

**Init / hydration** (repo://packages/engine/src/session.ts#L755-L909): the loader fetches `manifest.json` + `chunks/global.json`; saved state comes from the argument or `StateStorage` under the save key `zerostory:save:<slug>` (repo://packages/engine/src/state-store.ts#L160-L162). `deserializeState` classifies hydration as `fresh`, `restored`, `reset_world_changed` (saved `schemaVersion` or `worldHash` differs from the loaded global chunk → fresh state), or `invalid` (repo://packages/engine/src/state-store.ts#L1039-L1085). A fresh state rolls a persona from the optional identity pool using the session seed and seeds the birth chronicle entry.

**choose(input)** (repo://packages/engine/src/session.ts#L941-L1019): routes the player input through an `ActionRouter` (default `DeterministicButtonRouter`); a `deflect` result only updates outcome text. Otherwise `applyEffects` produces the next state plus a diff log, `projectTurnDelta` renders it for the UI (hiding `badge`/`hidden` stats), the choice is recorded in the life chronicle, and endings are evaluated: `evaluateEnding` walks `globalChunk.endings` sorted by priority (matching `mortalityEndingId` or trigger predicate), falling back to `getFallbackEnding` when `phase > maxPhase` or no storylet matches (repo://packages/engine/src/matcher.ts#L29-L51). Terminal states go through the shared `enterTerminalState` finalize (repo://packages/engine/src/session.ts#L672-L685), which strips active-storylet fields, commits the ending, records the run in the compendium and run archive exactly once, and persists. Non-terminal turns hydrate chunks via `loader.ensureChunksForState` and open the next storylet via the shared `openStoryletForTurn` tail (repo://packages/engine/src/session.ts#L710-L753).

**dispatchOffStorylet(command)** applies off-storylet mutations (item use, cast actions) under per-phase budgets — `DEFAULT_MAX_ITEM_ACTIONS_PER_PHASE = 4` (repo://packages/engine/src/command-reducer.ts#L16-L73).

## Determinism

`SeededRNG` is a 32-bit integer-state PRNG (`state = (state + 0x6d2b79f5) | 0` + imul mixing) offering `nextFloat`, `nextInt`, and `pickWeighted` (repo://packages/engine/src/rng.ts#L6-L62). The RNG state is **persisted inside `GameState.rngState`**, and every selection re-hydrates via `SeededRNG.fromState(state.rngState)` — so a seed plus the same inputs replay identically. `defaultSeed` falls back to `1`. `deriveDailySeed(slug, dateStr)` hashes `zerostory:daily:v1:<slug>:<YYYY-MM-DD>` (canonical `fnv1a32`, repo://packages/engine/src/rng.ts#L12-L18) into a positive 31-bit integer for daily-seed worlds (repo://packages/engine/src/daily-seed.ts#L28-L37).

## Storylet Matching

`selectNextStorylet` (repo://packages/engine/src/matcher.ts#L406-L441) collects predicate-eligible storylets (with NPC availability via `cast` config), splits the ready pool, then prefers `isBeatCheckpoint` storylets; otherwise it picks with `rng.pickWeighted` using `computeEffectiveStoryletWeight` (base weight + `itemStoryletBoost` + NPC-context modifiers). An empty eligible pool yields `storylet: null`, which the session turns into the fallback ending. `evaluateArchetype` and `selectTopMilestones` drive badge/milestone presentation.

## Focus Auto-Tick Loop

When `globalChunk.focusLoop` exists, `choose` no longer selects storylets directly; instead `tickFocus(focusId?)` drives a two-stage transaction (repo://packages/engine/src/session.ts#L1021-L1117):

1. **Stage 1 — pure tick**: `advanceFocusTick` rejects with `no_focus_loop`, `game_over`, `storylet_active`, `unknown_focus`, or `focus_condition_failed`; otherwise it applies the focus mode's effects plus per-quantity `passiveEffects` of owned items, advances the clock by `mode.timeCost` against `ticksPerPhase`, ages the character by `yearsPerTick` per tick, and checks for triggered endings (repo://packages/engine/src/focus-reducer.ts#L72-L139).
2. **Hydration boundary**: `ensureChunksForState` — transactional; on network failure the state remains untouched.
3. **Stage 2 — pure interrupt resolution**: `resolveFocusInterrupt` may interrupt the tick with a storylet using the seeded RNG.

`reconcileActiveFocus` keeps the current focus mode while its condition holds, else falls to the first eligible mode, else `defaultFocusId` (repo://packages/engine/src/focus-reducer.ts#L46-L70).

## State Store and Persistence

`createInitialState` (repo://packages/engine/src/state-store.ts#L295) builds stats/axes/inventory/flags/milestones/phase counters from the global chunk; `applyEffects` (repo://packages/engine/src/state-store.ts#L705) and `applyOffStoryletMutation` (repo://packages/engine/src/state-store.ts#L594) are the only mutation paths. `serializeState` is plain `JSON.stringify` (repo://packages/engine/src/state-store.ts#L876-L878); `isValidGameState` rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`) via `UNSAFE_KEYS` (repo://packages/engine/src/json-guards.ts#L1-L12). Item stacks default to 99, or 1 for `keepsake` kind (repo://packages/engine/src/state-store.ts#L158-L163).

## Run Archive and Projection

`run-archive-store.ts` persists capped, sanitized run history through `StateStorage`: version constants `RUN_ARCHIVE_VERSION`/`RUN_DRAFT_VERSION = 1` and caps `MAX_ARCHIVED_RUNS = 20`, `MAX_SLIDES_PER_RUN = 40`, `MAX_ARCHIVED_FLAGS = 64`, `MAX_ARCHIVED_CHUNK_IDS = 32`, `MAX_RUN_ARCHIVE_BYTES = 262144` (repo://packages/engine/src/run-archive-store.ts#L6-L12). Records live under `zerostory:run-archives:<slug>` / `zerostory:run-draft:<slug>` (repo://packages/engine/src/run-archive-store.ts#L98-L104); `loadRunArchives`, `recordRunArchive`, `findRunArchive`, and the draft trio `loadRunDraft`/`saveRunDraft`/`clearRunDraft` sanitize on read and cap on write (repo://packages/engine/src/run-archive-store.ts#L318-L504).

`run-projection.ts` projects session and archived-run state into UI-facing shapes: `projectRunSlides`, `slidesToChronicleEntries`, `projectArchivedRun`, `projectMemorialRun`, `toShareCardSnapshot`, and `extractStatTransitions` (repo://packages/engine/src/run-projection.ts#L196-L749). `GameSession` records archived runs at terminal transitions inside `enterTerminalState` → `recordTerminalRun` (repo://packages/engine/src/session.ts#L647-L685) and exposes `getArchivedRuns` / `projectPastRun` (repo://packages/engine/src/session.ts#L1177-L1193).

## Subsystems

| Module | Responsibility |
| --- | --- |
| `cast-resolver` | Initial cast roll, NPC spawn from templates, living-NPC counts, archive cap 32 (repo://packages/engine/src/cast-resolver.ts#L54-L156) |
| `character-resolver` | Layered character rigs, deterministic per-game/per-NPC seeds, asset path resolution (repo://packages/engine/src/character-resolver.ts#L36-L108) |
| `identity-resolver` | Persona index rolls and localized persona views from the identity pool (repo://packages/engine/src/identity-resolver.ts#L25-L97) |
| `compendium-store` | Versioned cross-run compendium: 256 unlocks, 20 memorial log entries, `recordCompletedRun` (repo://packages/engine/src/compendium-store.ts#L8-L51) |
| `chronicle` | Life chronicle entries: birth, choice, milestone, era, career, ending (repo://packages/engine/src/chronicle.ts#L1-L3) |
| `autopilot` | Four personalities (balanced/cautious/reckless/greedy) choosing actions for simulation (repo://packages/engine/src/autopilot.ts#L5-L73) |
| `cohort` | Parallel-life comparison: sibling seeds, deterministic life simulation, percentile summaries (repo://packages/engine/src/cohort.ts#L47-L160) |
| `age` | Age clamping, initial roll, mortality chance and natural mortality rolls (repo://packages/engine/src/age.ts#L12-L59) |
| `npc-availability` | NPC availability filters and target resolution against cast config (repo://packages/engine/src/npc-availability.ts#L5-L20) |
| `predicate-eval` | Pure predicate evaluation over GameState (repo://packages/engine/src/predicate-eval.ts#L24) |
| `chunk-loader` | Fetches/caches manifest, global chunk, storylet chunks, locales, identity pool, assets; `ChunkLoadError` on failure (repo://packages/engine/src/chunk-loader.ts#L105-L152) |
| `run-archive-store` | Versioned run archive + draft persistence via StateStorage; capped and sanitized (repo://packages/engine/src/run-archive-store.ts#L6-L12) |
| `run-projection` | Slide/card/chronicle projection from session state and archived runs (repo://packages/engine/src/run-projection.ts#L196-L749) |
| `router` | `DeterministicButtonRouter` — the default action router (repo://packages/engine/src/router.ts#L11) |
