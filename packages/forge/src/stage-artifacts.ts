import {
  type LocaleChunk,
  LocaleChunkSchema,
  type SceneSpec,
  SceneSpecSchema,
  type Storylet,
  StoryletSchema,
  type WorldBible,
  WorldBibleSchema,
} from "@zerostory/schema";
import { z } from "zod";
import { CheckpointStore, type EditableStage } from "./checkpoint-store.ts";

export const Stage1ArtifactSchema = z.object({
  bible: WorldBibleSchema,
  globalEn: LocaleChunkSchema,
});
export type Stage1Artifact = z.infer<typeof Stage1ArtifactSchema>;

export const Stage2ArtifactSchema = z.object({
  storylet: StoryletSchema,
  enStrings: LocaleChunkSchema,
});
export type Stage2Artifact = z.infer<typeof Stage2ArtifactSchema>;

export const Stage3ArtifactSchema = z.object({
  spec: SceneSpecSchema,
});
export type Stage3Artifact = z.infer<typeof Stage3ArtifactSchema>;

export const Stage5ArtifactSchema = LocaleChunkSchema;
export type Stage5Artifact = z.infer<typeof Stage5ArtifactSchema>;

export interface StageArtifactSummary {
  stage1: { exists: boolean; isOverride: boolean };
  stage2: { items: string[]; overrides: string[] };
  stage3: { items: string[]; overrides: string[] };
  stage5: { items: string[]; overrides: string[] };
}

export function isEditableStage(value: string): value is EditableStage {
  return value === "stage1" || value === "stage2" || value === "stage3" || value === "stage5";
}

export function listStageArtifacts(slug: string, cacheRoot?: string): StageArtifactSummary {
  const store = new CheckpointStore(slug, cacheRoot);
  const index = store.readIndex();

  const stage2Items = store.listItems("stage2");
  const stage3Items = store.listItems("stage3");
  const stage5Items = store.listItems("stage5");

  return {
    stage1: {
      exists: Boolean(index.stage1 && store.readLatest("stage1") !== null),
      isOverride: store.isOverride("stage1"),
    },
    stage2: {
      items: stage2Items,
      overrides: stage2Items.filter((k) => store.isOverride("stage2", k)),
    },
    stage3: {
      items: stage3Items,
      overrides: stage3Items.filter((k) => store.isOverride("stage3", k)),
    },
    stage5: {
      items: stage5Items,
      overrides: stage5Items.filter((k) => store.isOverride("stage5", k)),
    },
  };
}

export function readStageArtifact(
  slug: string,
  stage: EditableStage,
  itemKey?: string,
  cacheRoot?: string,
): {
  data: Stage1Artifact | Stage2Artifact | Stage3Artifact | Stage5Artifact;
  isOverride: boolean;
} | null {
  const store = new CheckpointStore(slug, cacheRoot);
  if (stage !== "stage1" && !itemKey) {
    return null;
  }
  const data = store.readLatest<Stage1Artifact | Stage2Artifact | Stage3Artifact | Stage5Artifact>(
    stage,
    itemKey,
  );
  if (data === null) return null;
  return {
    data,
    isOverride: store.isOverride(stage, itemKey),
  };
}

export function writeStageArtifact(
  slug: string,
  stage: EditableStage,
  raw: unknown,
  itemKey?: string,
  cacheRoot?: string,
):
  | { bible: WorldBible; globalEn: LocaleChunk }
  | { storylet: Storylet; enStrings: LocaleChunk }
  | { spec: SceneSpec }
  | LocaleChunk {
  const store = new CheckpointStore(slug, cacheRoot);

  if (stage === "stage1") {
    const parsed = Stage1ArtifactSchema.parse(raw);
    store.writeOverride("stage1", parsed);
    return parsed;
  }

  if (!itemKey) {
    throw new Error(`itemKey is required when editing ${stage}`);
  }

  if (stage === "stage2") {
    const parsed = Stage2ArtifactSchema.parse(raw);
    store.writeOverride("stage2", parsed, itemKey);
    return parsed;
  }

  if (stage === "stage3") {
    const parsed = Stage3ArtifactSchema.parse(raw);
    store.writeOverride("stage3", parsed, itemKey);
    return parsed;
  }

  const parsed = Stage5ArtifactSchema.parse(raw);
  store.writeOverride("stage5", parsed, itemKey);
  return parsed;
}
