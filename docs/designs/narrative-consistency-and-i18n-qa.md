# ZeroStory Narrative Quality, QBN State Consistency, and Localization QA

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-19

--------------------------------------------------------------------------------

## Overview

ZeroStory generates branching `9:16` bilingual (`en` / `th`) mobile survival worlds from a single `WorldRecipe` JSON file using a local LLM (`@zerostory/forge`), verifies them with static checks and Monte Carlo simulations (`@zerostory/harness`), and exports a self-contained static web bundle (`apps/web`, `<20 KB` gzipped JS).

This design upgrades ZeroStory across two waves grounded in techniques from *1 in 8 Billion* and empirical failures from a live `worlds/lighthouse-test` build:

1. **Wave 1 (P0 — Consistency & Localization QA):** Enforce deterministic QBN state-consistency rules in `@zerostory/harness`, wire static missing-producer diagnostics into Stage 4's repair loop, detect unreachable chunks and early death spirals in Monte Carlo runs, catch mixed-language English leaks in Thai strings (`I18N_LATIN_LEAK`), and dump readable per-ending `en`/`th` playthrough transcripts from Monte Carlo traces.
2. **Wave 2 (P2 — Narrative Grounding & Result Card):** Add optional, size-capped factual anchors (`groundingNotes`) to `WorldRecipe`, fix vertical text overflow on the `1080x1920` Canvas Result Card while adding a localized run-derived `epitaph`, and strengthen Stage 1 prompt guidance for reflective `isBeatCheckpoint` milestone beats.

## The Problem

Running a full Forge + Harness build of `worlds/lighthouse-test` (`12` storylets, `4` endings, `2` phases) on `qwen4-35b-a3b` exposed concrete quality and verification gaps that make generated worlds fail automated checks or ship incoherent prose:

1. **Unrepaired missing item producers:** `validateWorldStatic` detected `3` `[MISSING_ITEM_PRODUCER]` errors (`rusty_flashlight`, `emergency_flare`, `coastguard_radio`), but Stage 4's repair loop only consumed `MonteCarloReport.bridgeBriefs` and ignored static missing-producer errors. Separately, `applyEffects` silently no-ops `remove_item` when the player does not own the item, allowing prose that uses or discards items the player never acquired.
2. **Unreachable phases and early death spirals:** `day1` storylets drained lethal stats so aggressively that `99.9%` of Monte Carlo runs ended in `ending_blackout` after `5.4` turns. All `9` storylets in `day2` — including all `3` Stage 4 repair bridges — received `0` visits, because Monte Carlo neither flagged `0`-visit chunks nor alerted Stage 4 to early-phase starvation.
3. **Mixed-language leaks in Thai localization:** `validateLocalePair` in `packages/harness/src/i18n-qa.ts` only checked whether short labels contained at least one Thai character and prose had at least 50% Thai characters. As a result, `"ทางออกของนัก smuggling"` passed Stage 5 QA without triggering a translation retry, and there is no way to read a complete translated playthrough without manually clicking through the browser shell.
4. **Generic prose grounding and Result Card layout fragility:** Authors currently have no dedicated field for short factual or physical constraints separate from `themePrompt` and voice `enExemplars`. On the game-over screen, `apps/web/src/card-renderer.ts` can already wrap long titles, epilogues, and milestones past the fixed stats footer (`y = 1650`), and the card lacks a run-specific epitaph line summarizing the player's journey.

## Goals

*   **G1 (Zero unrepaired item/flag ownership gaps):** Reject `remove_item` actions lacking a `has_item` prerequisite in Stage 2's inner gate, flag `CLEAR_FLAG_WITHOUT_PRODUCER` and `TERMINAL_FLAG_CLEARED`, and automatically generate Stage 4 producer bridges for `MISSING_ITEM_PRODUCER` and `MISSING_FLAG_PRODUCER` diagnostics.
*   **G2 (Detect unreachable phases and stat-drain traps):** Surface `UNRECOVERABLE_STAT_SINK` statically and `UNREACHABLE_CHUNK` / `EARLY_DEATH_SPIRAL` in Monte Carlo so broken pacing fails loudly and is visible in the coverage report.
*   **G3 (Block mixed-language Thai leaks, decouple Stage 5 translation model, and enable playthrough QA):** Add `I18N_LATIN_LEAK` to `validateLocalePair` so Stage 5 retries offending Thai keys automatically, support an optional `translationProvider` override in settings so Stage 5 can use a Thai-strong LLM (e.g., Typhoon, Gemma 3, or Gemini Flash) independently of Stages 1–4, and generate deterministic per-ending Markdown transcripts (`en` / `th`) from Monte Carlo traces in `<100 ms` with `0` extra LLM calls.
*   **G4 (Backward-compatible factual grounding):** Support optional `groundingNotes` (capped at `20` items, `240` chars each) in `WorldRecipeSchema` with zero migration required for existing `recipe.json` files and zero cache invalidation when omitted.
*   **G5 (Overflow-safe Result Card with localized epitaph):** Prevent Canvas text collision with `footerY` in `apps/web/src/card-renderer.ts`, add an optional localized `ui.epitaph_template` interpolated in `GameSession`, and keep `apps/web/dist-shell/app.js` under the `20 KB` gzipped ceiling.

## Non-Goals

*   **Splitting Stage 2's global `WorldBible` system prefix:** `buildStage2Prefix` is already `~450–800` tokens; splitting it per phase breaks `sglang`/`vLLM` KV-cache reuse and is deferred until a `150`-storylet benchmark proves it is needed.
*   **LLM-as-a-judge semantic checks in Stage 2's inner gate:** All new harness checks in this design are deterministic and fast (`<5 ms`).
*   **Rewriting Stage 3 SVG generation or Stage 1 outline chunking:** Stage 3 SVG token budgeting is a separate performance effort and out of scope for this spec.
*   **Breaking changes to existing `recipe.json` or `dist/` bundle formats:** All schema and payload additions are strictly optional.

## Open Questions

*   **Q1 (`I18N_LATIN_LEAK` allowlist):** Should `I18N_LATIN_LEAK` support an optional allowlist of technical/brand acronyms (e.g., `SOS`, `GPS`, `FM`) so valid loan-acronyms in Thai survival prose do not trigger unnecessary retries? *(Default in plan: `DEFAULT_THAI_LATIN_ALLOWLIST` with common uppercase acronyms, overridable per call.)*
*   **Q2 (`TERMINAL_FLAG_CLEARED` severity):** Should clearing a non-repeatable ending-required flag be a hard Tier 1 `error` (failing the build) or a `warning` by default? *(Default in plan: Tier 1 `warning`.)*

## Critical User Journeys (CUJs)

### CUJ 1: Author runs Forge + Harness on a new world and gets self-healing consistency
*   **Given**: A `WorldRecipe` (with or without `groundingNotes`) and a working local OpenAI-compatible LLM endpoint.
*   **When**: The author runs `bun run forge --world worlds/<slug>/recipe.json` (or starts a run from Studio).
*   **Then**: Stage 2 rejects any action that removes an unowned item, Stage 4 automatically generates bridge storylets to supply any missing consumed flags/items, Monte Carlo reports any `0`-visit chunks or early death spirals, and Stage 5 retries any Thai string containing leaked English words.

### CUJ 2: Author audits bilingual playthroughs in narrative order
*   **Given**: A built world bundle in `worlds/<slug>/dist/` and a completed Monte Carlo run.
*   **When**: The author runs the harness CLI with transcript output enabled (or completes a Forge run).
*   **Then**: `@zerostory/harness` writes one readable Markdown transcript per reached ending (plus up to one soft-lock trace) for each configured locale (`en`, `th`) under `worlds/<slug>/transcripts/`, with interpolated stats and exact player-facing prose.

### CUJ 3: Player finishes a run and shares an overflow-free 9:16 Result Card
*   **Given**: A player reaches any ending in `apps/web` in either `en` or `th` on a `360x640` or `390x844` viewport.
*   **When**: The game-over screen mounts and renders the `1080x1920` Canvas PNG card.
*   **Then**: The card displays the localized run-derived `epitaph`, ending title, archetype, epilogue, and top milestones without overlapping the bottom stats footer, and `app.js` stays under `20 KB` gzipped.

## Technical Plan (Architecture)

The design adds four focused capabilities across ZeroStory's existing package boundaries without changing the client-only runtime model or breaking Stage 2's byte-identical KV-cache prefix.

```text
WorldRecipe (+ optional groundingNotes)
  │
  ▼
Stage 1 (WorldBible + globalEn + ui.epitaph_template + reflective beat guidance)
  │
  ▼
Stage 2 (byte-identical prefix + optional GROUNDING_FACTS)
  ├─► Inner Gate: validateStoryletAgainstBible
  │     • REMOVE_ITEM_WITHOUT_OWNERSHIP (Tier 1 error)
  ▼
Stage 4 (Outer Verification & Repair Loop)
  ├─► validateWorldStatic
  │     • MISSING_ITEM_PRODUCER / MISSING_FLAG_PRODUCER ─► BridgeBrief(reason: "missing_producer")
  │     • CLEAR_FLAG_WITHOUT_PRODUCER / TERMINAL_FLAG_CLEARED
  │     • UNRECOVERABLE_STAT_SINK
  │     • MISSING_PHASE_BEAT_CHECKPOINT (warning)
  ├─► runMonteCarlo
  │     • chunkVisits aggregation ─► UNREACHABLE_CHUNK / EARLY_DEATH_SPIRAL
  │     • sampleTrace per reached ending + soft-lock
  └─► Repair Bridges: union(lastMc.bridgeBriefs, staticProducerBriefs)
  │
  ▼
Stage 5 (Localization + i18n QA)
  ├─► validateLocalePair (+ I18N_LATIN_LEAK for th) ─► per-key retry in translator.ts
  └─► dumpLocaleTranscripts (1 Markdown playthrough per reached ending × locale)
  │
  ▼
Stage 6 & Runtime (apps/web < 20 KB gz)
  ├─► GameSession.getResultCardPayload() ─► optional interpolated epitaph
  └─► card-renderer.ts ─► y=760 panel + maxY = footerY - 28 overflow guard
```

### 1. Wave 1A: Deterministic QBN State-Consistency & Stage 4 Missing-Producer Repair

*   **Ownership prerequisite in Stage 2 inner gate (`packages/harness/src/static-validator.ts`):**
    *   In `validateStoryletAgainstBible`, inspect every `Action.effects` entry with `op === "remove_item"`. Walk both `storylet.condition` and `action.condition` recursively to check whether `{ op: "has_item", item }` is required. If not, emit a Tier 1 `error` with code `REMOVE_ITEM_WITHOUT_OWNERSHIP` so Stage 2 retries that storylet immediately.
*   **Irreversible terminal flag guards (`packages/harness/src/static-validator.ts`):**
    *   In `validateWorldStatic`, after building `producerConsumerMap`, inspect every `clear_flag` effect across all storylets:
        *   If the flag has `0` producers anywhere, emit `CLEAR_FLAG_WITHOUT_PRODUCER` (Tier 1 `error`).
        *   If every producer of the flag is a non-repeatable storylet (`repeatable === false`) and the flag is required by a non-secret ending trigger, emit `TERMINAL_FLAG_CLEARED` (Tier 1 `warning` by default; promotion to `error` is tracked in Open Question Q2).
*   **Static missing-producer auto-repair in Stage 4 (`packages/schema/src/events.ts`, `packages/forge/src/pipeline.ts`, `packages/forge/src/prompts.ts`):**
    *   Extend `BridgeBriefSchema.shape.reason` from `z.enum(["unreachable_ending", "thin_chunk"])` to `z.enum(["unreachable_ending", "thin_chunk", "missing_producer"])`.
    *   In `runForgePipeline`'s Stage 4 loop (`pipeline.ts`, L509–559), derive `staticProducerBriefs` from `lastStatic.producerConsumerMap`: for each `flag` or `item` with `producers.length === 0` and `consumers.length > 0`, pick the earliest chunk among its consumers (defaulting to the first chunk, e.g. `day1`, so the player can acquire the item before later-phase consumption) and emit a `BridgeBrief` with `reason: "missing_producer"` plus `missingFlag` or `missingItem`.
    *   Merge `staticProducerBriefs` ahead of `lastMc.bridgeBriefs` (deduplicated by `missingFlag` / `missingItem` and bounded by `storyletCeiling`). Update `buildStage4BridgeUserMessage` to instruct Stage 2 to add a clean acquisition action (`add_item` or `set_flag`) when `reason === "missing_producer"`.
*   **Stat-sink and phase-starvation diagnostics (`packages/harness/src/static-validator.ts`, `packages/harness/src/monte-carlo.ts`):**
    *   In `validateWorldStatic`, collect stats referenced with `lte` / `lt` in `death` ending triggers. For each chunk, check whether at least one unconditional action has a non-negative delta (`>= 0`) on each lethal stat; if every unconditional action drains a lethal stat, emit `UNRECOVERABLE_STAT_SINK` (Tier 2 `warning`).
    *   In `runMonteCarlo`, aggregate `chunkVisits: Record<string, number>` from `storyletVisits` and include it on `MonteCarloReport`. Emit `UNREACHABLE_CHUNK` (Tier 2 `error`) for any manifest chunk with `0` visits across all runs, and emit `EARLY_DEATH_SPIRAL` (Tier 2 `warning`) when `maxPhase >= 2` and `>80%` of runs terminate in `phase === 1`.

### 2. Wave 1B: `I18N_LATIN_LEAK` Gate, Optional `translationProvider` Override & Playthrough Locale Transcripts

*   **Optional Stage 5 `translationProvider` override (`packages/schema/src/events.ts`, `packages/forge/src/pipeline.ts`, `packages/forge/src/cli.ts`, `apps/studio/ui/src/routes/settings/+page.svelte`):**
    *   Allow an optional `translationProvider?: ProviderConfig` override in `.zerostory/settings.json` and `ForgePipelineOptions` (plus `ZEROSTORY_TRANSLATION_API_KEY` env var fallback).
    *   When omitted, Stage 5 reuses the primary `provider` and `LlmClient` with zero behavior change. When configured, Stage 5 instantiates a separate `LlmClient` targeting any OpenAI-compatible endpoint (local Typhoon / Gemma 3 on another port, Gemini OpenAI-compatible API, OpenRouter, etc.) while keeping `thExemplars`, `{{token}}` validation, and `I18N_LATIN_LEAK` retries intact.
    *   Include `translationProvider.model` in `computeStage5Hash` so switching the Stage 5 model cleanly invalidates only Stage 5 translation cache entries without re-running Stages 1–4.
*   **Mixed-language leak check (`packages/harness/src/i18n-qa.ts`):**
    *   Inside `validateLocalePair` when `targetLocale === "th"`, strip `{{...}}` interpolation tokens from `tgtVal` and scan for contiguous ASCII letter runs matching `/\b[A-Za-z]{3,}\b/g`.
    *   Exclude tokens in an optional configurable allowlist (defaulting to common uppercase acronyms such as `SOS`, `GPS`, `VHF`, `FM`, `AM`, `LED`, `DNA`, `USB`, `OK`, `ID`; exact list tracked in Open Question Q1).
    *   If any disallowed Latin word remains (such as `"smuggling"` in `"ทางออกของนัก smuggling"`), add the key to `failedKeySet` and emit a Tier 2 `error` with code `I18N_LATIN_LEAK`. Because `translateLocaleChunk` (`packages/forge/src/translator.ts`) already retries `qa.failedKeys` with the diagnostic message as feedback, Stage 5 automatically re-translates the offending key.
*   **Per-ending Markdown transcript dumper (`packages/harness/src/transcript.ts`, `packages/harness/src/cli.ts`):**
    *   Create `renderLocaleTranscript(bundle, trace, locale): string` which replays a `ReplayTrace` (`{ seed, strategy, choiceTrace }`) deterministically through `@zerostory/engine` (`createInitialState`, `applyEffects`, `interpolate`) and formats each turn as readable Markdown: phase/tick header, localized storylet title and body, chosen action label and outcome text, stat summary, and final ending title + epilogue.
    *   Create `dumpLocaleTranscripts(bundle, mcReport, outDir)` which selects `1` `sampleTrace` per reached ending from `mcReport.endingCoverage` (plus up to `1` soft-lock trace if present) and writes `<outDir>/<locale>/<endingId>.md` for every locale in `bundle.manifest.locales`.
    *   Expose `--transcripts [dir]` on `packages/harness/src/cli.ts` and invoke `dumpLocaleTranscripts` in Stage 6 of `runForgePipeline` into `worlds/<slug>/transcripts/`. Runtime is `<50 ms` with `0` LLM calls.

### 3. Wave 2A: Capped Optional `groundingNotes` in `WorldRecipe`

*   **Schema (`packages/schema/src/world.ts`):** Add `groundingNotes: z.array(z.string().min(1).max(240)).max(20).optional()` to `WorldRecipeSchema`.
*   **Prompt injection & KV-cache safety (`packages/forge/src/prompts.ts`, `packages/forge/src/checkpoint-store.ts`, `packages/forge/src/pipeline.ts`):**
    *   In `buildStage1Messages`, include `groundingNotes` in the user payload only when `recipe.groundingNotes?.length`.
    *   In `buildStage2Prefix`, accept an optional `groundingNotes?: ReadonlyArray<string>` and append a `GROUNDING_FACTS=...` line to the byte-identical system prefix only when non-empty (at most `~600` tokens, KV-cached across all Stage 2 and Stage 4 calls).
    *   In `computeStage2Hash`, include `groundingNotes` in the hashed object only when non-empty so existing `.zerostory-cache` entries for recipes without `groundingNotes` remain 100% valid.
    *   In Studio's Recipe editor (`apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte`), expose an optional **Grounding Notes** list editor matching the existing Exemplars section.

### 4. Wave 2B: Overflow-Safe Result Card, Localized Epitaph & Reflective Milestone Beats

*   **Localized epitaph (`packages/forge/src/pipeline.ts`, `packages/engine/src/session.ts`):**
    *   Seed `globalEn["ui.epitaph_template"]` in Stage 1 (`pipeline.ts`, L193–201) with a concise default template using existing `{{token}}` interpolation (e.g., `"{{archetype}} • Day {{phase}} of {{maxPhase}} • {{turn}} turns"`), which Stage 5 translates into every target locale automatically.
    *   Add `epitaph?: string` to `ResultCardPayload` (`packages/engine/src/session.ts`). In `getResultCardPayload()`, if `ui.epitaph_template` is present in the loaded locale, interpolate it with `{ archetype: archetypeTitle, phase: state.phase, maxPhase: globalChunk.maxPhase, turn: state.turn }` and attach it as `epitaph`. Bundles without `ui.epitaph_template` omit `epitaph` cleanly.
*   **Canvas layout guard (`apps/web/src/card-renderer.ts`):**
    *   Move the lower storytelling panel start from `cursorY = 820` up to `cursorY = 760` to reclaim `60px` of vertical headroom above `footerY = 1650`.
    *   Define `const maxContentY = footerY - 28` (`1622`). Before drawing every line across title (max `2` lines), archetype (`1` line), optional epitaph (`1–2` lines in muted italic/accent style), epilogue (max `4` lines), and top `3` milestones (max `1–2` lines each), stop drawing if `cursorY + lineHeight > maxContentY`.
    *   Estimated bundle impact: `+0.2–0.3 KB` gzipped (`app.js` stays around `~9.1 KB` / `20 KB` ceiling).
*   **Reflective `isBeatCheckpoint` beats (`packages/forge/src/prompts.ts`, `packages/harness/src/static-validator.ts`):**
    *   Add a short directive in `buildStage1Messages` to include at least one `isBeatCheckpoint: true`, `repeatable: false` reflective transition beat per phase boundary that records a milestone (`add_milestone`).
    *   Add a Tier 2 `warning` `MISSING_PHASE_BEAT_CHECKPOINT` in `validateWorldStatic` when `globalChunk.maxPhase >= 2` and no storylet has `isBeatCheckpoint === true`.

## Alternatives Considered

### Alternative A: Split Stage 2 `WorldBible` into Per-Phase System Prefixes (Item 3)

*   **Pros:** Reduces per-call prompt tokens slightly if a future world has hundreds of phase-specific flags or items.
*   **Cons:** `buildStage2Prefix` (`packages/forge/src/prompts.ts`) already strips `endings`, `archetypes`, `outline`, and `bgTags[].brief`, keeping the global prefix at `~450–800` tokens even at `150–300` storylets. Splitting the system prompt per phase breaks byte-identical KV-cache reuse across Stage 2 and Stage 4 calls on `sglang` / `vLLM`, adds complexity to `computeStage2Hash`, and does not address the real bottlenecks observed in `lighthouse-test` (Stage 3 SVGs and Stage 1 single-shot outline output).
*   **Reason for Rejection:** Rejected by author: deferred until a full `150`-storylet `island-7-days` benchmark proves Stage 2's global prefix degrades coherence or overflows context.

### Alternative B: Ban All `clear_flag` Effects to Enforce Irreversible States

*   **Pros:** Single-line check in `validateStoryletAgainstBible` with zero cross-storylet analysis.
*   **Cons:** Breaks legitimate toggleable world states (such as `generator_running`, `beacon_lit`, or `shelter_damaged`) that must be set and cleared multiple times during survival gameplay.
*   **Reason for Rejection:** Rejected by author: narrowing the rule to `CLEAR_FLAG_WITHOUT_PRODUCER` and `TERMINAL_FLAG_CLEARED` catches broken ending soft-locks without false positives or schema migration.

### Alternative C: LLM-as-a-Judge Semantic Consistency Pass in Stage 2 Inner Gate

*   **Pros:** Could catch prose-only contradictions that do not use explicit `item` or `flag` predicates.
*   **Cons:** Doubles Stage 2 LLM calls (`150` extra calls on `island-7-days`), adds `20–35` minutes to cold-cache runs on local 35B models, and introduces nondeterministic false positives that churn the inner-gate retry loop.
*   **Reason for Rejection:** Rejected by author: deterministic static and Monte Carlo checks run in `<5 ms` and already fix the concrete `MISSING_ITEM_PRODUCER`, unowned `remove_item`, and `0`-visit chunk failures observed in `lighthouse-test`.

### Alternative D: Concatenate English Epitaph Strings Directly in `apps/web/src/card-renderer.ts`

*   **Pros:** Avoids adding a `ui.epitaph_template` key to `globalEn` and Stage 5 translation.
*   **Cons:** Hardcoded English grammar breaks Thai word order and violates ZeroStory's separation between engine localization and the thin web renderer.
*   **Reason for Rejection:** Rejected by author: interpolating a localized `ui.epitaph_template` in `GameSession.getResultCardPayload()` keeps `en` and `th` grammatically natural with negligible code size (`~0.2–0.3 KB` gzip).

### Alternative E: Dump Transcripts for All 1,000 Monte Carlo Runs

*   **Pros:** Captures every possible seed variation.
*   **Cons:** Generates `1,000` files per locale, creating disk noise that nobody reads during localization review.
*   **Reason for Rejection:** Rejected by author: dumping `1` representative trace per reached ending (plus up to `1` soft-lock trace) per locale keeps manual review practical (`4–20` files per locale) while preserving full ending coverage.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Performance & Token Economics:**
    *   All new static checks (`REMOVE_ITEM_WITHOUT_OWNERSHIP`, `CLEAR_FLAG_WITHOUT_PRODUCER`, `TERMINAL_FLAG_CLEARED`, `UNRECOVERABLE_STAT_SINK`, `MISSING_PHASE_BEAT_CHECKPOINT`) execute in `<5 ms` total with `0` LLM calls.
    *   `dumpLocaleTranscripts` replays `4–20` ending traces per locale in `<50 ms` with `0` LLM calls.
    *   `groundingNotes` is capped at `20 × 240` chars (`~600` tokens max), KV-cached inside `buildStage2Prefix`, and adds `0` tokens when omitted.
    *   Stage 4 `missing_producer` repair adds at most `1` Stage 2 call per missing consumed item/flag (bounded by `storyletCeiling`).
*   **Bundle Size Budget (`apps/web`):**
    *   `apps/web/dist-shell/app.js` must remain strictly under `20 KB` gzipped (`8.79 KB` today; projected `~9.1 KB` after Result Card changes).
*   **Backward Compatibility & Rollback:**
    *   `groundingNotes`, `ResultCardPayload.epitaph`, and `ui.epitaph_template` are all optional. Existing `worlds/*/recipe.json` and exported `dist/` bundles continue to load without migration.
    *   Omitting `groundingNotes` keeps `computeStage1Hash` and `computeStage2Hash` identical so existing `.zerostory-cache` entries remain valid.

--------------------------------------------------------------------------------

### Future Improvements

*   **Stage 3 SVG token budgeting:** Cap or tighten `buildStage3Messages` output size so 7 SVGs do not consume `58k` tokens (`510s` in `lighthouse-test`).
*   **Controlled Stage 2/3/5 concurrency:** Add a configurable worker count (`3–4`) to exploit `sglang` continuous batching with RadixAttention prefix caching on `150+` storylet worlds.
*   **Explicit `irreversibleFlags` metadata:** If authors need strict locks on non-ending flags, add an optional `irreversibleFlags?: string[]` list to `WorldBibleSchema`.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `packages/schema/src/events.ts` (Modify)
*   **Type / Scope:** Shared Zod schema (`@zerostory/schema`)
*   **Proposed Changes:**
    *   Extend `BridgeBriefSchema.shape.reason` from `z.enum(["unreachable_ending", "thin_chunk"])` to `z.enum(["unreachable_ending", "thin_chunk", "missing_producer"])`.
    *   Add optional `translationProvider: ProviderConfigSchema.optional()` to `ProviderConfigSchema` (or a sibling `StudioSettingsSchema` extending `ProviderConfigSchema`) so Stage 5 can target a separate OpenAI-compatible endpoint/model.
*   **Rationale:** Allows Stage 4's repair loop to emit typed `bridge_brief` events for static missing-producer diagnostics and lets authors pair a fast local Forge model with a Thai-strong Stage 5 translation model without adding new SDK dependencies.

#### 2. `packages/schema/src/world.ts` (Modify)
*   **Type / Scope:** Shared Zod schema (`@zerostory/schema`)
*   **Proposed Changes:** Add `groundingNotes: z.array(z.string().min(1).max(240)).max(20).optional()` to `WorldRecipeSchema`.
*   **Rationale:** Provides an optional, bounded field for factual and physical world constraints while preserving backward compatibility for all existing `recipe.json` files.

#### 3. `packages/harness/src/static-validator.ts` (Modify)
*   **Type / Scope:** Static QBN validator (`@zerostory/harness`)
*   **Proposed Changes:**
    *   In `validateStoryletAgainstBible`: Add helper `predicateRequiresItem(predicate, item)` that recursively traverses `and` / `or` / `has_item` nodes (ignoring negated `not` branches). For every `Action.effects` entry with `op === "remove_item"`, require `predicateRequiresItem(storylet.condition, item) || predicateRequiresItem(action.condition, item)`; otherwise emit Tier 1 `error` `REMOVE_ITEM_WITHOUT_OWNERSHIP`.
    *   In `validateWorldStatic`:
        *   Track `clear_flag` effects across all storylets. Emit Tier 1 `error` `CLEAR_FLAG_WITHOUT_PRODUCER` if `producerConsumerMap` has `0` producers for that flag. Emit Tier 1 `warning` `TERMINAL_FLAG_CLEARED` if all producers of that flag have `repeatable === false` and the flag is referenced by a non-secret ending trigger.
        *   Collect stat IDs referenced with `lte` or `lt` in `death` ending triggers. For each chunk, verify whether at least one unconditional action (`!storylet.condition && !action.condition`) has a `>= 0` delta on each lethal stat; if all unconditional actions only drain a lethal stat, emit Tier 2 `warning` `UNRECOVERABLE_STAT_SINK`.
        *   If `globalChunk.maxPhase >= 2` and zero storylets have `isBeatCheckpoint === true`, emit Tier 2 `warning` `MISSING_PHASE_BEAT_CHECKPOINT`.
*   **Rationale:** Catches impossible item removals at Stage 2 inner-gate time, prevents silent soft-locks from cleared terminal flags, and surfaces lethal stat sinks and missing milestone beats before players hit them.

#### 4. `packages/harness/src/monte-carlo.ts` (Modify)
*   **Type / Scope:** Monte Carlo simulator (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Add `chunkVisits: Record<string, number>` to `MonteCarloReport`, aggregated from `storyletVisits` using each storylet's `chunkId` (initialized to `0` for every chunk in `bundle.manifest.chunks`).
    *   Emit Tier 2 `error` `UNREACHABLE_CHUNK` for any manifest chunk with `chunkVisits[chunkId] === 0`.
    *   Track `phase1Terminations` across all runs; if `bundle.global.maxPhase >= 2` and `phase1Terminations / totalRuns > 0.8`, emit Tier 2 `warning` `EARLY_DEATH_SPIRAL`.
*   **Rationale:** Directly catches the `lighthouse-test` failure mode where `day2` had `0` visits because `99.9%` of runs died in `day1`.

#### 5. `packages/harness/src/i18n-qa.ts` (Modify)
*   **Type / Scope:** Localization QA validator (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Define `DEFAULT_THAI_LATIN_ALLOWLIST = new Set(["SOS", "GPS", "VHF", "FM", "AM", "LED", "DNA", "USB", "OK", "ID"])` and accept an optional `latinAllowlist?: ReadonlySet<string>` option on `validateLocalePair`.
    *   When `targetLocale === "th"`, strip `{{...}}` placeholders from `tgtVal`, match `/\b[A-Za-z]{3,}\b/g`, and filter out tokens present in the allowlist. If any disallowed ASCII word remains, add the key to `failedKeySet` and emit Tier 2 `error` `I18N_LATIN_LEAK` listing the leaked token(s).
*   **Rationale:** Closes the gap that let `"ทางออกของนัก smuggling"` pass Stage 5 QA and automatically triggers `translator.ts`'s per-key retry loop.

#### 6. `packages/harness/src/transcript.ts` (Create)
*   **Type / Scope:** Playthrough transcript renderer (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Export `renderLocaleTranscript(bundle: WorldBundleData, trace: ReplayTrace, locale: string): string`: replays `trace.choiceTrace` using `@zerostory/engine` (`createInitialState`, `applyEffects`, `interpolate`, `selectNextStorylet` / storylet lookup) and emits a clean Markdown document with run metadata (`seed`, `strategy`, `locale`), per-turn phase/tick heading, localized title, body, chosen action label, outcome text, stat snapshot, and final ending title + epilogue.
    *   Export `dumpLocaleTranscripts(bundle: WorldBundleData, mcReport: MonteCarloReport, outDir: string): string[]`: for each locale in `bundle.manifest.locales`, writes `<outDir>/<locale>/<endingId>.md` for every reached ending with a `sampleTrace` (plus `<outDir>/<locale>/softlock.md` if a soft-lock trace exists) and returns written file paths.
*   **Rationale:** Enables fast human review of full `en` and `th` playthroughs in narrative order with `0` LLM cost.

#### 7. `packages/harness/src/index.ts` and `packages/harness/src/cli.ts` (Modify)
*   **Type / Scope:** Harness barrel exports and CLI entrypoint (`@zerostory/harness`)
*   **Proposed Changes:**
    *   Re-export `renderLocaleTranscript` and `dumpLocaleTranscripts` from `packages/harness/src/index.ts`.
    *   In `packages/harness/src/cli.ts`, add `--transcripts [dir]` flag (defaulting to `<worldDir>/transcripts` when passed without a path) that invokes `dumpLocaleTranscripts` after `runMonteCarlo`.
*   **Rationale:** Exposes transcript generation to both standalone harness CLI runs and the Forge pipeline.

#### 8. `packages/forge/src/prompts.ts` (Modify)
*   **Type / Scope:** LLM prompt builders (`@zerostory/forge`)
*   **Proposed Changes:**
    *   In `buildStage1Messages`: include `groundingNotes` in the user JSON only when non-empty; add a concise directive to include at least one reflective `isBeatCheckpoint: true`, `repeatable: false` phase-transition storylet per phase boundary that records a milestone (`add_milestone`).
    *   In `buildStage2Prefix`: accept optional `groundingNotes?: ReadonlyArray<string>` and append a `GROUNDING_FACTS=...` line to the byte-identical system prefix only when non-empty.
    *   In `buildStage4BridgeUserMessage`: handle `brief.reason === "missing_producer"` with an explicit instruction to include an action that produces `brief.missingItem` (`add_item`) or `brief.missingFlag` (`set_flag`) without requiring the missing item/flag itself.
*   **Rationale:** Wires factual grounding, reflective beats, and Stage 4 missing-producer repair into LLM prompts while keeping Stage 2's system prefix byte-identical for KV-cache hits.

#### 9. `packages/forge/src/checkpoint-store.ts` (Modify)
*   **Type / Scope:** Content-addressed cache hashing (`@zerostory/forge`)
*   **Proposed Changes:** Accept optional `groundingNotes?: ReadonlyArray<string>` in `computeStage2Hash`; include `groundingNotes` in the hashed payload only when `groundingNotes && groundingNotes.length > 0`.
*   **Rationale:** Invalidates Stage 2 cache when `groundingNotes` change while preserving 100% cache compatibility for existing recipes that omit `groundingNotes`.

#### 10. `packages/forge/src/pipeline.ts` (Modify)
*   **Type / Scope:** Forge pipeline orchestrator (`@zerostory/forge`)
*   **Proposed Changes:**
    *   Seed `globalEn["ui.epitaph_template"] = "{{archetype}} • Day {{phase}}/{{maxPhase}} ({{turn}} turns)"` in Stage 1 (only if Stage 1 did not already author one).
    *   Pass `recipe.groundingNotes` into `buildStage2Prefix` and `computeStage2Hash`.
    *   In Stage 4's repair loop: build `staticProducerBriefs` from `lastStatic.producerConsumerMap` for every consumed item/flag with `0` producers (targeting the earliest consumer chunk, defaulting to the initial chunk), merge them ahead of `lastMc.bridgeBriefs` (deduplicated by `missingItem`/`missingFlag`), and continue repairing until both lists are empty or `maxOuterRounds` / `storyletCeiling` is reached.
    *   In Stage 5: if `options.translationProvider` is provided, instantiate a dedicated `LlmClient` for Stage 5 (using `options.translationApiKey ?? process.env.ZEROSTORY_TRANSLATION_API_KEY ?? options.apiKey`) and pass `translationProvider.model` into `computeStage5Hash` so only Stage 5 cache keys change when swapping translation models.
    *   In Stage 6 (after static export): call `dumpLocaleTranscripts(finalBundle, lastMc, join(worldDir, "transcripts"))`.
*   **Rationale:** Connects static missing-producer detection to automated Stage 4 repair, generates localized epitaph templates, and writes per-ending playthrough transcripts automatically on every Forge build.

#### 11. `packages/engine/src/session.ts` (Modify)
*   **Type / Scope:** Game runtime session (`@zerostory/engine`)
*   **Proposed Changes:**
    *   Add optional `epitaph?: string` to `ResultCardPayload`.
    *   In `getResultCardPayload()`: check whether the active locale defines `ui.epitaph_template`; if present, interpolate `{{archetype}}`, `{{phase}}`, `{{maxPhase}}`, and `{{turn}}` using `interpolate` and set `epitaph`.
*   **Rationale:** Keeps epitaph formatting localized per language inside the engine rather than hardcoding English grammar in `apps/web`.

#### 12. `apps/web/src/card-renderer.ts` (Modify)
*   **Type / Scope:** `1080x1920` Canvas Result Card renderer (`apps/web`)
*   **Proposed Changes:**
    *   Move lower storytelling panel start from `cursorY = 820` to `cursorY = 760` and define `const maxContentY = footerY - 28` (`1622`).
    *   Render optional `payload.epitaph` (max `2` lines, `32px`, muted accent tone) directly below `archetypeTitle`.
    *   Tighten line caps (title `2`, archetype `1`, epilogue `4`, milestones `1–2` each) and check `if (cursorY + lineHeight > maxContentY) break` before drawing every line so text never collides with the bottom stats footer.
*   **Rationale:** Fixes the existing Canvas overflow bug and displays the localized run-derived epitaph within the `<20 KB` gzipped JS budget.

#### 13. `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` (Modify)
*   **Type / Scope:** Studio Recipe Editor (`apps/studio/ui`)
*   **Proposed Changes:** Add an optional **Grounding Notes** section in the Structured Form view (add/remove short text rows, `maxlength="240"`, capped at `20` items) synced bidirectionally with the Raw JSON toggle.
*   **Rationale:** Gives Studio users structured authoring access to `WorldRecipe.groundingNotes` without dropping into Raw JSON.

#### 14. Tests to Create/Modify
*   **`packages/harness/tests/harness.test.ts` (Modify):** Add unit tests for `REMOVE_ITEM_WITHOUT_OWNERSHIP`, `CLEAR_FLAG_WITHOUT_PRODUCER`, `TERMINAL_FLAG_CLEARED`, `UNRECOVERABLE_STAT_SINK`, `MISSING_PHASE_BEAT_CHECKPOINT`, `UNREACHABLE_CHUNK`, `EARLY_DEATH_SPIRAL`, `I18N_LATIN_LEAK` (including allowlist pass and `"ทางออกของนัก smuggling"` fail), and `renderLocaleTranscript` / `dumpLocaleTranscripts`.
*   **`packages/forge/tests/forge.test.ts` (Modify):** Add tests verifying `groundingNotes` cache-hash isolation (unchanged when omitted, changed when added) and Stage 4 `missing_producer` bridge generation.
*   **`packages/engine/tests/engine.test.ts` (Modify):** Add test verifying `ResultCardPayload.epitaph` interpolation when `ui.epitaph_template` is present and clean omission when absent.
*   **`apps/web/tests/smoke.test.ts` (Modify):** Assert non-blank `1080x1920` PNG card generation still passes in `en` and `th` at `360x640` and `390x844` with `epitaph` present.

### Verification Plan

*   **Compilation & Bundle Budget:** `bun run build:web` (verify `apps/web/dist-shell/app.js` stays `<20 KB` gzipped) and `bun run build:studio`.
*   **Type Safety:** `bun run typecheck` (`tsc --noEmit` across all workspaces + `svelte-check` with `0` errors).
*   **Linting & Formatting:** `bun run lint` (`biome check .` with `0` errors).
*   **Automated Unit & Smoke Tests:** `bun test` (all schema, engine, harness, forge, studio, and `apps/web` Playwright smoke tests pass).
*   **Live End-to-End Validation:** Re-run `bun run forge --world worlds/lighthouse-test/recipe.json` against `spark.ntsd.dev:8001` and verify:
    1. `0` `MISSING_ITEM_PRODUCER` errors after Stage 4 repair.
    2. `0` `I18N_LATIN_LEAK` errors in `worlds/lighthouse-test/dist/locales/th/`.
    3. Readable Markdown transcripts emitted under `worlds/lighthouse-test/transcripts/en/` and `worlds/lighthouse-test/transcripts/th/`.

--------------------------------------------------------------------------------

*Drafted with EGM*
