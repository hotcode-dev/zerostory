import { describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  checkDuplicateAgainstCorpus,
  computeStrippedThaiRatio,
  dumpLocaleTranscripts,
  findDuplicates,
  generateCoverageReportHtml,
  predicateRequiresItem,
  renderLocaleTranscript,
  runMonteCarlo,
  runPlaywrightSmoke,
  validateAllLocales,
  validateEndingBounds,
  validateLocalePair,
  validatePersonaProseTokens,
  validateStoryletAgainstBible,
  validateWorldStatic,
} from "../src/index.ts";

const MINI_ISLAND_DIR = resolve(import.meta.dir, "../../engine/tests/fixtures/mini-island");
const DIST_SHELL_DIR = resolve(import.meta.dir, "../../../apps/web/dist-shell");

function loadMiniIslandBundle(): WorldBundleData {
  const manifest = JSON.parse(
    readFileSync(join(MINI_ISLAND_DIR, "manifest.json"), "utf8"),
  ) as WorldManifest;
  const globalChunk = JSON.parse(
    readFileSync(join(MINI_ISLAND_DIR, "chunks/global.json"), "utf8"),
  ) as GlobalChunk;
  const chunk1 = JSON.parse(
    readFileSync(join(MINI_ISLAND_DIR, "chunks/chunk-1.json"), "utf8"),
  ) as StoryletChunk;
  const chunk2 = JSON.parse(
    readFileSync(join(MINI_ISLAND_DIR, "chunks/chunk-2.json"), "utf8"),
  ) as StoryletChunk;
  const loadLoc = (lang: string, name: string) =>
    JSON.parse(
      readFileSync(join(MINI_ISLAND_DIR, `locales/${lang}/${name}.json`), "utf8"),
    ) as LocaleChunk;

  return {
    manifest,
    globalChunk,
    chunks: { "chunk-1": chunk1, "chunk-2": chunk2 },
    locales: {
      en: {
        global: loadLoc("en", "global"),
        "chunk-1": loadLoc("en", "chunk-1"),
        "chunk-2": loadLoc("en", "chunk-2"),
      },
      th: {
        global: loadLoc("th", "global"),
        "chunk-1": loadLoc("th", "chunk-1"),
        "chunk-2": loadLoc("th", "chunk-2"),
      },
    },
  };
}

describe("@zerostory/harness", () => {
  test("static validator passes mini-island and builds 1-hop producer/consumer map", () => {
    const bundle = loadMiniIslandBundle();
    const res = validateWorldStatic(bundle);
    expect(res.valid).toBe(true);
    expect(res.thinChunks).toEqual([]);
    expect(res.producerConsumerMap.flags.flare_fired?.producers).toContain("s6_nightfall");
    expect(res.producerConsumerMap.flags.flare_fired?.consumers).toContain(
      "ending:end_signal_rescue",
    );
    expect(res.producerConsumerMap.items.ancient_map?.producers).toContain("s3_tidepool");
  });

  test("static validator detects missing flag/item producer and unconditional-action violation", () => {
    const bundle = loadMiniIslandBundle();
    const badStorylet: Storylet = {
      id: "s_bad",
      chunkId: "chunk-1",
      titleKey: "s1_shore.title",
      bodyKey: "s1_shore.body",
      bgTag: "beach_day",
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
          effects: [],
        },
      ],
    };
    bundle.chunks["chunk-1"] = {
      chunkId: "chunk-1",
      storylets: [...(bundle.chunks["chunk-1"]?.storylets ?? []), badStorylet],
    };

    const res = validateWorldStatic(bundle);
    expect(res.valid).toBe(false);
    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain("NO_UNCONDITIONAL_ACTION");
    expect(codes).toContain("MISSING_FLAG_PRODUCER");
    expect(codes).toContain("MISSING_ITEM_PRODUCER");

    const bibleDiags = validateStoryletAgainstBible(badStorylet, {
      stats: ["health"],
      axes: ["cautious_bold"],
      flags: [],
      items: [],
      bgTags: [{ id: "beach_day", brief: "beach" }],
    });
    expect(bibleDiags.map((d) => d.code)).toContain("NO_UNCONDITIONAL_ACTION");
    expect(bibleDiags.map((d) => d.code)).toContain("UNKNOWN_FLAG");
    expect(bibleDiags.map((d) => d.code)).toContain("UNKNOWN_ITEM");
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

  test("TF-IDF deduplicator flags near-duplicate premises and ignores distinct ones", () => {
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
    );
    expect(dup).not.toBeNull();
    expect(dup?.collidingId).toBe("s1");

    const distinct = checkDuplicateAgainstCorpus(
      {
        id: "s4",
        text: "Coral tidepools glimmer with shellfish and crabs beneath the noon sun.",
      },
      corpus,
      0.78,
    );
    expect(distinct).toBeNull();

    const batch = findDuplicates([
      ...corpus,
      {
        id: "s3",
        text: "You search the shattered wooden boat hull on the sandy beach to find a brass flare gun.",
      },
    ]);
    expect(batch.length).toBe(1);
    expect(batch[0]?.candidateId).toBe("s3");
  });

  test("Monte Carlo simulation is deterministic, respects secret endings, and emits BridgeBriefs", () => {
    const bundle = loadMiniIslandBundle();
    const run1 = runMonteCarlo(bundle, { runsPerStrategy: 40, baseSeed: 500 });
    const run2 = runMonteCarlo(bundle, { runsPerStrategy: 40, baseSeed: 500 });

    expect(run1.totalRuns).toBe(200);
    expect(run1.winRate).toBe(run2.winRate);
    expect(run1.endingCoverage.end_signal_rescue?.hits).toBe(
      run2.endingCoverage.end_signal_rescue?.hits,
    );
    expect(run1.softLockCount).toBe(0);

    // Add an unreachable non-secret ending and an unreachable secret ending
    bundle.globalChunk.endings.push(
      {
        id: "end_impossible_public",
        priority: 3,
        category: "rescue",
        trigger: { op: "has_flag", flag: "built_radio" },
        titleKey: "end.signal_rescue.title",
        epilogueKey: "end.signal_rescue.epilogue",
        bgTag: "beach_day",
      },
      {
        id: "end_impossible_secret",
        priority: 4,
        category: "secret",
        secret: true,
        trigger: { op: "has_item", item: "golden_idol" },
        titleKey: "end.secret_cove.title",
        epilogueKey: "end.secret_cove.epilogue",
        bgTag: "jungle_night",
      },
    );

    const runWithGap = runMonteCarlo(bundle, { runsPerStrategy: 20, baseSeed: 500 });
    // Non-secret unreachable ending triggers BridgeBrief; secret ending does NOT
    expect(runWithGap.unreachableNonSecretEndings).toContain("end_impossible_public");
    expect(runWithGap.unreachableNonSecretEndings).not.toContain("end_impossible_secret");
    expect(
      runWithGap.bridgeBriefs.some(
        (b) => b.targetEndingId === "end_impossible_public" && b.missingFlag === "built_radio",
      ),
    ).toBe(true);
  });

  test("i18n-qa validates key parity, placeholder parity, stripped Thai ratio, and char budgets", () => {
    const bundle = loadMiniIslandBundle();
    const ok = validateAllLocales(bundle.locales, "en");
    expect(ok.passed).toBe(true);

    const ratio = computeStrippedThaiRatio("วันที่ {{phase}} พลังชีวิต 80!");
    expect(ratio.ratio).toBe(1);

    const bad = validateLocalePair(
      {
        "s1.title": "Beach Dawn",
        "s1.body": "Day {{phase}} with {{stat.health}} HP.",
        "s1.a1.label": "Run",
      },
      {
        "s1.title": "A".repeat(65), // exceeds 60 + no Thai
        "s1.body": "Mostly English text on Day {{phase}}", // missing {{stat.health}} + low Thai ratio
        "s1.a1.label": "Run", // missing Thai char
      },
      "th",
      "chunk-1",
    );
    expect(bad.passed).toBe(false);
    const codes = bad.diagnostics.map((d) => d.code);
    expect(codes).toContain("I18N_CHAR_BUDGET_EXCEEDED");
    expect(codes).toContain("I18N_TOKEN_MISMATCH");
    expect(codes).toContain("I18N_THAI_RATIO_LOW");
    expect(codes).toContain("I18N_THAI_MISSING");
  });

  test("generateCoverageReportHtml produces self-contained HTML with matrix and inspector", () => {
    const bundle = loadMiniIslandBundle();
    const staticRes = validateWorldStatic(bundle);
    const mcRes = runMonteCarlo(bundle, {
      runsPerStrategy: 20,
      producerConsumerMap: staticRes.producerConsumerMap,
    });
    const html = generateCoverageReportHtml({
      worldTitle: "Mini Island",
      bundle,
      monteCarlo: mcRes,
      producerConsumerMap: staticRes.producerConsumerMap,
      diagnostics: [...staticRes.diagnostics, ...mcRes.diagnostics],
    });
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("s1_shore");
    expect(html).toContain("end_signal_rescue");
    expect(html).toContain("1-Hop Inspector");
  });

  test("runPlaywrightSmoke passes against mini-island bundled with dist-shell", async () => {
    const tmpDir = mkdtempSync(join(tmpdir(), "zerostory-harness-smoke-"));
    try {
      cpSync(DIST_SHELL_DIR, tmpDir, { recursive: true });
      cpSync(MINI_ISLAND_DIR, tmpDir, { recursive: true });

      const result = await runPlaywrightSmoke({
        distDir: tmpDir,
        locales: ["en", "th"],
        viewports: [
          { width: 360, height: 640 },
          { width: 390, height: 844 },
        ],
      });
      expect(result.passed).toBe(true);
      expect(result.checkedCases).toBe(4);
      expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("validateWorldStatic rejects undeclared stat in avatar.moodRules", () => {
    const bundle = loadMiniIslandBundle();
    bundle.globalChunk.avatar = {
      defaultMood: "neutral",
      moodRules: [
        {
          mood: "distressed",
          priority: 10,
          condition: { op: "cmp", target: "stat", id: "nonexistent_stat", cmp: "lte", value: 20 },
        },
      ],
    };
    const res = validateWorldStatic(bundle);
    expect(res.diagnostics.some((d) => d.code === "UNKNOWN_STAT" && d.tier === 2)).toBe(true);
  });

  test("runPlaywrightSmoke verifies vector avatar badge and 1080x1350 PNG card export", async () => {
    const distAvatarsDir = resolve(DIST_SHELL_DIR, "../dist-avatars");
    const tmpDir = mkdtempSync(join(tmpdir(), "zerostory-harness-avatar-smoke-"));
    try {
      cpSync(DIST_SHELL_DIR, tmpDir, { recursive: true });
      cpSync(MINI_ISLAND_DIR, tmpDir, { recursive: true });
      cpSync(join(distAvatarsDir, "open-peeps.js"), join(tmpDir, "assets/avatar-pack.js"));

      const manifestPath = join(tmpDir, "manifest.json");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
      manifest.avatarAsset = {
        mode: "vector",
        scriptPath: "./assets/avatar-pack.js",
        styleId: "open-peeps",
      };
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

      const globalPath = join(tmpDir, "chunks/global.json");
      const globalChunk = JSON.parse(readFileSync(globalPath, "utf8")) as Record<string, unknown>;
      globalChunk.avatar = {
        defaultMood: "neutral",
        moodRules: [
          {
            mood: "happy",
            priority: 10,
            condition: { op: "cmp", target: "stat", id: "health", cmp: "gte", value: 50 },
          },
        ],
      };
      writeFileSync(globalPath, JSON.stringify(globalChunk, null, 2), "utf8");

      const result = await runPlaywrightSmoke({
        distDir: tmpDir,
        locales: ["en"],
        viewports: [{ width: 360, height: 640 }],
      });
      expect(result.passed).toBe(true);
      expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("Milestone 3 validatePersonaProseTokens enforces storylet body allowlist and known tokens", () => {
    const validChunk: LocaleChunk = {
      "s1.title": "A Quiet Morning",
      "s1.body": "You wake up as {{persona.name}} in {{persona.city}}, {{persona.country}}.",
      "s1.a1.label": "Step outside",
    };
    expect(validatePersonaProseTokens(validChunk, true, "en", "phase_1").passed).toBe(true);

    // Disallowed when enableProseTokens is false
    const disabledRes = validatePersonaProseTokens(validChunk, false, "en", "phase_1");
    expect(disabledRes.passed).toBe(false);
    expect(
      disabledRes.diagnostics.some((d) => d.code === "I18N_PERSONA_TOKEN_DISALLOWED_SLOT"),
    ).toBe(true);

    // Disallowed in button label (*.label) and title (*.title)
    const badSlotRes = validatePersonaProseTokens(
      {
        "s1.title": "{{persona.name}} Arrives",
        "s1.a1.label": "Call {{persona.name}}",
      },
      true,
      "en",
      "phase_1",
    );
    expect(badSlotRes.passed).toBe(false);
    expect(badSlotRes.failedKeys.sort()).toEqual(["s1.a1.label", "s1.title"]);
    expect(
      badSlotRes.diagnostics.every((d) => d.code === "I18N_PERSONA_TOKEN_DISALLOWED_SLOT"),
    ).toBe(true);

    // Unknown persona token ({{persona.job}})
    const unknownRes = validatePersonaProseTokens(
      { "s1.body": "Working as {{persona.job}} today." },
      true,
      "en",
      "phase_1",
    );
    expect(unknownRes.passed).toBe(false);
    expect(unknownRes.diagnostics[0]?.code).toBe("I18N_PERSONA_TOKEN_UNKNOWN");

    // validateAllLocales covers en-only worlds
    const enOnlyRes = validateAllLocales(
      { en: { phase_1: { "s1.a1.label": "Go {{persona.city}}" } } },
      "en",
      true,
    );
    expect(enOnlyRes.passed).toBe(false);
    expect(enOnlyRes.diagnostics.some((d) => d.code === "I18N_PERSONA_TOKEN_DISALLOWED_SLOT")).toBe(
      true,
    );
  });

  test("REMOVE_ITEM_WITHOUT_OWNERSHIP enforces strict boolean necessity (has_item, and, or, not)", () => {
    expect(predicateRequiresItem({ op: "has_item", item: "flare" }, "flare")).toBe(true);
    expect(
      predicateRequiresItem(
        {
          op: "and",
          predicates: [
            { op: "has_flag", flag: "night" },
            { op: "has_item", item: "flare" },
          ],
        },
        "flare",
      ),
    ).toBe(true);
    expect(
      predicateRequiresItem(
        {
          op: "or",
          predicates: [
            { op: "has_item", item: "flare" },
            { op: "has_flag", flag: "night" },
          ],
        },
        "flare",
      ),
    ).toBe(false);
    expect(
      predicateRequiresItem(
        {
          op: "or",
          predicates: [
            { op: "has_item", item: "flare" },
            {
              op: "and",
              predicates: [
                { op: "has_item", item: "flare" },
                { op: "has_flag", flag: "night" },
              ],
            },
          ],
        },
        "flare",
      ),
    ).toBe(true);
    expect(
      predicateRequiresItem({ op: "not", predicate: { op: "has_item", item: "flare" } }, "flare"),
    ).toBe(false);

    const bible = {
      stats: ["health"],
      axes: [],
      flags: ["night"],
      items: ["flare"],
      bgTags: [{ id: "shore", brief: "shore" }],
    };

    const badStorylet: Storylet = {
      id: "s_bad_remove",
      chunkId: "day1",
      titleKey: "s.t",
      bodyKey: "s.b",
      bgTag: "shore",
      isBeatCheckpoint: false,
      priority: 0,
      weight: 10,
      cooldownTurns: 0,
      repeatable: true,
      actions: [
        {
          id: "use_flare",
          labelKey: "s.a1.l",
          outcomeTextKey: "s.a1.o",
          timeCost: 1,
          effects: [{ op: "remove_item", item: "flare" }],
        },
      ],
    };
    const badDiags = validateStoryletAgainstBible(badStorylet, bible);
    expect(badDiags.some((d) => d.code === "REMOVE_ITEM_WITHOUT_OWNERSHIP" && d.tier === 1)).toBe(
      true,
    );

    const goodStorylet: Storylet = {
      ...badStorylet,
      id: "s_good_remove",
      actions: [
        {
          id: "wait",
          labelKey: "s.a0.l",
          outcomeTextKey: "s.a0.o",
          timeCost: 1,
          effects: [],
        },
        {
          id: "use_flare",
          labelKey: "s.a1.l",
          outcomeTextKey: "s.a1.o",
          timeCost: 1,
          condition: { op: "has_item", item: "flare" },
          effects: [{ op: "remove_item", item: "flare" }],
        },
      ],
    };
    const goodDiags = validateStoryletAgainstBible(goodStorylet, bible);
    expect(goodDiags.some((d) => d.code === "REMOVE_ITEM_WITHOUT_OWNERSHIP")).toBe(false);
  });

  test("validateWorldStatic detects CLEAR_FLAG_WITHOUT_PRODUCER, TERMINAL_FLAG_CLEARED, and MISSING_PHASE_BEAT_CHECKPOINT", () => {
    const bundle = loadMiniIslandBundle();
    const allChunkStorylets = Object.values(bundle.chunks).flatMap((c) => c.storylets);
    const targetStorylet = allChunkStorylets[0] as Storylet;
    // Clear an unproduced flag -> CLEAR_FLAG_WITHOUT_PRODUCER (and NOT TERMINAL_FLAG_CLEARED)
    targetStorylet.actions[0]?.effects.push({ op: "clear_flag", flag: "ghost_flag" });

    // Clear a non-repeatable ending-required flag ("flare_fired" in mini-island)
    const endingFlag = "flare_fired";
    for (const s of allChunkStorylets) {
      if (
        s.actions.some((a) => a.effects.some((e) => e.op === "set_flag" && e.flag === endingFlag))
      ) {
        s.repeatable = false;
      }
    }
    targetStorylet.actions[0]?.effects.push({ op: "clear_flag", flag: endingFlag });

    // Remove all beat checkpoints across all chunks in a multi-phase world
    bundle.globalChunk.maxPhase = 3;
    for (const s of [...bundle.globalChunk.globalStorylets, ...allChunkStorylets]) {
      s.isBeatCheckpoint = false;
    }

    const res = validateWorldStatic(bundle);
    const codes = res.diagnostics.map((d) => d.code);
    expect(codes).toContain("CLEAR_FLAG_WITHOUT_PRODUCER");
    expect(codes).toContain("TERMINAL_FLAG_CLEARED");
    expect(
      res.diagnostics.filter(
        (d) => d.code === "TERMINAL_FLAG_CLEARED" && d.message.includes("ghost_flag"),
      ),
    ).toEqual([]);
    expect(codes).toContain("MISSING_PHASE_BEAT_CHECKPOINT");
  });

  test("runMonteCarlo aggregates chunkVisits and flags UNREACHABLE_CHUNK and EARLY_DEATH_SPIRAL", () => {
    const bundle = loadMiniIslandBundle();
    // Add an unreachable second chunk requiring a flag that is never set
    bundle.globalChunk.maxPhase = 2;
    bundle.manifest.chunks.chunk2_unreachable = {
      chunkId: "chunk2_unreachable",
      loadTrigger: { op: "has_flag", flag: "never_set_flag" },
      prefetchNext: [],
    };
    bundle.chunks.chunk2_unreachable = {
      chunkId: "chunk2_unreachable",
      storylets: [],
    };
    // Make every action drain health to 0 immediately so phase 1 deaths > 80%
    const chunk1 = bundle.chunks["chunk-1"] as StoryletChunk;
    for (const s of chunk1.storylets) {
      for (const a of s.actions) {
        a.effects = [{ op: "stat_delta", stat: "health", delta: -100 }];
      }
    }

    const mc = runMonteCarlo(bundle, { runsPerStrategy: 10 });
    expect(mc.chunkVisits.chunk2_unreachable).toBe(0);
    expect(
      mc.diagnostics.some(
        (d) =>
          d.code === "UNREACHABLE_CHUNK" &&
          d.severity === "warning" &&
          d.chunkId === "chunk2_unreachable",
      ),
    ).toBe(true);
    expect(
      mc.diagnostics.some((d) => d.code === "EARLY_DEATH_SPIRAL" && d.severity === "warning"),
    ).toBe(true);
  });

  test("I18N_LATIN_LEAK blocks mixed English leaks in Thai while allowing acronyms and ui.world_title", () => {
    expect(DEFAULT_THAI_LATIN_ALLOWLIST.has("SOS")).toBe(true);
    expect(DEFAULT_THAI_LATIN_ALLOWLIST.has("FM")).toBe(false);

    const res = validateLocalePair(
      {
        "ui.world_title": "Lighthouse ZeroStory",
        "s1.body": "Send an SOS signal at the harbor.",
        "s2.body": "Smuggler's exit near the cliff.",
      },
      {
        "ui.world_title": "ประภาคาร ZeroStory",
        "s1.body": "ส่งสัญญาณ SOS ที่ท่าเรือและเปิด GPS เพื่อขอความช่วยเหลือ",
        "s2.body": "ทางออกของนัก smuggling ใกล้หน้าผาในคืนที่พายุโหมกระหน่ำ",
      },
      "th",
      "day1",
    );

    expect(res.passed).toBe(false);
    expect(res.failedKeys).toEqual(["s2.body"]);
    expect(
      res.diagnostics.some((d) => d.code === "I18N_LATIN_LEAK" && d.message.includes("smuggling")),
    ).toBe(true);
  });

  test("renderLocaleTranscript and dumpLocaleTranscripts emit Markdown per reached ending and soft-lock", () => {
    const bundle = loadMiniIslandBundle();
    const mc = runMonteCarlo(bundle, { runsPerStrategy: 10 });
    const firstReached = Object.values(mc.endingCoverage).find((c) => c.sampleTrace);
    const sampleTrace = firstReached?.sampleTrace;
    expect(sampleTrace).toBeDefined();
    if (!sampleTrace) throw new Error("Expected sampleTrace");

    const mdEn = renderLocaleTranscript(bundle, sampleTrace, "en");
    expect(mdEn).toContain("- **Locale:** `en`");
    expect(mdEn).toContain("## Turn 1");
    expect(mdEn).toContain("## Ending:");

    const mdTh = renderLocaleTranscript(bundle, sampleTrace, "th");
    expect(mdTh).toContain("- **Locale:** `th`");

    // Inject a synthetic soft-lock diagnostic to verify softlock.md emission
    mc.diagnostics.push({
      severity: "error",
      tier: 3,
      code: "MONTE_CARLO_SOFT_LOCK",
      message: "Synthetic soft lock",
      replayTrace: sampleTrace,
    });

    const tmpDir = mkdtempSync(join(tmpdir(), "zerostory-transcripts-"));
    try {
      const written = dumpLocaleTranscripts(bundle, mc, tmpDir);
      expect(written.length).toBeGreaterThanOrEqual(2);
      expect(written.some((p) => p.endsWith("/en/softlock.md"))).toBe(true);
      expect(written.some((p) => p.endsWith("/th/softlock.md"))).toBe(true);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
