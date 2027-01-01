import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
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
import { unzipSync } from "fflate";
import { StudioEventHub, shouldIgnoreWatcherPath } from "../server/events.ts";
import { startStudioServer } from "../server/index.ts";
import {
  SESSION_COOKIE_NAME,
  type StudioContext,
  discoverWorlds,
  getWorldOpKey,
  handleStudioRequest,
  isLocalHostHeader,
  isLocalOriginHeader,
} from "../server/routes.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const LIGHTHOUSE_DIR = join(REPO_ROOT, "worlds/lighthouse-test");
const SHELL_DIR = join(REPO_ROOT, "apps/web/dist-shell");

const tempDirs: string[] = [];

function makeTemp(prefix = "zs-studio-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function authCookie(authUrl: string): Promise<string> {
  const res = await fetch(authUrl, { redirect: "manual" });
  expect(res.status).toBe(302);
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  const setCookie = res.headers.get("set-cookie") ?? "";
  expect(setCookie).toContain("HttpOnly");
  expect(setCookie).toContain("SameSite=Strict");
  const match = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=[^;]+`));
  expect(match).not.toBeNull();
  return match?.[0] ?? "";
}

describe("@zerostory/studio v2 server", () => {
  test("exact Host/Origin validation (including port and missing Origin on mutations)", () => {
    expect(isLocalHostHeader("127.0.0.1:4173", "127.0.0.1", 4173)).toBe(true);
    expect(isLocalHostHeader("127.0.0.1:9999", "127.0.0.1", 4173)).toBe(false);
    expect(isLocalHostHeader("evil.example:4173", "127.0.0.1", 4173)).toBe(false);
    expect(isLocalOriginHeader("http://127.0.0.1:4173", "127.0.0.1", 4173, true)).toBe(true);
    expect(isLocalOriginHeader("http://127.0.0.1:9999", "127.0.0.1", 4173, true)).toBe(false);
    expect(isLocalOriginHeader(null, "127.0.0.1", 4173, true)).toBe(false);
    expect(isLocalOriginHeader(null, "127.0.0.1", 4173, false)).toBe(true);
  });

  test("watcher ignores build artifacts, reports, git, and tmp files", () => {
    expect(shouldIgnoreWatcherPath("dist/manifest.json")).toBe(true);
    expect(shouldIgnoreWatcherPath("dist-web/index.html")).toBe(true);
    expect(shouldIgnoreWatcherPath(".git/HEAD")).toBe(true);
    expect(shouldIgnoreWatcherPath("node_modules/pkg/index.js")).toBe(true);
    expect(shouldIgnoreWatcherPath("report.html")).toBe(true);
    expect(shouldIgnoreWatcherPath("report.json")).toBe(true);
    expect(shouldIgnoreWatcherPath("world.json.123.tmp")).toBe(true);
    expect(shouldIgnoreWatcherPath("world.json")).toBe(false);
    expect(shouldIgnoreWatcherPath("storylets/chunk_day1/s01.json")).toBe(false);
  });

  test("disambiguates duplicate world slugs deterministically", () => {
    const root = makeTemp();
    for (const folder of ["alpha", "beta"]) {
      const d = join(root, folder);
      mkdirSync(d, { recursive: true });
      writeFileSync(
        join(d, "world.json"),
        JSON.stringify({ slug: "dup-slug", title: `World ${folder}` }),
      );
    }
    const found = discoverWorlds(root);
    expect(found).toHaveLength(2);
    expect(found.map((w) => w.slug)).toEqual(["dup-slug-alpha", "dup-slug-beta"]);
    expect(found.every((w) => w.disambiguated)).toBe(true);
  });

  test("discoverWorlds follows *-local symlinks only, deduplicates by realpath, survives cycles, and keys activeWorldOps canonically", () => {
    const root = makeTemp("zs-studio-sym-root-");
    const external = makeTemp("zs-studio-sym-ext-");
    const extWorldA = join(external, "siam-ext");
    const extWorldB = join(external, "other-ext");
    mkdirSync(extWorldA, { recursive: true });
    mkdirSync(extWorldB, { recursive: true });
    writeFileSync(join(extWorldA, "world.json"), JSON.stringify({ slug: "siam", title: "Siam" }));
    writeFileSync(join(extWorldB, "world.json"), JSON.stringify({ slug: "other", title: "Other" }));

    // Allowed *-local symlink
    symlinkSync(extWorldA, join(root, "siam-local"));
    // Duplicate *-local symlink pointing to same realpath -> must deduplicate
    symlinkSync(extWorldA, join(root, "siam-alias-local"));
    // Non-*-local symlink -> must be ignored
    symlinkSync(extWorldB, join(root, "other-link"));
    // Self-referential symlink cycle ending in -local -> must not hang or throw
    symlinkSync(join(root, "cycle-local"), join(root, "cycle-local"));

    const found = discoverWorlds(root);
    expect(found).toHaveLength(1);
    expect(found[0]?.slug).toBe("siam");
    // Canonical lock key matches across realpath and symlink alias
    expect(getWorldOpKey(join(root, "siam-local"))).toBe(getWorldOpKey(extWorldA));
    expect(getWorldOpKey(join(root, "siam-alias-local"))).toBe(getWorldOpKey(extWorldA));
  });

  // Heavy integration test (auth + ETag flows + simulate/build/export) runs
  // ~5s on slow hosts, over bun's 5s default; 60s keeps the gate deterministic.
  test("handles auth, ETag 428/412, weak/* rejection, validation, simulate, build, export, and cookie-free preview", async () => {
    const root = makeTemp("zs-studio-ext-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    const srv = await startStudioServer({
      rootDir: root,
      port: 0,
      previewPort: 0,
      shellDir: SHELL_DIR,
    });

    try {
      // Unauthenticated -> 401
      const unauth = await fetch(`${srv.url}/api/projects`);
      expect(unauth.status).toBe(401);

      // Bad token -> 401
      const badAuth = await fetch(`${srv.url}/auth?token=wrong`, { redirect: "manual" });
      expect(badAuth.status).toBe(401);

      const cookie = await authCookie(srv.authUrl);

      // Bad Origin on mutation -> 403
      const badOrigin = await fetch(`${srv.url}/api/projects/lighthouse-test/validate`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: "http://evil.example:4173" },
      });
      expect(badOrigin.status).toBe(403);

      // Missing Origin on mutation -> 403
      const noOrigin = await fetch(`${srv.url}/api/projects/lighthouse-test/validate`, {
        method: "POST",
        headers: { Cookie: cookie },
      });
      expect(noOrigin.status).toBe(403);

      // List discovered worlds from external rootDir
      const listRes = await fetch(`${srv.url}/api/projects`, { headers: { Cookie: cookie } });
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as { projects: Array<{ slug: string }> };
      expect(listBody.projects[0]?.slug).toBe("lighthouse-test");

      // GET world returns raw-byte quoted ETag
      const getWorldRes = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
        headers: { Cookie: cookie },
      });
      expect(getWorldRes.status).toBe(200);
      const etag = getWorldRes.headers.get("etag") ?? "";
      expect(etag).toMatch(/^"[a-f0-9]{64}"$/);
      const worldPayload = (await getWorldRes.json()) as { world: Record<string, unknown> };

      // Missing If-Match -> 428
      const noIfMatch = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
        method: "PUT",
        headers: {
          Cookie: cookie,
          Origin: srv.url,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(worldPayload.world),
      });
      expect(noIfMatch.status).toBe(428);

      // Weak ETag and wildcard * rejected -> 412
      for (const badTag of [`W/${etag}`, "*", '"deadbeef"']) {
        const res = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
          method: "PUT",
          headers: {
            Cookie: cookie,
            Origin: srv.url,
            "If-Match": badTag,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(worldPayload.world),
        });
        expect(res.status).toBe(412);
      }

      // Invalid schema -> 400
      const badSchema = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
        method: "PUT",
        headers: {
          Cookie: cookie,
          Origin: srv.url,
          "If-Match": etag,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ nope: true }),
      });
      expect(badSchema.status).toBe(400);

      // Valid PUT returns new ETag + diagnostics
      const putRes = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
        method: "PUT",
        headers: {
          Cookie: cookie,
          Origin: srv.url,
          "If-Match": etag,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...worldPayload.world, authorNotes: "Updated note" }),
      });
      expect(putRes.status).toBe(200);
      const nextEtag = putRes.headers.get("etag") ?? "";
      expect(nextEtag).not.toBe(etag);

      // Simulate runs cap > 10000 -> 400
      const badRuns = await fetch(`${srv.url}/api/projects/lighthouse-test/simulate`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: srv.url,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ runs: 50_000 }),
      });
      expect(badRuns.status).toBe(400);

      // Build + Simulate + report.html on cookie-free preview host
      const buildRes = await fetch(`${srv.url}/api/projects/lighthouse-test/build`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
        body: JSON.stringify({ withWeb: false }),
      });
      expect(buildRes.status).toBe(200);

      const simRes = await fetch(`${srv.url}/api/projects/lighthouse-test/simulate`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
        body: JSON.stringify({ runs: 50, seed: 1 }),
      });
      expect(simRes.status).toBe(200);

      // Simulate with invalid strategy -> 400
      const badStrategy = await fetch(`${srv.url}/api/projects/lighthouse-test/simulate`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
        body: JSON.stringify({ runs: 20, seed: 1, strategy: "not_a_bot" }),
      });
      expect(badStrategy.status).toBe(400);

      // Simulate with smart_human strategy -> 200 with strategyBreakdown
      const smartSimRes = await fetch(`${srv.url}/api/projects/lighthouse-test/simulate`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
        body: JSON.stringify({ runs: 30, seed: 1, strategy: "smart_human" }),
      });
      expect(smartSimRes.status).toBe(200);
      const smartSimBody = (await smartSimRes.json()) as {
        data?: {
          strategies?: string[];
          strategyBreakdown?: Record<string, { runs: number }>;
        };
      };
      expect(smartSimBody.data?.strategies).toEqual(["smart_human"]);
      expect(smartSimBody.data?.strategyBreakdown?.smart_human?.runs).toBe(30);

      // GET /api/projects/:slug/storylets returns full storylet atlas with locales, refs, and report visits
      const storyletsRes = await fetch(`${srv.url}/api/projects/lighthouse-test/storylets`, {
        headers: { Cookie: cookie },
      });
      expect(storyletsRes.status).toBe(200);
      const storyletsBody = (await storyletsRes.json()) as {
        defaultLocale: string;
        locales: string[];
        chunks: Array<{ id: string; storyletCount: number }>;
        reportSummary: { totalRuns: number; maxStoryletVisits: number } | null;
        storylets: Array<{
          id: string;
          chunkId: string;
          file: string;
          title: string;
          translations: Record<string, { title?: string; body?: string }>;
          actions: Array<{ id: string; label: string }>;
          visits: number | null;
          rawJson: string | null;
        }>;
      };
      expect(storyletsBody.defaultLocale).toBe("en");
      expect(storyletsBody.locales).toContain("th");
      expect(storyletsBody.storylets.length).toBeGreaterThanOrEqual(12);
      expect(storyletsBody.reportSummary?.totalRuns).toBe(30);
      const arrival = storyletsBody.storylets.find((s) => s.id === "s01_arrival");
      expect(arrival).toBeDefined();
      expect(arrival?.chunkId).toBe("chunk_day1");
      expect(arrival?.file).toBe("storylets/chunk_day1/s01_arrival.json");
      expect(arrival?.translations.th?.title).toBeTruthy();
      expect(arrival?.visits).toBeGreaterThanOrEqual(0);
      expect(arrival?.rawJson).toContain('"s01_arrival"');

      // Storylet CRUD + secondary locale overlay editing
      const createRes = await fetch(`${srv.url}/api/projects/lighthouse-test/storylets`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: srv.url,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chunkId: "chunk_day1",
          storylet: {
            id: "s99_studio_created",
            bgTag: "rocky_base",
            isBeatCheckpoint: false,
            priority: 1,
            weight: 1,
            cooldownTurns: 0,
            repeatable: false,
            title: "Created In Studio",
            body: "Fresh storylet authored directly from Studio UI.",
            actions: [
              {
                id: "continue",
                label: "Continue",
                outcomeText: "You keep moving.",
                timeCost: 1,
                effects: [{ op: "stat_delta", stat: "sanity", delta: 2 }],
              },
            ],
          },
        }),
      });
      expect(createRes.status).toBe(201);
      const createdEtag = createRes.headers.get("etag") ?? "";
      expect(createdEtag).toMatch(/^"[a-f0-9]{64}"$/);
      expect(existsSync(join(worldDir, "storylets/chunk_day1/s99_studio_created.json"))).toBe(true);

      // Duplicate create -> 409
      const dupCreate = await fetch(`${srv.url}/api/projects/lighthouse-test/storylets`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          Origin: srv.url,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          chunkId: "chunk_day1",
          storylet: {
            id: "s99_studio_created",
            bgTag: "rocky_base",
            title: "Dup",
            body: "Dup",
            actions: [{ id: "a", label: "A", outcomeText: "B" }],
          },
        }),
      });
      expect(dupCreate.status).toBe(409);

      // PUT without If-Match -> 428
      const noEtagPut = await fetch(
        `${srv.url}/api/projects/lighthouse-test/storylets/chunk_day1/s99_studio_created`,
        {
          method: "PUT",
          headers: {
            Cookie: cookie,
            Origin: srv.url,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: "s99_studio_created",
            bgTag: "rocky_base",
            title: "Updated",
            body: "Updated body",
            actions: [{ id: "continue", label: "Go", outcomeText: "Went" }],
          }),
        },
      );
      expect(noEtagPut.status).toBe(428);

      // PUT with wrong ETag -> 412
      const stalePut = await fetch(
        `${srv.url}/api/projects/lighthouse-test/storylets/chunk_day1/s99_studio_created`,
        {
          method: "PUT",
          headers: {
            Cookie: cookie,
            Origin: srv.url,
            "If-Match": '"deadbeef"',
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: "s99_studio_created",
            bgTag: "rocky_base",
            title: "Updated",
            body: "Updated body",
            actions: [{ id: "continue", label: "Go", outcomeText: "Went" }],
          }),
        },
      );
      expect(stalePut.status).toBe(412);

      // PUT valid storylet update -> 200 with rotated ETag
      const validPut = await fetch(
        `${srv.url}/api/projects/lighthouse-test/storylets/chunk_day1/s99_studio_created`,
        {
          method: "PUT",
          headers: {
            Cookie: cookie,
            Origin: srv.url,
            "If-Match": createdEtag,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            id: "s99_studio_created",
            bgTag: "lantern_room",
            isBeatCheckpoint: true,
            priority: 5,
            weight: 1,
            cooldownTurns: 0,
            repeatable: false,
            title: "Updated In Studio",
            body: "Updated body text.",
            actions: [
              {
                id: "continue",
                label: "Proceed",
                outcomeText: "You step upward.",
                timeCost: 1,
                effects: [],
              },
            ],
          }),
        },
      );
      expect(validPut.status).toBe(200);
      const updatedEtag = validPut.headers.get("etag") ?? "";
      expect(updatedEtag).not.toBe(createdEtag);
      expect(
        readFileSync(join(worldDir, "storylets/chunk_day1/s99_studio_created.json"), "utf8"),
      ).toContain("Updated In Studio");

      // PUT secondary locale overlay -> 200; default locale -> 400
      const badLocRes = await fetch(
        `${srv.url}/api/projects/lighthouse-test/storylets/chunk_day1/s99_studio_created/locale/en`,
        {
          method: "PUT",
          headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
          body: JSON.stringify({ title: "Nope" }),
        },
      );
      expect(badLocRes.status).toBe(400);

      const thLocRes = await fetch(
        `${srv.url}/api/projects/lighthouse-test/storylets/chunk_day1/s99_studio_created/locale/th`,
        {
          method: "PUT",
          headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
          body: JSON.stringify({
            title: "สร้างจากสตูดิโอ",
            body: "เนื้อเรื่องทดสอบ",
            actions: { continue: { label: "ไปต่อ", outcomeText: "คุณเดินต่อไป" } },
          }),
        },
      );
      expect(thLocRes.status).toBe(200);
      expect(readFileSync(join(worldDir, "locales/th/chunk_day1.json"), "utf8")).toContain(
        "สร้างจากสตูดิโอ",
      );

      // DELETE storylet with current ETag -> 200 and removes file
      const delRes = await fetch(
        `${srv.url}/api/projects/lighthouse-test/storylets/chunk_day1/s99_studio_created`,
        {
          method: "DELETE",
          headers: {
            Cookie: cookie,
            Origin: srv.url,
            "If-Match": updatedEtag,
          },
        },
      );
      expect(delRes.status).toBe(200);
      expect(existsSync(join(worldDir, "storylets/chunk_day1/s99_studio_created.json"))).toBe(
        false,
      );

      // Export pack zip
      const zipRes = await fetch(`${srv.url}/api/projects/lighthouse-test/export?target=pack`, {
        headers: { Cookie: cookie },
      });
      expect(zipRes.status).toBe(200);
      const unzipped = unzipSync(new Uint8Array(await zipRes.arrayBuffer()));
      expect(unzipped["manifest.json"]).toBeDefined();

      // Reject symlink inside dist/ during zip export
      const outside = makeTemp("zs-sym-");
      writeFileSync(join(outside, "leak.txt"), "secret");
      symlinkSync(join(outside, "leak.txt"), join(worldDir, "dist/leak.txt"));
      const symZip = await fetch(`${srv.url}/api/projects/lighthouse-test/export?target=pack`, {
        headers: { Cookie: cookie },
      });
      expect(symZip.status).toBe(400);
      rmSync(join(worldDir, "dist/leak.txt"), { force: true });

      // Cookie-free preview host returns distinct origin and CSP hashes
      const urlsRes = await fetch(`${srv.url}/api/projects/lighthouse-test/preview-url`, {
        headers: { Cookie: cookie },
      });
      const urls = (await urlsRes.json()) as {
        previewUrl: string;
        reportUrl: string;
        manifestUrl: string;
      };
      expect(urls.previewUrl.startsWith("http://localhost:")).toBe(true);
      expect(urls.previewUrl).not.toContain("127.0.0.1");

      const prevIndex = await fetch(urls.previewUrl);
      expect(prevIndex.status).toBe(200);
      expect(prevIndex.headers.get("x-content-type-options")).toBe("nosniff");
      expect(prevIndex.headers.get("set-cookie")).toBeNull();
      const prevHtml = await prevIndex.text();
      expect(prevHtml).toContain('content="/preview/lighthouse-test/__pack__"');

      const reportRes = await fetch(urls.reportUrl);
      expect(reportRes.status).toBe(200);
      expect(reportRes.headers.get("x-content-type-options")).toBe("nosniff");
      const csp = reportRes.headers.get("content-security-policy") ?? "";
      expect(csp).toContain(`frame-ancestors ${srv.url}`);
      expect(csp).toContain("'sha256-");
      expect(existsSync(join(worldDir, "report.html"))).toBe(true);
      expect(readFileSync(join(worldDir, "world.json"), "utf8")).toContain("Updated note");
    } finally {
      srv.stop();
    }
  }, 60_000);

  test("reports hasCharacterPack, characterPack, and MISSING_CHARACTER_PACK warning when pack is absent", async () => {
    const root = makeTemp("zs-studio-rig-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    const srv = await startStudioServer({
      rootDir: root,
      port: 0,
      previewPort: 0,
      shellDir: SHELL_DIR,
    });

    try {
      const cookie = await authCookie(srv.authUrl);

      // Present pack -> hasCharacterPack: true and parsed schemaVersion: 2 manifest
      const withPackRes = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
        headers: { Cookie: cookie },
      });
      expect(withPackRes.status).toBe(200);
      const withPack = (await withPackRes.json()) as {
        hasCharacterPack: boolean;
        characterPack?: { schemaVersion?: number; slots?: unknown[] };
      };
      expect(withPack.hasCharacterPack).toBe(true);
      expect(withPack.characterPack?.schemaVersion).toBe(2);
      expect((withPack.characterPack?.slots ?? []).length).toBeGreaterThan(0);

      // Remove character pack -> hasCharacterPack: false and validate emits MISSING_CHARACTER_PACK warning
      rmSync(join(worldDir, "assets/characters"), { recursive: true, force: true });
      const missingRes = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
        headers: { Cookie: cookie },
      });
      expect(missingRes.status).toBe(200);
      const missing = (await missingRes.json()) as {
        hasCharacterPack: boolean;
        characterPack?: unknown;
      };
      expect(missing.hasCharacterPack).toBe(false);
      expect(missing.characterPack).toBeUndefined();

      const valRes = await fetch(`${srv.url}/api/projects/lighthouse-test/validate`, {
        method: "POST",
        headers: { Cookie: cookie, Origin: srv.url },
      });
      expect(valRes.status).toBe(200);
      const valJson = (await valRes.json()) as {
        diagnostics: Array<{ code: string; severity: string }>;
      };
      const warn = valJson.diagnostics.find((d) => d.code === "MISSING_CHARACTER_PACK");
      expect(warn).toBeDefined();
      expect(warn?.severity).toBe("warning");

      // GET /world also returns current validator diagnostics
      const missingDiag = (missing as { diagnostics?: Array<{ code: string; severity: string }> })
        .diagnostics;
      expect(missingDiag?.some((d) => d.code === "MISSING_CHARACTER_PACK")).toBe(true);
    } finally {
      srv.stop();
    }
  });

  test("returns structured validator diagnostics instead of 500 on broken source files", async () => {
    const root = makeTemp("zs-studio-broken-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    // 1. Corrupt a storylet JSON file -> STORYLET_PARSE_ERROR
    writeFileSync(join(worldDir, "storylets/chunk_day1/broken.json"), "{ invalid json");

    const srv = await startStudioServer({
      rootDir: root,
      port: 0,
      previewPort: 0,
      shellDir: SHELL_DIR,
    });

    try {
      const cookie = await authCookie(srv.authUrl);

      const worldRes = await fetch(`${srv.url}/api/projects/lighthouse-test/world`, {
        headers: { Cookie: cookie },
      });
      expect(worldRes.status).toBe(200);
      const worldJson = (await worldRes.json()) as {
        diagnostics: Array<{ code: string; severity: string; message: string }>;
      };
      expect(worldJson.diagnostics.some((d) => d.code === "STORYLET_PARSE_ERROR")).toBe(true);

      // GET /storylets still returns 200 with valid storylets + parse error diagnostic
      const brokenStoryletsRes = await fetch(`${srv.url}/api/projects/lighthouse-test/storylets`, {
        headers: { Cookie: cookie },
      });
      expect(brokenStoryletsRes.status).toBe(200);
      const brokenStorylets = (await brokenStoryletsRes.json()) as {
        storylets: Array<{ id: string }>;
        diagnostics: Array<{ code: string }>;
      };
      expect(brokenStorylets.storylets.length).toBeGreaterThan(0);
      expect(brokenStorylets.diagnostics.some((d) => d.code === "STORYLET_PARSE_ERROR")).toBe(true);

      for (const action of ["validate", "build", "simulate"] as const) {
        const res = await fetch(`${srv.url}/api/projects/lighthouse-test/${action}`, {
          method: "POST",
          headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          ok: boolean;
          summary: { errorCount: number };
          diagnostics: Array<{ code: string; severity: string }>;
        };
        expect(body.ok).toBe(false);
        expect(body.summary.errorCount).toBeGreaterThanOrEqual(1);
        expect(body.diagnostics.some((d) => d.code === "STORYLET_PARSE_ERROR")).toBe(true);
      }

      // 2. Break world.json schema so loadWorldSource throws -> WORLD_LOAD_ERROR (not 500)
      const brokenWorld = JSON.parse(readFileSync(join(worldDir, "world.json"), "utf8")) as Record<
        string,
        unknown
      >;
      brokenWorld.maxPhase = -1;
      writeFileSync(join(worldDir, "world.json"), JSON.stringify(brokenWorld, null, 2));

      for (const action of ["validate", "build", "simulate"] as const) {
        const res = await fetch(`${srv.url}/api/projects/lighthouse-test/${action}`, {
          method: "POST",
          headers: { Cookie: cookie, Origin: srv.url, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
          ok: boolean;
          summary: { errorCount: number };
          diagnostics: Array<{ code: string; severity: string }>;
        };
        expect(body.ok).toBe(false);
        expect(body.summary.errorCount).toBe(1);
        expect(body.diagnostics[0]?.code).toBe("WORLD_LOAD_ERROR");
      }
    } finally {
      srv.stop();
    }
  });

  test("activeWorldOps guard is atomic: opKey added before any await, concurrent ops get 409, and no Set leaks on success or early-validation paths", async () => {
    const root = makeTemp("zs-studio-guard-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    // Give the fixture a dicebear generator so generate-characters can succeed offline.
    const worldConfig = JSON.parse(readFileSync(join(worldDir, "world.json"), "utf8")) as {
      character: Record<string, unknown>;
    };
    worldConfig.character.generator = {
      kind: "dicebear",
      styleId: "notionists",
      seed: "guard-race",
      variants: 1,
    };
    writeFileSync(join(worldDir, "world.json"), JSON.stringify(worldConfig, null, 2));

    const launchSecret = "***";
    const ctx: StudioContext = {
      rootDir: root,
      uiBuildDir: join(root, "unused-ui-build"),
      launchSecret,
      studioPort: 4173,
      previewPort: 0,
      studioHost: "127.0.0.1",
      previewHost: "localhost",
      hub: new StudioEventHub(),
      activeWorldOps: new Set<string>(),
    };
    const opKey = getWorldOpKey(worldDir);
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(launchSecret)}`;
    const post = (action: string, body: unknown): Request =>
      new Request(`http://127.0.0.1:4173/api/projects/lighthouse-test/${action}`, {
        method: "POST",
        headers: {
          Host: "127.0.0.1:4173",
          Cookie: cookie,
          Origin: "http://127.0.0.1:4173",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

    try {
      // simulate: the handler body runs synchronously up to its first await
      // (req.json()), so the guard entry MUST already exist at this point —
      // this pins check-and-add atomicity (a check-then-await-then-add race
      // would leave the Set empty here and let a concurrent op through).
      const firstSim = handleStudioRequest(post("simulate", { runs: 10, seed: 1 }), ctx);
      expect(ctx.activeWorldOps.has(opKey)).toBe(true);

      const secondSim = await handleStudioRequest(post("simulate", { runs: 10, seed: 2 }), ctx);
      expect(secondSim.status).toBe(409);

      const firstSimRes = await firstSim;
      expect(firstSimRes.status).toBe(200);
      // Success path: opKey released, no leak.
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      // simulate early-validation errors also release the guard.
      const badRuns = await handleStudioRequest(post("simulate", { runs: 50_000 }), ctx);
      expect(badRuns.status).toBe(400);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      const badStrategy = await handleStudioRequest(
        post("simulate", { runs: 10, strategy: "not_a_bot" }),
        ctx,
      );
      expect(badStrategy.status).toBe(400);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      // generate-characters: same atomicity + 409 serialization.
      const firstGen = handleStudioRequest(post("generate-characters", { rebuild: false }), ctx);
      expect(ctx.activeWorldOps.has(opKey)).toBe(true);

      const secondGen = await handleStudioRequest(
        post("generate-characters", { rebuild: false }),
        ctx,
      );
      expect(secondGen.status).toBe(409);

      const firstGenRes = await firstGen;
      expect(firstGenRes.status).toBe(200);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      // generate-characters early-validation error (invalid world.json)
      // releases the guard too.
      const broken = JSON.parse(readFileSync(join(worldDir, "world.json"), "utf8")) as {
        maxPhase: number;
      };
      broken.maxPhase = -1;
      writeFileSync(join(worldDir, "world.json"), JSON.stringify(broken, null, 2));
      const badWorld = await handleStudioRequest(
        post("generate-characters", { rebuild: false }),
        ctx,
      );
      expect(badWorld.status).toBe(400);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);
    } finally {
      ctx.hub.closeAll();
    }
  });

  test("storylet mutation guard: shared worldConfig/chunk-allowlist preamble pins 400 bodies on all three storylet write routes and guard order", async () => {
    const root = makeTemp("zs-studio-mutguard-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });
    const worldJsonPath = join(worldDir, "world.json");
    const goodWorldJson = readFileSync(worldJsonPath, "utf8");

    const ctx: StudioContext = {
      rootDir: root,
      uiBuildDir: join(root, "unused-ui-build"),
      launchSecret: "storylet-guard-secret",
      studioPort: 4173,
      previewPort: 0,
      studioHost: "127.0.0.1",
      previewHost: "localhost",
      hub: new StudioEventHub(),
      activeWorldOps: new Set<string>(),
    };
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(ctx.launchSecret)}`;
    const apiReq = (method: string, path: string, body?: unknown): Request =>
      new Request(`http://127.0.0.1:4173${path}`, {
        method,
        headers: {
          Host: "127.0.0.1:4173",
          Cookie: cookie,
          Origin: "http://127.0.0.1:4173",
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    // The three routes sharing the guard preamble: locale-overlay PUT,
    // storylet-item PUT, and storylet-create POST.
    const guardRoutes: Array<{ make: (chunkId: string) => Request }> = [
      {
        make: (chunkId) =>
          apiReq("PUT", `/api/projects/lighthouse-test/storylets/${chunkId}/s01_arrival/locale/th`),
      },
      {
        make: (chunkId) => apiReq("PUT", `/api/projects/lighthouse-test/storylets/${chunkId}/s99`),
      },
      {
        make: (chunkId) =>
          apiReq("POST", "/api/projects/lighthouse-test/storylets", {
            chunkId,
            storylet: {},
          }),
      },
    ];

    try {
      // Phase 1: world.json is valid JSON but schema-invalid (maxPhase < 1)
      // -> every guarded route must 400 with the schema-validation body.
      const brokenWorld = JSON.parse(goodWorldJson) as Record<string, unknown>;
      brokenWorld.maxPhase = -1;
      writeFileSync(worldJsonPath, JSON.stringify(brokenWorld, null, 2));
      for (const route of guardRoutes) {
        const res = await handleStudioRequest(route.make("chunk_day1"), ctx);
        expect(res.status).toBe(400);
        expect((await res.json()) as { error: string }).toEqual({
          error: "world.json failed schema validation.",
        });
      }

      // Phase 2: guard order — the schema-validation null-check fires BEFORE
      // the chunk allowlist, even when the chunk is also undeclared.
      const orderRes = await handleStudioRequest(
        apiReq("POST", "/api/projects/lighthouse-test/storylets", {
          chunkId: "chunk_missing",
          storylet: {},
        }),
        ctx,
      );
      expect(orderRes.status).toBe(400);
      expect((await orderRes.json()) as { error: string }).toEqual({
        error: "world.json failed schema validation.",
      });

      // Phase 3: valid world.json + undeclared chunk -> chunk-allowlist body.
      writeFileSync(worldJsonPath, goodWorldJson);
      for (const route of guardRoutes) {
        const res = await handleStudioRequest(route.make("chunk_missing"), ctx);
        expect(res.status).toBe(400);
        expect((await res.json()) as { error: string }).toEqual({
          error: `Chunk "chunk_missing" is not declared in world.json.`,
        });
      }
    } finally {
      ctx.hub.closeAll();
    }
  });

  test("withWorldOpLock serializes validate/build/export: 409 fast-fail with per-route message, synchronous lock hold, and guard release on success and early-validation paths", async () => {
    const root = makeTemp("zs-studio-lock-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    const launchSecret = "test-launch-secret";
    const ctx: StudioContext = {
      rootDir: root,
      uiBuildDir: join(root, "unused-ui-build"),
      launchSecret,
      studioPort: 4173,
      previewPort: 0,
      studioHost: "127.0.0.1",
      previewHost: "localhost",
      hub: new StudioEventHub(),
      activeWorldOps: new Set<string>(),
    };
    const opKey = getWorldOpKey(worldDir);
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(launchSecret)}`;
    const post = (action: string, body: unknown): Request =>
      new Request(`http://127.0.0.1:4173/api/projects/lighthouse-test/${action}`, {
        method: "POST",
        headers: {
          Host: "127.0.0.1:4173",
          Cookie: cookie,
          Origin: "http://127.0.0.1:4173",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    const getExport = (query: string): Request =>
      new Request(`http://127.0.0.1:4173/api/projects/lighthouse-test/export?${query}`, {
        method: "GET",
        headers: { Host: "127.0.0.1:4173", Cookie: cookie },
      });

    try {
      // validate: the guard entry exists synchronously after dispatch (before any
      // await), and a concurrent validate fast-fails with the world-op message.
      const v1 = handleStudioRequest(post("validate", {}), ctx);
      expect(ctx.activeWorldOps.has(opKey)).toBe(true);
      const v2 = await handleStudioRequest(post("validate", {}), ctx);
      expect(v2.status).toBe(409);
      expect(((await v2.json()) as { error: string }).error).toBe(
        "World operation already in progress.",
      );
      expect((await v1).status).toBe(200);
      // Success path: opKey released, no leak.
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      // build: while held, export fast-fails with the build/export message even for
      // an invalid target (the fast-fail check precedes target validation), and so
      // does validate — the lock is shared across routes via the canonical opKey.
      // Both busy requests must be issued synchronously before any await: the build
      // body is fully synchronous, so its guard is released at the first microtask.
      const b1 = handleStudioRequest(post("build", {}), ctx);
      expect(ctx.activeWorldOps.has(opKey)).toBe(true);
      const eBusyP = handleStudioRequest(getExport("target=bogus"), ctx);
      const vBusyP = handleStudioRequest(post("validate", {}), ctx);
      const [eBusy, vBusy] = await Promise.all([eBusyP, vBusyP]);
      expect(eBusy.status).toBe(409);
      expect(((await eBusy.json()) as { error: string }).error).toBe(
        "Build or export already in progress.",
      );
      expect(vBusy.status).toBe(409);
      const b1Res = await b1;
      expect(b1Res.status).toBe(200);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      // export success (dist/ exists from the build above): zip 200, guard released.
      const e1 = handleStudioRequest(getExport("target=pack"), ctx);
      expect(ctx.activeWorldOps.has(opKey)).toBe(true);
      const bBusy = await handleStudioRequest(post("build", {}), ctx);
      expect(bBusy.status).toBe(409);
      const e1Res = await e1;
      expect(e1Res.status).toBe(200);
      expect(e1Res.headers.get("content-type")).toBe("application/zip");
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      // export early-validation paths release the guard too: missing dist -> 404,
      // web target without shellDir -> 500, invalid target -> 400.
      rmSync(join(worldDir, "dist"), { recursive: true, force: true });
      const e404 = await handleStudioRequest(getExport("target=pack"), ctx);
      expect(e404.status).toBe(404);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);
      const e500 = await handleStudioRequest(getExport("target=web"), ctx);
      expect(e500.status).toBe(500);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);
      const e400 = await handleStudioRequest(getExport("target=bogus"), ctx);
      expect(e400.status).toBe(400);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);

      // build with a broken world.json still answers 200 (ok:false envelope)
      // and releases the guard.
      const broken = JSON.parse(readFileSync(join(worldDir, "world.json"), "utf8")) as {
        maxPhase: number;
      };
      broken.maxPhase = -1;
      writeFileSync(join(worldDir, "world.json"), JSON.stringify(broken, null, 2));
      const bBad = await handleStudioRequest(post("build", {}), ctx);
      expect(bBad.status).toBe(200);
      expect(((await bBad.json()) as { ok: boolean }).ok).toBe(false);
      expect(ctx.activeWorldOps.has(opKey)).toBe(false);
    } finally {
      ctx.hub.closeAll();
    }
  });
});
