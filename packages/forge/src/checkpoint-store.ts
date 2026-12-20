import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type {
  BgTagBrief,
  LocaleChunk,
  OutlineItem,
  SceneSpec,
  Storylet,
  WorldBible,
  WorldRecipe,
} from "@zerostory/schema";

export type CheckpointStage = "stage1" | "stage2" | "stage3" | "stage4" | "stage5";
export type EditableStage = "stage1" | "stage2" | "stage3" | "stage5";

export interface GenerationMeta {
  modelId: string;
  promptVersion: string;
  createdAt: string;
}

export interface Stage1Artifact {
  bible: WorldBible;
  globalEn: LocaleChunk;
}

export interface Stage2Artifact {
  storylet: Storylet;
  enStrings: LocaleChunk;
  phase: number;
}

export interface BridgeArtifact {
  storylet: Storylet;
  enStrings: LocaleChunk;
  phase: number;
  gapKey: string;
  active: boolean;
}

export type Stage3Artifact = SceneSpec;

export interface Stage5KeyEntry {
  enHash: string;
  text: string;
  isOverride?: boolean;
  error?: string;
}

export type Stage5LocaleMap = Record<string, Stage5KeyEntry>;

export interface CheckpointItemRecord {
  hash: string;
  file: string;
  isOverride?: boolean;
  error?: string;
  meta?: GenerationMeta;
}

export interface Stage1SubOverrides {
  metadata?: boolean;
  outline?: Record<string, boolean>;
  bgTags?: Record<string, boolean>;
  endings?: Record<string, boolean>;
  archetypes?: Record<string, boolean>;
  globalEn?: Record<string, boolean>;
}

export interface CheckpointIndex {
  stage1?: CheckpointItemRecord & { subOverrides?: Stage1SubOverrides };
  stage2?: Record<string, CheckpointItemRecord>;
  stage3?: Record<string, CheckpointItemRecord>;
  bridges?: Record<string, CheckpointItemRecord & { active: boolean }>;
  stage4?: { hash: string; file: string; meta?: GenerationMeta };
  stage5Locales?: Record<string, { file: string; meta?: GenerationMeta }>;
  errors?: {
    stage1?: string;
    stage2?: Record<string, string>;
    stage3?: Record<string, string>;
    stage5?: Record<string, string>;
  };
}

export interface CheckpointSnapshot {
  index: CheckpointIndex;
  stage1: Stage1Artifact | null;
  stage2: Record<string, Stage2Artifact>;
  stage3: Record<string, Stage3Artifact>;
  bridges: Record<string, BridgeArtifact>;
  stage5: Record<string, Stage5LocaleMap>;
}

function sha256(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
}

function sanitizeKeySegment(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);
}

export function computeStage1EffectiveHash(recipe: Pick<WorldRecipe, "slug">): string {
  return sha256({ slug: recipe.slug });
}

export function computeStage2EffectiveHash(outlineItem: OutlineItem): string {
  return sha256(outlineItem);
}

export function computeStage3EffectiveHash(bgTagBrief: BgTagBrief): string {
  return sha256(bgTagBrief);
}

export function computeStage5KeyHash(enText: string): string {
  return sha256(enText);
}

const LOCK_STALE_MS = 30_000;
const LOCK_RETRY_LIMIT = 50;

export class CheckpointStore {
  private readonly dir: string;

  constructor(slug: string, cacheRoot = ".zerostory-cache") {
    this.dir = join(cacheRoot, slug);
  }

  private getIndexPath(): string {
    return join(this.dir, "index.json");
  }

  private getLockPath(): string {
    return join(this.dir, "index.lock");
  }

  private atomicWriteJson(filePath: string, value: unknown): void {
    mkdirSync(this.dir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    writeFileSync(tmpPath, JSON.stringify(value, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  }

  private withLock<T>(fn: () => T): T {
    mkdirSync(this.dir, { recursive: true });
    const lockPath = this.getLockPath();
    let acquired = false;

    for (let attempt = 0; attempt < LOCK_RETRY_LIMIT; attempt++) {
      try {
        const fd = openSync(lockPath, "wx");
        closeSync(fd);
        acquired = true;
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "EEXIST") throw err;
        try {
          const st = statSync(lockPath);
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
            unlinkSync(lockPath);
            continue;
          }
        } catch {
          // Lock was removed concurrently; retry
          continue;
        }
        // Brief busy-wait fallback for cross-process contention
        const until = Date.now() + 20;
        while (Date.now() < until) {
          // spin
        }
      }
    }

    if (!acquired) {
      throw new Error(`Could not acquire checkpoint lock at ${lockPath}`);
    }

    try {
      return fn();
    } finally {
      try {
        unlinkSync(lockPath);
      } catch {
        // Ignore if already removed
      }
    }
  }

  readIndex(): CheckpointIndex {
    const filePath = this.getIndexPath();
    if (!existsSync(filePath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Record<string, unknown>;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      // Cleanly ignore legacy v1 index.json files where stage1/stage2/stage3 values were raw hash strings
      if (typeof parsed.stage1 === "string") return {};
      const stage2 = parsed.stage2 as Record<string, unknown> | undefined;
      if (stage2 && Object.values(stage2).some((v) => typeof v === "string")) return {};
      const stage3 = parsed.stage3 as Record<string, unknown> | undefined;
      if (stage3 && Object.values(stage3).some((v) => typeof v === "string")) return {};
      return parsed as CheckpointIndex;
    } catch {
      return {};
    }
  }

  private writeIndexUnlocked(index: CheckpointIndex): void {
    this.atomicWriteJson(this.getIndexPath(), index);
  }

  private readJsonFile<T>(fileName: string): T | null {
    if (typeof fileName !== "string" || fileName.length === 0) return null;
    const filePath = join(this.dir, fileName);
    if (!existsSync(filePath)) return null;
    try {
      return JSON.parse(readFileSync(filePath, "utf8")) as T;
    } catch {
      return null;
    }
  }

  readStage1(): Stage1Artifact | null {
    const index = this.readIndex();
    if (!index.stage1?.file) return null;
    return this.readJsonFile<Stage1Artifact>(index.stage1.file);
  }

  writeStage1(
    artifact: Stage1Artifact,
    hash: string,
    meta?: GenerationMeta,
    options?: { isOverride?: boolean; subOverrides?: Stage1SubOverrides },
  ): void {
    this.withLock(() => {
      const file = "stage1.json";
      this.atomicWriteJson(join(this.dir, file), artifact);
      const index = this.readIndex();
      const prevSub = index.stage1?.subOverrides;
      const nextSub = options?.subOverrides ?? prevSub;
      const hasAnySubOverride = Boolean(
        nextSub &&
          (nextSub.metadata ||
            Object.values(nextSub.outline ?? {}).some(Boolean) ||
            Object.values(nextSub.bgTags ?? {}).some(Boolean) ||
            Object.values(nextSub.endings ?? {}).some(Boolean) ||
            Object.values(nextSub.archetypes ?? {}).some(Boolean) ||
            Object.values(nextSub.globalEn ?? {}).some(Boolean)),
      );
      index.stage1 = {
        hash,
        file,
        isOverride: options?.isOverride ?? hasAnySubOverride,
        meta: meta ?? index.stage1?.meta,
        ...(nextSub ? { subOverrides: nextSub } : {}),
      };
      if (index.errors?.stage1 !== undefined) {
        index.errors.stage1 = undefined;
      }
      this.writeIndexUnlocked(index);
    });
  }

  readStage2(storyletId: string): Stage2Artifact | null {
    const index = this.readIndex();
    const rec = index.stage2?.[storyletId];
    if (!rec?.file) return null;
    return this.readJsonFile<Stage2Artifact>(rec.file);
  }

  writeStage2(
    storyletId: string,
    artifact: Stage2Artifact,
    hash: string,
    meta?: GenerationMeta,
    isOverride = false,
  ): void {
    this.withLock(() => {
      const file = `stage2-${sanitizeKeySegment(storyletId)}-${sha256(storyletId).slice(0, 8)}.json`;
      this.atomicWriteJson(join(this.dir, file), artifact);
      const index = this.readIndex();
      index.stage2 = {
        ...(index.stage2 ?? {}),
        [storyletId]: {
          hash,
          file,
          isOverride,
          meta: meta ?? index.stage2?.[storyletId]?.meta,
        },
      };
      if (index.errors?.stage2?.[storyletId] !== undefined) {
        const errMap = { ...index.errors.stage2 };
        delete errMap[storyletId];
        index.errors.stage2 = errMap;
      }
      this.writeIndexUnlocked(index);
    });
  }

  readStage3(bgTag: string): Stage3Artifact | null {
    const index = this.readIndex();
    const rec = index.stage3?.[bgTag];
    if (!rec?.file) return null;
    return this.readJsonFile<Stage3Artifact>(rec.file);
  }

  writeStage3(
    bgTag: string,
    artifact: Stage3Artifact,
    hash: string,
    meta?: GenerationMeta,
    isOverride = false,
  ): void {
    this.withLock(() => {
      const file = `stage3-${sanitizeKeySegment(bgTag)}-${sha256(bgTag).slice(0, 8)}.json`;
      this.atomicWriteJson(join(this.dir, file), artifact);
      const index = this.readIndex();
      index.stage3 = {
        ...(index.stage3 ?? {}),
        [bgTag]: {
          hash,
          file,
          isOverride,
          meta: meta ?? index.stage3?.[bgTag]?.meta,
        },
      };
      if (index.errors?.stage3?.[bgTag] !== undefined) {
        const errMap = { ...index.errors.stage3 };
        delete errMap[bgTag];
        index.errors.stage3 = errMap;
      }
      this.writeIndexUnlocked(index);
    });
  }

  readBridge(gapKey: string): BridgeArtifact | null {
    const index = this.readIndex();
    const rec = index.bridges?.[gapKey];
    if (!rec?.file) return null;
    return this.readJsonFile<BridgeArtifact>(rec.file);
  }

  writeBridge(gapKey: string, artifact: BridgeArtifact, meta?: GenerationMeta): void {
    this.withLock(() => {
      const file = `bridge-${sanitizeKeySegment(gapKey)}-${sha256(gapKey).slice(0, 8)}.json`;
      this.atomicWriteJson(join(this.dir, file), artifact);
      const index = this.readIndex();
      index.bridges = {
        ...(index.bridges ?? {}),
        [gapKey]: {
          hash: sha256({ gapKey, phase: artifact.phase }),
          file,
          active: artifact.active,
          meta: meta ?? index.bridges?.[gapKey]?.meta,
        },
      };
      this.writeIndexUnlocked(index);
    });
  }

  setBridgeActive(gapKey: string, active: boolean): void {
    this.withLock(() => {
      const index = this.readIndex();
      const rec = index.bridges?.[gapKey];
      if (!rec) return;
      const existing = this.readJsonFile<BridgeArtifact>(rec.file);
      if (existing) {
        this.atomicWriteJson(join(this.dir, rec.file), { ...existing, active });
      }
      index.bridges = {
        ...(index.bridges ?? {}),
        [gapKey]: { ...rec, active },
      };
      this.writeIndexUnlocked(index);
    });
  }

  readStage4<T>(): T | null {
    const index = this.readIndex();
    if (!index.stage4?.file) return null;
    return this.readJsonFile<T>(index.stage4.file);
  }

  writeStage4(hash: string, value: unknown, meta?: GenerationMeta): void {
    this.withLock(() => {
      const file = "stage4.json";
      this.atomicWriteJson(join(this.dir, file), value);
      const index = this.readIndex();
      index.stage4 = { hash, file, meta };
      this.writeIndexUnlocked(index);
    });
  }

  readStage5LocaleMap(locale: string): Stage5LocaleMap {
    const file = `stage5-${sanitizeKeySegment(locale)}.json`;
    return this.readJsonFile<Stage5LocaleMap>(file) ?? {};
  }

  upsertStage5Keys(locale: string, entries: Stage5LocaleMap, meta?: GenerationMeta): void {
    this.withLock(() => {
      const file = `stage5-${sanitizeKeySegment(locale)}.json`;
      const existing = this.readJsonFile<Stage5LocaleMap>(file) ?? {};
      const merged: Stage5LocaleMap = { ...existing, ...entries };
      this.atomicWriteJson(join(this.dir, file), merged);
      const index = this.readIndex();
      index.stage5Locales = {
        ...(index.stage5Locales ?? {}),
        [locale]: { file, meta: meta ?? index.stage5Locales?.[locale]?.meta },
      };
      if (index.errors?.stage5?.[locale] !== undefined) {
        const errMap = { ...index.errors.stage5 };
        delete errMap[locale];
        index.errors.stage5 = errMap;
      }
      this.writeIndexUnlocked(index);
    });
  }

  readSnapshot(): CheckpointSnapshot {
    const index = this.readIndex();
    const stage1 =
      typeof index.stage1?.file === "string"
        ? this.readJsonFile<Stage1Artifact>(index.stage1.file)
        : null;

    const stage2: Record<string, Stage2Artifact> = {};
    for (const [id, rec] of Object.entries(index.stage2 ?? {})) {
      if (typeof rec?.file !== "string") continue;
      const artifact = this.readJsonFile<Stage2Artifact>(rec.file);
      if (artifact) stage2[id] = artifact;
    }

    const stage3: Record<string, Stage3Artifact> = {};
    for (const [bgTag, rec] of Object.entries(index.stage3 ?? {})) {
      if (typeof rec?.file !== "string") continue;
      const artifact = this.readJsonFile<Stage3Artifact>(rec.file);
      if (artifact) stage3[bgTag] = artifact;
    }

    const bridges: Record<string, BridgeArtifact> = {};
    for (const [gapKey, rec] of Object.entries(index.bridges ?? {})) {
      if (typeof rec?.file !== "string") continue;
      const artifact = this.readJsonFile<BridgeArtifact>(rec.file);
      if (artifact) bridges[gapKey] = artifact;
    }

    const stage5: Record<string, Stage5LocaleMap> = {};
    for (const [locale, rec] of Object.entries(index.stage5Locales ?? {})) {
      if (typeof rec?.file !== "string") continue;
      const map = this.readJsonFile<Stage5LocaleMap>(rec.file);
      if (map) stage5[locale] = map;
    }

    return { index, stage1, stage2, stage3, bridges, stage5 };
  }

  isOverride(stage: EditableStage, itemKey?: string): boolean {
    const index = this.readIndex();
    if (stage === "stage1") return Boolean(index.stage1?.isOverride);
    if (!itemKey) return false;
    if (stage === "stage2") return Boolean(index.stage2?.[itemKey]?.isOverride);
    if (stage === "stage3") return Boolean(index.stage3?.[itemKey]?.isOverride);
    if (stage === "stage5") {
      const map = this.readStage5LocaleMap(itemKey);
      return Object.values(map).some((entry) => Boolean(entry.isOverride));
    }
    return false;
  }

  hasError(stage: EditableStage, itemKey?: string): boolean {
    const index = this.readIndex();
    if (stage === "stage1") return Boolean(index.errors?.stage1);
    if (!itemKey) return false;
    return Boolean(index.errors?.[stage]?.[itemKey]);
  }

  recordError(stage: EditableStage, message: string, itemKey?: string): void {
    this.withLock(() => {
      const index = this.readIndex();
      index.errors = index.errors ?? {};
      const clipped = message.slice(0, 500);
      if (stage === "stage1") {
        index.errors.stage1 = clipped;
      } else if (itemKey) {
        index.errors[stage] = { ...(index.errors[stage] ?? {}), [itemKey]: clipped };
      }
      this.writeIndexUnlocked(index);
    });
  }

  listItems(stage: EditableStage): string[] {
    const index = this.readIndex();
    if (stage === "stage1") return index.stage1 ? ["world_bible"] : [];
    if (stage === "stage2") return Object.keys(index.stage2 ?? {}).sort();
    if (stage === "stage3") return Object.keys(index.stage3 ?? {}).sort();
    if (stage === "stage5") return Object.keys(index.stage5Locales ?? {}).sort();
    return [];
  }

  clean(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}
