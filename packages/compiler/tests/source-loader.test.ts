import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LegacyWorldError, buildChunkTrigger, loadWorldSource } from "../src/source-loader.ts";

const tempDirs: string[] = [];

function makeWorldDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "zs-src-"));
  tempDirs.push(dir);
  return dir;
}

function writeJson(base: string, rel: string, data: unknown): void {
  const full = join(base, rel);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, JSON.stringify(data, null, 2));
}

function baseWorldJson(overrides: Record<string, unknown> = {}) {
  return {
    sourceSchemaVersion: 3,
    slug: "test-world",
    title: "Test World",
    defaultLocale: "en",
    locales: ["en", "th"],
    ticksPerPhase: 3,
    maxPhase: 2,
    chunkStrategy: "by_phase",
    chunks: [{ id: "chunk_1" }, { id: "chunk_2" }],
    stats: [{ id: "hp", label: "Health", initial: 50, min: 0, max: 100 }],
    axes: [{ id: "resolve", label: "Resolve", initial: 0, min: -10, max: 10 }],
    endings: [
      {
        id: "win",
        title: "Win",
        epilogue: "You made it.",
        priority: 1,
        category: "rescue",
        bgTag: "bg_main",
        condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 1 },
      },
    ],
    fallbackEndingId: "win",
    archetypes: [{ id: "keeper", title: "Keeper", priority: 1 }],
    ...overrides,
  };
}

function storylet(id: string) {
  return {
    id,
    title: `Title ${id}`,
    body: `Body for ${id}`,
    bgTag: "bg_main",
    actions: [
      {
        id: "act",
        label: "Act",
        outcomeText: "Done",
        timeCost: 1,
        effects: [{ op: "stat_delta", stat: "hp", delta: -5 }],
      },
    ],
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("source-loader", () => {
  test("splits inline prose, populates provenance, and handles global chunk", () => {
    const dir = makeWorldDir();
    writeJson(dir, "world.json", baseWorldJson());
    writeJson(dir, "storylets/global/g1.json", storylet("g1"));
    writeJson(dir, "storylets/chunk_1/s1.json", storylet("s1"));
    writeJson(dir, "storylets/chunk_2/s2.json", storylet("s2"));
    writeJson(dir, "locales/th/global.json", { "ui.world_title": "โลกทดสอบ" });
    mkdirSync(join(dir, "assets/scenes"), { recursive: true });
    writeFileSync(
      join(dir, "assets/scenes/bg_main.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#000"/></svg>',
    );

    const loaded = loadWorldSource(dir);
    expect(loaded.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(loaded.bundle.globalChunk.globalStorylets).toHaveLength(1);
    expect(loaded.bundle.chunks.chunk_1?.storylets).toHaveLength(1);
    expect(loaded.bundle.locales.en?.chunk_1?.["storylet.s1.title"]).toBe("Title s1");
    expect(loaded.bundle.locales.en?.global?.["storylet.g1.title"]).toBe("Title g1");
    expect(loaded.provenance.get("storylet:s1")?.file).toBe("storylets/chunk_1/s1.json");
    expect(loaded.provenance.get("locale:storylet.s1.title")?.pointer).toBe("/title");
    expect(loaded.worldHash).toMatch(/^[a-f0-9]{12}$/);
    expect(loaded.bundle.manifest.defaultSceneAspect).toEqual({ width: 1, height: 1 });
  });

  test("throws LegacyWorldError when only recipe.json exists", () => {
    const dir = makeWorldDir();
    writeJson(dir, "recipe.json", { legacy: true });
    expect(() => loadWorldSource(dir)).toThrow(LegacyWorldError);
  });

  test("reports id !== filenameStem and defaultLocale overlay conflicts", () => {
    const dir = makeWorldDir();
    writeJson(dir, "world.json", baseWorldJson());
    writeJson(dir, "storylets/chunk_1/wrong_name.json", storylet("real_id"));
    writeJson(dir, "locales/en/global.json", { "ui.world_title": "Conflict" });

    const loaded = loadWorldSource(dir, { skipMedia: true });
    const codes = loaded.diagnostics.map((d) => d.code);
    expect(codes).toContain("STORYLET_ID_FILENAME_MISMATCH");
    expect(codes).toContain("LOCALE_DEFAULT_OVERLAY_CONFLICT");
  });

  test("reports scene asset stem collisions across extensions", () => {
    const dir = makeWorldDir();
    writeJson(dir, "world.json", baseWorldJson());
    mkdirSync(join(dir, "assets/scenes"), { recursive: true });
    writeFileSync(
      join(dir, "assets/scenes/bg_main.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#000"/></svg>',
    );
    const png = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.writeUInt32BE(13, 8);
    png.write("IHDR", 12, "ascii");
    png.writeUInt32BE(128, 16);
    png.writeUInt32BE(128, 20);
    writeFileSync(join(dir, "assets/scenes/bg_main.png"), png);

    const loaded = loadWorldSource(dir);
    expect(loaded.diagnostics.some((d) => d.code === "DUPLICATE_ASSET_TAG")).toBe(true);
  });

  test("buildChunkTrigger supports single, by_day, by_phase, and by_chapter", () => {
    expect(buildChunkTrigger("single", "main", 0)).toEqual({
      op: "cmp_phase",
      cmp: "gte",
      value: 1,
    });
    expect(buildChunkTrigger("by_day", "day_3", 2)).toEqual({
      op: "cmp_phase",
      cmp: "gte",
      value: 3,
    });
    expect(buildChunkTrigger("by_chapter", "act_2", 1)).toEqual({
      op: "has_flag",
      flag: "entered_act_2",
    });
  });

  test("compiles items, cast, unbounded stats, targetNpc, and merges cast pools after secondary locale overlays", () => {
    const dir = makeWorldDir();
    writeJson(
      dir,
      "world.json",
      baseWorldJson({
        maxItemActionsPerPhase: 3,
        stats: [
          { id: "hp", label: "Health", initial: 50, min: 0, max: 100 },
          { id: "money", label: "Money", initial: 100, min: 0 },
        ],
        items: [
          {
            id: "tea",
            label: "Hot Tea",
            description: "Warms the hands.",
            kind: "consumable",
            price: { stat: "money", amount: 20 },
            useEffects: [{ op: "stat_delta", stat: "hp", delta: 10 }],
          },
        ],
        cast: {
          maxCastSize: 6,
          maxSocialActionsPerPhase: 2,
          namePools: {
            keepers: { en: ["Arthur", "Bram"], th: ["อาเธอร์", "แบรม"] },
          },
          traitPool: { en: ["Calm", "Brave"], th: ["สงบ", "กล้าหาญ"] },
          templates: [
            {
              id: "mentor",
              category: "family",
              role: "Mentor",
              initialCount: 1,
              initialAffinity: 60,
              namePoolId: "keepers",
              traitCount: 1,
            },
          ],
          actions: [
            {
              id: "chat",
              label: "Chat",
              outcomeText: "You talk with {{npc.name}}.",
              categories: ["family"],
              cooldownPhases: 1,
              affinityDelta: 10,
              effects: [],
            },
          ],
        },
      }),
    );
    writeJson(dir, "storylets/chunk_1/s1.json", {
      ...storylet("s1"),
      targetNpc: { category: "family", pick: "highest_affinity" },
    });
    writeJson(dir, "locales/th/global.json", { "ui.world_title": "โลกทดสอบ" });

    const loaded = loadWorldSource(dir, { skipMedia: true });
    expect(loaded.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(loaded.bundle.manifest.schemaVersion).toBe(5);
    expect(loaded.bundle.globalChunk.schemaVersion).toBe(5);
    expect(loaded.bundle.globalChunk.maxItemActionsPerPhase).toBe(3);
    expect(loaded.bundle.globalChunk.stats.find((s) => s.id === "money")?.max).toBeUndefined();
    expect(loaded.bundle.globalChunk.items?.[0]?.descriptionKey).toBe("item.tea.desc");
    expect(loaded.bundle.globalChunk.cast?.namePoolSizes).toEqual({ keepers: 2 });
    expect(loaded.bundle.globalChunk.cast?.traitPoolSize).toBe(2);
    expect(loaded.bundle.chunks.chunk_1?.storylets[0]?.targetNpc?.category).toBe("family");

    // Secondary locale overlay must preserve its keys AND receive cast.pool.* / cast.trait.*
    expect(loaded.bundle.locales.th?.global?.["ui.world_title"]).toBe("โลกทดสอบ");
    expect(loaded.bundle.locales.th?.global?.["cast.pool.keepers.0"]).toBe("อาเธอร์");
    expect(loaded.bundle.locales.th?.global?.["cast.trait.1"]).toBe("กล้าหาญ");
    expect(loaded.bundle.locales.en?.global?.["item.tea.desc"]).toBe("Warms the hands.");
    expect(loaded.bundle.locales.en?.global?.["cast.role.mentor"]).toBe("Mentor");
    expect(loaded.bundle.locales.en?.global?.["cast.action.chat.label"]).toBe("Chat");
  });

  test("compiles v3->v5 labelRules, stampRules, hints, milestones[], focusLoop, theme, availableCondition, and useCondition with provenance", () => {
    const dir = makeWorldDir();
    writeJson(
      dir,
      "world.json",
      baseWorldJson({
        stats: [
          {
            id: "era",
            label: "Era",
            initial: 1,
            min: 1,
            max: 2,
            displayMode: "badge",
            labelRules: [
              {
                id: "era_1",
                condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 1 },
                label: "First Era",
              },
            ],
          },
          {
            id: "hp",
            label: "Health",
            initial: 50,
            initialRange: [40, 60],
            min: 0,
            max: 100,
          },
        ],
        milestones: [
          {
            id: "first_step",
            label: "First Step",
            era: "era_1",
            priority: 1,
            rare: true,
            hint: "Take the opening step.",
          },
        ],
        endings: [
          {
            id: "win",
            title: "Win",
            epilogue: "You made it.",
            hint: "Stay healthy.",
            priority: 1,
            category: "rescue",
            bgTag: "bg_main",
            condition: { op: "cmp", target: "stat", id: "hp", cmp: "gte", value: 1 },
          },
        ],
        archetypes: [
          { id: "keeper", title: "Keeper", priority: 1, secret: true, hint: "Secret path" },
        ],
        theme: {
          surface: "#F6F1E7",
          ink: "#1B1712",
          accent: "#9E3E16",
          secondary: "#1B5E63",
        },
        resultCard: {
          stampRules: [
            {
              id: "first_era_stamp",
              condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 1 },
              label: "Era I",
            },
          ],
        },
        focusLoop: {
          defaultFocusId: "rest",
          defaultInterruptChance: 0.3,
          minTicksBetweenInterrupts: 1,
          maxTicksWithoutInterrupt: 3,
          modes: [
            {
              id: "rest",
              label: "Rest",
              effects: [{ op: "stat_delta", stat: "hp", delta: 2 }],
              logTexts: ["Quiet afternoon.", "Gentle breeze."],
            },
          ],
        },
      }),
    );
    writeJson(dir, "storylets/chunk_1/s1.json", storylet("s1"));

    const loaded = loadWorldSource(dir, { skipMedia: true });
    expect(loaded.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    const g = loaded.bundle.globalChunk;
    const loc = loaded.bundle.locales.en?.global ?? {};
    expect(g.milestones).toHaveLength(1);
    expect(g.milestones[0]?.hintKey).toBe("m.first_step.hint");
    expect(g.endings[0]?.hintKey).toBe("ending.win.hint");
    expect(g.archetypes[0]?.hintKey).toBe("arch.keeper.hint");
    expect(g.archetypes[0]?.secret).toBe(true);
    expect(g.resultCard?.stampRules?.[0]?.labelKey).toBe("card.stamp.first_era_stamp");
    expect(g.focusLoop?.modes[0]?.labelKey).toBe("focus.rest.label");
    expect(g.focusLoop?.modes[0]?.logTextKeys).toEqual(["focus.rest.log.0", "focus.rest.log.1"]);
    expect(loc["stat.era.label.era_1"]).toBe("First Era");
    expect(loc["card.stamp.first_era_stamp"]).toBe("Era I");
    expect(loc["ending.win.hint"]).toBe("Stay healthy.");
    expect(loc["arch.keeper.hint"]).toBe("Secret path");
    expect(loc["m.first_step.hint"]).toBe("Take the opening step.");
    expect(loc["focus.rest.label"]).toBe("Rest");
    expect(loc["focus.rest.log.1"]).toBe("Gentle breeze.");
    expect(loaded.provenance.get("locale:focus.rest.log.1")?.pointer).toBe(
      "/focusLoop/modes/0/logTexts/1",
    );
  });

  test("merges optional locales/<lang>/global_storylets.json into locales.<lang>.global", () => {
    const dir = makeWorldDir();
    writeJson(dir, "world.json", baseWorldJson());
    writeJson(dir, "storylets/global/g1.json", storylet("g1"));
    writeJson(dir, "storylets/chunk_1/s1.json", storylet("s1"));
    writeJson(dir, "locales/th/global.json", { "ui.world_title": "โลกทดสอบ" });
    writeJson(dir, "locales/th/global_storylets.json", {
      "storylet.g1.title": "เหตุการณ์กลาง",
      "storylet.g1.body": "เนื้อหาเหตุการณ์กลาง",
    });

    const loaded = loadWorldSource(dir, { skipMedia: true });
    expect(loaded.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(loaded.bundle.locales.th?.global?.["ui.world_title"]).toBe("โลกทดสอบ");
    expect(loaded.bundle.locales.th?.global?.["storylet.g1.title"]).toBe("เหตุการณ์กลาง");
    expect(loaded.bundle.locales.th?.global_storylets).toBeUndefined();
  });

  test("compiles optional stat and axis descriptions with locale keys and provenance", () => {
    const dir = makeWorldDir();
    writeJson(
      dir,
      "world.json",
      baseWorldJson({
        stats: [
          {
            id: "hp",
            label: "Health",
            description: "Stamina left before collapse.",
            initial: 50,
            min: 0,
            max: 100,
          },
        ],
        axes: [
          {
            id: "resolve",
            label: "Resolve",
            description: "Steadiness under pressure.",
            initial: 0,
            min: -10,
            max: 10,
          },
        ],
      }),
    );
    writeJson(dir, "storylets/chunk_1/s1.json", storylet("s1"));

    const loaded = loadWorldSource(dir, { skipMedia: true });
    expect(loaded.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(loaded.bundle.globalChunk.stats[0]?.descriptionKey).toBe("stat.hp.desc");
    expect(loaded.bundle.globalChunk.axes[0]?.descriptionKey).toBe("axis.resolve.desc");
    expect(loaded.bundle.locales.en?.global?.["stat.hp.desc"]).toBe(
      "Stamina left before collapse.",
    );
    expect(loaded.bundle.locales.en?.global?.["axis.resolve.desc"]).toBe(
      "Steadiness under pressure.",
    );
    expect(loaded.provenance.get("locale:stat.hp.desc")?.pointer).toBe("/stats/0/description");
    expect(loaded.provenance.get("locale:axis.resolve.desc")?.pointer).toBe("/axes/0/description");
  });
});
