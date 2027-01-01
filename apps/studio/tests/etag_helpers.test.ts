import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { StudioEventHub } from "../server/events.ts";
import {
  SESSION_COOKIE_NAME,
  type StudioContext,
  enforceIfMatchEtag,
  handleStudioRequest,
  writeStoryletAndRespond,
} from "../server/routes.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const LIGHTHOUSE_DIR = join(REPO_ROOT, "worlds/lighthouse-test");

const tempDirs: string[] = [];

function makeTemp(prefix = "zs-etag-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sha256Quoted(text: string | Buffer): string {
  return `"${createHash("sha256").update(text).digest("hex")}"`;
}

const VALID_STORYLET = {
  id: "s99_etag_helper",
  bgTag: "rocky_base",
  isBeatCheckpoint: false,
  priority: 1,
  weight: 1,
  cooldownTurns: 0,
  repeatable: false,
  title: "Etag Helper",
  body: "Storylet body used to pin the shared write helper.",
  actions: [
    {
      id: "continue",
      label: "Continue",
      outcomeText: "You keep moving.",
      timeCost: 1,
      effects: [],
    },
  ],
};

describe("shared ETag precondition guard (enforceIfMatchEtag)", () => {
  test("missing If-Match -> 428 with the required-header body and no ETag header", async () => {
    const dir = makeTemp();
    const filePath = join(dir, "world.json");
    writeFileSync(filePath, '{"a":1}\n');
    const req = new Request("http://127.0.0.1:4173/whatever");

    const res = enforceIfMatchEtag(req, filePath, "world.json");
    expect(res?.status).toBe(428);
    expect(res?.headers.get("ETag")).toBeNull();
    expect(await res?.json()).toEqual({ error: "If-Match header required." });
  });

  test("weak, wildcard, and unquoted ETags -> 412 with the strong-quoted body", async () => {
    const dir = makeTemp();
    const filePath = join(dir, "world.json");
    const text = '{"a":1}\n';
    writeFileSync(filePath, text);
    const currentEtag = sha256Quoted(text);

    for (const badTag of [`W/${currentEtag}`, "*", "deadbeef", `'${currentEtag}'`]) {
      const req = new Request("http://127.0.0.1:4173/whatever", {
        headers: { "If-Match": badTag },
      });
      const res = enforceIfMatchEtag(req, filePath, "world.json");
      expect(res?.status).toBe(412);
      expect(await res?.json()).toEqual({ error: "If-Match must be a strong quoted ETag." });
    }
  });

  test("strong-but-stale ETag -> 412 with fileLabel message, current etag body + ETag header", async () => {
    const dir = makeTemp();
    const relFile = "storylets/chunk_day1/s99_etag_helper.json";
    const filePath = join(dir, relFile);
    mkdirSync(dirname(filePath), { recursive: true });
    const text = '{"a":1}\n';
    writeFileSync(filePath, text);
    const currentEtag = sha256Quoted(text);

    const req = new Request("http://127.0.0.1:4173/whatever", {
      headers: { "If-Match": '"deadbeef"' },
    });
    const res = enforceIfMatchEtag(req, filePath, relFile);
    expect(res?.status).toBe(412);
    expect(res?.headers.get("ETag")).toBe(currentEtag);
    const body = (await res?.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["error", "etag"]);
    expect(body.error).toBe(`Precondition failed: ${relFile} changed on disk.`);
    expect(body.etag).toBe(currentEtag);
  });

  test("matching ETag (incl. surrounding whitespace) -> null; extraBody merges after etag", async () => {
    const dir = makeTemp();
    const filePath = join(dir, "world.json");
    const text = '{"a":1}\n';
    writeFileSync(filePath, text);
    const currentEtag = sha256Quoted(text);
    const extraBody = (currentBytes: Buffer) => ({
      world: JSON.parse(currentBytes.toString("utf8")),
    });

    const okReq = new Request("http://127.0.0.1:4173/whatever", {
      headers: { "If-Match": `  ${currentEtag}  ` },
    });
    expect(enforceIfMatchEtag(okReq, filePath, "world.json", extraBody)).toBeNull();

    const staleReq = new Request("http://127.0.0.1:4173/whatever", {
      headers: { "If-Match": '"deadbeef"' },
    });
    const res = enforceIfMatchEtag(staleReq, filePath, "world.json", extraBody);
    expect(res?.status).toBe(412);
    const body = (await res?.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["error", "etag", "world"]);
    expect(body.world).toEqual({ a: 1 });
  });
});

describe("shared storylet write-and-respond helper (writeStoryletAndRespond)", () => {
  test("200 shape: pretty JSON + trailing newline on disk, rotated ETag body/header", async () => {
    const dir = makeTemp();
    const world = {
      slug: "lighthouse-test",
      baseSlug: "lighthouse-test",
      disambiguated: false,
      title: "Lighthouse",
      dir,
      stale: false,
      hasDist: false,
      hasReport: false,
    };
    const safePath = join(dir, "storylets", "chunk_day1", "s99_etag_helper.json");
    mkdirSync(dirname(safePath), { recursive: true });

    const res = writeStoryletAndRespond(world, safePath, VALID_STORYLET, 200);
    expect(res.status).toBe(200);
    expect(existsSync(safePath)).toBe(true);
    const written = readFileSync(safePath, "utf8");
    expect(written).toBe(`${JSON.stringify(VALID_STORYLET, null, 2)}\n`);

    const nextEtag = sha256Quoted(written);
    expect(res.headers.get("ETag")).toBe(nextEtag);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["ok", "etag", "stale", "payload"]);
    expect(body.ok).toBe(true);
    expect(body.etag).toBe(nextEtag);
    expect(body.stale).toBe(true);
    expect(body.payload).toBeTruthy();
  });

  test("201 shape with extraBody: id/chunkId merge between ok and etag", async () => {
    const dir = makeTemp();
    const world = {
      slug: "lighthouse-test",
      baseSlug: "lighthouse-test",
      disambiguated: false,
      title: "Lighthouse",
      dir,
      stale: false,
      hasDist: false,
      hasReport: false,
    };
    const safePath = join(dir, "storylets", "chunk_day1", "s99_etag_helper.json");
    mkdirSync(dirname(safePath), { recursive: true });

    const res = writeStoryletAndRespond(world, safePath, VALID_STORYLET, 201, {
      id: VALID_STORYLET.id,
      chunkId: "chunk_day1",
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(["ok", "id", "chunkId", "etag", "stale", "payload"]);
    expect(body.id).toBe(VALID_STORYLET.id);
    expect(body.chunkId).toBe("chunk_day1");
    expect(res.headers.get("ETag")).toBe(sha256Quoted(readFileSync(safePath, "utf8")));
  });
});

describe("storylet/world mutation routes wired to the shared helpers", () => {
  test("world PUT stale If-Match -> 412 echoes parsed world.json; POST/PUT storylet bodies pin helper output", async () => {
    const root = makeTemp("zs-etag-route-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    const ctx: StudioContext = {
      rootDir: root,
      uiBuildDir: join(root, "unused-ui-build"),
      launchSecret: "etag-route-secret",
      studioPort: 4173,
      previewPort: 0,
      studioHost: "127.0.0.1",
      previewHost: "localhost",
      hub: new StudioEventHub(),
      activeWorldOps: new Set<string>(),
    };
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(ctx.launchSecret)}`;
    const apiReq = (
      method: string,
      path: string,
      body?: unknown,
      extraHeaders: Record<string, string> = {},
    ): Request =>
      new Request(`http://127.0.0.1:4173${path}`, {
        method,
        headers: {
          Host: "127.0.0.1:4173",
          Cookie: cookie,
          Origin: "http://127.0.0.1:4173",
          "Content-Type": "application/json",
          ...extraHeaders,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });

    try {
      // World PUT with a strong-but-stale ETag -> 412 with the world echo body.
      const worldBytes = readFileSync(join(worldDir, "world.json"));
      const currentEtag = sha256Quoted(worldBytes);
      const staleWorld = await handleStudioRequest(
        apiReq(
          "PUT",
          "/api/projects/lighthouse-test/world",
          { nope: true },
          {
            "If-Match": '"deadbeef"',
          },
        ),
        ctx,
      );
      expect(staleWorld.status).toBe(412);
      expect(staleWorld.headers.get("ETag")).toBe(currentEtag);
      const staleBody = (await staleWorld.json()) as Record<string, unknown>;
      expect(Object.keys(staleBody)).toEqual(["error", "etag", "world"]);
      expect(staleBody.error).toBe("Precondition failed: world.json changed on disk.");
      expect(staleBody.etag).toBe(currentEtag);
      expect(staleBody.world).toEqual(JSON.parse(worldBytes.toString("utf8")));

      // Storylet POST create -> 201 with id/chunkId in the helper body shape.
      const createRes = await handleStudioRequest(
        apiReq("POST", "/api/projects/lighthouse-test/storylets", {
          chunkId: "chunk_day1",
          storylet: VALID_STORYLET,
        }),
        ctx,
      );
      expect(createRes.status).toBe(201);
      const createBody = (await createRes.json()) as Record<string, unknown>;
      expect(Object.keys(createBody)).toEqual(["ok", "id", "chunkId", "etag", "stale", "payload"]);
      expect(createBody.id).toBe(VALID_STORYLET.id);
      expect(createBody.chunkId).toBe("chunk_day1");
      const createdText = readFileSync(
        join(worldDir, "storylets/chunk_day1/s99_etag_helper.json"),
        "utf8",
      );
      expect(createRes.headers.get("ETag")).toBe(sha256Quoted(createdText));

      // Storylet PUT with a stale ETag -> 412 labelled with the relFile path.
      const stalePut = await handleStudioRequest(
        apiReq(
          "PUT",
          "/api/projects/lighthouse-test/storylets/chunk_day1/s99_etag_helper",
          VALID_STORYLET,
          { "If-Match": '"deadbeef"' },
        ),
        ctx,
      );
      expect(stalePut.status).toBe(412);
      const putBody = (await stalePut.json()) as Record<string, unknown>;
      expect(Object.keys(putBody)).toEqual(["error", "etag"]);
      expect(putBody.error).toBe(
        "Precondition failed: storylets/chunk_day1/s99_etag_helper.json changed on disk.",
      );
      expect(putBody.etag).toBe(sha256Quoted(createdText));
    } finally {
      ctx.hub.closeAll();
    }
  });
});
