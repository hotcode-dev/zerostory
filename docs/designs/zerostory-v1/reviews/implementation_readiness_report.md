# Stage 9: Implementation Readiness Report (Re-audit, `DetailedRange`: Lines 430–723)

* **Target:** `docs/designs/zerostory-v1.md` (Lines 430–723)
* **Reviewers:** `egm-implementation-readiness`, `egm-codebase-details`, `egm-style`
* **Verdict:** Not Ready (4 Consolidated Blockers, 9 Majors, 4 Nits)

---

## Blockers

1. **[IR-1] Blocker — Compile-Time Circular Dependency: `GameState` Referenced in `@zerostory/schema` but Defined in `@zerostory/engine`** *(Codebase Details)*
   * **Scope:** `packages/schema/src/router.ts` (line 480; §2 line 237) vs `packages/engine/src/state-store.ts` (line 515).
   * **Rationale:** `@zerostory/schema` cannot import `GameState` from `@zerostory/engine`; `tsc --noEmit` will fail. Move `GameState` (and `GameStateSchema`) into `packages/schema/src/state.ts`.

2. **[IR-2] Blocker — Missing Field-Level Contracts for 5 Core Shared Schemas & 0/1-Based `phase`/`turn`** *(Implementation Readiness)*
   * **Scope:** Items #7, #9, #15, #42, #48 (lines 472–485, 512–515, 651–654, 685–688).
   * **Rationale:** `WorldRecipe`, `WorldBible` (including Stage 1 outline item), `WorldManifest` (`initialChunkId`, `defaultLocale`, `assets`), `HarnessDiagnostic`, and `BridgeBrief` lack field-level interfaces; `createInitialState()` does not specify 1-based vs 0-based `phase`/`turn`.

3. **[IR-3] Blocker — Unspecified Studio Bearer-Token Bootstrap & Broken Iframe Auth** *(Implementation Readiness + Codebase Details)*
   * **Scope:** Items #43–#44, #46, #50, #51 (lines 660–703).
   * **Rationale:** SPA token bootstrap is unspecified and `<iframe src>` / preview relative fetches cannot send `X-ZeroStory-Token`. Specify `/auth?token=<secret>` → `HttpOnly; SameSite=Strict` cookie exchange.

4. **[IR-4] Blocker — Missing Studio Static `dist/` Export Download Endpoint & Archive Mechanism** *(Implementation Readiness + Codebase Details)*
   * **Scope:** Items #43–#44, #51 (lines 660–668, 703; §6 lines 325–333).
   * **Rationale:** `preview/+page.svelte` has a download button, but no `GET /api/projects/:slug/export` endpoint, archive format (`.zip`), or zip dependency (`fflate`) is defined.

---

## Majors

5. **[IR-5] Major — SvelteKit Build/Typecheck Lifecycle Gaps (`svelte-kit sync`, `"type": "module"`, `build:studio`, `.gitignore`)** *(Codebase Details + Implementation Readiness)*
   * **Scope:** Items #1, #4, #43, #44, Verification Plan (lines 441, 456, 663, 668, 713, 719).
   * **Rationale:** Add `svelte-kit sync` before `svelte-check`, run `tsc --noEmit` on non-Svelte configs only, set `"type": "module"` in `apps/studio/package.json`, add `build:studio` script, and ignore `.svelte-kit/` and `apps/studio/ui/build/` in `.gitignore`.

6. **[IR-6] Major — `tsconfig.base.json` Paths & `@types/bun` Global Leakage; Scoped `bunfig.toml` Coverage** *(Codebase Details + Implementation Readiness + Style)*
   * **Scope:** Items #2, #3, #11, #21, Verification Plan (lines 446, 451, 492, 545, 715).
   * **Rationale:** Use `${configDir}` or workspace `exports` (not relative `paths`), set `"types": []` in `packages/engine` and `apps/web` browser `tsconfig.json` to block `Bun.*` globals, and scope `bun test --coverage packages/schema packages/engine packages/harness` + `coveragePathIgnorePatterns` in `bunfig.toml`.

7. **[IR-7] Major — `fast-xml-parser` Order/Attribute Options & Explicit SVG Attribute Allowlist** *(Codebase Details + Implementation Readiness)*
   * **Scope:** Item #37 (line 629).
   * **Rationale:** Default `fast-xml-parser` scrambles SVG paint order and strips attributes; specify `{ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: false }` plus explicit SVG attribute allowlist and failure return contract for Stage 3 retries.

8. **[IR-8] Major — Zod v4 Recursive `z.discriminatedUnion` Limitation, `BoundedPredicateSchema` Layers & `GameSession` API** *(Codebase Details + Implementation Readiness + Style)*
   * **Scope:** Items #6, #13, #19 (lines 470, 505, 535).
   * **Rationale:** Use `z.union` + `z.lazy` for recursive `PredicateSchema` (Zod v4 `z.discriminatedUnion` fails on `z.lazy`), define exact `LeafPredicate -> Depth1 -> Depth2` layers for `BoundedPredicateSchema`, fix 7-vs-8 operator count, and specify `GameSession` public method signatures.

9. **[IR-9] Major — `chunkStrategy` Trigger Synthesis, Per-World Output Paths & `exporter.ts` `dist-shell/` Check** *(Implementation Readiness + Codebase Details)*
   * **Scope:** Items #16, #39, #40, #44 (lines 520, 639, 644, 668).
   * **Rationale:** Specify `loadTrigger`/`prefetchNext` generation per `chunkStrategy`, standardize output paths (`worlds/<slug>/dist/`, `worlds/<slug>/report.html`) with `baseUrl` resolution in `ChunkLoader`, and support injectable `shellDir` + fail-fast error in `exporter.ts` if `apps/web/dist-shell/` is missing.

10. **[IR-10] Major — Monte Carlo Max-Turn Cap, `winRate` Definition, Generic *Reckless* Bot & `BridgeBrief` Derivation** *(Implementation Readiness)*
    * **Scope:** Item #28 (line 584).
    * **Rationale:** Add `maxTurns = 100` cap, define `winRate` numerator (`category === "rescue" || category === "secret"`), decouple *Reckless* from hardcoded `"reckless"` axis, and specify compound-predicate `BridgeBrief` extraction.

11. **[IR-11] Major — `renderResultCardPng` vs `shareResultCard` Split for iOS Safari User Activation** *(Codebase Details)*
    * **Scope:** Item #23 (line 555).
    * **Rationale:** Split into pure `renderResultCardPng()` (pre-rendered on game-over mount) and synchronous `shareResultCard(file)` on tap so iOS Safari transient activation does not expire during `img.decode()`/`toBlob()`.

12. **[IR-12] Major — Verification Plan Gaps: Gate 2 Playtest Criteria & Gate 3 `mini-island` Recipe/Mock Server** *(Codebase Details + Implementation Readiness + Style)*
    * **Scope:** Verification Plan (lines 718–719).
    * **Rationale:** State `20` endings (matching `worlds/island-7-days/recipe.json`), define concrete pass/fail criteria for the 3-run editorial playtest, and either add `worlds/mini-island/recipe.json` + standalone mock server or run Gate 3 via `apps/studio/tests/server.test.ts` with measurable assertions.

13. **[IR-13] Major — Thai Unicode Ratio Stripping in `i18n-qa.ts`** *(Implementation Readiness)*
    * **Scope:** Item #29 (line 589).
    * **Rationale:** Strip `{{token}}`, digits, whitespace, and punctuation before computing the `>=50%` Thai ratio so short interpolated strings do not false-fail.

---

## Nits

14. **[IR-14] Nit — Biome Eval Rule Names, `llm-client` `json_object`/`strict` Mode, `apps/web` `playwright` DevDep, Concrete `island-7-days` IDs & Style Tightening** *(Codebase Details + Implementation Readiness + Style)*
    * **Scope:** Lines 451, 530, 540, 560, 579, 594, 614, 619, 629, 654, 717.
    * **Rationale:** Name `security/noGlobalEval` + `suspicious/noImpliedEval` in `biome.json`; specify `json_object` + `additionalProperties: false` in `llm-client.ts`; declare `playwright` in `apps/web/package.json`; list the 4 stat IDs + 3 axis IDs + hex palette in `island-7-days/recipe.json`; tighten minor phrasing redundancies.
