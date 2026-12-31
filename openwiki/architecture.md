---
type: architecture
title: Monorepo Architecture
description: ZeroStory is a Bun monorepo of six public packages and two apps; world source JSON flows through schema validation, the engine/harness, and the compiler exporter into a headless World Pack consumed by the web shell and Studio.
tags: [architecture, monorepo, bun, workspace, data-flow, build-pipeline]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-31T05:41:57.537Z
sources:
  - id: openwiki-source-c707fc248bc179630434a5e3
    resource: repo://.changeset/config.json
  - id: openwiki-source-bf5be0c9253ed1d07b502e10
    resource: repo://.githooks/pre-commit
  - id: openwiki-source-9ab161c6e9774cf771b19ced
    resource: repo://.zerofactory/precommit.sh
  - id: openwiki-source-9981d293c8895ac89ee50ac7
    resource: repo://apps/web/src/main.ts
  - id: openwiki-source-7dc952d611a75d93fb9b2fb5
    resource: repo://bunfig.toml
  - id: openwiki-source-5b54a58d1b51cd490b0e7162
    resource: repo://package.json
  - id: openwiki-source-e7629e709fa995dba301f18f
    resource: repo://packages/compiler/src/exporter.ts
  - id: openwiki-source-c261b3be0a22d6608cdb51a9
    resource: repo://packages/compiler/src/source-loader.ts
  - id: openwiki-source-a038f25a99dd9c7512d4a006
    resource: repo://packages/engine/package.json
  - id: openwiki-source-99bf6c42b75559b17219342f
    resource: repo://packages/schema/package.json
  - id: openwiki-source-e7546dbb2f3e1c7bd84c2d5b
    resource: repo://scripts/publish.ts
generated: { by: "hermes", at: "2026-12-31T05:41:57.537Z" }
---

# Monorepo Architecture

ZeroStory (`zerostory`) is a deterministic, file-first interactive fiction engine and CLI toolchain with **zero internal LLM code**. Creators author Git-tracked JSON worlds; the toolchain validates, simulates, translates, previews, and compiles them.

## Workspace Topology

The root `package.json` declares a Bun workspace over `packages/*` and `apps/*` (repo://package.json#L7):

| Unit | Path | Role |
| --- | --- | --- |
| `@zerostory/schema` | `packages/schema` | Shared Zod source/runtime schemas + `SCHEMA_REGISTRY` (single source of truth) |
| `@zerostory/engine` | `packages/engine` | Pure TypeScript QBN runtime, **zero runtime dependencies** |
| `@zerostory/harness` | `packages/harness` | Static validator, TF-IDF dedup, i18n QA, Monte Carlo simulator, HTML coverage report |
| `@zerostory/compiler` | `packages/compiler` | Source loader, fs-security, media pipeline, World Pack exporter, preview server, generators |
| `@zerostory/cli` | `packages/cli` | `zerostory` binary: `--json` envelopes, portable SKILL.md installer |
| `@zerostory/studio` | `apps/studio` | Local authoring Studio (Bun server + SvelteKit UI) |
| `@zerostory/web` | `apps/web` | Private zero-framework 9:16 mobile preview shell (not published) |

## Dependency Graph

```
schema (zod only — leaf)
  ↑ (optional peer)
engine (zero runtime deps)
  ↑
harness (engine + schema)
  ↑
compiler (engine + harness + schema; optional: @dicebear/core, @faker-js/faker)
  ↑
cli (compiler + engine + harness + schema + studio)
studio (compiler + engine + harness + schema + fflate)
web (private: engine + schema; dev: compiler + playwright)
```

- `@zerostory/schema` depends only on `zod` (repo://packages/schema/package.json#L17-L19).
- `@zerostory/engine` declares `@zerostory/schema` as an **optional** peer dependency and keeps zero runtime dependencies (repo://packages/engine/package.json#L17-L27).
- `@zerostory/harness` depends on `@zerostory/engine` + `@zerostory/schema` (repo://packages/harness/package.json#L17-L20).
- `@zerostory/compiler` depends on engine + harness + schema, plus `fast-xml-parser`/`zod`; DiceBear and Faker are optional dependencies for generators (repo://packages/compiler/package.json#L17-L28).
- `@zerostory/cli` depends on all five public packages plus `@zerostory/studio`, exposes the `zerostory` bin, requires Bun `>=1.2`, and stages portable skill assets in `prepack` (repo://packages/cli/package.json#L6-L26).
- `@zerostory/studio` depends on compiler + engine + harness + schema + `fflate`; its UI is a SvelteKit app built with Vite (repo://apps/studio/package.json#L24-L40).
- `@zerostory/web` is private, depends on engine + schema, and uses `playwright` only as a dev dependency for its smoke test (repo://apps/web/package.json#L4-L17).

## End-to-End Data Flow

1. **Author** — a world directory holds `world.json` (rules, stats, axes, cast, items, media), `storylets/<chunkId>/<id>.json`, `locales/<lang>/<chunkId>.json`, an optional `identity-pool.json`, and `assets/` (scenes, character packs, audio). Committed reference worlds live in `worlds/lighthouse-test` and `worlds/island-7-days`.
2. **Load & validate** — `@zerostory/compiler`'s source loader parses the directory against `@zerostory/schema` Zod schemas; a v1 `recipe.json`-only directory is rejected with `LegacyWorldError` (no v1 backwards compatibility) (repo://packages/compiler/src/source-loader.ts#L25-L33). The loader computes a deterministic 12-hex-char SHA-256 `worldHash` over sorted `path:digest` pairs (repo://packages/compiler/src/source-loader.ts#L53-L63).
3. **Quality gates** — `@zerostory/harness` runs static validation (world-configurable `coherenceRules`), Unicode `Intl.Segmenter` TF-IDF dedup, and locale-agnostic i18n QA; the seeded Monte Carlo simulator exercises the world with bot strategies. See the Quality Harness page.
4. **Compile** — `exportWorld` writes a headless World Pack: `manifest.json`, `chunks/global.json`, `chunks/<chunkId>.json`, `locales/<lang>/<key>.json`, bundled asset files, and optional `assets/identity-pool.json`, defaulting to `<worldDir>/dist` (repo://packages/compiler/src/exporter.ts#L17-L64).
5. **Consume** — the web shell boots a `ChunkLoader` with a fetch-based fetcher against the pack base URL (repo://apps/web/src/main.ts#L60-L80); Studio serves the same pack through its cookie-free preview host. Production games build their own UI against `@zerostory/engine` + the compiled `dist/`.

## Build & Verification Pipeline

`bun run build:packages` compiles in dependency order: schema → engine → harness → compiler → studio server → cli (repo://package.json#L9). `bun run typecheck` fans out `tsc --noEmit` per workspace (repo://package.json#L10).

The Zero Factory gate `.zerofactory/precommit.sh` runs three phases — `format` (Biome `check --write`), `build` (build:packages, typecheck, build:web, then `zerostory build` for both reference worlds as test fixtures), and `test` (`bun test`) — and `.githooks/pre-commit` delegates to it as the single source of truth (repo://.zerofactory/precommit.sh#L27-L51, repo://.githooks/pre-commit#L7-L8).

`bunfig.toml` enforces coverage thresholds of 0.85 line/function, ignoring tests, `cli.ts`, and the web/studio apps (repo://bunfig.toml#L1-L9). There are 20 `*.test.ts` files across `packages/*/tests`, `apps/studio/tests`, and `apps/web/tests`.

## Release Mechanics

Versioning uses Changesets (`bun run version-packages` → `changeset version`; base branch `main`, `@zerostory/web` ignored) (repo://.changeset/config.json#L1-L11). `bun run release` runs `scripts/publish.ts`, which publishes the six public packages in topological order (`schema → engine → harness → compiler → studio → cli`) with `bun publish`, rewriting `workspace:*` specifiers and running `prepack` hooks such as CLI asset staging (repo://scripts/publish.ts#L5-L16).
