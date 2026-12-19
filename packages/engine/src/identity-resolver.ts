import type { IdentityPool, PersonaIndices, ResolvedPersonaView } from "@zerostory/schema";
import { SeededRNG } from "./rng.ts";

const PERSONA_SEED_XOR = 0x5f3759df;

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  const truncated = Math.trunc(index);
  if (truncated < 0) return 0;
  if (truncated >= length) return length - 1;
  return truncated;
}

function pickLocalizedValue<T>(map: Record<string, T>, locale: string): T | undefined {
  if (map[locale] !== undefined) return map[locale];
  if (map.en !== undefined) return map.en;
  const firstKey = Object.keys(map)[0];
  return firstKey !== undefined ? map[firstKey] : undefined;
}

export function rollPersonaIndices(gameSeed: number, pool: IdentityPool): PersonaIndices {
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
  const enNames = country ? (pickLocalizedValue(country.names, "en") ?? []) : [];
  const enCities = country ? (pickLocalizedValue(country.cities, "en") ?? []) : [];
  const enJobs = pickLocalizedValue(pool.jobs, "en") ?? [];

  const nameIndex = enNames.length > 0 ? rng.nextInt(enNames.length) : 0;
  const cityIndex = enCities.length > 0 ? rng.nextInt(enCities.length) : 0;
  const jobIndex = enJobs.length > 0 ? rng.nextInt(enJobs.length) : 0;

  return {
    countryIndex,
    nameIndex,
    cityIndex,
    jobIndex,
  };
}

export function resolvePersonaView(
  indices: PersonaIndices,
  pool: IdentityPool,
  locale: string,
): ResolvedPersonaView {
  const countryEntry = pool.countries[clampIndex(indices.countryIndex, pool.countries.length)];
  const nameList = countryEntry ? (pickLocalizedValue(countryEntry.names, locale) ?? []) : [];
  const displayName = nameList[clampIndex(indices.nameIndex, nameList.length)] ?? "";
  const country = countryEntry ? (pickLocalizedValue(countryEntry.labels, locale) ?? "") : "";
  const cityList = countryEntry ? (pickLocalizedValue(countryEntry.cities, locale) ?? []) : [];
  const city = cityList[clampIndex(indices.cityIndex, cityList.length)] ?? "";
  const jobList = pickLocalizedValue(pool.jobs, locale) ?? [];
  const job = jobList[clampIndex(indices.jobIndex, jobList.length)] ?? "";

  const subtitle = city && country ? `${city}, ${country}` : city || country;
  return {
    displayName,
    country,
    city,
    job,
    subtitle,
    badge: job,
  };
}
