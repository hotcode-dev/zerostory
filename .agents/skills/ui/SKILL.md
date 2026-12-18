---
name: ui
description: >-
  Build, style, audit, or polish ZeroStory UI across three surfaces: the 9:16 mobile game shell
  and 1080x1920 Canvas result card (apps/web), the local SvelteKit Studio dashboard (apps/studio/ui),
  and the self-contained HTML Coverage Heatmap report (packages/harness/src/report-html.ts).
---

ZeroStory ships two distinct UI surfaces plus a static HTML report. Match the surface you are editing to its constraints below, then run every verification gate before finishing.

## Surface 1: `apps/web` (`9:16` Mobile Game Shell & Result Card)

- **Zero-framework, `<20 KB` gzipped JS:** Keep `apps/web/src/` pure TypeScript + DOM APIs with type-only imports from `@zerostory/schema` and zero runtime Zod/framework dependencies. `bun run build:web` fails if `app.js` exceeds `20 KB` gzipped.
- **Game UI design direction:**
  - **Atmospheric full-bleed stage:** Let the `1080x1920` palette-locked SVG artwork anchor the upper viewport with a smooth vertical scrim into a high-contrast lower narrative sheet; keep HUD chrome compact (phase/turn pill, locale toggle, slim stat bars with clear visual warning states when stats drop low).
  - **Thumb-zone ergonomics:** Anchor primary choice buttons in the lower third of the `9:16` frame with `>=44x44px` tap targets, crisp press feedback, and generous vertical spacing so one-handed mobile play feels tactile and effortless.
  - **Editorial readability (EN & TH):** Use the OS system font stack (0 KB font download, zero external CDN requests), `line-height >= 1.45`, `overflow-wrap: break-word`, and distinct visual hierarchy between outcome feedback, storylet title, body prose, and action buttons. Keep `360x640` and `390x844` viewports free of horizontal and vertical overflow in both `en` and `th`.
  - **Shareable `1080x1920` Result / Obituary Card (`apps/web/src/card-renderer.ts`):** Compose a poster-grade vertical card (World Title, Ending Category badge, Authored Ending Title, Playstyle Archetype, concise Epilogue, top 3 Key Milestones, final stats bar, and Day/Turn footer) over the ending's SVG scene. Pre-render `renderResultCardPng(payload, svgText)` on game-over mount using Canvas 2D, `await img.decode()`, and `Intl.Segmenter(locale, { granularity: "word" })` with grapheme-cluster fallback. Keep `shareResultCard(file)` strictly synchronous inside the click handler so iOS Safari transient user activation never expires.
- **Resilient browser state:** Route storage reads/writes through `SafeStorage` (in-memory fallback on `SecurityError`/`QuotaExceededError`), keep network retry banners actionable on chunk-load failures, and preserve `?lang=en|th` and `?seed=` query parameters for Playwright smoke runs.

## Surface 2: `apps/studio/ui` (Local SvelteKit Static SPA Dashboard)

- **Svelte 5 runes & static SPA:** Use Svelte 5 runes (`$state`, `$derived`, `$props`) with `ssr = false` and `@sveltejs/adapter-static` (`fallback: "index.html"`).
- **Cookie-authenticated, thin shell:** Keep all game-rule and generation logic in `@zerostory/forge` and `@zerostory/harness`. Call backend endpoints with `credentials: "same-origin"` (relying on the `HttpOnly; SameSite=Strict` launch cookie) and keep `OPENAI_API_KEY` read-only from server env vars.
- **Read-only coverage diagnostics:** Embed `/api/projects/:slug/report` for the Phase/Beat Matrix + Coverage Heatmap and 1-hop Flag/Item inspector; steer changes upstream into `WorldRecipe` parameters rather than adding manual node-graph editing.

## Surface 3: `packages/harness/src/report-html.ts` (Coverage Heatmap Report)

- **Self-contained HTML:** Inline all CSS and JS with zero external CDN dependencies so `worlds/<slug>/report.html` works identically standalone and inside Studio's `/api/projects/:slug/report` iframe. Escape all dynamic strings before interpolating into HTML and escape `<` in embedded JSON payloads (`\u003c`).

## Companion Skills (Invoke by Task)

Load the matching companion skill alongside this one whenever the task enters its branch:

| Task / Branch | Companion Skill | Scope in ZeroStory |
| :--- | :--- | :--- |
| Designing, critiquing, auditing, or polishing UI & layout | `impeccable` | `apps/studio` dashboard views (Live Forge Progress, Recipe Editor, Coverage Heatmap, `9:16` Preview), `report.html`, and `apps/web` game shell visual polish |
| Automated visual/accessibility QA on a live URL | `zerovisual-design-qa` | WCAG 2.1 contrast, 8pt spatial grid, and layout/overflow audit against live Studio or preview URLs |
| Stress-testing edge cases & worst-case content | `break-ui` | Long Thai strings, 0-item empty states, 150+ storylet matrices, extreme stat values in both `apps/studio` and `apps/web` |
| Micro-interactions, press states, and scene transitions | `emil-design-eng` / `animate` | High-craft button press feedback, stat-bar/SVG crossfade transitions, and tactile Studio controls (within the `apps/web` `<20 KB` JS budget) |

## Verification Gate

After editing any UI surface, run all applicable gates until every command exits `0`:

1. `bun run build:web` (enforces `app.js` `<20 KB` gzipped)
2. `bun run build:studio` (verifies SvelteKit static build)
3. `bun run typecheck` (includes `tsc --noEmit` + `svelte-check`)
4. `bun run lint` (`biome check .`)
5. `bun test apps/web/tests/smoke.test.ts` (verifies `en` + `th` at `360x640` and `390x844`, 0 console/network/overflow errors, lazy `chunk-2` fetch, and non-blank `1080x1920` PNG variance)
