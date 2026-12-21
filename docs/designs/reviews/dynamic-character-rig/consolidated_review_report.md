# Consolidated Review Report: Dynamic Character Rig

**Target:** `docs/designs/dynamic-character-rig.md`  
**Pipeline:** Uninterrupted Full Flow (Stages 5 → 6 → 7 → 8 → 9)  
**Stage Reports:**
- Stage 5: [zoom_out_report.md](file:///Users/ntsd/git/hotcode/zerostory/docs/designs/reviews/dynamic-character-rig/zoom_out_report.md)
- Stage 6: [comprehension_report.md](file:///Users/ntsd/git/hotcode/zerostory/docs/designs/reviews/dynamic-character-rig/comprehension_report.md)
- Stage 7: [critic_report.md](file:///Users/ntsd/git/hotcode/zerostory/docs/designs/reviews/dynamic-character-rig/critic_report.md)
- Stage 8: [intermediate_zoom_out_report.md](file:///Users/ntsd/git/hotcode/zerostory/docs/designs/reviews/dynamic-character-rig/intermediate_zoom_out_report.md)
- Stage 9: [implementation_readiness_report.md](file:///Users/ntsd/git/hotcode/zerostory/docs/designs/reviews/dynamic-character-rig/implementation_readiness_report.md)

---

## Prioritized Action Items

### 🔴 Blockers

1. **Specify the compiled manifest & engine boundary (`GlobalAvatarConfig`, `AvatarAssetManifest`, `source-loader.ts`, `chunk-loader.ts`, `bundle-loader.ts`)**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `### 1. Pack Format (assets/avatars/pack.json v2)`, `### 3. Deterministic Resolution Algorithm (@zerostory/engine)`, `## Rollout Plan` (`"Implement resolveAvatarRig() in @zerostory/engine"`).
   - **Action:** Define compiled v2 `AvatarAssetManifest` and `GlobalAvatarConfig` schemas so `@zerostory/engine` reads compiled manifests rather than raw source files. Explicitly specify updates to `packages/compiler/src/source-loader.ts` (preserve `avatar.rules`), `packages/engine/src/chunk-loader.ts` (`assertAvatarAssetManifest` accepting v2 packs without `entries`), `packages/harness/src/bundle-loader.ts` (`WorldBundleData`), and how `v1` `moodRules`/`ageStages`/`endingCategory` coexist or migrate.

2. **Resolve all Open Questions (Zero-Decision Rule) & fix SVG `var(--rig-*)` incompatibility**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `### 4. Rendering & Color Tinting (apps/web & Result Card)` (`"Render a positioned .avatar-rig container with stacked <img class=\"avatar-layer\"> (or inline <svg> when SVG recoloring is enabled)"`, `"Replace CSS custom properties (var(--rig-primary), var(--rig-eye))"`), `## Open Questions`.
   - **Action:** Close both open questions before implementation. Because `packages/compiler/src/media/svg-sanitizer.ts` strips `style` attributes and `apps/web/src/main.ts` / `card-renderer.ts` load SVGs via `fetch()` → `Blob` → `new Image()`, `var(--rig-*)` cannot resolve inside `<img>` or Canvas 2D. Either mandate build/render-time token substitution into sanitized SVG `Blob` URLs (eliminating inline `<svg>` XSS risks) or defer runtime color tinting to v2.1 and use `variants` / overlay layers. Also commit to either strict `zerostory validate` warnings or a defined `variant` fallback chain.

3. **Add `## Alternatives Considered` and `## Risks & Mitigations` sections (`feature-spec-standard.md`)**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `## Why Move Beyond DiceBear`, `## Non-Goals`, and document-level structure (lines 1–228).
   - **Action:** Add `## Alternatives Considered` (evaluating at least 2–3 architectural alternatives such as build-time pre-composited sprite matrices, flat v1 pack extensions, or SVG-only `<use>` sheets, with concrete rejection reasons) and `## Risks & Mitigations` (covering missing/404 asset fallback, HTTP fan-out limits, XSS/path-traversal validation, and the `20 KB` gzipped `app.js` ceiling), scoped to the minimal core design.

4. **Define exact file boundaries (`Create`/`Modify`) and a per-phase Test & Verification Plan**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `## Rollout Plan` (Phases 1–5).
   - **Action:** List exact repository-relative file paths for every phase (including `packages/schema/src/world.ts`, `packages/compiler/src/source-loader.ts`, `packages/engine/src/chunk-loader.ts`, `packages/engine/src/session.ts`, `packages/harness/src/bundle-loader.ts`, `packages/harness/src/static-validator.ts`, `apps/web/src/main.ts`, `apps/web/src/card-renderer.ts`, `apps/web/src/styles.css`). Add unit, integration, and `apps/web` `20 KB` gzipped budget verification checkpoints per phase.

---

### 🟡 Majors

5. **Cut speculative scope (`tags`, `frames[]`, `blink`, per-part overrides, and raster `<canvas>` tinting) from initial rollout**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `## Goals` (#4, #5), `#### Key Schema Fields (@zerostory/schema)` (`"tags?"`, `"frames?"`, `"blink?"`, `"width?, height?, format?, pixelated?"`), `### 4. Rendering & Color Tinting` (`"Optional tiny offscreen <canvas> multiply/palette-swap pass"`).
   - **Action:** Defer `tags?` (zero consumers), `frames[]` (no FPS/duration field and incompatible with CSS `steps()` across separate `<img>` files), `blink`/`blinkIntervalMs` (requires JS timers), per-part size/format overrides (contradicts uniform `canvas` assumption), and runtime raster `<canvas>` tinting (muddy multiply vs. missing palette-swap keys, CORS tainting, bitmap cache). Ship static `z`-ordered compositing first.

6. **Clarify `anchorFrom` coordinate space and hierarchical `motion` propagation**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `### 1. Pack Format` (`"anchorFrom?"`, `"anchors?"`), `### 3. Deterministic Resolution Algorithm` (`"Resolve anchor offsets ([x, y]) by looking up parentResolvedPart.anchors?.[slot.id]"`), `### 4. Rendering & Color Tinting` (`"stacked <img class=\"avatar-layer\">"`).
   - **Action:** Define whether `anchors` are cumulative or canvas-space coordinates, whether `[x, y]` is top-left or center origin, and what happens if an `anchorFrom` parent slot is omitted (`optional: true` or hidden). Resolve the flat-DOM vs. `anchorFrom` motion conflict (either defer per-slot `motion` on parent slots or group `anchorFrom` children).

7. **Fix `colorOverrides` scope, dead `defaultMood`, and rule-cascading / sort-order inconsistencies**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `### 2. Reactive Rules in world.json` (`"defaultMood": "neutral"`, `"slot": "fx", "colorOverrides": { "primary": "#6B9B6E" }`), `### 3. Deterministic Resolution Algorithm` (`"Sort matching rules by priority ascending (so higher priority wins last)"`, `"the highest-priority matching rule sets part, variant, and/or motion"`).
   - **Action:** Remove dead `defaultMood` (or define how it maps into rules), drop `colorOverrides` from slot rules (or separate global vs. slot color rules), define field-level cascading (`part`, `variant`, `motion` merged independently so a `variant` rule doesn't clobber an equipped `part`), and align priority sorting with `packages/engine/src/avatar-resolver.ts` (descending `priority` with declaration-index tie-breaker).

8. **Align `card-renderer.ts` scaling and async asset readiness**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `### 4. Rendering & Color Tinting` (`"Reuse the exact same ResolvedAvatarLayer[] draw list to composite the character onto Canvas 2D in z order"`).
   - **Action:** Specify the updated `renderResultCardPng` signature for v1 + v2 compatibility, how `pack.canvas` coordinates scale into the circular `168x168` avatar slot in `apps/web/src/card-renderer.ts`, `crossOrigin="anonymous"` / same-origin requirements, and async `img.decode()` readiness before Canvas 2D drawing.

9. **Remove speculative Phase 5 (`PixelLab` CLI) and decouple/fix Phase 4 Studio route**
   - **Citation:** `docs/designs/dynamic-character-rig.md` — `## Rollout Plan` (Phases 4 & 5: `"/projects/[slug]/recipe"`, `"once the PixelLab API contract is finalized"`).
   - **Action:** Move Phase 5 out of the actionable Rollout Plan (external API is unfinalized). Decouple Studio UI editing into a follow-up or update the target route/component details cleanly.

10. **Define unfamiliar project terms (`PredicateSchema`, `axes`, `Dossier`, `PixelLab`) and calibrate unverified claims**
    - **Citation:** `docs/designs/dynamic-character-rig.md` — `## Summary` (`"tiny (<2 KB gzipped)"`, `"works identically"`), `### 3. Deterministic Resolution Algorithm` (`"This function is pure and deterministic — identical outputs..."`), `### 4. Rendering & Color Tinting` (`"HUD & Dossier"`), `### 5. Authoring Workflow` (`"axes"`).
    - **Action:** Add brief inline definitions or links for `PredicateSchema`, `axes`, `Dossier`, and `PixelLab`; frame `<2 KB gzipped` and cross-surface parity as target requirements rather than verified facts.

---

### 🟢 Nits

11. **Reuse `SeededRNG` / `deriveAvatarSeed`:** Replace `hash(seed, "color", channel)` in Section 3 with `@zerostory/engine`'s existing `deriveAvatarSeed` + `SeededRNG` (or an explicit FNV-1a helper).
12. **Fix `"__none__"` sentinel vs. `EntityIdSchema`:** `EntityIdSchema` rejects leading underscores; use `hide: true` or an explicit `z.union([z.literal("__none__"), EntityIdSchema])`, and define `HexColorSchema`.
13. **Document `schemaVersion: 1` adapter:** Briefly state how v1 `entries` packs map to a single-layer `ResolvedAvatarLayer[]` fallback.
14. **Tighten prose & formatting:** Standardize `"seeded hash"` vs. `"Deterministic PRNG"`, remove `"Zero-bloat"` / `"expressive"` / `"tiny"` filler, replace slash lists (`previewer/editor`, `stats/items/flags`), and add an explicit `## Problem Statement` heading if aligning strictly to `feature-spec-standard.md`.

---

## Traceability Matrix

| Consolidated Item | Source Stage Findings |
| :--- | :--- |
| **#1 Compiled manifest & engine boundary** | Stage 5 Zoom-Out #1; Stage 8 #1; Stage 9 Codebase #3, #4 |
| **#2 Open Questions & SVG `var(--rig-*)` fix** | Stage 7 Design #3; Stage 8 #2; Stage 9 Readiness #1; Stage 9 Codebase #1, #2; Stage 9 Style #4 |
| **#3 Missing `Alternatives` & `Risks` sections** | Stage 7 Design #1, #2; Stage 7 Structural #1, #2; Stage 8 #5 |
| **#4 File boundaries & Test Plan** | Stage 9 Readiness #2, #3; Stage 9 Codebase #1, #7 |
| **#5 Cut speculative scope (`tags`, `frames`, `blink`, raster tint)** | Stage 5 Zoom-Out #2, #3; Stage 5 Catalyst #1; Stage 6 #2; Stage 7 Design #6, #8, #9, #11; Stage 8 #2 |
| **#6 `anchorFrom` math & hierarchical motion** | Stage 5 Catalyst #2; Stage 6 #1; Stage 7 Design #4; Stage 9 Readiness #4 |
| **#7 `colorOverrides`, `defaultMood`, sort & cascade** | Stage 5 Zoom-Out #3, #6; Stage 6 #2, #4; Stage 7 Design #5; Stage 8 #3 |
| **#8 `card-renderer.ts` scaling & async decode** | Stage 7 Design #7, #8; Stage 9 Readiness #6; Stage 9 Codebase #6 |
| **#9 Remove Phase 5 & decouple Phase 4** | Stage 5 Zoom-Out #4; Stage 8 #4; Stage 9 Readiness #7; Stage 9 Style #5 |
| **#10 Define terms & calibrate claims** | Stage 6 #3, #5; Stage 7 Style #1, #3; Stage 9 Style #4 |
| **#11 Reuse `SeededRNG` / `deriveAvatarSeed`** | Stage 5 Zoom-Out #5; Stage 7 Style #2; Stage 8 #6; Stage 9 Readiness #5; Stage 9 Codebase #5 |
| **#12 `"__none__"` vs. `EntityIdSchema` & `HexColorSchema`** | Stage 9 Codebase #8 |
| **#13 `v1` fallback adapter** | Stage 6 #5; Stage 7 Design #10; Stage 8 #1; Stage 9 Readiness #5 |
| **#14 Prose & structural polish** | Stage 7 Structural #3; Stage 7 Style Nits #1–3; Stage 9 Style #1–3 |
