---
type: toolchain
title: Compiler and CLI Toolchain
description: "@zerostory/compiler loads and validates world source under a symlink-safe filesystem confinement model, exports headless World Packs, sanitizes/probes media, diffs locales against SHA-256 lockfiles, runs optional-dependency generators, and scaffolds a production web starter via initWebStarter; @zerostory/cli exposes 12 commands with uniform JSON envelopes, exit codes, a portable SKILL.md installer, and init --template web / --with-web / --force."
tags: [compiler, cli, exporter, fs-security, media, i18n, generators, envelope]
verified:
  - by: openwiki/0.9.0
    at: 2027-01-02T06:27:14.241Z
sources:
  - id: openwiki-source-9495ef2a040fb7b34ad90aa3
    resource: repo://packages/cli/src/commands/build.ts
  - id: openwiki-source-0e41e1a3ad1d86c7692fe339
    resource: repo://packages/cli/src/commands/init.ts
  - id: openwiki-source-2e0353d3d8e9ddc617b8333b
    resource: repo://packages/cli/src/commands/preview.ts
  - id: openwiki-source-77cdae234af8169d67ee852c
    resource: repo://packages/cli/src/commands/skills.ts
  - id: openwiki-source-28fb9179b8d226958d1eccbc
    resource: repo://packages/cli/src/envelope.ts
  - id: openwiki-source-aa4ee4682cfa81035779d697
    resource: repo://packages/compiler/src/fs-security.ts
  - id: openwiki-source-43b4a3e90658824fe3646d22
    resource: repo://packages/compiler/src/generators/dicebear-characters.ts
  - id: openwiki-source-3e2cdab5385c9b62793a88a1
    resource: repo://packages/compiler/src/generators/elevenlabs-audio.ts
  - id: openwiki-source-f3b556b2c74029f076ec8754
    resource: repo://packages/compiler/src/generators/sfx-synth.ts
  - id: openwiki-source-14e97b0228d606ecbfde7751
    resource: repo://packages/compiler/src/i18n-diff.ts
  - id: openwiki-source-c55ede2630d60ba2f9e0e7fc
    resource: repo://packages/compiler/src/media/svg-sanitizer.ts
  - id: openwiki-source-8137b6faaad2c015a1ea25c3
    resource: repo://packages/compiler/src/scaffold-web.ts
  - id: openwiki-source-ea9fafb43cfd9d5d1e9cbb35
    resource: repo://templates/web-starter/package.json
  - id: openwiki-source-0331c0e923978fd4b9ad7533
    resource: repo://templates/web-starter/web/src/lib/game-store.svelte.ts
generated: { by: "hermes", at: "2027-01-02T06:27:14.241Z" }
---

# Compiler and CLI Toolchain

Two packages form the deterministic delivery toolchain: `@zerostory/compiler` (source loading, security confinement, export, media, i18n, generators, preview server, web starter scaffolding) and `@zerostory/cli` (the `zerostory` binary, uniform envelopes, skill installer). Both require Bun `>=1.2`.

## Source Loader and Confinement Model

`loadWorldSource` (repo://packages/compiler/src/source-loader.ts#L122) parses a world directory against the `@zerostory/schema` Zod schemas. A directory containing only a v1 `recipe.json` is rejected with `LegacyWorldError` — v2 has no backwards compatibility (repo://packages/compiler/src/source-loader.ts#L25-L33). Chunk openers are derived from `chunkStrategy`: `single`/`by_day`/`by_phase` map to `cmp_phase >= N` predicates, while the sequential strategy uses `has_flag entered_<chunkId>` (repo://packages/compiler/src/source-loader.ts#L35-L51).

`fs-security.ts` is the confinement kernel for every filesystem write:

- `confinePath` canonicalizes the root via `realpathSync`, rejects `..` traversal and absolute paths, walks existing segments to reject interior symlinks, and re-validates the realpath of existing targets against the root (repo://packages/compiler/src/fs-security.ts#L62-L95).
- `assertSafeCleanTarget` guards export cleanup: it refuses the filesystem root, the user home, `worldDir` itself, and any ancestor of `worldDir`; always protects the source directories `storylets`, `locales`, `assets`, `.zerostory-i18n`, `.git` even under `--force`; and refuses to clean a non-empty directory lacking `manifest.json` unless `--force` is passed (repo://packages/compiler/src/fs-security.ts#L141-L217).
- `writeFileAtomic` writes via a pid+timestamp temp file then `rename`, so readers never observe partial files (repo://packages/compiler/src/fs-security.ts#L219-L238).

## World Pack Export

`zerostory build [worldDir] [--out <dir>] [--force] [--strict]` runs validation first: `runBuild` collects diagnostics and refuses to export when any error-severity diagnostic exists (`okOverride: false`); `--strict` tightens diagnostic collection (repo://packages/cli/src/commands/build.ts#L13-L55). `exportWorld` then writes the headless pack — `manifest.json`, `chunks/global.json`, `chunks/<chunkId>.json`, `locales/<lang>/<key>.json`, bundled asset files, and optional `assets/identity-pool.json` — defaulting to `<worldDir>/dist` and returning `{ distDir, worldHash, fileCount }` (repo://packages/compiler/src/exporter.ts#L17-L64).

## Web Starter Scaffolding

`templates/web-starter/` is a committed production SvelteKit starter (Vite app + Cloudflare Workers `wrangler.toml`; not a workspace member). `initWebStarter(targetDir, { templateDir, force, engineVersion })` validates the template directory, detects world metadata, and copies the starter into the world directory, refusing existing conflicting files unless `force` is set and merging missing `.gitignore` entries (repo://packages/compiler/src/scaffold-web.ts#L166-L220). The CLI exposes it as `zerostory init --template web` plus a `--with-web` overlay and `--force` flag (repo://packages/cli/src/commands/init.ts#L13-L45). The starter's game store consumes the engine's run-archive and projection primitives (`loadRunArchives`, `findRunArchive`, `projectMemorialRun`, `toShareCardSnapshot`) for past-run views and share cards (repo://templates/web-starter/web/src/lib/game-store.svelte.ts#L1-L29, repo://templates/web-starter/web/src/lib/game-store.svelte.ts#L461-L492).

## Media Pipeline

- `svg-sanitizer.ts` rebuilds SVGs through `fast-xml-parser` against a strict allowlist of tags and attributes, capped at 32 KB / 300 elements / depth 32, allowing only local `url(#fragment)` references — no scripts, no external URLs (repo://packages/compiler/src/media/svg-sanitizer.ts#L3-L68).
- `image-probe.ts` detects formats by magic bytes without full decoding: PNG (IHDR), WebP (RIFF/VP8X/VP8L), JPEG, and audio mp3/ogg/wav (repo://packages/compiler/src/media/image-probe.ts#L1-L45).
- `asset-bundler.ts` walks `assets/`, probes each file, sanitizes SVGs, and emits a `Map<relPath, Buffer>` plus character manifests (flat entries or layered anchored rigs) and diagnostics (repo://packages/compiler/src/media/asset-bundler.ts#L77-L446).

## i18n Diff and Lockfiles

`zerostory i18n diff` compares secondary locales against the default locale using per-locale SHA-256 lockfiles at `.zerostory-i18n/<lang>.lock.json`. Keys absent in a target locale are `I18N_MISSING_KEY` errors; keys whose default-locale hash differs from the lockfile baseline are stale; keys present only in the target are orphaned. A missing lockfile yields an `I18N_LOCKFILE_MISSING` warning with an `--update-lock` hint; `--update-lock` requires `--locale <lang>` or `--all-locales` (repo://packages/compiler/src/i18n-diff.ts#L46-L140).

## Generators (Optional Dependencies)

`zerostory generate <characters|identity|sfx>` loads the world with `skipMedia` and dispatches to four generators:

- **dicebear-characters** — requires `world.json` `character.generator` (`{ kind: "dicebear", styleId, seed, variants? }`) or a matching `characterProfiles.<id>.generator`; emits SVG portraits per mood (repo://packages/compiler/src/generators/dicebear-characters.ts#L35-L50).
- **identity-pool** — Faker-backed persona pool with a weighted country catalog (TH population weight 72), 12 names + 6 cities per country, 30 jobs; output gzipped and capped at 25 KB (repo://packages/compiler/src/generators/identity-pool.ts#L12-L40).
- **sfx-synth** — deterministic, zero-dependency 16-bit mono PCM `.wav` synthesizer for mock/placeholder/test audio only; production worlds supply real assets (repo://packages/compiler/src/generators/sfx-synth.ts#L9-L31).
- **elevenlabs-audio** — network generator requiring an API key (`xi-api-key` header, `ELEVENLABS_API_KEY`), a subscription credits check (min 1,000), a 2 MB per-track cap, and one retry per track (repo://packages/compiler/src/generators/elevenlabs-audio.ts#L17-L21, repo://packages/compiler/src/generators/elevenlabs-audio.ts#L131-L143).

When a required optional dependency (`@dicebear/core`, `@dicebear/styles`, `@faker-js/faker`) is absent, generators throw `OptionalDependencyError` with code `MISSING_OPTIONAL_DEPENDENCY` and an install hint (repo://packages/compiler/src/generators/dicebear-characters.ts#L13-L21).

## Preview Server vs Studio

`createVirtualPreviewServer` (repo://packages/compiler/src/preview-server.ts#L176) serves the compiled `dist/` pack plus the zero-framework web shell for `zerostory preview` (default port 4174), injecting a `<meta name="zerostory-pack-base">` tag so the shell resolves pack URLs (repo://packages/compiler/src/preview-server.ts#L40-L51). `zerostory preview` auto-builds a missing `dist/` and warns when the stored `worldHash` differs from the current source hash (repo://packages/cli/src/commands/preview.ts#L15-L52). Studio (`zerostory studio`, default port 4173) instead dynamically imports `@zerostory/studio` and starts the authoring server with its cookie-free preview host — see the Studio, Web Preview, and Reference Worlds page.

## CLI Command Surface and Envelopes

`cli.ts` dispatches 12 commands through a switch: `init`, `schema`, `validate`, `i18n`, `simulate`, `replay`, `inspect`, `generate`, `build`, `preview`, `studio`, `skills` (repo://packages/cli/src/cli.ts#L50-L90).

Every command returns through `emitEnvelope`: with `--json` it writes a `CliJsonEnvelope` carrying `ok`, `command`, `cliVersion`, `sourceSchemaVersion`, `runtimeSchemaVersion`, `worldDir`, optional `worldHash`, a `summary` (error/warning counts, `countsByCode`, truncation flag), diagnostics sliced to `--limit` (default 50) or `--all`, and optional `data` (repo://packages/cli/src/envelope.ts#L119-L167). Exit codes are uniform: `0` pass, `1` gate failure (any error-severity diagnostic), `2` usage/runtime error — with `LegacyWorldError` and `OptionalDependencyError` codes preserved in the diagnostic (repo://packages/cli/src/envelope.ts#L166-L198).

`zerostory skills install [--target <path>] [--harness agents|claude|codex|antigravity|pi|all] [--force]` copies the bundled portable `skills/zerostory/SKILL.md` into harness-specific locations (`.agents/`, `.claude/`, `.codex/`, `.pi/` in-repo; `~/.gemini/antigravity/` for Antigravity). An existing differing file is skipped with a `SKILL_CONFLICT_SKIPPED` warning unless `--force` (repo://packages/cli/src/commands/skills.ts#L14-L105). `zerostory init` scaffolds `minimal`, `lighthouse`, or `web` templates — the `web` template copies the committed production starter via `initWebStarter` (see Web Starter Scaffolding above) — with `--with-web` overlaying the starter onto any world template and `--force` overwriting conflicts (repo://packages/cli/src/commands/init.ts#L13-L45), and `zerostory schema <name>` prints JSON Schema for any `SCHEMA_REGISTRY` entry via `z.toJSONSchema` (repo://packages/cli/src/commands/schema.ts#L7-L28).
