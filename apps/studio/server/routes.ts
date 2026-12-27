import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import {
  confinePath,
  exportWorld,
  generateDicebearCharacters,
  loadWorldSource,
  serveVirtualPreviewRequest,
  writeFileAtomic,
} from "@zerostory/compiler";
import {
  type CoverageReportData,
  type ProducerConsumerMap,
  buildCoverageReportData,
  collectEffectRefs,
  collectPredicateRefs,
  duplicateMatchesToDiagnostics,
  findDuplicates,
  generateCoverageReportHtml,
  runMonteCarlo,
  validateAllLocales,
  validateWorldStatic,
} from "@zerostory/harness";
import {
  type AnyCharacterPackManifest,
  AnyCharacterPackManifestSchema,
  type BotStrategy,
  BotStrategySchema,
  type Effect,
  EntityIdSchema,
  type HarnessDiagnostic,
  LocaleChunkSchema,
  LocaleTagSchema,
  type Predicate,
  SCHEMA_VERSION,
  SOURCE_SCHEMA_VERSION,
  StoryletSourceSchema,
  type StoryletTargetNpc,
  WorldSourceConfigSchema,
} from "@zerostory/schema";
import { zipSync } from "fflate";
import type { StudioEventHub } from "./events.ts";

export const SESSION_COOKIE_NAME = "zerostory_session";
export const MAX_SIMULATE_RUNS = 10_000;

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

export interface DiscoveredWorld {
  slug: string;
  baseSlug: string;
  disambiguated: boolean;
  title: string;
  dir: string;
  stale: boolean;
  hasDist: boolean;
  hasReport: boolean;
  worldHash?: string;
  storyletCount?: number;
}

export interface StudioContext {
  rootDir: string;
  uiBuildDir: string;
  shellDir?: string;
  launchSecret: string;
  studioPort: number;
  previewPort: number;
  studioHost: string;
  previewHost: string;
  hub: StudioEventHub;
  activeWorldOps: Set<string>;
}

export function safeTokenEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function sanitizeSlugPart(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "world"
  );
}

function sha256Quoted(buf: Buffer | string): string {
  const hash = createHash("sha256").update(buf).digest("hex");
  return `"${hash}"`;
}

function isStrongQuotedEtag(raw: string): boolean {
  return /^"[^"]+"$/.test(raw.trim());
}

export function isLocalHostHeader(
  hostHeader: string | null,
  expectedHost: string,
  expectedPort: number,
): boolean {
  if (!hostHeader) return false;
  const trimmed = hostHeader.trim().toLowerCase();
  const expected = `${expectedHost.toLowerCase()}:${expectedPort}`;
  if (trimmed === expected) return true;
  if (expectedHost === "127.0.0.1" && trimmed === `127.0.0.1:${expectedPort}`) return true;
  return false;
}

export function isLocalOriginHeader(
  originHeader: string | null,
  expectedHost: string,
  expectedPort: number,
  requireOrigin = false,
): boolean {
  if (!originHeader) return !requireOrigin;
  try {
    const parsed = new URL(originHeader);
    return (
      parsed.protocol === "http:" &&
      parsed.hostname.toLowerCase() === expectedHost.toLowerCase() &&
      Number.parseInt(parsed.port || "80", 10) === expectedPort
    );
  } catch {
    return false;
  }
}

export function parseCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

function isAuthenticated(req: Request, ctx: StudioContext): boolean {
  const isMutating = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  if (!isLocalHostHeader(req.headers.get("host"), ctx.studioHost, ctx.studioPort)) return false;
  if (!isLocalOriginHeader(req.headers.get("origin"), ctx.studioHost, ctx.studioPort, isMutating)) {
    return false;
  }
  const cookie = parseCookie(req.headers.get("cookie"), SESSION_COOKIE_NAME);
  if (!cookie) return false;
  return safeTokenEquals(cookie, ctx.launchSecret);
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

function buildEnvelope(
  command: string,
  worldDir: string,
  diagnostics: HarnessDiagnostic[],
  options: { worldHash?: string; data?: unknown; okOverride?: boolean } = {},
) {
  let errorCount = 0;
  let warningCount = 0;
  const countsByCode: Record<string, number> = {};
  for (const d of diagnostics) {
    if (d.severity === "error") errorCount++;
    else warningCount++;
    countsByCode[d.code] = (countsByCode[d.code] ?? 0) + 1;
  }
  const ok = options.okOverride ?? errorCount === 0;
  return {
    ok,
    command,
    cliVersion: "0.1.0",
    sourceSchemaVersion: SOURCE_SCHEMA_VERSION,
    runtimeSchemaVersion: SCHEMA_VERSION,
    worldDir,
    ...(options.worldHash ? { worldHash: options.worldHash } : {}),
    summary: {
      errorCount,
      warningCount,
      countsByCode,
      totalDiagnostics: diagnostics.length,
      truncated: false,
    },
    diagnostics,
    ...(options.data !== undefined ? { data: options.data } : {}),
  };
}

function computeStaleness(worldDir: string): {
  stale: boolean;
  hasDist: boolean;
  worldHash?: string;
  storyletCount?: number;
} {
  const manifestPath = join(worldDir, "dist/manifest.json");
  const hasDist = existsSync(manifestPath);
  try {
    const loaded = loadWorldSource(worldDir, { skipMedia: false });
    const storyletCount =
      loaded.bundle.globalChunk.globalStorylets.length +
      Object.values(loaded.bundle.chunks).reduce((sum, c) => sum + c.storylets.length, 0);
    if (!hasDist) {
      return { stale: true, hasDist: false, worldHash: loaded.worldHash, storyletCount };
    }
    const built = JSON.parse(readFileSync(manifestPath, "utf8")) as { worldHash?: string };
    return {
      stale: built.worldHash !== loaded.worldHash,
      hasDist: true,
      worldHash: loaded.worldHash,
      storyletCount,
    };
  } catch {
    return { stale: true, hasDist };
  }
}

export function getWorldOpKey(worldDir: string): string {
  const abs = resolve(worldDir);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

export function discoverWorlds(rootDir: string): DiscoveredWorld[] {
  const absRoot = resolve(rootDir);
  if (!existsSync(absRoot)) return [];

  const candidateDirs: string[] = [];
  const seenRealPaths = new Set<string>();
  const addCandidate = (dirPath: string) => {
    try {
      const real = realpathSync(dirPath);
      if (seenRealPaths.has(real)) return;
      if (!statSync(real).isDirectory()) return;
      if (!existsSync(join(real, "world.json"))) return;
      seenRealPaths.add(real);
      candidateDirs.push(real);
    } catch {
      // Skip broken symlinks, cycles (ELOOP), or unreadable entries
    }
  };

  if (existsSync(join(absRoot, "world.json"))) {
    addCandidate(absRoot);
  } else {
    const scanParent = (parent: string) => {
      for (const name of readdirSync(parent).sort()) {
        if (name.startsWith(".") || name === "node_modules") continue;
        const full = join(parent, name);
        try {
          const lst = lstatSync(full);
          if (lst.isSymbolicLink()) {
            if (!name.endsWith("-local")) continue;
            addCandidate(full);
            continue;
          }
          if (!lst.isDirectory()) continue;
          addCandidate(full);
        } catch {
          // Skip unreadable entries
        }
      }
    };
    scanParent(absRoot);
    const nestedWorlds = join(absRoot, "worlds");
    if (candidateDirs.length === 0 && existsSync(nestedWorlds)) {
      scanParent(nestedWorlds);
    }
  }

  const raw: Array<{ baseSlug: string; title: string; dir: string }> = [];
  for (const dir of candidateDirs) {
    try {
      const worldRaw = JSON.parse(readFileSync(join(dir, "world.json"), "utf8")) as {
        slug?: string;
        title?: string;
      };
      const baseSlug = sanitizeSlugPart(worldRaw.slug ?? basename(dir));
      const title = worldRaw.title ?? baseSlug;
      raw.push({ baseSlug, title, dir });
    } catch {
      const baseSlug = sanitizeSlugPart(basename(dir));
      raw.push({ baseSlug, title: baseSlug, dir });
    }
  }

  const slugCounts = new Map<string, number>();
  for (const entry of raw) {
    slugCounts.set(entry.baseSlug, (slugCounts.get(entry.baseSlug) ?? 0) + 1);
  }

  return raw.map((entry) => {
    const isDup = (slugCounts.get(entry.baseSlug) ?? 0) > 1;
    const slug = isDup
      ? sanitizeSlugPart(`${entry.baseSlug}-${sanitizeSlugPart(basename(entry.dir))}`)
      : entry.baseSlug;
    const staleInfo = computeStaleness(entry.dir);
    return {
      slug,
      baseSlug: entry.baseSlug,
      disambiguated: isDup,
      title: entry.title,
      dir: entry.dir,
      stale: staleInfo.stale,
      hasDist: staleInfo.hasDist,
      hasReport: existsSync(join(entry.dir, "report.html")),
      ...(staleInfo.worldHash ? { worldHash: staleInfo.worldHash } : {}),
      ...(staleInfo.storyletCount !== undefined ? { storyletCount: staleInfo.storyletCount } : {}),
    };
  });
}

function inspectSingleCharacterPackDir(
  worldDir: string,
  charRelDir: string,
): { hasPack: boolean; pack?: AnyCharacterPackManifest } {
  try {
    const safeCharRoot = confinePath(worldDir, charRelDir, "character pack");
    if (!existsSync(safeCharRoot)) {
      return { hasPack: false };
    }
    const packJsonPath = join(safeCharRoot, "pack.json");
    if (existsSync(packJsonPath)) {
      const safePackJson = confinePath(safeCharRoot, "pack.json", "character pack.json");
      const parsed = AnyCharacterPackManifestSchema.safeParse(
        JSON.parse(readFileSync(safePackJson, "utf8")),
      );
      return {
        hasPack: true,
        ...(parsed.success ? { pack: parsed.data } : {}),
      };
    }
    const entries = readdirSync(safeCharRoot);
    const hasDefault = entries.some((name) => /^default\.(svg|png|webp|jpe?g)$/i.test(name));
    return { hasPack: hasDefault };
  } catch {
    return { hasPack: false };
  }
}

function inspectCharacterPack(
  worldDir: string,
  world: unknown,
): {
  hasCharacterPack: boolean;
  characterPack?: AnyCharacterPackManifest;
  characterPacks: Record<string, { hasPack: boolean; pack?: AnyCharacterPackManifest }>;
} {
  const w = world as {
    character?: { packPath?: string };
    characterProfiles?: Record<string, { packPath?: string }>;
  } | null;
  const charRelDir = w?.character?.packPath ?? "assets/characters";
  const mc = inspectSingleCharacterPackDir(worldDir, charRelDir);
  const characterPacks: Record<string, { hasPack: boolean; pack?: AnyCharacterPackManifest }> = {};
  if (w?.characterProfiles) {
    for (const [profileId, cfg] of Object.entries(w.characterProfiles)) {
      const relDir = cfg?.packPath ?? `assets/characters/${profileId}`;
      characterPacks[profileId] = inspectSingleCharacterPackDir(worldDir, relDir);
    }
  }
  return {
    hasCharacterPack: mc.hasPack,
    ...(mc.pack ? { characterPack: mc.pack } : {}),
    characterPacks,
  };
}

function findWorld(rootDir: string, slug: string): DiscoveredWorld | null {
  return discoverWorlds(rootDir).find((w) => w.slug === slug) ?? null;
}

function collectSafeZipEntries(
  baseDir: string,
  currentDir: string,
  out: Record<string, Uint8Array>,
): void {
  const realBase = realpathSync(resolve(baseDir));
  for (const entry of readdirSync(currentDir)) {
    const full = join(currentDir, entry);
    const lstat = lstatSync(full);
    if (lstat.isSymbolicLink()) {
      throw new Error(`Symlink rejected during zip export: ${full}`);
    }
    const realFull = realpathSync(full);
    if (realFull !== realBase && !realFull.startsWith(realBase + sep)) {
      throw new Error(`Path escape rejected during zip export: ${full}`);
    }
    if (lstat.isDirectory()) {
      collectSafeZipEntries(baseDir, full, out);
    } else if (lstat.isFile()) {
      const rel = realFull.slice(realBase.length + 1).replace(/\\/g, "/");
      out[rel] = new Uint8Array(readFileSync(realFull));
    }
  }
}

function runValidationForWorld(worldDir: string) {
  const loaded = loadWorldSource(worldDir, { skipMedia: false });
  const diagnostics: HarnessDiagnostic[] = [...loaded.diagnostics];
  const staticRes = validateWorldStatic(loaded.bundle, {
    provenance: loaded.provenance,
    coherenceRules: loaded.world.qa?.coherenceRules,
  });
  diagnostics.push(...staticRes.diagnostics);

  const allStorylets = [
    ...loaded.bundle.globalChunk.globalStorylets,
    ...Object.values(loaded.bundle.chunks).flatMap((c) => c.storylets),
  ];
  const baseLoc = loaded.bundle.locales[loaded.world.defaultLocale] ?? {};
  const chunkById = new Map<string, string>();
  const candidates = allStorylets.map((s) => {
    chunkById.set(s.id, s.chunkId);
    const locChunk = s.chunkId === "global" ? baseLoc.global : baseLoc[s.chunkId];
    return {
      id: s.id,
      text: `${locChunk?.[s.titleKey] ?? ""} ${locChunk?.[s.bodyKey] ?? ""}`.trim(),
      chunkId: s.chunkId,
    };
  });
  const matches = findDuplicates(
    candidates,
    loaded.world.qa?.dedupThreshold ?? 0.78,
    loaded.world.defaultLocale,
  );
  diagnostics.push(...duplicateMatchesToDiagnostics(matches, chunkById));

  const i18nRes = validateAllLocales(loaded.bundle.locales, loaded.world.defaultLocale, {
    defaultLocale: loaded.world.defaultLocale,
    allowPersonaProseTokens: loaded.world.identity?.enableProseTokens ?? false,
    profile: loaded.world.qa?.i18nProfile ?? "generic",
    localeRules: loaded.world.qa?.localeRules,
  });
  diagnostics.push(...i18nRes.diagnostics);

  return { loaded, staticRes, diagnostics };
}

function readOptionalReportSummary(worldDir: string): {
  reportSummary: { totalRuns: number; maxStoryletVisits: number } | null;
  storyletVisits: Record<string, number> | null;
} {
  const reportJsonPath = join(worldDir, "report.json");
  if (!existsSync(reportJsonPath)) {
    return { reportSummary: null, storyletVisits: null };
  }
  try {
    const safeReportPath = confinePath(worldDir, "report.json", "report.json");
    const parsed = JSON.parse(readFileSync(safeReportPath, "utf8")) as Partial<CoverageReportData>;
    if (
      typeof parsed.totalRuns === "number" &&
      parsed.storyletVisits &&
      typeof parsed.storyletVisits === "object"
    ) {
      const visits = parsed.storyletVisits;
      const maxStoryletVisits = Math.max(0, ...Object.values(visits));
      return {
        reportSummary: {
          totalRuns: parsed.totalRuns,
          maxStoryletVisits,
        },
        storyletVisits: visits,
      };
    }
  } catch {
    // Ignore malformed report.json
  }
  return { reportSummary: null, storyletVisits: null };
}

function buildStoryletsPayload(world: DiscoveredWorld) {
  const { loaded, staticRes, diagnostics } = runValidationSafe(world.dir);
  const { reportSummary, storyletVisits } = readOptionalReportSummary(world.dir);

  if (!loaded) {
    return {
      worldDir: world.dir,
      defaultLocale: "en",
      locales: ["en"],
      chunkStrategy: "single",
      ticksPerPhase: 1,
      maxPhase: 1,
      chunks: [],
      stats: [],
      axes: [],
      items: [],
      milestones: [],
      npcTemplates: [],
      knownBgTags: [],
      knownAudioTags: [],
      knownSfxTags: [],
      producerConsumerMap: { flags: {}, items: {} } as ProducerConsumerMap,
      reportSummary,
      storylets: [],
      diagnostics,
    };
  }

  const w = loaded.world;
  const defaultLocale = w.defaultLocale;
  const allLocales = w.locales;
  const bundleLocales = loaded.bundle.locales;

  const orderedStorylets = [
    ...loaded.bundle.globalChunk.globalStorylets,
    ...w.chunks.flatMap((ch) => loaded.bundle.chunks[ch.id]?.storylets ?? []),
  ];

  const diagCountsByStorylet = new Map<string, { errors: number; warnings: number }>();
  const bumpDiag = (id: string, severity: "error" | "warning") => {
    const cur = diagCountsByStorylet.get(id) ?? { errors: 0, warnings: 0 };
    if (severity === "error") cur.errors++;
    else cur.warnings++;
    diagCountsByStorylet.set(id, cur);
  };
  for (const d of diagnostics) {
    if (d.storyletId) {
      bumpDiag(d.storyletId, d.severity);
    } else if (d.file?.startsWith("storylets/")) {
      const fileStem = basename(d.file, ".json");
      if (fileStem) bumpDiag(fileStem, d.severity);
    }
  }

  const getLocaleText = (lang: string, chunkId: string, key: string): string | undefined => {
    const langMap = bundleLocales[lang];
    if (!langMap) return undefined;
    const locChunk = chunkId === "global" ? langMap.global : langMap[chunkId];
    return locChunk?.[key];
  };

  const storylets = orderedStorylets.map((s) => {
    const prov = loaded.provenance.get(`storylet:${s.id}`);
    const relFile = prov?.file ?? `storylets/${s.chunkId}/${s.id}.json`;

    let rawJson: string | null = null;
    let etag: string | null = null;
    try {
      const safeFile = confinePath(world.dir, relFile, relFile);
      if (existsSync(safeFile) && !lstatSync(safeFile).isSymbolicLink()) {
        const rawBytes = readFileSync(safeFile);
        rawJson = rawBytes.toString("utf8");
        etag = sha256Quoted(rawBytes);
      }
    } catch {
      rawJson = null;
      etag = null;
    }

    const title = getLocaleText(defaultLocale, s.chunkId, s.titleKey) ?? s.id;
    const body = getLocaleText(defaultLocale, s.chunkId, s.bodyKey) ?? "";

    const translations: Record<string, { title?: string; body?: string }> = {};
    for (const lang of allLocales) {
      const tTitle = getLocaleText(lang, s.chunkId, s.titleKey);
      const tBody = getLocaleText(lang, s.chunkId, s.bodyKey);
      translations[lang] = {
        ...(tTitle !== undefined ? { title: tTitle } : {}),
        ...(tBody !== undefined ? { body: tBody } : {}),
      };
    }

    const flagsRead = new Set<string>();
    const flagsWritten = new Set<string>();
    const flagsCleared = new Set<string>();
    const itemsRead = new Set<string>();
    const itemsAdded = new Set<string>();
    const itemsRemoved = new Set<string>();
    const stats = new Set<string>();
    const axes = new Set<string>();
    const milestones = new Set<string>();

    if (s.condition) {
      const pRefs = collectPredicateRefs(s.condition);
      for (const f of pRefs.flags) flagsRead.add(f);
      for (const it of pRefs.items) itemsRead.add(it);
      for (const st of pRefs.stats) stats.add(st);
      for (const ax of pRefs.axes) axes.add(ax);
    }

    const actions = s.actions.map((a) => {
      if (a.condition) {
        const pRefs = collectPredicateRefs(a.condition);
        for (const f of pRefs.flags) flagsRead.add(f);
        for (const it of pRefs.items) itemsRead.add(it);
        for (const st of pRefs.stats) stats.add(st);
        for (const ax of pRefs.axes) axes.add(ax);
      }
      const eRefs = collectEffectRefs(a.effects);
      for (const f of eRefs.setFlags) flagsWritten.add(f);
      for (const f of eRefs.clearFlags) flagsCleared.add(f);
      for (const it of eRefs.addItems) itemsAdded.add(it);
      for (const it of eRefs.removeItems) itemsRemoved.add(it);
      for (const st of eRefs.stats) stats.add(st);
      for (const ax of eRefs.axes) axes.add(ax);
      for (const m of eRefs.milestones) milestones.add(m);

      const actionTranslations: Record<string, { label?: string; outcomeText?: string }> = {};
      for (const lang of allLocales) {
        const tLabel = getLocaleText(lang, s.chunkId, a.labelKey);
        const tOutcome = getLocaleText(lang, s.chunkId, a.outcomeTextKey);
        actionTranslations[lang] = {
          ...(tLabel !== undefined ? { label: tLabel } : {}),
          ...(tOutcome !== undefined ? { outcomeText: tOutcome } : {}),
        };
      }

      return {
        id: a.id,
        label: getLocaleText(defaultLocale, s.chunkId, a.labelKey) ?? a.id,
        outcomeText: getLocaleText(defaultLocale, s.chunkId, a.outcomeTextKey) ?? "",
        timeCost: a.timeCost,
        ...(a.sfxTag ? { sfxTag: a.sfxTag } : {}),
        ...(a.condition ? { condition: a.condition as Predicate } : {}),
        effects: a.effects as Effect[],
        translations: actionTranslations,
      };
    });

    const missingLocales: string[] = [];
    for (const lang of allLocales) {
      if (lang === defaultLocale) continue;
      const t = translations[lang];
      const missingStorylet = !t?.title?.trim() || !t?.body?.trim();
      const missingAction = actions.some((a) => {
        const at = a.translations[lang];
        return !at?.label?.trim() || !at?.outcomeText?.trim();
      });
      if (missingStorylet || missingAction) {
        missingLocales.push(lang);
      }
    }

    const visits = storyletVisits ? (storyletVisits[s.id] ?? 0) : null;
    const diagnosticCounts = diagCountsByStorylet.get(s.id) ?? { errors: 0, warnings: 0 };

    return {
      id: s.id,
      chunkId: s.chunkId,
      file: relFile,
      bgTag: s.bgTag,
      ...(s.audioTag ? { audioTag: s.audioTag } : {}),
      ...(s.sfxTag ? { sfxTag: s.sfxTag } : {}),
      isBeatCheckpoint: s.isBeatCheckpoint,
      priority: s.priority,
      weight: s.weight,
      cooldownTurns: s.cooldownTurns,
      repeatable: s.repeatable,
      ...(s.condition ? { condition: s.condition as Predicate } : {}),
      ...(s.targetNpc ? { targetNpc: s.targetNpc as StoryletTargetNpc } : {}),
      title,
      body,
      translations,
      missingLocales,
      actions,
      refs: {
        flagsRead: [...flagsRead].sort(),
        flagsWritten: [...flagsWritten].sort(),
        flagsCleared: [...flagsCleared].sort(),
        itemsRead: [...itemsRead].sort(),
        itemsAdded: [...itemsAdded].sort(),
        itemsRemoved: [...itemsRemoved].sort(),
        stats: [...stats].sort(),
        axes: [...axes].sort(),
        milestones: [...milestones].sort(),
      },
      visits,
      diagnosticCounts,
      etag,
      rawJson,
    };
  });

  const chunks: Array<{
    id: string;
    storyletCount: number;
    beatCount: number;
    loadTrigger?: Predicate;
  }> = [];

  if (loaded.bundle.globalChunk.globalStorylets.length > 0) {
    chunks.push({
      id: "global",
      storyletCount: loaded.bundle.globalChunk.globalStorylets.length,
      beatCount: loaded.bundle.globalChunk.globalStorylets.filter((s) => s.isBeatCheckpoint).length,
    });
  }

  for (const ch of w.chunks) {
    const list = loaded.bundle.chunks[ch.id]?.storylets ?? [];
    const manifestEntry = loaded.bundle.manifest.chunks[ch.id];
    chunks.push({
      id: ch.id,
      storyletCount: list.length,
      beatCount: list.filter((s) => s.isBeatCheckpoint).length,
      ...(manifestEntry?.loadTrigger ? { loadTrigger: manifestEntry.loadTrigger } : {}),
    });
  }

  const knownBgTags = new Set<string>();
  const knownAudioTags = new Set<string>();
  const knownSfxTags = new Set<string>();
  for (const s of storylets) {
    knownBgTags.add(s.bgTag);
    if (s.audioTag) knownAudioTags.add(s.audioTag);
    if (s.sfxTag) knownSfxTags.add(s.sfxTag);
    for (const a of s.actions) {
      if (a.sfxTag) knownSfxTags.add(a.sfxTag);
    }
  }
  for (const e of w.endings) {
    knownBgTags.add(e.bgTag);
    if (e.audioTag) knownAudioTags.add(e.audioTag);
    if (e.sfxTag) knownSfxTags.add(e.sfxTag);
  }
  const scenesDir = join(world.dir, "assets/scenes");
  if (existsSync(scenesDir)) {
    try {
      for (const f of readdirSync(scenesDir)) {
        const dot = f.lastIndexOf(".");
        if (dot > 0) knownBgTags.add(f.slice(0, dot));
      }
    } catch {
      // Ignore unreadable scenes dir
    }
  }
  const audioDir = join(world.dir, "assets/audio");
  if (existsSync(audioDir)) {
    try {
      for (const f of readdirSync(audioDir)) {
        const dot = f.lastIndexOf(".");
        if (dot > 0) {
          const stem = f.slice(0, dot);
          knownAudioTags.add(stem);
          knownSfxTags.add(stem);
        }
      }
    } catch {
      // Ignore unreadable audio dir
    }
  }

  return {
    worldDir: world.dir,
    defaultLocale,
    locales: allLocales,
    chunkStrategy: w.chunkStrategy,
    ticksPerPhase: w.ticksPerPhase,
    maxPhase: w.maxPhase,
    chunks,
    stats: w.stats.map((st) => ({
      id: st.id,
      label: st.label,
      min: st.min,
      ...(st.max !== undefined ? { max: st.max } : {}),
    })),
    axes: w.axes.map((ax) => ({ id: ax.id, label: ax.label })),
    items: (w.items ?? []).map((it) => ({ id: it.id, label: it.label, kind: it.kind })),
    milestones: (w.milestones ?? []).map((m) => ({ id: m.id, label: m.label })),
    npcTemplates: (w.cast?.templates ?? []).map((t) => ({
      id: t.id,
      category: t.category,
      role: t.role,
    })),
    knownBgTags: [...knownBgTags].sort(),
    knownAudioTags: [...knownAudioTags].sort(),
    knownSfxTags: [...knownSfxTags].sort(),
    producerConsumerMap: staticRes?.producerConsumerMap ?? { flags: {}, items: {} },
    reportSummary,
    storylets,
    diagnostics,
  };
}

function readWorldConfigForMutation(worldDir: string) {
  const safePath = confinePath(worldDir, "world.json", "world.json");
  const parsed = WorldSourceConfigSchema.safeParse(JSON.parse(readFileSync(safePath, "utf8")));
  return parsed.success ? parsed.data : null;
}

function isAllowedStoryletChunk(
  worldConfig: { chunks: Array<{ id: string }> },
  chunkId: string,
): boolean {
  return chunkId === "global" || worldConfig.chunks.some((c) => c.id === chunkId);
}

function runValidationSafe(worldDir: string): {
  loaded?: ReturnType<typeof loadWorldSource>;
  staticRes?: ReturnType<typeof validateWorldStatic>;
  diagnostics: HarnessDiagnostic[];
} {
  try {
    return runValidationForWorld(worldDir);
  } catch (err) {
    return {
      diagnostics: [
        {
          severity: "error",
          tier: 1,
          code: "WORLD_LOAD_ERROR",
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}

function computeHtmlCspHeader(html: string, frameAncestorOrigin: string): string {
  const scriptHashes: string[] = [];
  const styleHashes: string[] = [];
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = match[1] ?? "";
    if (body.length > 0) {
      scriptHashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
    }
  }
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    const body = match[1] ?? "";
    if (body.length > 0) {
      styleHashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
    }
  }
  const scriptSrc = ["'self'", ...scriptHashes].join(" ");
  const styleSrc = ["'self'", ...styleHashes].join(" ");
  return `frame-ancestors ${frameAncestorOrigin}; default-src 'self'; script-src ${scriptSrc}; style-src ${styleSrc}; img-src 'self' data: blob:; connect-src 'self'`;
}

export function handlePreviewHostRequest(req: Request, ctx: StudioContext): Response {
  const url = new URL(req.url);
  const frameAncestor = `http://${ctx.studioHost}:${ctx.studioPort}`;

  const previewMatch = url.pathname.match(/^\/preview\/([^/]+)(\/.*)?$/);
  if (previewMatch?.[1]) {
    const slug = previewMatch[1];
    const world = findWorld(ctx.rootDir, slug);
    if (!world) return new Response("World Not Found", { status: 404 });
    if (!ctx.shellDir) return new Response("Web shell directory not configured", { status: 500 });
    const distDir = join(world.dir, "dist");
    if (!existsSync(join(distDir, "manifest.json"))) {
      return new Response("World dist/ not built yet", { status: 404 });
    }
    const csp = `frame-ancestors ${frameAncestor}; default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; connect-src 'self'`;
    const res = serveVirtualPreviewRequest(url.pathname, {
      distDir,
      shellDir: ctx.shellDir,
      mountPrefix: `/preview/${slug}`,
      packBaseMeta: `/preview/${slug}/__pack__`,
      cspHeader: csp,
      rangeHeader: req.headers.get("range"),
    });
    if (req.headers.get("origin") === frameAncestor) {
      const headers = new Headers(res.headers);
      headers.set("Access-Control-Allow-Origin", frameAncestor);
      headers.set("Vary", "Origin");
      return new Response(res.body, {
        status: res.status,
        statusText: res.statusText,
        headers,
      });
    }
    return res;
  }

  const reportMatch = url.pathname.match(/^\/report\/([^/]+)$/);
  if (reportMatch?.[1]) {
    const slug = reportMatch[1];
    const world = findWorld(ctx.rootDir, slug);
    if (!world) return new Response("World Not Found", { status: 404 });
    const reportPath = join(world.dir, "report.html");
    if (!existsSync(reportPath)) return new Response("Report Not Found", { status: 404 });
    try {
      const safePath = confinePath(world.dir, "report.html", "report.html");
      const html = readFileSync(safePath, "utf8");
      const csp = computeHtmlCspHeader(html, frameAncestor);
      return new Response(html, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": csp,
        },
      });
    } catch {
      return new Response("Forbidden", { status: 403 });
    }
  }

  return new Response("Not Found", {
    status: 404,
    headers: { "X-Content-Type-Options": "nosniff" },
  });
}

export async function handleStudioRequest(req: Request, ctx: StudioContext): Promise<Response> {
  const url = new URL(req.url);

  if (!isLocalHostHeader(req.headers.get("host"), ctx.studioHost, ctx.studioPort)) {
    return jsonResponse({ error: "Forbidden host" }, 403);
  }

  // Auth exchange
  if (url.pathname === "/auth" && req.method === "GET") {
    const token = url.searchParams.get("token") ?? "";
    if (!token || !safeTokenEquals(token, ctx.launchSecret)) {
      return new Response("Unauthorized", {
        status: 401,
        headers: { "Referrer-Policy": "no-referrer" },
      });
    }
    return new Response(null, {
      status: 302,
      headers: {
        Location: "/",
        "Referrer-Policy": "no-referrer",
        "Set-Cookie": `${SESSION_COOKIE_NAME}=${encodeURIComponent(ctx.launchSecret)}; HttpOnly; SameSite=Strict; Path=/`,
      },
    });
  }

  // Protected API routes
  if (url.pathname.startsWith("/api/")) {
    const isMutating = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
    if (
      !isLocalOriginHeader(req.headers.get("origin"), ctx.studioHost, ctx.studioPort, isMutating)
    ) {
      return jsonResponse({ error: "Forbidden origin" }, 403);
    }
    if (!isAuthenticated(req, ctx)) {
      return jsonResponse({ error: "Unauthorized" }, 401);
    }

    if (url.pathname === "/api/projects" && req.method === "GET") {
      return jsonResponse({ projects: discoverWorlds(ctx.rootDir) });
    }

    // Nested storylet locale overlay update: PUT /api/projects/:slug/storylets/:chunkId/:id/locale/:lang
    const storyletLocaleMatch = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/storylets\/([^/]+)\/([^/]+)\/locale\/([^/]+)$/,
    );
    if (
      storyletLocaleMatch?.[1] &&
      storyletLocaleMatch[2] &&
      storyletLocaleMatch[3] &&
      storyletLocaleMatch[4]
    ) {
      const slug = decodeURIComponent(storyletLocaleMatch[1]);
      const chunkId = decodeURIComponent(storyletLocaleMatch[2]);
      const id = decodeURIComponent(storyletLocaleMatch[3]);
      const lang = decodeURIComponent(storyletLocaleMatch[4]);
      if (req.method !== "PUT") {
        return jsonResponse({ error: "Method Not Allowed" }, 405);
      }
      const world = findWorld(ctx.rootDir, slug);
      if (!world) {
        return jsonResponse({ error: `World "${slug}" not found.` }, 404);
      }
      if (!EntityIdSchema.safeParse(chunkId).success || !EntityIdSchema.safeParse(id).success) {
        return jsonResponse({ error: "Invalid chunkId or storylet id." }, 400);
      }
      if (!LocaleTagSchema.safeParse(lang).success) {
        return jsonResponse({ error: `Invalid locale tag "${lang}".` }, 400);
      }
      const worldConfig = readWorldConfigForMutation(world.dir);
      if (!worldConfig) {
        return jsonResponse({ error: "world.json failed schema validation." }, 400);
      }
      if (!isAllowedStoryletChunk(worldConfig, chunkId)) {
        return jsonResponse({ error: `Chunk "${chunkId}" is not declared in world.json.` }, 400);
      }
      if (!worldConfig.locales.includes(lang)) {
        return jsonResponse({ error: `Locale "${lang}" is not declared in world.json.` }, 400);
      }
      if (lang === worldConfig.defaultLocale) {
        return jsonResponse(
          {
            error: `Cannot write locale overlay for defaultLocale "${lang}"; edit the storylet JSON directly.`,
          },
          400,
        );
      }
      let body: {
        title?: string;
        body?: string;
        actions?: Record<string, { label?: string; outcomeText?: string }>;
      };
      try {
        body = (await req.json()) as typeof body;
      } catch {
        return jsonResponse({ error: "Invalid JSON body." }, 400);
      }
      const globalSplitRel = `locales/${lang}/global_storylets.json`;
      const hasGlobalSplit =
        chunkId === "global" &&
        !worldConfig.chunks.some((c) => c.id === "global_storylets") &&
        existsSync(join(world.dir, globalSplitRel));
      const relOverlay = hasGlobalSplit ? globalSplitRel : `locales/${lang}/${chunkId}.json`;
      try {
        const langDir = confinePath(world.dir, `locales/${lang}`, `locales/${lang}`);
        if (!existsSync(langDir)) mkdirSync(langDir, { recursive: true });
        const safeOverlay = confinePath(world.dir, relOverlay, relOverlay);
        if (existsSync(safeOverlay) && lstatSync(safeOverlay).isSymbolicLink()) {
          return jsonResponse({ error: `Symlink rejected for ${relOverlay}.` }, 400);
        }
        let existing: Record<string, string> = {};
        if (existsSync(safeOverlay)) {
          const parsedExisting = LocaleChunkSchema.safeParse(
            JSON.parse(readFileSync(safeOverlay, "utf8")),
          );
          if (!parsedExisting.success) {
            return jsonResponse({ error: `Existing locale file ${relOverlay} is invalid.` }, 400);
          }
          existing = { ...parsedExisting.data };
        }

        const existingMap = new Map<string, string>(Object.entries(existing));
        const setOrDelete = (key: string, val: string | undefined) => {
          if (val === undefined) return;
          if (val.trim().length === 0) existingMap.delete(key);
          else existingMap.set(key, val);
        };
        setOrDelete(`storylet.${id}.title`, body.title);
        setOrDelete(`storylet.${id}.body`, body.body);
        if (body.actions && typeof body.actions === "object") {
          for (const [actId, actTrans] of Object.entries(body.actions)) {
            if (!EntityIdSchema.safeParse(actId).success) continue;
            setOrDelete(`storylet.${id}.action.${actId}.label`, actTrans?.label);
            setOrDelete(`storylet.${id}.action.${actId}.outcome`, actTrans?.outcomeText);
          }
        }
        const sorted: Record<string, string> = {};
        for (const k of [...existingMap.keys()].sort()) {
          const v = existingMap.get(k);
          if (v !== undefined) sorted[k] = v;
        }
        writeFileAtomic(safeOverlay, `${JSON.stringify(sorted, null, 2)}\n`);
        const refreshed = buildStoryletsPayload(world);
        return jsonResponse({
          ok: true,
          file: relOverlay,
          stale: true,
          payload: refreshed,
        });
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    // Nested storylet item mutation: PUT / DELETE /api/projects/:slug/storylets/:chunkId/:id
    const storyletItemMatch = url.pathname.match(
      /^\/api\/projects\/([^/]+)\/storylets\/([^/]+)\/([^/]+)$/,
    );
    if (storyletItemMatch?.[1] && storyletItemMatch[2] && storyletItemMatch[3]) {
      const slug = decodeURIComponent(storyletItemMatch[1]);
      const chunkId = decodeURIComponent(storyletItemMatch[2]);
      const id = decodeURIComponent(storyletItemMatch[3]);
      const world = findWorld(ctx.rootDir, slug);
      if (!world) {
        return jsonResponse({ error: `World "${slug}" not found.` }, 404);
      }
      if (!EntityIdSchema.safeParse(chunkId).success || !EntityIdSchema.safeParse(id).success) {
        return jsonResponse({ error: "Invalid chunkId or storylet id." }, 400);
      }
      const worldConfig = readWorldConfigForMutation(world.dir);
      if (!worldConfig) {
        return jsonResponse({ error: "world.json failed schema validation." }, 400);
      }
      if (!isAllowedStoryletChunk(worldConfig, chunkId)) {
        return jsonResponse({ error: `Chunk "${chunkId}" is not declared in world.json.` }, 400);
      }

      const relFile = `storylets/${chunkId}/${id}.json`;
      let safePath: string;
      try {
        safePath = confinePath(world.dir, relFile, relFile);
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
      if (!existsSync(safePath)) {
        return jsonResponse({ error: `Storylet "${relFile}" not found.` }, 404);
      }
      if (lstatSync(safePath).isSymbolicLink()) {
        return jsonResponse({ error: `Symlink rejected for ${relFile}.` }, 400);
      }

      const ifMatch = req.headers.get("if-match");
      if (!ifMatch) {
        return jsonResponse({ error: "If-Match header required." }, 428);
      }
      if (!isStrongQuotedEtag(ifMatch)) {
        return jsonResponse({ error: "If-Match must be a strong quoted ETag." }, 412);
      }
      const currentBytes = readFileSync(safePath);
      const currentEtag = sha256Quoted(currentBytes);
      if (ifMatch.trim() !== currentEtag) {
        return jsonResponse(
          {
            error: `Precondition failed: ${relFile} changed on disk.`,
            etag: currentEtag,
          },
          412,
          { ETag: currentEtag },
        );
      }

      if (req.method === "PUT") {
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return jsonResponse({ error: "Invalid JSON body." }, 400);
        }
        const parsed = StoryletSourceSchema.safeParse(body);
        if (!parsed.success) {
          return jsonResponse(
            { error: "Storylet schema validation failed.", issues: parsed.error.issues },
            400,
          );
        }
        if (parsed.data.id !== id) {
          return jsonResponse(
            {
              error: `Storylet id "${parsed.data.id}" must match filename stem "${id}".`,
            },
            400,
          );
        }
        const nextText = `${JSON.stringify(parsed.data, null, 2)}\n`;
        writeFileAtomic(safePath, nextText);
        const nextEtag = sha256Quoted(nextText);
        const refreshed = buildStoryletsPayload(world);
        return jsonResponse(
          {
            ok: true,
            etag: nextEtag,
            stale: true,
            payload: refreshed,
          },
          200,
          { ETag: nextEtag },
        );
      }

      if (req.method === "DELETE") {
        rmSync(safePath);
        const refreshed = buildStoryletsPayload(world);
        return jsonResponse({
          ok: true,
          deletedId: id,
          stale: true,
          payload: refreshed,
        });
      }

      return jsonResponse({ error: "Method Not Allowed" }, 405);
    }

    const match = url.pathname.match(/^\/api\/projects\/([^/]+)\/([a-z-]+)$/);
    if (!match?.[1] || !match[2]) {
      return jsonResponse({ error: "Not Found" }, 404);
    }
    const slug = match[1];
    const action = match[2];
    const world = findWorld(ctx.rootDir, slug);
    if (!world) {
      return jsonResponse({ error: `World "${slug}" not found.` }, 404);
    }

    // GET /api/projects/:slug/world
    if (action === "world" && req.method === "GET") {
      try {
        const safePath = confinePath(world.dir, "world.json", "world.json");
        const rawBytes = readFileSync(safePath);
        const etag = sha256Quoted(rawBytes);
        const parsed = JSON.parse(rawBytes.toString("utf8"));
        const staleInfo = computeStaleness(world.dir);
        const packInfo = inspectCharacterPack(world.dir, parsed);
        const validation = runValidationSafe(world.dir);
        return jsonResponse(
          {
            world: parsed,
            etag,
            stale: staleInfo.stale,
            sourceHash: staleInfo.worldHash,
            dir: world.dir,
            disambiguated: world.disambiguated,
            diagnostics: validation.diagnostics,
            hasCharacterPack: packInfo.hasCharacterPack,
            ...(packInfo.characterPack ? { characterPack: packInfo.characterPack } : {}),
            ...(Object.keys(packInfo.characterPacks).length > 0
              ? { characterPacks: packInfo.characterPacks }
              : {}),
          },
          200,
          { ETag: etag },
        );
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    // PUT /api/projects/:slug/world
    if (action === "world" && req.method === "PUT") {
      const ifMatch = req.headers.get("if-match");
      if (!ifMatch) {
        return jsonResponse({ error: "If-Match header required." }, 428);
      }
      if (!isStrongQuotedEtag(ifMatch)) {
        return jsonResponse({ error: "If-Match must be a strong quoted ETag." }, 412);
      }
      let safePath: string;
      try {
        safePath = confinePath(world.dir, "world.json", "world.json");
        if (lstatSync(safePath).isSymbolicLink()) {
          return jsonResponse({ error: "Symlink rejected for world.json." }, 400);
        }
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      }

      const currentBytes = readFileSync(safePath);
      const currentEtag = sha256Quoted(currentBytes);
      if (ifMatch.trim() !== currentEtag) {
        return jsonResponse(
          {
            error: "Precondition failed: world.json changed on disk.",
            etag: currentEtag,
            world: JSON.parse(currentBytes.toString("utf8")),
          },
          412,
          { ETag: currentEtag },
        );
      }

      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON body." }, 400);
      }
      const parsed = WorldSourceConfigSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          { error: "Schema validation failed.", issues: parsed.error.issues },
          400,
        );
      }

      const nextText = `${JSON.stringify(parsed.data, null, 2)}\n`;
      writeFileAtomic(safePath, nextText);
      const nextEtag = sha256Quoted(nextText);

      let diagnostics: HarnessDiagnostic[] = [];
      let sourceHash: string | undefined;
      try {
        const res = runValidationForWorld(world.dir);
        diagnostics = res.diagnostics;
        sourceHash = res.loaded.worldHash;
      } catch (err) {
        diagnostics = [
          {
            severity: "error",
            tier: 1,
            code: "CROSS_FILE_LOAD_ERROR",
            message: err instanceof Error ? err.message : String(err),
          },
        ];
      }

      const packInfo = inspectCharacterPack(world.dir, parsed.data);
      return jsonResponse(
        {
          world: parsed.data,
          etag: nextEtag,
          sourceHash,
          stale: true,
          diagnostics,
          hasCharacterPack: packInfo.hasCharacterPack,
          ...(packInfo.characterPack ? { characterPack: packInfo.characterPack } : {}),
          ...(Object.keys(packInfo.characterPacks).length > 0
            ? { characterPacks: packInfo.characterPacks }
            : {}),
        },
        200,
        { ETag: nextEtag },
      );
    }

    // POST /api/projects/:slug/validate
    if (action === "validate" && req.method === "POST") {
      const opKey = getWorldOpKey(world.dir);
      if (ctx.activeWorldOps.has(opKey)) {
        return jsonResponse({ error: "World operation already in progress." }, 409);
      }
      ctx.activeWorldOps.add(opKey);
      try {
        const { loaded, diagnostics } = runValidationSafe(world.dir);
        const env = buildEnvelope("validate", world.dir, diagnostics, {
          worldHash: loaded?.worldHash,
        });
        ctx.hub.emit({
          type: "validation_completed",
          slug: world.slug,
          ok: env.ok,
          errorCount: env.summary.errorCount,
          warningCount: env.summary.warningCount,
          timestamp: Date.now(),
        });
        return jsonResponse(env);
      } finally {
        ctx.activeWorldOps.delete(opKey);
      }
    }

    // POST /api/projects/:slug/simulate
    if (action === "simulate" && req.method === "POST") {
      const opKey = getWorldOpKey(world.dir);
      if (ctx.activeWorldOps.has(opKey)) {
        return jsonResponse({ error: "World operation already in progress." }, 409);
      }
      let runs = 5000;
      let seed = 1;
      let strategyInput: string | undefined;
      let strategiesInput: string[] | undefined;
      try {
        const payload = (await req.json().catch(() => ({}))) as {
          runs?: number;
          seed?: number;
          strategy?: string;
          strategies?: string[];
        };
        if (payload.runs !== undefined) runs = Number(payload.runs);
        if (payload.seed !== undefined) seed = Number(payload.seed);
        if (typeof payload.strategy === "string") strategyInput = payload.strategy;
        if (Array.isArray(payload.strategies)) strategiesInput = payload.strategies;
      } catch {
        // Use defaults
      }
      if (!Number.isInteger(runs) || runs < 1 || runs > MAX_SIMULATE_RUNS) {
        return jsonResponse(
          { error: `runs must be an integer between 1 and ${MAX_SIMULATE_RUNS}.` },
          400,
        );
      }
      let strategies: BotStrategy[] | undefined;
      if (strategiesInput && strategiesInput.length > 0) {
        const parsed: BotStrategy[] = [];
        for (const item of strategiesInput) {
          const check = BotStrategySchema.safeParse(item);
          if (!check.success) {
            return jsonResponse(
              {
                error: `Invalid strategy "${String(item)}". Expected one of: ${BotStrategySchema.options.join(", ")}.`,
              },
              400,
            );
          }
          parsed.push(check.data);
        }
        strategies = parsed;
      } else if (strategyInput && strategyInput !== "all") {
        const check = BotStrategySchema.safeParse(strategyInput);
        if (!check.success) {
          return jsonResponse(
            {
              error: `Invalid strategy "${strategyInput}". Expected "all" or one of: ${BotStrategySchema.options.join(", ")}.`,
            },
            400,
          );
        }
        strategies = [check.data];
      }

      ctx.activeWorldOps.add(opKey);
      try {
        const { loaded, staticRes, diagnostics } = runValidationSafe(world.dir);
        if (!loaded || !staticRes || diagnostics.some((d) => d.severity === "error")) {
          const env = buildEnvelope("simulate", world.dir, diagnostics, {
            worldHash: loaded?.worldHash,
            okOverride: false,
          });
          return jsonResponse(env);
        }
        const winBand = loaded.world.qa?.winRateBand;
        const mc = runMonteCarlo(loaded.bundle, {
          totalRuns: runs,
          baseSeed: seed,
          strategies,
          winRateBand: winBand ? { min: winBand[0], max: winBand[1] } : undefined,
          maxEndingShare: loaded.world.qa?.maxEndingShare,
          producerConsumerMap: staticRes.producerConsumerMap,
        });
        const reportData = buildCoverageReportData({
          worldTitle: loaded.world.title,
          bundle: loaded.bundle,
          monteCarlo: mc,
          producerConsumerMap: staticRes.producerConsumerMap,
          diagnostics: mc.diagnostics,
        });
        const reportHtml = generateCoverageReportHtml({
          worldTitle: loaded.world.title,
          bundle: loaded.bundle,
          monteCarlo: mc,
          producerConsumerMap: staticRes.producerConsumerMap,
          diagnostics: mc.diagnostics,
        });
        writeFileAtomic(join(world.dir, "report.json"), `${JSON.stringify(reportData, null, 2)}\n`);
        writeFileAtomic(join(world.dir, "report.html"), reportHtml);

        const env = buildEnvelope("simulate", world.dir, mc.diagnostics, {
          worldHash: loaded.worldHash,
          data: {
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
        });
        ctx.hub.emit({
          type: "simulation_completed",
          slug: world.slug,
          ok: env.ok,
          runs: mc.totalRuns,
          winRate: mc.winRate,
          timestamp: Date.now(),
        });
        return jsonResponse(env);
      } finally {
        ctx.activeWorldOps.delete(opKey);
      }
    }

    // POST /api/projects/:slug/generate-characters
    if (action === "generate-characters" && req.method === "POST") {
      const opKey = getWorldOpKey(world.dir);
      if (ctx.activeWorldOps.has(opKey)) {
        return jsonResponse({ error: "World operation already in progress." }, 409);
      }
      const payload = (await req.json().catch(() => ({}))) as {
        profileId?: string;
        rebuild?: boolean;
      };
      const rawProfile = payload.profileId?.trim();
      const targetProfile = rawProfile && rawProfile !== "mc" ? rawProfile : undefined;

      ctx.activeWorldOps.add(opKey);
      try {
        const safePath = confinePath(world.dir, "world.json", "world.json");
        const parsedWorld = WorldSourceConfigSchema.safeParse(
          JSON.parse(readFileSync(safePath, "utf8")),
        );
        if (!parsedWorld.success) {
          return jsonResponse(
            { error: "world.json failed schema validation.", issues: parsedWorld.error.issues },
            400,
          );
        }

        const generated = await generateDicebearCharacters(
          world.dir,
          parsedWorld.data,
          targetProfile,
        );

        let rebuilt = false;
        const { loaded, diagnostics } = runValidationSafe(world.dir);
        if (
          payload.rebuild !== false &&
          loaded &&
          !diagnostics.some((d) => d.severity === "error")
        ) {
          const exported = exportWorld(loaded, {
            withWebShell: false,
            shellDir: ctx.shellDir,
          });
          rebuilt = true;
          ctx.hub.emit({
            type: "build_completed",
            slug: world.slug,
            ok: true,
            worldHash: exported.worldHash,
            timestamp: Date.now(),
          });
        }

        const packInfo = inspectCharacterPack(world.dir, parsedWorld.data);
        const staleInfo = computeStaleness(world.dir);
        return jsonResponse({
          ok: true,
          profileId: targetProfile ?? "mc",
          outDir: generated.outDir,
          fileCount: generated.generatedFiles.length,
          rebuilt,
          stale: staleInfo.stale,
          diagnostics,
          hasCharacterPack: packInfo.hasCharacterPack,
          ...(packInfo.characterPack ? { characterPack: packInfo.characterPack } : {}),
          ...(Object.keys(packInfo.characterPacks).length > 0
            ? { characterPacks: packInfo.characterPacks }
            : {}),
        });
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      } finally {
        ctx.activeWorldOps.delete(opKey);
      }
    }

    // POST /api/projects/:slug/build
    if (action === "build" && req.method === "POST") {
      const opKey = getWorldOpKey(world.dir);
      if (ctx.activeWorldOps.has(opKey)) {
        return jsonResponse({ error: "Build or export already in progress." }, 409);
      }
      const payload = (await req.json().catch(() => ({}))) as { withWeb?: boolean };
      ctx.activeWorldOps.add(opKey);
      ctx.hub.emit({ type: "build_started", slug: world.slug, timestamp: Date.now() });
      try {
        const { loaded, diagnostics } = runValidationSafe(world.dir);
        if (!loaded || diagnostics.some((d) => d.severity === "error")) {
          const env = buildEnvelope("build", world.dir, diagnostics, {
            worldHash: loaded?.worldHash,
            okOverride: false,
          });
          ctx.hub.emit({
            type: "build_completed",
            slug: world.slug,
            ok: false,
            timestamp: Date.now(),
          });
          return jsonResponse(env);
        }
        const exported = exportWorld(loaded, {
          withWebShell: Boolean(payload.withWeb),
          shellDir: ctx.shellDir,
        });
        const env = buildEnvelope("build", world.dir, diagnostics, {
          worldHash: exported.worldHash,
          data: exported,
        });
        ctx.hub.emit({
          type: "build_completed",
          slug: world.slug,
          ok: true,
          worldHash: exported.worldHash,
          timestamp: Date.now(),
        });
        return jsonResponse(env);
      } finally {
        ctx.activeWorldOps.delete(opKey);
      }
    }

    // GET /api/projects/:slug/events (SSE)
    if (action === "events" && req.method === "GET") {
      const stream = ctx.hub.subscribe(world.slug, world.dir);
      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // GET /api/projects/:slug/export?target=pack|web
    if (action === "export" && req.method === "GET") {
      const opKey = getWorldOpKey(world.dir);
      if (ctx.activeWorldOps.has(opKey)) {
        return jsonResponse({ error: "Build or export already in progress." }, 409);
      }
      const target = url.searchParams.get("target") ?? "pack";
      if (target !== "pack" && target !== "web") {
        return jsonResponse({ error: 'Invalid target; expected "pack" or "web".' }, 400);
      }
      if (target === "web" && !ctx.shellDir) {
        return jsonResponse({ error: "Web shell directory not configured." }, 500);
      }
      const distDir = join(world.dir, target === "web" ? "dist-web" : "dist");
      if (!existsSync(distDir)) {
        return jsonResponse({ error: `${target} build not found. Run build first.` }, 404);
      }
      ctx.activeWorldOps.add(opKey);
      try {
        const files: Record<string, Uint8Array> = {};
        collectSafeZipEntries(distDir, distDir, files);
        const zipped = zipSync(files, { level: 6 });
        return new Response(zipped as BodyInit, {
          status: 200,
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": `attachment; filename="${world.slug}-${target}.zip"`,
            "X-Content-Type-Options": "nosniff",
          },
        });
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      } finally {
        ctx.activeWorldOps.delete(opKey);
      }
    }

    // GET /api/projects/:slug/storylets
    if (action === "storylets" && req.method === "GET") {
      return jsonResponse(buildStoryletsPayload(world));
    }

    // POST /api/projects/:slug/storylets (create new storylet)
    if (action === "storylets" && req.method === "POST") {
      let body: { chunkId?: string; storylet?: unknown };
      try {
        body = (await req.json()) as { chunkId?: string; storylet?: unknown };
      } catch {
        return jsonResponse({ error: "Invalid JSON body." }, 400);
      }
      const chunkId = typeof body.chunkId === "string" ? body.chunkId.trim() : "";
      if (!EntityIdSchema.safeParse(chunkId).success) {
        return jsonResponse({ error: `Invalid chunkId "${chunkId}".` }, 400);
      }
      const worldConfig = readWorldConfigForMutation(world.dir);
      if (!worldConfig) {
        return jsonResponse({ error: "world.json failed schema validation." }, 400);
      }
      if (!isAllowedStoryletChunk(worldConfig, chunkId)) {
        return jsonResponse({ error: `Chunk "${chunkId}" is not declared in world.json.` }, 400);
      }
      const parsed = StoryletSourceSchema.safeParse(body.storylet);
      if (!parsed.success) {
        return jsonResponse(
          { error: "Storylet schema validation failed.", issues: parsed.error.issues },
          400,
        );
      }
      const id = parsed.data.id;
      const relFile = `storylets/${chunkId}/${id}.json`;
      try {
        const chunkDir = confinePath(world.dir, `storylets/${chunkId}`, `storylets/${chunkId}`);
        if (!existsSync(chunkDir)) mkdirSync(chunkDir, { recursive: true });
        const safePath = confinePath(world.dir, relFile, relFile);
        if (existsSync(safePath)) {
          return jsonResponse({ error: `Storylet "${relFile}" already exists.` }, 409);
        }
        const nextText = `${JSON.stringify(parsed.data, null, 2)}\n`;
        writeFileAtomic(safePath, nextText);
        const nextEtag = sha256Quoted(nextText);
        const refreshed = buildStoryletsPayload(world);
        return jsonResponse(
          {
            ok: true,
            id,
            chunkId,
            etag: nextEtag,
            stale: true,
            payload: refreshed,
          },
          201,
          { ETag: nextEtag },
        );
      } catch (err) {
        return jsonResponse({ error: err instanceof Error ? err.message : String(err) }, 400);
      }
    }

    // GET /api/projects/:slug/preview-url
    if (action === "preview-url" && req.method === "GET") {
      const origin = `http://${ctx.previewHost}:${ctx.previewPort}`;
      return jsonResponse({
        previewUrl: `${origin}/preview/${world.slug}/`,
        reportUrl: `${origin}/report/${world.slug}`,
        manifestUrl: `${origin}/preview/${world.slug}/__pack__/manifest.json`,
      });
    }

    return jsonResponse({ error: "Not Found" }, 404);
  }

  // Static SvelteKit UI files
  if (existsSync(ctx.uiBuildDir)) {
    const reqPath = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const candidate = resolve(ctx.uiBuildDir, reqPath);
    if (candidate.startsWith(resolve(ctx.uiBuildDir) + sep) && existsSync(candidate)) {
      const st = lstatSync(candidate);
      if (st.isFile() && !st.isSymbolicLink()) {
        return new Response(readFileSync(candidate), {
          headers: {
            "Content-Type": getMimeType(candidate),
            "X-Content-Type-Options": "nosniff",
          },
        });
      }
    }
    const spaFallback = join(ctx.uiBuildDir, "index.html");
    if (existsSync(spaFallback)) {
      return new Response(readFileSync(spaFallback), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  }

  return new Response("Studio UI build not found. Run bun run build:studio.", { status: 404 });
}

export function generateLaunchSecret(): string {
  return randomBytes(24).toString("hex");
}
