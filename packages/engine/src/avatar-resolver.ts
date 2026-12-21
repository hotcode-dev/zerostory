import type {
  AvatarAgeStage,
  AvatarAssetManifest,
  AvatarMood,
  AvatarResolvedState,
  EndingCategory,
  GameState,
  GlobalAvatarConfig,
} from "@zerostory/schema";
import { evaluatePredicate } from "./predicate-eval.ts";

export function deriveAvatarSeed(gameSeed: number): number {
  return (gameSeed ^ 0x41564154) >>> 0;
}

export function resolveAvatarState(
  state: GameState,
  config: GlobalAvatarConfig,
  endingCategory?: EndingCategory,
): AvatarResolvedState {
  const seed = deriveAvatarSeed(state.seed);
  const mood = resolveAvatarMood(state, config, endingCategory);
  const ageStage = resolveAvatarAgeStage(state, config);
  return { seed, mood, ageStage };
}

export function resolveAvatarAssetPath(
  avatarState: AvatarResolvedState,
  manifest: AvatarAssetManifest,
  variantIndex?: number,
): string | null {
  const entries = manifest.entries;
  const candidates: string[] = [];
  if (variantIndex !== undefined) {
    candidates.push(`v${variantIndex}_${avatarState.ageStage}_${avatarState.mood}`);
    candidates.push(`v${variantIndex}_${avatarState.mood}`);
  }
  candidates.push(`${avatarState.ageStage}_${avatarState.mood}`);
  candidates.push(avatarState.ageStage);
  candidates.push(avatarState.mood);
  candidates.push("default");

  for (const key of candidates) {
    const entry = entries[key];
    if (entry) return entry.path;
  }
  return null;
}

function resolveAvatarMood(
  state: GameState,
  config: GlobalAvatarConfig,
  endingCategory?: EndingCategory,
): AvatarMood {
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

function resolveAvatarAgeStage(state: GameState, config: GlobalAvatarConfig): AvatarAgeStage {
  const ageStages = config.ageStages;
  if (!ageStages || ageStages.length === 0) {
    return "adult";
  }

  const ordered = [...ageStages].sort((a, b) => a.minPhase - b.minPhase);
  let matched: AvatarAgeStage | null = null;
  for (const rule of ordered) {
    if (rule.minPhase <= state.phase) {
      matched = rule.stage;
    } else {
      break;
    }
  }

  return matched ?? ordered[0]?.stage ?? "adult";
}
