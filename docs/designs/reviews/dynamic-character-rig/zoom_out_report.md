# Stage 5: Initial Zoom Out Review

Target: `docs/designs/dynamic-character-rig.md`  
Reviewers: `egm-zoom-out` (`zoom-out-standard.md`), `egm-inventive-catalyst` (`Mode: REVIEW`)

---

## Zoom-Out Reviewer (`egm-zoom-out`)

**Context Sufficiency:** Pass. The document clearly states the objective (replacing the humanoid-only, mood-only avatar system with a data-driven layered character rig) and motivation (`Why Move Beyond DiceBear`).

### Findings

#### 1. [Blocker] Missing Compiled Manifest & Engine Boundary (`GlobalAvatarConfig` / `AvatarAssetManifest`)
- **Affected Scope:** `Architecture -> 1. Pack Format`, `3. Deterministic Resolution Algorithm`, `Rollout Plan -> Phase 1 & Phase 2`
- **Simplicity Rationale:** ZeroStory enforces a strict source-vs-compiled boundary: `packages/compiler` compiles `world.json` into `GlobalChunkSchema` (`packages/schema/src/world.ts`) and compiles `assets/avatars/pack.json` (`AvatarPackManifestSchema`) into `AvatarAssetManifestSchema` (`packages/schema/src/avatar.ts`) via `packages/compiler/src/media/asset-bundler.ts`. `@zerostory/engine` (`packages/engine/src/avatar-resolver.ts`) **only** reads compiled `GlobalAvatarConfig` and `AvatarAssetManifest`, never raw source manifests.
  - The design omits the compiled v2 `AvatarAssetManifest` (which must carry `bytes`, `sha256`, `width`, `height`, `format`, `pixelated` per asset) and `GlobalAvatarConfig` schema updates.
  - It also omits how `endingCategory` (`"death"`, `"rescue"`, `"secret"` — currently mapped in `resolveAvatarMood` in `avatar-resolver.ts`) and existing `moodRules` / `ageStages` in `world.json` map to or coexist with the new `rules[]` model.

#### 2. [Major] Speculative Features & YAGNI Bloat (`tags`, `frames[]`, `blink`, `motion`, per-part overrides)
- **Affected Scope:** `Goals (#5)`, `Architecture -> 1. Pack Format (Key Schema Fields)`, `4. Rendering & Color Tinting`
- **Simplicity Rationale:**
  - **`tags?` on `PartDef`:** `"optional metadata tags (e.g., ["feline", "elder"]) for filtering/compatibility"` has zero consumers in the proposed resolution algorithm, rule schema, or validator.
  - **Overlapping animation systems (`frames[]`, `blink`/`blinkIntervalMs`, `motion`):** Shipping `frames[]` (multi-frame sprite stepper), a separate `blink` + `blinkIntervalMs` timer, AND 5 CSS `motion` presets (`breathe | bob | wag | tremble | pulse`) with `prefers-reduced-motion` handling in `apps/web` (which has a strict `< 20 KB` gzipped `app.js` budget) is premature complexity. No talk/idle state machine exists to drive `frames[]`. Start with static layered compositing (and at most CSS `motion` presets if needed); defer `frames[]` and `blink` until a concrete world requires them.
  - **Per-part `width?`, `height?`, `format?`, `pixelated?` overrides:** Contradicts the pack-level `canvas` coordinate space used by `anchors` and complicates DOM and Canvas 2D compositing without a demonstrated use case.

#### 3. [Major] Over-Engineered Color Tinting Pipeline & Leaky `colorOverrides` Rule
- **Affected Scope:** `Architecture -> 1. Pack Format`, `2. Reactive Rules`, `4. Rendering & Color Tinting`, `Open Questions (#1)`
- **Simplicity Rationale:**
  - Proposing both SVG CSS-variable/token substitution AND an offscreen `<canvas>` `"multiply/palette-swap pass cached per (partPath, colorHex)"` for raster pixel art is over-engineered:
    1. A multiply pass tints outlines/shading muddily unless sprites are authored in grayscale.
    2. A palette-swap pass requires source palette keys that do not exist in the proposed `pack.json` v2 schema.
    3. `Open Questions` itself notes that CSS custom properties (`var(--rig-primary)`) do not work cleanly in `apps/web/src/card-renderer.ts` (Canvas 2D).
  - Additionally, in `2. Reactive Rules`, the `fx` rule (`"slot": "fx", "colorOverrides": { "primary": "#6B9B6E" }`) has no `part` and mutates a pack-wide channel (`primary`, used by `body`) while being attached to an unrelated `fx` slot. If palette tinting is kept at all for v1, defer raster canvas tinting and separate global color rules from slot-layer rules (or use `variants` / overlay `fx` layers).

#### 4. [Major] Speculative Phase 5 (Unfinalized External API) & Legacy Route in Phase 4
- **Affected Scope:** `Rollout Plan -> Phase 4 & Phase 5`
- **Simplicity Rationale:**
  - Phase 5 (`zerostory generate avatar-parts` `"once the PixelLab API contract is finalized"`) is pure YAGNI—do not design or schedule CLI generators around an unfinalized external API.
  - Phase 4 references `/projects/[slug]/recipe`, whereas `README.md` documents `recipe.json` as legacy (exit code 2). Studio tooling should be decoupled or scoped to the current Studio routes after the core rig ships.

#### 5. [Nit] Reinventing Seeded Hashing Instead of Reusing `SeededRNG` / `deriveAvatarSeed`
- **Affected Scope:** `Architecture -> 3. Deterministic Resolution Algorithm` (`"using a seeded hash (hash(seed, 'color', channel))"`)
- **Simplicity Rationale:** `@zerostory/engine` already provides `SeededRNG` (`packages/engine/src/rng.ts`) and `deriveAvatarSeed` (`packages/engine/src/avatar-resolver.ts`). Reuse existing engine PRNG primitives rather than introducing an unspecified hash function.

#### 6. [Nit] Priority Sort Order Inconsistency
- **Affected Scope:** `Architecture -> 3. Deterministic Resolution Algorithm` (`"Sort matching rules by priority ascending (so higher priority wins last)."`)
- **Simplicity Rationale:** Existing `resolveAvatarMood` in `packages/engine/src/avatar-resolver.ts` sorts `priority` descending (`b.rule.priority - a.rule.priority || a.index - b.index`) with declaration-index tie-breaking. Sorting ascending without a tie-breaker is inconsistent with the rest of the engine and causes `stack: true` layers to append lower-priority layers on top of higher-priority ones.

---

## Inventive Catalyst (`egm-inventive-catalyst`, Mode: REVIEW)

#### 1. Authoring Separate Frame Files vs. Pure-CSS `steps()` Runtime Animation
- **Severity:** Major
- **Affected Scope:** `1. Pack Format (assets/avatars/pack.json v2)` (`frames?`, `blink?`) & `4. Rendering & Color Tinting`
- **False Compromise:** The design specifies `frames?` as `"optional sprite frame paths for steps() / timed idle animation"` and `blink?` as `"optional blink frame path"`, while committing to stacked `<img class="avatar-layer">` DOM elements, a `"<2 KB gzipped"` runtime, and `"composite-only transform/opacity keyframes"`. CSS `steps()` cannot animate across separate `<img>` `src` file paths; swapping `img.src` in JS requires runtime timers, preloading, and risks decode flicker.
- **Proposed Resolution:** **Preliminary Action** — During `packages/compiler/src/media/asset-bundler.ts` bundling, stitch `frames[]` into a single horizontal sprite strip (or animated WebP) so the runtime can animate via pure CSS `steps()` on a single asset with zero JS frame-swap timers.
- **Secondary Liabilities:** Adds build-time image-stitching logic to `asset-bundler.ts` and requires `card-renderer.ts` to crop frame 0 (`sx, sy, sw, sh`) when compositing the `1080x1920` result card.

#### 2. Flat Z-Order Layering vs. Hierarchical `anchorFrom` Motion Propagation
- **Severity:** Major
- **Affected Scope:** `1. Pack Format` (`slots[]`, `anchorFrom`), `3. Deterministic Resolution Algorithm` (Step 3), & `4. Rendering & Color Tinting`
- **False Compromise:** The design flattens all resolved parts into a single `z`-sorted `ResolvedAvatarLayer[]` list (`"Render a positioned .avatar-rig container with stacked <img class='avatar-layer'>"`) while also defining `anchorFrom` parent-child chains (`body` -> `head` -> `ears`/`eyes`) and per-slot `motion` (`"body", "z": 20, "motion": "breathe"`). In a flat DOM stack, a CSS `transform` animation on `body` will not propagate to `head` or `weapon`, causing anchored parts to detach visually during motion; conversely, nesting DOM elements for transform inheritance creates CSS stacking contexts that break arbitrary `z`-order interleaving.
- **Proposed Resolution:** **Extraction / Segmentation** — Separate motion/transform groups from paint `z`-order: either apply shared motion classes at a synchronized group/wrapper level (or via shared CSS custom-property transform offsets) while keeping `z`-ordered layers flat, or compute hierarchical transforms in the `ResolvedAvatarLayer` / Canvas pass.
- **Secondary Liabilities:** Synchronizing CSS transform offsets across sibling layers increases CSS/compositor complexity; alternatively, computing transforms in JS/Canvas trades away pure-CSS animation on DOM `<img>` layers.

#### 3. Tight Coupling Between `world.json` Rules and `pack.json` Asset IDs
- **Severity:** Nit
- **Affected Scope:** `2. Reactive Rules in world.json` & `5. Authoring Workflow`
- **False Compromise:** `world.json` directly hardcodes `pack.json` internal `slot`, `part`, and `variant` identifiers (`"slot": "weapon", "part": "iron_sword"`, `"slot": "injury", "part": "scratches"`). This couples game-state logic to a single visual pack's anatomy and filenames, preventing pack swapping (e.g., `forest-creatures` to `robots`) without rewriting `world.json`.
- **Proposed Resolution:** **Intermediary** — Decouple `world.json` predicates from `pack.json` bindings by having `world.json` emit semantic state tags (e.g., `armed:iron_sword`, `wounded:heavy`), and having `pack.json` declare how its slots/parts/variants bind to those semantic tags.
- **Secondary Liabilities:** Introduces an extra mapping indirection for authors to maintain and requires `zerostory validate` to check semantic tag contracts across both files.
