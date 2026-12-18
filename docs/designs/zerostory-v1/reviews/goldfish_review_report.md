# Goldfish Annotated Review Report (Re-Audit Pass 2)

**Status:** resolved
**Target:** `docs/designs/zerostory-v1.md` (`full file`, lines 1–723)

## Prioritized Findings & AI Suggestions

### [Issue 1] [`egm-codebase-details`] - Severity: Blocker
*   **Affected Scope:** [Line 237](docs/designs/zerostory-v1.md#L237), [Line 480](docs/designs/zerostory-v1.md#L480), [Line 515](docs/designs/zerostory-v1.md#L515) (`packages/schema/src/router.ts` vs `packages/engine/src/state-store.ts`)
*   **Discrepancy Description:** `ActionRouter.route(state: GameState, ...)` in `@zerostory/schema` references `GameState`, which is defined in `@zerostory/engine`.
*   **Rationale:** `@zerostory/schema` is a leaf package; importing from `@zerostory/engine` creates a compile-time circular dependency that breaks `tsc --noEmit`.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Moving `GameState` and `GameStateSchema` into `packages/schema/src/state.ts` eliminates the cycle cleanly.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §2` and Detailed Implementation Plan (add `packages/schema/src/state.ts`, update `packages/engine/src/state-store.ts`).
    *   Change: Define `GameState` and `GameStateSchema` in `packages/schema/src/state.ts` and import `GameState` in `packages/engine/src/state-store.ts`.

### [Issue 2] [`egm-design` / `egm-comprehension` / `egm-implementation-readiness` / `egm-codebase-details` / `egm-zoom-out`] - Severity: Blocker
*   **Affected Scope:** [Lines 324–335](docs/designs/zerostory-v1.md#L324-L335), [Line 404](docs/designs/zerostory-v1.md#L404), [Line 419](docs/designs/zerostory-v1.md#L419), [Lines 665–708](docs/designs/zerostory-v1.md#L665-L708) (`apps/studio`)
*   **Discrepancy Description:** `X-ZeroStory-Token` breaks embedded `<iframe>` requests for `/api/projects/:slug/report` and `/api/projects/:slug/preview/*` (including relative `apps/web` subresource fetches), and SPA token bootstrap is unspecified.
*   **Rationale:** Browsers cannot attach custom headers to `<iframe src>` navigations or prebuilt relative fetches.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Replacing all 3 auth paths with a single `HttpOnly; SameSite=Strict` cookie exchanged via `GET /auth?token=<launchSecret>` → redirect `/` (per Stage 8 `ZO8-1`) fixes iframe auth and removes client token boilerplate.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §6`, `NFRs`, `Risks & Mitigations`, Items #44, #46, #52.
    *   Change: On launch, CLI prints/opens `http://127.0.0.1:<port>/auth?token=<launchSecret>`, which verifies the secret, sets `Set-Cookie: zerostory_session=<launchSecret>; HttpOnly; SameSite=Strict; Path=/`, and redirects to `/`. All REST, WS, and iframe routes validate `Host`/`Origin` plus this cookie. Remove `X-ZeroStory-Token` and WS `?token=`.

### [Issue 3] [`egm-implementation-readiness` / `egm-codebase-details`] - Severity: Blocker
*   **Affected Scope:** [Lines 325–333](docs/designs/zerostory-v1.md#L325-L333), [Lines 663–703](docs/designs/zerostory-v1.md#L663-L703) (`apps/studio`)
*   **Discrepancy Description:** `preview/+page.svelte` has a static `dist/` export download button, but no HTTP endpoint, archive format, or zip dependency is defined.
*   **Rationale:** Leaves the download button unimplementable without inventing an endpoint and dependency.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Adding `GET /api/projects/:slug/export` streaming a `.zip` archive via `fflate` resolves the gap cleanly.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §6` endpoint list, Item #43 (`apps/studio/package.json`), Item #44 (`apps/studio/server/routes.ts`), Item #51 (`preview/+page.svelte`).
    *   Change: Add `fflate` to `apps/studio/package.json` and add `GET /api/projects/:slug/export` returning `Content-Type: application/zip` (`worlds/<slug>/dist/` zipped).

### [Issue 4] [`egm-design`] - Severity: Blocker
*   **Affected Scope:** [Lines 137–144](docs/designs/zerostory-v1.md#L137-L144), [Line 245](docs/designs/zerostory-v1.md#L245), [Lines 253–257](docs/designs/zerostory-v1.md#L253-L257) (`packages/engine`)
*   **Discrepancy Description:** `StoryletMatcher` filters only on `storylet.condition`. If all actions on a selected storylet have false `condition` predicates, the player gets 0 choices (hard soft-lock). `DeterministicButtonRouter` also omits handling for unknown/ineligible `actionId`s.
*   **Rationale:** Violates the non-freeze invariant.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Two 1-line guards prevent the soft-lock completely.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §2–§3`, Items #17, #18, #26.
    *   Change: Require `StoryletMatcher` to consider a storylet eligible only if `>=1` action has no condition or a matching condition; enforce `>=1` unconditional action per storylet in Stage 2 `static-validator.ts`; have `DeterministicButtonRouter` return `{ kind: "deflect", deflectionTextKey: "ui.invalid_action" }` if `actionId` is unknown or its condition evaluates to `false`.

### [Issue 5] [`egm-design` / `egm-comprehension` / `egm-zoom-out`] - Severity: Blocker
*   **Affected Scope:** [Lines 217–229](docs/designs/zerostory-v1.md#L217-L229), [Lines 250–256](docs/designs/zerostory-v1.md#L250-L256), [Line 520](docs/designs/zerostory-v1.md#L520) (`ChunkLoader` & `StoryletMatcher`)
*   **Discrepancy Description:** Running `StoryletMatcher` before awaiting newly triggered chunks on `phase` transitions causes 0 matches and premature `fallbackEndingId`; `initialChunkId` is missing from `WorldManifest` summary; mid-run locale switch failure recovery is unspecified.
*   **Rationale:** Causes race conditions at chunk boundaries.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Enforcing the exact 4-step turn order and stateless required-vs-prefetched rule (per Stage 8 `ZO8-4`) eliminates the race cleanly.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §2–§3`, Item #16 (`chunk-loader.ts`).
    *   Change: Specify turn order: `(1) applyEffects -> (2) EndingEvaluator -> (3) await ensureChunksForState(nextState)` (chunks whose `loadTrigger(nextState)` is true are required, awaited, and added to `state.loadedChunkIds`; `prefetchNext` chunks are fire-and-forget) `-> (4) StoryletMatcher`. Add `initialChunkId` to `WorldManifest`, and roll back to previous locale on failed mid-run language switch.

### [Issue 6] [`egm-implementation-readiness` / `egm-comprehension`] - Severity: Blocker
*   **Affected Scope:** [Lines 472–485](docs/designs/zerostory-v1.md#L472-L485), [Lines 512–515](docs/designs/zerostory-v1.md#L512-L515), [Lines 651–654](docs/designs/zerostory-v1.md#L651-L654) (`packages/schema` & `state-store.ts`)
*   **Discrepancy Description:** `WorldRecipe`, `WorldBible` (including Stage 1 outline item), `WorldManifest`, `HarnessDiagnostic`, and `BridgeBrief` lack field-level TypeScript interfaces; `createInitialState()` does not specify 1-based vs 0-based `phase`/`turn`.
*   **Rationale:** Shared cross-package contracts must be unambiguous before implementation.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Adding compact TypeScript interfaces for these 5 contracts and pinning `phase = 1`, `tick = 0`, `turn = 1` eliminates all schema guesswork.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §2` and Items #7, #9, #15.
    *   Change: Add field-level TypeScript interfaces for `WorldRecipe`, `WorldBible`, `OutlineItem`, `WorldManifest`, `HarnessDiagnostic`, `BridgeBrief`, and `GameState`, and specify initial state `phase = 1`, `tick = 0`, `turn = 1`.

### [Issue 7] [`egm-design` / `egm-structural` / `egm-comprehension` / `egm-implementation-readiness` / `egm-codebase-details` / `egm-style`] - Severity: Major
*   **Affected Scope:** [Lines 107–120](docs/designs/zerostory-v1.md#L107-L120), [Line 414](docs/designs/zerostory-v1.md#L414), [Lines 470, 505, 535](docs/designs/zerostory-v1.md#L470-L535) (`Predicate`, Zod v4, `GameSession`)
*   **Discrepancy Description:** `Predicate` says "8-operator" while listing 7 operators and leaves `cmp.id` optional across `stat`/`axis`; Zod v4 `z.discriminatedUnion` fails with `z.lazy`; `BoundedPredicateSchema` layers and `GameSession` public methods are unspecified.
*   **Rationale:** Fixes the count mismatch, closes the missing-`id` JSON Schema loophole, and avoids Zod v4 runtime init failure.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Splitting `cmp_phase` from `cmp` (making `id: string` required on `stat`/`axis`) brings `Predicate` to an actual 8 operators, and using `z.union` + `z.lazy` matches Zod v4 behavior.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §2`, Items #6, #13, #19.
    *   Change: Split `{ op: "cmp"; target: "stat" | "axis"; id: string; cmp: CmpOp; value: number }` and `{ op: "cmp_phase"; cmp: CmpOp; value: number }` (8 operators total); use `z.union` + `z.lazy` for recursive `PredicateSchema` and `z.discriminatedUnion` for non-recursive `Leaf -> Depth1 -> Depth2` `BoundedPredicateSchema`; document `GameSession` public methods (`init()`, `getView()`, `choose(input)`, `switchLocale(lang)`, `getResultCardPayload()`).

### [Issue 8] [`egm-design` / `egm-comprehension` / `egm-zoom-out`] - Severity: Major
*   **Affected Scope:** [Line 69](docs/designs/zerostory-v1.md#L69), [Lines 304–307](docs/designs/zerostory-v1.md#L304-L307), [Line 619](docs/designs/zerostory-v1.md#L619) (`checkpoint-store.ts`)
*   **Discrepancy Description:** Stage 1 lacks checkpointing and Stage 2 hashes the entire `worldBible` (including SVG briefs and ending epilogues), invalidating all storylets on unrelated edits.
*   **Rationale:** Contradicts CUJ 3 incremental cache reuse.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** 4 flat stage-level cache keys (per Stage 8 `ZO8-3`) preserve CUJ 3 reuse without a dependency-graph engine.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §4` (lines 304–307), Item #35 (`checkpoint-store.ts`).
    *   Change: Specify 4 flat keys: Stage 1 (`recipe` minus `svgPalette`/`thExemplars` + `promptVersion` + `modelId`), Stage 2 (structural `WorldBible` slice: stats, axes, flags, items, phases, `bgTag` IDs + `outlineItem` + `enExemplars` + `promptVersion` + `modelId`), Stage 3 (`svgBrief` + `svgPalette` + `promptVersion` + `modelId`), Stage 5 (`sourceEnChunk` + `thExemplars` + `promptVersion` + `modelId`).

### [Issue 9] [`egm-design` / `egm-implementation-readiness` / `egm-codebase-details`] - Severity: Major
*   **Affected Scope:** [Line 320](docs/designs/zerostory-v1.md#L320), [Line 404](docs/designs/zerostory-v1.md#L404), [Line 629](docs/designs/zerostory-v1.md#L629) (`svg-sanitizer.ts`)
*   **Discrepancy Description:** Default `fast-xml-parser` scrambles SVG paint order and strips attributes; attribute allowlist is incomplete; `900x1600` SVGs upscale 1.2x onto `1080x1920` Canvas causing blur.
*   **Rationale:** Breaks SVG rendering and Safari Canvas sharpness.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Explicit parser options, attribute allowlist, and `1080x1920` normalization resolve all three issues.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §5`, `NFRs`, Item #37 (`svg-sanitizer.ts`).
    *   Change: Use `fast-xml-parser` with `{ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: false }`; specify explicit attribute allowlist (`id, viewBox, width, height, xmlns, d, x, y, x1, y1, x2, y2, cx, cy, r, rx, ry, points, fill, stroke, stroke-width, stroke-linecap, stroke-linejoin, opacity, fill-opacity, stroke-opacity, transform, offset, stop-color, stop-opacity, gradientUnits, gradientTransform`; rejecting `style`, `xlink:href`, and any `url(...)` not matching `^url\(#[-a-zA-Z0-9_]+\)$`); normalize root `<svg width="1080" height="1920" viewBox="0 0 1080 1920" xmlns="http://www.w3.org/2000/svg">`; return `{ ok: false, reason }` if >32 KB, >300 elements, or 0 drawable elements to trigger Stage 3 retry.

### [Issue 10] [`egm-design` / `egm-comprehension` / `egm-implementation-readiness` / `egm-zoom-out`] - Severity: Major
*   **Affected Scope:** [Lines 282–294](docs/designs/zerostory-v1.md#L282-L294), [Lines 310–313](docs/designs/zerostory-v1.md#L310-L313), [Lines 574–589](docs/designs/zerostory-v1.md#L574-L589) (`packages/harness`)
*   **Discrepancy Description:** Thai `>=50%` ratio fails short/tokenized keys; Stage 4 bridge storylets bypass Stage 2 inner gate; Stage 1 lacks ending bounds validation; Monte Carlo lacks `maxTurns` cap, `winRate` definition, generic *Reckless* heuristic, `secret: true` pass/fail rule, and compound-predicate `BridgeBrief` extraction.
*   **Rationale:** Prevents false QA failures and infinite simulation loops.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Clean, minimal rules (dropping SAT shadowed-trigger solving per Stage 8 `ZO8-2`).
*   ***Proposed Edit:***
    *   Location: `Technical Plan §4`, Items #26, #28, #29.
    *   Change: Strip `{{...}}`, digits, whitespace, and punctuation before Thai ratio (`>=50%` on prose keys, `>=1` Thai char on short labels); route Stage 4 bridge storylets through Stage 2 inner gate + checkpoint; add Stage 1 ending numeric bounds check against `[min, max]`; pin `maxTurns = 100` (capped runs count as soft-locks), `winRate = (rescue + secret) / totalRuns`, generic *Reckless* bot (highest negative stat delta / risk, no hardcoded `"reckless"` axis), `secret: true` endings pass on static reachability even with 0 Explorer hits, and `BridgeBrief` extracts missing flag/item producer from the first unsatisfied leaf of an unreachable non-secret ending trigger.

### [Issue 11] [`egm-codebase-details` / `egm-implementation-readiness` / `egm-style`] - Severity: Major
*   **Affected Scope:** [Lines 441–456](docs/designs/zerostory-v1.md#L441-L456), [Line 492](docs/designs/zerostory-v1.md#L492), [Line 545](docs/designs/zerostory-v1.md#L545), [Lines 663–668](docs/designs/zerostory-v1.md#L663-L668), [Lines 713–715](docs/designs/zerostory-v1.md#L713-L715)
*   **Discrepancy Description:** SvelteKit needs `svelte-kit sync` before `svelte-check`, `"type": "module"` in `apps/studio/package.json`, `build:studio` script, `.svelte-kit/` and `apps/studio/ui/build/` in `.gitignore`, and `tsc --noEmit` excluding `apps/studio/ui`; `tsconfig.base.json` needs `${configDir}` or workspace `exports` and `"types": []` in `engine` and `web`; `bunfig.toml` coverage needs scoped command + `coveragePathIgnorePatterns`.
*   **Rationale:** Prevents immediate build, typecheck, and coverage failures on fresh checkout.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Exact Bun/TypeScript/SvelteKit configuration hygiene.
*   ***Proposed Edit:***
    *   Location: Items #1–#4, #11, #21, #43, #44, Verification Plan.
    *   Change: Apply all listed config/script/gitignore fixes and scope coverage to `bun test --coverage packages/schema packages/engine packages/harness` with `coveragePathIgnorePatterns` in `bunfig.toml`.

### [Issue 12] [`egm-codebase-details` / `egm-design`] - Severity: Major
*   **Affected Scope:** [Line 320](docs/designs/zerostory-v1.md#L320), [Line 416](docs/designs/zerostory-v1.md#L416), [Line 555](docs/designs/zerostory-v1.md#L555), [Line 712](docs/designs/zerostory-v1.md#L712) (`card-renderer.ts` & Playwright Thai fonts)
*   **Discrepancy Description:** Async Canvas rendering inside click handler risks expiring iOS Safari transient user activation before `navigator.share()`; Linux/DGX Spark Playwright lacks macOS/iOS Thai system fonts.
*   **Rationale:** Ensures reliable iOS Safari sharing and non-tofu Linux Playwright Thai overflow checks.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Two small clarifications prevent real platform bugs.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §5`, `Risks & Mitigations`, Item #23 (`card-renderer.ts`), Verification Plan.
    *   Change: Split into pure `renderResultCardPng(payload, svgText): Promise<File>` (pre-rendered on game-over mount) and synchronous `shareResultCard(file: File)` on tap; document Linux host Thai font package (`fonts-noto-core` / `fonts-thai-tlwg`) in Prerequisite Setup and classify real-device iOS Safari verification as a manual pre-publish step.

### [Issue 13] [`egm-implementation-readiness` / `egm-codebase-details` / `egm-comprehension`] - Severity: Major
*   **Affected Scope:** [Line 520](docs/designs/zerostory-v1.md#L520), [Lines 639–644](docs/designs/zerostory-v1.md#L639-L644), [Line 668](docs/designs/zerostory-v1.md#L668), [Line 718](docs/designs/zerostory-v1.md#L718) (`exporter.ts` & paths)
*   **Discrepancy Description:** `chunkStrategy` trigger synthesis is unspecified; output paths alternate between `dist/` and per-project `worlds/<slug>/dist/`; `exporter.ts` assumes gitignored `apps/web/dist-shell/` exists.
*   **Rationale:** Aligns standalone CLI, tests, and Studio preview paths.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Concrete path convention and fail-fast check remove ambiguity.
*   ***Proposed Edit:***
    *   Location: Items #16, #39, #40, #44, Verification Plan.
    *   Change: Standardize per-world outputs to `worlds/<slug>/dist/` and `worlds/<slug>/report.html` with `baseUrl` (default `"."`) in `ChunkLoader`; define `loadTrigger`/`prefetchNext` synthesis (`by_day`/`by_phase` use `cmp_phase >= N`; `by_chapter`/`by_region` use `has_flag: "entered_<chunkId>"`); support injectable `shellDir` in `exporter.ts` with fail-fast error (`Run bun run build:web first`), and list `bun run build:web` in Milestone 2 Gate.

### [Issue 14] [`egm-design` / `egm-zoom-out` / `egm-comprehension` / `egm-implementation-readiness` / `egm-codebase-details` / `egm-style`] - Severity: Major
*   **Affected Scope:** [Line 303](docs/designs/zerostory-v1.md#L303), [Line 485](docs/designs/zerostory-v1.md#L485), [Line 614](docs/designs/zerostory-v1.md#L614), [Lines 718–719](docs/designs/zerostory-v1.md#L718-L719) (`llm-client.ts`, Token Budget, Gates 2 & 3)
*   **Discrepancy Description:** Token volume underestimated (~800k–1.3M prefix-cacheable prompt tokens nominal vs ~250k stated); 4-server `providerDialect` switch can be replaced with `extraBody`; Gate 2 says `15–25` endings instead of `20` and lacks playtest pass criteria; Gate 3 references non-existent `mini-island` recipe and standalone mock server.
*   **Rationale:** Accurate economics and reproducible release gates.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Adopts Stage 8 `ZO8-5` and `ZO8-6` cleanly.
*   ***Proposed Edit:***
    *   Location: `Technical Plan §4`, Items #9, #34, #41, Verification Plan (lines 718–719).
    *   Change: Separate prefix-cacheable prompt tokens (~800k–1.3M nominal, ~2M–3M worst-case) from uncached completion tokens (~150k nominal); add optional `maxCalls?: number` + `extraBody?: Record<string, unknown>` (replacing `providerDialect` switch); pin `20` endings and measurable playtest criteria (zero broken Thai grammar, zero narrative contradictions, zero UI overlap across 3 runs) in Gate 2; run Gate 3 via `apps/studio/tests/server.test.ts` reusing exported `startMockLlmServer()` from `packages/forge/tests/` with a minimal 10-storylet test recipe.

### [Issue 15] [`egm-style` / `egm-comprehension`] - Severity: Major
*   **Affected Scope:** [Lines 13, 21, 24, 57, 107, 250–251, 343, 350, 423](docs/designs/zerostory-v1.md#L13-L423)
*   **Discrepancy Description:** Uncalibrated crash/bounce/guarantee statements, undefined `WasmSystemOneRouter`/`JevSystemOneRouter` names, and 60–120 word run-on bullets.
*   **Rationale:** Plain-English calibration and readability.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Quick prose cleanup with zero scope change.
*   ***Proposed Edit:***
    *   Location: Lines 13, 21, 24, 57, 107, 250–251, 343, 350, 423.
    *   Change: Calibrate claims ("will validate", "risks hitting", "to reduce schema-error retries", "violates the requirement..."), rename `WasmSystemOneRouter`/`JevSystemOneRouter` to `WasmFreeTextRouter`/`EdgeFreeTextRouter`, and split long bullets into concise sub-bullets.

### [Issue 16] [`egm-structural` / `egm-style` / `egm-codebase-details` / `egm-implementation-readiness`] - Severity: Nit
*   **Affected Scope:** Naming/casing consistency, Biome rule names, `llm-client` `json_object`/`strict`, `apps/web` `playwright` devDep, concrete `island-7-days` stat/axis/palette IDs, and minor filler trimming.
*   **Discrepancy Description:** Minor inconsistencies (`Predicate` vs `PredicateAST`, `bgTag` vs `bg_tag`, `<slug>` vs `<worldSlug>`, `<100 KB` vs `~100 KB`, `security/noGlobalEval` + `suspicious/noImpliedEval`, `json_object` + `additionalProperties: false`, `playwright` in `apps/web/package.json`, concrete `island-7-days` IDs, filler trimming).
*   **Rationale:** Final precision polish across the spec.
*   ***AI Suggestion:*** PROPOSE FIX
*   ***Justification:*** Low-effort cleanup that removes every remaining nit.
*   ***Proposed Edit:***
    *   Location: Across `docs/designs/zerostory-v1.md`.
    *   Change: Standardize `Predicate`, `bgTag`, `<slug>`, `<100 KB`, rename "Estimated build cost" → "Estimated build time and token budget", add Biome rule names, `json_object` + `additionalProperties: false`, `playwright` devDep in `apps/web/package.json`, explicit `island-7-days` stat/axis/palette IDs, and trim filler words.

### [Issue 17] [`egm-zoom-out` (`ZO-1`, `ZO-2`, `ZO-3`, `ZO-4`, `ZO-5`, `ZO-7`)] - Severity: Major
*   **Affected Scope:** Generic chunking, `apps/studio` in v1, `ActionRouter` v2 seam, 6-package layout, and 52-file implementation list.
*   **Discrepancy Description:** Stage 5 Zoom Out suggests dropping JSON chunking, deferring SvelteKit Studio, dropping async `ActionRouter`, merging 6 packages to 3, and collapsing the 52-file list.
*   **Rationale:** Minimizes v1 footprint.
*   ***AI Suggestion:*** CONTEST
*   ***Justification:*** Each of these scope boundaries is an explicit, recorded requirement in `docs/designs/zerostory-v1.md` (Alternatives 4, 5, 10; Goals L31, L33–34) and `implementation-readiness-standard.md` (explicit target file allowlist). Dropping them would contradict the approved spec and re-open resolved brainstorm decisions.
*   ***Proposed Edit:***
    *   Location: None.
    *   Change: No change; retained as explicitly documented trade-offs.
