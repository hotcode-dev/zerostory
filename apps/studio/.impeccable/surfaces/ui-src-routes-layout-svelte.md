---
version: 1
slug: "ui-src-routes-layout-svelte"
primary_target: "ui/src/routes/+layout.svelte"
related_targets: ["ui/src/routes/+page.svelte","ui/src/routes/settings/+page.svelte","ui/src/routes/projects/[slug]/recipe/+page.svelte","ui/src/routes/projects/[slug]/run/+page.svelte","ui/src/routes/projects/[slug]/coverage/+page.svelte","ui/src/routes/projects/[slug]/preview/+page.svelte"]
---

# Surface Brief: ZeroStory Studio (`apps/studio/ui`)

- **Scope:** All 6 routes of `apps/studio/ui` (`/`, `/settings`, `/projects/[slug]/recipe`, `/projects/[slug]/run`, `/projects/[slug]/coverage`, `/projects/[slug]/preview`) plus shared layout and reusable components.
- **Mode:** Operate (solo technical author / developer local workbench).
- **Primary Task:** Author and tune `WorldRecipe` specs (structured form + Raw JSON toggle), run live Forge + Harness builds over WebSocket, inspect read-only Coverage Heatmaps, preview `9:16` EN/TH mobile builds, and export static `.zip` bundles.
- **Constraints:** Svelte 5 runes (`$state`, `$derived`, `$props`), static SPA (`ssr = false`), `credentials: "same-origin"`, zero external CDN dependencies, keep `report.html` and `apps/web` untouched.

## Direction contract

- **THESIS:** Replace the generic dark-navy developer dashboard with a Cartographic Atlas Workbench — warm parchment working surfaces anchored by a deep Atlantic-slate navigation rail and a persistent 4-stage World Meridian (`Recipe → Forge Run → Coverage → 9:16 Preview`) that turns multi-route world authoring into one legible operational loop.
- **OWN-WORLD:** Ground `#F4F2EC`, elevated surface `#FAF8F4`, recessed tint `#EFECE4`, hairline border `#DDD7CA`, Atlantic-slate rail `#18262E`, ink `#18262E` / muted `#52636D`, burnt sienna primary `#C25228`, sea-pine success `#1F7A68`, ochre warning `#B97D10`, crimson error `#B83227`. Humanist system sans + tabular monospace for metrics, slugs, and JSON.
- **STORY:** The developer sees every world's build/report readiness immediately, switches worlds from the persistent rail, edits recipes via structured controls with instant Zod feedback (or Raw JSON), tracks Forge stages and Monte Carlo metrics with high-signal telemetry, and verifies `9:16` mobile builds cleanly.
- **FIRST VIEWPORT:** Desktop (`1440×900`): `248px` Atlantic-slate left rail (brand, Worlds/Settings nav, world quick-switcher with build pips, provider status footer) + bright parchment main column with a sticky header/World Meridian strip and primary work area. Mobile (`<860px`): compact Atlantic-slate top bar with slide-over drawer + full-width stacked work area.
- **FORM:** Cartographic Atlas Workbench (Candidate 7 of 7, assigned roll), `seed:6b8863dc27d656fb`.
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
