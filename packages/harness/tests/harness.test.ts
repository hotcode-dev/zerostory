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
});
