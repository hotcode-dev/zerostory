---
type: application
title: Studio, Web Preview, and Reference Worlds
description: "apps/studio is a local authoring Studio (dual-host Bun server with launch-secret auth, SSE file watcher, ETag/If-Match recipe editor, SvelteKit UI); apps/web is a zero-framework, zero-Zod 9:16 preview shell with a Playwright smoke runner; worlds/ holds two committed reference worlds used as build fixtures and smoke targets."
tags: [studio, web, preview, sveltekit, playwright, reference-worlds, sse, etag]
verified:
  - by: openwiki/0.9.0
    at: 2026-12-31T05:41:57.537Z
sources:
  - id: openwiki-source-9ab161c6e9774cf771b19ced
    resource: repo://.zerofactory/precommit.sh
  - id: openwiki-source-512aef66412251224b3141c2
    resource: repo://apps/studio/server/events.ts
  - id: openwiki-source-a7cc63a62c86d2da95ac5a57
    resource: repo://apps/studio/server/index.ts
  - id: openwiki-source-6205c8780fd52ef6970f8590
    resource: repo://apps/studio/server/routes.ts
  - id: openwiki-source-831adcbd81d0c311a77e3538
    resource: repo://apps/web/build.ts
  - id: openwiki-source-b1f0f046209a6f2697c6b753
    resource: repo://apps/web/src/smoke-runner.ts
  - id: openwiki-source-9bd3a7eed80bbc3e04a6c9d2
    resource: repo://apps/web/tests/smoke.test.ts
  - id: openwiki-source-21e57777624d56642d04c8ab
    resource: repo://worlds/island-7-days/world.json
  - id: openwiki-source-7035137dcbb2cc1db6699560
    resource: repo://worlds/lighthouse-test/world.json
generated: { by: "hermes", at: "2026-12-31T05:41:57.537Z" }
---

# Studio, Web Preview, and Reference Worlds

## Studio Server (apps/studio/server)

`startStudioServer` (repo://apps/studio/server/index.ts#L37-L112) binds **two** `Bun.serve` listeners: the Studio host on `127.0.0.1` (default port 4173, override `ZEROSTORY_STUDIO_PORT`) and a cookie-free preview host on `localhost` — a distinct RFC 6265 cookie domain, so preview assets never carry Studio session cookies. It resolves the SvelteKit UI build (`ui/build`) and the web shell (`apps/web/dist-shell` or `shellDir` option), generates a `launchSecret`, and owns a `StudioEventHub` plus an `activeWorldOps` set. Requires Bun `>=1.2` (repo://apps/studio/package.json#L6-L8).

**Auth** (repo://apps/studio/server/routes.ts#L933-L969): `GET /auth?token=<launchSecret>` verifies the token with a constant-time `safeTokenEquals`, then 302-redirects to `/` setting the `zerostory_session` cookie `HttpOnly; SameSite=Strict`. Every `/api/*` route requires a local `Host`/`Origin` header plus that session cookie; mutating requests get stricter origin checks.

**API surface** (repo://apps/studio/server/routes.ts#L960-L1650): `GET /api/projects` discovers worlds under `rootDir` (including gitignored `<name>-local` symlinks); per-world actions cover `world` (GET/PUT), `validate`, `simulate`, `build`, `generate-characters`, `storylets` (GET/POST/PUT/DELETE + nested locale overlay PUT), `events` (SSE), and `export?target=pack|web`.

**Recipe Editor concurrency** (repo://apps/studio/server/routes.ts#L1207-L1270): `GET /api/projects/:slug/world` returns `world.json` with a strong quoted SHA-256 `ETag` (plus staleness vs `dist/` and current diagnostics). `PUT` requires an `If-Match` header — `428` when missing, `412` when weak or stale — rejects symlinks via `confinePath`/`lstat`, and re-reads the file to compare ETags, returning `412` with the current bytes when the world changed on disk.

**World-op locking**: build/validate/simulate/export operations take a per-world lock keyed by the realpath'd world directory (`getWorldOpKey`, repo://apps/studio/server/routes.ts#L252-L259); concurrent attempts get `409` (e.g. repo://apps/studio/server/routes.ts#L1607-L1642). `.zip` export walks the dist directory with `collectSafeZipEntries` (symlink-confined) and zips with `fflate`.

**Preview host** (repo://apps/studio/server/routes.ts#L847-L905): `handlePreviewHostRequest` serves `/preview/<slug>` from the world's `dist/` through the virtual preview server with a computed CSP header (`frame-ancestors` the Studio origin, `script-src 'self'`, inline script/style sha256 hashes via `computeHtmlCspHeader`), injects `packBaseMeta` `/preview/<slug>/__pack__`, supports HTTP Range, and serves `/report/<slug>` coverage reports.

**SSE watcher** (repo://apps/studio/server/events.ts#L21-L166): `StudioEventHub` keeps per-slug subscriber streams; the first subscriber starts a recursive `fs.watch` on the world directory, debounced 250 ms, ignoring `dist`, `dist-web`, `.git`, `node_modules`, `report.html/json`, and `*.tmp`. On change it reloads the world source, compares `dist/manifest.json`'s `worldHash` for staleness, and broadcasts a `source_changed` event; if `fs.watch` is unavailable it degrades gracefully (manual buttons remain active).

## Studio UI (apps/studio/ui)

SvelteKit + Svelte 5 runes, built with Vite (`bunx svelte-kit sync && bunx vite build`), type-checked by `check:ui` (repo://apps/studio/package.json#L13-L17). Routes:

- `/` — project list with diagnostics panel, backed by the `$state`-based `WorkspaceStore` (repo://apps/studio/ui/src/lib/stores/workspace.svelte.ts).
- `/projects/[slug]/recipe` — Recipe Editor: edits `world.json` through `saveWorld` with the `If-Match` ETag header, plus `CharacterRulesEditor`, `CharacterRigPreview`, and `WorldMeridian` components.
- `/projects/[slug]/storylets` — Storylets browser/editor (`StoryletEditorForm`) with per-locale overlay updates.
- `/projects/[slug]/coverage` — runs simulate with a strategy picker (All Bots (6) … smart_human) and embeds the coverage heatmap.
- `/projects/[slug]/preview` — 9:16 preview iframe against the cookie-free host with a Focus Loop sandbox inspector using `evaluatePredicate`.

`studioApi` (repo://apps/studio/ui/src/lib/api.ts#L223-L260) mirrors the CLI's `CliEnvelope` contract for the browser; `connectStudioEvents` opens an `EventSource` on `/api/projects/:slug/events` (repo://apps/studio/ui/src/lib/api.ts#L310).

## Web Preview Shell (apps/web)

`apps/web` is the internal, private, **zero-framework, zero-Zod** 9:16 mobile preview shell. `build.ts` bundles `src/main.ts` with `Bun.build` (browser target, minified) into `dist-shell/app.js`, **fails the build if any `zod` module gets bundled**, copies `index.html` + `styles.css`, and enforces a 1 MB gzipped budget (repo://apps/web/build.ts#L10-L49).

`main.ts` boots a `ChunkLoader` over `createFetchFetcher(getPackBaseUrl())` and renders the story sheet, cast/shop, compendium, character dossier, event log, seed modal, audio player, and Canvas 2D result card, driven by `FocusScheduler` and `PREVIEW_THEME` (repo://apps/web/src/main.ts#L60-L80). Production games build their own independent UI against `@zerostory/engine` + the compiled `dist/`.

**Smoke testing**: `smoke-runner.ts` launches headless Chromium (Playwright), serves dist + shell via `createVirtualPreviewServer`, navigates with `?lang=<locale>&seed=<n>`, and collects console errors, page errors, failed requests, and result-card dimensions (repo://apps/web/src/smoke-runner.ts#L20-L50). `tests/smoke.test.ts` runs the suite against both reference worlds' `dist/` across a locale × viewport matrix (en 390×844, th 360×640), requiring `bun run build:web` and `zerostory build` first (repo://apps/web/tests/smoke.test.ts#L12-L40). Run it with `bun run smoke:web`.

## Reference Worlds (worlds/)

Two committed worlds serve as fixtures, smoke targets, and precommit build inputs:

- **`worlds/lighthouse-test/`** — `2-Night Storm Lighthouse`: 12 storylets across 2 daily chunks, 3 endings, EN + TH locales, `identity-pool.json`, 1:1 SVG scenes, layered DiceBear character rig (`assets/characters/pack.json`), and synthesized WAV audio (repo://worlds/lighthouse-test/world.json).
- **`worlds/island-7-days/`** — `7-Day Deserted Island Survival`: 151 storylets across 7 daily chunks, 4 endings, EN + TH (repo://worlds/island-7-days/world.json).

Both follow the source layout `world.json` + `storylets/<chunkId>/<id>.json` + `locales/<lang>/<chunkId>.json` + `assets/`; `.zerostory-i18n/<lang>.lock.json` holds the i18n baseline. The precommit build phase compiles both (`zerostory build worlds/lighthouse-test`, `zerostory build worlds/island-7-days`), and the web smoke tests consume their `dist/` output.
