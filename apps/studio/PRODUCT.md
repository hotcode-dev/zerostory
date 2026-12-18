# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Solo technical author / developer working locally on macOS/desktop to author, forge, test, and export ZeroStory interactive survival/narrative mobile games. Uses Studio across iterative sessions: tweaking `WorldRecipe` parameters, monitoring local or cloud LLM Forge runs over WebSocket, checking Monte Carlo / Playwright harness diagnostics, and verifying `9:16` bilingual (`en` / `th`) mobile builds before exporting static `.zip` bundles.

## Product Purpose

ZeroStory Studio is the local authoring and build workbench for ZeroStory worlds. It connects the upstream `WorldRecipe` specification to the `@zerostory/forge` generation pipeline, the `@zerostory/harness` coverage/balance verifier, and the `apps/web` `9:16` static runtime preview. Success means the developer can move smoothly from world creation → recipe tuning → live forge/harness monitoring → coverage inspection → `9:16` mobile preview & `.zip` export without leaving the workbench or fighting raw boilerplate.

## Positioning

Unlike manual node-graph narrative editors, ZeroStory Studio steers changes upstream into `WorldRecipe` parameters (theme, pacing, stats, axes, palette, EN/TH exemplars) and lets deterministic LLM forging + automated Monte Carlo & Playwright verification produce and validate the full branching game.

## Operating Context

- Local-only SvelteKit 5 static SPA (`apps/studio/ui`, `ssr = false`, `@sveltejs/adapter-static`) served by a local Bun server on `127.0.0.1` behind a launch-token session cookie (`HttpOnly; SameSite=Strict`).
- Six core routes:
  1. `/` — Worlds dashboard (create world, inspect build/report readiness, jump into world stages).
  2. `/projects/[slug]/recipe` — World Recipe editor (structured form for key parameters + Raw JSON toggle with live `WorldRecipeSchema` Zod validation).
  3. `/projects/[slug]/run` — Live Forge & Harness monitor (WebSocket stream at `/ws/runs`, stage status, `tok/s`, inner-gate pass/retry, Monte Carlo win rate & max ending share, clean-cache run & cancel controls).
  4. `/projects/[slug]/coverage` — Embedded read-only Coverage Heatmap & Phase/Beat Matrix (`/api/projects/:slug/report`).
  5. `/projects/[slug]/preview` — `9:16` mobile preview (`360x640` / `390x844`, `EN` / `TH`) + static `.zip` export (`/api/projects/:slug/export`).
  6. `/settings` — OpenAI-compatible LLM provider configuration (base URL, model ID, structured output mode, timeout, max-calls circuit breaker, extra body JSON, live connection & `tok/s` test; `OPENAI_API_KEY` is read-only from server env vars).

## Capabilities and Constraints

- Svelte 5 runes (`$state`, `$derived`, `$props`), static SPA build (`bun run build:studio`), `svelte-check`, and Biome linting (`bun run lint`).
- All API calls use `credentials: "same-origin"` via `apps/studio/ui/src/lib/api.ts`; no server API changes required.
- No manual node-graph editing; coverage remains read-only via the embedded report iframe.
- Zero external CDN dependencies required for core functionality (local offline-capable workbench).
- Redesign scope: `apps/studio/ui` routes and shared layout/components; `packages/harness/src/report-html.ts` and `apps/web` remain untouched.

## Evidence on Hand

- Existing workspace world: `worlds/island-7-days` (`recipe.json`, build/report artifacts if generated).
- Existing API surface in `apps/studio/server/routes.ts` and client wrapper in `apps/studio/ui/src/lib/api.ts`.
- Schema definitions in `packages/schema` (`WorldRecipeSchema`, `ProviderConfigSchema`, `PipelineEvent`).

## Product Principles

1. **Stage-oriented workflow:** Every world moves through a clear loop — Recipe → Run → Coverage → Preview & Export — with immediate context switching between stages.
2. **Structured control with power-user escape hatch:** Surface high-leverage `WorldRecipe` controls in a scannable form while keeping full Raw JSON editing and live Zod validation one click away.
3. **High-signal telemetry:** Turn raw WebSocket JSON lines and KPIs into legible pipeline progress, inner-gate health, and filterable/scannable diagnostics.
4. **Zero-friction local reliability:** Every state (loading, empty, disconnected WS, missing build/report, validation error) should be explicit, calm, and actionable.
