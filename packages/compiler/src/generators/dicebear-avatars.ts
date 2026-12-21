import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type {
  AvatarAgeStage,
  AvatarMood,
  AvatarPackManifest,
  WorldSourceConfig,
} from "@zerostory/schema";
import { confinePath, writeFileAtomic } from "../fs-security.ts";
import { sanitizeSvg } from "../media/svg-sanitizer.ts";

export class OptionalDependencyError extends Error {
  readonly code = "MISSING_OPTIONAL_DEPENDENCY";
  constructor(pkgList: string, command: string) {
    super(
      `Optional generator dependency missing (${pkgList}). Install optional dependencies (do not use --omit=optional) before running "${command}".`,
    );
    this.name = "OptionalDependencyError";
  }
}

const DEFAULT_MOODS: AvatarMood[] = [
  "neutral",
  "happy",
  "stressed",
  "distressed",
  "triumphant",
  "dead",
];

export interface GenerateAvatarsResult {
  outDir: string;
  packManifestPath: string;
  generatedFiles: string[];
}

export async function generateDicebearAvatars(
  worldDir: string,
  world: WorldSourceConfig,
): Promise<GenerateAvatarsResult> {
  const gen = world.avatar?.generator;
  if (!gen) {
    throw new Error(
      'world.json does not define avatar.generator ({ kind: "dicebear", styleId, seed, variants? }).',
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
      "zerostory generate avatars",
    );
  }

  const relOut = world.avatar?.packPath ?? "assets/avatars";
  const outDir = confinePath(worldDir, relOut, relOut);
  if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

  const moods = Array.from(
    new Set<AvatarMood>([
      world.avatar?.defaultMood ?? "neutral",
      ...DEFAULT_MOODS,
      ...(world.avatar?.moodRules.map((r) => r.mood) ?? []),
    ]),
  );
  const ageStages: AvatarAgeStage[] =
    world.avatar?.ageStages && world.avatar.ageStages.length > 0
      ? Array.from(new Set(world.avatar.ageStages.map((a) => a.stage)))
      : ["adult"];
  const variants = gen.variants ?? 1;

  const entries: AvatarPackManifest["entries"] = {};
  const generatedFiles: string[] = [];

  for (let v = 0; v < variants; v++) {
    for (const ageStage of ageStages) {
      for (const mood of moods) {
        const key = variants > 1 ? `v${v}_${ageStage}_${mood}` : `${ageStage}_${mood}`;
        const fileName = `${key}.svg`;
        const avatarSeed = `${gen.seed}_${v}_${ageStage}_${mood}`;
        const rawSvg = createAvatar(styleMod, {
          seed: avatarSeed,
          size: 168,
        }).toString();
        const sanitized = sanitizeSvg(rawSvg, {
          targetDimensions: { width: 168, height: 168 },
          maxBytes: world.media?.maxSvgBytes,
          maxElements: world.media?.maxSvgElements,
        });
        if (!sanitized.ok) {
          throw new Error(`Generated avatar "${key}" failed sanitization: ${sanitized.reason}`);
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

  const packManifest: AvatarPackManifest = {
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
