# Dynamic Character Rig & Reactive Status Layers

**Status:** Implemented (Phases 1–3)  
**Date:** 2026-12-21  
**Scope:** `@zerostory/schema`, `@zerostory/engine`, `@zerostory/compiler`, `@zerostory/harness`, `apps/web`

## Summary

Replace ZeroStory's humanoid-only, mood-only character portrait system with a **data-driven, layered character rig** (`schemaVersion: 2` in `assets/characters/pack.json`). Worlds declare arbitrary ordered slots (e.g., `tail`, `body`, `outfit`, `head`, `ears`, `eyes`, `nose`, `mouth`, `weapon`, `injury`, `fx`) and attach state-driven rules using ZeroStory's existing [PredicateSchema](file:///Users/ntsd/git/hotcode/zerostory/packages/schema/src/predicate.ts) to equip items, show injuries/blood, or swap expressions.

No third-party runtime character library is required in `apps/web`. The runtime compositor uses a deterministic layer stack targeting `< 2 KB` gzipped for the rig module (keeping `apps/web` `app.js` within its `20 KB` gzipped build limit in [build.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/build.ts#L6)), rendering PNG, WebP, or sanitized SVG parts via `<img>` in the DOM and Canvas 2D on the shareable `1080x1920` result card.

---

## Problem Statement

1. **Humanoid-only:** The existing `v1` character system and build-time DiceBear generator (`open-peeps`, `notionists` in [dicebear-characters.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/generators/dicebear-characters.ts)) only produce human head/bust portraits. Worlds cannot represent full-body characters, animals, creatures, or custom anatomies.
2. **Mood/age-only reactivity:** `CharacterConfigSchema` only models `moodRules` and `ageStages`. Game states such as injuries/blood, equipped weapons, held items, or weather flags cannot be reflected on the character.
3. **Seed drift in DiceBear generator:** [dicebear-characters.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/generators/dicebear-characters.ts) hashes `${gen.seed}_${v}_${ageStage}_${mood}` into the DiceBear seed string, which changes the character's entire identity on every mood or age transition.

DiceBear remains an optional build-time authoring convenience for `v1` human-bust packs, while the `v2` Dynamic Character Rig supports arbitrary modular packs (including PixelLab-generated pixel-art components, hand-drawn raster art, and authored SVGs).

---

## Goals

1. **Arbitrary anatomy & z-order:** Worlds declare their own ordered `slots[]` with numeric `z` draw order.
2. **State-reactive beyond mood:** Reuse `PredicateSchema` (`cmp`, `cmp_phase`, `has_flag`, `has_item`, `tick_between`, `and`/`or`/`not`) against `stats`, `axes`, `flags`, `items`, and `phase` to equip parts or swap variants.
3. **Seed-stable identity:** Pick base identity parts **once** per playthrough using `@zerostory/engine`'s existing `deriveCharacterSeed` and `SeededRNG` ([character-resolver.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/character-resolver.ts), [rng.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/rng.ts)). Reactive rules only override or overlay targeted slots.
4. **Uniform canvas & optional attachment anchors:** Support consistent per-pack `canvas` dimensions with optional `[x, y]` top-left offsets (`anchors`) relative to a parent slot.
5. **Backward compatible:** Existing `schemaVersion: 1` flat `entries` packs (`CharacterAssetManifest`) continue to work via a single-layer adapter.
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
   - *Rejected because:* `svg-sanitizer.ts` strips `style` attributes, and `apps/web` loads character assets via `fetch()` → `Blob` → `new Image()` (isolated from page CSS variables, so `var(--rig-*)` fails in `<img>` and Canvas 2D). Runtime `<canvas>` tinting also adds CORS/tainting risk, LRU cache complexity, and muddy shading on dark outlines.
3. **Third-party runtime rig (Rive / Spine / Live2D)**
   - *Idea:* Embed a skeletal animation runtime in `apps/web`.
   - *Rejected because:* WASM/JS runtimes exceed the `20 KB` gzipped `app.js` budget and require proprietary/editor-specific rigging pipelines rather than plain Git-tracked PNG/SVG components.

---

## Architecture

### 1. Source & Compiled Pack Formats (`@zerostory/schema`)

ZeroStory enforces a strict source-vs-compiled boundary:
- **Source (`assets/characters/pack.json`):** `AnyCharacterPackManifestSchema` is a union accepting `schemaVersion: 1` (flat `entries`, `CharacterPackManifestSchema`) or `schemaVersion: 2` (`CharacterRigPackManifestSchema`).
- **Compiled (`dist/assets/characters/pack.json`, referenced by `manifest.characterPack`):** [asset-bundler.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/media/asset-bundler.ts) validates, sanitizes, probes dimensions/bytes/sha256, and emits `AnyCharacterAssetManifestSchema` (v1 `{ entries }` or v2 `CharacterRigAssetManifestSchema` where every asset ref carries `{ path, format, width, height, pixelated, bytes, sha256 }`). `@zerostory/engine` **only** reads compiled manifests.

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

- **Uniform `canvas`:** All parts in a `v2` pack share the pack-level `canvas` (`width × height`), `format` (`svg | webp | png | jpeg`), and `pixelated` flag. No per-part size/format overrides.
- **`slots[]`:**
  - `id`: `RigEntityIdSchema` (`^[a-z0-9][a-z0-9_-]{0,63}$`).
  - `z`: integer draw order (ascending).
  - `optional?` (default `false`): if `true`, base seed selection leaves this slot empty unless a reactive rule activates it.
  - `stack?` (default `false`): if `true`, all matching reactive rules with a `part` render simultaneously in ascending priority order (e.g., `scratches` + `blood_heavy`). If `false`, rules cascade per field by descending priority.
  - `anchorFrom?`: optional parent slot ID. `anchors[slot.id]` on the parent's resolved part provides an `[dx, dy]` offset in `canvas` pixels (cumulative along the `anchorFrom` chain, defaulting to `[0, 0]`). If the `anchorFrom` parent slot resolves to empty/hidden, the child slot is also hidden.
- **`parts`:** `Record<slotId, CharacterRigPart[]>` where each part has `id`, `path` (confined relative path, no `..`), optional `variants` (`Record<variantId, relativePath>`), and optional `anchors` (`Record<slotId, [number, number]>`).

---

### 2. Reactive Rules in `world.json` & `GlobalChunk`

`CharacterConfigSchema` (`world.json`) and `GlobalCharacterConfigSchema` (`chunks/global.json`) retain existing `v1` fields (`moodRules`, `ageStages`, `defaultMood`) and add optional `rules: CharacterLayerRule[]` for `v2` rigs:

```json
{
  "character": {
    "packPath": "assets/characters",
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

#### Rule Fields (`CharacterLayerRuleSchema`)

- `slot`: target slot ID (`RigEntityIdSchema`).
- `condition`: `PredicateSchema`.
- `priority`: integer (`default(0)`). Higher `priority` wins, matching `resolveCharacterMood` in [character-resolver.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/character-resolver.ts).
- `part?`: optional `RigEntityIdSchema` forcing a specific part on `slot`.
- `variant?`: optional `RigEntityIdSchema` selecting `part.variants[variant]` (falls back to `part.asset` if the chosen part has no matching variant).
- `hide?`: optional `boolean`. When `true`, suppresses the slot (replaces any invalid `"__none__"` sentinel, since `RigEntityIdSchema` disallows leading underscores).

---

### 3. Deterministic Resolution Algorithm (`@zerostory/engine`)

Implemented as `resolveCharacterRig(state, config, manifest, endingCategory?): ResolvedCharacterLayer[]` in [character-resolver.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/character-resolver.ts):

1. **`v1` Fallback (`manifest.schemaVersion !== 2`):**
   - Delegate to existing `resolveCharacterState()` + `resolveCharacterAssetPath()` and return a single `ResolvedCharacterLayer`: `[{ slotId: "portrait", partId: "default", path, x: 0, y: 0, z: 0, pixelated }]`.
2. **`v2` Base Identity (from `state.seed` only):**
   - Derive a deterministic seed with `deriveCharacterSeed(state.seed)` and instantiate `new SeededRNG(derivedSeed)` ([rng.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/rng.ts)).
   - Iterate `manifest.slots` in declaration order. For each slot where `!slot.optional` and `parts[slot.id]?.length > 0`, pick one base `CharacterRigAssetPart` using `rng.nextInt(slotParts.length)`. (`optional: true` slots start empty.)
3. **Evaluate Reactive Rules against `state`:**
   - Filter `config.rules` with `evaluatePredicate(rule.condition, state)`.
   - Sort matching rules by **descending `priority`, then ascending declaration index** (`b.rule.priority - a.rule.priority || a.index - b.index`), matching `resolveCharacterMood`.
   - **Non-stacked slots (`!slot.stack`):** Apply field-level cascading in descending priority order: any matching rule with `hide: true` suppresses the slot; otherwise, the highest-priority rule defining `part` sets `part`, and the highest-priority rule defining `variant` sets `variant` (so a `variant: "dead"` rule does not clobber a lower-priority `part: "visor_eyes"` rule).
   - **Stacked slots (`slot.stack === true`):** Collect every matching rule that specifies `part` (and isn't `hide: true`), deduplicated by `part` ID, ordered by ascending priority so higher-priority overlays draw on top.
4. **Compute Anchors & Draw List:**
   - Resolve `[x, y]` offsets along `anchorFrom` chains (if a parent slot is empty/hidden, omit the child).
   - Select `asset = (variant ? part.variants?.[variant] : undefined) ?? part.asset`.
   - Sort layers by `slot.z` ascending and return `ResolvedCharacterLayer[]` (`{ slotId, partId, path, x, y, z, pixelated }`).

The resolution function is pure and deterministic so CLI tests, `apps/web` runtime, and `1080x1920` result card rendering produce identical layer lists.

---

### 4. Rendering (`apps/web` & Result Card)

- **HUD & Dossier ([main.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/main.ts), [styles.css](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/styles.css)):**
  - Render a positioned `.character-rig` container with stacked `<img class="character-layer">` elements ordered by `z`, positioned via `transform: translate(${px * 100}%, ${py * 100}%)` relative to `canvas`, with `image-rendering: pixelated` when `pixelated` is `true`.
  - If an individual layer `<img>` fails to load (`error`), hide that layer gracefully without breaking the rest of the rig.
- **Shareable `1080x1920` Result Card ([card-renderer.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/card-renderer.ts)):**
  - `renderResultCardPng` accepts `CharacterCardSource` (`CharacterCardLayer | CharacterCardLayer[]`).
  - Preloads and `await img.decode()` all layer images in parallel, then draws each layer in `z` order inside the circular `168x168` character slot (`CHARACTER_SIZE = 168`, scaling `pack.canvas` coordinates and `[x, y]` offsets proportionally, with `ctx.imageSmoothingEnabled = !layer.pixelated`).

---

## Risks & Mitigations

| Risk | Mitigation |
| :--- | :--- |
| **HTTP request fan-out** (10+ slots per character) | Keep `v2` packs compact (only declare needed slots/parts); preload active layer URLs on state change and `await img.decode()` before `card-renderer.ts` draws. |
| **Missing / 404 part or variant asset** | `zerostory validate` verifies every `part.path` and `variants` file exists at build time. At runtime, missing `variant` falls back to `part.asset`, and `<img>` `error` hides only the failed layer. |
| **Path traversal or unsafe SVG in `pack.json`** | `asset-bundler.ts` confines all paths with `confinePackEntry()`, enforces `media` byte/pixel limits, sanitizes all SVGs with `sanitizeSvg()`, and `apps/web` renders SVGs strictly via `<img>` (never inline `<svg>`). |
| **Cyclic `anchorFrom` chains** | `static-validator.ts` rejects unknown `anchorFrom` IDs and any cycle in `anchorFrom` at validate time, and `character-resolver.ts` guards against cycles at runtime. |
| **Exceeding `20 KB` gzipped `app.js` budget** | Defer tinting, `frames[]`, and blink timers; verified via `bun run build:web` (`MAX_SHELL_GZIP_BYTES`). |

---

## Implementation Status

### Phase 1: Schema & Static Validation — Implemented
- [packages/schema/src/character.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/schema/src/character.ts):
  - Added `CharacterRigCanvasSchema`, `CharacterRigSlotSchema`, `CharacterRigPartSchema`, `CharacterRigPackManifestSchema` (`schemaVersion: z.literal(2)`), `CharacterRigAssetRefSchema`, `CharacterRigAssetPartSchema`, `CharacterRigAssetManifestSchema`, `CharacterLayerRuleSchema`, and `ResolvedCharacterLayerSchema`.
  - Exported union `AnyCharacterPackManifestSchema` and `AnyCharacterAssetManifestSchema` (accepting `v1` or `v2`).
  - Extended `CharacterConfigSchema` and `GlobalCharacterConfigSchema` with optional `rules: z.array(CharacterLayerRuleSchema).optional()`.
- [packages/harness/src/bundle-loader.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/harness/src/bundle-loader.ts) and [packages/harness/src/static-validator.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/harness/src/static-validator.ts):
  - Loads `manifest.characterPack.path` (`assets/characters/pack.json`) into `WorldBundleData.characterPack` when present.
  - Validates that every `character.rules[]` entry references an existing `slot`, `part`, `variant`, stat, axis, flag, or item, and that `anchorFrom` references valid slots with no cycles.

### Phase 2: Compiler & Pure Engine Resolver — Implemented
- [packages/compiler/src/source-loader.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/source-loader.ts):
  - Forwards `world.character.rules` into `draftGlobal.character`.
- [packages/compiler/src/media/asset-bundler.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/compiler/src/media/asset-bundler.ts):
  - Supports `schemaVersion: 2` `assets/characters/pack.json`: confines paths, probes/sanitizes (`sanitizeSvg`), and emits `CharacterRigAssetManifest` (`assets/characters/pack.json`) with per-asset `bytes`, `sha256`, `width`, `height`, `format`, `pixelated`.
- [packages/engine/src/character-resolver.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/character-resolver.ts), [packages/engine/src/chunk-loader.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/chunk-loader.ts), and [packages/engine/src/session.ts](file:///Users/ntsd/git/hotcode/zerostory/packages/engine/src/session.ts):
  - Updated `assertCharacterAssetManifest()` in `chunk-loader.ts` to accept both `v1` (`entries`) and `v2` (`schemaVersion: 2`, `slots`, `parts`).
  - Implemented `resolveCharacterRig()` with `v1` fallback, `deriveCharacterSeed` + `SeededRNG` base selection, descending-priority field cascading, `stack: true` overlays, `hide: true`, and `anchorFrom` offset resolution.
  - Exposed `characterLayers?: ResolvedCharacterLayer[]` on `SessionView` and `ResultCardPayload`.

### Phase 3: Runtime Compositor & Result Card (`apps/web`) — Implemented
- [apps/web/src/main.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/main.ts) and [apps/web/src/styles.css](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/styles.css):
  - Renders `.character-rig` stacked `<img class="character-layer">` elements from `view.characterLayers` (falling back to single `<img>` for `v1`).
- [apps/web/src/card-renderer.ts](file:///Users/ntsd/git/hotcode/zerostory/apps/web/src/card-renderer.ts):
  - Supports `CharacterCardSource` (`CharacterCardLayer | CharacterCardLayer[]`) in `renderResultCardPng()`, preloading and decoding all layers and scaling `pack.canvas` coordinates into the `168x168` circular slot (`CHARACTER_SIZE = 168`).

---

## Future Work

- **Studio Rig Previewer:** Add a live state-toggle previewer (stats, items, flags) in Studio.
- **Animation & Color Channels:** Add optional `frames[]` sprite-strip stitching in `asset-bundler.ts` and build-time SVG token substitution if worlds require animated expressions or programmatic palette tinting.
- **PixelLab CLI Generator:** Consider `zerostory generate character-parts` once the PixelLab component API contract is finalized.
