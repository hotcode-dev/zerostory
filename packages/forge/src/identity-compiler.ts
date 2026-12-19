import { gzipSync } from "node:zlib";
import { allFakers } from "@faker-js/faker";
import {
  IDENTITY_COUNTRY_CODES,
  type IdentityCountryCode,
  type IdentityPool,
  type IdentityPoolCountry,
  IdentityPoolSchema,
  type WorldRecipe,
} from "@zerostory/schema";

export const MAX_IDENTITY_POOL_GZIP_BYTES = 25 * 1024;
const NAMES_PER_COUNTRY = 12;
const CITIES_PER_COUNTRY = 6;
const JOBS_COUNT = 30;
const MAX_SAMPLE_ATTEMPTS = 64;

type FakerLocaleKey = keyof typeof allFakers;

interface CountryCatalogEntry {
  fakerLocale: FakerLocaleKey;
  populationWeight: number;
}

const COUNTRY_CATALOG: Record<IdentityCountryCode, CountryCatalogEntry> = {
  TH: { fakerLocale: "th", populationWeight: 72 },
  JP: { fakerLocale: "ja", populationWeight: 124 },
  KR: { fakerLocale: "ko", populationWeight: 52 },
  CN: { fakerLocale: "zh_CN", populationWeight: 1410 },
  IN: { fakerLocale: "en_IN", populationWeight: 1440 },
  ID: { fakerLocale: "id_ID", populationWeight: 280 },
  VN: { fakerLocale: "vi", populationWeight: 100 },
  PH: { fakerLocale: "en", populationWeight: 118 },
  US: { fakerLocale: "en_US", populationWeight: 340 },
  GB: { fakerLocale: "en_GB", populationWeight: 68 },
  CA: { fakerLocale: "en_CA", populationWeight: 40 },
  AU: { fakerLocale: "en_AU", populationWeight: 27 },
  DE: { fakerLocale: "de", populationWeight: 84 },
  FR: { fakerLocale: "fr", populationWeight: 68 },
  IT: { fakerLocale: "it", populationWeight: 59 },
  ES: { fakerLocale: "es", populationWeight: 48 },
  BR: { fakerLocale: "pt_BR", populationWeight: 216 },
  MX: { fakerLocale: "es_MX", populationWeight: 129 },
  NG: { fakerLocale: "en_NG", populationWeight: 229 },
  EG: { fakerLocale: "ar", populationWeight: 114 },
  TR: { fakerLocale: "tr", populationWeight: 86 },
  PL: { fakerLocale: "pl", populationWeight: 38 },
  NL: { fakerLocale: "nl", populationWeight: 18 },
  SE: { fakerLocale: "sv", populationWeight: 11 },
};

function hashSlugToSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function truncateChars(value: string, maxChars: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  const chars = Array.from(cleaned);
  if (chars.length <= maxChars) return cleaned;
  return chars.slice(0, maxChars).join("").trim();
}

function resolveFakerForLocale(locale: string): (typeof allFakers)[FakerLocaleKey] {
  const normalized = locale.replace("-", "_");
  if (normalized in allFakers) {
    return allFakers[normalized as FakerLocaleKey];
  }
  const base = normalized.split("_")[0] ?? "en";
  if (base in allFakers) {
    return allFakers[base as FakerLocaleKey];
  }
  return allFakers.en;
}

function sampleUniqueCapped(
  count: number,
  maxChars: number,
  generator: () => string,
  fallbackPrefix: string,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];

  for (let slot = 0; slot < count; slot++) {
    let picked: string | null = null;
    for (let attempt = 0; attempt < MAX_SAMPLE_ATTEMPTS; attempt++) {
      const candidate = generator().replace(/\s+/g, " ").trim();
      const len = Array.from(candidate).length;
      if (len >= 1 && len <= maxChars && !seen.has(candidate)) {
        picked = candidate;
        break;
      }
    }
    if (picked === null) {
      const truncated = truncateChars(generator(), maxChars);
      picked =
        truncated.length > 0 && !seen.has(truncated)
          ? truncated
          : truncateChars(`${fallbackPrefix} ${slot + 1}`, maxChars);
    }
    seen.add(picked);
    out.push(picked);
  }

  return out;
}

function getCountryLabel(code: IdentityCountryCode, locale: string): string {
  try {
    const displayNames = new Intl.DisplayNames([locale], { type: "region" });
    const label = displayNames.of(code);
    if (label && label.trim().length > 0) {
      return truncateChars(label, 22);
    }
  } catch {
    // Fallback to code if Intl.DisplayNames rejects a custom locale tag
  }
  return code;
}

export function compileIdentityPool(recipe: WorldRecipe): IdentityPool {
  const config = recipe.identity;
  if (!config) {
    throw new Error("compileIdentityPool requires recipe.identity to be defined");
  }

  const targetLocales = Array.from(new Set(["en", ...recipe.locales]));
  const selectedCodes: ReadonlyArray<IdentityCountryCode> =
    config.countries && config.countries.length > 0 ? config.countries : IDENTITY_COUNTRY_CODES;

  const baseSeed = hashSlugToSeed(recipe.slug);
  const countries: IdentityPoolCountry[] = [];

  for (let cIdx = 0; cIdx < selectedCodes.length; cIdx++) {
    const code = selectedCodes[cIdx] as IdentityCountryCode;
    const entry = COUNTRY_CATALOG[code];
    const weight = config.weighting === "uniform" ? 1 : entry.populationWeight;

    const labels: Record<string, string> = {};
    for (const locale of targetLocales) {
      labels[locale] = getCountryLabel(code, locale);
    }

    const names: Record<string, string[]> = {};
    for (let lIdx = 0; lIdx < targetLocales.length; lIdx++) {
      const locale = targetLocales[lIdx] as string;
      const localeFaker = resolveFakerForLocale(locale);
      localeFaker.seed((baseSeed + cIdx * 977 + lIdx * 4099 + 13) >>> 0);
      names[locale] = sampleUniqueCapped(
        NAMES_PER_COUNTRY,
        24,
        () => `${localeFaker.person.firstName()} ${localeFaker.person.lastName()}`,
        `Traveler ${code}`,
      );
    }

    const cities: Record<string, string[]> = {};
    for (let lIdx = 0; lIdx < targetLocales.length; lIdx++) {
      const locale = targetLocales[lIdx] as string;
      const localeFaker = resolveFakerForLocale(locale);
      localeFaker.seed((baseSeed + cIdx * 1301 + lIdx * 3571 + 29) >>> 0);
      cities[locale] = sampleUniqueCapped(
        CITIES_PER_COUNTRY,
        20,
        () => localeFaker.location.city(),
        `City ${code}`,
      );
    }

    countries.push({
      code,
      weight,
      labels,
      names,
      cities,
    });
  }

  const jobs: Record<string, string[]> = {};
  for (let lIdx = 0; lIdx < targetLocales.length; lIdx++) {
    const locale = targetLocales[lIdx] as string;
    const localeFaker = resolveFakerForLocale(locale);
    localeFaker.seed((baseSeed + lIdx * 7919 + 101) >>> 0);
    jobs[locale] = sampleUniqueCapped(
      JOBS_COUNT,
      24,
      () => {
        const title = localeFaker.person.jobTitle();
        return Array.from(title).length <= 24 ? title : localeFaker.person.jobType();
      },
      "Specialist",
    );
  }

  const pool = IdentityPoolSchema.parse({
    schemaVersion: 1,
    countries,
    jobs,
  });

  const gzipBytes = gzipSync(Buffer.from(JSON.stringify(pool), "utf8")).byteLength;
  if (gzipBytes > MAX_IDENTITY_POOL_GZIP_BYTES) {
    throw new Error(
      `Compiled identity-pool.json gzipped size (${gzipBytes} bytes) exceeds ${MAX_IDENTITY_POOL_GZIP_BYTES} byte ceiling`,
    );
  }

  return pool;
}
