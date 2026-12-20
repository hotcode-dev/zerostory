import { z } from "zod";
import {
  AvatarAssetManifestSchema,
  AvatarConfigSchema,
  GlobalAvatarConfigSchema,
} from "./avatar.ts";
import { IdentityConfigSchema } from "./identity.ts";
import { EffectSchema, PredicateSchema } from "./predicate.ts";
import { SceneArtConfigSchema } from "./scene.ts";

export const SCHEMA_VERSION = 2;

export const ChunkStrategySchema = z.enum(["by_day", "by_chapter", "by_region", "by_phase"]);
export type ChunkStrategy = z.infer<typeof ChunkStrategySchema>;

export const ActionSchema = z.object({
  id: z.string().min(1),
  labelKey: z.string().min(1),
  outcomeTextKey: z.string().min(1),
  timeCost: z.number().int().min(0),
  condition: PredicateSchema.optional(),
  effects: z.array(EffectSchema),
});
export type Action = z.infer<typeof ActionSchema>;

export const StoryletSchema = z.object({
  id: z.string().min(1),
  chunkId: z.string().min(1),
  titleKey: z.string().min(1),
  bodyKey: z.string().min(1),
  bgTag: z.string().min(1),
  condition: PredicateSchema.optional(),
  isBeatCheckpoint: z.boolean(),
  priority: z.number().int(),
  weight: z.number().positive(),
  cooldownTurns: z.number().int().min(0).default(3),
  repeatable: z.boolean(),
  allowFreeText: z.boolean().optional(),
  actions: z.array(ActionSchema).min(1),
});
export type Storylet = z.infer<typeof StoryletSchema>;

export const EndingCategorySchema = z.enum(["rescue", "secret", "death"]);
export type EndingCategory = z.infer<typeof EndingCategorySchema>;

export const EndingSchema = z.object({
  id: z.string().min(1),
  priority: z.number().int(),
  category: EndingCategorySchema,
  secret: z.boolean().optional(),
  trigger: PredicateSchema,
  titleKey: z.string().min(1),
  epilogueKey: z.string().min(1),
  bgTag: z.string().min(1),
});
export type Ending = z.infer<typeof EndingSchema>;

export const ArchetypeRuleSchema = z.object({
  id: z.string().min(1),
  titleKey: z.string().min(1),
  priority: z.number().int(),
  condition: PredicateSchema,
});
export type ArchetypeRule = z.infer<typeof ArchetypeRuleSchema>;

export const StatDefinitionSchema = z.object({
  id: z.string().min(1),
  labelKey: z.string().min(1),
  initial: z.number().finite(),
  min: z.number().finite(),
  max: z.number().finite(),
});
export type StatDefinition = z.infer<typeof StatDefinitionSchema>;

export const GlobalChunkSchema = z.object({
  schemaVersion: z.number().int().min(1),
  worldHash: z.string().min(1),
  ticksPerPhase: z.number().int().min(1),
  maxPhase: z.number().int().min(1),
  stats: z.array(StatDefinitionSchema),
  axes: z.array(StatDefinitionSchema),
  endings: z.array(EndingSchema).min(1),
  fallbackEndingId: z.string().min(1),
  archetypes: z.array(ArchetypeRuleSchema),
  globalStorylets: z.array(StoryletSchema),
  palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).optional(),
  avatar: GlobalAvatarConfigSchema.optional(),
});
export type GlobalChunk = z.infer<typeof GlobalChunkSchema>;

export const StoryletChunkSchema = z.object({
  chunkId: z.string().min(1),
  storylets: z.array(StoryletSchema),
});
export type StoryletChunk = z.infer<typeof StoryletChunkSchema>;

export const ChunkManifestEntrySchema = z.object({
  chunkId: z.string().min(1),
  loadTrigger: PredicateSchema,
  prefetchNext: z.array(z.string().min(1)),
});
export type ChunkManifestEntry = z.infer<typeof ChunkManifestEntrySchema>;

export const AssetManifestEntrySchema = z.object({
  path: z.string().min(1),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  format: z.enum(["svg", "webp"]).optional(),
  pixelated: z.boolean().optional(),
});
export type AssetManifestEntry = z.infer<typeof AssetManifestEntrySchema>;

export const WorldManifestSchema = z.object({
  schemaVersion: z.number().int().min(1),
  worldHash: z.string().min(1),
  defaultLocale: z.string().min(1),
  locales: z.array(z.string().min(1)).min(1),
  chunkStrategy: ChunkStrategySchema,
  initialChunkId: z.string().min(1),
  allowFreeText: z.boolean(),
  chunks: z.record(z.string(), ChunkManifestEntrySchema),
  assets: z.record(z.string(), AssetManifestEntrySchema),
  avatarAsset: AvatarAssetManifestSchema.optional(),
  identityPoolPath: z.string().min(1).optional(),
});
export type WorldManifest = z.infer<typeof WorldManifestSchema>;

export const RecipeStatSchema = z.object({
  id: z.string().min(1),
  labelEn: z.string().min(1),
  initial: z.number().finite(),
  min: z.number().finite(),
  max: z.number().finite(),
  archived: z.boolean().optional(),
});
export type RecipeStat = z.infer<typeof RecipeStatSchema>;

export const WorldRecipeSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  title: z.string().min(1),
  themePrompt: z.string().min(1),
  locales: z.array(z.string().min(1)).min(1),
  chunkStrategy: ChunkStrategySchema,
  ticksPerPhase: z.number().int().min(1),
  maxPhase: z.number().int().min(1),
  archivedPhases: z.array(z.number().int().min(1)).optional(),
  phaseOrder: z.array(z.number().int().min(1)).optional(),
  archivePolicy: z.enum(["suspend_branch", "block"]).optional(),
  maxEndingTriggerFlags: z.number().int().min(1).optional(),
  targetStorylets: z.number().int().min(1),
  targetEndings: z.number().int().min(1),
  stats: z.array(RecipeStatSchema).min(1),
  axes: z.array(RecipeStatSchema),
  svgPalette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).min(1),
  enExemplars: z.array(z.string().min(1)).min(1),
  thExemplars: z.array(z.string().min(1)),
  winRateBand: z
    .object({
      min: z.number().min(0).max(1),
      max: z.number().min(0).max(1),
    })
    .default({ min: 0.35, max: 0.6 }),
  maxEndingShare: z.number().min(0).max(1).default(0.3),
  sceneArt: SceneArtConfigSchema.optional(),
  avatar: AvatarConfigSchema.optional(),
  identity: IdentityConfigSchema.optional(),
});
export type WorldRecipe = z.infer<typeof WorldRecipeSchema>;

export const OutlineItemSchema = z.object({
  id: z.string().min(1),
  chunkId: z.string().min(1),
  phase: z.number().int().min(1),
  bgTag: z.string().min(1),
  isBeatCheckpoint: z.boolean(),
  premise: z.string().min(1),
  producesFlags: z.array(z.string().min(1)),
  requiresFlags: z.array(z.string().min(1)),
});
export type OutlineItem = z.infer<typeof OutlineItemSchema>;

export const BgTagBriefSchema = z.object({
  id: z.string().min(1),
  brief: z.string().min(1),
});
export type BgTagBrief = z.infer<typeof BgTagBriefSchema>;

export const WorldBibleSchema = z.object({
  stats: z.array(z.string().min(1)),
  axes: z.array(z.string().min(1)),
  flags: z.array(z.string().min(1)),
  items: z.array(z.string().min(1)),
  phases: z.array(z.number().int().min(1)),
  bgTags: z.array(BgTagBriefSchema),
  endings: z.array(EndingSchema).min(1),
  archetypes: z.array(ArchetypeRuleSchema),
  outline: z.array(OutlineItemSchema),
});
export type WorldBible = z.infer<typeof WorldBibleSchema>;

export const LocaleChunkSchema = z.record(z.string(), z.string());
export type LocaleChunk = z.infer<typeof LocaleChunkSchema>;
