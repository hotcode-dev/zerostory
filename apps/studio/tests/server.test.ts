import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PipelineEvent } from "@zerostory/schema";
import { unzipSync } from "fflate";
import {
  type MockLlmServerHandle,
  startMockLlmServer,
} from "../../../packages/forge/tests/mock-llm.ts";
import { type StudioServerHandle, startStudioServer } from "../server/index.ts";

const DIST_SHELL_DIR = resolve(import.meta.dir, "../../web/dist-shell");

describe("@zerostory/studio server", () => {
  let tmpRoot = "";
  let mockLlm: MockLlmServerHandle;
  let studio: StudioServerHandle;
  let cookieHeader = "";

  beforeAll(async () => {
    tmpRoot = mkdtempSync(join(tmpdir(), "zerostory-studio-test-"));
    mockLlm = startMockLlmServer();
    studio = startStudioServer({
      port: 0,
      rootDir: tmpRoot,
      shellDir: DIST_SHELL_DIR,
      skipPlaywrightDefault: true,
      monteCarloRunsPerStrategy: 20,
    });

    // Exchange launch token for HttpOnly SameSite=Strict cookie
    const authRes = await fetch(studio.authUrl, { redirect: "manual" });
    expect(authRes.status).toBe(302);
    const setCookie = authRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    cookieHeader = setCookie.split(";")[0] ?? "";
    expect(cookieHeader).toContain("zerostory_session=");
  });

  afterAll(() => {
    studio.stop();
    mockLlm.stop();
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  test("binds exclusively to 127.0.0.1 and rejects missing cookie, bad Origin, and path traversal", async () => {
    expect(studio.hostname).toBe("127.0.0.1");

    // Missing cookie -> 401
    const unauth = await fetch(`${studio.url}/api/projects`);
    expect(unauth.status).toBe(401);

    // Invalid token -> 401
    const badAuth = await fetch(`${studio.url}/auth?token=wrong`, { redirect: "manual" });
    expect(badAuth.status).toBe(401);

    // Cross-origin request -> 403
    const badOrigin = await fetch(`${studio.url}/api/projects`, {
      headers: { Cookie: cookieHeader, Origin: "https://evil.example" },
    });
    expect(badOrigin.status).toBe(403);

    // Path traversal slug -> 400
    const badSlug = await fetch(`${studio.url}/api/projects/..%2Fetc/recipe`, {
      headers: { Cookie: cookieHeader },
    });
    expect(badSlug.status).toBe(400);

    // Unauthenticated WebSocket upgrade -> 401
    const wsUnauth = await fetch(`${studio.url}/ws/runs`);
    expect(wsUnauth.status).toBe(401);
  });

  test("supports settings CRUD, provider test, project/recipe CRUD, live WS run, report, preview, and zip export", async () => {
    // 1. Update provider settings to point at mockLlm (API keys persisted in .zerostory/.env, never settings.json)
    const putSettings = await fetch(`${studio.url}/api/settings`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: mockLlm.baseUrl,
        model: "mock-qwen4-35b",
        structuredOutputMode: "json_schema",
        timeoutMs: 15_000,
        apiKey: "sk-persisted-primary-secret",
        translationApiKey: "sk-persisted-translation-secret",
      }),
    });
    expect(putSettings.status).toBe(200);
    const savedSettings = (await putSettings.json()) as {
      hasApiKey: boolean;
      apiKeySource: string;
      hasTranslationApiKey: boolean;
      translationApiKeySource: string;
    };
    expect(savedSettings.hasApiKey).toBe(true);
    expect(savedSettings.apiKeySource).toBe("saved");
    expect(savedSettings.hasTranslationApiKey).toBe(true);
    expect(savedSettings.translationApiKeySource).toBe("saved");

    const diskSettings = await Bun.file(join(tmpRoot, ".zerostory/settings.json")).text();
    expect(diskSettings).not.toContain("sk-persisted-primary-secret");
    expect(diskSettings).not.toContain("sk-persisted-translation-secret");

    const diskEnv = await Bun.file(join(tmpRoot, ".zerostory/.env")).text();
    expect(diskEnv).toContain("OPENAI_API_KEY=sk-persisted-primary-secret");
    expect(diskEnv).toContain("ZEROSTORY_TRANSLATION_API_KEY=sk-persisted-translation-secret");

    // Clearing translation key removes only ZEROSTORY_TRANSLATION_API_KEY while keeping OPENAI_API_KEY
    const clearTrRes = await fetch(`${studio.url}/api/settings`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: mockLlm.baseUrl,
        model: "mock-qwen4-35b",
        structuredOutputMode: "json_schema",
        timeoutMs: 15_000,
        clearTranslationApiKey: true,
      }),
    });
    expect(clearTrRes.status).toBe(200);
    const afterClear = (await clearTrRes.json()) as {
      hasApiKey: boolean;
      apiKeySource: string;
      hasTranslationApiKey: boolean;
      translationApiKeySource: string;
    };
    expect(afterClear.hasApiKey).toBe(true);
    expect(afterClear.apiKeySource).toBe("saved");
    expect(afterClear.hasTranslationApiKey).toBe(false);
    expect(afterClear.translationApiKeySource).toBe("none");

    const diskEnvAfterClear = await Bun.file(join(tmpRoot, ".zerostory/.env")).text();
    expect(diskEnvAfterClear).toContain("OPENAI_API_KEY=sk-persisted-primary-secret");
    expect(diskEnvAfterClear).not.toContain("sk-persisted-translation-secret");

    const modelsRes = await fetch(`${studio.url}/api/provider/models`, {
      method: "POST",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ baseUrl: mockLlm.baseUrl }),
    });
    expect(modelsRes.status).toBe(200);
    const modelsData = (await modelsRes.json()) as { models: string[] };
    expect(modelsData.models).toContain("mock-qwen4-35b");

    const testProv = await fetch(`${studio.url}/api/provider/test`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    expect(testProv.status).toBe(200);
    const provData = (await testProv.json()) as { ok: boolean; models: string[] };
    expect(provData.ok).toBe(true);
    expect(provData.models).toContain("mock-qwen4-35b");

    // 2. Create project & update 10-storylet recipe
    const createRes = await fetch(`${studio.url}/api/projects`, {
      method: "POST",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "studio-island", title: "Studio Island" }),
    });
    expect(createRes.status).toBe(201);

    const recipePayload = {
      slug: "studio-island",
      title: "Studio Island",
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

    const putRecipe = await fetch(`${studio.url}/api/projects/studio-island/recipe`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify(recipePayload),
    });
    expect(putRecipe.status).toBe(200);

    // Invalid recipe -> 400
    const badRecipe = await fetch(`${studio.url}/api/projects/studio-island/recipe`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ slug: "studio-island" }),
    });
    expect(badRecipe.status).toBe(400);

    // 3. Connect authenticated WebSocket and trigger build run
    const wsUrl = `${studio.url.replace("http://", "ws://")}/ws/runs`;
    const receivedEvents: PipelineEvent[] = [];

    const runDone = new Promise<void>((resolveDone, rejectDone) => {
      const ws = new WebSocket(wsUrl, {
        headers: { Cookie: cookieHeader },
      } as unknown as string[]);

      const timeout = setTimeout(() => {
        ws.close();
        rejectDone(new Error("Timed out waiting for complete PipelineEvent"));
      }, 20_000);

      ws.onmessage = (event) => {
        const parsed = JSON.parse(String(event.data)) as PipelineEvent;
        receivedEvents.push(parsed);
        if (parsed.type === "complete") {
          clearTimeout(timeout);
          ws.close();
          resolveDone();
        }
      };

      ws.onerror = () => {
        clearTimeout(timeout);
        rejectDone(new Error("WebSocket error"));
      };

      ws.onopen = async () => {
        const startRes = await fetch(`${studio.url}/api/projects/studio-island/runs`, {
          method: "POST",
          headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
          body: JSON.stringify({ skipPlaywright: true }),
        });
        if (startRes.status !== 202) {
          clearTimeout(timeout);
          ws.close();
          rejectDone(new Error(`Expected 202 starting run, got ${startRes.status}`));
        }
      };
    });

    await runDone;
    expect(receivedEvents.some((e) => e.type === "stage_start")).toBe(true);
    expect(receivedEvents.some((e) => e.type === "monte_carlo")).toBe(true);
    expect(receivedEvents.some((e) => e.type === "complete")).toBe(true);

    // 4. Verify cookie-authenticated report and 9:16 preview routes
    const reportRes = await fetch(`${studio.url}/api/projects/studio-island/report`, {
      headers: { Cookie: cookieHeader },
    });
    expect(reportRes.status).toBe(200);
    expect(await reportRes.text()).toContain("Phase/Beat Matrix");

    const previewRes = await fetch(`${studio.url}/api/projects/studio-island/preview/index.html`, {
      headers: { Cookie: cookieHeader },
    });
    expect(previewRes.status).toBe(200);
    expect(await previewRes.text()).toContain("app.js");

    // 5. Verify .zip export archive is valid and contains manifest.json + app.js
    const zipRes = await fetch(`${studio.url}/api/projects/studio-island/export`, {
      headers: { Cookie: cookieHeader },
    });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("content-type")).toBe("application/zip");
    const zipBytes = new Uint8Array(await zipRes.arrayBuffer());
    const entries = unzipSync(zipBytes);
    expect(entries["manifest.json"]).toBeDefined();
    expect(entries["index.html"]).toBeDefined();
    expect(entries["app.js"]).toBeDefined();
    expect(entries["chunks/global.json"]).toBeDefined();

    // 6. Verify run status endpoint reports saved checkpoints and /plan returns ImpactPlan
    const statusRes = await fetch(`${studio.url}/api/projects/studio-island/runs/status`, {
      headers: { Cookie: cookieHeader },
    });
    expect(statusRes.status).toBe(200);
    const statusData = (await statusRes.json()) as {
      active: boolean;
      progress: {
        hasCheckpoint: boolean;
        stage1Done: boolean;
        stage2Done: number;
        stage2Total: number;
        hardErrors: unknown[];
        softWarnings: unknown[];
        impactPlan: { totalEstimatedLlmCalls: number };
      };
    };
    expect(statusData.active).toBe(false);
    expect(statusData.progress.hasCheckpoint).toBe(true);
    expect(statusData.progress.stage1Done).toBe(true);
    expect(statusData.progress.stage2Done).toBe(statusData.progress.stage2Total);
    expect(Array.isArray(statusData.progress.hardErrors)).toBe(true);
    expect(statusData.progress.impactPlan.totalEstimatedLlmCalls).toBe(0);

    const planRes = await fetch(`${studio.url}/api/projects/studio-island/plan`, {
      headers: { Cookie: cookieHeader },
    });
    expect(planRes.status).toBe(200);
    const planData = (await planRes.json()) as {
      hardErrors: unknown[];
      totalEstimatedLlmCalls: number;
      stages: { stage1: { action: string } };
    };
    expect(planData.stages.stage1.action).toBe("skip");
    expect(planData.totalEstimatedLlmCalls).toBe(0);
    expect(planData.hardErrors).toEqual([]);

    // 7. Verify chat fix/edit proposals & apply (recipe + built locale string)
    const chatRecipeRes = await fetch(`${studio.url}/api/projects/studio-island/chat`, {
      method: "POST",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Change the title to Stormbound Island" }],
      }),
    });
    expect(chatRecipeRes.status).toBe(200);
    const chatRecipeData = (await chatRecipeRes.json()) as {
      reply: string;
      proposedRecipe?: { slug: string; title: string };
      recipeDiff?: string[];
    };
    expect(chatRecipeData.proposedRecipe?.title).toBe("Stormbound Island");
    expect(chatRecipeData.recipeDiff?.length).toBeGreaterThan(0);

    const applyRecipeRes = await fetch(`${studio.url}/api/projects/studio-island/chat/apply`, {
      method: "POST",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ recipe: chatRecipeData.proposedRecipe }),
    });
    expect(applyRecipeRes.status).toBe(200);
    const applyRecipeData = (await applyRecipeRes.json()) as {
      applied: boolean;
      recipeUpdated: boolean;
    };
    expect(applyRecipeData.applied).toBe(true);
    expect(applyRecipeData.recipeUpdated).toBe(true);

    const updatedRecipeRes = await fetch(`${studio.url}/api/projects/studio-island/recipe`, {
      headers: { Cookie: cookieHeader },
    });
    const updatedRecipe = (await updatedRecipeRes.json()) as { title: string };
    expect(updatedRecipe.title).toBe("Stormbound Island");

    const chatLocaleRes = await fetch(`${studio.url}/api/projects/studio-island/chat`, {
      method: "POST",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Rename the locale string for world title" }],
      }),
    });
    expect(chatLocaleRes.status).toBe(200);
    const chatLocaleData = (await chatLocaleRes.json()) as {
      localeEdits?: Array<{ locale: string; chunkId: string; key: string; value: string }>;
    };
    expect(chatLocaleData.localeEdits?.length).toBe(1);

    // 7b. Verify SSE streaming chat emits progress + done events with metrics
    const chatStreamRes = await fetch(`${studio.url}/api/projects/studio-island/chat`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Change the title to Stormbound Island" }],
      }),
    });
    expect(chatStreamRes.status).toBe(200);
    expect(chatStreamRes.headers.get("content-type")).toContain("text/event-stream");
    const sseBody = await chatStreamRes.text();
    expect(sseBody).toContain("event: progress");
    expect(sseBody).toContain("event: done");
    expect(sseBody).toContain("tokensPerSec");

    const applyLocaleRes = await fetch(`${studio.url}/api/projects/studio-island/chat/apply`, {
      method: "POST",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ localeEdits: chatLocaleData.localeEdits }),
    });
    expect(applyLocaleRes.status).toBe(200);
    const applyLocaleData = (await applyLocaleRes.json()) as { localeEditsApplied: number };
    expect(applyLocaleData.localeEditsApplied).toBe(1);

    const editedLocaleText = await Bun.file(
      join(tmpRoot, "worlds/studio-island/dist/locales/en/global.json"),
    ).json();
    expect((editedLocaleText as Record<string, string>)["ui.world_title"]).toBe(
      "Stormbound Island Edited",
    );

    // 8. Verify sceneArt.packPath persistence and .webp preview MIME type
    const packRecipeRes = await fetch(`${studio.url}/api/projects/studio-island/recipe`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({ ...recipePayload, sceneArt: { packPath: "packs/custom" } }),
    });
    expect(packRecipeRes.status).toBe(200);
    const savedPackRecipe = (await packRecipeRes.json()) as {
      sceneArt?: { packPath?: string };
    };
    expect(savedPackRecipe.sceneArt?.packPath).toBe("packs/custom");

    const webpAssetDir = join(tmpRoot, "worlds/studio-island/dist/assets");
    mkdirSync(webpAssetDir, { recursive: true });
    writeFileSync(
      join(webpAssetDir, "sample.webp"),
      Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")]),
    );
    const webpPreviewRes = await fetch(
      `${studio.url}/api/projects/studio-island/preview/assets/sample.webp`,
      { headers: { Cookie: cookieHeader } },
    );
    expect(webpPreviewRes.status).toBe(200);
    expect(webpPreviewRes.headers.get("content-type")).toBe("image/webp");

    // 9. Verify recipe.avatar persistence (vector and pack modes)
    const vectorAvatarRes = await fetch(`${studio.url}/api/projects/studio-island/recipe`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...recipePayload,
        avatar: {
          mode: "vector",
          styleId: "open-peeps",
          defaultMood: "neutral",
          moodRules: [
            {
              mood: "distressed",
              priority: 10,
              condition: { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 25 },
            },
          ],
          ageStages: [{ stage: "elder", minPhase: 2 }],
        },
      }),
    });
    expect(vectorAvatarRes.status).toBe(200);
    const savedVectorAvatar = (await vectorAvatarRes.json()) as {
      avatar?: { mode: string; styleId?: string; moodRules: unknown[] };
    };
    expect(savedVectorAvatar.avatar?.mode).toBe("vector");
    expect(savedVectorAvatar.avatar?.styleId).toBe("open-peeps");
    expect(savedVectorAvatar.avatar?.moodRules.length).toBe(1);

    const packAvatarRes = await fetch(`${studio.url}/api/projects/studio-island/recipe`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...recipePayload,
        avatar: {
          mode: "pack",
          packPath: "packs/hero",
          defaultMood: "neutral",
          moodRules: [],
        },
      }),
    });
    expect(packAvatarRes.status).toBe(200);
    const savedPackAvatar = (await packAvatarRes.json()) as {
      avatar?: { mode: string; packPath?: string };
    };
    expect(savedPackAvatar.avatar?.mode).toBe("pack");
    expect(savedPackAvatar.avatar?.packPath).toBe("packs/hero");

    // 10. Verify authenticated /api/avatars/:styleId.js serving & allowlist
    const unauthAvatar = await fetch(`${studio.url}/api/avatars/open-peeps.js`);
    expect(unauthAvatar.status).toBe(401);

    const invalidAvatar = await fetch(`${studio.url}/api/avatars/invalid-style.js`, {
      headers: { Cookie: cookieHeader },
    });
    expect(invalidAvatar.status).toBe(400);

    const missingAvatar = await fetch(`${studio.url}/api/avatars/open-peeps.js`, {
      headers: { Cookie: cookieHeader },
    });
    expect(missingAvatar.status).toBe(404);

    const avatarsDir = join(tmpRoot, "apps/web/dist-avatars");
    mkdirSync(avatarsDir, { recursive: true });
    writeFileSync(
      join(avatarsDir, "open-peeps.js"),
      "export function renderAvatarSvg(){return '<svg/>';}",
    );
    const okAvatar = await fetch(`${studio.url}/api/avatars/open-peeps.js`, {
      headers: { Cookie: cookieHeader },
    });
    expect(okAvatar.status).toBe(200);
    expect(okAvatar.headers.get("content-type")).toBe("application/javascript; charset=utf-8");

    // 11. Verify Milestone 3 recipe.identity persistence & clearing
    const identityPutRes = await fetch(`${studio.url}/api/projects/studio-island/recipe`, {
      method: "PUT",
      headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
      body: JSON.stringify({
        ...recipePayload,
        identity: {
          weighting: "uniform",
          countries: ["TH", "JP"],
          enableProseTokens: true,
        },
      }),
    });
    expect(identityPutRes.status).toBe(200);
    const savedIdentity = (await identityPutRes.json()) as {
      identity?: { weighting: string; countries?: string[]; enableProseTokens: boolean };
    };
    expect(savedIdentity.identity).toEqual({
      weighting: "uniform",
      countries: ["TH", "JP"],
      enableProseTokens: true,
    });
  }, 30_000);

  test("supports configurable hostname and allowedOrigins for reverse proxy access", async () => {
    const proxiedStudio = startStudioServer({
      hostname: "0.0.0.0",
      port: 0,
      allowedOrigins: ["https://pi.ntsd.dev:10011"],
      rootDir: tmpRoot,
      shellDir: DIST_SHELL_DIR,
    });

    try {
      expect(proxiedStudio.hostname).toBe("0.0.0.0");
      const localBase = `http://127.0.0.1:${proxiedStudio.port}`;

      // Authenticate with proxied Host header
      const authRes = await fetch(`${localBase}/auth?token=${proxiedStudio.launchSecret}`, {
        redirect: "manual",
        headers: { Host: "pi.ntsd.dev:10011" },
      });
      expect(authRes.status).toBe(302);
      const proxiedCookie = (authRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      expect(proxiedCookie).toContain("zerostory_session=");

      // Allowed Host + Origin succeeds
      const okRes = await fetch(`${localBase}/api/projects`, {
        headers: {
          Host: "pi.ntsd.dev:10011",
          Origin: "https://pi.ntsd.dev:10011",
          Cookie: proxiedCookie,
        },
      });
      expect(okRes.status).toBe(200);

      // Disallowed Origin is still rejected
      const badOriginRes = await fetch(`${localBase}/api/projects`, {
        headers: {
          Host: "pi.ntsd.dev:10011",
          Origin: "https://evil.example",
          Cookie: proxiedCookie,
        },
      });
      expect(badOriginRes.status).toBe(403);

      // Disallowed Host is still rejected
      const badHostRes = await fetch(`${localBase}/api/projects`, {
        headers: {
          Host: "evil.example",
          Origin: "https://pi.ntsd.dev:10011",
          Cookie: proxiedCookie,
        },
      });
      expect(badHostRes.status).toBe(403);
    } finally {
      proxiedStudio.stop();
    }
  });
});
