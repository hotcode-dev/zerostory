import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT_DIR = join(import.meta.dir, "..");
const GENERATOR = join(ROOT_DIR, "scripts", "setup_gh_issues.py");
const TEMPLATE_DIR = join(ROOT_DIR, ".github", "ISSUE_TEMPLATE");
const PYTHON = "python3";
const TARGET_REPO = "hotcode-dev/zerostory";

// Bun.YAML (Bun >= 1.2) parses YAML at runtime but is not declared in
// @types/bun yet; reach it through a typed handle so the file stays clean.
type YamlRuntime = { parse(text: string): unknown };
const YAML_RUNTIME = (Bun as unknown as { YAML?: YamlRuntime }).YAML;

function parseYaml(text: string): Record<string, unknown> {
  if (!YAML_RUNTIME) {
    throw new Error("Bun.YAML is unavailable (requires Bun >= 1.2)");
  }
  return YAML_RUNTIME.parse(text) as Record<string, unknown>;
}

// A form body item, e.g. { type: "textarea", id: "problem", ... }
type BodyOption = { label?: string; required?: boolean };
type BodyItem = {
  type?: string;
  id?: string;
  attributes?: {
    label?: string;
    description?: string;
    options?: BodyOption[];
  };
  validations?: { required?: boolean };
};

function bodyItems(doc: Record<string, unknown>): BodyItem[] {
  return (doc.body ?? []) as BodyItem[];
}

function bodyItem(doc: Record<string, unknown>, id: string): BodyItem | undefined {
  return bodyItems(doc).find((item) => item.id === id);
}

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

// Run the generator against an arbitrary target dir. --no-labels keeps the
// run hermetic: tests never call `gh` or touch the network.
function runGenerator(path: string, ...extraArgs: string[]) {
  const result = Bun.spawnSync({
    cmd: [PYTHON, GENERATOR, "--path", path, "--no-labels", ...extraArgs],
    cwd: ROOT_DIR,
    env: { ...process.env } as Record<string, string>,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode ?? -1,
    stdout: new TextDecoder().decode(result.stdout),
    stderr: new TextDecoder().decode(result.stderr),
  };
}

function templatePath(root: string, name: string): string {
  return join(root, ".github", "ISSUE_TEMPLATE", name);
}

function readTemplate(root: string, name: string): string {
  return readFileSync(templatePath(root, name), "utf8");
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("generator script (scripts/setup_gh_issues.py)", () => {
  it("exists and parses as valid Python without side effects", () => {
    expect(existsSync(GENERATOR)).toBe(true);
    // ast.parse validates syntax without emitting __pycache__ bytecode.
    const result = Bun.spawnSync({
      cmd: [
        PYTHON,
        "-c",
        "import ast, pathlib, sys; ast.parse(pathlib.Path(sys.argv[1]).read_text())",
        GENERATOR,
      ],
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode ?? -1).toBe(0);
  });

  it("creates all three templates from scratch in a fresh target", () => {
    const dir = makeTempDir("zf-gh-issues-fresh-");
    const run = runGenerator(dir);
    expect(run.code).toBe(0);

    for (const name of ["bug_report.yml", "feature_request.yml", "config.yml"]) {
      expect(existsSync(templatePath(dir, name))).toBe(true);
    }

    const bug = parseYaml(readTemplate(dir, "bug_report.yml"));
    expect(bug.labels).toEqual(["bug", "zerofactory"]);
    const feature = parseYaml(readTemplate(dir, "feature_request.yml"));
    expect(feature.labels).toEqual(["feature", "zerofactory"]);

    const config = parseYaml(readTemplate(dir, "config.yml"));
    expect(config.blank_issues_enabled).toBe(false);
    const links = (config.contact_links ?? []) as Array<Record<string, string>>;
    const discussions = links.find((link) => link.name === "GitHub Discussions");
    expect(discussions?.url).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/discussions$/);
  });

  it("regenerates config.yml repo-aware when --repo is given", () => {
    const dir = makeTempDir("zf-gh-issues-repo-");
    const run = runGenerator(dir, "--repo", TARGET_REPO);
    expect(run.code).toBe(0);

    const config = parseYaml(readTemplate(dir, "config.yml"));
    const links = (config.contact_links ?? []) as Array<Record<string, string>>;
    const discussions = links.find((link) => link.name === "GitHub Discussions");
    expect(discussions?.url).toBe(`https://github.com/${TARGET_REPO}/discussions`);
  });

  it("clobbers customized templates when align is not requested", () => {
    const dir = makeTempDir("zf-gh-issues-clobber-");
    mkdirSync(join(dir, ".github", "ISSUE_TEMPLATE"), { recursive: true });
    writeFileSync(
      templatePath(dir, "bug_report.yml"),
      'name: "Repo-customized bug form"\nlabels: ["bug"]\nbody: []\n',
    );

    const run = runGenerator(dir);
    expect(run.code).toBe(0);

    const bug = parseYaml(readTemplate(dir, "bug_report.yml"));
    expect(bug.name).toContain("Zero Factory");
    expect(bug.labels).toEqual(["bug", "zerofactory"]);
  });

  it("align mode preserves a customized template that carries the zerofactory label", () => {
    const dir = makeTempDir("zf-gh-issues-align-keep-");
    mkdirSync(join(dir, ".github", "ISSUE_TEMPLATE"), { recursive: true });
    const customized = [
      'name: "Repo-customized bug form"',
      'labels: ["bug", "zerofactory"]',
      "body: []",
      "",
    ].join("\n");
    writeFileSync(templatePath(dir, "bug_report.yml"), customized);
    // Stale config.yml must still be regenerated repo-aware in align mode.
    writeFileSync(templatePath(dir, "config.yml"), "blank_issues_enabled: true\n");

    const run = runGenerator(dir, "--align", "--repo", TARGET_REPO);
    expect(run.code).toBe(0);

    // The customized form keeps its repo-specific content.
    expect(readTemplate(dir, "bug_report.yml")).toBe(customized);
    // config.yml is always regenerated.
    const config = parseYaml(readTemplate(dir, "config.yml"));
    expect(config.blank_issues_enabled).toBe(false);
  });

  it("align mode rewrites templates that lack the zerofactory label", () => {
    const dir = makeTempDir("zf-gh-issues-align-rewrite-");
    mkdirSync(join(dir, ".github", "ISSUE_TEMPLATE"), { recursive: true });
    writeFileSync(
      templatePath(dir, "feature_request.yml"),
      'name: "Old feature form"\nlabels: ["feature"]\nbody: []\n',
    );

    const run = runGenerator(dir, "--align");
    expect(run.code).toBe(0);

    const feature = parseYaml(readTemplate(dir, "feature_request.yml"));
    expect(feature.name).toContain("Zero Factory");
    expect(feature.labels).toEqual(["feature", "zerofactory"]);
  });
});

describe("repository issue templates (.github/ISSUE_TEMPLATE)", () => {
  it("bug_report.yml is a Zero Factory bug form pre-labeled for triage", () => {
    expect(existsSync(templatePath(ROOT_DIR, "bug_report.yml"))).toBe(true);
    const doc = parseYaml(readTemplate(ROOT_DIR, "bug_report.yml"));

    expect(doc.labels).toEqual(["bug", "zerofactory"]);
    expect(doc.title).toBe("[Bug]: ");

    const problem = bodyItem(doc, "problem");
    expect(problem?.type).toBe("textarea");
    expect(problem?.validations?.required).toBe(true);

    const reproduction = bodyItem(doc, "reproduction");
    expect(reproduction?.type).toBe("textarea");
    expect(reproduction?.validations?.required).toBe(true);

    const expected = bodyItem(doc, "expected");
    expect(expected?.type).toBe("textarea");
    expect(expected?.validations?.required).toBe(true);

    const aiInvestigate = bodyItem(doc, "ai_investigate");
    expect(aiInvestigate?.type).toBe("checkboxes");
    const options = aiInvestigate?.attributes?.options ?? [];
    expect(options.length).toBeGreaterThan(0);
    expect(options.some((option) => (option.label ?? "").includes("Zero Factory AI"))).toBe(true);
  });

  it("feature_request.yml is a Zero Factory feature form pre-labeled for triage", () => {
    expect(existsSync(templatePath(ROOT_DIR, "feature_request.yml"))).toBe(true);
    const doc = parseYaml(readTemplate(ROOT_DIR, "feature_request.yml"));

    expect(doc.labels).toEqual(["feature", "zerofactory"]);
    expect(doc.title).toBe("[Feature]: ");

    for (const id of ["summary", "solution", "constraints"]) {
      const field = bodyItem(doc, id);
      expect(field?.type).toBe("textarea");
    }

    const aiInvestigate = bodyItem(doc, "ai_investigate");
    expect(aiInvestigate?.type).toBe("checkboxes");
    expect(
      (aiInvestigate?.attributes?.options ?? []).some((option) =>
        (option.label ?? "").includes("Zero Factory AI"),
      ),
    ).toBe(true);
  });

  it("config.yml disables blank issues and routes questions to Discussions", () => {
    expect(existsSync(templatePath(ROOT_DIR, "config.yml"))).toBe(true);
    const config = parseYaml(readTemplate(ROOT_DIR, "config.yml"));

    expect(config.blank_issues_enabled).toBe(false);
    const links = (config.contact_links ?? []) as Array<Record<string, string>>;
    const discussions = links.find((link) => link.name === "GitHub Discussions");
    expect(discussions).toBeDefined();
    // Repo-aware: generated from this repository's git origin.
    expect(discussions?.url).toBe(`https://github.com/${TARGET_REPO}/discussions`);
    expect(discussions?.about).toContain("Discussions");
  });
});
