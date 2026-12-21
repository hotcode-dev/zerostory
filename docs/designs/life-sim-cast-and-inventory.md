# Deterministic Life-Sim Layer: Procedural Cast, Active Relationships, and Unified Inventory

*   **Author:** ntsd
*   **Status:** Proposed
*   **Date:** 2026-12-22

--------------------------------------------------------------------------------

## Overview

ZeroStory is a deterministic interactive fiction engine and 9:16 mobile web runtime where worlds are authored as static JSON, validated statically and via Monte Carlo bot simulation, and played offline in the browser. Today, every run tracks only a single protagonist's stats, axes, flags, milestones, and an unrendered `inventory: string[]` list.

This design introduces an opt-in life-sim layer on **`schemaVersion: 4`** inspired by *1 in 8 Billion* and *หนึ่งชีวิต ณ กรุงศรี*. World creators can optionally declare:
1. **Procedural Multi-Character Cast & Active Relationships:** Family members, friends, partners, and pets rolled deterministically from locale-aligned pools, carrying compact per-character state (affinity, optional health, alive/departed/deceased status, traits, age stage), referenced dynamically inside storylets, and interactable through bounded relationship actions during active storylet turns.
2. **Unified Item, Inventory & Shop System:** A quantity-tracked inventory (`Record<string, number>`) backed by a world-defined catalog of **consumables** (usable on yourself), **gifts** (usable on NPCs), and **keepsakes/possessions** (durable items like a car, house, or heirloom amulet), acquirable through both storylet events and interactive purchases/actions, and visible in the mobile web shell.

Both features are opt-in per world. Simpler worlds that omit `cast` and `items` catalogs render no extra navigation tabs or empty panels. Because backward compatibility with earlier schema versions is not needed, this design also bumps the runtime and source schema cleanly to `schemaVersion: 4` and removes legacy `v1`/`v2` compatibility code.

## The Problem

ZeroStory worlds currently feel isolated and narrow compared to text life-sims like *1 in 8 Billion* and *หนึ่งชีวิต ณ กรุงศรี*:

1. **No living social cast:** Relationships with family, friends, romantic partners, or pets can only be simulated as global numeric stats or hardcoded prose. There is no structured concept of an individual NPC with a name, role, affinity, life status, or repeatable interactions across a playthrough.
2. **Inventory is invisible and flat:** The engine already stores `inventory: string[]` and supports `add_item`/`remove_item`/`has_item`, but `apps/web` never displays owned items, quantities cannot be tracked, and items cannot be consumed, gifted to characters, or bought through interactive actions (such as buying a car with a `money` stat).
3. **Deterministic guarantees break if side-actions are bolted on naively:** Adding on-demand Cast, Inventory, or Shop interactions outside the storylet loop introduces four concrete failure modes:
   * Advancing `tick` or `phase` from another tab can silently replace an unread storylet or trigger an ending mid-read, while uncapped free actions let players farm infinite stats on turn 1.
   * Rolling procedural NPCs from the main storylet RNG stream (`GameState.rngState`) perturbs storylet selection whenever a player interacts with the cast.
   * Storylets that target an NPC by role/tag (`{{npc.name}}`) can switch targets on reload if the bound NPC ID is not persisted in `GameState`.
   * Existing static validation and Monte Carlo bots only inspect storylet choices, so worlds that gate endings behind shop purchases or NPC affinity will report false `UNREACHABLE_ENDING` failures.
4. **Legacy schema baggage:** Carrying `schemaVersion` 1/2/3 compatibility paths and syncing `inventory: string[]` alongside a separate quantity map adds maintenance drag in a single-user repo where worlds can be regenerated cleanly.

## Goals

*   **Opt-in procedural cast across four categories (`family`, `friend`, `partner`, `pet`):** Roll NPCs deterministically from locale-aligned pools at run start or mid-run, with compact standardized state (`affinity`, optional `health`, `status`, `traits`, `ageStage`, `seed`) and support for joins, departures, and deaths.
*   **Bounded active relationship actions:** Allow players to interact directly with living NPCs (including giving gifts) during an active storylet turn, guarded by usage limits, per-phase budgets, and per-NPC cooldowns at `timeCost: 0`.
*   **Dynamic storylet NPC binding:** Let storylets target eligible NPCs by category, tag, status, or affinity, persist `activeNpcId` on `GameState` for reload stability, and interpolate `{{npc.*}}` tokens cleanly across locales.
*   **Visible, quantity-based inventory & interactive acquisition:** Replace `inventory: string[]` with `inventory: Record<string, number>`, support `consumable`, `gift`, and `keepsake` item types, allow acquisition via storylets (`add_item`) and interactive shop/market purchases, and surface Inventory and Shop in `apps/web` within a maximum 3-tab 9:16 layout.
*   **End-to-end determinism and QA coverage:** Route all storylet and non-storylet actions through one deterministic command reducer and prefixed `choiceTrace`, isolate NPC RNG from `GameState.rngState`, register shop/cast item flows in `static-validator`, and teach Monte Carlo bots to sample non-storylet actions.
*   **Clean `schemaVersion: 4` baseline:** Bump schema version to `4` and remove legacy `v1`/`v2` schema compatibility branches so the schema and engine stay compact.
*   **Runtime bundle discipline:** Keep `apps/web` `app.js` within its existing `20 KB` gzipped build budget (`MAX_SHELL_GZIP_BYTES = 20 * 1024`).

## Non-Goals

*   **Backward compatibility with `schemaVersion` 1, 2, or 3 packs or `localStorage` saves:** Existing worlds will be regenerated under `schemaVersion: 4`.
*   **2-player same-screen playable characters:** Co-op partners sharing a scene or alternating turns on one device are out of scope.
*   **Heavy RPG inventory mechanics:** No equipment slots, carry weight limits, crafting trees, or hidden per-action stat multiplier buffs.
*   **Arbitrary per-NPC custom stat schemas:** All NPCs use the standardized compact state model rather than per-world arbitrary NPC stat dictionaries.
*   **Unbounded NPC population:** Cast size per run stays bounded (e.g., 8–12 total active/historical records) to keep saves and mobile lists readable.

## Open Questions

*   None currently open. (Previous questions on `onPhaseAdvance` ordering and shop `PredicateSchema` visibility conditions are resolved in the Technical Plan below.)

## Critical User Journeys (CUJs)

### CUJ 1: Starting a Run with a Procedural Cast and Inspecting Relationships

*   **Given**: A `schemaVersion: 4` world declares a `cast` pool (with `family`, `friend`, `partner`, and `pet` templates) and locale-aligned name/trait pools in `en` and `th`.
*   **When**: A player starts a new run with seed `S`, opens the `Cast` tab during an active storylet turn, and switches locale from `en` to `th`.
*   **Then**: The engine deterministically rolls the initial cast from a domain-hashed seed without touching `GameState.rngState`. Every NPC displays their category icon (or NPC-scoped rig), localized role, localized name, traits, affinity, and status. Switching locale re-renders the exact same NPCs in Thai without changing identities or storylet state.

### CUJ 2: Taking a Bounded Relationship Action and Gifting an Item

*   **Given**: The player is on an active storylet turn, owns `2` units of a `gift` item (`mango_sticky_rice`), and has an eligible living `family` NPC (`mother`) with remaining per-phase social action budget.
*   **When**: The player opens the `Cast` tab, taps `Spend Time` on `mother`, and then opens the inline **Give Gift** drawer on `mother`'s card to gift `mango_sticky_rice`.
*   **Then**: Both actions execute at `timeCost: 0` without replacing the active storylet on the `Story` tab. `mother`'s affinity and the player's stats update deterministically, `inventory["mango_sticky_rice"]` decrements from `2` to `1`, per-phase action count and cooldowns increment (disabling further blocked actions until cooldown expires), and both commands are recorded in `choiceTrace`.

### CUJ 3: Buying a Keepsake via Interactive Shop and Unlocking Storylets

*   **Given**: A world defines a `keepsake` item (`sedan_car`) purchasable in the Shop for `money >= 500`, with an `onAcquire` effect (`+10` status) and a storylet gated on `has_item("sedan_car")`.
*   **When**: The player opens the `You` tab's Shop drawer during an active storylet turn, buys `sedan_car`, and continues playing storylets.
*   **Then**: `money` decreases by `500`, `inventory["sedan_car"]` becomes `1`, `onAcquire` effects apply visibly, the car appears under **Possessions** in the `You` tab, and the gated road-trip storylet becomes eligible in subsequent turns.

### CUJ 4: Dynamic NPC-Targeted Storylet and Reload Stability

*   **Given**: A storylet declares `targetNpc: { category: "pet", status: "alive" }` and uses `{{npc.name}}` in its body text and a `target: "$active"` affinity delta in its actions.
*   **When**: The engine selects the storylet, binds `activeNpcId`, and the player reloads the browser tab before choosing an action.
*   **Then**: On reload, the restored session renders the exact same storylet and the exact same bound pet's name, and choosing an action mutates that bound pet's state deterministically.

### CUJ 5: Authoring QA with Static Validator and Monte Carlo Bots

*   **Given**: A world author creates a world whose secret ending requires both `has_item("sedan_car")` (sold only in the Shop) and a `partner` NPC with `affinity >= 80` (reachable via Cast actions + gifting).
*   **When**: The author runs `zerostory validate` and `zerostory simulate`.
*   **Then**: `static-validator` recognizes the Shop as a producer of `sedan_car` (no false unproduced-item error), Monte Carlo bots sample available Shop, Item, and Cast actions alongside storylet choices, the secret ending is reached in simulation, and any recorded `ReplayTrace` replays deterministically to the identical final state.

## Technical Plan (Architecture)

### High-Level Architecture & Command Flow

All player interactions—both storylet choices and opt-in off-storylet actions—flow through a single deterministic command reducer so `GameState`, `TurnDelta`, `localStorage` persistence, `ReplayTrace`, and Monte Carlo bots share one execution path.

```text
                       apps/web (9:16 Shell: Story | Cast* | You)
                                         │
                                  PlayerCommand
           (storylet_choice | cast_action | use_item | gift_item | buy_item)
                                         ▼
                        GameSession.dispatch(command)
                                         │
                  ┌──────────────────────┴──────────────────────┐
                  ▼                                             ▼
    Off-storylet command (timeCost = 0)            Storylet choice (timeCost >= 0)
    • Requires active storylet (!isGameOver)       • Evaluates action effects (incl.
    • Checks budget, cooldown, cost, qty             npc_spawn / npc_delta / npc_status)
    • Mutates stats / inventory / cast             • Advances tick/phase
    • Keeps currentStorylet & activeNpcId          • Fires keepsake onPhaseAdvance hooks
    • Appends prefixed choiceTrace entry           • Evaluates endings -> next storylet
                  │                                • Persists currentStoryletId & activeNpcId
                  └──────────────────────┬──────────────────────┘
                                         ▼
                    SessionView (stats, cast, inventoryItems, shopItems)
```

### 1. Schema Cutover (`schemaVersion: 4`, `sourceSchemaVersion: 2`)

*   Bump `SCHEMA_VERSION` in `packages/schema/src/world.ts` from `3` to `4` and `SOURCE_SCHEMA_VERSION` in `packages/schema/src/source.ts` from `1` to `2`.
*   Remove legacy world schema `< 4` compatibility checks in `packages/engine/src/chunk-loader.ts`, `packages/engine/src/state-store.ts`, and `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte`.
*   Keep `assets/characters/pack.json` on its own independent asset-pack version (`1` / `2`) so existing v2 layered character rigs keep working.
*   Replace `GameState.inventory: string[]` with `inventory: Record<string, number>` (positive integer counts; keys with count `<= 0` are deleted).
*   Add optional state fields to `GameState` (`packages/schema/src/state.ts`):
    *   `currentStoryletId?: string` — persists the active storylet across reloads so `init(savedState)` never re-rolls a mid-turn storylet.
    *   `activeNpcId?: string` — persists the NPC bound to `currentStoryletId` for reload-stable `{{npc.*}}` prose and `$active` effects.
    *   `cast?: Record<string, NpcRecord>` — active and historical NPCs (capped at `maxCastSize`, default `12`).
    *   `castSpawnCount?: number` — monotonic counter for domain-hashed mid-run NPC spawn seeds.
    *   `phaseActionCounts?: { phase: number; socialUsed: number; byAction: Record<string, number> }` — resets automatically when `state.phase` increments.
    *   `runActionCounts?: Record<string, number>` — tracks per-run limits (e.g., `shopLimitPerRun` or once-per-run Cast actions).

### 2. Unified Item, Inventory & Shop Model (`packages/schema/src/item.ts`)

*   `ItemKind = "consumable" | "gift" | "keepsake"`.
*   `ItemDefinition` (compiled into `GlobalChunk.items?: ItemDefinition[]`):
    *   `id`, `labelKey`, `descriptionKey?`, `kind`, `iconTag?`, `stackable: boolean` (default `true` for consumables/gifts, `false` for keepsakes), `maxStack?: number`.
    *   `price?: { stat: string; amount: number }`, `shopCondition?: Predicate`, `shopLimitPerRun?: number` — makes an item purchasable in the Shop drawer when present. `shopCondition` reuses `PredicateSchema` so worlds can gate big purchases (e.g., car or house only after `phase >= 3` or a flag) or omit it for always-available items.
    *   `useEffects?: Effect[]` (for `consumable`), `giftAffinityDelta?: number`, `giftCategoryBonus?: Partial<Record<NpcCategory, number>>`, `giftEffects?: Effect[]` (for `gift`), `onAcquire?: Effect[]` (fires once when acquired via `add_item` or `buy_item`), `onPhaseAdvance?: Effect[]` (for `keepsake`, fires when `phase` increments).
*   **`onPhaseAdvance` ordering:** Fires inside `applyEffects` immediately after `phase` increments and **before** `evaluateEnding`, so phase-rollover upkeep or passive income is reflected in `TurnDelta` and can legitimately trigger wealth or bankruptcy endings.
*   **Predicate & Effect updates (`packages/schema/src/predicate.ts`):**
    *   `has_item`: `{ op: "has_item", item: string, minQty?: number }` (defaults to `1`).
    *   `add_item`: `{ op: "add_item", item: string, qty?: number }` (defaults to `1`; respects `stackable`/`maxStack` and fires `onAcquire`).
    *   `remove_item`: `{ op: "remove_item", item: string, qty?: number }` (defaults to `1`).

### 3. Procedural Cast & Active Relationship Model (`packages/schema/src/cast.ts`)

*   `NpcCategory = "family" | "friend" | "partner" | "pet"` and `NpcStatus = "alive" | "departed" | "deceased"`.
*   `NpcRecord` (compact, standardized state per NPC):
    ```text
    {
      id: string,                // deterministic ID, e.g. "npc_0", "npc_1"
      templateId: string,
      category: NpcCategory,
      roleKey: string,           // i18n key e.g. "cast.role.mother"
      namePoolId: string,
      nameIndex: number,         // index into locale-aligned name pool
      traitIndices: number[],    // indices into locale-aligned trait pool
      status: NpcStatus,
      affinity: number,          // clamped 0..100
      health?: number,           // optional, clamped 0..100
      ageStage: string,          // e.g. "young" | "adult" | "elder"
      seed: number,              // deterministic per-NPC seed for rig/fallback
      joinedPhase: number,
      lastInteractedPhase?: number
    }
    ```
*   `CastConfig` (compiled into `GlobalChunk.cast?`):
    *   `maxCastSize` (default `12`), `maxSocialActionsPerPhase` (default `2`).
    *   `namePools: Record<string, Record<LocaleTag, string[]>>` and `traitPool: Record<LocaleTag, string[]>`, validated with `checkEqualLocaleArrayLengths` (matching `IdentityPoolSchema`) so `switchLocale` keeps identities stable.
    *   `templates: NpcTemplate[]`: `{ id, category, roleKey, initialCount?, initialAffinity, initialHealth?, namePoolId, traitCount, ageStage?, rigProfile? }`.
    *   `actions: CastActionDefinition[]`: `{ id, labelKey, outcomeTextKey, categories: NpcCategory[], condition?: Predicate, cooldownPhases: number, maxUsesPerPhase?: number, maxUsesPerRun?: number, affinityDelta?: number, healthDelta?: number, effects: Effect[] }`.
*   **Domain-Isolated RNG (`packages/engine/src/cast-resolver.ts`):**
    *   Initial cast rolling derives a fresh `SeededRNG` from `(seed ^ 0x3c6ef372) >>> 0` (`CAST_INIT_XOR`).
    *   Mid-run spawns derive from `hash32(seed, "cast_spawn", castSpawnCount)`.
    *   `GameState.rngState` is never touched by Cast initialization, spawns, or Cast actions.
*   **New Predicates & Effects (`packages/schema/src/predicate.ts`):**
    *   `npc_exists`: `{ op: "npc_exists", category?, templateId?, status?: NpcStatus, minAffinity? }`.
    *   `npc_affinity`: `{ op: "npc_affinity", target: "$active" | string, cmp: CmpOp, value: number }`.
    *   `npc_spawn`: `{ op: "npc_spawn", templateId: string, initialAffinity?: number }`.
    *   `npc_delta`: `{ op: "npc_delta", target: "$active" | string, affinityDelta?: number, healthDelta?: number }`.
    *   `npc_status`: `{ op: "npc_status", target: "$active" | string, status: NpcStatus }`.

### 4. Storylet NPC Binding & Interpolation

*   `Storylet` gains optional `targetNpc?: { category?: NpcCategory; templateId?: string; status?: NpcStatus; minAffinity?: number; maxAffinity?: number; pick?: "random" | "highest_affinity" | "lowest_affinity" }`.
*   During `selectNextStorylet` (`packages/engine/src/matcher.ts`):
    *   Storylets with `targetNpc` are eligible only if at least one NPC in `state.cast` matches the filter.
    *   Once a storylet is picked, the engine resolves one concrete `npcId` according to `pick` (default `"random"`, using the storylet selection RNG) and stores both `currentStoryletId` and `activeNpcId` on `GameState`.
*   `interpolateText` (`packages/engine/src/interpolate.ts`) accepts an optional resolved `activeNpc` context and expands `{{npc.name}}`, `{{npc.role}}`, `{{npc.affinity}}`, and `{{npc.trait}}` from the active locale's pools.
*   The compiler emits a build error if any storylet references `{{npc.*}}` without declaring `targetNpc`.

### 5. Unified Command Reducer, Harness & 9:16 Web UI

*   **Engine (`packages/engine/src/command-reducer.ts`, `session.ts`):**
    *   `dispatchCommand(state, command, globalChunk, context)` executes all five `PlayerCommand` variants deterministically and returns `{ nextState, outcomeTextKey?, turnDelta, traceToken }`.
    *   `GameSession.dispatch(command)` enforces that off-storylet commands only run when `!isGameOver && currentStorylet !== null`, persists `nextState`, and emits `SessionView` with `cast?: NpcView[]`, `inventoryItems: InventoryItemView[]`, `shopItems: ShopItemView[]`, and `remainingSocialActions: number`.
    *   `GameSession.choose(input)` delegates to `dispatch({ kind: "storylet_choice", actionId })`.
*   **Static Validator (`packages/harness/src/static-validator.ts`):**
    *   Registers shop items (`price` defined) as item producers in `ProducerConsumerMap`, `consumable`/`gift` definitions as consumers, and validates all `templateId`, `namePoolId`, `targetNpc`, and `cast.actions` references.
*   **Monte Carlo Simulator (`packages/harness/src/monte-carlo.ts`):**
    *   Before selecting a storylet action on each turn, bots enumerate valid off-storylet commands (`buy_item`, `use_item`, `gift_item`, `cast_action`) and sample them according to strategy (including random sampling for `random` and novelty/stat-seeking sampling for `explorer`/`greedy`) within the phase budget, recording prefixed tokens into `ReplayTrace.choiceTrace`.
    *   `replayChoiceTrace` dispatches both storylet tokens (`storyletId:actionId`) and prefixed off-storylet tokens through `dispatchCommand`.
*   **Web Shell (`apps/web/src/`):**
    *   Bottom nav stays at **2 tabs** (`Story` | `You`) for worlds without `cast`, and expands to **3 tabs** (`Story` | `Cast` | `You`) when `world.cast` is defined.
    *   **`Cast` tab:** Renders NPC cards grouped or badged by category (`family`, `friend`, `partner`, `pet`), affinity/health bars, status badge, remaining social actions pill, inline Cast action buttons (disabled with cooldown/limit label when unavailable), and an inline **Give Gift** drawer filtered to owned `kind: "gift"` items.
    *   **`You` tab:** Adds an opt-in **Possessions** section (grouped by consumables with inline **Use** buttons, gifts, and keepsakes) and an opt-in **Shop** drawer/modal when `shopItems.length > 0`.
    *   **NPC Visuals:** Default to compact inline SVG category badges (zero extra network requests, works for humans and pets); when a human NPC template sets `rigProfile` and a v2 character pack is present, resolve layers via a new `resolveNpcCharacterRig(npc, pack)` using `npc.seed`, `npc.ageStage`, and `npc.affinity` instead of player `GameState`.

## Non-Functional Requirements

*   **Web Shell Bundle Size:** `apps/web` compiled `app.js` must remain under `20 KB` gzipped (`MAX_SHELL_GZIP_BYTES = 20 * 1024` in `apps/web/build.ts`). Cast/Inventory/Shop rendering reuses existing DOM helper primitives and compact inline SVG badges with zero new runtime dependencies.
*   **Determinism & Save Footprint:** All randomness is seeded (isolated streams for persona, cast init/spawns, and storylet draws). Bounding `state.cast` to `<= 12` records and storing compact integer pool indices (`nameIndex`, `traitIndices`) keeps serialized `localStorage` saves small (~2–4 KB).
*   **Rollout & Cleanup:** Because this is a clean `schemaVersion: 4` cutover, existing worlds in `worlds/` will be updated and rebuilt via `zerostory build` as part of implementation verification.

## Alternatives Considered

### Alternative A: Backward-Compatible `schemaVersion: 3` with Additive Fields

*   **Pros:** Existing compiled packs and `localStorage` saves keep loading without rebuilding worlds. Keeps `GameState.inventory: string[]` untouched and adds a parallel `inventoryCounts?: Record<string, number>`.
*   **Cons:** Forces dual-write synchronization between `inventory` and `inventoryCounts` across `state-store.ts`, `session.ts`, and `monte-carlo.ts`, and preserves dead `schemaVersion` 1/2/3 compatibility checks in `chunk-loader.ts` and Studio UI.
*   **Reason for Rejection:** Rejected by author: this is a single-user repo where existing worlds can be regenerated cleanly, so bumping directly to `schemaVersion: 4`, removing legacy v1/v2 checks, and replacing `inventory` with `Record<string, number>` eliminates permanent sync debt.

### Alternative B: 2-Player Same-Screen Playable Characters (Co-Op Partners)

*   **Pros:** Lets two friends take turns or vote on decisions on the same device while sharing scenes.
*   **Cons:** On a 9:16 mobile screen, two people sharing a scene can already talk and tap together unless each player owns separate stats, turn ownership, and character-specific storylet actions. Supporting dual protagonists doubles world authoring effort and complicates ending resolution, save state, and Monte Carlo simulation for secondary payoff.
*   **Reason for Rejection:** Rejected by author: out of scope for this milestone; deepening the single-player cast and item loop delivers more gameplay variety without multiplying authoring complexity.

### Alternative C: Storylet-Only Passive Cast Sheet

*   **Pros:** Zero changes to the turn loop, replay format, or Monte Carlo bot selection; authors retain complete pacing control.
*   **Cons:** Players cannot choose to visit a parent, feed a pet, or give a gift on their own initiative. Without direct actions, characters feel like named numeric stat bars rather than an interactive social life.
*   **Reason for Rejection:** Rejected by author: direct, bounded relationship actions are central to the *1 in 8 Billion* and *หนึ่งชีวิต ณ กรุงศรี* life-sim feel.

### Alternative D: Hand-Authored-Only Cast (No Procedural Pools)

*   **Pros:** Fixed character IDs make storylet predicates and dialogue authoring simpler and allow deeply bespoke individual arcs.
*   **Cons:** Every run features the exact same family, friends, and pets, reducing "new life" replayability.
*   **Reason for Rejection:** Rejected by author: procedural generation from locale-aligned pools gives each playthrough distinct names and traits while keeping deterministic, seed-reproducible runs.

### Alternative E: Heavy RPG Inventory (Equipment Slots, Weight Limits, Crafting, Passive Multipliers)

*   **Pros:** Familiar to traditional RPG players and allows fine-grained character builds.
*   **Cons:** Adds spreadsheet micromanagement to a fast mobile life-sim, injects hidden stat multipliers that obscure `TurnDelta`, and breaks static bound analysis in `packages/harness`.
*   **Reason for Rejection:** Rejected due to 9:16 mobile UX bloat, opaque state math, and static validation complexity; replaced by three clear item kinds (`consumable`, `gift`, `keepsake`) with explicit `onAcquire` and `onPhaseAdvance` effects.

### Alternative F: Arbitrary Per-NPC Custom Stat Schemas

*   **Pros:** Lets each world define unique NPC attributes (e.g., loyalty, fear, hunger, fame) per character template.
*   **Cons:** Expands `PredicateSchema` and `EffectSchema` grammar, increases validation failure rates for AI-authored worlds, and complicates mobile card layout.
*   **Reason for Rejection:** Rejected during Goldfish review: standardizing on compact per-NPC state (`affinity`, optional `health`, `status`, `traits`, `ageStage`) covers `family`, `friend`, `partner`, and `pet` needs while keeping schema and UI predictable.

### Future Improvements

*   **Result Card Highlights:** Surface top bond (highest-affinity surviving NPC) and prized keepsake on the 1080×1920 shareable result card (`apps/web/src/card-renderer.ts`) after core Cast and Inventory mechanics ship.
*   **Co-Op / Secondary Playable Character:** If a future milestone revisits 2-player pass-and-play, the `state.cast` record can serve as the backing model for a second controlled character without rewriting the core world schema.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

All changes below are listed in one unified sequence ordered by package dependency (`@zerostory/schema` → `@zerostory/engine` → `@zerostory/compiler` → `@zerostory/harness` → `apps/web` → `apps/studio` → skills, worlds, and tests).

### Target Files to Create/Modify

#### 1. `packages/schema/src/item.ts` (Create)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Define `ItemKindSchema` (`"consumable" | "gift" | "keepsake"`), `ItemPriceSchema` (`{ stat: EntityId, amount: positive int }`), `ItemDefinitionSchema` (runtime compiled item with `labelKey`, `descriptionKey?`, `kind`, `iconTag?`, `stackable`, `maxStack?`, `price?`, `shopCondition?`, `shopLimitPerRun?`, `useEffects?`, `giftAffinityDelta?`, `giftCategoryBonus?`, `giftEffects?`, `onAcquire?`, `onPhaseAdvance?`), and `SourceItemDefinitionSchema` (authoring form with inline localized `label` and `description?`). Rationale: gives items structured behavior across consumables, gifts, keepsakes, and shop purchases without adding RPG slot/weight bloat.

#### 2. `packages/schema/src/cast.ts` (Create)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Define `NpcCategorySchema` (`"family" | "friend" | "partner" | "pet"`), `NpcStatusSchema` (`"alive" | "departed" | "deceased"`), `NpcRecordSchema` (runtime persisted record with `id`, `templateId`, `category`, `roleKey`, `namePoolId`, `nameIndex`, `traitIndices`, `status`, `affinity`, `health?`, `ageStage`, `seed`, `joinedPhase`, `lastInteractedPhase?`), `NpcTemplateSchema`, `CastActionDefinitionSchema` (and authoring `SourceCastActionSchema`), `StoryletTargetNpcSchema` (`category?`, `templateId?`, `status?`, `minAffinity?`, `maxAffinity?`, `pick?`), `CastConfigSchema` (and `SourceCastConfigSchema` with `checkEqualLocaleArrayLengths` enforcement on `namePools` and `traitPool`), and `PlayerCommandSchema` (`storylet_choice | cast_action | use_item | gift_item | buy_item`). Rationale: enforces compact standardized NPC state and locale-aligned procedural pools at schema parse time.

#### 3. `packages/schema/src/predicate.ts` (Modify)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Extend `HasItemPredicateSchema` with optional `minQty` (int >= 1, default 1). Add `NpcExistsPredicateSchema` (`op: "npc_exists"`) and `NpcAffinityPredicateSchema` (`op: "npc_affinity"`, `target: "$active" | string`) to `LeafPredicateSchema` and `PredicateSchema`. Extend `add_item` and `remove_item` in `EffectSchema` with optional `qty` (int >= 1, default 1), and add `npc_spawn`, `npc_delta`, and `npc_status` effect variants. Rationale: lets storylets, shop conditions, and endings query and mutate item quantities and procedural NPCs deterministically.

#### 4. `packages/schema/src/state.ts` (Modify)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Change `GameStateSchema.schemaVersion` to `z.literal(4)` and `inventory` from `z.array(z.string().min(1))` to `z.record(z.string().min(1), z.number().int().positive())`. Add optional `currentStoryletId`, `activeNpcId`, `cast` (`Record<string, NpcRecord>`), `castSpawnCount`, `phaseActionCounts`, and `runActionCounts`. Rationale: clean `schemaVersion: 4` cutover with native quantity tracking, reload-stable storylet/NPC binding, and per-phase/per-run budget tracking.

#### 5. `packages/schema/src/world.ts` (Modify)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Bump `SCHEMA_VERSION` to `4` and update `GlobalChunkSchema` and `WorldManifestSchema` `schemaVersion` literals to `z.literal(4)`. Add optional `targetNpc: StoryletTargetNpcSchema` to `StoryletSchema`, and optional `items: z.array(ItemDefinitionSchema)` and `cast: CastConfigSchema` to `GlobalChunkSchema`. Rationale: carries compiled item catalogs and cast definitions in `global.json` while keeping both opt-in per world.

#### 6. `packages/schema/src/source.ts` and `packages/schema/src/index.ts` (Modify)

*   **Type / Scope**: Schema module (`@zerostory/schema`)
*   **Proposed Changes**: Bump `SOURCE_SCHEMA_VERSION` to `2` in `source.ts`. Upgrade `WorldSourceConfigSchema.items` to `z.array(SourceItemDefinitionSchema).optional()`, add optional `cast: SourceCastConfigSchema` to `WorldSourceConfigSchema`, and add optional `targetNpc: StoryletTargetNpcSchema` to `StoryletSourceSchema`. Re-export all new item, cast, and command schemas/types from `packages/schema/src/index.ts`. Rationale: exposes the new authoring surface cleanly in `world.json` and chunk JSON files.

#### 7. `packages/engine/src/cast-resolver.ts` (Create)

*   **Type / Scope**: Runtime engine module (`@zerostory/engine`)
*   **Proposed Changes**: Implement domain-isolated RNG helpers (`deriveCastInitSeed(seed)` and `deriveCastSpawnSeed(seed, spawnIndex)`), `rollInitialCast(seed, castConfig)` (respecting `maxCastSize`), `spawnNpcFromTemplate(state, castConfig, templateId, initialAffinity?)`, `findMatchingNpcs(state, filter)`, `resolveNpcView(npc, castConfig, locale, translate)`, and `resolveNpcCharacterRig(npc, characterPack)` (using `npc.seed`, `npc.ageStage`, and `npc.affinity` so player `GameState` never leaks onto NPC portraits). Rationale: isolates cast randomness from `GameState.rngState` and centralizes NPC view/rig resolution.

#### 8. `packages/engine/src/command-reducer.ts` (Create)

*   **Type / Scope**: Runtime engine module (`@zerostory/engine`)
*   **Proposed Changes**: Implement the Unified Command Reducer `dispatchCommand(state, command, globalChunk, options)` handling all five `PlayerCommand` variants (`storylet_choice`, `cast_action`, `use_item`, `gift_item`, `buy_item`). Enforce that off-storylet commands only run when `currentStoryletId` is active and `!isGameOver`, cost `0` ticks, validate per-phase social budgets, per-action/per-run limits, per-NPC cooldowns, stat affordability, and item quantities, apply effects, and emit canonical prefixed `choiceTrace` tokens (`cast:<npcId>:<actionId>`, `item:use:<itemId>`, `item:gift:<npcId>:<itemId>`, `shop:buy:<itemId>`, or `<storyletId>:<actionId>`). Rationale: guarantees identical deterministic state transitions across browser UI, replay, and Monte Carlo bots.

#### 9. `packages/engine/src/predicate-eval.ts` (Modify)

*   **Type / Scope**: Runtime engine module (`@zerostory/engine`)
*   **Proposed Changes**: Update `has_item` to check `(state.inventory[pred.item] ?? 0) >= (pred.minQty ?? 1)`. Add evaluation for `npc_exists` and `npc_affinity` (resolving `"$active"` via `state.activeNpcId` or explicit NPC/template IDs). Rationale: lets predicates gate storylets, actions, shop listings, and endings on item quantities and NPC relationships.

#### 10. `packages/engine/src/state-store.ts` (Modify)

*   **Type / Scope**: Runtime engine module (`@zerostory/engine`)
*   **Proposed Changes**: Update `createInitialState` to initialize `inventory: {}` and call `rollInitialCast` when `globalChunk.cast` is defined. Update `applyEffects` to mutate `inventory` quantities (respecting `stackable`/`maxStack` and firing `onAcquire` once per newly acquired item), execute `npc_spawn`/`npc_delta`/`npc_status`, reset `phaseActionCounts` on `phase` rollover, and run keepsake `onPhaseAdvance` effects immediately after `phase` increments (before ending evaluation). Update `isValidGameState` and `deserializeState` to enforce `schemaVersion === 4` and validate `inventory` as a positive-integer record, removing legacy `< 4` checks. Update `TurnDelta` to include `inventoryDeltas` and `castDeltas`. Rationale: keeps all state transitions and save validation aligned with `schemaVersion: 4`.

#### 11. `packages/engine/src/matcher.ts` and `packages/engine/src/interpolate.ts` (Modify)

*   **Type / Scope**: Runtime engine module (`@zerostory/engine`)
*   **Proposed Changes**: In `matcher.ts`, update `selectNextStorylet` to filter out storylets whose `targetNpc` has no matching NPC in `state.cast`, and return `{ storylet, activeNpcId }` by deterministically picking one matching NPC (`random` / `highest_affinity` / `lowest_affinity`). In `interpolate.ts`, extend `interpolateText` to accept optional `activeNpc` context and expand `{{npc.name}}`, `{{npc.role}}`, `{{npc.affinity}}`, and `{{npc.trait}}`. Rationale: ensures dynamic NPC storylets bind deterministically and render cleanly across locales.

#### 12. `packages/engine/src/chunk-loader.ts`, `packages/engine/src/session.ts`, and `packages/engine/src/index.ts` (Modify)

*   **Type / Scope**: Runtime engine module (`@zerostory/engine`)
*   **Proposed Changes**: Update `chunk-loader.ts` to assert `schemaVersion === 4` for `WorldManifest` and `GlobalChunk`. Update `session.ts` to restore `currentStoryletId` and `activeNpcId` on `init(savedState)` without re-rolling mid-turn, expose `GameSession.dispatch(command: PlayerCommand)` (with `choose` delegating to `dispatch`), and extend `SessionView` with `inventoryItems: InventoryItemView[]`, `shopItems: ShopItemView[]`, `cast?: NpcView[]`, and `remainingSocialActions: number` (replacing `inventory: string[]`). Export `cast-resolver.ts` and `command-reducer.ts` APIs from `packages/engine/src/index.ts`. Rationale: connects the unified reducer to `apps/web` and guarantees reload stability.

#### 13. `packages/compiler/src/source-loader.ts`, `packages/compiler/src/i18n-diff.ts`, and `packages/compiler/src/scaffold.ts` (Modify)

*   **Type / Scope**: Compiler package (`@zerostory/compiler`)
*   **Proposed Changes**: Update `source-loader.ts` to emit `schemaVersion: 4`, compile `world.json` `items` and `cast` blocks into `GlobalChunk` + localized `locales/<lang>/global.json` entries (item labels/descriptions, cast role/action labels and outcome texts), and pass through `storylet.targetNpc`. Update `i18n-diff.ts` to extract and track new item and cast i18n keys. Update `scaffold.ts` so newly scaffolded worlds emit `sourceSchemaVersion: 2`. Rationale: keeps world compilation, translation diffing, and scaffolding aligned with `schemaVersion: 4`.

#### 14. `packages/harness/src/static-validator.ts` (Modify)

*   **Type / Scope**: QA harness (`@zerostory/harness`)
*   **Proposed Changes**: Register shop-purchasable items (`price` defined) as item producers in `ProducerConsumerMap` and `consumable`/`gift` definitions as item consumers. Validate that every `npc_spawn`, `targetNpc.templateId`, `namePoolId`, and `cast.actions` effect references declared entities, that `{{npc.*}}` tokens only appear on storylets declaring `targetNpc`, and that locale pool lengths match across all declared locales. Rationale: prevents false `UNREACHABLE_ENDING` / unproduced-item warnings and catches broken NPC references at compile/validate time.

#### 15. `packages/harness/src/monte-carlo.ts` and `packages/harness/src/transcript.ts` (Modify)

*   **Type / Scope**: QA harness (`@zerostory/harness`)
*   **Proposed Changes**: Update `scoreExplorerNovelty` for `inventory: Record<string, number>`. Before picking a storylet action on each turn, enumerate eligible off-storylet commands (`buy_item`, `use_item`, `gift_item`, `cast_action`) and let bots sample them within the phase budget (`random` samples uniformly; `explorer` prioritizes unvisited Cast actions and unowned keepsakes; `greedy` prioritizes positive consumables and affinity gains), recording prefixed tokens into `ReplayTrace.choiceTrace`. Update `replayChoiceTrace` to route prefixed tokens through `dispatchCommand`. Update `transcript.ts` to format item quantities (`item x2`) and cast summary state. Rationale: guarantees Monte Carlo coverage and deterministic replay across the entire life-sim loop.

#### 16. `apps/web/src/main.ts`, `apps/web/src/styles.css`, and `apps/web/src/smoke-runner.ts` (Modify)

*   **Type / Scope**: 9:16 mobile web runtime (`apps/web`)
*   **Proposed Changes**: Update `bottom-nav` in `main.ts` to stay at 2 tabs (`Story` | `You`) when `view.cast` is absent and add a 3rd opt-in `Cast` tab when present. Render NPC cards in `Cast` with inline SVG category badges (or `resolveNpcCharacterRig` layers when configured), affinity/health bars, status pills, remaining social action counter, bounded Cast action buttons (showing disabled/cooldown state), and an inline **Give Gift** drawer filtered to owned `kind: "gift"` items. Render opt-in **Possessions** (with inline **Use** buttons for consumables and quantity badges) and an opt-in **Shop** drawer inside `You`. Add concise responsive styles in `styles.css` while keeping compiled `app.js` under `20 KB` gzipped. Update `smoke-runner.ts` to exercise `Cast`, `Inventory`, and `Shop` flows when present. Rationale: surfaces relationships, inventory, and shop cleanly on 9:16 mobile without regressing non-opt-in worlds or the bundle budget.

#### 17. `apps/studio/ui/src/routes/projects/[slug]/preview/+page.svelte` and `apps/studio/ui/src/lib/components/CharacterRigPreview.svelte` (Modify)

*   **Type / Scope**: Studio UI (`apps/studio`)
*   **Proposed Changes**: Remove the legacy `manifest.schemaVersion < 3` upgrade banner check in `preview/+page.svelte` (replace with `schemaVersion !== 4` mismatch check) and update the synthetic preview `GameState` fixture in `CharacterRigPreview.svelte` to `schemaVersion: 4` and `inventory: {}`. Rationale: keeps Studio preview and rig editor compatible with `schemaVersion: 4`.

#### 18. `worlds/island-7-days/world.json`, `worlds/lighthouse-test/world.json`, and `packages/cli/assets/skills/zerostory/SKILL.md` (Modify)

*   **Type / Scope**: Sample worlds & agent authoring skill
*   **Proposed Changes**: Bump `sourceSchemaVersion` to `2` in existing worlds in `worlds/` and rebuild them via `bun run zerostory build` (and optionally add a compact Cast + Items example to `lighthouse-test` or a dedicated verification fixture). Update `packages/cli/assets/skills/zerostory/SKILL.md` (and `.agents/skills/zerostory/SKILL.md` if mirrored) to document `sourceSchemaVersion: 2`, `items` (`consumable` / `gift` / `keepsake` / `price`), `cast` pools/actions, `targetNpc`, and `{{npc.*}}` tokens. Rationale: keeps sample worlds runnable and ensures AI authors generate valid `schemaVersion: 4` worlds.

#### 19. Unit, Harness & Smoke Tests (Modify / Create)

*   **Files**:
    *   `packages/schema/tests/schema.test.ts` (Modify) — validate `schemaVersion: 4`, `ItemDefinitionSchema`, `CastConfigSchema` locale-length parity, `GameState.inventory` record, and new predicates/effects.
    *   `packages/engine/tests/engine.test.ts` (Modify) — update fixtures to `schemaVersion: 4` / `inventory: {}`; add tests for `dispatchCommand` (off-storylet gating, per-phase caps, cooldowns, shop purchases, consumable use, gifting), keepsake `onPhaseAdvance` ordering before ending checks, domain-isolated Cast RNG (verifying storylet draws do not shift when Cast actions run), reload-stable `currentStoryletId`/`activeNpcId`, and `resolveNpcCharacterRig` isolation.
    *   `packages/compiler/tests/source-loader.test.ts`, `packages/compiler/tests/exporter.test.ts`, `packages/compiler/tests/character-rig-bundler.test.ts` (Modify) — update fixtures to `sourceSchemaVersion: 2` / `schemaVersion: 4` / `inventory: {}` and verify compilation of `items` and `cast` blocks.
    *   `packages/harness/tests/harness.test.ts` (Modify) — test Shop producer registration, `{{npc.*}}` missing-`targetNpc` error detection, Monte Carlo bot sampling of Cast/Shop/Item actions reaching gated endings, and deterministic `replayChoiceTrace` over prefixed commands.
    *   `apps/web/tests/smoke.test.ts` (Modify) — verify 2-tab rendering for worlds without `cast`, 3-tab rendering + inline gifting + consumable use + shop purchase for worlds with `cast` and `items`, and `app.js` gzip size `< 20 KB`.

### Verification Plan

*   **Lint & Formatting**: `bun run lint` (`bunx biome check .`) — zero errors.
*   **Type Checking**: `bun run typecheck` — clean across all 6 packages and both apps (`apps/web`, `apps/studio`).
*   **Unit & Integration Tests**: `bun test` — all existing and new tests in `packages/schema`, `packages/engine`, `packages/compiler`, `packages/harness`, and `apps/web` pass.
*   **Web Shell Build & Bundle Budget**: `bun run build:web` — confirms `apps/web` `app.js` stays under `MAX_SHELL_GZIP_BYTES = 20 * 1024`.
*   **Package & Studio Build**: `bun run build:packages && bun run build:studio`.
*   **End-to-End World Validation & Simulation**: `bun run zerostory validate worlds/lighthouse-test && bun run zerostory simulate worlds/lighthouse-test && bun run zerostory build worlds/lighthouse-test` (and same for `worlds/island-7-days`), plus `bun run smoke:web`.

--------------------------------------------------------------------------------

*Drafted with EGM*
