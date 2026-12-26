---
name: zerostory
description: Author, validate, translate, simulate, and build ZeroStory interactive fiction worlds using the deterministic `zerostory` CLI.
---

# ZeroStory World Authoring

ZeroStory v3/v5 (`sourceSchemaVersion: 3`, compiled runtime `schemaVersion: 5`) is a fully deterministic, file-first toolchain. You author plain Git-tracked JSON files and media assets; the `zerostory` CLI validates, simulates, translates, and compiles them into a headless World Pack (`dist/`).

## Source Layout

```text
my-world/
  world.json                       # Rules, stats, axes, theme, focusLoop, milestones, endings, archetypes, media config
  storylets/<chunkId>/<id>.json    # One storylet per file (id MUST match filename stem)
  storylets/global/<id>.json       # Optional global storylets available in every chunk
  locales/<lang>/<chunkId>.json    # Secondary locale flat key-value overlays (+ optional global_storylets.json merged into global)
  .zerostory-i18n/<lang>.lock.json # Per-locale SHA-256 baseline for stale-key detection
  identity-pool.json               # Optional persona pool (supports optional cityWeights[] and jobWeights[])
  assets/scenes/<bgTag>.<ext>      # 1:1 scene art (.svg, .png, .webp, .jpeg)
  assets/characters/pack.json      # Character manifest (v1 flat entries or v2 layered rig)
  assets/audio/<audioTag>.<ext>    # Audio assets (.mp3, .ogg, .wav) for BGM/SFX
```

- Keep default-locale prose **inline** in `world.json` and `storylets/`. Do **not** create `locales/<defaultLocale>/`.
- External world repos can be symlinked under `worlds/<name>-local` (ignored by `.gitignore` and safely discovered by Studio). Interior symlinks inside a world directory are always rejected.
- Lower `priority` numbers evaluate **first** for endings, archetypes, milestones, and beat checkpoints. Higher `priority` numbers win for `character.moodRules[]` and `character.rules[]`. `labelRules[]` and `themeRules[]` are first-match-wins in array declaration order.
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
4. **Validate** structure, WCAG AA theme contrast, media, Unicode TF-IDF dedup (English + Thai stop-words), and bilingual i18n parity:
   ```sh
   zerostory validate [worldDir] --json
   zerostory validate [worldDir] --only static,dedup --chunk chunk_day1 --json
   ```
   Pass `--strict` to treat warnings (such as aspect-ratio drift or `STAT_SET_OUT_OF_BOUNDS`) as errors. Configure per-locale `qa.localeRules.<lang>.latinAllowlist` for domain abbreviations (e.g. `["BTS", "MRT"]`) in Thai-default or Thai-overlay worlds.
5. **Inspect graph links** before fixing broken predicates or endings:
   ```sh
   zerostory inspect [worldDir] --id <id> --kind flag|item|ending|storylet|bgTag|audioTag|milestone --json
   ```
6. **Translate secondary locales** and manage lockfiles:
   ```sh
   zerostory i18n diff [worldDir] --json
   zerostory i18n diff [worldDir] --update-lock --locale th --json
   ```
   Never run `--update-lock` without `--locale <lang>` or `--all-locales`.
7. **Simulate & replay** for balance, ending/archetype/milestone/focus coverage:
   ```sh
   zerostory simulate [worldDir] --json
   zerostory simulate [worldDir] --runs 5000 --report --include-traces --json
   zerostory replay [worldDir] --seed 1 --strategy greedy --json
   ```
   Defaults to `--runs 5000` (pass `--runs 250` for fast inner-loop checks). Follow any `bridgeBrief` items to connect unreachable endings or dead ends.
8. **Build** the headless World Pack (`dist/`):
   ```sh
   zerostory build [worldDir] --json
   zerostory build [worldDir] --with-web --json   # Emits dist/, dist-web/__pack__/, 1200x630 og-image.png, and manifest.webmanifest
   ```
9. **Preview or open Studio**:
   ```sh
   zerostory preview [worldDir]
   zerostory studio [dir]
   ```

## Multi-Era, Theme, Focus & Compendium Primitives (`sourceSchemaVersion: 3`, `schemaVersion: 5`)

- **Stats & Multi-Era Presentation (`world.json` → `stats[]`, `axes[]`):**
  - Omit `max` for unbounded currency stats; `axes[]` remain bounded with finite `max`.
  - Add optional `description` on `stats[]` and `axes[]` (compiled to `stat.<id>.desc` / `axis.<id>.desc`) to explain each status via tap/hover HUD tooltips, Dossier rows, and Studio Preview.
  - Set `displayMode` (`"bar" | "value" | "badge" | "hidden"`; `"bar"` requires `max`) and first-match-wins `labelRules: [{ id, condition, label, displayMode? }]` (compiled to `stat.<statId>.label.<ruleId>`).
  - Set `initialRange: [minInt, maxInt]` to deterministically roll starting integer values via FNV-1a `(seed, stat.id)` without consuming `rngState`.
  - Use `{ "op": "stat_set", "stat": "<id>", "value": <n> }` on interactive storylet actions (never in `AtomicEffect`) for era jumps or absolute resets.
- **WCAG-Verified Light/Dark Themes & Result Card Stamps (`world.json` → `theme`, `themeRules[]`, `resultCard`):**
  - Replace positional `palette` with optional `theme: { surface, ink, accent, secondary }` (all `#RRGGBB`) and first-match-wins `themeRules: [{ id, condition, theme }]`. Static validation enforces WCAG AA (`ink` on `surface`/`cardSurface` >= 4.5:1; `accent`/`secondary` on `surface` >= 3.0:1).
  - Add optional `resultCard.stampRules: [{ id, condition, label }]` (compiled to `card.stamp.<ruleId>`, rendering up to 3 matching stamps on the `1080x1920` PNG card).
- **Daily Deterministic Challenge & Viral Sharing:**
  - `@zerostory/engine` exports `deriveDailySeed(slug, YYYY-MM-DD)`, `getDailyDateString()`, and `isDailyCompleted()`, persisting compact `lastDailyDate` in `CompendiumState`.
  - Pass `?daily=1` to launch today's deterministic Daily Challenge; localize with optional `uiLabels` (`ui.daily.play`, `ui.daily.badge`, `ui.daily.completed`, `ui.compendium.newBadge`, `ui.share.copyCaption`, `ui.share.captionCopied`).
  - `zerostory build --with-web` auto-generates a `1200x630` `og-image.png` (or uses an optional `assets/og-image.png` / `assets/cover.png` cover) plus a standalone PWA `manifest.webmanifest`.
- **Milestones & Compendium Metadata (`world.json` → `milestones[]`, `endings[]`, `archetypes[]`):**
  - Declare milestones with `{ id, label, priority?, era?, rare?, secret?, hint? }` and emit bare `milestoneId` in `{ "op": "add_milestone", "milestoneId": "<id>" }` (validated by `UNKNOWN_MILESTONE_ID`).
  - Optional `hint` strings compile symmetrically to `ending.<id>.hint`, `arch.<id>.hint`, and `m.<id>.hint`. Locked `secret: true` entries count in the Compendium denominator and mask text + ARIA as `???`.
- **Optional Focus Auto-Tick Layer (`world.json` → `focusLoop`):**
  - Configure `{ defaultFocusId, bgTag?, audioTag?, defaultInterruptChance, minTicksBetweenInterrupts, maxTicksWithoutInterrupt, maxJournalEntries?, modes[] }`. `defaultFocusId` must point to an unconditional mode (`NO_UNCONDITIONAL_FOCUS_MODE`).
  - Each mode defines `{ id, label, condition?, timeCost?, effects: AtomicEffect[], logTexts[], interruptChance?, bgTag?, audioTag?, sfxTag? }`. `focus.<modeId>.log.<index>` entries stay under prose i18n QA.
  - Off-storylet commands (Cast, Shop, Items) are allowed during focus-idle; `activeFocusId` reconciles automatically across era transitions.
- **Era-Gated Cast & Items (`world.json` → `cast`, `items[]`):**
  - Add `availableCondition` on `cast.templates[]` to scope NPCs to specific eras/states while keeping `npc_exists` global across eras.
  - Add `useCondition` on consumable `items[]` to gate item usage cleanly without breaking storylet invariants.

## Dynamic Character Rig (`schemaVersion: 2`)

- **Pack manifest (`assets/characters/pack.json`):** Set `"schemaVersion": 2`, uniform `"canvas": { "width", "height" }`, `"format"` (`svg|webp|png|jpeg`), `"pixelated"`, ordered `"slots": [{ id, z, optional?, stack?, anchorFrom? }]`, and `"parts": { [slotId]: [{ id, path, variants?, anchors? }] }`.
  - Non-`optional` slots pick a deterministic base identity part **once** per playthrough from `state.seed`. `optional: true` slots start empty until a rule activates them.
  - `anchorFrom` offsets a child slot by `parentPart.anchors[childSlotId]` (`[dx, dy]` in `canvas` pixels, cumulative along the chain; if the parent slot is empty/hidden, children are omitted).
  - Backward-compatible `schemaVersion: 1` flat `entries` packs (and single `default.<ext>` fallbacks) continue to work.
- **Reactive rules (`world.json` → `character.rules[]`):** Each rule has `slot`, `condition` (`PredicateSchema`), `priority` (integer, default `0`, **higher wins**), and optional `part`, `variant`, or `hide: true`.

## Media & Optional Generators

- **Default scene aspect ratio is `1:1`** (`tolerance: 0.05`). Square art fits the `1080x1920` result card's `1080x1080` square stage without cropping.
- Set `"pixelated": true` in `media` or character packs/entries for crisp pixel art (`image-rendering: pixelated`).
- **Audio (`audioTag` & `sfxTag`):** Supply `.mp3`, `.ogg`, or `.wav` assets under `assets/audio/<tag>.<ext>`. Set `audioTag` on storylets/endings/focus modes for BGM and `sfxTag` on actions/storylets/endings/focus modes for one-shot SFX.
- SVGs are strictly sanitized (no `<script>`, `<foreignObject>`, event handlers, `<!DOCTYPE>`, external URLs, or inline `style`). Raster images are header-probed for bounds.
- Optional deterministic & production generators:
  ```sh
  zerostory generate characters [worldDir] --json
  zerostory generate identity [worldDir] --json
  zerostory generate sfx [worldDir] --json
  zerostory generate sfx [worldDir] --preset storm --tag storm_bg --json
  zerostory generate sfx [worldDir] --provider elevenlabs --skip-existing --dry-run --json
  zerostory generate sfx [worldDir] --provider elevenlabs --skip-existing --only sfx_choice --json
  ```
  `--provider elevenlabs` reads `ELEVENLABS_API_KEY` from the environment, checks remaining credits via `GET /v1/user/subscription` (aborting below 1,000 credits), reads `data/audio-prompts.json` (or `--prompts <path>`), normalizes MP3 loudness when `ffmpeg` is installed, and verifies `< 2 MB` per track.
- Install this skill into an agent harness anytime:
  ```sh
  zerostory skills install --harness all --json
  ```
