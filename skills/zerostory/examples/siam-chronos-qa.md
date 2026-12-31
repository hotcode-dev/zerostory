# Worked Grill-Me Q&A Example: `siam-chronos` (*ข้ามเวลา ป่วนสยาม*)

Use this worked example to calibrate tone, question granularity, frontier ordering, and the final **World Plan** approval gate during **Phase 1: Grill-Me / Plan Mode**.

Notice how each round asks **only** the unsettled frontier whose prerequisites are already answered, recommends a concrete default worded so `"yes"` accepts it, and waits for the human before unlocking the next round.

---

## Starting User Prompt

> "I want to make a Thai satirical time-travel life-sim game with ZeroStory spanning multiple eras of Thailand."

*(The agent does **not** run `zerostory init` or write `world.json` yet. It enters Round 1.)*

---

## Round 1 — Frontier: Premise, Eras, Languages, Pacing & Delivery

❓ **Q1** - **Eras & Chunk Layout**: Which historical/future eras should anchor the game, and should chunks load by era (`chunkStrategy: "by_region"`)?
- Option A: Three Chao Phraya River eras — **1688 Ayutthaya** (Late King Narai / Phetracha revolution), **2026 Bangkok** (origin + altered return hub), and **2199 Flooded Neo Bangkok** (vertical cyber-canal city) — split into `00_origin`, `01_past_ayutthaya`, `02_present_bangkok`, `03_future_neobangkok`, plus `storylets/global/`.
- Option B: Two eras (e.g., 1688 ↔ 2026) with `by_phase` linear progression.
- Option C: A different era set you have in mind.

➡️ **Option A** — 3 eras (`1688`, `2026`, `2199`) using `chunkStrategy: "by_region"` with explicit era `loadTrigger`s and a `global` hub for time-jumps and cross-era paradoxes.

---

❓ **Q2** - **Default Locale, Translations & Identity Pool**: Should prose be authored Thai-first with an English overlay?
- Option A: `defaultLocale: "th"`, `locales: ["th", "en"]`, `qa.i18nProfile: "mobile-compact"`, Thai-only persona `identity` (`countries: ["TH"]`, `enableProseTokens: true`), and a Thai `latinAllowlist` for domain terms (`BTS`, `MRT`, `VOC`, `PromptPay`, etc.).
- Option B: English-default (`en`) with Thai overlay.
- Option C: Single-language Thai only (`locales: ["th"]`).

➡️ **Option A** — Thai inline prose in `world.json` and `storylets/` with an English overlay in `locales/en/`, `mobile-compact` QA, and a Thai persona pool.

---

❓ **Q3** - **Pacing & Aging Lifecycle**: Should the game run as a Focus Auto-Tick life-sim with aging, or pure turn-by-turn QBN?
- Option A: Optional `focusLoop` life-sim (standing Focus actions auto-ticking and pausing when decision storylets interrupt), `ticksPerPhase: 4`, `maxPhase: 15`, plus Traveler `age` (`startAgeRange: [22, 26]`, `yearsPerTick: 1`) with health-modulated natural mortality starting in late life.
- Option B: Classic turn-by-turn QBN (every turn is an illustrated storylet, no `focusLoop` or `age`).

➡️ **Option A** — `focusLoop` auto-tick life-sim (`ticksPerPhase: 4`, `maxPhase: 15`) with Traveler `age` and health-modulated natural old-age mortality.

---

❓ **Q4** - **Delivery Target (World Pack vs Independent Web App)**: How do you plan to ship the playable UI?
- Option A: Compile a headless World Pack (`dist/`) consumed by an independent web app (e.g. Svelte/Vite) that owns 3-era visual themes, Thai/EN UI chrome, Birth Reveal screen, ending stamps, `1080×1920` Result Card, and OG/PWA assets; use `zerostory preview` only during authoring.
- Option B: Headless `dist/` only for now, previewed via `zerostory preview` and `zerostory studio`.

➡️ **Option A** — Keep `world.json` strictly game-data headless (`dist/`) and build custom era themes, UI chrome, and share cards in a separate `web/` app consuming `@zerostory/engine`.

---

### Human Reply to Round 1

> "Yes to Q1–Q4. For 2026 Bangkok, let the player pick one of 4 modern careers early (Dev, Bureaucrat, Rider, Creator) and lean hard into Thai satirical tropes — หวยงวด 1/16, กระเช้าดอกไม้ขอขมา, พี่หน่วง หากระแส, ถนนพระรามสอง, ตุ๊กตุ๊กบินได้, and สายมู/แก้บน."

*(Round 1 answers unlock Round 2: Stats, Axes, Focus Modes, Cast & Items.)*

---

## Round 2 — Frontier: Stats, Axes, Focus Modes, Cast & Items

❓ **Q5** - **Core Stats & Era-Adaptive Labels**: Should we use 7 stats combining bounded bars, unbounded era-relabeled currency, an era badge, and a hidden birth-day trait?
- `health` (`0..100`, `bar`)
- `wealth` (`min: 0`, unbounded `value`, `initialRange: [150, 310]`, `labelRules[]` switching by `era`: *พดด้วง* in 1688 → *บาท* in 2026 → *บิตคอยน์* in 2199)
- `influence` (`0..100`, `bar`, `initialRange: [8, 18]`)
- `knowledge` (`0..100`, `bar`, `initialRange: [10, 20]`)
- `chrono_charge` (`0..100`, `bar`, powers time jumps)
- `era` (`1..3`, `badge`, `labelRules[]`: *อยุธยา 1688* / *กรุงเทพฯ 2026* / *นีโอบางกอก 2199*)
- `birth_day` (`1..7`, `hidden`, `initialRange: [1, 7]`, drives auspicious Thai birth-day flavor/stamps)

➡️ **Yes** — Use these 7 stats with era-adaptive `labelRules[]` on `wealth` and `era`, plus `description` strings for HUD tooltips.

---

❓ **Q6** - **Bipolar Alignment Axes**: Should player personality and endings track 4 bipolar axes (`-20..20`, starting at `0`)?
1. `reform_patronage` — ปฏิรูป vs เส้นสาย (transparency vs patronage/bribes)
2. `science_mutelu` — วิทย์ vs สายมู (fact-checking/science vs superstition/viral faith)
3. `altruism_self` — ส่วนรวม vs เอาตัวรอด (public good vs self-interest)
4. `bold_cautious` — กล้าเสี่ยง vs รอบคอบ (reckless viral hustle vs playing safe)

➡️ **Yes** — Use all 4 axes (`-20..20`) to gate archetypes, endings, and satirical callbacks.

---

❓ **Q7** - **Focus Mode Roster**: Since we have 3 eras and 4 modern careers, how should `focusLoop.modes[]` be structured?
- **Unconditional default:** `focus_calibrate` (tune the time machine) + universal `focus_rest` and `focus_study_chronicle`.
- **Era-gated (2 per era):** 1688 (*ค้าพดด้วงท่าน้ำ*, *สืบข่าวในวังลพบุรี*), 2026 (*วิ่งงานพร้อมเพย์*, *ไลฟ์สืบข่าวปั่นกระแส*), 2199 (*งมอะไหล่ใต้ตอม่อพระรามสอง*, *เจาะเครือข่ายสิทธิ์ระบบ*).
- **Career-gated (4 flags from 2026 job pick):** Dev (*ปั่นโค้ดแก้บั๊กข้ามยุค*), Bureaucrat (*เดินเรื่องเซ็น 7 โต๊ะ*), Rider (*วิ่งรอบลัดซอยทำเงิน*), Creator (*ไลฟ์สดปั่นกระแสสืบข่าว*).
- **Interrupt pacing:** `defaultInterruptChance: 0.88`, `minTicksBetweenInterrupts: 1`, `maxTicksWithoutInterrupt: 2`.

➡️ **Yes** — 3 universal + 6 era-gated + 4 career-gated Focus modes with crisp 1–2 tick interrupt pacing.

---

❓ **Q8** - **Era-Gated Cast & Items**: Should NPCs and usable items be scoped per era via `availableCondition` and `useCondition`?
- **Cast (`cast.templates[]`):** Era-specific NPCs such as *อาลักษณ์กรุงศรี* & *โหรหลวงขี้ระแวง* (1688), *โปรดิวเซอร์หากระแส* & *เจ๊แม่ค้าหวยแผงทอง* (2026), *คนขับตุ๊กตุ๊กบิน* & *ช่างอู่คลอง* (2199), plus a cross-era *แมวส้มข้างคลอง* (Orange Cat).
- **Items (`items[]`):** Satirical consumables and cross-era collectibles — *กระเช้าดอกไม้ขอขมา* (apology basket), *ไข่ต้มแก้บน* (vow eggs), *สติกเกอร์ผ่านด่าน*, *โพยหวยจากอนาคต 2199*, *ของโบราณหายากกรุงศรี*, plus investments/vehicles that boost matching storylets via `itemStoryletBoost`.

➡️ **Yes** — Era-gated Cast and Items, with consumables guarded by `useCondition` and cross-era collectibles feeding butterfly callbacks.

---

### Human Reply to Round 2

> "Yes to Q5–Q8. Also add static `qa.coherenceRules` so 1688, 2026, and 2199 scene/BGM tags can never accidentally get used in the wrong era chunk."

*(Round 2 answers unlock Round 3: Endings, Compendium, Media, Character Rig & Audio.)*

---

## Round 3 — Frontier: Endings, Compendium, Media & Audio

❓ **Q9** - **Endings, Secrets & Butterfly Flags**: What replayability and QA balance targets should we set?
- **Endings:** Mix of deaths (`end_exhausted_collapse`, `end_natural_old_age`, `end_paradox_shatter`), era/ideology wins (`end_siam_reformed`, `end_jaosua_dynasty`, `end_ayutthaya_chronicle`, `end_neo_bangkok_skyline`, satirical wins), fallback `end_bangkok_loop`, and `secret: true` endings (e.g. `end_tri_era_master`, `end_secret_orange_cat_realm`) masked as `???` in the Compendium with localized `.hint` clues.
- **Compendium:** Era-tagged `milestones[]` (so the 3-slot Result Card balances across eras) + collectible `archetypes[]` (*ฉายา*) with both public `.hint`s and `secret: true` entries.
- **Cross-era butterfly flags:** Unpaid *แก้บน* vows (`flag_vow_owed`), memorized lottery numbers, buried 1688 palm-leaf prophecy, and Rama II survival haunting later eras.
- **Simulation gates:** `winRateBand: [0.15, 0.70]`, `maxEndingShare: 0.65`.

➡️ **Yes** — Include public + `secret: true` endings/archetypes/milestones, cross-era butterfly flags, and `winRateBand: [0.15, 0.70]`, `maxEndingShare: 0.65`.

---

❓ **Q10** - **Scene Art & Character Rig**: Which visual pipeline should we target?
- **Scenes (`assets/scenes/`):** `1:1` illustrated art (`pixelated: false`), prefixed `bg_1688_*`, `bg_2026_*`, `bg_2199_*`, enforced by `qa.coherenceRules[]`.
- **Character (`assets/characters/pack.json`):** `schemaVersion: 2` layered rig driven by `character.rules[]` reacting to `era` (traditional Thai / modern Bangkok / cyber neo-gear), `mood` (health/chrono stress), and `ageStages` (youth / midlife / elder).

➡️ **Yes** — `1:1` illustrated scenes with strict era prefix `coherenceRules` and a `schemaVersion: 2` reactive layered character rig.

---

❓ **Q11** - **Audio Strategy**: How should we handle BGM and SFX during authoring vs release?
- Option A: Define looping era BGM (`bgm_1688_ayutthaya`, `bgm_2026_bangkok`, `bgm_2199_neobangkok`, `bgm_chronos_rift`) and 5 one-shot SFX (`sfx_choice`, `sfx_time_jump`, `sfx_paradox_warn`, `sfx_victory`, `sfx_collapse`) using deterministic `zerostory generate sfx` synth tracks first, then optionally upgrade via `zerostory generate sfx --provider elevenlabs` + `data/audio-prompts.json`.
- Option B: Silent world (omit `audioTag` / `sfxTag`).

➡️ **Option A** — Start with deterministic synth tracks via `zerostory generate sfx` so validation/preview work offline immediately, leaving an easy upgrade path to ElevenLabs.

---

### Human Reply to Round 3

> "Yes to all. Show me the final plan."

*(The frontier is now empty. Present the compiled World Plan and wait for explicit approval.)*

---

## Compiled World Plan (Approval Gate)

| Area | Settled Design |
| :--- | :--- |
| **World** | `slug: "siam-chronos"`, title *ข้ามเวลา ป่วนสยาม* (`Siam Chronos`), `defaultLocale: "th"`, `locales: ["th", "en"]`, `i18nProfile: "mobile-compact"`, `identity.countries: ["TH"]`, `enableProseTokens: true` |
| **Chunks & Clock** | `chunkStrategy: "by_region"` (`00_origin`, `01_past_ayutthaya`, `02_present_bangkok`, `03_future_neobangkok`, `global`); `ticksPerPhase: 4`, `maxPhase: 15`; `age` `[22, 26]` + health-modulated mortality → `end_natural_old_age` |
| **Stats & Axes** | 7 stats (`health`, unbounded era-relabeled `wealth`, `influence`, `knowledge`, `chrono_charge`, `era` badge, hidden `birth_day`); 4 bipolar axes (`reform_patronage`, `science_mutelu`, `altruism_self`, `bold_cautious`) |
| **Focus, Cast & Items** | 13 Focus modes (3 universal incl. `focus_calibrate` + 6 era-gated + 4 career-gated); era-gated `cast.templates[]` & `items[]` with `availableCondition` / `useCondition` + `itemStoryletBoost` |
| **Compendium & QA** | Multi-category + `secret: true` endings (`fallbackEndingId: "end_bangkok_loop"`), era-tagged milestones, archetypes with `.hint`, cross-era butterfly flags; `winRateBand: [0.15, 0.70]`, `maxEndingShare: 0.65`, strict `qa.coherenceRules[]` per era, Thai `latinAllowlist` |
| **Media & Delivery** | `1:1` illustrated scenes (`bg_1688_*`, `bg_2026_*`, `bg_2199_*`), `schemaVersion: 2` layered character rig, synth → optional ElevenLabs audio; headless `dist/` + independent `web/` app |

**Authoring Slices (after approval):**
1. **Slice 1 (Skeleton & Vertical Slice):** `zerostory init`, author `world.json` (stats, axes, age, focusLoop, cast, items, endings, `coherenceRules`), placeholder `1:1` scenes & synth audio, and a playable vertical slice across all 4 chunks + `global`; pass `zerostory validate --strict` and `zerostory simulate --runs 250`.
2. **Slice 2 (Full Catalog & Butterfly Arcs):** Expand storylets per era, wire cross-era butterfly flags and secret endings/archetypes, tune balance with `zerostory simulate --runs 5000 --report`.
3. **Slice 3 (English Parity):** Author `locales/en/*.json`, verify zero missing/stale keys via `zerostory i18n diff`, lock baseline via `--update-lock --locale en`.
4. **Slice 4 (Production Media & Build):** Replace placeholders with final `1:1` art, `schemaVersion: 2` rig, and optional ElevenLabs audio; run `zerostory validate --strict && zerostory build`.

> **Approve this World Plan and I will run `zerostory init` and start Slice 1.**
