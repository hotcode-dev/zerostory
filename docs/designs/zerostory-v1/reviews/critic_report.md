# Stage 7: Critic Review Report (Re-audit, `FeatureRange`: Lines 1–429)

* **Target:** `docs/designs/zerostory-v1.md` (Lines 1–429)
* **Reviewers:** `egm-design` (`feature-spec-standard.md`), `egm-structural` (`feature-spec-standard.md`), `egm-style`

---

## Blockers

1. **[CR-1] Blocker — Studio Bearer Token Auth Breaks Embedded Report & `9:16` Preview Iframes** *(Design)*
   * **Scope:** Lines 324–335, 404, 419.
   * **Rationale:** `<iframe>` navigations and `apps/web` relative subresource fetches inside `/api/projects/:slug/preview/*` cannot attach `X-ZeroStory-Token`, and SPA token bootstrap is unspecified. Use a one-time `/auth?token=<secret>` → `HttpOnly; SameSite=Strict` cookie exchange on launch.

2. **[CR-2] Blocker — Runtime Soft-Lock When All `Action.condition` Predicates Evaluate to False** *(Design)*
   * **Scope:** Lines 137–144, 245, 253–257.
   * **Rationale:** `StoryletMatcher` filters only on `storylet.condition`. If all actions on a chosen storylet have false `condition` predicates, the player gets 0 choices (hard soft-lock). Require ≥1 eligible action in `StoryletMatcher`, enforce ≥1 unconditional action in Stage 2 validation, and define `DeterministicButtonRouter` handling for ineligible/unknown `actionId`s.

3. **[CR-3] Blocker — Turn Lifecycle Race Between `ChunkLoader` (`loadTrigger`) and `StoryletMatcher`** *(Design)*
   * **Scope:** Lines 229, 250–256.
   * **Rationale:** Running `StoryletMatcher` before awaiting newly triggered chunks on `phase` transitions causes 0 matches and premature `fallbackEndingId`. Mandate turn order: (1) `applyEffects` → (2) `EndingEvaluator` → (3) `await ensureChunksForState(nextState)` → (4) `StoryletMatcher`, plus rollback to previous locale on failed mid-run language switch.

---

## Majors

4. **[CR-4] Major — Stage 5 Thai Unicode `>=50%` Gate Causes False Failures on Short/Tokenized Keys** *(Design)*
   * **Scope:** Lines 294, 417.
   * **Rationale:** Strip `{{...}}`, digits, whitespace, and punctuation before computing the Thai ratio; require `>=1` Thai char on short labels and `>=50%` on stripped prose keys.

5. **[CR-5] Major — Stage 4 Bridge Storylets Unverified & Unsatisfiable/Shadowed Endings Waste 5 Rounds** *(Design)*
   * **Scope:** Lines 282–290, 310–311.
   * **Rationale:** Route Stage 4 bridge storylets through Stage 2's inner gate + checkpointing, and add a Stage 1 static `Ending` sanity check (stat bounds vs `[min, max]` and shadowed higher-priority triggers).

6. **[CR-6] Major — Stage 2 Checkpoint Key Invalidates All Storylets on SVG Brief / Ending Epilogue Edits** *(Design)*
   * **Scope:** Lines 69, 304–307.
   * **Rationale:** Hash only the structural Stage 2 dependency slice of `WorldBible` (stats, axes, flags, items, phases, `bgTag` IDs — excluding SVG briefs and ending epilogues) into the Stage 2 cache key.

7. **[CR-7] Major — Compute & Token Economics Underestimated by ~3–4x** *(Design)*
   * **Scope:** Lines 303, 324–327.
   * **Rationale:** 150 Stage 2 calls × 3k–6k prefix tokens = 450k–900k prompt tokens alone (~800k–1.3M total nominal; ~2M–3M worst-case). Separate prefix-cacheable prompt tokens from uncached completion tokens and add an optional token/call cap in `ProviderConfig`.

8. **[CR-8] Major — SVG Attribute Allowlist Gaps & `900x1600` → `1080x1920` Canvas Blur** *(Design)*
   * **Scope:** Lines 320, 404, 416.
   * **Rationale:** Ban `style`, `xlink:href`, external `url(...)`, and XML entity expansion (`processEntities: false`), and normalize SVGs directly to `1080x1920` for 1:1 Canvas rasterization.

9. **[CR-9] Major — Linux/DGX Spark Playwright Cannot Verify iOS Safari System Thai Fonts** *(Design)*
   * **Scope:** Lines 29, 299, 409, 416.
   * **Rationale:** Document host Thai font package prerequisites (e.g., `fonts-noto-core` / `fonts-thai-tlwg`) for Linux Playwright runs and classify real-device iOS Safari verification as a manual pre-publish gate.

10. **[CR-10] Major — Predicate Operator Count Mismatch (8 Stated vs. 7 Listed) & Optional `cmp.id` Loophole** *(Structural + Design + Style)*
    * **Scope:** Lines 107, 112–119, 414.
    * **Rationale:** Split `phase` into `{ op: "cmp_phase"; cmp: CmpOp; value: number }` and make `id: string` required on `stat`/`axis` comparisons — brings `Predicate` to 8 operators and closes the missing-`id` JSON Schema loophole.

11. **[CR-11] Major — Calibrate Unqualified Claims, Undefined `SystemOne`/`Jev` Jargon, and Dense Run-On Bullets** *(Style)*
    * **Scope:** Lines 13, 21, 24, 57, 107, 250–251, 343, 350, 423.
    * **Rationale:** Calibrate crash/bounce-rate and "guarantee" statements, replace `WasmSystemOneRouter`/`JevSystemOneRouter` with plain names (or define them), and break up 60–120 word sentences/bullets.

---

## Nits

12. **[CR-12] Nit — Naming, Casing, Manifest Summary & Style Polish** *(Structural + Design + Style)*
    * **Scope:** Lines 11, 13, 19, 24, 29, 31, 33, 57, 63, 68, 96, 112, 217, 226, 251, 288, 303–304, 311, 313, 374, 386, 391–392, 406, 414, 418.
    * **Rationale:** Standardize `Predicate` (vs `PredicateAST`), `bgTag` (vs `bg_tag`), `<slug>` (vs `<worldSlug>`), `<100 KB` (vs `~100 KB`), list `initialChunkId` in `manifest.json` summary, remove hardcoded `"reckless"` axis from harness, and trim minor filler words.
