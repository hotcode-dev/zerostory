import { describe, expect, test } from "bun:test";
import {
  type GlobalChunk,
  type IdentityPool,
  SCHEMA_VERSION,
  type WorldManifest,
} from "@zerostory/schema";
import { resolvePersonaView, rollPersonaIndices } from "../src/identity-resolver.ts";
import { createInitialState } from "../src/state-store.ts";

const POOL: IdentityPool = {
  schemaVersion: 1,
  countries: [
    {
      code: "TH",
      weight: 100,
      labels: { en: "Thailand", th: "ไทย" },
      names: { en: ["Alex"], th: ["อเล็กซ์"] },
      cities: { en: ["North", "South"], th: ["เหนือ", "ใต้"] },
      cityWeights: [75, 25],
    },
  ],
  jobs: {
    en: ["Programmer", "Rider"],
    th: ["โปรแกรมเมอร์", "ไรเดอร์"],
  },
  jobWeights: [20, 80],
  jobProfiles: [
    {
      id: "dev",
      initialFlags: ["flag_job_dev"],
      initialStats: { wealth: 50, health: -5 },
      initialAxes: { tech: 2 },
      activeFlag: "flag_job_dev",
      rarityLabel: { en: "Rare 20%", th: "หายาก 20%" },
    },
    {
      id: "rider",
      initialFlags: ["flag_job_rider"],
      initialStats: { wealth: 20, health: 5 },
      initialAxes: { tech: -1 },
      activeFlag: "flag_job_rider",
      rarityLabel: { en: "Common 80%", th: "ทั่วไป 80%" },
    },
  ],
};

const MANIFEST: WorldManifest = {
  schemaVersion: SCHEMA_VERSION,
  worldHash: "hash1",
  slug: "job-test",
  defaultLocale: "en",
  locales: ["en", "th"],
  chunkStrategy: "by_region",
  initialChunkId: "c1",
  allowFreeText: false,
  enableProseTokens: true,
  defaultSceneAspect: { width: 1, height: 1 },
  chunks: {
    c1: { chunkId: "c1", loadTrigger: { op: "cmp_phase", cmp: "gte", value: 1 }, prefetchNext: [] },
  },
  assets: {},
};

const GLOBAL: GlobalChunk = {
  schemaVersion: SCHEMA_VERSION,
  worldHash: "hash1",
  ticksPerPhase: 4,
  maxPhase: 4,
  stats: [
    { id: "wealth", labelKey: "stat.wealth", initial: 100, min: 0 },
    { id: "health", labelKey: "stat.health", initial: 50, min: 0, max: 100 },
  ],
  axes: [{ id: "tech", labelKey: "axis.tech", initial: 0, min: -10, max: 10 }],
  milestones: [],
  endings: [
    {
      id: "end_ok",
      priority: 1,
      category: "rescue",
      trigger: { op: "cmp_phase", cmp: "gte", value: 4 },
      titleKey: "e.t",
      epilogueKey: "e.e",
      bgTag: "bg_a",
    },
  ],
  fallbackEndingId: "end_ok",
  archetypes: [],
  globalStorylets: [],
};

describe("identity jobProfiles & career switching", () => {
  test("applies initialFlags, initialStats, initialAxes and computes demographic odds", () => {
    const devIndices = { countryIndex: 0, nameIndex: 0, cityIndex: 1, jobIndex: 0 };
    const state = createInitialState(GLOBAL, MANIFEST, 42, devIndices, POOL);
    expect(state.flags).toContain("flag_job_dev");
    expect(state.stats.wealth).toBe(150);
    expect(state.stats.health).toBe(45);
    expect(state.axes.tech).toBe(2);

    const view = resolvePersonaView(devIndices, POOL, "en", "en", state.flags);
    expect(view.job).toBe("Programmer");
    expect(view.jobId).toBe("dev");
    expect(view.jobChancePct).toBe(20);
    expect(view.cityChancePct).toBe(25);
    expect(view.rarityLabel).toBe("Rare 20%");
  });

  test("career switch via flag swap updates resolved persona job & badge", () => {
    const devIndices = { countryIndex: 0, nameIndex: 0, cityIndex: 0, jobIndex: 0 };
    const switched = resolvePersonaView(devIndices, POOL, "th", "en", ["flag_job_rider"]);
    expect(switched.job).toBe("ไรเดอร์");
    expect(switched.badge).toBe("ไรเดอร์");
    expect(switched.jobId).toBe("rider");
    expect(switched.jobChancePct).toBe(80);
  });

  test("rollPersonaIndices remains deterministic per seed", () => {
    const a = rollPersonaIndices(12345, POOL, "en");
    const b = rollPersonaIndices(12345, POOL, "en");
    expect(a).toEqual(b);
  });
});
