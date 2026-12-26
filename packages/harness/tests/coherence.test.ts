import { describe, expect, test } from "bun:test";
import type { CoherenceRule } from "@zerostory/schema";
import { SCHEMA_VERSION } from "@zerostory/schema";
import { type WorldBundleData, validateWorldStatic } from "../src/static-validator.ts";

function makeBundle(overrides?: Partial<WorldBundleData>): WorldBundleData {
  const manifest: WorldBundleData["manifest"] = {
    schemaVersion: SCHEMA_VERSION,
    worldHash: "abc123",
    slug: "coherence-test",
    defaultLocale: "en",
    locales: ["en"],
    chunkStrategy: "by_region",
    initialChunkId: "era_a",
    allowFreeText: false,
    enableProseTokens: false,
    defaultSceneAspect: { width: 1, height: 1 },
    chunks: {
      era_a: {
        chunkId: "era_a",
        loadTrigger: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 1 },
        prefetchNext: ["era_b"],
      },
      era_b: {
        chunkId: "era_b",
        loadTrigger: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 2 },
        prefetchNext: [],
      },
    },
    assets: {
      bg_a_town: {
        kind: "image",
        path: "assets/scenes/bg_a_town.svg",
        format: "svg",
        width: 512,
        height: 512,
        bytes: 100,
        sha256: "a".repeat(64),
      },
      bg_b_city: {
        kind: "image",
        path: "assets/scenes/bg_b_city.svg",
        format: "svg",
        width: 512,
        height: 512,
        bytes: 100,
        sha256: "b".repeat(64),
      },
      bg_rift: {
        kind: "image",
        path: "assets/scenes/bg_rift.svg",
        format: "svg",
        width: 512,
        height: 512,
        bytes: 100,
        sha256: "c".repeat(64),
      },
    },
  };

  return {
    manifest,
    globalChunk: {
      schemaVersion: SCHEMA_VERSION,
      worldHash: "abc123",
      ticksPerPhase: 4,
      maxPhase: 4,
      stats: [{ id: "era", labelKey: "stat.era", initial: 1, min: 1, max: 2 }],
      axes: [],
      milestones: [],
      endings: [
        {
          id: "end_done",
          priority: 1,
          category: "rescue",
          trigger: { op: "cmp_phase", cmp: "gte", value: 4 },
          titleKey: "ending.end_done.title",
          epilogueKey: "ending.end_done.epilogue",
          bgTag: "bg_rift",
        },
      ],
      fallbackEndingId: "end_done",
      archetypes: [],
      globalStorylets: [
        {
          id: "glob_leak",
          chunkId: "global",
          bgTag: "bg_b_city",
          isBeatCheckpoint: false,
          priority: 0,
          weight: 1,
          cooldownTurns: 0,
          repeatable: false,
          titleKey: "s.glob_leak.t",
          bodyKey: "s.glob_leak.b",
          actions: [
            {
              id: "act_ok",
              labelKey: "s.glob_leak.a.act_ok.l",
              outcomeTextKey: "s.glob_leak.a.act_ok.o",
              timeCost: 1,
              effects: [],
            },
          ],
        },
        {
          id: "glob_guarded",
          chunkId: "global",
          bgTag: "bg_b_city",
          condition: { op: "cmp", target: "stat", id: "era", cmp: "eq", value: 2 },
          isBeatCheckpoint: false,
          priority: 0,
          weight: 1,
          cooldownTurns: 0,
          repeatable: false,
          titleKey: "s.glob_guarded.t",
          bodyKey: "s.glob_guarded.b",
          actions: [
            {
              id: "act_ok",
              labelKey: "s.glob_guarded.a.act_ok.l",
              outcomeTextKey: "s.glob_guarded.a.act_ok.o",
              timeCost: 1,
              effects: [],
            },
          ],
        },
      ],
    },
    chunks: {
      era_a: {
        chunkId: "era_a",
        storylets: [
          {
            id: "a_cross_leak",
            chunkId: "era_a",
            bgTag: "bg_b_city",
            isBeatCheckpoint: false,
            priority: 0,
            weight: 1,
            cooldownTurns: 0,
            repeatable: false,
            titleKey: "s.a_cross_leak.t",
            bodyKey: "s.a_cross_leak.b",
            actions: [
              {
                id: "act_ok",
                labelKey: "s.a_cross_leak.a.act_ok.l",
                outcomeTextKey: "s.a_cross_leak.a.act_ok.o",
                timeCost: 1,
                effects: [],
              },
            ],
          },
        ],
      },
      era_b: {
        chunkId: "era_b",
        storylets: [
          {
            id: "b_ok",
            chunkId: "era_b",
            bgTag: "bg_b_city",
            isBeatCheckpoint: false,
            priority: 0,
            weight: 1,
            cooldownTurns: 0,
            repeatable: false,
            titleKey: "s.b_ok.t",
            bodyKey: "s.b_ok.b",
            actions: [
              {
                id: "act_ok",
                labelKey: "s.b_ok.a.act_ok.l",
                outcomeTextKey: "s.b_ok.a.act_ok.o",
                timeCost: 1,
                effects: [],
              },
            ],
          },
        ],
      },
    },
    locales: {
      en: {
        global: {
          "world.title": "Coherence Test",
          "stat.era": "Era",
          "ending.end_done.title": "Done",
          "ending.end_done.epilogue": "Done.",
          "s.glob_leak.t": "Leak",
          "s.glob_leak.b": "Leak body",
          "s.glob_leak.a.act_ok.l": "OK",
          "s.glob_leak.a.act_ok.o": "OK",
          "s.glob_guarded.t": "Guarded",
          "s.glob_guarded.b": "Guarded body",
          "s.glob_guarded.a.act_ok.l": "OK",
          "s.glob_guarded.a.act_ok.o": "OK",
        },
        era_a: {
          "s.a_cross_leak.t": "Cross",
          "s.a_cross_leak.b": "Cross body",
          "s.a_cross_leak.a.act_ok.l": "OK",
          "s.a_cross_leak.a.act_ok.o": "OK",
        },
        era_b: {
          "s.b_ok.t": "OK",
          "s.b_ok.b": "OK body",
          "s.b_ok.a.act_ok.l": "OK",
          "s.b_ok.a.act_ok.o": "OK",
        },
      },
    },
    ...overrides,
  };
}

describe("coherenceRules static validation", () => {
  const rules: CoherenceRule[] = [
    {
      id: "era_b_assets",
      bgTagPrefixes: ["bg_b_"],
      allowedChunks: ["era_b"],
      requireStatEquals: { stat: "era", value: 2 },
      severity: "error",
    },
  ];

  test("catches unguarded global era asset and cross-chunk asset leak", () => {
    const res = validateWorldStatic(makeBundle(), {
      minStoryletsPerChunk: 1,
      coherenceRules: rules,
    });
    const codes = res.diagnostics.map((d) => `${d.code}:${d.storyletId}`);
    expect(codes).toContain("COHERENCE_GLOBAL_ASSET_UNGUARDED:glob_leak");
    expect(codes).toContain("COHERENCE_ASSET_CHUNK_MISMATCH:a_cross_leak");
    expect(codes).not.toContain("COHERENCE_GLOBAL_ASSET_UNGUARDED:glob_guarded");
    expect(codes).not.toContain("COHERENCE_ASSET_CHUNK_MISMATCH:b_ok");
  });
});
