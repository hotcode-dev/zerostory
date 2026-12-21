# Stage 9: Implementation Readiness Test

Target: `docs/designs/dynamic-character-rig.md` (`DetailedRange`: lines 229..250, with full-file context)  
Reviewers: `egm-implementation-readiness`, `egm-codebase-details`, `egm-style`

---

## Implementation Readiness Reviewer (`egm-implementation-readiness`)

**Verdict:** **FAIL** — The Rollout Plan (`lines 229–238`) and Open Questions (`lines 242–249`) do not meet the Implementation Readiness Standard. An engineer unfamiliar with the codebase cannot execute this plan without making independent architectural and design decisions, guessing file boundaries, or defining missing test/verification criteria.

### Blockers

1. **[Blocker] Unresolved Design Decisions in `Open Questions` (`lines 242–249`)**
   - Violates the Zero-Decision Rule by leaving two core design choices open to the implementer: SVG color channel mechanism (`var(--rig-primary)` vs. build-time token substitution) and `variant` fallback ordering vs. strict `zerostory validate` warning.
2. **[Blocker] Missing Target Scope & File Boundary (`Rollout Plan`, `lines 229–238`)**
   - Only `packages/schema/src/avatar.ts` and `packages/compiler/src/media/asset-bundler.ts` are specified as exact repository-relative file paths; Phases 1–5 otherwise reference package names, app names, or route paths.
3. **[Blocker] Missing Test Plan and Per-Phase Verification Checkpoints (`Rollout Plan`, `lines 229–238`)**
   - No unit, integration, edge-case test specifications, or per-phase build/test checkpoints exist.

### Majors

4. **[Major] Underspecified Schema Contracts & Anchor Coordinate Semantics (`Phase 1`, `lines 231–232`; `Key Schema Fields`, `lines 98–118`; `Reactive Rules`, `lines 121–162`)** — Anchor composition along `anchorFrom` chains vs. canvas space, `priority` default & tie-breaking, `world.json` schema file location, and unused `tags`.
5. **[Major] Non-Actionable Steps in `Phase 2 — Pure Resolver & Compiler` (`line 233`; `lines 166–185`)** — Unspecified `hash()` function, asset bundler output/rewriting contract, and `v1` fallback branching.
6. **[Major] Non-Actionable Steps in `Phase 3 — Runtime Compositor & Result Card` (`line 234`; `lines 189–201`)** — Unspecified `multiply` vs. `palette-swap` algorithm, motion/blink keyframes & durations, and async image preloading in `card-renderer.ts`.
7. **[Major] Non-Actionable Steps & External Dependency in `Phase 4` and `Phase 5` (`lines 235–237`)** — No component/persistence spec for Phase 4; Phase 5 depends on an unfinalized external API.

### Nits

8. **[Nit] Mixed-Format Per-Part Overrides (`lines 47, 118`)** — Clarify how per-part `width`/`height`/`format`/`pixelated` overrides work across DOM and Canvas 2D.

---

## Codebase Details Reviewer (`egm-codebase-details`)

**Verdict:** **Fail** (3 Blockers, 4 Majors, 1 Nit).

### Blockers

1. **Missing Target Scope & File Boundary, Unresolved Open Questions, and No Test Plan** — Missing exact file paths for `packages/schema/src/world.ts`, `packages/compiler/src/source-loader.ts`, `packages/engine/src/chunk-loader.ts`, `packages/engine/src/session.ts`, `packages/harness/src/bundle-loader.ts`, `apps/web/src/main.ts`, `apps/web/src/card-renderer.ts`, `apps/web/src/styles.css`, and `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte`.
2. **SVG `var(--rig-*)` Custom Properties Contradict `svg-sanitizer.ts` and `card-renderer.ts`** — `svg-sanitizer.ts` strips `style` attributes, and `main.ts` / `card-renderer.ts` load avatars via `fetch()` → `Blob` → `new Image()`, which runs in an isolated document and cannot resolve page CSS custom properties (`var(--rig-*)`).
3. **Compiler & Runtime Contracts (`source-loader.ts` & `chunk-loader.ts`) Reject v2 Packs and Strip `avatar.rules`** — `source-loader.ts` constructs `draftGlobal.avatar` with only `{ moodRules, ageStages?, defaultMood }`, `chunk-loader.ts` (`assertAvatarAssetManifest`) throws if `raw.entries` is not a record, and `bundle-loader.ts` (`loadWorldBundleFromDir`) does not load `manifest.avatarPack` into `WorldBundleData`.

### Majors

4. **`world.json` `avatar.rules` vs. Existing `AvatarConfigSchema` (`moodRules`)** — Unspecified how `AvatarConfigSchema` accommodates both `moodRules` (v1) and `rules` (v2).
5. **Unspecified Deterministic Hash Function & Missed Reuse of `deriveAvatarSeed` / `SeededRNG`** — No `hash()` helper exists in `@zerostory/engine`; reuse `deriveAvatarSeed` and `SeededRNG`.
6. **`card-renderer.ts` Signature, Circular `168x168` Clipping, and Rig Canvas Scaling** — `renderResultCardPng` takes a single `AvatarCardSource` and draws into a circular `168x168` slot (`AVATAR_SIZE = 168`); scaling of `pack.canvas` and anchor offsets is unspecified.
7. **20 KB Gzipped `app.js` Budget Checkpoint Missing from Phase 3** — `apps/web/build.ts` enforces `MAX_SHELL_GZIP_BYTES = 20 * 1024`; no checkpoint verifies this budget.

### Nits

8. **Schema Type Details (`EntityIdSchema`, `HexColor`, `"__none__"` Sentinel)** — `EntityIdSchema` (`/^[a-z0-9][a-z0-9_-]{0,63}$/`) rejects `"__none__"`, and no `HexColorSchema` exists yet in `@zerostory/schema`.

---

## Stage 9 Copy-Edit Audit (`egm-style`)

1. **Nit (`## Rollout Plan`, Phase 3):** Improve grammatical parallelism in `"Render stacked .avatar-rig layers, CSS motion presets, optional blink swap, and Canvas 2D compositing in apps/web."`
2. **Nit (`## Rollout Plan`, Phase 4):** Replace `"watch the character update live"` and slash-separated lists (`previewer/editor`, `stats/items/flags`).
3. **Nit (`## Rollout Plan`, Phase 2):** Replace `"bundle/sanitize"` with `"bundle and sanitize"`.
4. **Minor (`## Open Questions`, Bullet 1):** Remove tentative `(Likely ...)` parenthetical hedge from an unresolved question and clarify `"works identically"` baseline.
5. **Nit (`## Rollout Plan`, Phase 5):** Explicitly mark Phase 5 as deferred/out of scope for initial rollout.
