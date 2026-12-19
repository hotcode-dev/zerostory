import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import type { PipelineEvent, ProviderConfig, WorldRecipe } from "@zerostory/schema";
import {
  CheckpointStore,
  ForgeAbortedError,
  LlmClient,
  MAX_IDENTITY_POOL_GZIP_BYTES,
  PROMPT_VERSION,
  compileIdentityPool,
  computeStage1Hash,
  computeStage2Hash,
  computeStage3Hash,
  computeStage5Hash,
  exportStaticWorld,
  inspectForgeProgress,
  listStageArtifacts,
  loadLocalAvatarPack,
  loadLocalScenePack,
  logStudioChatSession,
  mergePreservedStage1Bible,
  readStageArtifact,
  renderProceduralVectorScene,
  runForgePipeline,
  sanitizeSvg,
  translateLocaleChunk,
  validateStage1BgTags,
  validateStoryletLocaleKeys,
  writeStageArtifact,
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

    // Large maxContextTokens packs all 30 keys into a single LLM call
    const bigCtxStart = mockServer.requests.length;
    const translatedBigCtx = await translateLocaleChunk({
      llm,
      sourceEn: bigLocale,
      targetLocale: "th",
      exemplars: ["ตัวอย่างภาษาไทย"],
      chunkId: "day-1",
      maxContextTokens: 32_768,
    });
    expect(Object.keys(translatedBigCtx).length).toBe(30);
    expect(mockServer.requests.length - bigCtxStart).toBe(1);

    // Small maxContextTokens splits the 30 keys into multiple batches
    const smallCtxStart = mockServer.requests.length;
    const translatedSmallCtx = await translateLocaleChunk({
      llm,
      sourceEn: bigLocale,
      targetLocale: "th",
      exemplars: ["ตัวอย่างภาษาไทย"],
      chunkId: "day-1",
      maxContextTokens: 1_500,
    });
    expect(Object.keys(translatedSmallCtx).length).toBe(30);
    expect(mockServer.requests.length - smallCtxStart).toBeGreaterThan(1);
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
        logsRoot: false,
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
        logsRoot: false,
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
          logsRoot: false,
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
        logsRoot: false,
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

  test("loadLocalAvatarPack validates square webp packs and rejects traversal, symlink escape, and non-square dimensions", () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-avatar-pack-"));
    const worldDir = join(tmpRoot, "world");
    const packDir = join(worldDir, "hero-pack");
    const outsideWebp = join(tmpRoot, "outside.webp");
    const webpBuf = Buffer.concat([
      Buffer.from("RIFF"),
      Buffer.alloc(4),
      Buffer.from("WEBP"),
      Buffer.alloc(16),
    ]);
    mkdirSync(packDir, { recursive: true });
    writeFileSync(outsideWebp, webpBuf);
    writeFileSync(join(packDir, "default.webp"), webpBuf);
    writeFileSync(join(packDir, "happy.webp"), webpBuf);

    try {
      writeFileSync(
        join(packDir, "pack.json"),
        JSON.stringify({
          schemaVersion: 1,
          id: "hero-pixel",
          kind: "avatar",
          format: "webp",
          width: 128,
          height: 128,
          pixelated: true,
          license: "CC0-1.0",
          entries: {
            default: { path: "default.webp" },
            happy: { path: "happy.webp" },
          },
        }),
      );

      const loaded = loadLocalAvatarPack("hero-pack", worldDir);
      expect(loaded.assetManifest.mode).toBe("pack");
      expect(loaded.assetManifest.pixelated).toBe(true);
      expect(loaded.assetManifest.entries.default?.path).toBe("assets/avatars/default.webp");
      expect(loaded.files.size).toBe(2);

      // Non-square dimensions rejected
      writeFileSync(
        join(packDir, "pack.json"),
        JSON.stringify({
          schemaVersion: 1,
          id: "non-square",
          kind: "avatar",
          format: "webp",
          width: 256,
          height: 128,
          license: "CC0-1.0",
          entries: { default: { path: "default.webp" } },
        }),
      );
      expect(() => loadLocalAvatarPack("hero-pack", worldDir)).toThrow("1:1 square");

      // Symlink escape rejected
      symlinkSync(outsideWebp, join(packDir, "escape.webp"));
      writeFileSync(
        join(packDir, "pack.json"),
        JSON.stringify({
          schemaVersion: 1,
          id: "symlink-avatar",
          kind: "avatar",
          format: "webp",
          width: 128,
          height: 128,
          license: "CC0-1.0",
          entries: { default: { path: "escape.webp" } },
        }),
      );
      expect(() => loadLocalAvatarPack("hero-pack", worldDir)).toThrow("escapes pack root");
      expect(() => loadLocalAvatarPack("../outside", worldDir)).toThrow("path traversal");
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("computeStage1Hash ignores recipe.avatar and exportStaticWorld selectively copies vector or pack avatars", () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-avatar-export-"));
    const shellDir = join(tmpRoot, "dist-shell");
    const avatarsDir = join(tmpRoot, "dist-avatars");
    const worldDir = join(tmpRoot, "world");
    const packDir = join(worldDir, "hero-pack");
    mkdirSync(shellDir, { recursive: true });
    mkdirSync(avatarsDir, { recursive: true });
    mkdirSync(packDir, { recursive: true });

    writeFileSync(join(shellDir, "app.js"), "console.log('shell');");
    writeFileSync(join(shellDir, "index.html"), "<html><title>__OG_TITLE__</title></html>");
    writeFileSync(
      join(avatarsDir, "open-peeps.js"),
      "export function renderAvatarSvg(){return '<svg/>';}",
    );
    writeFileSync(
      join(avatarsDir, "notionists.js"),
      "export function renderAvatarSvg(){return '<svg/>';}",
    );

    const webpBuf = Buffer.concat([
      Buffer.from("RIFF"),
      Buffer.alloc(4),
      Buffer.from("WEBP"),
      Buffer.alloc(16),
    ]);
    writeFileSync(join(packDir, "default.webp"), webpBuf);
    writeFileSync(
      join(packDir, "pack.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "hero-pixel",
        kind: "avatar",
        format: "webp",
        width: 128,
        height: 128,
        pixelated: true,
        license: "CC0-1.0",
        entries: { default: { path: "default.webp" } },
      }),
    );

    const baseRecipe: WorldRecipe = {
      slug: "avatar-test",
      title: "Avatar Test",
      themePrompt: "Test world",
      locales: ["en"],
      chunkStrategy: "by_day",
      ticksPerPhase: 4,
      maxPhase: 2,
      targetStorylets: 4,
      targetEndings: 2,
      stats: [{ id: "health", labelEn: "Health", initial: 100, min: 0, max: 100 }],
      axes: [],
      svgPalette: ["#0B132B", "#5BC0BE", "#F4A261"],
      enExemplars: ["Example."],
      thExemplars: [],
      winRateBand: { min: 0.35, max: 0.6 },
      maxEndingShare: 0.5,
    };

    const vectorRecipe: WorldRecipe = {
      ...baseRecipe,
      avatar: { mode: "vector", styleId: "open-peeps", moodRules: [], defaultMood: "neutral" },
    };
    const packRecipe: WorldRecipe = {
      ...baseRecipe,
      avatar: { mode: "pack", packPath: "hero-pack", moodRules: [], defaultMood: "neutral" },
    };

    try {
      // Stage 1 hash stability
      const hBase = computeStage1Hash(baseRecipe, PROMPT_VERSION, "mock-model");
      const hVec = computeStage1Hash(vectorRecipe, PROMPT_VERSION, "mock-model");
      const hPack = computeStage1Hash(packRecipe, PROMPT_VERSION, "mock-model");
      expect(hBase).toBe(hVec);
      expect(hBase).toBe(hPack);

      const bible = {
        stats: ["health"],
        axes: [],
        flags: [],
        items: [],
        phases: [1, 2],
        bgTags: [{ id: "scene_1", brief: "coast" }],
        endings: [
          {
            id: "end_death",
            priority: 1,
            category: "death" as const,
            trigger: {
              op: "cmp" as const,
              target: "stat" as const,
              id: "health",
              cmp: "lte" as const,
              value: 0,
            },
            titleKey: "end.title",
            epilogueKey: "end.epilogue",
            bgTag: "scene_1",
          },
        ],
        archetypes: [],
        outline: [],
      };
      const storylets = [
        {
          id: "s1",
          chunkId: "day-1",
          titleKey: "s1.title",
          bodyKey: "s1.body",
          bgTag: "scene_1",
          isBeatCheckpoint: false,
          priority: 1,
          weight: 1,
          cooldownTurns: 0,
          repeatable: true,
          actions: [
            {
              id: "a1",
              labelKey: "s1.a1",
              outcomeTextKey: "s1.o1",
              timeCost: 1,
              effects: [],
            },
          ],
        },
      ];
      const scenes = {
        scene_1: {
          buffer: "<svg/>",
          format: "svg" as const,
          width: 1280,
          height: 640,
        },
      };
      const locales = { en: { global: { "ui.world_title": "Avatar Test" }, "day-1": {} } };

      // 1. Disabled -> zero avatar assets
      const resDisabled = exportStaticWorld({
        recipe: baseRecipe,
        bible,
        storylets,
        locales,
        scenes,
        distDir: join(tmpRoot, "dist-disabled"),
        shellDir,
        avatarsDir,
      });
      expect(resDisabled.manifest.avatarAsset).toBeUndefined();
      expect(resDisabled.globalChunk.avatar).toBeUndefined();
      expect(existsSync(join(resDisabled.distDir, "assets/avatar-pack.js"))).toBe(false);
      expect(existsSync(join(resDisabled.distDir, "assets/avatars"))).toBe(false);

      // 2. Vector -> only avatar-pack.js copied, worldHash changes
      const resVector = exportStaticWorld({
        recipe: vectorRecipe,
        bible,
        storylets,
        locales,
        scenes,
        distDir: join(tmpRoot, "dist-vector"),
        shellDir,
        avatarsDir,
      });
      expect(resVector.manifest.avatarAsset).toEqual({
        mode: "vector",
        scriptPath: "./assets/avatar-pack.js",
        styleId: "open-peeps",
      });
      expect(resVector.globalChunk.avatar).toEqual({ moodRules: [], defaultMood: "neutral" });
      expect(existsSync(join(resVector.distDir, "assets/avatar-pack.js"))).toBe(true);
      expect(existsSync(join(resVector.distDir, "assets/avatars"))).toBe(false);
      expect(resVector.worldHash).not.toBe(resDisabled.worldHash);

      // 3. Pack -> only assets/avatars/* copied, no avatar-pack.js
      const avatarPack = loadLocalAvatarPack("hero-pack", worldDir);
      const resPack = exportStaticWorld({
        recipe: packRecipe,
        bible,
        storylets,
        locales,
        scenes,
        distDir: join(tmpRoot, "dist-pack"),
        shellDir,
        avatarsDir,
        avatarPack,
      });
      expect(resPack.manifest.avatarAsset?.mode).toBe("pack");
      expect(existsSync(join(resPack.distDir, "assets/avatar-pack.js"))).toBe(false);
      expect(existsSync(join(resPack.distDir, "assets/avatars/default.webp"))).toBe(true);
      expect(resPack.worldHash).not.toBe(resVector.worldHash);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("Milestone 3 compileIdentityPool determinism, faker localization, char caps, <=25KB gzip, cache hashing, and static export", () => {
    const baseRecipe: WorldRecipe = { ...makeTestRecipe(), slug: "identity-demo" };
    const identityRecipe: WorldRecipe = {
      ...baseRecipe,
      locales: ["en", "th"],
      identity: {
        weighting: "population",
        enableProseTokens: false,
      },
    };
    const uniformRecipe: WorldRecipe = {
      ...identityRecipe,
      identity: {
        weighting: "uniform",
        countries: ["TH", "JP", "US"],
        enableProseTokens: true,
      },
    };

    // Deterministic output for identical recipe
    const poolA = compileIdentityPool(identityRecipe);
    const poolB = compileIdentityPool(identityRecipe);
    expect(poolA).toEqual(poolB);
    expect(poolA.countries.length).toBe(24);
    expect(poolA.jobs.en?.length).toBe(30);
    expect(poolA.jobs.th?.length).toBe(30);

    // Gzipped budget <= 25 KB
    const gzipBytes = gzipSync(Buffer.from(JSON.stringify(poolA), "utf8")).byteLength;
    expect(gzipBytes).toBeLessThanOrEqual(MAX_IDENTITY_POOL_GZIP_BYTES);

    // Localized country labels via Intl.DisplayNames & char caps
    const thCountry = poolA.countries.find((c) => c.code === "TH");
    expect(thCountry?.labels.en).toBe("Thailand");
    expect(thCountry?.labels.th).toBe("ไทย");
    const egCountry = poolA.countries.find((c) => c.code === "EG");
    expect(egCountry?.cities.en?.[0]).toBe("Cairo");
    expect(egCountry?.cities.th?.[0]).toBe("ไคโร");
    expect(egCountry?.cities.th).not.toContain("พัทยา");
    for (const c of poolA.countries) {
      expect(Object.keys(c.names).sort()).toEqual(["en", "th"]);
      for (const list of Object.values(c.names)) {
        expect(list.length).toBe(12);
        for (const name of list) expect(Array.from(name).length).toBeLessThanOrEqual(24);
      }
      for (const list of Object.values(c.cities)) {
        expect(list.length).toBe(6);
        for (const city of list) expect(Array.from(city).length).toBeLessThanOrEqual(20);
      }
    }

    // Uniform weighting & country filtering
    const uniformPool = compileIdentityPool(uniformRecipe);
    expect(uniformPool.countries.map((c) => c.code)).toEqual(["TH", "JP", "US"]);
    expect(uniformPool.countries.every((c) => c.weight === 1)).toBe(true);

    // Stage 1 hash is invariant to recipe.identity
    const s1Base = computeStage1Hash(baseRecipe, PROMPT_VERSION, "m");
    const s1Id = computeStage1Hash(identityRecipe, PROMPT_VERSION, "m");
    const s1Prose = computeStage1Hash(uniformRecipe, PROMPT_VERSION, "m");
    expect(s1Id).toBe(s1Base);
    expect(s1Prose).toBe(s1Base);

    // Stage 2 & Stage 5 hashes change only when enableProseTokens === true
    const dummyBible = {
      stats: ["health"],
      axes: [],
      flags: [],
      items: [],
      phases: [1],
      bgTags: [{ id: "dock", brief: "dock" }],
      endings: [
        {
          id: "end_ok",
          priority: 1,
          category: "rescue" as const,
          trigger: { op: "cmp_phase" as const, cmp: "gte" as const, value: 1 },
          titleKey: "end.ok.title",
          epilogueKey: "end.ok.epilogue",
          bgTag: "dock",
        },
      ],
      archetypes: [],
      outline: [],
    };
    const dummyOutline = {
      id: "s1",
      chunkId: "phase_1",
      bgTag: "dock",
      isBeatCheckpoint: false,
      premise: "p",
      producesFlags: [],
      requiresFlags: [],
    };
    const s2Default = computeStage2Hash(dummyBible, dummyOutline, ["ex"], PROMPT_VERSION, "m");
    const s2False = computeStage2Hash(dummyBible, dummyOutline, ["ex"], PROMPT_VERSION, "m", false);
    const s2True = computeStage2Hash(dummyBible, dummyOutline, ["ex"], PROMPT_VERSION, "m", true);
    expect(s2False).toBe(s2Default);
    expect(s2True).not.toBe(s2Default);

    const s5Default = computeStage5Hash({ "s1.body": "Hi" }, ["ex"], PROMPT_VERSION, "m");
    const s5False = computeStage5Hash({ "s1.body": "Hi" }, ["ex"], PROMPT_VERSION, "m", false);
    const s5True = computeStage5Hash({ "s1.body": "Hi" }, ["ex"], PROMPT_VERSION, "m", true);
    expect(s5False).toBe(s5Default);
    expect(s5True).not.toBe(s5Default);

    // Static export writes dist/assets/identity-pool.json and updates worldHash
    const tmpRoot = mkdtempSync(join(tmpdir(), "zs-identity-export-"));
    try {
      const shellDir = join(tmpRoot, "shell");
      mkdirSync(shellDir, { recursive: true });
      writeFileSync(join(shellDir, "app.js"), "console.log('shell');", "utf8");
      writeFileSync(join(shellDir, "index.html"), "<html></html>", "utf8");

      const storylets = [
        {
          id: "s1",
          chunkId: "phase_1",
          titleKey: "s1.title",
          bodyKey: "s1.body",
          bgTag: "dock",
          isBeatCheckpoint: false,
          priority: 1,
          weight: 1,
          cooldownTurns: 0,
          repeatable: true,
          actions: [
            {
              id: "a1",
              labelKey: "s1.a1.label",
              outcomeTextKey: "s1.a1.outcome",
              timeCost: 1,
              effects: [],
            },
          ],
        },
      ];
      const locales = { en: { global: {}, phase_1: { "s1.title": "T", "s1.body": "B" } } };
      const scenes = {
        dock: { format: "svg" as const, width: 1280, height: 640, buffer: "<svg/>" },
      };

      const resOff = exportStaticWorld({
        recipe: baseRecipe,
        bible: dummyBible,
        storylets,
        locales,
        scenes,
        distDir: join(tmpRoot, "dist-off"),
        shellDir,
      });
      const resOn = exportStaticWorld({
        recipe: identityRecipe,
        bible: dummyBible,
        storylets,
        locales,
        scenes,
        distDir: join(tmpRoot, "dist-on"),
        shellDir,
        identityPool: poolA,
      });

      expect(resOff.manifest.identityPoolPath).toBeUndefined();
      expect(existsSync(join(resOff.distDir, "assets/identity-pool.json"))).toBe(false);
      expect(resOn.manifest.identityPoolPath).toBe("assets/identity-pool.json");
      expect(existsSync(join(resOn.distDir, "assets/identity-pool.json"))).toBe(true);
      expect(resOn.worldHash).not.toBe(resOff.worldHash);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("Stage 4 auto-repairs MISSING_ITEM_PRODUCER and emits playthrough transcripts", async () => {
    const missingMock = startMockLlmServer({ omitFlareGunInDay1: true });
    const tmpRoot = mkdtempSync(join(tmpdir(), "zs-missing-prod-"));
    const worldDir = join(tmpRoot, "world");
    const cacheDir = join(tmpRoot, "cache");
    const events: PipelineEvent[] = [];

    try {
      const result = await runForgePipeline({
        recipe: makeTestRecipe(),
        provider: {
          baseUrl: missingMock.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        worldDir,
        cacheRoot: cacheDir,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        monteCarloRunsPerStrategy: 20,
        skipPlaywright: true,
        onEvent: (ev) => events.push(ev),
      });

      expect(
        events.some(
          (e) =>
            e.type === "bridge_brief" &&
            e.brief.reason === "missing_producer" &&
            e.brief.missingItem === "flare_gun",
        ),
      ).toBe(true);
      expect(result.diagnostics.some((d) => d.code === "MISSING_ITEM_PRODUCER")).toBe(false);
      expect(existsSync(join(worldDir, "transcripts/en"))).toBe(true);
      expect(existsSync(join(worldDir, "transcripts/th"))).toBe(true);
    } finally {
      missingMock.stop();
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("skipTranslation builds English-only first, then Stage 5 translates via separate translationProvider reusing Stages 1-4 cache", async () => {
    const translationMock = startMockLlmServer();
    const tmpRoot = mkdtempSync(join(tmpdir(), "zs-split-translate-"));
    const worldDir = join(tmpRoot, "world");
    const cacheDir = join(tmpRoot, "cache");

    try {
      // Step 1: Build English-only with primary provider
      const resEn = await runForgePipeline({
        recipe: makeTestRecipe(),
        provider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        skipTranslation: true,
        worldDir,
        cacheRoot: cacheDir,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        monteCarloRunsPerStrategy: 20,
        skipPlaywright: true,
      });
      expect(existsSync(join(resEn.distDir, "locales/en/day-1.json"))).toBe(true);
      expect(existsSync(join(resEn.distDir, "locales/th/day-1.json"))).toBe(false);

      // Step 2: Run Stage 5 with dedicated translationProvider (e.g., OpenThai 2.0 27B)
      const primaryBefore = mockServer.requests.length;
      const translateBefore = translationMock.requests.length;
      const resBilingual = await runForgePipeline({
        recipe: makeTestRecipe(),
        provider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        translationProvider: {
          baseUrl: translationMock.baseUrl,
          model: "openthaigpt-2.0-27b",
          structuredOutputMode: "json_object",
          timeoutMs: 15_000,
        },
        worldDir,
        cacheRoot: cacheDir,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        monteCarloRunsPerStrategy: 20,
        skipPlaywright: true,
      });

      // Zero primary LLM calls (Stages 1-4 served from cache); Stage 5 hit translationMock
      expect(mockServer.requests.length).toBe(primaryBefore);
      expect(translationMock.requests.length).toBeGreaterThan(translateBefore);
      expect(existsSync(join(resBilingual.distDir, "locales/th/day-1.json"))).toBe(true);
    } finally {
      translationMock.stop();
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("Stage 5 recovers from unescaped newlines, truncated JSON batches (auto-split), and single-key parse retries", async () => {
    let callCount = 0;
    const server = Bun.serve({
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as {
          messages: Array<{ role: string; content: string }>;
        };
        const userMsg = body.messages.filter((m) => m.role === "user").at(-1)?.content ?? "{}";
        const jsonPart = userMsg.split("\n\nRespond with a valid JSON object")[0] ?? "{}";
        const inputMap = JSON.parse(jsonPart) as Record<string, string>;
        const keys = Object.keys(inputMap);
        callCount++;

        // Case 1: Batch of 4 keys -> return truncated JSON (unterminated string + finish_reason=length)
        if (keys.length === 4) {
          return Response.json({
            choices: [
              {
                message: { content: `{"${keys[0]}": "ข้อความที่ถูกตัดจบ` },
                finish_reason: "length",
              },
            ],
            usage: { prompt_tokens: 100, completion_tokens: 20 },
          });
        }

        // Case 2: First half (2 keys) -> return JSON with a raw unescaped newline inside a string
        if (keys.length === 2 && keys[0] === "k1") {
          const rawWithNewline = `{\n  "k1": "บรรทัดแรก\nบรรทัดสอง",\n  "k2": "ข้อความสอง"\n}`;
          return Response.json({
            choices: [{ message: { content: rawWithNewline }, finish_reason: "stop" }],
            usage: { prompt_tokens: 60, completion_tokens: 30 },
          });
        }

        // Case 3: Normal valid JSON for remaining batches
        const out: Record<string, string> = {};
        for (const k of keys) {
          out[k] = `คำแปลของ ${k}`;
        }
        return Response.json({
          choices: [{ message: { content: JSON.stringify(out) }, finish_reason: "stop" }],
          usage: { prompt_tokens: 50, completion_tokens: 25 },
        });
      },
    });

    try {
      const llm = new LlmClient({
        config: {
          baseUrl: `http://127.0.0.1:${server.port}`,
          model: "mock-truncating-translator",
          structuredOutputMode: "json_object",
          timeoutMs: 10_000,
        },
      });

      const seenItemIds: string[] = [];
      const translated = await translateLocaleChunk({
        llm,
        sourceEn: {
          k1: "First line",
          k2: "Second line",
          k3: "Third line",
          k4: "Fourth line",
        },
        targetLocale: "th",
        exemplars: ["ตัวอย่างภาษาไทย"],
        chunkId: "day-1",
        batchSize: 4,
        onMetrics: (itemId) => {
          seenItemIds.push(itemId);
        },
      });

      expect(translated.k1).toBe("บรรทัดแรก\nบรรทัดสอง");
      expect(translated.k2).toBe("ข้อความสอง");
      expect(translated.k3).toBe("คำแปลของ k3");
      expect(translated.k4).toBe("คำแปลของ k4");
      // 1 truncated 4-key attempt + 2 split 2-key batches = 3 calls
      expect(callCount).toBe(3);
      expect(seenItemIds).toEqual(["day-1:th:batch-0", "day-1:th:batch-0a", "day-1:th:batch-0b"]);
    } finally {
      server.stop();
    }

    // Also test single-key batch retrying on malformed JSON
    let singleCalls = 0;
    const singleServer = Bun.serve({
      port: 0,
      async fetch() {
        singleCalls++;
        if (singleCalls === 1) {
          return Response.json({
            choices: [{ message: { content: '{"only": "unterminated' }, finish_reason: "stop" }],
            usage: { prompt_tokens: 20, completion_tokens: 10 },
          });
        }
        return Response.json({
          choices: [{ message: { content: '{"only": "คำแปลสำเร็จ"}' }, finish_reason: "stop" }],
          usage: { prompt_tokens: 30, completion_tokens: 15 },
        });
      },
    });

    try {
      const llm = new LlmClient({
        config: {
          baseUrl: `http://127.0.0.1:${singleServer.port}`,
          model: "mock-flaky-translator",
          structuredOutputMode: "json_object",
          timeoutMs: 10_000,
        },
      });
      const res = await translateLocaleChunk({
        llm,
        sourceEn: { only: "Hello world" },
        targetLocale: "th",
        exemplars: ["ตัวอย่างภาษาไทย"],
        chunkId: "day-1",
        batchSize: 1,
      });
      expect(res.only).toBe("คำแปลสำเร็จ");
      expect(singleCalls).toBe(2);
    } finally {
      singleServer.stop();
    }
  });

  test("RunLogger persists separated project/run/event/llm/error logs and chat session logs without secrets", async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "zs-run-logs-"));
    const worldDir = join(tmpRoot, "world");
    const cacheDir = join(tmpRoot, "cache");
    const logsRoot = join(tmpRoot, "logs");

    try {
      const res = await runForgePipeline({
        recipe: makeTestRecipe(),
        provider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        apiKey: "super-secret-primary-key",
        translationProvider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-translator-27b",
          structuredOutputMode: "json_object",
          timeoutMs: 15_000,
        },
        translationApiKey: "super-secret-translation-key",
        worldDir,
        cacheRoot: cacheDir,
        logsRoot,
        logSource: "studio",
        shellDir: DIST_SHELL_DIR,
        monteCarloRunsPerStrategy: 20,
        skipPlaywright: true,
      });

      expect(res.logDir).toBeDefined();
      const runDir = res.logDir as string;
      expect(runDir).toContain(join(logsRoot, "projects", "test-island", "runs"));

      const runMetaRaw = readFileSync(join(runDir, "run.json"), "utf8");
      expect(runMetaRaw).not.toContain("super-secret-primary-key");
      expect(runMetaRaw).not.toContain("super-secret-translation-key");
      const runMeta = JSON.parse(runMetaRaw) as {
        status: string;
        slug: string;
        source: string;
        counts: { events: number; llmCalls: number };
      };
      expect(runMeta.status).toBe("completed");
      expect(runMeta.slug).toBe("test-island");
      expect(runMeta.source).toBe("studio");
      expect(runMeta.counts.events).toBeGreaterThan(0);
      expect(runMeta.counts.llmCalls).toBeGreaterThan(0);

      const eventsLines = readFileSync(join(runDir, "events.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { type: string; prompt?: unknown; response?: unknown });
      expect(eventsLines.some((e) => e.type === "stage_start")).toBe(true);
      expect(eventsLines.some((e) => e.type === "complete")).toBe(true);
      // llm_metrics in events.jsonl stays compact (no prompt/response blobs)
      const llmMetricsEvents = eventsLines.filter((e) => e.type === "llm_metrics");
      expect(llmMetricsEvents.length).toBeGreaterThan(0);
      expect(
        llmMetricsEvents.every((e) => e.prompt === undefined && e.response === undefined),
      ).toBe(true);

      // llm/index.jsonl + individual call files exist and separate primary vs translation sessions
      const llmIndex = readFileSync(join(runDir, "llm", "index.jsonl"), "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { session: string; file: string; status: string });
      expect(llmIndex.some((c) => c.session === "primary")).toBe(true);
      expect(llmIndex.some((c) => c.session === "translation")).toBe(true);
      expect(llmIndex.every((c) => c.status === "ok")).toBe(true);
      const firstCallFile = join(runDir, "llm", llmIndex[0]?.file ?? "");
      expect(existsSync(firstCallFile)).toBe(true);
      const firstCallRaw = readFileSync(firstCallFile, "utf8");
      expect(firstCallRaw).not.toContain("super-secret");

      // Failing run records status=failed and writes errors.jsonl
      const failServer = Bun.serve({
        port: 0,
        fetch() {
          return Response.json({
            choices: [
              { message: { content: '{"broken": "unterminated' }, finish_reason: "length" },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          });
        },
      });
      try {
        let threw = false;
        try {
          await runForgePipeline({
            recipe: makeTestRecipe(),
            provider: {
              baseUrl: `http://127.0.0.1:${failServer.port}`,
              model: "broken-model",
              structuredOutputMode: "json_object",
              timeoutMs: 5_000,
            },
            worldDir: join(tmpRoot, "world-fail"),
            cacheRoot: join(tmpRoot, "cache-fail"),
            logsRoot,
            logSource: "cli",
            skipPlaywright: true,
          });
        } catch {
          threw = true;
        }
        expect(threw).toBe(true);

        const runFolders = readdirSync(join(logsRoot, "projects", "test-island", "runs")).sort();
        expect(runFolders.length).toBe(2);
        const failRunDir = join(
          logsRoot,
          "projects",
          "test-island",
          "runs",
          runFolders[1] as string,
        );
        const failMeta = JSON.parse(readFileSync(join(failRunDir, "run.json"), "utf8")) as {
          status: string;
          error?: { message: string };
        };
        expect(failMeta.status).toBe("failed");
        expect(failMeta.error?.message).toContain("truncated");
        const errorsLines = readFileSync(join(failRunDir, "errors.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as { source: string });
        expect(errorsLines.some((e) => e.source === "llm")).toBe(true);
        expect(errorsLines.some((e) => e.source === "pipeline")).toBe(true);
      } finally {
        failServer.stop();
      }

      // Studio chat session logging
      const chatLogPath = logStudioChatSession({
        logsRoot,
        slug: "test-island",
        provider: {
          baseUrl: mockServer.baseUrl,
          model: "mock-qwen4-35b",
          structuredOutputMode: "json_schema",
          timeoutMs: 15_000,
        },
        messages: [{ role: "user", content: "Hello" }],
        response: { reply: "Hi!" },
        durationMs: 42,
      });
      expect(existsSync(chatLogPath)).toBe(true);
      expect(chatLogPath).toContain(join(logsRoot, "projects", "test-island", "chat"));
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("computeStage1Hash ignores non-structural recipe edits and supports selective stages + stage artifact edits", async () => {
    const base = makeTestRecipe();
    const tweaked: WorldRecipe = {
      ...base,
      title: "Renamed Island Survival",
      locales: ["en"],
      enExemplars: ["A completely new voice exemplar."],
      thExemplars: ["ตัวอย่างใหม่"],
      winRateBand: { min: 0.2, max: 0.8 },
      maxEndingShare: 0.5,
      svgPalette: ["#101010", "#202020", "#303030"],
      stats: base.stats.map((s) => ({ ...s, labelEn: `${s.labelEn} (Renamed)` })),
      axes: base.axes.map((a) => ({ ...a, labelEn: `${a.labelEn} (Renamed)` })),
    };
    expect(computeStage1Hash(base, PROMPT_VERSION, "m1")).toBe(
      computeStage1Hash(tweaked, PROMPT_VERSION, "m1"),
    );

    const tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-selective-"));
    try {
      const worldDir = join(tmpRoot, "world");
      const cacheRoot = join(tmpRoot, "cache");
      const provider = {
        baseUrl: mockServer.baseUrl,
        model: "mock-qwen4-35b",
        structuredOutputMode: "json_schema" as const,
        timeoutMs: 15_000,
      };

      // 1. Initial full build populates indexed checkpoints
      await runForgePipeline({
        recipe: base,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        monteCarloRunsPerStrategy: 20,
      });

      const summary = listStageArtifacts(base.slug, cacheRoot);
      expect(summary.stage1.exists).toBe(true);
      expect(summary.stage2.items.length).toBeGreaterThan(0);
      expect(summary.stage3.items.length).toBeGreaterThan(0);
      expect(summary.stage5.items.length).toBeGreaterThan(0);

      // 2. Edit a Stage 2 storylet directly via writeStageArtifact
      const firstStoryletId = summary.stage2.items[0] as string;
      const loadedS2 = readStageArtifact(base.slug, "stage2", firstStoryletId, cacheRoot);
      expect(loadedS2).not.toBeNull();
      const s2Data = loadedS2?.data as {
        storylet: { titleKey: string; chunkId: string };
        enStrings: Record<string, string>;
      };
      const editedTitle = "Manually Edited Stage 2 Title";
      writeStageArtifact(
        base.slug,
        "stage2",
        {
          ...s2Data,
          enStrings: {
            ...s2Data.enStrings,
            [s2Data.storylet.titleKey]: editedTitle,
          },
        },
        firstStoryletId,
        cacheRoot,
      );

      // 3. Structural recipe edit (themePrompt) still allows running ONLY stage6 without restarting
      const structurallyEdited: WorldRecipe = {
        ...base,
        title: "Updated Title No Restart",
        themePrompt: "Completely different theme prompt that would normally invalidate stage1",
      };
      const staleProgress = inspectForgeProgress({
        recipe: structurallyEdited,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(staleProgress.stage1Stale).toBe(true);
      expect(staleProgress.hasLatestCheckpoint).toBe(true);

      const reqsBeforeExport = mockServer.requests.length;
      const events: PipelineEvent[] = [];
      await runForgePipeline({
        recipe: structurallyEdited,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        monteCarloRunsPerStrategy: 20,
        stages: ["stage6"],
        onEvent: (ev) => events.push(ev),
      });

      // Zero LLM calls when running only stage6!
      expect(mockServer.requests.length).toBe(reqsBeforeExport);
      expect(events.some((e) => e.type === "stage_start" && e.stage === "stage6")).toBe(true);
      expect(events.some((e) => e.type === "stage_start" && e.stage === "stage1")).toBe(false);

      // Exported bundle reflects BOTH the new recipe title and the manual Stage 2 override
      const exportedGlobalEn = JSON.parse(
        readFileSync(join(worldDir, "dist", "locales", "en", "global.json"), "utf8"),
      ) as Record<string, string>;
      expect(exportedGlobalEn["ui.world_title"]).toBe("Updated Title No Restart");

      const exportedChunkEn = JSON.parse(
        readFileSync(
          join(worldDir, "dist", "locales", "en", `${s2Data.storylet.chunkId}.json`),
          "utf8",
        ),
      ) as Record<string, string>;
      expect(exportedChunkEn[s2Data.storylet.titleKey]).toBe(editedTitle);

      // 4. Incremental stage2 run skips all cached unchanged items (0 LLM calls)
      const reqsBeforeIncUnchanged = mockServer.requests.length;
      await runForgePipeline({
        recipe: base,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage2"],
        stageRunFilter: { missing: true, error: true, changed: true },
      });
      expect(mockServer.requests.length).toBe(reqsBeforeIncUnchanged);

      // 5. Inspect changed stats & verify { missing: true } skips changed items while { changed: true } runs them
      const changedRecipe = {
        ...base,
        enExemplars: ["A fresh voice exemplar that changes stage2 hashes."],
      };
      const changedProgress = inspectForgeProgress({
        recipe: changedRecipe,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(changedProgress.stageStats.stage2.changed).toBe(summary.stage2.items.length - 1);
      expect(changedProgress.stageStats.stage2.done).toBe(1); // manual override preserved
      expect(changedProgress.stageStats.stage2.missing).toBe(0);
      expect(changedProgress.stageStats.stage2.error).toBe(0);

      const reqsBeforeMissingOnly = mockServer.requests.length;
      await runForgePipeline({
        recipe: changedRecipe,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage2"],
        stageRunFilter: { missing: true },
      });
      expect(mockServer.requests.length).toBe(reqsBeforeMissingOnly);

      const reqsBeforeChangedOnly = mockServer.requests.length;
      await runForgePipeline({
        recipe: changedRecipe,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage2"],
        stageRunFilter: { changed: true },
      });
      const incChangedCalls = mockServer.requests.length - reqsBeforeChangedOnly;
      expect(incChangedCalls).toBe(summary.stage2.items.length - 1);

      // 6. Error tracking: record an error on one storylet, verify error count and { error: true } runs only that 1 item
      const secondStoryletId = summary.stage2.items[1] as string;
      const store = new CheckpointStore(base.slug, cacheRoot);
      store.recordError("stage2", "Simulated validation failure", secondStoryletId);
      const errorProgress = inspectForgeProgress({
        recipe: changedRecipe,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(errorProgress.stageStats.stage2.error).toBe(1);

      const reqsBeforeErrorOnly = mockServer.requests.length;
      await runForgePipeline({
        recipe: changedRecipe,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage2"],
        stageRunFilter: { error: true },
      });
      expect(mockServer.requests.length - reqsBeforeErrorOnly).toBe(1);
      const afterErrorProgress = inspectForgeProgress({
        recipe: changedRecipe,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(afterErrorProgress.stageStats.stage2.error).toBe(0);

      // 7. Force all stage2 run re-runs every outline item
      const reqsBeforeForce = mockServer.requests.length;
      await runForgePipeline({
        recipe: base,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage2"],
        stageRunFilter: { all: true },
      });
      expect(mockServer.requests.length - reqsBeforeForce).toBeGreaterThan(incChangedCalls);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("incremental Stage 1 re-run preserves cached Stage 2 storylets and Stage 3 bgTags", async () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-inc-s1-"));
    const worldDir = join(tmpRoot, "world");
    const cacheRoot = join(tmpRoot, "cache");
    const base = makeTestRecipe();
    const provider: ProviderConfig = {
      baseUrl: mockServer.baseUrl,
      model: "mock-qwen4-35b",
      structuredOutputMode: "json_schema",
      timeoutMs: 15_000,
    };

    try {
      // 1. Run Stages 1-3 to populate Stage 1, Stage 2, and Stage 3 checkpoints
      await runForgePipeline({
        recipe: base,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage1", "stage2", "stage3"],
      });

      const initialProgress = inspectForgeProgress({
        recipe: base,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(initialProgress.stageStats.stage1.done).toBe(1);
      expect(initialProgress.stageStats.stage2.done).toBe(10);
      expect(initialProgress.stageStats.stage3.done).toBe(2);

      // 2. Edit structural recipe fields (targetStorylets 10 -> 12 and themePrompt)
      const expandedRecipe: WorldRecipe = {
        ...base,
        targetStorylets: 12,
        themePrompt: `${base.themePrompt} Add two new cliffside encounters.`,
      };
      const beforeS1Progress = inspectForgeProgress({
        recipe: expandedRecipe,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(beforeS1Progress.stageStats.stage1.changed).toBe(1);

      // 3. Re-run ONLY Stage 1 with { changed: true }
      const reqsBeforeS1 = mockServer.requests.length;
      await runForgePipeline({
        recipe: expandedRecipe,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage1"],
        stageRunFilter: { changed: true },
      });

      // Verify the Stage 1 prompt carried incremental preservation context
      const s1Req = mockServer.requests[reqsBeforeS1];
      expect(JSON.stringify(s1Req?.body.response_format)).not.toContain('"propertyNames"');
      const s1Messages = (s1Req?.body.messages as Array<{ role: string; content: string }>) ?? [];
      expect(s1Messages[0]?.content).toContain("INCREMENTAL PRESERVATION MODE");
      expect(s1Messages[1]?.content).toContain('"preservation"');
      expect(s1Messages[1]?.content).toContain('"lockedOutlineItems"');
      expect(s1Messages[1]?.content).toContain('"beach_day"');
      expect(s1Messages[1]?.content).toContain('"jungle_night"');

      // Existing 10 Stage 2 storylets stay done; only the 2 new outline items are missing; Stage 3 stays done
      const afterS1Progress = inspectForgeProgress({
        recipe: expandedRecipe,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(afterS1Progress.stageStats.stage1.done).toBe(1);
      expect(afterS1Progress.stageStats.stage1.changed).toBe(0);
      expect(afterS1Progress.stageStats.stage2.total).toBe(12);
      expect(afterS1Progress.stageStats.stage2.done).toBe(10);
      expect(afterS1Progress.stageStats.stage2.missing).toBe(2);
      expect(afterS1Progress.stageStats.stage2.changed).toBe(0);
      expect(afterS1Progress.stageStats.stage3.done).toBe(2);

      // 4. Running Stage 2 with { missing: true } generates ONLY the 2 new storylets
      const reqsBeforeS2Missing = mockServer.requests.length;
      await runForgePipeline({
        recipe: expandedRecipe,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage2"],
        stageRunFilter: { missing: true },
      });
      expect(mockServer.requests.length - reqsBeforeS2Missing).toBe(2);

      // 5. Unit-verify mergePreservedStage1Bible restores locked items/vocab even if LLM drops them
      const merged = mergePreservedStage1Bible(
        {
          stats: ["health", "hydration"],
          axes: ["cautious_bold"],
          flags: ["new_flag"],
          items: ["new_item"],
          phases: [1, 2],
          bgTags: [{ id: "cliff_dusk", brief: "Red cliff at dusk" }],
          endings: [],
          archetypes: [],
          outline: [
            {
              id: "s_new_1",
              chunkId: "day-2",
              bgTag: "cliff_dusk",
              isBeatCheckpoint: false,
              premise: "New cliff scene",
              producesFlags: ["new_flag"],
              requiresFlags: [],
            },
          ],
        },
        {
          lockedOutlineItems: [
            {
              id: "s_locked_1",
              chunkId: "day-1",
              bgTag: "beach_day",
              isBeatCheckpoint: true,
              premise: "Original beach scene",
              producesFlags: ["signal_lit"],
              requiresFlags: [],
            },
          ],
          lockedFlags: ["signal_lit"],
          lockedItems: ["flare_gun"],
          lockedBgTags: [{ id: "beach_day", brief: "Sunny deserted beach" }],
        },
      );
      expect(merged.flags).toEqual(expect.arrayContaining(["new_flag", "signal_lit"]));
      expect(merged.items).toEqual(expect.arrayContaining(["new_item", "flare_gun"]));
      expect(merged.bgTags.map((b) => b.id)).toEqual(
        expect.arrayContaining(["cliff_dusk", "beach_day"]),
      );
      expect(merged.outline.map((o) => o.id)).toEqual(["s_locked_1", "s_new_1"]);

      // 6. If enExemplars ALSO changed when Stage 1 re-runs, Stage 2 items stay `changed` (not falsely marked `done`)
      const exemplarsAndPromptChanged: WorldRecipe = {
        ...expandedRecipe,
        themePrompt: `${expandedRecipe.themePrompt} Shift voice.`,
        enExemplars: ["A completely new voice exemplar."],
      };
      await runForgePipeline({
        recipe: exemplarsAndPromptChanged,
        provider,
        worldDir,
        cacheRoot,
        logsRoot: false,
        shellDir: DIST_SHELL_DIR,
        skipPlaywright: true,
        stages: ["stage1"],
        stageRunFilter: { changed: true },
      });
      const afterExemplarProgress = inspectForgeProgress({
        recipe: exemplarsAndPromptChanged,
        modelId: provider.model,
        cacheRoot,
        worldDir,
      });
      expect(afterExemplarProgress.stageStats.stage1.done).toBe(1);
      expect(afterExemplarProgress.stageStats.stage2.changed).toBe(12);
      expect(afterExemplarProgress.stageStats.stage2.done).toBe(0);
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  test("validateStage1BgTags and validateStoryletLocaleKeys catch undeclared bgTags and missing locale/milestone keys", () => {
    const bgTagErrors = validateStage1BgTags({
      stats: ["health"],
      axes: [],
      flags: [],
      items: [],
      phases: [1],
      bgTags: [{ id: "beach_day", brief: "Sunny beach" }],
      endings: [
        {
          id: "ending_fallen",
          priority: 100,
          category: "death",
          trigger: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 0 },
          titleKey: "ending.fallen.title",
          epilogueKey: "ending.fallen.epilogue",
          bgTag: "hallway_dark",
        },
      ],
      archetypes: [],
      outline: [
        {
          id: "s1",
          chunkId: "night_1",
          bgTag: "missing_bg",
          isBeatCheckpoint: false,
          premise: "Test",
          producesFlags: [],
          requiresFlags: [],
        },
      ],
    });
    expect(bgTagErrors.length).toBe(2);
    expect(bgTagErrors[0]).toContain("hallway_dark");
    expect(bgTagErrors[1]).toContain("missing_bg");

    const localeDiags = validateStoryletLocaleKeys(
      {
        id: "t1",
        chunkId: "night_1",
        titleKey: "en.t1.title",
        bodyKey: "t1.body",
        bgTag: "beach_day",
        isBeatCheckpoint: true,
        priority: 10,
        weight: 10,
        cooldownTurns: 0,
        repeatable: false,
        actions: [
          {
            id: "a1",
            labelKey: "t1.a1.label",
            outcomeTextKey: "t1.a1.outcome",
            timeCost: 1,
            effects: [{ op: "add_milestone", milestoneKey: "survived_night_one" }],
          },
        ],
      },
      {
        "t1.body": "Body text",
        "t1.a1.label": "Wait",
        "t1.a1.outcome": "You wait.",
      },
      {},
    );
    expect(localeDiags.map((d) => d.message)).toEqual([
      expect.stringContaining("en.t1.title"),
      expect.stringContaining("survived_night_one"),
    ]);
  });

  test("LlmClient derives max_tokens from maxContextTokens while respecting explicit extraBody.max_tokens", async () => {
    const reqStart = mockServer.requests.length;
    const autoClient = new LlmClient({
      config: {
        baseUrl: mockServer.baseUrl,
        model: "mock-qwen4-35b",
        structuredOutputMode: "json_schema",
        timeoutMs: 10_000,
        maxContextTokens: 55296,
      },
    });
    await autoClient.completeText([{ role: "user", content: "Ping" }]);
    const autoMaxTokens = mockServer.requests[reqStart]?.body.max_tokens as number;
    expect(autoMaxTokens).toBeGreaterThan(40_000);
    expect(autoMaxTokens).toBeLessThan(55296);

    const overrideClient = new LlmClient({
      config: {
        baseUrl: mockServer.baseUrl,
        model: "mock-qwen4-35b",
        structuredOutputMode: "json_schema",
        timeoutMs: 10_000,
        maxContextTokens: 55296,
        extraBody: { max_tokens: 4096 },
      },
    });
    await overrideClient.completeText([{ role: "user", content: "Ping" }]);
    expect(mockServer.requests[reqStart + 1]?.body.max_tokens).toBe(4096);
  });
});
