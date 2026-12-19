# ZeroStory Narrative Quality, QBN State Consistency, and Localization QA

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-20

--------------------------------------------------------------------------------

## Overview

ZeroStory generates branching `9:16` bilingual (`en` / `th`) mobile survival worlds from a single `WorldRecipe` JSON file using OpenAI-compatible LLMs (`@zerostory/forge`), verifies them with static checks and Monte Carlo simulations (`@zerostory/harness`), and exports a client-only static web bundle (`apps/web`, `<20 KB` gzipped JS).

This design upgrades ZeroStory's generation, verification, and localization pipeline based on empirical failures observed during a live `worlds/lighthouse-test` build:

1.  **Wave 1A (P0 — QBN State Consistency & Phase Diagnostics):** Enforce deterministic Quality-Based Narrative (QBN) ownership and flag-lifecycle rules in `@zerostory/harness`, wire static missing-producer diagnostics into Stage 4's repair loop with inner-gate fulfillment verification, and report unreachable chunks and early death spirals in Monte Carlo runs.
2.  **Wave 1B (P0 — Decoupled Post-Build Translation, Mixed-Language QA & Playthrough Transcripts):** Support an optional `translationProvider` configuration so Stages 1–4 generate and verify English using the primary Forge model while Stage 5 translates finished English worlds using a separate Thai-capable model (e.g., OpenThai 2.0 27B), block mixed-language English leaks in Thai strings (`I18N_LATIN_LEAK`), and emit per-ending Markdown playthrough transcripts (`en` / `th`) from Monte Carlo traces.

### Terminology & Pipeline Baseline

*   **QBN (Quality-Based Narrative):** Narrative model where storylets unlock based on player state predicates (`stat`, `flag`, `item`, `phase`) rather than a fixed linear tree.
*   **Chunk vs. Phase:** A *phase* is a numeric progression step (`phase = 1..maxPhase`, e.g., Day 1, Day 2). A *chunk* is a lazily loaded bundle unit (`day1`, `day2`, etc.) mapped to storylets; each phase has one or more chunks in `manifest.chunks`.
*   **WorldBible:** Structured Stage 1 schema defining stats, axes, flags, items, phases, endings, archetypes, background tags, and storylet outline.
*   **Studio:** Local SvelteKit web dashboard (`apps/studio`) for editing `WorldRecipe` files, configuring provider settings, and running Forge builds.
*   **`enExemplars` / `thExemplars`:** Optional author-provided tone/voice example snippets in `WorldRecipe` injected into English generation (Stage 2) and Thai translation (Stage 5).
*   **6-Stage Pipeline:** Stage 1 (Outline, `WorldBible`, `globalEn`), Stage 2 (Storylet expansion with KV-cached system prefix and per-storylet *inner gate*), Stage 3 (Procedural vector `SceneSpec` generation), Stage 4 (*Outer verification & repair loop* running static checks, Monte Carlo, and repair bridges), Stage 5 (Localization & i18n QA with per-key retries), Stage 6 (Static bundle export & coverage report).
*   **Diagnostic Tiers:**
    *   **Tier 1:** Structural/state-machine correctness checked statically (e.g., invalid references, ownership violations). Tier 1 `error` fails Stage 2's inner gate (triggering immediate retry) or fails the Forge build if unresolved after Stage 4.
    *   **Tier 2:** Pacing, reachability, and localization quality checked statically, via Monte Carlo, or via i18n QA. Tier 2 `error` triggers retries (Stage 5) or fails the build; Tier 2 `warning` is surfaced in CLI logs and the Coverage Report without aborting the build.
    *   **Tier 3:** Runtime browser smoke checks (Playwright).

## The Problem

Running a full Forge + Harness build of `worlds/lighthouse-test` (`12` storylets, `4` endings, `2` phases) on `qwen4-35b-a3b` exposed concrete quality and verification gaps:

1.  **Unrepaired missing item producers:** `validateWorldStatic` detected `3` `[MISSING_ITEM_PRODUCER]` errors (`rusty_flashlight`, `emergency_flare`, `coastguard_radio`), but Stage 4's repair loop only consumed `MonteCarloReport.bridgeBriefs` and ignored static missing-producer errors. Separately, `applyEffects` silently no-ops `remove_item` when the player does not own the item, allowing prose that uses or discards items the player never acquired.
2.  **Unreachable phases and early death spirals:** `day1` storylets drained lethal stats until `99.9%` of Monte Carlo runs ended in `ending_blackout` after `5.4` turns. All `9` storylets in `day2` — including all `3` Stage 4 repair bridges — received `0` visits, because Monte Carlo did not aggregate per-chunk visits or flag early-phase death spirals.
3.  **Coupled English/Thai LLM model and mixed-language leaks:** Local models that generate strong English QBN storylets in Stages 1–4 often degrade on Thai prose in Stage 5. Currently, Stage 5 is forced to reuse the primary Forge `provider`, and `validateLocalePair` in `packages/harness/src/i18n-qa.ts` only checks whether short labels contain at least one Thai character and prose contains at least 50% Thai characters. As a result, `"ทางออกของนัก smuggling"` passed Stage 5 QA without triggering a retry, and authors have no way to read a complete translated playthrough without clicking through the browser shell.

## Goals

*   **G1 (Zero unrepaired item/flag ownership gaps):** Reject `remove_item` actions lacking a guaranteed `has_item` prerequisite in Stage 2's inner gate, flag `CLEAR_FLAG_WITHOUT_PRODUCER` and `TERMINAL_FLAG_CLEARED`, and automatically generate and verify Stage 4 producer bridges for `MISSING_ITEM_PRODUCER` and `MISSING_FLAG_PRODUCER` diagnostics.
*   **G2 (Surface unreachable phases and death spirals):** Aggregate `chunkVisits` in Monte Carlo and emit `UNREACHABLE_CHUNK` and `EARLY_DEATH_SPIRAL` warnings so broken pacing is visible in CLI output and the Coverage Report, plus add a `MISSING_PHASE_BEAT_CHECKPOINT` warning and Stage 1 prompt directive for reflective phase-transition beats.
*   **G3 (Decouple Stage 5 translation provider and block mixed-language Thai leaks):** Allow Stages 1–4 to generate English exclusively with `provider`, allow skipping Stage 5 (`--skip-translation`) to ship/verify English first, and allow configuring an optional `translationProvider` (e.g., OpenThai 2.0 27B) via `.zerostory/settings.json`, env vars, CLI flags, or Studio Settings so Stage 5 runs or re-runs on cached Stages 1–4 without re-generating English. Add `I18N_LATIN_LEAK` to `validateLocalePair` so Stage 5 automatically retries offending Thai keys.
*   **G4 (Deterministic bilingual playthrough transcripts):** Emit one Markdown playthrough transcript per reached ending (plus up to one soft-lock trace) for each configured locale (`en`, `th`) in `<100 ms` target runtime with `0` LLM calls by reusing Monte Carlo's deterministic engine stepping.

## Non-Goals

*   **Splitting Stage 2's global `WorldBible` system prefix:** `buildStage2Prefix` stays compact (`~450–800` tokens projected); splitting it per phase breaks `sglang`/`vLLM` KV-cache reuse and is deferred until a larger benchmark proves it is needed.
*   **Automated Stage 4 stat-balance repair for `EARLY_DEATH_SPIRAL`:** Wave 1 detects and reports early death spirals and `0`-visit chunks as Tier 2 warnings rather than introducing a multi-round stat-rebalancing feedback controller in Stage 4.
*   **LLM-as-a-judge semantic checks in Stage 2's inner gate:** All new harness checks in this design are deterministic.
*   **Result Card layout changes or `epitaph` rendering (`apps/web/src/card-renderer.ts`):** The live card renderer is already `1080x1350`, guards overflow before `footerY = 1126` via `truncateMilestonesToHeight`, and already renders `archetypeTitle` and `phaseLabel`.
*   **Breaking changes to existing `recipe.json` or `dist/` bundle formats:** All schema and settings additions are strictly optional.

## Open Questions

*   **Q1 (`TERMINAL_FLAG_CLEARED` severity):** Should clearing a non-repeatable ending-required flag be a Tier 1 `error` (failing the build) or a Tier 1 `warning` by default? *(Default in plan: Tier 1 `warning`.)*
*   **Q2 (Post-retry `I18N_LATIN_LEAK` handling):** If a Thai key still contains a non-allowlisted Latin word (such as a world-specific proper noun) after exhausting Stage 5's 3 retries, should Stage 5 downgrade the residual `I18N_LATIN_LEAK` to a Tier 2 `warning` and emit the best attempt, or abort the build? *(Default in plan: exempt `ui.world_title` and downgrade residual `I18N_LATIN_LEAK` after retry exhaustion to a Tier 2 `warning` so legitimate proper nouns cannot brick a build.)*

## Critical User Journeys (CUJs)

### CUJ 1: Author runs Forge + Harness and gets automated missing-producer repair and pacing diagnostics

*   **Given:** A `WorldRecipe` and a working OpenAI-compatible LLM endpoint for English generation.
*   **When:** The author runs `bun run forge --world worlds/<slug>/recipe.json` (or starts a run from Studio).
*   **Then:** Stage 2 rejects any action that removes an unowned item, Stage 4 automatically generates and inner-gate-verifies bridge storylets for missing consumed flags/items, and Monte Carlo reports any `0`-visit chunks or phase-1 death spirals as warnings.

### CUJ 2: Author generates English first, then translates with a separate Thai model

*   **Given:** A `WorldRecipe` with `locales: ["en", "th"]`, a primary English Forge model (`provider`), and a Thai-capable translation model (`translationProvider`, e.g., OpenThai 2.0 27B).
*   **When:** The author runs Forge with `--skip-translation` to verify the English world, and then runs Forge with `translationProvider` configured in `.zerostory/settings.json` (or via `--translation-base-url` / `--translation-model` or Studio Settings).
*   **Then:** Stages 1–4 hit `.zerostory-cache` with `0` English regeneration calls, Stage 5 translates all chunks using `translationProvider`, and `I18N_LATIN_LEAK` automatically retries any Thai string containing leaked English words.

### CUJ 3: Author audits bilingual playthroughs in narrative order

*   **Given:** A built world bundle in `worlds/<slug>/dist/` and a completed Monte Carlo run.
*   **When:** The author runs the harness CLI with `--transcripts` (or completes a Forge run).
*   **Then:** `@zerostory/harness` writes one Markdown transcript per reached ending (plus up to one soft-lock trace) for each configured locale (`en`, `th`) under `worlds/<slug>/transcripts/`, containing run metadata, per-turn localized prose, stat snapshots, and the final ending epilogue.

## Technical Plan (Architecture)

The design extends ZeroStory's existing package boundaries without changing the client-only runtime or `apps/web` bundle.

```text
WorldRecipe
  │
  ▼
Stage 1 (WorldBible + globalEn + reflective beat directive)         [provider: English LLM]
  │
  ▼
Stage 2 (Storylets + Inner Gate: REMOVE_ITEM_WITHOUT_OWNERSHIP)     [provider: English LLM]
  │
  ▼
Stage 3 (Procedural SceneSpec generation)                           [provider: English LLM]
  │
  ▼
Stage 4 (Outer Verification & Repair Loop)                          [provider: English LLM]
  ├─► validateWorldStatic
  │     • MISSING_ITEM_PRODUCER / MISSING_FLAG_PRODUCER ─► BridgeBrief(reason: "missing_producer")
  │     • CLEAR_FLAG_WITHOUT_PRODUCER (Tier 1 error) / TERMINAL_FLAG_CLEARED (Tier 1 warning)
  │     • MISSING_PHASE_BEAT_CHECKPOINT (Tier 2 warning)
  ├─► runMonteCarlo
  │     • chunkVisits aggregation ─► UNREACHABLE_CHUNK (Tier 2 warning)
  │     • phase-1 death tracking ─► EARLY_DEATH_SPIRAL (Tier 2 warning)
  └─► Repair Bridges: union(staticProducerBriefs, lastMc.bridgeBriefs)
        • Inner-gate fulfillment contract asserts add_item / set_flag is emitted
  │
  ▼  (optional --skip-translation stops here for English-only builds; Stages 1–4 cached)
Stage 5 (Localization + i18n QA)                                    [translationProvider ?? provider]
  ├─► validateLocalePair (+ I18N_LATIN_LEAK for th) ─► per-key retry in translator.ts
  └─► Stage 5 cache keyed by translationProvider.model (isolated from Stages 1–4)
  │
  ▼
Stage 6 (Static Export + Coverage Report + dumpLocaleTranscripts)
  └─► Shared replay helper from monte-carlo.ts ─► worlds/<slug>/transcripts/<locale>/<endingId>.md
```

### 1. Wave 1A: Deterministic QBN State Consistency, Stage 4 Repair & Pacing Diagnostics

*   **Ownership prerequisite in Stage 2 inner gate (`packages/harness/src/static-validator.ts`):**
    *   In `validateStoryletAgainstBible`, inspect every `Action.effects` entry with `op === "remove_item"`.
    *   Require that either `storylet.condition` or `action.condition` logically guarantees ownership of `item` under strict boolean necessity: direct `has_item(item)` matches; `and` succeeds if *any* child guarantees `item`; `or` succeeds only if *all* children guarantee `item`; `not` and all other predicates return `false`.
    *   If ownership is not guaranteed, emit Tier 1 `error` `REMOVE_ITEM_WITHOUT_OWNERSHIP` so Stage 2 retries the storylet immediately.
*   **Flag lifecycle guards (`packages/harness/src/static-validator.ts`):**
    *   In `validateWorldStatic`, after building `producerConsumerMap`, inspect every `clear_flag` effect across all storylets:
        *   If the flag has `0` producers anywhere, emit Tier 1 `error` `CLEAR_FLAG_WITHOUT_PRODUCER`.
        *   If the flag has `> 0` producers, every producer is non-repeatable (`repeatable === false`), and the flag is required by a non-secret ending trigger, emit Tier 1 `warning` `TERMINAL_FLAG_CLEARED`.
*   **Reflective milestone beat guidance (`packages/forge/src/prompts.ts`, `packages/harness/src/static-validator.ts`):**
    *   Add a concise directive in Stage 1 prompting to include at least one `isBeatCheckpoint: true`, `repeatable: false` transition beat per phase boundary that records a milestone.
    *   In `validateWorldStatic`, emit Tier 2 `warning` `MISSING_PHASE_BEAT_CHECKPOINT` when `globalChunk.maxPhase >= 2` and no storylet has `isBeatCheckpoint === true`.
*   **Static missing-producer auto-repair with inner-gate fulfillment (`packages/schema/src/events.ts`, `packages/forge/src/pipeline.ts`, `packages/forge/src/prompts.ts`):**
    *   Extend `BridgeBriefSchema.shape.reason` with `"missing_producer"`.
    *   In Stage 4's repair loop, derive `staticProducerBriefs` from `lastStatic.producerConsumerMap` for every consumed `flag` or `item` with `0` producers. Resolve target chunk by taking the earliest chunk index among storylet consumers (filtering out non-storylet consumer entries such as `"ending:<id>"` and `"avatar.moodRules[<i>]"` and falling back to the initial chunk).
    *   Merge `staticProducerBriefs` ahead of `lastMc.bridgeBriefs` (deduplicated by `missingItem`/`missingFlag` and bounded by `storyletCeiling`).
    *   Enforce an inner-gate fulfillment contract in `expandOneStorylet` for `missing_producer` bridges: reject and retry any generated bridge candidate that does not emit an `add_item(brief.missingItem)` or `set_flag(brief.missingFlag)` effect without gating that action on owning the missing item/flag. Forward `negativeConstraint` on bridge retries and include `brief.missingItem ?? brief.missingFlag` in the synthetic outline premise so cache keys never collide across bridges in the same chunk.
*   **Monte Carlo phase-reachability and death-spiral diagnostics (`packages/harness/src/monte-carlo.ts`):**
    *   Aggregate `chunkVisits: Record<string, number>` on `MonteCarloReport`, initialized to `0` for every chunk in `bundle.manifest.chunks` and summed from `storyletVisits` for storylets belonging to each chunk.
    *   Emit Tier 2 `warning` `UNREACHABLE_CHUNK` for any manifest chunk with `0` visits across all runs.
    *   Track `phase1DeathTerminations` (runs ending in a `death`-category ending while `state.phase === 1`); if `bundle.globalChunk.maxPhase >= 2` and `phase1DeathTerminations / totalRuns > 0.8`, emit Tier 2 `warning` `EARLY_DEATH_SPIRAL`.

### 2. Wave 1B: Decoupled Post-Build `translationProvider`, `I18N_LATIN_LEAK` & Playthrough Transcripts

*   **Decoupled Stage 5 `translationProvider` (`packages/schema/src/events.ts`, `packages/forge/src/pipeline.ts`, `packages/forge/src/cli.ts`, `apps/studio/server/routes.ts`, `apps/studio/ui/src/lib/api.ts`, `apps/studio/ui/src/routes/settings/+page.svelte`):**
    *   Add a sibling `StudioSettingsSchema = ProviderConfigSchema.extend({ translationProvider: ProviderConfigSchema.optional() })` so `ProviderConfigSchema` stays flat and non-recursive.
    *   Stages 1–4 always run on `provider` (English). Stage 5 can be skipped via `skipTranslation` (`--skip-translation`) to produce or verify an English-only build first.
    *   When Stage 5 runs and `translationProvider` is configured (via `.zerostory/settings.json`, env vars `ZEROSTORY_TRANSLATION_BASE_URL` / `ZEROSTORY_TRANSLATION_MODEL`, CLI flags `--translation-base-url` / `--translation-model`, or Studio Settings), Stage 5 instantiates a dedicated `LlmClient` using `translationApiKey ?? process.env.ZEROSTORY_TRANSLATION_API_KEY ?? apiKey`. When omitted, Stage 5 reuses the primary `LlmClient` with no behavior change.
    *   Pass `translationProvider?.model ?? provider.model` into `computeStage5Hash` in both `runForgePipeline` and `inspectForgeProgress` so switching the Stage 5 model (e.g., to OpenThai 2.0 27B) invalidates only Stage 5 cache entries while reusing Stages 1–4 from `.zerostory-cache`.
*   **Mixed-language leak check (`packages/harness/src/i18n-qa.ts`, `packages/forge/src/translator.ts`):**
    *   In `validateLocalePair` when `targetLocale === "th"`, strip `{{...}}` placeholders and check non-title keys (`key !== "ui.world_title"`) for contiguous 3+ letter ASCII words not in a case-sensitive allowlist of common uppercase survival/tech acronyms (`SOS`, `GPS`, `VHF`, `LED`, `DNA`, `USB`, overridable via a 6th positional parameter on `validateLocalePair`).
    *   Flag offending keys with `I18N_LATIN_LEAK` (Tier 2 `error`) so `translateLocaleChunk` retries them with diagnostic feedback. If a key still fails only `I18N_LATIN_LEAK` after exhausting `maxRetries`, downgrade the residual diagnostic to a Tier 2 `warning` and accept the best attempt so legitimate proper nouns do not abort the build.
*   **Per-ending Markdown transcript dumper (`packages/harness/src/monte-carlo.ts`, `packages/harness/src/transcript.ts`, `packages/harness/src/cli.ts`):**
    *   Extract a shared deterministic trace-stepping helper from `monte-carlo.ts` so `transcript.ts` reuses the exact engine lifecycle (`createInitialState`, `applyEffects`, `interpolateText`, persona rolling via `rollPersonaIndices` / `resolvePersonaView`) without duplicating simulation logic.
    *   Select `1` `sampleTrace` per reached ending from `mcReport.endingCoverage` plus up to `1` soft-lock trace from `mcReport.diagnostics` (`code === "MONTE_CARLO_SOFT_LOCK"`), and write `<outDir>/<locale>/<endingId>.md` (and `softlock.md` if present) for every exported locale.
    *   Expose `--transcripts [dir]` on `packages/harness/src/cli.ts` and invoke `dumpLocaleTranscripts` in Stage 6 using a shared `finalBundle` object (including `identityPool`).

## Alternatives Considered

### Alternative A: Split Stage 2 `WorldBible` into Per-Phase System Prefixes

*   **Pros:** Reduces per-call prompt tokens slightly if a future world has hundreds of phase-specific flags or items.
*   **Cons:** `buildStage2Prefix` (`packages/forge/src/prompts.ts`) already strips `endings`, `archetypes`, `outline`, and `bgTags[].brief`, keeping the global prefix at a projected `~450–800` tokens even at `150–300` storylets. Splitting the system prompt per phase breaks byte-identical KV-cache reuse across Stage 2 and Stage 4 calls on `sglang` / `vLLM` and complicates `computeStage2Hash`.
*   **Reason for Rejection:** Preserving byte-identical KV-cache reuse outweighs minor prompt-token savings until a `150`-storylet benchmark demonstrates prefix degradation.

### Alternative B: Ban All `clear_flag` Effects to Enforce Irreversible States

*   **Pros:** Single-line check in `validateStoryletAgainstBible` with zero cross-storylet analysis.
*   **Cons:** Breaks legitimate toggleable world states (such as `generator_running`, `beacon_lit`, or `shelter_damaged`) that must be set and cleared multiple times during survival gameplay.
*   **Reason for Rejection:** Narrowing the check to `CLEAR_FLAG_WITHOUT_PRODUCER` and `TERMINAL_FLAG_CLEARED` targets ending-flag soft-locks while permitting toggleable non-ending flags.

### Alternative C: LLM-as-a-Judge Semantic Consistency Pass in Stage 2 Inner Gate

*   **Pros:** Could catch prose-only contradictions that do not use explicit `item` or `flag` predicates.
*   **Cons:** Doubles Stage 2 LLM calls (`150` extra calls on a `150`-storylet world), adding an estimated `20–35` minutes (at `~8–14s`/call) to cold-cache runs on local 35B models, and introduces nondeterministic false positives in the inner-gate retry loop.
*   **Reason for Rejection:** Deterministic static checks (target `<5 ms`) and Monte Carlo diagnostics avoid extra LLM latency while addressing the concrete `MISSING_ITEM_PRODUCER`, unowned `remove_item`, and `0`-visit chunk failures observed in `lighthouse-test`.

### Alternative D: Single-Model Prompt Tuning Only (No `translationProvider` Override)

*   **Pros:** Avoids adding `StudioSettingsSchema`, CLI flags, and Studio Settings UI for a second provider.
*   **Cons:** Forces English QBN generation and Thai localization onto the same model. Many local models that follow strict JSON schemas well in English produce stiff or mixed-language Thai prose, whereas Thai-specialized models (e.g., OpenThai 2.0 27B) are stronger translators but may not be the preferred Forge generator.
*   **Reason for Rejection:** Decoupling Stage 5 via an optional `translationProvider` lets English Forge runs and post-build Thai translation each use the strongest available model while keeping single-provider setups unchanged when omitted.

### Alternative E: Dump Transcripts for All 1,000 Monte Carlo Runs

*   **Pros:** Captures every possible seed variation.
*   **Cons:** Generates `1,000` files per locale, producing redundant output impractical for manual review.
*   **Reason for Rejection:** Dumping `1` representative trace per reached ending (plus up to `1` soft-lock trace) per locale keeps manual review practical (`4–20` files per locale) while preserving full ending coverage.

## Risks & Mitigations

*   **Fatal Stage 5 build aborts on legitimate Latin words (`I18N_LATIN_LEAK`):** `translateLocaleChunk` throws after `maxRetries` (3) on unresolved Tier 2 errors. A world-specific proper noun (e.g., `"Morse"`, `"ZeroStory"`) could brick a build.
    *   *Mitigation:* Exempt `ui.world_title` from `I18N_LATIN_LEAK`, provide a case-sensitive uppercase acronym allowlist (`SOS`, `GPS`, `VHF`, `LED`, `DNA`, `USB`), and downgrade residual `I18N_LATIN_LEAK` diagnostics after retry exhaustion to Tier 2 `warning` so the build still completes with the issue surfaced in the report.
*   **Credential leakage and arbitrary endpoint risk in `translationProvider`:** Adding a second OpenAI-compatible `baseUrl` and API key could leak secrets if persisted to `.zerostory/settings.json` or logged in diagnostics.
    *   *Mitigation:* Never persist API keys to `.zerostory/settings.json` (store `translationApiKeyOverride` in Studio's in-memory `StudioContext` only, or read from `ZEROSTORY_TRANSLATION_API_KEY`). Validate `baseUrl` with `z.string().url()` and restrict Studio API access to existing localhost-only authenticated session checks (`isAuthenticatedRequest`). Never include API keys in `HarnessDiagnostic` or `PipelineEvent` payloads.
*   **Stage 4 `missing_producer` bridge non-fulfillment:** If the LLM omits the required `add_item`/`set_flag` effect or gates it behind an unachievable condition, the bridge would consume `storyletCeiling` without fixing the error.
    *   *Mitigation:* Enforce an inner-gate fulfillment postcondition inside `expandOneStorylet` that rejects and retries non-compliant bridge candidates within the 3-attempt inner loop before mutating `storylets`.
*   **Cache invalidation policy (`PROMPT_VERSION`):** Adding the Stage 1 reflective-beat directive and `I18N_LATIN_LEAK` QA does not bump `PROMPT_VERSION` automatically.
    *   *Mitigation:* Keep `PROMPT_VERSION` unchanged so existing `.zerostory-cache` entries remain valid by default; authors who want existing worlds re-generated with the new Stage 1 directive or re-translated under `I18N_LATIN_LEAK` either pass `--clean-cache` or switch `translationProvider.model` (which automatically invalidates only Stage 5 cache entries).

## Non-Functional Requirements

*   **Performance & Token Economics (Targets):**
    *   New static checks (`REMOVE_ITEM_WITHOUT_OWNERSHIP`, `CLEAR_FLAG_WITHOUT_PRODUCER`, `TERMINAL_FLAG_CLEARED`, `MISSING_PHASE_BEAT_CHECKPOINT`) must execute in `<5 ms` total with `0` LLM calls.
    *   `dumpLocaleTranscripts` must replay `4–20` ending traces per locale in `<100 ms` with `0` LLM calls.
    *   Stage 4 `missing_producer` repair adds at most `1` Stage 2 call per missing consumed item/flag (bounded by `storyletCeiling`).
*   **Bundle Size Budget (`apps/web`):**
    *   `apps/web/dist-shell/app.js` is untouched by this spec and remains strictly under `20 KB` gzipped.
*   **Backward Compatibility & Rollback:**
    *   `translationProvider` and `--skip-translation` are strictly optional. Existing `.zerostory/settings.json`, `worlds/*/recipe.json`, and exported `dist/` bundles continue to load without migration.

## Future Improvements

*   **Optional `groundingNotes` on `WorldRecipe`:** If authors need a dedicated list of short factual/physical world constraints separate from `themePrompt` and `enExemplars`, add `groundingNotes` with cache-hash isolation across `computeStage1Hash`, all `computeStage2Hash` call sites, and `inspectForgeProgress`.
*   **Controlled Stage 2/3/5 concurrency:** Add a configurable worker count (`3–4`) to use `sglang` continuous batching with RadixAttention prefix caching on `150+`-storylet worlds.
*   **Automated Stage 4 stat-recovery bridges:** If empirical runs show `EARLY_DEATH_SPIRAL` warnings remain frequent, design a bounded stat-recovery bridge contract for Stage 4.
*   **Explicit `irreversibleFlags` metadata:** If authors need strict locks on non-ending flags, add an optional `irreversibleFlags?: string[]` list to `WorldBibleSchema`.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

Work is partitioned into five incremental phases following workspace dependency order (`schema` → `harness` → `forge` → `studio`). Every phase leaves the repository buildable and passing tests.

### Phase 1: Shared Schema Extensions (`@zerostory/schema`)

#### 1. `packages/schema/src/events.ts` (Modify)
*   **Type / Scope:** Shared Zod schemas (`@zerostory/schema`)
*   **Proposed Changes:**
    *   Extend `BridgeBriefSchema.shape.reason` from `z.enum(["unreachable_ending", "thin_chunk"])` to `z.enum(["unreachable_ending", "thin_chunk", "missing_producer"])`.
    *   Export `StudioSettingsSchema = ProviderConfigSchema.extend({ translationProvider: ProviderConfigSchema.optional() })` and `export type StudioSettings = z.infer<typeof StudioSettingsSchema>` (re-exported from `packages/schema/src/index.ts` if needed).
*   **Rationale:** Supports typed `missing_producer` Stage 4 bridge events and a non-recursive settings schema for separate Forge and Stage 5 translation providers.
*   **Phase 1 Checkpoint:** `bun run typecheck && bun test packages/schema`

---

### Phase 2: Harness Static & Monte Carlo Checks (`@zerostory/harness`)

#### 2. `packages/harness/src/static-validator.ts` (Modify)
*   **Type / Scope:** Static QBN validator (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Add helper `predicateRequiresItem(predicate: Predicate | undefined, item: string): boolean`:
        *   Returns `false` if `!predicate`.
        *   `op === "has_item"`: returns `predicate.item === item`.
        *   `op === "and"`: returns `predicate.predicates.some((p) => predicateRequiresItem(p, item))`.
        *   `op === "or"`: returns `predicate.predicates.length > 0 && predicate.predicates.every((p) => predicateRequiresItem(p, item))`.
        *   `op === "not"` and all other ops: returns `false`.
    *   In `validateStoryletAgainstBible`: for every `Action.effects` entry with `op === "remove_item"`, require `predicateRequiresItem(storylet.condition, effect.item) || predicateRequiresItem(action.condition, effect.item)`; otherwise emit Tier 1 `error` `REMOVE_ITEM_WITHOUT_OWNERSHIP`.
    *   In `validateWorldStatic`:
        *   Inspect every `clear_flag` effect across all storylets. If `producerConsumerMap` has `0` producers for that flag, emit Tier 1 `error` `CLEAR_FLAG_WITHOUT_PRODUCER`. If `producers.length > 0`, every producer storylet has `repeatable === false`, and the flag is referenced by a non-secret ending trigger, emit Tier 1 `warning` `TERMINAL_FLAG_CLEARED`.
        *   If `globalChunk.maxPhase >= 2` and zero storylets have `isBeatCheckpoint === true`, emit Tier 2 `warning` `MISSING_PHASE_BEAT_CHECKPOINT`.
*   **Rationale:** Catches unowned item removals at Stage 2 inner-gate time and flags broken flag lifecycles and missing phase milestone beats.

#### 3. `packages/harness/src/monte-carlo.ts` (Modify)
*   **Type / Scope:** Monte Carlo simulator (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Add `chunkVisits: Record<string, number>` to `MonteCarloReport`, initialized to `0` for every chunk ID in `bundle.manifest.chunks` and aggregated from `storyletVisits` using each storylet's chunk membership in `bundle.chunks[chunkId]` (excluding `globalStorylets`).
    *   Emit Tier 2 `warning` `UNREACHABLE_CHUNK` for any manifest chunk with `chunkVisits[chunkId] === 0`.
    *   Track `phase1DeathTerminations` (runs where `finishedEnding?.category === "death"` and `state.phase === 1`); if `bundle.globalChunk.maxPhase >= 2` and `phase1DeathTerminations / totalRuns > 0.8`, emit Tier 2 `warning` `EARLY_DEATH_SPIRAL`.
    *   Extract a reusable deterministic trace-stepping helper (e.g., `replayChoiceTrace(bundle, trace)`) that initializes `GameState` via `createInitialState`, rolls `persona` via `rollPersonaIndices` + `resolvePersonaView` when `bundle.identityPool` is present, steps through `"${storyletId}:${actionId}"` entries in `trace.choiceTrace` using `applyEffects`, and returns structured per-turn records plus final ending.
*   **Rationale:** Surfaces `lighthouse-test`-style phase-1 death spirals and `0`-visit chunks as warnings while providing a single source of truth for deterministic trace replay.
*   **Phase 2 Checkpoint:** `bun run typecheck && bun test packages/harness`

---

### Phase 3: Harness i18n QA, Transcripts & CLI (`@zerostory/harness`)

#### 4. `packages/harness/src/i18n-qa.ts` (Modify)
*   **Type / Scope:** Localization QA validator (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Export `DEFAULT_THAI_LATIN_ALLOWLIST = new Set(["SOS", "GPS", "VHF", "LED", "DNA", "USB"])` (3+ character uppercase acronyms only).
    *   Add a 6th positional parameter `latinAllowlist: ReadonlySet<string> = DEFAULT_THAI_LATIN_ALLOWLIST` to `validateLocalePair` (and optional trailing parameter on `validateAllLocales` forwarding it).
    *   When `targetLocale === "th"` and `key !== "ui.world_title"`, strip `{{...}}` placeholders from `tgtVal`, match `/\b[A-Za-z]{3,}\b/g`, and filter out exact case-sensitive matches in `latinAllowlist`. If any disallowed Latin token remains, add `key` to `failedKeySet` and emit Tier 2 `error` `I18N_LATIN_LEAK` listing the leaked token(s).
*   **Rationale:** Closes the mixed-language leak gap (`"ทางออกของนัก smuggling"`) without breaking existing positional callers or allowing dead 2-letter allowlist entries.

#### 5. `packages/harness/src/transcript.ts` (Create)
*   **Type / Scope:** Playthrough transcript renderer (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Export `renderLocaleTranscript(bundle: WorldBundleData, trace: ReplayTrace, locale: string): string`: calls the shared `replayChoiceTrace` helper from `monte-carlo.ts`, resolves localized strings by merging `bundle.locales[locale]` (`global` + storylet's chunk map), interpolates tokens with `interpolateText` from `@zerostory/engine` (passing rolled `persona` when present), and emits a Markdown document with run metadata (`seed`, `strategy`, `locale`), per-turn phase/tick heading, localized title, body, chosen action label, outcome text, stat snapshot, and final ending title + epilogue.
    *   Export `dumpLocaleTranscripts(bundle: WorldBundleData, mcReport: MonteCarloReport, outDir: string): string[]`: for each locale in `bundle.manifest.locales` present in `bundle.locales`, writes `<outDir>/<locale>/<endingId>.md` for every reached ending in `mcReport.endingCoverage` with a `sampleTrace`, plus `<outDir>/<locale>/softlock.md` if `mcReport.diagnostics` contains a `MONTE_CARLO_SOFT_LOCK` entry with `replayTrace`. Returns written file paths.
*   **Rationale:** Enables human review of full `en` and `th` playthroughs in narrative order with `0` LLM cost and zero duplicated simulation code.

#### 6. `packages/harness/src/index.ts` and `packages/harness/src/cli.ts` (Modify)
*   **Type / Scope:** Harness barrel exports and CLI entrypoint (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Re-export `DEFAULT_THAI_LATIN_ALLOWLIST`, `renderLocaleTranscript`, and `dumpLocaleTranscripts` from `packages/harness/src/index.ts`.
    *   In `packages/harness/src/cli.ts`, add `--transcripts [dir]` flag: only consume `args[i + 1]` as `dir` when it exists and does not start with `"--"`; otherwise default to `join(worldDir || dirname(distDir), "transcripts")`. Invoke `dumpLocaleTranscripts` after `runMonteCarlo`.
*   **Rationale:** Exposes transcript generation cleanly to both `--world` and `--dist` CLI invocations.

#### 7. `packages/harness/tests/harness.test.ts` (Modify)
*   **Type / Scope:** Harness unit tests (`@zerostory/harness`)
*   **Proposed Changes:** Add unit tests for `REMOVE_ITEM_WITHOUT_OWNERSHIP` (covering `has_item`, `and`, `or` partial vs. full, and `not`), `CLEAR_FLAG_WITHOUT_PRODUCER`, `TERMINAL_FLAG_CLEARED` (including `0`-producer non-duplication), `MISSING_PHASE_BEAT_CHECKPOINT`, `UNREACHABLE_CHUNK`, `EARLY_DEATH_SPIRAL`, `I18N_LATIN_LEAK` (allowlist pass, `ui.world_title` exemption, `"ทางออกของนัก smuggling"` fail), and `renderLocaleTranscript` / `dumpLocaleTranscripts` (including soft-lock trace extraction).
*   **Phase 3 Checkpoint:** `bun run typecheck && bun test packages/harness`

---

### Phase 4: Forge Pipeline, Translator, CLI & Mock LLM (`@zerostory/forge`)

#### 8. `packages/forge/src/prompts.ts` (Modify)
*   **Type / Scope:** LLM prompt builders (`@zerostory/forge`)
*   **Proposed Changes:**
    *   In `buildStage1Messages`: add a concise directive to include at least one `isBeatCheckpoint: true`, `repeatable: false` reflective phase-transition storylet per phase boundary that records a milestone (`add_milestone`).
    *   In `buildStage4BridgeUserMessage`: handle `brief.reason === "missing_producer"` with an explicit instruction to include an action that produces `brief.missingItem` (`add_item`) or `brief.missingFlag` (`set_flag`) without requiring the missing item/flag as a prerequisite; accept and append `negativeConstraint` when retrying.
*   **Rationale:** Guides Stage 1 reflective beats and Stage 4 missing-producer bridge generation while preserving Stage 2's byte-identical KV-cache prefix across chunk calls.

#### 9. `packages/forge/src/translator.ts` (Modify)
*   **Type / Scope:** Stage 5 chunk translator (`@zerostory/forge`)
*   **Proposed Changes:**
    *   Keep existing `qa.failedKeys` retry loop (up to `maxRetries = 3`) so `I18N_LATIN_LEAK` triggers automatic per-key re-translation with the leaked token(s) in feedback.
    *   If `maxRetries` is exhausted and the only remaining errors on a chunk are `I18N_LATIN_LEAK`, downgrade those residual diagnostics from `error` to `warning` and return the latest translated chunk instead of throwing, so legitimate proper nouns do not abort the build.
*   **Rationale:** Retries mixed-language leaks automatically while preventing unrecoverable build failures on proper nouns.

#### 10. `packages/forge/src/pipeline.ts` (Modify)
*   **Type / Scope:** Forge pipeline orchestrator (`@zerostory/forge`)
*   **Proposed Changes:**
    *   Extend `ForgePipelineOptions` with `translationProvider?: ProviderConfig`, `translationApiKey?: string`, and `skipTranslation?: boolean`.
    *   Update `inspectForgeProgress` to accept optional `translationModelId?: string` and pass `translationModelId ?? modelId` to `computeStage5Hash`.
    *   In Stage 4's repair loop:
        *   Build `staticProducerBriefs` from `lastStatic.producerConsumerMap` for every consumed item/flag with `0` producers. Resolve target chunk by taking the minimum index in `chunkIds` among storylet consumers (ignoring `"ending:<id>"` and `"avatar.moodRules[<i>]"`), falling back to `chunkIds[0]`.
        *   Merge `staticProducerBriefs` ahead of `lastMc.bridgeBriefs` (deduplicated by `missingItem`/`missingFlag`) and continue repairing until both lists are empty or `maxOuterRounds` / `storyletCeiling` is reached.
        *   Include `brief.missingItem ?? brief.missingFlag` in `syntheticOutline.premise` to prevent Stage 2 cache-key collisions across multiple `missing_producer` bridges in the same chunk.
        *   Pass `negativeConstraint` through the Stage 4 bridge prompt callback on inner-gate retries, and add an optional bridge-fulfillment postcondition check in `expandOneStorylet` verifying that `missing_producer` bridges emit `add_item(brief.missingItem)` or `set_flag(brief.missingFlag)` without gating that action on the missing item/flag.
    *   In Stage 5:
        *   If `options.skipTranslation` is `true`, skip Stage 5 translation and export English-only locales.
        *   Otherwise, if `options.translationProvider` is provided, instantiate a dedicated `LlmClient(options.translationProvider, options.translationApiKey ?? process.env.ZEROSTORY_TRANSLATION_API_KEY ?? options.apiKey)` for Stage 5 and pass `options.translationProvider.model` into `computeStage5Hash`.
    *   In Stage 6: build a shared `finalBundle` object (including `identityPool`) for both `generateCoverageReportHtml` and `dumpLocaleTranscripts(finalBundle, lastMc, join(worldDir, "transcripts"))`.
*   **Rationale:** Connects static missing-producer detection to verified Stage 4 repair, decouples Stage 5 translation from the English Forge provider, and generates transcripts automatically on Forge runs.

#### 11. `packages/forge/src/cli.ts` (Modify)
*   **Type / Scope:** Forge CLI entrypoint (`@zerostory/forge`)
*   **Proposed Changes:**
    *   Parse `.zerostory/settings.json` with `StudioSettingsSchema.partial()`.
    *   Add CLI flags `--translation-base-url <url>`, `--translation-model <model>`, and `--skip-translation`.
    *   Resolve `translationProvider` with precedence: CLI flags > env vars (`ZEROSTORY_TRANSLATION_BASE_URL`, `ZEROSTORY_TRANSLATION_MODEL`) > `saved.translationProvider`. If any override or saved `translationProvider` is present, parse it via `ProviderConfigSchema` (defaulting `structuredOutputMode` to `"json_object"` / saved value and `timeoutMs` to `120_000`) and pass `translationProvider`, `translationApiKey: process.env.ZEROSTORY_TRANSLATION_API_KEY`, and `skipTranslation` into `runForgePipeline`.
*   **Rationale:** Allows running English-only Forge builds (`--skip-translation`) and post-build translation with a separate provider (e.g., OpenThai 2.0 27B) directly from the CLI.

#### 12. `packages/forge/tests/mock-llm.ts` and `packages/forge/tests/forge.test.ts` (Modify)
*   **Type / Scope:** Forge test infrastructure and unit tests (`@zerostory/forge`)
*   **Proposed Changes:**
    *   Update `mock-llm.ts` Stage 2 handler to detect `missing_producer` bridge prompts and emit the requested `add_item` / `set_flag` effect, and support a test mode that simulates a missing-producer world.
    *   Add tests in `forge.test.ts` covering: (a) Stage 4 `missing_producer` bridge generation and inner-gate fulfillment retry, (b) `skipTranslation: true` English-only build followed by cached Stage 5 translation with a separate `translationProvider` (verifying `0` Stage 1–4 LLM calls on the second run and Stage 5 cache isolation by `translationProvider.model`).
*   **Phase 4 Checkpoint:** `bun run typecheck && bun test packages/forge`

---

### Phase 5: Studio Settings Wiring & Full Verification (`apps/studio`)

#### 13. `apps/studio/server/routes.ts`, `apps/studio/ui/src/lib/api.ts`, and `apps/studio/ui/src/routes/settings/+page.svelte` (Modify)
*   **Type / Scope:** Studio backend settings/run routes, API client, and Settings UI (`apps/studio`)
*   **Proposed Changes:**
    *   **`apps/studio/server/routes.ts`:**
        *   Add `translationApiKeyOverride?: string` to `StudioContext` (in-memory session only; never written to `.zerostory/settings.json`).
        *   Read/write `.zerostory/settings.json` using `StudioSettingsSchema`. Return `translationProvider`, `hasTranslationApiKey`, and `translationApiKeySource` (`"session" | "env" | "none"`) from `GET/PUT /api/settings`.
        *   Pass `translationProvider` and resolved `translationApiKey` into `runForgePipeline` (`POST /api/projects/:slug/runs`) and `translationProvider?.model` into `inspectForgeProgress` (`GET /api/projects/:slug/runs/status`).
    *   **`apps/studio/ui/src/lib/api.ts`:** Extend `SettingsResponse` and `SaveSettingsPayload` with optional `translationProvider`, `translationApiKey`, `clearTranslationApiKey`, `hasTranslationApiKey`, and `translationApiKeySource`.
    *   **`apps/studio/ui/src/routes/settings/+page.svelte`:** Add an optional **Stage 5 Translation Provider** toggle/section (Base URL, Model dropdown via `/api/provider/models`, Structured Output Mode, Timeout, optional session API key, and Test Connection button via `/api/provider/test`) so authors can configure a dedicated translation model (e.g., OpenThai 2.0 27B) or leave it off to reuse the primary provider.
*   **Rationale:** Keeps Studio Settings and checkpoint progress indicators synchronized with CLI/pipeline `translationProvider` support without storing API keys on disk.
*   **Phase 5 Checkpoint:** `bun run build:studio && bun run typecheck && bun run lint && bun test`

### Verification Plan

*   **Compilation & Bundle Budget:** `bun run build:web` (verify `apps/web/dist-shell/app.js` stays `<20 KB` gzipped) and `bun run build:studio`.
*   **Type Safety:** `bun run typecheck` (`tsc --noEmit` across all workspaces + `svelte-check` with `0` errors).
*   **Linting & Formatting:** `bun run lint` (`biome check .` with `0` errors).
*   **Automated Unit & Smoke Tests:** `bun test` (all schema, engine, harness, forge, studio, and `apps/web` Playwright smoke tests pass).
*   **Live End-to-End Validation:** Run against any OpenAI-compatible English Forge endpoint and optional Thai translation endpoint:
    ```bash
    # Step 1: Build & verify English world
    bun run forge --world worlds/lighthouse-test/recipe.json \
      --base-url "$ZEROSTORY_BASE_URL" --model "$ZEROSTORY_MODEL" --skip-translation

    # Step 2: Translate cached English world with dedicated Stage 5 provider (e.g., OpenThai 2.0 27B)
    bun run forge --world worlds/lighthouse-test/recipe.json \
      --base-url "$ZEROSTORY_BASE_URL" --model "$ZEROSTORY_MODEL" \
      --translation-base-url "$ZEROSTORY_TRANSLATION_BASE_URL" \
      --translation-model "$ZEROSTORY_TRANSLATION_MODEL"
    ```
    Verify:
    1. `0` `MISSING_ITEM_PRODUCER` errors after Stage 4 repair.
    2. `0` Stage 1–4 LLM calls during Step 2 (all served from `.zerostory-cache`).
    3. `0` `I18N_LATIN_LEAK` errors in `worlds/lighthouse-test/dist/locales/th/`.
    4. Non-empty Markdown transcript files emitted under `worlds/lighthouse-test/transcripts/en/` and `worlds/lighthouse-test/transcripts/th/`, each containing run metadata (`seed`, `strategy`, `locale`), per-turn headings, localized narrative text, stat snapshots, and an ending epilogue.

--------------------------------------------------------------------------------

*Drafted with EGM*
