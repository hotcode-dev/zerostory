# Incremental Stage Dependency & Granular Artifact Redesign (`packages/forge`)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-20

--------------------------------------------------------------------------------

## Overview

ZeroStory generates interactive narrative worlds through a six-stage forge pipeline (`recipe -> stage1 -> stage2 -> stage3 -> stage4 -> stage5 -> stage6/export`) shared by the CLI (`packages/forge`) and Studio (`apps/studio`). This design replaces stage-wide cache hashes with a parameter-level dependency model, granular addressable artifacts, a dry-run impact planner, and non-destructive archive and phase-ordering controls in `recipe.json`.

Creators can revisit `recipe.json` or any earlier stage, inspect the exact downstream impact and warnings before executing LLM calls, update only the affected artifacts, and archive, restore, reorder, or insert phases and stats without regenerating existing work. The forge pipeline stays strictly forward-only so creators and scripts can apply incremental edits without silently mutating upstream declarations.

### Pipeline Stages & Domain Glossary

*   **Stage 1 (World Bible):** Generates the structural `WorldBible` (stats, axes, flags, items, phases, `bgTags`, endings, archetypes, and `outline` items) and `globalEn` (world-level English UI and ending strings).
*   **Stage 2 (Storylet Expansion):** Expands each `outline` item into a playable `Storylet` (choices, conditions, effects) and its `enStrings` locale entries.
*   **Stage 3 (Scene Art):** Generates a procedural `SceneSpec` per `bgTag` (or skips LLM generation when `sceneArt.packPath` points to a local image pack).
*   **Stage 4 (Validation & Simulation):** Runs static validation (`@zerostory/harness`), Monte Carlo simulation against `winRateBand` and `maxEndingShare`, and optional **semantic bridge** synthesis (generating synthetic storylets that close structural gaps such as an unproduced flag/item, low chunk coverage, or an unreachable ending).
*   **Stage 5 (Localization):** Translates active English strings (`globalEn` + storylet `enStrings`) into each non-English locale in `recipe.locales`.
*   **Stage 6 (Static Export):** Compiles the active world bundle (`globalChunk`, `chunks`, chunk-partitioned `locales`, and rendered SVG/pack scene assets) into a static build for `apps/web`.
*   **Domain terms:** `stats` are numeric resource tracks (e.g., `health`, `supply`); `axes` are numeric alignment/trait tracks (e.g., `courage`, `trust`); `bgTag` / `bgTagBrief` identifies a background scene and its art prompt; `chunkStrategy` (`by_day`, `by_phase`, `by_chapter`, `by_region`) controls how storylets group into `chunkId` files; `enExemplars` / `thExemplars` are few-shot prose/translation style examples; `identity.enabled` (`enableProseTokens`) toggles placeholder tokens for generated character names in English prose and translations; `winRateBand` and `maxEndingShare` are Stage 4 balance targets.

## The Problem

Today, small iterative edits to a world recipe or an upstream stage cause wide, unintended cache invalidation across the pipeline:

1.  **Stage 2 over-invalidation:** `computeStage2Hash` hashes the entire `structuralBible` (`stats`, `axes`, `flags`, `items`, `phases`, `bgTagIds`) and `enExemplars` into every storylet. Adding one stat, one phase, or one exemplar invalidates 100% of Stage 2.
2.  **Monolithic Stage 1 regeneration:** Stage 1 runs a single LLM call for the entire `WorldBible` and `globalEn`. Even trivial structural edits (adding a stat) re-run Stage 1, risking silent drift in endings and archetypes.
3.  **Stage 3 palette coupling:** `computeStage3Hash` hashes `svgPalette` into every `SceneSpec`, forcing full Stage 3 LLM regeneration on palette edits even though procedural SVG rendering applies the palette deterministically at export time.
4.  **Stage 5 whole-chunk invalidation:** `computeStage5Hash` hashes entire English locale chunks and `thExemplars`. Editing one English string or adding one stat label re-translates an entire chunk; adding a Thai exemplar invalidates all Thai chunks.
5.  **No non-destructive disable, reorder, or reuse:** Removing a stat or phase deletes or invalidates its generated artifacts instead of archiving them for later reuse, and phases cannot be reordered or replaced in-between without breaking numeric `chunkId` assumptions.
6.  **Hidden override breakage and unclear impact:** Hand-edited overrides are always reported as `"done"`, hiding upstream breakage (such as a storylet referencing a removed stat), and neither CLI nor Studio previews downstream impact before mutating artifacts.

## Goals

*   **Parameter-level dependency precision:** Editing a recipe parameter invalidates or updates only the downstream artifacts that depend on that parameter.
*   **Zero unnecessary LLM calls for metadata, palette, and style defaults:**
    *   Adding a stat or axis updates Stage 1 deterministically (0 Stage 1 LLM calls) and translates only the new label key in Stage 5.
    *   Archiving or unarchiving a stat or axis triggers 0 Stage 1, 2, 3, and 5 LLM calls; effects and predicates are handled deterministically at compile time.
    *   Changing `svgPalette`, `avatar`, `identity` pool entries, `sceneArt` pack paths, `title`, `winRateBand`, or `maxEndingShare` triggers 0 Stage 1/2/3 LLM calls.
    *   Editing forward-only defaults (`enExemplars`, `thExemplars`, `themePrompt`, `modelId`, `PROMPT_VERSION`) never auto-invalidates existing artifacts; they apply only to newly generated or explicitly regenerated items.
*   **Incremental phase expansion, arbitrary archiving, reordering, and in-between insertion:** Canonical phase numbers act as immutable IDs. Incrementing `maxPhase` generates only the added phase(s) in Stage 1 and Stage 2 and only their new scenes/strings in Stage 3 and Stage 5. `archivedPhases` excludes any phase without LLM calls while preserving checkpoints, and `phaseOrder` allows reordering active phases or placing a newly generated phase between existing phases with 0 LLM invalidations on untouched phases.
*   **Non-destructive stat archiving (`suspend_branch` policy):** Archiving a stat masks its action effects and deterministically suspends dependent predicate branches/endings at compile time (with visible warnings) so raw Stage 1 and Stage 2 checkpoints remain untouched for lossless, zero-LLM restoration.
*   **Per-key Stage 5 localization caching:** Stage 5 caches translations in per-locale dictionary files keyed by individual English string hash so only added or edited strings are sent to the translator.
*   **Shared dry-run Impact Plan and two-tier diagnostics:** `packages/forge` computes a deterministic `ImpactPlan` (hard errors vs. soft warnings, item counts, and estimated LLM calls) shared by CLI and Studio, surfacing warnings even on hand-edited overrides before execution.
*   **Forward-only guardrails:** Stage 2 edits propagate forward only (to Stage 3 for new `bgTag`s and Stage 5 for changed English keys) and never silently mutate Stage 1 or `recipe.json`.

## Non-Goals

*   **Backward compatibility or legacy cache migration:** Existing `.zerostory-cache/<slug>/` workspaces and prior `WorldRecipe`/`WorldBible` files do not need migration; worlds will be recreated from scratch.
*   **Automatic backward propagation:** Editing Stage 2, Stage 3, or Stage 5 will never automatically rewrite Stage 1 or `recipe.json`.
*   **Generic reactive DAG framework:** The pipeline has a fixed six-stage topology and a small, known set of recipe parameters; effective fingerprinters and a pure planner are used instead of a general-purpose graph runtime.
*   **Automatic prose rewriting:** Adding a stat, changing exemplars, or editing `themePrompt` will never silently rewrite existing storylet text.
*   **Opt-in LLM stat-effect patching and MCP single-field Stage 1 endpoints:** Deferred to a dedicated follow-up design (see `Future Improvements`) so this milestone stays focused on core incremental dependencies, archiving, and planning.
*   **Incremental Stage 4 Monte Carlo simulation:** Stage 4 validates global win-rate bounds, ending share, and cross-phase invariants, so it continues to run on the full active world bundle.

## Open Questions

*   None.

## Critical User Journeys (CUJs)

### CUJ 1: Incrementing `maxPhase` or Inserting a Replacement Phase In-Between

*   **Given**: A world with `maxPhase: 3` where Stages 1 through 6 are complete and cached.
*   **When**: The creator increments `maxPhase` to `4` (optionally archiving Phase `2` via `archivedPhases: [2]` and setting `phaseOrder: [1, 4, 3]` to place the new phase between `1` and `3`) and inspects the impact plan.
*   **Then**:
    *   The Impact Plan reports: 1 delta Stage 1 expansion for Phase 4 (using neighboring phase context from `phaseOrder` while preserving existing phases, endings, and archetypes), new Stage 2 storylets only for Phase 4, new Stage 3 scenes only for newly introduced `bgTag`s, and Stage 5 translations only for new Phase 4 English keys.
    *   Existing Phase 1–3 storylets, scenes, and translations remain untouched, and Stage 4 validates the active ordered world.

### CUJ 2: Adding a New Stat Without Wiping Storylets

*   **Given**: A completed world with stats `["health", "supply"]`.
*   **When**: The creator adds a new stat `morale` to `recipe.json`.
*   **Then**:
    *   Stage 1 updates deterministically (0 LLM calls) to add `morale` to `WorldBible.stats` and `stat.morale` to `globalEn`.
    *   Stage 2 storylets remain `done` (0 invalidations) with a soft notice that `morale` has 0 storylet effects.
    *   Stage 3 has 0 changes; Stage 5 translates only the 1 new key `stat.morale`.

### CUJ 3: Archiving and Re-Enabling a Stat or Middle Phase (Lossless Restore)

*   **Given**: A completed 4-phase world where Phase 2 storylets and `morale` effects/predicates are cached.
*   **When**: The creator sets `archived: true` on `morale` (with default `archivePolicy: "suspend_branch"`) and adds `2` to `archivedPhases` in `recipe.json`.
*   **Then**:
    *   0 LLM calls are queued.
    *   The Active-World Compiler excludes Phase 2 storylets, maps active phases `[1, 3, 4]` to contiguous runtime indices `[1, 2, 3]`, masks `morale` action effects, and evaluates predicates referencing `morale` to `false` (suspending dependent branches/endings with visible soft warnings) while leaving raw Stage 1 and Stage 2 checkpoints untouched on disk.
    *   Stage 4 verifies a reachable fallback ending remains valid and flags any active Phase 3–4 storylet requiring a flag/item only produced in Phase 2 as a hard error.
    *   When the creator later removes `archived: true` and unarchives Phase 2, all original storylets, effects, predicates, endings, scenes, and translations return with 0 LLM calls.

### CUJ 4: Editing Palette, Exemplars, `themePrompt`, or `modelId`

*   **Given**: A completed world with cached Stage 1–5 artifacts.
*   **When**: The creator edits `svgPalette`, adds a new entry to `enExemplars` / `thExemplars`, edits `themePrompt`, or switches `modelId`.
*   **Then**:
    *   Existing Stage 1, Stage 2, Stage 3, and Stage 5 artifacts remain `done` (0 auto-invalidations, 0 LLM calls).
    *   `svgPalette` changes apply at Stage 6 SVG rendering (both sky palette and vector motifs).
    *   `enExemplars`, `thExemplars`, `themePrompt`, and `modelId` apply automatically to newly generated or explicitly regenerated items, while existing items retain their recorded generation metadata.

### CUJ 5: Hand-Editing a Stage 2 Storylet

*   **Given**: A completed world where the creator edits a Stage 2 storylet's prose and changes its `bgTag` to a declared tag (or an undeclared tag).
*   **When**: The creator saves the Stage 2 override and checks the Impact Plan.
*   **Then**:
    *   Stage 1 and `recipe.json` are untouched.
    *   Only the modified English keys of that storylet are queued in Stage 5; all other keys and storylets remain `done`.
    *   If the `bgTag` is declared in Stage 1 and has no Stage 3 spec yet, only that 1 Stage 3 scene is queued. If the `bgTag` is undeclared in Stage 1, Stage 4 / Impact Plan reports a hard validation error instructing the creator to declare it in Stage 1 first.

## Technical Plan (Architecture)

### 1. High-Level Data Flow

The forge pipeline keeps its fixed six-stage topology and splits storage, planning, compilation, and execution across four modules inside `packages/forge` shared by the CLI and Studio:

```mermaid
flowchart TD
    R["recipe.json (archived, archivePolicy, archivedPhases, phaseOrder)"] --> IP["Impact Planner (planImpact)"]
    AS["Artifact Store (index.json + stage5-<locale>.json)"] --> IP
    IP -->|"ImpactPlan (actions, warnings, hardErrors)"| UI["CLI / Studio"]
    UI -->|"Run"| EX["Stage Executors (S1 delta / S2 / S3 / S5 per-key)"]
    EX --> AS
    AS --> AWC["Active-World Compiler"]
    R --> AWC
    AWC -->|"Active WorldBundleData + Diagnostics"| S4["Stage 4 (Harness Static + Monte Carlo + Semantic Bridges)"]
    AWC -->|"Compiled globalChunk, chunks, locales"| S6["Stage 6 (Exporter + Deterministic Palette Render)"]
```

### 2. Schema Extensions (`packages/schema/src/world.ts`)

*   **Archive and ordering controls in `recipe.json`:**
    *   `RecipeStatSchema`: add `archived?: boolean` (applies to both `stats` and `axes`).
    *   `WorldRecipeSchema`: add `archivedPhases?: number[]`, `phaseOrder?: number[]`, and `archivePolicy?: "suspend_branch" | "block"` (default `"suspend_branch"`).
*   **Forge-only canonical phase binding:**
    *   `OutlineItemSchema`: add required `phase: number` (canonical, immutable phase ID `>= 1`).
    *   Runtime `StoryletSchema` remains unchanged so build-time canonical phase numbers never leak into exported web chunks (and existing `engine`/`harness` test fixtures remain valid). Instead, Forge's Stage 2 checkpoint wrapper (`Stage2Artifact`) and Stage 4 bridge wrapper carry `phase: number` alongside `storylet` and `enStrings`.

### 3. Parameter Dependency Matrix

| Input Change | Stage 1 | Stage 2 | Stage 3 | Stage 4 | Stage 5 | Stage 6 |
|---|---|---|---|---|---|---|
| `title` | Deterministic `globalEn["ui.world_title"]` (0 LLM) | None | None | Full | Only `ui.world_title` key | Recompile |
| `locales` (add locale) | None | None | None | Full | Translate active keys for new locale only | Recompile |
| `locales` (remove locale) | None | None | None | Full | None (cached locale file retained on disk) | Recompile |
| `maxPhase` (increment) | Delta LLM expansion for `[prevMax+1..newMax]` using `phaseOrder` context | Generate storylets for new phase(s) only | New `bgTag`s only | Full | New active English keys only | Recompile |
| `maxPhase` (decrement) | Hard error (instructs using `archivedPhases` instead of shrinking `maxPhase`) | None | None | Blocked | None | Blocked |
| `archivedPhases` / `phaseOrder` | None (0 LLM) | None (0 LLM) | None | Full (checks cross-phase flag/item order) | None (archived keys retained on disk) | Recompile |
| `stats[]` / `axes[]` (add) | Deterministic append to `bible.stats`/`axes` + `globalEn` (0 LLM) | None + soft notice (0 effects) | None | Full | Only new `stat.<id>` / `axis.<id>` key | Recompile |
| `stats[]` / `axes[]` (`labelEn` edit) | Deterministic update to `globalEn` (0 LLM) | None | None | Full | Only edited label key | Recompile |
| `stats[]` / `axes[]` (`archived: true/false`) | None (0 LLM) | None (0 LLM) | None | Full (masks effects; applies `archivePolicy`) | None | Recompile |
| `stats[]` / `axes[]` (deleted from array) | Hard error if referenced in active checkpoints (instructs using `archived: true` or regenerating) | None | None | Blocked if referenced | None | Blocked if referenced |
| `stats[]` / `axes[]` (`initial`/`min`/`max`) | None (0 LLM) | None | None | Full (re-check win rate / bounds) | None | Recompile |
| `targetStorylets` / `targetEndings` | Forward-only default (0 auto-invalidations; used on full generation or explicit Stage 1 regen) | None | None | Full | None | None |
| `svgPalette` | None | None | None (0 LLM) | None | None | Re-render SVGs |
| `sceneArt.packPath` (local pack <-> procedural) | None | None | None for local pack; queues uncached `bgTag`s when switching back to procedural | Full | None | Recompile |
| `avatar`, `identity` (pool entries) | None | None | None | Full | None | Recompile |
| `identity.enabled` toggle (`enableProseTokens`) | None | Soft warning (new items use setting) | None | Full | Soft warning | Recompile |
| `ticksPerPhase`, `winRateBand`, `maxEndingShare` | None | None | None | Full | None | Recompile |
| `chunkStrategy` | Deterministic `ui.phase_label` update | Soft warning on existing storylets | None | Full | Only `ui.phase_label` key | Recompile |
| `enExemplars`, `thExemplars`, `themePrompt`, `modelId`, `PROMPT_VERSION` | Forward-only default (0 invalidations) | Forward-only default | Forward-only default | None | Forward-only default | None |
| Edit Stage 1 (`outlineItem` or `bgTagBrief`) | Sub-entity override saved | Only edited `outlineItem.id` marked `changed` | Only edited `bgTag.id` marked `changed` | Full | Only changed `globalEn` keys | Recompile |
| Edit Stage 2 (`storylet` or `enStrings`) | None (strictly forward-only) | Override saved | Only if new declared `bgTag` lacks spec | Full (hard error if undeclared symbol) | Only changed English keys | Recompile |

### 4. Granular Artifact Store & Provenance (`CheckpointStore`)

`CheckpointStore` uses a single-version index schema (no legacy migration discovery) with a workspace lockfile to prevent lost updates across concurrent CLI and Studio invocations:

*   **Effective Fingerprint vs. Generation Metadata:**
    *   Every stored record keeps `effectiveHash` (derived strictly from structural inputs that invalidate the item), lightweight `meta` (`modelId`, `promptVersion`, `createdAt` — informational provenance only), and `isOverride: boolean`.
    *   **Override staleness:** When `isOverride === true` and `stored.effectiveHash !== currentEffectiveHash`, the item is never overwritten automatically, but `planImpact` emits a `softWarning` (`OVERRIDE_STALE`). Clearing or force-regenerating an override is an explicit user action (`--force` or Studio regenerate).
*   **Per-stage storage & effective hashes:**
    *   **Stage 1 (segmented override tracking):** Persisted with per-sub-collection records (`metadata`, `outline[id]`, `bgTags[id]`, `endings[id]`, `archetypes[id]`, `globalEn[key]`) assembled into a unified `WorldBible` view at read time. Editing one `outlineItem` or `bgTagBrief` sets `isOverride: true` only on that sub-record, so deterministic stat syncs and delta phase expansions never conflict with hand-edited items. `computeStage1EffectiveHash(recipe)` hashes only `{ slug }` (structural identity); `planImpact` chooses Stage 1's action deterministically via explicit comparison of `recipe` against the stored bible (`generate_full` if absent, `expand_phases` if `maxPhase > max(bible.phases)`, `sync_metadata` if title/stats/axes/phase-label differ, else `skip`).
    *   **Stage 2 (`stage2[storyletId]`):** Stored as `{ storylet, enStrings, phase }` with `effectiveHash = sha256({ outlineItem })`. Unrelated bible edits and `enExemplars` edits never invalidate existing storylets. (`buildStage2Prefix` keeps the active `WorldBible` and `enExemplars` in a deterministic system prefix across storylets within a run.)
    *   **Stage 4 Semantic Bridges (`bridges[gapKey]`):** Stored in a dedicated namespace keyed by canonical gap ID across all bridge reasons (`bridge:flag:<id>`, `bridge:item:<id>`, `bridge:ending:<id>`, `bridge:chunk:<id>`), each carrying `{ storylet, enStrings, phase, active }`. When a creator resolves a gap manually in Stage 2 (another active non-bridge storylet produces the flag/item or covers the ending/chunk), the bridge is marked `active: false` without deleting its file and excluded from Stage 5 active keys.
    *   **Stage 3 (`stage3[bgTag]`):** `effectiveHash = sha256({ bgTagBrief })`, excluding `svgPalette`. Procedural SVG rendering resolves `SceneSpec.accentHex` case-insensitively against the active `recipe.svgPalette` (falling back deterministically when not present) across both sky gradients and vector motifs.
    *   **Stage 5 (`stage5-<locale>.json`):** Stored in one dedicated file per locale outside `index.json` (avoiding rewrite amplification on `index.json`), mapping each English key to `{ enHash, text, isOverride?, error? }`. `stage-artifacts.ts` addresses Stage 5 by `locale` (e.g., `"th"`), replacing the legacy `${lang}:${chunkId}` key.

### 5. Deterministic Stage 1 Updates & Delta Phase Expansion

*   **Deterministic sync (`syncStage1Metadata`):** Reuses `backfillGlobalUiKeys` to reconcile `recipe.title`, `recipe.chunkStrategy` (`ui.phase_label`), and added/updated `stats[]`/`axes[]` in `WorldBible` and `globalEn` with 0 LLM calls. Obsolete full-bible preservation merge helpers in `pipeline.ts` are removed.
*   **Delta phase expansion (`expandStage1Phases`):** When `recipe.maxPhase > max(bible.phases)`, Stage 1 runs a targeted prompt passing the existing `WorldBible` and the target insertion position from `phaseOrder` (so a new phase can be designed to bridge Phase 1 and Phase 3, not just append after the final phase). The LLM returns only new `outline` items for the added canonical phase IDs, optional new `bgTags`/`flags`/`items`, and optional additive-only new endings + `globalEn` keys. Code merges these deterministically, rejecting duplicate IDs and leaving existing phases, endings, and archetypes untouched.

### 6. Active-World Compiler (Shared by Stage 4 & Stage 6)

`compileActiveWorld(recipe, snapshot)` produces the compiled `WorldBundleData` (consumed identically by Stage 4 validation/simulation and Stage 6 `exportStaticWorld`) plus diagnostics without mutating raw checkpoints:

1.  **Active Phase Ordering & Contiguous Runtime Remapping:**
    *   Compute `activePhases` from `recipe.phaseOrder` (validated to contain only canonical phases in `1..maxPhase` not in `archivedPhases`) or, if omitted, `[1..maxPhase]` excluding `archivedPhases`. Emit a `hardError` if `activePhases.length === 0` or `activeStats.length === 0`.
    *   Exclude Stage 2 storylets and inactive Stage 4 bridges whose `phase` is not in `activePhases`.
    *   Build `phaseMap` mapping each canonical phase in `activePhases` to its 1-based runtime index (`1..activePhases.length`, e.g., `phaseOrder: [1, 5, 3, 4]` -> `{ 1: 1, 5: 2, 3: 3, 4: 4 }`).
    *   Rewrite compiled `globalChunk.maxPhase = activePhases.length`, chunk `loadTrigger`s (both phase-based strategies and `by_chapter`/`by_region` initial chunk triggers), `avatar.ageStages[].minPhase`, and `cmp_phase` predicates. For `cmp_phase` targeting an archived phase: `eq` evaluates under `archivePolicy` (suspended to `false` with warning, or `hardError` under `"block"`); `gte`/`gt` map to the next active runtime phase; `lte`/`lt` map to the previous active runtime phase. `advance_phase` deltas operate on contiguous runtime phases and emit a `softWarning` when middle phases are archived or reordered.
2.  **Stat/Axis Filtering, Effect Masking, and `archivePolicy`:**
    *   Strip archived stats/axes from compiled `globalChunk.stats` and `globalChunk.axes`.
    *   Mask `stat_delta` / `axis_delta` effects targeting archived IDs; emit a `softWarning` (`ARCHIVED_STAT_NOOP_ACTION`) if a non-empty action becomes empty.
    *   Scan all active predicates—storylet `condition`, action `condition`, ending `trigger`, archetype `condition`, and `avatar.moodRules[].condition`—using `@zerostory/harness`'s `collectPredicateRefs`. Under `archivePolicy: "suspend_branch"` (default), any predicate referencing an archived stat/axis evaluates to `false` at compile time, suspending the dependent branch/ending with a `softWarning` (`ARCHIVED_STAT_BRANCH_SUSPENDED`) while leaving raw checkpoints intact; under `"block"`, emit a `hardError` (`ARCHIVED_STAT_IN_PREDICATE`).
3.  **Validation Reuse & Stage 5 Chunk Projection:**
    *   Delegate undeclared-symbol checks (`bgTag`, `flag`, `item`, `stat`, `axis`) and cross-phase flag/item producer-consumer checks (including broken order after archiving or reordering) to `@zerostory/harness` (`validateStoryletAgainstBible`, `validateWorldStatic`), surfacing `HarnessDiagnostic` directly rather than duplicating a second validator.
    *   Collect active English keys from `globalEn` + active storylet/bridge `enStrings` (excluding archived phases and inactive bridges) and project each locale's `stage5-<locale>.json` dictionary into chunk-partitioned `locales[lang][chunkId]` for Stage 6 export.

### 7. Pure Impact Planner (`planImpact`) & CLI / Studio Integration

`planImpact(recipe, snapshot)` is a pure, I/O-free function that computes hard errors, soft warnings, per-stage action lists (`stage1` action, `stage2` toGenerate/toRegenerate/preserved/archived, `stage3` per-`bgTag`, `stage4`, `stage5` per-locale active `keysToTranslate` and `preservedCount`, `stage6`), and `totalEstimatedLlmCalls`. Existing `inspectForgeProgress` delegates to `planImpact` so CLI and Studio share a single source of truth.

*   **CLI (`packages/forge/src/cli.ts`):** Adds `--plan` / `--dry-run` (with `--json`) to preview `ImpactPlan`. Standard forge runs remain non-interactive (printing the impact summary and warnings before execution) and halt before Stage 6 export whenever `hardErrors` is non-empty.
*   **Studio (`apps/studio`):** Adds `GET /api/projects/:slug/plan`, updates `GET /api/projects/:slug/runs/status` to include `ImpactPlan` diagnostics and accurate per-key Stage 5 progress, and displays the Impact Plan confirmation panel before `POST /api/projects/:slug/runs`.

## Alternatives Considered

### Alternative A: Generic Reactive DAG Execution Engine

*   **Pros**: Could model arbitrary dependency graphs and dynamically recompute any node when upstream inputs change.
*   **Cons**: Adds runtime complexity, debugging overhead, and indirection for a pipeline with a fixed six-stage topology and ~15 recipe parameters.
*   **Reason for Rejection**: A fixed set of effective fingerprinters paired with a pure `planImpact` function is simpler to test, inspect, and maintain for this fixed topology.

### Alternative B: Full Stage 1 LLM Regeneration with Preservation Prompts

*   **Pros**: Avoids writing deterministic Stage 1 metadata sync and delta phase-expansion prompts; keeps Stage 1 as a single prompt path.
*   **Cons**: Re-running the full Stage 1 LLM call for a stat addition or `maxPhase` increment risks silent drift in endings and archetypes and wastes LLM tokens on deterministic edits.
*   **Reason for Rejection**: Stat/axis additions and label edits apply deterministically in code with 0 LLM calls, and `maxPhase` expansion locks existing phases verbatim via a delta prompt.

### Alternative C: Storing Archive and Phase-Order State in `.zerostory-cache/<slug>/index.json`

*   **Pros**: Keeps `recipe.json` free of `archived`, `archivedPhases`, and `phaseOrder` fields.
*   **Cons**: Cache directories are git-ignored, so CLI and Studio runs on different machines or fresh checkouts would lose which stats or phases were archived or reordered.
*   **Reason for Rejection**: Keeping archive and ordering state in `recipe.json` makes world configuration declarative, version-controlled, and identical across CLI and Studio.

### Alternative D: Adding Required `phase` to Runtime `StoryletSchema`

*   **Pros**: Every `Storylet` carries `.phase` directly without reading a Stage 2 checkpoint wrapper.
*   **Cons**: Leaks a build-time canonical phase ID into exported web chunks (where it becomes stale once middle phases are archived or reordered) and breaks existing `packages/engine` and `packages/harness` test fixtures.
*   **Reason for Rejection**: `@zerostory/engine` never reads `storylet.phase`; storing `phase` on `OutlineItemSchema` and Forge's Stage 2 checkpoint wrapper achieves full build-time phase tracking with zero runtime leakage.

### Alternative E: Always Blocking Export on Archived-Stat Predicates

*   **Pros**: Forces creators to explicitly edit every condition or ending trigger referencing an archived stat before exporting.
*   **Cons**: Editing Stage 1/2 artifacts to remove the archived stat overwrites the original predicates, breaking lossless zero-LLM restoration when the stat is unarchived.
*   **Reason for Rejection**: A default `suspend_branch` compile policy evaluates archived-stat predicates to `false` with visible warnings while preserving raw checkpoints intact (with `"block"` still available as an opt-in strict mode).

### Alternative F: Automatic Backward Propagation from Stage 2 into Stage 1 or `recipe.json`

*   **Pros**: Hand-editing a Stage 2 storylet to introduce a new `bgTag`, `flag`, or `item` would automatically register it upstream in Stage 1.
*   **Cons**: Creates circular dependencies, blurs the single source of truth, and turns typos into silently corrupted Stage 1 declarations.
*   **Reason for Rejection**: Strict forward-only validation keeps Stage 1 as the authoritative declaration layer.

### Alternative G: Maintaining Backward Compatibility for Legacy `.zerostory-cache/` Workspaces

*   **Pros**: Existing local caches from prior runs would migrate automatically without regenerating worlds.
*   **Cons**: Requires maintaining `discoverLegacyIndex()` and dual schema paths across `checkpoint-store.ts` and `stage-artifacts.ts`.
*   **Reason for Rejection**: Worlds can be recreated from scratch, so a single-version index schema removes migration complexity.

## Risks & Mitigations

*   **Stage 1 delta expansion drift or ID collisions:** When `expandStage1Phases` generates new outline items, flags, items, or endings, the LLM could reuse an existing ID or alter an existing ending. **Mitigation:** Validate delta outputs against a strict Zod schema, reject any duplicate `outlineItem.id` / `bgTag.id` / `ending.id` deterministically with retry feedback, and lock existing phases, endings, and archetypes verbatim in code.
*   **Phase reordering / in-between insertion breaking narrative or predicate logic:** Reordering phases via `phaseOrder` can invert flag/item producer-consumer order or shift inequality predicates (`cmp_phase >= k`). **Mitigation:** Stage 4 static validation (`validateWorldStatic`) blocks export on broken producer-consumer ordering; `compileActiveWorld` emits soft warnings for `advance_phase` and inequality rewrites when `phaseOrder` is non-monotonic.
*   **`suspend_branch` leaving no reachable winning ending:** Suspending endings that depend on an archived stat can collapse win rate or leave only the fallback ending. **Mitigation:** Stage 4 static and Monte Carlo validation runs on the compiled active world and flags unreachable endings or out-of-band win rates.
*   **Stage 5 dictionary growth from orphaned keys:** Editing or archiving storylets leaves unused keys in `stage5-<locale>.json`. **Mitigation:** Active-key filtering ensures orphaned keys are never sent to the translator or exported; keys are retained intentionally for zero-LLM unarchiving, with an explicit prune option deferred if file size becomes material.
*   **Concurrent CLI and Studio writes to `.zerostory-cache/<slug>/`:** Atomic `renameSync` prevents torn JSON but not lost updates across read-modify-write cycles. **Mitigation:** Guard `CheckpointStore` mutations with a per-workspace lockfile (`index.lock` with stale-lock timeout) and return HTTP `409 Conflict` in Studio if a run is already active.

## Non-Functional Requirements

*   **Deterministic Prefix & Minimal LLM Calls:** Stage 1 metadata sync, Stage 3 `svgPalette` decoupling, and per-key Stage 5 caching eliminate redundant LLM calls on iterative edits. `buildStage2Prefix` produces a byte-identical system prefix across storylets within a run.
*   **Data Integrity & Atomic Writes:** All updates to `index.json`, segmented Stage 1 files, Stage 2/3 artifacts, and `stage5-<locale>.json` use atomic temp-file + `renameSync` writes under the workspace lockfile. Compile-time archive masking never mutates raw checkpoints.

## Future Improvements

*   **Opt-In Effects-Only Stage 2 Stat Patching (Follow-up Design):** Add a targeted LLM patch pass emitting only `{ actionId, delta }` for a newly added stat/axis, merged deterministically into existing `action.effects` with validation gates and Studio UI controls.
*   **External AI Agent MCP Server & Addressable Stage 1 Mutations (Follow-up Design):** Wrap `planImpact`, `syncStage1Metadata`, and granular Stage 1/2 mutation commands (`addStage1BgTag`, `addStage1OutlineItem`, etc.) in an MCP server for external AI agent harnesses.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

The implementation is partitioned into four ordered phases. Each phase leaves the workspace buildable and passing `bun run typecheck && bun test`.

### Phase 1: Schema, Pure Active-World Compiler & Impact Planner

#### 1. `packages/schema/src/world.ts` (Modify)
*   **Type / Scope**: Core Zod schema definitions.
*   **Proposed Changes**:
    *   Add `archived: z.boolean().optional()` to `RecipeStatSchema` (covers both `stats` and `axes`).
    *   Add `archivedPhases: z.array(z.number().int().min(1)).optional()`, `phaseOrder: z.array(z.number().int().min(1)).optional()`, and `archivePolicy: z.enum(["suspend_branch", "block"]).default("suspend_branch")` to `WorldRecipeSchema`.
    *   Add `phase: z.number().int().min(1)` to `OutlineItemSchema` only (leave runtime `StoryletSchema` unchanged).
    *   **Rationale**: Persists archive, policy, and phase-ordering state declaratively in `recipe.json` and binds outline items to immutable canonical phase IDs without leaking build-time metadata into runtime web chunks.

#### 2. `packages/forge/src/checkpoint-store.ts` (Modify)
*   **Type / Scope**: Single-version artifact store, effective fingerprinters, and workspace locking.
*   **Proposed Changes**:
    *   Remove `discoverLegacyIndex()` and old monolithic hash helpers (`computeStage1Hash`, `computeStage2Hash`, `computeStage3Hash`, `computeStage5Hash`).
    *   Co-locate the four effective fingerprinters directly in `checkpoint-store.ts`:
        *   `computeStage1EffectiveHash(recipe)` -> hashes `{ slug: recipe.slug }` (structural identity).
        *   `computeStage2EffectiveHash(outlineItem)` -> hashes `outlineItem` only (excludes full `WorldBible` and `enExemplars`).
        *   `computeStage3EffectiveHash(bgTagBrief)` -> hashes `bgTagBrief` only (excludes `svgPalette`).
        *   `computeStage5KeyHash(enText)` -> hashes the individual English string value (excludes `thExemplars`).
    *   Define lightweight `GenerationMeta = { modelId: string; promptVersion: string; createdAt: string }` (no speculative `exemplarsHash` or `themePromptHash`).
    *   Define and export `CheckpointIndex` and `CheckpointSnapshot` TypeScript interfaces:
        *   `index.json` stores only lightweight hashes, `isOverride`, `error`, and `meta` for segmented Stage 1 sub-collections (`metadata`, `outline[id]`, `bgTags[id]`, `endings[id]`, `archetypes[id]`, `globalEn[key]`), `stage2[storyletId]` (artifact file stores `{ storylet, enStrings, phase }`), `stage3[bgTag]`, and `bridges[gapKey]` (artifact file stores `{ storylet, enStrings, phase, active }`).
        *   Stage 5 stores per-locale dictionaries in dedicated `stage5-<locale>.json` files (`Record<string, { enHash: string; text: string; isOverride?: boolean; error?: string }>`), keeping translated text out of `index.json`.
    *   Add per-workspace lockfile acquisition (`index.lock` with stale-lock timeout) around `updateIndex` and atomic temp-file + `renameSync` writes.
    *   Export `readSnapshot()`, `readBridge()`, `writeBridge()`, `readStage5LocaleMap()`, and `upsertStage5Keys()`.
    *   **Rationale**: Provides granular storage, segmented Stage 1 override tracking, and concurrency safety without carrying legacy migration code or bloated `index.json` writes.

#### 3. `packages/forge/src/active-world-compiler.ts` (Create)
*   **Type / Scope**: Pure TypeScript compiler shared by Stage 4 and Stage 6.
*   **Proposed Changes**:
    *   Export `ImpactDiagnostic` (`{ code: string; severity: "error" | "warning"; stage: string; itemId?: string; message: string }`) and `compileActiveWorld(recipe, snapshot) -> { bundle: WorldBundleData; chunkEntries: ChunkManifestEntry[]; hardErrors: ImpactDiagnostic[]; softWarnings: ImpactDiagnostic[] }`.
    *   Validate and compute `activePhases` from `recipe.phaseOrder` (or `[1..recipe.maxPhase]` minus `recipe.archivedPhases`), emitting hard errors on out-of-range/duplicate `phaseOrder` IDs, `activePhases.length === 0`, or zero active stats.
    *   Filter out Stage 2 artifacts whose `phase` is not in `activePhases` and inactive Stage 4 bridges (`active === false` or whose gap is resolved by another active non-bridge storylet).
    *   Build `phaseMap` (`canonicalPhase -> 1..activePhases.length`), set compiled `globalChunk.maxPhase = activePhases.length`, strip archived stats/axes from `globalChunk.stats`/`axes`, remap `avatar.ageStages[].minPhase`, and build compiled `chunkEntries` (`loadTrigger` for both phase-based and `by_chapter`/`by_region` strategies).
    *   Rewrite `cmp_phase` predicates across storylets, actions, endings, archetypes, and `avatar.moodRules[].condition` (inequality-preserving remap for archived targets; `eq <archivedPhase>` handled via `archivePolicy`), and emit a `softWarning` if `advance_phase` crosses archived/reordered phases.
    *   Mask `stat_delta`/`axis_delta` effects targeting archived stats/axes (emitting `ARCHIVED_STAT_NOOP_ACTION` if an action becomes empty).
    *   Scan all active predicates (including `avatar.moodRules[].condition`) using `@zerostory/harness`'s `collectPredicateRefs`: under `archivePolicy: "suspend_branch"`, rewrite archived-stat predicates to constant `false` and emit `ARCHIVED_STAT_BRANCH_SUSPENDED`; under `"block"`, emit `ARCHIVED_STAT_IN_PREDICATE` hard error.
    *   Run `@zerostory/harness`'s `validateStoryletAgainstBible` and `validateWorldStatic` on the compiled bundle to surface undeclared-symbol and cross-phase flag/item dependency errors (converting `HarnessDiagnostic` into `hardErrors`/`softWarnings` without duplicating validator logic).
    *   Project active `globalEn` + active storylet/bridge `enStrings` keys from `stage5-<locale>.json` into chunk-partitioned `bundle.locales[lang][chunkId]`.
    *   **Rationale**: Guarantees Stage 4 validation and Stage 6 export operate on the same compiled active world while reusing `@zerostory/harness` validators.

#### 4. `packages/forge/src/impact-planner.ts` (Create)
*   **Type / Scope**: Pure dry-run planner (zero FS or LLM I/O).
*   **Proposed Changes**:
    *   Export `ImpactPlan` and `planImpact(recipe, snapshot) -> ImpactPlan`:
        ```ts
        export interface ImpactPlan {
          hardErrors: ImpactDiagnostic[];
          softWarnings: ImpactDiagnostic[];
          stages: {
            stage1: { action: "skip" | "sync_metadata" | "expand_phases" | "generate_full"; addedPhases: number[]; estimatedLlmCalls: number };
            stage2: { toGenerate: string[]; toRegenerate: string[]; preserved: string[]; archived: string[]; estimatedLlmCalls: number };
            stage3: { toGenerate: string[]; toRegenerate: string[]; preserved: string[]; estimatedLlmCalls: number };
            stage4: { willRun: boolean };
            stage5: { perLocale: Record<string, { keysToTranslate: string[]; preservedCount: number }>; estimatedLlmCalls: number };
            stage6: { willExport: boolean };
          };
          totalEstimatedLlmCalls: number;
        }
        ```
    *   Implement explicit Stage 1 action selection:
        *   `generate_full`: no stored Stage 1 bible or `slug` changed.
        *   Hard error: `recipe.maxPhase < max(bible.phases)` or a referenced stat/axis was deleted instead of archived.
        *   `expand_phases`: `recipe.maxPhase > max(bible.phases)` (runs deterministic metadata sync first if needed, then delta expansion for `[prevMax+1..newMax]`).
        *   `sync_metadata`: `title`, `chunkStrategy` (`ui.phase_label`), or `stats[]`/`axes[]` additions/label edits differ from stored Stage 1.
        *   `skip`: all deterministic metadata and phases match.
    *   Classify Stage 2 (`outlineItem` hash + active phase check), Stage 3 (`bgTagBrief` hash + `sceneArt.packPath` check), and Stage 5 (active English keys missing or `enHash`-mismatched in `stage5-<locale>.json`), emitting `OVERRIDE_STALE` warnings when `isOverride && stored.hash !== currentHash`, plus `softWarnings` for 0-effect new stats, `chunkStrategy` changes, and `identity.enabled` toggles.
    *   Invoke `compileActiveWorld` to merge compiler and harness diagnostics.
    *   **Rationale**: Single source of truth for CLI previews, Studio confirmation panels, and progress reporting.

*   **Phase 1 Checkpoint:** Add `packages/schema/tests/schema.test.ts` (Modify), `packages/forge/tests/active-world-compiler.test.ts` (Create), and `packages/forge/tests/impact-planner.test.ts` (Create). Verify `bun run typecheck && bun test packages/schema packages/forge/tests/active-world-compiler.test.ts packages/forge/tests/impact-planner.test.ts`.

---

### Phase 2: Prompts, Procedural Vector Renderer & Stage Artifacts

#### 5. `packages/forge/src/prompts.ts` (Modify)
*   **Type / Scope**: LLM prompt builders.
*   **Proposed Changes**:
    *   Update `buildStage1Messages` instructions to require canonical `phase: number` on every `OutlineItem`.
    *   Add `buildStage1PhaseExpansionMessages(recipe, existingBible, phasesToAdd, phaseOrderContext)` returning a strict Zod-validated delta payload: `{ outline: OutlineItem[], newBgTags?: BgTagBrief[], newFlags?: string[], newItems?: string[], newEndings?: Ending[], newGlobalEn?: Record<string, string> }`. Pass neighboring phase summaries from `phaseOrder` so newly inserted phases connect narratively to their surrounding slots.
    *   Keep `buildStage2Prefix` deterministic across items within a run.
    *   **Rationale**: Supports delta phase expansion for both tail and in-between insertions without re-emitting existing phases or archetypes.

#### 6. `packages/forge/src/scene-art/procedural-vector.ts` (Modify)
*   **Type / Scope**: Procedural SVG renderer.
*   **Proposed Changes**:
    *   Extract `resolveAccentHex(palette: readonly string[], accentHex?: string): string` that returns `accentHex` only when it matches an entry in `palette` case-insensitively, otherwise falling back to `palette[2] ?? "#F4A261"`.
    *   Use `resolveAccentHex` in both `resolveSkyPalette` (line 31) and `renderProceduralVectorScene` (line 175, feeding `renderVectorMotif` and `haze_grad`).
    *   **Rationale**: Decouples `svgPalette` from Stage 3 LLM specs across both sky gradients and motifs so palette edits require 0 Stage 3 LLM calls.

#### 7. `packages/forge/src/stage-artifacts.ts` (Modify)
*   **Type / Scope**: Addressable stage artifact read/write helpers.
*   **Proposed Changes**:
    *   Update `readStageArtifact`, `writeStageArtifact`, and `listStageArtifacts` for the single-version `CheckpointStore`:
        *   `stage1`: reads/writes assembled `WorldBible` + `globalEn` while setting `isOverride: true` only on modified sub-records (`outline[id]`, `bgTags[id]`, `endings[id]`, `archetypes[id]`, `globalEn[key]`).
        *   `stage2`: preserves `phase` on the `Stage2Artifact` wrapper when saving storylet overrides.
        *   `stage5`: change `itemKey` from `${lang}:${chunkId}` to `locale` (e.g., `"th"`), reading/writing `stage5-<locale>.json` and populating `enHash` from current active English keys on override save.
    *   Export `syncStage1Metadata(slug, recipe, cacheRoot)` reusing `backfillGlobalUiKeys`.
    *   **Rationale**: Aligns CLI and Studio artifact editing with segmented Stage 1 storage and per-locale Stage 5 dictionaries.

*   **Phase 2 Checkpoint:** Verify `bun run typecheck` across `packages/forge`.

---

### Phase 3: Pipeline, Exporter & CLI Integration

#### 8. `packages/forge/src/exporter.ts` (Modify)
*   **Type / Scope**: Static world exporter (Stage 6).
*   **Proposed Changes**:
    *   Update `ExportWorldInput` to accept pre-compiled `{ globalChunk, chunks, chunkEntries, locales }` from `compileActiveWorld` (in addition to `recipe`, `scenes`, `distDir`, `avatarPack`, `identityPool`).
    *   Remove duplicate `globalChunk` stat/axis/`maxPhase` assembly and regex-based `buildChunkTrigger` logic from `exportStaticWorld`, consuming the compiled active world directly.
    *   **Rationale**: Eliminates Stage 4 vs. Stage 6 divergence so archived phases, `phaseOrder`, masked effects, and suspended predicates export identically to what Stage 4 validated.

#### 9. `packages/forge/src/pipeline.ts` (Modify)
*   **Type / Scope**: Pipeline orchestrator.
*   **Proposed Changes**:
    *   Replace inline `buildInMemoryBundle`, legacy hash checks, and obsolete `collectStage1Preservation` / `mergePreservedStage1Bible` helpers (~160 lines) with `compileActiveWorld`, `planImpact`, and `CheckpointStore`.
    *   Implement deterministic `syncStage1Metadata` (reusing `backfillGlobalUiKeys`, 0 LLM calls) and `expandStage1Phases` (with duplicate-ID rejection and additive ending/`globalEn` merge) in Stage 1 execution.
    *   In `expandOneStorylet`, normalize `phase: item.phase` on the saved `Stage2Artifact` wrapper.
    *   Update Stage 4 bridge synthesis (`syntheticOutline`) to derive canonical `phase` from the target chunk/consumer storylets, store bridges under canonical `gapKey`s (`bridge:flag:<id>`, `bridge:item:<id>`, `bridge:ending:<id>`, `bridge:chunk:<id>`), and mark resolved bridges `active: false`.
    *   In Stage 5, filter missing/changed active English keys in `pipeline.ts`, pass the delta `LocaleChunk` to the existing pure `translateLocaleChunk()` in `translator.ts` (leaving `translator.ts` untouched), and merge returned translations into `CheckpointStore.upsertStage5Keys()`.
    *   Refactor `inspectForgeProgress` into a thin adapter over `planImpact` so progress counts and override warnings share one implementation.
    *   Gate Stage 6 export on `plan.hardErrors.length === 0`.
    *   **Rationale**: Moves compilation and impact-planning logic out of `pipeline.ts` while keeping `translator.ts` pure.

#### 10. `packages/forge/src/cli.ts` & `packages/forge/src/index.ts` (Modify)
*   **Type / Scope**: CLI entrypoint and package public exports.
*   **Proposed Changes**:
    *   Export `planImpact`, `compileActiveWorld`, `syncStage1Metadata`, `ImpactPlan`, `ImpactDiagnostic`, `CheckpointIndex`, and `CheckpointSnapshot` from `packages/forge/src/index.ts`.
    *   In `packages/forge/src/cli.ts`, add `--plan` / `--dry-run` and `--json` to print `ImpactPlan` and exit `0` (or `1` if `hardErrors` are present and `--strict` is set). Keep standard runs non-interactive (printing the impact summary and soft warnings before running, and exiting `1` before Stage 6 if `hardErrors` remain). Update `--get-stage stage5 --item <locale>` to use the `locale` key.
    *   **Rationale**: Exposes deterministic impact previews without breaking non-interactive batch or CI workflows.

*   **Phase 3 Checkpoint:** Update `packages/forge/tests/mock-llm.ts` (Modify) and `packages/forge/tests/forge.test.ts` (Modify) to include `phase` on mock `OutlineItem`s and add end-to-end tests for CUJs 1–5 (including `phaseOrder` insertion/reordering, `suspend_branch` lossless restore, and bridge auto-archiving). Verify `bun run typecheck && bun test packages/forge`.

---

### Phase 4: Studio Server & UI Integration

#### 11. `apps/studio/server/routes.ts` (Modify)
*   **Type / Scope**: Studio HTTP API (mounted under `/api/projects/:slug/...`).
*   **Proposed Changes**:
    *   Add `GET /api/projects/:slug/plan` returning `ImpactPlan` (`200 OK`, `404` if recipe missing).
    *   Update `GET /api/projects/:slug/runs/status` to return `ImpactPlan` diagnostics (`hardErrors`, `softWarnings`) and per-key Stage 5 counts derived from `planImpact`.
    *   Update `POST /api/projects/:slug/runs` to return `409 Conflict` if a run is already active or lockfile is held, and surface `hardErrors` before Stage 6 export.
    *   Update `GET/PUT /api/projects/:slug/stages/stage5?item=<locale>` to use the `locale` item key.
    *   **Rationale**: Keeps Studio backed by the same `packages/forge` planner and compiler as the CLI on the existing `/api/projects/:slug/` namespace.

#### 12. `apps/studio/ui/src/lib/api.ts`, `apps/studio/ui/src/lib/stores/workspace.svelte.ts`, `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte`, and `apps/studio/ui/src/routes/projects/[slug]/run/+page.svelte` (Modify)
*   **Type / Scope**: Studio frontend UI.
*   **Proposed Changes**:
    *   Add TypeScript client bindings for `GET /api/projects/:slug/plan` in `api.ts` and reactive `impactPlan` state in `workspace.svelte.ts`.
    *   In `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte`, add controls for `archived` on stats/axes, `archivePolicy` (`suspend_branch` / `block`), `archivedPhases`, and `phaseOrder` (reorder and insert new phase position).
    *   In `apps/studio/ui/src/routes/projects/[slug]/run/+page.svelte`, display `ImpactPlan` (`hardErrors`, `softWarnings`, `totalEstimatedLlmCalls`, affected items) in a confirmation panel before triggering `POST /api/projects/:slug/runs`, and update Stage 5 artifact editing to key by `locale`.
    *   **Rationale**: Surfaces parameter-level impact, warnings, archive toggles, and phase ordering directly in the actual recipe and run views.

*   **Phase 4 Checkpoint:** Update `apps/studio/tests/server.test.ts` (Modify) to test `GET /api/projects/:slug/plan`, updated `/runs/status`, and `stage5?item=<locale>`. Verify `bun run typecheck && bun test apps/studio && bun run build:studio`.

### Verification Plan

*   **Compilation & Typechecking**: `bun run typecheck` (passes across `schema`, `engine`, `harness`, `forge`, `web`, and `studio`).
*   **Static Analysis & Linting**: `bun run lint` (`biome check .`, zero errors).
*   **Unit & Integration Tests**: `bun test` (all existing and new tests in `packages/schema`, `packages/engine`, `packages/harness`, `packages/forge`, and `apps/studio` pass).
*   **Studio UI Build**: `bun run build:studio` (clean SvelteKit production build).
*   **CLI Dry-Run Smoke Verification**: Run `bun run forge --world <recipe.json> --plan --json` after each CUJ edit (increment `maxPhase` + `phaseOrder` in-between insertion, add stat, archive stat/middle phase with `suspend_branch`, edit `svgPalette`/`enExemplars`) and assert `totalEstimatedLlmCalls`, `hardErrors`, and `softWarnings` match the Parameter Dependency Matrix.

--------------------------------------------------------------------------------

*Drafted with EGM*
