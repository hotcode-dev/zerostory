import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const MINIMAL_SCENE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#0b132b" />
  <circle cx="256" cy="210" r="96" fill="#f4a261" opacity="0.85" />
  <rect y="320" width="512" height="192" fill="#1c2541" />
</svg>
`;

export function initWorld(
  targetDir: string,
  options: { template?: "minimal" | "lighthouse"; lighthouseTemplateDir?: string } = {},
): { worldDir: string; createdFiles: string[] } {
  const absDir = resolve(targetDir);
  mkdirSync(absDir, { recursive: true });
  const template = options.template ?? "minimal";

  if (template === "lighthouse") {
    if (!options.lighthouseTemplateDir || !existsSync(options.lighthouseTemplateDir)) {
      throw new Error("Lighthouse template directory is not available.");
    }
    cpSync(options.lighthouseTemplateDir, absDir, { recursive: true });
    return { worldDir: absDir, createdFiles: [absDir] };
  }

  const slug =
    basename(absDir)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "my-world";

  const worldJson = {
    sourceSchemaVersion: 3,
    slug,
    defaultLocale: "en",
    locales: ["en"],
    title: "Starter World",
    allowFreeText: false,
    chunkStrategy: "single",
    ticksPerPhase: 4,
    maxPhase: 1,
    chunks: [{ id: "chapter_1" }],
    stats: [{ id: "energy", label: "Energy", initial: 100, min: 0, max: 100 }],
    axes: [],
    endings: [
      {
        id: "ending_done",
        title: "Journey Complete",
        epilogue: "You reached the end of the starter story.",
        category: "rescue",
        condition: { op: "has_flag", flag: "finished" },
        priority: 1,
        bgTag: "opening_scene",
      },
    ],
    fallbackEndingId: "ending_done",
    archetypes: [{ id: "traveler", title: "Traveler", priority: 1 }],
    media: {
      sceneAspect: { width: 1, height: 1, tolerance: 0.05 },
    },
  };

  const storylet = {
    id: "s01_start",
    bgTag: "opening_scene",
    isBeatCheckpoint: true,
    priority: 1,
    weight: 1,
    cooldownTurns: 0,
    repeatable: false,
    title: "First Step",
    body: "A quiet horizon waits ahead.",
    actions: [
      {
        id: "step_forward",
        label: "Step forward",
        outcomeText: "You cross the threshold.",
        timeCost: 1,
        effects: [{ op: "set_flag", flag: "finished" }],
      },
    ],
  };

  mkdirSync(join(absDir, "storylets/chapter_1"), { recursive: true });
  mkdirSync(join(absDir, "assets/scenes"), { recursive: true });

  const files: Array<[string, string]> = [
    ["world.json", `${JSON.stringify(worldJson, null, 2)}\n`],
    ["storylets/chapter_1/s01_start.json", `${JSON.stringify(storylet, null, 2)}\n`],
    ["assets/scenes/opening_scene.svg", MINIMAL_SCENE_SVG],
    [".gitignore", "dist/\ndist-web/\nreport.html\nreport.json\n"],
  ];

  const createdFiles: string[] = [];
  for (const [rel, content] of files) {
    writeFileSync(join(absDir, rel), content, "utf8");
    createdFiles.push(rel);
  }
  return { worldDir: absDir, createdFiles };
}
