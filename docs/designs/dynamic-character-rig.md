# Dynamic Character Rig & Reactive Status Layers

**Status:** Revised Draft  
**Date:** 2026-12-21  
**Scope:** `@zerostory/schema`, `@zerostory/engine`, `@zerostory/compiler`, `@zerostory/harness`, `apps/web`

## Summary

Replace ZeroStory's humanoid-only, mood-only avatar system with a **data-driven, layered character rig** (`schemaVersion: 2` in `assets/avatars/pack.json`). Worlds declare arbitrary ordered slots (e.g., `tail`, `body`, `outfit`, `head`, `ears`, `eyes`, `nose`, `mouth`, `weapon`, `injury`, `fx`) and attach state-driven rules using ZeroStory's existing [PredicateSchema](file:///Users/ntsd/git/hotcode/zerostory/packages/schema/src/predicate.ts) to equip items, show injuries/blood, or swap expressions.

No third-party runtime avatar library is required in `apps/web`. The runtime compositor uses a deterministic layer stack targeting `< 2 KB` gzipped for the rig module (keeping `apps/web` `app.js` within its `20 KB` gzipped build limit in [build.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/build.ts#L6)), rendering PNG, WebP, or sanitized SVG parts via `<img>` in the DOM and Canvas 2D on the shareable `1080x1920` result card.

---

## Problem Statement

1. **Humanoid-only:** The existing `v1` avatar system and build-time DiceBear generator (`open-peeps`, `notionists` in [dicebear-avatars.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/generators/dicebear-avatars.ts)) only produce human head/bust portraits. Worlds cannot represent full-body characters, animals, creatures, or custom anatomies.
2. **Mood/age-only reactivity:** `AvatarConfigSchema` only models `moodRules` and `ageStages`. Game states such as injuries/blood, equipped weapons, held items, or weather flags cannot be reflected on the character.
3. **Seed drift in DiceBear generator:** [dicebear-avatars.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/generators/dicebear-avatars.ts#L92) hashes `${gen.seed}_${v}_${ageStage}_${mood}` into the DiceBear seed string, which changes the character's entire identity on every mood or age transition.

DiceBear remains an optional build-time authoring convenience for `v1` human-bust packs, while the `v2` Dynamic Character Rig supports arbitrary modular packs (including PixelLab-generated pixel-art components, hand-drawn raster art, and authored SVGs).

---

## Goals

1. **Arbitrary anatomy & z-order:** Worlds declare their own ordered `slots[]` with numeric `z` draw order.
2. **State-reactive beyond mood:** Reuse `PredicateSchema` (`cmp`, `cmp_phase`, `has_flag`, `has_item`, `tick_between`, `and`/`or`/`not`) against `stats`, `axes`, `flags`, `items`, and `phase` to equip parts or swap variants.
3. **Seed-stable identity:** Pick base identity parts **once** per playthrough using `@zerostory/engine`'s existing `deriveAvatarSeed` and `SeededRNG` ([avatar-resolver.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/avatar-resolver.ts#L12), [rng.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/rng.ts)). Reactive rules only override or overlay targeted slots.
4. **Uniform canvas & optional attachment anchors:** Support consistent per-pack `canvas` dimensions with optional `[x, y]` top-left offsets (`anchors`) relative to a parent slot.
5. **Backward compatible:** Existing `schemaVersion: 1` flat `entries` packs (`AvatarAssetManifest`) continue to work via a single-layer adapter.
6. **Runtime size budget:** Keep `apps/web` `app.js` under `20 KB` gzipped (`MAX_SHELL_GZIP_BYTES = 20 * 1024`).

## Non-Goals

- Runtime raster `<canvas>` color-tinting/palette-swapping or inline `<svg>` CSS-variable substitution (`var(--rig-*)`). Worlds represent visual variations (e.g., poisoned tint, alternate fur/eye colors) as explicit `parts` or `variants` assets.
- Multi-frame sprite animation (`frames[]`), JS blink timers (`blinkIntervalMs`), or per-slot CSS `motion` presets in initial rollout (deferred until a concrete world requires them; avoids `anchorFrom` transform detachment and DOM timer overhead).
- Full skeletal rigging or inverse kinematics (use Rive/Spine outside ZeroStory if needed).
- Calling PixelLab or any paid image-generation API from the browser runtime or CLI in this spec.

---

## Alternatives Considered

1. **Build-time pre-composited portrait matrix (extending `v1` `entries`)**
   - *Idea:* Pre-render every combination of `(seedVariant × mood × weapon × injury × flag)` into flat PNG/SVG files at compile time.
   - *Rejected because:* Combinatorial explosion. Even 4 weapons × 3 injury levels × 4 moods × 2 variants = 96+ full portraits per character, inflating bundle size and authoring time.
2. **Inline `<svg>` with CSS custom properties (`var(--rig-primary)`) + runtime `<canvas>` pixel tinting**
   - *Idea:* Inline SVG parts into the DOM so CSS variables recolor them, and run an offscreen `<canvas>` multiply/palette-swap pass for PNG parts.
   - *Rejected because:* `svg-sanitizer.ts` strips `style` attributes, and `apps/web` loads avatars via `fetch()` → `Blob` → `new Image()` (isolated from page CSS variables, so `var(--rig-*)` fails in `<img>` and Canvas 2D). Runtime `<canvas>` tinting also adds CORS/tainting risk, LRU cache complexity, and muddy shading on dark outlines.
3. **Third-party runtime rig (Rive / Spine / Live2D)**
   - *Idea:* Embed a skeletal animation runtime in `apps/web`.
   - *Rejected because:* WASM/JS runtimes exceed the `20 KB` gzipped `app.js` budget and require proprietary/editor-specific rigging pipelines rather than plain Git-tracked PNG/SVG components.

---

## Architecture

### 1. Source & Compiled Pack Formats (`@zerostory/schema`)

ZeroStory enforces a strict source-vs-compiled boundary:
- **Source (`assets/avatars/pack.json`):** `AvatarPackManifestSchema` becomes a discriminated union on `schemaVersion` (`1` = existing flat `entries`, `2` = `AvatarRigPackManifestSchema`).
- **Compiled (`dist/manifest.json` or `avatar-pack.json`):** `packages/compiler/src/media/asset-bundler.ts` validates, sanitizes, probes dimensions/bytes/sha256, and emits `AvatarAssetManifestSchema` (v1 `{ entries }` or v2 `AvatarRigAssetManifestSchema` where every asset path carries `{ path, format, width, height, pixelated, bytes, sha256 }`). `@zerostory/engine` **only** reads compiled manifests.

#### Source `pack.json` (`schemaVersion: 2`)

```json
{
  "schemaVersion": 2,
  "id": "forest-creatures",
  "format": "png",
  "pixelated": true,
  "canvas": { "width": 64, "height": 64 },
  "slots": [
    { "id": "tail", "z": 10 },
    { "id": "body", "z": 20 },
    { "id": "outfit", "z": 30 },
    { "id": "head", "z": 40, "anchorFrom": "body" },
    { "id": "ears", "z": 50, "anchorFrom": "head" },
    { "id": "eyes", "z": 60, "anchorFrom": "head" },
    { "id": "nose", "z": 65, "anchorFrom": "head" },
    { "id": "mouth", "z": 70, "anchorFrom": "head" },
    { "id": "injury", "z": 80, "optional": true, "stack": true },
    { "id": "weapon", "z": 90, "optional": true, "anchorFrom": "body" },
    { "id": "fx", "z": 100, "optional": true, "stack": true }
  ],
  "parts": {
    "body": [
      {
        "id": "fox_slim",
        "path": "body/fox_slim.png",
        "anchors": { "head": [0, -2], "weapon": [4, 2] }
      }
    ],
    "eyes": [
      {
        "id": "round",
        "path": "eyes/round.png",
        "variants": {
          "happy": "eyes/round_happy.png",
          "stressed": "eyes/round_stressed.png",
          "dead": "eyes/round_x.png"
        }
      }
    ],
    "injury": [
      { "id": "scratches", "path": "injury/scratches.png" },
      { "id": "blood_heavy", "path": "injury/blood_heavy.png" }
    ],
    "weapon": [
      { "id": "iron_sword", "path": "weapon/iron_sword.png" }
    ]
  }
}
```

#### Schema Semantics

- **Uniform `canvas`:** All parts in a `v2` pack share the pack-level `canvas` (`width × height`) and `format` (`svg | webp | png | jpeg`) and `pixelated` flag. No per-part size/format overrides.
- **`slots[]`:**
  - `id`: `EntityIdSchema`.
  - `z`: integer draw order (ascending).
  - `optional?` (default `false`): if `true`, base seed selection leaves this slot empty unless a reactive rule activates it.
  - `stack?` (default `false`): if `true`, all matching reactive rules with a `part` render simultaneously in priority order (e.g., `scratches` + `blood_heavy`). If `false`, rules cascade per field by priority.
  - `anchorFrom?`: optional parent slot ID. `anchors[slot.id]` on the parent's resolved part provides an `[dx, dy]` offset in `canvas` pixels (cumulative along the `anchorFrom` chain, defaulting to `[0, 0]`). If the `anchorFrom` parent slot resolves to empty/hidden, the child slot is also hidden.
- **`parts`:** `Record<slotId, PartDef[]>` where each `PartDef` has `id` (`EntityIdSchema`), `path` (confined relative path, no `..`), optional `variants` (`Record<EntityIdSchema, relativePath>`), and optional `anchors` (`Record<slotId, [number, number]>`).

---

### 2. Reactive Rules in `world.json` & `GlobalChunk`

`AvatarConfigSchema` (`world.json`) and `GlobalAvatarConfigSchema` (`chunks/global.json`) retain existing `v1` fields (`moodRules`, `ageStages`, `defaultMood`) and add optional `rules: AvatarLayerRule[]` for `v2` rigs:

```json
{
  "avatar": {
    "packPath": "assets/avatars",
    "rules": [
      {
        "slot": "weapon",
        "part": "iron_sword",
        "condition": { "op": "has_item", "item": "iron_sword" },
        "priority": 10
      },
      {
        "slot": "injury",
        "part": "scratches",
        "condition": { "op": "cmp", "target": "stat", "id": "hp", "cmp": "lte", "value": 60 },
        "priority": 10
      },
      {
        "slot": "injury",
        "part": "blood_heavy",
        "condition": { "op": "cmp", "target": "stat", "id": "hp", "cmp": "lte", "value": 30 },
        "priority": 20
      },
      {
        "slot": "eyes",
        "variant": "dead",
        "condition": { "op": "cmp", "target": "stat", "id": "hp", "cmp": "lte", "value": 0 },
        "priority": 100
      }
    ]
  }
}
```

#### Rule Fields (`AvatarLayerRuleSchema`)

- `slot`: target slot ID (`EntityIdSchema`).
- `condition`: `PredicateSchema`.
- `priority`: integer (`default(0)`). Higher `priority` wins, matching `resolveAvatarMood` in [avatar-resolver.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/avatar-resolver.ts).
- `part?`: optional `EntityIdSchema` forcing a specific part on `slot`.
- `variant?`: optional `EntityIdSchema` selecting `part.variants[variant]` (falls back to `part.path` if the chosen part has no matching variant).
- `hide?`: optional `boolean` (`default(false)`). When `true`, suppresses the slot (replaces any invalid `"__none__"` sentinel, since `EntityIdSchema` disallows leading underscores).

---

### 3. Deterministic Resolution Algorithm (`@zerostory/engine`)

Implement `resolveAvatarRig(gameSeed, state, compiledAvatarConfig, compiledPack): ResolvedAvatarLayer[]`:

1. **`v1` Fallback (`compiledPack.schemaVersion !== 2`):**
   - Delegate to existing `resolveAvatarState()` + `resolveAvatarAssetPath()` and return a single `ResolvedAvatarLayer`: `[{ slotId: "portrait", partId: "default", path, x: 0, y: 0, z: 0, pixelated }]`.
2. **`v2` Base Identity (from `gameSeed` only):**
   - Derive a deterministic seed with `deriveAvatarSeed(gameSeed)` and instantiate `new SeededRNG(derivedSeed)` ([rng.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/rng.ts)).
   - Iterate `compiledPack.slots` in declaration order. For each slot where `!slot.optional` and `parts[slot.id]?.length > 0`, pick one base `PartDef` using `rng.nextInt(0, parts[slot.id].length - 1)`. (`optional: true` slots start empty.)
3. **Evaluate Reactive Rules against `state`:**
   - Filter `compiledAvatarConfig.rules` with `evaluatePredicate(rule.condition, state)`.
   - Sort matching rules by **descending `priority`, then ascending declaration index** (`b.rule.priority - a.rule.priority || a.index - b.index`), matching `avatar-resolver.ts`.
   - **Non-stacked slots (`!slot.stack`):** Apply field-level cascading in descending priority order: the first matching rule with `hide: true` suppresses the slot; otherwise, the highest-priority rule defining `part` sets `part`, and the highest-priority rule defining `variant` sets `variant` (so a `variant: "dead"` rule does not clobber a lower-priority `part: "visor_eyes"` rule).
   - **Stacked slots (`slot.stack === true`):** Collect every matching rule that specifies `part` (and isn't `hide: true`), deduplicated by `part` ID, ordered by ascending priority so higher-priority overlays draw on top.
4. **Compute Anchors & Draw List:**
   - Resolve `[x, y]` offsets along `anchorFrom` chains (if a parent slot is empty/hidden, omit the child).
   - Select `asset = part.variants?.[variant] ?? part.asset`.
   - Sort layers by `slot.z` ascending and return `ResolvedAvatarLayer[]` (`{ slotId, partId, path, x, y, z, pixelated }`).

The resolution function must be pure and deterministic so CLI tests, `apps/web` runtime, and `1080x1920` result card rendering produce identical layer lists.

---

### 4. Rendering (`apps/web` & Result Card)

- **HUD & Dossier (`apps/web/src/main.ts`, `apps/web/src/styles.css`):**
  - Render a positioned `.avatar-rig` container with stacked `<img class="avatar-layer">` elements ordered by `z`, positioned at `transform: translate(${x}px, ${y}px)` (or percentage of `canvas`), with `image-rendering: pixelated` when `pixelated` is `true`.
  - If an individual layer `<img>` fails to load (`onerror`), hide that layer gracefully without breaking the rest of the rig.
- **Shareable `1080x1920` Result Card (`apps/web/src/card-renderer.ts`):**
  - Update `renderResultCardPng` to accept `AvatarCardSource | ResolvedAvatarLayer[]`.
  - Preload and `await img.decode()` all layer images in parallel (with `crossOrigin = "anonymous"` when needed; same-origin in `dist/`), then draw each layer in `z` order inside the circular `168x168` avatar slot (`AVATAR_SIZE = 168`, scaling `pack.canvas` coordinates and `[x, y]` offsets proportionally, with `ctx.imageSmoothingEnabled = !layer.pixelated`).

---

## Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **HTTP request fan-out** (10+ slots per character) | Keep `v2` packs compact (only declare needed slots/parts); preload active layer URLs on state change and `await img.decode()` before `card-renderer.ts` draws. |
| **Missing / 404 part or variant asset** | `zerostory validate` verifies every `part.path` and `variants` file exists at build time. At runtime, missing `variant` falls back to `part.path`, and `<img>` `onerror` hides only the failed layer. |
| **Path traversal or unsafe SVG in `pack.json`** | `asset-bundler.ts` confines all paths with `confinePath()`, enforces `media` byte/pixel limits, sanitizes all SVGs with `sanitizeSvg()`, and `apps/web` renders SVGs strictly via `<img>` (never inline `<svg>`). |
| **Cyclic `anchorFrom` chains** | `static-validator.ts` and `asset-bundler.ts` reject unknown `anchorFrom` IDs and any cycle in `anchorFrom` at compile/validate time. |
| **Exceeding `20 KB` gzipped `app.js` budget** | Defer tinting, `frames[]`, and blink timers; verify `bun run build:web` passes `MAX_SHELL_GZIP_BYTES` in Phase 3. |

---

## Detailed Implementation Plan

### Phase 1: Schema & Static Validation
- **Modify** [packages/schema/src/avatar.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/schema/src/avatar.ts):
  - Add `AvatarRigSlotSchema`, `AvatarRigPartSchema`, `AvatarRigPackManifestSchema` (`schemaVersion: z.literal(2)`), `AvatarRigAssetEntrySchema`, `AvatarRigAssetManifestSchema`, `AvatarLayerRuleSchema`, and `ResolvedAvatarLayerSchema`.
  - Export union `AnyAvatarPackManifestSchema` and `AnyAvatarAssetManifestSchema` (accepting `v1` or `v2`).
  - Extend `AvatarConfigSchema` and `GlobalAvatarConfigSchema` with optional `rules: z.array(AvatarLayerRuleSchema).optional()`.
- **Modify** [packages/harness/src/bundle-loader.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/harness/src/bundle-loader.ts) and [packages/harness/src/static-validator.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/harness/src/static-validator.ts):
  - Load `avatar-pack.json` into `WorldBundleData` when present.
  - Validate that every `avatar.rules[]` entry references an existing `slot`, `part`, `variant`, stat, axis, flag, or item, and that `anchorFrom` references valid slots with no cycles.
- **Verification Checkpoint:** Add schema and validator unit tests in `packages/schema/tests/schema.test.ts` and `packages/harness/tests/harness.test.ts`; run `bun test packages/schema packages/harness && bun run typecheck`.

### Phase 2: Compiler & Pure Engine Resolver
- **Modify** [packages/compiler/src/source-loader.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/source-loader.ts):
  - Forward `world.avatar.rules` into `draftGlobal.avatar`.
- **Modify** [packages/compiler/src/media/asset-bundler.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/media/asset-bundler.ts):
  - Support `schemaVersion: 2` `pack.json`: confine, probe/sanitize (`sanitizeSvg`), and emit `AvatarRigAssetManifest` (`assets/avatars/pack.json`) with per-asset `bytes`, `sha256`, `width`, `height`, `format`, `pixelated`.
- **Modify** [packages/engine/src/avatar-resolver.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/avatar-resolver.ts), [packages/engine/src/chunk-loader.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/chunk-loader.ts), and [packages/engine/src/session.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/session.ts):
  - Update `assertAvatarAssetManifest()` in `chunk-loader.ts` to accept both `v1` (`entries`) and `v2` (`schemaVersion: 2`, `slots`, `parts`).
  - Implement `resolveAvatarRig()` with `v1` fallback, `deriveAvatarSeed` + `SeededRNG` base selection, descending-priority field cascading, `stack: true` overlays, `hide: true`, and `anchorFrom` offset resolution.
  - Expose `avatarLayers?: ResolvedAvatarLayer[]` on `SessionView` and `ResultCardPayload`.
- **Verification Checkpoint:** Add unit tests in `packages/compiler/tests/` and `packages/engine/tests/` (seed stability across state changes, stacked vs. non-stacked priority & tie-breaking, `hide: true`, `anchorFrom` chaining, `v1` fallback); run `bun test packages/compiler packages/engine && bun run typecheck`.

### Phase 3: Runtime Compositor & Result Card (`apps/web`)
- **Modify** [apps/web/src/main.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/main.ts) and [apps/web/src/styles.css](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/styles.css):
  - Render `.avatar-rig` stacked `<img>` layers from `view.avatarLayers` (falling back to single `<img>` for `v1`).
- **Modify** [apps/web/src/card-renderer.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/card-renderer.ts):
  - Support `ResolvedAvatarLayer[]` in `renderResultCardPng()`, preloading and decoding all layers and scaling `pack.canvas` coordinates into the `168x168` circular slot.
- **Verification Checkpoint:** Run `bun run build:web` (confirming `app.js` stays `< 20 KB` gzipped), `bun test apps/web/tests/smoke.test.ts`, `bun run typecheck`, and `bun run lint`.

---

## Future Work

- **Studio Rig Previewer:** Add a live state-toggle previewer (stats, items, flags) in Studio once Phases 1–3 are complete.
- **Animation & Color Channels:** Add optional `frames[]` sprite-strip stitching in `asset-bundler.ts` and build-time SVG token substitution if worlds require animated expressions or programmatic palette tinting.
- **PixelLab CLI Generator:** Consider `zerostory generate avatar-parts` once the PixelLab component API contract is finalized.
