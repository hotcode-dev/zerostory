import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  CharacterAgeStage,
  CharacterMood,
  CharacterPackManifest,
  WorldSourceConfig,
} from "@zerostory/schema";
import { confinePath } from "../fs-security.ts";
import { sanitizeSvg } from "../media/svg-sanitizer.ts";

export class OptionalDependencyError extends Error {
  readonly code = "MISSING_OPTIONAL_DEPENDENCY";
  constructor(pkgList: string, commandHint: string) {
    super(
      `Missing optional dependency (${pkgList}) required for "${commandHint}". Install with "bun install" (without --omit=optional) or supply static assets manually.`,
    );
    this.name = "OptionalDependencyError";
  }
}

const DEFAULT_MOODS: CharacterMood[] = [
  "neutral",
  "happy",
  "stressed",
  "distressed",
  "triumphant",
  "dead",
];

export interface GenerateCharactersResult {
  outDir: string;
  packManifestPath: string;
  generatedFiles: string[];
}

export async function generateDicebearCharacters(
  worldDir: string,
  world: WorldSourceConfig,
): Promise<GenerateCharactersResult> {
  const gen = world.character?.generator;
  if (!gen || gen.kind !== "dicebear") {
    throw new Error(
      'world.json does not define character.generator ({ kind: "dicebear", styleId, seed, variants? }).',
    );
  }

  let createAvatar: (style: unknown, options: Record<string, unknown>) => { toString(): string };
  let styleMod: unknown;
  try {
    const core = (await import("@dicebear/core")) as {
      createAvatar: typeof createAvatar;
    };
    createAvatar = core.createAvatar;
    if (gen.styleId === "open-peeps") {
      styleMod = await import("@dicebear/open-peeps");
    } else {
      styleMod = await import("@dicebear/notionists");
    }
  } catch {
    throw new OptionalDependencyError(
      `@dicebear/core, @dicebear/${gen.styleId}`,
      "zerostory generate characters",
    );
  }

  const relOut = world.character?.packPath ?? "assets/characters";
  const outDir = confinePath(worldDir, relOut, relOut);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  const moods = Array.from(
    new Set<CharacterMood>([
      world.character?.defaultMood ?? "neutral",
      ...DEFAULT_MOODS,
      ...(world.character?.moodRules.map((r) => r.mood) ?? []),
    ]),
  );
  const ageStages: CharacterAgeStage[] =
    world.character?.ageStages && world.character.ageStages.length > 0
      ? Array.from(new Set(world.character.ageStages.map((a) => a.stage)))
      : ["adult"];
  const variants = gen.variants ?? 1;

  const entries: CharacterPackManifest["entries"] = {};
  const generatedFiles: string[] = [];

  for (let v = 0; v < variants; v++) {
    const baseSeed = variants > 1 ? `${gen.seed}_${v}` : gen.seed;
    for (const ageStage of ageStages) {
      for (const mood of moods) {
        const key = variants > 1 ? `v${v}_${ageStage}_${mood}` : `${ageStage}_${mood}`;
        const fileName = `${key}.svg`;
        const options = buildStyleOptions(gen.styleId, baseSeed, mood, ageStage);
        const rawSvg = createAvatar(styleMod, {
          seed: baseSeed,
          size: 168,
          ...options,
        }).toString();
        const sanitized = sanitizeSvg(rawSvg, {
          targetDimensions: { width: 168, height: 168 },
          maxBytes: world.media?.maxSvgBytes,
          maxElements: world.media?.maxSvgElements,
        });
        if (!sanitized.ok) {
          throw new Error(`Generated character "${key}" failed sanitization: ${sanitized.reason}`);
        }
        writeFileAtomic(join(outDir, fileName), sanitized.svg);
        entries[key] = { path: fileName };
        generatedFiles.push(`${relOut}/${fileName}`);
        if (!entries.default) {
          entries.default = { path: fileName };
        }
      }
    }
  }

  const packManifest: CharacterPackManifest = {
    schemaVersion: 1,
    id: `${world.slug}-dicebear`,
    format: "svg",
    width: 168,
    height: 168,
    pixelated: false,
    license: "CC0-1.0",
    entries,
  };
  const packManifestPath = join(outDir, "pack.json");
  writeFileAtomic(packManifestPath, `${JSON.stringify(packManifest, null, 2)}\n`);
  generatedFiles.push(`${relOut}/pack.json`);

  return { outDir, packManifestPath, generatedFiles };
}

function buildStyleOptions(
  styleId: "open-peeps" | "notionists",
  seed: string,
  mood: CharacterMood,
  ageStage: CharacterAgeStage,
): Record<string, unknown> {
  const isOlder = ageStage === "adult" || ageStage === "elder";
  const hasBeard = isOlder && (seed.charCodeAt(0) & 1) === 1;

  if (styleId === "open-peeps") {
    const faceMap: Record<CharacterMood, string[]> = {
      neutral: ["calm"],
      happy: ["smile"],
      stressed: ["concerned"],
      distressed: ["fear"],
      triumphant: ["smileBig"],
      dead: ["eyesClosed"],
    };
    return {
      face: faceMap[mood],
      facialHairProbability: hasBeard ? 100 : 0,
      ...(ageStage === "elder"
        ? { headContrastColor: ["9e9e9e", "bdbdbd"], accessoriesProbability: 50 }
        : {}),
    };
  }

  const notionMap: Record<CharacterMood, { eyes: string[]; brows: string[]; lips: string[] }> = {
    neutral: { eyes: ["variant01"], brows: ["variant01"], lips: ["variant01"] },
    happy: { eyes: ["variant02"], brows: ["variant02"], lips: ["variant05"] },
    stressed: { eyes: ["variant03"], brows: ["variant08"], lips: ["variant12"] },
    distressed: { eyes: ["variant04"], brows: ["variant10"], lips: ["variant18"] },
    triumphant: { eyes: ["variant05"], brows: ["variant04"], lips: ["variant22"] },
    dead: { eyes: ["variant04"], brows: ["variant12"], lips: ["variant28"] },
  };
  return {
    ...notionMap[mood],
    beardProbability: hasBeard ? 100 : 0,
    ...(ageStage === "elder" ? { glassesProbability: 60 } : {}),
  };
}

function writeFileAtomic(targetPath: string, content: string): void {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, content, "utf8");
  renameSync(tmpPath, targetPath);
}
