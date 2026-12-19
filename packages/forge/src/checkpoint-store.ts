import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type {
  BgTagBrief,
  LocaleChunk,
  OutlineItem,
  WorldBible,
  WorldRecipe,
} from "@zerostory/schema";

export type CheckpointStage = "stage1" | "stage2" | "stage3" | "stage4" | "stage5";
export type EditableStage = "stage1" | "stage2" | "stage3" | "stage5";

export interface CheckpointIndex {
  stage1?: string;
  stage4?: string;
  stage2?: Record<string, string>;
  stage3?: Record<string, string>;
  stage5?: Record<string, string>;
  overrides?: {
    stage1?: boolean;
    stage2?: Record<string, boolean>;
    stage3?: Record<string, boolean>;
    stage5?: Record<string, boolean>;
  };
  errors?: {
    stage1?: string;
    stage2?: Record<string, string>;
    stage3?: Record<string, string>;
    stage5?: Record<string, string>;
  };
}

function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
}

function sanitizeKeySegment(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

export function computeStage1Hash(
  recipe: WorldRecipe,
  promptVersion: string,
  modelId: string,
): string {
  const {
    title: _title,
    locales: _locales,
    enExemplars: _enExemplars,
    svgPalette: _svgPalette,
    thExemplars: _thExemplars,
    winRateBand: _winRateBand,
    maxEndingShare: _maxEndingShare,
    sceneArt: _sceneArt,
    avatar: _avatar,
    identity: _identity,
    stats,
    axes,
    ...rest
  } = recipe;
  const structuralRecipe = {
    ...rest,
    stats: stats.map(({ id, initial, min, max }) => ({ id, initial, min, max })),
    axes: axes.map(({ id, initial, min, max }) => ({ id, initial, min, max })),
  };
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

  private getIndexPath(): string {
    return join(this.dir, "index.json");
  }

  readIndex(): CheckpointIndex {
    const filePath = this.getIndexPath();
    if (existsSync(filePath)) {
      try {
        return JSON.parse(readFileSync(filePath, "utf8")) as CheckpointIndex;
      } catch {
        return {};
      }
    }
    return this.discoverLegacyIndex();
  }

  private discoverLegacyIndex(): CheckpointIndex {
    if (!existsSync(this.dir)) return {};
    let entries: Array<{ name: string; mtimeMs: number }>;
    try {
      entries = readdirSync(this.dir)
        .filter((name) => name.endsWith(".json") && name !== "index.json")
        .map((name) => ({
          name,
          mtimeMs: statSync(join(this.dir, name)).mtimeMs,
        }))
        .sort((a, b) => a.mtimeMs - b.mtimeMs);
    } catch {
      return {};
    }

    const index: CheckpointIndex = {};
    let foundAny = false;

    for (const { name } of entries) {
      const s1Match = name.match(/^stage1-([a-zA-Z0-9_-]+)\.json$/);
      if (s1Match?.[1]) {
        index.stage1 = s1Match[1];
        foundAny = true;
        continue;
      }

      const s2Match = name.match(/^stage2-([a-zA-Z0-9_-]+)\.json$/);
      if (s2Match?.[1]) {
        try {
          const parsed = JSON.parse(readFileSync(join(this.dir, name), "utf8")) as {
            storylet?: { id?: string };
          };
          const id = parsed.storylet?.id;
          if (typeof id === "string" && id.length > 0) {
            index.stage2 = { ...(index.stage2 ?? {}), [id]: s2Match[1] };
            foundAny = true;
          }
        } catch {
          // Ignore malformed legacy file
        }
      }
    }

    if (foundAny) {
      try {
        this.writeIndex(index);
      } catch {
        // Non-fatal if cache dir is read-only
      }
    }
    return index;
  }

  private writeIndex(index: CheckpointIndex): void {
    mkdirSync(this.dir, { recursive: true });
    const filePath = this.getIndexPath();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(index, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  }

  private updateIndex(
    stage: CheckpointStage,
    hash: string,
    itemKey?: string,
    override?: boolean,
  ): void {
    const index = this.readIndex();
    if (stage === "stage1" || stage === "stage4") {
      index[stage] = hash;
      if (stage === "stage1" && override !== undefined) {
        index.overrides = index.overrides ?? {};
        if (override) {
          index.overrides.stage1 = true;
        } else {
          index.overrides.stage1 = undefined;
        }
      }
      if (stage === "stage1" && index.errors?.stage1 !== undefined) {
        index.errors.stage1 = undefined;
      }
    } else if (itemKey) {
      index[stage] = { ...(index[stage] ?? {}), [itemKey]: hash };
      if (override !== undefined) {
        index.overrides = index.overrides ?? {};
        const map = { ...(index.overrides[stage] ?? {}) };
        if (override) {
          map[itemKey] = true;
        } else {
          delete map[itemKey];
        }
        index.overrides[stage] = map;
      }
      if (index.errors?.[stage]?.[itemKey] !== undefined) {
        const errMap = { ...index.errors[stage] };
        delete errMap[itemKey];
        index.errors[stage] = errMap;
      }
    }
    this.writeIndex(index);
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

  write(stage: CheckpointStage, hash: string, value: unknown, itemKey?: string): void {
    mkdirSync(this.dir, { recursive: true });
    const filePath = this.getPath(stage, hash);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(value, null, 2), "utf8");
    renameSync(tmpPath, filePath);
    if (stage === "stage1" || stage === "stage4" || itemKey) {
      this.updateIndex(stage, hash, itemKey, false);
    }
  }

  readLatest<T>(stage: CheckpointStage, itemKey?: string): T | null {
    const index = this.readIndex();
    const hash =
      stage === "stage1" || stage === "stage4"
        ? index[stage]
        : itemKey
          ? index[stage]?.[itemKey]
          : undefined;
    if (!hash) return null;
    return this.read<T>(stage, hash);
  }

  isOverride(stage: EditableStage, itemKey?: string): boolean {
    const index = this.readIndex();
    if (stage === "stage1") {
      return Boolean(index.overrides?.stage1);
    }
    if (!itemKey) return false;
    return Boolean(index.overrides?.[stage]?.[itemKey]);
  }

  hasError(stage: EditableStage, itemKey?: string): boolean {
    const index = this.readIndex();
    if (stage === "stage1") {
      return Boolean(index.errors?.stage1);
    }
    if (!itemKey) return false;
    return Boolean(index.errors?.[stage]?.[itemKey]);
  }

  recordError(stage: EditableStage, message: string, itemKey?: string): void {
    const index = this.readIndex();
    index.errors = index.errors ?? {};
    const clipped = message.slice(0, 500);
    if (stage === "stage1") {
      index.errors.stage1 = clipped;
    } else if (itemKey) {
      index.errors[stage] = { ...(index.errors[stage] ?? {}), [itemKey]: clipped };
    }
    this.writeIndex(index);
  }

  readWithFallback<T>(
    stage: CheckpointStage,
    hash: string,
    itemKey?: string,
    fallbackToLatest = false,
  ): T | null {
    if (stage !== "stage4" && this.isOverride(stage, itemKey)) {
      const overridden = this.readLatest<T>(stage, itemKey);
      if (overridden !== null) return overridden;
    }
    const exact = this.read<T>(stage, hash);
    if (exact !== null) {
      // Ensure legacy checkpoints written before index.json existed get indexed on read
      const index = this.readIndex();
      const indexedHash =
        stage === "stage1" || stage === "stage4"
          ? index[stage]
          : itemKey
            ? index[stage]?.[itemKey]
            : undefined;
      if (!indexedHash && (stage === "stage1" || stage === "stage4" || itemKey)) {
        this.updateIndex(stage, hash, itemKey);
      }
      return exact;
    }
    if (fallbackToLatest) {
      return this.readLatest<T>(stage, itemKey);
    }
    return null;
  }

  writeOverride(stage: EditableStage, value: unknown, itemKey?: string): void {
    const hash =
      stage === "stage1"
        ? "manual"
        : `manual-${sanitizeKeySegment(itemKey ?? "default")}-${sha256(itemKey ?? "default").slice(0, 8)}`;
    mkdirSync(this.dir, { recursive: true });
    const filePath = this.getPath(stage, hash);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(value, null, 2), "utf8");
    renameSync(tmpPath, filePath);
    this.updateIndex(stage, hash, itemKey, true);
  }

  listItems(stage: EditableStage): string[] {
    const index = this.readIndex();
    if (stage === "stage1") {
      return index.stage1 ? ["world_bible"] : [];
    }
    return Object.keys(index[stage] ?? {}).sort();
  }

  clean(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
