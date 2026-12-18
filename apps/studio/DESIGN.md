# Design System — ZeroStory Studio

## Visual Direction

**Cartographic Atlas Workbench** (`Operate` mode, `seed:6b8863dc27d656fb`).
A calm, high-contrast local authoring workbench built on warm parchment working surfaces (`#F4F2EC` / `#FAF8F4`) anchored by a deep Atlantic-slate navigation rail (`#18262E`). The persistent **World Stage Meridian** (`Recipe → Forge Run → Coverage → 9:16 Preview`) in each world's sticky header unifies stage navigation and live artifact readiness (`Built`, `Report Ready`).

## Color Tokens

Defined in `ui/src/lib/styles/tokens.css`:

| Role | Token | Value | Usage |
| :--- | :--- | :--- | :--- |
| Ground | `--bg-ground` | `#f4f2ec` | Main workspace background |
| Surface | `--bg-surface` | `#faf8f4` | Panels, sticky World Meridian header |
| Recessed | `--bg-recessed` | `#efece4` | Segmented controls, stage track, KPI tiles |
| Input | `--bg-input` | `#ffffff` | Form inputs, selects, textareas |
| Code / Log | `--bg-code` | `#151f26` | Raw JSON editor & live event stream |
| Navigation Rail | `--rail-bg` | `#18262e` | Persistent left rail & mobile top bar |
| Primary Ink | `--ink-primary` | `#18262e` | Headings, primary copy, values |
| Secondary Ink | `--ink-secondary` | `#43545e` | Labels, secondary buttons, metadata |
| Muted Ink | `--ink-muted` | `#5c6e78` | Helper text, slugs, placeholders |
| Primary Accent | `--accent` | `#c25228` | Primary actions, focus rings, caret |
| Success | `--success` | `#1f7a68` | Valid schema, built status, pass gates |
| Warning | `--warning` | `#9a6508` | Unsaved state, retries, reconnecting WS |
| Danger | `--danger` | `#b83227` | Validation errors, cancel run, failures |

## Typography & Surfaces

- **UI Sans:** `-apple-system, BlinkMacSystemFont, "Segoe UI", "Inter", "Noto Sans Thai", sans-serif` (`14px` base, `1.5` line-height, zero external CDN dependencies).
- **Monospace:** `ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, monospace` reserved for slugs, file paths, hex swatches, JSON, and telemetry tags.
- **Tabular Numerals:** `.tabular` (`font-variant-numeric: tabular-nums`) applied to all KPI readouts, durations, counts, and numeric recipe inputs.
- **Browser Surfaces:** Custom `::selection` tint, `--accent` caret and `2px` `:focus-visible` ring, thin themed scrollbars, and `prefers-reduced-motion` guardrails.

## Layout & Responsive Architecture

- **Desktop (`>=861px`):** Two-zone shell (`248px` sticky Atlantic-slate rail + fluid parchment workspace). Project routes pin `WorldMeridian` at the top of the main column.
- **Mobile (`<=860px`):** Rail collapses into a sticky Atlantic-slate top bar with a slide-over drawer (`268px`); `WorldMeridian` stage track stays horizontally scrollable with full touch targets; multi-column recipe and settings forms stack cleanly to a single column.

## Shared Components

- `ui/src/lib/components/Icon.svelte` — Consistent `1.8px`-stroke inline SVG icon vocabulary.
- `ui/src/lib/components/WorldMeridian.svelte` — Sticky project header with breadcrumb, 4-stage workflow bar, readiness pips, and contextual actions slot.
- `ui/src/lib/stores/workspace.svelte.ts` — Shared Svelte 5 reactive workspace store keeping the rail's world list, build pips, and provider status synchronized across routes.
