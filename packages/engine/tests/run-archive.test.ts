import { describe, expect, test } from "bun:test";
import type { GlobalChunk, LocaleChunk, StoryletChunk, WorldManifest } from "@zerostory/schema";
import {
  ChunkLoader,
  ENGINE_SCHEMA_VERSION,
  type Fetcher,
  GameSession,
  MAX_SLIDES_PER_RUN,
  type MemorialEntry,
  type RunArchiveRecord,
  type RunSlideRecord,
  type StateStorage,
  extractStatTransitions,
  findRunArchive,
  getRunArchiveKey,
  getRunDraftKey,
  loadRunArchives,
  loadRunDraft,
  projectArchivedRun,
  projectMemorialRun,
  recordRunArchive,
  sanitizeRunArchiveState,
  toShareCardSnapshot,
} from "../src/index.ts";

class MemoryStorage implements StateStorage {
  readonly data = new Map<string, string>();
  maxBytes?: number;

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.maxBytes !== undefined && value.length > this.maxBytes) {
      throw new Error("QuotaExceededError");
    }
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }
}

interface MockPackOptions {
  worldHash?: string;
  assetSha?: string;
  omitChunk2?: boolean;
}

function buildMultiChunkMockPack(opts: MockPackOptions = {}): {
  fetcher: Fetcher;
  manifest: WorldManifest;
  globalChunk: GlobalChunk;
  requestedUrls: string[];
} {
  const worldHash = opts.worldHash ?? "hash_v1";
  const sha = opts.assetSha ?? "1111111111111111111111111111111111111111111111111111111111111111";

  const chunks: WorldManifest["chunks"] = {
    era1: {
      chunkId: "era1",
      loadTrigger: { op: "true" },
      prefetchNext: [],
      storyletCount: 1,
    },
    ...(opts.omitChunk2
      ? {}
      : {
          era2: {
            chunkId: "era2",
            loadTrigger: { op: "cmp", target: "stat", id: "era", cmp: "gte", value: 2 },
            prefetchNext: [],
            storyletCount: 1,
          },
        }),
  };

  const manifest: WorldManifest = {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    slug: "archive-test",
    worldHash,
    defaultLocale: "en",
    locales: ["en", "th"],
    initialChunkId: "era1",
    allowFreeText: false,
    chunks,
    assets: {
      bg_era1: { kind: "image", path: "assets/scenes/era1.svg", format: "svg", sha256: sha },
      bg_era2: { kind: "image", path: "assets/scenes/era2.svg", format: "svg", sha256: sha },
      bg_end: { kind: "image", path: "assets/scenes/end.svg", format: "svg", sha256: sha },
    },
  };

  const globalChunk: GlobalChunk = {
    schemaVersion: ENGINE_SCHEMA_VERSION,
    worldHash,
    ticksPerPhase: 4,
    maxPhase: 5,
    stats: [
      {
        id: "era",
        labelKey: "stat.era",
        initial: 1,
        min: 1,
        max: 2,
        displayMode: "badge",
        labelRules: [
          {
            id: "e1",
            condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 1 },
            labelKey: "stat.era.label.e1",
          },
          {
            id: "e2",
            condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 2 },
            labelKey: "stat.era.label.e2",
          },
        ],
      },
      {
        id: "health",
        labelKey: "stat.health",
        initial: 80,
        min: 0,
        max: 100,
        displayMode: "bar",
      },
    ],
    axes: [{ id: "bold", labelKey: "axis.bold", initial: 0, min: -10, max: 10 }],
    milestones: [{ id: "m_leap", labelKey: "m.m_leap", priority: 1 }],
    endings: [
      {
        id: "end_victory",
        category: "rescue",
        priority: 1,
        trigger: { op: "has_flag", flag: "won" },
        titleKey: "ending.end_victory.title",
        epilogueKey: "ending.end_victory.epilogue",
        bgTag: "bg_end",
      },
    ],
    fallbackEndingId: "end_victory",
    archetypes: [
      { id: "arch_hero", priority: 1, trigger: { op: "true" }, titleKey: "arch.arch_hero" },
    ],
    globalStorylets: [],
    age: { startAgeRange: [20, 20], yearsPerTick: 1, minAge: 18, maxAge: 90 },
  };

  const chunkEra1: StoryletChunk = {
    chunkId: "era1",
    storylets: [
      {
        id: "s1_portal",
        chunkId: "era1",
        bgTag: "bg_era1",
        isBeatCheckpoint: true,
        priority: 1,
        weight: 1,
        cooldownTurns: 0,
        repeatable: false,
        titleKey: "storylet.s1_portal.title",
        bodyKey: "storylet.s1_portal.body",
        actions: [
          {
            id: "jump",
            labelKey: "storylet.s1_portal.action.jump.label",
            outcomeTextKey: "storylet.s1_portal.action.jump.outcome",
            timeCost: 2,
            effects: [
              { op: "stat_set", stat: "era", value: 2 },
              { op: "stat_delta", stat: "health", delta: -10 },
              { op: "axis_delta", axis: "bold", delta: 5 },
              { op: "add_milestone", milestoneId: "m_leap" },
            ],
          },
        ],
      },
    ],
  };

  const chunkEra2: StoryletChunk = {
    chunkId: "era2",
    storylets: [
      {
        id: "s2_summit",
        chunkId: "era2",
        bgTag: "bg_era2",
        isBeatCheckpoint: true,
        priority: 1,
        weight: 1,
        cooldownTurns: 0,
        repeatable: false,
        condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 2 },
        titleKey: "storylet.s2_summit.title",
        bodyKey: "storylet.s2_summit.body",
        actions: [
          {
            id: "claim",
            labelKey: "storylet.s2_summit.action.claim.label",
            outcomeTextKey: "storylet.s2_summit.action.claim.outcome",
            timeCost: 2,
            effects: [{ op: "set_flag", flag: "won" }],
          },
        ],
      },
    ],
  };

  const locales: Record<string, Record<string, LocaleChunk>> = {
    en: {
      global: {
        "world.title": "Chrono Test",
        "stat.era": "Era",
        "stat.era.label.e1": "Past",
        "stat.era.label.e2": "Future",
        "stat.health": "Health",
        "axis.bold": "Boldness",
        "m.m_leap": "Leaped Through Time",
        "ending.end_victory.title": "Master of Time",
        "ending.end_victory.epilogue": "You arrived with {{stat.health}} health at age {{age}}.",
        "arch.arch_hero": "Time Hero",
      },
      era1: {
        "storylet.s1_portal.title": "The Portal Opens",
        "storylet.s1_portal.body": "A rift shimmers.",
        "storylet.s1_portal.action.jump.label": "Step into the rift",
        "storylet.s1_portal.action.jump.outcome": "You cross with {{stat.health}} health.",
      },
      era2: {
        "storylet.s2_summit.title": "Future Summit",
        "storylet.s2_summit.body": "Neon towers glow.",
        "storylet.s2_summit.action.claim.label": "Claim the beacon",
        "storylet.s2_summit.action.claim.outcome": "Victory in the future!",
      },
    },
    th: {
      global: {
        "world.title": "ทดสอบข้ามเวลา",
        "stat.era": "ยุค",
        "stat.era.label.e1": "อดีต",
        "stat.era.label.e2": "อนาคต",
        "stat.health": "สุขภาพ",
        "axis.bold": "ความกล้า",
        "m.m_leap": "ก้าวข้ามกาลเวลา",
        "ending.end_victory.title": "เจ้าแห่งกาลเวลา",
        "ending.end_victory.epilogue": "คุณมาถึงด้วยสุขภาพ {{stat.health}} ตอนอายุ {{age}}",
        "arch.arch_hero": "วีรบุรุษข้ามเวลา",
      },
      era1: {
        "storylet.s1_portal.title": "ประตูมิติเปิดออก",
        "storylet.s1_portal.body": "รอยแยกเรืองแสง",
        "storylet.s1_portal.action.jump.label": "ก้าวเข้าสู่รอยแยก",
        "storylet.s1_portal.action.jump.outcome": "คุณข้ามมาด้วยสุขภาพ {{stat.health}}",
      },
      era2: {
        "storylet.s2_summit.title": "ยอดหอคอยอนาคต",
        "storylet.s2_summit.body": "เมืองนีออนสว่างไสว",
        "storylet.s2_summit.action.claim.label": "ยึดสัญญาณเวลา",
        "storylet.s2_summit.action.claim.outcome": "ชัยชนะในโลกอนาคต!",
      },
    },
  };

  const files: Record<string, unknown> = {
    "manifest.json": manifest,
    "chunks/global.json": globalChunk,
    "chunks/era1.json": chunkEra1,
    "locales/en/global.json": locales.en.global,
    "locales/en/era1.json": locales.en.era1,
    "locales/th/global.json": locales.th.global,
    "locales/th/era1.json": locales.th.era1,
  };
  if (!opts.omitChunk2) {
    files["chunks/era2.json"] = chunkEra2;
    files["locales/en/era2.json"] = locales.en.era2;
    files["locales/th/era2.json"] = locales.th.era2;
  }

  const requestedUrls: string[] = [];
  const fetcher: Fetcher = async (url) => {
    requestedUrls.push(url);
    const cleanPath = url.split("?")[0]?.replace(/^\.\//, "") ?? "";
    if (cleanPath.endsWith(".svg")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({}),
        text: async () => "<svg/>",
      };
    }
    const payload = files[cleanPath];
    if (payload === undefined) {
      return {
        ok: false,
        status: 404,
        json: async () => ({}),
        text: async () => "Not Found",
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  };

  return { fetcher, manifest, globalChunk, requestedUrls };
}

describe("run-archive-store & run-projection", () => {
  test("sanitizes untrusted JSON, deduplicates completion reload, and prunes to byte budget & quota", () => {
    const poisoned = JSON.parse(
      '{"v":1,"runs":[{"__proto__":{"polluted":true},"seed":1,"endedAt":10,"endingId":"e1","finalPhase":1,"finalTurn":1,"finalFocusTicks":0,"topMilestoneIds":[],"chunkIds":[],"snapshot":{"stats":{},"axes":{},"flags":[]},"slides":[]}]}',
    );
    expect(sanitizeRunArchiveState(poisoned).runs).toHaveLength(0);

    const storage = new MemoryStorage();
    const makeRecord = (seed: number, endedAt: number, slideCount = 5): RunArchiveRecord => {
      const slides: RunSlideRecord[] = [
        { kind: "birth", turn: 1, phase: 1, stats: { health: 80 } },
      ];
      for (let i = 1; i < slideCount; i++) {
        slides.push({
          kind: "choice",
          turn: i + 1,
          phase: 1,
          chunkId: "era1",
          storyletId: `storylet_${seed}_${i}`,
          actionId: `action_${i}`,
          bgTag: "bg_era1",
          stats: { health: 80 - i, era: 1 },
        });
      }
      return {
        seed,
        endedAt,
        endingId: "end_victory",
        topMilestoneIds: ["m_leap"],
        finalPhase: 2,
        finalTurn: slideCount,
        finalFocusTicks: 0,
        chunkIds: ["era1"],
        snapshot: { stats: { health: 50, era: 2 }, axes: { bold: 5 }, flags: ["won"] },
        slides,
      };
    };

    // Deduplicate identical completion signature on reload
    recordRunArchive(storage, "demo", makeRecord(42, 1000));
    const afterDup = recordRunArchive(storage, "demo", makeRecord(42, 1005));
    expect(afterDup.runs).toHaveLength(1);

    // Cap slides at MAX_SLIDES_PER_RUN preserving slide 0 (birth) + tail
    const oversizedSlides = recordRunArchive(storage, "demo", makeRecord(99, 2000, 60));
    expect(oversizedSlides.runs[0]?.slides).toHaveLength(MAX_SLIDES_PER_RUN);
    expect(oversizedSlides.runs[0]?.slides[0]?.kind).toBe("birth");

    // Byte-budget pruning drops oldest entries while retaining newest run
    for (let i = 0; i < 6; i++) {
      recordRunArchive(storage, "budget", makeRecord(i + 1, 3000 + i, 20), { maxBytes: 5000 });
    }
    const rawBudget = storage.getItem(getRunArchiveKey("budget")) ?? "";
    expect(rawBudget.length).toBeLessThanOrEqual(5000);
    expect(loadRunArchives(storage, "budget").runs).toHaveLength(1);
    expect(loadRunArchives(storage, "budget").runs[0]?.seed).toBe(6);

    // QuotaExceededError retry drops oldest entries until it fits
    const tightStorage = new MemoryStorage();
    recordRunArchive(tightStorage, "tight", makeRecord(1, 1000, 10));
    recordRunArchive(tightStorage, "tight", makeRecord(2, 2000, 10));
    const oneRunSize = JSON.stringify({ v: 1, runs: [makeRecord(3, 3000, 10)] }).length + 40;
    tightStorage.maxBytes = oneRunSize;
    const afterQuota = recordRunArchive(tightStorage, "tight", makeRecord(3, 3000, 10));
    expect(afterQuota.runs).toHaveLength(1);
    expect(afterQuota.runs[0]?.seed).toBe(3);
  });

  test("GameSession persists mid-run draft, live-translates slides across TH/EN, and archives locale-free runs", async () => {
    const storage = new MemoryStorage();
    const pack = buildMultiChunkMockPack();
    const loader = new ChunkLoader({ fetcher: pack.fetcher, baseUrl: ".", retryDelaysMs: [] });
    const session = new GameSession({
      loader,
      seed: 777,
      preferredLocale: "en",
      storage,
      now: () => 1_700_000_000_000,
    });

    const v1 = await session.init();
    expect(v1.slides).toHaveLength(1);
    expect(v1.slides[0]?.kind).toBe("birth");

    // Step 1: jump era1 -> era2
    const v2 = await session.choose({ kind: "button", actionId: "jump" });
    expect(v2.slides).toHaveLength(2);
    expect(v2.slides[1]?.kind).toBe("era");
    expect(v2.slides[1]?.title).toBe("The Portal Opens");
    expect(v2.slides[1]?.choiceLabel).toBe("Step into the rift");
    expect(v2.slides[1]?.summary).toBe("You cross with 70 health.");
    expect(v2.slides[1]?.badge).toBe("Future");

    // Verify mid-run draft exists and restores after reload
    expect(loadRunDraft(storage, "archive-test", "hash_v1", 777)?.length).toBe(2);
    const reloadedLoader = new ChunkLoader({
      fetcher: pack.fetcher,
      baseUrl: ".",
      retryDelaysMs: [],
    });
    const reloadedSession = new GameSession({
      loader: reloadedLoader,
      seed: 777,
      preferredLocale: "en",
      storage,
      now: () => 1_700_000_000_000,
    });
    const vRestored = await reloadedSession.init();
    expect(vRestored.hydrationStatus).toBe("restored");
    expect(vRestored.slides).toHaveLength(2);
    expect(vRestored.slides[1]?.choiceLabel).toBe("Step into the rift");

    // Mid-run locale switch live-retranslates prior slides & chronicle
    const vThaiMid = await reloadedSession.switchLocale("th");
    expect(vThaiMid.slides[1]?.title).toBe("ประตูมิติเปิดออก");
    expect(vThaiMid.slides[1]?.choiceLabel).toBe("ก้าวเข้าสู่รอยแยก");
    expect(vThaiMid.slides[1]?.summary).toBe("คุณข้ามมาด้วยสุขภาพ 70");
    expect(vThaiMid.slides[1]?.badge).toBe("อนาคต");
    expect(vThaiMid.chronicle[1]?.choiceLabel).toBe("ก้าวเข้าสู่รอยแยก");

    // Finish the run
    const vEnd = await reloadedSession.choose({ kind: "button", actionId: "claim" });
    expect(vEnd.isGameOver).toBe(true);
    expect(vEnd.slides).toHaveLength(4); // birth + s1_portal + s2_summit + ending
    expect(vEnd.slides[3]?.kind).toBe("ending");

    // Draft cleared, archive written WITHOUT prose or ?v= URLs
    expect(storage.getItem(getRunDraftKey("archive-test"))).toBeNull();
    const rawArchive = storage.getItem(getRunArchiveKey("archive-test")) ?? "";
    expect(rawArchive.length).toBeGreaterThan(0);
    expect(rawArchive).not.toContain("ประตูมิติเปิดออก");
    expect(rawArchive).not.toContain("The Portal Opens");
    expect(rawArchive).not.toContain("?v=");

    // Live ShareCardSnapshot matches structural contract
    const liveCard = toShareCardSnapshot(vEnd);
    expect(liveCard).not.toBeNull();
    expect(liveCard?.ending.title).toBe("เจ้าแห่งกาลเวลา");
    expect(liveCard?.slides).toHaveLength(4);

    // Open archived run from a fresh Title-screen ChunkLoader (only era1 initially loaded!)
    const titlePack = buildMultiChunkMockPack();
    const titleLoader = new ChunkLoader({
      fetcher: titlePack.fetcher,
      baseUrl: ".",
      retryDelaysMs: [],
    });
    await titleLoader.init("en");
    const archives = loadRunArchives(storage, "archive-test");
    const archive = findRunArchive(archives, { seed: 777, endingId: "end_victory" });
    expect(archive).not.toBeNull();
    if (!archive) throw new Error("Expected archive");

    // Project in English: lazily loads locales/en/era2.json (not chunks/era2.json!)
    const projectedEn = await projectArchivedRun(
      archive,
      titleLoader.getGlobalChunk(),
      titleLoader,
    );
    expect(titlePack.requestedUrls.some((u) => u.includes("locales/en/era2.json"))).toBe(true);
    expect(titlePack.requestedUrls.some((u) => u.includes("chunks/era2.json"))).toBe(false);
    expect(projectedEn.hasArchive).toBe(true);
    expect(projectedEn.hasSlides).toBe(true);
    expect(projectedEn.hasFullSnapshot).toBe(true);
    expect(projectedEn.ending.title).toBe("Master of Time");
    expect(projectedEn.ending.epilogue).toBe("You arrived with 70 health at age 24.");
    expect(projectedEn.slides[2]?.title).toBe("Future Summit");
    expect(projectedEn.slides[2]?.choiceLabel).toBe("Claim the beacon");
    expect(projectedEn.slides[2]?.summary).toBe("Victory in the future!");
    expect(projectedEn.stats.find((s) => s.id === "era")?.label).toBe("Future");

    // Extract era transitions deterministically
    const eraTransitions = extractStatTransitions(projectedEn.slides, "era");
    expect(eraTransitions.map((t) => t.toValue)).toEqual([1, 2]);

    // Switch Title-screen loader to Thai -> exact same archive re-projects live in Thai!
    await titleLoader.switchLocale("th", [titleLoader.getManifest().initialChunkId]);
    const projectedTh = await projectArchivedRun(
      archive,
      titleLoader.getGlobalChunk(),
      titleLoader,
    );
    expect(projectedTh.ending.title).toBe("เจ้าแห่งกาลเวลา");
    expect(projectedTh.slides[2]?.title).toBe("ยอดหอคอยอนาคต");
    expect(projectedTh.slides[2]?.choiceLabel).toBe("ยึดสัญญาณเวลา");
    expect(projectedTh.stats.find((s) => s.id === "era")?.label).toBe("อนาคต");
  });

  test("survives worldHash updates with fresh asset URLs and degrades removed chunks gracefully", async () => {
    const storage = new MemoryStorage();
    const packV1 = buildMultiChunkMockPack({ worldHash: "hash_v1", assetSha: "aaaaaaaaaaaa" });
    const loaderV1 = new ChunkLoader({ fetcher: packV1.fetcher, baseUrl: ".", retryDelaysMs: [] });
    const session = new GameSession({ loader: loaderV1, seed: 55, storage, now: () => 5000 });
    await session.init();
    await session.choose({ kind: "button", actionId: "jump" });
    await session.choose({ kind: "button", actionId: "claim" });

    // Redeploy pack v2: new worldHash, new asset sha256, and era2 removed!
    const packV2 = buildMultiChunkMockPack({
      worldHash: "hash_v2",
      assetSha: "bbbbbbbbbbbb",
      omitChunk2: true,
    });
    const loaderV2 = new ChunkLoader({ fetcher: packV2.fetcher, baseUrl: ".", retryDelaysMs: [] });
    await loaderV2.init("en");

    const archive = loadRunArchives(storage, "archive-test").runs[0];
    expect(archive).toBeDefined();
    if (!archive) throw new Error("Expected archive");
    const projected = await projectArchivedRun(archive, loaderV2.getGlobalChunk(), loaderV2);
    expect(projected.ending.bgUrl).toContain("v=bbbbbbbbbbbb");
    expect(projected.slides[1]?.bgUrl).toContain("v=bbbbbbbbbbbb");
    expect(projected.slides[1]?.title).toBe("The Portal Opens");
    // Removed era2 storylet degrades cleanly without throwing
    expect(projected.slides[2]?.title).toBe("s2_summit");
    expect(projected.slides[2]?.missingLocale).toBe(true);
  });

  test("projectMemorialRun synthesizes a locale-live card view for legacy MemorialEntry without archive", async () => {
    const pack = buildMultiChunkMockPack({ assetSha: "cccccccccccc" });
    const loader = new ChunkLoader({ fetcher: pack.fetcher, baseUrl: ".", retryDelaysMs: [] });
    await loader.init("th");

    const legacyEntry: MemorialEntry = {
      seed: 12345,
      endedAt: 9999,
      endingId: "end_victory",
      archetypeId: "arch_hero",
      topMilestoneIds: ["m_leap"],
      finalPhase: 3,
      finalTurn: 8,
      finalFocusTicks: 12,
      choiceTraceLength: 20,
      startAge: 20,
      finalAge: 28,
    };

    const view = await projectMemorialRun(legacyEntry, null, loader.getGlobalChunk(), loader);
    expect(view.hasArchive).toBe(false);
    expect(view.hasSlides).toBe(false);
    expect(view.hasFullSnapshot).toBe(false);
    expect(view.ending.title).toBe("เจ้าแห่งกาลเวลา");
    expect(view.ending.archetype?.title).toBe("วีรบุรุษข้ามเวลา");
    expect(view.ending.topMilestones).toEqual(["ก้าวข้ามกาลเวลา"]);
    expect(view.ending.bgUrl).toContain("v=cccccccccccc");
    expect(view.yearsTraveled).toBe(8);
  });
});
