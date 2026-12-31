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

  // Local diagnostic emitters: route every push through emit() so provenance
  // attachment lives in one place; family helpers bake the repeated
  // guard/severity/tier/key-order boilerplate of the ~48 near-identical
  // diagnostic blocks. Output (fields, key order, emission order) is unchanged.
  const emit = (diag: HarnessDiagnostic, pKey?: string): void => {
    diagnostics.push(pKey === undefined ? diag : attachProv(diag, pKey, provenance));
  };
  const emitUnknownRef = (
    known: ReadonlySet<string>,
    refId: string,
    code:
      | "UNKNOWN_STAT"
      | "UNKNOWN_AXIS"
      | "UNKNOWN_NPC_TEMPLATE"
      | "UNKNOWN_MILESTONE_ID"
      | "UNKNOWN_NAME_POOL",
    message: string,
    meta: Record<string, string>,
    pKey?: string,
    hint?: string,
  ): void => {
    if (known.has(refId)) return;
    emit(
      {
        severity: "error",
        tier: code === "UNKNOWN_STAT" || code === "UNKNOWN_AXIS" ? 2 : 1,
        code,
        ...meta,
        message,
        ...(hint ? { hint } : {}),
      },
      pKey,
    );
  };
  const emitAssetTag = (
    tag: string | undefined,
    allowed: ReadonlySet<string>,
    code: "UNKNOWN_BG_TAG" | "UNKNOWN_AUDIO_TAG",
    message: string,
    meta: Record<string, string>,
    pKey?: string,
    hint?: string,
  ): void => {
    if (tag === undefined || allowed.has(tag)) return;
    emit(
      {
        severity: "error",
        tier: 2,
        code,
        ...meta,
        message,
        ...(hint ? { hint } : {}),
      },
      pKey,
    );
  };
  const emitMissingLocaleKey = (
    key: string,
    message: string,
    meta: Record<string, string>,
    pKey?: string,
    severity: "error" | "warning" = "error",
  ): void => {
    if (defaultKeys.has(key)) return;
    emit(
      {
        severity,
        tier: 2,
        code: "MISSING_LOCALE_KEY",
        ...meta,
        locale: bundle.manifest.defaultLocale,
        message,
      },
      pKey,
    );
  };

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
    emit({
      severity: "error",
      tier: 1,
      code: "INVALID_MANIFEST_SCHEMA",
      message: manifestRes.error.message,
    });
  }
  const globalRes = GlobalChunkSchema.safeParse(bundle.globalChunk);
  if (!globalRes.success) {
    emit({
      severity: "error",
      tier: 1,
      code: "INVALID_GLOBAL_SCHEMA",
      message: globalRes.error.message,
    });
  }

  for (const [chunkId, chunk] of Object.entries(bundle.chunks)) {
    const res = StoryletChunkSchema.safeParse(chunk);
    if (!res.success) {
      emit({
        severity: "error",
        tier: 1,
        code: "INVALID_CHUNK_SCHEMA",
        chunkId,
        message: res.error.message,
      });
    }
    if (chunk.storylets.length < minStoryletsPerChunk) {
      thinChunks.push(chunkId);
      emit({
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
        emit({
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
    const pKey = provKey ?? entityId;
    if (refs.npcTargets.includes("$active")) {
      emit(
        {
          severity: "error",
          tier: 1,
          code: "OFF_STORYLET_ACTIVE_NPC_FORBIDDEN",
          entityId,
          message: `${consumerId} condition must not target "$active" NPC.`,
        },
        pKey,
      );
    }
    for (const s of refs.stats) {
      emitUnknownRef(
        statIds,
        s,
        "UNKNOWN_STAT",
        `${consumerId} condition references unknown stat "${s}".`,
        { entityId },
        pKey,
      );
    }
    for (const a of refs.axes) {
      emitUnknownRef(
        axisIds,
        a,
        "UNKNOWN_AXIS",
        `${consumerId} condition references unknown axis "${a}".`,
        { entityId },
        pKey,
      );
    }
    for (const tplId of refs.npcTemplates) {
      emitUnknownRef(
        npcTemplateIds,
        tplId,
        "UNKNOWN_NPC_TEMPLATE",
        `${consumerId} condition references unknown NPC template "${tplId}".`,
        { entityId },
        pKey,
      );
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
      const meta = storyletMeta ?? { entityId: mId };
      if (!milestoneIds.has(mId)) {
        emitUnknownRef(
          milestoneIds,
          mId,
          "UNKNOWN_MILESTONE_ID",
          `${contextLabel} references undeclared milestoneId "${mId}".`,
          meta,
          provKey,
          `Declare "${mId}" in world.json milestones[].`,
        );
      } else {
        emitMissingLocaleKey(
          `m.${mId}`,
          `Missing locale key "m.${mId}" for milestone "${mId}".`,
          meta,
          provKey,
          "warning",
        );
      }
    }
  };

  // Stat labelRules[] and partitionByStat validation
  for (const statDef of bundle.globalChunk.stats) {
    const pKey = `stat:${statDef.id}`;
    if (statDef.partitionByStat !== undefined) {
      emitUnknownRef(
        statIds,
        statDef.partitionByStat,
        "UNKNOWN_STAT",
        `Stat "${statDef.id}" partitionByStat references unknown stat "${statDef.partitionByStat}".`,
        { entityId: statDef.id },
        pKey,
      );
    }
    for (const rule of statDef.labelRules ?? []) {
      validateOffStoryletPredicate(
        rule.condition,
        `stat:${statDef.id}.labelRule:${rule.id}`,
        statDef.id,
        pKey,
      );
      emitMissingLocaleKey(
        rule.labelKey,
        `Missing locale key "${rule.labelKey}" for stat "${statDef.id}" labelRule "${rule.id}".`,
        { entityId: statDef.id },
        pKey,
      );
    }
  }

  // FocusLoop validation
  const focusLoop = bundle.globalChunk.focusLoop;
  if (focusLoop) {
    const defaultMode = focusLoop.modes.find((m) => m.id === focusLoop.defaultFocusId);
    if (!defaultMode || defaultMode.condition !== undefined) {
      emit({
        severity: "error",
        tier: 1,
        code: "NO_UNCONDITIONAL_FOCUS_MODE",
        file: "world.json",
        pointer: "/focusLoop/defaultFocusId",
        entityId: focusLoop.defaultFocusId,
        message: `focusLoop.defaultFocusId "${focusLoop.defaultFocusId}" must reference an unconditional focus mode (condition omitted).`,
      });
    }
    emitAssetTag(
      focusLoop.bgTag,
      imageTags,
      "UNKNOWN_BG_TAG",
      `focusLoop references unknown image bgTag "${focusLoop.bgTag}".`,
      { file: "world.json", pointer: "/focusLoop/bgTag" },
    );
    emitAssetTag(
      focusLoop.audioTag,
      audioTags,
      "UNKNOWN_AUDIO_TAG",
      `focusLoop references unknown audioTag "${focusLoop.audioTag}".`,
      { file: "world.json", pointer: "/focusLoop/audioTag" },
    );
    for (const mode of focusLoop.modes) {
      const pKey = `focus:${mode.id}`;
      if (mode.condition) {
        validateOffStoryletPredicate(mode.condition, `focus:${mode.id}`, mode.id, pKey);
      }
      emitAssetTag(
        mode.bgTag,
        imageTags,
        "UNKNOWN_BG_TAG",
        `Focus mode "${mode.id}" references unknown image bgTag "${mode.bgTag}".`,
        { entityId: mode.id },
        pKey,
      );
      emitAssetTag(
        mode.audioTag,
        audioTags,
        "UNKNOWN_AUDIO_TAG",
        `Focus mode "${mode.id}" references unknown audioTag "${mode.audioTag}".`,
        { entityId: mode.id },
        pKey,
      );
      emitAssetTag(
        mode.sfxTag,
        audioTags,
        "UNKNOWN_AUDIO_TAG",
        `Focus mode "${mode.id}" references unknown sfxTag "${mode.sfxTag}".`,
        { entityId: mode.id },
        pKey,
      );
      emitMissingLocaleKey(
        mode.labelKey,
        `Missing locale key "${mode.labelKey}" for focus mode "${mode.id}".`,
        { entityId: mode.id },
        pKey,
      );
      for (const logKey of mode.logTextKeys) {
        emitMissingLocaleKey(
          logKey,
          `Missing locale key "${logKey}" for focus mode "${mode.id}".`,
          { entityId: mode.id },
          pKey,
        );
      }
      const eRefs = collectEffectRefs(mode.effects);
      if (eRefs.npcTargets.includes("$active")) {
        emit(
          {
            severity: "error",
            tier: 1,
            code: "OFF_STORYLET_ACTIVE_NPC_FORBIDDEN",
            entityId: mode.id,
            message: `Focus mode "${mode.id}" effects must not target "$active" NPC.`,
          },
          pKey,
        );
      }
      for (const s of eRefs.stats) {
        emitUnknownRef(
          statIds,
          s,
          "UNKNOWN_STAT",
          `Focus mode "${mode.id}" references unknown stat "${s}".`,
          { entityId: mode.id },
          pKey,
        );
      }
      for (const a of eRefs.axes) {
        emitUnknownRef(
          axisIds,
          a,
          "UNKNOWN_AXIS",
          `Focus mode "${mode.id}" references unknown axis "${a}".`,
          { entityId: mode.id },
          pKey,
        );
      }
      for (const f of eRefs.setFlags) {
        addEntry(producerConsumerMap.flags, f, "producers", `focus:${mode.id}`);
      }
      validateMilestoneRefs(eRefs.milestones, `Focus mode "${mode.id}"`, pKey);
    }
  }

  if (castConfig) {
    for (const tpl of castConfig.templates) {
      const pKey = `cast_template:${tpl.id}`;
      if (tpl.availableCondition) {
        validateOffStoryletPredicate(
          tpl.availableCondition,
          `cast_template:${tpl.id}`,
          tpl.id,
          pKey,
        );
      }
      if (tpl.namePoolId === "$identity") {
        if (!bundle.identityPool && !bundle.manifest.identityPool) {
          emit(
            {
              severity: "warning",
              tier: 1,
              code: "MISSING_IDENTITY_POOL",
              entityId: tpl.id,
              message: `NPC template "${tpl.id}" uses "$identity" name pool, but identity-pool.json is not present.`,
              hint: 'Enable world.identity and run "zerostory generate identity".',
            },
            pKey,
          );
        }
      } else {
        emitUnknownRef(
          namePoolIds,
          tpl.namePoolId,
          "UNKNOWN_NAME_POOL",
          `NPC template "${tpl.id}" references unknown namePoolId "${tpl.namePoolId}".`,
          { entityId: tpl.id },
          pKey,
        );
      }
      if (tpl.characterProfileId) {
        const isMc = tpl.characterProfileId === "mc";
        const profileCfg = isMc
          ? bundle.globalChunk.character
          : bundle.globalChunk.characterProfiles?.[tpl.characterProfileId];
        if (!profileCfg) {
          emit(
            {
              severity: "error",
              tier: 1,
              code: "UNKNOWN_CHARACTER_PROFILE",
              entityId: tpl.id,
              message: isMc
                ? `NPC template "${tpl.id}" references characterProfileId "mc", but world.character is not enabled.`
                : `NPC template "${tpl.id}" references unknown characterProfileId "${tpl.characterProfileId}".`,
            },
            pKey,
          );
        } else if (tpl.slotOverrides) {
          const pack = isMc
            ? bundle.characterPack
            : bundle.characterPacks?.[tpl.characterProfileId];
          if (pack?.schemaVersion === 2) {
            const slotIds = new Set(pack.slots.map((s) => s.id));
            for (const [slotId, partId] of Object.entries(tpl.slotOverrides)) {
              if (!slotIds.has(slotId)) {
                emit(
                  {
                    severity: "error",
                    tier: 1,
                    code: "UNKNOWN_RIG_SLOT",
                    entityId: tpl.id,
                    message: `NPC template "${tpl.id}" slotOverrides references unknown slot "${slotId}" in profile "${tpl.characterProfileId}".`,
                  },
                  pKey,
                );
              } else {
                const parts = pack.parts[slotId] ?? [];
                if (!parts.some((p) => p.id === partId)) {
                  emit(
                    {
                      severity: "error",
                      tier: 1,
                      code: "UNKNOWN_RIG_PART",
                      entityId: tpl.id,
                      message: `NPC template "${tpl.id}" slotOverrides references unknown part "${partId}" in slot "${slotId}" of profile "${tpl.characterProfileId}".`,
                    },
                    pKey,
                  );
                }
              }
            }
          }
        }
      }
    }
    for (const castAction of castConfig.actions) {
      const pKey = `cast_action:${castAction.id}`;
      if (castAction.condition) {
        const refs = collectPredicateRefs(castAction.condition);
        for (const s of refs.stats) {
          emitUnknownRef(
            statIds,
            s,
            "UNKNOWN_STAT",
            `Cast action "${castAction.id}" condition references unknown stat "${s}".`,
            { entityId: castAction.id },
          );
        }
        for (const a of refs.axes) {
          emitUnknownRef(
            axisIds,
            a,
            "UNKNOWN_AXIS",
            `Cast action "${castAction.id}" condition references unknown axis "${a}".`,
            { entityId: castAction.id },
          );
        }
        for (const f of refs.flags) addEntry(producerConsumerMap.flags, f, "consumers", pKey);
        for (const it of refs.items) addEntry(producerConsumerMap.items, it, "consumers", pKey);
      }
      const eRefs = collectEffectRefs(castAction.effects);
      for (const s of eRefs.stats) {
        emitUnknownRef(
          statIds,
          s,
          "UNKNOWN_STAT",
          `Cast action "${castAction.id}" references unknown stat "${s}".`,
          { entityId: castAction.id },
        );
      }
      for (const a of eRefs.axes) {
        emitUnknownRef(
          axisIds,
          a,
          "UNKNOWN_AXIS",
          `Cast action "${castAction.id}" references unknown axis "${a}".`,
          { entityId: castAction.id },
        );
      }
      for (const f of eRefs.setFlags) addEntry(producerConsumerMap.flags, f, "producers", pKey);
      validateMilestoneRefs(eRefs.milestones, `Cast action "${castAction.id}"`, pKey);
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
    const pKey = `item:${item.id}`;
    if (item.price) {
      addEntry(producerConsumerMap.items, item.id, "producers", `shop:${item.id}`);
      emitUnknownRef(
        statIds,
        item.price.stat,
        "UNKNOWN_STAT",
        `Shop item "${item.id}" price references unknown stat "${item.price.stat}".`,
        { entityId: item.id },
        pKey,
      );
      if (item.shopLimitPerRun !== 1) {
        const onAcquireGain = sumStatDelta(item.onAcquire, item.price.stat);
        const useGain =
          item.kind === "consumable" ? sumStatDelta(item.useEffects, item.price.stat) : 0;
        const giftGain = item.kind === "gift" ? sumStatDelta(item.giftEffects, item.price.stat) : 0;
        if (
          onAcquireGain + useGain >= item.price.amount ||
          onAcquireGain + giftGain >= item.price.amount
        ) {
          emit(
            {
              severity: "error",
              tier: 1,
              code: "SHOP_NET_POSITIVE_LOOP",
              entityId: item.id,
              message: `Shop item "${item.id}" (price ${item.price.amount} ${item.price.stat}) can net-increase "${item.price.stat}" without shopLimitPerRun: 1.`,
            },
            pKey,
          );
        }
      }
    }
    if (item.kind === "consumable" || item.kind === "gift") {
      addEntry(producerConsumerMap.items, item.id, "consumers", pKey);
    }
    if (item.shopCondition) {
      validateOffStoryletPredicate(item.shopCondition, `shop:${item.id}`, item.id, pKey);
    }
    if (item.useCondition) {
      validateOffStoryletPredicate(item.useCondition, `item.use:${item.id}`, item.id, pKey);
    }
    if (item.passiveCondition) {
      validateOffStoryletPredicate(item.passiveCondition, `item.passive:${item.id}`, item.id, pKey);
    }
    for (const [slotName, effects] of [
      ["useEffects", item.useEffects],
      ["onAcquire", item.onAcquire],
      ["passiveEffects", item.passiveEffects],
    ] as const) {
      if (!effects) continue;
      const eRefs = collectEffectRefs(effects);
      if (eRefs.npcTargets.includes("$active")) {
        emit(
          {
            severity: "error",
            tier: 1,
            code: "OFF_STORYLET_ACTIVE_NPC_FORBIDDEN",
            entityId: item.id,
            message: `Item "${item.id}" ${slotName} must not target "$active" NPC.`,
          },
          pKey,
        );
      }
      for (const f of eRefs.setFlags) addEntry(producerConsumerMap.flags, f, "producers", pKey);
      validateMilestoneRefs(eRefs.milestones, `Item "${item.id}" ${slotName}`, pKey);
    }
    if (item.giftEffects) {
      const eRefs = collectEffectRefs(item.giftEffects);
      for (const f of eRefs.setFlags) addEntry(producerConsumerMap.flags, f, "producers", pKey);
      validateMilestoneRefs(eRefs.milestones, `Item "${item.id}" giftEffects`, pKey);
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
    const pKey = `ending:${ending.id}`;
    emitAssetTag(
      ending.bgTag,
      imageTags,
      "UNKNOWN_BG_TAG",
      `Ending "${ending.id}" references unknown image bgTag "${ending.bgTag}".`,
      { entityId: ending.id },
      pKey,
      `Add assets/scenes/${ending.bgTag}.{svg,webp,png,jpeg} or update bgTag.`,
    );
    emitAssetTag(
      ending.audioTag,
      audioTags,
      "UNKNOWN_AUDIO_TAG",
      `Ending "${ending.id}" references unknown audioTag "${ending.audioTag}".`,
      { entityId: ending.id },
      pKey,
      `Add assets/audio/${ending.audioTag}.{mp3,ogg,wav} or remove audioTag.`,
    );
    emitAssetTag(
      ending.sfxTag,
      audioTags,
      "UNKNOWN_AUDIO_TAG",
      `Ending "${ending.id}" references unknown sfxTag "${ending.sfxTag}".`,
      { entityId: ending.id },
      pKey,
      `Add assets/audio/${ending.sfxTag}.{mp3,ogg,wav} or remove sfxTag.`,
    );
    emitMissingLocaleKey(
      ending.titleKey,
      `Missing locale key "${ending.titleKey}" for ending "${ending.id}".`,
      { entityId: ending.id },
      pKey,
    );
    emitMissingLocaleKey(
      ending.epilogueKey,
      `Missing locale key "${ending.epilogueKey}" for ending "${ending.id}".`,
      { entityId: ending.id },
      pKey,
    );
    const refs = collectPredicateRefs(ending.trigger);
    for (const flag of refs.flags) {
      addEntry(producerConsumerMap.flags, flag, "consumers", pKey);
    }
    for (const item of refs.items) {
      addEntry(producerConsumerMap.items, item, "consumers", pKey);
    }
    for (const tplId of refs.npcTemplates) {
      emitUnknownRef(
        npcTemplateIds,
        tplId,
        "UNKNOWN_NPC_TEMPLATE",
        `Ending "${ending.id}" references unknown NPC template "${tplId}".`,
        { entityId: ending.id },
        pKey,
      );
    }
  }

  const allStorylets: Storylet[] = [
    ...bundle.globalChunk.globalStorylets,
    ...Object.values(bundle.chunks).flatMap((c) => c.storylets),
  ];

  for (const storylet of allStorylets) {
    const pKey = `storylet:${storylet.id}`;
    emitAssetTag(
      storylet.bgTag,
      imageTags,
      "UNKNOWN_BG_TAG",
      `Storylet "${storylet.id}" references unknown image bgTag "${storylet.bgTag}".`,
      { storyletId: storylet.id, entityId: storylet.id, chunkId: storylet.chunkId },
      pKey,
      `Add assets/scenes/${storylet.bgTag}.{svg,webp,png,jpeg} or update bgTag.`,
    );
    emitAssetTag(
      storylet.audioTag,
      audioTags,
      "UNKNOWN_AUDIO_TAG",
      `Storylet "${storylet.id}" references unknown audioTag "${storylet.audioTag}".`,
      { storyletId: storylet.id, entityId: storylet.id, chunkId: storylet.chunkId },
      pKey,
      `Add assets/audio/${storylet.audioTag}.{mp3,ogg,wav} or remove audioTag.`,
    );
    emitAssetTag(
      storylet.sfxTag,
      audioTags,
      "UNKNOWN_AUDIO_TAG",
      `Storylet "${storylet.id}" references unknown sfxTag "${storylet.sfxTag}".`,
      { storyletId: storylet.id, entityId: storylet.id, chunkId: storylet.chunkId },
      pKey,
      `Add assets/audio/${storylet.sfxTag}.{mp3,ogg,wav} or remove sfxTag.`,
    );

    emitMissingLocaleKey(
      storylet.titleKey,
      `Missing locale key "${storylet.titleKey}".`,
      { storyletId: storylet.id, chunkId: storylet.chunkId },
      pKey,
    );
    emitMissingLocaleKey(
      storylet.bodyKey,
      `Missing locale key "${storylet.bodyKey}".`,
      { storyletId: storylet.id, chunkId: storylet.chunkId },
      pKey,
    );

    if (!storylet.actions.some((a) => a.condition === undefined)) {
      emit(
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
      );
    }

    if (storylet.targetNpc?.templateId) {
      emitUnknownRef(
        npcTemplateIds,
        storylet.targetNpc.templateId,
        "UNKNOWN_NPC_TEMPLATE",
        `Storylet "${storylet.id}" targetNpc references unknown NPC template "${storylet.targetNpc.templateId}".`,
        { storyletId: storylet.id, chunkId: storylet.chunkId },
        pKey,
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
        emit(
          {
            severity: "error",
            tier: 1,
            code: "NPC_TOKEN_WITHOUT_TARGET",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" references {{npc.*}} tokens without declaring targetNpc.`,
          },
          pKey,
        );
      }
    }

    if (storylet.condition) {
      const refs = collectPredicateRefs(storylet.condition);
      if (refs.npcTargets.includes("$active")) {
        emit(
          {
            severity: "error",
            tier: 1,
            code: "STORYLET_CONDITION_ACTIVE_NPC",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" condition must not target "$active" NPC (use targetNpc filters instead).`,
          },
          pKey,
        );
      }
      for (const tplId of refs.npcTemplates) {
        emitUnknownRef(
          npcTemplateIds,
          tplId,
          "UNKNOWN_NPC_TEMPLATE",
          `Storylet "${storylet.id}" condition references unknown NPC template "${tplId}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const s of refs.stats) {
        emitUnknownRef(
          statIds,
          s,
          "UNKNOWN_STAT",
          `Storylet "${storylet.id}" references unknown stat "${s}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const a of refs.axes) {
        emitUnknownRef(
          axisIds,
          a,
          "UNKNOWN_AXIS",
          `Storylet "${storylet.id}" references unknown axis "${a}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const f of refs.flags) addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
      for (const item of refs.items)
        addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
    }

    for (const mod of storylet.weightModifiers ?? []) {
      const refs = collectPredicateRefs(mod.condition);
      for (const tplId of refs.npcTemplates) {
        emitUnknownRef(
          npcTemplateIds,
          tplId,
          "UNKNOWN_NPC_TEMPLATE",
          `Storylet "${storylet.id}" weightModifier references unknown NPC template "${tplId}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const s of refs.stats) {
        emitUnknownRef(
          statIds,
          s,
          "UNKNOWN_STAT",
          `Storylet "${storylet.id}" weightModifier references unknown stat "${s}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const a of refs.axes) {
        emitUnknownRef(
          axisIds,
          a,
          "UNKNOWN_AXIS",
          `Storylet "${storylet.id}" weightModifier references unknown axis "${a}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const f of refs.flags) addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
      for (const item of refs.items)
        addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
    }

    for (const action of storylet.actions) {
      emitMissingLocaleKey(
        action.labelKey,
        `Missing locale key "${action.labelKey}".`,
        { storyletId: storylet.id, chunkId: storylet.chunkId },
        pKey,
      );
      emitMissingLocaleKey(
        action.outcomeTextKey,
        `Missing locale key "${action.outcomeTextKey}".`,
        { storyletId: storylet.id, chunkId: storylet.chunkId },
        pKey,
      );
      emitAssetTag(
        action.sfxTag,
        audioTags,
        "UNKNOWN_AUDIO_TAG",
        `Action "${action.id}" in storylet "${storylet.id}" references unknown sfxTag "${action.sfxTag}".`,
        { storyletId: storylet.id, entityId: action.id, chunkId: storylet.chunkId },
        pKey,
        `Add assets/audio/${action.sfxTag}.{mp3,ogg,wav} or remove sfxTag.`,
      );
      if (action.condition) {
        const refs = collectPredicateRefs(action.condition);
        for (const f of refs.flags)
          addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
        for (const item of refs.items)
          addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
      }
      const eRefs = collectEffectRefs(action.effects);
      for (const tplId of eRefs.npcTemplates) {
        emitUnknownRef(
          npcTemplateIds,
          tplId,
          "UNKNOWN_NPC_TEMPLATE",
          `Action "${action.id}" npc_spawn references unknown NPC template "${tplId}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const s of eRefs.stats) {
        emitUnknownRef(
          statIds,
          s,
          "UNKNOWN_STAT",
          `Action "${action.id}" references unknown stat "${s}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
      }
      for (const ss of eRefs.statSets) {
        const def = statMap.get(ss.stat);
        if (def && (ss.value < def.min || (def.max !== undefined && ss.value > def.max))) {
          emit(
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
          );
        }
      }
      for (const a of eRefs.axes) {
        emitUnknownRef(
          axisIds,
          a,
          "UNKNOWN_AXIS",
          `Action "${action.id}" references unknown axis "${a}".`,
          { storyletId: storylet.id, chunkId: storylet.chunkId },
          pKey,
        );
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
          emit(
            {
              severity: "error",
              tier: 1,
              code: "REMOVE_ITEM_WITHOUT_OWNERSHIP",
              storyletId: storylet.id,
              chunkId: storylet.chunkId,
              message: `Action "${action.id}" removes item "${item}" without a guaranteed has_item("${item}") prerequisite.`,
            },
            pKey,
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
          emit(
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
          emit(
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
          );
        }

        if (rule.requireFlag && !predicateRequiresFlag(storylet.condition, rule.requireFlag)) {
          emit(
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
        emitUnknownRef(
          statIds,
          s,
          "UNKNOWN_STAT",
          `${label} mood rule #${i} ("${rule.mood}") references unknown stat "${s}".`,
          {},
        );
      }
      for (const a of refs.axes) {
        emitUnknownRef(
          axisIds,
          a,
          "UNKNOWN_AXIS",
          `${label} mood rule #${i} ("${rule.mood}") references unknown axis "${a}".`,
          {},
        );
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
        emitUnknownRef(
          statIds,
          s,
          "UNKNOWN_STAT",
          `${label} layer rule #${i} (slot "${rule.slot}") references unknown stat "${s}".`,
          {},
        );
      }
      for (const a of refs.axes) {
        emitUnknownRef(
          axisIds,
          a,
          "UNKNOWN_AXIS",
          `${label} layer rule #${i} (slot "${rule.slot}") references unknown axis "${a}".`,
          {},
        );
      }
      for (const f of refs.flags)
        addEntry(producerConsumerMap.flags, f, "consumers", consumerLabel);
      for (const item of refs.items)
        addEntry(producerConsumerMap.items, item, "consumers", consumerLabel);

      if (rigSlots && rigParts) {
        if (!rigSlots.has(rule.slot)) {
          emit({
            severity: "error",
            tier: 1,
            code: "UNKNOWN_RIG_SLOT",
            message: `${label} layer rule #${i} references unknown slot "${rule.slot}".`,
          });
        } else if (rule.part) {
          const partsForSlot = rigParts[rule.slot] ?? [];
          const matchedPart = partsForSlot.find((p) => p.id === rule.part);
          if (!matchedPart) {
            emit({
              severity: "error",
              tier: 1,
              code: "UNKNOWN_RIG_PART",
              message: `${label} layer rule #${i} references unknown part "${rule.part}" in slot "${rule.slot}".`,
            });
          } else if (rule.variant && !matchedPart.variants?.[rule.variant]) {
            emit({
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
          emit({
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
            emit({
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
      emit({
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
      emit({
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
          emit({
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
          emit({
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
    emit({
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
