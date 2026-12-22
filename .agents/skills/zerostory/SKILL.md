---
name: zerostory
description: Author, validate, translate, simulate, and build ZeroStory interactive fiction worlds using the deterministic `zerostory` CLI.
---

# ZeroStory World Authoring

ZeroStory v2 is a fully deterministic, file-first toolchain. You author plain Git-tracked JSON files and media assets; the `zerostory` CLI validates, simulates, translates, and compiles them into a headless World Pack (`dist/`).

## Source Layout

```text
my-world/
  world.json                       # Rules, stats, axes, endings, archetypes, media config
  storylets/<chunkId>/<id>.json    # One storylet per file (id MUST match filename stem)
  storylets/global/<id>.json       # Optional global storylets available in every chunk
  locales/<lang>/<chunkId>.json    # Secondary locale flat key-value overlays
  .zerostory-i18n/<lang>.lock.json # Per-locale SHA-256 baseline for stale-key detection
  identity-pool.json               # Optional persona pool (generated or hand-edited)
  assets/scenes/<bgTag>.<ext>      # 1:1 scene art (.svg, .png, .webp, .jpeg)
  assets/characters/pack.json      # Character manifest (v1 flat entries or v2 layered rig)
  assets/audio/<audioTag>.<ext>    # Audio assets (.mp3, .ogg, .wav) for BGM/SFX
```

- Keep default-locale prose **inline** in `world.json` and `storylets/`. Do **not** create `locales/<defaultLocale>/`.
- Lower `priority` numbers evaluate **first** for endings, archetypes, and beat checkpoints. Higher `priority` numbers win for `character.moodRules[]` and `character.rules[]`.
- Use `--json` on CLI commands for structured `CliJsonEnvelope` output (`summary` holds pre-truncation counts; diagnostics cap at `--limit 50` unless `--all` is passed).
- Exit codes: `0` pass, `1` validation/simulation failure, `2` usage/legacy/missing-dependency/IO error.

## Authoring Loop

1. **Scaffold** a new world (if starting from scratch):
   ```sh
   zerostory init my-world --template minimal --json
   ```
2. **Fetch live schemas** instead of guessing field names:
   ```sh
   zerostory schema world --json
   zerostory schema storylet --json
   zerostory schema all --json
   ```
3. **Edit small files**: update `world.json`, add/edit `storylets/<chunkId>/<id>.json`, and add scene assets under `assets/scenes/`.
4. **Validate** structure, media, Unicode TF-IDF dedup, and i18n parity:
   ```sh
   zerostory validate [worldDir] --json
   zerostory validate [worldDir] --only static,dedup --chunk chunk_day1 --json
   ```
   Pass `--strict` to treat warnings (such as aspect-ratio drift) as errors.
5. **Inspect graph links** before fixing broken predicates or endings:
   ```sh
   zerostory inspect [worldDir] --id <id> --kind flag|item|ending|storylet|bgTag|audioTag --json
   ```
6. **Translate secondary locales** and manage lockfiles:
   ```sh
   zerostory i18n diff [worldDir] --json
   zerostory i18n diff [worldDir] --update-lock --locale th --json
   ```
   Never run `--update-lock` without `--locale <lang>` or `--all-locales`.
7. **Simulate & replay** for balance and ending reachability:
   ```sh
   zerostory simulate [worldDir] --runs 250 --json
   zerostory simulate [worldDir] --runs 1000 --report --include-traces --json
   zerostory replay [worldDir] --seed 1 --strategy greedy --json
   ```
   Use `--runs 250` for fast inner-loop checks and `--runs 1000` for release gates. Follow any `bridgeBrief` items to connect unreachable endings or dead ends.
8. **Build** the headless World Pack (`dist/`):
   ```sh
   zerostory build [worldDir] --json
   zerostory build [worldDir] --with-web --json   # Emits both dist/ and dist-web/__pack__/
   ```
9. **Preview or open Studio**:
   ```sh
   zerostory preview [worldDir]
   zerostory studio [dir]
   ```

## Dynamic Character Rig (`schemaVersion: 2`)

- **Pack manifest (`assets/characters/pack.json`):** Set `"schemaVersion": 2`, uniform `"canvas": { "width", "height" }`, `"format"` (`svg|webp|png|jpeg`), `"pixelated"`, ordered `"slots": [{ id, z, optional?, stack?, anchorFrom? }]`, and `"parts": { [slotId]: [{ id, path, variants?, anchors? }] }`.
  - Non-`optional` slots pick a deterministic base identity part **once** per playthrough from `state.seed`. `optional: true` slots start empty until a rule activates them.
  - `anchorFrom` offsets a child slot by `parentPart.anchors[childSlotId]` (`[dx, dy]` in `canvas` pixels, cumulative along the chain; if the parent slot is empty/hidden, children are omitted).
  - Backward-compatible `schemaVersion: 1` flat `entries` packs (and single `default.<ext>` fallbacks) continue to work.
- **Reactive rules (`world.json` → `character.rules[]`):** Each rule has `slot`, `condition` (`PredicateSchema`: `cmp`, `cmp_phase`, `has_flag`, `has_item`, `tick_between`, `npc_exists`, `npc_affinity`, `and`/`or`/`not`), `priority` (integer, default `0`, **higher wins**), and optional `part`, `variant`, or `hide: true`.
  - Non-stacked slots (`stack: false`) cascade `hide`, `part`, and `variant` independently by descending priority.
  - Stacked slots (`stack: true`, e.g. `status_fx` / `injury`) render all matching `part` rules simultaneously in ascending priority order so higher-priority overlays draw on top.

## Life-Sim Layer (`sourceSchemaVersion: 2`, `schemaVersion: 4`)

- **Unbounded stats (currencies):** Omit `max` on a `stats[]` entry in `world.json` (e.g. `money`) for currency stats with only a `min` floor; `axes[]` remain bounded with required finite `max`.
- **Unified Items, Inventory & Shop (`world.json` → `items[]`, `maxItemActionsPerPhase?`):**
  - Each item defines `id`, `label`, optional `description`, `kind` (`consumable | gift | keepsake`), optional `maxStack` (defaults to `1` for keepsakes, `99` for consumables/gifts), optional `price: { stat, amount }`, `shopCondition`, `shopLimitPerRun`, and `AtomicEffect[]` hooks (`useEffects`, `giftEffects`, `onAcquire` firing once on each `0 -> >=1` transition).
  - `AtomicEffect` is limited to non-reentrant ops (`stat_delta`, `axis_delta`, `set_flag`, `clear_flag`, `add_milestone`, `npc_delta`) and never advances `phase`, spawns/kills NPCs, or mutates inventory. Do not target `"$active"` in `useEffects` or `onAcquire`.
- **Procedural Cast & Active Relationships (`world.json` → `cast`):**
  - Declare locale-aligned `namePools`, optional `traitPool`, `templates[]` (`family | friend | partner | pet`), `actions[]` (bounded by `maxSocialActionsPerPhase`, per-NPC `cooldownPhases`, and optional `maxUsesPerRun`), and `maxCastSize` (living NPC cap, default `12`, archive cap `32`).
  - Storylets can target an eligible NPC via `targetNpc: { category?, templateId?, status?, minAffinity?, maxAffinity?, pick? }` and interpolate `{{npc.name}}`, `{{npc.role}}`, `{{npc.affinity}}`, and `{{npc.trait}}` across locales. Do not use `target: "$active"` inside `storylet.condition`.
  - Cast and items are independently opt-in: worlds omitting `cast` render a 2-tab shell; worlds declaring `cast` render a 3-tab shell (`Story | Cast | You`).

## Media & Optional Generators

- **Default scene aspect ratio is `1:1`** (`tolerance: 0.05`). Square art matches PixelLab and standard AI image generators and fits the `1080x1920` result card's `1080x1080` square stage without cropping.
- Set `"pixelated": true` in `media` or character packs/entries for crisp pixel art (`image-rendering: pixelated`).
- **Audio (`audioTag` & `sfxTag`):** Supply real `.mp3`, `.ogg`, or `.wav` assets under `assets/audio/<tag>.<ext>` (for production worlds, generated with dedicated sound tools such as ElevenLabs or sound libraries, parallel to PixelLab for images). Set `audioTag` on storylets/endings for scene BGM (persists across silent storylets; fades out on endings without `audioTag`) and `sfxTag` on actions/storylets/endings for one-shot SFX. Override looping per track via `audio.tracks.<tag>.loop` in `world.json`.
- SVGs are strictly sanitized (no `<script>`, `<foreignObject>`, event handlers, `<!DOCTYPE>`, external URLs, or inline `style`). Raster images are header-probed for bounds.
- Optional deterministic generators (placeholder/mock/test assets; `characters`/`identity` require `optionalDependencies` installed, `sfx` is zero-dependency):
  ```sh
  zerostory generate characters [worldDir] --json                             # v1 DiceBear character pack
  zerostory generate identity [worldDir] --json
  zerostory generate sfx [worldDir] --json                                   # Uses world.json audio.generator
  zerostory generate sfx [worldDir] --preset storm --tag storm_bg --json     # Mock/test single .wav track
  ```
- Install this skill into an agent harness anytime:
  ```sh
  zerostory skills install --harness all --json
  ```
