import {
  type WorldBundleData,
  collectEffectRefs,
  collectPredicateRefs,
  validateStoryletAgainstBible,
  validateWorldStatic,
} from "@zerostory/harness";
import {
  type ChunkManifestEntry,
  type GlobalAvatarConfig,
  type GlobalChunk,
  type LocaleChunk,
  type Predicate,
  SCHEMA_VERSION,
  type Storylet,
  type StoryletChunk,
  type WorldBible,
  type WorldManifest,
  type WorldRecipe,
} from "@zerostory/schema";
import type { BridgeArtifact, CheckpointSnapshot, Stage2Artifact } from "./checkpoint-store.ts";
import { backfillGlobalUiKeys } from "./stage-artifacts.ts";

export interface ImpactDiagnostic {
  code: string;
  severity: "error" | "warning";
  stage: string;
  itemId?: string;
  message: string;
}

export interface ActiveWorldCompileOptions {
  runStaticValidation?: boolean;
  worldHash?: string;
}

export interface ActiveWorldCompileResult {
  bundle: WorldBundleData | null;
  activePhases: number[];
  phaseMap: Record<number, number>;
  activeStorylets: Storylet[];
  activeEnByChunk: Record<string, LocaleChunk>;
  activeEnKeys: Record<string, string>;
  chunkEntries: ChunkManifestEntry[];
  hardErrors: ImpactDiagnostic[];
  softWarnings: ImpactDiagnostic[];
}

const ALWAYS_FALSE_PREDICATE: Predicate = { op: "cmp_phase", cmp: "lt", value: 1 };

function resolveActivePhases(
  recipe: WorldRecipe,
  hardErrors: ImpactDiagnostic[],
  softWarnings: ImpactDiagnostic[],
): { activePhases: number[]; phaseMap: Record<number, number>; hasPhaseRemap: boolean } {
  const archivedSet = new Set(recipe.archivedPhases ?? []);
  const canonicalAll = Array.from({ length: recipe.maxPhase }, (_, i) => i + 1);
  const nonArchived = canonicalAll.filter((p) => !archivedSet.has(p));

  let activePhases: number[];
  if (recipe.phaseOrder && recipe.phaseOrder.length > 0) {
    const seen = new Set<number>();
    const ordered: number[] = [];
    for (const p of recipe.phaseOrder) {
      if (p < 1 || p > recipe.maxPhase) {
        hardErrors.push({
          code: "INVALID_PHASE_ORDER",
          severity: "error",
          stage: "stage4",
          message: `phaseOrder contains out-of-range phase ${p} (maxPhase is ${recipe.maxPhase}).`,
        });
        continue;
      }
      if (seen.has(p)) {
        hardErrors.push({
          code: "INVALID_PHASE_ORDER",
          severity: "error",
          stage: "stage4",
          message: `phaseOrder contains duplicate phase ${p}.`,
        });
        continue;
      }
      seen.add(p);
      if (archivedSet.has(p)) {
        hardErrors.push({
          code: "INVALID_PHASE_ORDER",
          severity: "error",
          stage: "stage4",
          message: `phaseOrder contains archived phase ${p}. Remove it from phaseOrder or archivedPhases.`,
        });
        continue;
      }
      ordered.push(p);
    }
    const omitted = nonArchived.filter((p) => !seen.has(p));
    if (omitted.length > 0) {
      softWarnings.push({
        code: "PHASE_ORDER_OMITTED_PHASES",
        severity: "warning",
        stage: "stage4",
        message: `Non-archived phase(s) [${omitted.join(", ")}] omitted from phaseOrder; appended at the end.`,
      });
    }
    activePhases = [...ordered, ...omitted];
  } else {
    activePhases = nonArchived;
  }

  if (activePhases.length === 0) {
    hardErrors.push({
      code: "NO_ACTIVE_PHASES",
      severity: "error",
      stage: "stage4",
      message: "All phases are archived. At least one active phase is required.",
    });
  }

  const phaseMap: Record<number, number> = {};
  for (let i = 0; i < activePhases.length; i++) {
    const canonical = activePhases[i];
    if (canonical !== undefined) {
      phaseMap[canonical] = i + 1;
    }
  }

  const hasPhaseRemap = activePhases.some((p, i) => p !== i + 1);
  return { activePhases, phaseMap, hasPhaseRemap };
}

function remapMinPhase(
  canonicalPhase: number,
  activePhases: readonly number[],
  phaseMap: Record<number, number>,
): number {
  const exact = phaseMap[canonicalPhase];
  if (exact !== undefined) return exact;
  for (let i = 0; i < activePhases.length; i++) {
    const p = activePhases[i];
    if (p !== undefined && p >= canonicalPhase) {
      return i + 1;
    }
  }
  return Math.max(1, activePhases.length);
}

function minRequiredFlagOrItemCount(predicate: Predicate): Set<string> {
  switch (predicate.op) {
    case "has_flag":
      return new Set([`flag:${predicate.flag}`]);
    case "has_item":
      return new Set([`item:${predicate.item}`]);
    case "and": {
      const combined = new Set<string>();
      for (const child of predicate.predicates) {
        for (const req of minRequiredFlagOrItemCount(child)) {
          combined.add(req);
        }
      }
      return combined;
    }
    case "or": {
      let best: Set<string> | null = null;
      for (const child of predicate.predicates) {
        const reqs = minRequiredFlagOrItemCount(child);
        if (best === null || reqs.size < best.size) {
          best = reqs;
        }
      }
      return best ?? new Set();
    }
    default:
      return new Set();
  }
}

function isBridgeResolvedByActiveStorylets(
  bridge: BridgeArtifact,
  producedFlags: ReadonlySet<string>,
  producedItems: ReadonlySet<string>,
): boolean {
  if (bridge.gapKey.startsWith("bridge:flag:")) {
    const flagId = bridge.gapKey.slice("bridge:flag:".length);
    return producedFlags.has(flagId);
  }
  if (bridge.gapKey.startsWith("bridge:item:")) {
    const itemId = bridge.gapKey.slice("bridge:item:".length);
    return producedItems.has(itemId);
  }
  return false;
}

export function compileActiveWorld(
  recipe: WorldRecipe,
  snapshot: CheckpointSnapshot,
  options?: ActiveWorldCompileOptions,
): ActiveWorldCompileResult {
  const hardErrors: ImpactDiagnostic[] = [];
  const softWarnings: ImpactDiagnostic[] = [];
  const archivePolicy = recipe.archivePolicy ?? "suspend_branch";

  const { activePhases, phaseMap, hasPhaseRemap } = resolveActivePhases(
    recipe,
    hardErrors,
    softWarnings,
  );
  const activePhaseSet = new Set(activePhases);

  const archivedStatIds = new Set(recipe.stats.filter((s) => s.archived).map((s) => s.id));
  const archivedAxisIds = new Set(recipe.axes.filter((a) => a.archived).map((a) => a.id));
  const activeStats = recipe.stats.filter((s) => !s.archived);
  const activeAxes = recipe.axes.filter((a) => !a.archived);

  if (activeStats.length === 0) {
    hardErrors.push({
      code: "NO_ACTIVE_STATS",
      severity: "error",
      stage: "stage4",
      message: "All stats are archived. At least one active stat is required.",
    });
  }

  const stage1 = snapshot.stage1;
  if (!stage1) {
    return {
      bundle: null,
      activePhases,
      phaseMap,
      activeStorylets: [],
      activeEnByChunk: {},
      activeEnKeys: {},
      chunkEntries: [],
      hardErrors,
      softWarnings,
    };
  }

  const rewritePredicate = (
    predicate: Predicate,
    ownerId: string,
    ownerStage: string,
  ): Predicate => {
    const refs = collectPredicateRefs(predicate);
    const archivedRefs = [
      ...refs.stats.filter((id) => archivedStatIds.has(id)).map((id) => `stat:${id}`),
      ...refs.axes.filter((id) => archivedAxisIds.has(id)).map((id) => `axis:${id}`),
    ];
    if (archivedRefs.length > 0) {
      if (archivePolicy === "block") {
        hardErrors.push({
          code: "ARCHIVED_STAT_IN_PREDICATE",
          severity: "error",
          stage: ownerStage,
          itemId: ownerId,
          message: `Predicate in ${ownerId} references archived ${archivedRefs.join(", ")} (archivePolicy="block").`,
        });
        return predicate;
      }
      softWarnings.push({
        code: "ARCHIVED_STAT_BRANCH_SUSPENDED",
        severity: "warning",
        stage: ownerStage,
        itemId: ownerId,
        message: `Branch ${ownerId} suspended at compile time because its predicate references archived ${archivedRefs.join(", ")}.`,
      });
      return ALWAYS_FALSE_PREDICATE;
    }

    const visit = (p: Predicate): Predicate => {
      switch (p.op) {
        case "and":
        case "or":
          return { op: p.op, predicates: p.predicates.map(visit) };
        case "not":
          return { op: "not", predicate: visit(p.predicate) };
        case "cmp_phase": {
          const exact = phaseMap[p.value];
          if (exact !== undefined) {
            return { op: "cmp_phase", cmp: p.cmp, value: exact };
          }
          // Predicate targets an archived canonical phase
          if (p.cmp === "eq") {
            if (archivePolicy === "block") {
              hardErrors.push({
                code: "ARCHIVED_PHASE_IN_PREDICATE",
                severity: "error",
                stage: ownerStage,
                itemId: ownerId,
                message: `Predicate in ${ownerId} checks cmp_phase == ${p.value}, which is archived.`,
              });
              return p;
            }
            softWarnings.push({
              code: "ARCHIVED_PHASE_BRANCH_SUSPENDED",
              severity: "warning",
              stage: ownerStage,
              itemId: ownerId,
              message: `Branch ${ownerId} suspended because cmp_phase == ${p.value} targets an archived phase.`,
            });
            return ALWAYS_FALSE_PREDICATE;
          }
          if (p.cmp === "gte" || p.cmp === "gt") {
            const idx = activePhases.findIndex((canonical) =>
              p.cmp === "gt" ? canonical > p.value : canonical >= p.value,
            );
            if (idx === -1) return ALWAYS_FALSE_PREDICATE;
            return { op: "cmp_phase", cmp: "gte", value: idx + 1 };
          }
          if (p.cmp === "lte" || p.cmp === "lt") {
            let lastIdx = -1;
            for (let i = 0; i < activePhases.length; i++) {
              const canonical = activePhases[i];
              if (
                canonical !== undefined &&
                (p.cmp === "lt" ? canonical < p.value : canonical <= p.value)
              ) {
                lastIdx = i;
              }
            }
            if (lastIdx === -1) return ALWAYS_FALSE_PREDICATE;
            return { op: "cmp_phase", cmp: "lte", value: lastIdx + 1 };
          }
          return p;
        }
        default:
          return p;
      }
    };

    return visit(predicate);
  };

  // Collect active non-bridge Stage 2 artifacts
  const outlinePhaseById = new Map(stage1.bible.outline.map((item) => [item.id, item.phase]));
  const activeStage2Artifacts: Stage2Artifact[] = [];
  for (const [id, artifact] of Object.entries(snapshot.stage2)) {
    const phase = artifact.phase ?? outlinePhaseById.get(id) ?? 1;
    if (!activePhaseSet.has(phase)) continue;
    activeStage2Artifacts.push({ ...artifact, phase });
  }

  // Compute flags/items produced by active non-bridge storylets for bridge auto-inactivation
  const producedFlags = new Set<string>();
  const producedItems = new Set<string>();
  for (const artifact of activeStage2Artifacts) {
    for (const action of artifact.storylet.actions) {
      const refs = collectEffectRefs(action.effects);
      for (const f of refs.setFlags) producedFlags.add(f);
      for (const item of refs.addItems) producedItems.add(item);
    }
  }

  // Collect active Stage 4 bridges
  const activeBridgeArtifacts: BridgeArtifact[] = [];
  for (const bridge of Object.values(snapshot.bridges)) {
    if (!bridge.active) continue;
    if (!activePhaseSet.has(bridge.phase)) continue;
    if (isBridgeResolvedByActiveStorylets(bridge, producedFlags, producedItems)) continue;
    activeBridgeArtifacts.push(bridge);
  }

  const allActiveArtifacts: Array<{ storylet: Storylet; enStrings: LocaleChunk; phase: number }> = [
    ...activeStage2Artifacts,
    ...activeBridgeArtifacts,
  ];

  // Rewrite storylets (mask archived stat/axis effects, rewrite predicates)
  const compiledStorylets: Array<{ storylet: Storylet; enStrings: LocaleChunk; phase: number }> =
    [];
  for (const entry of allActiveArtifacts) {
    const s = entry.storylet;
    const rewrittenCondition = s.condition
      ? rewritePredicate(s.condition, s.id, "stage2")
      : undefined;
    const rewrittenActions = s.actions.map((action) => {
      const actionCondition = action.condition
        ? rewritePredicate(action.condition, `${s.id}.${action.id}`, "stage2")
        : undefined;
      if (hasPhaseRemap && action.effects.some((e) => e.op === "advance_phase")) {
        softWarnings.push({
          code: "ADVANCE_PHASE_WITH_REMAP",
          severity: "warning",
          stage: "stage2",
          itemId: `${s.id}.${action.id}`,
          message: `Action ${s.id}.${action.id} uses advance_phase while phases are archived or reordered.`,
        });
      }
      const maskedEffects = action.effects.filter((e) => {
        if (e.op === "stat_delta" && archivedStatIds.has(e.stat)) return false;
        if (e.op === "axis_delta" && archivedAxisIds.has(e.axis)) return false;
        return true;
      });
      if (action.effects.length > 0 && maskedEffects.length === 0) {
        softWarnings.push({
          code: "ARCHIVED_STAT_NOOP_ACTION",
          severity: "warning",
          stage: "stage2",
          itemId: `${s.id}.${action.id}`,
          message: `Action ${s.id}.${action.id} has no remaining effects after masking archived stats/axes.`,
        });
      }
      return {
        ...action,
        ...(actionCondition ? { condition: actionCondition } : {}),
        effects: maskedEffects,
      };
    });

    compiledStorylets.push({
      phase: entry.phase,
      enStrings: entry.enStrings,
      storylet: {
        ...s,
        ...(rewrittenCondition ? { condition: rewrittenCondition } : {}),
        actions: rewrittenActions,
      },
    });
  }

  // Rewrite endings and archetypes
  const compiledEndings = stage1.bible.endings.map((ending) => ({
    ...ending,
    trigger: rewritePredicate(ending.trigger, `ending:${ending.id}`, "stage1"),
  }));

  const totalTicks = Math.max(1, activePhases.length) * recipe.ticksPerPhase;
  const maxEndingTriggerFlags =
    recipe.maxEndingTriggerFlags ?? Math.max(2, Math.floor(totalTicks / 4));
  for (const ending of compiledEndings) {
    if (ending.secret) continue;
    const minReqs = minRequiredFlagOrItemCount(ending.trigger);
    if (minReqs.size > maxEndingTriggerFlags) {
      softWarnings.push({
        code: "OVERCONSTRAINED_ENDING_TRIGGER",
        severity: "warning",
        stage: "stage1",
        itemId: ending.id,
        message: `Non-secret ending "${ending.id}" requires ${minReqs.size} distinct flags/items (${Array.from(minReqs).join(", ")}), exceeding maxEndingTriggerFlags (${maxEndingTriggerFlags}) for this ${totalTicks}-tick world.`,
      });
    }
  }

  const compiledArchetypes = stage1.bible.archetypes.map((arch) => ({
    ...arch,
    condition: rewritePredicate(arch.condition, `archetype:${arch.id}`, "stage1"),
  }));

  // Rewrite avatar moodRules and ageStages if present
  let compiledAvatar: GlobalAvatarConfig | undefined;
  if (recipe.avatar) {
    compiledAvatar = {
      ...recipe.avatar,
      moodRules: recipe.avatar.moodRules.map((rule) => ({
        ...rule,
        condition: rewritePredicate(rule.condition, `avatar.mood:${rule.mood}`, "stage4"),
      })),
      ...(recipe.avatar.ageStages
        ? {
            ageStages: recipe.avatar.ageStages.map((age) => ({
              ...age,
              minPhase: remapMinPhase(age.minPhase, activePhases, phaseMap),
            })),
          }
        : {}),
    };
  }

  // Group compiled storylets into chunks, ordered by earliest runtime phase
  const chunkBuckets = new Map<
    string,
    { minRuntimePhase: number; storylets: Storylet[]; enStrings: LocaleChunk }
  >();
  for (const item of compiledStorylets) {
    const runtimePhase = phaseMap[item.phase] ?? 1;
    const bucket = chunkBuckets.get(item.storylet.chunkId) ?? {
      minRuntimePhase: runtimePhase,
      storylets: [],
      enStrings: {},
    };
    bucket.minRuntimePhase = Math.min(bucket.minRuntimePhase, runtimePhase);
    bucket.storylets.push(item.storylet);
    Object.assign(bucket.enStrings, item.enStrings);
    chunkBuckets.set(item.storylet.chunkId, bucket);
  }

  const orderedChunkIds = [...chunkBuckets.keys()].sort((a, b) => {
    const ba = chunkBuckets.get(a);
    const bb = chunkBuckets.get(b);
    const phaseDiff = (ba?.minRuntimePhase ?? 1) - (bb?.minRuntimePhase ?? 1);
    return phaseDiff !== 0 ? phaseDiff : a.localeCompare(b);
  });

  const chunks: Record<string, StoryletChunk> = {};
  const chunkEntries: ChunkManifestEntry[] = [];
  const activeEnByChunk: Record<string, LocaleChunk> = {};

  // Build active globalEn (backfill deterministic recipe UI keys and exclude archived stat/axis labels)
  const syncedGlobalEn = backfillGlobalUiKeys(stage1.globalEn, recipe);
  const hasGlobalKey = (key: string): boolean => {
    const val = syncedGlobalEn[key];
    return typeof val === "string" && val.trim().length > 0;
  };
  for (const ending of compiledEndings) {
    if (!hasGlobalKey(ending.titleKey)) {
      hardErrors.push({
        code: "MISSING_LOCALE_KEY",
        severity: "error",
        stage: "stage1",
        itemId: ending.id,
        message: `Missing globalEn key "${ending.titleKey}" for ending "${ending.id}" title.`,
      });
    }
    if (!hasGlobalKey(ending.epilogueKey)) {
      hardErrors.push({
        code: "MISSING_LOCALE_KEY",
        severity: "error",
        stage: "stage1",
        itemId: ending.id,
        message: `Missing globalEn key "${ending.epilogueKey}" for ending "${ending.id}" epilogue.`,
      });
    }
  }
  for (const arch of compiledArchetypes) {
    if (!hasGlobalKey(arch.titleKey)) {
      hardErrors.push({
        code: "MISSING_LOCALE_KEY",
        severity: "error",
        stage: "stage1",
        itemId: arch.id,
        message: `Missing globalEn key "${arch.titleKey}" for archetype "${arch.id}" title.`,
      });
    }
  }
  const activeGlobalEn: LocaleChunk = {};
  for (const [key, value] of Object.entries(syncedGlobalEn)) {
    if (key.startsWith("stat.") && archivedStatIds.has(key.slice("stat.".length))) continue;
    if (key.startsWith("axis.") && archivedAxisIds.has(key.slice("axis.".length))) continue;
    activeGlobalEn[key] = value;
  }
  activeEnByChunk.global = activeGlobalEn;

  for (let i = 0; i < orderedChunkIds.length; i++) {
    const chunkId = orderedChunkIds[i];
    if (!chunkId) continue;
    const bucket = chunkBuckets.get(chunkId);
    if (!bucket) continue;
    chunks[chunkId] = { chunkId, storylets: bucket.storylets };
    activeEnByChunk[chunkId] = bucket.enStrings;

    const loadTrigger: Predicate =
      recipe.chunkStrategy === "by_day" || recipe.chunkStrategy === "by_phase"
        ? { op: "cmp_phase", cmp: "gte", value: Math.max(1, bucket.minRuntimePhase) }
        : i === 0
          ? { op: "cmp_phase", cmp: "gte", value: 1 }
          : { op: "has_flag", flag: `entered_${chunkId}` };

    const nextChunkId = orderedChunkIds[i + 1];
    chunkEntries.push({
      chunkId,
      loadTrigger,
      prefetchNext: nextChunkId ? [nextChunkId] : [],
    });
  }

  // Flatten active English keys
  const activeEnKeys: Record<string, string> = { ...activeGlobalEn };
  for (const chunkId of orderedChunkIds) {
    Object.assign(activeEnKeys, activeEnByChunk[chunkId]);
  }

  // Project per-locale Stage 5 dictionaries into chunk-partitioned locales[lang][chunkId]
  const locales: Record<string, Record<string, LocaleChunk>> = {
    en: activeEnByChunk,
  };
  for (const locale of recipe.locales) {
    if (locale === "en") continue;
    const dict = snapshot.stage5[locale];
    if (!dict || Object.keys(dict).length === 0) continue;
    const projected: Record<string, LocaleChunk> = {};
    for (const [chunkId, enChunk] of Object.entries(activeEnByChunk)) {
      const targetChunk: LocaleChunk = {};
      for (const key of Object.keys(enChunk)) {
        const entry = dict[key];
        if (entry && typeof entry.text === "string") {
          targetChunk[key] = entry.text;
        }
      }
      projected[chunkId] = targetChunk;
    }
    locales[locale] = projected;
  }

  const worldHash = options?.worldHash ?? "compiled-active";
  const fallbackEnding = compiledEndings.find((e) => e.category === "death") ?? compiledEndings[0];

  const globalChunk: GlobalChunk = {
    schemaVersion: SCHEMA_VERSION,
    worldHash,
    ticksPerPhase: recipe.ticksPerPhase,
    maxPhase: Math.max(1, activePhases.length),
    stats: activeStats.map((s) => ({
      id: s.id,
      labelKey: `stat.${s.id}`,
      initial: s.initial,
      min: s.min,
      max: s.max,
    })),
    axes: activeAxes.map((a) => ({
      id: a.id,
      labelKey: `axis.${a.id}`,
      initial: a.initial,
      min: a.min,
      max: a.max,
    })),
    endings: compiledEndings,
    fallbackEndingId: fallbackEnding?.id ?? "fallback",
    archetypes: compiledArchetypes,
    globalStorylets: [],
    palette: recipe.svgPalette,
    ...(compiledAvatar ? { avatar: compiledAvatar } : {}),
  };

  const manifest: WorldManifest = {
    schemaVersion: SCHEMA_VERSION,
    worldHash,
    defaultLocale: recipe.locales[0] ?? "en",
    locales: recipe.locales,
    chunkStrategy: recipe.chunkStrategy,
    initialChunkId: orderedChunkIds[0] ?? "chunk_1",
    allowFreeText: false,
    chunks: Object.fromEntries(chunkEntries.map((c) => [c.chunkId, c])),
    assets: Object.fromEntries(
      stage1.bible.bgTags.map((b) => [
        b.id,
        { path: `assets/${b.id}.svg`, width: 1280, height: 640, format: "svg" as const },
      ]),
    ),
  };

  const bundle: WorldBundleData = {
    manifest,
    globalChunk,
    chunks,
    locales,
  };

  const activeStorylets = compiledStorylets.map((c) => c.storylet);

  // Reuse @zerostory/harness static validators on the compiled active world
  if (options?.runStaticValidation !== false && activeStorylets.length > 0) {
    const activeBible: WorldBible = {
      ...stage1.bible,
      stats: activeStats.map((s) => s.id),
      axes: activeAxes.map((a) => a.id),
      phases: activePhases.map((_, idx) => idx + 1),
      endings: compiledEndings,
      archetypes: compiledArchetypes,
    };

    for (const storylet of activeStorylets) {
      const storyletDiags = validateStoryletAgainstBible(storylet, activeBible);
      for (const d of storyletDiags) {
        const mapped: ImpactDiagnostic = {
          code: d.code,
          severity: d.severity,
          stage: "stage2",
          itemId: storylet.id,
          message: d.message,
        };
        if (d.severity === "error") hardErrors.push(mapped);
        else softWarnings.push(mapped);
      }
    }

    const staticResult = validateWorldStatic(bundle);
    for (const d of staticResult.diagnostics) {
      // Ignore missing translation key errors during planning if Stage 5 has not run yet
      if (d.code === "MISSING_LOCALE_KEY" || d.code === "LOCALE_KEY_MISSING") continue;
      const mapped: ImpactDiagnostic = {
        code: d.code,
        severity: d.severity,
        stage: "stage4",
        itemId: d.storyletId ?? d.chunkId,
        message: d.message,
      };
      if (d.severity === "error") hardErrors.push(mapped);
      else softWarnings.push(mapped);
    }
  }

  return {
    bundle,
    activePhases,
    phaseMap,
    activeStorylets,
    activeEnByChunk,
    activeEnKeys,
    chunkEntries,
    hardErrors,
    softWarnings,
  };
}
