import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  type WorldBundleData,
  loadWorldBundleFromDir,
  runValidationPipeline,
  validateAllLocales,
  validateWorldStatic,
} from "../src/index.ts";

const MINI_ISLAND_DIR = resolve(import.meta.dir, "../../engine/tests/fixtures/mini-island");

// Pair with cosine similarity ~0.9138 under the default 0.78 threshold.
const DUP_A = "You search the shattered wooden boat hull on the sandy beach for a brass flare gun.";
const DUP_B =
  "You search the shattered wooden boat hull on the sandy beach to find a brass flare gun.";

function loadMiniIslandBundle(): WorldBundleData {
  return loadWorldBundleFromDir(MINI_ISLAND_DIR);
}

// s1/s2 get near-identical text and a cloned global storylet duplicates s1
// exactly, exercising both the chunk- and global-locale candidate lookups.
function withDuplicateStorylets(bundle: WorldBundleData): WorldBundleData {
  const proto = bundle.chunks["chunk-1"]?.storylets[0];
  const enChunk1 = bundle.locales.en?.["chunk-1"];
  const enGlobal = bundle.locales.en?.global;
  if (!proto || !enChunk1 || !enGlobal) throw new Error("mini-island fixture incomplete");
  enChunk1["s1_shore.title"] = DUP_A;
  enChunk1["s1_shore.body"] = "";
  enChunk1["s2_palms.title"] = DUP_B;
  enChunk1["s2_palms.body"] = "";
  bundle.globalChunk.globalStorylets.push({
    ...proto,
    id: "g_dup",
    chunkId: "global",
    titleKey: "g_dup.title",
    bodyKey: "g_dup.body",
  });
  enGlobal["g_dup.title"] = DUP_A;
  enGlobal["g_dup.body"] = "";
  return bundle;
}

describe("runValidationPipeline", () => {
  test("runs static, dedup and i18n stages by default and returns staticRes", () => {
    const bundle = loadMiniIslandBundle();
    const res = runValidationPipeline(bundle, { defaultLocale: "en" }, new Map());

    const staticRes = validateWorldStatic(bundle);
    const i18nRes = validateAllLocales(bundle.locales, "en");
    expect(res.staticRes?.producerConsumerMap).toEqual(staticRes.producerConsumerMap);
    // Stage order: static diagnostics, then dedup (mini-island has none), then i18n.
    expect(res.diagnostics).toEqual([...staticRes.diagnostics, ...i18nRes.diagnostics]);
    expect(res.diagnostics.some((d) => d.code === "DUPLICATE_STORYLET_TEXT")).toBe(false);
  });

  test("stage flags skip their stage and suppress staticRes", () => {
    const bundle = loadMiniIslandBundle();
    const world = { defaultLocale: "en" };

    const noStatic = runValidationPipeline(bundle, world, new Map(), { static: false });
    expect(noStatic.staticRes).toBeUndefined();
    expect(noStatic.diagnostics).toEqual(validateAllLocales(bundle.locales, "en").diagnostics);

    const staticOnly = runValidationPipeline(bundle, world, new Map(), {
      dedup: false,
      i18n: false,
    });
    expect(staticOnly.staticRes).toBeDefined();
    expect(staticOnly.diagnostics).toEqual(validateWorldStatic(bundle).diagnostics);

    const none = runValidationPipeline(bundle, world, new Map(), {
      static: false,
      dedup: false,
      i18n: false,
    });
    expect(none.diagnostics).toEqual([]);
    expect(none.staticRes).toBeUndefined();
  });

  test("dedup builds candidates from default-locale text, wires chunkId and honors dedupThreshold", () => {
    const bundle = withDuplicateStorylets(loadMiniIslandBundle());
    const res = runValidationPipeline(bundle, { defaultLocale: "en" }, new Map());
    const dups = res.diagnostics.filter((d) => d.code === "DUPLICATE_STORYLET_TEXT");
    expect(dups.map((d) => d.storyletId).sort()).toEqual(["s1_shore", "s2_palms"]);
    expect(dups.every((d) => d.chunkId === "chunk-1")).toBe(true);

    // similarity(DUP_A, DUP_B) ~ 0.91 -> a 0.95 threshold keeps only the exact pair.
    const bundle2 = withDuplicateStorylets(loadMiniIslandBundle());
    const res2 = runValidationPipeline(
      bundle2,
      { defaultLocale: "en", qa: { dedupThreshold: 0.95 } },
      new Map(),
    );
    const dups2 = res2.diagnostics.filter((d) => d.code === "DUPLICATE_STORYLET_TEXT");
    expect(dups2.map((d) => d.storyletId)).toEqual(["s1_shore"]);
  });

  test("coherenceRules and enableProseTokens pass through to their stages", () => {
    const bundle = loadMiniIslandBundle();
    const enChunk1 = bundle.locales.en?.["chunk-1"];
    if (!enChunk1) throw new Error("mini-island fixture incomplete");
    enChunk1["s1_shore.body"] =
      "Waves roll in. {{persona.name}} smiles; {{persona.unknown}} frowns.";

    const base = runValidationPipeline(bundle, { defaultLocale: "en" }, new Map());
    const baseCodes = new Set(base.diagnostics.map((d) => d.code));
    expect(baseCodes.has("I18N_PERSONA_TOKEN_UNKNOWN")).toBe(true);
    expect(baseCodes.has("I18N_PERSONA_TOKEN_DISABLED")).toBe(true);
    expect(baseCodes.has("COHERENCE_ASSET_CHUNK_MISMATCH")).toBe(false);

    const proseOn = runValidationPipeline(
      bundle,
      { defaultLocale: "en", identity: { enableProseTokens: true } },
      new Map(),
    );
    const proseCodes = new Set(proseOn.diagnostics.map((d) => d.code));
    expect(proseCodes.has("I18N_PERSONA_TOKEN_UNKNOWN")).toBe(true);
    expect(proseCodes.has("I18N_PERSONA_TOKEN_DISABLED")).toBe(false);

    const coherent = runValidationPipeline(
      bundle,
      {
        defaultLocale: "en",
        qa: {
          coherenceRules: [
            {
              id: "r1",
              bgTagPrefixes: ["beach_"],
              allowedChunks: ["chunk-2"],
              severity: "warning",
            },
          ],
        },
      },
      new Map(),
    );
    const coherentCodes = new Set(coherent.diagnostics.map((d) => d.code));
    expect(coherentCodes.has("COHERENCE_ASSET_CHUNK_MISMATCH")).toBe(true);
  });
});
