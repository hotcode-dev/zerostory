---
type: application
title: Studio, Web Preview, and Reference Worlds
description: "apps/studio is a local authoring Studio (dual-host Bun server with launch-secret auth, SSE file watcher, ETag/If-Match recipe editor, SvelteKit UI with shared NumberField/RemoveButton/TargetPicker/ToggleRow/CmpSelect/DiceBearGeneratorFields components); apps/web is a zero-framework, zero-Zod 9:16 preview shell with a Past Runs browser, Story Reel overlay, and Playwright smoke test suite; templates/web-starter is a committed production SvelteKit starter; worlds/ holds two committed reference worlds used as build fixtures and smoke targets."
tags: [studio, web, preview, sveltekit, playwright, reference-worlds, sse, etag]
verified:
  - by: openwiki/0.9.0
    at: 2027-01-02T06:27:14.241Z
sources:
  - id: openwiki-source-9ab161c6e9774cf771b19ced
    resource: repo://.zerofactory/precommit.sh
  - id: openwiki-source-512aef66412251224b3141c2
    resource: repo://apps/studio/server/events.ts
  - id: openwiki-source-a7cc63a62c86d2da95ac5a57
    resource: repo://apps/studio/server/index.ts
  - id: openwiki-source-6205c8780fd52ef6970f8590
    resource: repo://apps/studio/server/routes.ts
  - id: openwiki-source-7b64e3e8d370d2379c0636ac
    resource: repo://apps/studio/tests/storylet_nav.test.ts
  - id: openwiki-source-6140d00efb05029ea1e5f5c3
    resource: repo://apps/studio/ui/src/lib/api.ts
  - id: openwiki-source-8ba518a053deaf9c78b25772
    resource: repo://apps/studio/ui/src/lib/bind-optional-number.ts
  - id: openwiki-source-37a0055c8a53518922e58644
    resource: repo://apps/studio/ui/src/lib/character-pack-loader.ts
  - id: openwiki-source-bc2cd306c63d1692a71b520f
    resource: repo://apps/studio/ui/src/lib/components/CmpSelect.svelte
  - id: openwiki-source-3c180dbdd5294bb99635cbf4
    resource: repo://apps/studio/ui/src/lib/components/DiceBearGeneratorFields.svelte
  - id: openwiki-source-7bcdf7a3801cc4e5468f0d46
    resource: repo://apps/studio/ui/src/lib/components/NumberField.svelte
  - id: openwiki-source-f45186ffd1ef245784c92793
    resource: repo://apps/studio/ui/src/lib/components/RemoveButton.svelte
  - id: openwiki-source-b6d3faf0465c21aaaba83742
    resource: repo://apps/studio/ui/src/lib/components/TargetPicker.svelte
  - id: openwiki-source-f7ae0768af9535b1998f2f52
    resource: repo://apps/studio/ui/src/lib/components/ToggleRow.svelte
  - id: openwiki-source-edbe3df43bffea2db955bdf2
    resource: repo://apps/studio/ui/src/lib/dicebear-generator.ts
  - id: openwiki-source-ba67009719f5156386a8dbc1
    resource: repo://apps/studio/ui/src/lib/label-map.ts
  - id: openwiki-source-41d4447e94e522b361a17abc
    resource: repo://apps/studio/ui/src/lib/storylet-nav.ts
  - id: openwiki-source-b545108b975883621bdf47fb
    resource: repo://apps/studio/ui/src/lib/zod-errors.ts
  - id: openwiki-source-831adcbd81d0c311a77e3538
    resource: repo://apps/web/build.ts
  - id: openwiki-source-0e511d31efbe6a1be64f0b59
    resource: repo://apps/web/src/card-renderer.ts
  - id: openwiki-source-9981d293c8895ac89ee50ac7
    resource: repo://apps/web/src/main.ts
  - id: openwiki-source-71eb53126cd49822dd4a5abe
    resource: repo://apps/web/src/past-runs.ts
  - id: openwiki-source-008fa7ece635c2059189f8fc
    resource: repo://apps/web/src/story-reel.ts
  - id: openwiki-source-9bd3a7eed80bbc3e04a6c9d2
    resource: repo://apps/web/tests/smoke.test.ts
  - id: openwiki-source-0ec4f7a4727350c93c486420
    resource: repo://packages/schema/src/world.ts
  - id: openwiki-source-21e57777624d56642d04c8ab
    resource: repo://worlds/island-7-days/world.json
  - id: openwiki-source-7035137dcbb2cc1db6699560
    resource: repo://worlds/lighthouse-test/world.json
generated: { by: "hermes", at: "2027-01-02T06:27:14.241Z" }
---

# Studio, Web Preview, and Reference Worlds

## Studio Server (apps/studio/server)

`startStudioServer` (repo://apps/studio/server/index.ts#L37-L112) binds **two** `Bun.serve` listeners: the Studio host on `127.0.0.1` (default port 4173, override `ZEROSTORY_STUDIO_PORT`) and a cookie-free preview host on `localhost` — a distinct RFC 6265 cookie domain, so preview assets never carry Studio session cookies. It resolves the SvelteKit UI build (`ui/build`) and the web shell (`apps/web/dist-shell` or `shellDir` option), generates a `launchSecret`, and owns a `StudioEventHub` plus an `activeWorldOps` set. Requires Bun `>=1.2` (repo://apps/studio/package.json#L6-L8).

**Auth** (repo://apps/studio/server/routes.ts#L1019-L1040): `GET /auth?token=<launchSecret>` verifies the token with the constant-time `safeTokenEquals` (repo://apps/studio/server/routes.ts#L86), then 302-redirects to `/` setting the `zerostory_session` cookie `HttpOnly; SameSite=Strict`. Every `/api/*` route requires a local `Host`/`Origin` header plus that session cookie; mutating requests get stricter origin checks.

**API surface** (repo://apps/studio/server/routes.ts#L1038-L1643): `GET /api/projects` discovers worlds under `rootDir` (including gitignored `<name>-local` symlinks) and returns the shared `ProjectSummary` wire contract defined in `@zerostory/schema` — one entry per project, used by both the server (`discoverWorlds`) and the UI client (`studioApi.listProjects`) so payload drift fails typecheck (repo://packages/schema/src/world.ts#L253-L268); per-world actions cover `world` (GET/PUT), `validate`, `simulate`, `build`, `generate-characters`, `storylets` (GET/POST/PUT/DELETE + nested locale overlay PUT), `events` (SSE), and `export?target=pack|web`.

**Recipe Editor concurrency** (repo://apps/studio/server/routes.ts#L1242-L1332): `GET /api/projects/:slug/world` returns `world.json` with a strong quoted SHA-256 `ETag` (plus staleness vs `dist/` and current diagnostics). `PUT` requires an `If-Match` header — `428` when missing, `412` when weak or stale — rejects symlinks via `confinePath`/`lstat`, and re-reads the file to compare ETags, returning `412` with the current bytes when the world changed on disk; the shared `enforceIfMatchEtag` guard implements the precondition checks for all mutation routes (repo://apps/studio/server/routes.ts#L181-L210).

**World-op locking**: build/validate/simulate/export/generate-characters operations run through the shared `withWorldOpLock` helper, which keys the `activeWorldOps` set by the realpath'd world directory (`getWorldOpKey`, repo://apps/studio/server/routes.ts#L301-L308), adds the key **before** the first await — fixing a check-then-add race — answers concurrent attempts with `409`, and deletes the key in a `finally` (repo://apps/studio/server/routes.ts#L310-L330). `.zip` export walks the dist directory with `collectSafeZipEntries` (symlink-confined, repo://apps/studio/server/routes.ts#L493-L510) and zips with `fflate`.

**Preview host** (repo://apps/studio/server/routes.ts#L925-L1009): `handlePreviewHostRequest` serves `/preview/<slug>` from the world's `dist/` through the virtual preview server with a computed CSP header (`frame-ancestors` the Studio origin, `script-src 'self'`, inline script/style sha256 hashes via `computeHtmlCspHeader`), injects `packBaseMeta` `/preview/<slug>/__pack__`, supports HTTP Range, and serves `/report/<slug>` coverage reports.

**SSE watcher** (repo://apps/studio/server/events.ts#L21-L166): `StudioEventHub` keeps per-slug subscriber streams; the first subscriber starts a recursive `fs.watch` on the world directory, debounced 250 ms, ignoring `dist`, `dist-web`, `.git`, `node_modules`, `report.html/json`, and `*.tmp`. On change it reloads the world source, compares `dist/manifest.json`'s `worldHash` for staleness, and broadcasts a `source_changed` event; if `fs.watch` is unavailable it degrades gracefully (manual buttons remain active).

## Studio UI (apps/studio/ui)

SvelteKit + Svelte 5 runes, built with Vite (`bunx svelte-kit sync && bunx vite build`), type-checked by `check:ui` (repo://apps/studio/package.json#L13-L17). Routes:

- `/` — project list with diagnostics panel, backed by the `$state`-based `WorkspaceStore` (repo://apps/studio/ui/src/lib/stores/workspace.svelte.ts).
- `/projects/[slug]/recipe` — Recipe Editor: edits `world.json` through `saveWorld` with the `If-Match` ETag header, plus `CharacterRulesEditor`, `CharacterRigPreview`, and `WorldMeridian` components.
- `/projects/[slug]/storylets` — Storylets browser/editor (`StoryletEditorForm`) with per-locale overlay updates.
- `/projects/[slug]/coverage` — runs simulate with a strategy picker (All Bots (6) … smart_human) and embeds the coverage heatmap.
- `/projects/[slug]/preview` — 9:16 preview iframe against the cookie-free host with a Focus Loop sandbox inspector using `evaluatePredicate`.

Shared building blocks extracted from the route files: the `NumberField`, `RemoveButton`, `TargetPicker`, `ToggleRow` (compact checkbox row with a children snippet for rich labels), `CmpSelect` (the `lt`/`lte`/`eq`/`gte`/`gt` comparator select), and `DiceBearGeneratorFields` (style select + seed/variants with the 1–16 clamp) Svelte components (repo://apps/studio/ui/src/lib/components/NumberField.svelte, repo://apps/studio/ui/src/lib/components/RemoveButton.svelte, repo://apps/studio/ui/src/lib/components/TargetPicker.svelte, repo://apps/studio/ui/src/lib/components/ToggleRow.svelte, repo://apps/studio/ui/src/lib/components/CmpSelect.svelte, repo://apps/studio/ui/src/lib/components/DiceBearGeneratorFields.svelte), a `peerChips` snippet in the storylets detail route, and the `bind-optional-number`, `storylet-nav`, `zod-errors`, `character-pack-loader` (`loadBuiltCharacterPacksFromManifest` fetches primary + secondary packs through the `__pack__` route with a `worldHash` cache-bust), `dicebear-generator` (`CHARACTER_STYLE_IDS` open-peeps/notionists/dogs/cats, `clampVariants`, `buildGeneratorConfig`), and `label-map` (`toLabelMap`) helpers (repo://apps/studio/ui/src/lib/bind-optional-number.ts, repo://apps/studio/ui/src/lib/storylet-nav.ts, repo://apps/studio/ui/src/lib/zod-errors.ts, repo://apps/studio/ui/src/lib/character-pack-loader.ts, repo://apps/studio/ui/src/lib/dicebear-generator.ts, repo://apps/studio/ui/src/lib/label-map.ts). The storylets editor resolves dirty Back navigation via `resolvePendingSwitchHistory`: a Back-armed pending switch (`popHistory`) drops the stale top `navHistory` entry — the destination storylet, now the current selection — on commit, so a later Back does not re-select it; the Stay-cancel path preserves history (repo://apps/studio/ui/src/lib/storylet-nav.ts#L1-L29). Each building block is pinned by behavior tests under `apps/studio/tests/` (repo://apps/studio/tests/storylet_nav.test.ts#L1-L124).

`studioApi` (repo://apps/studio/ui/src/lib/api.ts#L211-L291) mirrors the CLI's `CliEnvelope` contract for the browser — `listProjects` consumes the shared `ProjectSummary` type from `@zerostory/schema` (repo://apps/studio/ui/src/lib/api.ts#L7) — and `connectStudioEvents` opens an `EventSource` on `/api/projects/:slug/events` (repo://apps/studio/ui/src/lib/api.ts#L293).

## Web Preview Shell (apps/web)

`apps/web` is the internal, private, **zero-framework, zero-Zod** 9:16 mobile preview shell. `build.ts` bundles `src/main.ts` with `Bun.build` (browser target, minified) into `dist-shell/app.js`, **fails the build if any `zod` module gets bundled**, copies `index.html` + `styles.css`, and enforces a 1 MB gzipped budget (repo://apps/web/build.ts#L6-L49).

`main.ts` boots a `ChunkLoader` over `createFetchFetcher(getPackBaseUrl())` and renders the story sheet, cast/shop, compendium, character dossier, event log, seed modal, audio player, and Canvas 2D result card, driven by `FocusScheduler` and `PREVIEW_THEME` (repo://apps/web/src/main.ts#L76-L82). Production games build their own independent UI against `@zerostory/engine` + the compiled `dist/`.

**Past Runs & Story Reel** (repo://apps/web/src/past-runs.ts#L11-L56, repo://apps/web/src/story-reel.ts#L4-L86): the compendium's "Browse Past Runs" entry (repo://apps/web/src/compendium-renderer.ts#L145) opens a browser over the engine's memorial log — `buildPastRunRows` joins each `MemorialEntryView` with its matching `RunArchiveRecord` via the engine's own `findRunArchive` matcher, tagging `hasArchive`/`hasSlides` on `PastRunRow { seed, endingTitle, endedAt, finalPhase, finalTurn, hasArchive, hasSlides }`; `renderPastRunsView`/`renderPastRunDetailView` render the list and detail panes. Selecting a run with slides opens the Story Reel overlay: `createStoryReelOverlay`/`createReelNav` advance slides at 4500 ms each, with a 5500 ms dwell on the final ending slide (`SLIDE_DURATION_MS`/`ENDING_SLIDE_DURATION_MS`), plus manual navigation past a 42 px swipe threshold. Archived runs render onto the Canvas result card through `buildArchivedRunCardPayload` (repo://apps/web/src/card-renderer.ts#L75) with a dedicated `pastRunCardShare` `CardShareController` (repo://apps/web/src/main.ts#L244). The surface is pinned by new unit tests `apps/web/tests/past-runs.test.ts`, `story-reel-nav.test.ts`, and `preview-i18n.test.ts`.

**Smoke testing**: the former `src/smoke-runner.ts` helper is deleted (dead code, zero callers); the Playwright suite lives in `tests/smoke.test.ts`, which launches headless Chromium, serves dist + shell via `createVirtualPreviewServer`, navigates with `?lang=<locale>&seed=<n>`, and collects console errors, page errors, failed requests, and result-card dimensions across a locale × viewport matrix (en 390×844, th 360×640) for both reference worlds, requiring `bun run build:web` and `zerostory build` first (repo://apps/web/tests/smoke.test.ts#L12-L43). Run it with `bun run smoke:web`.

## Reference Worlds (worlds/)

Two committed worlds serve as fixtures, smoke targets, and precommit build inputs:

- **`worlds/lighthouse-test/`** — `2-Night Storm Lighthouse`: 12 storylets across 2 daily chunks, 3 endings, EN + TH locales, `identity-pool.json`, 1:1 SVG scenes, layered DiceBear character rig (`assets/characters/pack.json`), and synthesized WAV audio (repo://worlds/lighthouse-test/world.json).
- **`worlds/island-7-days/`** — `7-Day Deserted Island Survival`: 151 storylets across 7 daily chunks, 4 endings, EN + TH (repo://worlds/island-7-days/world.json).

Alongside the reference worlds, `templates/web-starter/` is a committed production SvelteKit starter (Vite app + Cloudflare Workers `wrangler.toml`; not a workspace member) scaffolded into world directories by `initWebStarter` — see the Compiler and CLI Toolchain page.

Both follow the source layout `world.json` + `storylets/<chunkId>/<id>.json` + `locales/<lang>/<chunkId>.json` + `assets/`; `.zerostory-i18n/<lang>.lock.json` holds the i18n baseline. The precommit build phase compiles both (`zerostory build worlds/lighthouse-test`, `zerostory build worlds/island-7-days`), and the web smoke tests consume their `dist/` output.
