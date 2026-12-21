# Stage 8: Intermediate Zoom Out Review

Target: `/Users/ntsd/git/hotcode/zerostory/docs/designs/dynamic-character-rig.md`  
Inputs Reviewed: `zoom_out_report.md` (Stage 5), `comprehension_report.md` (Stage 6), `critic_report.md` (Stage 7)

**Context Sufficiency:** Pass. The objective (replacing the humanoid-only, mood-only avatar system with a data-driven layered character rig) and motivation (`Why Move Beyond DiceBear`) are clear.

---

## Findings

### 1. [Blocker] Missing Compiled Manifest & Engine Boundary (`GlobalAvatarConfig` / `AvatarAssetManifest`)
- **Affected Scope:** `Architecture -> 1. Pack Format`, `3. Deterministic Resolution Algorithm`, `Rollout Plan -> Phase 1 & Phase 2`
- **Simplicity Rationale:** ZeroStory enforces a strict source-vs-compiled boundary in `packages/schema/src/avatar.ts` and `packages/engine/src/avatar-resolver.ts`: `AvatarConfigSchema` and `AvatarPackManifestSchema` are source schemas, while `@zerostory/engine` **only** reads compiled `GlobalAvatarConfig` and `AvatarAssetManifest` (which carry `bytes`, `sha256`, `width`, `height`, `format`, `pixelated`).
  - The design has `resolveAvatarRig()` consume raw `rigPack` / `rules` directly, omitting the compiled v2 `AvatarAssetManifest` and `GlobalAvatarConfig` schemas.
  - It also leaves `endingCategory` (`"death"`, `"rescue"`, `"secret"` in `resolveAvatarMood`) and existing `moodRules` / `ageStages` migration undefined, as well as how `v1` `AvatarAssetManifest` entries adapt to `ResolvedAvatarLayer[]` (also noted in Critic Nit #10).

### 2. [Major] Scope Creep Implied by Critic & Comprehension Fixes for Speculative Features
- **Affected Scope:** `Goals (#5)`, `Architecture -> 1. Pack Format` (`tags?`, `frames?`, `blink?`, `blinkIntervalMs?`, `motion?`, per-part `width?`/`height?`/`format?`/`pixelated?`), `4. Rendering & Color Tinting`, `Open Questions (#1)`; Critic Findings #3, #4, #6, #8, #11; Comprehension Findings #1, #2
- **Simplicity Rationale:** Several Stage 6/7 findings propose hardening speculative features instead of cutting them, which would bloat the `<2 KB gzipped` runtime budget and `asset-bundler.ts`:
  - **Color Tinting & Inline SVG XSS (`Critic #3, #6, #11`):** Critic recommends adding SVG sanitization, `#RRGGBB` CSS-injection validation, a `colorKey` palette map for pixel art, `crossOrigin="anonymous"` CORS handling, and an LRU cache (max 64 entries) for offscreen `<canvas>` bitmaps. This entire surface exists only because the spec proposes inline `<svg>` CSS-variable substitution *and* a raster `<canvas>` `"multiply/palette-swap pass"`. Deferring runtime raster tinting (using `variants` or overlay layers) and keeping SVGs as sanitized `<img>` assets eliminates inline-SVG XSS, canvas tainting, and bitmap caching in one stroke.
  - **Multi-Frame Sprites, Blink Timers & Hierarchical Motion (`Critic #4, #8`, `Comprehension #2`):** Critic recommends nested `.avatar-slot-group` DOM containers + Canvas transform stacks for `anchorFrom` motion inheritance, plus async image preloading/readiness synchronization and sprite-atlas packing. Meanwhile, `tags?`, `frames[]` (which has no FPS/duration field or talk/idle state machine), `blink`/`blinkIntervalMs`, and 5 CSS `motion` presets have no current consumers. Deferring `frames[]`, `blink`, `tags`, and hierarchical `motion`—shipping static `z`-ordered compositing first—avoids nested DOM stacking contexts, timer loops, and sprite-sheet stitching.
  - **Per-Part Size Overrides & Anchor Math (`Comprehension #1`):** Per-part `width?`/`height?`/`format?`/`pixelated?` overrides contradict `"consistent canvas size"` (`5. Authoring Workflow`) and create the anchor-origin ambiguity flagged by Comprehension #1. Enforcing a uniform `canvas` size per pack (layers aligned at `[0, 0]`, or simple `[x, y]` top-left offsets) removes the ambiguity without extra schema fields.

### 3. [Major] Leaky `colorOverrides` Rule Scope, `defaultMood` Dead Config & Sort Inconsistency
- **Affected Scope:** `Architecture -> 2. Reactive Rules in world.json` (`"defaultMood": "neutral"`, `"slot": "fx", "colorOverrides": { "primary": "#6B9B6E" }`), `3. Deterministic Resolution Algorithm`; Comprehension #2, #4; Critic #5
- **Simplicity Rationale:**
  - `"defaultMood": "neutral"` in the `world.json` example is dead configuration—never referenced in `resolveAvatarRig()`.
  - Attaching a pack-wide `"colorOverrides": { "primary": "#6B9B6E" }` to `"slot": "fx"` without a `part` conflates layer selection with global palette state. Rather than adding field-level rule cascading and dual global/slot `colorOverrides` scoping (Critic #5), drop `colorOverrides` from `AvatarLayerRuleSchema` and represent status effects like `"poisoned"` via `fx` overlay parts or `variants`.
  - Rule sorting in Section 3 (`"Sort matching rules by priority ascending"`) contradicts `resolveAvatarMood` in `packages/engine/src/avatar-resolver.ts`, which sorts descending with declaration-index tie-breaking (`b.rule.priority - a.rule.priority || a.index - b.index`). Reuse the existing engine convention.

### 4. [Major] Speculative Phase 5 & Legacy Studio Route in Phase 4
- **Affected Scope:** `Rollout Plan -> Phase 4 & Phase 5` (`"/projects/[slug]/recipe"`, `"zerostory generate avatar-parts ... once the PixelLab API contract is finalized"`)
- **Simplicity Rationale:** Phase 5 schedules a CLI generator for an unfinalized external API (pure YAGNI), and Phase 4 targets `/projects/[slug]/recipe` even though `recipe.json` is legacy. Remove Phase 5 and decouple Studio UI work from the core rig spec.

### 5. [Major] Keep Critic-Required Sections Scoped to the Minimal Core Design
- **Affected Scope:** `Critic (egm-design & egm-structural) #1, #2` (`## Alternatives Considered`, `## Risks & Mitigations`)
- **Simplicity Rationale:** Adding `## Alternatives Considered` and `## Risks & Mitigations` is required by `feature-spec-standard.md`, but they should evaluate only the minimal core architecture (e.g., build-time pre-composited atlas vs. runtime layer stack; asset 404 fallback and HTTP fan-out limits)—not document elaborate mitigations for speculative tinting/animation features that should be cut.

### 6. [Nit] Reinventing Seeded Hashing Instead of Reusing Engine PRNGs
- **Affected Scope:** `Architecture -> 3. Deterministic Resolution Algorithm` (`"using a seeded hash (hash(seed, \"color\", channel))"`)
- **Simplicity Rationale:** `@zerostory/engine` already provides `deriveAvatarSeed` (`packages/engine/src/avatar-resolver.ts`) and `SeededRNG` (`packages/engine/src/rng.ts`). Reuse existing engine primitives instead of introducing a new `hash()` utility.
