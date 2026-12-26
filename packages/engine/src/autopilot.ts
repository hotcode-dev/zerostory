import type { Effect, GameState, GlobalChunk, Storylet } from "@zerostory/schema";
import { evaluatePredicate } from "./predicate-eval.ts";
import { fnv1a32 } from "./state-store.ts";

export type AutopilotPersonality = "balanced" | "cautious" | "reckless" | "greedy";

export const AUTOPILOT_PERSONALITIES: ReadonlyArray<AutopilotPersonality> = [
  "balanced",
  "cautious",
  "reckless",
  "greedy",
];

function scoreEffect(
  effect: Effect,
  state: GameState,
  globalChunk: GlobalChunk,
  personality: AutopilotPersonality,
): number {
  switch (effect.op) {
    case "stat_delta": {
      const def = globalChunk.stats.find((s) => s.id === effect.stat);
      if (!def) return 0;
      const isCurrency = def.displayMode === "value" || def.max === undefined;
      const current = state.stats[effect.stat] ?? def.initial;
      const isHealthLike =
        effect.stat === globalChunk.age?.mortality?.healthStatId || effect.stat === "health";
      const isDangerHigh =
        effect.stat.includes("paradox") ||
        effect.stat.includes("stress") ||
        effect.stat.includes("heat") ||
        effect.stat.includes("risk");
      const normalized = isCurrency ? effect.delta / 15 : effect.delta;
      const signed = isDangerHigh ? -normalized : normalized;

      if (personality === "cautious") {
        if (isHealthLike) {
          return current < 45 ? signed * 3.0 : signed * 1.8;
        }
        if (isDangerHigh) return signed * 2.2;
        return signed * 0.9;
      }
      if (personality === "greedy") {
        if (isCurrency) return signed * 3.2;
        if (isHealthLike && current < 25) return signed * 2.0;
        return signed * 0.7;
      }
      if (personality === "reckless") {
        if (isDangerHigh) return Math.abs(normalized) * 0.6;
        return signed * 1.1 + Math.abs(normalized) * 0.4;
      }
      // balanced
      if (isHealthLike && current < 35) return signed * 2.4;
      return signed * 1.2;
    }
    case "add_milestone":
      return personality === "reckless" ? 16 : 10;
    case "add_item":
      return personality === "greedy" ? 12 : 6;
    case "age_delta":
      return personality === "cautious" ? -effect.delta * 4 : -effect.delta * 1.5;
    case "npc_delta":
      return effect.affinityDelta * (personality === "balanced" ? 1.0 : 0.6);
    case "set_flag":
      return personality === "reckless" ? 3 : 1.5;
    case "axis_delta":
      return personality === "reckless" ? Math.abs(effect.delta) * 1.2 : 0.5;
    default:
      return 0;
  }
}

export function chooseAutopilotAction(
  storylet: Storylet,
  state: GameState,
  globalChunk: GlobalChunk,
  personality: AutopilotPersonality,
  salt = 0,
): string | null {
  const eligible = storylet.actions.filter(
    (action) => !action.condition || evaluatePredicate(action.condition, state),
  );
  if (eligible.length === 0) return null;
  if (eligible.length === 1) return eligible[0]?.id ?? null;

  let bestId = eligible[0]?.id ?? null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const action of eligible) {
    let score = 0;
    for (const effect of action.effects) {
      score += scoreEffect(effect, state, globalChunk, personality);
    }
    // Deterministic micro-jitter keyed by seed + turn + actionId so ties break reproducibly
    const jitterHash = fnv1a32(
      `${state.seed}:${state.turn}:${storylet.id}:${action.id}:${personality}:${salt}`,
    );
    const jitterSpan = personality === "reckless" ? 12 : 2.5;
    const jitter = ((jitterHash % 1000) / 1000 - 0.5) * jitterSpan;
    const total = score + jitter;
    if (total > bestScore) {
      bestScore = total;
      bestId = action.id;
    }
  }

  return bestId;
}
