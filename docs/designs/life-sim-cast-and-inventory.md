# Deterministic Life-Sim Layer: Procedural Cast, Active Relationships, and Unified Inventory

*   **Author:** ntsd
*   **Status:** Implemented (shipped on `schemaVersion: 4` / `sourceSchemaVersion: 2` and subsequently advanced to `schemaVersion: 5` / `sourceSchemaVersion: 3` in ZeroStory `v0.2.0`; multi-profile reactive NPC character rigs were also added, `apps/web` expanded to a 3/4-tab layout with a Logs tab, and `smoke-runner.ts` was replaced by direct Playwright tests in `apps/web/tests/smoke.test.ts`. Deferred future improvements: dominant-stat percentage archetype predicates, NPC `health` / `ageStage` / keepsake `onPhaseAdvance` hooks, Result Card top-bond/top-keepsake highlights, and co-op / secondary playable character.)
*   **Date:** 2026-12-22

--------------------------------------------------------------------------------

## Overview

ZeroStory is a deterministic interactive fiction engine and 9:16 mobile web runtime (`apps/web`) where worlds are authored as static JSON, compiled into versioned chunks, validated statically and via Monte Carlo bot simulation (`@zerostory/harness`), and played offline in the browser (with a local authoring UI in `apps/studio`). A run progresses across **phases** (each spanning `ticksPerPhase` **ticks**), where storylet actions advance `tick` by `timeCost`, produce a **TurnDelta** (the per-action diff rendered in the UI), and optionally carry a rolled protagonist **persona** (localized name, city, country, and job). Today, every run tracks only a single protagonist's bounded stats, axes, flags, milestones, and an unrendered `inventory: string[]` list.

This design introduces an opt-in life-sim layer on **`schemaVersion: 4`** (`sourceSchemaVersion: 2`) inspired by *1 in 8 Billion* and *หนึ่งชีวิต ณ กรุงศรี*. World creators can optionally declare:
1. **Procedural Multi-Character Cast & Active Relationships:** Family members, friends, partners, and pets rolled deterministically from locale-aligned pools, carrying typed per-character state (category, affinity, alive/departed/deceased status, traits), referenced dynamically inside storylets, and interactable through bounded relationship actions during active storylet turns.
2. **Unified Item, Inventory & Shop System:** A quantity-tracked inventory (`Record<string, number>`) backed by a world-defined catalog of **consumables** (self-targeted), **gifts** (targeted at an NPC), and **keepsakes/possessions** (durable items such as a car, house, or heirloom amulet), acquirable through both storylet events and interactive shop purchases, and visible in the mobile web shell.
3. **Unbounded Max Stats (Currency Support):** Optional `max?: number` on stat definitions so currency stats (such as `money`) can grow without an upper bound while storylets and shop prices check minimum thresholds.

Cast and item catalogs are independently opt-in per world: worlds that omit `cast` render no `Cast` tab, and worlds that omit `items` render no inventory or shop panels. Because backward compatibility with `schemaVersion` 1–3 packs and saves is not required, this design performs a direct `schemaVersion: 3 -> 4` cutover.

## The Problem

ZeroStory currently lacks four capabilities needed for social life-sim worlds like *1 in 8 Billion* and *หนึ่งชีวิต ณ กรุงศรี*:

1. **No structured social cast:** Relationships with family, friends, romantic partners, or pets can only be approximated as global numeric stats or hardcoded prose. The engine has no entity model for an individual NPC with a localized name, role, affinity, life status, or repeatable interactions across a playthrough.
2. **Inventory is invisible and flat:** The engine stores `inventory: string[]` and supports `add_item`/`remove_item`/`has_item`, but `apps/web` never displays owned items, quantities are not tracked, and items cannot be consumed, gifted to characters, or bought through interactive actions (such as buying a car with `money`).
3. **All stats require a finite upper bound:** `StatDefinitionSchema` requires finite `max`, forcing currency stats like `money` to clamp at an arbitrary cap and render as a `/ max` progress bar.
4. **Adding off-storylet interactions without engine guards breaks determinism:**
    *   Mutating stats, inventory, or cast mid-turn while keeping an active storylet can invalidate `storylet.condition` or every `action.condition` on that storylet (causing soft-locks or item double-spending), or violate `timeCost: 0` if arbitrary effects include `advance_phase`.
    *   Rolling procedural NPCs from `GameState.rngState` shifts future storylet draws whenever a player interacts with the cast.
    *   Storylets targeting an NPC by role (`{{npc.name}}`) can switch targets on reload if `currentStoryletId` and `activeNpcId` are not persisted in `GameState`.
    *   Existing static validation and Monte Carlo bots only inspect storylet choices, so worlds gating endings behind shop purchases or NPC affinity report false `UNREACHABLE_ENDING` errors.

## Goals

*   **Opt-in procedural cast (`family`, `friend`, `partner`, `pet`):** Roll NPCs deterministically from locale-aligned pools at run start or mid-run, with standardized state (`category`, `affinity`, `status`, `traits`) and mid-run joins, departures, and deaths.
*   **Bounded active relationship actions:** Allow players to interact directly with living NPCs (including giving gifts) during an active storylet turn at `timeCost: 0`, guarded by per-phase social budgets, per-NPC per-action cooldowns, and optional per-run caps.
*   **Dynamic storylet NPC binding:** Let storylets target eligible NPCs by category, template, status, or affinity, persist `currentStoryletId` and `activeNpcId` on `GameState` for reload stability, and interpolate `{{npc.*}}` tokens across locales.
*   **Visible, quantity-based inventory, shop & unbounded currency stats:** Replace `inventory: string[]` with `inventory: Record<string, number>`, support `consumable`, `gift`, and `keepsake` items acquirable via storylets and an optional Shop, allow optional `max?: number` on stats (while keeping `axes` bounded), and surface Inventory and Shop in `apps/web` within a maximum 3-tab 9:16 layout.
*   **End-to-end determinism and QA coverage:** Guard off-storylet mutations in a synchronous command translator delegating to `state-store.ts`, isolate NPC RNG from `GameState.rngState`, record canonical prefixed tokens in `choiceTrace`, register shop/cast item flows in `static-validator`, and teach Monte Carlo bots to sample off-storylet actions.
*   **Direct `schemaVersion: 4` cutover:** Bump runtime `SCHEMA_VERSION` to `4` and `SOURCE_SCHEMA_VERSION` to `2` without dual-field inventory sync or legacy save migration branches.
*   **Raised web shell bundle cap (1 MB):** Raise `MAX_SHELL_GZIP_BYTES` in `apps/web/build.ts` from `20 KB` to `1 MB` (`1024 * 1024`) so Cast, Inventory, and Shop UI do not exceed the `20 KB` build cap.

## Non-Goals

*   **Backward compatibility with `schemaVersion` 1, 2, or 3 packs or `localStorage` saves:** Existing worlds in `worlds/` will be updated and rebuilt under `schemaVersion: 4`.
*   **2-player same-screen playable characters:** Co-op partners sharing a scene or alternating turns on one device are out of scope.
*   **Heavy RPG inventory mechanics:** No equipment slots, carry weight limits, crafting trees, or passive per-action stat multipliers.
*   **Arbitrary per-NPC custom stat schemas, NPC `health`, `ageStage`, or NPC character rigs in v1:** NPCs use inline SVG category badges and the standardized `category`/`affinity`/`status`/`traits` model.
*   **Dominant-stat / highest-percentage archetype storylet predicates:** Comparing normalized stat percentages conflicts with unbounded stats (`max === undefined`) and is orthogonal to Cast and Inventory.
*   **Unbounded NPC population:** Living NPCs per run stay bounded (`maxCastSize`, default `12`) with a total active+historical archive cap of `32` records.

## Open Questions

*   None.

## Critical User Journeys (CUJs)

### CUJ 1: Starting a Run with a Procedural Cast and Inspecting Relationships

*   **Given:** A `schemaVersion: 4` world declares a `cast` pool (`family`, `friend`, `partner`, `pet`) and locale-aligned name/trait pools in `en` and `th`.
*   **When:** A player starts a new run with seed `S`, opens the `Cast` tab during an active storylet turn, and switches locale from `en` to `th`.
*   **Then:** The engine deterministically rolls the initial cast from a domain-isolated seed without touching `GameState.rngState`. Every NPC displays a category SVG badge, localized role, localized name, traits, affinity, and status. Switching locale re-renders the same NPCs in Thai without changing identities or storylet state.

### CUJ 2: Taking a Bounded Relationship Action and Gifting an Item

*   **Given:** The player is on an active storylet turn, owns `2` units of a `gift` item (`mango_sticky_rice`), and has an eligible living `family` NPC (`mother`) with remaining `maxSocialActionsPerPhase` budget.
*   **When:** The player opens the `Cast` tab, taps `Spend Time` on `mother`, and opens the inline **Give Gift** drawer on `mother`'s card to gift `mango_sticky_rice`.
*   **Then:** Both actions execute at `timeCost: 0` without replacing the active storylet on the `Story` tab. Both consume from `maxSocialActionsPerPhase`, `mother`'s affinity and the player's stats update deterministically, `inventory["mango_sticky_rice"]` decrements from `2` to `1`, per-action cooldown for `Spend Time` is recorded in `mother.actionCooldowns` (`gift_item` has no per-action cooldown), and both commands are recorded in `choiceTrace`.

### CUJ 3: Buying a Keepsake with Unbounded Currency and Unlocking Storylets

*   **Given:** A world defines an unbounded stat `money` (`min: 0`, no `max`) and a `keepsake` item (`sedan_car`) purchasable in the Shop for `money >= 500`, with an `onAcquire` atomic effect (`+10` status) and a storylet gated on `has_item("sedan_car")`.
*   **When:** The player opens the `You` tab's Shop drawer during an active storylet turn, buys `sedan_car`, and continues playing storylets.
*   **Then:** `money` decreases by `500`, `inventory["sedan_car"]` becomes `1`, `onAcquire` fires once on the `0 -> 1` transition, `sedan_car` appears under **Possessions** in the `You` tab, and the gated road-trip storylet becomes eligible in subsequent turns.

### CUJ 4: Dynamic NPC-Targeted Storylet and Reload Stability

*   **Given:** A storylet declares `targetNpc: { category: "pet", status: "alive" }` and uses `{{npc.name}}` in its body text and a `target: "$active"` affinity delta in its actions.
*   **When:** The engine selects the storylet, persists `currentStoryletId` and `activeNpcId`, and the player reloads the browser tab before choosing an action.
*   **Then:** On reload, the restored session renders the same storylet and the same bound pet's name, and choosing an action mutates that bound pet's state deterministically.

### CUJ 5: Authoring QA with Static Validator and Monte Carlo Bots

*   **Given:** A world author creates a world whose secret ending requires both `has_item("sedan_car")` (sold only in the Shop) and a `partner` NPC with `affinity >= 80` (reachable via Cast actions + gifting).
*   **When:** The author runs `zerostory validate` and `zerostory simulate`.
*   **Then:** `static-validator` registers the Shop as a producer of `sedan_car` (no false unproduced-item error), Monte Carlo bots sample available Shop, Item, and Cast actions alongside storylet choices, the secret ending is reached in simulation, and any recorded `ReplayTrace` replays deterministically to the identical final state.

## Technical Plan (Architecture)

### 1. High-Level Architecture & Execution Flow

Storylet turns remain on the existing async `GameSession.choose` path (`ActionRouter` for button/free-text input routing, chunk hydration, `applyEffects`, ending evaluation, and `selectNextStorylet`). The four synchronous `timeCost: 0` off-storylet commands route through a thin guard and command-to-effects translator (`dispatchOffStoryletCommand` in `packages/engine/src/command-reducer.ts`) that delegates all state mutation and `TurnDelta` projection to `packages/engine/src/state-store.ts`.

```text
                       apps/web (9:16 Shell: Story | Cast* | You)
                                         │
                  ┌──────────────────────┴──────────────────────┐
                  ▼                                             ▼
    GameSession.dispatchOffStorylet(cmd)            GameSession.choose(input)
    (cast_action | use_item | gift_item | buy_item) (async ActionRouter -> button/free_text)
    • Requires active storylet (!isGameOver)        • Applies full Effect[] (incl. npc_spawn,
    • Strictly synchronous, timeCost = 0              npc_status, advance_phase)
    • Checks social/item budget, cooldown, cost,    • Advances tick/phase & hydrates chunks
      alive/category/condition, ownedQty < maxStack • Evaluates endings -> selectNextStorylet
    • Translates to AtomicEffect[] & delegates      • Persists currentStoryletId & activeNpcId
      mutation + TurnDelta to state-store.ts          (clears activeNpcId if no targetNpc)
    • Pre-commit guard: currentStorylet keeps       • Emits story:<storyletId>:<actionId>
      condition, targetNpc filters, and >= 1 action
    • Evaluates terminal endings if triggered
    • Emits prefixed choiceTrace token
                  │                                             │
                  └──────────────────────┬──────────────────────┘
                                         ▼
              SessionView (stats, cast, inventoryItems, shopItems, budgets)
```

### 2. Schema Cutover (`schemaVersion: 4`, `sourceSchemaVersion: 2`) & Unbounded Stats

*   Extract `EntityIdSchema`, `LocaleTagSchema`, `ENTITY_ID_REGEX`, `LOCALE_TAG_REGEX`, and `checkEqualLocaleArrayLengths` into a leaf module `packages/schema/src/primitives.ts` to eliminate circular imports between `world.ts`, `identity.ts`, `item.ts`, and `cast.ts`.
*   Bump `SCHEMA_VERSION` in `packages/schema/src/world.ts` from `3` to `4` (updating both hardcoded `schemaVersion: z.literal(3)` on `GlobalChunkSchema` and `WorldManifestSchema` to `z.literal(SCHEMA_VERSION)`) and `SOURCE_SCHEMA_VERSION` in `packages/schema/src/source.ts` from `1` to `2`.
*   Update strict version assertions in `packages/engine/src/chunk-loader.ts` (`!== 4`) and `packages/engine/src/state-store.ts` (`=== 4`), and bump the stale-pack warning banner in `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte` from `< 3` (`schema v3`) to `< 4` (`schema v4`). Leave `assets/characters/pack.json` (the layered character rig asset pack) on its independent asset-pack version (`1` / `2`).
*   Make `max` optional (`max: z.number().finite().optional()`) on `StatDefinitionSchema` (`world.ts`) and `SourceStatSchema` (`source.ts`), while keeping `axes` explicitly bounded via `BoundedStatDefinitionSchema` / `BoundedSourceStatSchema` (required finite `max`):
    *   `superRefine` validates `min <= max` and `initial <= max` only when `max !== undefined`, and always validates `initial >= min`.
    *   `state-store.ts` omits the upper-bound clamp when `def.max === undefined` (clamping to `def.min` only), and clamps to `[def.min, def.max]` when `def.max` is defined.
    *   `StatView` (`session.ts`) exposes `max?: number`. `apps/web/src/main.ts` renders bounded stats with a progress bar (`value / max`) and unbounded stats as a formatted numeric badge (`value`) without a progress bar. `apps/web/src/card-renderer.ts` omits `/max` on the 1080×1920 PNG result card when `stat.max === undefined`.
    *   `packages/harness/src/static-validator.ts` (`validateEndingBounds`) accepts `max?: number` and guards `def.max !== undefined && cmp.value > def.max`.
*   Add optional top-level `maxItemActionsPerPhase` (`int 0..20`, default `4`) on `WorldSourceConfigSchema` and `GlobalChunkSchema` so worlds can opt into `items` and Shop independently of `cast`.
*   Replace `GameState.inventory: string[]` with `inventory: Record<string, number>` (positive integer counts; keys with count `<= 0` are deleted).
*   Add optional state fields to `GameState` (`packages/schema/src/state.ts`):
    *   `currentStoryletId?: string` — persists the active storylet across reloads so `init(savedState)` restores it without re-rolling.
    *   `activeNpcId?: string` — persists the bound NPC for `currentStoryletId` (cleared to `undefined` when a storylet without `targetNpc` is selected).
    *   `cast?: Record<string, NpcRecord>` — active and historical NPCs (living NPCs capped at `maxCastSize`, total archive capped at `32`).
    *   `castSpawnCount?: number` — monotonic counter for domain-isolated mid-run NPC spawns.
    *   `phaseActionCounts?: { phase: number; socialUsed: number; itemUsed: number }` — resets when `state.phase` increments.
    *   `runActionCounts?: Record<string, number>` — tracks global per-run caps (`shop:<itemId>` and `cast:<actionId>`).

### 3. Effect Partitioning & Unified Item/Inventory/Shop Model (`packages/schema/src/item.ts`, `predicate.ts`)

*   Partition `EffectSchema` (`packages/schema/src/predicate.ts`) into two schemas:
    *   **`AtomicEffectSchema`:** `stat_delta`, `axis_delta`, `set_flag`, `clear_flag`, `add_milestone`, `npc_delta` (`{ op: "npc_delta", target: "$active" | string, affinityDelta: number }`). Non-reentrant and never advances `phase`, spawns/kills NPCs, or mutates inventory.
    *   **`EffectSchema` (full union):** `AtomicEffectSchema` plus `add_item` (`{ op: "add_item", item, qty?: int >= 1 }`), `remove_item` (`{ op: "remove_item", item, qty?: int >= 1 }`), `advance_phase`, `npc_spawn` (`{ op: "npc_spawn", templateId, initialAffinity?: number }`), and `npc_status` (`{ op: "npc_status", target: "$active" | string, status: NpcStatus }`).
*   Update `HasItemPredicateSchema` with optional `minQty?: int >= 1` (default `1`), and add `NpcExistsPredicateSchema` (`{ op: "npc_exists", category?, templateId?, status?: NpcStatus, minAffinity?: number }`) and `NpcAffinityPredicateSchema` (`{ op: "npc_affinity", target: "$active" | string, cmp: CmpOp, value: number }`).
*   `ItemKindSchema = z.enum(["consumable", "gift", "keepsake"])`.
*   `ItemDefinitionSchema` (compiled into `GlobalChunk.items?: ItemDefinition[]`):
    *   Shared fields: `id: EntityId`, `labelKey: string`, `descriptionKey?: string`, `kind: ItemKind`, `maxStack?: int >= 1` (defaults to `1` for `keepsake`, `99` for `consumable` and `gift`), `price?: { stat: EntityId; amount: int >= 1 }`, `shopCondition?: Predicate`, `shopLimitPerRun?: int >= 1`, `onAcquire?: AtomicEffect[]` (fires once on each `0 -> >=1` ownership transition—whether via storylet `add_item` or `buy_item`—never on stack increments or capped no-ops).
    *   Kind-specific fields: `useEffects?: AtomicEffect[]` (`consumable`), `giftAffinityDelta?: number` (default `10`) and `giftEffects?: AtomicEffect[]` (`gift`).
*   `SourceItemDefinitionSchema` (in `world.json` `items[]`) uses inline `label: string` and optional `description?: string`, compiled into `locales/<lang>/global.json` under `item.<id>` and `item.<id>.desc`.

### 4. Procedural Cast & Active Relationship Model (`packages/schema/src/cast.ts`)

*   `NpcCategorySchema = z.enum(["family", "friend", "partner", "pet"])` and `NpcStatusSchema = z.enum(["alive", "departed", "deceased"])`.
*   `NpcRecordSchema` (persisted in `GameState.cast`):
    ```text
    {
      id: string,                           // "npc_0", "npc_1", ...
      templateId: EntityId,                 // resolves roleKey & namePoolId from GlobalChunk.cast
      category: NpcCategory,                // persisted so evaluatePredicate(pred, state) stays pure
      nameIndex: int >= 0,
      traitIndices: int[] (>= 0),
      status: NpcStatus,
      affinity: number (clamped 0..100),
      joinedPhase: int >= 1,
      actionCooldowns?: Record<string, int> // cast_action actionId -> lastUsedPhase
    }
    ```
*   `CastConfigSchema` (compiled into `GlobalChunk.cast?`):
    *   `maxCastSize: int` (`1..24`, default `12` — caps **living** `status === "alive"` NPCs; total active+historical archive cap is `32`), `maxSocialActionsPerPhase: int` (`0..20`, default `2`).
    *   `namePoolSizes: Record<EntityId, int >= 1>` and `traitPoolSize: int >= 0` — only pool cardinalities live in `global.json`; localized strings live in `locales/<lang>/global.json` (`cast.pool.<poolId>.<index>` and `cast.trait.<index>`). `SourceCastConfigSchema` validates equal locale array lengths across all locales via `checkEqualLocaleArrayLengths`.
    *   `templates: NpcTemplateSchema[]`: `{ id: EntityId, category: NpcCategory, roleKey: string, initialCount: int (0..6, default 0), initialAffinity: number (0..100, default 50), namePoolId: EntityId, traitCount: int (0..3, default 1) }`.
    *   `actions: CastActionDefinitionSchema[]`: `{ id: EntityId, labelKey: string, outcomeTextKey: string, categories: NpcCategory[], condition?: Predicate, cooldownPhases: int >= 0 (default 1), maxUsesPerRun?: int >= 1 (global per run across all NPCs), affinityDelta?: number, effects: AtomicEffect[] }`.
*   **Domain-Isolated RNG (`packages/engine/src/cast-resolver.ts`):**
    *   Initial cast rolling and mid-run spawns each derive an isolated `SeededRNG` from `state.seed` and `castSpawnCount` via 32-bit XOR/multiply mixing (matching `identity-resolver.ts`); `GameState.rngState` is never mutated by Cast initialization, spawns, or Cast actions.
*   **Target, Cooldown & Overflow Rules:**
    *   `target` on `npc_affinity`, `npc_delta`, and `npc_status` resolves in strict order: (1) `"$active"` → `cmd.npcId` during `cast_action`/`gift_item`, else `state.activeNpcId` during storylet actions (forbidden in `useEffects`/`onAcquire` via `static-validator.ts`), (2) exact `NpcRecord.id` match in `state.cast`, (3) first `status === "alive"` NPC with `npc.templateId === target` (ordered by `joinedPhase` ascending, then `id` ascending).
    *   `npc_spawn` is a deterministic no-op if living NPC count `>= castConfig.maxCastSize` or total `Object.keys(state.cast).length >= 32`.
    *   `actionCooldowns` applies only to `cast_action` (elapsed when `state.phase - lastUsedPhase >= cooldownPhases`); `gift_item` has no per-action cooldown.
    *   `gift_item` and `cast_action` share `maxSocialActionsPerPhase`; `buy_item` and `use_item` share `maxItemActionsPerPhase`.

### 5. Storylet NPC Binding & Interpolation

*   `StoryletTargetNpcSchema`: `{ category?: NpcCategory, templateId?: EntityId, status?: NpcStatus (default "alive"), minAffinity?: number, maxAffinity?: number, pick?: "random" | "highest_affinity" | "lowest_affinity" (default "random") }`.
*   **Filtering & Binding Order (`packages/engine/src/matcher.ts`):**
    *   `target: "$active"` is forbidden inside `storylet.condition` (enforced by `static-validator.ts`; authors use `targetNpc` filters instead).
    *   For a storylet declaring `targetNpc`, `selectNextStorylet` first finds all NPCs matching `targetNpc`, then filters those candidates to NPCs for which `hasEligibleAction(storylet, { ...state, activeNpcId: npc.id })` is `true`. The storylet is eligible only if at least one candidate NPC survives.
    *   Once the storylet is selected, `pick` chooses one surviving candidate (`random` uses storylet `rng`, `highest_affinity`/`lowest_affinity` break ties by `id` ascending) and persists both `currentStoryletId` and `activeNpcId` on `GameState`. Selecting a storylet without `targetNpc` clears `activeNpcId` to `undefined`.
*   **Interpolation (`packages/engine/src/interpolate.ts`, `chunk-loader.ts`):**
    *   Pass an optional context object `{ persona?: ResolvedPersonaView; activeNpc?: ActiveNpcContext }` to `ChunkLoader.translate` / `tryTranslate` and `interpolateText`.
    *   `{{npc.name}}`, `{{npc.role}}`, `{{npc.affinity}}`, and `{{npc.trait}}` (renders the first trait string, or `""` if `traitIndices` is empty) resolve from the active locale chunk with index clamping.
    *   `@zerostory/harness` (`static-validator.ts`) emits `NPC_TOKEN_WITHOUT_TARGET` (error) if any storylet references `{{npc.*}}` without declaring `targetNpc`.

### 6. Off-Storylet Command Translator & Session API (`packages/engine`)

*   **Off-Storylet Command Translator (`packages/engine/src/command-reducer.ts`):**
    *   `OffStoryletCommandSchema`: discriminated union of `{ kind: "cast_action", npcId, actionId }`, `{ kind: "use_item", itemId }`, `{ kind: "gift_item", npcId, itemId }`, `{ kind: "buy_item", itemId }`.
    *   `dispatchOffStoryletCommand(state, command, globalChunk, currentStorylet)` returns `{ ok: true, nextState, outcomeTextKey?, turnDelta, traceToken, triggeredEnding? } | { ok: false, reason: OffStoryletRejectReason }`.
    *   Enforces: active storylet present, `!isGameOver`, social/item phase budget available, `npc.status === "alive"` and `action.categories`/`action.condition` (for `cast_action`/`gift_item`), per-NPC `actionCooldowns[actionId]` elapsed, `maxUsesPerRun`/`shopLimitPerRun` not exceeded, `shopCondition` passes, stat affordability (`state.stats[price.stat] >= price.amount`), `ownedQty < maxStack` (for `buy_item`), item quantity >= 1 (for `use_item`/`gift_item`).
    *   Translates the command into `AtomicEffect[]` (plus inventory/price/budget updates) and delegates state mutation and `TurnDelta` projection to `state-store.ts`.
    *   **Pre-commit safety guard:** Verifies that `candidateNextState` keeps `currentStorylet.condition` (if set), `targetNpc` filters on `activeNpcId` (if set), and `hasEligibleAction(currentStorylet, candidateNextState)` all satisfied—unless `evaluateEnding(candidateNextState, globalChunk)` triggers a terminal ending, in which case the ending takes over.
    *   **Canonical `choiceTrace` grammar:** All five action kinds use disjoint prefixes: `story:<storyletId>:<actionId>`, `cast:<npcId>:<actionId>`, `item:use:<itemId>`, `item:gift:<npcId>:<itemId>`, `shop:buy:<itemId>`.
*   **Session Views & Restore Recovery (`packages/engine/src/session.ts`):**
    *   `InventoryItemView`: `{ id, label, description?, kind, qty, maxStack, canUse, disabledReason? }`.
    *   `ShopItemView`: `{ id, label, description?, kind, priceStat, priceLabel, priceAmount, ownedQty, canBuy, disabledReason? }`.
    *   `NpcActionView`: `{ id, label, available, disabledReason?, cooldownRemainingPhases? }`.
    *   `NpcView`: `{ id, templateId, category, role, name, traits, status, affinity, actions: NpcActionView[], canGift }`.
    *   `TurnDelta` replaces `addedItems`/`removedItems` with `inventoryDeltas: Record<string, number>` and adds `castDeltas: Record<string, number>` (affinity deltas by `npcId`), backed by updated `StateDiffEntry` in `state-store.ts`. `SessionView` replaces `inventory: string[]` with `inventoryItems`, `shopItems`, `cast?`, `remainingSocialActions`, and `remainingItemActions`.
    *   On `GameSession.init(savedState)`, object saves deep-clone `inventory`, `cast`, `phaseActionCounts`, and `runActionCounts`. If a restored `currentStoryletId` is missing from loaded chunks, or its bound `activeNpcId` is missing from `state.cast`, or it has zero eligible actions, `init` falls back to running `selectNextStorylet` deterministically.

### 7. Harness Validation, Replay & 9:16 Web Shell (`packages/harness`, `apps/web`)

*   **Static Validator & i18n QA (`packages/harness/src/static-validator.ts`, `i18n-qa.ts`):**
    *   Register shop items (`price` defined) as item producers and `consumable`/`gift` definitions as consumers in `ProducerConsumerMap` (the validator's item/flag reachability graph).
    *   Update `collectPredicateRefs`, `predicateRequiresItem`, and `collectEffectRefs` for `npc_exists`, `npc_affinity`, `npc_spawn`, `npc_delta`, and `npc_status`.
    *   New diagnostic codes (all severity `error`): `NPC_TOKEN_WITHOUT_TARGET`, `STORYLET_CONDITION_ACTIVE_NPC`, `OFF_STORYLET_ACTIVE_NPC_FORBIDDEN` (`"$active"` in `useEffects`/`onAcquire`), `UNKNOWN_NPC_TEMPLATE`, `UNKNOWN_NAME_POOL`, and `SHOP_NET_POSITIVE_LOOP` (flags any shop item without `shopLimitPerRun: 1` whose `onAcquire` + `useEffects` or `onAcquire` + `giftEffects` can net-increase `price.stat` by `>= price.amount`).
    *   In `i18n-qa.ts`, add `cast.role.`, `cast.pool.`, and `cast.trait.` to `isShortLabelKey` (leaving `cast.action.<id>.label` matched by `.endsWith(".label")` so `.outcome` prose is not misclassified), and exclude `item.*.desc` from the `item.` short-label check.
*   **Monte Carlo Simulator & Replay (`packages/harness/src/monte-carlo.ts`, `transcript.ts`, `packages/schema/src/events.ts`):**
    *   Before picking a storylet action each turn, bots enumerate valid `OffStoryletCommand[]` and sample `0..2` commands within phase budgets (`random` samples uniformly with 35% probability per turn; `explorer` prioritizes unvisited Cast actions and unowned keepsakes; `greedy` prioritizes positive consumables and affinity gains), recording prefixed tokens in `choiceTrace`.
    *   **Replay execution order:** Both `replayChoiceTrace` and `replayRun` hydrate initial chunks (`hydrate()` + `collectLoadedStorylets()`) and call `selectNextStorylet` *before the loop* (mirroring `GameSession.init`), execute `cast:`/`item:`/`shop:` tokens against the already-bound `currentStorylet`, and re-hydrate chunks + call `selectNextStorylet` *after each `story:` token* (mirroring `GameSession.choose`). In `replayRun(options.choices)`, bare `actionId` strings continue to select actions on `currentStorylet`, while prefixed `cast:`/`item:`/`shop:`/`story:` tokens dispatch directly.
    *   Extend `ReplayTurnSchema` (`packages/schema/src/events.ts`) with optional `kind?: "storylet" | "off_storylet"` and `commandToken?: string` (making `storyletId` and `choiceId` optional when `kind === "off_storylet"`), align `ReplayedTurn` as a discriminated union (`kind: "storylet" | "off_storylet"`), and update `renderLocaleTranscript` (`transcript.ts`) to format both step kinds and `item x2` quantities.
*   **Web Shell (`apps/web/src/main.ts`, `card-renderer.ts`, `styles.css`, `apps/web/build.ts`):**
    *   Raise `MAX_SHELL_GZIP_BYTES` in `apps/web/build.ts` from `20 * 1024` to `1024 * 1024` (1 MB) and update the error message text accordingly.
    *   `bottom-nav`: 2 tabs (`Story` | `You`) when `view.cast` is undefined; 3 tabs (`Story` | `Cast` | `You`) when `view.cast` is present.
    *   `Cast` tab: NPC cards with inline SVG category badges (`family`, `friend`, `partner`, `pet`), affinity bar, status pill, remaining social action badge, Cast action buttons, and an inline **Give Gift** drawer filtered to owned `kind: "gift"` items.
    *   `You` tab: opt-in **Possessions** list (inline **Use** buttons on consumables, quantity pills) and opt-in **Shop** drawer when `shopItems.length > 0`.

## Non-Functional Requirements

*   **Web Shell Bundle Cap:** `apps/web/build.ts` currently measures `app.js` at `16,452 bytes` (~16.1 KB) gzipped against the previous `20 KB` cap. Raising `MAX_SHELL_GZIP_BYTES` to `1 MB` (`1024 * 1024`) removes the tight ceiling while retaining an upper bound against accidental asset inlining.
*   **Determinism & Save Payload Target:** All randomness uses seeded Mulberry32 streams (isolated streams for persona, cast init/spawns, and storylet draws). At the default `maxCastSize` of `12` living NPCs (and storing compact integer pool indices without denormalized `roleKey`/`namePoolId`/`seed`), serialized `localStorage` saves target under `4 KB`.
*   **Rollout:** Direct `schemaVersion: 4` cutover; `worlds/island-7-days` remains the non-opt-in 2-tab baseline world, and `worlds/lighthouse-test` adds an opt-in Cast + Items + Shop + unbounded `money` example.

## Risks & Mitigations

*   **Tampered or corrupted `localStorage` saves (prototype pollution & out-of-bounds indices):** `isValidGameState` in `packages/engine/src/state-store.ts` reuses existing `UNSAFE_KEYS` / `hasUnsafeOwnKey` / `isRecord` helpers to reject forbidden keys (`__proto__`, `constructor`, `prototype`) on `inventory`, `cast`, `runActionCounts`, and `actionCooldowns`, verifies positive-integer quantities and `0..100` affinity bounds, and clamps `nameIndex`/`traitIndices` via `clampIndex` when rendering. Invalid saves fall back to existing `HydrationStatus` `"invalid"`.
*   **Mid-turn soft-locks & item double-spend (TOCTOU):** Mitigated by partitioning `AtomicEffectSchema` (forbidding `advance_phase` and `npc_status` in off-storylet commands) and running a pre-commit guard in `dispatchOffStoryletCommand` that verifies `currentStorylet.condition`, `targetNpc` filters on `activeNpcId`, and `hasEligibleAction(currentStorylet, candidateNextState)` remain satisfied.
*   **Economic / turn-1 stat-farming exploits:** Mitigated by `maxSocialActionsPerPhase` (covering `cast_action` and `gift_item`), `maxItemActionsPerPhase` (covering `buy_item` and `use_item`), per-NPC `actionCooldowns`, and the `SHOP_NET_POSITIVE_LOOP` error check in `static-validator.ts`.
*   **Circular module initialization in `@zerostory/schema`:** Mitigated by extracting leaf schemas (`EntityIdSchema`, `LocaleTagSchema`, `checkEqualLocaleArrayLengths`) into `packages/schema/src/primitives.ts`.

## Alternatives Considered

### Alternative A: Backward-Compatible `schemaVersion: 3` with Additive Fields

*   **Pros:** Existing compiled packs and `localStorage` saves keep loading without rebuilding worlds, keeping `GameState.inventory: string[]` untouched alongside `inventoryCounts?: Record<string, number>`.
*   **Cons:** Requires dual-write synchronization between `inventory` and `inventoryCounts` across `state-store.ts`, `session.ts`, and `monte-carlo.ts`, and retains legacy schema-version branches.
*   **Reason for Rejection:** Worlds in this single-user repository can be regenerated directly, so bumping to `schemaVersion: 4` and replacing `inventory` with `Record<string, number>` avoids permanent dual-field sync maintenance.

### Alternative B: 2-Player Same-Screen Playable Characters (Co-Op Partners)

*   **Pros:** Allows two people to take turns or vote on decisions on the same device while sharing scenes.
*   **Cons:** On a 9:16 mobile screen, sharing a scene only adds mechanical value if each player owns separate stats, turn ownership, and character-specific storylet actions, which multiplies world authoring, ending resolution, and Monte Carlo simulation complexity.
*   **Reason for Rejection:** Out of scope for this milestone; focusing on single-player cast and inventory mechanics avoids dual-protagonist authoring overhead.

### Alternative C: Storylet-Only Passive Cast Sheet

*   **Pros:** Zero changes to the turn loop, replay format, or Monte Carlo bot selection; authors retain full pacing control.
*   **Cons:** Players cannot initiate visits, pet care, or gift-giving on demand, reducing characters to passive stat counters.
*   **Reason for Rejection:** Direct, bounded relationship actions are core to the target life-sim interaction loop.

### Alternative D: Hand-Authored-Only Cast (No Procedural Pools)

*   **Pros:** Fixed character IDs simplify storylet predicates and bespoke individual arcs.
*   **Cons:** Every run features identical family, friends, and pets, reducing replay variety across runs.
*   **Reason for Rejection:** Procedural generation from locale-aligned pools provides per-run variety while remaining seed-deterministic.

### Alternative E: Heavy RPG Inventory (Equipment Slots, Weight Limits, Crafting, Passive Multipliers)

*   **Pros:** Supports granular RPG character builds.
*   **Cons:** Adds per-item slot and weight tracking to a mobile life-sim, introduces hidden stat multipliers that obscure `TurnDelta`, and complicates static bound analysis in `packages/harness`.
*   **Reason for Rejection:** Replaced by three item kinds (`consumable`, `gift`, `keepsake`) using explicit `AtomicEffect[]` and `has_item` unlocks.

### Alternative F: Arbitrary Per-NPC Custom Stat Schemas

*   **Pros:** Allows each world to define bespoke per-NPC attributes (e.g., loyalty, fear, hunger, fame).
*   **Cons:** Expands predicate and effect grammar, increases validation failure rates for authored worlds, and complicates mobile card layout.
*   **Reason for Rejection:** Standardized per-NPC state (`category`, `affinity`, `status`, `traits`) covers `family`, `friend`, `partner`, and `pet` needs with predictable schema and UI complexity.

## Future Improvements

*   **Dominant-Stat / Highest-Percentage Archetype Predicates:** Add an explicit predicate for comparing normalized percentages across a declared list of bounded stats (`max !== undefined`) once needed by a world.
*   **NPC Character Rigs & Extended Attributes:** Add an NPC-scoped rig rule format, `NpcRecord.health` (with `npc_health` predicate and death transitions), `ageStage` progression, and keepsake `onPhaseAdvance` hooks if future worlds require them.
*   **Result Card Highlights:** Surface top bond (highest-affinity surviving NPC) and highest-priced keepsake on the 1080×1920 shareable result card (`apps/web/src/card-renderer.ts`).
*   **Co-Op / Secondary Playable Character:** Reuse `state.cast` as the backing model for a second controlled character if a future milestone revisits pass-and-play.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

The implementation is partitioned into three sequential phases ordered by package dependency, each ending with a package-scoped verification checkpoint that compiles and passes tests.

### Phase 1: `@zerostory/schema` v4 Cutover, Unbounded Stats & Quantity Inventory

#### 1. `packages/schema/src/primitives.ts` (Create)

*   **Type / Scope**: Schema leaf module (`@zerostory/schema`)
*   **Proposed Changes**: Move `ENTITY_ID_REGEX`, `LOCALE_TAG_REGEX`, `EntityIdSchema`, `LocaleTagSchema`, and `checkEqualLocaleArrayLengths` here as exported leaf primitives so `world.ts`, `identity.ts`, `item.ts`, and `cast.ts` import them without circular dependencies.

#### 2. `packages/schema/src/identity.ts` (Modify)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Import `checkEqualLocaleArrayLengths` from `./primitives.ts` and remove the private duplicate.

#### 3. `packages/schema/src/item.ts` (Create)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Define `ItemKindSchema` (`"consumable" | "gift" | "keepsake"`), `ItemPriceSchema` (`{ stat: EntityIdSchema, amount: z.number().int().positive() }`), `ItemDefinitionSchema` (`id`, `labelKey`, `descriptionKey?`, `kind`, `maxStack?`, `price?`, `shopCondition?`, `shopLimitPerRun?`, `useEffects?: AtomicEffect[]`, `giftAffinityDelta?`, `giftEffects?: AtomicEffect[]`, `onAcquire?: AtomicEffect[]`), and `SourceItemDefinitionSchema` (inline `label`, optional `description`). See Technical Plan §3 for full field bounds and defaults.

#### 4. `packages/schema/src/cast.ts` (Create)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Define `NpcCategorySchema` (`"family" | "friend" | "partner" | "pet"`), `NpcStatusSchema` (`"alive" | "departed" | "deceased"`), `NpcRecordSchema` (`{ id, templateId, category, nameIndex, traitIndices, status, affinity (0..100), joinedPhase, actionCooldowns? }`), `NpcTemplateSchema`, `CastActionDefinitionSchema`, `SourceCastActionSchema`, `StoryletTargetNpcSchema` (`category?`, `templateId?`, `status?`, `minAffinity?`, `maxAffinity?`, `pick?`), `CastConfigSchema` (`namePoolSizes`, `traitPoolSize`, `maxCastSize`, `maxSocialActionsPerPhase`, `templates`, `actions`), `SourceCastConfigSchema` (validating locale-aligned `namePools` and `traitPool` via `checkEqualLocaleArrayLengths`), and `OffStoryletCommandSchema` (`cast_action | use_item | gift_item | buy_item`). See Technical Plan §4 & §6 for exact field shapes.

#### 5. `packages/schema/src/predicate.ts` (Modify)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Extend `HasItemPredicateSchema` with optional `minQty` (`int >= 1`, default `1`). Add `NpcExistsPredicateSchema` (`{ op: "npc_exists", category?, templateId?, status?, minAffinity? }`) and `NpcAffinityPredicateSchema` (`{ op: "npc_affinity", target: "$active" | string, cmp, value }`). Partition `EffectSchema` into `AtomicEffectSchema` (`stat_delta`, `axis_delta`, `set_flag`, `clear_flag`, `add_milestone`, `npc_delta`) and full `EffectSchema` (adding `add_item` with optional `qty`, `remove_item` with optional `qty`, `advance_phase`, `npc_spawn`, `npc_status`).

#### 6. `packages/schema/src/state.ts`, `packages/schema/src/world.ts`, `packages/schema/src/source.ts`, `packages/schema/src/events.ts`, and `packages/schema/src/index.ts` (Modify)

*   **Type / Scope**: Schema package (`@zerostory/schema`)
*   **Proposed Changes**:
    *   `state.ts`: Set `schemaVersion: z.literal(4)`, change `inventory` to `z.record(z.string().min(1), z.number().int().positive())`, and add optional `currentStoryletId`, `activeNpcId`, `cast`, `castSpawnCount`, `phaseActionCounts: { phase, socialUsed, itemUsed }`, and `runActionCounts`.
    *   `world.ts`: Bump `SCHEMA_VERSION` to `4`, update both `GlobalChunkSchema` and `WorldManifestSchema` from `z.literal(3)` to `z.literal(SCHEMA_VERSION)`, re-export `EntityIdSchema`/`LocaleTagSchema` from `./primitives.ts`, make `StatDefinitionSchema.max` optional (`z.number().finite().optional()`) while keeping `GlobalChunkSchema.axes` on `BoundedStatDefinitionSchema` (required finite `max`), add optional `targetNpc` to `StoryletSchema`, and add optional `items`, `cast`, and `maxItemActionsPerPhase` to `GlobalChunkSchema`.
    *   `source.ts`: Bump `SOURCE_SCHEMA_VERSION` to `2`, make `SourceStatSchema.max` optional (validating `min <= max` and `initial <= max` only when `max !== undefined`) while keeping `WorldSourceConfigSchema.axes` on `BoundedSourceStatSchema`, upgrade `WorldSourceConfigSchema.items` to `z.array(SourceItemDefinitionSchema).optional()`, add optional `cast: SourceCastConfigSchema` and `maxItemActionsPerPhase`, and add optional `targetNpc` to `StoryletSourceSchema`.
    *   `events.ts`: Extend `ReplayTurnSchema` with optional `kind?: "storylet" | "off_storylet"` and `commandToken?: string` (making `storyletId`/`choiceId` optional when `kind === "off_storylet"`) so `replayRun` can record off-storylet turns.
    *   `index.ts`: Re-export all new schemas and types from `primitives.ts`, `item.ts`, and `cast.ts`.
*   **Phase 1 Checkpoint**: `bunx tsc --noEmit -p packages/schema/tsconfig.json && bun test packages/schema` pass with zero errors.

---

### Phase 2: Engine, Compiler, Harness & CLI Cutover

#### 7. `packages/engine/src/identity-resolver.ts` and `packages/engine/src/cast-resolver.ts` (Modify / Create)

*   **Type / Scope**: Runtime engine modules (`@zerostory/engine`)
*   **Proposed Changes**:
    *   `identity-resolver.ts` (Modify): Export `clampIndex`.
    *   `cast-resolver.ts` (Create): Implement `rollInitialCast(seed, castConfig)` using `new SeededRNG((seed ^ 0x3c6ef372) >>> 0)`, `spawnNpcFromTemplate(state, castConfig, templateId, initialAffinity?)` using `new SeededRNG(((seed ^ 0x6b43a9b5) + Math.imul(castSpawnCount, 0x9e3779b1)) >>> 0)` (no-op if living count `>= maxCastSize` or total `>= 32`), `resolveNpcTarget(state, target, overrideActiveNpcId?)`, `findMatchingNpcs(state, filter)`, and `resolveNpcView(npc, castConfig, translate)` reusing `clampIndex` and resolving `roleKey`/`namePoolId` from `castConfig.templates`.

#### 8. `packages/engine/src/command-reducer.ts` (Create)

*   **Type / Scope**: Runtime engine module (`@zerostory/engine`)
*   **Proposed Changes**: Implement synchronous `dispatchOffStoryletCommand(state, command, globalChunk, currentStorylet)` returning `{ ok: true, nextState, outcomeTextKey?, turnDelta, traceToken, triggeredEnding? } | { ok: false, reason: OffStoryletRejectReason }`. Enforce all guards in Technical Plan §6 (including `npc.status === "alive"`, `action.categories`/`action.condition`, `ownedQty < maxStack` on `buy_item`, social/item phase budgets, per-NPC `actionCooldowns`, per-run caps, affordability, and pre-commit guard verifying `currentStorylet.condition`, `targetNpc` filters on `activeNpcId`, and `hasEligibleAction`), bind `"$active"` to `cmd.npcId` for `cast_action`/`gift_item`, delegate state mutation and `TurnDelta` projection to `state-store.ts`, evaluate terminal endings, and emit canonical prefixed tokens (`cast:<npcId>:<actionId>`, `item:use:<itemId>`, `item:gift:<npcId>:<itemId>`, `shop:buy:<itemId>`).

#### 9. `packages/engine/src/predicate-eval.ts` and `packages/engine/src/state-store.ts` (Modify)

*   **Type / Scope**: Runtime engine modules (`@zerostory/engine`)
*   **Proposed Changes**:
    *   `predicate-eval.ts`: Update `has_item` for `(state.inventory[pred.item] ?? 0) >= (pred.minQty ?? 1)`; evaluate `npc_exists` and `npc_affinity` via `resolveNpcTarget` (keeping the `(predicate, state)` signature unchanged because `NpcRecord.category` is persisted).
    *   `state-store.ts`: Initialize `inventory: {}` and call `rollInitialCast` in `createInitialState`; omit the upper-bound clamp when `def.max === undefined` (clamp to `def.min` only); update `applyEffects` (and expose shared atomic effect application for `command-reducer.ts`) for quantity `add_item`/`remove_item` (firing `onAcquire` once per `0 -> >=1` transition), `npc_spawn`, `npc_delta`, `npc_status`, and resetting `phaseActionCounts` on `phase` increment; enforce `schemaVersion === 4` and reuse `UNSAFE_KEYS`/`hasUnsafeOwnKey`/`isRecord` in `isValidGameState` (returning existing `HydrationStatus` `"invalid"` on failure); update `StateDiffEntry` and `projectTurnDelta` to replace `TurnDelta.addedItems`/`removedItems` with `inventoryDeltas: Record<string, number>` and add `castDeltas: Record<string, number>`.

#### 10. `packages/engine/src/matcher.ts`, `packages/engine/src/interpolate.ts`, `packages/engine/src/chunk-loader.ts`, `packages/engine/src/session.ts`, and `packages/engine/src/index.ts` (Modify)

*   **Type / Scope**: Runtime engine modules (`@zerostory/engine`)
*   **Proposed Changes**:
    *   `matcher.ts`: Filter `targetNpc` storylets to candidates where `hasEligibleAction(storylet, { ...state, activeNpcId: npc.id })` is true, apply `pick`, and return `{ storylet, activeNpcId }` (`undefined` when `targetNpc` is absent).
    *   `interpolate.ts` & `chunk-loader.ts`: Accept optional `{ persona?, activeNpc? }` context in `ChunkLoader.translate`/`tryTranslate` and `interpolateText`, expanding `{{npc.name}}`, `{{npc.role}}`, `{{npc.affinity}}`, and `{{npc.trait}}` (first trait or `""`). Assert `schemaVersion === 4` in `chunk-loader.ts`.
    *   `session.ts`: Deep-clone `inventory`, `cast`, `phaseActionCounts`, and `runActionCounts` when restoring object saves; restore `currentStoryletId` and `activeNpcId` on `init(savedState)` (falling back to `selectNextStorylet` if the restored storylet/NPC cannot resolve or has 0 eligible actions); keep `choose(input)` on async `ActionRouter` + `applyEffects`; expose `dispatchOffStorylet(command: OffStoryletCommand)` hydrating chunks if needed and persisting state; update `StatView.max?: number`; replace `SessionView.inventory: string[]` with `inventoryItems: InventoryItemView[]`, `shopItems: ShopItemView[]`, `cast?: NpcView[]`, `remainingSocialActions: number`, and `remainingItemActions: number` (see Technical Plan §6 for exact view shapes).
    *   `index.ts`: Export `cast-resolver.ts` and `command-reducer.ts` APIs.

#### 11. `packages/compiler/src/source-loader.ts` and `packages/compiler/src/scaffold.ts` (Modify)

*   **Type / Scope**: Compiler package (`@zerostory/compiler`)
*   **Proposed Changes**: Emit `schemaVersion: 4` in `source-loader.ts`; compile `items`, `maxItemActionsPerPhase`, and `cast` (pool sizes only) into `GlobalChunk` and `locales/<lang>/global.json` (`item.<id>`, `item.<id>.desc`, `cast.role.<templateId>`, `cast.action.<id>.label`, `cast.action.<id>.outcome`, `cast.pool.<poolId>.<idx>`, `cast.trait.<idx>`); merge `cast.pool.*` / `cast.trait.*` into `locales[lang].global` *after* loading secondary locale overlays (creating `locales[lang].global` if absent) so `locales[lang] = langMap` does not overwrite them; pass through `storylet.targetNpc` and optional `stat.max`. Update `scaffold.ts` to emit `sourceSchemaVersion: 2`.

#### 12. `packages/harness/src/static-validator.ts`, `packages/harness/src/i18n-qa.ts`, `packages/harness/src/monte-carlo.ts`, and `packages/harness/src/transcript.ts` (Modify)

*   **Type / Scope**: QA harness (`@zerostory/harness`)
*   **Proposed Changes**:
    *   `static-validator.ts`: Update `validateEndingBounds` for `max?: number` (`def.max !== undefined && cmp.value > def.max`); update `collectPredicateRefs`, `predicateRequiresItem`, and `collectEffectRefs` for `npc_exists`, `npc_affinity`, `npc_spawn`, `npc_delta`, `npc_status`; register shop items (`price` defined) as item producers and `consumable`/`gift` definitions as consumers in `ProducerConsumerMap`; emit `NPC_TOKEN_WITHOUT_TARGET`, `STORYLET_CONDITION_ACTIVE_NPC`, `OFF_STORYLET_ACTIVE_NPC_FORBIDDEN`, `UNKNOWN_NPC_TEMPLATE`, `UNKNOWN_NAME_POOL`, and `SHOP_NET_POSITIVE_LOOP` (all severity `error`, checking both `consumable` `useEffects` and `gift` `giftEffects`).
    *   `i18n-qa.ts`: Add `cast.role.`, `cast.pool.`, and `cast.trait.` to `isShortLabelKey` (not `cast.action.`), and exclude `item.*.desc` from the `item.` check.
    *   `monte-carlo.ts`: Update `scoreExplorerNovelty` for `inventory: Record<string, number>`; sample valid `OffStoryletCommand[]` before storylet selection within phase budgets; emit prefixed `story:<storyletId>:<actionId>` and off-storylet tokens in `choiceTrace`; update both `replayChoiceTrace` and `replayRun` to hydrate initial chunks + call `selectNextStorylet` *before the loop*, execute off-storylet tokens against `currentStorylet`, and re-hydrate + call `selectNextStorylet` *after each `story:` token* (supporting both prefixed tokens and bare `actionId`s in `replayRun(options.choices)`); change `ReplayedTurn` to a discriminated union (`kind: "storylet" | "off_storylet"`).
    *   `transcript.ts`: Update `renderLocaleTranscript` to format both `storylet` and `off_storylet` turns and display item quantities (`item x2`).

#### 13. Engine Fixtures & CLI Tests (Modify)

*   **Files**:
    *   `packages/engine/tests/fixtures/mini-island/manifest.json` and `packages/engine/tests/fixtures/mini-island/chunks/global.json` — bump `"schemaVersion"` to `4`.
    *   `packages/cli/tests/cli.test.ts` — update hardcoded `sourceSchemaVersion: 1` assertions and fixtures to `2`.
*   **Phase 2 Checkpoint**: `bunx tsc --noEmit -p packages/schema/tsconfig.json && bunx tsc --noEmit -p packages/engine/tsconfig.json && bunx tsc --noEmit -p packages/harness/tsconfig.json && bunx tsc --noEmit -p packages/compiler/tsconfig.json && bunx tsc --noEmit -p packages/cli/tsconfig.json && bun test packages/schema packages/engine packages/compiler packages/harness packages/cli` pass with zero errors.

---

### Phase 3: 9:16 Web Shell, Studio UI, Sample Worlds, Skill Docs & Full Verification

#### 14. `apps/web/build.ts`, `apps/web/src/main.ts`, `apps/web/src/card-renderer.ts`, `apps/web/src/styles.css`, and `apps/web/src/smoke-runner.ts` (Modify)

*   **Type / Scope**: 9:16 mobile web runtime (`apps/web`)
*   **Proposed Changes**:
    *   `build.ts`: Raise `MAX_SHELL_GZIP_BYTES` from `20 * 1024` to `1024 * 1024` (1 MB) and update the error message from `"exceeds 20 KB budget"` to `"exceeds 1 MB budget"`.
    *   `card-renderer.ts`: Format stats on the 1080×1920 PNG result card as `stat.max !== undefined ? "${stat.value}/${stat.max}" : String(stat.value)`.
    *   `main.ts` & `styles.css`: Render unbounded stats (`max === undefined`) as formatted numeric badges without a `/ max` progress bar. Keep `bottom-nav` at 2 tabs (`Story` | `You`) when `view.cast` is absent, and add a 3rd opt-in `Cast` tab (`data-tab="cast"`) when present. Render NPC cards (`data-npc-id`) with inline SVG category badges, affinity bar, status pill, remaining social action badge (`ui.cast_budget`), Cast action buttons (`data-cast-action`), and an inline **Give Gift** drawer (`data-gift-drawer`, `data-gift-item`). Render opt-in **Possessions** (`data-use-item` on consumables, quantity pills) and opt-in **Shop** drawer (`data-buy-item`) inside `You`. Use `ui.*` locale keys with English fallbacks (`ui.nav_cast`, `ui.cast_heading`, `ui.cast_budget`, `ui.give_gift`, `ui.possessions_heading`, `ui.shop_heading`, `ui.use_item`, `ui.buy_item`, `ui.cooldown_label`, `ui.empty_inventory`).
    *   `smoke-runner.ts`: Exercise `Cast`, `Possessions`, and `Shop` flows when present via `data-*` selectors.

#### 15. Studio UI Updates (Modify)

*   **Files**:
    *   `apps/studio/ui/src/routes/projects/[slug]/recipe/+page.svelte` — update `addItem()` to construct `{ id, label, kind: "keepsake" }` matching `SourceItemDefinitionSchema`, and coerce empty/`null` `stat.max` inputs to `undefined` (matching the existing `draft.qa.maxEndingShare` pattern).
    *   `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte` — bump stale-pack warning banner check from `manifest.schemaVersion < 3` to `< 4` and update banner copy from `"schema v3"` to `"schema v4"`.
    *   `apps/studio/ui/src/lib/components/CharacterRigPreview.svelte` — update synthetic `GameState` to `schemaVersion: 4`, map enabled `activeItems` toggle chips to `Record<string, number>` (each enabled key → `1`), and render `<input type="number" min={s.min}>` for unbounded stats (`s.max === undefined`) instead of `<input type="range">`.

#### 16. Sample Worlds & Authoring Skill Documentation (Modify)

*   **Files**:
    *   `worlds/island-7-days/world.json` and `worlds/island-7-days/dist/**` — bump `sourceSchemaVersion` to `2` and rebuild (remains the non-opt-in 2-tab baseline world).
    *   `worlds/lighthouse-test/world.json`, `worlds/lighthouse-test/locales/th/global.json`, `worlds/lighthouse-test/storylets/chunk_day1/s01_arrival.json`, and `worlds/lighthouse-test/dist/**` — bump `sourceSchemaVersion` to `2`, add an opt-in Cast (3 templates: `family`, `friend`, `pet`), Items (1 `consumable`, 1 `gift`, 1 Shop `keepsake`), and unbounded `money` stat example, and rebuild via `zerostory build`.
    *   `skills/zerostory/SKILL.md` and `.agents/skills/zerostory/SKILL.md` — document `sourceSchemaVersion: 2`, optional `stat.max`, `maxItemActionsPerPhase`, `items`, `cast`, `targetNpc`, `AtomicEffect`, and `{{npc.*}}` tokens (note: `packages/cli/scripts/stage-assets.ts` copies `skills/zerostory/SKILL.md` into `packages/cli/assets/skills/zerostory/SKILL.md` during `prepack`).

#### 17. Unit, Harness & Smoke Tests (Modify)

*   **Files**:
    *   `packages/schema/tests/schema.test.ts` — test `schemaVersion: 4`, optional `stat.max` vs. bounded `axes`, `ItemDefinitionSchema`, `CastConfigSchema` locale-length parity, `AtomicEffectSchema`, `ReplayTurnSchema` off-storylet steps, and `GameState.inventory` record.
    *   `packages/engine/tests/engine.test.ts` — update fixtures to `schemaVersion: 4` / `inventory: {}`; test unbounded stat clamping, `dispatchOffStoryletCommand` (per-phase social/item caps, per-NPC `actionCooldowns`, pre-commit `storylet.condition`/`targetNpc`/`hasEligibleAction` guard, `"$active"` binding, shop purchases, `ownedQty < maxStack`, consumable use, gifting, `onAcquire` `0 -> >=1` firing), living-only `maxCastSize`, domain-isolated Cast RNG, reload-stable `currentStoryletId`/`activeNpcId` + restore fallback, and safe-key save validation returning `"invalid"`.
    *   `packages/compiler/tests/source-loader.test.ts`, `packages/compiler/tests/exporter.test.ts`, `packages/compiler/tests/character-rig-bundler.test.ts` — update fixtures to `sourceSchemaVersion: 2` / `schemaVersion: 4` / `inventory: {}` and verify `items` and `cast` compilation (including secondary locale overlay merging).
    *   `packages/harness/tests/harness.test.ts` — test Shop producer registration, `validateEndingBounds` with unbounded stats, all 6 new error diagnostic codes (including gift `SHOP_NET_POSITIVE_LOOP`), `i18n-qa.ts` `cast.role.`/`cast.pool.`/`cast.trait.`/`item.*.desc` rules, Monte Carlo bot sampling reaching gated endings, and deterministic `replayChoiceTrace` / `replayRun` with chunk hydration over prefixed tokens.
    *   `apps/web/tests/smoke.test.ts` — verify 2-tab rendering by serving `worlds/island-7-days/dist`, and verify 3-tab rendering + Cast action + inline gifting + consumable use + shop purchase + unbounded stat rendering (both HUD and PNG result card) on `worlds/lighthouse-test/dist` (ensuring existing `initialRig` assertions remain intact).

### Verification Plan

*   **Lint & Formatting**: `bun run lint` (`bunx biome check .`) — zero errors.
*   **Type Checking**: `bun run typecheck` — zero errors across all 5 packages (`schema`, `engine`, `harness`, `compiler`, `cli`) and both apps (`apps/web`, `apps/studio`).
*   **Unit & Integration Tests**: `bun test` — all tests in `packages/schema`, `packages/engine`, `packages/compiler`, `packages/harness`, `packages/cli`, and `apps/web` pass.
*   **Web Shell, Package & Studio Build**: `bun run build:web && bun run build:packages && bun run build:studio` — exit code 0, `app.js` under `1 MB` gzipped.
*   **End-to-End World Validation, Simulation & Smoke**: `bun run zerostory validate worlds/lighthouse-test && bun run zerostory simulate worlds/lighthouse-test && bun run zerostory build worlds/lighthouse-test && bun run zerostory validate worlds/island-7-days && bun run zerostory simulate worlds/island-7-days && bun run zerostory build worlds/island-7-days && bun run smoke:web` — exit code 0 with zero validation errors and all smoke checks passing.

--------------------------------------------------------------------------------

*Drafted with EGM*
