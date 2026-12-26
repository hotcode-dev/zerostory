import type { AgeConfig, GameState, GlobalChunk } from "@zerostory/schema";

function hashFnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function clampAge(age: number, config: AgeConfig): number {
  const truncated = Math.trunc(age);
  if (truncated < config.minAge) return config.minAge;
  if (truncated > config.maxAge) return config.maxAge;
  return truncated;
}

export function rollInitialAge(seed: number, config: AgeConfig): number {
  const [lo, hi] = config.startAgeRange;
  const span = hi - lo + 1;
  const rolled = span > 0 ? lo + (hashFnv1a32(`${seed | 0}:age`) % span) : lo;
  return clampAge(rolled, config);
}

export function computeMortalityChance(state: GameState, config?: AgeConfig): number {
  const mortality = config?.mortality;
  if (!mortality || state.age === undefined || state.age < mortality.startAge) {
    return 0;
  }

  const yearsOver = state.age - mortality.startAge;
  let chance = mortality.baseChancePerTick + yearsOver * mortality.perYearSlope;

  if (mortality.healthStatId !== undefined) {
    const health = state.stats[mortality.healthStatId];
    if (health !== undefined) {
      const lowTh = mortality.lowHealthThreshold;
      const highTh = mortality.highHealthThreshold;
      const lowMult = mortality.lowHealthMultiplier;
      const highMult = mortality.highHealthMultiplier;

      if (highTh !== undefined && health >= highTh) {
        chance *= highMult;
      } else if (lowTh !== undefined && health <= lowTh) {
        chance *= lowMult;
      } else if (lowTh !== undefined && highTh !== undefined && highTh > lowTh) {
        const t = (health - lowTh) / (highTh - lowTh);
        const mult = lowMult + t * (highMult - lowMult);
        chance *= mult;
      }
    }
  }

  if (chance <= 0) return 0;
  return Math.min(mortality.maxChancePerTick, chance);
}

export function rollNaturalMortality(
  state: GameState,
  globalChunk: GlobalChunk,
  ticksAdvanced: number,
): string | undefined {
  if (ticksAdvanced <= 0 || state.mortalityEndingId !== undefined) {
    return undefined;
  }
  const ageConfig = globalChunk.age;
  const mortality = ageConfig?.mortality;
  if (!ageConfig || !mortality || state.age === undefined || state.age < mortality.startAge) {
    return undefined;
  }
  const chance = computeMortalityChance(state, ageConfig);
  if (chance <= 0) {
    return undefined;
  }

  const key = `${state.seed}:mortality:${state.phase}:${state.tick}:${state.turn}:${state.focusTicks ?? 0}:${state.age}`;
  const roll = hashFnv1a32(key) / 4294967296;
  return roll < chance ? mortality.endingId : undefined;
}
