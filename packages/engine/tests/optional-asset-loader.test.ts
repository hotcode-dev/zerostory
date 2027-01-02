import { describe, expect, test } from "bun:test";
import { ChunkLoader, type Fetcher } from "../src/index.ts";

const POOL_PAYLOAD = { schemaVersion: 1, countries: ["land-a"], jobs: {} };
const PACK_PAYLOAD = { schemaVersion: 1, entries: {} };

const PAYLOADS: Record<string, unknown> = {
  "manifest.json": {
    schemaVersion: 5,
    worldHash: "optworld",
    slug: "opt-world",
    initialChunkId: "c1",
    defaultLocale: "en",
    locales: ["en"],
    chunks: {},
    assets: {},
    identityPool: { path: "assets/pool.json" },
    characterPack: { path: "assets/pack.json" },
    characterPacks: {
      p1: { path: "assets/p1.json" },
      p2: { path: "assets/p2.json" },
    },
  },
  "chunks/global.json": {
    schemaVersion: 5,
    worldHash: "optworld",
    ticksPerPhase: 1,
    milestones: [],
    endings: [],
  },
  "chunks/c1.json": { chunkId: "c1", storylets: [] },
  "locales/en/global.json": {},
  "locales/en/c1.json": {},
  "assets/pool.json": POOL_PAYLOAD,
  "assets/pack.json": PACK_PAYLOAD,
  "assets/p1.json": PACK_PAYLOAD,
  "assets/p2.json": PACK_PAYLOAD,
};

function createPayloadFetcher(failPaths?: Set<string>): Fetcher {
  return async (rawUrl: string) => {
    const cleanPath = rawUrl.replace(/^\.\//, "").split("?")[0] ?? "";
    if (failPaths?.has(cleanPath)) {
      return {
        ok: false,
        status: 503,
        json: async () => {
          throw new Error("503");
        },
        text: async () => "Service Unavailable",
      };
    }
    const payload = PAYLOADS[cleanPath];
    if (payload === undefined) {
      return {
        ok: false,
        status: 404,
        json: async () => {
          throw new Error("404");
        },
        text: async () => "Not Found",
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  };
}

type AssetLogPayload = {
  assetKind?: string;
  path?: string;
  profileId?: string;
  err?: unknown;
};

function findLogged(calls: unknown[][], predicate: (payload: AssetLogPayload) => boolean) {
  return calls.map((call) => call[1] as AssetLogPayload).find((payload) => predicate(payload));
}

describe("ChunkLoader optional-asset loading (init)", () => {
  test("failing optional assets log per-asset errors and resolve to null", async () => {
    const loader = new ChunkLoader({
      fetcher: createPayloadFetcher(
        new Set(["assets/pool.json", "assets/pack.json", "assets/p1.json", "assets/p2.json"]),
      ),
      baseUrl: ".",
      retryDelaysMs: [],
      sleep: async () => {},
    });

    const calls: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    try {
      await loader.init();
    } finally {
      console.error = originalError;
    }

    expect(loader.getLocale()).toBe("en");
    expect(loader.getIdentityPool()).toBeNull();
    expect(loader.getCharacterPack()).toBeNull();
    expect(loader.getCharacterPacks().size).toBe(0);

    expect(calls).toHaveLength(4);
    for (const call of calls) {
      expect(call[0]).toBe("[zerostory]");
    }

    const identity = findLogged(calls, (p) => p.assetKind === "identity-pool");
    expect(identity?.path).toBe("assets/pool.json");
    expect(identity?.err).toBeInstanceOf(Error);
    expect("profileId" in (identity ?? {})).toBe(false);

    const pack = findLogged(
      calls,
      (p) => p.assetKind === "character-pack" && p.path === "assets/pack.json",
    );
    expect(pack?.err).toBeInstanceOf(Error);
    expect("profileId" in (pack ?? {})).toBe(false);

    const p1 = findLogged(calls, (p) => p.assetKind === "character-pack" && p.profileId === "p1");
    expect(p1?.path).toBe("assets/p1.json");
    expect(p1?.err).toBeInstanceOf(Error);

    const p2 = findLogged(calls, (p) => p.assetKind === "character-pack" && p.profileId === "p2");
    expect(p2?.path).toBe("assets/p2.json");
    expect(p2?.err).toBeInstanceOf(Error);
  });

  test("all optional assets succeed and are exposed via getters without logging", async () => {
    const loader = new ChunkLoader({
      fetcher: createPayloadFetcher(),
      baseUrl: ".",
      retryDelaysMs: [],
      sleep: async () => {},
    });

    const calls: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    try {
      await loader.init();
    } finally {
      console.error = originalError;
    }

    expect(loader.getIdentityPool()).toEqual(POOL_PAYLOAD);
    expect(loader.getCharacterPack()).toEqual(PACK_PAYLOAD);
    expect(loader.getCharacterPackByProfile("mc")).toEqual(PACK_PAYLOAD);
    expect(loader.getCharacterPackByProfile(undefined)).toEqual(PACK_PAYLOAD);
    expect(loader.getCharacterPackByProfile("p1")).toEqual(PACK_PAYLOAD);
    expect(loader.getCharacterPacks().size).toBe(2);
    expect(calls).toHaveLength(0);
  });

  test("one failing characterPacks entry keeps the successful sibling and logs only the failure", async () => {
    const loader = new ChunkLoader({
      fetcher: createPayloadFetcher(new Set(["assets/p2.json"])),
      baseUrl: ".",
      retryDelaysMs: [],
      sleep: async () => {},
    });

    const calls: unknown[][] = [];
    const originalError = console.error;
    console.error = (...args: unknown[]) => {
      calls.push(args);
    };
    try {
      await loader.init();
    } finally {
      console.error = originalError;
    }

    expect(loader.getCharacterPackByProfile("p1")).toEqual(PACK_PAYLOAD);
    expect(loader.getCharacterPackByProfile("p2")).toBeNull();
    expect(loader.getCharacterPacks().size).toBe(1);
    expect(loader.getCharacterPacks().has("p1")).toBe(true);

    expect(calls).toHaveLength(1);
    const payload = calls[0]?.[1] as AssetLogPayload;
    expect(payload.assetKind).toBe("character-pack");
    expect(payload.profileId).toBe("p2");
    expect(payload.path).toBe("assets/p2.json");
    expect(payload.err).toBeInstanceOf(Error);
  });
});
