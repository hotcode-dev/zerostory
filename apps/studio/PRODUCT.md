# Product

## Platform

web (local-only desktop workbench)

## Users

Solo technical author / developer working locally on macOS/desktop alongside external coding agents or text editors to inspect, configure, validate, simulate, preview, and export ZeroStory interactive fiction worlds.

## Product Purpose

ZeroStory Studio v2 is the local authoring and inspection workbench for ZeroStory worlds. It is path-driven (`zerostory studio [dir]`), discovering `world.json` worlds (depth 0 if `[dir]/world.json` exists, otherwise depth-1 child directories containing `world.json`) and connecting Git-tracked source files to `@zerostory/compiler`, `@zerostory/harness`, and the `apps/web` `9:16` mobile shell.

Narrative storylets, locale overlays, and media assets are edited directly on disk (by hand or via external coding agents using `skills/zerostory/SKILL.md`). Studio provides safe `world.json` editing with strong `ETag`/`If-Match` concurrency protection, deterministic `validate`/`simulate`/`build` triggers, live staleness events over SSE, embedded read-only coverage inspection, `9:16` mobile preview on a cookie-free loopback host, and `.zip` export.

## Operating Context

- Local-only SvelteKit 5 static SPA (`apps/studio/ui`, `ssr = false`, `@sveltejs/adapter-static`) served by a local Bun server on `127.0.0.1:<studioPort>` behind a per-launch token exchange (`/auth?token=<launchSecret>` → `HttpOnly; SameSite=Strict` `zerostory_session` cookie).
- Separate cookie-free loopback listener on `localhost:<previewPort>` serves `/preview/:slug/*` and `/report/:slug` with `X-Content-Type-Options: nosniff` and frame-ancestor CSP (distinct RFC 6265 cookie domain from `127.0.0.1`).
- Unidirectional SSE stream at `/api/projects/:slug/events` notifies the UI of `source_changed`, `validation_completed`, `simulation_completed`, `build_started`, and `build_completed` events.
- Four routes:
  1. `/` — Worlds dashboard (discovered worlds, slug disambiguation badges, build/report readiness, and staleness state).
  2. `/projects/[slug]/recipe` — World Config editor (`world.json` structured form + Raw JSON toggle with `WorldSourceConfigSchema` validation, `ETag`/`If-Match` conflict handling, and Validate / Simulate / Build actions).
  3. `/projects/[slug]/coverage` — Embedded read-only Coverage Heatmap (`/report/:slug` on the cookie-free preview host).
  4. `/projects/[slug]/preview` — `9:16` mobile preview (`/preview/:slug/` on `localhost:<previewPort>`) + static `.zip` export (`target=pack|web`).

## Capabilities and Constraints

- Svelte 5 runes (`$state`, `$derived`, `$props`), static SPA build (`bun run build:studio`), `svelte-check`, and Biome linting (`bun run lint`).
- All Studio API calls use `credentials: "same-origin"` via `apps/studio/ui/src/lib/api.ts`; mutating endpoints enforce exact `Host`/`Origin` verification and `If-Match` where applicable.
- Zero external CDN dependencies required for core functionality (local offline-capable workbench).
- No built-in LLM orchestration, provider settings, or chat endpoints. All AI authoring is performed externally against plain Git files and the deterministic `zerostory` CLI.

## Evidence on Hand

- Runnable reference world: `worlds/lighthouse-test` (`world.json`, `storylets/`, `locales/`, `assets/`, `identity-pool.json`, generated `dist/` and `report.html`).
- Schema definitions in `packages/schema` (`WorldSourceConfigSchema`, `StudioEventSchema`, `CliJsonEnvelopeSchema`).
- Server implementation in `apps/studio/server/` (`index.ts`, `routes.ts`, `events.ts`, `projects.ts`).

## Product Principles

1. **File-first deterministic workflow:** Keep Git-tracked `world.json`, `storylets/`, `locales/`, and `assets/` as the single source of truth; Studio observes changes via SSE and never locks files behind opaque state.
2. **Structured control with power-user escape hatch:** Surface high-leverage `world.json` controls in a scannable form while keeping Raw JSON editing, Zod validation, and `ETag`/`If-Match` safety one click away.
3. **Clear stage separation:** Every world moves smoothly across World Config → Coverage → Preview with explicit readiness and staleness badges.
4. **Zero-friction local reliability:** Every state (loading, empty, missing build/report, stale build, `412` concurrent edit conflict, validation error) should be explicit, calm, and actionable.
