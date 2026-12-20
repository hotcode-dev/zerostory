import {
  type LocaleChunk,
  LocaleChunkSchema,
  type SceneSpec,
  SceneSpecSchema,
  type Storylet,
  StoryletSchema,
  type WorldBible,
  WorldBibleSchema,
  type WorldRecipe,
} from "@zerostory/schema";
import { z } from "zod";
import {
  CheckpointStore,
  type EditableStage,
  type Stage1SubOverrides,
  type Stage5LocaleMap,
  computeStage1EffectiveHash,
  computeStage2EffectiveHash,
  computeStage3EffectiveHash,
  computeStage5KeyHash,
} from "./checkpoint-store.ts";

export const Stage1ArtifactSchema = z.object({
  bible: WorldBibleSchema,
  globalEn: LocaleChunkSchema,
});
export type Stage1Artifact = z.infer<typeof Stage1ArtifactSchema>;

export const Stage2ArtifactSchema = z.object({
  storylet: StoryletSchema,
  enStrings: LocaleChunkSchema,
  phase: z.number().int().min(1).optional(),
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

export function defaultPhaseLabelForStrategy(strategy: WorldRecipe["chunkStrategy"]): string {
  switch (strategy) {
    case "by_day":
      return "Day";
    case "by_chapter":
      return "Chapter";
    case "by_region":
      return "Region";
    case "by_phase":
      return "Phase";
  }
}

export function backfillGlobalUiKeys(globalEn: LocaleChunk, recipe: WorldRecipe): LocaleChunk {
  return {
    "ui.turn_label": "Turn",
    "ui.key_milestones": "KEY MILESTONES",
    ...globalEn,
    "ui.phase_label": defaultPhaseLabelForStrategy(recipe.chunkStrategy),
    "ui.world_title": recipe.title,
    ...Object.fromEntries(recipe.stats.map((s) => [`stat.${s.id}`, s.labelEn])),
    ...Object.fromEntries(recipe.axes.map((a) => [`axis.${a.id}`, a.labelEn])),
  };
}

export function syncStage1Metadata(
  slug: string,
  recipe: WorldRecipe,
  cacheRoot?: string,
): Stage1Artifact | null {
  const store = new CheckpointStore(slug, cacheRoot);
  const existing = store.readStage1();
  if (!existing) return null;

  const statsSet = new Set(existing.bible.stats);
  const nextStats = [...existing.bible.stats];
  for (const stat of recipe.stats) {
    if (!statsSet.has(stat.id)) {
      statsSet.add(stat.id);
      nextStats.push(stat.id);
    }
  }

  const axesSet = new Set(existing.bible.axes);
  const nextAxes = [...existing.bible.axes];
  for (const axis of recipe.axes) {
    if (!axesSet.has(axis.id)) {
      axesSet.add(axis.id);
      nextAxes.push(axis.id);
    }
  }

  const updated: Stage1Artifact = {
    bible: {
      ...existing.bible,
      stats: nextStats,
      axes: nextAxes,
    },
    globalEn: backfillGlobalUiKeys(existing.globalEn, recipe),
  };

  store.writeStage1(updated, computeStage1EffectiveHash(recipe));
  return updated;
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
      exists: Boolean(index.stage1 && store.readStage1() !== null),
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
  if (stage === "stage1") {
    const data = store.readStage1();
    if (!data) return null;
    return { data, isOverride: store.isOverride("stage1") };
  }
  if (!itemKey) return null;

  if (stage === "stage2") {
    const data = store.readStage2(itemKey);
    if (!data) return null;
    return { data, isOverride: store.isOverride("stage2", itemKey) };
  }

  if (stage === "stage3") {
    const spec = store.readStage3(itemKey);
    if (!spec) return null;
    return { data: { spec }, isOverride: store.isOverride("stage3", itemKey) };
  }

  const localeMap = store.readStage5LocaleMap(itemKey);
  if (Object.keys(localeMap).length === 0) return null;
  const flat: LocaleChunk = {};
  for (const [k, entry] of Object.entries(localeMap)) {
    flat[k] = entry.text;
  }
  return { data: flat, isOverride: store.isOverride("stage5", itemKey) };
}

function computeStage1SubOverrides(
  prev: Stage1Artifact | null,
  next: Stage1Artifact,
  existingSub?: Stage1SubOverrides,
): Stage1SubOverrides {
  const sub: Stage1SubOverrides = {
    metadata: existingSub?.metadata,
    outline: { ...(existingSub?.outline ?? {}) },
    bgTags: { ...(existingSub?.bgTags ?? {}) },
    endings: { ...(existingSub?.endings ?? {}) },
    archetypes: { ...(existingSub?.archetypes ?? {}) },
    globalEn: { ...(existingSub?.globalEn ?? {}) },
  };
  if (!prev) {
    sub.metadata = true;
    return sub;
  }

  const prevOutline = new Map(prev.bible.outline.map((o) => [o.id, JSON.stringify(o)]));
  for (const item of next.bible.outline) {
    if (prevOutline.get(item.id) !== JSON.stringify(item)) {
      sub.outline = { ...(sub.outline ?? {}), [item.id]: true };
    }
  }

  const prevBg = new Map(prev.bible.bgTags.map((b) => [b.id, JSON.stringify(b)]));
  for (const b of next.bible.bgTags) {
    if (prevBg.get(b.id) !== JSON.stringify(b)) {
      sub.bgTags = { ...(sub.bgTags ?? {}), [b.id]: true };
    }
  }

  const prevEndings = new Map(prev.bible.endings.map((e) => [e.id, JSON.stringify(e)]));
  for (const e of next.bible.endings) {
    if (prevEndings.get(e.id) !== JSON.stringify(e)) {
      sub.endings = { ...(sub.endings ?? {}), [e.id]: true };
    }
  }

  const prevArch = new Map(prev.bible.archetypes.map((a) => [a.id, JSON.stringify(a)]));
  for (const a of next.bible.archetypes) {
    if (prevArch.get(a.id) !== JSON.stringify(a)) {
      sub.archetypes = { ...(sub.archetypes ?? {}), [a.id]: true };
    }
  }

  for (const [k, v] of Object.entries(next.globalEn)) {
    if (prev.globalEn[k] !== v) {
      sub.globalEn = { ...(sub.globalEn ?? {}), [k]: true };
    }
  }

  return sub;
}

export function writeStageArtifact(
  slug: string,
  stage: EditableStage,
  raw: unknown,
  itemKey?: string,
  cacheRoot?: string,
):
  | { bible: WorldBible; globalEn: LocaleChunk }
  | { storylet: Storylet; enStrings: LocaleChunk; phase: number }
  | { spec: SceneSpec }
  | LocaleChunk {
  const store = new CheckpointStore(slug, cacheRoot);

  if (stage === "stage1") {
    const parsed = Stage1ArtifactSchema.parse(raw);
    const prev = store.readStage1();
    const index = store.readIndex();
    const subOverrides = computeStage1SubOverrides(prev, parsed, index.stage1?.subOverrides);
    const hash = index.stage1?.hash ?? computeStage1EffectiveHash({ slug });
    store.writeStage1(parsed, hash, undefined, { isOverride: true, subOverrides });
    return parsed;
  }

  if (!itemKey) {
    throw new Error(`itemKey is required when editing ${stage}`);
  }

  if (stage === "stage2") {
    const parsed = Stage2ArtifactSchema.parse(raw);
    const prev = store.readStage2(itemKey);
    const s1 = store.readStage1();
    const outlineItem = s1?.bible.outline.find((o) => o.id === itemKey);
    const phase = parsed.phase ?? prev?.phase ?? outlineItem?.phase ?? 1;
    const hash = outlineItem
      ? computeStage2EffectiveHash(outlineItem)
      : (store.readIndex().stage2?.[itemKey]?.hash ?? "manual");
    const saved = { storylet: parsed.storylet, enStrings: parsed.enStrings, phase };
    store.writeStage2(itemKey, saved, hash, undefined, true);
    return saved;
  }

  if (stage === "stage3") {
    const parsed = Stage3ArtifactSchema.parse(raw);
    const s1 = store.readStage1();
    const bgBrief = s1?.bible.bgTags.find((b) => b.id === itemKey);
    const hash = bgBrief
      ? computeStage3EffectiveHash(bgBrief)
      : (store.readIndex().stage3?.[itemKey]?.hash ?? "manual");
    store.writeStage3(itemKey, parsed.spec, hash, undefined, true);
    return parsed;
  }

  // Stage 5: itemKey is locale (e.g. "th")
  const parsed = Stage5ArtifactSchema.parse(raw);
  const existingMap = store.readStage5LocaleMap(itemKey);
  const snapshot = store.readSnapshot();
  const enByKey: Record<string, string> = { ...(snapshot.stage1?.globalEn ?? {}) };
  for (const art of Object.values(snapshot.stage2)) {
    Object.assign(enByKey, art.enStrings);
  }
  for (const br of Object.values(snapshot.bridges)) {
    if (br.active) Object.assign(enByKey, br.enStrings);
  }

  const entries: Stage5LocaleMap = {};
  for (const [key, text] of Object.entries(parsed)) {
    const prevEntry = existingMap[key];
    const enText = enByKey[key];
    const enHash = enText !== undefined ? computeStage5KeyHash(enText) : (prevEntry?.enHash ?? "");
    const changed = !prevEntry || prevEntry.text !== text;
    entries[key] = {
      enHash,
      text,
      isOverride: changed ? true : prevEntry.isOverride,
    };
  }
  store.upsertStage5Keys(itemKey, entries);
  return parsed;
}
