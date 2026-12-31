import type { BotStrategy, BridgeBrief, HarnessDiagnostic } from "@zerostory/schema";
import {
  type CollectibleCoverage,
  type MonteCarloReport,
  type StrategyBreakdown,
  runMonteCarlo,
} from "./monte-carlo.ts";
import {
  type CoverageReportData,
  buildCoverageReportData,
  generateCoverageReportHtml,
} from "./report-html.ts";
import type { ProducerConsumerMap, WorldBundleData } from "./static-validator.ts";

// Structural subset of the world config the simulation pipeline consumes.
export interface SimulationWorldConfig {
  title: string;
  qa?: {
    winRateBand?: readonly [number, number];
    maxEndingShare?: number;
  };
}

export interface SimulationOptions {
  runs: number;
  seed: number;
  strategies?: ReadonlyArray<BotStrategy>;
}

// The 12-field MC summary object shared by the CLI envelope and the studio
// simulate route; extend here when runMonteCarlo grows a summary field.
export interface SimulationSummary {
  totalRuns: number;
  strategies: BotStrategy[];
  strategyBreakdown: Record<string, StrategyBreakdown>;
  winRate: number;
  softLockCount: number;
  avgTurns: number;
  maxEndingShare: number;
  unreachableNonSecretEndings: string[];
  archetypeCoverage: Record<string, CollectibleCoverage>;
  milestoneCoverage: Record<string, CollectibleCoverage>;
  focusVisits: Record<string, number>;
  bridgeBriefs: BridgeBrief[];
}

export interface SimulationResult {
  mc: MonteCarloReport;
  summary: SimulationSummary;
}

export interface SimulationReportResult {
  reportData: CoverageReportData;
  reportHtml: string;
}

// Runs the Monte Carlo pass with the shared option wiring (winRateBand tuple
// -> { min, max }, maxEndingShare, producer/consumer map) and shapes the
// summary object. Callers own diagnostics capping and report file writing.
export function runSimulation(
  bundle: WorldBundleData,
  world: SimulationWorldConfig,
  producerConsumerMap: ProducerConsumerMap,
  options: SimulationOptions,
): SimulationResult {
  const winBand = world.qa?.winRateBand;
  const mc = runMonteCarlo(bundle, {
    totalRuns: options.runs,
    baseSeed: options.seed,
    strategies: options.strategies,
    winRateBand: winBand ? { min: winBand[0], max: winBand[1] } : undefined,
    maxEndingShare: world.qa?.maxEndingShare,
    producerConsumerMap,
  });
  return {
    mc,
    summary: {
      totalRuns: mc.totalRuns,
      strategies: mc.strategies,
      strategyBreakdown: mc.strategyBreakdown,
      winRate: mc.winRate,
      softLockCount: mc.softLockCount,
      avgTurns: mc.avgTurns,
      maxEndingShare: mc.maxEndingShare,
      unreachableNonSecretEndings: mc.unreachableNonSecretEndings,
      archetypeCoverage: mc.archetypeCoverage,
      milestoneCoverage: mc.milestoneCoverage,
      focusVisits: mc.focusVisits,
      bridgeBriefs: mc.bridgeBriefs,
    },
  };
}

// Builds the coverage report pair; callers own the diagnostics value (the CLI
// passes capped diagnostics, the studio route passes mc.diagnostics).
export function buildSimulationReport(
  bundle: WorldBundleData,
  world: SimulationWorldConfig,
  producerConsumerMap: ProducerConsumerMap,
  mc: MonteCarloReport,
  diagnostics: HarnessDiagnostic[],
): SimulationReportResult {
  const input = {
    worldTitle: world.title,
    bundle,
    monteCarlo: mc,
    producerConsumerMap,
    diagnostics,
  };
  return {
    reportData: buildCoverageReportData(input),
    reportHtml: generateCoverageReportHtml(input),
  };
}
