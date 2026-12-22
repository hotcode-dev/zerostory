import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { resolveCharacterRig } from "@zerostory/engine";
import { validateWorldStatic } from "@zerostory/harness";
import {
  CharacterRigAssetManifestSchema,
  type GameState,
  GlobalChunkSchema,
} from "@zerostory/schema";
import { exportWorld } from "../src/exporter.ts";
import { loadWorldSource } from "../src/source-loader.ts";

const LIGHTHOUSE_DIR = resolve(import.meta.dir, "../../../worlds/lighthouse-test");
const tempDirs: string[] = [];

function makeTemp(prefix = "zs-rig-e2e-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("v2 character rig bundler E2E (lighthouse-test)", () => {
  test("bundles, validates, exports, and resolves schemaVersion: 2 character rig layers", () => {
    const loaded = loadWorldSource(LIGHTHOUSE_DIR);
    expect(loaded.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    const validation = validateWorldStatic(loaded.bundle, { provenance: loaded.provenance });
    expect(validation.valid).toBe(true);
    expect(validation.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    const outDir = makeTemp();
    const exported = exportWorld(loaded, { outDir, force: true });
    expect(exported.fileCount).toBeGreaterThan(0);

    // Verify compiled v2 pack.json
    const packPath = join(outDir, "assets/characters/pack.json");
    expect(existsSync(packPath)).toBe(true);
    const compiledPack = CharacterRigAssetManifestSchema.parse(
      JSON.parse(readFileSync(packPath, "utf8")),
    );
    expect(compiledPack.schemaVersion).toBe(2);
    expect(compiledPack.canvas).toEqual({ width: 168, height: 168 });
    expect(compiledPack.slots.map((s) => s.id)).toEqual([
      "backdrop",
      "coat",
      "head",
      "eyes",
      "hat",
      "lantern",
      "status_fx",
    ]);

    // Verify every bundled part & variant file exists on disk
    for (const partList of Object.values(compiledPack.parts)) {
      for (const part of partList) {
        expect(existsSync(join(outDir, part.asset.path))).toBe(true);
        expect(part.asset.width).toBe(168);
        expect(part.asset.height).toBe(168);
        if (part.variants) {
          for (const variantAsset of Object.values(part.variants)) {
            expect(existsSync(join(outDir, variantAsset.path))).toBe(true);
          }
        }
      }
    }

    // Verify global.json carries character.rules[]
    const globalChunk = GlobalChunkSchema.parse(
      JSON.parse(readFileSync(join(outDir, "chunks/global.json"), "utf8")),
    );
    const charConfig = globalChunk.character;
    expect(charConfig).toBeDefined();
    expect(charConfig?.rules?.length).toBeGreaterThanOrEqual(6);
    if (!charConfig) throw new Error("Missing character config");

    // Resolve initial state (lantern: 70, sanity: 75, resolve: 0, phase: 1)
    const initialState: GameState = {
      schemaVersion: 4,
      worldHash: exported.worldHash,
      seed: 42,
      rngState: 42,
      phase: 1,
      tick: 0,
      turn: 1,
      stats: { lantern: 70, sanity: 75 },
      axes: { resolve: 0 },
      flags: [],
      inventory: {},
      visitedStorylets: {},
      milestones: [],
      loadedChunkIds: ["chunk_day1"],
    };

    const initialLayers = resolveCharacterRig(initialState, charConfig, compiledPack);
    expect(initialLayers.map((l) => l.slotId)).toEqual([
      "backdrop",
      "coat",
      "head",
      "eyes",
      "hat",
      "lantern",
    ]);
    // Verify anchorFrom cumulative offsets on head -> hat and coat -> lantern
    const headLayer = initialLayers.find((l) => l.slotId === "head");
    const hatLayer = initialLayers.find((l) => l.slotId === "hat");
    const lanternLayer = initialLayers.find((l) => l.slotId === "lantern");
    expect(headLayer?.y).toBeLessThan(0);
    expect(hatLayer?.y).toBeLessThan(headLayer?.y ?? 0);
    expect(lanternLayer?.x).toBeGreaterThan(0);
    expect(lanternLayer?.partId).toBe("bright_lantern");

    // Resolve storm crisis state: lantern blackout (hide: true), low sanity (distressed eyes + stress_lines),
    // Night 2 (rain_spray), and high resolve (resolve_aura) stacked on status_fx
    const crisisState: GameState = {
      ...initialState,
      phase: 2,
      stats: { lantern: 15, sanity: 30 },
      axes: { resolve: 2 },
    };

    const crisisLayers = resolveCharacterRig(crisisState, charConfig, compiledPack);
    // Base identity parts (coat & head) stay seed-stable across state changes
    expect(crisisLayers.find((l) => l.slotId === "coat")?.partId).toBe(
      initialLayers.find((l) => l.slotId === "coat")?.partId,
    );
    expect(crisisLayers.find((l) => l.slotId === "head")?.partId).toBe(
      initialLayers.find((l) => l.slotId === "head")?.partId,
    );
    // Lantern hidden at lantern <= 20
    expect(crisisLayers.find((l) => l.slotId === "lantern")).toBeUndefined();
    // Eyes swapped to distressed variant
    expect(crisisLayers.find((l) => l.slotId === "eyes")?.path).toContain("steady_distressed.svg");
    // Stacked status_fx overlays ordered by ascending priority: rain_spray (10), resolve_aura (15), stress_lines (20)
    const fxParts = crisisLayers.filter((l) => l.slotId === "status_fx").map((l) => l.partId);
    expect(fxParts).toEqual(["rain_spray", "resolve_aura", "stress_lines"]);
  });

  test("emits MISSING_CHARACTER_PACK warning when world.character is enabled without a pack", () => {
    const dir = makeTemp();
    cpSync(LIGHTHOUSE_DIR, dir, { recursive: true });
    rmSync(join(dir, "assets/characters"), { recursive: true, force: true });

    const loaded = loadWorldSource(dir, { skipMedia: false });
    expect(loaded.bundle.characterPack).toBeUndefined();
    const warn = loaded.diagnostics.find((d) => d.code === "MISSING_CHARACTER_PACK");
    expect(warn).toBeDefined();
    expect(warn?.severity).toBe("warning");
    expect(warn?.file).toBe("assets/characters/pack.json");
  });
});
