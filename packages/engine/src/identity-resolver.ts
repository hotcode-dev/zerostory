import type { IdentityPool, PersonaIndices, ResolvedPersonaView } from "@zerostory/schema";
import { SeededRNG } from "./rng.ts";

const PERSONA_SEED_XOR = 0x5f3759df;

export function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  const truncated = Math.trunc(index);
  if (truncated < 0) return 0;
  if (truncated >= length) return length - 1;
  return truncated;
}

export function pickLocalizedValue<T>(
  map: Record<string, T>,
  locale: string,
  defaultLocale: string,
): T | undefined {
  if (map[locale] !== undefined) return map[locale];
  if (map[defaultLocale] !== undefined) return map[defaultLocale];
  const firstKey = Object.keys(map)[0];
  return firstKey !== undefined ? map[firstKey] : undefined;
}

export function rollPersonaIndices(
  gameSeed: number,
  pool: IdentityPool,
  defaultLocale: string,
): PersonaIndices {
  const isolatedSeed = (gameSeed ^ PERSONA_SEED_XOR) >>> 0;
  const rng = new SeededRNG(isolatedSeed);

  const countryIndex =
    rng.pickWeighted(
      pool.countries.map((country, index) => ({
        item: index,
        weight: country.weight,
      })),
    ) ?? 0;

  const country = pool.countries[clampIndex(countryIndex, pool.countries.length)];
  const names = country
    ? (pickLocalizedValue(country.names, defaultLocale, defaultLocale) ?? [])
    : [];
  const cities = country
    ? (pickLocalizedValue(country.cities, defaultLocale, defaultLocale) ?? [])
    : [];
  const jobs = pickLocalizedValue(pool.jobs, defaultLocale, defaultLocale) ?? [];

  const nameIndex = names.length > 0 ? rng.nextInt(names.length) : 0;
  const cityIndex =
    cities.length > 0
      ? country?.cityWeights && country.cityWeights.length === cities.length
        ? (rng.pickWeighted(
            country.cityWeights.map((weight, index) => ({
              item: index,
              weight,
            })),
          ) ?? 0)
        : rng.nextInt(cities.length)
      : 0;
  const jobIndex =
    jobs.length > 0
      ? pool.jobWeights && pool.jobWeights.length === jobs.length
        ? (rng.pickWeighted(
            pool.jobWeights.map((weight, index) => ({
              item: index,
              weight,
            })),
          ) ?? 0)
        : rng.nextInt(jobs.length)
      : 0;

  return {
    countryIndex,
    nameIndex,
    cityIndex,
    jobIndex,
  };
}

function computeWeightPct(
  weights: ReadonlyArray<number> | undefined,
  index: number,
  totalCount: number,
): number | undefined {
  if (totalCount <= 0) return undefined;
  if (!weights || weights.length !== totalCount) {
    return Math.round((100 / totalCount) * 10) / 10;
  }
  const sum = weights.reduce((acc, w) => acc + (w > 0 ? w : 0), 0);
  const w = weights[clampIndex(index, weights.length)] ?? 0;
  if (sum <= 0 || w <= 0) return undefined;
  return Math.round((w / sum) * 100 * 10) / 10;
}

export function resolvePersonaView(
  indices: PersonaIndices,
  pool: IdentityPool,
  locale: string,
  defaultLocale: string,
  activeFlags?: ReadonlyArray<string>,
): ResolvedPersonaView {
  const countryEntry = pool.countries[clampIndex(indices.countryIndex, pool.countries.length)];
  const nameList = countryEntry
    ? (pickLocalizedValue(countryEntry.names, locale, defaultLocale) ?? [])
    : [];
  const displayName = nameList[clampIndex(indices.nameIndex, nameList.length)] ?? "";
  const country = countryEntry
    ? (pickLocalizedValue(countryEntry.labels, locale, defaultLocale) ?? "")
    : "";
  const cityList = countryEntry
    ? (pickLocalizedValue(countryEntry.cities, locale, defaultLocale) ?? [])
    : [];
  const clampedCityIndex = clampIndex(indices.cityIndex, cityList.length);
  const city = cityList[clampedCityIndex] ?? "";
  const jobList = pickLocalizedValue(pool.jobs, locale, defaultLocale) ?? [];

  let effectiveJobIndex = clampIndex(indices.jobIndex, jobList.length);
  if (activeFlags && pool.jobProfiles && pool.jobProfiles.length === jobList.length) {
    const flagSet = new Set(activeFlags);
    const rolledProfile = pool.jobProfiles[effectiveJobIndex];
    if (rolledProfile?.activeFlag && !flagSet.has(rolledProfile.activeFlag)) {
      const switchedIndex = pool.jobProfiles.findIndex(
        (profile) => profile.activeFlag !== undefined && flagSet.has(profile.activeFlag),
      );
      if (switchedIndex >= 0) {
        effectiveJobIndex = switchedIndex;
      }
    }
  }

  const job = jobList[effectiveJobIndex] ?? "";
  const profile = pool.jobProfiles?.[clampIndex(effectiveJobIndex, pool.jobProfiles.length)];
  const jobChancePct = computeWeightPct(pool.jobWeights, effectiveJobIndex, jobList.length);
  const cityChancePct = computeWeightPct(
    countryEntry?.cityWeights,
    clampedCityIndex,
    cityList.length,
  );
  const rarityLabel = profile?.rarityLabel
    ? pickLocalizedValue(profile.rarityLabel, locale, defaultLocale)
    : undefined;

  const subtitle = city && country ? `${city}, ${country}` : city || country;
  return {
    displayName,
    country,
    city,
    job,
    subtitle,
    badge: job,
    ...(profile?.id ? { jobId: profile.id } : {}),
    ...(jobChancePct !== undefined ? { jobChancePct } : {}),
    ...(cityChancePct !== undefined ? { cityChancePct } : {}),
    ...(rarityLabel ? { rarityLabel } : {}),
  };
}
