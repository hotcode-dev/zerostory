# Incremental Stage Dependency & Granular Artifact Redesign (`packages/forge`)

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-20

--------------------------------------------------------------------------------

## Overview

ZeroStory generates interactive narrative worlds through a six-stage forge pipeline (`recipe -> stage1 -> stage2 -> stage3 -> stage4 -> stage5 -> stage6/export`) shared by the CLI (`packages/forge`) and Studio (`apps/studio`). This design replaces stage-wide cache hashes with a parameter-level dependency model, granular addressable artifacts, a dry-run impact planner, and non-destructive archive flags in `recipe.json`.

Creators can revisit the recipe or any earlier stage, inspect the exact downstream impact and warnings before executing LLM calls, update only the affected artifacts, and archive or restore stats, axes, and phases without regenerating existing work. The engine stays strictly forward-only so both human creators and future external AI agent harnesses (via CLI or MCP tools) can drive incremental edits safely.

## The Problem

Today, small iterative edits to a world recipe or an upstream stage cause wide, unintended cache invalidation across the pipeline:

1.  **Stage 2 over-invalidation:** `computeStage2Hash` hashes the entire `structuralBible` (`stats`, `axes`, `flags`, `items`, `phases`, `bgTagIds`) and `enExemplars` into every storylet. Adding one stat, one phase, or one exemplar invalidates 100% of Stage 2.
2.  **Monolithic Stage 1 regeneration:** Stage 1 runs a single LLM call for the entire `WorldBible` and `globalEn`. Even trivial structural edits (adding a stat) re-run Stage 1, risking silent drift in endings and archetypes.
3.  **Stage 3 palette coupling:** `computeStage3Hash` hashes `svgPalette` into every `SceneSpec`, forcing full Stage 3 LLM regeneration on palette edits even though procedural SVG rendering applies the palette deterministically at export time.
4.  **Stage 5 whole-chunk invalidation:** `computeStage5Hash` hashes entire English locale chunks and `thExemplars`. Editing one English string or adding one stat label re-translates an entire chunk; adding a Thai exemplar invalidates all Thai chunks.
5.  **No non-destructive disable/reuse:** Removing a stat or phase deletes or invalidates its generated artifacts instead of archiving them for later reuse.
6.  **Hidden override breakage and unclear impact:** Hand-edited overrides are always reported as `"done"`, hiding upstream breakage (such as a storylet referencing a removed stat), and neither CLI nor Studio previews the exact downstream impact before mutating artifacts.

## Goals

*   **Parameter-level dependency precision:** Editing a recipe parameter invalidates or updates only the specific downstream artifacts that actually depend on that parameter.
*   **Zero unnecessary LLM calls for metadata, palette, and style defaults:**
    *   Adding or archiving a stat or axis updates Stage 1 deterministically (0 Stage 1 LLM calls) and translates only the new label keys in Stage 5.
    *   Changing `svgPalette`, `avatar`, `identity`, `sceneArt`, `title`, `winRateBand`, or `maxEndingShare` triggers 0 Stage 1/2/3 LLM calls.
    *   Editing forward-only defaults (`enExemplars`, `thExemplars`, `themePrompt`, `modelId`, `PROMPT_VERSION`) never auto-invalidates existing artifacts; they apply only to newly generated or explicitly regenerated items.
*   **Incremental phase expansion and arbitrary phase archiving:** Incrementing `maxPhase` generates only the added phase(s) in Stage 1 and Stage 2 and only their new scenes/strings in Stage 3 and Stage 5. Archiving any phase (including middle phases) excludes it at compile time without LLM calls and preserves its checkpoints for later re-enabling.
*   **Opt-in, effects-only Stage 2 stat patching:** Adding a stat never invalidates existing Stage 2 storylets; creators can optionally run an effects-only patch pass on selected storylets with zero prose or Stage 5 churn.
*   **Key-level Stage 5 localization caching:** Stage 5 caches translations by individual English key hash so only added or edited strings are sent to the translator.
*   **Shared dry-run Impact Plan and two-tier diagnostics:** `packages/forge` computes a deterministic `ImpactPlan` (hard blockers vs. soft warnings, exact item counts, and estimated LLM calls) shared by CLI and Studio, surfacing warnings even on hand-edited overrides before any mutation runs.
*   **Forward-only guardrails for future CLI/MCP agents:** Stage 2 edits propagate forward only (to Stage 3 for new `bgTag`s and Stage 5 for changed English keys) and never silently mutate Stage 1 or `recipe.json`.

## Non-Goals

*   **Backward compatibility or legacy cache migration:** Existing `.zerostory-cache/<slug>/` workspaces and prior `WorldRecipe`/`WorldBible` files do not need migration; worlds will be recreated cleanly.
*   **Automatic backward propagation:** Editing Stage 2, Stage 3, or Stage 5 will never automatically rewrite Stage 1 or `recipe.json`.
*   **Generic reactive DAG framework:** The pipeline has a fixed six-stage topology and a small, known set of recipe parameters; a declarative dependency table and pure planner are used instead of a general-purpose graph runtime.
*   **Automatic prose rewriting:** Adding a stat, changing exemplars, or editing `themePrompt` will never silently rewrite existing storylet text.
*   **Incremental Stage 4 Monte Carlo simulation:** Stage 4 runs fast and will continue to validate and simulate the full active world bundle.

## Open Questions

*   None.

## Critical User Journeys (CUJs)

### CUJ 1: Incrementing `maxPhase` on a Completed World

*   **Given**: A world with `maxPhase: 3` where Stages 1 through 6 are complete and cached.
*   **When**: The creator increments `maxPhase` to `4` in `recipe.json` (or Studio) and inspects the impact plan.
*   **Then**:
    *   The Impact Plan reports: 1 delta Stage 1 expansion for Phase 4 (existing Phases 1–3, endings, and archetypes preserved), new Stage 2 storylets only for Phase 4, new Stage 3 scenes only for newly introduced `bgTag`s, and Stage 5 translations only for new Phase 4 English keys.
    *   After creator confirmation, existing Phase 1–3 storylets, scenes, and translations remain untouched, and Stage 4 validates the 4-phase world.

### CUJ 2: Adding a New Stat Without Wiping Storylets

*   **Given**: A completed world with stats `["health", "supply"]`.
*   **When**: The creator adds a new stat `morale` to `recipe.json`.
*   **Then**:
    *   Stage 1 updates deterministically (0 LLM calls) to add `morale` to `WorldBible.stats` and `stat.morale` to `globalEn`.
    *   Stage 2 storylets remain `done` (0 invalidations) with a soft notice that `morale` has 0 storylet effects and an opt-in "Patch stat effects" action.
    *   Stage 3 has 0 changes; Stage 5 translates only the 1 new key `stat.morale`.
    *   If the creator opts into effects-only patching on selected Stage 2 storylets, only `actions[].effects` are updated, leaving `enStrings` and Stage 5 translations untouched.

### CUJ 3: Archiving and Re-Enabling a Stat or Middle Phase

*   **Given**: A completed 4-phase world where Phase 2 storylets and `morale` effects are cached.
*   **When**: The creator sets `archived: true` on `morale` and adds `2` to `archivedPhases` in `recipe.json`.
*   **Then**:
    *   0 LLM calls are queued.
    *   The Active-World Compiler excludes Phase 2 storylets, binds remaining chunk triggers to canonical phase numbers, and masks `morale` action effects while preserving raw Stage 2 checkpoints on disk.
    *   Stage 4 flags any active condition or ending trigger that references `morale`, any action that becomes effectless after masking, and any active Phase 3–4 storylet requiring a flag only produced in Phase 2.
    *   When the creator later removes `archived: true` and unarchives Phase 2, all original storylets, effects, scenes, and translations return immediately with 0 LLM calls.

### CUJ 4: Editing Palette, Exemplars, `themePrompt`, or `modelId`

*   **Given**: A completed world with cached Stage 1–5 artifacts.
*   **When**: The creator edits `svgPalette`, adds a new entry to `enExemplars` / `thExemplars`, edits `themePrompt`, or switches `modelId`.
*   **Then**:
    *   Existing Stage 1, Stage 2, Stage 3, and Stage 5 artifacts remain `done` (0 auto-invalidations, 0 LLM calls).
    *   `svgPalette` changes apply immediately during Stage 6 SVG rendering.
    *   `enExemplars`, `thExemplars`, `themePrompt`, and `modelId` apply automatically to any newly generated or explicitly regenerated items, while existing items retain their recorded generation metadata.

### CUJ 5: Hand-Editing a Stage 2 Storylet

*   **Given**: A completed world where the creator edits a Stage 2 storylet's prose and changes its `bgTag` to a declared tag (or an undeclared tag).
*   **When**: The creator saves the Stage 2 override and checks the Impact Plan.
*   **Then**:
    *   Stage 1 and `recipe.json` are untouched.
    *   Only the modified English keys of that storylet are queued in Stage 5; all other keys and storylets remain `done`.
    *   If the `bgTag` is declared in Stage 1 and has no Stage 3 spec yet, only that 1 Stage 3 scene is queued. If the `bgTag` is undeclared in Stage 1, Stage 4 / Impact Plan reports a hard validation error instructing the creator (or external AI agent) to declare it in Stage 1 first.

## Technical Plan (Architecture)

### High-Level Data Flow

The forge pipeline keeps its fixed six-stage topology, but splits planning, storage, execution, and active-world compilation into four focused modules inside `packages/forge` shared by the CLI, Studio, and future external AI agent CLI/MCP wrappers:

```mermaid
flowchart TD
    R["recipe.json (with archived flags)"] --> DR["Dependency Rules & Fingerprinter"]
    AS["Artifact Store (clean-slate index.json)"] --> IP["Impact Planner (planImpact)"]
    DR --> IP
    IP -->|"ImpactPlan (adds, updates, warnings, hardErrors)"| UI["CLI / Studio / Future MCP"]
    UI -->|"Confirmed actions"| EX["Stage Executors (S1 delta / S2 / S3 / S5 per-key)"]
    EX --> AS
    AS --> AWC["Active-World Compiler"]
    R --> AWC
    AWC -->|"Active WorldBundleData + Diagnostics"| S4["Stage 4 (Static + Monte Carlo + Semantic Bridges)"]
    AWC --> S6["Stage 6 (Exporter + Deterministic Palette Render)"]
```

### 1. Schema Extensions (`packages/schema/src/world.ts`)

*   **Archive flags in `recipe.json`:**
    *   `RecipeStatSchema`: add `archived: z.boolean().optional()` (applies to both `stats` and `axes`).
    *   `WorldRecipeSchema`: add `archivedPhases: z.array(z.number().int().min(1)).optional()`.
*   **Explicit phase binding:**
    *   `OutlineItemSchema`: add `phase: z.number().int().min(1)`.
    *   `StoryletSchema`: add `phase: z.number().int().min(1)`.
    *   This decouples phase membership from freeform `chunkId` strings (`"harbor"`, `"chapter-2"`), making both `maxPhase` expansion and arbitrary phase archiving deterministic across all `chunkStrategy` values.

### 2. Parameter Dependency Matrix (`dependency-rules.ts`)

Every recipe field and upstream stage edit maps to a fixed rule class:

| Input Change | Stage 1 | Stage 2 | Stage 3 | Stage 4 | Stage 5 | Stage 6 |
|---|---|---|---|---|---|---|
| `title` | Deterministic `globalEn["ui.world_title"]` (0 LLM) | None | None | Full | Only `ui.world_title` key | Recompile |
| `locales` (add locale) | None | None | None | Full | Translate active keys for new locale only | Recompile |
| `maxPhase` (increment) | Delta LLM expansion for `[prevMax+1..newMax]` only | Generate storylets for new phase(s) only | New `bgTag`s only | Full | New English keys only | Recompile |
| `archivedPhases` (add/remove) | None (0 LLM) | None (0 LLM) | None | Full (warns on cross-phase flag deps) | None | Recompile |
| `stats[]` / `axes[]` (add) | Deterministic append to `bible.stats`/`axes` + `globalEn` (0 LLM) | None + soft notice (opt-in effects-only patch) | None | Full | Only new `stat.<id>` / `axis.<id>` key | Recompile |
| `stats[]` / `axes[]` (`labelEn` edit) | Deterministic update to `globalEn` (0 LLM) | None | None | Full | Only edited label key | Recompile |
| `stats[]` / `axes[]` (`archived: true/false`) | None (0 LLM) | None (0 LLM) | None | Full (masks effects; flags conditions/endings) | None | Recompile |
| `stats[]` / `axes[]` (`initial`/`min`/`max`) | None (0 LLM) | None | None | Full (re-check win rate / bounds) | None | Recompile |
| `svgPalette` | None | None | None (0 LLM) | None | None | Re-render SVGs |
| `avatar`, `sceneArt`, `identity` (pool entries) | None | None | None (or local pack swap) | Full | None | Recompile |
| `identity.enabled` toggle (`enableProseTokens`) | None | Soft warning (new items use setting) | None | Full | Soft warning | Recompile |
| `ticksPerPhase`, `winRateBand`, `maxEndingShare` | None | None | None | Full | None | Recompile |
| `chunkStrategy` | Deterministic `ui.phase_label` update | Soft warning on existing storylets | None | Full | Only `ui.phase_label` key | Recompile |
| `enExemplars`, `thExemplars`, `themePrompt`, `modelId`, `PROMPT_VERSION` | Forward-only default (0 invalidations) | Forward-only default | Forward-only default | None | Forward-only default | None |
| Edit Stage 1 (`outlineItem` or `bgTagBrief`) | Override saved | Only edited `outlineItem.id` marked `changed` | Only edited `bgTag.id` marked `changed` | Full | Only changed `globalEn` keys | Recompile |
| Edit Stage 2 (`storylet` or `enStrings`) | None (strictly forward-only) | Override saved | Only if new declared `bgTag` lacks spec | Full (hard error if undeclared `bgTag`/`flag`/`stat`) | Only changed English keys | Recompile |

### 3. Granular Artifact Store & Provenance (`checkpoint-store.ts` Clean-Slate Redesign)

Because no backward compatibility is required, `CheckpointStore` drops legacy file discovery (`discoverLegacyIndex`) and replaces whole-stage hashes with a clean index schema:

*   **Effective Fingerprint vs. Generation Metadata:**
    *   Every stored item records:
        *   `effectiveHash`: hash of **only** the structural inputs that actually invalidate the item.
        *   `meta`: `{ modelId, promptVersion, exemplarsHash?, themePromptHash?, createdAt }` — informational provenance only, never used to invalidate existing items.
        *   `isOverride: boolean` — blocks automatic overwrite during pipeline runs, while still participating in Impact Planner error/warning checks.
*   **Per-stage effective hashes:**
    *   **Stage 1 (`stage1`):** Single addressable `WorldBible` + `globalEn` record with deterministic metadata sync (title, stat/axis IDs and labels, phase label). No longer hashes `themePrompt`, `ticksPerPhase`, `chunkStrategy`, `modelId`, or `PROMPT_VERSION`.
    *   **Stage 2 (`stage2[storyletId]`):** `effectiveHash = sha256({ outlineItem })`. Removes the full `structuralBible` and `enExemplars` from the hash so unrelated bible edits and exemplar edits never invalidate existing storylets. (`buildStage2Prefix` still includes the active `WorldBible` and `enExemplars` during actual LLM generation for prompt quality and KV-cache reuse.)
    *   **Stage 4 Bridges (`bridges[gapKey]`):** Stored in a dedicated namespace keyed by semantic gap ID (e.g., `bridge:flag:<flagId>`, `bridge:item:<itemId>`). If a creator resolves the gap manually in Stage 2, the bridge is automatically marked inactive/archived without deleting its file.
    *   **Stage 3 (`stage3[bgTag]`):** `effectiveHash = sha256({ bgTagBrief })`. Removes `svgPalette` from the hash. In `procedural-vector.ts`, `resolveSkyPalette` clamps or falls back `SceneSpec.accentHex` to the active `recipe.svgPalette` when `accentHex` is not in the current palette, making palette changes zero-LLM-cost.
    *   **Stage 5 (`stage5[locale][key]`):** Replaces per-chunk files with a per-locale key dictionary (`Record<string, { enHash: string; text: string; isOverride?: boolean; meta: GenerationMeta }>`). Adding a stat label or editing one storylet sentence sends only the added/changed keys to `translateLocaleChunk`.

### 4. Deterministic Stage 1 Updates & Delta Phase Expansion

*   **Deterministic sync (`syncStage1Metadata`):** Before running Stage 1 LLM calls, `packages/forge` reconciles `WorldBible` and `globalEn` deterministically for `recipe.title`, `recipe.chunkStrategy` (`ui.phase_label`), and added/updated `stats[]`/`axes[]` (appending new IDs to `bible.stats`/`bible.axes` and syncing `stat.<id>` / `axis.<id>` in `globalEn`). If only these changed, Stage 1 completes with 0 LLM calls.
*   **Delta phase expansion (`expandStage1Phases`):** When `recipe.maxPhase > max(bible.phases)`, Stage 1 runs a targeted prompt (`buildStage1PhaseExpansionMessages`) passing the existing `WorldBible` as read-only context and requesting **only** new `outline` items for phases `[prevMax + 1 .. newMax]`, optional new `bgTags`, `flags`, `items`, and optional ending adjustments. Existing outline items, phases, and archetypes are merged verbatim in code rather than re-emitted by the LLM.

### 5. Opt-In Effects-Only Stage 2 Stat Patching

When a new stat or axis is added to `recipe.json`, existing Stage 2 storylets remain `done`, and `planImpact` emits a soft notice (`"New stat '<id>' has 0 storylet effects"`).
*   A new explicit operation `patchStage2StatEffects(slug, statId, storyletIds[])` sends each selected storylet and the new stat definition to the LLM with a narrow schema (`z.array(z.object({ actionId: z.string(), effects: z.array(EffectSchema) }))`).
*   Only `storylet.actions[].effects` are updated; `enStrings`, `titleKey`, `bodyKey`, and `outcomeTextKey` are untouched, guaranteeing zero prose drift and zero Stage 5 churn.

### 6. Active-World Compiler (`active-world-compiler.ts`, Shared by Stage 4 & Stage 6)

`compileActiveWorld(recipe, storeSnapshot)` produces the in-memory `WorldBundleData` plus compiler diagnostics without mutating raw checkpoints on disk:

1.  **Stat/Axis Effect Masking:** Compute `archivedStatIds` and `archivedAxisIds` from `recipe.stats` / `recipe.axes`. For every active storylet action, filter out `stat_delta` / `axis_delta` effects targeting archived IDs. If an action had non-empty effects before masking and becomes empty after masking, emit a `softWarning` (`ARCHIVED_STAT_NOOP_ACTION`).
2.  **Predicate & Trigger Diagnostics:** Scan all active storylet `condition`s, action `condition`s, ending `trigger`s, and archetype `condition`s. Any reference to an archived stat or axis emits a `hardError` (`ARCHIVED_STAT_IN_PREDICATE`) naming the exact storylet/ending ID — predicates are never silently stripped.
3.  **Arbitrary Phase Archiving & Canonical-to-Runtime Phase Remapping:**
    *   Compute `activePhases = sorted(bible.phases.filter(p => !archivedPhases.includes(p)))`.
    *   Exclude all storylets whose `storylet.phase` is in `archivedPhases`.
    *   Check cross-phase flag/item dependencies: if an active storylet or ending requires a flag/item whose only producer is in an archived phase, emit a `hardError` (`ARCHIVED_PHASE_BROKEN_DEPENDENCY`).
    *   Because `@zerostory/engine` increments `state.phase` contiguously (`1..globalChunk.maxPhase`), map each canonical phase in `activePhases` to its contiguous runtime index (`1..activePhases.length`, e.g. `[1, 3, 4] -> { 1: 1, 3: 2, 4: 3 }`). Rewrite compiled `globalChunk.maxPhase = activePhases.length`, chunk `loadTrigger`s, and `cmp_phase` predicates using this map at compile time while keeping raw checkpoints stored under canonical phase numbers.
4.  **Undeclared Symbol Guardrail (Forward-Only):** If a hand-edited Stage 2 storylet (or external AI agent edit) references a `bgTag`, `flag`, `item`, `stat`, or `axis` not declared in Stage 1 `WorldBible`, emit a `hardError` naming the undeclared symbol and the required Stage 1 mutation.

### 7. Pure Impact Planner (`impact-planner.ts`) & CLI / Studio / MCP Contract

`planImpact(recipe, storeSnapshot, options)` is a pure, I/O-free function returning:

```ts
export interface ImpactPlan {
  hardErrors: ImpactDiagnostic[];      // Block clean export (archived predicate refs, undeclared symbols, broken cross-phase flags)
  softWarnings: ImpactDiagnostic[];    // Non-blocking (new stat has 0 effects, chunkStrategy changed, masked noop action, override staleness)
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

*   **CLI (`packages/forge/src/cli.ts`):**
    *   Add `--plan` / `--dry-run` to print `ImpactPlan` as human summary or `--json` for scripts/agents.
    *   Add `--yes` to confirm mutating or patching runs non-interactively; without `--yes`, interactive CLI prints the impact warnings and prompts before executing LLM calls.
    *   Add addressable mutation flags (`--patch-stat <statId> [--items id1,id2]`, `--add-bg-tag <json>`, `--add-outline <json>`) so external AI agent harnesses (Claude, Codex, Hermes, Pi) can drive forward-only updates cleanly without editing raw cache files.
*   **Studio (`apps/studio/server/routes.ts` & UI):**
    *   Add `GET /api/worlds/:slug/plan` returning `ImpactPlan` and `POST /api/worlds/:slug/patch-stat` for opt-in effects-only stat patching.
    *   Studio displays `ImpactPlan` counts, `hardErrors`, and `softWarnings` in a confirmation panel before starting `POST /api/worlds/:slug/run`, and fixes `inspectForgeProgress` so Stage 5 progress reflects per-key completion independently of Stage 2 completion.

## Alternatives Considered

### Alternative A: Generic Reactive DAG Execution Engine

*   **Pros**: Could model arbitrary dependency graphs and dynamically recompute any node when upstream inputs change.
*   **Cons**: Adds significant runtime complexity, debugging overhead, and indirection for a pipeline that has a fixed six-stage topology and roughly 15 recipe parameters.
*   **Reason for Rejection**: Rejected during Goldfish zoom-out review: a declarative parameter dependency table paired with a pure `planImpact` function is simpler to test, inspect, and maintain for this fixed topology.

### Alternative B: Full Stage 1 LLM Regeneration with Stronger Preservation Prompts

*   **Pros**: Avoids writing deterministic Stage 1 metadata sync and delta phase-expansion prompts; keeps Stage 1 as a single prompt path.
*   **Cons**: Re-running the full Stage 1 LLM call for a stat addition or `maxPhase` increment still risks silent drift in endings and archetypes (which the LLM re-emits) and wastes LLM time and tokens on deterministic edits.
*   **Reason for Rejection**: Rejected during brainstorming: stat/axis additions and label edits can be applied deterministically in code with 0 LLM calls, and `maxPhase` expansion can lock Phases `1..prevMax` verbatim via a delta prompt.

### Alternative C: Storing Archive State in `.zerostory-cache/<slug>/index.json`

*   **Pros**: Keeps `recipe.json` strictly focused on active world definitions without `archived` or `archivedPhases` fields.
*   **Cons**: Archive state would live inside local cache files that are ignored by Git, causing CLI and Studio runs on different machines or clean checkouts to lose which stats or phases were intentionally archived.
*   **Reason for Rejection**: Rejected by author: storing `archived` and `archivedPhases` in `recipe.json` keeps world configuration declarative, Git-friendly, and identical across CLI and Studio.

### Alternative D: Restricting Phase Archiving to Tail Phases Only

*   **Pros**: Avoids canonical-to-runtime phase remapping in `compileActiveWorld` because active phases would always remain contiguous (`1..k`).
*   **Cons**: Prevents creators from temporarily disabling a middle phase (such as Phase 2 of 4) to test pacing or isolate storylets.
*   **Reason for Rejection**: Rejected by author: creators need to archive any phase arbitrarily, which is cleanly handled by adding `phase: number` to `OutlineItem`/`Storylet` and remapping active phases at compile time.

### Alternative E: Silently Stripping Archived Stat Predicates and Triggers

*   **Pros**: Allows Stage 4 and Export to succeed immediately after archiving a stat without requiring the creator to review dependent conditions or endings.
*   **Cons**: Dropping a condition or ending trigger silently alters game logic (for example, an ending conditioned on `sanity < 20` could fire unconditionally or become unreachable without the creator noticing).
*   **Reason for Rejection**: Rejected by author: only action effects (`stat_delta` / `axis_delta`) are safe to mask at compile time; conditions and ending triggers referencing an archived stat must surface as Stage 4 hard errors.

### Alternative F: Automatic Backward Propagation from Stage 2 into Stage 1 or `recipe.json`

*   **Pros**: Hand-editing a Stage 2 storylet to introduce a new `bgTag`, `flag`, or `item` would automatically register it upstream in Stage 1 without an extra step.
*   **Cons**: Creates circular dependencies, blurs the single source of truth, and turns typos or external AI agent hallucinations (when driving via CLI/MCP) into silently corrupted Stage 1 declarations.
*   **Reason for Rejection**: Rejected by author: strict forward-only validation paired with explicit addressable Stage 1/2 mutation commands acts as a guardrail for both human creators and future external AI agent harnesses.

### Alternative G: Maintaining Backward Compatibility for Existing `.zerostory-cache/` Workspaces

*   **Pros**: Existing local caches from prior runs would migrate automatically without regenerating worlds.
*   **Cons**: Forces carrying `discoverLegacyIndex()` and dual v1/v2 checkpoint schemas across `checkpoint-store.ts` and `stage-artifacts.ts`.
*   **Reason for Rejection**: Rejected by author: only the author currently uses the tool and existing worlds can be recreated cleanly, so a clean-slate index schema removes unnecessary migration code.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Performance & LLM Token Cost**: Deterministic Stage 1 metadata sync, Stage 3 `svgPalette` decoupling, and per-key Stage 5 translation caching eliminate redundant LLM calls on iterative edits. `buildStage2Prefix` continues to place the active `WorldBible` and `enExemplars` in a byte-identical system prefix during actual Stage 2 generation so local vLLM/SGLang KV-cache reuse is preserved.
*   **Data Integrity & Atomic Writes**: All updates to the clean-slate `index.json` and artifact files continue to use atomic temp-file + `renameSync` writes inside `CheckpointStore`. Raw Stage 2 checkpoints are never mutated by compile-time archive masking.

--------------------------------------------------------------------------------

### Future Improvements

*   **External AI Agent MCP Server**: Wrap the pure `packages/forge` mutation APIs (`planImpact`, `syncStage1Metadata`, `addBgTag`, `addOutlineItem`, `patchStage2StatEffects`, `runForgePipeline`) in an MCP server so external agent harnesses (Claude, Codex, Hermes, Pi) can orchestrate worlds directly without relying on an embedded OpenAI client.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `packages/schema/src/world.ts` (Modify)
*   **Type / Scope**: Core Zod schema definitions.
*   **Proposed Changes**:
    *   Add `archived: z.boolean().optional()` to `RecipeStatSchema` (covers both `stats` and `axes`).
    *   Add `archivedPhases: z.array(z.number().int().min(1)).optional()` to `WorldRecipeSchema`.
    *   Add `phase: z.number().int().min(1)` to `OutlineItemSchema` and `StoryletSchema`.
    *   **Rationale**: Persists archive state declaratively in `recipe.json` and binds outline items and storylets to canonical phase numbers independent of `chunkId`.

#### 2. `packages/forge/src/dependency-rules.ts` (Create)
*   **Type / Scope**: Pure TypeScript module (zero FS or LLM I/O).
*   **Proposed Changes**:
    *   Define the declarative parameter dependency table mapping every `WorldRecipe` field and Stage 1/2 edit to its downstream rule (`none`, `deterministic_sync`, `delta_expand`, `soft_warning`, `forward_only_default`, `hard_invalidate`).
    *   Export effective fingerprinters separated from generation metadata:
        *   `computeStage1EffectiveHash(recipe)` (excludes `title`, `locales`, `enExemplars`, `thExemplars`, `themePrompt`, `svgPalette`, `winRateBand`, `maxEndingShare`, `sceneArt`, `avatar`, `identity`, `ticksPerPhase`, `chunkStrategy`, `archivedPhases`, `modelId`, `promptVersion`, stat/axis `labelEn`, and `archived`).
        *   `computeStage2EffectiveHash(outlineItem)` (hashes only `outlineItem`, excluding full `WorldBible` and `enExemplars`).
        *   `computeStage3EffectiveHash(bgTagBrief)` (hashes only `bgTagBrief`, excluding `svgPalette`).
        *   `computeStage5KeyHash(enText)` (hashes individual English string values, excluding `thExemplars`).
    *   Export `GenerationMeta` type (`modelId`, `promptVersion`, `exemplarsHash?`, `themePromptHash?`, `createdAt`).
    *   **Rationale**: Centralizes dependency rules in one testable module so `CheckpointStore`, `ImpactPlanner`, and `pipeline.ts` never drift.

#### 3. `packages/forge/src/checkpoint-store.ts` (Modify)
*   **Type / Scope**: Clean-slate artifact storage and index management.
*   **Proposed Changes**:
    *   Remove legacy discovery (`discoverLegacyIndex`) and old monolithic hash helpers (`computeStage1Hash`, `computeStage2Hash`, `computeStage3Hash`, `computeStage5Hash`).
    *   Redesign `CheckpointIndex` (clean-slate schema) to store per-item records containing `{ hash: string; isOverride?: boolean; error?: string; meta: GenerationMeta }` for `stage1`, `stage2[storyletId]`, `stage3[bgTag]`, `bridges[gapKey]`, and per-locale key maps for `stage5[locale][key] = { enHash, text, isOverride?, error?, meta }`.
    *   Add typed read/write/override/snapshot helpers (`readSnapshot()`, `readBridge()`, `writeBridge()`, `readStage5LocaleMap()`, `upsertStage5Keys()`) preserving atomic temp-file + `renameSync` writes.
    *   **Rationale**: Enables granular per-key Stage 5 caching, semantic Stage 4 bridge storage, and provenance tracking without carrying legacy migration code.

#### 4. `packages/forge/src/active-world-compiler.ts` (Create)
*   **Type / Scope**: Pure TypeScript compiler shared by Stage 4 and Stage 6.
*   **Proposed Changes**:
    *   Export `compileActiveWorld(recipe, snapshot) -> { bundle: WorldBundleData; hardErrors: ImpactDiagnostic[]; softWarnings: ImpactDiagnostic[] }`.
    *   Filter out storylets whose `phase` is in `recipe.archivedPhases` and exclude inactive bridges.
    *   Compute contiguous runtime phase mapping (`activePhases = sorted active phases -> 1..activePhases.length`), setting compiled `globalChunk.maxPhase = activePhases.length` and rewriting chunk `loadTrigger`s and `cmp_phase` predicates at compile time without mutating raw checkpoints.
    *   Mask `stat_delta` / `axis_delta` effects targeting archived stats/axes; emit `softWarning` (`ARCHIVED_STAT_NOOP_ACTION`) when an action's effects become empty after masking.
    *   Inspect all active predicates (storylet `condition`, action `condition`, ending `trigger`, archetype `condition`) for archived stat/axis references and emit `hardError` (`ARCHIVED_STAT_IN_PREDICATE`).
    *   Check cross-phase flag/item dependencies against archived phases (`ARCHIVED_PHASE_BROKEN_DEPENDENCY`) and undeclared `bgTag`/`flag`/`item`/`stat`/`axis` symbols (`UNDECLARED_SYMBOL_IN_STAGE2`).
    *   **Rationale**: Ensures Stage 4 validation and Stage 6 export always operate on the exact same active world view while keeping raw checkpoints untouched for later reuse.

#### 5. `packages/forge/src/impact-planner.ts` (Create)
*   **Type / Scope**: Pure dry-run planner (zero FS or LLM I/O).
*   **Proposed Changes**:
    *   Export `ImpactDiagnostic`, `ImpactPlan`, and `planImpact(recipe, snapshot, options?) -> ImpactPlan`.
    *   Compare current `recipe` against stored Stage 1–5 effective hashes and run `compileActiveWorld` checks to produce:
        *   `hardErrors` (blocking export: archived predicate refs, undeclared Stage 2 symbols, broken cross-phase flag deps).
        *   `softWarnings` (non-blocking: newly added stat with 0 storylet effects, `chunkStrategy` changed since storylet creation, masked no-op actions, upstream changes affecting hand-edited overrides).
        *   Per-stage exact action lists (`sync_metadata` vs. `expand_phases` vs. `generate_full` for Stage 1; `toGenerate`/`toRegenerate`/`preserved`/`archived` for Stage 2; per-`bgTag` for Stage 3; per-locale `keysToTranslate` for Stage 5; `totalEstimatedLlmCalls`).
    *   **Rationale**: Gives CLI, Studio, and future MCP harnesses an identical, deterministic preview and warning report before executing any LLM call.

#### 6. `packages/forge/src/prompts.ts` (Modify)
*   **Type / Scope**: LLM prompt builders.
*   **Proposed Changes**:
    *   Update `buildStage1Messages` and `buildStage2UserMessage` schemas/instructions to require explicit `phase: number` on every `OutlineItem` and `Storylet`.
    *   Add `buildStage1PhaseExpansionMessages(recipe, existingBible, phasesToAdd)` to generate only new outline items (and optional new `bgTags`, `flags`, `items`, and ending adjustments) for `[prevMax+1..newMax]` without re-emitting existing phases or archetypes.
    *   Add `buildStage2StatPatchMessages(storylet, newStat)` requesting only `actions[].effects` updates (never modifying `enStrings` or text keys).
    *   Keep `buildStage2Prefix` byte-identical across items in a run so local vLLM/SGLang KV-cache reuse is preserved.
    *   **Rationale**: Supports delta phase expansion and effects-only stat patching without risking prose drift or full-bible regeneration.

#### 7. `packages/forge/src/scene-art/procedural-vector.ts` (Modify)
*   **Type / Scope**: Procedural SVG renderer.
*   **Proposed Changes**:
    *   Update `resolveSkyPalette` so `SceneSpec.accentHex` is used only when present in the active `palette` (or falls back deterministically to `palette[2]`).
    *   **Rationale**: Decouples `svgPalette` from Stage 3 LLM specs so palette edits require 0 Stage 3 LLM calls and apply immediately at Stage 6 render time.

#### 8. `packages/forge/src/stage-artifacts.ts` (Modify)
*   **Type / Scope**: Addressable stage artifact read/write and atomic mutations.
*   **Proposed Changes**:
    *   Update `Stage1Artifact`, `Stage2Artifact`, `Stage3Artifact`, and `Stage5Artifact` helpers for the clean-slate `CheckpointStore` (including per-locale key dictionary reads/writes for Stage 5).
    *   Add pure forward-only Stage 1 mutation helpers: `syncStage1Metadata(slug, recipe)`, `addStage1BgTag(slug, bgTagBrief)`, and `addStage1OutlineItem(slug, outlineItem)`.
    *   **Rationale**: Provides atomic, validated mutation APIs shared by Studio, CLI, and future external AI agent MCP tools.

#### 9. `packages/forge/src/translator.ts` (Modify)
*   **Type / Scope**: Stage 5 localization runner.
*   **Proposed Changes**:
    *   Accept a `keysToTranslate: LocaleChunk` delta (only missing or English-hash-changed keys) and merge returned translations into the per-locale key store while preserving untouched and overridden keys.
    *   **Rationale**: Avoids re-translating unchanged keys when a single stat label or storylet sentence changes.

#### 10. `packages/forge/src/pipeline.ts` (Modify)
*   **Type / Scope**: Pipeline orchestrator.
*   **Proposed Changes**:
    *   Replace inline `buildInMemoryBundle` and legacy hash checks with `compileActiveWorld`, `planImpact`, and `CheckpointStore` v2.
    *   Implement deterministic `syncStage1Metadata` path (0 LLM calls) and `expandStage1Phases` delta path in Stage 1 execution.
    *   Export `patchStage2StatEffects(options)` for opt-in effects-only Stage 2 stat patching.
    *   Update Stage 4 bridge generation to key bridges semantically (`bridge:flag:<id>`, `bridge:item:<id>`) and auto-archive bridges whose underlying gap is resolved.
    *   Fix `inspectForgeProgress` so Stage 5 progress counts translated active keys accurately regardless of Stage 2 completion, and surface override warnings instead of hiding them behind `"done"`.
    *   **Rationale**: Wires all new pure modules into the execution loop while reducing `pipeline.ts` complexity.

#### 11. `packages/forge/src/cli.ts` & `packages/forge/src/index.ts` (Modify)
*   **Type / Scope**: CLI entrypoint and package public exports.
*   **Proposed Changes**:
    *   Export `planImpact`, `compileActiveWorld`, `syncStage1Metadata`, `addStage1BgTag`, `addStage1OutlineItem`, `patchStage2StatEffects`, and new types from `packages/forge/src/index.ts`.
    *   In `packages/forge/src/cli.ts`, add `--plan` / `--dry-run`, `--json`, `--yes` (confirmation gate when mutating/patching runs have warnings or LLM calls), `--patch-stat <statId> [--items id1,id2]`, `--add-bg-tag <json>`, and `--add-outline <json>`.
    *   **Rationale**: Exposes impact previews, confirmation gates, and forward-only atomic mutations to CLI users and future external AI agent harnesses.

#### 12. `apps/studio/server/routes.ts` (Modify)
*   **Type / Scope**: Studio HTTP API.
*   **Proposed Changes**:
    *   Add `GET /api/worlds/:slug/plan` returning `ImpactPlan` from `planImpact`.
    *   Add `POST /api/worlds/:slug/patch-stat` invoking `patchStage2StatEffects` for selected storylets.
    *   Add `POST /api/worlds/:slug/stage1/bg-tag` and `POST /api/worlds/:slug/stage1/outline` for atomic Stage 1 additions.
    *   Update `GET /api/worlds/:slug/progress` to include hard errors, soft warnings, and per-key Stage 5 counts.
    *   **Rationale**: Keeps Studio backed by the exact same `packages/forge` planner and compiler as the CLI.

#### 13. `apps/studio/ui/src/lib/api.ts`, `apps/studio/ui/src/lib/stores/workspace.svelte.ts`, and `apps/studio/ui/src/routes/+page.svelte` (Modify)
*   **Type / Scope**: Studio frontend UI.
*   **Proposed Changes**:
    *   Add TypeScript client bindings for `GET /plan` and `POST /patch-stat` in `api.ts` and reactive state in `workspace.svelte.ts`.
    *   In `+page.svelte` (recipe editor and stage runner controls), add archive toggles for stats, axes, and phases (`recipe.json`), display `ImpactPlan` confirmation warnings (`hardErrors`, `softWarnings`, estimated LLM calls, affected items) before triggering runs, and expose the opt-in "Patch stat effects" action when a new stat has 0 effects.
    *   **Rationale**: Makes parameter-level impact, warnings, and archive/reuse controls visible and confirmable in Studio before running LLM calls.

#### 14. Tests (`packages/schema/tests/schema.test.ts`, `packages/forge/tests/forge.test.ts`, `packages/forge/tests/impact-planner.test.ts` [Create], `packages/forge/tests/active-world-compiler.test.ts` [Create], `apps/studio/tests/server.test.ts`)
*   **Type / Scope**: Unit and integration test suites.
*   **Proposed Changes**:
    *   `packages/schema/tests/schema.test.ts`: validate `archived`, `archivedPhases`, and required `phase` on `OutlineItem` and `Storylet`.
    *   `packages/forge/tests/impact-planner.test.ts` (Create): test every row of the parameter dependency matrix (CUJs 1–5), verifying 0 LLM calls on stat add/archive, palette edit, exemplar edit, `themePrompt`/`modelId` edit, delta `maxPhase` expansion, key-level Stage 5 deltas, and override staleness warnings.
    *   `packages/forge/tests/active-world-compiler.test.ts` (Create): test stat effect masking + no-op action warning, archived stat predicate `hardError`, arbitrary middle-phase archiving with canonical-to-runtime `loadTrigger` and `cmp_phase` remapping, cross-phase flag dependency errors, and undeclared Stage 2 symbol guardrails.
    *   `packages/forge/tests/forge.test.ts` & `packages/forge/tests/mock-llm.ts`: update mock responses to include `phase: number` and add end-to-end incremental run tests (add phase, add stat + effects-only patch, archive + re-enable stat/phase, semantic bridge auto-archive).
    *   `apps/studio/tests/server.test.ts`: test `GET /api/worlds/:slug/plan` and `POST /api/worlds/:slug/patch-stat`.

### Verification Plan

*   **Compilation & Typechecking**: `bun run typecheck` (must pass across `schema`, `engine`, `harness`, `forge`, `web`, and `studio`).
*   **Static Analysis & Linting**: `bun run lint` (`biome check .`, zero errors).
*   **Unit & Integration Tests**: `bun test` (all existing and new tests in `packages/schema`, `packages/forge`, `packages/harness`, and `apps/studio` pass).
*   **Studio UI Build**: `bun run build:studio` (clean SvelteKit production build).
*   **CLI Dry-Run Smoke Verification**: Run `bun run forge --world <recipe.json> --plan --json` after each CUJ edit (increment `maxPhase`, add stat, archive stat/middle phase, edit `svgPalette`/`enExemplars`) and assert exact `estimatedLlmCalls` and `hardErrors`/`softWarnings` counts match the dependency matrix.

--------------------------------------------------------------------------------

*Drafted with EGM*
