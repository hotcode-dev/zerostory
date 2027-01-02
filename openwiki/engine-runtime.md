---
type: "Reference"
title: "Engine Runtime: Schema and Game Session"
description: "@zerostory/engine is a TypeScript game runtime whose only runtime dependency is @zerostory/schema — the single Zod source of truth; GameSession serializes every mutating turn under a promise-chain mutex. Covers session init/hydration, choose and off-storylet dispatch, terminal-state finalization, deterministic seeded-RNG replay, storylet matching, the focus auto-tick loop, state-store persistence with prototype-pollution guards, the run archive with shared run-completion validation, and slide/card projection primitives."
tags: [engine, runtime, game-session, schema, determinism, rng, storylet-matching, focus-loop, state-store, persistence]
verified:
  - by: openwiki/0.9.0
    at: 2027-01-02T06:27:14.241Z
sources:
  - id: openwiki-source-a038f25a99dd9c7512d4a006
    resource: repo://packages/engine/package.json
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
  - id: openwiki-source-47db8ab555df91361739a053
    resource: repo://packages/engine/src/index.ts
  - id: openwiki-source-d605ed8948407b2d352263be
    resource: repo://packages/engine/src/json-guards.ts
  - id: openwiki-source-a5bb4bee425e41f5bf50ecee
    resource: repo://packages/engine/src/matcher.ts
  - id: openwiki-source-dd1f60980fa2cac7c959faa7
    resource: repo://packages/engine/src/rng.ts
  - id: openwiki-source-4bbdc73b9b2a7be5e61ea203
    resource: repo://packages/engine/src/run-archive-store.ts
  - id: openwiki-source-00818f6e0cbd7cdc699f5044
    resource: repo://packages/engine/src/run-completion.ts
  - id: openwiki-source-094dc5e3a6a79670aa73ef2e
    resource: repo://packages/engine/src/run-projection.ts
  - id: openwiki-source-f1c464dcb3ee1a862882c7ba
    resource: repo://packages/engine/src/session.ts
  - id: openwiki-source-e9e6820dcda0b51712a8f5e0
    resource: repo://packages/engine/src/state-store.ts
  - id: openwiki-source-f56bb390ed5ad61c0aac84ff
    resource: repo://packages/engine/tests/schema-runtime-import.test.ts
  - id: openwiki-source-21984faa7f0ddb512f67d459
    resource: repo://packages/schema/src/index.ts
  - id: openwiki-source-6d8155230146b2fbda9e25e5
    resource: repo://packages/schema/src/source.ts
  - id: openwiki-source-0ec4f7a4727350c93c486420
    resource: repo://packages/schema/src/world.ts
generated: { by: "hermes", at: "2027-01-02T06:27:14.241Z" }
---


# Engine Runtime: Schema and Game Session

`@zerostory/engine` is a pure TypeScript runtime whose only runtime dependency is `@zerostory/schema` (`workspace:*`) — hardened from an optional peer dependency so runtime value imports (e.g. `SCHEMA_VERSION`) resolve deterministically in CI (repo://packages/engine/package.json#L17-L19, repo://packages/engine/tests/schema-runtime-import.test.ts#L1-L16).

## Schema: Single Source of Truth

`@zerostory/schema` exports every Zod schema for world source, compiled runtime, and CLI contracts, plus `SCHEMA_REGISTRY` mapping the seven exportable schema keys (`world`, `storylet`, `locale`, `identity`, `manifest`, `diagnostics`, `envelope`) used by `zerostory schema` (repo://packages/schema/src/index.ts#L22-L30). Version constants are pinned in three places: `SOURCE_SCHEMA_VERSION = 3` for author-facing source files (repo://packages/schema/src/source.ts#L21), `SCHEMA_VERSION = 5` for the compiled runtime (repo://packages/schema/src/world.ts#L18), and `ENGINE_SCHEMA_VERSION = 5` (repo://packages/engine/src/constants.ts#L1). Key schemas: `WorldSourceConfigSchema` (world.json, repo://packages/schema/src/source.ts#L143), `StoryletSourceSchema` (repo://packages/schema/src/source.ts#L237), `LocaleChunkSchema` (flat key→string record, repo://packages/schema/src/source.ts#L256), `WorldManifestSchema` / `GlobalChunkSchema` / `StoryletChunkSchema` (repo://packages/schema/src/world.ts#L160-L268), and `GameStateSchema` (repo://packages/schema/src/state.ts#L14).

## Session Lifecycle

`createGameSession({ packUrl, fetcher, router, seed, dailyDate, preferredLocale, savedState, storage, now })` builds a `ChunkLoader` over a fetcher, constructs a `GameSession`, runs `session.init(savedState)`, and returns `{ session, view }` (repo://packages/engine/src/session.ts#L356-L379). Every mutating method (`init`, `reset`, `choose`, `tickFocus`, `dispatchOffStorylet`, `switchLocale`) runs inside `withLock`, a promise-chain mutex that serializes concurrent turns (repo://packages/engine/src/session.ts#L412-L420).

**Init / hydration** (repo://packages/engine/src/session.ts#L757-L902): the loader fetches `manifest.json` + `chunks/global.json`; saved state comes from the argument or `StateStorage` under the save key `zerostory:save:<slug>` (repo://packages/engine/src/state-store.ts#L219-L221). `deserializeState` classifies hydration as `fresh`, `restored`, `reset_world_changed` (saved `schemaVersion` or `worldHash` differs from the loaded global chunk → fresh state), or `invalid` (repo://packages/engine/src/state-store.ts#L1087-L1135). A fresh state rolls a persona from the optional identity pool using the session seed and seeds the birth chronicle entry.

**choose(input)** (repo://packages/engine/src/session.ts#L933-L1012): routes the player input through an `ActionRouter` (default `DeterministicButtonRouter`); a `deflect` result only updates outcome text. Otherwise `applyEffects` produces the next state plus a diff log, `projectTurnDelta` renders it for the UI (hiding `badge`/`hidden` stats), the choice is recorded in the life chronicle, and endings are evaluated: `evaluateEnding` walks `globalChunk.endings` sorted by priority (matching `mortalityEndingId` or trigger predicate), falling back to `getFallbackEnding` when `phase > maxPhase` or no storylet matches (repo://packages/engine/src/matcher.ts#L29-L51). Terminal states go through the shared `enterTerminalState` finalize (repo://packages/engine/src/session.ts#L663-L676), which strips active-storylet fields, commits the ending, records the run in the compendium and run archive exactly once, and persists. Non-terminal turns hydrate chunks via `loader.ensureChunksForState` and open the next storylet via the shared `openStoryletForTurn` tail (repo://packages/engine/src/session.ts#L701-L747).

**dispatchOffStorylet(command)** applies off-storylet mutations (item use, cast actions) under per-phase budgets — `DEFAULT_MAX_ITEM_ACTIONS_PER_PHASE = 4` (repo://packages/engine/src/command-reducer.ts#L19-L69).

## Determinism

`SeededRNG` is a 32-bit integer-state PRNG (`state = (state + 0x6d2b79f5) | 0` + imul mixing) offering `nextFloat`, `nextInt`, and `pickWeighted` (repo://packages/engine/src/rng.ts#L6-L62). The RNG state is **persisted inside `GameState.rngState`**, and every selection re-hydrates via `SeededRNG.fromState(state.rngState)` — so a seed plus the same inputs replay identically. `defaultSeed` falls back to `1`. `deriveDailySeed(slug, dateStr)` hashes `zerostory:daily:v1:<slug>:<YYYY-MM-DD>` (canonical `fnv1a32`, repo://packages/engine/src/rng.ts#L12-L18) into a positive 31-bit integer for daily-seed worlds (repo://packages/engine/src/daily-seed.ts#L28-L37).

## Storylet Matching

`selectNextStorylet` (repo://packages/engine/src/matcher.ts#L416-L441) collects predicate-eligible storylets (with NPC availability via `cast` config), splits the ready pool, then prefers `isBeatCheckpoint` storylets; otherwise it picks with `rng.pickWeighted` using `computeEffectiveStoryletWeight` (base weight + `itemStoryletBoost` + NPC-context modifiers). An empty eligible pool yields `storylet: null`, which the session turns into the fallback ending. `evaluateArchetype` and `selectTopMilestones` drive badge/milestone presentation.

## Focus Auto-Tick Loop

When `globalChunk.focusLoop` exists, `choose` no longer selects storylets directly; instead `tickFocus(focusId?)` drives a two-stage transaction (repo://packages/engine/src/session.ts#L1013-L1097):

1. **Stage 1 — pure tick**: `advanceFocusTick` rejects with `no_focus_loop`, `game_over`, `storylet_active`, `unknown_focus`, or `focus_condition_failed`; otherwise it applies the focus mode's effects plus per-quantity `passiveEffects` of owned items, advances the clock by `mode.timeCost` against `ticksPerPhase`, ages the character by `yearsPerTick` per tick, and checks for triggered endings (repo://packages/engine/src/focus-reducer.ts#L72-L182).
2. **Hydration boundary**: `ensureChunksForState` — transactional; on network failure the state remains untouched.
3. **Stage 2 — pure interrupt resolution**: `resolveFocusInterrupt` may interrupt the tick with a storylet using the seeded RNG.

`reconcileActiveFocus` keeps the current focus mode while its condition holds, else falls to the first eligible mode, else `defaultFocusId` (repo://packages/engine/src/focus-reducer.ts#L46-L71).

## State Store and Persistence

`createInitialState` (repo://packages/engine/src/state-store.ts#L349) builds stats/axes/inventory/flags/milestones/phase counters from the global chunk; `applyEffects` (repo://packages/engine/src/state-store.ts#L768) and `applyOffStoryletMutation` (repo://packages/engine/src/state-store.ts#L671) are the only mutation paths. `serializeState` is plain `JSON.stringify` (repo://packages/engine/src/state-store.ts#L925-L927); `isValidGameState` rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`) via `UNSAFE_KEYS` (repo://packages/engine/src/json-guards.ts#L1-L12). Item stacks default to 99, or 1 for `keepsake` kind (repo://packages/engine/src/state-store.ts#L212-L217).

## Run Archive and Projection

`run-archive-store.ts` persists capped, sanitized run history through `StateStorage`: version constants `RUN_ARCHIVE_VERSION`/`RUN_DRAFT_VERSION = 1` and caps `MAX_ARCHIVED_RUNS = 20`, `MAX_SLIDES_PER_RUN = 40`, `MAX_ARCHIVED_FLAGS = 64`, `MAX_ARCHIVED_CHUNK_IDS = 32`, `MAX_RUN_ARCHIVE_BYTES = 262144` (repo://packages/engine/src/run-archive-store.ts#L19-L25). Records live under `zerostory:run-archives:<slug>` / `zerostory:run-draft:<slug>` (repo://packages/engine/src/run-archive-store.ts#L101-L107); `loadRunArchives`, `recordRunArchive`, `findRunArchive`, and the draft trio `loadRunDraft`/`saveRunDraft`/`clearRunDraft` sanitize on read and cap on write (repo://packages/engine/src/run-archive-store.ts#L286-L450). The run-completion validation core shared by both persistence stores lives in `run-completion.ts`: `RunCompletionCore` (the 10 normalized fields both stores reconstruct from untrusted JSON), `CompletionSignature` (the 5-field dedup signature), `sanitizeRunCompletionCore`, `matchesCompletionSignature`, and the `loadStoredRunState` storage wrapper (repo://packages/engine/src/run-completion.ts#L16-L115).

`run-projection.ts` projects session and archived-run state into UI-facing shapes: `projectRunSlides`, `slidesToChronicleEntries`, `projectArchivedRun`, `projectMemorialRun`, `toShareCardSnapshot`, and `extractStatTransitions` (repo://packages/engine/src/run-projection.ts#L230-L724). `GameSession` records archived runs at terminal transitions inside `enterTerminalState` → `recordTerminalRun` (repo://packages/engine/src/session.ts#L589-L676) and exposes `getArchivedRuns` / `projectPastRun` (repo://packages/engine/src/session.ts#L1169-L1187).

## Subsystems

| Module | Responsibility |
| --- | --- |
| `cast-resolver` | Initial cast roll, NPC spawn from templates, living-NPC counts, archive cap 32 (repo://packages/engine/src/cast-resolver.ts#L54-L156) |
| `character-resolver` | Layered character rigs, deterministic per-game/per-NPC seeds, asset path resolution (repo://packages/engine/src/character-resolver.ts#L36-L108) |
| `identity-resolver` | Persona index rolls and localized persona views from the identity pool (repo://packages/engine/src/identity-resolver.ts#L25-L97) |
| `compendium-store` | Versioned cross-run compendium: 256 unlocks, 20 memorial log entries, `recordCompletedRun` (repo://packages/engine/src/compendium-store.ts#L14-L20, repo://packages/engine/src/compendium-store.ts#L162-L166) |
| `chronicle` | Life chronicle entries: birth, choice, milestone, era, career, ending (repo://packages/engine/src/chronicle.ts#L1-L3) |
| `autopilot` | Four personalities (balanced/cautious/reckless/greedy) choosing actions for simulation (repo://packages/engine/src/autopilot.ts#L5-L73) |
| `cohort` | Parallel-life comparison: sibling seeds, deterministic life simulation, percentile summaries (repo://packages/engine/src/cohort.ts#L47-L160) |
| `age` | Age clamping, initial roll, mortality chance and natural mortality rolls (repo://packages/engine/src/age.ts#L12-L59) |
| `npc-availability` | NPC availability filters and target resolution against cast config (repo://packages/engine/src/npc-availability.ts#L5-L20) |
| `predicate-eval` | Pure predicate evaluation over GameState (repo://packages/engine/src/predicate-eval.ts#L24) |
| `chunk-loader` | Fetches/caches manifest, global chunk, storylet chunks, locales, identity pool, assets; `ChunkLoadError` on failure (repo://packages/engine/src/chunk-loader.ts#L140-L165) |
| `run-archive-store` | Versioned run archive + draft persistence via StateStorage; capped and sanitized (repo://packages/engine/src/run-archive-store.ts#L19-L25) |
| `run-completion` | Shared run-completion validation core for both persistence stores: `RunCompletionCore`, `CompletionSignature`, `sanitizeRunCompletionCore`, `matchesCompletionSignature`, `loadStoredRunState` (repo://packages/engine/src/run-completion.ts#L16-L115) |
| `run-projection` | Slide/card/chronicle projection from session state and archived runs (repo://packages/engine/src/run-projection.ts#L230-L724) |
| `router` | `DeterministicButtonRouter` — the default action router (repo://packages/engine/src/router.ts#L11) |
