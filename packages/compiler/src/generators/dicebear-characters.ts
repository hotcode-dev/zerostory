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
  profileId?: string,
): Promise<GenerateCharactersResult> {
  const extraProfileId = profileId && profileId !== "mc" ? profileId : undefined;
  const isExtraProfile = Boolean(extraProfileId);
  const profileCfg = extraProfileId ? world.characterProfiles?.[extraProfileId] : world.character;
  const gen = profileCfg?.generator;
  if (!gen || gen.kind !== "dicebear") {
    throw new Error(
      isExtraProfile
        ? `world.json characterProfiles.${profileId} does not define generator ({ kind: "dicebear", styleId, seed, variants? }).`
        : 'world.json does not define character.generator ({ kind: "dicebear", styleId, seed, variants? }).',
    );
  }

  let AvatarCtor: new (style: unknown, options: Record<string, unknown>) => { toString(): string };
  let StyleCtor: new (definition: unknown) => unknown;
  let styleDef: unknown;
  try {
    const core = (await import("@dicebear/core")) as {
      Avatar: typeof AvatarCtor;
      Style: typeof StyleCtor;
    };
    AvatarCtor = core.Avatar;
    StyleCtor = core.Style;
    if (gen.styleId === "open-peeps") {
      const mod = (await import("@dicebear/styles/open-peeps.json", {
        with: { type: "json" },
      })) as { default: unknown };
      styleDef = mod.default;
    } else if (gen.styleId === "dogs") {
      const mod = (await import("@dicebear/styles/dogs.json", {
        with: { type: "json" },
      })) as { default: unknown };
      styleDef = mod.default;
    } else if (gen.styleId === "cats") {
      const mod = (await import("@dicebear/styles/cats.json", {
        with: { type: "json" },
      })) as { default: unknown };
      styleDef = mod.default;
    } else {
      const mod = (await import("@dicebear/styles/notionists.json", {
        with: { type: "json" },
      })) as { default: unknown };
      styleDef = mod.default;
    }
  } catch {
    throw new OptionalDependencyError(
      "@dicebear/core, @dicebear/styles",
      "zerostory generate characters",
    );
  }
  const style = new StyleCtor(styleDef);

  const relOut =
    profileCfg?.packPath ??
    (isExtraProfile ? `assets/characters/${profileId}` : "assets/characters");
  const outDir = confinePath(worldDir, relOut, relOut);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  const moods = Array.from(
    new Set<CharacterMood>([
      profileCfg?.defaultMood ?? "neutral",
      ...DEFAULT_MOODS,
      ...(profileCfg?.moodRules.map((r) => r.mood) ?? []),
    ]),
  );
  const ageStages: CharacterAgeStage[] =
    profileCfg?.ageStages && profileCfg.ageStages.length > 0
      ? Array.from(new Set(profileCfg.ageStages.map((a) => a.stage)))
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
        const rawSvg = new AvatarCtor(style, {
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
    id: isExtraProfile ? `${world.slug}-dicebear-${profileId}` : `${world.slug}-dicebear`,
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
  styleId: "open-peeps" | "notionists" | "dogs" | "cats",
  seed: string,
  mood: CharacterMood,
  ageStage: CharacterAgeStage,
): Record<string, unknown> {
  const isOlder = ageStage === "adult" || ageStage === "elder" || ageStage === "senior";
  const hasBeard = isOlder && (seed.charCodeAt(0) & 1) === 1;

  if (styleId === "cats") {
    const catMap: Record<
      CharacterMood,
      { eyesVariant: string[]; mouthVariant: string[]; toyProbability?: number }
    > = {
      neutral: {
        eyesVariant: ageStage === "kitten" || ageStage === "child" ? ["wide"] : ["round"],
        mouthVariant: ["cat"],
      },
      happy: {
        eyesVariant: ageStage === "elder" || ageStage === "senior" ? ["relaxed"] : ["happy"],
        mouthVariant: ["smile"],
      },
      stressed: { eyesVariant: ["sideeye"], mouthVariant: ["ooh"] },
      distressed: { eyesVariant: ["squint"], mouthVariant: ["open"] },
      triumphant: { eyesVariant: ["wink"], mouthVariant: ["grin"], toyProbability: 100 },
      dead: { eyesVariant: ["sleepy"], mouthVariant: ["blep"] },
    };
    return {
      ...catMap[mood],
      collarProbability: isOlder ? 100 : 40,
    };
  }

  if (styleId === "dogs") {
    const dogMap: Record<
      CharacterMood,
      { eyesVariant: string[]; mouthVariant: string[]; toyProbability?: number }
    > = {
      neutral: {
        eyesVariant: ageStage === "puppy" || ageStage === "child" ? ["puppy"] : ["round"],
        mouthVariant: ["line"],
      },
      happy: {
        eyesVariant: ageStage === "elder" || ageStage === "senior" ? ["relaxed"] : ["happy"],
        mouthVariant: ["smile"],
      },
      stressed: { eyesVariant: ["sideeye"], mouthVariant: ["ooh"] },
      distressed: { eyesVariant: ["squint"], mouthVariant: ["pant"] },
      triumphant: { eyesVariant: ["wink"], mouthVariant: ["grin"], toyProbability: 100 },
      dead: { eyesVariant: ["sleepy"], mouthVariant: ["tongue"] },
    };
    return {
      ...dogMap[mood],
      collarProbability: isOlder ? 100 : 30,
    };
  }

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
      expressionVariant: faceMap[mood],
      facialHairProbability: hasBeard ? 100 : 0,
      ...(ageStage === "elder" ? { accessoriesProbability: 50 } : {}),
    };
  }

  const notionMap: Record<
    CharacterMood,
    { eyesVariant: string[]; eyebrowsVariant: string[]; mouthVariant: string[] }
  > = {
    neutral: {
      eyesVariant: ["variant01"],
      eyebrowsVariant: ["variant01"],
      mouthVariant: ["variant01"],
    },
    happy: {
      eyesVariant: ["variant02"],
      eyebrowsVariant: ["variant02"],
      mouthVariant: ["variant05"],
    },
    stressed: {
      eyesVariant: ["variant03"],
      eyebrowsVariant: ["variant08"],
      mouthVariant: ["variant12"],
    },
    distressed: {
      eyesVariant: ["variant04"],
      eyebrowsVariant: ["variant10"],
      mouthVariant: ["variant18"],
    },
    triumphant: {
      eyesVariant: ["variant05"],
      eyebrowsVariant: ["variant04"],
      mouthVariant: ["variant22"],
    },
    dead: {
      eyesVariant: ["variant04"],
      eyebrowsVariant: ["variant12"],
      mouthVariant: ["variant28"],
    },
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
