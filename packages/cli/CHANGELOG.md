# @zerostory/cli

## 0.2.0

### Minor Changes

- 833f68e: Release ZeroStory `v0.2.0`: v3/v5 multi-era life-sim platform upgrade and codebase hardening.
  
  ### Breaking Schema Cutover
  - Bumped authored source schema to `SOURCE_SCHEMA_VERSION = 3` and compiled World Pack / save runtime schema to `SCHEMA_VERSION = 5` (`ENGINE_SCHEMA_VERSION = 5`) with zero legacy v1/v2/v4 compatibility shims.
  - Replaced `GameState.inventory: string[]` with quantity-tracked `Record<string, number>`, standardized `add_milestone` on bare `milestoneId` against compiled `GlobalChunk.milestones[]`, required `WorldManifest.slug`, and removed world-level `palette` / `theme` / OG-image config so compiled World Packs stay headless and presentation-agnostic.
  
  ### Multi-Era & Life-Sim Platform Additions
  - **Procedural Cast, Relationships & Unified Inventory**: Opt-in `cast` (`family`, `friend`, `partner`, `pet`) with domain-isolated RNG, era-gated `availableCondition`, bounded off-storylet `cast_action` / `gift_item` / `use_item` / `buy_item` commands (`AtomicEffectSchema` + `softlock_guard`), dynamic `targetNpc` storylet binding & `{{npc.*}}` interpolation, `consumable`/`gift`/`keepsake` items with `useCondition` and passive modifiers, and unbounded currency stats (`max?: number`).
  - **Focus Auto-Tick & Multi-Era Primitives**: Optional `focusLoop` / `focusModes[]` backed by a pure two-stage deterministic pipeline (`advanceFocusTick` → chunk hydration → `resolveFocusInterrupt`), storylet-only `stat_set`, deterministic `initialRange` rolls, conditional stat `labelRules[]` and `displayMode` (`bar | value | badge | hidden`), era stat partitions, random stat deltas, item-based storylet weight modifiers, and `lockedActions` exposure on `StoryletView`.
  - **Life-Sim Progression & Replayability**: Age & natural mortality system, weighted `IdentityJobProfile` career-switch persona resolution, `birthReveal`, deterministic autopilot personalities, `LifeChronicle`, cohort percentiles & parallel lives, daily seeds (`deriveDailySeed`), era-balanced `selectTopMilestones()`, and `slug`-keyed cross-run `compendium-store` with `memorialLog`, `???` secret masking, and unlock hints.
  - **Harness, Compiler & CLI**: World-configurable `coherenceRules`, Thai-default `i18n-qa` (`latinAllowlist`) and Thai stop-word TF-IDF `dedup`, multi-strategy Monte Carlo bots (including `smart_human`, danger stat profiling, sticky focus horizons, identity/NPC spawn scoring, and 5,000 default runs), per-asset 12-char `sha256` `?v=` cache-busting, symlink-safe `worlds/*-local` tooling, and DiceBear `cats`/`dogs` character rig profiles.
  - **Studio & Dev Preview Shell**: Added `/projects/[slug]/storylets` browser/editor with ETag-guarded CRUD and per-locale overlay APIs, `/projects/[slug]/preview` Focus Loop Sandbox Inspector, bot strategy picker on Coverage, and a neutral `PREVIEW_THEME` zero-Zod `apps/web` dev preview shell (`<= 1 MB` gzip) with `1080×1920` Canvas result cards.
  - **Zero Factory Cleanup & Hardening**: Deduplicated schema fragments, world validation pipelines, atomic file writes, FNV-1a hashing, and GameState/turn-loop helpers; fixed Studio `activeWorldOps` locking and Storylets dirty-navigation bugs; removed dead web smoke runner code.

### Patch Changes

- Updated dependencies [833f68e]
  - @zerostory/schema@0.2.0
  - @zerostory/engine@0.2.0
  - @zerostory/harness@0.2.0
  - @zerostory/compiler@0.2.0
  - @zerostory/studio@0.2.0
