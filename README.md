# ZeroStory

A deterministic, file-first interactive fiction engine and CLI toolchain built for creators and external AI coding agents (Claude Code, Antigravity, Codex, Pi).

ZeroStory contains **zero internal LLM code**: you author plain Git-tracked JSON files (`world.json`, `storylets/<chunkId>/<id>.json`, `locales/<lang>/`) and media assets (`1:1` default for PixelLab / AI image generators), then use the `zerostory` CLI to validate, simulate, translate, preview, and compile headless World Packs (`dist/`).

## Public Packages

| Package | Path | Description |
| --- | --- | --- |
| `@zerostory/schema` | `packages/schema` | Shared Zod source/runtime schemas and `SCHEMA_REGISTRY` |
| `@zerostory/engine` | `packages/engine` | Pure TypeScript QBN runtime (**zero runtime dependencies**, ESM `.js` + `.d.ts`) — storylet matching, focus auto-tick loop, cast/shop/inventory, age & mortality, dynamic character rigs, identity pools, compendium, daily seeds, autopilot, chronicle, and cohort comparison |
| `@zerostory/harness` | `packages/harness` | Static validator (with world-configurable `coherenceRules`), Unicode `Intl.Segmenter` TF-IDF dedup, locale-agnostic i18n QA, seeded Monte Carlo simulator (multi-strategy bots including `smart_human`, identity pool & NPC spawn scoring), and CSP-safe HTML Coverage Heatmap report |
| `@zerostory/compiler` | `packages/compiler` | Source loader, `fs-security`, SVG sanitizer, image/audio magic-byte probe, i18n lockfile diff, headless World Pack exporter, virtual preview server, and optional generators (DiceBear characters, Faker identity pools, procedural SFX synth & ElevenLabs audio) |
| `@zerostory/studio` | `apps/studio` | Local authoring & inspection Studio (`127.0.0.1:<port>`) with cookie-free preview host (`localhost:<previewPort>`), `ETag`/`If-Match` `world.json` Recipe Editor, Storylets browser & editor, embedded Coverage Heatmap, `9:16` Preview with Focus Loop sandbox inspector, SSE watcher, and symlink-confined `.zip` export (Bun `>= 1.2`) |
| `@zerostory/cli` | `packages/cli` | `zerostory` CLI binary with `--json` envelopes and portable `SKILL.md` installer (Bun `>= 1.2`) |

`apps/web` is the internal zero-framework, zero-Zod `9:16` mobile dev preview shell used by `zerostory preview` and Studio's preview iframe, with a built-in neutral preview theme, fallback EN/TH labels, Cast/Shop/Compendium/Character Dossier/Personality Axes/Life Chronicle views, daily seed & seed modal, audio playback, `--scene-aspect`, `pixelated` art, and `1080×1920` Canvas 2D result card preview. Production games build their own independent web UI (custom themes, UI chrome, birth reveals, OG/share cards) against `@zerostory/engine` and the compiled `dist/` World Pack.

## World Source Layout

```text
my-world/
  world.json                       # Rules, stats, axes, focusLoop, age, cast, items, milestones, endings, archetypes, coherenceRules, media
  storylets/<chunkId>/<id>.json    # One storylet per file (id matches filename stem)
  storylets/global/<id>.json       # Optional global storylets available in every chunk
  locales/<lang>/<chunkId>.json    # Secondary locale flat key-value overlays (+ optional global_storylets.json)
  .zerostory-i18n/<lang>.lock.json # Per-locale SHA-256 baseline for stale-key detection
  identity-pool.json               # Optional persona pool (supports weighted cities, jobs, and career profiles)
  assets/scenes/<bgTag>.<ext>      # 1:1 scene art (.svg, .png, .webp, .jpeg)
  assets/characters/pack.json      # Character manifest (flat entries or layered anchored rig)
  assets/audio/<audioTag>.<ext>    # Audio assets (.mp3, .ogg, .wav) for BGM and SFX
```

External world repos can be symlinked under `worlds/<name>-local` (gitignored and discovered by Studio).

## Prerequisites

- [Bun](https://bun.sh/) (`>= 1.2`) for running `@zerostory/cli` and `@zerostory/studio`
- Node, Bun, Vite, Next.js, SvelteKit, or any browser bundler for consuming `@zerostory/engine` and `@zerostory/schema`

## Quick Start

```bash
bun install
bun run build:packages
bun run build:web
bun run build:studio
```

Run the deterministic CLI against the committed reference world [`worlds/lighthouse-test/`](worlds/lighthouse-test/world.json):

```bash
bun run zerostory validate worlds/lighthouse-test --json
bun run zerostory i18n diff worlds/lighthouse-test --json
bun run zerostory simulate worlds/lighthouse-test --runs 5000 --report --json
bun run zerostory build worlds/lighthouse-test --json
bun run zerostory preview worlds/lighthouse-test
```

Install the portable agent skill into your coding-agent harness:

```bash
bun run zerostory skills install --harness all --json
```

Launch local Web Studio (discovers worlds in the target directory):

```bash
bun run studio worlds
```

## CLI Commands

```text
zerostory init [dir] [--template minimal|lighthouse] [--json]
zerostory schema <world|storylet|locale|identity|manifest|diagnostics|all> [--json]
zerostory validate [worldDir] [--only static,dedup,i18n,media] [--chunk <id>] [--storylet <id>] [--locale <lang>] [--limit 50|--all] [--strict] [--json]
zerostory i18n diff [worldDir] [--locale <lang>] [--update-lock] [--all-locales] [--allow-partial] [--json]
zerostory simulate [worldDir] [--runs 5000] [--seed 1] [--strategy all|smart_human|greedy|cautious|reckless|explorer|random] [--report] [--include-traces] [--max-traces 3] [--limit 50|--all] [--json]
zerostory replay [worldDir] --seed <n> [--strategy random|greedy|reckless|cautious|explorer|smart_human] [--choices <id,id,...>] [--json]
zerostory inspect [worldDir] --id <id> [--kind <kind>] [--json]
zerostory generate <characters|identity|sfx> [worldDir] [--profile <id>] [--provider synth|elevenlabs] [--preset <name> --tag <id> --seed <str>] [--skip-existing] [--dry-run] [--json]
zerostory build [worldDir] [--out <dir>] [--force] [--strict] [--json]
zerostory preview [worldDir] [--port 4174] [--no-open]
zerostory studio [dir] [--port 4173] [--no-open]
zerostory skills install [--target <path>] [--harness agents|claude|codex|antigravity|pi|all] [--force] [--json]
```

Exit codes: `0` pass, `1` validation/simulation gate failure, `2` usage error, legacy `recipe.json`-only directory, missing optional dependency, or I/O error.

## Custom Web UI Consumption (ESM)

```ts
import { createGameSession, DeterministicButtonRouter } from "@zerostory/engine";

const { session, view } = await createGameSession({
  packUrl: "/packs/lighthouse-test",
  router: new DeterministicButtonRouter(),
  preferredLocale: "en",
});
```

Install `@zerostory/schema` alongside `@zerostory/engine` if you need TypeScript `.d.ts` definitions.

## Included Worlds

- **[`worlds/lighthouse-test/`](worlds/lighthouse-test/world.json)** — Compact runnable reference world (`2-Night Storm Lighthouse`, 12 storylets across 2 chunks, 3 endings, EN + TH, `1:1` SVGs, DiceBear characters, synthesized audio, Cast/Shop/Items, and identity pool).
- **[`worlds/island-7-days/`](worlds/island-7-days/world.json)** — Full 7-day survival reference world (`7-Day Deserted Island Survival`, 151 storylets across 7 daily chunks, 4 endings, EN + TH, `1:1` scenes, DiceBear characters, and Cast system).

## Development & Verification

```bash
bun run build:packages   # Compile all 6 public packages to ESM .js + .d.ts
bun run build:web        # Build apps/web/dist-shell/ (zero-Zod dev preview shell)
bun run build:studio     # Build Studio SvelteKit UI (apps/studio/ui/build/)
bun run typecheck        # Type-check all packages, apps/web, and apps/studio
bun run lint             # Biome check
bun test                 # Run unit & integration tests
bun run precommit        # Run lint, build packages + web/world bundles, typecheck, and test together
bun run smoke:web        # Playwright smoke test against worlds/lighthouse-test/dist
```

## License

Apache License 2.0
