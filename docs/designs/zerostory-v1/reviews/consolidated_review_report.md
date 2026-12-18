# Consolidated Goldfish Re-Audit Report — `docs/designs/zerostory-v1.md`

* **Target Document:** [zerostory-v1.md](file:///Users/ntsd/git/hotcode/zerostory/docs/designs/zerostory-v1.md) (`FeatureRange`: 1–429, `DetailedRange`: 430–723)
* **Stages Executed:** Stage 5 (`zoom_out_report.md`), Stage 6 (`comprehension_report.md`), Stage 7 (`critic_report.md`), Stage 8 (`intermediate_zoom_out_report.md`), Stage 9 (`implementation_readiness_report.md`)
* **Overall Verdict:** **FAIL — Targeted Revisions Required Before Implementation** (6 Consolidated Blockers, 9 Consolidated Majors, 4 Consolidated Nits — down significantly from pass 1, with all remaining blockers isolated to concrete compile/runtime/auth seams)

---

## 🔴 Blockers (Must Fix Before Implementation)

### B-1. Move `GameState` to `@zerostory/schema` (Compile-Time Circular Dependency)
* **Scope:** `packages/schema/src/router.ts` (line 480; §2 line 237) vs `packages/engine/src/state-store.ts` (line 515).
* **Issue:** `ActionRouter.route(state: GameState, ...)` in `@zerostory/schema` references `GameState`, which is defined in `@zerostory/engine`. Because `@zerostory/schema` is a leaf package, `tsc --noEmit` fails.
* **Action:** Define `GameState` and `GameStateSchema` in `packages/schema/src/state.ts` (exported from `@zerostory/schema`) and import it in `packages/engine/src/state-store.ts`.

### B-2. Replace Studio Multi-Header Token Auth With Single Launch Cookie (`/auth?token=<secret>`)
* **Scope:** §6 (lines 324–335), NFRs (line 404), Risks (line 419), items #44, #46, #50, #51, #52.
* **Issue:** `X-ZeroStory-Token` breaks `<iframe src="/api/projects/:slug/report">` and `<iframe src="/api/projects/:slug/preview/index.html">` (plus relative `apps/web` subresource fetches inside the preview iframe), and SPA token bootstrap is unspecified.
* **Action (per Stage 8 `ZO8-1`):** Replace `X-ZeroStory-Token` and WS `?token=` with a single `HttpOnly; SameSite=Strict` cookie exchanged once via `GET /auth?token=<launchSecret>` → redirect `/`. The browser then sends the cookie automatically on REST, WebSocket, and both iframes.

### B-3. Add Studio Export Download Endpoint (`GET /api/projects/:slug/export`) & Zip Dependency
* **Scope:** §6 (lines 325–333), items #43, #44, #51 (lines 663, 668, 703).
* **Issue:** `preview/+page.svelte` specifies a static `dist/` export download button, but no HTTP endpoint, archive format (`.zip`), or archiving library (`fflate`) is defined.
* **Action:** Add `GET /api/projects/:slug/export` (returns `application/zip` streamed via `fflate` in `apps/studio/package.json`).

### B-4. Prevent Runtime Soft-Lock When All `Action.condition` Predicates Are False
* **Scope:** §2–§3 (lines 137–144, 245, 253–257), items #17, #18, #26.
* **Issue:** `StoryletMatcher` filters only on `storylet.condition`. If all actions on a selected storylet have false `condition` predicates, the player gets 0 choices (hard soft-lock). `DeterministicButtonRouter` also leaves ineligible/unknown `actionId` behavior unspecified.
* **Action:** Require `StoryletMatcher` to treat a storylet as eligible only if `>=1` action has no condition or a matching condition; enforce `>=1` unconditional action per storylet in Stage 2 static validation; have `DeterministicButtonRouter` return `{ kind: "deflect", deflectionTextKey: "ui.invalid_action" }` for unknown/ineligible `actionId`s.

### B-5. Enforce Deterministic Turn Order Between `ChunkLoader` and `StoryletMatcher`
* **Scope:** §2–§3 (lines 217, 229, 250–256), item #16 (`chunk-loader.ts`).
* **Issue:** Running `StoryletMatcher` before awaiting newly triggered chunks on `phase` transitions causes 0 matches and premature `fallbackEndingId`. Also, `initialChunkId` is omitted from `WorldManifest` summary, and mid-run language switch failure recovery is unspecified.
* **Action (per Stage 8 `ZO8-4`):** Mandate turn order: `(1) applyEffects -> (2) EndingEvaluator -> (3) await ensureChunksForState(nextState)` (all chunks whose `loadTrigger(nextState)` is true are required & awaited, added to `state.loadedChunkIds`; `prefetchNext` chunks are fire-and-forget) `-> (4) StoryletMatcher`. Add `initialChunkId` to `WorldManifest`, and roll back to previous locale if a mid-run language switch fetch fails.

### B-6. Add Exact Field-Level Contracts for Remaining 5 Shared Schemas & 1-Based `phase`/`turn`
* **Scope:** Items #7, #9, #15, #42, #48 (lines 472–485, 512–515, 651–654, 685–688).
* **Issue:** `WorldRecipe`, `WorldBible` (including Stage 1 outline item), `WorldManifest`, `HarnessDiagnostic`, and `BridgeBrief` lack field-level TypeScript interfaces; `createInitialState()` does not specify 1-based vs 0-based `phase`/`turn`.
* **Action:** Add concise TypeScript interfaces for all 5 contracts in §2, and specify `phase = 1`, `tick = 0`, `turn = 1` in `createInitialState()`.

---

## 🟡 Majors (Should Fix Before Implementation)

### M-1. Fix `Predicate` Operator Count (Split `cmp_phase`), Zod v4 `z.union` + `z.lazy`, `BoundedPredicateSchema` Layers & `GameSession` API
* **Scope:** §2 (lines 107–120), Risks (line 414), items #6, #13, #19.
* **Action:** Split `phase` into `{ op: "cmp_phase"; cmp: CmpOp; value: number }` and make `id: string` required on `stat`/`axis` comparisons (brings `Predicate` to an actual 8 operators and closes the missing-`id` loophole); use `z.union` + `z.lazy` in Zod v4 for recursive `PredicateSchema` (`z.discriminatedUnion` on non-recursive `Leaf -> Depth1 -> Depth2` `BoundedPredicateSchema`); list `GameSession` public method signatures.

### M-2. Add Stage 1 Checkpointing & Structural Stage 2 Hash Slice (`checkpoint-store.ts`)
* **Scope:** CUJ 3 (line 69), §4 (lines 304–307), item #35.
* **Action (per Stage 8 `ZO8-3`):** Use 4 flat stage keys: Stage 1 (`recipe` minus `svgPalette`/`thExemplars`), Stage 2 (structural `WorldBible` slice minus SVG briefs/ending epilogues + `outlineItem` + `enExemplars`), Stage 3 (`svgBrief` + `svgPalette`), Stage 5 (`sourceEnChunk` + `thExemplars`).

### M-3. Harden `fast-xml-parser` Options, Explicit SVG Attribute Allowlist & `1080x1920` Native SVG Dimensions
* **Scope:** §5 (line 320), NFRs (line 404), item #37 (`svg-sanitizer.ts`).
* **Action:** Specify `{ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: false }`, explicit SVG attribute allowlist (banning `style`, `xlink:href`, external `url(...)`), normalize root `<svg>` directly to `width="1080" height="1920" viewBox="0 0 1080 1920"` (1:1 Canvas rasterization), and define the failure return contract for Stage 3 retries.

### M-4. Fix Thai Unicode Ratio Stripping, Stage 4 Bridge Validation & Stage 1 Ending Bounds Check
* **Scope:** §4 (lines 282–294, 310–311), items #26, #28, #29.
* **Action:** Strip `{{...}}`, digits, whitespace, and punctuation before computing Thai ratio (`>=50%` on prose keys, `>=1` Thai char on short labels); route Stage 4 bridge storylets through Stage 2's inner gate + checkpointing; add Stage 1 ending numeric bounds check against `[min, max]` (dropping symbolic SAT shadowed-trigger checking per `ZO8-2`); clarify `secret: true` endings pass on static reachability even with 0 Explorer hits; add `maxTurns = 100` cap, `winRate` numerator (`rescue || secret`), generic *Reckless* bot (no hardcoded `"reckless"` axis), and compound-predicate `BridgeBrief` extraction.

### M-5. Fix SvelteKit Build/Typecheck Lifecycle, `tsconfig.base.json` Isolation & Scoped `bunfig.toml` Coverage
* **Scope:** Items #1–#4, #11, #21, #43–#44, Verification Plan (lines 713–715).
* **Action:** Wire `svelte-kit sync` before `svelte-check`; run `tsc --noEmit` on non-Svelte configs only; set `"type": "module"` in `apps/studio/package.json`; add `build:studio` script; ignore `.svelte-kit/` and `apps/studio/ui/build/` in `.gitignore`; use `${configDir}` or workspace `exports` in `tsconfig.base.json`; set `"types": []` in `packages/engine/tsconfig.json` and `apps/web/tsconfig.json` to block `Bun.*` globals; scope `bun test --coverage packages/schema packages/engine packages/harness` + `coveragePathIgnorePatterns` in `bunfig.toml`.

### M-6. Split `renderResultCardPng` vs `shareResultCard` (iOS Safari Activation) & Document Linux Playwright Thai Font Prereq
* **Scope:** §5 (line 320), item #23 (`card-renderer.ts`), Risks (line 416), Verification Plan.
* **Action:** Pre-render PNG `File` on game-over mount (`renderResultCardPng`) and invoke `shareResultCard(file)` synchronously on tap; document host Thai font package prerequisite (`fonts-noto-core` / `fonts-thai-tlwg`) for Linux Playwright runs and classify real-device iOS Safari check as a manual pre-publish step.

### M-7. Standardize Per-World Output Paths, `chunkStrategy` Triggers & `exporter.ts` `dist-shell/` Check
* **Scope:** Items #16, #39, #40, #44, Verification Plan (line 718).
* **Action:** Standardize `worlds/<slug>/dist/` and `worlds/<slug>/report.html` with `baseUrl` resolution in `ChunkLoader`; specify `loadTrigger`/`prefetchNext` synthesis per `chunkStrategy`; support injectable `shellDir` and fail-fast error (`Run bun run build:web first`) in `exporter.ts`, and include `bun run build:web` in Milestone 2 prerequisite.

### M-8. Fix Token Budget Estimate, Add `maxCalls?: number` / `extraBody` & Align Gate 2/3 Verification Criteria
* **Scope:** §4 (line 303), items #9, #34, #41, Verification Plan (lines 718–719).
* **Action:** Separate prefix-cacheable prompt tokens (~800k–1.3M nominal, ~2M–3M worst-case) from uncached completion tokens (~150k nominal); add optional `maxCalls?: number` + `extraBody?: Record<string, unknown>` (replacing 4-server `providerDialect` switch per `ZO8-5`); pin `20` endings + concrete editorial playtest criteria for Gate 2; run Gate 3 via `apps/studio/tests/server.test.ts` reusing `startMockLlmServer()` from `packages/forge/tests/` with a minimal 10-storylet test recipe.

### M-9. Calibrate Claims, Replace `SystemOne`/`Jev` Jargon & Break Up Run-On Bullets
* **Scope:** Lines 13, 21, 24, 57, 107, 250–251, 343, 350, 423.
* **Action:** Calibrate present-tense/crash/guarantee statements, replace `WasmSystemOneRouter`/`JevSystemOneRouter` with `WasmFreeTextRouter`/`EdgeFreeTextRouter`, and split 60–120 word sentences/bullets into crisp sub-bullets.

---

## 🟢 Nits (Polish)

* **N-1. Naming & Casing Consistency:** Standardize `Predicate` (vs `PredicateAST`), `bgTag` (vs `bg_tag`), `<slug>` (vs `<worldSlug>`), `<100 KB` (vs `~100 KB`), rename "Estimated build cost" to "Estimated build time and token budget".
* **N-2. Biome Eval Rule Names, `llm-client` `json_object`/`strict` & `apps/web` `playwright` DevDep:** Name `security/noGlobalEval` + `suspicious/noImpliedEval`, document `json_object` + `additionalProperties: false` in `llm-client.ts`, add `playwright` to `apps/web/package.json` `devDependencies`.
* **N-3. Concrete Reference World Constants (`worlds/island-7-days/recipe.json`):** List exact 4 stat IDs (`health`, `hydration`, `hunger`, `morale`), 3 axis IDs (`cautious_bold`, `explorer_hoarder`, `signal_hermit`), and shared SVG hex palette.
* **N-4. Style Tightening:** Trim minor filler/redundancies ("100% deterministic", "with no network or model latency", "non-empty/non-blank rendered SVG bounding boxes" → "non-zero rendered SVG bounding boxes", "single-algorithm", "coarse").

*(Note: Stage 5's broader architectural YAGNI challenges — `ZO-1` dropping JSON chunking, `ZO-2` dropping SvelteKit Studio, `ZO-3` dropping the async `ActionRouter` seam, `ZO-4` merging 6 packages to 3, and `ZO-5`/`ZO-7` dropping detailed file enumeration — conflict with explicit author decisions from brainstorming or `implementation-readiness-standard.md` and are noted as accepted trade-offs.)*

---

## Traceability Matrix

| Consolidated Item | Priority | Raw Stage Findings Mapped |
| :--- | :--- | :--- |
| **B-1** `GameState` in `@zerostory/schema` | 🔴 Blocker | `IR-1` |
| **B-2** Studio Single Launch Cookie Auth | 🔴 Blocker | `CMP-1`, `CR-1`, `ZO8-1`, `IR-3` |
| **B-3** Studio `GET /api/projects/:slug/export` | 🔴 Blocker | `IR-4` |
| **B-4** `Action.condition` All-False Soft-Lock Guard | 🔴 Blocker | `CR-2` |
| **B-5** `ChunkLoader` → `StoryletMatcher` Turn Order | 🔴 Blocker | `CMP-5`, `CR-3`, `ZO8-4` |
| **B-6** 5 Remaining Schema Contracts & 1-Based `phase`/`turn` | 🔴 Blocker | `CMP-3`, `IR-2` |
| **M-1** `Predicate` `cmp_phase` Split, Zod v4 `z.union` & `GameSession` API | 🟡 Major | `CMP-2`, `CR-10`, `IR-8` |
| **M-2** 4-Stage Flat Cache Keys | 🟡 Major | `CMP-4`, `CR-6`, `ZO8-3` |
| **M-3** `fast-xml-parser` Options, SVG Allowlist & `1080x1920` | 🟡 Major | `CR-8`, `IR-7` |
| **M-4** Thai Ratio Stripping, Bridge Gate, Bounds Check & Monte Carlo Rules | 🟡 Major | `CMP-8`, `CR-4`, `CR-5`, `ZO8-2`, `IR-10`, `IR-13` |
| **M-5** SvelteKit Lifecycle, `tsconfig` Isolation & Scoped Coverage | 🟡 Major | `IR-5`, `IR-6` |
| **M-6** `renderResultCardPng` / `shareResultCard` Split & Linux Thai Fonts | 🟡 Major | `CR-9`, `IR-11` |
| **M-7** Output Paths, `chunkStrategy` Triggers & `dist-shell/` Check | 🟡 Major | `CMP-6`, `IR-9` |
| **M-8** Token Budget, `maxCalls`/`extraBody` & Gate 2/3 Alignment | 🟡 Major | `ZO-6`, `CMP-7`, `CR-7`, `ZO8-5`, `ZO8-6`, `IR-12` |
| **M-9** Claim Calibration, Jargon & Run-On Bullets | 🟡 Major | `CMP-9`, `CR-11` |
| **N-1..N-4** Naming, Biome Rules, `island-7-days` IDs & Style | 🟢 Nit | `CMP-10`, `CR-12`, `IR-14` |
| **Accepted Trade-offs** Chunking, Studio, `ActionRouter`, 6 Packages, File List | ℹ️ Noted | `ZO-1`, `ZO-2`, `ZO-3`, `ZO-4`, `ZO-5`, `ZO-7` |
