---
type: quickstart
title: Quickstart
description: "Prerequisites, install/build order, first CLI runs against the lighthouse-test reference world including the new --template web production starter, Studio and preview launch, and the .zerofactory/precommit.sh verification gate — with a routing map to the deeper wiki pages."
tags: [quickstart, setup, cli, verification, precommit]
verified:
  - by: openwiki/0.9.0
    at: 2027-01-02T06:27:14.241Z
sources:
  - id: openwiki-source-bf5be0c9253ed1d07b502e10
    resource: repo://.githooks/pre-commit
  - id: openwiki-source-9ab161c6e9774cf771b19ced
    resource: repo://.zerofactory/precommit.sh
  - id: openwiki-source-7dc952d611a75d93fb9b2fb5
    resource: repo://bunfig.toml
  - id: openwiki-source-5b54a58d1b51cd490b0e7162
    resource: repo://package.json
  - id: openwiki-source-0e41e1a3ad1d86c7692fe339
    resource: repo://packages/cli/src/commands/init.ts
  - id: openwiki-source-23775c3de52f3ab95a13cb8b
    resource: repo://README.md
  - id: openwiki-source-ea9fafb43cfd9d5d1e9cbb35
    resource: repo://templates/web-starter/package.json
generated: { by: "hermes", at: "2027-01-02T06:27:14.241Z" }
---

# Quickstart

ZeroStory is a deterministic, file-first interactive fiction engine and CLI toolchain with zero internal LLM code. You need **Bun >= 1.2** (repo://README.md#L39, repo://packages/cli/package.json#L9-L11, repo://apps/studio/package.json#L6-L8).

## Setup

```bash
bun install
bun run build:packages   # schema -> engine -> harness -> compiler -> studio server -> cli
bun run build:web        # apps/web/dist-shell/ (zero-Zod preview shell)
bun run build:studio     # Studio SvelteKit UI (apps/studio/ui/build/)
```

`build:packages` must run before `typecheck` resolves `@zerostory/*` types; the precommit gate bootstraps `node_modules` automatically if missing (repo://package.json#L9, repo://.zerofactory/precommit.sh#L14-L25).

## First Runs (canonical smoke-test world: `worlds/lighthouse-test`)

```bash
bun run zerostory validate worlds/lighthouse-test --json
bun run zerostory i18n diff worlds/lighthouse-test --json
bun run zerostory simulate worlds/lighthouse-test --runs 5000 --report --json
bun run zerostory build worlds/lighthouse-test --json   # writes worlds/lighthouse-test/dist/
bun run zerostory preview worlds/lighthouse-test        # virtual preview, port 4174
```

Exit codes are uniform: `0` pass, `1` validation/simulation gate failure, `2` usage/legacy/missing-dependency/IO error (repo://README.md#L90).

## Production Web Starter

```bash
bun run zerostory init my-world --template web --json    # scaffold a production game from templates/web-starter
bun run zerostory init my-world --with-web --json        # overlay the starter onto any world template
```

`init --template web` copies the committed `templates/web-starter` SvelteKit starter (Vite app + Cloudflare Workers `wrangler.toml`) into the world directory via the compiler's `initWebStarter`; `--with-web` overlays it onto `minimal`/`lighthouse` worlds and `--force` overwrites conflicts (repo://packages/cli/src/commands/init.ts#L13-L45, repo://templates/web-starter/package.json#L1-L33). See the Compiler and CLI Toolchain page for details.

## Studio and Agent Skills

```bash
bun run studio worlds    # local Studio at 127.0.0.1:4173 (discovers worlds in the target dir)
bun run zerostory skills install --harness all --json   # portable SKILL.md into .agents/.claude/.codex/.pi/antigravity
```

Studio needs Bun `>=1.2`; its server and UI are documented on the Studio, Web Preview, and Reference Worlds page.

## Verification Gate

The single source of truth is `./.zerofactory/precommit.sh` — run with no args for all phases, or one of `format | build | test | install-hook` (repo://.zerofactory/precommit.sh#L72-L82):

```bash
./.zerofactory/precommit.sh          # format + build + test
./.zerofactory/precommit.sh format   # Biome check --write
./.zerofactory/precommit.sh build    # build:packages + typecheck + build:web + build both reference worlds
./.zerofactory/precommit.sh test     # bun test (coverage thresholds: 0.85 line/function, repo://bunfig.toml#L2)
./.zerofactory/precommit.sh install-hook   # symlink the git pre-commit hook
```

The tracked `.githooks/pre-commit` delegates to this script, and `bun install`'s `prepare` script points `core.hooksPath` at `.githooks` outside CI (repo://.githooks/pre-commit#L7-L8, repo://package.json#L14).

## Routing Map

- **`/openwiki/architecture.md`** — read first for repo topology: workspace layout, package dependency graph, end-to-end data flow, build/test/release pipeline.
- **`/openwiki/engine-runtime.md`** — read when touching `@zerostory/schema` or `@zerostory/engine`: session lifecycle, storylet matching, focus loop, state store, determinism.
- **`/openwiki/quality-harness.md`** — read when touching validation, dedup, i18n QA, simulation, or the CLI gates (`validate`/`simulate`/`replay`/`inspect`).
- **`/openwiki/compiler-cli.md`** — read when touching the source loader, fs-security, exporter, media pipeline, generators, preview server, web starter scaffolding, or CLI envelopes/skill installer.
- **`/openwiki/studio-web-worlds.md`** — read when touching Studio (server/UI/SSE/ETag editor), the web preview shell, its smoke tests, or the reference worlds.
