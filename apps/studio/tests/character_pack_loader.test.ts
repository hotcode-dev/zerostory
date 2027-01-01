// Behavior pins for the shared character-pack manifest loader, deduped from
// the recipe editor's loadBuiltCharacterPacks() and the preview page's
// loadMeta(), which previously carried identical inline copies of this fetch
// loop. The helper's observable behavior is pinned here; the route pages
// themselves are guarded by the typechecker at their call sites.
import { afterEach, describe, expect, it } from "bun:test";
import type { AnyCharacterAssetManifest, WorldManifest } from "@zerostory/schema";
import { loadBuiltCharacterPacksFromManifest } from "../ui/src/lib/character-pack-loader.ts";

const PREVIEW_URL = "http://127.0.0.1:8080/preview/";
const WORLD_HASH = "abc123def456";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeManifest(overrides: Partial<WorldManifest> = {}): WorldManifest {
  return {
    schemaVersion: 5,
    worldHash: WORLD_HASH,
    slug: "lighthouse-test",
    defaultLocale: "en",
    locales: ["en", "th"],
    chunkStrategy: "single",
    initialChunkId: "global",
    allowFreeText: false,
    enableProseTokens: false,
    defaultSceneAspect: { width: 1, height: 1 },
    chunks: {},
    assets: {},
    ...overrides,
  };
}

type PackRoute = { ok: boolean; payload?: unknown } | "throw";

// Replace global fetch with a URL-keyed stub; returns the list of requested
// URLs so tests can pin the exact __pack__ URL construction.
function stubFetch(routes: Record<string, PackRoute>): string[] {
  const requested: string[] = [];
  globalThis.fetch = ((input: string | URL | Request) => {
    const url = String(input);
    requested.push(url);
    const route = routes[url];
    if (route === "throw") return Promise.reject(new Error("network down"));
    if (!route) return Promise.resolve({ ok: false, json: async () => ({}) });
    return Promise.resolve({ ok: route.ok, json: async () => route.payload });
  }) as typeof globalThis.fetch;
  return requested;
}

const packUrl = (path: string, hash = WORLD_HASH) =>
  `${PREVIEW_URL}__pack__/${path}?v=${encodeURIComponent(hash)}`;

describe("loadBuiltCharacterPacksFromManifest (apps/studio/ui/src/lib/character-pack-loader.ts)", () => {
  it("fetches the primary pack from the __pack__ route, cache-busted with the worldHash", async () => {
    const payload: AnyCharacterAssetManifest = { schemaVersion: 1, entries: {} };
    const requested = stubFetch({
      [packUrl("assets/characters/pack.json")]: { ok: true, payload },
    });
    const result = await loadBuiltCharacterPacksFromManifest(
      PREVIEW_URL,
      makeManifest({ characterPack: { path: "assets/characters/pack.json" } }),
    );
    expect(result.primary).toBe(payload);
    expect(requested).toEqual([packUrl("assets/characters/pack.json")]);
  });

  it("URL-encodes the worldHash query parameter", async () => {
    const payload: AnyCharacterAssetManifest = { schemaVersion: 1, entries: {} };
    const hash = "a b/c+d";
    const requested = stubFetch({ [packUrl("p.json", hash)]: { ok: true, payload } });
    const result = await loadBuiltCharacterPacksFromManifest(
      PREVIEW_URL,
      makeManifest({ worldHash: hash, characterPack: { path: "p.json" } }),
    );
    expect(result.primary).toBe(payload);
    expect(requested).toEqual([`${PREVIEW_URL}__pack__/p.json?v=a%20b%2Fc%2Bd`]);
  });

  it("returns a null primary and fetches nothing when the manifest has no characterPack", async () => {
    const requested = stubFetch({});
    const result = await loadBuiltCharacterPacksFromManifest(PREVIEW_URL, makeManifest());
    expect(result.primary).toBeNull();
    expect(requested).toEqual([]);
  });

  it("returns a null primary when the primary pack fetch is not ok", async () => {
    stubFetch({ [packUrl("pack.json")]: { ok: false } });
    const result = await loadBuiltCharacterPacksFromManifest(
      PREVIEW_URL,
      makeManifest({ characterPack: { path: "pack.json" } }),
    );
    expect(result.primary).toBeNull();
  });

  it("propagates a primary-pack fetch failure to the caller (pages reset state in their catch)", async () => {
    stubFetch({ [packUrl("pack.json")]: "throw" });
    await expect(
      loadBuiltCharacterPacksFromManifest(
        PREVIEW_URL,
        makeManifest({ characterPack: { path: "pack.json" } }),
      ),
    ).rejects.toThrow("network down");
  });

  it("collects every secondary profile pack, keyed by profile id", async () => {
    const mc: AnyCharacterAssetManifest = { schemaVersion: 1, entries: {} };
    const lena: AnyCharacterAssetManifest = { schemaVersion: 1, entries: {} };
    const requested = stubFetch({
      [packUrl("p/mc.json")]: { ok: true, payload: mc },
      [packUrl("p/lena.json")]: { ok: true, payload: lena },
    });
    const result = await loadBuiltCharacterPacksFromManifest(
      PREVIEW_URL,
      makeManifest({
        characterPacks: { mc: { path: "p/mc.json" }, npc_lena: { path: "p/lena.json" } },
      }),
    );
    expect(result.packs).toEqual({ mc, npc_lena: lena });
    expect(requested).toEqual([packUrl("p/mc.json"), packUrl("p/lena.json")]);
  });

  it("fetches the primary pack before the secondary packs (original sequential order)", async () => {
    const requested = stubFetch({
      [packUrl("primary.json")]: { ok: true, payload: {} },
      [packUrl("extra.json")]: { ok: true, payload: {} },
    });
    await loadBuiltCharacterPacksFromManifest(
      PREVIEW_URL,
      makeManifest({
        characterPack: { path: "primary.json" },
        characterPacks: { mc: { path: "extra.json" } },
      }),
    );
    expect(requested).toEqual([packUrl("primary.json"), packUrl("extra.json")]);
  });

  it("swallows per-pack fetch errors and keeps the surviving packs", async () => {
    const ok: AnyCharacterAssetManifest = { schemaVersion: 1, entries: {} };
    stubFetch({
      [packUrl("good.json")]: { ok: true, payload: ok },
      [packUrl("bad.json")]: "throw",
    });
    const result = await loadBuiltCharacterPacksFromManifest(
      PREVIEW_URL,
      makeManifest({
        characterPacks: { good: { path: "good.json" }, bad: { path: "bad.json" } },
      }),
    );
    expect(result.packs).toEqual({ good: ok });
  });

  it("skips secondary packs whose fetch is not ok", async () => {
    const ok: AnyCharacterAssetManifest = { schemaVersion: 1, entries: {} };
    stubFetch({
      [packUrl("ok.json")]: { ok: true, payload: ok },
      [packUrl("missing.json")]: { ok: false },
    });
    const result = await loadBuiltCharacterPacksFromManifest(
      PREVIEW_URL,
      makeManifest({
        characterPacks: { ok: { path: "ok.json" }, missing: { path: "missing.json" } },
      }),
    );
    expect(result.packs).toEqual({ ok });
    expect(Object.keys(result.packs)).not.toContain("missing");
  });

  it("returns an empty packs record when the manifest has no characterPacks", async () => {
    stubFetch({});
    const result = await loadBuiltCharacterPacksFromManifest(PREVIEW_URL, makeManifest());
    expect(result.packs).toEqual({});
  });
});
