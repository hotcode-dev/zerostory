# Stage 5: Initial Zoom Out Review Report (Re-audit)

* **Target:** `docs/designs/zerostory-v1.md` (Lines 1–723)
* **Standard:** `zoom-out-standard.md`
* **Reviewer:** `egm-zoom-out`
* **Verdict:** 0 Blockers, 5 Majors, 2 Nits

---

## Findings

1. **[ZO-1] Major — Premature Optimization & YAGNI: Predicate-Driven JSON Chunking for a ~35 KB World**
   * **Scope:** Lines 31, 209–229, 251, 358–368, 475, 520, 639.
   * **Rationale:** 150 storylets + EN prose compress to ~30–40 KB brotli; SVGs are the real weight. `loadTrigger: Predicate`, 4 `chunkStrategy` enums, and `loadedChunkIds` hydration add complexity across 5 packages. *(Note: Author explicitly requested generic chunk lazy loading in brainstorm.)*

2. **[ZO-2] Major — YAGNI & Toolchain Bloat: `apps/studio` Second Frontend Stack**
   * **Scope:** Lines 33, 65–69, 322–335, 394–398, 658–709.
   * **Rationale:** SvelteKit + Vite + Bun HTTP/WS + auth + 7 routes adds a second frontend toolchain for a single-user local tool. *(Note: Author explicitly requested Studio in v1.)*

3. **[ZO-3] Major — YAGNI: Async `ActionRouter` Seam & Dead `free_text` Paths in v1 Engine**
   * **Scope:** Lines 34, 231–245, 250, 477–480, 527–530.
   * **Rationale:** Making core turn transitions async (`Promise<RouteResult>`) adds microtask overhead to 1,000-run Monte Carlo simulations (~30,000 turns) for a v2 feature. *(Note: Author explicitly requested the v2 free-text seam in v1.)*

4. **[ZO-4] Major — Over-Fragmented Monorepo Boundaries (6 Packages, 8+ `tsconfig.json`s)**
   * **Scope:** Lines 75–101, 438–709.
   * **Rationale:** Merging `schema` into `engine` and `harness` into `forge` would halve workspace boilerplate while keeping the exact browser vs. build-tool boundary.

5. **[ZO-5] Major — Altitude Drops in Detailed Implementation Plan**
   * **Scope:** Lines 247–335, 430–709.
   * **Rationale:** Prescribes 52 file layouts and internal helper method names that may drift during implementation.

6. **[ZO-6] Nit — Speculative `providerDialect` Switch & Hardcoded `"reckless"` Axis in Generic Harness**
   * **Scope:** Lines 313, 485, 614.
   * **Rationale:** Replace the 4-server `providerDialect` switch with a generic `extraBody?: Record<string, unknown>` passthrough; remove hardcoded `"reckless"` axis ID from the *Reckless* Monte Carlo bot.

7. **[ZO-7] Nit — Over-Built Diagnostic HTML App (`report-html.ts`) & Arbitrary Coverage Threshold**
   * **Scope:** Lines 33, 98, 451, 599.
   * **Rationale:** Interactive HTML/JS matrix app inside `report-html.ts` is a miniature frontend of its own; `coverageThreshold` is an implementation process detail.
