---
version: 1
slug: "src-main-ts"
primary_target: "src/main.ts"
related_targets: ["src/styles.css","index.html"]
---

# Surface Brief: ZeroStory Web Shell (`apps/web`)

- **Scope:** `apps/web/index.html`, `apps/web/src/styles.css`, `apps/web/src/main.ts`
- **Visitor Mode:** Experience
- **Audience & Job:** Mobile-first and desktop players experiencing bilingual (EN/TH) interactive life-simulation and survival storylet worlds, tracking their character's vitals and chronicle, and sharing `1080x1920` ending cards (`1080x1080` 1:1 scene stage).
- **Constraints:** Zero-framework TypeScript + vanilla DOM, `app.js` strictly `<20 KB` gzipped, OS system font stack (zero CDN requests), world-agnostic `view.palette` adaptation, zero horizontal/vertical overflow at `360x640` and `390x844`, `>=44x44px` tap targets, preserves all Playwright smoke test hooks.

## Direction contract

- **THESIS:** Replace the generic dark-card stack with an editorial life-chronicle shell inspired by *หนึ่งชีวิต ณ กรุงศรี* and *1 in 8 Billion*: warm archival paper chrome with high-contrast dark ink framing an unobstructed dark world-tinted scene stage and a dedicated Character View dossier.
- **OWN-WORLD:** Warm archival paper ground (`#f4efe4`), elevated ledger surface (`#fbf8f1`), deep ink (`#1b1712`), muted warm umber (`#5c5346`), 1px hairline rules (`rgba(27, 23, 18, 0.14)`), tabular numerals, and world-derived accent/stage hues (`palette[0..2]`). Ultra-slim single-row stat strip with inline turn deltas (`+N`/`-N`), thin life-arc progress rule, double-bordered Character Dossier card, and authored 1.5px stroke inline SVG icons.
- **STORY:** Players immediately read who they are, what stage of life/survival they are in, and how their vitals stand at a glance, immerse in the unobstructed scene artwork and narrative prose, act effortlessly in the thumb zone, and switch to the Character tab to review their portrait, traits, vitals, inventory, and chronicle.
- **FIRST VIEWPORT:** Compact editorial identity + phase + single-row stat strip on top; unobstructed 1:1 dark-framed scene stage (center-cropped edge-to-edge on short viewports via `object-fit: cover`, capped at `40vh` below `700px` height) with location caption and avatar badge below; scrollable editorial narrative & thumb-zone choices in the lower half; anchored two-tab `Story` / `Character` bar at the bottom.
- **FORM:** Editorial Chronicle & Framed Stage (grounded candidate 6, aligned with user-pinned references *หนึ่งชีวิต ณ กรุงศรี* and *1 in 8 Billion*; `seed:5c6252c468e64254`).
- **FINISH:** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
