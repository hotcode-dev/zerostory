import type {
  AnyCharacterAssetManifest,
  CharacterAgeStage,
  CharacterAssetManifest,
  CharacterMood,
  CharacterResolvedState,
  CharacterRigAssetManifest,
  CharacterRigAssetPart,
  CharacterRigSlot,
  EndingCategory,
  GameState,
  GlobalCharacterConfig,
  NpcRecord,
  NpcTemplate,
  ResolvedCharacterLayer,
} from "@zerostory/schema";
import { type PredicateEvalContext, evaluatePredicate } from "./predicate-eval.ts";
import { SeededRNG } from "./rng.ts";

export interface ResolveCharacterOptions {
  endingCategory?: EndingCategory;
  npc?: NpcRecord;
  template?: Pick<NpcTemplate, "initialAgeOffset" | "slotOverrides">;
}

function normalizeOptions(
  endingCategoryOrOpts?: EndingCategory | ResolveCharacterOptions,
): ResolveCharacterOptions {
  if (!endingCategoryOrOpts) return {};
  if (typeof endingCategoryOrOpts === "string") {
    return { endingCategory: endingCategoryOrOpts };
  }
  return endingCategoryOrOpts;
}

export function deriveCharacterSeed(gameSeed: number): number {
  return (gameSeed ^ 0x41564154) >>> 0;
}

export function deriveNpcCharacterSeed(gameSeed: number, npcId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < npcId.length; i++) {
    hash ^= npcId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (gameSeed ^ 0x4e504352 ^ hash) >>> 0;
}

export function computeNpcEffectivePhase(
  statePhase: number,
  npc: Pick<NpcRecord, "joinedPhase">,
  initialAgeOffset?: number,
): number {
  return Math.max(1, statePhase - npc.joinedPhase + 1 + (initialAgeOffset ?? 0));
}

export function resolveCharacterState(
  state: GameState,
  config: GlobalCharacterConfig,
  endingCategoryOrOpts?: EndingCategory | ResolveCharacterOptions,
): CharacterResolvedState {
  const opts = normalizeOptions(endingCategoryOrOpts);
  const seed = opts.npc
    ? deriveNpcCharacterSeed(state.seed, opts.npc.id)
    : deriveCharacterSeed(state.seed);
  const effectivePhase = opts.npc
    ? computeNpcEffectivePhase(state.phase, opts.npc, opts.template?.initialAgeOffset)
    : state.phase;
  const evalCtx: PredicateEvalContext | undefined = opts.npc
    ? { selfNpcId: opts.npc.id, phaseOverride: effectivePhase }
    : undefined;
  const mood = resolveCharacterMood(state, config, opts, evalCtx);
  const ageStage = resolveCharacterAgeStage(state, effectivePhase, config, Boolean(opts.npc));
  return { seed, mood, ageStage };
}

function resolveCharacterAssetEntry(
  characterState: CharacterResolvedState,
  manifest: CharacterAssetManifest,
  variantIndex?: number,
) {
  const entries = manifest.entries;
  const candidates: string[] = [];
  if (variantIndex !== undefined) {
    candidates.push(`v${variantIndex}_${characterState.ageStage}_${characterState.mood}`);
    candidates.push(`v${variantIndex}_${characterState.mood}`);
  }
  candidates.push(`${characterState.ageStage}_${characterState.mood}`);
  candidates.push(characterState.ageStage);
  candidates.push(characterState.mood);
  candidates.push("default");

  for (const key of candidates) {
    const entry = entries[key];
    if (entry) return entry;
  }
  return null;
}

export function resolveCharacterAssetPath(
  characterState: CharacterResolvedState,
  manifest: CharacterAssetManifest,
  variantIndex?: number,
): string | null {
  return resolveCharacterAssetEntry(characterState, manifest, variantIndex)?.path ?? null;
}

export function resolveCharacterRig(
  state: GameState,
  config: GlobalCharacterConfig,
  manifest: AnyCharacterAssetManifest,
  endingCategoryOrOpts?: EndingCategory | ResolveCharacterOptions,
): ResolvedCharacterLayer[] {
  const opts = normalizeOptions(endingCategoryOrOpts);
  if (manifest.schemaVersion !== 2) {
    const charState = resolveCharacterState(state, config, opts);
    const entry = resolveCharacterAssetEntry(charState, manifest);
    if (!entry) return [];
    return [
      {
        slotId: "portrait",
        partId: "default",
        path: entry.path,
        x: 0,
        y: 0,
        z: 0,
        pixelated: entry.pixelated ?? false,
        ...(entry.sha256 ? { sha256: entry.sha256 } : {}),
      },
    ];
  }

  return resolveRigV2(state, config, manifest, opts);
}

function resolveRigV2(
  state: GameState,
  config: GlobalCharacterConfig,
  manifest: CharacterRigAssetManifest,
  opts: ResolveCharacterOptions = {},
): ResolvedCharacterLayer[] {
  const seed = opts.npc
    ? deriveNpcCharacterSeed(state.seed, opts.npc.id)
    : deriveCharacterSeed(state.seed);
  const rng = new SeededRNG(seed);
  const baseParts = new Map<string, CharacterRigAssetPart>();

  for (const slot of manifest.slots) {
    const slotParts = manifest.parts[slot.id] ?? [];
    if (!slot.optional && slotParts.length > 0) {
      const idx = rng.nextInt(slotParts.length);
      const picked = slotParts[idx];
      if (picked) baseParts.set(slot.id, picked);
    }
  }

  if (opts.template?.slotOverrides) {
    for (const [slotId, partId] of Object.entries(opts.template.slotOverrides)) {
      const slotParts = manifest.parts[slotId] ?? [];
      const found = slotParts.find((p) => p.id === partId);
      if (found) {
        baseParts.set(slotId, found);
      }
    }
  }

  const evalCtx: PredicateEvalContext | undefined = opts.npc
    ? {
        selfNpcId: opts.npc.id,
        phaseOverride: computeNpcEffectivePhase(
          state.phase,
          opts.npc,
          opts.template?.initialAgeOffset,
        ),
      }
    : undefined;

  const rules = (config.rules ?? [])
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => evaluatePredicate(rule.condition, state, evalCtx));

  // Descending priority with declaration-index tie-breaker
  const descRules = [...rules].sort(
    (a, b) => b.rule.priority - a.rule.priority || a.index - b.index,
  );
  // Ascending priority for stacked overlays so higher-priority rules draw on top
  const ascRules = [...rules].sort(
    (a, b) => a.rule.priority - b.rule.priority || a.index - b.index,
  );

  const slotMap = new Map<string, CharacterRigSlot>(manifest.slots.map((s) => [s.id, s]));
  const resolvedBySlot = new Map<
    string,
    Array<{ part: CharacterRigAssetPart; variant?: string }>
  >();

  for (const slot of manifest.slots) {
    const slotRulesDesc = descRules.filter((r) => r.rule.slot === slot.id);
    const slotParts = manifest.parts[slot.id] ?? [];
    const partLookup = new Map(slotParts.map((p) => [p.id, p]));

    if (slot.stack) {
      const slotRulesAsc = ascRules.filter((r) => r.rule.slot === slot.id);
      const seen = new Set<string>();
      const stacked: Array<{ part: CharacterRigAssetPart; variant?: string }> = [];
      for (const { rule } of slotRulesAsc) {
        if (rule.hide || !rule.part || seen.has(rule.part)) continue;
        const found = partLookup.get(rule.part);
        if (found) {
          seen.add(rule.part);
          stacked.push({ part: found, variant: rule.variant });
        }
      }
      if (stacked.length > 0) {
        resolvedBySlot.set(slot.id, stacked);
      }
      continue;
    }

    // Non-stacked: field-level cascading (hide > part / variant independently)
    const suppressed = slotRulesDesc.some((r) => r.rule.hide === true);
    if (suppressed) continue;

    const partRule = slotRulesDesc.find((r) => r.rule.part !== undefined);
    const variantRule = slotRulesDesc.find((r) => r.rule.variant !== undefined);

    const chosenPart = partRule?.rule.part
      ? (partLookup.get(partRule.rule.part) ?? baseParts.get(slot.id))
      : baseParts.get(slot.id);

    if (!chosenPart) continue;
    resolvedBySlot.set(slot.id, [{ part: chosenPart, variant: variantRule?.rule.variant }]);
  }

  // Compute cumulative anchor offsets along anchorFrom chains
  const offsetCache = new Map<string, [number, number] | null>();
  const visiting = new Set<string>();

  function getSlotOffset(slotId: string): [number, number] | null {
    if (offsetCache.has(slotId)) return offsetCache.get(slotId) ?? null;
    if (visiting.has(slotId)) return null;
    visiting.add(slotId);

    const slot = slotMap.get(slotId);
    const items = resolvedBySlot.get(slotId);
    if (!slot || !items || items.length === 0) {
      visiting.delete(slotId);
      offsetCache.set(slotId, null);
      return null;
    }

    let offset: [number, number] = [0, 0];
    if (slot.anchorFrom) {
      const parentOffset = getSlotOffset(slot.anchorFrom);
      const parentItems = resolvedBySlot.get(slot.anchorFrom);
      const parentPart = parentItems?.[0]?.part;
      if (!parentOffset || !parentPart) {
        visiting.delete(slotId);
        offsetCache.set(slotId, null);
        return null;
      }
      const anchor = parentPart.anchors?.[slotId] ?? [0, 0];
      offset = [parentOffset[0] + anchor[0], parentOffset[1] + anchor[1]];
    }

    visiting.delete(slotId);
    offsetCache.set(slotId, offset);
    return offset;
  }

  const layers: ResolvedCharacterLayer[] = [];
  const sortedSlots = [...manifest.slots].sort((a, b) => a.z - b.z);

  for (const slot of sortedSlots) {
    const items = resolvedBySlot.get(slot.id);
    if (!items || items.length === 0) continue;
    const offset = getSlotOffset(slot.id);
    if (!offset) continue;

    for (const { part, variant } of items) {
      const asset = (variant ? part.variants?.[variant] : undefined) ?? part.asset;
      layers.push({
        slotId: slot.id,
        partId: part.id,
        path: asset.path,
        x: offset[0],
        y: offset[1],
        z: slot.z,
        pixelated: asset.pixelated,
        ...(asset.sha256 ? { sha256: asset.sha256 } : {}),
      });
    }
  }

  return layers;
}

function resolveCharacterMood(
  state: GameState,
  config: GlobalCharacterConfig,
  opts: ResolveCharacterOptions,
  evalCtx?: PredicateEvalContext,
): CharacterMood {
  if (opts.npc?.status === "deceased") {
    return "dead";
  }
  if (!opts.npc) {
    if (opts.endingCategory === "death") {
      return "dead";
    }
    if (opts.endingCategory === "rescue" || opts.endingCategory === "secret") {
      return "triumphant";
    }
  }

  const ordered = config.moodRules
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => b.rule.priority - a.rule.priority || a.index - b.index);

  for (const { rule } of ordered) {
    if (evaluatePredicate(rule.condition, state, evalCtx)) {
      return rule.mood;
    }
  }

  return config.defaultMood;
}

function resolveCharacterAgeStage(
  state: GameState,
  effectivePhase: number,
  config: GlobalCharacterConfig,
  isNpc = false,
): CharacterAgeStage {
  const ageStages = config.ageStages;
  if (!ageStages || ageStages.length === 0) {
    return "adult";
  }

  const useAge =
    !isNpc && state.age !== undefined && ageStages.every((rule) => rule.minAge !== undefined);

  if (useAge && state.age !== undefined) {
    const ordered = [...ageStages].sort((a, b) => (a.minAge ?? 0) - (b.minAge ?? 0));
    let matched: CharacterAgeStage | null = null;
    for (const rule of ordered) {
      if ((rule.minAge ?? 0) <= state.age) {
        matched = rule.stage;
      } else {
        break;
      }
    }
    return matched ?? ordered[0]?.stage ?? "adult";
  }

  const ordered = [...ageStages].sort((a, b) => (a.minPhase ?? 1) - (b.minPhase ?? 1));
  let matched: CharacterAgeStage | null = null;
  for (const rule of ordered) {
    if ((rule.minPhase ?? 1) <= effectivePhase) {
      matched = rule.stage;
    } else {
      break;
    }
  }

  return matched ?? ordered[0]?.stage ?? "adult";
}
