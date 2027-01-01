import { afterAll, describe, expect, it } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT_DIR = join(import.meta.dir, "..");
const SCRIPT = join(ROOT_DIR, ".zerofactory", "prestart.sh");
const BASH = Bun.which("bash") ?? "/bin/bash";

// Fake bun stub: deterministic offline stand-in for the real runtime.
// `bun --version` -> fixed version; `bun install` -> creates node_modules
// (or fails when FAKE_BUN_INSTALL_FAIL=1, emitting a stderr diagnostic
// unless FAKE_BUN_QUIET_FAIL=1 silences it); `bun x <anything>` -> success
// (or fails when FAKE_BUN_BASELINE_FAIL=1, emitting a file-naming stdout
// diagnostic like real biome); `bun run <anything>` -> logs the call (or
// fails when FAKE_BUN_BUILD_FAIL=1, emitting a tsc-style stdout diagnostic).
const BUN_STUB = [
  "#!/usr/bin/env bash",
  'case "$1" in',
  '  --version) echo "9.9.9-fake";;',
  "  install)",
  '    if [ "${FAKE_BUN_INSTALL_FAIL:-0}" = "1" ]; then',
  '      if [ "${FAKE_BUN_QUIET_FAIL:-0}" != "1" ]; then',
  '        echo "fake bun: simulated install failure" >&2',
  "      fi",
  "      exit 1",
  "    fi",
  "    mkdir -p node_modules;;",
  "  x)",
  '    if [ "${FAKE_BUN_BASELINE_FAIL:-0}" = "1" ]; then',
  '      echo "fake biome: src/bad.ts:1:1 lint/complexity error"',
  "      exit 1",
  "    fi;;",
  "  run)",
  '    echo run >>"${FAKE_BUN_LOG:-/dev/null}";',
  '    if [ "${FAKE_BUN_BUILD_FAIL:-0}" = "1" ]; then',
  '      echo "fake tsc error TS2304: Cannot find name nope"',
  "      exit 1",
  "    fi;;",
  "esac",
  "exit 0",
  "",
].join("\n");

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeBunStub(file: string): void {
  writeFileSync(file, BUN_STUB);
  chmodSync(file, 0o755);
}

// Minimal non-git repo: exercises the script's graceful git-absent probes
// and keeps fixture runs hermetic (no network, no git identity needed).
function makeFixture(): string {
  const dir = makeTempDir("zf-prestart-fixture-");
  writeFileSync(
    join(dir, "package.json"),
    '{ "name": "fixture", "version": "0.0.0", "private": true }\n',
  );
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n");
  mkdirSync(join(dir, ".zerofactory"), { recursive: true });
  cpSync(SCRIPT, join(dir, ".zerofactory", "prestart.sh"));
  return dir;
}

// The script resolves ROOT_DIR from BASH_SOURCE, so fixture runs must
// execute the fixture's copy -- not the repo's -- to target the fixture.
function fixtureScript(dir: string): string {
  return join(dir, ".zerofactory", "prestart.sh");
}

type RunOpts = { cwd?: string; env?: Record<string, string>; script?: string };

function runScript(opts: RunOpts = {}) {
  const result = Bun.spawnSync({
    cmd: [BASH, opts.script ?? SCRIPT],
    cwd: opts.cwd ?? ROOT_DIR,
    env: opts.env ?? ({ ...process.env } as Record<string, string>),
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode ?? -1,
    stdout: new TextDecoder().decode(result.stdout),
    stderr: new TextDecoder().decode(result.stderr),
  };
}

function gitOutput(...args: string[]): string {
  const result = Bun.spawnSync({
    cmd: ["git", "-C", ROOT_DIR, ...args],
    stdout: "pipe",
    stderr: "pipe",
  });
  return new TextDecoder().decode(result.stdout).trim();
}

// Hermetic git runner for fixture repos: neutralize host global/system git
// config (commit.gpgsign, core.hooksPath, templates, defaultBranch, ...) so
// fixture commits/merges cannot fail for host-config reasons unrelated to
// the state under test. Per-repo identity is set by the caller.
function gitIn(dir: string, ...args: string[]) {
  const result = Bun.spawnSync({
    cmd: [
      "git",
      "-C",
      dir,
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    env: {
      ...(process.env as Record<string, string>),
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode ?? -1,
    stdout: new TextDecoder().decode(result.stdout),
    stderr: new TextDecoder().decode(result.stderr),
  };
}

// Repo fixture frozen mid-merge: unmerged index entries (the dispatcher
// pull-latest-main conflict state the guard must detect) + a copy of the
// script under test. Built entirely through gitIn() so it is hermetic.
function makeConflictFixture(): string {
  const dir = makeTempDir("zf-prestart-conflict-");
  writeFileSync(
    join(dir, "package.json"),
    '{ "name": "fixture", "version": "0.0.0", "private": true }\n',
  );
  writeFileSync(join(dir, ".gitignore"), "node_modules/\n");
  mkdirSync(join(dir, ".zerofactory"), { recursive: true });
  cpSync(SCRIPT, join(dir, ".zerofactory", "prestart.sh"));

  expect(gitIn(dir, "init", "-q").code).toBe(0);
  // Default branch name is whatever git init picked on this host (never
  // assume master/main): capture it while HEAD is still unborn. symbolic-ref
  // works on unborn HEAD across git versions (no >=2.22 requirement).
  const branch = gitIn(dir, "symbolic-ref", "--short", "HEAD").stdout.trim();
  expect(branch).not.toBe("");
  gitIn(dir, "config", "user.name", "ZF Fixture");
  gitIn(dir, "config", "user.email", "fixture@zerofactory.local");

  mkdirSync(join(dir, "pkg", "src"), { recursive: true });
  const file = join(dir, "pkg", "src", "file.ts");
  writeFileSync(file, "export const v = 1;\n");
  expect(gitIn(dir, "add", ".").code).toBe(0);
  expect(gitIn(dir, "commit", "-qm", "base").code).toBe(0);

  expect(gitIn(dir, "checkout", "-qb", "side").code).toBe(0);
  writeFileSync(file, "export const v = 2;\n");
  expect(gitIn(dir, "commit", "-qam", "side").code).toBe(0);

  expect(gitIn(dir, "checkout", "-q", branch).code).toBe(0);
  writeFileSync(file, "export const v = 3;\n");
  expect(gitIn(dir, "commit", "-qam", "main side").code).toBe(0);

  // The merge must conflict: a non-zero exit is the point (spec Assumption 9).
  expect(gitIn(dir, "merge", "side").code).not.toBe(0);
  expect(gitIn(dir, "ls-files", "-u").stdout).toContain("pkg/src/file.ts");
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("prestart.sh metadata", () => {
  it("exists and is executable", () => {
    expect(existsSync(SCRIPT)).toBe(true);
    expect(statSync(SCRIPT).mode & 0o111).not.toBe(0);
  });

  it("passes the bash syntax check", () => {
    const result = Bun.spawnSync({
      cmd: [BASH, "-n", SCRIPT],
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode ?? -1).toBe(0);
  });
});

describe("warm run in this worktree", () => {
  // Each prestart.sh warm run takes ~5s on slow hosts (full biome + build
  // probes); two consecutive runs plus git probes exceed bun's 5s default.
  it("exits 0, prints the contract block, and stays idempotent + git-clean", () => {
    const before = gitOutput("status", "--porcelain");
    const branch = gitOutput("rev-parse", "--abbrev-ref", "HEAD");
    const head = gitOutput("rev-parse", "--short", "HEAD");
    const env = {
      ...process.env,
      ZEROFACTORY_TASK_ID: "zf-test-task",
      ZEROFACTORY_BOARD_SLUG: "hotcode-dev-zerostory",
    } as Record<string, string>;

    const first = runScript({ env });
    expect(first.code).toBe(0);
    expect(first.stdout.length).toBeLessThan(1500); // compact context block
    expect(first.stdout.length).toBeLessThan(4000); // dispatcher injection cap
    expect(first.stdout).toContain(ROOT_DIR);
    expect(first.stdout).toContain("zf-test-task");
    expect(first.stdout).toContain("hotcode-dev-zerostory");
    expect(first.stdout).toContain(branch);
    expect(first.stdout).toContain(head);
    expect(first.stdout).toContain("bun ");
    expect(first.stdout).toContain("deps");
    expect(first.stdout).toContain("build");
    expect(first.stdout).toContain("baseline");
    expect(first.stdout).toContain("bun run precommit");
    expect(first.stdout).toContain("bun test");
    expect(first.stdout).toContain("build:packages");

    // Idempotent: a second run behaves identically and writes nothing.
    const second = runScript({ env });
    expect(second.code).toBe(0);
    expect(second.stdout).toBe(first.stdout);

    expect(gitOutput("status", "--porcelain")).toBe(before);
  }, 60_000);
});

describe("hard block when the runtime is missing", () => {
  it("exits 78 with a hard-block message when bun is unresolvable", () => {
    const fakeHome = makeTempDir("zf-prestart-nohome-");
    const run = runScript({
      env: { PATH: "/usr/bin:/bin", HOME: fakeHome },
    });
    expect(run.code).toBe(78);
    expect(run.stderr).toContain("HARD BLOCK");
    expect(run.stderr).toContain("bun");
    expect(run.stdout).toBe("");
  });
});

describe("fixture runs (hermetic, fake bun)", () => {
  it("hydrates via bun install, exits 0, and skips hydration when present", () => {
    const dir = makeFixture();
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
    } as Record<string, string>;

    const first = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(first.code).toBe(0);
    expect(first.stdout).toContain("9.9.9-fake");
    expect(first.stdout).toContain("installed (bun install --frozen-lockfile)");
    expect(first.stdout).toContain("built (bun run build:packages)");
    expect(first.stdout).toContain("biome check OK");
    expect(existsSync(join(dir, "node_modules"))).toBe(true);

    const second = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(second.code).toBe(0);
    expect(second.stdout).toContain("already hydrated");
  });

  it("exits 1 with a warning when dependency hydration fails", () => {
    const dir = makeFixture();
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_INSTALL_FAIL: "1",
    } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("WARNING");
    expect(run.stdout).toContain("FAILED");
    expect(run.stdout).toContain("skipped (node_modules not hydrated)");
    // Error tail: the step's diagnostic rides inline on stderr (the worker
    // sees WHAT failed), and stdout stays free of it -- stderr-only routing,
    // no leaked output, git-clean (no log files written).
    expect(run.stderr).toContain("  | fake bun: simulated install failure");
    expect(run.stdout).not.toContain("fake bun");
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
  });

  it("exits 1 when the baseline check fails", () => {
    const dir = makeFixture();
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_BASELINE_FAIL: "1",
    } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("WARNING");
    expect(run.stdout).toContain("already hydrated");
    expect(run.stdout).toContain("biome check reported issues");
    // The tail names the offending files -- the baseline warning alone did
    // not reveal which file failed biome (board-memory confusion).
    expect(run.stderr).toContain("  | fake biome: src/bad.ts:1:1 lint/complexity error");
    expect(run.stdout).not.toContain("fake biome");
  });

  it("falls back to $HOME/.bun/bin/bun when bun is not on PATH", () => {
    const dir = makeFixture();
    const fakeHome = makeTempDir("zf-prestart-home-");
    mkdirSync(join(fakeHome, ".bun", "bin"), { recursive: true });
    writeBunStub(join(fakeHome, ".bun", "bin", "bun"));
    const env = { PATH: "/usr/bin:/bin", HOME: fakeHome } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("9.9.9-fake");
    expect(run.stdout).toContain("installed (bun install --frozen-lockfile)");
  });

  it("exits 1 when the workspace build fails", () => {
    const dir = makeFixture();
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_BUILD_FAIL: "1",
    } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("WARNING");
    expect(run.stdout).toContain("FAILED");
    // Error tail: the tsc-style diagnostic surfaces on stderr; stdout stays
    // clean (stderr-only routing).
    expect(run.stderr).toContain("  | fake tsc error TS2304: Cannot find name nope");
    expect(run.stdout).not.toContain("fake tsc");
  });

  it("emits no error tail when a failing step produces no output", () => {
    const dir = makeFixture();
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_INSTALL_FAIL: "1",
      FAKE_BUN_QUIET_FAIL: "1",
    } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("WARNING");
    expect(run.stdout).toContain("FAILED");
    // Silent failure: the err_tail empty-capture guard suppresses the tail
    // entirely -- no `  | ` line, no stray blank detail line.
    expect(run.stderr).not.toContain("  | ");
  });

  it("skips the build when all dist markers exist and inputs are fresh", () => {
    const dir = makeFixture();
    for (const marker of [
      "packages/schema/dist/index.d.ts",
      "packages/engine/dist/index.d.ts",
      "packages/harness/dist/index.d.ts",
      "packages/compiler/dist/index.d.ts",
      "apps/studio/dist/server/index.d.ts",
      "packages/cli/dist/cli.js",
    ]) {
      mkdirSync(join(dir, marker, ".."), { recursive: true });
      writeFileSync(join(dir, marker), "");
    }
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const log = join(dir, "bun-calls.log");
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_LOG: log,
    } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("up to date");
    // The build must not have been invoked at all.
    expect(existsSync(log)).toBe(false);
  });

  it("rebuilds when a build input is newer than the dist markers", () => {
    const dir = makeFixture();
    for (const marker of [
      "packages/schema/dist/index.d.ts",
      "packages/engine/dist/index.d.ts",
      "packages/harness/dist/index.d.ts",
      "packages/compiler/dist/index.d.ts",
      "apps/studio/dist/server/index.d.ts",
      "packages/cli/dist/cli.js",
    ]) {
      mkdirSync(join(dir, marker, ".."), { recursive: true });
      const markerPath = join(dir, marker);
      writeFileSync(markerPath, "");
      // Back-to-back writes can share an identical mtime on ext4, and the
      // script's staleness probe uses `find -newer` (strictly greater).
      // Rewind the markers 60s into the past so the input write below is
      // deterministically newer — no clock/granularity dependence.
      const past = new Date(Date.now() - 60000);
      utimesSync(markerPath, past, past);
    }
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const log = join(dir, "bun-calls.log");
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_LOG: log,
    } as Record<string, string>;

    // A build input newer than the markers must trigger the build.
    mkdirSync(join(dir, "packages", "schema", "src"), { recursive: true });
    writeFileSync(join(dir, "packages", "schema", "src", "probe.ts"), "export {};\n");

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("built (bun run build:packages)");
    expect(existsSync(log)).toBe(true);
  });
});

describe("merge-conflict guard (unmerged index entries)", () => {
  it("exits 1 with a single conflict notice and no build/baseline warnings", () => {
    const dir = makeConflictFixture();
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const log = join(dir, "bun-calls.log");
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_LOG: log,
    } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(1);
    // Exactly one notice: the CONFLICT line plus each conflicted path once.
    expect(run.stdout).toContain("CONFLICT:");
    expect(run.stdout).toContain("pkg/src/file.ts");
    expect(run.stdout.split("pkg/src/file.ts").length - 1).toBe(1);
    // Zero WARNING noise -- the point is one clear reason, not two alarming
    // phase failures that obscure the real state.
    expect(`${run.stdout}\n${run.stderr}`).not.toContain("WARNING");
    // No phase ran: the build was never invoked (stub `run` branch logs) and
    // hydration never ran (no node_modules).
    expect(existsSync(log)).toBe(false);
    expect(existsSync(join(dir, "node_modules"))).toBe(false);
    // Sanity pin: the fixture genuinely has unmerged entries.
    expect(gitIn(dir, "ls-files", "-u").stdout).not.toBe("");
  }, 30_000);

  it("shows the conflict notice instead of the exit-78 hard block when bun is missing", () => {
    // Precedence pin: the guard runs before bun resolution, so a conflicted
    // worktree is never hard-blocked before the worker sees the notice
    // (resolving conflicts needs only git).
    const dir = makeConflictFixture();
    const run = runScript({
      cwd: dir,
      script: fixtureScript(dir),
      env: {
        PATH: "/usr/bin:/bin",
        HOME: makeTempDir("zf-prestart-home-"),
      },
    });
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("CONFLICT:");
    expect(run.stdout).toContain("pkg/src/file.ts");
    expect(run.stderr).not.toContain("HARD BLOCK");
  }, 30_000);

  it("proceeds normally once the conflicts are resolved", () => {
    const dir = makeConflictFixture();
    // Resolve the in-progress merge the way a worker would.
    expect(gitIn(dir, "merge", "--abort").code).toBe(0);
    const binDir = join(dir, "bin");
    mkdirSync(binDir, { recursive: true });
    writeBunStub(join(binDir, "bun"));
    const log = join(dir, "bun-calls.log");
    const env = {
      PATH: `${binDir}:/usr/bin:/bin`,
      HOME: makeTempDir("zf-prestart-home-"),
      FAKE_BUN_LOG: log,
    } as Record<string, string>;

    const run = runScript({ cwd: dir, script: fixtureScript(dir), env });
    expect(run.code).toBe(0);
    expect(run.stdout).not.toContain("CONFLICT:");
    // Guard is a no-op on the clean path: phases run, build invoked.
    expect(existsSync(log)).toBe(true);
    expect(run.stdout).toContain("built (bun run build:packages)");
  }, 30_000);
});
