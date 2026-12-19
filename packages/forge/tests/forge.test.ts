import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PipelineEvent, WorldRecipe } from "@zerostory/schema";
import {
  CheckpointStore,
  ForgeAbortedError,
  LlmClient,
  PROMPT_VERSION,
  computeStage1Hash,
  computeStage2Hash,
  computeStage3Hash,
  computeStage5Hash,
  exportStaticWorld,
  inspectForgeProgress,
  loadLocalScenePack,
  renderProceduralVectorScene,
  runForgePipeline,
  sanitizeSvg,
  translateLocaleChunk,
} from "../src/index.ts";
import { type MockLlmServerHandle, startMockLlmServer } from "./mock-llm.ts";

const DIST_SHELL_DIR = resolve(import.meta.dir, "../../../apps/web/dist-shell");

function makeTestRecipe(): WorldRecipe {
  return {
    slug: "test-island",
    title: "Test Island Survival",
    themePrompt: "Survive 2 days on a deserted island.",
    locales: ["en", "th"],
    chunkStrategy: "by_day",
    ticksPerPhase: 12,
    maxPhase: 2,
    targetStorylets: 10,
    targetEndings: 2,
    stats: [
      { id: "health", labelEn: "Health", initial: 80, min: 0, max: 100 },
      { id: "hydration", labelEn: "Hydration", initial: 70, min: 0, max: 100 },
    ],
    axes: [{ id: "cautious_bold", labelEn: "Boldness", initial: 0, min: -100, max: 100 }],
    svgPalette: ["#0B132B", "#5BC0BE", "#F4A261", "#E9C46A"],
    enExemplars: ["Salt crusts your lips under the blazing sun."],
    thExemplars: ["คราบเกลือเกาะริมฝีปากท่ามกลางแดดทะเลที่แผดเผา"],
    winRateBand: { min: 0.2, max: 0.8 },
    maxEndingShare: 0.8,
  };
}

describe("@zerostory/forge", () => {
  let mockServer: MockLlmServerHandle;

  beforeAll(() => {
    mockServer = startMockLlmServer();
  });

  afterAll(() => {
    mockServer.stop();
  });

  test("svg-sanitizer preserves paint order, strips XSS/unsafe attrs, and normalizes dimensions", () => {
    const dirty = `
      <svg width="1280" height="640" onload="alert(1)" style="background:red">
        <script>alert("xss")</script>
        <foreignObject><div>evil</div></foreignObject>
        <defs>
          <linearGradient id="sky_grad"><stop offset="0%" stop-color="#0B132B"/></linearGradient>
        </defs>
        <rect x="0" y="0" width="1280" height="640" fill="url(#sky_grad)" onclick="evil()" />
        <path d="M0 100 L100 200" fill="url(https://evil.example/x.svg#a)" stroke="#F4A261" />
        <circle cx="50" cy="50" r="20" fill="#E9C46A" xlink:href="javascript:alert(1)" />
      </svg>
    `;
    const res = sanitizeSvg(dirty);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.width).toBe(1280);
    expect(res.height).toBe(640);
    expect(res.svg).toContain('width="1280"');
    expect(res.svg).toContain('height="640"');
    expect(res.svg).toContain('viewBox="0 0 1280 640"');
    expect(res.svg).not.toContain("<script");
    expect(res.svg).not.toContain("<foreignObject");
    expect(res.svg).not.toContain("onload");
    expect(res.svg).not.toContain("onclick");
    expect(res.svg).not.toContain("style=");
    expect(res.svg).not.toContain("xlink:href");
    expect(res.svg).not.toContain("https://evil.example");
    // Local gradient url(#sky_grad) is preserved
    expect(res.svg).toContain("url(#sky_grad)");
    // Paint order preserved: rect before path before circle
    expect(res.svg.indexOf("<rect")).toBeLessThan(res.svg.indexOf("<path"));
    expect(res.svg.indexOf("<path")).toBeLessThan(res.svg.indexOf("<circle"));

    // Synthesizes explicit numeric width/height from viewBox when percentage width/height is supplied
    const vbOnly = sanitizeSvg(
      `<svg width="100%" height="100%" viewBox="0 0 640 320"><rect width="640" height="320" fill="#0B132B"/></svg>`,
    );
    expect(vbOnly.ok).toBe(true);
    if (vbOnly.ok) {
      expect(vbOnly.width).toBe(640);
      expect(vbOnly.height).toBe(320);
      expect(vbOnly.svg).toContain('width="640"');
      expect(vbOnly.svg).toContain('height="320"');
    }

    // Rejects SVG missing numeric width/height and viewBox
    const noDims = sanitizeSvg(`<svg><rect width="10" height="10" fill="#000"/></svg>`);
    expect(noDims.ok).toBe(false);

    // Rejects SVG with 0 drawable elements
    const empty = sanitizeSvg(
      `<svg width="1280" height="640"><defs><linearGradient id="g"/></defs></svg>`,
    );
    expect(empty.ok).toBe(false);
  });

  test("4-stage checkpoint keys isolate unrelated recipe/bible mutations", () => {
    const recipeA = makeTestRecipe();
    const recipeB = {
      ...recipeA,
      svgPalette: ["#111111", "#222222"],
      thExemplars: ["ตัวอย่างใหม่"],
      sceneArt: { packPath: "packs/custom" },
    };
    // Stage 1 hash ignores svgPalette, thExemplars, and sceneArt
    expect(computeStage1Hash(recipeA, PROMPT_VERSION, "m1")).toBe(
      computeStage1Hash(recipeB, PROMPT_VERSION, "m1"),
    );

    const bibleA = {
      stats: ["health"],
      axes: ["cautious_bold"],
      flags: ["f1"],
      items: ["i1"],
      phases: [1],
      bgTags: [{ id: "beach_day", brief: "Brief A" }],
      endings: [],
      archetypes: [],
      outline: [],
    };
    const bibleB = {
      ...bibleA,
      bgTags: [{ id: "beach_day", brief: "Brief B changed!" }],
    };
    const item = {
      id: "s1",
      chunkId: "day-1",
      bgTag: "beach_day",
      isBeatCheckpoint: true,
      premise: "Wake up",
      producesFlags: [],
      requiresFlags: [],
    };
    // Stage 2 hash ignores visual brief changes when bgTag IDs stay identical
    expect(computeStage2Hash(bibleA, item, recipeA.enExemplars, PROMPT_VERSION, "m1")).toBe(
      computeStage2Hash(bibleB, item, recipeA.enExemplars, PROMPT_VERSION, "m1"),
    );
    // Stage 3 hash DOES change when svgBrief changes
    expect(
      computeStage3Hash({ id: "beach_day", brief: "A" }, recipeA.svgPalette, PROMPT_VERSION, "m1"),
    ).not.toBe(
      computeStage3Hash({ id: "beach_day", brief: "B" }, recipeA.svgPalette, PROMPT_VERSION, "m1"),
    );
    // Stage 5 hash changes when thExemplars change
    expect(computeStage5Hash({ a: "hello" }, recipeA.thExemplars, PROMPT_VERSION, "m1")).not.toBe(
      computeStage5Hash({ a: "hello" }, recipeB.thExemplars, PROMPT_VERSION, "m1"),
    );

    const tmpCache = mkdtempSync(join(tmpdir(), "zerostory-ckpt-"));
    try {
      const store = new CheckpointStore("demo", tmpCache);
      store.write("stage1", "abc", { ok: true });
      expect(store.read<{ ok: boolean }>("stage1", "abc")).toEqual({ ok: true });
      store.clean();
      expect(store.read("stage1", "abc")).toBeNull();
    } finally {
      rmSync(tmpCache, { recursive: true, force: true });
    }
  });

  test("LlmClient supports json_object mode, extraBody passthrough, and 25-key translator batching", async () => {
    const startIdx = mockServer.requests.length;
    const llm = new LlmClient({
      config: {
        baseUrl: mockServer.baseUrl,
        model: "mock-qwen4-35b",
        structuredOutputMode: "json_object",
        extraBody: { chat_template_kwargs: { enable_thinking: false } },
        timeoutMs: 10_000,
      },
    });

    const models = await llm.listModels();
    expect(models).toContain("mock-qwen4-35b");

    // 30 keys -> should split into 2 batches (25 + 5)
    const bigLocale: Record<string, string> = {};
    for (let i = 1; i <= 30; i++) {
      bigLocale[`s${i}.body`] = `You face challenge ${i} on Day {{phase}}.`;
    }

    const translated = await translateLocaleChunk({
      llm,
      sourceEn: bigLocale,
      targetLocale: "th",
      exemplars: ["ตัวอย่างภาษาไทย"],
      chunkId: "day-1",
      batchSize: 25,
    });
    expect(Object.keys(translated).length).toBe(30);

    const recent = mockServer.requests.slice(startIdx);
    expect(recent.length).toBe(2);
    expect(recent[0]?.body.response_format).toEqual({ type: "json_object" });
    expect(recent[0]?.body.chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  test("exporter fails fast when shellDir is missing", () => {
    const recipe = makeTestRecipe();
    expect(() =>
      exportStaticWorld({
        recipe,
        bible: {
          stats: ["health"],
          axes: [],
          flags: [],
          items: [],
          phases: [1],
          bgTags: [{ id: "beach_day", brief: "b" }],
          endings: [],
          archetypes: [],
          outline: [],
        },
        storylets: [],
        locales: {},
        scenes: {},
        distDir: "/tmp/nonexistent-dist",
        shellDir: "/tmp/definitely-missing-shell-dir",
      }),
    ).toThrow("Run bun run build:web first");
  });

  test("end-to-end forge pipeline runs Stages 1-6 against mock-llm with KV-cache prefix byte-identity and cache reuse", async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-e2e-forge-"));
    const worldDir = join(tmpRoot, "world");
    const cacheDir = join(tmpRoot, "cache");
    const events: PipelineEvent[] = [];

    try {
      const startReqCount = mockServer.requests.length;
      const result = await runForgePipeline({
        recipe: makeTestRecipe(),
        provider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        worldDir,
        cacheRoot: cacheDir,
        shellDir: DIST_SHELL_DIR,
        monteCarloRunsPerStrategy: 20,
        skipPlaywright: false,
        onEvent: (ev) => events.push(ev),
      });

      expect(existsSync(join(result.distDir, "manifest.json"))).toBe(true);
      expect(existsSync(join(result.distDir, "chunks/global.json"))).toBe(true);
      expect(existsSync(join(result.distDir, "chunks/day-1.json"))).toBe(true);
      expect(existsSync(join(result.distDir, "chunks/day-2.json"))).toBe(true);
      expect(existsSync(join(result.distDir, "locales/en/day-1.json"))).toBe(true);
      expect(existsSync(join(result.distDir, "locales/th/day-1.json"))).toBe(true);
      expect(existsSync(join(result.distDir, "assets/beach_day.svg"))).toBe(true);
      expect(existsSync(result.reportPath)).toBe(true);

      const reportHtml = readFileSync(result.reportPath, "utf8");
      expect(reportHtml).toContain("Phase/Beat Matrix");

      // Verify KV-cache prefix byte-identity across all Stage 2 calls
      const newReqs = mockServer.requests.slice(startReqCount);
      const stage2Prefixes = newReqs
        .map((r) => (r.body.messages as Array<{ content: string }>)?.[0]?.content ?? "")
        .filter((sys) => sys.includes("Stage 2"));
      expect(stage2Prefixes.length).toBeGreaterThanOrEqual(10);
      expect(new Set(stage2Prefixes).size).toBe(1);

      // Re-run pipeline with same cache -> 0 new LLM calls!
      const beforeCachedRun = mockServer.requests.length;
      await runForgePipeline({
        recipe: makeTestRecipe(),
        provider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        worldDir,
        cacheRoot: cacheDir,
        shellDir: DIST_SHELL_DIR,
        monteCarloRunsPerStrategy: 20,
        skipPlaywright: true,
      });
      expect(mockServer.requests.length).toBe(beforeCachedRun);
      expect(events.some((e) => e.type === "complete")).toBe(true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 30_000);

  test("stops cleanly mid-stage2 and resumes from checkpoint cache without redoing completed storylets", async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-forge-resume-"));
    const worldDir = join(tmpRoot, "world");
    const cacheDir = join(tmpRoot, "cache");
    const recipe = makeTestRecipe();

    try {
      const controller = new AbortController();
      let passedCount = 0;

      let caught: unknown = null;
      try {
        await runForgePipeline({
          recipe,
          provider: {
            baseUrl: mockServer.baseUrl,
            model: "mock-qwen4-35b",
            structuredOutputMode: "json_schema",
            timeoutMs: 15_000,
          },
          worldDir,
          cacheRoot: cacheDir,
          shellDir: DIST_SHELL_DIR,
          monteCarloRunsPerStrategy: 20,
          skipPlaywright: true,
          signal: controller.signal,
          onEvent: (ev) => {
            if (ev.type === "inner_gate" && ev.passed) {
              passedCount++;
              if (passedCount === 3) {
                controller.abort();
              }
            }
          },
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ForgeAbortedError);
      expect((caught as ForgeAbortedError).stage).toBe("stage2");

      const midProgress = inspectForgeProgress({
        recipe,
        modelId: "mock-qwen4-35b",
        cacheRoot: cacheDir,
      });
      expect(midProgress.hasCheckpoint).toBe(true);
      expect(midProgress.stage1Done).toBe(true);
      expect(midProgress.stage2Done).toBe(3);
      expect(midProgress.stage2Total).toBe(10);
      expect(midProgress.nextStage).toBe("stage2");

      // Resume without cleanCache -> skips Stage 1 and first 3 Stage 2 storylets
      const reqsBeforeResume = mockServer.requests.length;
      const result = await runForgePipeline({
        recipe,
        provider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        worldDir,
        cacheRoot: cacheDir,
        shellDir: DIST_SHELL_DIR,
        monteCarloRunsPerStrategy: 20,
        skipPlaywright: true,
      });

      const resumeReqs = mockServer.requests.slice(reqsBeforeResume);
      const stage1Calls = resumeReqs.filter((r) =>
        ((r.body.messages as Array<{ content: string }>)?.[0]?.content ?? "").includes("Stage 1"),
      );
      const stage2Calls = resumeReqs.filter((r) =>
        ((r.body.messages as Array<{ content: string }>)?.[0]?.content ?? "").includes("Stage 2"),
      );
      expect(stage1Calls.length).toBe(0);
      expect(stage2Calls.length).toBe(7);
      expect(existsSync(join(result.distDir, "manifest.json"))).toBe(true);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  }, 30_000);

  test("renderProceduralVectorScene produces deterministic sanitized 1280x640 SVG", () => {
    const spec = {
      biome: "lighthouse" as const,
      timeOfDay: "dusk" as const,
      weather: "storm" as const,
      lighting: "warm" as const,
      motif: "lighthouse" as const,
      accentHex: "#F4A261",
    };
    const a = renderProceduralVectorScene(spec, ["#0B132B", "#5BC0BE", "#F4A261"], "demo:beacon");
    const b = renderProceduralVectorScene(spec, ["#0B132B", "#5BC0BE", "#F4A261"], "demo:beacon");
    expect(a.format).toBe("svg");
    expect(a.width).toBe(1280);
    expect(a.height).toBe(640);
    expect(a.buffer).toBe(b.buffer);
    const sanitized = sanitizeSvg(String(a.buffer));
    expect(sanitized.ok).toBe(true);
    expect(String(a.buffer)).not.toContain("url(http");
    expect(String(a.buffer)).not.toContain("href=");
  });

  test("loadLocalScenePack validates svg/webp packs and rejects symlink escapes and bad magic bytes", () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-pack-"));
    const worldDir = join(tmpRoot, "world");
    const packDir = join(worldDir, "my-pack");
    const outsideFile = join(tmpRoot, "secret.svg");
    mkdirSync(packDir, { recursive: true });
    writeFileSync(
      outsideFile,
      `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="640"><rect width="1280" height="640" fill="#111"/></svg>`,
    );

    try {
      // Valid WebP pack
      const webpBuf = Buffer.concat([
        Buffer.from("RIFF"),
        Buffer.alloc(4),
        Buffer.from("WEBP"),
        Buffer.alloc(16),
      ]);
      writeFileSync(join(packDir, "beach.webp"), webpBuf);
      writeFileSync(
        join(packDir, "pack.json"),
        JSON.stringify({
          schemaVersion: 1,
          id: "pixel-pack",
          kind: "scene",
          format: "webp",
          width: 640,
          height: 320,
          pixelated: true,
          license: "CC0-1.0",
          entries: { beach_day: { path: "beach.webp" } },
        }),
      );

      const pack = loadLocalScenePack("my-pack", worldDir);
      const resolved = pack.resolveScene("beach_day");
      expect(resolved.format).toBe("webp");
      expect(resolved.width).toBe(640);
      expect(resolved.height).toBe(320);
      expect(resolved.pixelated).toBe(true);
      expect(() => pack.resolveScene("missing_tag")).toThrow("missing mapping");

      // Invalid WebP magic bytes
      writeFileSync(join(packDir, "bad.webp"), Buffer.from("NOT_A_WEBP_FILE"));
      writeFileSync(
        join(packDir, "pack.json"),
        JSON.stringify({
          schemaVersion: 1,
          id: "bad-webp",
          kind: "scene",
          format: "webp",
          width: 640,
          height: 320,
          license: "CC0-1.0",
          entries: { beach_day: { path: "bad.webp" } },
        }),
      );
      expect(() => loadLocalScenePack("my-pack", worldDir).resolveScene("beach_day")).toThrow(
        "Invalid WebP binary header",
      );

      // Symlink escape rejected
      symlinkSync(outsideFile, join(packDir, "escape.svg"));
      writeFileSync(
        join(packDir, "pack.json"),
        JSON.stringify({
          schemaVersion: 1,
          id: "symlink-pack",
          kind: "scene",
          format: "svg",
          width: 1280,
          height: 640,
          license: "CC0-1.0",
          entries: { beach_day: { path: "escape.svg" } },
        }),
      );
      expect(() => loadLocalScenePack("my-pack", worldDir).resolveScene("beach_day")).toThrow(
        "escapes pack root",
      );
      expect(() => loadLocalScenePack("../outside", worldDir)).toThrow("path traversal");
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
