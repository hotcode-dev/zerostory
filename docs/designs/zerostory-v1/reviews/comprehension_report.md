# Stage 6: Comprehension Test Report (Re-audit)

* **Target:** `docs/designs/zerostory-v1.md` (`FeatureRange`: 1–429, `DetailedRange`: 430–723)
* **Reviewer:** `egm-comprehension`

## What this proposes

ZeroStory v1 proposes a local-first, open-source Bun/TypeScript framework that moves all generative AI work to build time, using a local OpenAI-compatible LLM to generate, verify, repair, and translate a Quality-Based Narrative (QBN) storylet game into a zero-backend, static, chunked `9:16` mobile web bundle. The system uses a deterministic runtime engine (seeded PRNG, typed predicate AST, generic `chunkId` lazy loading, buttons-only `ActionRouter` seam for future free-text routers, and Canvas 2D `1080x1920` PNG result cards) paired with a sequential two-level build-time forge and verification harness (per-storylet schema/dedup inner loop, static reachability + 1,000-run Monte Carlo outer loop, SVG XML allowlist sanitization, automated EN→TH translation QA, and Playwright `9:16` smoke tests). The Detailed Implementation Plan sequences this across three vertical-slice milestones in a Bun workspace monorepo: Milestone 1 builds the playable core (`packages/schema`, `packages/engine`, `apps/web`) verified against a static 10-storylet fixture (`mini-island`); Milestone 2 builds the verifier (`packages/harness`), generator/exporter (`packages/forge`), and the reference **7-Day Deserted Island Survival** recipe (`worlds/island-7-days/recipe.json`); and Milestone 3 adds a localhost-only Bun + SvelteKit Web Studio (`apps/studio`) to configure providers/recipes, stream live build events, inspect the embedded HTML coverage matrix, and preview/export builds.

## How the existing system works, per this document

Per this document, there is no existing ZeroStory codebase or prior version—v1 is a greenfield build in which all 52 target files are newly created. The document describes only the status quo of existing browser-based AI narrative games: runtime LLM calls add 2–8 seconds of latency per turn, create unbounded API costs, and hallucinate broken state; client-side Transformer models (~180–280 MB quantized ONNX/WASM weights) hit iOS Safari per-tab memory caps and cause high bounce rates; and manual authoring of 120–180 storylets, 15–25 endings, translations, and artwork takes weeks.

---

## Findings

1. **[CMP-1] Blocker — Unspecified Studio Bearer-Token Bootstrap & Iframe Authentication**
   * **Scope:** §6 (lines 324–334); items #44, #46, #50, #51 (lines 665–704).
   * **Rationale:** Never explains how the SvelteKit SPA receives the per-launch random bearer token on load, nor how `<iframe src="/api/projects/:slug/report">` and `<iframe src="/api/projects/:slug/preview/index.html">` (plus relative `apps/web` fetches inside the preview iframe) authenticate without `X-ZeroStory-Token`.

2. **[CMP-2] Major — Predicate Operator Count Mismatch (8 Stated vs. 7 Listed)**
   * **Scope:** Lines 107–120, 414, 470.
   * **Rationale:** States "8-operator" in three places while listing 7 operators (`cmp`, `has_flag`, `has_item`, `tick_between`, `and`, `or`, `not`).

3. **[CMP-3] Major — Undefined `HarnessDiagnostic` and `BridgeBrief` Contracts**
   * **Scope:** Lines 96, 98, 204–205, 287, 310, 485, 584, 624.
   * **Rationale:** Referenced across `PipelineEvent`, Monte Carlo, and Studio without defining their fields.

4. **[CMP-4] Major — Missing Stage 1 Checkpointing Contradicts CUJ 3 Cache Reuse**
   * **Scope:** CUJ 3 (line 69), §4 (lines 304–307), item #35 (line 619).
   * **Rationale:** Defines checkpoint keys for Stages 2, 3, and 5 only, omitting Stage 1 (World Bible + Outline). Re-running Stage 1 unconditionally would regenerate fresh SVG briefs and outlines, invalidating downstream caches.

5. **[CMP-5] Major — `initialChunkId` Omitted From `WorldManifest` & Required vs. Prefetched Chunk Distinction**
   * **Scope:** Lines 180–191, 217, 229, 251, 520.
   * **Rationale:** `ChunkLoader` fetches `initialChunkId`, which is not declared in `WorldManifest` or `GlobalChunk`; also unclear how required vs. prefetched chunks are distinguished and when `state.loadedChunkIds` updates.

6. **[CMP-6] Major — Unstated `bun run build:web` Prerequisite Before `bun run forge`**
   * **Scope:** Lines 55–57, 99, 298, 639, 718.
   * **Rationale:** Stage 6 copies `apps/web/dist-shell/`, but it is unstated whether the creator must run `bun run build:web` first or whether `forge` verifies/builds it automatically.

7. **[CMP-7] Major — Milestone 3 Studio Gate References `mini-island` Recipe & Standalone Mock Server That Do Not Exist**
   * **Scope:** Items #20, #41, Verification Plan (lines 537–540, 646–649, 719).
   * **Rationale:** `mini-island` is only a pre-exported static fixture (no `recipe.json`), and the mock OpenAI server only exists inside `forge.test.ts`.

8. **[CMP-8] Major — Secret Ending Pass/Fail Rule on 0 Explorer Hits Unspecified**
   * **Scope:** Lines 166, 286, 313, 584.
   * **Rationale:** Unclear whether a `secret: true` ending that passes static reachability but gets 0 hits in 200 *Explorer* Monte Carlo runs passes or fails the outer gate.

9. **[CMP-9] Nit — Undefined `WasmSystemOneRouter` / `JevSystemOneRouter` Terms**
   * **Scope:** Line 423 (`Future Improvements`).
   * **Rationale:** Introduces "SystemOne" and "Jev" without defining them.

10. **[CMP-10] Nit — Minor Naming & Behavioral Ambiguities**
    * **Scope:** Lines 57, 96, 112, 132, 165, 203, 226, 311, 485, 614, 654.
    * **Rationale:** `PredicateAST` vs `Predicate`, `bg_tag` vs `bgTag`, which `Ending.category` values count in `winRate`, and `structuredOutputMode: "json_object"` behavior in `llm-client.ts`.
