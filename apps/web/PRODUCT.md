# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

World authors and developers testing interactive Quality-Based Narrative (QBN) and life-simulation worlds locally via `zerostory preview` or inside ZeroStory Studio's preview iframe (across English and Thai locales), plus automated Playwright smoke verification.

## Product Purpose

`apps/web` is ZeroStory's internal, private, neutral `9:16` mobile dev preview shell (`@zerostory/web`, not published to npm). It loads compiled headless World Packs (`dist/`, `schemaVersion: 5`) entirely in the browser via `@zerostory/engine` with zero backend and zero per-play LLM cost so authors can playtest storylets, Focus Auto-Tick pacing, procedural Cast/Shop/Inventory, Compendium, Folding Life Chronicle, Personality Axes, Daily Seeds, Birth Reveal, Autopilot, Cohort Parallel Lives, and a shareable `1080×1920` Canvas 2D result card.

## Positioning

`apps/web` is a clean, neutral dev preview shell—not a rigid game skin. Themes, custom chrome copy, and bespoke OG/share cards are intentionally kept out of `world.json` and `@zerostory/engine`; `apps/web` supplies a built-in WCAG-readable neutral parchment theme (`PREVIEW_THEME` in `apps/web/src/preview-theme.ts`) and fallback EN/TH preview labels (`apps/web/src/preview-i18n.ts`), while production games build their own independent web UI against `@zerostory/engine` and the compiled `dist/` World Pack.

## Operating Context

- Played inside a centered `9:16` phone frame (`360×640`, `390×844`) on desktop browsers, inside ZeroStory Studio's cookie-free preview host (`/preview/:slug/`), or via `zerostory preview`.
- Sessions persist locally via `SafeStorage` (in-memory fallback on `SecurityError`/`QuotaExceededError`), keying active runs by `zerostory:save:${manifest.slug}` (invalidated on `worldHash` change) and cross-run unlocks by `zerostory:compendium:${manifest.slug}` (persisting across `worldHash` updates).
- Supports `?lang=en|th`, `?seed=<int>`, and `?daily=1` URL parameters for deterministic runs, daily challenges, and Playwright smoke testing; strips `?seed=` / `?daily=` via `history.replaceState` while preserving `?lang=` after prompting with an in-DOM localized confirmation modal (`data-action="seed-confirm"` / `"seed-cancel"`) when an active mid-run save has a different seed.

## Capabilities and Constraints

- **World-agnostic v5 runtime:** Renders any compiled `schemaVersion: 5` World Pack via `SessionView` (`stats` with `bar | value | badge | hidden` display modes and `labelRules`, `axes`, `persona`, `age`, `avatarState`/v2 character rigs, `currentStorylet`, `lockedActions`, `focusModes`, `journal`, `ending`, `milestones`, `chronicle`, `inventoryItems`, `shopItems`, `cast`, `compendium`, `dailyDate`, `availableLocales`).
- **Hard technical budgets & build guards (`apps/web/build.ts`):** Pure TypeScript + vanilla DOM APIs, zero runtime frameworks, OS system font stack with zero external CDN requests, `app.js` gzipped cap of **`<= 1 MB`** (`MAX_SHELL_GZIP_BYTES = 1024 * 1024`), and an automated **`Bun.build({ metafile: true })` zero-Zod check** that fails the build if any `zod` module enters `app.js`.
- **Adaptive 3-tab / 4-tab navigation:** Renders 3 tabs (`Story` | `Logs` | `You`) when a world omits `cast`, and 4 tabs (`Story` | `Cast` | `Logs` | `You`) when `cast` is defined:
  - **Story view:** 2-zone mount (URL-diffed stable Media Stage for `1:1` scenes and layered v2 character rigs + reactive Story/Focus/Journal sheet), optional Focus Auto-Tick bar (`pause` / `7s` default / `4s` / `2s` + manual `Step`, chained `setTimeout` + monotonic `timerEpoch`, `>= 2000ms` post-choice resume grace), Birth Reveal origin card, deterministic Autopilot bar (`balanced` / `cautious` / `reckless` / `greedy`), and Ending screen with Cohort Percentiles & 4 Parallel Lives.
  - **Cast view (opt-in):** NPC cards with inline SVG category badges (`family`, `friend`, `partner`, `pet`), affinity bars, status pills, remaining social action budget, bounded Cast actions, inline Give Gift drawer, and NPC detail modal.
  - **Logs view:** Live in-session event log (`GameEventLog`) with kind filters (`all`, `storylet`, `choice`, `action`, `focus`, `session`, `ending`), turn delta chips, expandable state snapshot drawer (stats, axes, flags), and clear action.
  - **Character (`You`) Dossier view:** Layered character rig portrait, persona identity & age, stats (with descriptions/tooltips and unbounded stat badges), **Personality Axes** (`Personality Compass`), **Possessions / Inventory** & opt-in **Shop** drawer, **Life Chronicle** (milestones & folding life chronicle accordion), **Compendium & Past-Lives Memorial** sub-view (`???` masking for locked `secret: true` entries, unlock hints, progress bars, live `TH ↔ EN` switching), and **Daily Seed** (`?daily=1`) challenge launcher & completion indicator.
- **Bilingual EN & TH:** Live locale switching (`en` <-> `th`) with proper Thai line-wrapping (`overflow-wrap: break-word`, `line-height >= 1.45`) and zero horizontal overflow at `360×640` and `390×844`.
- **Shareable `1080×1920` Canvas 2D Result Card (`apps/web/src/card-renderer.ts`):** Pre-renders a vertical `1080×1920` PNG on game over using `PREVIEW_THEME`, `1:1` scene (`1080×1080`), layered character rig (`168×168`), localized ending category, persona, ending title, archetype, era-balanced 3-slot milestone trail, `displayMode`-filtered final stats (omitting `/max` for unbounded stats, clamped to column width), and `#<seed>` (plus Daily badge when applicable) footer; triggers synchronous `navigator.share` / download via `CardShareController` alongside Copy Share Text & Copy Seed Link actions.
- **Automated smoke contract (`apps/web/tests/smoke.test.ts`):** Verifies `.scene-svg`, `.story-title`, `.avatar-badge-static .character-rig .character-layer`, `.action-btn[data-action-id]`, `.persona-chip`, `button[data-locale]`, `.audio-btn[data-action="toggle-audio"]`, `.bottom-nav .nav-tab`, `[data-focus-bar="true"]`, `[data-shop-drawer]`, `article.npc-card[data-npc-id]`, `[data-compendium-view="true"]`, `[data-logs-view="true"]`, `[data-seed-modal="true"]`, `[data-daily-badge]`, `[data-action="play-again"]`, `img[data-card-ready="true"]` (`1080×1920`), per-asset 12-char sha256 `?v=` cache-busting, and zero horizontal overflow across EN (`390×844`) and TH (`360×640`).

## Brand Commitments

- Neutral, readable dev preview chrome (`PREVIEW_THEME` parchment palette) inspired by compact mobile life-sim ergonomics (**1 in 8 Billion** and **หนึ่งชีวิต ณ กรุงศรี**): compact editorial top ledger, framed `1:1` atmospheric stage, clean thumb-zone choices and Focus bar, and structured Cast/Logs/Dossier views.

## Evidence on Hand

- Reference worlds and fixtures: `worlds/lighthouse-test`, `worlds/island-7-days`, `packages/engine/tests/fixtures/mini-island`.
- Preview theme & i18n: `apps/web/src/preview-theme.ts`, `apps/web/src/preview-i18n.ts`.
- View renderers & controllers: `apps/web/src/story-renderer.ts`, `apps/web/src/cast-shop-renderer.ts`, `apps/web/src/compendium-renderer.ts`, `apps/web/src/life-sim-ui.ts`, `apps/web/src/focus-scheduler.ts`, `apps/web/src/event-log.ts`, `apps/web/src/seed-modal.ts`, `apps/web/src/card-renderer.ts`, `apps/web/src/share-controller.ts`.
- Build guard & Playwright smoke suite: `apps/web/build.ts`, `apps/web/tests/smoke.test.ts`.

## Product Principles

1. **Neutral, world-agnostic preview:** Render every compiled World Pack cleanly with `PREVIEW_THEME` and gracefully hide opt-in modules when absent (no persona, no character rig, no cast, no shop/inventory, no focus loop, no axes).
2. **Reading and thumb ergonomics first:** Narrative prose, choice buttons, and Focus controls stay legible and effortless for one-handed mobile play across English and Thai.
3. **Density without clutter:** Compress persistent telemetry (phase/age, persona, stats) into calm, scannable bands so the artwork and story own the viewport.
4. **Zero-framework, zero-Zod discipline:** Keep the shell pure TypeScript + vanilla DOM inside the `1 MB` gzipped cap with zero bundled Zod or external CDN dependencies.

## Accessibility & Inclusion

- WCAG AA contrast (`>= 4.5:1`) for all text and controls via `PREVIEW_THEME` and `selectReadableTextColor`.
- Minimum `44×44px` tap targets for primary choices and interactive controls; keyboard focus-visible states; semantic landmarks, `aria-selected`, `aria-pressed`, `aria-modal`, and spoiler-free `???` ARIA labels on locked secret Compendium entries.
