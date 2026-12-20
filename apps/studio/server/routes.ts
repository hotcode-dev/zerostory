import { timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import {
  type BuiltWorldSummary,
  CheckpointStore,
  ForgeAbortedError,
  type ForgeStage,
  type LlmCallLogEntry,
  LlmClient,
  StudioChatApplySchema,
  type StudioChatMessage,
  type StudioChatProgressEvent,
  StudioChatRequestSchema,
  inspectForgeProgress,
  isEditableStage,
  isForgeStage,
  listStageArtifacts,
  logStudioChatSession,
  planImpact,
  readStageArtifact,
  readZerostoryEnv,
  runForgePipeline,
  runStudioChatTurn,
  updateZerostoryEnv,
  writeStageArtifact,
} from "@zerostory/forge";
import {
  AvatarStyleIdSchema,
  ProviderConfigSchema,
  type StudioSettings,
  StudioSettingsSchema,
  type WorldRecipe,
  WorldRecipeSchema,
} from "@zerostory/schema";
import { zipSync } from "fflate";
import type { RunEventHub } from "./ws.ts";

const SLUG_REGEX = /^[a-z0-9-]+$/;
const SAFE_SEGMENT_REGEX = /^[a-zA-Z0-9_-]+$/;
export const SESSION_COOKIE_NAME = "zerostory_session";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function getMimeType(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  if (dot === -1) return "application/octet-stream";
  return MIME_TYPES[filePath.slice(dot)] ?? "application/octet-stream";
}

export interface StudioContext {
  rootDir: string;
  uiBuildDir: string;
  shellDir: string;
  avatarsDir: string;
  launchSecret: string;
  allowedOrigins?: string[];
  hub: RunEventHub;
  skipPlaywrightDefault?: boolean;
  monteCarloRunsPerStrategy?: number;
  activeRun: { slug: string; stage: string; controller: AbortController } | null;
}

function resolveApiKey(ctx: StudioContext, requestKey?: string): string | undefined {
  const trimmed = requestKey?.trim();
  if (trimmed) return trimmed;
  const saved = readZerostoryEnv(ctx.rootDir).OPENAI_API_KEY?.trim();
  if (saved) return saved;
  return process.env.OPENAI_API_KEY || undefined;
}

function getApiKeySource(ctx: StudioContext): "saved" | "env" | "none" {
  if (readZerostoryEnv(ctx.rootDir).OPENAI_API_KEY?.trim()) return "saved";
  if (process.env.OPENAI_API_KEY) return "env";
  return "none";
}

function resolveTranslationApiKey(ctx: StudioContext, requestKey?: string): string | undefined {
  const trimmed = requestKey?.trim();
  if (trimmed) return trimmed;
  const saved = readZerostoryEnv(ctx.rootDir).ZEROSTORY_TRANSLATION_API_KEY?.trim();
  if (saved) return saved;
  return process.env.ZEROSTORY_TRANSLATION_API_KEY || resolveApiKey(ctx);
}

function getTranslationApiKeySource(ctx: StudioContext): "saved" | "env" | "none" {
  if (readZerostoryEnv(ctx.rootDir).ZEROSTORY_TRANSLATION_API_KEY?.trim()) return "saved";
  if (process.env.ZEROSTORY_TRANSLATION_API_KEY) return "env";
  return "none";
}

function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        out.push(parsed.origin);
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return out;
}

export function isLocalHostHeader(
  host: string | null,
  allowedOrigins: readonly string[] = [],
): boolean {
  if (!host) return false;
  const hostLower = host.trim().toLowerCase();
  const hostname = hostLower.split(":")[0] ?? "";
  if (hostname === "127.0.0.1" || hostname === "localhost") {
    return true;
  }
  for (const origin of allowedOrigins) {
    try {
      const parsed = new URL(origin);
      if (hostLower === parsed.host.toLowerCase() || hostLower === parsed.hostname.toLowerCase()) {
        return true;
      }
    } catch {
      // Ignore malformed origin entries
    }
  }
  return false;
}

export function isLocalOriginHeader(
  origin: string | null,
  allowedOrigins: readonly string[] = [],
): boolean {
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
      return true;
    }
    return allowedOrigins.includes(parsed.origin);
  } catch {
    return false;
  }
}

export function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return null;
}

export function isAuthenticatedRequest(
  req: Request,
  launchSecret: string,
  allowedOrigins: readonly string[] = [],
): boolean {
  if (!isLocalHostHeader(req.headers.get("host"), allowedOrigins)) return false;
  if (!isLocalOriginHeader(req.headers.get("origin"), allowedOrigins)) return false;
  const cookie = parseCookie(req.headers.get("cookie"), SESSION_COOKIE_NAME);
  if (!cookie) return false;
  return safeTokenEquals(cookie, launchSecret);
}

function getSettingsPath(rootDir: string): string {
  return join(rootDir, ".zerostory/settings.json");
}

function readProviderSettings(rootDir: string): StudioSettings {
  const path = getSettingsPath(rootDir);
  if (existsSync(path)) {
    try {
      return StudioSettingsSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      // Fall through to defaults
    }
  }
  return StudioSettingsSchema.parse({
    baseUrl: process.env.ZEROSTORY_BASE_URL ?? "http://127.0.0.1:8000/v1",
    model: process.env.ZEROSTORY_MODEL ?? "qwen4-35B-A3B",
    structuredOutputMode: "json_schema",
    timeoutMs: 120_000,
  });
}

function writeProviderSettings(rootDir: string, config: StudioSettings): void {
  const dir = join(rootDir, ".zerostory");
  mkdirSync(dir, { recursive: true });
  writeFileSync(getSettingsPath(rootDir), JSON.stringify(config, null, 2), "utf8");
}

function validateSlug(rawSlug: string): string | null {
  let decoded = rawSlug;
  try {
    decoded = decodeURIComponent(rawSlug);
  } catch {
    return null;
  }
  if (!SLUG_REGEX.test(decoded)) return null;
  return decoded;
}

function collectFilesForZip(
  baseDir: string,
  currentDir: string,
  out: Record<string, Uint8Array>,
): void {
  for (const entry of readdirSync(currentDir)) {
    const full = join(currentDir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectFilesForZip(baseDir, full, out);
    } else {
      const rel = full.slice(baseDir.length + 1).replace(/\\/g, "/");
      out[rel] = new Uint8Array(readFileSync(full));
    }
  }
}

function listProjects(rootDir: string): Array<{
  slug: string;
  title: string;
  hasDist: boolean;
  hasReport: boolean;
}> {
  const worldsDir = join(rootDir, "worlds");
  if (!existsSync(worldsDir)) return [];
  const items: Array<{ slug: string; title: string; hasDist: boolean; hasReport: boolean }> = [];
  for (const entry of readdirSync(worldsDir)) {
    if (!SLUG_REGEX.test(entry)) continue;
    const recipePath = join(worldsDir, entry, "recipe.json");
    if (!existsSync(recipePath)) continue;
    let title = entry;
    try {
      const parsed = JSON.parse(readFileSync(recipePath, "utf8")) as { title?: string };
      if (parsed.title) title = parsed.title;
    } catch {
      // Keep slug as title
    }
    items.push({
      slug: entry,
      title,
      hasDist: existsSync(join(worldsDir, entry, "dist/manifest.json")),
      hasReport: existsSync(join(worldsDir, entry, "report.html")),
    });
  }
  return items.sort((a, b) => a.slug.localeCompare(b.slug));
}

function defaultRecipeForSlug(slug: string, title?: string): WorldRecipe {
  return WorldRecipeSchema.parse({
    slug,
    title: title?.trim() || slug,
    themePrompt: "Describe your interactive survival world.",
    locales: ["en", "th"],
    chunkStrategy: "by_day",
    ticksPerPhase: 24,
    maxPhase: 7,
    targetStorylets: 60,
    targetEndings: 12,
    stats: [
      { id: "health", labelEn: "Health", initial: 80, min: 0, max: 100 },
      { id: "hydration", labelEn: "Hydration", initial: 70, min: 0, max: 100 },
    ],
    axes: [{ id: "cautious_bold", labelEn: "Cautious vs Bold", initial: 0, min: -100, max: 100 }],
    svgPalette: ["#0B132B", "#1C2541", "#5BC0BE", "#F4A261", "#E76F51", "#E9C46A"],
    enExemplars: ["Salt crusts your lips as the surf pounds the shore."],
    thExemplars: ["คราบเกลือเกาะริมฝีปากขณะที่คลื่นซัดเข้าฝั่งไม่หยุด"],
  });
}

function summarizeBuiltWorld(
  worldDir: string,
  latestUserPrompt: string,
): BuiltWorldSummary | undefined {
  const distDir = join(worldDir, "dist");
  const manifestPath = join(distDir, "manifest.json");
  if (!existsSync(manifestPath)) return undefined;

  try {
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      locales?: string[];
      chunks?: Record<string, unknown>;
    };
    const locales = Array.isArray(manifest.locales) ? manifest.locales : [];
    const chunks = manifest.chunks ? Object.keys(manifest.chunks) : [];

    let endings: string[] = [];
    const globalPath = join(distDir, "chunks/global.json");
    if (existsSync(globalPath)) {
      const globalChunk = JSON.parse(readFileSync(globalPath, "utf8")) as {
        endings?: Array<{ id?: string }>;
      };
      endings = (globalChunk.endings ?? [])
        .map((e) => e.id)
        .filter((id): id is string => typeof id === "string");
    }

    const keywords = latestUserPrompt
      .toLowerCase()
      .split(/[^a-z0-9_.\u0E00-\u0E7F-]+/)
      .filter((w) => w.length >= 3);

    const matched: BuiltWorldSummary["sampleStrings"] = [];
    const fallback: BuiltWorldSummary["sampleStrings"] = [];

    for (const locale of locales) {
      if (!SAFE_SEGMENT_REGEX.test(locale)) continue;
      const locDir = join(distDir, "locales", locale);
      if (!existsSync(locDir)) continue;
      for (const file of readdirSync(locDir)) {
        if (!file.endsWith(".json")) continue;
        const chunkId = file.slice(0, -5);
        if (!SAFE_SEGMENT_REGEX.test(chunkId)) continue;
        const entries = JSON.parse(readFileSync(join(locDir, file), "utf8")) as Record<
          string,
          string
        >;
        for (const [key, value] of Object.entries(entries)) {
          if (typeof value !== "string") continue;
          const haystack = `${key} ${value}`.toLowerCase();
          if (keywords.length > 0 && keywords.some((kw) => haystack.includes(kw))) {
            if (matched.length < 30) {
              matched.push({ locale, chunkId, key, value });
            }
          } else if (fallback.length < 15) {
            fallback.push({ locale, chunkId, key, value });
          }
        }
      }
    }

    return {
      locales,
      chunks,
      endings,
      sampleStrings: [...matched, ...fallback].slice(0, 35),
    };
  } catch {
    return undefined;
  }
}

export async function handleStudioRequest(req: Request, ctx: StudioContext): Promise<Response> {
  const url = new URL(req.url);

  if (
    !isLocalHostHeader(req.headers.get("host"), ctx.allowedOrigins) ||
    !isLocalOriginHeader(req.headers.get("origin"), ctx.allowedOrigins)
  ) {
    return Response.json({ error: "Forbidden host or origin" }, { status: 403 });
  }

  // Launch token exchange -> HttpOnly SameSite=Strict session cookie
  if (url.pathname === "/auth" && req.method === "GET") {
    const token = url.searchParams.get("token") ?? "";
    if (!safeTokenEquals(token, ctx.launchSecret)) {
      return Response.json({ error: "Invalid launch token" }, { status: 401 });
    }
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/",
        "Set-Cookie": `${SESSION_COOKIE_NAME}=${encodeURIComponent(ctx.launchSecret)}; HttpOnly; SameSite=Strict; Path=/`,
      },
    });
  }

  // All API and protected iframe/export routes require valid session cookie
  if (url.pathname.startsWith("/api/")) {
    if (!isAuthenticatedRequest(req, ctx.launchSecret, ctx.allowedOrigins)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Prebuilt CC0 vector avatar ESM chunks for Studio live character generator
    const avatarChunkMatch = url.pathname.match(/^\/api\/avatars\/([^/]+)\.js$/);
    if (avatarChunkMatch && req.method === "GET") {
      const parsedStyle = AvatarStyleIdSchema.safeParse(avatarChunkMatch[1]);
      if (!parsedStyle.success) {
        return Response.json({ error: "Unknown avatar styleId" }, { status: 400 });
      }
      const chunkPath = join(ctx.avatarsDir, `${parsedStyle.data}.js`);
      if (!existsSync(chunkPath)) {
        return Response.json(
          { error: "Avatar chunk not built. Run bun run build:web first." },
          { status: 404 },
        );
      }
      return new Response(Bun.file(chunkPath), {
        headers: {
          "Content-Type": "application/javascript; charset=utf-8",
          "Cache-Control": "no-store",
        },
      });
    }

    // Settings
    if (url.pathname === "/api/settings") {
      if (req.method === "GET") {
        const apiKeySource = getApiKeySource(ctx);
        const translationApiKeySource = getTranslationApiKeySource(ctx);
        return Response.json({
          config: readProviderSettings(ctx.rootDir),
          hasApiKey: apiKeySource !== "none",
          apiKeySource,
          hasTranslationApiKey: translationApiKeySource !== "none",
          translationApiKeySource,
        });
      }
      if (req.method === "PUT") {
        const body = (await req.json()) as Record<string, unknown>;
        const { apiKey, clearApiKey, translationApiKey, clearTranslationApiKey, ...configFields } =
          body;
        const parsed = StudioSettingsSchema.safeParse(configFields);
        if (!parsed.success) {
          return Response.json({ error: parsed.error.message }, { status: 400 });
        }
        writeProviderSettings(ctx.rootDir, parsed.data);

        const envUpdates: Record<string, string | null | undefined> = {};
        if (clearApiKey === true) {
          envUpdates.OPENAI_API_KEY = null;
        } else if (typeof apiKey === "string" && apiKey.trim().length > 0) {
          envUpdates.OPENAI_API_KEY = apiKey.trim();
        }
        if (clearTranslationApiKey === true) {
          envUpdates.ZEROSTORY_TRANSLATION_API_KEY = null;
        } else if (typeof translationApiKey === "string" && translationApiKey.trim().length > 0) {
          envUpdates.ZEROSTORY_TRANSLATION_API_KEY = translationApiKey.trim();
        }
        updateZerostoryEnv(ctx.rootDir, envUpdates);

        const apiKeySource = getApiKeySource(ctx);
        const translationApiKeySource = getTranslationApiKeySource(ctx);
        return Response.json({
          config: parsed.data,
          hasApiKey: apiKeySource !== "none",
          apiKeySource,
          hasTranslationApiKey: translationApiKeySource !== "none",
          translationApiKeySource,
        });
      }
    }

    // Provider model discovery (fast /models fetch without completion call)
    if (url.pathname === "/api/provider/models" && req.method === "POST") {
      const saved = readProviderSettings(ctx.rootDir);
      let baseUrl = saved.baseUrl;
      let timeoutMs = Math.min(saved.timeoutMs, 15_000);
      let requestApiKey: string | undefined;

      const rawBody = await req.text().catch(() => "");
      if (rawBody.trim().length > 0) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawBody);
        } catch {
          return Response.json({ models: [], error: "Invalid JSON body" }, { status: 400 });
        }
        if (typeof parsedJson === "object" && parsedJson !== null) {
          const obj = parsedJson as Record<string, unknown>;
          if (typeof obj.baseUrl === "string" && obj.baseUrl.trim().length > 0) {
            try {
              new URL(obj.baseUrl.trim());
              baseUrl = obj.baseUrl.trim();
            } catch {
              return Response.json({ models: [], error: "Invalid Base URL" }, { status: 400 });
            }
          }
          if (typeof obj.apiKey === "string") {
            requestApiKey = obj.apiKey;
          }
          if (typeof obj.timeoutMs === "number" && obj.timeoutMs > 0) {
            timeoutMs = Math.min(obj.timeoutMs, 15_000);
          }
        }
      }

      try {
        const client = new LlmClient({
          config: { ...saved, baseUrl, timeoutMs },
          apiKey: resolveApiKey(ctx, requestApiKey),
        });
        const models = await client.listModels();
        return Response.json({ models });
      } catch (err) {
        return Response.json(
          { models: [], error: err instanceof Error ? err.message : String(err) },
          { status: 502 },
        );
      }
    }

    // Provider connection test
    if (url.pathname === "/api/provider/test" && req.method === "POST") {
      let config = readProviderSettings(ctx.rootDir);
      let requestApiKey: string | undefined;
      let useTranslationKey = false;
      const rawBody = await req.text().catch(() => "");
      if (rawBody.trim().length > 0) {
        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawBody);
        } catch {
          return Response.json({ ok: false, error: "Invalid JSON body" }, { status: 400 });
        }
        if (typeof parsedJson === "object" && parsedJson !== null) {
          const {
            apiKey,
            useTranslationKey: useTrKey,
            ...configFields
          } = parsedJson as Record<string, unknown>;
          if (typeof apiKey === "string") {
            requestApiKey = apiKey;
          }
          if (useTrKey === true) {
            useTranslationKey = true;
          }
          const parsed = ProviderConfigSchema.safeParse(configFields);
          if (!parsed.success) {
            return Response.json({ ok: false, error: parsed.error.message }, { status: 400 });
          }
          config = parsed.data;
        }
      }
      try {
        const resolvedKey = useTranslationKey
          ? resolveTranslationApiKey(ctx, requestApiKey)
          : resolveApiKey(ctx, requestApiKey);
        const client = new LlmClient({ config, apiKey: resolvedKey });
        const result = await client.testConnection();
        return Response.json(result);
      } catch (err) {
        return Response.json(
          { ok: false, error: err instanceof Error ? err.message : String(err) },
          { status: 502 },
        );
      }
    }

    // Projects list & create
    if (url.pathname === "/api/projects") {
      if (req.method === "GET") {
        return Response.json({ projects: listProjects(ctx.rootDir) });
      }
      if (req.method === "POST") {
        const body = (await req.json()) as { slug?: string; title?: string; recipe?: unknown };
        const slug = validateSlug(body.slug ?? "");
        if (!slug) {
          return Response.json(
            { error: "Invalid slug (must match ^[a-z0-9-]+$)" },
            { status: 400 },
          );
        }
        const worldDir = join(ctx.rootDir, "worlds", slug);
        const recipePath = join(worldDir, "recipe.json");
        if (existsSync(recipePath)) {
          return Response.json({ error: `Project "${slug}" already exists` }, { status: 409 });
        }
        const recipe = body.recipe
          ? WorldRecipeSchema.parse(body.recipe)
          : defaultRecipeForSlug(slug, body.title);
        mkdirSync(worldDir, { recursive: true });
        writeFileSync(recipePath, JSON.stringify(recipe, null, 2), "utf8");
        return Response.json({ slug, recipe }, { status: 201 });
      }
    }

    // Project sub-routes: /api/projects/:slug/...
    const projectMatch = url.pathname.match(/^\/api\/projects\/([^/]+)\/(.+)$/);
    if (projectMatch) {
      const slug = validateSlug(projectMatch[1] ?? "");
      const subPath = projectMatch[2] ?? "";
      if (!slug) {
        return Response.json({ error: "Invalid project slug" }, { status: 400 });
      }

      const worldDir = join(ctx.rootDir, "worlds", slug);
      const recipePath = join(worldDir, "recipe.json");

      if (subPath === "recipe") {
        if (req.method === "GET") {
          if (!existsSync(recipePath)) {
            return Response.json({ error: "Recipe not found" }, { status: 404 });
          }
          return Response.json(JSON.parse(readFileSync(recipePath, "utf8")));
        }
        if (req.method === "PUT") {
          const body = await req.json();
          const parsed = WorldRecipeSchema.safeParse(body);
          if (!parsed.success) {
            return Response.json({ error: parsed.error.message }, { status: 400 });
          }
          if (parsed.data.slug !== slug) {
            return Response.json({ error: "Recipe slug must match URL slug" }, { status: 400 });
          }
          mkdirSync(worldDir, { recursive: true });
          writeFileSync(recipePath, JSON.stringify(parsed.data, null, 2), "utf8");
          return Response.json(parsed.data);
        }
      }

      if (subPath === "stages" && req.method === "GET") {
        if (!existsSync(recipePath)) {
          return Response.json({ error: "Recipe not found" }, { status: 404 });
        }
        const cacheRoot = join(ctx.rootDir, ".zerostory-cache");
        return Response.json({ stages: listStageArtifacts(slug, cacheRoot) });
      }

      const stageMatch = subPath.match(/^stages\/([^/]+)$/);
      if (stageMatch) {
        if (!existsSync(recipePath)) {
          return Response.json({ error: "Recipe not found" }, { status: 404 });
        }
        const stageName = stageMatch[1] ?? "";
        if (!isEditableStage(stageName)) {
          return Response.json(
            {
              error: `Stage "${stageName}" is not directly editable. Use stage1, stage2, stage3, or stage5.`,
            },
            { status: 400 },
          );
        }
        const itemKey = url.searchParams.get("item") ?? undefined;
        const cacheRoot = join(ctx.rootDir, ".zerostory-cache");

        if (req.method === "GET") {
          const artifact = readStageArtifact(slug, stageName, itemKey, cacheRoot);
          if (!artifact) {
            return Response.json(
              {
                error: `No cached artifact found for ${stageName}${itemKey ? ` (${itemKey})` : ""}`,
              },
              { status: 404 },
            );
          }
          return Response.json({
            stage: stageName,
            itemKey: itemKey ?? null,
            data: artifact.data,
            isOverride: artifact.isOverride,
          });
        }

        if (req.method === "PUT") {
          const rawBody = await req.json().catch(() => null);
          if (rawBody === null || typeof rawBody !== "object") {
            return Response.json({ error: "Request body must be valid JSON" }, { status: 400 });
          }
          try {
            const saved = writeStageArtifact(slug, stageName, rawBody, itemKey, cacheRoot);
            return Response.json({
              ok: true,
              stage: stageName,
              itemKey: itemKey ?? null,
              data: saved,
              isOverride: true,
            });
          } catch (err) {
            return Response.json(
              { error: err instanceof Error ? err.message : String(err) },
              { status: 400 },
            );
          }
        }
      }

      if (subPath === "plan" && req.method === "GET") {
        if (!existsSync(recipePath)) {
          return Response.json({ error: "Recipe not found" }, { status: 404 });
        }
        const recipe = WorldRecipeSchema.parse(JSON.parse(readFileSync(recipePath, "utf8")));
        const cacheRoot = join(ctx.rootDir, ".zerostory-cache");
        const store = new CheckpointStore(slug, cacheRoot);
        const plan = planImpact(recipe, store.readSnapshot());
        return Response.json(plan);
      }

      if (subPath === "runs/status" && req.method === "GET") {
        if (!existsSync(recipePath)) {
          return Response.json({ error: "Recipe not found" }, { status: 404 });
        }
        const recipe = WorldRecipeSchema.parse(JSON.parse(readFileSync(recipePath, "utf8")));
        const settings = readProviderSettings(ctx.rootDir);
        const progress = inspectForgeProgress({
          recipe,
          modelId: settings.model,
          translationModelId: settings.translationProvider?.model,
          cacheRoot: join(ctx.rootDir, ".zerostory-cache"),
          worldDir,
        });
        const active = ctx.activeRun?.slug === slug;
        return Response.json({
          active,
          activeStage: active ? (ctx.activeRun?.stage ?? "starting") : null,
          progress,
        });
      }

      if (subPath === "runs" && req.method === "POST") {
        if (!existsSync(recipePath)) {
          return Response.json({ error: "Recipe not found" }, { status: 404 });
        }
        if (ctx.activeRun) {
          return Response.json(
            { error: `Run already active for "${ctx.activeRun.slug}"` },
            { status: 409 },
          );
        }
        const body = (await req.json().catch(() => ({}))) as {
          cleanCache?: boolean;
          preserveCheckpoints?: boolean;
          stages?: string[];
          stageRunFilter?: {
            missing?: boolean;
            error?: boolean;
            changed?: boolean;
            all?: boolean;
          };
          skipPlaywright?: boolean;
          skipTranslation?: boolean;
        };
        let validatedStages: ForgeStage[] | undefined;
        if (Array.isArray(body.stages) && body.stages.length > 0) {
          validatedStages = [];
          for (const s of body.stages) {
            if (typeof s !== "string" || !isForgeStage(s)) {
              return Response.json(
                { error: `Invalid stage "${String(s)}". Expected stage1..stage6.` },
                { status: 400 },
              );
            }
            validatedStages.push(s);
          }
        }
        const recipe = WorldRecipeSchema.parse(JSON.parse(readFileSync(recipePath, "utf8")));
        const settings = readProviderSettings(ctx.rootDir);
        const { translationProvider, ...primaryProvider } = settings;
        const controller = new AbortController();
        let currentStage = "starting";
        ctx.activeRun = { slug, stage: currentStage, controller };
        ctx.hub.clearHistory();

        void runForgePipeline({
          recipe,
          provider: primaryProvider,
          apiKey: resolveApiKey(ctx),
          translationProvider,
          translationApiKey: resolveTranslationApiKey(ctx),
          skipTranslation: Boolean(body.skipTranslation),
          worldDir,
          cacheRoot: join(ctx.rootDir, ".zerostory-cache"),
          logsRoot: join(ctx.rootDir, ".zerostory/logs"),
          logSource: "studio",
          shellDir: ctx.shellDir,
          avatarsDir: ctx.avatarsDir,
          cleanCache: Boolean(body.cleanCache),
          preserveCheckpoints: Boolean(body.preserveCheckpoints),
          stages: validatedStages,
          ...(body.stageRunFilter
            ? {
                stageRunFilter: {
                  missing: Boolean(body.stageRunFilter.missing),
                  error: Boolean(body.stageRunFilter.error),
                  changed: Boolean(body.stageRunFilter.changed),
                  all: Boolean(body.stageRunFilter.all),
                },
              }
            : {}),
          skipPlaywright: body.skipPlaywright ?? ctx.skipPlaywrightDefault ?? false,
          monteCarloRunsPerStrategy: ctx.monteCarloRunsPerStrategy ?? 200,
          signal: controller.signal,
          onEvent: (ev) => {
            if (ev.type === "stage_start") {
              currentStage = ev.stage;
              if (ctx.activeRun?.controller === controller) {
                ctx.activeRun.stage = ev.stage;
              }
            }
            ctx.hub.broadcast(ev);
          },
        })
          .catch((err) => {
            if (err instanceof ForgeAbortedError || controller.signal.aborted) {
              ctx.hub.broadcast({
                type: "stopped",
                stage: err instanceof ForgeAbortedError ? err.stage : currentStage,
                timestamp: Date.now(),
              });
              return;
            }
            ctx.hub.broadcast({
              type: "diagnostic",
              diagnostic: {
                severity: "error",
                tier: 3,
                code: "PIPELINE_FAILED",
                message: err instanceof Error ? err.message : String(err),
              },
            });
          })
          .finally(() => {
            if (ctx.activeRun?.controller === controller) {
              ctx.activeRun = null;
            }
          });

        return Response.json({ started: true, slug }, { status: 202 });
      }

      if (subPath === "runs/active" && req.method === "DELETE") {
        if (!ctx.activeRun || ctx.activeRun.slug !== slug) {
          return Response.json({ stopped: false, cancelled: false }, { status: 404 });
        }
        ctx.activeRun.controller.abort();
        ctx.activeRun = null;
        return Response.json({ stopped: true, cancelled: true });
      }

      if (subPath === "chat" && req.method === "POST") {
        if (!existsSync(recipePath)) {
          return Response.json({ error: "Recipe not found" }, { status: 404 });
        }
        const rawBody = await req.json().catch(() => null);
        const parsedReq = StudioChatRequestSchema.safeParse(rawBody);
        if (!parsedReq.success) {
          return Response.json({ error: parsedReq.error.message }, { status: 400 });
        }

        const recipe = WorldRecipeSchema.parse(JSON.parse(readFileSync(recipePath, "utf8")));
        const provider = readProviderSettings(ctx.rootDir);
        const progress = inspectForgeProgress({
          recipe,
          modelId: provider.model,
          cacheRoot: join(ctx.rootDir, ".zerostory-cache"),
          worldDir,
        });
        const checkpointSummary = progress.hasCheckpoint
          ? `Stage 1 done, ${progress.stage2Done}/${progress.stage2Total} storylets, ${progress.stage3Done}/${progress.stage3Total} scenes, ${progress.stage5Done}/${progress.stage5Total} translations (next: ${progress.nextStage})`
          : "No checkpoints yet";
        const latestUser =
          [...parsedReq.data.messages].reverse().find((m) => m.role === "user")?.content ?? "";

        const chatStart = performance.now();
        const chatLlmCalls: LlmCallLogEntry[] = [];
        const wantsStream =
          (req.headers.get("accept") ?? "").includes("text/event-stream") ||
          url.searchParams.get("stream") === "1";

        const chatContext = {
          recipe,
          diagnostics: ctx.hub.getRecentDiagnostics(),
          checkpointSummary,
          builtWorldSummary: summarizeBuiltWorld(worldDir, latestUser),
        };

        if (wantsStream) {
          const encoder = new TextEncoder();
          const abortController = new AbortController();
          const onReqAbort = () => abortController.abort();
          req.signal.addEventListener("abort", onReqAbort, { once: true });

          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              let closed = false;
              let lastSentAt = 0;
              let lastPhase: StudioChatProgressEvent["phase"] = "thinking";
              let lastProgress: StudioChatProgressEvent = {
                phase: "thinking",
                statusText: "Connecting to model...",
                wipText: "",
                completionTokens: 0,
                tokensPerSec: 0,
                elapsedMs: 0,
              };

              const sendEvent = (event: string, data: unknown): void => {
                if (closed) return;
                try {
                  controller.enqueue(
                    encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
                  );
                } catch {
                  closed = true;
                }
              };

              const finish = (): void => {
                if (closed) return;
                closed = true;
                clearInterval(heartbeat);
                req.signal.removeEventListener("abort", onReqAbort);
                try {
                  controller.close();
                } catch {
                  // Ignore already-closed stream
                }
              };

              sendEvent("progress", lastProgress);
              lastSentAt = performance.now();

              const heartbeat = setInterval(() => {
                if (closed) return;
                const now = performance.now();
                if (now - lastSentAt >= 900) {
                  lastSentAt = now;
                  sendEvent("progress", {
                    ...lastProgress,
                    elapsedMs: Math.max(1, now - chatStart),
                  });
                }
              }, 1000);

              const llm = new LlmClient({
                config: provider,
                apiKey: resolveApiKey(ctx),
                signal: abortController.signal,
                sessionLabel: "chat",
                onCallLog: (entry) => chatLlmCalls.push(entry),
              });

              void runStudioChatTurn({
                llm,
                context: chatContext,
                messages: parsedReq.data.messages as StudioChatMessage[],
                onProgress: (ev) => {
                  const now = performance.now();
                  const enriched: StudioChatProgressEvent = {
                    ...ev,
                    elapsedMs: Math.max(ev.elapsedMs, now - chatStart),
                  };
                  lastProgress = enriched;
                  if (ev.phase !== lastPhase || now - lastSentAt >= 60) {
                    lastPhase = ev.phase;
                    lastSentAt = now;
                    sendEvent("progress", enriched);
                  }
                },
              })
                .then((result) => {
                  logStudioChatSession({
                    logsRoot: join(ctx.rootDir, ".zerostory/logs"),
                    slug,
                    provider,
                    messages: parsedReq.data.messages,
                    response: result,
                    llmCalls: chatLlmCalls,
                    durationMs: performance.now() - chatStart,
                  });
                  sendEvent("done", result);
                  finish();
                })
                .catch((err) => {
                  if (!abortController.signal.aborted) {
                    logStudioChatSession({
                      logsRoot: join(ctx.rootDir, ".zerostory/logs"),
                      slug,
                      provider,
                      messages: parsedReq.data.messages,
                      llmCalls: chatLlmCalls,
                      error: err,
                      durationMs: performance.now() - chatStart,
                    });
                    sendEvent("error", {
                      error: err instanceof Error ? err.message : String(err),
                    });
                  }
                  finish();
                });
            },
            cancel() {
              abortController.abort();
              req.signal.removeEventListener("abort", onReqAbort);
            },
          });

          return new Response(stream, {
            headers: {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-cache, no-transform",
              Connection: "keep-alive",
            },
          });
        }

        try {
          const llm = new LlmClient({
            config: provider,
            apiKey: resolveApiKey(ctx),
            signal: req.signal,
            sessionLabel: "chat",
            onCallLog: (entry) => chatLlmCalls.push(entry),
          });
          const result = await runStudioChatTurn({
            llm,
            context: chatContext,
            messages: parsedReq.data.messages as StudioChatMessage[],
          });
          logStudioChatSession({
            logsRoot: join(ctx.rootDir, ".zerostory/logs"),
            slug,
            provider,
            messages: parsedReq.data.messages,
            response: result,
            llmCalls: chatLlmCalls,
            durationMs: performance.now() - chatStart,
          });
          return Response.json(result);
        } catch (err) {
          logStudioChatSession({
            logsRoot: join(ctx.rootDir, ".zerostory/logs"),
            slug,
            provider,
            messages: parsedReq.data.messages,
            llmCalls: chatLlmCalls,
            error: err,
            durationMs: performance.now() - chatStart,
          });
          return Response.json(
            { error: err instanceof Error ? err.message : String(err) },
            { status: 502 },
          );
        }
      }

      if (subPath === "chat/apply" && req.method === "POST") {
        if (!existsSync(recipePath)) {
          return Response.json({ error: "Recipe not found" }, { status: 404 });
        }
        const rawBody = await req.json().catch(() => null);
        const parsedApply = StudioChatApplySchema.safeParse(rawBody);
        if (!parsedApply.success) {
          return Response.json({ error: parsedApply.error.message }, { status: 400 });
        }

        let recipeUpdated = false;
        if (parsedApply.data.recipe) {
          if (parsedApply.data.recipe.slug !== slug) {
            return Response.json({ error: "Recipe slug must match URL slug" }, { status: 400 });
          }
          mkdirSync(worldDir, { recursive: true });
          writeFileSync(recipePath, JSON.stringify(parsedApply.data.recipe, null, 2), "utf8");
          recipeUpdated = true;
        }

        let localeEditsApplied = 0;
        if (parsedApply.data.localeEdits && parsedApply.data.localeEdits.length > 0) {
          const grouped = new Map<string, Array<{ key: string; value: string }>>();
          for (const edit of parsedApply.data.localeEdits) {
            if (!SAFE_SEGMENT_REGEX.test(edit.locale) || !SAFE_SEGMENT_REGEX.test(edit.chunkId)) {
              return Response.json(
                { error: `Invalid locale or chunkId: ${edit.locale}/${edit.chunkId}` },
                { status: 400 },
              );
            }
            const locPath = join(worldDir, "dist", "locales", edit.locale, `${edit.chunkId}.json`);
            if (!existsSync(locPath)) {
              return Response.json(
                { error: `Locale file not found: ${edit.locale}/${edit.chunkId}.json` },
                { status: 404 },
              );
            }
            const list = grouped.get(locPath) ?? [];
            list.push({ key: edit.key, value: edit.value });
            grouped.set(locPath, list);
          }

          for (const [locPath, edits] of grouped.entries()) {
            const current = JSON.parse(readFileSync(locPath, "utf8")) as Record<string, string>;
            for (const edit of edits) {
              current[edit.key] = edit.value;
              localeEditsApplied++;
            }
            writeFileSync(locPath, JSON.stringify(current, null, 2), "utf8");
          }
        }

        return Response.json({ applied: true, recipeUpdated, localeEditsApplied });
      }

      if (subPath === "report" && req.method === "GET") {
        const reportPath = join(worldDir, "report.html");
        if (!existsSync(reportPath)) {
          return new Response("Report not found. Run a build first.", { status: 404 });
        }
        return new Response(Bun.file(reportPath), {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      if (subPath.startsWith("preview/") && req.method === "GET") {
        const distDir = resolve(worldDir, "dist");
        const rel = subPath.slice("preview/".length) || "index.html";
        // Serve the live web shell so preview reflects the latest `bun run build:web`
        // without re-exporting the world (dist/ holds an export-time snapshot).
        if (rel === "app.js" || rel === "app.css") {
          const liveShell = join(ctx.shellDir, rel);
          if (existsSync(liveShell)) {
            return new Response(Bun.file(liveShell), {
              headers: { "Content-Type": getMimeType(liveShell), "Cache-Control": "no-store" },
            });
          }
        }
        const target = resolve(distDir, normalize(rel).replace(/^(\.\.[/\\])+/, ""));
        if (!target.startsWith(distDir) || !existsSync(target)) {
          return new Response("Preview asset not found", { status: 404 });
        }
        return new Response(Bun.file(target), {
          headers: { "Content-Type": getMimeType(target) },
        });
      }

      if (subPath === "export" && req.method === "GET") {
        const distDir = join(worldDir, "dist");
        if (!existsSync(join(distDir, "manifest.json"))) {
          return Response.json({ error: "No built dist/ bundle to export" }, { status: 404 });
        }
        const files: Record<string, Uint8Array> = {};
        collectFilesForZip(distDir, distDir, files);
        const zipped = zipSync(files, { level: 6 });
        return new Response(zipped, {
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${slug}.zip"`,
          },
        });
      }
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  }

  // Static SvelteKit SPA assets (require authenticated session)
  if (!isAuthenticatedRequest(req, ctx.launchSecret, ctx.allowedOrigins)) {
    return new Response(
      "Unauthorized. Open ZeroStory Studio using the launch URL printed in your terminal.",
      { status: 401, headers: { "Content-Type": "text/plain; charset=utf-8" } },
    );
  }

  const relAsset = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
  const assetPath = resolve(ctx.uiBuildDir, normalize(relAsset).replace(/^(\.\.[/\\])+/, ""));
  if (
    assetPath.startsWith(ctx.uiBuildDir) &&
    existsSync(assetPath) &&
    statSync(assetPath).isFile()
  ) {
    return new Response(Bun.file(assetPath), {
      headers: { "Content-Type": getMimeType(assetPath) },
    });
  }

  const fallbackIndex = join(ctx.uiBuildDir, "index.html");
  if (existsSync(fallbackIndex)) {
    return new Response(Bun.file(fallbackIndex), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  return new Response("Studio UI not built. Run `bun run build:studio`.", { status: 404 });
}
