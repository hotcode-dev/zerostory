# Stage 8: Intermediate Zoom Out Review Report (Re-audit)

* **Target:** `docs/designs/zerostory-v1.md` (Lines 1–723)
* **Standard:** `zoom-out-standard.md`
* **Inputs Audited:** `zoom_out_report.md` (Stage 5), `comprehension_report.md` (Stage 6), `critic_report.md` (Stage 7)
* **Reviewer:** `egm-zoom-out`
* **Verdict:** 0 Blockers, 2 Majors, 4 Nits

---

## Findings

### [ZO8-1] Major — Replace (Do Not Layer) Studio Token Auth With a Single Launch Cookie (`CR-1` / `CMP-1`)
* **Scope:** §6 (lines 324–335), NFRs (line 404), Risks (line 419), items #44, #46, #52.
* **Simpler Alternative:** Make the `HttpOnly; SameSite=Strict` cookie set by `/auth?token=<secret>` the **sole** browser auth mechanism. Once set on launch, the browser sends it automatically on REST `fetch()`, `WS /ws/runs`, and both `<iframe>`s (plus relative `apps/web` preview assets). Delete `X-ZeroStory-Token`, `?token=` on WebSockets, and client-side token storage in `apps/studio/ui/src/lib/api.ts`.

### [ZO8-2] Major — Drop Symbolic "Shadowed Ending" Checking From Stage 1 Static Validation (`CR-5`)
* **Scope:** §4 (lines 282–290, 310–311), item #26 (`static-validator.ts`).
* **Simpler Alternative:** Keep Stage 1 ending validation to trivial checks: valid enum IDs, numeric thresholds within `[min, max]`, and no duplicate identical triggers. Let Monte Carlo detect shadowed endings empirically rather than building a boolean SAT solver over arbitrary `Predicate` ASTs. Route Stage 4 bridge storylets through Stage 2's inner gate.

### [ZO8-3] Nit — Keep 4-Stage Cache Keys as Flat Input Projections (`CMP-4` / `CR-6`)
* **Scope:** CUJ 3 (line 69), §4 (lines 304–307), item #35.
* **Simpler Alternative:** 4 flat `sha256(JSON.stringify(inputSlice))` keys:
  * Stage 1: `recipe` minus `svgPalette` and `thExemplars` + `promptVersion` + `modelId`.
  * Stage 2: structural `WorldBible` slice (stats, axes, flags, items, phases, `bgTag` IDs) + `outlineItem` + `enExemplars` + `promptVersion` + `modelId`.
  * Stage 3 & Stage 5: unchanged.

### [ZO8-4] Nit — Keep `ensureChunksForState` Turn Ordering Stateless (`CR-3` / `CMP-5`)
* **Scope:** §2–§3 (lines 217, 229, 250–256), item #16.
* **Simpler Alternative:** One rule: chunks whose `loadTrigger(nextState)` is true are **required** (awaited in step 3, added to `state.loadedChunkIds`); chunks listed in `prefetchNext` are **prefetched** (fire-and-forget cache warmups).

### [ZO8-5] Nit — Cap `ProviderConfig` Budget Guard to `maxCalls?: number` + `extraBody` (`CR-7` + `ZO-6`)
* **Scope:** §4 (line 303), items #9, #34.
* **Simpler Alternative:** Add at most `maxCalls?: number` in `llm-client.ts`, and replace the 4-server `providerDialect` switch with a generic `extraBody?: Record<string, unknown>` passthrough.

### [ZO8-6] Nit — Reuse Existing Mock Server Helper for Milestone 3 Studio Gate (`CMP-7`)
* **Scope:** Items #20, #41, Verification Plan (line 719).
* **Simpler Alternative:** Export `startMockLlmServer()` from `packages/forge/tests/` and run Milestone 3 Studio Gate against a minimal `targetStorylets: 10` test recipe inside `apps/studio/tests/server.test.ts`.
