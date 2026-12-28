import { resolveThemeTokens, validateThemeContrast } from "@zerostory/engine";
import {
  type AnyCharacterAssetManifest,
  type CoherenceRule,
  type Effect,
  type Ending,
  type GlobalChunk,
  GlobalChunkSchema,
  type HarnessDiagnostic,
  type IdentityPool,
  type LocaleChunk,
  LocaleChunkSchema,
  type Predicate,
  type Storylet,
  type StoryletChunk,
  StoryletChunkSchema,
  type WorldManifest,
  WorldManifestSchema,
} from "@zerostory/schema";

export type SourceProvenanceMap = Map<string, { file: string; pointer?: string }>;

export interface ProducerConsumerEntry {
  producers: string[];
  consumers: string[];
}

export interface ProducerConsumerMap {
  flags: Record<string, ProducerConsumerEntry>;
  items: Record<string, ProducerConsumerEntry>;
}

export interface WorldBundleData {
  manifest: WorldManifest;
  globalChunk: GlobalChunk;
  chunks: Record<string, StoryletChunk>;
  locales: Record<string, Record<string, LocaleChunk>>;
  identityPool?: IdentityPool;
  characterPack?: AnyCharacterAssetManifest;
  characterPacks?: Record<string, AnyCharacterAssetManifest>;
}

export interface StaticValidationResult {
  valid: boolean;
  diagnostics: HarnessDiagnostic[];
  producerConsumerMap: ProducerConsumerMap;
  thinChunks: string[];
  unreachableSecretEndingIds: string[];
}

export type InspectEntityKind =
  | "storylet"
  | "ending"
  | "flag"
  | "item"
  | "bgTag"
  | "audioTag"
  | "stat"
  | "axis"
  | "archetype"
  | "milestone";

export interface InspectEntityResult {
  ok: boolean;
  id: string;
  kind?: InspectEntityKind;
  candidates?: InspectEntityKind[];
  producers: string[];
  consumers: string[];
  file?: string;
  pointer?: string;
  message?: string;
}

export function collectPredicateRefs(predicate: Predicate): {
  stats: string[];
  axes: string[];
  flags: string[];
  items: string[];
  npcTemplates: string[];
  npcTargets: string[];
  statComparisons: Array<{ target: "stat" | "axis"; id: string; value: number }>;
} {
  const stats: string[] = [];
  const axes: string[] = [];
  const flags: string[] = [];
  const items: string[] = [];
  const npcTemplates: string[] = [];
  const npcTargets: string[] = [];
  const statComparisons: Array<{ target: "stat" | "axis"; id: string; value: number }> = [];

  const visit = (p: Predicate): void => {
    switch (p.op) {
      case "cmp":
        if (p.target === "stat") stats.push(p.id);
        else axes.push(p.id);
        statComparisons.push({ target: p.target, id: p.id, value: p.value });
        break;
      case "has_flag":
        flags.push(p.flag);
        break;
      case "has_item":
        items.push(p.item);
        break;
      case "npc_exists":
        if (p.templateId) npcTemplates.push(p.templateId);
        break;
      case "npc_affinity":
      case "npc_status":
        npcTargets.push(p.target);
        break;
      case "and":
      case "or":
        for (const child of p.predicates) visit(child);
        break;
      case "not":
        visit(p.predicate);
        break;
      case "cmp_phase":
      case "cmp_age":
      case "tick_between":
        break;
    }
  };
  visit(predicate);
  return { stats, axes, flags, items, npcTemplates, npcTargets, statComparisons };
}

export function collectEffectRefs(effects: ReadonlyArray<Effect>): {
  stats: string[];
  statSets: Array<{ stat: string; value: number }>;
  axes: string[];
  setFlags: string[];
  clearFlags: string[];
  addItems: string[];
  removeItems: string[];
  milestones: string[];
  npcTemplates: string[];
  npcTargets: string[];
} {
  const stats: string[] = [];
  const statSets: Array<{ stat: string; value: number }> = [];
  const axes: string[] = [];
  const setFlags: string[] = [];
  const clearFlags: string[] = [];
  const addItems: string[] = [];
  const removeItems: string[] = [];
  const milestones: string[] = [];
  const npcTemplates: string[] = [];
  const npcTargets: string[] = [];

  for (const e of effects) {
    switch (e.op) {
      case "stat_delta":
      case "stat_delta_random":
        stats.push(e.stat);
        break;
      case "stat_set":
        stats.push(e.stat);
        statSets.push({ stat: e.stat, value: e.value });
        break;
      case "axis_delta":
        axes.push(e.axis);
        break;
      case "set_flag":
        setFlags.push(e.flag);
        break;
      case "clear_flag":
        clearFlags.push(e.flag);
        break;
      case "add_item":
        addItems.push(e.item);
        break;
      case "remove_item":
        removeItems.push(e.item);
        break;
      case "add_milestone":
        milestones.push(e.milestoneId);
        break;
      case "npc_spawn":
        npcTemplates.push(e.templateId);
        break;
      case "npc_delta":
      case "npc_status":
        npcTargets.push(e.target);
        break;
      case "advance_phase":
      case "age_delta":
        break;
    }
  }
  return {
    stats,
    statSets,
    axes,
    setFlags,
    clearFlags,
    addItems,
    removeItems,
    milestones,
    npcTemplates,
    npcTargets,
  };
}

export function validateEndingBounds(
  endings: ReadonlyArray<Ending>,
  statDefs: ReadonlyArray<{ id: string; min: number; max?: number }>,
  axisDefs: ReadonlyArray<{ id: string; min: number; max: number }>,
  provenance?: SourceProvenanceMap,
): HarnessDiagnostic[] {
  const diagnostics: HarnessDiagnostic[] = [];
  const statMap = new Map(statDefs.map((s) => [s.id, s]));
  const axisMap = new Map(axisDefs.map((a) => [a.id, a]));
  const seenTriggers = new Map<string, string>();

  for (const ending of endings) {
    const prov = provenance?.get(`ending:${ending.id}`);
    const triggerKey = JSON.stringify(ending.trigger);
    const prev = seenTriggers.get(triggerKey);
    if (prev !== undefined) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "DUPLICATE_ENDING_TRIGGER",
        entityId: ending.id,
        file: prov?.file,
        pointer: prov?.pointer,
        message: `Ending "${ending.id}" has an identical trigger to "${prev}".`,
        hint: `Differentiate ending condition for "${ending.id}".`,
      });
    } else {
      seenTriggers.set(triggerKey, ending.id);
    }

    const refs = collectPredicateRefs(ending.trigger);
    for (const cmp of refs.statComparisons) {
      const def = cmp.target === "stat" ? statMap.get(cmp.id) : axisMap.get(cmp.id);
      if (!def) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_ENDING_REF",
          entityId: ending.id,
          file: prov?.file,
          pointer: prov?.pointer,
          message: `Ending "${ending.id}" references unknown ${cmp.target} "${cmp.id}".`,
        });
      } else if (cmp.value < def.min || (def.max !== undefined && cmp.value > def.max)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "ENDING_THRESHOLD_OUT_OF_BOUNDS",
          entityId: ending.id,
          file: prov?.file,
          pointer: prov?.pointer,
          message:
            def.max !== undefined
              ? `Ending "${ending.id}" compares ${cmp.target} "${cmp.id}" to ${cmp.value}, outside [${def.min}, ${def.max}].`
              : `Ending "${ending.id}" compares ${cmp.target} "${cmp.id}" to ${cmp.value}, below min ${def.min}.`,
        });
      }
    }
  }

  return diagnostics;
}

export function predicateRequiresItem(predicate: Predicate | undefined, item: string): boolean {
  if (!predicate) return false;
  switch (predicate.op) {
    case "has_item":
      return predicate.item === item;
    case "and":
      return predicate.predicates.some((p) => predicateRequiresItem(p, item));
    case "or":
      return (
        predicate.predicates.length > 0 &&
        predicate.predicates.every((p) => predicateRequiresItem(p, item))
      );
    case "not":
    case "cmp":
    case "has_flag":
    case "cmp_phase":
    case "cmp_age":
    case "tick_between":
    case "npc_exists":
    case "npc_affinity":
    case "npc_status":
      return false;
  }
}

function addEntry(
  record: Record<string, ProducerConsumerEntry>,
  key: string,
  kind: "producers" | "consumers",
  id: string,
): void {
  let entry = record[key];
  if (!entry) {
    entry = { producers: [], consumers: [] };
    record[key] = entry;
  }
  if (!entry[kind].includes(id)) {
    entry[kind].push(id);
  }
}

function attachProv(
  diag: HarnessDiagnostic,
  key: string,
  provenance?: SourceProvenanceMap,
): HarnessDiagnostic {
  const prov = provenance?.get(key);
  if (!prov) return diag;
  return {
    ...diag,
    ...(prov.file ? { file: prov.file } : {}),
    ...(prov.pointer ? { pointer: prov.pointer } : {}),
  };
}

export function predicateRequiresStatEquals(
  predicate: Predicate | undefined,
  stat: string,
  value: number,
): boolean {
  if (!predicate) return false;
  if (
    predicate.op === "cmp" &&
    predicate.target === "stat" &&
    predicate.id === stat &&
    predicate.cmp === "eq" &&
    predicate.value === value
  ) {
    return true;
  }
  if (predicate.op === "and") {
    return predicate.predicates.some((child) => predicateRequiresStatEquals(child, stat, value));
  }
  return false;
}

export function predicateRequiresFlag(predicate: Predicate | undefined, flag: string): boolean {
  if (!predicate) return false;
  if (predicate.op === "has_flag" && predicate.flag === flag) return true;
  if (predicate.op === "and") {
    return predicate.predicates.some((child) => predicateRequiresFlag(child, flag));
  }
  return false;
}

export function validateWorldStatic(
  bundle: WorldBundleData,
  options?: {
    minStoryletsPerChunk?: number;
    provenance?: SourceProvenanceMap;
    coherenceRules?: ReadonlyArray<CoherenceRule>;
  },
): StaticValidationResult {
  const minStoryletsPerChunk = options?.minStoryletsPerChunk ?? 5;
  const provenance = options?.provenance;
  const diagnostics: HarnessDiagnostic[] = [];
  const producerConsumerMap: ProducerConsumerMap = { flags: {}, items: {} };
  const thinChunks: string[] = [];

  if (bundle.identityPool?.jobProfiles) {
    for (const profile of bundle.identityPool.jobProfiles) {
      if (profile.initialFlags) {
        for (const f of profile.initialFlags) {
          addEntry(producerConsumerMap.flags, f, "producers", `identityPool:${profile.id}`);
        }
      }
    }
  }

  const manifestRes = WorldManifestSchema.safeParse(bundle.manifest);
  if (!manifestRes.success) {
    diagnostics.push({
      severity: "error",
      tier: 1,
      code: "INVALID_MANIFEST_SCHEMA",
      message: manifestRes.error.message,
    });
  }
  const globalRes = GlobalChunkSchema.safeParse(bundle.globalChunk);
  if (!globalRes.success) {
    diagnostics.push({
      severity: "error",
      tier: 1,
      code: "INVALID_GLOBAL_SCHEMA",
      message: globalRes.error.message,
    });
  }

  for (const [chunkId, chunk] of Object.entries(bundle.chunks)) {
    const res = StoryletChunkSchema.safeParse(chunk);
    if (!res.success) {
      diagnostics.push({
        severity: "error",
        tier: 1,
        code: "INVALID_CHUNK_SCHEMA",
        chunkId,
        message: res.error.message,
      });
    }
    if (chunk.storylets.length < minStoryletsPerChunk) {
      thinChunks.push(chunkId);
      diagnostics.push({
        severity: "warning",
        tier: 2,
        code: "THIN_CHUNK",
        chunkId,
        message: `Chunk "${chunkId}" has only ${chunk.storylets.length} storylets (minimum ${minStoryletsPerChunk}).`,
      });
    }
  }

  for (const [locale, chunks] of Object.entries(bundle.locales)) {
    for (const [chunkKey, locChunk] of Object.entries(chunks)) {
      const res = LocaleChunkSchema.safeParse(locChunk);
      if (!res.success) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "INVALID_LOCALE_SCHEMA",
          locale,
          chunkId: chunkKey,
          message: res.error.message,
        });
      }
    }
  }

  const statIds = new Set(bundle.globalChunk.stats.map((s) => s.id));
  const statMap = new Map(bundle.globalChunk.stats.map((s) => [s.id, s]));
  const axisIds = new Set(bundle.globalChunk.axes.map((a) => a.id));
  const milestoneIds = new Set(bundle.globalChunk.milestones.map((m) => m.id));
  const imageTags = new Set(
    Object.entries(bundle.manifest.assets)
      .filter(([, a]) => a.kind === "image")
      .map(([tag]) => tag),
  );
  const audioTags = new Set(
    Object.entries(bundle.manifest.assets)
      .filter(([, a]) => a.kind === "audio")
      .map(([tag]) => tag),
  );

  const defaultLocMap = bundle.locales[bundle.manifest.defaultLocale] ?? {};
  const defaultKeys = new Set<string>();
  const defaultStrings = new Map<string, string>();
  for (const locChunk of Object.values(defaultLocMap)) {
    for (const [key, value] of Object.entries(locChunk)) {
      defaultKeys.add(key);
      defaultStrings.set(key, value);
    }
  }

  const castConfig = bundle.globalChunk.cast;
  const npcTemplateIds = new Set(castConfig?.templates.map((t) => t.id) ?? []);
  const namePoolIds = new Set(Object.keys(castConfig?.namePoolSizes ?? {}));

  const validateOffStoryletPredicate = (
    predicate: Predicate,
    consumerId: string,
    entityId: string,
    provKey?: string,
  ): void => {
    const refs = collectPredicateRefs(predicate);
    if (refs.npcTargets.includes("$active")) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 1,
            code: "OFF_STORYLET_ACTIVE_NPC_FORBIDDEN",
            entityId,
            message: `${consumerId} condition must not target "$active" NPC.`,
          },
          provKey ?? entityId,
          provenance,
        ),
      );
    }
    for (const s of refs.stats) {
      if (!statIds.has(s)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "UNKNOWN_STAT",
              entityId,
              message: `${consumerId} condition references unknown stat "${s}".`,
            },
            provKey ?? entityId,
            provenance,
          ),
        );
      }
    }
    for (const a of refs.axes) {
      if (!axisIds.has(a)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "UNKNOWN_AXIS",
              entityId,
              message: `${consumerId} condition references unknown axis "${a}".`,
            },
            provKey ?? entityId,
            provenance,
          ),
        );
      }
    }
    for (const tplId of refs.npcTemplates) {
      if (!npcTemplateIds.has(tplId)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "UNKNOWN_NPC_TEMPLATE",
              entityId,
              message: `${consumerId} condition references unknown NPC template "${tplId}".`,
            },
            provKey ?? entityId,
            provenance,
          ),
        );
      }
    }
    for (const f of refs.flags) addEntry(producerConsumerMap.flags, f, "consumers", consumerId);
    for (const it of refs.items) addEntry(producerConsumerMap.items, it, "consumers", consumerId);
  };

  const validateMilestoneRefs = (
    milestones: ReadonlyArray<string>,
    contextLabel: string,
    provKey: string,
    storyletMeta?: { storyletId: string; chunkId: string },
  ): void => {
    for (const mId of milestones) {
      if (!milestoneIds.has(mId)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "UNKNOWN_MILESTONE_ID",
              ...(storyletMeta ? storyletMeta : { entityId: mId }),
              message: `${contextLabel} references undeclared milestoneId "${mId}".`,
              hint: `Declare "${mId}" in world.json milestones[].`,
            },
            provKey,
            provenance,
          ),
        );
      } else if (!defaultKeys.has(`m.${mId}`)) {
        diagnostics.push(
          attachProv(
            {
              severity: "warning",
              tier: 2,
              code: "MISSING_LOCALE_KEY",
              ...(storyletMeta ? storyletMeta : { entityId: mId }),
              locale: bundle.manifest.defaultLocale,
              message: `Missing locale key "m.${mId}" for milestone "${mId}".`,
            },
            provKey,
            provenance,
          ),
        );
      }
    }
  };

  // Theme WCAG AA contrast validation
  if (bundle.globalChunk.theme) {
    const resolved = resolveThemeTokens(bundle.globalChunk.theme);
    for (const v of validateThemeContrast(resolved)) {
      diagnostics.push({
        severity: "error",
        tier: 1,
        code: "THEME_CONTRAST_LOW",
        file: "world.json",
        pointer: "/theme",
        message: `World theme contrast failed for ${v.pair} (${v.foreground} on ${v.background}): ${v.ratio.toFixed(2)}:1 < ${v.required}:1.`,
      });
    }
  }
  bundle.globalChunk.themeRules?.forEach((rule, idx) => {
    validateOffStoryletPredicate(rule.condition, `themeRule:${rule.id}`, rule.id);
    const resolved = resolveThemeTokens(rule.theme);
    for (const v of validateThemeContrast(resolved)) {
      diagnostics.push({
        severity: "error",
        tier: 1,
        code: "THEME_CONTRAST_LOW",
        entityId: rule.id,
        file: "world.json",
        pointer: `/themeRules/${idx}/theme`,
        message: `Theme rule "${rule.id}" contrast failed for ${v.pair} (${v.foreground} on ${v.background}): ${v.ratio.toFixed(2)}:1 < ${v.required}:1.`,
      });
    }
  });

  // Stat labelRules[] and partitionByStat validation
  for (const statDef of bundle.globalChunk.stats) {
    if (statDef.partitionByStat !== undefined && !statIds.has(statDef.partitionByStat)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "UNKNOWN_STAT",
            entityId: statDef.id,
            message: `Stat "${statDef.id}" partitionByStat references unknown stat "${statDef.partitionByStat}".`,
          },
          `stat:${statDef.id}`,
          provenance,
        ),
      );
    }
    for (const rule of statDef.labelRules ?? []) {
      validateOffStoryletPredicate(
        rule.condition,
        `stat:${statDef.id}.labelRule:${rule.id}`,
        statDef.id,
        `stat:${statDef.id}`,
      );
      if (!defaultKeys.has(rule.labelKey)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "MISSING_LOCALE_KEY",
              entityId: statDef.id,
              locale: bundle.manifest.defaultLocale,
              message: `Missing locale key "${rule.labelKey}" for stat "${statDef.id}" labelRule "${rule.id}".`,
            },
            `stat:${statDef.id}`,
            provenance,
          ),
        );
      }
    }
  }

  // ResultCard stampRules[] validation
  for (const stamp of bundle.globalChunk.resultCard?.stampRules ?? []) {
    validateOffStoryletPredicate(stamp.condition, `resultCard.stamp:${stamp.id}`, stamp.id);
    if (!defaultKeys.has(stamp.labelKey)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_LOCALE_KEY",
        entityId: stamp.id,
        locale: bundle.manifest.defaultLocale,
        message: `Missing locale key "${stamp.labelKey}" for resultCard stampRule "${stamp.id}".`,
      });
    }
  }

  // FocusLoop validation
  const focusLoop = bundle.globalChunk.focusLoop;
  if (focusLoop) {
    const defaultMode = focusLoop.modes.find((m) => m.id === focusLoop.defaultFocusId);
    if (!defaultMode || defaultMode.condition !== undefined) {
      diagnostics.push({
        severity: "error",
        tier: 1,
        code: "NO_UNCONDITIONAL_FOCUS_MODE",
        file: "world.json",
        pointer: "/focusLoop/defaultFocusId",
        entityId: focusLoop.defaultFocusId,
        message: `focusLoop.defaultFocusId "${focusLoop.defaultFocusId}" must reference an unconditional focus mode (condition omitted).`,
      });
    }
    if (focusLoop.bgTag && !imageTags.has(focusLoop.bgTag)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "UNKNOWN_BG_TAG",
        file: "world.json",
        pointer: "/focusLoop/bgTag",
        message: `focusLoop references unknown image bgTag "${focusLoop.bgTag}".`,
      });
    }
    if (focusLoop.audioTag && !audioTags.has(focusLoop.audioTag)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "UNKNOWN_AUDIO_TAG",
        file: "world.json",
        pointer: "/focusLoop/audioTag",
        message: `focusLoop references unknown audioTag "${focusLoop.audioTag}".`,
      });
    }
    for (const mode of focusLoop.modes) {
      const pKey = `focus:${mode.id}`;
      if (mode.condition) {
        validateOffStoryletPredicate(mode.condition, `focus:${mode.id}`, mode.id, pKey);
      }
      if (mode.bgTag && !imageTags.has(mode.bgTag)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "UNKNOWN_BG_TAG",
              entityId: mode.id,
              message: `Focus mode "${mode.id}" references unknown image bgTag "${mode.bgTag}".`,
            },
            pKey,
            provenance,
          ),
        );
      }
      if (mode.audioTag && !audioTags.has(mode.audioTag)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "UNKNOWN_AUDIO_TAG",
              entityId: mode.id,
              message: `Focus mode "${mode.id}" references unknown audioTag "${mode.audioTag}".`,
            },
            pKey,
            provenance,
          ),
        );
      }
      if (mode.sfxTag && !audioTags.has(mode.sfxTag)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "UNKNOWN_AUDIO_TAG",
              entityId: mode.id,
              message: `Focus mode "${mode.id}" references unknown sfxTag "${mode.sfxTag}".`,
            },
            pKey,
            provenance,
          ),
        );
      }
      if (!defaultKeys.has(mode.labelKey)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "MISSING_LOCALE_KEY",
              entityId: mode.id,
              locale: bundle.manifest.defaultLocale,
              message: `Missing locale key "${mode.labelKey}" for focus mode "${mode.id}".`,
            },
            pKey,
            provenance,
          ),
        );
      }
      for (const logKey of mode.logTextKeys) {
        if (!defaultKeys.has(logKey)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "MISSING_LOCALE_KEY",
                entityId: mode.id,
                locale: bundle.manifest.defaultLocale,
                message: `Missing locale key "${logKey}" for focus mode "${mode.id}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      const eRefs = collectEffectRefs(mode.effects);
      if (eRefs.npcTargets.includes("$active")) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "OFF_STORYLET_ACTIVE_NPC_FORBIDDEN",
              entityId: mode.id,
              message: `Focus mode "${mode.id}" effects must not target "$active" NPC.`,
            },
            pKey,
            provenance,
          ),
        );
      }
      for (const s of eRefs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_STAT",
                entityId: mode.id,
                message: `Focus mode "${mode.id}" references unknown stat "${s}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const a of eRefs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_AXIS",
                entityId: mode.id,
                message: `Focus mode "${mode.id}" references unknown axis "${a}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const f of eRefs.setFlags) {
        addEntry(producerConsumerMap.flags, f, "producers", `focus:${mode.id}`);
      }
      validateMilestoneRefs(eRefs.milestones, `Focus mode "${mode.id}"`, pKey);
    }
  }

  if (castConfig) {
    for (const tpl of castConfig.templates) {
      if (tpl.availableCondition) {
        validateOffStoryletPredicate(
          tpl.availableCondition,
          `cast_template:${tpl.id}`,
          tpl.id,
          `cast_template:${tpl.id}`,
        );
      }
      if (tpl.namePoolId === "$identity") {
        if (!bundle.identityPool && !bundle.manifest.identityPool) {
          diagnostics.push(
            attachProv(
              {
                severity: "warning",
                tier: 1,
                code: "MISSING_IDENTITY_POOL",
                entityId: tpl.id,
                message: `NPC template "${tpl.id}" uses "$identity" name pool, but identity-pool.json is not present.`,
                hint: 'Enable world.identity and run "zerostory generate identity".',
              },
              `cast_template:${tpl.id}`,
              provenance,
            ),
          );
        }
      } else if (!namePoolIds.has(tpl.namePoolId)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "UNKNOWN_NAME_POOL",
              entityId: tpl.id,
              message: `NPC template "${tpl.id}" references unknown namePoolId "${tpl.namePoolId}".`,
            },
            `cast_template:${tpl.id}`,
            provenance,
          ),
        );
      }
      if (tpl.characterProfileId) {
        const isMc = tpl.characterProfileId === "mc";
        const profileCfg = isMc
          ? bundle.globalChunk.character
          : bundle.globalChunk.characterProfiles?.[tpl.characterProfileId];
        if (!profileCfg) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 1,
                code: "UNKNOWN_CHARACTER_PROFILE",
                entityId: tpl.id,
                message: isMc
                  ? `NPC template "${tpl.id}" references characterProfileId "mc", but world.character is not enabled.`
                  : `NPC template "${tpl.id}" references unknown characterProfileId "${tpl.characterProfileId}".`,
              },
              `cast_template:${tpl.id}`,
              provenance,
            ),
          );
        } else if (tpl.slotOverrides) {
          const pack = isMc
            ? bundle.characterPack
            : bundle.characterPacks?.[tpl.characterProfileId];
          if (pack?.schemaVersion === 2) {
            const slotIds = new Set(pack.slots.map((s) => s.id));
            for (const [slotId, partId] of Object.entries(tpl.slotOverrides)) {
              if (!slotIds.has(slotId)) {
                diagnostics.push(
                  attachProv(
                    {
                      severity: "error",
                      tier: 1,
                      code: "UNKNOWN_RIG_SLOT",
                      entityId: tpl.id,
                      message: `NPC template "${tpl.id}" slotOverrides references unknown slot "${slotId}" in profile "${tpl.characterProfileId}".`,
                    },
                    `cast_template:${tpl.id}`,
                    provenance,
                  ),
                );
              } else {
                const parts = pack.parts[slotId] ?? [];
                if (!parts.some((p) => p.id === partId)) {
                  diagnostics.push(
                    attachProv(
                      {
                        severity: "error",
                        tier: 1,
                        code: "UNKNOWN_RIG_PART",
                        entityId: tpl.id,
                        message: `NPC template "${tpl.id}" slotOverrides references unknown part "${partId}" in slot "${slotId}" of profile "${tpl.characterProfileId}".`,
                      },
                      `cast_template:${tpl.id}`,
                      provenance,
                    ),
                  );
                }
              }
            }
          }
        }
      }
    }
    for (const castAction of castConfig.actions) {
      if (castAction.condition) {
        const refs = collectPredicateRefs(castAction.condition);
        for (const s of refs.stats) {
          if (!statIds.has(s)) {
            diagnostics.push({
              severity: "error",
              tier: 2,
              code: "UNKNOWN_STAT",
              entityId: castAction.id,
              message: `Cast action "${castAction.id}" condition references unknown stat "${s}".`,
            });
          }
        }
        for (const a of refs.axes) {
          if (!axisIds.has(a)) {
            diagnostics.push({
              severity: "error",
              tier: 2,
              code: "UNKNOWN_AXIS",
              entityId: castAction.id,
              message: `Cast action "${castAction.id}" condition references unknown axis "${a}".`,
            });
          }
        }
        for (const f of refs.flags)
          addEntry(producerConsumerMap.flags, f, "consumers", `cast_action:${castAction.id}`);
        for (const it of refs.items)
          addEntry(producerConsumerMap.items, it, "consumers", `cast_action:${castAction.id}`);
      }
      const eRefs = collectEffectRefs(castAction.effects);
      for (const s of eRefs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_STAT",
            entityId: castAction.id,
            message: `Cast action "${castAction.id}" references unknown stat "${s}".`,
          });
        }
      }
      for (const a of eRefs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AXIS",
            entityId: castAction.id,
            message: `Cast action "${castAction.id}" references unknown axis "${a}".`,
          });
        }
      }
      for (const f of eRefs.setFlags)
        addEntry(producerConsumerMap.flags, f, "producers", `cast_action:${castAction.id}`);
      validateMilestoneRefs(
        eRefs.milestones,
        `Cast action "${castAction.id}"`,
        `cast_action:${castAction.id}`,
      );
    }
  }

  const sumStatDelta = (effects: ReadonlyArray<Effect> | undefined, statId: string): number => {
    let total = 0;
    for (const e of effects ?? []) {
      if (e.op === "stat_delta" && e.stat === statId) total += e.delta;
    }
    return total;
  };

  for (const item of bundle.globalChunk.items ?? []) {
    if (item.price) {
      addEntry(producerConsumerMap.items, item.id, "producers", `shop:${item.id}`);
      if (!statIds.has(item.price.stat)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "UNKNOWN_STAT",
              entityId: item.id,
              message: `Shop item "${item.id}" price references unknown stat "${item.price.stat}".`,
            },
            `item:${item.id}`,
            provenance,
          ),
        );
      }
      if (item.shopLimitPerRun !== 1) {
        const onAcquireGain = sumStatDelta(item.onAcquire, item.price.stat);
        const useGain =
          item.kind === "consumable" ? sumStatDelta(item.useEffects, item.price.stat) : 0;
        const giftGain = item.kind === "gift" ? sumStatDelta(item.giftEffects, item.price.stat) : 0;
        if (
          onAcquireGain + useGain >= item.price.amount ||
          onAcquireGain + giftGain >= item.price.amount
        ) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 1,
                code: "SHOP_NET_POSITIVE_LOOP",
                entityId: item.id,
                message: `Shop item "${item.id}" (price ${item.price.amount} ${item.price.stat}) can net-increase "${item.price.stat}" without shopLimitPerRun: 1.`,
              },
              `item:${item.id}`,
              provenance,
            ),
          );
        }
      }
    }
    if (item.kind === "consumable" || item.kind === "gift") {
      addEntry(producerConsumerMap.items, item.id, "consumers", `item:${item.id}`);
    }
    if (item.shopCondition) {
      validateOffStoryletPredicate(
        item.shopCondition,
        `shop:${item.id}`,
        item.id,
        `item:${item.id}`,
      );
    }
    if (item.useCondition) {
      validateOffStoryletPredicate(
        item.useCondition,
        `item.use:${item.id}`,
        item.id,
        `item:${item.id}`,
      );
    }
    if (item.passiveCondition) {
      validateOffStoryletPredicate(
        item.passiveCondition,
        `item.passive:${item.id}`,
        item.id,
        `item:${item.id}`,
      );
    }
    for (const [slotName, effects] of [
      ["useEffects", item.useEffects],
      ["onAcquire", item.onAcquire],
      ["passiveEffects", item.passiveEffects],
    ] as const) {
      if (!effects) continue;
      const eRefs = collectEffectRefs(effects);
      if (eRefs.npcTargets.includes("$active")) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "OFF_STORYLET_ACTIVE_NPC_FORBIDDEN",
              entityId: item.id,
              message: `Item "${item.id}" ${slotName} must not target "$active" NPC.`,
            },
            `item:${item.id}`,
            provenance,
          ),
        );
      }
      for (const f of eRefs.setFlags)
        addEntry(producerConsumerMap.flags, f, "producers", `item:${item.id}`);
      validateMilestoneRefs(eRefs.milestones, `Item "${item.id}" ${slotName}`, `item:${item.id}`);
    }
    if (item.giftEffects) {
      const eRefs = collectEffectRefs(item.giftEffects);
      for (const f of eRefs.setFlags)
        addEntry(producerConsumerMap.flags, f, "producers", `item:${item.id}`);
      validateMilestoneRefs(eRefs.milestones, `Item "${item.id}" giftEffects`, `item:${item.id}`);
    }
  }

  diagnostics.push(
    ...validateEndingBounds(
      bundle.globalChunk.endings,
      bundle.globalChunk.stats,
      bundle.globalChunk.axes,
      provenance,
    ),
  );

  for (const ending of bundle.globalChunk.endings) {
    if (!imageTags.has(ending.bgTag)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "UNKNOWN_BG_TAG",
            entityId: ending.id,
            message: `Ending "${ending.id}" references unknown image bgTag "${ending.bgTag}".`,
            hint: `Add assets/scenes/${ending.bgTag}.{svg,webp,png,jpeg} or update bgTag.`,
          },
          `ending:${ending.id}`,
          provenance,
        ),
      );
    }
    if (ending.audioTag && !audioTags.has(ending.audioTag)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AUDIO_TAG",
            entityId: ending.id,
            message: `Ending "${ending.id}" references unknown audioTag "${ending.audioTag}".`,
            hint: `Add assets/audio/${ending.audioTag}.{mp3,ogg,wav} or remove audioTag.`,
          },
          `ending:${ending.id}`,
          provenance,
        ),
      );
    }
    if (ending.sfxTag && !audioTags.has(ending.sfxTag)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AUDIO_TAG",
            entityId: ending.id,
            message: `Ending "${ending.id}" references unknown sfxTag "${ending.sfxTag}".`,
            hint: `Add assets/audio/${ending.sfxTag}.{mp3,ogg,wav} or remove sfxTag.`,
          },
          `ending:${ending.id}`,
          provenance,
        ),
      );
    }
    if (!defaultKeys.has(ending.titleKey)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "MISSING_LOCALE_KEY",
            entityId: ending.id,
            locale: bundle.manifest.defaultLocale,
            message: `Missing locale key "${ending.titleKey}" for ending "${ending.id}".`,
          },
          `ending:${ending.id}`,
          provenance,
        ),
      );
    }
    if (!defaultKeys.has(ending.epilogueKey)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "MISSING_LOCALE_KEY",
            entityId: ending.id,
            locale: bundle.manifest.defaultLocale,
            message: `Missing locale key "${ending.epilogueKey}" for ending "${ending.id}".`,
          },
          `ending:${ending.id}`,
          provenance,
        ),
      );
    }
    const refs = collectPredicateRefs(ending.trigger);
    for (const flag of refs.flags) {
      addEntry(producerConsumerMap.flags, flag, "consumers", `ending:${ending.id}`);
    }
    for (const item of refs.items) {
      addEntry(producerConsumerMap.items, item, "consumers", `ending:${ending.id}`);
    }
    for (const tplId of refs.npcTemplates) {
      if (!npcTemplateIds.has(tplId)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "UNKNOWN_NPC_TEMPLATE",
              entityId: ending.id,
              message: `Ending "${ending.id}" references unknown NPC template "${tplId}".`,
            },
            `ending:${ending.id}`,
            provenance,
          ),
        );
      }
    }
  }

  const allStorylets: Storylet[] = [
    ...bundle.globalChunk.globalStorylets,
    ...Object.values(bundle.chunks).flatMap((c) => c.storylets),
  ];

  for (const storylet of allStorylets) {
    const pKey = `storylet:${storylet.id}`;
    if (!imageTags.has(storylet.bgTag)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "UNKNOWN_BG_TAG",
            storyletId: storylet.id,
            entityId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" references unknown image bgTag "${storylet.bgTag}".`,
            hint: `Add assets/scenes/${storylet.bgTag}.{svg,webp,png,jpeg} or update bgTag.`,
          },
          pKey,
          provenance,
        ),
      );
    }
    if (storylet.audioTag && !audioTags.has(storylet.audioTag)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AUDIO_TAG",
            storyletId: storylet.id,
            entityId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" references unknown audioTag "${storylet.audioTag}".`,
            hint: `Add assets/audio/${storylet.audioTag}.{mp3,ogg,wav} or remove audioTag.`,
          },
          pKey,
          provenance,
        ),
      );
    }
    if (storylet.sfxTag && !audioTags.has(storylet.sfxTag)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AUDIO_TAG",
            storyletId: storylet.id,
            entityId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" references unknown sfxTag "${storylet.sfxTag}".`,
            hint: `Add assets/audio/${storylet.sfxTag}.{mp3,ogg,wav} or remove sfxTag.`,
          },
          pKey,
          provenance,
        ),
      );
    }

    if (!defaultKeys.has(storylet.titleKey)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "MISSING_LOCALE_KEY",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            locale: bundle.manifest.defaultLocale,
            message: `Missing locale key "${storylet.titleKey}".`,
          },
          pKey,
          provenance,
        ),
      );
    }
    if (!defaultKeys.has(storylet.bodyKey)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "MISSING_LOCALE_KEY",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            locale: bundle.manifest.defaultLocale,
            message: `Missing locale key "${storylet.bodyKey}".`,
          },
          pKey,
          provenance,
        ),
      );
    }

    if (!storylet.actions.some((a) => a.condition === undefined)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 2,
            code: "NO_UNCONDITIONAL_ACTION",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" has no unconditional action.`,
            hint: "Ensure at least one action omits condition.",
          },
          pKey,
          provenance,
        ),
      );
    }

    if (storylet.targetNpc?.templateId && !npcTemplateIds.has(storylet.targetNpc.templateId)) {
      diagnostics.push(
        attachProv(
          {
            severity: "error",
            tier: 1,
            code: "UNKNOWN_NPC_TEMPLATE",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" targetNpc references unknown NPC template "${storylet.targetNpc.templateId}".`,
          },
          pKey,
          provenance,
        ),
      );
    }

    if (!storylet.targetNpc) {
      const npcTokenRegex = /\{\{\s*npc\.[a-zA-Z0-9_.-]+\s*\}\}/;
      const keysToCheck = [
        storylet.titleKey,
        storylet.bodyKey,
        ...storylet.actions.flatMap((a) => [a.labelKey, a.outcomeTextKey]),
      ];
      const hasNpcToken = keysToCheck.some((k) => {
        const val = defaultStrings.get(k);
        return val !== undefined && npcTokenRegex.test(val);
      });
      if (hasNpcToken) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "NPC_TOKEN_WITHOUT_TARGET",
              storyletId: storylet.id,
              chunkId: storylet.chunkId,
              message: `Storylet "${storylet.id}" references {{npc.*}} tokens without declaring targetNpc.`,
            },
            pKey,
            provenance,
          ),
        );
      }
    }

    if (storylet.condition) {
      const refs = collectPredicateRefs(storylet.condition);
      if (refs.npcTargets.includes("$active")) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 1,
              code: "STORYLET_CONDITION_ACTIVE_NPC",
              storyletId: storylet.id,
              chunkId: storylet.chunkId,
              message: `Storylet "${storylet.id}" condition must not target "$active" NPC (use targetNpc filters instead).`,
            },
            pKey,
            provenance,
          ),
        );
      }
      for (const tplId of refs.npcTemplates) {
        if (!npcTemplateIds.has(tplId)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 1,
                code: "UNKNOWN_NPC_TEMPLATE",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Storylet "${storylet.id}" condition references unknown NPC template "${tplId}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const s of refs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_STAT",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Storylet "${storylet.id}" references unknown stat "${s}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const a of refs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_AXIS",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Storylet "${storylet.id}" references unknown axis "${a}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const f of refs.flags) addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
      for (const item of refs.items)
        addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
    }

    for (const mod of storylet.weightModifiers ?? []) {
      const refs = collectPredicateRefs(mod.condition);
      for (const tplId of refs.npcTemplates) {
        if (!npcTemplateIds.has(tplId)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 1,
                code: "UNKNOWN_NPC_TEMPLATE",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Storylet "${storylet.id}" weightModifier references unknown NPC template "${tplId}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const s of refs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_STAT",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Storylet "${storylet.id}" weightModifier references unknown stat "${s}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const a of refs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_AXIS",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Storylet "${storylet.id}" weightModifier references unknown axis "${a}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const f of refs.flags) addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
      for (const item of refs.items)
        addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
    }

    for (const action of storylet.actions) {
      if (!defaultKeys.has(action.labelKey)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "MISSING_LOCALE_KEY",
              storyletId: storylet.id,
              chunkId: storylet.chunkId,
              locale: bundle.manifest.defaultLocale,
              message: `Missing locale key "${action.labelKey}".`,
            },
            pKey,
            provenance,
          ),
        );
      }
      if (!defaultKeys.has(action.outcomeTextKey)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "MISSING_LOCALE_KEY",
              storyletId: storylet.id,
              chunkId: storylet.chunkId,
              locale: bundle.manifest.defaultLocale,
              message: `Missing locale key "${action.outcomeTextKey}".`,
            },
            pKey,
            provenance,
          ),
        );
      }
      if (action.sfxTag && !audioTags.has(action.sfxTag)) {
        diagnostics.push(
          attachProv(
            {
              severity: "error",
              tier: 2,
              code: "UNKNOWN_AUDIO_TAG",
              storyletId: storylet.id,
              entityId: action.id,
              chunkId: storylet.chunkId,
              message: `Action "${action.id}" in storylet "${storylet.id}" references unknown sfxTag "${action.sfxTag}".`,
              hint: `Add assets/audio/${action.sfxTag}.{mp3,ogg,wav} or remove sfxTag.`,
            },
            pKey,
            provenance,
          ),
        );
      }
      if (action.condition) {
        const refs = collectPredicateRefs(action.condition);
        for (const f of refs.flags)
          addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
        for (const item of refs.items)
          addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
      }
      const eRefs = collectEffectRefs(action.effects);
      for (const tplId of eRefs.npcTemplates) {
        if (!npcTemplateIds.has(tplId)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 1,
                code: "UNKNOWN_NPC_TEMPLATE",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Action "${action.id}" npc_spawn references unknown NPC template "${tplId}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const s of eRefs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_STAT",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Action "${action.id}" references unknown stat "${s}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const ss of eRefs.statSets) {
        const def = statMap.get(ss.stat);
        if (def && (ss.value < def.min || (def.max !== undefined && ss.value > def.max))) {
          diagnostics.push(
            attachProv(
              {
                severity: "warning",
                tier: 2,
                code: "STAT_SET_OUT_OF_BOUNDS",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                entityId: ss.stat,
                message:
                  def.max !== undefined
                    ? `Action "${action.id}" stat_set on "${ss.stat}" sets ${ss.value}, outside [${def.min}, ${def.max}].`
                    : `Action "${action.id}" stat_set on "${ss.stat}" sets ${ss.value}, below min ${def.min}.`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const a of eRefs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 2,
                code: "UNKNOWN_AXIS",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Action "${action.id}" references unknown axis "${a}".`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      for (const f of eRefs.setFlags)
        addEntry(producerConsumerMap.flags, f, "producers", storylet.id);
      for (const item of eRefs.addItems)
        addEntry(producerConsumerMap.items, item, "producers", storylet.id);
      for (const item of eRefs.removeItems) {
        if (
          !predicateRequiresItem(storylet.condition, item) &&
          !predicateRequiresItem(action.condition, item)
        ) {
          diagnostics.push(
            attachProv(
              {
                severity: "error",
                tier: 1,
                code: "REMOVE_ITEM_WITHOUT_OWNERSHIP",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                message: `Action "${action.id}" removes item "${item}" without a guaranteed has_item("${item}") prerequisite.`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
      validateMilestoneRefs(eRefs.milestones, `Action "${action.id}"`, pKey, {
        storyletId: storylet.id,
        chunkId: storylet.chunkId,
      });
    }

    if (options?.coherenceRules && options.coherenceRules.length > 0) {
      for (const rule of options.coherenceRules) {
        const bgMatch = rule.bgTagPrefixes?.some((prefix) => storylet.bgTag.startsWith(prefix));
        const audioMatch =
          storylet.audioTag !== undefined &&
          rule.audioTagPrefixes?.some((prefix) => storylet.audioTag?.startsWith(prefix));
        if (!bgMatch && !audioMatch) continue;

        const matchedAsset = bgMatch
          ? `bgTag "${storylet.bgTag}"`
          : `audioTag "${storylet.audioTag}"`;
        const isGlobal = storylet.chunkId === "global";

        if (!isGlobal && rule.allowedChunks && !rule.allowedChunks.includes(storylet.chunkId)) {
          diagnostics.push(
            attachProv(
              {
                severity: rule.severity ?? "error",
                tier: 2,
                code: "COHERENCE_ASSET_CHUNK_MISMATCH",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                entityId: rule.id,
                message: `Storylet "${storylet.id}" in chunk "${storylet.chunkId}" uses ${matchedAsset} (rule "${rule.id}"), which is only allowed in chunks: ${rule.allowedChunks.join(", ")}.`,
                hint: `Use an asset belonging to chunk "${storylet.chunkId}" or move the storylet to an allowed chunk.`,
              },
              pKey,
              provenance,
            ),
          );
        }

        if (
          isGlobal &&
          rule.requireStatEquals &&
          !predicateRequiresStatEquals(
            storylet.condition,
            rule.requireStatEquals.stat,
            rule.requireStatEquals.value,
          )
        ) {
          diagnostics.push(
            attachProv(
              {
                severity: rule.severity ?? "error",
                tier: 2,
                code: "COHERENCE_GLOBAL_ASSET_UNGUARDED",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                entityId: rule.id,
                message: `Global storylet "${storylet.id}" uses ${matchedAsset} (rule "${rule.id}") without enforcing stat "${rule.requireStatEquals.stat} == ${rule.requireStatEquals.value}" in its condition.`,
                hint: `Add { "op": "cmp", "target": "stat", "id": "${rule.requireStatEquals.stat}", "cmp": "eq", "value": ${rule.requireStatEquals.value} } to storylet.condition or switch to a neutral asset.`,
              },
              pKey,
              provenance,
            ),
          );
        }

        if (rule.requireFlag && !predicateRequiresFlag(storylet.condition, rule.requireFlag)) {
          diagnostics.push(
            attachProv(
              {
                severity: rule.severity ?? "error",
                tier: 2,
                code: "COHERENCE_FLAG_GUARD_MISSING",
                storyletId: storylet.id,
                chunkId: storylet.chunkId,
                entityId: rule.id,
                message: `Storylet "${storylet.id}" uses ${matchedAsset} (rule "${rule.id}") without enforcing flag "${rule.requireFlag}" in its condition.`,
                hint: `Add { "op": "has_flag", "flag": "${rule.requireFlag}" } to storylet.condition.`,
              },
              pKey,
              provenance,
            ),
          );
        }
      }
    }
  }

  const validateCharacterConfig = (
    label: string,
    charCfg: NonNullable<WorldBundleData["globalChunk"]["character"]>,
    charPack?: AnyCharacterAssetManifest,
  ): void => {
    for (let i = 0; i < charCfg.moodRules.length; i++) {
      const rule = charCfg.moodRules[i];
      if (!rule) continue;
      const refs = collectPredicateRefs(rule.condition);
      const consumerLabel = `${label}.moodRules[${i}]`;
      for (const s of refs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_STAT",
            message: `${label} mood rule #${i} ("${rule.mood}") references unknown stat "${s}".`,
          });
        }
      }
      for (const a of refs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AXIS",
            message: `${label} mood rule #${i} ("${rule.mood}") references unknown axis "${a}".`,
          });
        }
      }
      for (const f of refs.flags)
        addEntry(producerConsumerMap.flags, f, "consumers", consumerLabel);
      for (const item of refs.items)
        addEntry(producerConsumerMap.items, item, "consumers", consumerLabel);
    }

    const layerRules = charCfg.rules ?? [];
    const rigSlots =
      charPack?.schemaVersion === 2 ? new Map(charPack.slots.map((s) => [s.id, s])) : null;
    const rigParts = charPack?.schemaVersion === 2 ? charPack.parts : null;

    for (let i = 0; i < layerRules.length; i++) {
      const rule = layerRules[i];
      if (!rule) continue;
      const refs = collectPredicateRefs(rule.condition);
      const consumerLabel = `${label}.rules[${i}]`;
      for (const s of refs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_STAT",
            message: `${label} layer rule #${i} (slot "${rule.slot}") references unknown stat "${s}".`,
          });
        }
      }
      for (const a of refs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AXIS",
            message: `${label} layer rule #${i} (slot "${rule.slot}") references unknown axis "${a}".`,
          });
        }
      }
      for (const f of refs.flags)
        addEntry(producerConsumerMap.flags, f, "consumers", consumerLabel);
      for (const item of refs.items)
        addEntry(producerConsumerMap.items, item, "consumers", consumerLabel);

      if (rigSlots && rigParts) {
        if (!rigSlots.has(rule.slot)) {
          diagnostics.push({
            severity: "error",
            tier: 1,
            code: "UNKNOWN_RIG_SLOT",
            message: `${label} layer rule #${i} references unknown slot "${rule.slot}".`,
          });
        } else if (rule.part) {
          const partsForSlot = rigParts[rule.slot] ?? [];
          const matchedPart = partsForSlot.find((p) => p.id === rule.part);
          if (!matchedPart) {
            diagnostics.push({
              severity: "error",
              tier: 1,
              code: "UNKNOWN_RIG_PART",
              message: `${label} layer rule #${i} references unknown part "${rule.part}" in slot "${rule.slot}".`,
            });
          } else if (rule.variant && !matchedPart.variants?.[rule.variant]) {
            diagnostics.push({
              severity: "warning",
              tier: 1,
              code: "UNKNOWN_RIG_VARIANT",
              message: `${label} layer rule #${i} references missing variant "${rule.variant}" on part "${rule.part}".`,
            });
          }
        }
      }
    }

    if (rigSlots) {
      for (const slot of rigSlots.values()) {
        if (slot.anchorFrom && !rigSlots.has(slot.anchorFrom)) {
          diagnostics.push({
            severity: "error",
            tier: 1,
            code: "UNKNOWN_RIG_ANCHOR_PARENT",
            message: `${label} rig slot "${slot.id}" anchorFrom references unknown slot "${slot.anchorFrom}".`,
          });
          continue;
        }
        const seen = new Set<string>([slot.id]);
        let cur = slot.anchorFrom;
        while (cur) {
          if (seen.has(cur)) {
            diagnostics.push({
              severity: "error",
              tier: 1,
              code: "CYCLIC_RIG_ANCHOR",
              message: `${label} rig slot "${slot.id}" has a cyclic anchorFrom chain through "${cur}".`,
            });
            break;
          }
          seen.add(cur);
          cur = rigSlots.get(cur)?.anchorFrom;
        }
      }
    }
  };

  if (bundle.globalChunk.character) {
    validateCharacterConfig("character", bundle.globalChunk.character, bundle.characterPack);
  }
  if (bundle.globalChunk.characterProfiles) {
    for (const [profileId, profileCfg] of Object.entries(bundle.globalChunk.characterProfiles)) {
      validateCharacterConfig(
        `characterProfiles.${profileId}`,
        profileCfg,
        bundle.characterPacks?.[profileId],
      );
    }
  }

  for (const [flag, entry] of Object.entries(producerConsumerMap.flags)) {
    if (entry.consumers.length > 0 && entry.producers.length === 0) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_FLAG_PRODUCER",
        entityId: flag,
        message: `Flag "${flag}" is consumed by [${entry.consumers.join(", ")}] but never produced.`,
        hint: `Add a set_flag "${flag}" effect on an action.`,
      });
    }
  }
  for (const [item, entry] of Object.entries(producerConsumerMap.items)) {
    if (entry.consumers.length > 0 && entry.producers.length === 0) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_ITEM_PRODUCER",
        entityId: item,
        message: `Item "${item}" is consumed by [${entry.consumers.join(", ")}] but never produced.`,
        hint: `Add an add_item "${item}" effect on an action.`,
      });
    }
  }

  const storyletById = new Map<string, Storylet>(allStorylets.map((s) => [s.id, s]));
  const nonSecretEndingFlags = new Set<string>();
  for (const ending of bundle.globalChunk.endings) {
    if (ending.secret) continue;
    for (const flag of collectPredicateRefs(ending.trigger).flags) {
      nonSecretEndingFlags.add(flag);
    }
  }

  for (const storylet of allStorylets) {
    for (const action of storylet.actions) {
      const eRefs = collectEffectRefs(action.effects);
      for (const flag of eRefs.clearFlags) {
        const producers = producerConsumerMap.flags[flag]?.producers ?? [];
        if (producers.length === 0) {
          diagnostics.push({
            severity: "error",
            tier: 1,
            code: "CLEAR_FLAG_WITHOUT_PRODUCER",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Action "${action.id}" clears flag "${flag}" which has 0 producers.`,
          });
        } else if (
          nonSecretEndingFlags.has(flag) &&
          producers.every((pid) => storyletById.get(pid)?.repeatable === false)
        ) {
          diagnostics.push({
            severity: "warning",
            tier: 1,
            code: "TERMINAL_FLAG_CLEARED",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Action "${action.id}" clears non-repeatable ending-required flag "${flag}".`,
          });
        }
      }
    }
  }

  if (bundle.globalChunk.maxPhase >= 2 && !allStorylets.some((s) => s.isBeatCheckpoint === true)) {
    diagnostics.push({
      severity: "warning",
      tier: 2,
      code: "MISSING_PHASE_BEAT_CHECKPOINT",
      message: `Multi-phase world (maxPhase=${bundle.globalChunk.maxPhase}) has no storylet with isBeatCheckpoint=true.`,
    });
  }

  const unreachableSecretEndingIds: string[] = [];
  for (const ending of bundle.globalChunk.endings) {
    if (!ending.secret) continue;
    const refs = collectPredicateRefs(ending.trigger);
    const missingFlag = refs.flags.some(
      (f) => (producerConsumerMap.flags[f]?.producers.length ?? 0) === 0,
    );
    const missingItem = refs.items.some(
      (i) => (producerConsumerMap.items[i]?.producers.length ?? 0) === 0,
    );
    if (missingFlag || missingItem) {
      unreachableSecretEndingIds.push(ending.id);
    }
  }

  return {
    valid: !diagnostics.some((d) => d.severity === "error"),
    diagnostics,
    producerConsumerMap,
    thinChunks,
    unreachableSecretEndingIds,
  };
}

export function inspectEntity(
  bundle: WorldBundleData,
  id: string,
  kind?: InspectEntityKind,
  provenance?: SourceProvenanceMap,
): InspectEntityResult {
  const staticRes = validateWorldStatic(bundle, { provenance });
  const allStorylets = [
    ...bundle.globalChunk.globalStorylets,
    ...Object.values(bundle.chunks).flatMap((c) => c.storylets),
  ];

  const matches: InspectEntityKind[] = [];
  if (allStorylets.some((s) => s.id === id)) matches.push("storylet");
  if (bundle.globalChunk.endings.some((e) => e.id === id)) matches.push("ending");
  if (staticRes.producerConsumerMap.flags[id]) matches.push("flag");
  if (staticRes.producerConsumerMap.items[id]) matches.push("item");
  const asset = bundle.manifest.assets[id];
  if (asset?.kind === "image") matches.push("bgTag");
  if (asset?.kind === "audio") matches.push("audioTag");
  if (bundle.globalChunk.stats.some((s) => s.id === id)) matches.push("stat");
  if (bundle.globalChunk.axes.some((a) => a.id === id)) matches.push("axis");
  if (bundle.globalChunk.archetypes.some((a) => a.id === id)) matches.push("archetype");
  if (
    bundle.globalChunk.milestones.some((m) => m.id === id) ||
    allStorylets.some((s) =>
      s.actions.some((a) =>
        a.effects.some((e) => e.op === "add_milestone" && e.milestoneId === id),
      ),
    )
  ) {
    matches.push("milestone");
  }

  const chosenKind = kind ?? (matches.length === 1 ? matches[0] : undefined);
  if (!kind && matches.length > 1) {
    return {
      ok: false,
      id,
      candidates: matches,
      producers: [],
      consumers: [],
      message: `Ambiguous ID "${id}". Specify --kind (${matches.join("|")}).`,
    };
  }
  if (!chosenKind || !matches.includes(chosenKind)) {
    return {
      ok: false,
      id,
      kind,
      candidates: matches,
      producers: [],
      consumers: [],
      message: `Entity "${id}"${kind ? ` (kind=${kind})` : ""} not found.`,
    };
  }

  const producers = new Set<string>();
  const consumers = new Set<string>();
  const provKey =
    chosenKind === "bgTag" || chosenKind === "audioTag"
      ? `asset:${id}`
      : chosenKind === "archetype"
        ? `arch:${id}`
        : chosenKind === "milestone"
          ? id
          : `${chosenKind}:${id}`;

  if (chosenKind === "flag") {
    for (const p of staticRes.producerConsumerMap.flags[id]?.producers ?? []) producers.add(p);
    for (const c of staticRes.producerConsumerMap.flags[id]?.consumers ?? []) consumers.add(c);
  } else if (chosenKind === "item") {
    for (const p of staticRes.producerConsumerMap.items[id]?.producers ?? []) producers.add(p);
    for (const c of staticRes.producerConsumerMap.items[id]?.consumers ?? []) consumers.add(c);
  } else if (chosenKind === "storylet") {
    for (const [f, entry] of Object.entries(staticRes.producerConsumerMap.flags)) {
      if (entry.producers.includes(id)) producers.add(`flag:${f}`);
      if (entry.consumers.includes(id)) consumers.add(`flag:${f}`);
    }
    for (const [item, entry] of Object.entries(staticRes.producerConsumerMap.items)) {
      if (entry.producers.includes(id)) producers.add(`item:${item}`);
      if (entry.consumers.includes(id)) consumers.add(`item:${item}`);
    }
  } else if (chosenKind === "ending") {
    const ending = bundle.globalChunk.endings.find((e) => e.id === id);
    if (ending) {
      const refs = collectPredicateRefs(ending.trigger);
      for (const f of refs.flags) consumers.add(`flag:${f}`);
      for (const item of refs.items) consumers.add(`item:${item}`);
      for (const s of refs.stats) consumers.add(`stat:${s}`);
      for (const a of refs.axes) consumers.add(`axis:${a}`);
    }
  } else if (chosenKind === "bgTag") {
    for (const s of allStorylets) if (s.bgTag === id) consumers.add(`storylet:${s.id}`);
    for (const e of bundle.globalChunk.endings) if (e.bgTag === id) consumers.add(`ending:${e.id}`);
    if (bundle.globalChunk.focusLoop?.bgTag === id) consumers.add("focusLoop");
    for (const m of bundle.globalChunk.focusLoop?.modes ?? []) {
      if (m.bgTag === id) consumers.add(`focus:${m.id}`);
    }
  } else if (chosenKind === "audioTag") {
    for (const s of allStorylets) {
      if (s.audioTag === id || s.sfxTag === id) consumers.add(`storylet:${s.id}`);
      for (const a of s.actions) {
        if (a.sfxTag === id) consumers.add(`storylet:${s.id}#action:${a.id}`);
      }
    }
    for (const e of bundle.globalChunk.endings) {
      if (e.audioTag === id || e.sfxTag === id) consumers.add(`ending:${e.id}`);
    }
    if (bundle.globalChunk.focusLoop?.audioTag === id) consumers.add("focusLoop");
    for (const m of bundle.globalChunk.focusLoop?.modes ?? []) {
      if (m.audioTag === id || m.sfxTag === id) consumers.add(`focus:${m.id}`);
    }
  } else if (chosenKind === "stat" || chosenKind === "axis") {
    for (const s of allStorylets) {
      if (s.condition) {
        const refs = collectPredicateRefs(s.condition);
        const hit = chosenKind === "stat" ? refs.stats.includes(id) : refs.axes.includes(id);
        if (hit) consumers.add(`storylet:${s.id}`);
      }
      for (const a of s.actions) {
        const eRefs = collectEffectRefs(a.effects);
        const hit = chosenKind === "stat" ? eRefs.stats.includes(id) : eRefs.axes.includes(id);
        if (hit) producers.add(`storylet:${s.id}`);
      }
    }
    for (const m of bundle.globalChunk.focusLoop?.modes ?? []) {
      if (m.condition) {
        const refs = collectPredicateRefs(m.condition);
        const hit = chosenKind === "stat" ? refs.stats.includes(id) : refs.axes.includes(id);
        if (hit) consumers.add(`focus:${m.id}`);
      }
      const eRefs = collectEffectRefs(m.effects);
      const hit = chosenKind === "stat" ? eRefs.stats.includes(id) : eRefs.axes.includes(id);
      if (hit) producers.add(`focus:${m.id}`);
    }
  } else if (chosenKind === "milestone") {
    for (const s of allStorylets) {
      if (
        s.actions.some((a) =>
          a.effects.some((e) => e.op === "add_milestone" && e.milestoneId === id),
        )
      ) {
        producers.add(`storylet:${s.id}`);
      }
    }
    for (const m of bundle.globalChunk.focusLoop?.modes ?? []) {
      if (m.effects.some((e) => e.op === "add_milestone" && e.milestoneId === id)) {
        producers.add(`focus:${m.id}`);
      }
    }
  }

  const prov = provenance?.get(provKey);
  return {
    ok: true,
    id,
    kind: chosenKind,
    producers: [...producers],
    consumers: [...consumers],
    file: prov?.file,
    pointer: prov?.pointer,
  };
}
