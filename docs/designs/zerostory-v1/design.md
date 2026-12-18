# ZeroStory v1: Local-First Build-Time LLM Storyteller Game Framework

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

ZeroStory v1 is an open-source (Apache 2.0), local-first storyteller game framework built with Bun and TypeScript. It shifts generative AI work from runtime to build time: a local OpenAI-compatible LLM (`qwen4-35B-A3B` on a DGX Spark) generates, verifies, and repairs a Quality-Based Narrative (QBN) storylet world, then compiles it into a static, chunked, lazy-loaded `9:16` mobile browser game that runs with zero backend and zero per-play token cost.

v1 will validate the framework with a reference game — **7-Day Deserted Island Survival** — a buttons-only, 3–5 minute mobile web game (20–35 turns, 120–180 storylets, 20 authored endings, English-first with automated Thai translation, and a shareable `1080x1920` PNG result/obituary card). A thin local Web Studio (`apps/studio`) lets the creator configure providers and `WorldRecipe` parameters, watch live generation and verification progress, inspect coverage diagnostics, preview the game in a `9:16` frame, and export the static web bundle without manual editing of generated files.

## The Problem

Browser-based AI narrative games struggle to reach broad mobile audiences for four practical reasons:

1. **Runtime LLM cost and latency:** Calling an LLM on every turn typically adds 2–8 seconds of latency per tap and creates unbounded API bills during sudden traffic spikes.
2. **Runtime hallucination and broken state:** Unconstrained live generation invents items, ignores inventory or health math, and soft-locks runs.
3. **Mobile browser memory limits on client-side AI models:** Running local Transformer models (estimated 180–280 MB quantized ONNX/WASM weights for `e5-small` + `mDeBERTa-v3`) in mobile browsers risks hitting iOS Safari per-tab memory caps and increasing first-load abandonment.
4. **Manual authoring bottleneck:** Hand-writing 120–180 branching storylets, 15–25 endings, Thai translations, and scene artwork typically takes weeks, while raw local-LLM batch generation produces schema errors, duplicate events, dead endings, and unbalanced difficulty unless verified and repaired in a closed loop.

ZeroStory v1 addresses these bottlenecks in three ways:
* Keeps runtime deterministic and buttons-only (zero backend, zero client ML weights, chunked Turn 1 load).
* Moves all LLM work into a sequential build-time forge paired with a two-level automated verification and repair harness.
* Preserves an `ActionRouter` interface so bounded free-text routers (local WASM or online edge routers) can plug in during v2.

## Goals

*   **Ship one reference game end-to-end:** Generate, verify, and export **7-Day Deserted Island Survival** as a playable `9:16` static web bundle (3–5 min / 20–35 turn runs, 120–180 storylets, 20 authored endings) with zero manual editing of generated world or locale files.
*   **Multiple authored endings and shareable result cards:** Deliver 15–25 authored endings (multiple rescue paths, hidden condition-gated outcomes, and cause-specific failure endings) paired with compositional `1080x1920` Canvas PNG result cards (Authored Ending + Dominant Playstyle Title + Key Milestones + Final Stats) that render without font fallback or canvas tainting on iOS Safari in both Thai and English.
*   **Automated build-time verification and repair:** Automatically catch and repair schema errors, duplicate premises, malformed SVGs, corrupted i18n placeholders, and unreachable non-secret endings using a two-level closed loop (per-storylet fast gates + seeded Monte Carlo gap-filling + targeted retries) plus Playwright `9:16` smoke tests in both `en` and `th`.
*   **Sub-100 KB Turn 1 load with generic chunking:** Load only `manifest.json`, `global`, `initialChunkId`, the active locale chunk, and Turn 1 SVGs upfront, lazy-loading and prefetching subsequent chunks (`prefetchNext`) and SVGs without hardcoding chunk boundaries to days.
*   **English-first i18n separation:** Separate structural game logic (`chunks/{chunkId}.json`) from prose (`locales/{lang}/{chunkId}.json`), generating English first and automatically translating to Thai (`th`) while supporting additional languages later.
*   **Thin local Web Studio (`apps/studio`):** Provide a local dashboard to configure OpenAI-compatible providers and `WorldRecipe` parameters, stream live forge and harness progress, inspect a Phase/Beat Matrix + Coverage Heatmap (with a 1-hop inspector showing direct upstream producers and downstream consumers for each flag or item), preview the `9:16` game, and export the static bundle.
*   **Future free-text extensibility without runtime ML dependencies in v1:** Route all player actions through a pluggable `ActionRouter` interface (shipping `DeterministicButtonRouter` in v1) with an optional `allowFreeText` flag so local WASM or online edge routers can be added in v2 without rewriting engine state transitions or chunk loading.

## Non-Goals

*   **Bounded free-text router implementations in v1:** Local ONNX/WASM (`e5-small`, `mDeBERTa-v3`) and online edge routers, plus free-text UI inputs, are deferred to v2.
*   **Strict full-offline play / Service Worker precaching of all chunks:** Players load Turn 1 online; lazy-loaded chunks are prioritized over precaching the full world upfront.
*   **Parallel multi-worker forge execution:** v1 uses 1 sequential worker on the local LLM to avoid cross-worker continuity collisions and simplify checkpointing.
*   **Single-file portable `game.html` export:** Static multi-file chunked output is used instead to preserve lazy loading and per-chunk browser caching.
*   **Shareable Quiz and Long-Form Life-Sim game genres:** v1 targets Action-Cost Survival first before generalizing to other genres.
*   **Interactive visual Storylet Graph Editor in Studio:** Manual node editing conflicts with the automated pipeline; Studio diagnostics are read-only.
*   **Automated per-storylet numeric balance mutation:** Monte Carlo reports win-rate and ending-share imbalances as a pass/fail diagnostic gate rather than mutating per-storylet stat deltas automatically.
*   **Fine-tuning data flywheel:** Deferred until v2 introduces free-text inputs that generate routing logs.

## Open Questions

*   None open.

## Critical User Journeys (CUJs)

### CUJ 1: Automated Game Generation & Export (Creator via CLI or Studio)

*   **Given**: A local OpenAI-compatible LLM endpoint (`qwen4-35B-A3B` on DGX Spark) is running, `bun run build:web` has built `apps/web/dist-shell/`, and the creator configures a `WorldRecipe` (title, theme, target storylets, ending count, EN + TH locales, chunking strategy, and 3–5 hand-authored EN/TH tone exemplars) via CLI config or `apps/studio`.
*   **When**: The creator starts a forge + harness build.
*   **Then**:
    * The pipeline sequentially generates the **World Bible** (the registry of stats, playstyle axes, flags, items, phases, endings, and `bgTag` scene briefs), storylet outline, storylets, 15–25 sanitized SVG scenes, and TH translations inside the two-level harness loop.
    * It repairs or gap-fills failures automatically within retry caps and verifies seeded Monte Carlo reachability/diversity and Playwright `9:16` smoke tests (`en` + `th`).
    * It outputs a deployable static `worlds/<slug>/dist/` web bundle plus `worlds/<slug>/report.html` with zero manual editing of generated files.

### CUJ 2: Mobile Playthrough & Result Card Sharing (Player on Phone)

*   **Given**: The exported static `dist/` bundle for **7-Day Deserted Island Survival** is hosted on a static CDN (e.g., Cloudflare Pages or itch.io) and a player opens the URL on a mobile browser (`9:16` viewport, including iOS Safari).
*   **When**: The player selects a language (`EN` or `TH`), plays 20–35 button-choice turns across 3–5 minutes as subsequent chunks and SVGs lazy-load in the background, and reaches one of 20 authored endings.
*   **Then**: Turn 1 stays within the initial transfer budget (`<100 KB` brotli), zero console errors or text overflows occur in either English or Thai, and the player can export or share a `1080x1920` PNG result/obituary card displaying their ending, playstyle title, milestones, and stats.

### CUJ 3: Coverage Inspection & Upstream Parameter Tuning (Creator in Studio)

*   **Given**: A completed forge + harness run in `apps/studio` where the creator wants to inspect pacing, ending distribution, or playtest the generated game before publishing.
*   **When**: The creator opens the Phase/Beat Matrix + Coverage Heatmap, clicks a storylet or ending cell to inspect its 1-hop Flag/Item producers and consumers or replay a seeded bot trace, adjusts `WorldRecipe` parameters or tone exemplars, and re-runs the build.
*   **Then**: Stage-level content-hashed checkpoints reuse unchanged Stage 1 outlines, SVG scenes, and translation chunks (regenerating Stage 2 storylets only when structural World Bible enums/rules or EN exemplars change), and allow the creator to preview the updated game inside the `9:16` Studio frame and download the exported `.zip` bundle.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

### 1. Monorepo Package Boundaries & Dependency Graph

ZeroStory v1 is organized as a Bun workspace monorepo with a strict acyclic dependency graph so the runtime game (`apps/web`) never pulls in forge, harness, or Studio code, and `packages/harness` remains a pure verification library with no dependency on `packages/forge`:

```text
packages/schema (@zerostory/schema)
   ^          ^                 ^                ^
   |          |                 |                |
packages/engine (@zerostory/engine)              |
   ^          ^                 |                |
   |          |                 |                |
apps/web   packages/harness (@zerostory/harness) |
(prebuilt       ^               ^                |
 static shell   |               |                |
 copied by      |      packages/forge (@zerostory/forge)
 exporter)      |               ^                |
                |               |                |
             apps/studio (@zerostory/studio) ----+
             (Bun HTTP/WS + SvelteKit SPA)
```

*   **`packages/schema` (`@zerostory/schema`):** Zero-side-effect leaf package defining every shared Zod contract (`GameState`, `WorldRecipe`, `WorldBible`, `WorldManifest`, `GlobalChunk`, `StoryletChunk`, `LocaleChunk`, `Predicate`, `Effect`, `ActionRouter`, `PipelineEvent`, `HarnessDiagnostic`, `BridgeBrief`, `ProviderConfig`). Uses `zod@^4` for built-in `z.toJSONSchema()`.
*   **`packages/engine` (`@zerostory/engine`):** Pure TypeScript runtime compiled into `apps/web` and imported by `packages/harness` for headless Monte Carlo simulation. Zero DOM, Node, or Bun-only dependencies.
*   **`packages/harness` (`@zerostory/harness`):** Pure verification library (static validator, TF-IDF deduplicator, seeded Monte Carlo simulator, i18n QA checker, Playwright `9:16` smoke runner, and self-contained HTML Phase/Beat Matrix report generator). Returns structured `HarnessDiagnostic[]` and targeted `BridgeBrief[]` without importing `packages/forge`.
*   **`packages/forge` (`@zerostory/forge`):** Sequential LLM generation pipeline, SVG XML sanitizer, EN→TH translator, 4-stage checkpoint store, loop coordinator (invoking `@zerostory/harness` gates), and static bundle exporter (which copies `apps/web/dist-shell/` alongside generated chunks, locales, and SVGs into `worlds/<slug>/dist/`). Emits typed `PipelineEvent`s.
*   **`apps/web` (`@zerostory/web`):** Zero-framework TypeScript `9:16` mobile browser shell and Canvas 2D `1080x1920` PNG card generator bundled via `Bun.build` into `apps/web/dist-shell/`.
*   **`apps/studio` (`@zerostory/studio`):** Thin local Bun HTTP/WebSocket server + SvelteKit static SPA over `@zerostory/forge` and `@zerostory/harness`. Contains no game-rules or generation domain logic and embeds `@zerostory/harness`'s static HTML Coverage Matrix report.

### 2. Core Data Contracts (`packages/schema`)

#### Typed `Predicate` & `Effect` Unions (No String Expressions or `eval`)

All storylet preconditions, ending triggers, and chunk triggers are validated against an 8-operator recursive Zod union (kept compact to reduce schema-error retries on local 35B MoE models). Splitting `cmp_phase` from `cmp` ensures `id: string` is always required for `stat`/`axis` comparisons. Because Zod v4 `z.discriminatedUnion` does not support `z.lazy` recursion, runtime `PredicateSchema` uses `z.union` + `z.lazy`, while LLM `response_format: { type: "json_schema" }` emits a non-recursive depth-2 `BoundedPredicateSchema` (`LeafPredicate` → `Depth1Predicate` → `Depth2Predicate` using `z.discriminatedUnion`) to avoid recursive `$ref` grammar failures in vLLM/SGLang/Ollama:

```ts
export type CmpOp = "lt" | "lte" | "eq" | "gte" | "gt";

export type Predicate =
  | { op: "cmp"; target: "stat" | "axis"; id: string; cmp: CmpOp; value: number }
  | { op: "cmp_phase"; cmp: CmpOp; value: number }
  | { op: "has_flag"; flag: string }
  | { op: "has_item"; item: string }
  | { op: "tick_between"; min: number; max: number }
  | { op: "and"; predicates: Predicate[] }
  | { op: "or"; predicates: Predicate[] }
  | { op: "not"; predicate: Predicate };

export type Effect =
  | { op: "stat_delta"; stat: string; delta: number }
  | { op: "axis_delta"; axis: string; delta: number }
  | { op: "set_flag"; flag: string }
  | { op: "clear_flag"; flag: string }
  | { op: "add_item"; item: string }
  | { op: "remove_item"; item: string }
  | { op: "add_milestone"; milestoneKey: string }
  | { op: "advance_phase"; delta: number };
```

Every `stat`, `axis`, `flag`, `item`, and `bgTag` (scene background identifier mapped to `assets/<bgTag>.svg`) referenced in a `Predicate` or `Effect` is checked statically against the World Bible enum table produced in Stage 1.

#### Runtime State, Storylets, Chunks, Recipe, Bible & Diagnostics

```ts
export interface GameState {
  schemaVersion: number;
  worldHash: string;
  phase: number;                              // 1-based initial value (e.g., Day 1)
  tick: number;                               // 0-based within current phase
  turn: number;                               // 1-based turn counter
  stats: Record<string, number>;
  axes: Record<string, number>;
  inventory: string[];
  flags: string[];
  visitedStorylets: Record<string, number>;   // storyletId -> lastVisitedTurn
  milestones: string[];                       // chronological milestoneKeys
  loadedChunkIds: string[];
  seed: number;
  rngState: number;
}

export interface Action {
  id: string;
  labelKey: string;
  outcomeTextKey: string;
  timeCost: number; // integer >= 0; added to GameState.tick
  condition?: Predicate;
  effects: Effect[];
}

export interface Storylet {
  id: string;
  chunkId: string;
  titleKey: string;
  bodyKey: string;
  bgTag: string;
  condition?: Predicate;
  isBeatCheckpoint: boolean; // mandatory narrative checkpoint prioritized over free-roam
  priority: number;          // lower value wins among matching beat checkpoints
  weight: number;            // positive selection weight for free-roam storylets
  cooldownTurns: number;     // default 3; prevents immediate repetition
  repeatable: boolean;
  allowFreeText?: boolean;   // v2 seam; always false/omitted in v1
  actions: Action[];
}

export interface Ending {
  id: string;
  priority: number;          // lower value evaluated first (specific endings before fallback deaths)
  category: "rescue" | "secret" | "death";
  secret?: boolean;          // validated via static reachability + Explorer novelty bias
  trigger: Predicate;
  titleKey: string;
  epilogueKey: string;
  bgTag: string;
}

export interface ArchetypeRule {
  id: string;
  titleKey: string;
  priority: number;
  condition: Predicate;
}

export interface GlobalChunk {
  schemaVersion: number;
  worldHash: string;
  ticksPerPhase: number;     // e.g., 24 for 24-hour survival days
  maxPhase: number;          // e.g., 7 for 7-day survival
  stats: Array<{ id: string; labelKey: string; initial: number; min: number; max: number }>;
  axes: Array<{ id: string; labelKey: string; initial: number; min: number; max: number }>;
  endings: Ending[];
  fallbackEndingId: string;  // guaranteed terminal ending if 0 storylets match and no ending fires
  archetypes: ArchetypeRule[];
  globalStorylets: Storylet[];
}

export interface StoryletChunk {
  chunkId: string;
  storylets: Storylet[];
}

export interface WorldManifest {
  schemaVersion: number;
  worldHash: string;
  defaultLocale: string;
  locales: string[];
  chunkStrategy: "by_day" | "by_chapter" | "by_region" | "by_phase";
  initialChunkId: string;
  allowFreeText: boolean;
  chunks: Record<string, { chunkId: string; loadTrigger: Predicate; prefetchNext: string[] }>;
  assets: Record<string, { path: string; width: number; height: number }>;
}

export interface WorldRecipe {
  slug: string;              // ^[a-z0-9-]+$
  title: string;
  themePrompt: string;
  locales: string[];         // e.g., ["en", "th"]
  chunkStrategy: "by_day" | "by_chapter" | "by_region" | "by_phase";
  ticksPerPhase: number;
  maxPhase: number;
  targetStorylets: number;
  targetEndings: number;
  stats: Array<{ id: string; labelEn: string; initial: number; min: number; max: number }>;
  axes: Array<{ id: string; labelEn: string; initial: number; min: number; max: number }>;
  svgPalette: string[];      // shared hex tokens
  enExemplars: string[];     // 3-5 hand-authored EN tone exemplars
  thExemplars: string[];     // 3-5 hand-authored TH tone exemplars
  winRateBand: { min: number; max: number }; // default { min: 0.35, max: 0.60 }
  maxEndingShare: number;    // default 0.30
}

export interface OutlineItem {
  id: string;
  chunkId: string;
  bgTag: string;
  isBeatCheckpoint: boolean;
  premise: string;
  producesFlags: string[];
  requiresFlags: string[];
}

export interface WorldBible {
  stats: string[];
  axes: string[];
  flags: string[];
  items: string[];
  phases: number[];
  bgTags: Array<{ id: string; brief: string }>;
  endings: Ending[];
  archetypes: ArchetypeRule[];
  outline: OutlineItem[];
}

export interface HarnessDiagnostic {
  severity: "error" | "warning";
  tier: 1 | 2 | 3;
  code: string;
  storyletId?: string;
  chunkId?: string;
  locale?: string;
  message: string;
  replayTrace?: { seed: number; strategy: string; choiceTrace: string[] };
}

export interface BridgeBrief {
  chunkId: string;
  targetEndingId?: string;
  missingFlag?: string;
  missingItem?: string;
  reason: "unreachable_ending" | "thin_chunk";
}

export type PipelineEvent =
  | { type: "stage_start"; stage: string; timestamp: number }
  | { type: "stage_done"; stage: string; durationMs: number; timestamp: number }
  | { type: "llm_metrics"; stage: string; itemId: string; tokensPerSec: number; promptTokens: number; completionTokens: number }
  | { type: "inner_gate"; itemId: string; attempt: number; passed: boolean; reason?: string }
  | { type: "monte_carlo"; round: number; runs: number; winRate: number; unreachableEndings: string[]; maxEndingShare: number }
  | { type: "bridge_brief"; round: number; brief: BridgeBrief }
  | { type: "diagnostic"; diagnostic: HarnessDiagnostic }
  | { type: "complete"; distDir: string; reportPath: string };
```

#### Generic `chunkId` Manifest & Separated i18n Files

Exported bundles never hardcode "day" into the loader. The per-world static output layout (`worlds/<slug>/dist/`) is:

```text
worlds/<slug>/dist/
├── index.html
├── app.js / app.css
├── manifest.json                 # WorldManifest (schemaVersion, worldHash, defaultLocale, initialChunkId, locales, chunks, assets)
├── chunks/
│   ├── global.json               # GlobalChunk (rules, stats, endings, archetypes, always-on storylets)
│   └── <chunkId>.json            # StoryletChunk for one partition (e.g., day-1 .. day-7, or act-1)
├── locales/
│   └── <lang>/                   # e.g., en/, th/
│       ├── global.json           # UI chrome, stat/item labels, ending & playstyle title prose
│       └── <chunkId>.json        # Storylet title, body, button labels with {{token}} placeholders
└── assets/
    └── <bgTag>.svg               # 15–25 sanitized 1080x1920 SVG scenes sharing recipe palette tokens
```

All chunk, locale, and SVG requests resolve relative to `baseUrl` (default `"."`) and append `?v=<worldHash>` for CDN cache-busting across redeploys. For `by_day` / `by_phase`, `exporter.ts` synthesizes `loadTrigger: { op: "cmp_phase", cmp: "gte", value: N }` and `prefetchNext: ["day-" + (N + 1)]`. For `by_chapter` / `by_region`, `exporter.ts` synthesizes `loadTrigger: { op: "has_flag", flag: "entered_<chunkId>" }` and `prefetchNext` from the next ordered chunk in the outline.

#### Pluggable `ActionRouter` Seam (v1 Deterministic, v2 Free-Text Ready)

At runtime, all player actions pass through one interface:

```ts
export interface ActionRouter {
  route(state: GameState, storylet: Storylet, input: PlayerInput): Promise<RouteResult>;
}
export type PlayerInput = { kind: "button"; actionId: string } | { kind: "free_text"; text: string };
export type RouteResult =
  | { kind: "apply"; effects: Effect[]; timeCost: number; outcomeTextKey: string }
  | { kind: "deflect"; deflectionTextKey: string };
```

v1 ships only `DeterministicButtonRouter` (synchronous O(1) action map lookup). If `free_text` is passed while `allowFreeText` is disabled, it returns `{ kind: "deflect", deflectionTextKey: "ui.free_text_disabled" }`. If a button `actionId` is unknown or its `condition` evaluates to `false`, it returns `{ kind: "deflect", deflectionTextKey: "ui.invalid_action" }`. In v2, local WASM or online edge routers can implement `ActionRouter` without changing `StateStore`, `ChunkLoader`, `StoryletMatcher`, or save serialization.

### 3. Deterministic Runtime Engine (`packages/engine`)

*   **`SeededRNG` (Mulberry32):** All weighted storylet picks and random ties use an injected 32-bit seeded PRNG stored inside `GameState`. `Math.random()` is forbidden across `packages/engine/src`, enabling identical replay of any failing Monte Carlo run from `(seed, strategy, choiceTrace)`.
*   **`StateStore` & Time Progression:**
    * `createInitialState(globalChunk, seed)` initializes `phase = 1`, `tick = 0`, `turn = 1`, declared `stats`/`axes` initial values, empty `inventory`/`flags`/`milestones`, and `loadedChunkIds: [manifest.initialChunkId]`.
    * `applyEffects(state, effects, timeCost, globalChunk)` clamps stats/axes to `[min, max]`, increments `turn`, and advances time deterministically: `tick += timeCost; while (tick >= ticksPerPhase) { tick -= ticksPerPhase; phase += 1; }`, plus any explicit `advance_phase` delta.
    * Saves persist under `localStorage` key `zerostory:save:<worldHash>` (falling back silently to in-memory state if mobile in-app webviews throw `SecurityError` or `QuotaExceededError`). Mismatched `schemaVersion` or `worldHash` resets to initial state without throwing.
*   **Turn Lifecycle & `ChunkLoader` / `I18nLoader`:**
    * Turn 1 fetches `manifest.json`, `chunks/global.json`, `manifest.initialChunkId`, and the active locale's `global` + initial chunk (all with `?v=<worldHash>`). Mid-run save resume calls `await ensureChunksForState(savedState)` to hydrate every chunk in `savedState.loadedChunkIds` before rendering.
    * Every turn executes in strict order:
      1. `applyEffects` (state & time progression)
      2. `EndingEvaluator` (endings live in `global.json`, so terminal turns never wait on a new chunk fetch)
      3. `await ensureChunksForState(nextState)` — every chunk whose `loadTrigger(nextState)` is `true` is **required** (awaited with a loading indicator, 2 retries at 500ms/1500ms, and a retryable network-error banner on failure; added to `nextState.loadedChunkIds`). Chunks in `prefetchNext` and upcoming `bgTag` SVGs are **prefetched** (fire-and-forget cache warmups).
      4. `StoryletMatcher` (selects the next storylet from all loaded chunks).
    * Switching languages fetches the newly selected locale for `state.loadedChunkIds`; if the fetch fails, the session rolls back to the previous locale and shows an error toast.
*   **`interpolate.ts` (`{{token}}` Interpolation):** Pure formatter resolving `{{stat.<id>}}`, `{{axis.<id>}}`, `{{phase}}`, `{{turn}}`, and `{{tick}}` against `GameState`; unresolved tokens log a warning and render `""` rather than raw braces.
*   **`StoryletMatcher` & `EndingEvaluator`:**
    1. Evaluates `GlobalChunk.endings` sorted by ascending `priority` (specific flag/item/axis endings before fallback deaths/rescues).
    2. Filters loaded storylets whose `condition` matches `GameState`, whose `actions` contain `>=1` action with no condition or a matching condition (preventing 0-choice soft-locks), and that are not on cooldown (`turn - lastVisitedTurn >= cooldownTurns`, or never visited; non-repeatable storylets excluded once visited).
    3. Prioritizes matching `isBeatCheckpoint: true` storylets (lowest `priority` integer first, breaking ties with `SeededRNG`) over weighted free-roam selection. If all eligible storylets are on cooldown, falls back to the least-recently-visited eligible storylet; if 0 storylets match and no ending fires, triggers `fallbackEndingId` so runs cannot hard-freeze.
    4. On game over, evaluates `ArchetypeRule[]` by ascending `priority` and selects the 3 most recent unique milestones (`topMilestoneKeys`) for the result card payload.
*   **`GameSession` Public API:** `init(savedState?)`, `getView(): SessionView`, `choose(input: PlayerInput): Promise<SessionView>`, `switchLocale(lang: string): Promise<SessionView>`, `getResultCardPayload(): ResultCardPayload | null`.

### 4. Two-Level Closed-Loop Forge & Harness (`packages/forge` + `packages/harness`)

```text
[WorldRecipe + 3-5 Hand-Authored EN/TH Tone Exemplars]
                 |
                 v
   Stage 1: World Bible + Storylet Outline (Sequential LLM, Stage-1 Cache)
   + Ending Bounds Sanity Check (thresholds within [min, max], no duplicate triggers)
                 |
                 v
   Stage 2: Sequential 1-Worker Expand + Inner Loop (target <100ms gate per storylet)
   +-------------------------------------------------------------------+
   |  Generate 1 storylet (byte-identical System + World Bible prefix) |
   |       -> Zod + Enum Check + >=1 Unconditional Action + TF-IDF     |
   |       -> Pass: atomic Stage-2 checkpoint (.tmp -> rename)         |
   |       -> Fail: targeted retry (max 3)                             |
   +-------------------------------------------------------------------+
                 |
                 v
   Stage 3: SVG Asset Palette (15-25 scenes) + fast-xml-parser Allowlist Sanitizer
            (1080x1920 root normalization; Stage-3 Cache)
                 |
                 v
   Stage 4: Outer Harness Loop (Max 5 rounds, hard storylet ceiling 1.25x target)
   +-------------------------------------------------------------------+
   |  Static Reachability (flag/item producers -> consumers -> endings)|
   |  + 1,000 Seeded Monte Carlo Bots (5 strategies, 200 runs each)    |
   |  -> Unreachable non-secret ending or thin chunk (<5 storylets)?   |
   |     Emit BridgeBrief -> Generate 1-2 bridge storylets via Stage 2 |
   |     inner gate & checkpoint -> re-run checks                      |
   |  -> Balance / Ending-share check (winRate band, share <= 30%):    |
   |     Report exact imbalances for upstream WorldRecipe tuning       |
   +-------------------------------------------------------------------+
                 |
                 v
   Stage 5: Automated EN -> TH Translation (25 keys/call, Stage-5 Cache) + i18n QA Gate
   (100% key parity, {{token}} parity, stripped Thai Unicode ratio, char budgets, max 3 retries)
                 |
                 v
   Stage 6: Chunked Static Export (copies apps/web/dist-shell/ -> worlds/<slug>/dist/)
            + Playwright 9:16 Smoke Test (EN & TH at 360x640 & 390x844)
            + Self-Contained Static HTML Report (worlds/<slug>/report.html)
```

*   **KV-cache prefix reuse & estimated build time and token budget:** Sequential single-worker execution on `qwen4-35B-A3B` (DGX Spark) keeps the system prompt + serialized World Bible prefix byte-identical across Stage 2 calls to enable prefix cache reuse in vLLM/SGLang. For a 150-storylet world (~3k–6k prefix tokens per Stage 2 call):
    * **Nominal:** ~15–25 minutes, ~220–280 calls, ~800k–1.3M total prompt tokens (prefix-cacheable) + ~150k uncached completion tokens.
    * **Worst-case (retries + 5 outer rounds):** ~45–60 minutes, ~500–650 calls, ~2M–3M total prompt tokens (prefix-cacheable) + ~350k completion tokens.
    * `ProviderConfig` supports an optional `maxCalls?: number` circuit breaker to cap runaway runs on paid external APIs.
*   **4-stage flat atomic checkpoints:** Cached artifacts are written to `.zerostory-cache/<slug>/` via `.tmp` → `rename` under four flat `sha256(JSON.stringify(inputSlice))` keys:
    1. **Stage 1 (World Bible + Outline):** `recipe` minus `svgPalette` and `thExemplars` + `promptVersion` + `modelId`.
    2. **Stage 2 (EN storylets & bridges):** structural `WorldBible` slice (stats, axes, flags, items, phases, `bgTag` IDs — excluding SVG visual briefs and ending epilogues) + `outlineItem` + `enExemplars` + `promptVersion` + `modelId`.
    3. **Stage 3 (SVGs):** `svgBrief` + `svgPalette` + `promptVersion` + `modelId`.
    4. **Stage 5 (TH translations):** `sourceEnChunk` + `thExemplars` + `promptVersion` + `modelId`.
*   **3-tier repair contract:**
    1. **Tier 1 (Deterministic, 0 LLM):** SVG XML allowlist sanitization and `1080x1920` root attribute normalization.
    2. **Tier 2 (Targeted LLM, max 3 retries):** Regenerating a single schema-invalid or duplicate storylet (passing the colliding premise as a negative constraint), regenerating a failed SVG, generating 1–2 bridge storylets from a `BridgeBrief` (routed through Stage 2's inner gate + checkpointing), or re-translating failed Thai keys.
    3. **Tier 3 (Fail-fast):** Hard retry/storylet ceiling reached without convergence, Monte Carlo `winRate` or per-ending share (`>30%`) out of band (reported for upstream `WorldRecipe` adjustment), or any Playwright UI/engine error.
*   **Deduplication:** TF-IDF cosine similarity in Bun (default threshold `0.78`) run across both outline premises and expanded storylets.
*   **Monte Carlo bot heuristics & secret endings:** Runs `1,000` seeded games (200 per strategy, `maxTurns = 100` where capped runs count as soft-locks). `winRate` is defined as `(rescue + secret) / totalRuns`. Generic bot heuristics (no hardcoded genre axis IDs):
    * *Greedy:* maximizes sum of positive `stat_delta` effects.
    * *Reckless:* picks the action with the largest negative `stat_delta` magnitude (highest risk), breaking ties via `SeededRNG`.
    * *Cautious:* minimizes negative `stat_delta` magnitude (prefers `0` downside).
    * *Explorer:* prioritizes actions that set unseen flags, add unseen items, or branch into unvisited storylets.
    * *Random:* uniform pick via `SeededRNG`.
    * Endings marked `secret: true` pass the outer gate if they pass static producer→consumer reachability (even with 0 *Explorer* hits) and do not trigger `BridgeBrief` injection. For unreachable non-secret endings, `BridgeBrief` extracts the first unsatisfied `has_flag` or `has_item` leaf from the ending's trigger predicate.
*   **Human editorial inputs:** Creators supply 3–5 hand-authored EN and TH tone exemplars in `WorldRecipe` and run 3 manual playtest runs before publishing (pass criteria: zero broken Thai grammar, zero narrative contradictions, zero UI overlap across 3 runs, plus a real-device iOS Safari sanity check); defects are fixed upstream in `WorldRecipe` prompts or parameters, never by hand-editing exported JSON.

### 5. Mobile Web Shell & Canvas PNG Exporter (`apps/web`)

*   **Zero-framework TypeScript (`Bun.build`):** Target bundle size `<20 KB` JS gzipped; emits a prebuilt static shell to `apps/web/dist-shell/` copied by `@zerostory/forge` during export.
*   **`9:16` responsive layout (`en` + `th`) & system fonts:** Uses OS system font stacks (including native Thai fonts on iOS, Android, macOS, and Windows) for v1 — 0 KB font download and zero external CDN requests — with Thai-safe `line-height >= 1.45`, `overflow-wrap: break-word`, and action buttons with `>=44x44px` tap targets.
*   **`1080x1920` Canvas 2D Result Card:** Avoids `html2canvas` and SVG `<foreignObject>`. Splits pure `renderResultCardPng(payload, svgText): Promise<File>` (pre-rendered on game-over mount using sanitized `1080x1920` SVGs + `await img.decode()` + `Intl.Segmenter("th", { granularity: "word" })` with grapheme-cluster fallback) from synchronous `shareResultCard(file: File)` invoked directly on share-button tap (`navigator.canShare?.({ files: [file] })` → `navigator.share({ files: [file] })`, falling back to `<a download>` / image-preview long-press) so iOS Safari transient user activation does not expire.

### 6. Thin Local Web Studio (`apps/studio`)

*   **Backend (`apps/studio/server`):** Bun HTTP + WebSocket server bound exclusively to `127.0.0.1`. Validates `Host` and `Origin` headers against `localhost`/`127.0.0.1`, validates `<slug>` against `^[a-z0-9-]+$`, stores non-secret provider config in `.zerostory/settings.json` (reading `apiKey` exclusively from environment variables such as `OPENAI_API_KEY` / `.env`), and stores recipes under `worlds/<slug>/recipe.json`.
*   **Single Launch-Cookie Auth:** On startup, the CLI generates a random `launchSecret` in memory and prints/opens `http://127.0.0.1:<port>/auth?token=<launchSecret>`. `GET /auth` verifies the token, sets `Set-Cookie: zerostory_session=<launchSecret>; HttpOnly; SameSite=Strict; Path=/`, and redirects to `/`. All REST, WebSocket, and `<iframe>` routes validate `Host`/`Origin` plus this single cookie (requiring zero custom headers or client-side token storage).
*   **REST & WebSocket Endpoints:**
    *   `GET /auth?token=<launchSecret>` — Exchange launch token for `HttpOnly; SameSite=Strict` cookie and redirect to `/`.
    *   `GET /api/settings` / `PUT /api/settings` — Read/update non-secret `ProviderConfig`.
    *   `POST /api/provider/test` — Fetch `/v1/models` and run a short tok/s benchmark.
    *   `GET /api/projects` / `POST /api/projects` — List or create world projects.
    *   `GET /api/projects/:slug/recipe` / `PUT /api/projects/:slug/recipe` — Read/update `WorldRecipe` (Zod-validated).
    *   `POST /api/projects/:slug/runs` / `DELETE /api/projects/:slug/runs/active` — Start or cancel a forge + harness run.
    *   `GET /api/projects/:slug/report` — Serve `worlds/<slug>/report.html` (from `@zerostory/harness`).
    *   `GET /api/projects/:slug/preview/*` — Serve built `worlds/<slug>/dist/*` files for the `9:16` iframe preview.
    *   `GET /api/projects/:slug/export` — Stream `worlds/<slug>/dist/` as a `.zip` archive (`application/zip`, built with `fflate`).
    *   `WS /ws/runs` — Stream `PipelineEvent` JSON frames to the UI (authenticated by the session cookie).
*   **Frontend (`apps/studio/ui`, SvelteKit static SPA):** Uses `@sveltejs/adapter-static` with `ssr = false` and `fallback: "index.html"`. Provides Projects Index, Provider Settings, Dynamic World Recipe Editor, Live Progress Dashboard, embedded Phase/Beat Matrix + Coverage Heatmap (`/api/projects/:slug/report`), and `9:16` Preview + `.zip` export download button.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative 1: Local ONNX/WASM Free-Text Router (`e5-small` + `mDeBERTa-v3`) in v1

*   **Pros:** Enables bounded free-text input directly in the browser with zero server cost.
*   **Cons:** Requires downloading an estimated 180–280 MB of quantized ONNX weights and consumes an estimated 350–600 MB of WASM heap on mobile CPU, risking iOS Safari tab crashes, multi-second mobile inference latency, and increased first-load abandonment. Thai slang and idioms also degrade small multilingual NLI accuracy.
*   **Reason for Rejection:** Conflicts with mobile stability and fast first paint for a short-session mobile web game. v1 ships buttons-only (`DeterministicButtonRouter`) behind a pluggable `ActionRouter` interface so WASM routing can be added in v2.

### Alternative 2: Tiny Local Embedding-Only Router (No NLI) in v1

*   **Pros:** Smaller download (estimated 30–90 MB) and lower memory usage than pairing an embedding model with `mDeBERTa-v3`.
*   **Cons:** Cosine similarity always selects a nearest outcome bucket and cannot reliably judge whether a free-text player action is physically plausible, allowing absurd actions to succeed instead of triggering in-world refusal responses.
*   **Reason for Rejection:** Violates the requirement that implausible free-text actions trigger an in-world deflection rather than succeeding.

### Alternative 3: Online Edge Router (Cloudflare Worker / Thin LLM Proxy) in v1

*   **Pros:** High EN and TH free-text routing accuracy with estimated `<50 MB` mobile RAM and 150–500ms round-trip latency.
*   **Cons:** Introduces a live backend service, API key management, rate limiting, and per-play inference cost during sudden traffic spikes.
*   **Reason for Rejection:** v1 prioritizes a zero-backend static web game first; the `ActionRouter` seam preserves drop-in support for an online edge router in v2.

### Alternative 4: Strict Full-Offline Play via Monolithic `world.json` or Single-File `game.html`

*   **Pros:** A single file can be double-clicked locally or cached as one payload.
*   **Cons:** Base64-inlining 15–25 scenes and bundling all locales and storylets upfront inflates Turn 1 transfer size, hurts browser caching, and prevents lazy loading. Players already load Turn 1 online from a shared URL.
*   **Reason for Rejection:** Online-first chunked lazy loading (`manifest.json` + generic `chunkId` files + lazy SVGs) gives faster Turn 1 paint and per-chunk CDN caching.

### Alternative 5: Hardcoded Day-Based Chunking (`day-1.json` .. `day-7.json` in Engine)

*   **Pros:** Slightly simpler loader logic tailored strictly to 7-day survival.
*   **Cons:** Couples `@zerostory/engine` to a single genre's time model, requiring engine rewrites when future games partition by chapter, act, region, or age phase.
*   **Reason for Rejection:** Replaced with generic `chunkId` manifests and `prefetchNext` hints where `by_day` is the configured strategy for the island survival world.

### Alternative 6: Parallel 3-Worker Forge Execution

*   **Pros:** Higher raw throughput on DGX Spark when expanding 120–180 storylets.
*   **Cons:** Concurrent workers introduce duplicate premises, flag/item continuity collisions across simultaneous prompts, and more complex checkpoint coordination.
*   **Reason for Rejection:** Running 1 sequential worker paired with a byte-identical World Bible prefix (for KV-cache reuse) and an inner validation loop is simpler and preserves narrative continuity.

### Alternative 7: Full State-Space BFS/DFS Reachability Validator

*   **Pros:** Mathematically exhaustive on small finite state machines.
*   **Cons:** Combinatorial state-space explosion across phases, ticks, multiple numeric stats, inventory sets, flags, and visited storylets causes naive BFS/DFS to hang or OOM.
*   **Reason for Rejection:** Replaced with static producer/consumer reachability checks plus 1,000 seeded Monte Carlo bot runs across 5 distinct playstyles (target `<3s` under Bun), which also measure ending distribution.

### Alternative 8: Automated Per-Storylet Balance Self-Repair (LLM or Numeric Mutator)

*   **Pros:** Attempts to fix global win-rate or ending-share skew automatically during a single build.
*   **Cons:** Asking a local 35B MoE model to patch individual storylets causes oscillation across bot profiles; mutating per-storylet numeric stat deltas deterministically cannot fix flag-gated ending shares, can silently break late-game ending reachability, and risks prose contradicting mechanics.
*   **Reason for Rejection:** Replaced with a separation of concerns: Tier 2 LLM retries fix structural reachability and single-item validity, while Monte Carlo balance/ending-share metrics act as a diagnostic pass/fail gate for upstream `WorldRecipe` parameter tuning.

### Alternative 9: Node-Edge DAG Graph Viewer in `apps/studio`

*   **Pros:** Familiar visual metaphor from branching-tree tools like Twine.
*   **Cons:** QBN storylets match dynamic state predicates rather than fixed A→B edges; inferring edges across 150 storylets produces a dense, overlapping edge graph that hides dead content, repetition fatigue, and thin phases while requiring complex graph-layout frontend code.
*   **Reason for Rejection:** Replaced with a Phase/Beat Matrix + Reachability/Coverage Heatmap plus a 1-hop Flag/Item inspector on click, exposing unreachable endings, dead storylets, and repetition.

### Alternative 10: Deferring `apps/studio` Out of v1

*   **Pros:** Smaller initial repository footprint.
*   **Cons:** Forces the creator to edit JSON config files and read raw terminal logs to customize game/ending parameters and inspect runs.
*   **Reason for Rejection:** `apps/studio` stays in v1 scoped strictly as a thin SvelteKit + Bun HTTP/WS shell over the stabilized `PipelineEvent` stream (reusing `@zerostory/harness`'s HTML coverage report and omitting any manual visual graph editor).

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security (SVG, Expression & Localhost Safety):**
    * LLM-generated SVGs are parsed with `fast-xml-parser` (`{ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: false }`) and stripped to explicit tag (`svg, g, path, rect, circle, ellipse, polygon, polyline, line, defs, linearGradient, radialGradient, stop`) and attribute (`id, viewBox, width, height, xmlns, d, x, y, x1, y1, x2, y2, cx, cy, r, rx, ry, points, fill, stroke, stroke-width, stroke-linecap, stroke-linejoin, opacity, fill-opacity, stroke-opacity, transform, offset, stop-color, stop-opacity, gradientUnits, gradientTransform`) allowlists. `style`, `xlink:href`, `<script>`, `on*`, `<foreignObject>`, and any `url(...)` not matching `^url\(#[-a-zA-Z0-9_]+\)$` are rejected; max 32 KB and 300 elements.
    * Conditions use a typed `Predicate` AST with zero `eval()` or `new Function()`.
    * Local Studio binds exclusively to `127.0.0.1`, validates `Host`/`Origin` plus the `HttpOnly; SameSite=Strict` launch cookie on all HTTP/WS/iframe routes, validates `<slug>` against `^[a-z0-9-]+$`, and reads `apiKey` exclusively from environment variables.
*   **Performance & Latency Targets:**
    * Exported `apps/web` Turn 1 initial transfer target: `<100 KB` brotli (`app.js/css` `<20 KB` JS gzipped + `manifest.json` + `global` + `initialChunkId` + active locale + Turn 1 SVG; 0 KB web fonts using OS system stacks).
    * Runtime button execution (`DeterministicButtonRouter` + `StoryletMatcher`) target: `<5ms` per turn on mobile CPU.
    * Headless Monte Carlo simulation of 1,000 runs target: `<3s` under Bun.
    * Playwright `9:16` smoke tests (`en` + `th` across 2 viewports) target: `<30s`.
*   **Compatibility & Rollback:** `WorldManifest`, `localStorage` saves, and `.zerostory-cache` checkpoints embed `schemaVersion` and `worldHash`. Incompatible saves reset to initial state without throwing; invalid checkpoints are skipped and regenerated atomically.

## Risks & Mitigations

*   **Local LLM non-convergence or schema drift (`qwen4-35B-A3B`):** Mitigated by collapsing `Predicate` to 8 operators, emitting bounded depth-2 JSON Schemas for `response_format`, enforcing max 3 retries per item, max 5 outer gap-fill rounds (hard ceiling `1.25x` storylets), and optional `maxCalls`, and failing fast with structured `HarnessDiagnostic` errors.
*   **Mobile network drops during lazy chunk or SVG fetch:** Mitigated by `?v=<worldHash>` cache-busting, background prefetching of `prefetchNext` chunks, mid-run chunk hydration on save resume, strict turn ordering (`await ensureChunksForState` before `StoryletMatcher`), and retryable error banners.
*   **Thai text wrapping and Canvas PNG rendering defects on iOS Safari:** Mitigated by OS system font stacks in v1, `Intl.Segmenter("th", { granularity: "word" })` for Canvas 2D line wrapping, `1080x1920` root SVG dimensions with `await img.decode()`, pre-rendering the PNG on game-over mount before synchronous `shareResultCard()` on tap, Linux Playwright Thai font packages (`fonts-noto-core` / `fonts-thai-tlwg`), and a manual real-device iOS Safari pre-publish check.
*   **Thai translation semantic drift or untranslated leakage:** Mitigated by injecting 3–5 hand-authored TH tone exemplars, enforcing 100% key parity, exact `{{token}}` parity, stripped Thai Unicode ratio checks (`>=50%` on prose keys, `>=1` Thai char on short labels), per-slot character budgets, and a 3-run pre-launch human playtest gate.
*   **Checkpoint cache disk growth:** `.zerostory-cache/<slug>/` accumulates obsolete hashed artifacts over iterations; mitigated by keeping cache gitignored and providing `--clean-cache`.
*   **Local Studio CSRF / credential exposure:** Mitigated by binding exclusively to `127.0.0.1`, enforcing `Host`/`Origin` + `HttpOnly; SameSite=Strict` launch cookie across HTTP/WS/iframes, and reading `apiKey` exclusively from environment variables.

## Future Improvements

*   **Bounded Free-Text Routers (v2):** Implement local WASM routers (`WasmFreeTextRouter` for desktop/high-memory devices) and online edge routers (`EdgeFreeTextRouter`, using a thin edge LLM proxy for mobile) behind the v1 `ActionRouter` interface, adding optional hidden outcome buckets and a free-text input bar in `apps/web`.
*   **Fine-Tuning Data Flywheel (v2):** Log `(stateSnapshot, playerInput, routeResult, wasDeflected)` from live free-text runs to curate routing datasets for custom models.
*   **Additional Game Genres:** Add Shareable Quiz and Long-Form Life-Sim recipe presets once the survival world validates which engine primitives are reusable across genres.
*   **Custom Subsetted Web Fonts & Single-File `game.html`:** Add optional self-hosted subsetted `.woff2` EN/TH fonts and a secondary `Bun.build` single-file HTML target for offline local sharing.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

All files below are created in the repository root Bun workspace, sequenced across three vertical-slice milestones so each milestone is independently runnable and testable.

### Target Files to Create/Modify

#### Root Workspace Configuration

#### 1. `package.json` (Create)

*   **Type / Scope:** Bun Workspace Root Configuration
*   **Proposed Changes:** Define Bun workspaces (`packages/*`, `apps/*`), shared devDependencies (`typescript`, `@types/bun`, `playwright`, `@biomejs/biome`), and root scripts (`typecheck` running `tsc --noEmit` on non-Svelte configs + `svelte-kit sync && svelte-check` in `apps/studio/ui`, `lint`, `test`, `forge`, `harness`, `studio`, `build:web`, `build:studio`). Coordinates workspace linking and local/CI verification from one entrypoint.

#### 2. `tsconfig.base.json` (Create)

*   **Type / Scope:** Shared TypeScript Configuration
*   **Proposed Changes:** Configure `strict: true`, `noUncheckedIndexedAccess: true`, `moduleResolution: "bundler"`, `target: "ES2022"`, and `${configDir}`-anchored workspace path aliases (or rely on Bun workspace `package.json` `exports`). Ensures type safety and consistent module resolution across packages.

#### 3. `biome.json` & `bunfig.toml` (Create)

*   **Type / Scope:** Linter, Formatter & Test Coverage Configuration
*   **Proposed Changes:** `biome.json` configures Biome formatting and lint rules including `security/noGlobalEval: "error"` and `suspicious/noImpliedEval: "error"` (banning `eval` and `new Function`). `bunfig.toml` configures `coverageThreshold = { line = 0.85, function = 0.85 }` and `coveragePathIgnorePatterns` excluding `**/tests/**`, `**/cli.ts`, `packages/forge/**`, `apps/web/**`, and `apps/studio/**` so the 85% threshold applies cleanly to `packages/schema`, `packages/engine`, and `packages/harness`.

#### 4. `.gitignore` (Create)

*   **Type / Scope:** Git Ignore Rules
*   **Proposed Changes:** Ignore `node_modules/`, `dist/`, `dist-shell/`, `.svelte-kit/`, `apps/studio/ui/build/`, `.zerostory-cache/`, `.zerostory/settings.json`, `.env`, `playwright-report/`, and `test-results/`.

---

#### Milestone 1: Playable Core (`packages/schema`, `packages/engine`, `apps/web`)

#### 5. `packages/schema/package.json` & `packages/schema/tsconfig.json` (Create)

*   **Type / Scope:** Package Metadata
*   **Proposed Changes:** Declare `@zerostory/schema` with `zod@^4` as its sole runtime dependency and export entrypoints from `src/index.ts`. Set `"types": []` and `"lib": ["ES2022"]` in `tsconfig.json`.

#### 6. `packages/schema/src/predicate.ts` (Create)

*   **Type / Scope:** Zod Schema Module
*   **Proposed Changes:** Define `PredicateSchema` (8-operator recursive union via `z.union` + `z.lazy`: `cmp` with required `id` for `stat`/`axis`, `cmp_phase`, `has_flag`, `has_item`, `tick_between`, `and`, `or`, `not`), `BoundedPredicateSchema` (non-recursive `LeafPredicate` → `Depth1Predicate` → `Depth2Predicate` via `z.discriminatedUnion` for local LLM `z.toJSONSchema()`), and `EffectSchema` (`stat_delta`, `axis_delta`, `set_flag`, `clear_flag`, `add_item`, `remove_item`, `add_milestone`, `advance_phase`).

#### 7. `packages/schema/src/state.ts` (Create)

*   **Type / Scope:** Zod Schema Module
*   **Proposed Changes:** Define `GameState` and `GameStateSchema` inside `@zerostory/schema` (preventing a circular dependency between `packages/schema/src/router.ts` and `packages/engine/src/state-store.ts`).

#### 8. `packages/schema/src/world.ts` (Create)

*   **Type / Scope:** Zod Schema Module
*   **Proposed Changes:** Define `SCHEMA_VERSION`, `WorldRecipeSchema`, `WorldBibleSchema` (including `OutlineItemSchema`), `WorldManifestSchema` (including `initialChunkId`, `defaultLocale`, `chunks`, `assets`), `GlobalChunkSchema`, `StoryletChunkSchema` (`Storylet`, `Action`, `Ending`, `ArchetypeRule`), and `LocaleChunkSchema` matching the exact interfaces in Technical Plan §2.

#### 9. `packages/schema/src/router.ts` (Create)

*   **Type / Scope:** TypeScript Interface & Schema Module
*   **Proposed Changes:** Import `GameState` from `./state.ts` and `Storylet` from `./world.ts`; define `PlayerInput`, `RouteResult`, and `ActionRouter` (`route(state, storylet, input) => Promise<RouteResult>`).

#### 10. `packages/schema/src/events.ts` (Create)

*   **Type / Scope:** Zod Schema Module
*   **Proposed Changes:** Define `PipelineEventSchema`, `HarnessDiagnosticSchema`, `BridgeBriefSchema`, and `ProviderConfigSchema` (`baseUrl`, `model`, `structuredOutputMode: "json_schema" | "json_object"`, `extraBody?: Record<string, unknown>`, `timeoutMs: number`, `maxCalls?: number`).

#### 11. `packages/schema/src/index.ts` & `packages/schema/tests/schema.test.ts` (Create)

*   **Type / Scope:** Barrel Export & Unit Tests
*   **Proposed Changes:** Re-export all schemas/types and unit-test valid/invalid `PredicateSchema`, `BoundedPredicateSchema` `z.toJSONSchema()` output (including required `cmp.id`), `GameState`, `GlobalChunk`, `StoryletChunk`, `WorldManifest`, `WorldRecipe`, `WorldBible`, `BridgeBrief`, and `PipelineEvent` parsing.

#### 12. `packages/engine/package.json` & `packages/engine/tsconfig.json` (Create)

*   **Type / Scope:** Package Metadata
*   **Proposed Changes:** Declare `@zerostory/engine` depending solely on `@zerostory/schema`. Set `"types": []` and `"lib": ["ES2022"]` in `tsconfig.json` so `Bun.*` and DOM globals cannot compile inside `@zerostory/engine`.

#### 13. `packages/engine/src/rng.ts` (Create)

*   **Type / Scope:** TypeScript Module
*   **Proposed Changes:** Implement `SeededRNG` using Mulberry32 (`nextFloat()`, `pickWeighted()`, `getState()`, `fromState()`). Provides deterministic pseudorandom sequences for Monte Carlo bots and replay reproduction.

#### 14. `packages/engine/src/predicate-eval.ts` (Create)

*   **Type / Scope:** TypeScript Module
*   **Proposed Changes:** Implement pure `evaluatePredicate(predicate, state): boolean` over `Predicate` (returning `false` if a referenced `stat` or `axis` ID is absent from `state`).

#### 15. `packages/engine/src/interpolate.ts` (Create)

*   **Type / Scope:** TypeScript Module
*   **Proposed Changes:** Implement `interpolateText(template, state): string` resolving `{{stat.<id>}}`, `{{axis.<id>}}`, `{{phase}}`, `{{turn}}`, and `{{tick}}`, logging a warning and substituting `""` for unknown tokens.

#### 16. `packages/engine/src/state-store.ts` (Create)

*   **Type / Scope:** TypeScript Module
*   **Proposed Changes:** Import `GameState` from `@zerostory/schema`; implement `createInitialState(globalChunk, manifest, seed)` (`phase = 1`, `tick = 0`, `turn = 1`), `applyEffects(state, effects, timeCost, globalChunk)` (clamping stats/axes, rolling `tick` over into `phase` via `ticksPerPhase`, updating `visitedStorylets` and `milestones`, returning `{ nextState, diffLog }`), and `serializeState` / `deserializeState` (`zerostory:save:<worldHash>`) with `schemaVersion` + `worldHash` mismatch reset.

#### 17. `packages/engine/src/chunk-loader.ts` (Create)

*   **Type / Scope:** TypeScript Module
*   **Proposed Changes:** Implement `ChunkLoader` accepting a pluggable `Fetcher` and `baseUrl` (default `"."`). Appends `?v=<worldHash>` to all asset/chunk/locale URLs; loads `manifest.json`, `global`, `manifest.initialChunkId`, and active locale upfront; implements `ensureChunksForState(state)` (awaits every chunk whose `loadTrigger(state)` is `true` with 2 retries at 500ms/1500ms and adds them to `state.loadedChunkIds`; fire-and-forget fetches `prefetchNext` chunks and SVGs); rolls back to previous locale if mid-run `switchLocale` fails.

#### 18. `packages/engine/src/matcher.ts` (Create)

*   **Type / Scope:** TypeScript Module
*   **Proposed Changes:** Implement `StoryletMatcher` (filters loaded storylets by `evaluatePredicate`, requires `>=1` eligible action, enforces `cooldownTurns` and `repeatable`, prioritizes `isBeatCheckpoint: true` by lowest `priority` + `SeededRNG` tie-break, falls back to least-recently-visited eligible storylet or `fallbackEndingId` on 0 matches) and `EndingEvaluator` (evaluates endings by ascending `priority`, resolves `ArchetypeRule[]` and top-3 recent milestones).

#### 19. `packages/engine/src/router.ts` (Create)

*   **Type / Scope:** TypeScript Module
*   **Proposed Changes:** Implement `DeterministicButtonRouter` satisfying `ActionRouter` via synchronous O(1) action map lookup; returns `{ kind: "deflect", deflectionTextKey: "ui.free_text_disabled" }` on `free_text` and `{ kind: "deflect", deflectionTextKey: "ui.invalid_action" }` if `actionId` is unknown or its `condition` evaluates to `false`.

#### 20. `packages/engine/src/session.ts` & `packages/engine/src/index.ts` (Create)

*   **Type / Scope:** Runtime Facade & Barrel Export
*   **Proposed Changes:** Implement `GameSession` (`init(savedState?)`, `getView()`, `choose(input)` enforcing the 4-step turn order `applyEffects -> EndingEvaluator -> await ensureChunksForState -> StoryletMatcher`, `switchLocale(lang)`, `getResultCardPayload()`). Exposes a UI-agnostic API for `apps/web` and `packages/harness`.

#### 21. `packages/engine/tests/engine.test.ts` & `packages/engine/tests/fixtures/mini-island/` (Create)

*   **Type / Scope:** Unit Tests & Static 10-Storylet Fixture
*   **Proposed Changes:** Create static fixture files (`manifest.json`, `chunks/global.json`, `chunks/chunk-1.json`, `chunks/chunk-2.json`, `locales/en/global.json`, `locales/en/chunk-1.json`, `locales/en/chunk-2.json`, `locales/th/global.json`, `locales/th/chunk-1.json`, `locales/th/chunk-2.json`, `assets/beach_day.svg`, `assets/jungle_night.svg`). Unit-test deterministic seeded replay, `tick`/`phase` rollover, all-actions-false soft-lock guard, chunk-boundary turn ordering, chunk hydration/retry, locale rollback, `{{token}}` interpolation, ending priority, save version-mismatch reset, and a static scan asserting zero `Math.random` calls in `packages/engine/src/**/*.ts`.

#### 22. `apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/tsconfig.build.json`, `apps/web/index.html` (Create)

*   **Type / Scope:** Browser Game Shell Metadata & Entry HTML
*   **Proposed Changes:** Declare `@zerostory/web` depending on `@zerostory/schema` and `@zerostory/engine`, with `playwright` in `devDependencies`. Set `"types": []` and `"lib": ["ES2022", "DOM", "DOM.Iterable"]` in `apps/web/tsconfig.json`, separate from Bun build `tsconfig.build.json` (`build.ts`). `index.html` sets mobile `9:16` viewport meta tags and OS system font stack.

#### 23. `apps/web/src/styles.css` (Create)

*   **Type / Scope:** Mobile-First CSS
*   **Proposed Changes:** Implement `9:16` responsive shell (`360x640` to desktop centered frame), Thai-safe typography (`line-height >= 1.45`, `overflow-wrap: break-word`), stat/phase HUD, SVG stage transitions, network retry banner, and action buttons with `>=44x44px` tap targets.

#### 24. `apps/web/src/card-renderer.ts` (Create)

*   **Type / Scope:** Canvas 2D PNG Exporter
*   **Proposed Changes:** Implement pure `renderResultCardPng(payload, svgText): Promise<File>` (pre-rendered on game-over mount using `1080x1920` Canvas 2D, `await img.decode()`, and `Intl.Segmenter("th", { granularity: "word" })` with grapheme-cluster fallback) separately from synchronous `shareResultCard(file: File)` (invoked directly on tap via `navigator.canShare?.({ files: [file] })` → `navigator.share({ files: [file] })` with `<a download>` / image-preview fallback).

#### 25. `apps/web/src/main.ts`, `apps/web/build.ts`, `apps/web/tests/smoke.test.ts` (Create)

*   **Type / Scope:** Browser Entrypoint, Static Shell Builder & Milestone 1 Playwright Smoke Test
*   **Proposed Changes:** `main.ts` wires `GameSession` + `DeterministicButtonRouter` + safe `localStorage` wrapper (in-memory fallback on `SecurityError`) + `EN`/`TH` toggle + pre-rendered `renderResultCardPng` / `shareResultCard`. `build.ts` uses `Bun.build` to output the prebuilt static shell to `apps/web/dist-shell/`. `smoke.test.ts` bundles `mini-island` with `dist-shell/` and verifies Playwright `9:16` rendering in `en` and `th` (`360x640`, `390x844`), zero console/network errors, `chunk-2` lazy-load fetch, non-zero rendered SVG bounding boxes, zero overflow, and `1080x1920` Canvas PNG export with non-blank pixel variance.

---

#### Milestone 2: Automated Forge, Harness CLI & Reference World (`packages/harness`, `packages/forge`, `worlds/island-7-days`)

#### 26. `packages/harness/package.json` & `packages/harness/tsconfig.json` (Create)

*   **Type / Scope:** Package Metadata
*   **Proposed Changes:** Declare `@zerostory/harness` depending on `@zerostory/schema`, `@zerostory/engine`, and `playwright`. Zero dependency on `packages/forge`.

#### 27. `packages/harness/src/static-validator.ts` (Create)

*   **Type / Scope:** Static & Reachability Gate
*   **Proposed Changes:** Validate Zod schemas, verify every referenced `stat`, `axis`, `flag`, `item`, `bgTag`, and locale key exists, verify Stage 1 ending numeric bounds against `[min, max]` and no duplicate identical triggers, enforce `>=1` unconditional action per storylet, detect missing flag/item producers, flag thin chunks (`<5` storylets), and emit the 1-hop Flag/Item Producer→Consumer map.

#### 28. `packages/harness/src/dedup.ts` (Create)

*   **Type / Scope:** Deduplication Module
*   **Proposed Changes:** Implement TF-IDF cosine similarity in Bun (default threshold `0.78`) used for both Stage 1 outline premises and Stage 2 expanded storylets.

#### 29. `packages/harness/src/monte-carlo.ts` (Create)

*   **Type / Scope:** Headless Bot Simulator
*   **Proposed Changes:** Run `1,000` seeded playthroughs (200 per strategy: *Greedy*, *Reckless*, *Cautious*, *Explorer* with unseen-flag novelty bias, *Random*; `maxTurns = 100`) via `@zerostory/engine`. Compute `winRate = (rescue + secret) / totalRuns`, per-ending hit counts, per-storylet visit frequencies, repetition rates, deterministic replay traces, unreachable non-secret endings, and per-ending share cap violations (configurable, default `<=30%`). Emit `BridgeBrief[]` (extracting the first unsatisfied `has_flag`/`has_item` leaf for unreachable non-secret endings, or flagging chunks with `<5` storylets).

#### 30. `packages/harness/src/i18n-qa.ts` (Create)

*   **Type / Scope:** i18n Quality Gate
*   **Proposed Changes:** Verify 100% key parity across locales, exact `{{token}}` placeholder parity, stripped Thai Unicode character ratio (strip `{{...}}`, digits, whitespace, and punctuation first; require `>=50%` Thai `[\u0E00-\u0E7F]` on prose keys and `>=1` Thai char on short labels), and per-slot character budgets (title `<=60`, body `<=320` EN / `<=360` TH, button label `<=48`).

#### 31. `packages/harness/src/playwright-smoke.ts` (Create)

*   **Type / Scope:** Headless Browser Smoke Runner
*   **Proposed Changes:** Serve exported `worlds/<slug>/dist/` on a local Bun HTTP server and run Playwright Chromium in `en` and `th` across `360x640` and `390x844`. Assert zero uncaught JS/console errors, zero failed network requests, non-zero rendered SVG bounding boxes, zero horizontal/vertical button text overflow, chunk lazy-load transitions, and valid `1080x1920` Canvas PNG export with non-blank pixel variance.

#### 32. `packages/harness/src/report-html.ts`, `packages/harness/src/cli.ts`, `packages/harness/src/index.ts` (Create)

*   **Type / Scope:** Diagnostic Report Generator, CLI Entrypoint & Barrel Export
*   **Proposed Changes:** `report-html.ts` renders the self-contained interactive HTML Phase/Beat Matrix + Coverage Heatmap (with clickable 1-hop Flag/Item Producer→Consumer drawer and bot replay traces) to `worlds/<slug>/report.html`. `cli.ts` provides `bun run harness --world <dir> --dist <dir>` for standalone verification.

#### 33. `packages/harness/tests/harness.test.ts` (Create)

*   **Type / Scope:** Unit & Integration Tests
*   **Proposed Changes:** Test missing-producer detection, Stage 1 ending bounds check, unconditional-action rule, TF-IDF duplicate flagging, deterministic Monte Carlo replay (`maxTurns`, `winRate`, generic *Reckless*, `secret: true` pass rule), stripped Thai-ratio/placeholder/length checks, and `playwright-smoke` against `mini-island`.

#### 34. `packages/forge/package.json` & `packages/forge/tsconfig.json` (Create)

*   **Type / Scope:** Package Metadata
*   **Proposed Changes:** Declare `@zerostory/forge` depending on `@zerostory/schema`, `@zerostory/engine`, `@zerostory/harness`, and `fast-xml-parser`. Zero import dependency on `apps/web`.

#### 35. `packages/forge/src/llm-client.ts` (Create)

*   **Type / Scope:** OpenAI-Compatible Local LLM Client
*   **Proposed Changes:** Implement sequential single-worker HTTP client for `/v1/chat/completions` and `/v1/models` supporting `structuredOutputMode: "json_schema"` (depth-2 `z.toJSONSchema()` with `strict: true` and `additionalProperties: false`) and `"json_object"` (`response_format: { type: "json_object" }` with JSON Schema inlined in the prompt), optional `extraBody?: Record<string, unknown>` passthrough (e.g., `{ chat_template_kwargs: { enable_thinking: false } }` or `{ think: false }`), optional `maxCalls?: number` cap, `120s` timeout + exponential backoff (max 3 network retries), tok/s measurement, and byte-identical System + World Bible prefix ordering.

#### 36. `packages/forge/src/checkpoint-store.ts` (Create)

*   **Type / Scope:** Stage-Level Resumable Cache Store
*   **Proposed Changes:** Implement atomic disk persistence (`.zerostory-cache/<slug>/<stage>-<hash>.json` via `.tmp` → `rename`) using the 4 stage-level keys defined in Technical Plan §4, plus `cleanCache(slug)` for `--clean-cache`.

#### 37. `packages/forge/src/prompts.ts` (Create)

*   **Type / Scope:** Prompt Template Module
*   **Proposed Changes:** Define versioned (`PROMPT_VERSION`) prompts for Stage 1 (World Bible + endings + storylet outline), Stage 2 (single storylet expansion injecting 3–5 EN tone exemplars and negative collision constraints), Stage 3 (15–25 palette-locked `1080x1920` SVG scenes), Stage 4 (1–2 bridge storylets from `BridgeBrief`), and Stage 5 (EN→TH translation injecting 3–5 TH tone exemplars and `{{token}}` preservation rules).

#### 38. `packages/forge/src/svg-sanitizer.ts` (Create)

*   **Type / Scope:** XML Security & Normalization Module
*   **Proposed Changes:** Parse LLM-generated SVGs with `fast-xml-parser` (`{ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: false }`), enforce the explicit tag and attribute allowlists from Non-Functional Requirements (rejecting `style`, `xlink:href`, and external `url(...)`), enforce max 32 KB and 300 elements, normalize root `<svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">`, and return `{ ok: false, reason }` if oversized, malformed, or 0 drawable elements remain so Stage 3 triggers a retry.

#### 39. `packages/forge/src/translator.ts` (Create)

*   **Type / Scope:** Automated i18n Pipeline
*   **Proposed Changes:** Translate `locales/en/<chunkId>.json` to target locales (`th` in v1) in batches of 25 keys per LLM call, running `@zerostory/harness`'s `i18n-qa` gate with targeted key-level retries (max 3).

#### 40. `packages/forge/src/exporter.ts` (Create)

*   **Type / Scope:** Chunked Static Bundle Exporter
*   **Proposed Changes:** Partition storylets by `WorldRecipe.chunkStrategy` (`by_day`/`by_phase` → `cmp_phase >= N`; `by_chapter`/`by_region` → `has_flag: "entered_<chunkId>"`) into `worlds/<slug>/dist/` (`manifest.json`, `chunks/global.json`, `chunks/<chunkId>.json`, `locales/<lang>/<chunkId>.json`, `assets/<bgTag>.svg`). Accept injectable `shellDir` (default `apps/web/dist-shell/`) and fail fast with `"Run bun run build:web first"` if the prebuilt shell directory is absent.

#### 41. `packages/forge/src/pipeline.ts`, `packages/forge/src/cli.ts`, `packages/forge/src/index.ts` (Create)

*   **Type / Scope:** Two-Level Loop Orchestrator & CLI Entrypoint
*   **Proposed Changes:** `pipeline.ts` runs Stages 1–6 (routing Stage 4 bridge storylets through Stage 2's inner gate + checkpointing; max 3 retries/item; max 5 outer rounds; hard storylet ceiling `1.25x` target) invoking `@zerostory/harness` verifiers and emitting `PipelineEvent`s. `cli.ts` provides `bun run forge --world worlds/island-7-days/recipe.json [--clean-cache]` resolving provider config in precedence order: CLI flags > environment variables (`OPENAI_API_KEY`, `ZEROSTORY_BASE_URL`, `ZEROSTORY_MODEL`) > `.zerostory/settings.json`.

#### 42. `packages/forge/tests/forge.test.ts` & `packages/forge/tests/mock-llm.ts` (Create)

*   **Type / Scope:** Unit Tests & Exported Mock OpenAI Server Helper
*   **Proposed Changes:** `mock-llm.ts` exports `startMockLlmServer()` (reused by `apps/studio/tests/server.test.ts`). `forge.test.ts` tests 4-stage checkpoint reuse/invalidation, `fast-xml-parser` paint-order preservation + XSS stripping + `1080x1920` normalization, KV-cache prefix byte-identity, `json_object` + `extraBody` modes, 25-key translator batching, and chunked export layout with injectable `shellDir`.

#### 43. `worlds/island-7-days/recipe.json` (Create)

*   **Type / Scope:** Reference World Recipe
*   **Proposed Changes:** Define **7-Day Deserted Island Survival**: `chunkStrategy: "by_day"`, `ticksPerPhase: 24`, `maxPhase: 7`, 4 survival stats (`health`, `hydration`, `hunger`, `morale`), 3 playstyle axes (`cautious_bold`, `explorer_hoarder`, `signal_hermit`), `targetStorylets: 150`, `targetEndings: 20` (including 4 `secret: true` endings), 20 SVG scene briefs + shared hex palette (`#0B132B`, `#1C2541`, `#3A506B`, `#5BC0BE`, `#F4A261`, `#E76F51`, `#2A9D8F`, `#E9C46A`), 3–5 hand-authored EN and TH tone exemplars, `winRateBand: { min: 0.35, max: 0.60 }`, and `maxEndingShare: 0.30`.

---

#### Milestone 3: Thin Local Web Studio (`apps/studio`)

#### 44. `apps/studio/package.json`, `apps/studio/server/tsconfig.json`, `apps/studio/ui/tsconfig.json` (Create)

*   **Type / Scope:** Package Metadata & Split TypeScript Configs
*   **Proposed Changes:** Declare `@zerostory/studio` with `"type": "module"`, depending on `@zerostory/schema`, `@zerostory/forge`, `@zerostory/harness`, `fflate`, `svelte`, `@sveltejs/kit`, `@sveltejs/adapter-static`, `@sveltejs/vite-plugin-svelte`, `vite`, and `svelte-check`. Split Bun server `tsconfig.json` from SvelteKit UI `tsconfig.json` (extending `.svelte-kit/tsconfig.json`).

#### 45. `apps/studio/server/index.ts`, `apps/studio/server/routes.ts`, `apps/studio/server/ws.ts` (Create)

*   **Type / Scope:** Local Bun HTTP & WebSocket Server
*   **Proposed Changes:** Bind exclusively to `127.0.0.1`; generate per-launch `launchSecret` and implement `GET /auth?token=<launchSecret>` → `Set-Cookie: zerostory_session=<launchSecret>; HttpOnly; SameSite=Strict; Path=/` → redirect `/`; validate `Host`/`Origin` + session cookie across all REST, WS, and iframe routes; validate `<slug>` against `^[a-z0-9-]+$`; read `apiKey` exclusively from environment variables; implement all REST/WS endpoints from Technical Plan §6 including `GET /api/projects/:slug/export` (`.zip` via `fflate`); serve built SPA assets from `apps/studio/ui/build/`.

#### 46. `apps/studio/ui/svelte.config.js`, `apps/studio/ui/vite.config.ts`, `apps/studio/ui/src/app.html`, `apps/studio/ui/src/routes/+layout.ts` (Create)

*   **Type / Scope:** SvelteKit Static SPA Configuration & Shell
*   **Proposed Changes:** Configure `@sveltejs/adapter-static` with `fallback: "index.html"`, Vite dev proxy (`/auth`, `/api`, `/ws` → `127.0.0.1`), root HTML shell, and `export const ssr = false; export const prerender = false;` in `+layout.ts`.

#### 47. `apps/studio/ui/src/routes/+layout.svelte`, `apps/studio/ui/src/routes/+page.svelte`, `apps/studio/ui/src/lib/api.ts` (Create)

*   **Type / Scope:** SvelteKit App Shell, Projects Index & Typed API/WS Client
*   **Proposed Changes:** Provide top-level navigation, the `/` Projects Index page (list/create projects), and a typed HTTP + reconnecting WebSocket client relying on the browser's `HttpOnly` session cookie (zero client-side token handling).

#### 48. `apps/studio/ui/src/routes/settings/+page.svelte` (Create)

*   **Type / Scope:** Provider Settings View
*   **Proposed Changes:** Form for OpenAI-compatible `baseUrl`, `model`, `structuredOutputMode`, `extraBody` JSON, and `maxCalls` (displaying env-var `OPENAI_API_KEY` status without saving secrets to disk), with "Fetch Models" and "Test Connection (tok/s)" actions.

#### 49. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Create)

*   **Type / Scope:** Dynamic World Recipe Form
*   **Proposed Changes:** Structured editor for `WorldRecipe` (title, theme, stats, playstyle axes, `chunkStrategy`, target storylets/endings, SVG palette tokens, and EN/TH tone exemplars) with live Zod validation.

#### 50. `apps/studio/ui/src/routes/projects/[slug]/run/+page.svelte` (Create)

*   **Type / Scope:** Live Forge & Harness Progress Dashboard
*   **Proposed Changes:** Render real-time WebSocket `PipelineEvent` stream: active stage, tok/s, inner-loop accept/retry/dedup counters, outer-loop Monte Carlo win-rate and ending distribution bars, and Playwright pass/fail status.

#### 51. `apps/studio/ui/src/routes/projects/[slug]/coverage/+page.svelte` (Create)

*   **Type / Scope:** Embedded Phase/Beat Matrix + Coverage Heatmap View
*   **Proposed Changes:** Embed `/api/projects/:slug/report` (the self-contained HTML Phase/Beat Matrix + 1-hop Producer→Consumer report from `@zerostory/harness`) in a full-height iframe.

#### 52. `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte` (Create)

*   **Type / Scope:** `9:16` Preview & Export View
*   **Proposed Changes:** Embed `/api/projects/:slug/preview/index.html` in a toggleable `360x640` / `390x844` `9:16` iframe with EN/TH toggle and a static `.zip` export download button targeting `GET /api/projects/:slug/export`.

#### 53. `apps/studio/tests/server.test.ts` (Create)

*   **Type / Scope:** Studio Backend Integration Tests
*   **Proposed Changes:** Test `127.0.0.1`-only binding, `/auth?token=` cookie exchange, `Host`/`Origin` and missing-cookie rejection, `<slug>` path-traversal rejection, recipe CRUD validation, end-to-end build run against `startMockLlmServer()` (from `packages/forge/tests/mock-llm.ts`) using a minimal 10-storylet test recipe, WebSocket `PipelineEvent` streaming, `/api/projects/:slug/report` and `/api/projects/:slug/preview/*` cookie-authenticated responses, and `GET /api/projects/:slug/export` valid `.zip` output.

### Verification Plan

*   **Prerequisite Setup:** Run `bun install`, `bunx playwright install chromium`, and ensure Thai system fonts are installed on Linux hosts (e.g., `fonts-noto-core` / `fonts-thai-tlwg`).
*   **Compilation & Typecheck:** `bun run typecheck` (`tsc --noEmit` on `packages/*`, `apps/web`, and `apps/studio/server`, plus `svelte-kit sync && svelte-check` in `apps/studio/ui`), `bun run build:web` (verify `apps/web/dist-shell/` JS `<20 KB` gzipped), and `bun run build:studio`.
*   **Static Analysis & Linting:** `bun run lint` (`biome check .`, asserting zero lint/format errors and zero `eval`/`new Function` usage). Determinism (`Math.random` ban in `packages/engine/src`) is enforced by `packages/engine/tests/engine.test.ts`.
*   **Unit Tests & Coverage:** `bun test --coverage packages/schema packages/engine packages/harness` enforcing `>=85%` line and function coverage (`bunfig.toml`), plus `bun test packages/forge apps/studio`.
*   **E2E / Integration Gates:**
    1. **Milestone 1 Gate:** Run `bun run build:web && bun test apps/web/tests/smoke.test.ts` against `mini-island` bundled with `apps/web/dist-shell/` in both `en` and `th` (`360x640` and `390x844`), asserting 0 console/network errors, `chunk-2` lazy-load fetch, non-zero rendered SVG bounding boxes, 0 text overflow, and `1080x1920` Canvas PNG export with non-blank pixel variance.
    2. **Milestone 2 Reference World Gate:** Run `bun run build:web && bun run forge --world worlds/island-7-days/recipe.json` against DGX Spark (`qwen4-35B-A3B`) end-to-end with zero manual edits to generated artifacts; verify all harness gates pass (0 unreachable non-secret endings across 20 endings, per-ending share `<=30%`, EN and TH Playwright smoke tests pass), followed by 3 human editorial playtest runs (pass criteria: zero broken Thai grammar, zero narrative contradictions, zero UI overlap) plus a manual real-device iOS Safari check before publishing.
    3. **Milestone 3 Studio Gate:** Run `bun run build:web && bun run build:studio && bun test apps/studio/tests/server.test.ts` verifying cookie auth, live WebSocket `PipelineEvent` streaming against `startMockLlmServer()` on a 10-storylet test recipe, HTTP 200 on `/api/projects/:slug/report` and `/api/projects/:slug/preview/index.html`, and a valid `.zip` archive from `GET /api/projects/:slug/export`.

--------------------------------------------------------------------------------

*Drafted with EGM*
