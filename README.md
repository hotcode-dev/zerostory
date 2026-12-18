# ZeroStory

An open-source, local-first, build-time LLM storyteller game framework built with Bun and TypeScript.

ZeroStory shifts generative AI work from runtime to build time: an OpenAI-compatible LLM generates, verifies, and repairs a Quality-Based Narrative (QBN) storylet world, then compiles it into a static, chunked, lazy-loaded `9:16` mobile browser game that runs with **zero backend**, **zero per-play token cost**, and **deterministic gameplay**.

## Features

- **Build-Time Storylet Forge (`@zerostory/forge`)** — Sequentially generates a World Bible (stats, playstyle axes, flags, items, phases, endings, and scene briefs), storylet outline, branching storylets, sanitized SVG scene art, and localized prose, backed by stage-level content-hashed checkpoints.
- **Automated Verification & Repair Harness (`@zerostory/harness`)** — Closed-loop QA combining static schema/enum validation, TF-IDF premise deduplication, seeded Monte Carlo reachability and diversity simulation with automated bridge-storylet gap-filling, i18n placeholder checks, Playwright `9:16` smoke tests, and a self-contained HTML Coverage Heatmap report.
- **Lightweight `9:16` Mobile Web Shell (`@zerostory/web`)** — Zero-framework TypeScript runtime (`<20 KB` gzipped JS budget) with lazy-loaded chunk/SVG prefetching and a `1080x1920` Canvas 2D PNG result/obituary card exporter.
- **English-First i18n Separation** — Keeps structural game logic (`chunks/<chunkId>.json`) separate from prose (`locales/<lang>/<chunkId>.json`), authoring in English first with automated translation (e.g., Thai `th`).
- **Local Web Studio (`@zerostory/studio`)** — Local Bun HTTP/WebSocket dashboard + SvelteKit SPA to configure LLM providers and `WorldRecipe` files, stream live forge/harness progress, inspect the Phase/Beat Matrix and Coverage Heatmap, preview the `9:16` game, and export the static bundle.
- **Pluggable `ActionRouter`** — Routes player actions through a shared `ActionRouter` contract (`DeterministicButtonRouter` in v1) so bounded free-text routers can be added later without changing engine transitions or chunk loading.

## Monorepo Architecture

```text
packages/schema (@zerostory/schema)
   ^          ^                 ^                ^
   |          |                 |                |
packages/engine (@zerostory/engine)              |
   ^          ^                 |                |
   |          |                 |                |
apps/web   packages/harness (@zerostory/harness) |
(prebuilt       ^               ^                |
 static shell)  |               |                |
                |      packages/forge (@zerostory/forge)
                |               ^                |
                |               |                |
             apps/studio (@zerostory/studio) ----+
             (Bun HTTP/WS + SvelteKit SPA)
```

| Path | Package | Responsibility |
| --- | --- | --- |
| `packages/schema` | `@zerostory/schema` | Shared Zod v4 contracts (`GameState`, `WorldRecipe`, `WorldBible`, `Predicate`, `Effect`, `ActionRouter`, diagnostics, pipeline events) |
| `packages/engine` | `@zerostory/engine` | Pure TypeScript QBN runtime (zero DOM/Node/Bun dependencies), shared by `apps/web` and `packages/harness` |
| `packages/harness` | `@zerostory/harness` | Static validator, TF-IDF deduplicator, seeded Monte Carlo simulator, i18n QA, Playwright `9:16` smoke runner, and HTML Coverage Heatmap report generator |
| `packages/forge` | `@zerostory/forge` | Sequential LLM generation pipeline, SVG sanitizer, translator, checkpoint store, repair loop coordinator, and static bundle exporter |
| `apps/web` | `@zerostory/web` | Zero-framework `9:16` mobile browser shell and `1080x1920` PNG result card renderer (built into `apps/web/dist-shell/`) |
| `apps/studio` | `@zerostory/studio` | Local Bun HTTP/WebSocket server + SvelteKit UI for authoring recipes, monitoring builds, inspecting coverage, and previewing/exporting worlds |
| `worlds/` | — | World recipes (`recipe.json`), build checkpoints, exported static bundles (`dist/`), and coverage reports (`report.html`) |

## Prerequisites

- [Bun](https://bun.sh/) (`>= 1.2`)
- An OpenAI-compatible LLM endpoint (e.g., local vLLM, SGLang, Ollama, or hosted OpenAI-compatible API)
- Playwright Chromium (optional; pass `--skip-playwright` to skip browser smoke tests)

## Quick Start

1. **Install dependencies and build the static shells:**

   ```bash
   bun install
   bun run build:web
   bun run build:studio
   ```

2. **Start the local Web Studio:**

   ```bash
   bun run studio
   ```

   Studio binds to `http://127.0.0.1:4173` (override with `ZEROSTORY_STUDIO_PORT`) and prints a one-click authenticated launch URL containing the session token.

3. **Or run the Forge pipeline from the CLI:**

   ```bash
   # Fast smoke-test world (2 nights, 12 storylets, 4 endings)
   bun run forge --world worlds/lighthouse-test/recipe.json --skip-playwright

   # Full reference world (7-Day Deserted Island Survival: 150 storylets, 20 endings)
   bun run forge --world worlds/island-7-days/recipe.json
   ```

   Exported static files are written to `worlds/<slug>/dist/` along with a self-contained `worlds/<slug>/report.html`.

## CLI Reference

### Forge (`bun run forge`)

```bash
bun run forge --world <recipe.json> [--clean-cache] [--skip-playwright] [--base-url <url>] [--model <model>]
```

- `--world <recipe.json>` — Path to a `WorldRecipe` JSON file (required).
- `--clean-cache` — Ignore saved stage checkpoints and regenerate from scratch.
- `--skip-playwright` — Skip the Playwright `9:16` browser smoke test gate.
- `--base-url <url>` — Override the OpenAI-compatible API base URL.
- `--model <model>` — Override the model ID.

**Provider configuration precedence:** CLI flags > environment variables > `.zerostory/settings.json` > defaults.

| Setting | Env Var | Default |
| --- | --- | --- |
| Base URL | `ZEROSTORY_BASE_URL` | `http://127.0.0.1:8000/v1` |
| Model | `ZEROSTORY_MODEL` | `qwen4-35B-A3B` |
| API Key | `OPENAI_API_KEY` | *(unset)* |
| Studio Port | `ZEROSTORY_STUDIO_PORT` | `4173` |

### Harness (`bun run harness`)

Run standalone verification and regenerate the Coverage Heatmap report against an already-exported bundle:

```bash
bun run harness --world <worldDir> [--dist <distDir>] [--report <path>] [--skip-playwright]
```

## Included Worlds

- **[`worlds/island-7-days/recipe.json`](worlds/island-7-days/recipe.json)** — *7-Day Deserted Island Survival*: reference game targeting 150 storylets and 20 authored endings across 7 days (EN + TH).
- **[`worlds/lighthouse-test/recipe.json`](worlds/lighthouse-test/recipe.json)** — *2-Night Storm Lighthouse*: compact 12-storylet, 4-ending world for fast pipeline iteration and smoke testing (EN + TH).

## Development

```bash
bun run typecheck     # Type-check all packages, web shell, and Studio server + UI
bun run lint          # Run Biome lint & format checks
bun test              # Run unit and integration tests across the workspace
bun run build:web     # Build apps/web/dist-shell/ (enforces 20 KB gzip JS budget)
bun run build:studio  # Build Studio SvelteKit static UI
```

## Documentation

- [ZeroStory v1 Design Doc](docs/designs/zerostory-v1/design.md)

## License

Licensed under the Apache License 2.0.
