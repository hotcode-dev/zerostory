import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  BgTagBrief,
  LocaleChunk,
  OutlineItem,
  WorldBible,
  WorldRecipe,
} from "@zerostory/schema";

export type CheckpointStage = "stage1" | "stage2" | "stage3" | "stage5";

function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
}

export function computeStage1Hash(
  recipe: WorldRecipe,
  promptVersion: string,
  modelId: string,
): string {
  const {
    svgPalette: _svgPalette,
    thExemplars: _thExemplars,
    sceneArt: _sceneArt,
    avatar: _avatar,
    identity: _identity,
    ...structuralRecipe
  } = recipe;
  return sha256({ structuralRecipe, promptVersion, modelId });
}

export function computeStage2Hash(
  bible: WorldBible,
  outlineItem: OutlineItem,
  enExemplars: ReadonlyArray<string>,
  promptVersion: string,
  modelId: string,
  enableProseTokens?: boolean,
): string {
  // Structural WorldBible slice only: excludes SVG visual briefs and ending epilogues
  const structuralBible = {
    stats: bible.stats,
    axes: bible.axes,
    flags: bible.flags,
    items: bible.items,
    phases: bible.phases,
    bgTagIds: bible.bgTags.map((b) => b.id),
  };
  return sha256({
    structuralBible,
    outlineItem,
    enExemplars,
    promptVersion,
    modelId,
    ...(enableProseTokens ? { enableProseTokens: true } : {}),
  });
}

export function computeStage3Hash(
  svgBrief: BgTagBrief,
  svgPalette: ReadonlyArray<string>,
  promptVersion: string,
  modelId: string,
): string {
  return sha256({ svgBrief, svgPalette, promptVersion, modelId });
}

export function computeStage5Hash(
  sourceEnChunk: LocaleChunk,
  thExemplars: ReadonlyArray<string>,
  promptVersion: string,
  modelId: string,
  enableProseTokens?: boolean,
): string {
  return sha256({
    sourceEnChunk,
    thExemplars,
    promptVersion,
    modelId,
    ...(enableProseTokens ? { enableProseTokens: true } : {}),
  });
}

export class CheckpointStore {
  private readonly dir: string;

  constructor(slug: string, cacheRoot = ".zerostory-cache") {
    this.dir = join(cacheRoot, slug);
  }

  private getPath(stage: CheckpointStage, hash: string): string {
    return join(this.dir, `${stage}-${hash}.json`);
  }

  read<T>(stage: CheckpointStage, hash: string): T | null {
    const filePath = this.getPath(stage, hash);
    if (!existsSync(filePath)) return null;
    try {
      return JSON.parse(readFileSync(filePath, "utf8")) as T;
    } catch {
      return null;
    }
  }

  write(stage: CheckpointStage, hash: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true });
    const filePath = this.getPath(stage, hash);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(value, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  }

  clean(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
