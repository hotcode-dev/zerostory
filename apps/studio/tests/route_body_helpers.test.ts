import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { StudioEventHub } from "../server/events.ts";
import {
  SESSION_COOKIE_NAME,
  type StudioContext,
  handleStudioRequest,
  packInfoFields,
  readJsonBody,
} from "../server/routes.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const LIGHTHOUSE_DIR = join(REPO_ROOT, "worlds/lighthouse-test");

const tempDirs: string[] = [];

function makeTemp(prefix = "zs-body-helper-"): string {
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

type PackInfo = Parameters<typeof packInfoFields>[0];
const fakeManifest = { schemaVersion: 2 } as unknown as PackInfo["characterPack"];

describe("readJsonBody (shared invalid-JSON-body guard)", () => {
  test("valid JSON body resolves to the parsed value", async () => {
    const req = new Request("http://127.0.0.1:4173/x", { method: "PUT", body: '{"a":1}' });
    expect(await readJsonBody(req)).toEqual({ a: 1 });
  });

  test("literal null body resolves to null, not the undefined sentinel", async () => {
    const req = new Request("http://127.0.0.1:4173/x", { method: "PUT", body: "null" });
    expect(await readJsonBody(req)).toBeNull();
  });

  test("malformed and empty bodies resolve to undefined", async () => {
    const malformed = new Request("http://127.0.0.1:4173/x", {
      method: "PUT",
      body: "{not json",
    });
    expect(await readJsonBody(malformed)).toBeUndefined();
    const empty = new Request("http://127.0.0.1:4173/x", { method: "PUT" });
    expect(await readJsonBody(empty)).toBeUndefined();
  });
});

describe("packInfoFields (shared character-pack response spread)", () => {
  test("no pack and no profiles -> only hasCharacterPack: false", () => {
    const fields = packInfoFields({ hasCharacterPack: false, characterPacks: {} });
    expect(Object.keys(fields)).toEqual(["hasCharacterPack"]);
    expect(fields.hasCharacterPack).toBe(false);
  });

  test("characterPack present -> emitted; empty characterPacks omitted", () => {
    const fields = packInfoFields({
      hasCharacterPack: true,
      characterPack: fakeManifest,
      characterPacks: {},
    });
    expect(Object.keys(fields)).toEqual(["hasCharacterPack", "characterPack"]);
    expect(fields.characterPack).toBe(fakeManifest);
  });

  test("profiles without main pack -> characterPacks emitted, characterPack omitted", () => {
    const packs = { mc: { hasPack: false } };
    const fields = packInfoFields({ hasCharacterPack: false, characterPacks: packs });
    expect(Object.keys(fields)).toEqual(["hasCharacterPack", "characterPacks"]);
    expect(fields.characterPacks).toEqual(packs);
  });

  test("both present -> all three fields in stable order", () => {
    const fields = packInfoFields({
      hasCharacterPack: true,
      characterPack: fakeManifest,
      characterPacks: { mc: { hasPack: true, pack: fakeManifest } },
    });
    expect(Object.keys(fields)).toEqual(["hasCharacterPack", "characterPack", "characterPacks"]);
  });
});

describe("studio routes wired to the shared body/pack helpers", () => {
  test("invalid JSON -> 400 on world PUT, storylet PUT, storylet POST, locale overlay PUT", async () => {
    const root = makeTemp("zs-body-route-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    const ctx: StudioContext = {
      rootDir: root,
      uiBuildDir: join(root, "unused-ui-build"),
      launchSecret: "body-route-secret",
      studioPort: 4173,
      previewPort: 0,
      studioHost: "127.0.0.1",
      previewHost: "localhost",
      hub: new StudioEventHub(),
      activeWorldOps: new Set<string>(),
    };
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(ctx.launchSecret)}`;
    const rawReq = (
      method: string,
      path: string,
      body: string,
      headers: Record<string, string> = {},
    ): Request =>
      new Request(`http://127.0.0.1:4173${path}`, {
        method,
        headers: {
          Host: "127.0.0.1:4173",
          Cookie: cookie,
          Origin: "http://127.0.0.1:4173",
          "Content-Type": "application/json",
          ...headers,
        },
        body,
      });

    try {
      const worldEtag = sha256Quoted(readFileSync(join(worldDir, "world.json")));
      const storyletPath = join(worldDir, "storylets/chunk_day1/s01_arrival.json");
      const storyletEtag = sha256Quoted(readFileSync(storyletPath));

      // PUT world: malformed body after a passing precondition -> 400.
      const badWorld = await handleStudioRequest(
        rawReq("PUT", "/api/projects/lighthouse-test/world", "{not json", {
          "If-Match": worldEtag,
        }),
        ctx,
      );
      expect(badWorld.status).toBe(400);
      expect(await badWorld.json()).toEqual({ error: "Invalid JSON body." });

      // Valid PUT world: 200 with packInfoFields spread (main pack present,
      // no characterProfiles -> characterPacks key omitted).
      const goodWorldBody = JSON.parse(readFileSync(join(worldDir, "world.json"), "utf8"));
      goodWorldBody.authorNotes = "body helper pin";
      const goodWorld = await handleStudioRequest(
        rawReq("PUT", "/api/projects/lighthouse-test/world", JSON.stringify(goodWorldBody), {
          "If-Match": worldEtag,
        }),
        ctx,
      );
      expect(goodWorld.status).toBe(200);
      const goodWorldJson = (await goodWorld.json()) as Record<string, unknown>;
      expect(goodWorldJson.hasCharacterPack).toBe(true);
      expect(goodWorldJson.characterPack).toBeTruthy();
      expect("characterPacks" in goodWorldJson).toBe(false);

      // PUT storylet item: malformed body -> 400.
      const badStorylet = await handleStudioRequest(
        rawReq(
          "PUT",
          "/api/projects/lighthouse-test/storylets/chunk_day1/s01_arrival",
          "{not json",
          { "If-Match": storyletEtag },
        ),
        ctx,
      );
      expect(badStorylet.status).toBe(400);
      expect(await badStorylet.json()).toEqual({ error: "Invalid JSON body." });

      // POST storylets create: malformed body -> 400.
      const badCreate = await handleStudioRequest(
        rawReq("POST", "/api/projects/lighthouse-test/storylets", "{not json"),
        ctx,
      );
      expect(badCreate.status).toBe(400);
      expect(await badCreate.json()).toEqual({ error: "Invalid JSON body." });

      // PUT locale overlay: malformed body -> 400.
      const badLocale = await handleStudioRequest(
        rawReq(
          "PUT",
          "/api/projects/lighthouse-test/storylets/chunk_day1/s01_arrival/locale/th",
          "{not json",
        ),
        ctx,
      );
      expect(badLocale.status).toBe(400);
      expect(await badLocale.json()).toEqual({ error: "Invalid JSON body." });
    } finally {
      ctx.hub.closeAll();
    }
  });

  test("GET world response carries the packInfoFields spread", async () => {
    const root = makeTemp("zs-body-get-");
    const worldDir = join(root, "lighthouse-copy");
    cpSync(LIGHTHOUSE_DIR, worldDir, { recursive: true });

    const ctx: StudioContext = {
      rootDir: root,
      uiBuildDir: join(root, "unused-ui-build"),
      launchSecret: "body-get-secret",
      studioPort: 4173,
      previewPort: 0,
      studioHost: "127.0.0.1",
      previewHost: "localhost",
      hub: new StudioEventHub(),
      activeWorldOps: new Set<string>(),
    };
    const cookie = `${SESSION_COOKIE_NAME}=${encodeURIComponent(ctx.launchSecret)}`;

    try {
      const res = await handleStudioRequest(
        new Request("http://127.0.0.1:4173/api/projects/lighthouse-test/world", {
          headers: { Host: "127.0.0.1:4173", Cookie: cookie },
        }),
        ctx,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body.hasCharacterPack).toBe(true);
      expect(body.characterPack).toBeTruthy();
      expect("characterPacks" in body).toBe(false);
    } finally {
      ctx.hub.closeAll();
    }
  });

  test("readJsonBody sentinel keeps null-body semantics distinct from parse failure", async () => {
    // A route receiving a literal `null` JSON body must NOT be treated as a
    // parse failure; only unparseable bodies map to the 400 sentinel.
    const nullBodyReq = new Request("http://127.0.0.1:4173/x", {
      method: "PUT",
      body: "null",
    });
    const badBodyReq = new Request("http://127.0.0.1:4173/x", {
      method: "PUT",
      body: "nullx",
    });
    expect(await readJsonBody(nullBodyReq)).toBeNull();
    expect(await readJsonBody(badBodyReq)).toBeUndefined();
  });
});
