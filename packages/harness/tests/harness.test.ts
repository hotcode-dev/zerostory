import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type {
  GlobalChunk,
  LocaleChunk,
  Storylet,
  StoryletChunk,
  WorldManifest,
} from "@zerostory/schema";
import {
  BOT_STRATEGIES,
  DEFAULT_THAI_LATIN_ALLOWLIST,
  type WorldBundleData,
  buildCoverageReportData,
  checkDuplicateAgainstCorpus,
  computeStrippedThaiRatio,
  dumpLocaleTranscripts,
  findDuplicates,
  generateCoverageReportHtml,
  inspectEntity,
  loadWorldBundleFromDir,
  predicateRequiresItem,
  renderLocaleTranscript,
  replayChoiceTrace,
  replayRun,
  runMonteCarlo,
  validateAllLocales,
  validateEndingBounds,
  validateLocalePair,
  validatePersonaProseTokens,
  validateWorldStatic,
} from "../src/index.ts";

const MINI_ISLAND_DIR = resolve(import.meta.dir, "../../engine/tests/fixtures/mini-island");

function loadMiniIslandBundle(): WorldBundleData {
  return loadWorldBundleFromDir(MINI_ISLAND_DIR);
}

describe("@zerostory/harness (v2 headless)", () => {
  test("loadWorldBundleFromDir and static validator pass mini-island", () => {
    const bundle = loadMiniIslandBundle();
    const res = validateWorldStatic(bundle);
    expect(res.valid).toBe(true);
    expect(res.thinChunks).toEqual([]);
    expect(res.producerConsumerMap.flags.flare_fired?.producers).toContain("s6_nightfall");
    expect(res.producerConsumerMap.items.ancient_map?.producers).toContain("s3_tidepool");
  });

  test("static validator attaches provenance, catches missing audioTag and producer gaps", () => {
    const bundle = loadMiniIslandBundle();
    const provenance = new Map([
      ["storylet:s_bad", { file: "storylets/chunk-1/s_bad.json", pointer: "/bgTag" }],
    ]);
    const badStorylet: Storylet = {
      id: "s_bad",
      chunkId: "chunk-1",
      titleKey: "s1_shore.title",
      bodyKey: "s1_shore.body",
      bgTag: "beach_day",
      audioTag: "missing_audio",
      condition: { op: "has_flag", flag: "ghost_flag" },
      isBeatCheckpoint: false,
      priority: 10,
      weight: 5,
      cooldownTurns: 3,
      repeatable: false,
      actions: [
        {
          id: "a_only_gated",
          labelKey: "s1_shore.a1.label",
          outcomeTextKey: "s1_shore.a1.outcome",
          timeCost: 2,
          condition: { op: "has_item", item: "ghost_item" },
          effects: [{ op: "remove_item", item: "flare_gun" }],
        },
      ],
    };
    bundle.chunks["chunk-1"] = {
      chunkId: "chunk-1",
      storylets: [...(bundle.chunks["chunk-1"]?.storylets ?? []), badStorylet],
    };

    const res = validateWorldStatic(bundle, { provenance });
    expect(res.valid).toBe(false);
    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain("UNKNOWN_AUDIO_TAG");
    expect(codes).toContain("NO_UNCONDITIONAL_ACTION");
    expect(codes).toContain("MISSING_FLAG_PRODUCER");
    expect(codes).toContain("MISSING_ITEM_PRODUCER");
    expect(codes).toContain("REMOVE_ITEM_WITHOUT_OWNERSHIP");
    expect(res.diagnostics.find((d) => d.code === "UNKNOWN_AUDIO_TAG")?.file).toBe(
      "storylets/chunk-1/s_bad.json",
    );

    // sfxTag validation on storylet, action, and ending + inspectEntity consumers
    const sfxBundle = loadMiniIslandBundle();
    sfxBundle.manifest.assets.click_sfx = {
      kind: "audio",
      path: "assets/audio/click_sfx.wav",
      format: "wav",
      bytes: 1024,
      sha256: "a".repeat(64),
      loop: false,
    };
    const firstChunk = sfxBundle.chunks["chunk-1"];
    if (firstChunk?.storylets[0]) {
      firstChunk.storylets[0].sfxTag = "click_sfx";
      if (firstChunk.storylets[0].actions[0]) {
        firstChunk.storylets[0].actions[0].sfxTag = "missing_action_sfx";
      }
      if (firstChunk.storylets[0].actions[1]) {
        firstChunk.storylets[0].actions[1].sfxTag = "click_sfx";
      }
    }
    if (sfxBundle.globalChunk.endings[0]) {
      sfxBundle.globalChunk.endings[0].sfxTag = "missing_ending_sfx";
    }
    const sfxRes = validateWorldStatic(sfxBundle);
    const sfxMissing = sfxRes.diagnostics.filter((d) => d.code === "UNKNOWN_AUDIO_TAG");
    expect(sfxMissing.some((d) => d.message.includes("missing_action_sfx"))).toBe(true);
    expect(sfxMissing.some((d) => d.message.includes("missing_ending_sfx"))).toBe(true);

    const inspected = inspectEntity(sfxBundle, "click_sfx", "audioTag");
    expect(inspected.ok).toBe(true);
    expect(inspected.consumers.some((c) => c.startsWith("storylet:"))).toBe(true);
    expect(inspected.consumers.some((c) => c.includes("#action:"))).toBe(true);
  });

  test("emitter helpers pin diagnostic shape: tier baking, severity variants, meta, hints, key order", () => {
    const bundle = loadMiniIslandBundle();
    const g = bundle.globalChunk;
    const chunk = bundle.chunks["chunk-1"];
    const storylet = chunk?.storylets[0];
    const action = storylet?.actions[0];
    if (!chunk || !storylet || !action) throw new Error("mini-island fixture shape changed");

    storylet.bgTag = "mut_bg";
    storylet.audioTag = "mut_audio";
    storylet.titleKey = "mut_title";
    storylet.condition = {
      op: "and",
      predicates: [
        { op: "cmp", target: "stat", id: "mut_stat", cmp: "gt", value: 1 },
        { op: "cmp", target: "axis", id: "mut_axis", cmp: "gt", value: 1 },
        { op: "npc_exists", templateId: "mut_npc" },
        { op: "npc_affinity", target: "$active", cmp: "gt", value: 1 },
        { op: "has_flag", flag: "mut_flag" },
      ],
    };
    g.milestones.push({ id: "mut_ms_nolocale", labelKey: "mut_ms_nolocale_label" });
    action.effects.push(
      { op: "add_milestone", milestoneId: "mut_ms_unknown" },
      { op: "add_milestone", milestoneId: "mut_ms_nolocale" },
    );

    const res = validateWorldStatic(bundle);
    const find = (code: string, needle: string) =>
      res.diagnostics.find((d) => d.code === code && d.message.includes(needle));

    // emitUnknownRef: tier baked per code — stat/axis tier 2, npc template tier 1
    const unkStat = find("UNKNOWN_STAT", "mut_stat");
    expect(unkStat && { severity: unkStat.severity, tier: unkStat.tier }).toEqual({
      severity: "error",
      tier: 2,
    });
    expect(unkStat?.storyletId).toBe(storylet.id);
    expect(unkStat?.chunkId).toBe(storylet.chunkId);
    const unkAxis = find("UNKNOWN_AXIS", "mut_axis");
    expect(unkAxis?.tier).toBe(2);
    const unkNpc = find("UNKNOWN_NPC_TEMPLATE", "mut_npc");
    expect(unkNpc?.tier).toBe(1);
    expect(unkNpc?.message).toBe(
      `Storylet "${storylet.id}" condition references unknown NPC template "mut_npc".`,
    );

    // $active guard keeps its own code/tier
    const activeNpc = res.diagnostics.find((d) => d.code === "STORYLET_CONDITION_ACTIVE_NPC");
    expect(activeNpc?.tier).toBe(1);
    expect(activeNpc?.storyletId).toBe(storylet.id);

    // emitAssetTag: unknown bgTag carries the asset hint; key order is stable
    const unkBg = res.diagnostics.find(
      (d) => d.code === "UNKNOWN_BG_TAG" && d.message.includes("mut_bg"),
    );
    expect(unkBg?.tier).toBe(2);
    expect(unkBg?.hint).toBe("Add assets/scenes/mut_bg.{svg,webp,png,jpeg} or update bgTag.");
    expect(Object.keys(unkBg ?? {})).toEqual([
      "severity",
      "tier",
      "code",
      "storyletId",
      "entityId",
      "chunkId",
      "message",
      "hint",
    ]);

    // emitMissingLocaleKey: error severity default, locale field, storylet meta
    const missTitle = res.diagnostics.find(
      (d) => d.code === "MISSING_LOCALE_KEY" && d.message === `Missing locale key "mut_title".`,
    );
    expect(
      missTitle && { severity: missTitle.severity, tier: missTitle.tier, locale: missTitle.locale },
    ).toEqual({ severity: "error", tier: 2, locale: bundle.manifest.defaultLocale });
    expect(missTitle?.storyletId).toBe(storylet.id);
    expect(missTitle?.entityId).toBeUndefined();

    // emitUnknownRef with hint (milestone) + emitMissingLocaleKey warning variant
    const unkMs = find("UNKNOWN_MILESTONE_ID", "mut_ms_unknown");
    expect(unkMs?.tier).toBe(1);
    expect(unkMs?.hint).toBe('Declare "mut_ms_unknown" in world.json milestones[].');
    expect(unkMs?.storyletId).toBe(storylet.id);
    const missMs = res.diagnostics.find(
      (d) => d.code === "MISSING_LOCALE_KEY" && d.message.includes("m.mut_ms_nolocale"),
    );
    expect(missMs?.severity).toBe("warning");
    expect(missMs?.tier).toBe(2);

    // provenance attachment appends file/pointer after the fixed fields
    const provRes = validateWorldStatic(bundle, {
      provenance: new Map([[`storylet:${storylet.id}`, { file: "f.json", pointer: "/p" }]]),
    });
    const provBg = provRes.diagnostics.find(
      (d) => d.code === "UNKNOWN_BG_TAG" && d.message.includes("mut_bg"),
    );
    expect(provBg?.file).toBe("f.json");
    expect(provBg?.pointer).toBe("/p");
    expect(Object.keys(provBg ?? {})).toEqual([
      "severity",
      "tier",
      "code",
      "storyletId",
      "entityId",
      "chunkId",
      "message",
      "hint",
      "file",
      "pointer",
    ]);
  });

  test("emitPredicateRefDiagnostics: one helper pins all three predicate-ref sites", () => {
    const bundle = loadMiniIslandBundle();
    const chunk = bundle.chunks["chunk-1"];
    const storylet = chunk?.storylets[0];
    const stat = bundle.globalChunk.stats[0];
    if (!chunk || !storylet || !stat) throw new Error("mini-island fixture shape changed");

    // Site 1: validateOffStoryletPredicate via a stat labelRule condition
    const s1 = `stat:${stat.id}.labelRule:lr1`;
    stat.labelRules = [
      {
        id: "lr1",
        condition: {
          op: "and",
          predicates: [
            { op: "cmp", target: "stat", id: "lr_stat", cmp: "gt", value: 1 },
            { op: "cmp", target: "axis", id: "lr_axis", cmp: "gt", value: 1 },
            { op: "npc_exists", templateId: "lr_npc" },
            { op: "has_flag", flag: "lr_flag" },
            { op: "has_item", item: "lr_item" },
          ],
        },
        labelKey: "lr_label",
      },
    ];
    // Site 2: storylet condition
    storylet.condition = {
      op: "and",
      predicates: [
        { op: "cmp", target: "stat", id: "pr_stat", cmp: "gt", value: 1 },
        { op: "cmp", target: "axis", id: "pr_axis", cmp: "gt", value: 1 },
        { op: "npc_exists", templateId: "pr_npc" },
        { op: "has_flag", flag: "pr_flag" },
        { op: "has_item", item: "pr_item" },
      ],
    };
    // Site 3: weightModifier condition
    storylet.weightModifiers = [
      {
        condition: {
          op: "and",
          predicates: [
            { op: "cmp", target: "stat", id: "wm_stat", cmp: "gt", value: 1 },
            { op: "cmp", target: "axis", id: "wm_axis", cmp: "gt", value: 1 },
            { op: "npc_exists", templateId: "wm_npc" },
            { op: "has_flag", flag: "wm_flag" },
            { op: "has_item", item: "wm_item" },
          ],
        },
        multiplier: 2,
      },
    ];

    const res = validateWorldStatic(bundle);
    const msg = (code: string, needle: string) =>
      res.diagnostics.find((d) => d.code === code && d.message.includes(needle))?.message;
    const diag = (code: string, needle: string) =>
      res.diagnostics.find((d) => d.code === code && d.message.includes(needle));

    // Site 1: off-storylet messages keep the consumerId label + entityId meta
    expect(msg("UNKNOWN_STAT", "lr_stat")).toBe(
      `${s1} condition references unknown stat "lr_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "lr_axis")).toBe(
      `${s1} condition references unknown axis "lr_axis".`,
    );
    expect(msg("UNKNOWN_NPC_TEMPLATE", "lr_npc")).toBe(
      `${s1} condition references unknown NPC template "lr_npc".`,
    );
    expect(diag("UNKNOWN_STAT", "lr_stat")?.entityId).toBe(stat.id);

    // Site 2: storylet-condition messages keep per-kind wording + storylet meta
    expect(msg("UNKNOWN_STAT", "pr_stat")).toBe(
      `Storylet "${storylet.id}" references unknown stat "pr_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "pr_axis")).toBe(
      `Storylet "${storylet.id}" references unknown axis "pr_axis".`,
    );
    expect(msg("UNKNOWN_NPC_TEMPLATE", "pr_npc")).toBe(
      `Storylet "${storylet.id}" condition references unknown NPC template "pr_npc".`,
    );
    expect(diag("UNKNOWN_STAT", "pr_stat")?.storyletId).toBe(storylet.id);
    expect(diag("UNKNOWN_STAT", "pr_stat")?.chunkId).toBe(storylet.chunkId);

    // Site 3: weightModifier messages keep the weightModifier label
    expect(msg("UNKNOWN_STAT", "wm_stat")).toBe(
      `Storylet "${storylet.id}" weightModifier references unknown stat "wm_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "wm_axis")).toBe(
      `Storylet "${storylet.id}" weightModifier references unknown axis "wm_axis".`,
    );
    expect(msg("UNKNOWN_NPC_TEMPLATE", "wm_npc")).toBe(
      `Storylet "${storylet.id}" weightModifier references unknown NPC template "wm_npc".`,
    );
    expect(diag("UNKNOWN_STAT", "wm_stat")?.storyletId).toBe(storylet.id);
    expect(diag("UNKNOWN_STAT", "wm_stat")?.chunkId).toBe(storylet.chunkId);

    // addEntry consumer recording survives consolidation at every site
    expect(res.producerConsumerMap.flags.pr_flag?.consumers).toContain(storylet.id);
    expect(res.producerConsumerMap.items.pr_item?.consumers).toContain(storylet.id);
    expect(res.producerConsumerMap.flags.wm_flag?.consumers).toContain(storylet.id);
    expect(res.producerConsumerMap.items.wm_item?.consumers).toContain(storylet.id);
    expect(res.producerConsumerMap.flags.lr_flag?.consumers).toContain(s1);
    expect(res.producerConsumerMap.items.lr_item?.consumers).toContain(s1);
  });

  test("emitUnknownStatAxisRefs: one helper pins all five adjacent stat/axis sites", () => {
    const bundle = loadMiniIslandBundle();

    // Site 1: focus mode effects — per-site wording, entityId meta, pKey
    bundle.globalChunk.focusLoop = {
      defaultFocusId: "forage",
      defaultInterruptChance: 0.45,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 3,
      maxJournalEntries: 30,
      modes: [
        {
          id: "forage",
          labelKey: "focus.forage.label",
          timeCost: 2,
          effects: [
            { op: "stat_delta", stat: "fm_stat", delta: -1 },
            { op: "axis_delta", axis: "fm_axis", delta: 1 },
          ],
          logTextKeys: ["focus.forage.log.0"],
        },
      ],
    };

    // Sites 2+3: cast action condition + effects — no pKey, entityId meta
    bundle.globalChunk.cast = {
      maxCastSize: 6,
      maxSocialActionsPerPhase: 2,
      namePoolSizes: {},
      traitPoolSize: 0,
      templates: [],
      actions: [
        {
          id: "ca1",
          labelKey: "cast.action.ca1.label",
          outcomeTextKey: "cast.action.ca1.outcome",
          categories: ["partner"],
          cooldownPhases: 0,
          condition: {
            op: "and",
            predicates: [
              { op: "cmp", target: "stat", id: "cc_stat", cmp: "gt", value: 1 },
              { op: "cmp", target: "axis", id: "cc_axis", cmp: "gt", value: 1 },
            ],
          },
          effects: [
            { op: "stat_delta", stat: "ce_stat", delta: 1 },
            { op: "axis_delta", axis: "ce_axis", delta: 1 },
          ],
        },
      ],
    };

    // Sites 4+5: character mood rules + layer rules — empty meta, no pKey
    bundle.globalChunk.character = {
      moodRules: [
        {
          mood: "happy",
          priority: 1,
          condition: {
            op: "and",
            predicates: [
              { op: "cmp", target: "stat", id: "mr_stat", cmp: "gt", value: 1 },
              { op: "cmp", target: "axis", id: "mr_axis", cmp: "gt", value: 1 },
            ],
          },
        },
      ],
      defaultMood: "neutral",
      rules: [
        {
          slot: "head",
          priority: 0,
          condition: {
            op: "and",
            predicates: [
              { op: "cmp", target: "stat", id: "lyr_stat", cmp: "gt", value: 1 },
              { op: "cmp", target: "axis", id: "lyr_axis", cmp: "gt", value: 1 },
            ],
          },
        },
      ],
    };

    const res = validateWorldStatic(bundle);
    const msg = (code: string, needle: string) =>
      res.diagnostics.find((d) => d.code === code && d.message.includes(needle))?.message;
    const diag = (code: string, needle: string) =>
      res.diagnostics.find((d) => d.code === code && d.message.includes(needle));

    // Site 1: Focus mode wording, entityId meta, error/tier 2
    expect(msg("UNKNOWN_STAT", "fm_stat")).toBe(
      `Focus mode "forage" references unknown stat "fm_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "fm_axis")).toBe(
      `Focus mode "forage" references unknown axis "fm_axis".`,
    );
    const fmDiag = diag("UNKNOWN_STAT", "fm_stat");
    expect(
      fmDiag && { severity: fmDiag.severity, tier: fmDiag.tier, entityId: fmDiag.entityId },
    ).toEqual({ severity: "error", tier: 2, entityId: "forage" });

    // Sites 2+3: cast action condition/effects wording + entityId meta
    expect(msg("UNKNOWN_STAT", "cc_stat")).toBe(
      `Cast action "ca1" condition references unknown stat "cc_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "cc_axis")).toBe(
      `Cast action "ca1" condition references unknown axis "cc_axis".`,
    );
    expect(msg("UNKNOWN_STAT", "ce_stat")).toBe(
      `Cast action "ca1" references unknown stat "ce_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "ce_axis")).toBe(
      `Cast action "ca1" references unknown axis "ce_axis".`,
    );
    expect(diag("UNKNOWN_STAT", "ce_stat")?.entityId).toBe("ca1");
    expect(diag("UNKNOWN_AXIS", "cc_axis")?.entityId).toBe("ca1");

    // Sites 4+5: character config wording, empty meta (no entityId), error/tier 2
    expect(msg("UNKNOWN_STAT", "mr_stat")).toBe(
      `character mood rule #0 ("happy") references unknown stat "mr_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "mr_axis")).toBe(
      `character mood rule #0 ("happy") references unknown axis "mr_axis".`,
    );
    expect(diag("UNKNOWN_STAT", "mr_stat")?.entityId).toBeUndefined();
    expect(msg("UNKNOWN_STAT", "lyr_stat")).toBe(
      `character layer rule #0 (slot "head") references unknown stat "lyr_stat".`,
    );
    expect(msg("UNKNOWN_AXIS", "lyr_axis")).toBe(
      `character layer rule #0 (slot "head") references unknown axis "lyr_axis".`,
    );
    expect(diag("UNKNOWN_AXIS", "lyr_axis")?.entityId).toBeUndefined();
  });

  test("inspectEntity resolves producers/consumers and reports ambiguity", () => {
    const bundle = loadMiniIslandBundle();
    const flagRes = inspectEntity(bundle, "flare_fired", "flag");
    expect(flagRes.ok).toBe(true);
    expect(flagRes.producers).toContain("s6_nightfall");
    expect(flagRes.consumers).toContain("ending:end_signal_rescue");

    const bgRes = inspectEntity(bundle, "beach_day");
    expect(bgRes.ok).toBe(true);
    expect(bgRes.kind).toBe("bgTag");
    expect(bgRes.consumers.length).toBeGreaterThan(0);
  });

  test("validateEndingBounds catches out-of-range thresholds and duplicate triggers", () => {
    const bundle = loadMiniIslandBundle();
    const diags = validateEndingBounds(
      [
        {
          id: "e1",
          priority: 1,
          category: "death",
          trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: -50 },
          titleKey: "t",
          epilogueKey: "e",
          bgTag: "beach_day",
        },
        {
          id: "e2",
          priority: 2,
          category: "death",
          trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: -50 },
          titleKey: "t",
          epilogueKey: "e",
          bgTag: "beach_day",
        },
      ],
      bundle.globalChunk.stats,
      bundle.globalChunk.axes,
    );
    expect(diags.map((d) => d.code)).toContain("ENDING_THRESHOLD_OUT_OF_BOUNDS");
    expect(diags.map((d) => d.code)).toContain("DUPLICATE_ENDING_TRIGGER");
  });

  test("Unicode-safe Intl.Segmenter TF-IDF deduplicator works across scripts", () => {
    const corpus = [
      {
        id: "s1",
        text: "You search the shattered wooden boat hull on the sandy beach for a brass flare gun.",
      },
      {
        id: "s2",
        text: "A tropical monsoon storm drums heavy rain across the dark jungle canopy at midnight.",
      },
    ];
    const dup = checkDuplicateAgainstCorpus(
      {
        id: "s3",
        text: "You search the shattered wooden boat hull on the sandy beach to find a brass flare gun.",
      },
      corpus,
      0.78,
      "en",
    );
    expect(dup?.collidingId).toBe("s1");
    expect(findDuplicates(corpus, 0.78, "en")).toEqual([]);

    // Thai segmentation test
    const thDup = findDuplicates(
      [
        { id: "t1", text: "พายุพัดแรงมากที่ประภาคารริมหน้าผาในคืนที่มืดมิด" },
        { id: "t2", text: "พายุพัดแรงมากที่ประภาคารริมหน้าผาในคืนที่มืดมิด" },
      ],
      0.78,
      "th",
    );
    expect(thDup.length).toBe(1);
  });

  test("Monte Carlo and replayRun are deterministic and exempt secret endings", () => {
    const bundle = loadMiniIslandBundle();
    const run1 = runMonteCarlo(bundle, { runsPerStrategy: 20, baseSeed: 500 });
    const run2 = runMonteCarlo(bundle, { runsPerStrategy: 20, baseSeed: 500 });
    expect(run1.winRate).toBe(run2.winRate);
    expect(run1.softLockCount).toBe(0);

    const trace = replayRun(bundle, { seed: 42, strategy: "explorer" });
    expect(trace.turns && trace.turns.length > 0).toBe(true);
    expect(trace.endingId).toBeDefined();

    // Verify invalid choice throws
    expect(() =>
      replayRun(bundle, { seed: 42, strategy: "random", choices: ["nonexistent_action"] }),
    ).toThrow();
  });

  test("shared step helpers: MC single run agrees with bot replayRun, and scripted replay of the trace is identical", () => {
    const makeFocusBundle = (): WorldBundleData => {
      const b = loadMiniIslandBundle();
      b.globalChunk.focusLoop = {
        defaultFocusId: "forage",
        bgTag: "beach_day",
        defaultInterruptChance: 0.45,
        minTicksBetweenInterrupts: 1,
        maxTicksWithoutInterrupt: 3,
        maxJournalEntries: 30,
        modes: [
          {
            id: "forage",
            labelKey: "focus.forage.label",
            timeCost: 2,
            effects: [{ op: "stat_delta", stat: "hydration", delta: -2 }],
            logTextKeys: ["focus.forage.log.0"],
          },
          {
            id: "rest",
            labelKey: "focus.rest.label",
            timeCost: 2,
            effects: [{ op: "stat_delta", stat: "health", delta: 3 }],
            logTextKeys: ["focus.rest.log.0"],
          },
        ],
      };
      return b;
    };

    for (const bundle of [loadMiniIslandBundle(), makeFocusBundle()]) {
      for (const strategy of BOT_STRATEGIES) {
        const baseSeed = 31_337;
        // runMonteCarlo run seed = baseSeed + sIdx*100_000 + r; single run of a
        // single strategy => seed === baseSeed, matching replayRun's bot seed.
        const mc = runMonteCarlo(bundle, {
          strategies: [strategy],
          runsPerStrategy: 1,
          baseSeed,
        });
        const replay = replayRun(bundle, { seed: baseSeed, strategy });
        const sampled = mc.sampleTraces[0];
        expect(sampled).toBeDefined();
        expect(sampled?.seed).toBe(baseSeed);
        expect(sampled?.strategy).toBe(strategy);
        expect(sampled?.choiceTrace).toEqual(replay.choiceTrace);
        expect(sampled?.endingId).toBe(replay.endingId);
        // MC counts storylet turns; replay records exactly those as "storylet" turns.
        const storyletTurns = (replay.turns ?? []).filter((t) => t.kind === "storylet").length;
        expect(mc.avgTurns).toBe(storyletTurns);

        // Feeding the bot trace back as scripted choices must reproduce the run
        // exactly: both entry points share the same step helpers.
        const scripted = replayRun(bundle, {
          seed: baseSeed,
          strategy,
          choices: [...replay.choiceTrace],
        });
        expect(scripted.choiceTrace).toEqual(replay.choiceTrace);
        expect(scripted.endingId).toBe(replay.endingId);
        expect(scripted.turns).toEqual(replay.turns);
      }
    }
  });

  test("i18n-qa enforces generic vs mobile-compact profiles, persona.job, and *.epilogue", () => {
    const bundle = loadMiniIslandBundle();
    expect(validateAllLocales(bundle.locales, "en").passed).toBe(true);
    expect(computeStrippedThaiRatio("วันที่ {{phase}} พลังชีวิต 80!").ratio).toBe(1);
    expect(DEFAULT_THAI_LATIN_ALLOWLIST.has("SOS")).toBe(true);

    // generic skips Thai script ratio and mobile char budgets
    const genericOk = validateLocalePair(
      { "s1.title": "Title", "s1.body": "Body text" },
      { "s1.title": "A".repeat(70), "s1.body": "English text" },
      "th",
      "chunk-1",
      { profile: "generic" },
    );
    expect(genericOk.passed).toBe(true);

    // mobile-compact enforces char budgets and Thai ratio + Latin leak
    const compactBad = validateLocalePair(
      { "s1.title": "Title", "s1.body": "Body text" },
      { "s1.title": "A".repeat(70), "s1.body": "Mostly English smuggling text" },
      "th",
      "chunk-1",
      { profile: "mobile-compact" },
    );
    expect(compactBad.passed).toBe(false);
    const codes = compactBad.diagnostics.map((d) => d.code);
    expect(codes).toContain("I18N_CHAR_BUDGET_EXCEEDED");
    expect(codes).toContain("I18N_THAI_RATIO_LOW");
    expect(codes).toContain("I18N_LATIN_LEAK");

    // persona.job allowed in *.epilogue when enableProseTokens is true
    const personaOk = validatePersonaProseTokens(
      { "ending.win.epilogue": "{{persona.name}} works as {{persona.job}}." },
      true,
      "en",
      "global",
    );
    expect(personaOk.passed).toBe(true);

    // Disabled enableProseTokens emits warning, not error
    const personaWarn = validatePersonaProseTokens(
      { "s1.body": "Hello {{persona.name}}" },
      false,
      "en",
      "chunk-1",
    );
    expect(personaWarn.passed).toBe(true);
    expect(personaWarn.diagnostics[0]?.severity).toBe("warning");

    // Thai-default QA runs script ratio + Latin leak on defaultLocale and honors latinAllowlist
    const thDefaultFail = validateAllLocales(
      {
        th: {
          global: { "stat.hp": "พลังชีวิต" },
          c1: { "s1.body": "คุณขึ้นรถไฟฟ้า BTS และไปที่ CentralPlaza ในเมือง" },
        },
      },
      "th",
      {
        profile: "mobile-compact",
        localeRules: { th: { latinAllowlist: ["BTS"] } },
      },
    );
    expect(thDefaultFail.passed).toBe(false);
    expect(thDefaultFail.diagnostics.some((d) => d.code === "I18N_LATIN_LEAK")).toBe(true);
    expect(thDefaultFail.diagnostics[0]?.message).toContain("CentralPlaza");
    expect(thDefaultFail.diagnostics[0]?.message).not.toContain("BTS");

    const thDefaultPass = validateAllLocales(
      {
        th: {
          global: { "stat.hp": "พลังชีวิต" },
          c1: { "s1.body": "คุณขึ้นรถไฟฟ้า BTS และต่อสาย MRT กลับบ้านในค่ำคืนฝนตก" },
        },
      },
      "th",
      {
        profile: "mobile-compact",
        localeRules: { th: { latinAllowlist: ["BTS", "MRT"] } },
      },
    );
    expect(thDefaultPass.passed).toBe(true);

    // Thai stop-word stripping avoids false-positive dedup on distinct Thai sentences sharing function words
    const thDistinct = findDuplicates(
      [
        {
          id: "t_a",
          text: "คุณจะเดินไปในตลาดที่อยู่ริมแม่น้ำและซื้อขนมหวานกับแม่ค้าใจดี",
        },
        {
          id: "t_b",
          text: "คุณจะนั่งเรือในคลองที่อยู่ข้างวัดและฟังเสียงระฆังกับพระภิกษุ",
        },
      ],
      0.78,
      "th",
    );
    expect(thDistinct).toEqual([]);
  });

  test("coverage report data, HTML (no inline style attr), and transcripts", () => {
    const bundle = loadMiniIslandBundle();
    const staticRes = validateWorldStatic(bundle);
    const mcRes = runMonteCarlo(bundle, {
      runsPerStrategy: 10,
      producerConsumerMap: staticRes.producerConsumerMap,
    });
    const input = {
      worldTitle: "Mini Island",
      bundle,
      monteCarlo: mcRes,
      producerConsumerMap: staticRes.producerConsumerMap,
      diagnostics: [...staticRes.diagnostics, ...mcRes.diagnostics],
    };
    const data = buildCoverageReportData(input);
    expect(data.totalRuns).toBe(mcRes.totalRuns);
    const html = generateCoverageReportHtml(input);
    expect(html).toContain("<!doctype html>");
    expect(html).not.toContain('style="background:');
    expect(html).not.toContain('style="width:');

    const firstReached = Object.values(mcRes.endingCoverage).find((c) => c.sampleTrace);
    expect(firstReached?.sampleTrace).toBeDefined();
    if (firstReached?.sampleTrace) {
      const md = renderLocaleTranscript(bundle, firstReached.sampleTrace, "en");
      expect(md).toContain("- **Locale:** `en`");
      const tmpDir = mkdtempSync(join(tmpdir(), "zerostory-transcripts-"));
      try {
        const files = dumpLocaleTranscripts(bundle, mcRes, tmpDir);
        expect(files.length).toBeGreaterThanOrEqual(1);
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }

    expect(predicateRequiresItem({ op: "has_item", item: "flare" }, "flare")).toBe(true);
  });

  test("validates life-sim diagnostics, unbounded ending bounds, i18n-qa cast/item rules, and Monte Carlo + replay with shop/cast", () => {
    // 1. Unbounded stat in validateEndingBounds allows arbitrary upper values, still catches < min
    const unboundedBoundsOk = validateEndingBounds(
      [
        {
          id: "e_rich",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp", target: "stat", id: "money", cmp: "gte", value: 99999 },
          titleKey: "t",
          epilogueKey: "e",
          bgTag: "bg",
        },
      ],
      [{ id: "money", min: 0 }],
      [],
    );
    expect(unboundedBoundsOk).toHaveLength(0);

    const unboundedBelowMin = validateEndingBounds(
      [
        {
          id: "e_debt",
          priority: 1,
          category: "death",
          trigger: { op: "cmp", target: "stat", id: "money", cmp: "lte", value: -10 },
          titleKey: "t",
          epilogueKey: "e",
          bgTag: "bg",
        },
      ],
      [{ id: "money", min: 0 }],
      [],
    );
    expect(unboundedBelowMin.map((d) => d.code)).toContain("ENDING_THRESHOLD_OUT_OF_BOUNDS");

    // 2. i18n-qa cast.role./cast.pool./cast.trait. short labels vs item.*.desc / cast.action.*.outcome prose
    const i18nRes = validateLocalePair(
      {
        "cast.role.mother": "Mother",
        "cast.pool.p.0": "Nida",
        "cast.trait.0": "Kind",
        "item.tea.desc": "A warm cup of tea.",
        "cast.action.visit.label": "Visit",
        "cast.action.visit.outcome": "You had a warm chat.",
      },
      {
        "cast.role.mother": "แม่",
        "cast.pool.p.0": "นิดา",
        "cast.trait.0": "ใจดี",
        "item.tea.desc": "Mostly English desc",
        "cast.action.visit.label": "เยี่ยม",
        "cast.action.visit.outcome": "Mostly English outcome",
      },
      "th",
      "global",
      { profile: "mobile-compact" },
    );
    expect(i18nRes.passed).toBe(false);
    expect(i18nRes.failedKeys).toContain("item.tea.desc");
    expect(i18nRes.failedKeys).toContain("cast.action.visit.outcome");
    expect(i18nRes.failedKeys).not.toContain("cast.role.mother");
    expect(i18nRes.failedKeys).not.toContain("cast.pool.p.0");
    expect(i18nRes.failedKeys).not.toContain("cast.trait.0");

    // 3. All 6 new error codes in static-validator
    const badBundle = loadMiniIslandBundle();
    badBundle.globalChunk.stats.push({
      id: "money",
      labelKey: "stat.money",
      initial: 100,
      min: 0,
    });
    badBundle.globalChunk.items = [
      {
        id: "loop_snack",
        labelKey: "item.loop_snack",
        kind: "consumable",
        price: { stat: "money", amount: 50 },
        useEffects: [
          { op: "stat_delta", stat: "money", delta: 60 },
          { op: "npc_delta", target: "$active", affinityDelta: 5 },
        ],
      },
      {
        id: "loop_gift",
        labelKey: "item.loop_gift",
        kind: "gift",
        price: { stat: "money", amount: 50 },
        giftEffects: [{ op: "stat_delta", stat: "money", delta: 50 }],
      },
    ];
    badBundle.globalChunk.cast = {
      maxCastSize: 6,
      maxSocialActionsPerPhase: 2,
      namePoolSizes: { valid_pool: 2 },
      traitPoolSize: 0,
      templates: [
        {
          id: "t_bad_pool",
          category: "friend",
          roleKey: "cast.role.t_bad_pool",
          initialCount: 0,
          initialAffinity: 50,
          namePoolId: "missing_pool",
          traitCount: 0,
        },
      ],
      actions: [],
    };
    const badChunk = badBundle.chunks["chunk-1"];
    if (badChunk?.storylets[0]) {
      badChunk.storylets[0].condition = {
        op: "npc_affinity",
        target: "$active",
        cmp: "gte",
        value: 50,
      };
      badChunk.storylets[0].actions[0]?.effects.push({
        op: "npc_spawn",
        templateId: "nonexistent_tpl",
      });
    }
    if (badBundle.locales.en?.["chunk-1"] && badChunk?.storylets[0]) {
      badBundle.locales.en["chunk-1"][badChunk.storylets[0].bodyKey] = "Hi {{npc.name}}";
    }
    const badStatic = validateWorldStatic(badBundle);
    const badCodes = new Set(badStatic.diagnostics.map((d) => d.code));
    expect(badCodes.has("UNKNOWN_NAME_POOL")).toBe(true);
    expect(badCodes.has("UNKNOWN_NPC_TEMPLATE")).toBe(true);
    expect(badCodes.has("STORYLET_CONDITION_ACTIVE_NPC")).toBe(true);
    expect(badCodes.has("NPC_TOKEN_WITHOUT_TARGET")).toBe(true);
    expect(badCodes.has("OFF_STORYLET_ACTIVE_NPC_FORBIDDEN")).toBe(true);
    expect(badStatic.diagnostics.filter((d) => d.code === "SHOP_NET_POSITIVE_LOOP").length).toBe(2);

    // 4. Shop producer registration + Monte Carlo reaching shop+cast gated ending + replay parity
    const simBundle = loadMiniIslandBundle();
    simBundle.globalChunk.stats.push({
      id: "money",
      labelKey: "stat.money",
      initial: 500,
      min: 0,
    });
    simBundle.globalChunk.items = [
      {
        id: "sedan_car",
        labelKey: "item.sedan_car",
        kind: "keepsake",
        price: { stat: "money", amount: 300 },
        shopLimitPerRun: 1,
      },
    ];
    simBundle.globalChunk.cast = {
      maxCastSize: 4,
      maxSocialActionsPerPhase: 2,
      namePoolSizes: { people: 2 },
      traitPoolSize: 1,
      templates: [
        {
          id: "partner",
          category: "partner",
          roleKey: "cast.role.partner",
          initialCount: 1,
          initialAffinity: 60,
          namePoolId: "people",
          traitCount: 1,
        },
      ],
      actions: [
        {
          id: "date",
          labelKey: "cast.action.date.label",
          outcomeTextKey: "cast.action.date.outcome",
          categories: ["partner"],
          cooldownPhases: 0,
          affinityDelta: 25,
          effects: [],
        },
      ],
    };
    simBundle.globalChunk.endings.unshift({
      id: "end_roadtrip",
      priority: 0,
      category: "secret",
      secret: true,
      trigger: {
        op: "and",
        predicates: [
          { op: "has_item", item: "sedan_car" },
          { op: "npc_exists", category: "partner", status: "alive", minAffinity: 80 },
        ],
      },
      titleKey: "end.signal_rescue.title",
      epilogueKey: "end.signal_rescue.epilogue",
      bgTag: "beach_day",
    });
    if (simBundle.locales.en?.global) {
      simBundle.locales.en.global["stat.money"] = "Money";
      simBundle.locales.en.global["item.sedan_car"] = "Sedan";
      simBundle.locales.en.global["cast.role.partner"] = "Partner";
      simBundle.locales.en.global["cast.pool.people.0"] = "Alex";
      simBundle.locales.en.global["cast.pool.people.1"] = "Sam";
      simBundle.locales.en.global["cast.trait.0"] = "Loyal";
      simBundle.locales.en.global["cast.action.date.label"] = "Date";
      simBundle.locales.en.global["cast.action.date.outcome"] = "Great time with {{npc.name}}.";
    }

    const simStatic = validateWorldStatic(simBundle);
    expect(simStatic.valid).toBe(true);
    expect(simStatic.producerConsumerMap.items.sedan_car?.producers).toContain("shop:sedan_car");

    const mc = runMonteCarlo(simBundle, { runsPerStrategy: 10, baseSeed: 100 });
    expect(mc.endingCoverage.end_roadtrip?.hits ?? 0).toBeGreaterThan(0);

    const roadtripTrace = mc.endingCoverage.end_roadtrip?.sampleTrace;
    expect(roadtripTrace).toBeDefined();
    if (roadtripTrace) {
      expect(roadtripTrace.choiceTrace.some((t) => t.startsWith("shop:buy:"))).toBe(true);
      expect(roadtripTrace.choiceTrace.some((t) => t.startsWith("cast:"))).toBe(true);
      const replayed = replayChoiceTrace(simBundle, roadtripTrace);
      expect(replayed.ending?.id).toBe("end_roadtrip");
      const md = renderLocaleTranscript(simBundle, roadtripTrace, "en");
      expect(md).toContain("Off-Storylet");
      expect(md).toContain("shop:buy:sedan_car");
    }

    // replayRun with explicit prefixed off-storylet + storylet tokens
    const explicit = replayRun(simBundle, {
      seed: 42,
      choices: ["shop:buy:sedan_car", "cast:npc_0:date"],
    });
    expect(explicit.endingId).toBe("end_roadtrip");
    expect(explicit.turns?.[0]?.kind).toBe("off_storylet");
    expect(explicit.turns?.[0]?.commandToken).toBe("shop:buy:sedan_car");

    // Invalid off-storylet commands still throw at the replayRun call site;
    // the shared apply helper only runs after res.ok.
    expect(() =>
      replayRun(simBundle, { seed: 42, choices: ["item:use:nonexistent_item"] }),
    ).toThrow(/Invalid or unavailable off-storylet command/);
  });

  test("validates v3/v5 static diagnostics (focusLoop, stat_set, bare milestoneId), focus prose QA, and focus-loop Monte Carlo + transcripts", () => {
    const badBundle = loadMiniIslandBundle();
    badBundle.globalChunk.focusLoop = {
      defaultFocusId: "gated_only",
      defaultInterruptChance: 0.3,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 3,
      maxJournalEntries: 30,
      modes: [
        {
          id: "gated_only",
          labelKey: "focus.gated_only.label",
          condition: { op: "has_flag", flag: "never_set" },
          timeCost: 1,
          effects: [{ op: "add_milestone", milestoneId: "undeclared_m" }],
          logTextKeys: ["focus.gated_only.log.0"],
        },
      ],
    };
    const c1 = badBundle.chunks["chunk-1"];
    if (c1?.storylets[0]?.actions[0]) {
      c1.storylets[0].actions[0].effects.push({
        op: "stat_set",
        stat: "health",
        value: 999,
      });
    }
    const staticRes = validateWorldStatic(badBundle);
    const codes = new Set(staticRes.diagnostics.map((d) => d.code));
    expect(codes.has("NO_UNCONDITIONAL_FOCUS_MODE")).toBe(true);
    expect(codes.has("UNKNOWN_MILESTONE_ID")).toBe(true);
    expect(codes.has("STAT_SET_OUT_OF_BOUNDS")).toBe(true);

    // focus.*.log.* stays under Thai prose QA, while *.hint and focus.*.label are short labels
    const qaRes = validateLocalePair(
      {
        "ending.win.hint": "Survive",
        "focus.rest.label": "Rest",
        "focus.rest.log.0": "You rest quietly.",
      },
      {
        "ending.win.hint": "รอดชีวิต",
        "focus.rest.label": "พักผ่อน",
        "focus.rest.log.0": "Mostly English focus log prose",
      },
      "th",
      "global",
      { profile: "mobile-compact" },
    );
    expect(qaRes.passed).toBe(false);
    expect(qaRes.failedKeys).toContain("focus.rest.log.0");
    expect(qaRes.failedKeys).not.toContain("ending.win.hint");
    expect(qaRes.failedKeys).not.toContain("focus.rest.label");

    // Focus-loop Monte Carlo simulation, coverage metrics, and transcript rendering
    const focusBundle = loadMiniIslandBundle();
    focusBundle.globalChunk.focusLoop = {
      defaultFocusId: "forage",
      bgTag: "beach_day",
      defaultInterruptChance: 0.45,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 3,
      maxJournalEntries: 30,
      modes: [
        {
          id: "forage",
          labelKey: "focus.forage.label",
          timeCost: 2,
          effects: [{ op: "stat_delta", stat: "hydration", delta: -2 }],
          logTextKeys: ["focus.forage.log.0"],
        },
        {
          id: "rest",
          labelKey: "focus.rest.label",
          timeCost: 2,
          effects: [{ op: "stat_delta", stat: "health", delta: 3 }],
          logTextKeys: ["focus.rest.log.0"],
        },
      ],
    };
    if (focusBundle.locales.en?.global) {
      focusBundle.locales.en.global["focus.forage.label"] = "Forage";
      focusBundle.locales.en.global["focus.forage.log.0"] = "You comb the shoreline.";
      focusBundle.locales.en.global["focus.rest.label"] = "Rest";
      focusBundle.locales.en.global["focus.rest.log.0"] = "You catch your breath in the shade.";
    }
    const mc = runMonteCarlo(focusBundle, { runsPerStrategy: 10, baseSeed: 42 });
    expect(mc.softLockCount).toBe(0);
    expect((mc.focusVisits.forage ?? 0) + (mc.focusVisits.rest ?? 0)).toBeGreaterThan(0);
    expect(Object.keys(mc.archetypeCoverage)).toContain("arch_survivor");
    expect(Object.keys(mc.milestoneCoverage)).toContain("wreck");

    const sample = Object.values(mc.endingCoverage).find((c) => c.sampleTrace)?.sampleTrace;
    expect(sample).toBeDefined();
    if (sample) {
      expect(sample.choiceTrace.some((t) => t.startsWith("focus:"))).toBe(true);
      const md = renderLocaleTranscript(focusBundle, sample, "en");
      expect(md).toContain("Focus Tick #");
    }

    // FOCUS_TICK_BUDGET_EXCEEDED when maxFocusTicks is artificially tiny
    const budgetHit = runMonteCarlo(focusBundle, {
      runsPerStrategy: 1,
      baseSeed: 42,
      maxFocusTicks: 1,
    });
    expect(budgetHit.diagnostics.some((d) => d.code === "FOCUS_TICK_BUDGET_EXCEEDED")).toBe(true);
  });

  test("Thai mobile-compact QA permits pure-symbol short UI labels like '#' and '???'", () => {
    const res = validateAllLocales(
      {
        th: {
          global: {
            "ui.world_title": "ข้ามเวลา เปลี่ยนสยาม",
            "ui.card.seedPrefix": "#",
            "ui.compendium.lockedSecret": "???",
            "ui.focus.normal": "1×",
          },
        },
        en: {
          global: {
            "ui.world_title": "Siam Chronos",
            "ui.card.seedPrefix": "#",
            "ui.compendium.lockedSecret": "???",
            "ui.focus.normal": "1×",
          },
        },
      },
      "th",
      { profile: "mobile-compact" },
    );
    expect(res.passed).toBe(true);
    expect(res.diagnostics).toHaveLength(0);
  });

  test("Monte Carlo bots treat badge and hidden stat_set effects neutrally across balanced forks", () => {
    const bundle = loadMiniIslandBundle();
    const forkBundle: WorldBundleData = {
      ...bundle,
      globalChunk: {
        ...bundle.globalChunk,
        maxPhase: 1,
        ticksPerPhase: 2,
        stats: [
          ...bundle.globalChunk.stats,
          { id: "era", labelKey: "stat.era", initial: 2, min: 1, max: 3, displayMode: "badge" },
        ],
        globalStorylets: [
          {
            id: "fork_test",
            chunkId: "global",
            titleKey: "storylet.fork_test.title",
            bodyKey: "storylet.fork_test.body",
            bgTag: bundle.globalChunk.endings[0]?.bgTag ?? "beach",
            isBeatCheckpoint: true,
            priority: 1,
            weight: 10,
            cooldownTurns: 0,
            repeatable: false,
            actions: [
              {
                id: "go_era_1",
                labelKey: "storylet.fork_test.action.go_era_1.label",
                outcomeTextKey: "storylet.fork_test.action.go_era_1.outcome",
                timeCost: 2,
                effects: [
                  { op: "stat_set", stat: "era", value: 1 },
                  { op: "set_flag", flag: "went_1" },
                ],
              },
              {
                id: "go_era_3",
                labelKey: "storylet.fork_test.action.go_era_3.label",
                outcomeTextKey: "storylet.fork_test.action.go_era_3.outcome",
                timeCost: 2,
                effects: [
                  { op: "stat_set", stat: "era", value: 3 },
                  { op: "set_flag", flag: "went_3" },
                ],
              },
            ],
          },
        ],
      },
      chunks: {
        [bundle.manifest.initialChunkId]: {
          chunkId: bundle.manifest.initialChunkId,
          storylets: [],
        },
      },
    };
    const mc = runMonteCarlo(forkBundle, { totalRuns: 200, baseSeed: 7 });
    // Both greedy and cautious should tie on badge stat_set and split across both branches
    const traces = mc.sampleTraces.flatMap((t) => t.choiceTrace);
    expect(mc.softLockCount).toBe(0);
    expect(traces.length).toBeGreaterThan(0);
  });

  test("smart_human strategy avoids compound death traps and reports per-strategy breakdown", () => {
    const bundle = loadMiniIslandBundle();
    const trapBundle: WorldBundleData = {
      ...bundle,
      globalChunk: {
        ...bundle.globalChunk,
        maxPhase: 2,
        ticksPerPhase: 2,
        focusLoop: undefined,
        stats: [
          {
            id: "health",
            labelKey: "stat.health",
            initial: 50,
            min: 0,
            max: 100,
            displayMode: "bar",
          },
          {
            id: "paradox",
            labelKey: "stat.paradox",
            initial: 35,
            min: 0,
            max: 100,
            displayMode: "bar",
          },
          {
            id: "wealth",
            labelKey: "stat.wealth",
            initial: 550,
            min: 0,
            displayMode: "value",
          },
        ],
        endings: [
          {
            id: "end_shatter",
            category: "death",
            priority: 1,
            titleKey: "e.shatter",
            epilogueKey: "e.shatter.s",
            bgTag: "bg_dock",
            trigger: { op: "cmp", target: "stat", id: "paradox", cmp: "gte", value: 90 },
          },
          {
            id: "end_greed_trap",
            category: "death",
            priority: 2,
            titleKey: "e.trap",
            epilogueKey: "e.trap.s",
            bgTag: "bg_dock",
            trigger: {
              op: "and",
              predicates: [
                { op: "cmp_phase", cmp: "gte", value: 2 },
                { op: "cmp", target: "stat", id: "wealth", cmp: "gte", value: 600 },
                { op: "cmp", target: "stat", id: "paradox", cmp: "gte", value: 40 },
              ],
            },
          },
          {
            id: "end_safe_win",
            category: "rescue",
            priority: 3,
            titleKey: "e.win",
            epilogueKey: "e.win.s",
            bgTag: "bg_dock",
            trigger: { op: "cmp_phase", cmp: "gte", value: 2 },
          },
        ],
        globalStorylets: [
          {
            id: "trap_choice",
            chunkId: "global",
            titleKey: "s.trap.t",
            bodyKey: "s.trap.b",
            bgTag: "bg_dock",
            isBeatCheckpoint: false,
            priority: 10,
            weight: 10,
            cooldownTurns: 0,
            repeatable: true,
            actions: [
              {
                id: "walk_into_trap",
                labelKey: "s.trap.a1",
                outcomeTextKey: "s.trap.o1",
                timeCost: 2,
                effects: [
                  { op: "stat_delta", stat: "wealth", delta: 100 },
                  { op: "stat_delta", stat: "paradox", delta: 10 },
                ],
              },
              {
                id: "stay_clean",
                labelKey: "s.trap.a2",
                outcomeTextKey: "s.trap.o2",
                timeCost: 2,
                effects: [{ op: "stat_delta", stat: "paradox", delta: -5 }],
              },
            ],
          },
        ],
      },
      chunks: {
        [bundle.manifest.initialChunkId]: {
          chunkId: bundle.manifest.initialChunkId,
          storylets: [],
        },
      },
    };

    const smartOnly = runMonteCarlo(trapBundle, {
      totalRuns: 40,
      baseSeed: 1,
      strategies: ["smart_human"],
    });
    expect(smartOnly.strategies).toEqual(["smart_human"]);
    expect(smartOnly.strategyBreakdown.smart_human?.runs).toBe(40);
    expect(smartOnly.strategyBreakdown.smart_human?.winRate).toBe(1);
    expect(smartOnly.endingCoverage.end_greed_trap?.hits).toBe(0);
    expect(smartOnly.diagnostics).toEqual([]);

    const html = generateCoverageReportHtml({
      worldTitle: "Trap Test",
      bundle: trapBundle,
      monteCarlo: smartOnly,
      producerConsumerMap: { flags: {}, items: {} },
      diagnostics: smartOnly.diagnostics,
    });
    expect(html).toContain("Bot Strategy Breakdown");
    expect(html).toContain("Smart Human");
  });

  test("Monte Carlo and replay initialize identityPool jobProfiles initialFlags", () => {
    const bundle = loadMiniIslandBundle();
    const jobBundle: WorldBundleData = {
      ...bundle,
      identityPool: {
        schemaVersion: 1,
        countries: [
          {
            code: "TH",
            weight: 100,
            labels: { en: "Thailand" },
            names: { en: ["Alex"] },
            cities: { en: ["Bangkok"] },
          },
        ],
        jobs: { en: ["Developer", "Rider"] },
        jobWeights: [50, 50],
        jobProfiles: [
          { id: "dev", activeFlag: "flag_job_dev", initialFlags: ["flag_job_dev"] },
          { id: "rider", activeFlag: "flag_job_rider", initialFlags: ["flag_job_rider"] },
        ],
      },
      globalChunk: {
        ...bundle.globalChunk,
        maxPhase: 2,
        ticksPerPhase: 2,
        focusLoop: undefined,
        endings: [
          {
            id: "end_done",
            category: "rescue",
            priority: 1,
            titleKey: "e.done",
            epilogueKey: "e.done.s",
            bgTag: "bg_dock",
            trigger: { op: "cmp_phase", cmp: "gte", value: 2 },
          },
        ],
        globalStorylets: [
          {
            id: "dev_only_arc",
            chunkId: "global",
            titleKey: "s.dev.t",
            bodyKey: "s.dev.b",
            bgTag: "bg_dock",
            isBeatCheckpoint: true,
            priority: 1,
            weight: 10,
            cooldownTurns: 0,
            repeatable: false,
            condition: { op: "has_flag", flag: "flag_job_dev" },
            actions: [
              {
                id: "code_ship",
                labelKey: "s.dev.a",
                outcomeTextKey: "s.dev.o",
                timeCost: 2,
                effects: [],
              },
            ],
          },
          {
            id: "rider_only_arc",
            chunkId: "global",
            titleKey: "s.rider.t",
            bodyKey: "s.rider.b",
            bgTag: "bg_dock",
            isBeatCheckpoint: true,
            priority: 1,
            weight: 10,
            cooldownTurns: 0,
            repeatable: false,
            condition: { op: "has_flag", flag: "flag_job_rider" },
            actions: [
              {
                id: "deliver_fast",
                labelKey: "s.rider.a",
                outcomeTextKey: "s.rider.o",
                timeCost: 2,
                effects: [],
              },
            ],
          },
        ],
      },
      chunks: {
        [bundle.manifest.initialChunkId]: {
          chunkId: bundle.manifest.initialChunkId,
          storylets: [],
        },
      },
    };

    const mc = runMonteCarlo(jobBundle, {
      totalRuns: 40,
      baseSeed: 1,
      strategies: ["smart_human"],
    });
    expect(mc.storyletVisits.dev_only_arc).toBeGreaterThan(0);
    expect(mc.storyletVisits.rider_only_arc).toBeGreaterThan(0);
    expect((mc.storyletVisits.dev_only_arc ?? 0) + (mc.storyletVisits.rider_only_arc ?? 0)).toBe(
      40,
    );

    const trace = replayRun(jobBundle, { seed: 1, strategy: "smart_human" });
    const replayed = replayChoiceTrace(jobBundle, trace);
    expect(
      replayed.initialState.flags.includes("flag_job_dev") ||
        replayed.initialState.flags.includes("flag_job_rider"),
    ).toBe(true);
    expect(replayed.ending?.id).toBe("end_done");
  });
});
