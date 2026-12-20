import { collectEffectRefs } from "@zerostory/harness";
import type { WorldRecipe } from "@zerostory/schema";
import { type ImpactDiagnostic, compileActiveWorld } from "./active-world-compiler.ts";
import {
  type CheckpointSnapshot,
  computeStage1EffectiveHash,
  computeStage2EffectiveHash,
  computeStage3EffectiveHash,
  computeStage5KeyHash,
} from "./checkpoint-store.ts";

export interface Stage1Plan {
  action: "skip" | "sync_metadata" | "expand_phases" | "generate_full";
  addedPhases: number[];
  estimatedLlmCalls: number;
}

export interface Stage2Plan {
  toGenerate: string[];
  toRegenerate: string[];
  preserved: string[];
  archived: string[];
  estimatedLlmCalls: number;
}

export interface Stage3Plan {
  toGenerate: string[];
  toRegenerate: string[];
  preserved: string[];
  estimatedLlmCalls: number;
}

export interface Stage5LocalePlan {
  keysToTranslate: string[];
  preservedCount: number;
}

export interface ImpactPlan {
  hardErrors: ImpactDiagnostic[];
  softWarnings: ImpactDiagnostic[];
  stages: {
    stage1: Stage1Plan;
    stage2: Stage2Plan;
    stage3: Stage3Plan;
    stage4: { willRun: boolean };
    stage5: {
      perLocale: Record<string, Stage5LocalePlan>;
      estimatedLlmCalls: number;
    };
    stage6: { willExport: boolean };
  };
  totalEstimatedLlmCalls: number;
}

function defaultPhaseLabelForStrategy(strategy: WorldRecipe["chunkStrategy"]): string {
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

function needsDeterministicMetadataSync(
  recipe: WorldRecipe,
  snapshot: CheckpointSnapshot,
): boolean {
  const s1 = snapshot.stage1;
  if (!s1) return false;
  const { bible, globalEn } = s1;

  if (globalEn["ui.world_title"] !== recipe.title) return true;
  if (globalEn["ui.phase_label"] !== defaultPhaseLabelForStrategy(recipe.chunkStrategy)) {
    return true;
  }

  const bibleStats = new Set(bible.stats);
  for (const stat of recipe.stats) {
    if (!bibleStats.has(stat.id)) return true;
    if (globalEn[`stat.${stat.id}`] !== stat.labelEn) return true;
  }

  const bibleAxes = new Set(bible.axes);
  for (const axis of recipe.axes) {
    if (!bibleAxes.has(axis.id)) return true;
    if (globalEn[`axis.${axis.id}`] !== axis.labelEn) return true;
  }

  return false;
}

export function planImpact(recipe: WorldRecipe, snapshot: CheckpointSnapshot): ImpactPlan {
  const hardErrors: ImpactDiagnostic[] = [];
  const softWarnings: ImpactDiagnostic[] = [];

  const stage1Hash = computeStage1EffectiveHash(recipe);
  const s1 = snapshot.stage1;
  const s1Index = snapshot.index.stage1;

  // Stage 1 classification
  let stage1Plan: Stage1Plan;
  if (!s1 || !s1Index || s1Index.hash !== stage1Hash) {
    stage1Plan = {
      action: "generate_full",
      addedPhases: Array.from({ length: recipe.maxPhase }, (_, i) => i + 1),
      estimatedLlmCalls: 1,
    };
  } else {
    const existingMaxPhase = s1.bible.phases.length > 0 ? Math.max(...s1.bible.phases) : 0;
    if (recipe.maxPhase < existingMaxPhase) {
      hardErrors.push({
        code: "MAX_PHASE_DECREMENT_NOT_ALLOWED",
        severity: "error",
        stage: "stage1",
        message: `recipe.maxPhase (${recipe.maxPhase}) is lower than existing WorldBible max phase (${existingMaxPhase}). Use archivedPhases instead of decrementing maxPhase.`,
      });
      stage1Plan = { action: "skip", addedPhases: [], estimatedLlmCalls: 0 };
    } else if (recipe.maxPhase > existingMaxPhase) {
      const addedPhases = Array.from(
        { length: recipe.maxPhase - existingMaxPhase },
        (_, i) => existingMaxPhase + i + 1,
      );
      stage1Plan = {
        action: "expand_phases",
        addedPhases,
        estimatedLlmCalls: 1,
      };
    } else if (needsDeterministicMetadataSync(recipe, snapshot)) {
      stage1Plan = { action: "sync_metadata", addedPhases: [], estimatedLlmCalls: 0 };
    } else {
      stage1Plan = { action: "skip", addedPhases: [], estimatedLlmCalls: 0 };
    }

    // Check for deleted stats/axes (present in bible, removed from recipe without archiving)
    const recipeStatIds = new Set(recipe.stats.map((s) => s.id));
    const recipeAxisIds = new Set(recipe.axes.map((a) => a.id));
    for (const statId of s1.bible.stats) {
      if (!recipeStatIds.has(statId)) {
        hardErrors.push({
          code: "STAT_DELETED_FROM_RECIPE",
          severity: "error",
          stage: "stage1",
          itemId: statId,
          message: `Stat "${statId}" was deleted from recipe.json instead of setting archived: true.`,
        });
      }
    }
    for (const axisId of s1.bible.axes) {
      if (!recipeAxisIds.has(axisId)) {
        hardErrors.push({
          code: "AXIS_DELETED_FROM_RECIPE",
          severity: "error",
          stage: "stage1",
          itemId: axisId,
          message: `Axis "${axisId}" was deleted from recipe.json instead of setting archived: true.`,
        });
      }
    }
  }

  // Stage 2 classification
  const stage2Plan: Stage2Plan = {
    toGenerate: [],
    toRegenerate: [],
    preserved: [],
    archived: [],
    estimatedLlmCalls: 0,
  };

  const archivedPhases = new Set(recipe.archivedPhases ?? []);

  if (s1) {
    for (const item of s1.bible.outline) {
      if (archivedPhases.has(item.phase)) {
        stage2Plan.archived.push(item.id);
        continue;
      }
      const expectedHash = computeStage2EffectiveHash(item);
      const rec = snapshot.index.stage2?.[item.id];
      const existing = snapshot.stage2[item.id];

      if (!rec || !existing) {
        stage2Plan.toGenerate.push(item.id);
      } else if (rec.isOverride) {
        stage2Plan.preserved.push(item.id);
        if (rec.hash !== expectedHash) {
          softWarnings.push({
            code: "OVERRIDE_STALE",
            severity: "warning",
            stage: "stage2",
            itemId: item.id,
            message: `Stage 2 override "${item.id}" has an upstream outline change; preserved because isOverride is true.`,
          });
        }
      } else if (rec.hash !== expectedHash) {
        stage2Plan.toRegenerate.push(item.id);
      } else {
        stage2Plan.preserved.push(item.id);
      }
    }

    // Check if any active stat/axis has 0 storylet effects across preserved active storylets
    const activeNonArchivedStats = recipe.stats.filter((s) => !s.archived);
    const activeNonArchivedAxes = recipe.axes.filter((a) => !a.archived);
    const usedStats = new Set<string>();
    const usedAxes = new Set<string>();
    for (const id of stage2Plan.preserved) {
      const artifact = snapshot.stage2[id];
      if (!artifact) continue;
      for (const action of artifact.storylet.actions) {
        const refs = collectEffectRefs(action.effects);
        for (const stat of refs.stats) usedStats.add(stat);
        for (const axis of refs.axes) usedAxes.add(axis);
      }
    }
    if (stage2Plan.preserved.length > 0) {
      for (const stat of activeNonArchivedStats) {
        if (!usedStats.has(stat.id)) {
          softWarnings.push({
            code: "NEW_STAT_NO_EFFECTS",
            severity: "warning",
            stage: "stage2",
            itemId: stat.id,
            message: `Active stat "${stat.id}" has 0 storylet effects in cached Stage 2 storylets.`,
          });
        }
      }
      for (const axis of activeNonArchivedAxes) {
        if (!usedAxes.has(axis.id)) {
          softWarnings.push({
            code: "NEW_AXIS_NO_EFFECTS",
            severity: "warning",
            stage: "stage2",
            itemId: axis.id,
            message: `Active axis "${axis.id}" has 0 storylet effects in cached Stage 2 storylets.`,
          });
        }
      }
    }

    // Soft warning if chunkStrategy changed since Stage 1 globalEn was written
    if (
      s1.globalEn["ui.phase_label"] &&
      s1.globalEn["ui.phase_label"] !== defaultPhaseLabelForStrategy(recipe.chunkStrategy) &&
      stage2Plan.preserved.length > 0
    ) {
      softWarnings.push({
        code: "CHUNK_STRATEGY_CHANGED",
        severity: "warning",
        stage: "stage2",
        message: `chunkStrategy changed to "${recipe.chunkStrategy}"; existing Stage 2 storylets are preserved without regeneration.`,
      });
    }
  }
  stage2Plan.estimatedLlmCalls = stage2Plan.toGenerate.length + stage2Plan.toRegenerate.length;

  // Stage 3 classification
  const stage3Plan: Stage3Plan = {
    toGenerate: [],
    toRegenerate: [],
    preserved: [],
    estimatedLlmCalls: 0,
  };

  const usesLocalScenePack = Boolean(recipe.sceneArt?.packPath);
  if (s1 && !usesLocalScenePack) {
    for (const brief of s1.bible.bgTags) {
      const expectedHash = computeStage3EffectiveHash(brief);
      const rec = snapshot.index.stage3?.[brief.id];
      const existing = snapshot.stage3[brief.id];

      if (!rec || !existing) {
        stage3Plan.toGenerate.push(brief.id);
      } else if (rec.isOverride) {
        stage3Plan.preserved.push(brief.id);
        if (rec.hash !== expectedHash) {
          softWarnings.push({
            code: "OVERRIDE_STALE",
            severity: "warning",
            stage: "stage3",
            itemId: brief.id,
            message: `Stage 3 override "${brief.id}" has an upstream bgTag brief change; preserved because isOverride is true.`,
          });
        }
      } else if (rec.hash !== expectedHash) {
        stage3Plan.toRegenerate.push(brief.id);
      } else {
        stage3Plan.preserved.push(brief.id);
      }
    }
  } else if (s1 && usesLocalScenePack) {
    for (const brief of s1.bible.bgTags) {
      stage3Plan.preserved.push(brief.id);
    }
  }
  stage3Plan.estimatedLlmCalls = stage3Plan.toGenerate.length + stage3Plan.toRegenerate.length;

  // Compile active world to collect compiler/harness diagnostics and active English keys
  const compiled = compileActiveWorld(recipe, snapshot);
  hardErrors.push(...compiled.hardErrors);
  softWarnings.push(...compiled.softWarnings);

  // Include deterministic metadata sync preview keys so Stage 5 reflects pending label/title edits
  const activeEnKeys: Record<string, string> = { ...compiled.activeEnKeys };
  if (s1) {
    activeEnKeys["ui.world_title"] = recipe.title;
    activeEnKeys["ui.phase_label"] = defaultPhaseLabelForStrategy(recipe.chunkStrategy);
    for (const stat of recipe.stats) {
      if (!stat.archived) activeEnKeys[`stat.${stat.id}`] = stat.labelEn;
    }
    for (const axis of recipe.axes) {
      if (!axis.archived) activeEnKeys[`axis.${axis.id}`] = axis.labelEn;
    }
  }

  // Stage 5 per-locale per-key classification
  const perLocale: Record<string, Stage5LocalePlan> = {};
  let stage5EstimatedCalls = 0;

  for (const locale of recipe.locales) {
    if (locale === "en") continue;
    const dict = snapshot.stage5[locale] ?? {};
    const keysToTranslate: string[] = [];
    let preservedCount = 0;

    for (const [key, enText] of Object.entries(activeEnKeys)) {
      const expectedHash = computeStage5KeyHash(enText);
      const entry = dict[key];
      if (!entry) {
        keysToTranslate.push(key);
      } else if (entry.isOverride) {
        preservedCount++;
        if (entry.enHash !== expectedHash) {
          softWarnings.push({
            code: "OVERRIDE_STALE",
            severity: "warning",
            stage: "stage5",
            itemId: `${locale}:${key}`,
            message: `Stage 5 override "${locale}:${key}" has a modified English source string; preserved because isOverride is true.`,
          });
        }
      } else if (entry.enHash !== expectedHash) {
        keysToTranslate.push(key);
      } else {
        preservedCount++;
      }
    }

    perLocale[locale] = { keysToTranslate, preservedCount };
    if (keysToTranslate.length > 0) {
      // Translator batches up to ~40 keys per LLM call
      stage5EstimatedCalls += Math.ceil(keysToTranslate.length / 40);
    }
  }

  const totalEstimatedLlmCalls =
    stage1Plan.estimatedLlmCalls +
    stage2Plan.estimatedLlmCalls +
    stage3Plan.estimatedLlmCalls +
    stage5EstimatedCalls;

  return {
    hardErrors,
    softWarnings,
    stages: {
      stage1: stage1Plan,
      stage2: stage2Plan,
      stage3: stage3Plan,
      stage4: { willRun: true },
      stage5: {
        perLocale,
        estimatedLlmCalls: stage5EstimatedCalls,
      },
      stage6: { willExport: hardErrors.length === 0 },
    },
    totalEstimatedLlmCalls,
  };
}
