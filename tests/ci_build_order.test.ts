import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT_DIR = join(import.meta.dir, "..");
const CI_FILE = join(ROOT_DIR, ".github", "workflows", "ci.yml");
const PKG_FILE = join(ROOT_DIR, "package.json");

// Bun.YAML (Bun >= 1.2) parses YAML at runtime but is not declared in
// @types/bun yet; reach it through a typed handle so the file stays clean
// (same pattern as tests/issue_templates.test.ts).
type YamlRuntime = { parse(text: string): unknown };
const YAML_RUNTIME = (Bun as unknown as { YAML?: YamlRuntime }).YAML;

type WorkflowStep = { name?: string; run?: string; uses?: string };

function ciSteps(): WorkflowStep[] {
  if (!YAML_RUNTIME) {
    throw new Error("Bun.YAML is unavailable (requires Bun >= 1.2)");
  }
  const doc = YAML_RUNTIME.parse(readFileSync(CI_FILE, "utf8")) as {
    jobs?: { check?: { steps?: WorkflowStep[] } };
  };
  const steps = doc.jobs?.check?.steps;
  if (!Array.isArray(steps) || steps.length === 0) {
    throw new Error("ci.yml has no jobs.check.steps to verify");
  }
  return steps;
}

function runOf(steps: WorkflowStep[], name: string): string {
  return steps.find((step) => step.name === name)?.run ?? "";
}

// Producer-before-consumer sequence encoded by .zerofactory/precommit.sh
// (run_build + run_test): packages must be built before typecheck can
// resolve @zerostory/* types from dist, and the web-shell/world dist
// bundles must exist before the smoke/studio suites run. Reordering any
// of these re-breaks fresh CI runners (TS2307 / hard-thrown beforeAll).
const ORDERED_STEPS = [
  "Lint",
  "Build packages",
  "Typecheck",
  "Build web shell",
  "Build world bundles",
  "Run tests",
] as const;

describe("ci.yml build-before-consume ordering", () => {
  it("declares every ordering-relevant step", () => {
    const names = ciSteps().map((step) => step.name ?? "");
    for (const name of ORDERED_STEPS) {
      expect(names).toContain(name);
    }
  });

  it("orders producers before consumers (mirrors the precommit gate)", () => {
    const names = ciSteps().map((step) => step.name ?? "");
    let previous = -1;
    for (const name of ORDERED_STEPS) {
      const index = names.indexOf(name);
      expect(index).toBeGreaterThan(previous);
      previous = index;
    }
  });

  it("keeps the existing step commands verbatim", () => {
    const steps = ciSteps();
    expect(runOf(steps, "Lint")).toBe("bun run lint");
    expect(runOf(steps, "Build packages")).toBe("bun run build:packages");
    expect(runOf(steps, "Typecheck")).toBe("bun run typecheck");
    expect(runOf(steps, "Build web shell")).toBe("bun run build:web");
    // Review resolution (a): the test command stays `bun test`; the
    // acceptance-criterion grep pattern was fixed instead of the command.
    expect(runOf(steps, "Run tests")).toBe("bun test");
  });

  it("builds both world dist bundles consumed by the test fixtures", () => {
    const run = runOf(ciSteps(), "Build world bundles");
    expect(run).toContain("zerostory build worlds/lighthouse-test");
    expect(run).toContain("zerostory build worlds/island-7-days");
  });
});

describe("root package.json precommit chain", () => {
  it("chains lint -> build:packages -> typecheck -> build:web -> worlds -> test", () => {
    const pkg = JSON.parse(readFileSync(PKG_FILE, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const chain = pkg.scripts?.precommit ?? "";
    expect(chain).toBe(
      "bun run lint && bun run build:packages && bun run typecheck && " +
        "bun run build:web && bun run zerostory build worlds/lighthouse-test && " +
        "bun run zerostory build worlds/island-7-days && bun test",
    );
    // The latent defect class: typecheck/tests used to run before ANY
    // build step. Pin both ends of the chain explicitly.
    const segments = chain.split(" && ");
    expect(segments[0]).toBe("bun run lint");
    expect(segments[segments.length - 1]).toBe("bun test");
  });
});
