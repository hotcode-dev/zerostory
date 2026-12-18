# ZeroStory v1: Local-First AI-Native Storyteller Game Framework

* **Author:** ntsd
* **Date:** 2026-12-19

## Overview

ZeroStory v1 is an open-source (Apache 2.0), local-first game factory built with Bun and TypeScript. Its first concrete goal is to dogfood the framework by generating, verifying, and shipping **7-Day Deserted Island Survival** as a buttons-only `9:16` mobile viral web game (3–5 minutes per run, 20–35 turns, ~120–180 storylets, with a shareable `1080x1920` PNG result/obituary card).

All heavy AI work runs offline at build time against a local OpenAI-compatible LLM (`qwen4-35B-A3B` on a DGX Spark, running sequentially with 1 worker for continuity and simplicity). The pipeline generates English-first game logic separated from i18n locale files (`en` and automated `th` translation) plus a 15–25 scene SVG asset palette, verifies and patches output autonomously with zero manual hand-editing of generated files, and exports a chunked, lazy-loaded static web bundle. A thin local Web Studio (`apps/studio`) is included in v1 for configuring providers and game/ending parameters, monitoring live forge and harness runs over WebSockets, viewing read-only diagnostics, previewing the `9:16` game, and exporting the static bundle.

## Analysis

Six review lenses (Contrarian/YAGNI, Cost & Compute, UX & Developer Ergonomics, Schema & Compatibility, Observability & Debuggability, and Implementation Readiness) identified the following core objections and failure modes:

### 1. Premature Surface Area & The Storylet "Graph Viewer" Trap
* Building four packages (`schema`, `engine`, `forge`, `harness`) plus two web apps (`web` and SvelteKit `studio`) in parallel risks rewriting Studio UI components every time the world schema or `PipelineEvent` contract changes during dogfooding.
* Quality-Based Narrative (QBN) storylets are matched by state predicates, not fixed parent-child edges. Rendering 120–180 predicate-matched storylets as a node-edge graph produces an unreadable hairball that misrepresents actual runtime flow. A **Day/Beat Matrix + Reachability/Coverage Heatmap** matches how storylet engines actually work.

### 2. Generic Chunked Lazy Loading Strategy (Online-First)
* Because players load Turn 1 online, strict full-offline play is not required in v1. However, lazy loading is required so Turn 1 paints quickly without downloading the entire world and all locales upfront.
* Chunking is **not hardcoded to days**. Instead, `@zerostory/engine` loads generic `chunkId` partitions declared in `manifest.json` (`chunks/global.json`, `chunks/{chunkId}.json`, matching `locales/{lang}/{chunkId}.json`, and lazy-loaded `assets/{bg_tag}.svg`), with `prefetchNext` hints per chunk.
* Each world configures its own partitioning strategy (e.g., `by_day` for the 7-day island survival game, or `by_chapter`, `by_act`, `by_region`, `by_age_phase` for future games) without changing engine or loader code.

### 3. The "Syntactically Valid Slop" & Ending-Collapse Trap Under Zero-Touch Generation
* Automated gates (Zod, Monte Carlo win-rate bands, deduplication, Playwright) verify structural integrity and balance, not whether the writing is tense, funny, or natural in Thai.
* **Ending collapse vs. *1 in 8 Billion*:** A survival game that only checks basic stat deaths (`health <= 0` → Dead, `day > 7` → Rescued) collapses 90% of players into 2–3 generic outcomes, killing viral sharing. To match the shareability of *1 in 8 Billion* without generating 100 thin, unreachable endings, v1 combines:
  1. **15–25 distinct authored endings** triggered by flags, items, and playstyle axes (multiple rescue paths, secret/weird endings, and specific ironic deaths rather than generic starvation).
  2. **Compositional `1080x1920` Result Cards** combining `(Authored Ending + Dominant Playstyle Archetype Title + Key Milestone Highlights + Final Stats)` so players get personalized, shareable identities.
  3. **An Ending-Diversity Harness Gate** requiring 0 unreachable authored endings and capping any single ending's Monte Carlo share (e.g., max 25–30% across diverse bot profiles: Greedy, Reckless, Cautious, Explorer, Random).
* Preserving zero-touch builds (never hand-editing generated `world.json` or locale files) still requires two human-owned inputs: (a) 3–5 hand-authored tone/style exemplar storylets in the prompt config for EN and TH voice, and (b) a pre-launch playtest gate where tone or pacing defects are fixed upstream in prompts, world rules, or harness checks.

### 4. Local `qwen4-35B-A3B` (3B Active) Sequential Generation Failure Modes
* **Continuity & schema drift:** Dropping parallel workers (running 1 sequential worker) eliminates cross-worker race collisions. Pairing sequential execution with a **2-stage Skeleton → Expand** pipeline — Stage 1 generates the World Bible (stats, flags, items, 7-day beats, 15–25 `bg_tag` briefs) and a compact 120–180 item storylet outline; Stage 2 expands each outline ID sequentially under strict JSON Schema constrained to World Bible enums — keeps continuity tight and checkpointing straightforward.
* **SVG visual quality & security:** Raw LLM SVGs often clip, overlap, or emit unsafe tags. The pipeline needs strict XML parsing, an allowlist (no `<script>`, event handlers, `<foreignObject>`, or external `href`), fixed `viewBox`, shared palette tokens, and a Playwright check for non-empty bounding box and non-blank pixel variance.
* **Thai translation & layout bugs:** Automated EN→TH translation commonly translates or drops interpolation placeholders (`{hunger}` → `{ความหิว}`) and breaks tight `9:16` button layouts because Thai has no word spaces and stacked vowels/tone marks. Harness gates must enforce 100% key parity, exact `{{token}}` placeholder parity, per-slot character budgets, and Playwright `9:16` overflow checks in both `en` and `th`.

### 5. Incremental Harness Loop, Self-Repair Oscillation & Deduplication Runtime
* Waiting until all 120–180 storylets are generated before running checks wastes compute and lets bad flags or duplicates cascade. Instead, the forge and harness run as a **two-level closed loop**:
  * **Inner loop (per-storylet / per-chunk, `<100ms`):** Immediately after each storylet is generated, run Zod schema, World Bible enum/reference checks, and MinHash + TF-IDF deduplication against already-accepted storylets. Invalid or duplicate items are regenerated on the spot (max 2–3 retries) before moving to the next outline item. Keeping the system prompt + World Bible prefix byte-identical across sequential calls also maximizes KV-cache prefix reuse on DGX Spark.
  * **Outer loop (Monte Carlo gap-fill + 3-tier repair, capped at 3–5 rounds):** Once all chunks exist, run static reachability + 500–1,000 seeded Monte Carlo bot runs. If an ending is unreachable or a phase/chunk is thin, the harness generates a **targeted bridge brief** (e.g., "generate 1–2 storylets in chunk X producing flag Y") under a hard storylet ceiling, then applies the 3-tier repair contract:
    1. **Tier 1 (Deterministic, 0 LLM):** SVG sanitization and deterministic numeric stat-delta tuning for win-rate bands and ending-share caps (run *after* structural reachability converges, preventing oscillation).
    2. **Tier 2 (Targeted LLM, max 2–3 retries):** Regenerating individual invalid/duplicate storylets, failed translation keys, invalid SVGs, or missing bridge storylets.
    3. **Tier 3 (Fail-fast):** Hard cap reached without convergence, or Playwright UI/engine bugs (never ask JSON repair to patch TypeScript or CSS).
* Deduplication uses a zero-dependency **2-tier approach in Bun** (MinHash/n-gram + TF-IDF cosine similarity over outline premises and storylet text) with an optional `/v1/embeddings` hook if a local embedding server is configured later, avoiding a mandatory second model server in v1.

### 6. Runtime Determinism, iOS Safari PNG Export & Save Compatibility
* **Engine determinism:** `packages/engine` must use an injected seeded PRNG (e.g., Mulberry32) with zero `Math.random()` calls so any failing Monte Carlo run replays deterministically from `(seed, strategy, choiceTrace)`.
* **Typed predicate AST:** Conditions must use a Zod discriminated union AST (`stat_lt`, `has_flag`, `day_eq`, `and`, `or`, `not`) rather than string expressions or `eval()`.
* **iOS Safari PNG export:** `html2canvas` and SVG `<foreignObject>` frequently fail on iOS Safari (tainted canvas, dropped Thai web fonts). Rendering the `1080x1920` card directly with HTML5 Canvas 2D after `await document.fonts.ready` (rasterizing sanitized SVGs to `Image` with explicit dimensions) avoids these failures.
* **Save & checkpoint versioning:** Checkpoints must be keyed by content hash `(worldBibleHash + outlineId + promptVersion + modelId)` with atomic `.tmp` → rename writes. `WorldBundle` and `localStorage` saves must include `schemaVersion` + `worldHash` so updates reset incompatible saves cleanly.

## Goals vs. Non-Goals

* **In-Scope Goals (v1):**
  * Monorepo built with Bun and TypeScript: `packages/schema`, `packages/engine`, `packages/forge`, `packages/harness`, `apps/web`, and `apps/studio`.
  * Dogfood and ship **7-Day Deserted Island Survival** as a buttons-only `9:16` mobile viral web game (3–5 min / 20–35 turn runs, ~120–180 storylets, 15–25 distinct authored endings + compositional playstyle archetype cards).
  * Pluggable `ActionRouter` interface and optional schema extension fields (`hiddenOutcomeBuckets`, `allowFreeText`) in `packages/schema` and `packages/engine`: v1 ships only `DeterministicButtonRouter`, while keeping a clean seam to plug in a local WASM model router or online `Jev` router in v2 without rewriting engine state transitions or chunk loading.
  * Zero-touch build pipeline against OpenAI-compatible local LLMs (`qwen4-35B-A3B`, sequential 1-worker 2-stage Skeleton → Expand inside a two-level incremental + gap-filling harness loop, stable KV-cache prompt prefix, content-hashed resumable checkpoints).
  * Strict separation of structural logic (`chunks/{chunkId}.json`) from i18n locale tables (`locales/{lang}/{chunkId}.json`, EN-first + automated TH translation, extensible to additional languages).
  * 15–25 style-locked SVG scene palette generated by the local LLM, sanitized and render-verified (with an optional `.webp` image-endpoint plug-in).
  * Automated harness gates: Zod + referential integrity, static reachability, zero-dependency 2-tier deduplication (MinHash + TF-IDF with optional `/v1/embeddings`), 500–1,000 seeded Monte Carlo bot runs (enforcing win-rate bands, 0 unreachable endings, and per-ending share caps), EN→TH placeholder/length QA, Playwright `9:16` smoke tests in both `en` and `th` (including `1080x1920` Canvas PNG export), and 3-tier self-repair.
  * Generic `chunkId` lazy loading for `apps/web` (`manifest.json` + `global` + initial chunk + active locale upfront, background prefetch via `prefetchNext` and lazy-loaded SVGs; configurable per world, e.g., `by_day`, `by_chapter`, `by_region`).
  * Thin local `apps/studio` (SvelteKit SPA + Bun HTTP/WebSocket backend) for provider settings, dynamic game/ending parameter config, live progress streaming, Phase/Beat Matrix + Coverage Heatmap diagnostics (with 1-hop Flag/Item Producer→Consumer inspector), `9:16` preview, and static export.
* **Out-of-Scope Non-Goals (Deferred Past v1):**
  * Strict full-offline play / Service Worker precaching of all chunks (players load Turn 1 online; lazy-loaded chunks are prioritized instead).
  * Parallel multi-worker forge execution (single sequential worker is simpler and avoids continuity collisions on DGX Spark).
  * Bounded free-text `SystemOneRouter` implementations (both local ONNX/WASM and online `Jev` Edge router) and free-text UI — only the pluggable `ActionRouter` interface and optional schema seam are included in v1.
  * Single-file portable `game.html` export.
  * Linear Viral Quiz and Long-Form Life-Sim archetypes.
  * Interactive manual visual Storylet Graph Editor in Studio (conflicts with zero-touch workflow).
  * Fine-tuning data flywheel.

## Alternatives Weighed

* **Full Local ONNX/WASM Free-Text Router (`e5-small` + `mDeBERTa-v3`) in v1:** Rejected by author in favor of buttons-only v1 (Option D). Loading 180–280 MB of ONNX models consumes 350–600 MB of WASM heap, crashing iOS Safari tabs and hurting mobile load times.
* **Tiny Local Embedding-Only Router (no NLI) in v1:** Rejected by author. Cosine similarity alone cannot determine whether a player action is physically possible (`isPossible`), breaking the zero-hallucination deflection guarantee.
* **Online Edge Router (`Jev` / Cloudflare Worker) in v1:** Rejected by author for v1 to keep the dogfooded web game strictly zero-backend and offline-capable.
* **Single-File Portable `game.html` Export in v1:** Rejected by author in favor of multi-file static output with lazy loading and browser caching.
* **Manual Hand-Editing of Generated `world.json` Before Ship:** Rejected by author; zero-touch autonomous pipeline output is a hard requirement.
* **Deferring `apps/studio` Completely Out of v1:** Rejected by author; Studio is kept in v1 to configure game/ending parameters without editing config files manually, scoped as a thin UI sequenced after the core engine and forge stabilize.
* **Full State-Space BFS/DFS Reachability:** Rejected during ideation due to combinatorial state-space explosion across days, hours, stats, inventory, and flags; replaced by static producer/consumer reachability checks plus seeded Monte Carlo bot simulation.
* **Strict Full-Offline Play via Monolithic `world.json`:** Rejected by author in favor of online-first generic `chunkId` lazy loading (`manifest.json` + `global` + `chunks/{chunkId}.json` + lazy SVGs), since players load Turn 1 online anyway and future games may partition by chapter, region, or phase rather than day.
* **Hardcoded Day-Based Chunking:** Rejected by author; replaced with generic `chunkId` + `prefetchNext` manifests so the loader stays genre- and structure-agnostic.
* **Node-Edge DAG Graph Viewer in Studio:** Replaced with a Phase/Beat Matrix + Reachability/Coverage Heatmap (plus 1-hop Flag/Item Producer→Consumer inspector), which directly exposes dead content, repetition fatigue, and pacing valleys in predicate-matched QBN worlds.
* **Parallel 3-Worker Forge Execution:** Rejected by author in favor of 1 sequential worker to eliminate cross-worker continuity collisions and simplify checkpointing.
* **LLM-Only Balance Self-Repair:** Replaced with a 3-tier repair contract (deterministic numeric tuner first, targeted LLM regeneration second, fail-fast third) to prevent oscillation across global win-rate metrics.

## Key Decisions & Staging for Next Steps

* **Vertical-Slice Staging Within v1:**
  1. **Milestone 1 (Playable Core):** `packages/schema` (typed predicate AST, `schemaVersion`, generic `chunkId` manifest, optional `ActionRouter` / `hiddenOutcomeBuckets` extension seam), `packages/engine` (seeded PRNG, deterministic survival loop, `DeterministicButtonRouter` behind the `ActionRouter` interface, generic `chunkId` + i18n loader), and `apps/web` (zero-framework TypeScript bundled with `Bun.build`, `9:16` shell, Canvas 2D `1080x1920` PNG card, generic chunk lazy loading + `prefetchNext`), verified with a 10-storylet fixture.
  2. **Milestone 2 (Zero-Touch Forge + Harness CLI):** 2-stage Skeleton → Expand sequential forge (1 worker, content-hashed checkpoints), SVG pipeline + sanitizer, EN→TH translator, harness gates (static reachability, MinHash + TF-IDF dedup with optional `/v1/embeddings`, seeded Monte Carlo, i18n QA, Playwright `en` + `th`), 3-tier self-repair, and static HTML Phase/Beat Matrix diagnostic report. Dogfood and ship **7-Day Deserted Island Survival** at this milestone.
  3. **Milestone 3 (Thin Local Studio):** SvelteKit SPA + Bun HTTP/WS wrapper consuming the stabilized `PipelineEvent` stream (provider settings, dynamic game/ending parameter forms, live progress, Phase/Beat Matrix + Coverage Heatmap with 1-hop Flag/Item inspector, `9:16` preview, static export).
