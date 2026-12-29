---
name: ui
description: >-
  Build, style, audit, or polish ZeroStory UI across three surfaces: the 9:16 mobile game shell
  and 1080x1920 Canvas result card (apps/web), the local SvelteKit Studio dashboard (apps/studio/ui),
  and the self-contained HTML Coverage Heatmap report (packages/harness/src/report-html.ts).
---

ZeroStory ships two distinct UI surfaces plus a static HTML report. Match the surface you are editing to its constraints below, then run every verification gate before finishing.

## Surface 1: `apps/web` (`9:16` Mobile Game Shell & Result Card)

- **Zero-framework, zero bundled Zod, `<= 1 MB` gzipped JS:** Keep `apps/web/src/` pure TypeScript + DOM APIs with type-only imports from `@zerostory/schema` and zero runtime Zod/framework dependencies. `bun run build:web` inspects `Bun.build({ metafile: true })` and fails if any `zod` module enters `app.js` or if gzipped size exceeds `1 MB`.
- **Game UI design direction:**
  - **2-Zone Story Mount & Built-In Preview Theme:** Apply `apps/web/src/preview-theme.ts` and `apps/web/src/preview-i18n.ts` directly inside the internal dev preview shell (themes, chrome copy, birth reveal, and custom share cards belong in each game's independent web app, not `world.json`). Mount a stable Media Stage container (updated only on `bgUrl`/character-rig URL diff to prevent `<img>` flicker during passive Focus ticks) alongside a cleanly re-rendered Story/Focus/Journal sheet.
  - **Focus Auto-Tick & Thumb-zone ergonomics:** Drive optional `focusLoop` speeds (`pause`, `7s`, `4s`, `2s`, plus manual `Step`) with chained `setTimeout` + monotonic `timerEpoch` (auto-pausing on tab switches, modals, visibility changes, storylet interrupts, game-over, and network errors; auto-resuming after `choose()` with a `>= 2000ms` grace delay). Keep `360x640` and `390x844` viewports free of horizontal overflow in both `en` and `th`.
  - **Cross-run Compendium & Safe `?seed=` Sharing:** Mount the Compendium & Past-Lives Memorial sub-view from the Dossier tab and Ending screen (preserving the 2/3-tab mobile bottom nav), masking locked `secret: true` entries as `???` across visible text and ARIA attributes. Prompt with an in-DOM localized confirmation modal (`data-action="seed-confirm"` / `"seed-cancel"`) before overwriting an active mid-run save with a different `?seed=`, stripping `?seed=` while preserving `?lang=`.
  - **Shareable `1080x1920` Result / Obituary Card (`apps/web/src/card-renderer.ts`):** Compose a vertical preview card directly from `SessionView` + `view.ending` using built-in preview theme tokens, localized ending category badge, persona row, ending title, archetype, era-balanced 3-slot milestone trail, `displayMode`-filtered final stats clamped to column width, and `#<seed>` metadata footer. Keep `shareResultCard(file)` synchronous inside the click handler.
- **Resilient browser state:** Route storage reads/writes through `SafeStorage` (in-memory fallback on `SecurityError`/`QuotaExceededError`), keep active save keyed by `zerostory:save:${manifest.slug}` and Compendium keyed by `zerostory:compendium:${manifest.slug}`.

## Surface 2: `apps/studio/ui` (Local SvelteKit Static SPA Dashboard)

- **Svelte 5 runes & static SPA:** Use Svelte 5 runes (`$state`, `$derived`, `$props`) with `ssr = false` and `@sveltejs/adapter-static` (`fallback: "index.html"`).
- **Cookie-authenticated, thin shell:** Keep all game-rule, compilation, and simulation logic in `@zerostory/compiler`, `@zerostory/engine`, and `@zerostory/harness`. Call backend endpoints with `credentials: "same-origin"` (relying on the `HttpOnly; SameSite=Strict` launch cookie).
- **Read-only coverage diagnostics:** Embed the preview host `/report/:slug` for the Phase/Beat Matrix + Coverage Heatmap and 1-hop Flag/Item inspector; edit `world.json` rules/items/cast/media safely via the ETag-guarded Recipe Editor.

## Surface 3: `packages/harness/src/report-html.ts` (Coverage Heatmap Report)

- **Self-contained HTML:** Inline all CSS and JS with zero external CDN dependencies so `worlds/<slug>/report.html` works identically standalone and inside Studio's `/report/:slug` iframe. Escape all dynamic strings before interpolating into HTML and escape `<` in embedded JSON payloads (`\u003c`).

## Companion Skills (Invoke by Task)

Load the matching companion skill alongside this one whenever the task enters its branch:

| Task / Branch | Companion Skill | Scope in ZeroStory |
| :--- | :--- | :--- |
| Designing, critiquing, auditing, or polishing UI & layout | `impeccable` | `apps/studio` dashboard views (Recipe Editor, Coverage Heatmap, `9:16` Preview), `report.html`, and `apps/web` game shell visual polish |
| Automated visual/accessibility QA on a live URL | `zerovisual-design-qa` | WCAG 2.1 contrast, 8pt spatial grid, and layout/overflow audit against live Studio or preview URLs |
| Stress-testing edge cases & worst-case content | `break-ui` | Long Thai strings, 0-item empty states, 150+ storylet matrices, extreme stat values in both `apps/studio` and `apps/web` |
| Micro-interactions, press states, and scene transitions | `emil-design-eng` / `animate` | High-craft button press feedback, stat-bar/SVG crossfade transitions, and tactile Studio controls |

## Verification Gate

After editing any UI surface, run all applicable gates until every command exits `0`:

1. `bun run build:web` (enforces `<= 1 MB` gzipped and zero bundled `zod` via metafile)
2. `bun run build:studio` (verifies SvelteKit static build)
3. `bun run typecheck` (includes `tsc --noEmit` + `svelte-check`)
4. `bun run lint` (`biome check .`)
5. `bun run smoke:web` (verifies `en` + `th` at `360x640` and `390x844`, Focus Auto-Tick via `page.clock`, `?seed=` confirmation modal + `?lang=` preservation, Compendium `???` masking + live `TH <-> EN` switching, and `1080x1920` PNG card rendering)
