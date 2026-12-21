import type {
  AnyCharacterAssetManifest,
  CharacterAgeStage,
  CharacterAssetManifest,
  CharacterLayerRule,
  CharacterMood,
  CharacterResolvedState,
  CharacterRigAssetManifest,
  CharacterRigAssetPart,
  CharacterRigSlot,
  EndingCategory,
  GameState,
  GlobalCharacterConfig,
  ResolvedCharacterLayer,
} from "@zerostory/schema";
import { evaluatePredicate } from "./predicate-eval.ts";
import { SeededRNG } from "./rng.ts";

export function deriveCharacterSeed(gameSeed: number): number {
  return (gameSeed ^ 0x41564154) >>> 0;
}

export function resolveCharacterState(
  state: GameState,
  config: GlobalCharacterConfig,
  endingCategory?: EndingCategory,
): CharacterResolvedState {
  const seed = deriveCharacterSeed(state.seed);
  const mood = resolveCharacterMood(state, config, endingCategory);
  const ageStage = resolveCharacterAgeStage(state, config);
  return { seed, mood, ageStage };
}

export function resolveCharacterAssetPath(
  characterState: CharacterResolvedState,
  manifest: CharacterAssetManifest,
  variantIndex?: number,
): string | null {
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
    if (entry) return entry.path;
  }
  return null;
}

export function resolveCharacterRig(
  state: GameState,
  config: GlobalCharacterConfig,
  manifest: AnyCharacterAssetManifest,
  endingCategory?: EndingCategory,
): ResolvedCharacterLayer[] {
  if (manifest.schemaVersion !== 2) {
    const charState = resolveCharacterState(state, config, endingCategory);
    const path = resolveCharacterAssetPath(charState, manifest);
    if (!path) return [];
    const entry = Object.values(manifest.entries).find((e) => e.path === path);
    return [
      {
        slotId: "portrait",
        partId: "default",
        path,
        x: 0,
        y: 0,
        z: 0,
        pixelated: entry?.pixelated ?? false,
      },
    ];
  }

  return resolveRigV2(state, config, manifest);
}

function resolveRigV2(
  state: GameState,
  config: GlobalCharacterConfig,
  manifest: CharacterRigAssetManifest,
): ResolvedCharacterLayer[] {
  const rng = new SeededRNG(deriveCharacterSeed(state.seed));
  const baseParts = new Map<string, CharacterRigAssetPart>();

  for (const slot of manifest.slots) {
    const slotParts = manifest.parts[slot.id] ?? [];
    if (!slot.optional && slotParts.length > 0) {
      const idx = rng.nextInt(slotParts.length);
      const picked = slotParts[idx];
      if (picked) baseParts.set(slot.id, picked);
    }
  }

  const rules = (config.rules ?? [])
    .map((rule, index) => ({ rule, index }))
    .filter(({ rule }) => evaluatePredicate(rule.condition, state));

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
      });
    }
  }

  return layers;
}

function resolveCharacterMood(
  state: GameState,
  config: GlobalCharacterConfig,
  endingCategory?: EndingCategory,
): CharacterMood {
  if (endingCategory === "death") {
    return "dead";
  }
  if (endingCategory === "rescue" || endingCategory === "secret") {
    return "triumphant";
  }

  const ordered = config.moodRules
    .map((rule, index) => ({ rule, index }))
    .sort((a, b) => b.rule.priority - a.rule.priority || a.index - b.index);

  for (const { rule } of ordered) {
    if (evaluatePredicate(rule.condition, state)) {
      return rule.mood;
    }
  }

  return config.defaultMood;
}

function resolveCharacterAgeStage(
  state: GameState,
  config: GlobalCharacterConfig,
): CharacterAgeStage {
  const ageStages = config.ageStages;
  if (!ageStages || ageStages.length === 0) {
    return "adult";
  }

  const ordered = [...ageStages].sort((a, b) => a.minPhase - b.minPhase);
  let matched: CharacterAgeStage | null = null;
  for (const rule of ordered) {
    if (rule.minPhase <= state.phase) {
      matched = rule.stage;
    } else {
      break;
    }
  }

  return matched ?? ordered[0]?.stage ?? "adult";
}
