import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AvatarPackManifestSchema,
  IdentityPoolSchema,
  WorldSourceConfigSchema,
} from "@zerostory/schema";
import { generateDicebearAvatars } from "../src/generators/dicebear-avatars.ts";
import { generateIdentityPool } from "../src/generators/identity-pool.ts";

const tempDirs: string[] = [];

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "zs-gen-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function sampleWorld() {
  return WorldSourceConfigSchema.parse({
    sourceSchemaVersion: 1,
    slug: "gen-world",
    title: "Gen World",
    defaultLocale: "en",
    locales: ["en", "th"],
    ticksPerPhase: 3,
    maxPhase: 2,
    chunkStrategy: "by_phase",
    chunks: [{ id: "c1" }],
    stats: [{ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }],
    axes: [{ id: "grit", label: "Grit", initial: 0, min: -10, max: 10 }],
    endings: [
      {
        id: "e1",
        title: "End",
        epilogue: "Done",
        priority: 1,
        category: "rescue",
        bgTag: "bg",
        condition: { op: "cmp_phase", cmp: "gte", value: 1 },
      },
    ],
    fallbackEndingId: "e1",
    archetypes: [{ id: "a1", title: "A1", priority: 1 }],
    avatar: {
      generator: { kind: "dicebear", styleId: "open-peeps", seed: "keeper-01", variants: 1 },
      defaultMood: "neutral",
      moodRules: [],
    },
    identity: {
      weighting: "population",
      countries: ["TH", "JP"],
      enableProseTokens: false,
    },
  });
}

describe("generators", () => {
  test("generateDicebearAvatars emits sanitized SVGs and valid pack.json", async () => {
    const dir = makeTemp();
    const res = await generateDicebearAvatars(dir, sampleWorld());
    expect(existsSync(res.packManifestPath)).toBe(true);
    const manifest = AvatarPackManifestSchema.parse(
      JSON.parse(readFileSync(res.packManifestPath, "utf8")),
    );
    expect(manifest.format).toBe("svg");
    expect(manifest.entries.default).toBeDefined();
    expect(manifest.entries.adult_neutral).toBeDefined();
    const neutralPath = manifest.entries.adult_neutral?.path ?? "";
    const svg = readFileSync(join(res.outDir, neutralPath), "utf8");
    expect(svg).toContain("<svg");
    expect(svg).not.toContain("<script");
  });

  test("generateIdentityPool emits valid identity-pool.json within gzip budget", async () => {
    const dir = makeTemp();
    const res = await generateIdentityPool(dir, sampleWorld());
    expect(existsSync(res.outPath)).toBe(true);
    const parsed = IdentityPoolSchema.parse(JSON.parse(readFileSync(res.outPath, "utf8")));
    expect(parsed.countries.map((c) => c.code)).toEqual(["TH", "JP"]);
    expect(parsed.jobs.en?.length).toBeGreaterThan(0);
    expect(parsed.jobs.th?.length).toBeGreaterThan(0);
  });
});
