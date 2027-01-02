import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const CLI_ENTRY = join(REPO_ROOT, "packages/cli/src/cli.ts");
const tempDirs: string[] = [];

function makeTemp(prefix = "zs-cli-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: string[], cwd = REPO_ROOT) {
  const proc = Bun.spawnSync(["bun", "run", CLI_ENTRY, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode,
    stdout: proc.stdout.toString("utf8"),
    stderr: proc.stderr.toString("utf8"),
  };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("@zerostory/cli", () => {
  test("schema --json returns valid JSON Schema for single and all registries", () => {
    const res = runCli(["schema", "world", "--json"]);
    expect(res.exitCode).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      type?: string;
      properties?: Record<string, unknown>;
    };
    expect(parsed.type).toBe("object");
    expect(parsed.properties?.slug).toBeDefined();

    const allRes = runCli(["schema", "all", "--json"]);
    expect(allRes.exitCode).toBe(0);
    const all = JSON.parse(allRes.stdout) as Record<string, unknown>;
    expect(Object.keys(all)).toEqual(
      expect.arrayContaining([
        "world",
        "storylet",
        "locale",
        "identity",
        "manifest",
        "diagnostics",
      ]),
    );
  });

  test("init -> validate -> build works from /tmp with valid CliJsonEnvelope", () => {
    const tmp = makeTemp();
    const worldDir = join(tmp, "demo-world");

    const initRes = runCli(["init", worldDir, "--template", "minimal", "--json"], tmp);
    expect(initRes.exitCode).toBe(0);
    const initEnv = JSON.parse(initRes.stdout) as {
      ok: boolean;
      command: string;
      sourceSchemaVersion: number;
    };
    expect(initEnv.ok).toBe(true);
    expect(initEnv.sourceSchemaVersion).toBe(3);

    const valRes = runCli(["validate", worldDir, "--json"], tmp);
    expect(valRes.exitCode).toBe(0);
    const valEnv = JSON.parse(valRes.stdout) as {
      ok: boolean;
      worldHash: string;
      summary: { errorCount: number };
    };
    expect(valEnv.ok).toBe(true);
    expect(valEnv.worldHash).toMatch(/^[a-f0-9]{12}$/);
    expect(valEnv.summary.errorCount).toBe(0);

    const buildRes = runCli(["build", worldDir, "--json"], tmp);
    expect(buildRes.exitCode).toBe(0);
    expect(existsSync(join(worldDir, "dist/manifest.json"))).toBe(true);
  });

  test("exits 2 with valid JSON envelope on recipe.json-only legacy directory", () => {
    const legacyDir = makeTemp("zs-legacy-");
    writeFileSync(join(legacyDir, "recipe.json"), JSON.stringify({ slug: "old" }));

    const res = runCli(["validate", legacyDir, "--json"], tmpdir());
    expect(res.exitCode).toBe(2);
    const env = JSON.parse(res.stdout) as { ok: boolean; diagnostics: Array<{ code: string }> };
    expect(env.ok).toBe(false);
    expect(env.diagnostics[0]?.code).toBe("LEGACY_RECIPE_ONLY");
  });

  test("--limit truncates diagnostics while preserving pre-truncation summary counts", () => {
    const dir = makeTemp("zs-limit-");
    mkdirSync(join(dir, "storylets/c1"), { recursive: true });
    writeFileSync(
      join(dir, "world.json"),
      JSON.stringify({
        sourceSchemaVersion: 3,
        slug: "limit-test",
        defaultLocale: "en",
        locales: ["en"],
        title: "Limit Test",
        chunkStrategy: "single",
        ticksPerPhase: 2,
        maxPhase: 1,
        chunks: [{ id: "c1" }],
        stats: [{ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }],
        axes: [],
        endings: [
          {
            id: "e1",
            title: "End",
            epilogue: "Done",
            category: "rescue",
            condition: { op: "cmp_phase", cmp: "gte", value: 1 },
            priority: 1,
            bgTag: "missing_bg",
          },
        ],
        fallbackEndingId: "e1",
        archetypes: [{ id: "a1", title: "A1", priority: 1 }],
      }),
    );
    for (let i = 1; i <= 5; i++) {
      writeFileSync(
        join(dir, `storylets/c1/s${i}.json`),
        JSON.stringify({
          id: `s${i}`,
          bgTag: `missing_${i}`,
          title: `Title ${i}`,
          body: `Body ${i}`,
          actions: [{ id: "a", label: "Act", outcomeText: "Ok", timeCost: 1, effects: [] }],
        }),
      );
    }

    const res = runCli(["validate", dir, "--limit", "2", "--json"]);
    expect(res.exitCode).toBe(1);
    const env = JSON.parse(res.stdout) as {
      ok: boolean;
      diagnostics: unknown[];
      summary: { totalDiagnostics: number; truncated: boolean; errorCount: number };
    };
    expect(env.ok).toBe(false);
    expect(env.diagnostics).toHaveLength(2);
    expect(env.summary.truncated).toBe(true);
    expect(env.summary.totalDiagnostics).toBeGreaterThan(2);
    expect(env.summary.errorCount).toBeGreaterThan(0);
  });

  test("--only runs just the requested validation stages", () => {
    const dir = makeTemp("zs-only-");
    mkdirSync(join(dir, "storylets/c1"), { recursive: true });
    writeFileSync(
      join(dir, "world.json"),
      JSON.stringify({
        sourceSchemaVersion: 3,
        slug: "only-test",
        defaultLocale: "en",
        locales: ["en"],
        title: "Only Test",
        chunkStrategy: "single",
        ticksPerPhase: 2,
        maxPhase: 1,
        chunks: [{ id: "c1" }],
        stats: [{ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }],
        axes: [],
        endings: [
          {
            id: "e1",
            title: "End",
            epilogue: "Done",
            category: "rescue",
            condition: { op: "cmp_phase", cmp: "gte", value: 1 },
            priority: 1,
            bgTag: "missing_bg",
          },
        ],
        fallbackEndingId: "e1",
        archetypes: [{ id: "a1", title: "A1", priority: 1 }],
      }),
    );
    // s1/s2 carry identical title+body text -> DUPLICATE_STORYLET_TEXT from the dedup stage.
    for (let i = 1; i <= 5; i++) {
      writeFileSync(
        join(dir, `storylets/c1/s${i}.json`),
        JSON.stringify({
          id: `s${i}`,
          bgTag: `missing_bg_${i}`,
          ...(i <= 2
            ? { title: "The same old story", body: "Told twice, word for word." }
            : { title: `Title ${i}`, body: `Body ${i}` }),
          actions: [{ id: "a", label: "Act", outcomeText: "Ok", timeCost: 1, effects: [] }],
        }),
      );
    }

    const full = runCli(["validate", dir, "--json"]);
    expect(full.exitCode).toBe(1);
    const fullEnv = JSON.parse(full.stdout) as { diagnostics: Array<{ code: string }> };
    const fullCodes = new Set(fullEnv.diagnostics.map((d) => d.code));
    expect(fullCodes.has("DUPLICATE_STORYLET_TEXT")).toBe(true);
    expect(fullCodes.has("UNKNOWN_BG_TAG")).toBe(true);

    const onlyDedup = runCli(["validate", dir, "--only", "dedup", "--json"]);
    expect(onlyDedup.exitCode).toBe(0);
    const dedupEnv = JSON.parse(onlyDedup.stdout) as { diagnostics: Array<{ code: string }> };
    expect(dedupEnv.diagnostics.some((d) => d.code === "DUPLICATE_STORYLET_TEXT")).toBe(true);
    expect(dedupEnv.diagnostics.some((d) => d.code === "UNKNOWN_BG_TAG")).toBe(false);
  });

  test("skills install writes SKILL.md and bundled examples and skips conflicting files unless --force", () => {
    const destDir = makeTemp("zs-skill-");
    const first = runCli(["skills", "install", "--target", destDir, "--json"]);
    expect(first.exitCode).toBe(0);
    const skillPath = join(destDir, "SKILL.md");
    const examplePath = join(destDir, "examples", "siam-chronos-qa.md");
    expect(existsSync(skillPath)).toBe(true);
    expect(existsSync(examplePath)).toBe(true);

    writeFileSync(skillPath, "custom modified skill");
    const conflict = runCli(["skills", "install", "--target", destDir, "--json"]);
    expect(conflict.exitCode).toBe(0);
    const conflictEnv = JSON.parse(conflict.stdout) as {
      data: { skipped: string[] };
      diagnostics: Array<{ code: string }>;
    };
    expect(conflictEnv.data.skipped).toContain(skillPath);
    expect(conflictEnv.diagnostics.some((d) => d.code === "SKILL_CONFLICT_SKIPPED")).toBe(true);
    expect(readFileSync(skillPath, "utf8")).toBe("custom modified skill");

    const forced = runCli(["skills", "install", "--target", destDir, "--force", "--json"]);
    expect(forced.exitCode).toBe(0);
    expect(readFileSync(skillPath, "utf8")).toContain("ZeroStory World Authoring");
    expect(readFileSync(skillPath, "utf8")).toContain("Grill-Me / Plan Mode");
    expect(readFileSync(examplePath, "utf8")).toContain("siam-chronos");
  });

  test("generate sfx supports single-track flags, batch world.json mode, and exits 2 on invalid preset/missing config", () => {
    const tmp = makeTemp("zs-sfx-");
    const worldDir = join(tmp, "audio-world");
    expect(runCli(["init", worldDir, "--template", "minimal", "--json"], tmp).exitCode).toBe(0);

    // Missing config and no flags -> exit 2
    const missing = runCli(["generate", "sfx", worldDir, "--json"], tmp);
    expect(missing.exitCode).toBe(2);

    // Invalid preset -> exit 2
    const invalid = runCli(
      ["generate", "sfx", worldDir, "--preset", "laser_beam", "--tag", "fx", "--json"],
      tmp,
    );
    expect(invalid.exitCode).toBe(2);

    // Single-track mode -> exit 0
    const single = runCli(
      [
        "generate",
        "sfx",
        worldDir,
        "--preset",
        "click",
        "--tag",
        "ui_click",
        "--seed",
        "s1",
        "--loop=false",
        "--json",
      ],
      tmp,
    );
    expect(single.exitCode).toBe(0);
    expect(existsSync(join(worldDir, "assets/audio/ui_click.wav"))).toBe(true);

    // Batch mode via world.json audio.generator
    const worldPath = join(worldDir, "world.json");
    const world = JSON.parse(readFileSync(worldPath, "utf8")) as Record<string, unknown>;
    world.audio = {
      generator: {
        kind: "synth",
        seed: "batch-seed",
        sampleRate: 16000,
        tracks: [{ tag: "wind_bg", preset: "wind", durationSec: 0.3, loop: true }],
      },
    };
    writeFileSync(worldPath, JSON.stringify(world, null, 2));

    const batch = runCli(["generate", "sfx", worldDir, "--json"], tmp);
    expect(batch.exitCode).toBe(0);
    expect(existsSync(join(worldDir, "assets/audio/wind_bg.wav"))).toBe(true);
  });

  test("canonicalizes top-level symlinked worldDir in validate and build", () => {
    const tmp = makeTemp("zs-sym-cli-");
    const realWorld = join(tmp, "real-world");
    const linkedWorld = join(tmp, "demo-local");
    expect(runCli(["init", realWorld, "--template", "minimal", "--json"], tmp).exitCode).toBe(0);
    symlinkSync(realWorld, linkedWorld);

    const valRes = runCli(["validate", linkedWorld, "--json"], tmp);
    expect(valRes.exitCode).toBe(0);
    const valEnv = JSON.parse(valRes.stdout) as { ok: boolean; worldDir: string };
    expect(valEnv.ok).toBe(true);
    expect(valEnv.worldDir).toBe(realpathSync(realWorld));

    const buildRes = runCli(["build", linkedWorld, "--json"], tmp);
    expect(buildRes.exitCode).toBe(0);
    expect(existsSync(join(realWorld, "dist/manifest.json"))).toBe(true);
  });

  test("simulate emits the shared 12-field summary, caps traces, and writes report files", () => {
    const tmp = makeTemp("zs-sim-");
    const worldDir = join(tmp, "sim-world");
    expect(runCli(["init", worldDir, "--template", "minimal", "--json"], tmp).exitCode).toBe(0);

    const SUMMARY_KEYS = [
      "totalRuns",
      "strategies",
      "strategyBreakdown",
      "winRate",
      "softLockCount",
      "avgTurns",
      "maxEndingShare",
      "unreachableNonSecretEndings",
      "archetypeCoverage",
      "milestoneCoverage",
      "focusVisits",
      "bridgeBriefs",
    ];

    const res = runCli(
      [
        "simulate",
        worldDir,
        "--runs",
        "20",
        "--seed",
        "3",
        "--report",
        "--include-traces",
        "--max-traces",
        "1",
        "--json",
      ],
      tmp,
    );
    expect(res.exitCode).toBe(0);
    const env = JSON.parse(res.stdout) as {
      ok: boolean;
      data: Record<string, unknown> & {
        totalRuns: number;
        strategies: string[];
        strategyBreakdown: Record<string, { runs: number }>;
        sampleTraces?: unknown[];
        reportJsonPath?: string;
        reportHtmlPath?: string;
      };
    };
    expect(env.ok).toBe(true);
    expect(env.data.totalRuns).toBe(20);
    expect(Object.keys(env.data).sort()).toEqual(
      [...SUMMARY_KEYS, "sampleTraces", "reportJsonPath", "reportHtmlPath"].sort(),
    );
    expect(env.data.sampleTraces?.length).toBeLessThanOrEqual(1);
    expect(env.data.reportJsonPath).toBe(join(realpathSync(worldDir), "report.json"));
    expect(env.data.reportHtmlPath).toBe(join(realpathSync(worldDir), "report.html"));

    const reportJson = JSON.parse(readFileSync(join(worldDir, "report.json"), "utf8")) as {
      worldTitle: string;
      totalRuns: number;
    };
    expect(typeof reportJson.worldTitle).toBe("string");
    expect(reportJson.totalRuns).toBe(20);
    expect(readFileSync(join(worldDir, "report.html"), "utf8")).toContain("<html");

    // Single strategy pass-through + determinism for a fixed seed; without
    // --report/--include-traces the envelope carries exactly the 12 summary keys.
    const single = runCli(
      ["simulate", worldDir, "--runs", "20", "--seed", "3", "--strategy", "smart_human", "--json"],
      tmp,
    );
    expect(single.exitCode).toBe(0);
    const singleEnv = JSON.parse(single.stdout) as { data: Record<string, unknown> };
    expect(Object.keys(singleEnv.data).sort()).toEqual([...SUMMARY_KEYS].sort());
    expect(singleEnv.data.strategies).toEqual(["smart_human"]);
    expect(
      (singleEnv.data.strategyBreakdown as Record<string, { runs: number }>).smart_human?.runs,
    ).toBe(20);

    const singleAgain = runCli(
      ["simulate", worldDir, "--runs", "20", "--seed", "3", "--strategy", "smart_human", "--json"],
      tmp,
    );
    expect(JSON.parse(singleAgain.stdout)).toEqual(singleEnv);
  });

  test("generate characters emits per-profile results for both extra-profile branches and errors without a generator", () => {
    const tmp = makeTemp("zs-chars-");
    const worldDir = join(tmp, "char-world");
    expect(runCli(["init", worldDir, "--template", "minimal", "--json"], tmp).exitCode).toBe(0);
    const worldPath = join(worldDir, "world.json");
    const readWorld = () =>
      JSON.parse(readFileSync(worldPath, "utf8")) as Record<string, unknown> & {
        character?: Record<string, unknown>;
        characterProfiles?: Record<string, unknown>;
      };
    const writeWorld = (w: Record<string, unknown>) =>
      writeFileSync(worldPath, JSON.stringify(w, null, 2));

    const PROFILE = {
      generator: { kind: "dicebear", styleId: "open-peeps", seed: "s-a", variants: 1 },
    };
    const PROFILE_B = { generator: { kind: "dicebear", styleId: "dogs", seed: "s-b" } };
    const BASE = {
      generator: { kind: "dicebear", styleId: "notionists", seed: "mc-01", variants: 1 },
    };

    // Branch: no base generator, extra profiles carry generators -> data.profiles only.
    let w = readWorld();
    w.characterProfiles = { npc_a: PROFILE, npc_b: PROFILE_B };
    writeWorld(w);
    const extrasOnly = runCli(["generate", "characters", worldDir, "--json"], tmp);
    expect(extrasOnly.exitCode).toBe(0);
    const extrasEnv = JSON.parse(extrasOnly.stdout) as {
      ok: boolean;
      data: { profiles: Array<Record<string, unknown>> };
    };
    expect(extrasEnv.ok).toBe(true);
    expect(Object.keys(extrasEnv.data)).toEqual(["profiles"]);
    expect(extrasEnv.data.profiles.map((p) => p.profileId)).toEqual(["npc_a", "npc_b"]);
    for (const p of extrasEnv.data.profiles) {
      expect(existsSync(p.packManifestPath as string)).toBe(true);
      expect((p.generatedFiles as string[]).length).toBeGreaterThan(0);
    }

    // Branch: base generator + extra profiles -> base fields merged with profiles array.
    w = readWorld();
    w.character = BASE;
    w.characterProfiles = { npc_a: PROFILE };
    writeWorld(w);
    const withBase = runCli(["generate", "characters", worldDir, "--json"], tmp);
    expect(withBase.exitCode).toBe(0);
    const withBaseEnv = JSON.parse(withBase.stdout) as {
      ok: boolean;
      data: Record<string, unknown> & { profiles: Array<Record<string, unknown>> };
    };
    expect(withBaseEnv.ok).toBe(true);
    expect(existsSync(withBaseEnv.data.packManifestPath as string)).toBe(true);
    expect(withBaseEnv.data.outDir).toBeTruthy();
    expect(withBaseEnv.data.profiles.map((p) => p.profileId)).toEqual(["npc_a"]);
    expect(existsSync(withBaseEnv.data.profiles[0]?.packManifestPath as string)).toBe(true);

    // Branch: base generator only (no extra profiles) -> data is the base result, no profiles key.
    w = readWorld();
    w.characterProfiles = undefined;
    writeWorld(w);
    const baseOnly = runCli(["generate", "characters", worldDir, "--json"], tmp);
    expect(baseOnly.exitCode).toBe(0);
    const baseOnlyEnv = JSON.parse(baseOnly.stdout) as {
      ok: boolean;
      data: Record<string, unknown>;
    };
    expect(baseOnlyEnv.ok).toBe(true);
    expect(baseOnlyEnv.data.profiles).toBeUndefined();
    expect(existsSync(baseOnlyEnv.data.packManifestPath as string)).toBe(true);

    // Error path: no generator anywhere -> exit 2 with CLI_ERROR diagnostic.
    w = readWorld();
    w.character = undefined;
    writeWorld(w);
    const noGen = runCli(["generate", "characters", worldDir, "--json"], tmp);
    expect(noGen.exitCode).toBe(2);
    const noGenEnv = JSON.parse(noGen.stdout) as {
      ok: boolean;
      diagnostics: Array<{ code: string; message: string }>;
    };
    expect(noGenEnv.ok).toBe(false);
    expect(noGenEnv.diagnostics[0]?.code).toBe("CLI_ERROR");
    expect(noGenEnv.diagnostics[0]?.message).toContain("does not define character.generator");
  }, 120_000);

  test("init --with-web and init --template web scaffold production web starter cleanly", () => {
    const tmp = makeTemp("zs-web-cli-");
    const greenfield = join(tmp, "greenfield-game");

    const gfRes = runCli(
      ["init", greenfield, "--template", "minimal", "--with-web", "--json"],
      tmp,
    );
    expect(gfRes.exitCode).toBe(0);
    const gfEnv = JSON.parse(gfRes.stdout) as { ok: boolean; data: { withWeb: boolean } };
    expect(gfEnv.ok).toBe(true);
    expect(gfEnv.data.withWeb).toBe(true);
    expect(existsSync(join(greenfield, "world.json"))).toBe(true);
    expect(existsSync(join(greenfield, "vite.config.ts"))).toBe(true);
    expect(existsSync(join(greenfield, "wrangler.toml"))).toBe(true);
    expect(existsSync(join(greenfield, "web/src/App.svelte"))).toBe(true);

    // Greenfield world still validates & builds cleanly alongside web starter
    expect(runCli(["validate", greenfield, "--json"], tmp).exitCode).toBe(0);
    expect(runCli(["build", greenfield, "--json"], tmp).exitCode).toBe(0);

    // Adding web starter onto an existing world via --template web
    const existing = join(tmp, "existing-world");
    expect(runCli(["init", existing, "--template", "minimal", "--json"], tmp).exitCode).toBe(0);
    const addWeb = runCli(["init", existing, "--template", "web", "--json"], tmp);
    expect(addWeb.exitCode).toBe(0);
    const addEnv = JSON.parse(addWeb.stdout) as {
      ok: boolean;
      data: { template: string; slug: string };
    };
    expect(addEnv.ok).toBe(true);
    expect(addEnv.data.template).toBe("web");
    expect(addEnv.data.slug).toBe("existing-world");
    expect(existsSync(join(existing, "web/src/lib/card-renderer.ts"))).toBe(true);

    // Non-destructive guard without --force
    const retryNoForce = runCli(["init", existing, "--template", "web", "--json"], tmp);
    expect(retryNoForce.exitCode).toBe(2);
    const retryForce = runCli(["init", existing, "--template", "web", "--force", "--json"], tmp);
    expect(retryForce.exitCode).toBe(0);
  }, 60_000);
});
