import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  type SimulationWorldConfig,
  type WorldBundleData,
  buildCoverageReportData,
  buildSimulationReport,
  generateCoverageReportHtml,
  loadWorldBundleFromDir,
  runMonteCarlo,
  runSimulation,
  validateWorldStatic,
} from "../src/index.ts";

const MINI_ISLAND_DIR = resolve(import.meta.dir, "../../engine/tests/fixtures/mini-island");

function loadMiniIslandBundle(): WorldBundleData {
  return loadWorldBundleFromDir(MINI_ISLAND_DIR);
}

describe("runSimulation", () => {
  test("matches a direct runMonteCarlo call and pins the 12-field summary", () => {
    const bundle = loadMiniIslandBundle();
    const { producerConsumerMap } = validateWorldStatic(bundle);

    const res = runSimulation(bundle, { title: "Mini Island" }, producerConsumerMap, {
      runs: 20,
      seed: 7,
    });
    const direct = runMonteCarlo(bundle, {
      totalRuns: 20,
      baseSeed: 7,
      producerConsumerMap,
    });
    expect(res.mc).toEqual(direct);
    expect(res.summary).toEqual({
      totalRuns: direct.totalRuns,
      strategies: direct.strategies,
      strategyBreakdown: direct.strategyBreakdown,
      winRate: direct.winRate,
      softLockCount: direct.softLockCount,
      avgTurns: direct.avgTurns,
      maxEndingShare: direct.maxEndingShare,
      unreachableNonSecretEndings: direct.unreachableNonSecretEndings,
      archetypeCoverage: direct.archetypeCoverage,
      milestoneCoverage: direct.milestoneCoverage,
      focusVisits: direct.focusVisits,
      bridgeBriefs: direct.bridgeBriefs,
    });
    // The summary is exactly the 12 shared fields — no extra or missing keys.
    expect(Object.keys(res.summary).sort()).toEqual(
      [
        "archetypeCoverage",
        "avgTurns",
        "bridgeBriefs",
        "focusVisits",
        "maxEndingShare",
        "milestoneCoverage",
        "softLockCount",
        "strategies",
        "strategyBreakdown",
        "totalRuns",
        "unreachableNonSecretEndings",
        "winRate",
      ].sort(),
    );
  });

  test("is deterministic for a fixed seed", () => {
    const bundle = loadMiniIslandBundle();
    const { producerConsumerMap } = validateWorldStatic(bundle);
    const world: SimulationWorldConfig = { title: "Mini Island" };
    const a = runSimulation(bundle, world, producerConsumerMap, { runs: 15, seed: 42 });
    const b = runSimulation(bundle, world, producerConsumerMap, { runs: 15, seed: 42 });
    expect(a.mc).toEqual(b.mc);
    expect(a.summary).toEqual(b.summary);
  });

  test("wires strategies, winRateBand tuple and maxEndingShare through qa config", () => {
    const bundle = loadMiniIslandBundle();
    const { producerConsumerMap } = validateWorldStatic(bundle);
    const world: SimulationWorldConfig = {
      title: "Mini Island",
      qa: { winRateBand: [0.2, 0.8], maxEndingShare: 0.5 },
    };
    const res = runSimulation(bundle, world, producerConsumerMap, {
      runs: 20,
      seed: 3,
      strategies: ["smart_human"],
    });
    const direct = runMonteCarlo(bundle, {
      totalRuns: 20,
      baseSeed: 3,
      strategies: ["smart_human"],
      winRateBand: { min: 0.2, max: 0.8 },
      maxEndingShare: 0.5,
      producerConsumerMap,
    });
    expect(res.mc).toEqual(direct);
    expect(res.summary.strategies).toEqual(["smart_human"]);
    expect(res.summary.strategyBreakdown.smart_human?.runs).toBe(20);
  });
});

describe("buildSimulationReport", () => {
  test("equals the shared report builders given the same 5-field input", () => {
    const bundle = loadMiniIslandBundle();
    const staticRes = validateWorldStatic(bundle);
    const world: SimulationWorldConfig = { title: "Mini Island" };
    const { mc } = runSimulation(bundle, world, staticRes.producerConsumerMap, {
      runs: 10,
      seed: 1,
    });

    const res = buildSimulationReport(
      bundle,
      world,
      staticRes.producerConsumerMap,
      mc,
      mc.diagnostics,
    );
    const input = {
      worldTitle: world.title,
      bundle,
      monteCarlo: mc,
      producerConsumerMap: staticRes.producerConsumerMap,
      diagnostics: mc.diagnostics,
    };
    expect(res.reportData).toEqual(buildCoverageReportData(input));
    expect(res.reportHtml).toBe(generateCoverageReportHtml(input));
  });

  test("passes the caller's diagnostics through, not mc.diagnostics", () => {
    const bundle = loadMiniIslandBundle();
    const staticRes = validateWorldStatic(bundle);
    const world: SimulationWorldConfig = { title: "Mini Island" };
    const { mc } = runSimulation(bundle, world, staticRes.producerConsumerMap, {
      runs: 10,
      seed: 1,
    });

    const custom = [...mc.diagnostics];
    const res = buildSimulationReport(bundle, world, staticRes.producerConsumerMap, mc, custom);
    expect(res.reportData.diagnostics).toEqual(custom);
    // Same builder input, different diagnostics -> reportData differs only by diagnostics.
    const other = buildSimulationReport(
      bundle,
      world,
      staticRes.producerConsumerMap,
      mc,
      mc.diagnostics.map((d) => ({ ...d, code: "X" })),
    );
    expect(res.reportData).not.toEqual(other.reportData);
    expect(other.reportData.diagnostics[0]?.code).toBe("X");
  });
});
