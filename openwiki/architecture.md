---
type: architecture
title: Monorepo Architecture
description: ZeroStory is a Bun monorepo of six public packages, two apps, and a committed production web starter template; world source JSON flows through schema validation, the engine/harness runtime, and the compiler exporter into a headless World Pack consumed by the web shell, Studio, and the production starter.
tags: [architecture, monorepo, bun, workspace, data-flow, build-pipeline]
verified:
  - by: openwiki/0.9.0
    at: 2027-01-02T06:27:14.241Z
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
  - id: openwiki-source-0e41e1a3ad1d86c7692fe339
    resource: repo://packages/cli/src/commands/init.ts
  - id: openwiki-source-e7629e709fa995dba301f18f
    resource: repo://packages/compiler/src/exporter.ts
  - id: openwiki-source-8137b6faaad2c015a1ea25c3
    resource: repo://packages/compiler/src/scaffold-web.ts
  - id: openwiki-source-c261b3be0a22d6608cdb51a9
    resource: repo://packages/compiler/src/source-loader.ts
  - id: openwiki-source-a038f25a99dd9c7512d4a006
    resource: repo://packages/engine/package.json
  - id: openwiki-source-47db8ab555df91361739a053
    resource: repo://packages/engine/src/index.ts
  - id: openwiki-source-4bbdc73b9b2a7be5e61ea203
    resource: repo://packages/engine/src/run-archive-store.ts
  - id: openwiki-source-00818f6e0cbd7cdc699f5044
    resource: repo://packages/engine/src/run-completion.ts
  - id: openwiki-source-f1c464dcb3ee1a862882c7ba
    resource: repo://packages/engine/src/session.ts
  - id: openwiki-source-99bf6c42b75559b17219342f
    resource: repo://packages/schema/package.json
  - id: openwiki-source-e7546dbb2f3e1c7bd84c2d5b
    resource: repo://scripts/publish.ts
  - id: openwiki-source-ea9fafb43cfd9d5d1e9cbb35
    resource: repo://templates/web-starter/package.json
  - id: openwiki-source-0331c0e923978fd4b9ad7533
    resource: repo://templates/web-starter/web/src/lib/game-store.svelte.ts
generated: { by: "hermes", at: "2027-01-02T06:27:14.241Z" }
---

# Monorepo Architecture

ZeroStory (`zerostory`) is a deterministic, file-first interactive fiction engine and CLI toolchain with **zero internal LLM code**. Creators author Git-tracked JSON worlds; the toolchain validates, simulates, translates, previews, and compiles them.

## Workspace Topology

The root `package.json` declares a Bun workspace over `packages/*` and `apps/*` (repo://package.json#L7):

| Unit | Path | Role |
| --- | --- | --- |
| `@zerostory/schema` | `packages/schema` | Shared Zod source/runtime schemas + `SCHEMA_REGISTRY` (single source of truth) |
| `@zerostory/engine` | `packages/engine` | Pure TypeScript QBN runtime (single runtime dependency: `@zerostory/schema`), run-archive persistence, shared run-completion validation, slide/card projection primitives |
| `@zerostory/harness` | `packages/harness` | Static validator, TF-IDF dedup, i18n QA, Monte Carlo simulator, HTML coverage report, shared validation/simulation pipelines |
| `@zerostory/compiler` | `packages/compiler` | Source loader, fs-security, media pipeline, World Pack exporter, preview server, generators, web starter scaffolder |
| `@zerostory/cli` | `packages/cli` | `zerostory` binary: `--json` envelopes, portable SKILL.md installer |
| `@zerostory/studio` | `apps/studio` | Local authoring Studio (Bun server + SvelteKit UI) |
| `@zerostory/web` | `apps/web` | Private zero-framework 9:16 mobile preview shell (not published) |

Alongside the workspace units, `templates/web-starter/` is a committed production SvelteKit starter (not a workspace member): `zerostory init --template web`, or `--with-web` on any world template, copies it into the world directory via `initWebStarter` in `@zerostory/compiler` (repo://packages/compiler/src/scaffold-web.ts#L166-L220, repo://templates/web-starter/package.json#L1-L33, repo://packages/cli/src/commands/init.ts#L13-L45).

## Dependency Graph

```
schema (zod only — leaf)
  ↑ (runtime)
engine (schema runtime dep)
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
- `@zerostory/engine` declares `@zerostory/schema` as a regular runtime dependency (`workspace:*`) — hardened from an optional peer dependency so runtime value imports resolve deterministically in CI (repo://packages/engine/package.json#L17-L19).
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
5. **Consume** — the web shell boots a `ChunkLoader` with a fetch-based fetcher against the pack base URL (repo://apps/web/src/main.ts#L60-L80); Studio serves the same pack through its cookie-free preview host. Production games build their own UI against `@zerostory/engine` + the compiled `dist/` — or scaffold one from the committed `templates/web-starter` SvelteKit starter via `zerostory init --template web` / compiler `initWebStarter` (repo://packages/cli/src/commands/init.ts#L13-L45).

## Build & Verification Pipeline

`bun run build:packages` compiles in dependency order: schema → engine → harness → compiler → studio server → cli (repo://package.json#L9). `bun run typecheck` fans out `tsc --noEmit` per workspace (repo://package.json#L10).

The Zero Factory gate `.zerofactory/precommit.sh` runs three phases — `format` (Biome `check --write`), `build` (build:packages, typecheck, build:web, then `zerostory build` for both reference worlds as test fixtures), and `test` (`bun test`) — and `.githooks/pre-commit` delegates to it as the single source of truth (repo://.zerofactory/precommit.sh#L27-L51, repo://.githooks/pre-commit#L7-L8).

`bunfig.toml` enforces coverage thresholds of 0.85 line/function, ignoring tests, `cli.ts`, and the web/studio apps (repo://bunfig.toml#L1-L9). There are 63 `*.test.ts` files across `packages/*/tests`, `apps/*/tests`, and the root `tests/` directory.

## Release Mechanics

Versioning uses Changesets (`bun run version-packages` → `changeset version`; base branch `main`, `@zerostory/web` ignored) (repo://.changeset/config.json#L1-L11). `bun run release` runs `scripts/publish.ts`, which publishes the six public packages in topological order (`schema → engine → harness → compiler → studio → cli`) with `bun publish`, rewriting `workspace:*` specifiers and running `prepack` hooks such as CLI asset staging (repo://scripts/publish.ts#L5-L16).
