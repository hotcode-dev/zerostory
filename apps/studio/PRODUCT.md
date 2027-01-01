# Product

## Platform

web (local-only desktop workbench)

## Users

Solo technical author / developer working locally on macOS/desktop alongside external coding agents or text editors to inspect, configure, validate, simulate, preview, and export ZeroStory interactive fiction worlds.

## Product Purpose

ZeroStory Studio is the local authoring and inspection workbench for ZeroStory worlds (`sourceSchemaVersion: 3` / `schemaVersion: 5`). It is path-driven (`zerostory studio [dir]`), discovering `world.json` worlds (depth 0 if `[dir]/world.json` exists, otherwise depth-1 child directories and top-level `*-local` symlinks containing `world.json`) and connecting Git-tracked source files to `@zerostory/compiler`, `@zerostory/harness`, and the `apps/web` `9:16` dev preview shell.

Authors can edit `world.json`, individual storylets, and secondary locale overlays directly on disk (by hand or via external coding agents using `skills/zerostory/SKILL.md`) **or** inside Studio via ETag-guarded Recipe and Storylets editors. Studio provides strong `ETag`/`If-Match` concurrency protection, deterministic `validate`/`simulate`/`build`/`generate-characters` triggers, live staleness events over SSE, embedded read-only coverage inspection, `9:16` / desktop preview on a cookie-free loopback host with an interactive Focus Loop Sandbox Inspector, and `.zip` export.

## Operating Context

- Local-only SvelteKit 5 static SPA (`apps/studio/ui`, `ssr = false`, `@sveltejs/adapter-static`) served by a local Bun server on `127.0.0.1:<studioPort>` behind a per-launch token exchange (`/auth?token=<launchSecret>` → `HttpOnly; SameSite=Strict` `zerostory_session` cookie).
- Separate cookie-free loopback listener on `localhost:<previewPort>` serves `/preview/:slug/*` and `/report/:slug` with `X-Content-Type-Options: nosniff` and frame-ancestor CSP (distinct RFC 6265 cookie domain from `127.0.0.1`).
- Unidirectional SSE stream at `/api/projects/:slug/events` notifies the UI of `source_changed`, `validation_completed`, `simulation_completed`, `build_started`, and `build_completed` events.
- Five routes:
  1. `/` — Worlds dashboard (discovered worlds including `*-local` symlinks, slug disambiguation badges, build/report readiness, staleness state, and diagnostics panel).
  2. `/projects/[slug]/recipe` — World Config editor (`world.json` structured form + Raw JSON toggle with `WorldSourceConfigSchema` validation, `ETag`/`If-Match` conflict handling, `CharacterRulesEditor`, `CharacterRigPreview`, `coherenceRules` / `birthReveal` controls, and Validate / Simulate / Build / Generate Characters actions).
  3. `/projects/[slug]/storylets` — Storylets browser & editor (`StoryletEditorForm`, `PredicateEditor`, `EffectListEditor`) with inspect / edit / Raw JSON tabs, chunk/search/beat/gated/repeatable/issue/missing-i18n/unvisited/entity filters, side-by-side locale comparison, create/update/delete storylet mutations with `ETag`/`If-Match` concurrency protection, and per-locale overlay editing.
  4. `/projects/[slug]/coverage` — Embedded read-only Coverage Heatmap (`/report/:slug` on the cookie-free preview host) with bot strategy picker (`all`, `smart_human`, `greedy`, `cautious`, `reckless`, `explorer`, `random`).
  5. `/projects/[slug]/preview` — `9:16` (`390×844` / `360×640`) and desktop (`960×640`) preview iframe (`/preview/:slug/` on `localhost:<previewPort>`), multi-tab inspector featuring the interactive **Focus Loop Sandbox Inspector** (stepping `focusLoop.modes[]` with `@zerostory/engine`'s `evaluatePredicate`, stat/axis/phase/tick simulation, and live tick log), character rig preview, scene gallery, world summary, and static `.zip` export (`target=pack|web`).
- Storylet Editor APIs (`apps/studio/server/routes.ts`):
  - `GET /api/projects/:slug/storylets` — returns chunk metadata, storylet items with strong ETags, diagnostics, producer/consumer map, locale overlays, and simulation visit counts.
  - `POST /api/projects/:slug/storylets` — creates a new storylet JSON file (`storylets/<chunkId>/<id>.json`) validated with `StoryletSourceSchema`.
  - `PUT /api/projects/:slug/storylets/:chunkId/:id` and `DELETE /api/projects/:slug/storylets/:chunkId/:id` — symlink-confined, atomic storylet update and deletion guarded by a required strong quoted `If-Match` ETag (`428` if missing, `412` on mismatch).
  - `PUT /api/projects/:slug/storylets/:chunkId/:id/locale/:lang` — atomic secondary-locale overlay updates (`locales/<lang>/<chunkId>.json` or `global_storylets.json`, rejecting `defaultLocale`).

## Capabilities and Constraints

- Svelte 5 runes (`$state`, `$derived`, `$props`), static SPA build (`bun run build:studio`), `svelte-check`, and Biome linting (`bun run lint`).
- All Studio API calls use `credentials: "same-origin"` via `apps/studio/ui/src/lib/api.ts`; mutating endpoints enforce exact `Host`/`Origin` verification and `If-Match` where applicable.
- Zero external CDN dependencies required for core functionality (local offline-capable workbench).
- No built-in LLM orchestration, provider settings, or chat endpoints. All AI authoring is performed externally against plain Git files and the deterministic `zerostory` CLI.

## Evidence on Hand

- Runnable reference worlds: `worlds/lighthouse-test` and `worlds/island-7-days` (`world.json`, `storylets/`, `locales/`, `assets/`, `identity-pool.json`, generated `dist/` and `report.html`).
- Schema definitions in `packages/schema` (`WorldSourceConfigSchema`, `StoryletSourceSchema`, `StudioEventSchema`, `CliJsonEnvelopeSchema`).
- Server implementation in `apps/studio/server/` (`index.ts`, `routes.ts`, `events.ts`) and UI routes/components in `apps/studio/ui/src/`.

## Product Principles

1. **File-first deterministic workflow:** Keep Git-tracked `world.json`, `storylets/`, `locales/`, and `assets/` as the single source of truth; Studio observes changes via SSE and never locks files behind opaque state.
2. **Structured control with power-user escape hatch:** Surface high-leverage `world.json` controls in a scannable form while keeping Raw JSON editing, Zod validation, and `ETag`/`If-Match` safety one click away.
3. **Clear stage separation:** Every world moves smoothly across World Config → Storylets → Coverage → Preview with explicit readiness and staleness badges.
4. **Zero-friction local reliability:** Every state (loading, empty, missing build/report, stale build, `412` concurrent edit conflict, validation error) should be explicit, calm, and actionable.
