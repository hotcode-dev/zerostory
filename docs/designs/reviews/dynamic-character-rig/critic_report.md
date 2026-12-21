# Stage 7: Critic Review

Target: `docs/designs/dynamic-character-rig.md` (`FeatureRange`: lines 1..228)  
Reviewers: `egm-design` (`feature-spec-standard.md`), `egm-structural` (`feature-spec-standard.md`), `egm-style`

---

## Design Critic (`egm-design`)

### Blockers

1. **Severity**: Blocker
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` (Lines 1–228; `## Why Move Beyond DiceBear` and `## Non-Goals`)
   **Finding & Recommendation**: **Standard Compliance Gap — Missing "Alternatives Considered" Evaluation.**
   The Feature Specification Standard mandates an explicit evaluation of alternatives ("proving that other viable designs were considered and rejected for specific, documented reasons"). While `## Why Move Beyond DiceBear` critiques the existing DiceBear generator and `## Non-Goals` mentions Rive/Spine, the spec proposes a single runtime architecture without evaluating viable alternatives for *this* problem—such as: (a) build-time pre-composited sprite matrices/atlases vs. runtime multi-layer DOM/Canvas compositing, (b) SVG-only `<use>` sprite sheets vs. mixed `<img>` + inline `<svg>` + offscreen `<canvas>` pixel tinting, or (c) extending `v1` `pack.json` with flat state keys vs. introducing a z-ordered slot/anchor/rule schema.
   *Recommendation*: Add an `## Alternatives Considered` section documenting at least 2–3 concrete architectural alternatives and the technical/budget/complexity trade-offs that led to rejecting them.

2. **Severity**: Blocker
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` (Lines 1–228)
   **Finding & Recommendation**: **Standard Compliance Gap — Missing "Risks & Limits" / "Risks & Mitigations" Section.**
   The Feature Specification Standard requires the spec to "explicitly call out its own constraints" and "identify potential failure modes, security implications, scalability limits, and how they will be mitigated." Lines 1–228 contain no risks, limits, or failure-mode section. Critical constraints—such as inline SVG XSS, asset load failures, CORS/canvas tainting, HTTP request fan-out, and bundle budget enforcement—are unaddressed.
   *Recommendation*: Add a `## Risks & Mitigations` section covering security, failure modes, performance/network limits, and memory/bundle constraints.

3. **Severity**: Blocker
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `### 4. Rendering & Color Tinting` (Lines 205–211)
   **Finding & Recommendation**: **Unmitigated Security Risk — Inline `<svg>` XSS and CSS Injection.**
   The spec states: `"Render a positioned .avatar-rig container with stacked <img class="avatar-layer"> (or inline <svg> when SVG recoloring is enabled)"` and `"Replace CSS custom properties (var(--rig-primary), var(--rig-eye)) or declared placeholder tokens during bundling/inlining."` Inlining SVG files from third-party or user-authored world packs directly into the DOM without sanitization or strict CSP exposes `apps/web` and `apps/studio` to stored XSS (`<script>`, `onload`/`onerror`, `<foreignObject>`). Additionally, interpolating `colorOverrides` from `world.json` into inline `<svg>` styles without strict hex/color validation risks CSS injection.
   *Recommendation*: Specify mandatory SVG sanitization (stripping scripts, event handlers, `<foreignObject>`, external `href`s) at compile/bundle time or runtime, or keep SVGs isolated in `<img src="data:image/svg+xml;...">` / Blob URLs after token substitution, and enforce strict `#RRGGBB`/`#RRGGBBAA` regex validation on all `colors` and `colorOverrides`.

### Majors

4. **Severity**: Major
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `### 1. Pack Format` & `### 3. Deterministic Resolution Algorithm` (Lines 88, 101, 195, 205–208)
   **Finding & Recommendation**: **Faulty Architectural Assumption — Anchor Coordinate Space and Hierarchical Motion.**
   Section 1 defines `anchors` as `"attachment coordinates in canvas space"`, while Section 3 says `"Resolve anchor offsets ([x, y]) by looking up parentResolvedPart.anchors?.[slot.id]."` These conflict: if both parent and child parts are authored on a `64x64` canvas, translating a child layer by canvas-space `[32, 22]` shifts it off-canvas unless the child has its own origin/pivot or is tightly cropped (which breaks the `"consistent canvas size"` assumption in Section 5). Furthermore, Section 4 renders layers as flat siblings inside `.avatar-rig`. If `body` has `"motion": "breathe"` (CSS `transform`), child slots with `"anchorFrom": "body"` (`head`, `ears`, `weapon`) will not inherit the parent's motion transform, causing detached/floating heads and weapons.
   *Recommendation*: Clarify whether `anchors` are delta offsets or pivot points (with child `origin` coordinates), and either group `anchorFrom` children into nested `.avatar-slot-group` DOM containers (and Canvas transform stacks) or disallow motion on parent slots that have anchored children.

5. **Severity**: Major
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `### 2. Reactive Rules` & `### 3. Deterministic Resolution Algorithm` (Lines 153–158, 185–192)
   **Finding & Recommendation**: **Logical Inconsistency in Rule Merging and `colorOverrides` Scope.**
   - **Global vs. Slot `colorOverrides`**: The `world.json` example defines `"slot": "fx"` with `"colorOverrides": { "primary": "#6B9B6E" }` and no `part`. Section 3 states `"Apply colorOverrides onto the resolved color map"`, which mutates `"primary"` globally (recoloring `body` too) even though the rule targeted `fx`. It is also unspecified how conflicting `colorOverrides` across rules are resolved or whether `slot` is ignored for color-only rules.
   - **Rule Cascade on Non-Stacked Slots**: Line 188–189 states `"the highest-priority matching rule sets part, variant, and/or motion (falling back to the base identity part if a rule only sets variant)."` If a priority-10 rule equips `part: "visor_eyes"` and a priority-100 rule sets `variant: "dead"` (without `part`), the higher-priority rule would discard `visor_eyes` and revert to the base identity part.
   *Recommendation*: Define field-level cascading (e.g., evaluate matching rules in ascending priority order, merging `part`, `variant`, and `motion` independently per slot), and separate global `colorOverrides` from slot-scoped `colorOverrides` (or make `slot` optional on color-only rules).

6. **Severity**: Major
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `### 4. Rendering & Color Tinting` (Lines 212–218)
   **Finding & Recommendation**: **Unmitigated Failure Modes — Pixel Tinting Fidelity & Canvas Tainting.**
   - `"multiply/palette-swap pass"`: A `multiply` blend mode darkens black outlines and tints whites/highlights, which degrades pixel art; true palette swapping requires an indexed palette or source-color mapping that is not present in `pack.json` v2.
   - **Canvas Tainting**: Offscreen `<canvas>` pixel manipulation (`getImageData`) and `card-renderer.ts` export (`toDataURL`/`toBlob`) will throw `SecurityError` if pack assets are served from a CDN/cross-origin without `crossOrigin="anonymous"` and CORS headers.
   *Recommendation*: Specify the exact tinting mechanism (e.g., source-mask/alpha-channel tinting vs. declared `colorKey` palette map) and require `crossOrigin="anonymous"` + same-origin/CORS bundling for `card-renderer.ts` and offscreen `<canvas>` passes.

7. **Severity**: Major
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `### 1. Pack Format` & `### 3. Deterministic Resolution Algorithm` (Lines 85–103, 176–197)
   **Finding & Recommendation**: **Missing Validation and Error-Handling Guarantees.**
   The spec does not define behavior for:
   - Path traversal or invalid URLs in `part.path`, `variants`, `frames`, or `blink`.
   - Missing/404 asset files at runtime (e.g., fallback to base `part.path` if a `variant` or `blink` fails to load, or graceful omission vs. broken image icon).
   - Cycles in `anchorFrom` (e.g., `a -> b -> a`) or `anchorFrom` referencing an `optional: true` slot that resolved to empty/`"__none__"`.
   *Recommendation*: Add compile-time/schema validation rules (`@zerostory/compiler` / `@zerostory/schema`) rejecting cycles, relative `..` paths, and unknown slot/channel references, plus runtime fallback behavior for missing variants/assets.

8. **Severity**: Major
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `## Summary`, `## Goals`, & `### 4. Rendering & Color Tinting` (Lines 11, 18, 205–218)
   **Finding & Recommendation**: **Unbacked Performance/Budget Claims & Network Fan-Out.**
   - The spec asserts `"tiny (<2 KB gzipped) deterministic layer stack"` and `"Keep apps/web app.js under the 20 KB gzipped budget"`, without measuring current `app.js` size or accounting for the full feature surface (v1 fallback, rule evaluation, anchor resolution, offscreen canvas tinting, SVG token replacement, blink timers, and Canvas 2D card rendering).
   - Rendering 11+ slots plus `blink`, `frames[]`, and `stack: true` overlays as separate `<img>` files triggers 15–30+ HTTP requests per character, causing visual pop-in on state transitions and race conditions when `card-renderer.ts` captures the end-of-run card before newly triggered layers finish loading.
   *Recommendation*: Provide a bundle-size budget breakdown, define async image preloading/readiness synchronization for `card-renderer.ts` and `blinkIntervalMs`, and consider build-time sprite-atlas packing or asset preloading for `apps/web`.

### Nits

9. **Severity**: Nit
   **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `### 1. Pack Format` & `### 3. Deterministic Resolution Algorithm` (Lines 96, 176–197)
   **Finding & Recommendation**: **Unused `tags` Field in Resolution Algorithm.**
   `PartDef` includes `"tags?: optional metadata tags (e.g., ["feline", "elder"]) for filtering/compatibility"`, but Section 3's deterministic resolution algorithm never references `tags`. Either specify how `tags` constrain base/rule part selection or defer `tags` to `## Non-Goals` / future work.

10. **Severity**: Nit
    **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `## Goals` (Line 17)
    **Finding & Recommendation**: **Underspecified `v1` Fallback Contract.**
    Goal 6 promises `"Existing flat schemaVersion: 1 assets/avatars/pack.json packs continue to work as a single-layer fallback"`, but Sections 1–4 do not specify how `v1` packs are adapted into `ResolvedAvatarLayer[]` for `apps/web` and `card-renderer.ts`. Add a brief adapter note in Section 3.

11. **Severity**: Nit
    **Affected Scope**: `docs/designs/dynamic-character-rig.md` — `### 4. Rendering & Color Tinting` (Lines 212–213)
    **Finding & Recommendation**: **Unbounded Tinted Bitmap Cache.**
    Caching offscreen `<canvas>` results `"per (partPath, colorHex)"` has no eviction/size bound. If a world uses dynamic `colorOverrides` across many ticks or multiple characters, memory usage grows unboundedly. Specify a simple LRU cap (e.g., max 64 entries) or per-run cache clear.

---

## Structural Validator (`egm-structural`)

### Structure & Hierarchy Summary
- **Heading Hierarchy:** Valid and sequential (`#` → `##` → `###` → `####`), with no skipped heading levels.
- **Formatting:** All JSON code blocks (`lines 48–99`, `133–173`), bullet lists, and numbered lists are well-formed. Horizontal rules (`---`) are used consistently between major `##` sections and `###` architecture subsections (with the minor exception of `## Goals` / `## Non-Goals`, which are grouped together).

### Findings

1. **Severity:** Blocker
   - **Affected Scope:** Document-level (`## Why Move Beyond DiceBear`, lines 33–40; `## Summary`, line 11; `## Non-Goals`, line 27)
   - **Discrepancy Description & Rationale:** Fails **The Alternatives Rule** in `feature-spec-standard.md`. The standard requires a mandatory evaluation of alternatives proving that other viable designs were considered and rejected for concrete technical or scope reasons (complexity, cost, performance, scalability). `## Why Move Beyond DiceBear` only critiques the existing build-time DiceBear generator, while `## Summary` ("No third-party runtime avatar library (no DiceBear, Rive, or Live2D) is required") and `## Non-Goals` ("use Rive/Spine outside ZeroStory if a world needs smooth bone animation") mention alternatives only in passing without a dedicated `## Alternatives Considered` section or documented rejection rationales.

2. **Severity:** Blocker
   - **Affected Scope:** Document-level (missing section across lines 1–228)
   - **Discrepancy Description & Rationale:** Fails **Risks & Limits** in `feature-spec-standard.md`. The specification does not explicitly call out its own constraints, potential failure modes, security implications, or scalability limits along with their mitigations.

3. **Severity:** Nit
   - **Affected Scope:** `## Summary` (lines 7–11) and `## Why Move Beyond DiceBear` (lines 33–40)
   - **Discrepancy Description & Rationale:** `feature-spec-standard.md` lists **Problem Statement** as a standard section. While the business/technical problem is conveyed across `## Summary` and `## Why Move Beyond DiceBear`, there is no explicit `## Problem Statement` heading.

---

## Technical Copy Editor (`egm-style`)

### Major Findings

1. **Uncalibrated size and parity claims in `## Summary` (Line 11)**
   - **Severity:** Major
   - **Affected Scope:** `## Summary` — `"The runtime compositor is a tiny (<2 KB gzipped) deterministic layer stack that works identically for PixelLab PNG sprites, hand-drawn raster art, and authored/generated SVGs."`
   - **Action (`CALIBRATE`):** Remove `"tiny"`, frame `<2 KB` gzipped as a target budget (e.g., `"targeting <2 KB gzipped"`), and narrow `"works identically"` to what is actually shared (e.g., `"uses the same layer resolution for..."`).

2. **Terminology inconsistency between `### 1. Pack Format` and `### 3. Deterministic Resolution Algorithm` (Lines 117, 180)**
   - **Severity:** Major
   - **Affected Scope:** `#### Key Schema Fields (@zerostory/schema)` (`"Deterministic PRNG picks one hex per channel from seed."`) vs. `### 3. Deterministic Resolution Algorithm` (`"using a seeded hash (hash(seed, \"color\", channel))"`)
   - **Action:** Standardize on `"seeded hash"` (or `"deterministic hash"`) in `### 1. Pack Format` to match the algorithm in `### 3`.

3. **Uncalibrated present-tense verification claim in `### 3. Deterministic Resolution Algorithm` (Line 197)**
   - **Severity:** Major
   - **Affected Scope:** `### 3. Deterministic Resolution Algorithm` — `"This function is pure and deterministic — identical outputs in CLI tests, Studio live preview, apps/web runtime, and 1080x1920 result card rendering."`
   - **Action (`CALIBRATE`):** Phrase as a design requirement/invariant (e.g., `"The resolution function must be pure and deterministic so CLI tests, Studio live preview, apps/web runtime, and 1080x1920 card rendering produce identical layer lists."`).

### Nit Findings

1. **Marketing buzzword in `## Goals` (Line 21)** — `"Zero-bloat runtime:"` → `"Runtime size budget:"`.
2. **Vague phrasing in `## Why Move Beyond DiceBear` (Line 40)** — `"for expressive worlds"` → `"for multi-layer, state-reactive characters"`.
3. **Minor filler and redundancy (Lines 168, 210, 212)** — `"to explicitly hide"` → `"to hide"`, `"Optional tiny offscreen <canvas>"` → `"Optional offscreen <canvas>"`, `"Reuse the exact same ResolvedAvatarLayer[] draw list"` → `"Reuse the same ResolvedAvatarLayer[] draw list"`.
