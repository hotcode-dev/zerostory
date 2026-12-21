# Stage 6: Comprehension Test

Target: `docs/designs/dynamic-character-rig.md` (`FeatureRange`: lines 1..228, `DetailedRange`: lines 229..250)  
Reviewer: `egm-comprehension` (no `GoldfishContext`, no document standard)

---

**What this proposes**
The document proposes replacing ZeroStory's current humanoid-only, mood-only avatar system with a data-driven, layered character rig (`schemaVersion: 2` in `assets/avatars/pack.json`) that supports arbitrary anatomy, equipment, and status overlays. Worlds define ordered z-stack slots, optional attachment anchors, deterministic color palettes, and lightweight blink or CSS motion hints for PixelLab PNGs, raster art, or SVGs. A pure, deterministic resolver (`resolveAvatarRig()`) in `@zerostory/engine` picks a character's base identity once from `seed`, then evaluates reactive `world.json` rules using `PredicateSchema` against `GameState` to swap parts/variants, stack overlays, override colors, or change motion. The resulting `ResolvedAvatarLayer[]` draw list is rendered identically by a `<2 KB` runtime compositor in `apps/web`, on the shareable `1080x1920` Canvas 2D result card, and in a planned Studio previewer, while keeping `schemaVersion: 1` packs working as a single-layer fallback.

**How the existing system works, per this document**
Currently, ZeroStory uses flat `schemaVersion: 1` `assets/avatars/pack.json` packs (`entries`) alongside a build-time generator in `packages/compiler/src/generators/dicebear-avatars.ts` that calls DiceBear (`open-peeps`, `notionists`) to produce static human head/bust SVGs. Because that generator hashes `${gen.seed}_${v}_${ageStage}_${mood}` into the DiceBear seed string, a character's entire identity scrambles whenever mood or age changes, and the system cannot represent non-human anatomy, `GameState`-driven equipment/status overlays, or animation frames. The existing codebase already includes `PredicateSchema` for state conditions, `asset-bundler.ts` for SVG sanitization and byte/pixel limits, `card-renderer.ts` for `1080x1920` result cards, and a `zerostory validate` CLI command.

---

### Findings

1. **Severity**: Major
   **Affected Scope**: Architecture §1 (`anchorFrom`, `anchors`), §3 (Compute final draw list), lines 101, 109, 187
   **Discrepancy Description & Rationale**: The anchor positioning math is underspecified. It is unclear whether `anchors[slot.id]: [x, y]` specifies the child layer's top-left origin, its center point, or a relative offset from `[0, 0]`, and how per-part `width`/`height` overrides affect alignment. It also does not state what happens when an `anchorFrom` parent slot is `optional: true` and currently omitted (or hidden via `"__none__"`)—whether the child falls back to `[0, 0]` or is also hidden.

2. **Severity**: Major
   **Affected Scope**: Architecture §1 (`tags?`, `frames?`), §2 (`defaultMood`), §3 (Deterministic Resolution Algorithm), lines 105, 107, 127
   **Discrepancy Description & Rationale**: Three schema/config fields are introduced without any explanation of how the system uses them:
   - `world.json` includes `"defaultMood": "neutral"` (line 127), but `defaultMood` is never referenced in rule actions or the Section 3 resolution algorithm.
   - `parts` defines `tags?` for "filtering/compatibility" (line 105), but Section 3 never mentions tag filtering during seed resolution or rule evaluation.
   - `parts` defines `frames?` for "timed idle animation" (line 107), but neither `slots` nor `parts` specifies a frame duration/FPS (unlike `blinkIntervalMs` for `blink`).

3. **Severity**: Major
   **Affected Scope**: Undefined/unlinked project-specific concepts (`PredicateSchema`, `axes`, `Dossier`, `/projects/[slug]/recipe`, `PixelLab`), lines 10, 12, 18, 195, 221, 241
   **Discrepancy Description & Rationale**: Several project-specific or external concepts are referenced without inline definitions or links to documentation:
   - `PredicateSchema` is referenced without a link, and Section 5 (line 221) mentions `axes` alongside stats, flags, items, and phase, even though `axes` is not defined or listed in the `PredicateSchema` summary on line 18.
   - `Dossier` (line 195: "HUD & Dossier") and `/projects/[slug]/recipe` (line 241) are ZeroStory-specific UI surfaces/routes with no explanation of what they are.
   - `PixelLab` (lines 12, 34, 45, 217, 243) is referenced as an external asset/API tool without a brief definition or link.

4. **Severity**: Nit
   **Affected Scope**: Architecture §2 (`world.json` `fx` rule), §3 (Evaluate reactive rules), lines 150–156, 180–184
   **Discrepancy Description & Rationale**: The `poisoned` rule sets `"slot": "fx"` (a `stack: true` slot) with `"colorOverrides": { "primary": "#6B9B6E" }` and no `"part"`. Because Section 3 states that `colorOverrides` applies to the resolved color map (affecting `primary`, which is used by `body`) and that `stack: true` rules without a `part` do not append layers, requiring `"slot": "fx"` here is confusing without stating whether `slot` is mandatory on every rule.

5. **Severity**: Nit
   **Affected Scope**: Missing links/context for existing internals (`schemaVersion: 1` `entries`, `EntityIdSchema`, `asset-bundler.ts`, `card-renderer.ts`, `v` in seed hash), lines 24, 30, 43, 97, 204, 226
   **Discrepancy Description & Rationale**: The document references `schemaVersion: 1` flat `entries` packs without explaining or linking how they map into the v2 compositor fallback. It also cites `EntityIdSchema` (line 97), `card-renderer.ts` (line 204), `asset-bundler.ts` byte/pixel limits (line 226), and `v` in `${gen.seed}_${v}_${ageStage}_${mood}` (line 43) without links or brief inline definitions.
