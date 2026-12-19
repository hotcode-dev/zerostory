import {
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
  type WorldBible,
  type WorldManifest,
  WorldManifestSchema,
} from "@zerostory/schema";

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
}

export interface StaticValidationResult {
  valid: boolean;
  diagnostics: HarnessDiagnostic[];
  producerConsumerMap: ProducerConsumerMap;
  thinChunks: string[];
  unreachableSecretEndingIds: string[];
}

export function collectPredicateRefs(predicate: Predicate): {
  stats: string[];
  axes: string[];
  flags: string[];
  items: string[];
  statComparisons: Array<{ target: "stat" | "axis"; id: string; value: number }>;
} {
  const stats: string[] = [];
  const axes: string[] = [];
  const flags: string[] = [];
  const items: string[] = [];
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
      case "and":
      case "or":
        for (const child of p.predicates) visit(child);
        break;
      case "not":
        visit(p.predicate);
        break;
      case "cmp_phase":
      case "tick_between":
        break;
    }
  };
  visit(predicate);
  return { stats, axes, flags, items, statComparisons };
}

export function collectEffectRefs(effects: ReadonlyArray<Effect>): {
  stats: string[];
  axes: string[];
  setFlags: string[];
  clearFlags: string[];
  addItems: string[];
  removeItems: string[];
  milestones: string[];
} {
  const stats: string[] = [];
  const axes: string[] = [];
  const setFlags: string[] = [];
  const clearFlags: string[] = [];
  const addItems: string[] = [];
  const removeItems: string[] = [];
  const milestones: string[] = [];

  for (const e of effects) {
    switch (e.op) {
      case "stat_delta":
        stats.push(e.stat);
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
        milestones.push(e.milestoneKey);
        break;
      case "advance_phase":
        break;
    }
  }
  return { stats, axes, setFlags, clearFlags, addItems, removeItems, milestones };
}

export function validateEndingBounds(
  endings: ReadonlyArray<Ending>,
  statDefs: ReadonlyArray<{ id: string; min: number; max: number }>,
  axisDefs: ReadonlyArray<{ id: string; min: number; max: number }>,
): HarnessDiagnostic[] {
  const diagnostics: HarnessDiagnostic[] = [];
  const statMap = new Map(statDefs.map((s) => [s.id, s]));
  const axisMap = new Map(axisDefs.map((a) => [a.id, a]));
  const seenTriggers = new Map<string, string>();

  for (const ending of endings) {
    const triggerKey = JSON.stringify(ending.trigger);
    const prev = seenTriggers.get(triggerKey);
    if (prev !== undefined) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "DUPLICATE_ENDING_TRIGGER",
        message: `Ending "${ending.id}" has an identical trigger to "${prev}".`,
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
          message: `Ending "${ending.id}" references unknown ${cmp.target} "${cmp.id}".`,
        });
      } else if (cmp.value < def.min || cmp.value > def.max) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "ENDING_THRESHOLD_OUT_OF_BOUNDS",
          message: `Ending "${ending.id}" compares ${cmp.target} "${cmp.id}" to ${cmp.value}, outside [${def.min}, ${def.max}].`,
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
    case "tick_between":
      return false;
  }
}

export function validateStoryletAgainstBible(
  storylet: Storylet,
  bible: Pick<WorldBible, "stats" | "axes" | "flags" | "items" | "bgTags">,
): HarnessDiagnostic[] {
  const diagnostics: HarnessDiagnostic[] = [];
  const statSet = new Set(bible.stats);
  const axisSet = new Set(bible.axes);
  const flagSet = new Set(bible.flags);
  const itemSet = new Set(bible.items);
  const bgTagSet = new Set(bible.bgTags.map((b) => b.id));

  if (!bgTagSet.has(storylet.bgTag)) {
    diagnostics.push({
      severity: "error",
      tier: 2,
      code: "UNKNOWN_BG_TAG",
      storyletId: storylet.id,
      chunkId: storylet.chunkId,
      message: `Storylet "${storylet.id}" references unknown bgTag "${storylet.bgTag}".`,
    });
  }

  const hasUnconditional = storylet.actions.some((a) => a.condition === undefined);
  if (!hasUnconditional) {
    diagnostics.push({
      severity: "error",
      tier: 2,
      code: "NO_UNCONDITIONAL_ACTION",
      storyletId: storylet.id,
      chunkId: storylet.chunkId,
      message: `Storylet "${storylet.id}" must have at least one unconditional action.`,
    });
  }

  const checkPredicate = (pred: Predicate): void => {
    const refs = collectPredicateRefs(pred);
    for (const s of refs.stats) {
      if (!statSet.has(s)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_STAT",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Storylet "${storylet.id}" references unknown stat "${s}".`,
        });
      }
    }
    for (const a of refs.axes) {
      if (!axisSet.has(a)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_AXIS",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Storylet "${storylet.id}" references unknown axis "${a}".`,
        });
      }
    }
    for (const f of refs.flags) {
      if (!flagSet.has(f)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_FLAG",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Storylet "${storylet.id}" references unknown flag "${f}".`,
        });
      }
    }
    for (const item of refs.items) {
      if (!itemSet.has(item)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_ITEM",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Storylet "${storylet.id}" references unknown item "${item}".`,
        });
      }
    }
  };

  if (storylet.condition) checkPredicate(storylet.condition);
  for (const action of storylet.actions) {
    if (action.condition) checkPredicate(action.condition);
    const eRefs = collectEffectRefs(action.effects);
    for (const s of eRefs.stats) {
      if (!statSet.has(s)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_STAT",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Action "${action.id}" references unknown stat "${s}".`,
        });
      }
    }
    for (const a of eRefs.axes) {
      if (!axisSet.has(a)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_AXIS",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Action "${action.id}" references unknown axis "${a}".`,
        });
      }
    }
    for (const f of [...eRefs.setFlags, ...eRefs.clearFlags]) {
      if (!flagSet.has(f)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_FLAG",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Action "${action.id}" references unknown flag "${f}".`,
        });
      }
    }
    for (const item of [...eRefs.addItems, ...eRefs.removeItems]) {
      if (!itemSet.has(item)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "UNKNOWN_ITEM",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Action "${action.id}" references unknown item "${item}".`,
        });
      }
    }
    for (const item of eRefs.removeItems) {
      if (
        !predicateRequiresItem(storylet.condition, item) &&
        !predicateRequiresItem(action.condition, item)
      ) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "REMOVE_ITEM_WITHOUT_OWNERSHIP",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          message: `Action "${action.id}" removes item "${item}" without a guaranteed has_item("${item}") prerequisite.`,
        });
      }
    }
  }

  return diagnostics;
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

export function validateWorldStatic(
  bundle: WorldBundleData,
  options?: { minStoryletsPerChunk?: number },
): StaticValidationResult {
  const minStoryletsPerChunk = options?.minStoryletsPerChunk ?? 5;
  const diagnostics: HarnessDiagnostic[] = [];
  const producerConsumerMap: ProducerConsumerMap = { flags: {}, items: {} };
  const thinChunks: string[] = [];

  // 1. Zod schema checks
  const manifestRes = WorldManifestSchema.safeParse(bundle.manifest);
  if (!manifestRes.success) {
    diagnostics.push({
      severity: "error",
      tier: 3,
      code: "INVALID_MANIFEST_SCHEMA",
      message: manifestRes.error.message,
    });
  }
  const globalRes = GlobalChunkSchema.safeParse(bundle.globalChunk);
  if (!globalRes.success) {
    diagnostics.push({
      severity: "error",
      tier: 3,
      code: "INVALID_GLOBAL_SCHEMA",
      message: globalRes.error.message,
    });
  }

  for (const [chunkId, chunk] of Object.entries(bundle.chunks)) {
    const res = StoryletChunkSchema.safeParse(chunk);
    if (!res.success) {
      diagnostics.push({
        severity: "error",
        tier: 2,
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
          tier: 2,
          code: "INVALID_LOCALE_SCHEMA",
          locale,
          chunkId: chunkKey,
          message: res.error.message,
        });
      }
    }
  }

  const statIds = new Set(bundle.globalChunk.stats.map((s) => s.id));
  const axisIds = new Set(bundle.globalChunk.axes.map((a) => a.id));
  const bgTags = new Set(Object.keys(bundle.manifest.assets));

  // Merge default locale keys for lookup
  const defaultLocMap = bundle.locales[bundle.manifest.defaultLocale] ?? {};
  const defaultKeys = new Set<string>();
  for (const locChunk of Object.values(defaultLocMap)) {
    for (const key of Object.keys(locChunk)) {
      defaultKeys.add(key);
    }
  }

  // 2. Ending bounds & duplicate trigger check
  diagnostics.push(
    ...validateEndingBounds(
      bundle.globalChunk.endings,
      bundle.globalChunk.stats,
      bundle.globalChunk.axes,
    ),
  );

  // Check ending references and register ending consumers
  for (const ending of bundle.globalChunk.endings) {
    if (!bgTags.has(ending.bgTag)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "UNKNOWN_BG_TAG",
        message: `Ending "${ending.id}" references unknown bgTag "${ending.bgTag}".`,
      });
    }
    if (!defaultKeys.has(ending.titleKey)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_LOCALE_KEY",
        locale: bundle.manifest.defaultLocale,
        message: `Missing locale key "${ending.titleKey}" for ending "${ending.id}".`,
      });
    }
    if (!defaultKeys.has(ending.epilogueKey)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_LOCALE_KEY",
        locale: bundle.manifest.defaultLocale,
        message: `Missing locale key "${ending.epilogueKey}" for ending "${ending.id}".`,
      });
    }
    const refs = collectPredicateRefs(ending.trigger);
    for (const flag of refs.flags) {
      addEntry(producerConsumerMap.flags, flag, "consumers", `ending:${ending.id}`);
    }
    for (const item of refs.items) {
      addEntry(producerConsumerMap.items, item, "consumers", `ending:${ending.id}`);
    }
  }

  // 3. Storylet checks + Producer/Consumer graph construction
  const allStorylets: Storylet[] = [
    ...bundle.globalChunk.globalStorylets,
    ...Object.values(bundle.chunks).flatMap((c) => c.storylets),
  ];

  for (const storylet of allStorylets) {
    if (!bgTags.has(storylet.bgTag)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "UNKNOWN_BG_TAG",
        storyletId: storylet.id,
        chunkId: storylet.chunkId,
        message: `Storylet "${storylet.id}" references unknown bgTag "${storylet.bgTag}".`,
      });
    }

    if (!defaultKeys.has(storylet.titleKey)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_LOCALE_KEY",
        storyletId: storylet.id,
        chunkId: storylet.chunkId,
        locale: bundle.manifest.defaultLocale,
        message: `Missing locale key "${storylet.titleKey}".`,
      });
    }
    if (!defaultKeys.has(storylet.bodyKey)) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_LOCALE_KEY",
        storyletId: storylet.id,
        chunkId: storylet.chunkId,
        locale: bundle.manifest.defaultLocale,
        message: `Missing locale key "${storylet.bodyKey}".`,
      });
    }

    const hasUnconditional = storylet.actions.some((a) => a.condition === undefined);
    if (!hasUnconditional) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "NO_UNCONDITIONAL_ACTION",
        storyletId: storylet.id,
        chunkId: storylet.chunkId,
        message: `Storylet "${storylet.id}" has no unconditional action.`,
      });
    }

    if (storylet.condition) {
      const refs = collectPredicateRefs(storylet.condition);
      for (const s of refs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_STAT",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" references unknown stat "${s}".`,
          });
        }
      }
      for (const a of refs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AXIS",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Storylet "${storylet.id}" references unknown axis "${a}".`,
          });
        }
      }
      for (const f of refs.flags) {
        addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
      }
      for (const item of refs.items) {
        addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
      }
    }

    for (const action of storylet.actions) {
      if (!defaultKeys.has(action.labelKey)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "MISSING_LOCALE_KEY",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          locale: bundle.manifest.defaultLocale,
          message: `Missing locale key "${action.labelKey}".`,
        });
      }
      if (!defaultKeys.has(action.outcomeTextKey)) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "MISSING_LOCALE_KEY",
          storyletId: storylet.id,
          chunkId: storylet.chunkId,
          locale: bundle.manifest.defaultLocale,
          message: `Missing locale key "${action.outcomeTextKey}".`,
        });
      }
      if (action.condition) {
        const refs = collectPredicateRefs(action.condition);
        for (const f of refs.flags) {
          addEntry(producerConsumerMap.flags, f, "consumers", storylet.id);
        }
        for (const item of refs.items) {
          addEntry(producerConsumerMap.items, item, "consumers", storylet.id);
        }
      }

      const eRefs = collectEffectRefs(action.effects);
      for (const s of eRefs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_STAT",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Action "${action.id}" references unknown stat "${s}".`,
          });
        }
      }
      for (const a of eRefs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AXIS",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            message: `Action "${action.id}" references unknown axis "${a}".`,
          });
        }
      }
      for (const f of eRefs.setFlags) {
        addEntry(producerConsumerMap.flags, f, "producers", storylet.id);
      }
      for (const item of eRefs.addItems) {
        addEntry(producerConsumerMap.items, item, "producers", storylet.id);
      }
      for (const m of eRefs.milestones) {
        if (!defaultKeys.has(m)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "MISSING_LOCALE_KEY",
            storyletId: storylet.id,
            chunkId: storylet.chunkId,
            locale: bundle.manifest.defaultLocale,
            message: `Missing locale key "${m}" for milestone.`,
          });
        }
      }
    }
  }

  // 3b. Validate optional avatar.moodRules predicates
  if (bundle.globalChunk.avatar) {
    for (let i = 0; i < bundle.globalChunk.avatar.moodRules.length; i++) {
      const rule = bundle.globalChunk.avatar.moodRules[i];
      if (!rule) continue;
      const refs = collectPredicateRefs(rule.condition);
      const consumerLabel = `avatar.moodRules[${i}]`;
      for (const s of refs.stats) {
        if (!statIds.has(s)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_STAT",
            message: `Avatar mood rule #${i} ("${rule.mood}") references unknown stat "${s}".`,
          });
        }
      }
      for (const a of refs.axes) {
        if (!axisIds.has(a)) {
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "UNKNOWN_AXIS",
            message: `Avatar mood rule #${i} ("${rule.mood}") references unknown axis "${a}".`,
          });
        }
      }
      for (const f of refs.flags) {
        addEntry(producerConsumerMap.flags, f, "consumers", consumerLabel);
      }
      for (const item of refs.items) {
        addEntry(producerConsumerMap.items, item, "consumers", consumerLabel);
      }
    }
  }

  // 4. Detect missing flag/item producers
  for (const [flag, entry] of Object.entries(producerConsumerMap.flags)) {
    if (entry.consumers.length > 0 && entry.producers.length === 0) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_FLAG_PRODUCER",
        message: `Flag "${flag}" is consumed by [${entry.consumers.join(", ")}] but never produced.`,
      });
    }
  }
  for (const [item, entry] of Object.entries(producerConsumerMap.items)) {
    if (entry.consumers.length > 0 && entry.producers.length === 0) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "MISSING_ITEM_PRODUCER",
        message: `Item "${item}" is consumed by [${entry.consumers.join(", ")}] but never produced.`,
      });
    }
  }

  // 4b. Flag lifecycle guards (clear_flag without producer / clearing terminal ending flag)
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

  // 4c. Reflective phase-transition beat checkpoint warning
  if (bundle.globalChunk.maxPhase >= 2 && !allStorylets.some((s) => s.isBeatCheckpoint === true)) {
    diagnostics.push({
      severity: "warning",
      tier: 2,
      code: "MISSING_PHASE_BEAT_CHECKPOINT",
      message: `Multi-phase world (maxPhase=${bundle.globalChunk.maxPhase}) has no storylet with isBeatCheckpoint=true.`,
    });
  }

  // 5. Check static reachability for secret endings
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

  const hasError = diagnostics.some((d) => d.severity === "error");
  return {
    valid: !hasError,
    diagnostics,
    producerConsumerMap,
    thinChunks,
    unreachableSecretEndingIds,
  };
}
