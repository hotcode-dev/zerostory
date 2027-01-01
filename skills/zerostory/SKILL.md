---
name: zerostory
description: Plan (via Grill-Me interview), author, validate, translate, simulate, and build ZeroStory interactive fiction worlds with the deterministic `zerostory` CLI. Always enters Grill-Me / Plan Mode first (asking the human in rounds before writing files) when starting a new world or major expansion.
---

# ZeroStory World Authoring

ZeroStory v3/v5 (`sourceSchemaVersion: 3`, compiled runtime `schemaVersion: 5`) is a deterministic, file-first toolchain. You plan the world with the human, author plain Git-tracked JSON files and media assets, and use the `zerostory` CLI to validate, simulate, translate, and compile a headless World Pack (`dist/`).

## Mode Routing

Pick one branch before taking any action:

- **New world, open-ended concept, or major expansion** (new era/chunk, new pacing/focus system, new stat/cast/ending arc) → Run **Phase 1: Grill-Me / Plan Mode** first. Do **not** run `zerostory init`, create or edit `world.json`, author storylets, or generate assets until the design frontier is empty and the human explicitly approves the compiled **World Plan**.
- **Targeted edit or CLI maintenance on an existing world** (fixing `validate` diagnostics, updating `locales/`, running `simulate`/`replay`/`inspect`/`build`, or implementing a storylet/item whose spec is already settled) → Skip Phase 1 and run **Phase 2: Authoring & CLI Loop** (pause to ask only if an unsettled design choice blocks the edit).

## Phase 1: Grill-Me / Plan Mode (Ask Human First)

Interview the human relentlessly until you reach a shared, unambiguous **World Plan**. Map every unsettled choice as a **design tree** and work it in **rounds**.

Before asking Round 1 on a new world or major expansion, read [`examples/siam-chronos-qa.md`](examples/siam-chronos-qa.md) for a complete worked 3-round Q&A and World Plan calibrated on `siam-chronos` (*ข้ามเวลา ป่วนสยาม*).

### Interview Rules

1. **Ask the whole frontier per round.** The **frontier** is every unsettled decision whose prerequisites are already answered. Hold downstream questions that depend on an open answer for the next round.
2. **Recommend concrete defaults.** Format each question with a numbered header and a recommended answer worded so "yes" accepts it, then stop and wait for the human's reply:

```markdown
❓ **Q1** - **<decision title>**: <concise question with concrete options>

➡️ <recommended answer>

---

❓ **Q2** - **<decision title>**: <concise question with concrete options>

➡️ <recommended answer>
```

3. **Look up facts; ask only decisions.** Check existing files, git layout, assets, and live schemas (`zerostory schema world --json`, `zerostory schema storylet --json`) yourself. Never ask the human facts you can inspect from the workspace or CLI.
4. **Skip settled branches.** Prune any branch the human's prompt already decided; confirm ambiguous edges instead of re-asking settled details.

### World Design Tree

Walk these five branches across rounds (unlocking deeper questions only after upstream decisions settle):

1. **Premise, Tone & Languages** — core hook/setting, tone (satire, survival, cozy, noir, drama), `defaultLocale` (inline prose) + secondary `locales[]`, `qa.i18nProfile` (`generic` vs `mobile-compact`), domain `latinAllowlist` (for non-Latin default locales), and persona `identity` (`countries`, `enableProseTokens`).
2. **Structure, Pacing & Lifecycle** — classic turn-by-turn QBN vs `focusLoop` auto-tick life-sim; `chunkStrategy` (`by_region` / `by_phase` / `by_day` / `by_chapter` / `single`) and chunk triggers; clock (`ticksPerPhase`, `maxPhase`); optional Traveler `age` and health-modulated natural `mortality`.
3. **Core Mechanics (Stats, Axes, Focus, Cast & Items)** — bounded `bar` vs unbounded currency `value` vs `badge` vs `hidden` stats, `initialRange`, era/state-adaptive `labelRules[]` or `partitionByStat`; bipolar `axes[]`; unconditional default + gated `focusLoop.modes[]`; era/state-gated `cast.templates[]` (`availableCondition`) and `items[]` (`useCondition`, consumables, shop/collectibles, `itemStoryletBoost`).
4. **Replayability, Endings & Compendium** — ending mix (`rescue` / `secret` / `death` + required `fallbackEndingId`), target `qa.winRateBand` & `maxEndingShare`, collectible `archetypes[]` and `milestones[]` (`era`, `rare`, `secret`, `hint`), cross-chunk butterfly flags, and `qa.coherenceRules[]` to prevent cross-era asset leaks.
5. **Media, Character Rig & Delivery** — scene art style & `media.sceneAspect` (default `1:1`, `pixelated`), character presentation (`schemaVersion: 2` layered rig + `character.rules[]` vs `schemaVersion: 1` flat pack vs DiceBear pre-gen), audio (`assets/audio/` synth presets vs ElevenLabs vs silent), and delivery target (headless `dist/` + `zerostory preview` vs independent custom web app owning themes, UI chrome, birth reveals, stamps, and OG cards).

### Plan Approval Gate

The interview ends only when the frontier is empty and nothing is silently assumed. Present a concise **World Plan** covering:

- Identity (`slug`, `defaultLocale`, `locales[]`, `identity`)
- Structure & pacing (`chunkStrategy`, chunks + triggers, clock, optional `age` / `focusLoop`)
- Mechanics (stats + `displayMode`/`labelRules`, axes, focus modes, cast, items)
- Endings, archetypes, milestones, butterfly flags, and QA gates (`winRateBand`, `coherenceRules`)
- Media, character rig, audio, and web delivery boundary
- Vertical-slice authoring order (e.g. Slice 1: `world.json` + playable vertical slice + `validate`/`simulate`; Slice 2: full storylet catalog; Slice 3: secondary locales + `--update-lock`; Slice 4: art/rig/audio + `build`)

**Wait for explicit human confirmation** of the World Plan before running `zerostory init` or writing any world files.

## Phase 2: Authoring & CLI Loop

1. **Scaffold** a new world (if starting from scratch):
   ```sh
   zerostory init my-world --template minimal --json
   # Or scaffold world + production web starter together:
   zerostory init my-world --template minimal --with-web --json
   ```
2. **Fetch live schemas** instead of guessing field names:
   ```sh
   zerostory schema world --json
   zerostory schema storylet --json
   zerostory schema all --json
   ```
3. **Edit small files**: update `world.json`, add/edit `storylets/<chunkId>/<id>.json`, and add scene assets under `assets/scenes/`.
4. **Validate** structure, media, coherence rules, Unicode TF-IDF dedup (English + Thai stop-words), and bilingual i18n parity:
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
   ```
   Production websites (custom themes, UI chrome copy, birth reveals, OG cards, PWA manifests) live in each game's independent web app consuming `@zerostory/engine` and `dist/` — see **Phase 3** below.
9. **Preview or open Studio**:
   ```sh
   zerostory preview [worldDir]
   zerostory studio [dir]
   ```

## Phase 3: Production Web App & Deployment

When shipping a public game website (beyond local `zerostory preview`), scaffold the official **Vite 6 + Svelte 5 + Tailwind CSS v4 + Cloudflare Workers** production starter directly into the world repository:

```sh
# Add the production web starter to an existing authored world (reads world.json metadata)
zerostory init [worldDir] --template web --json
```

Pass `--force` only if intentionally regenerating starter files.

### Customization Boundary (Never Put Presentation Config in `world.json`)

- **Theme & typography:** Edit semantic CSS custom properties (`--bg`, `--surface`, `--ink`, `--accent`, `--rule`) in `web/src/app.css`.
- **Brand, OG tags & PWA manifest:** Edit `web/src/config/site.ts` and `web/index.html` (place optional `assets/og-image.png` to auto-bundle `/og-image.png`).
- **UI chrome copy:** Edit `web/src/i18n/index.ts` (world narrative copy stays in `world.json`, `storylets/`, and `locales/`).
- **Social share cards (`4:5` Feed & `9:16` Story):** Customize `web/src/lib/card-renderer.ts`, which renders directly from `@zerostory/engine`'s locale-live `ShareCardSnapshot` for both live game-over screens and Past Runs.

### Run Archive, Story Reel & Reshareable Past Runs (`@zerostory/engine`)

`@zerostory/engine` automatically persists a compact, locale-free, URL-free slide draft (`zerostory:run-draft:<slug>`) during play and archives completed runs (`zerostory:run-archives:<slug>`, capped at 20 runs / 256 KB, surviving `worldHash` updates) alongside `CompendiumState.memorialLog`:

- **Live Story Reel:** Read `view.slides` (`RunSlideView[]`, live-retranslated on `switchLocale`).
- **Past Runs & Reshareable Cards:** Use `loadRunArchives(storage, slug)`, `findRunArchive(archives, query)`, and `await projectMemorialRun(memorialEntry, archive, globalChunk, loader)` (or `session.projectPastRun(entry)`). This lazily loads only the referenced `locales/<lang>/<chunkId>.json` files, projects live localized slides + fresh `?v=` asset URLs + character rig layers, and cleanly synthesizes a reshareable `ArchivedRunView` even for legacy runs predating archiving.
- **Unified Card Contract:** Pass `toShareCardSnapshot(view)` for live endings and `ArchivedRunView` for Past Runs into the same card renderer. Use `extractStatTransitions(slides, statId)` to derive era paths or stat milestone timelines without custom storage.

### Build, Verify & Deploy

```sh
bun install
bun run build          # runs build:pack (dist/) then build:site (dist-site/ with __pack__/)
bun run check          # svelte-check TypeScript verification
bun run preview        # verify locally with HTTP Range audio support
npx wrangler deploy    # deploy dist-site/ via Cloudflare Workers static assets (wrangler.toml)
```

- `vite.config.ts` enforces a **Zero-Zod client bundle guard** (failing `vite build` if `zod` enters the client bundle) and serves `/__pack__/` with HTTP `Range` support for iOS/Safari audio.
- Because `vite.config.ts` sets `base: "./"` and outputs a self-contained static directory at `dist-site/`, you can also deploy `dist-site/` directly to Cloudflare Pages, Netlify, Vercel, or GitHub Pages.

## Source Layout

```text
my-world/
  world.json                       # Rules, stats, axes, age, focusLoop, milestones, endings, archetypes, media, qa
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
- Lower `priority` numbers evaluate **first** for endings, archetypes, milestones, and beat checkpoints. Higher `priority` numbers win for `character.moodRules[]` and `character.rules[]`. `labelRules[]` are first-match-wins in array declaration order.
- Use `--json` on CLI commands for structured `CliJsonEnvelope` output (`summary` holds pre-truncation counts; diagnostics cap at `--limit 50` unless `--all` is passed).
- Exit codes: `0` pass, `1` validation/simulation failure, `2` usage/legacy/missing-dependency/IO error.

## Multi-Era, Focus & Compendium Primitives (`sourceSchemaVersion: 3`, `schemaVersion: 5`)

- **Stats & Multi-Era Presentation (`world.json` → `stats[]`, `axes[]`):**
  - Omit `max` for unbounded currency stats; `axes[]` remain bounded with finite `max`.
  - Add optional `description` on `stats[]` and `axes[]` (compiled to `stat.<id>.desc` / `axis.<id>.desc`) to explain each status via tap/hover HUD tooltips, Dossier rows, and Studio Preview.
  - Set `displayMode` (`"bar" | "value" | "badge" | "hidden"`; `"bar"` requires `max`) and first-match-wins `labelRules: [{ id, condition, label, displayMode? }]` (compiled to `stat.<statId>.label.<ruleId>`). Use `partitionByStat` + `partitionInitials` when a stat (such as currency) maintains separate balances per era.
  - Set `initialRange: [minInt, maxInt]` to deterministically roll starting integer values via FNV-1a `(seed, stat.id)` without consuming `rngState`.
  - Use `{ "op": "stat_set", "stat": "<id>", "value": <n> }` on interactive storylet actions (never in `AtomicEffect`) for era jumps or absolute resets.
- **Traveler Age & Mortality (`world.json` → `age`):**
  - Configure optional `{ startAgeRange, yearsPerTick, minAge, maxAge, mortality: { startAge, baseChancePerTick, perYearSlope, maxChancePerTick, healthStatId, highHealthThreshold, highHealthMultiplier, lowHealthThreshold, lowHealthMultiplier, endingId } }` for deterministic aging and health-modulated natural mortality.
- **Daily Deterministic Challenge:**
  - `@zerostory/engine` exports `deriveDailySeed(slug, YYYY-MM-DD)`, `getDailyDateString()`, and `isDailyCompleted()`, persisting compact `lastDailyDate` in `CompendiumState`.
  - Visual themes, UI chrome labels, birth reveal screens, ending stamps, and share cards belong in each game's independent web UI, not `world.json`.
- **Milestones & Compendium Metadata (`world.json` → `milestones[]`, `endings[]`, `archetypes[]`):**
  - Declare milestones with `{ id, label, priority?, era?, rare?, secret?, hint? }` and emit bare `milestoneId` in `{ "op": "add_milestone", "milestoneId": "<id>" }` (validated by `UNKNOWN_MILESTONE_ID`).
  - Optional `hint` strings compile symmetrically to `ending.<id>.hint`, `arch.<id>.hint`, and `m.<id>.hint`. Locked `secret: true` entries count in the Compendium denominator and mask text + ARIA as `???`.
- **Optional Focus Auto-Tick Layer (`world.json` → `focusLoop`):**
  - Configure `{ defaultFocusId, bgTag?, audioTag?, defaultInterruptChance, minTicksBetweenInterrupts, maxTicksWithoutInterrupt, maxJournalEntries?, modes[] }`. `defaultFocusId` must point to an unconditional mode (`NO_UNCONDITIONAL_FOCUS_MODE`).
  - Each mode defines `{ id, label, condition?, timeCost?, effects: AtomicEffect[], logTexts[], interruptChance?, bgTag?, audioTag?, sfxTag? }`. `focus.<modeId>.log.<index>` entries stay under prose i18n QA.
  - Off-storylet commands (Cast, Shop, Items) are allowed during focus-idle; `activeFocusId` reconciles automatically across era transitions.
- **Era-Gated Cast, Items & Coherence QA (`world.json` → `cast`, `items[]`, `qa.coherenceRules[]`):**
  - Add `availableCondition` on `cast.templates[]` to scope NPCs to specific eras/states while keeping `npc_exists` global across eras.
  - Add `useCondition` on consumable `items[]` to gate item usage cleanly without breaking storylet invariants.
  - Add `qa.coherenceRules[]` (`bgTagPrefixes`, `audioTagPrefixes`, `allowedChunks`, `requireStatEquals`, `requireFlag`) to catch cross-era asset or chunk leaks during `zerostory validate`.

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
