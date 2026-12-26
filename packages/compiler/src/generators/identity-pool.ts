import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  IDENTITY_COUNTRY_CODES,
  type IdentityCountryCode,
  type IdentityPool,
  type IdentityPoolCountry,
  IdentityPoolSchema,
  type WorldSourceConfig,
} from "@zerostory/schema";
import { confinePath, writeFileAtomic } from "../fs-security.ts";
import { OptionalDependencyError } from "./dicebear-characters.ts";

export const MAX_IDENTITY_POOL_GZIP_BYTES = 25 * 1024;
const NAMES_PER_COUNTRY = 12;
const CITIES_PER_COUNTRY = 6;
const JOBS_COUNT = 30;
const MAX_SAMPLE_ATTEMPTS = 64;

interface CityEntry {
  en: string;
  th: string;
}

interface CountryCatalogEntry {
  populationWeight: number;
  cities: ReadonlyArray<CityEntry>;
}

const COUNTRY_CATALOG: Record<IdentityCountryCode, CountryCatalogEntry> = {
  TH: {
    populationWeight: 72,
    cities: [
      { en: "Bangkok", th: "กรุงเทพฯ" },
      { en: "Chiang Mai", th: "เชียงใหม่" },
      { en: "Phuket", th: "ภูเก็ต" },
      { en: "Pattaya", th: "พัทยา" },
      { en: "Khon Kaen", th: "ขอนแก่น" },
      { en: "Hat Yai", th: "หาดใหญ่" },
    ],
  },
  JP: {
    populationWeight: 124,
    cities: [
      { en: "Tokyo", th: "โตเกียว" },
      { en: "Osaka", th: "โอซากะ" },
      { en: "Kyoto", th: "เกียวโต" },
      { en: "Sapporo", th: "ซัปโปโร" },
      { en: "Fukuoka", th: "ฟุกุโอกะ" },
      { en: "Nagoya", th: "นาโกย่า" },
    ],
  },
  KR: {
    populationWeight: 52,
    cities: [
      { en: "Seoul", th: "โซล" },
      { en: "Busan", th: "ปูซาน" },
      { en: "Incheon", th: "อินชอน" },
      { en: "Daegu", th: "แทกู" },
      { en: "Daejeon", th: "แทจอน" },
      { en: "Jeju", th: "เชจู" },
    ],
  },
  CN: {
    populationWeight: 1410,
    cities: [
      { en: "Beijing", th: "ปักกิ่ง" },
      { en: "Shanghai", th: "เซี่ยงไฮ้" },
      { en: "Guangzhou", th: "กว่างโจว" },
      { en: "Shenzhen", th: "เซินเจิ้น" },
      { en: "Chengdu", th: "เฉิงตู" },
      { en: "Hangzhou", th: "หางโจว" },
    ],
  },
  IN: {
    populationWeight: 1440,
    cities: [
      { en: "Mumbai", th: "มุมไบ" },
      { en: "New Delhi", th: "นิวเดลี" },
      { en: "Bengaluru", th: "เบงกาลูรู" },
      { en: "Chennai", th: "เชนไน" },
      { en: "Kolkata", th: "โกลกาตา" },
      { en: "Jaipur", th: "ชัยปุระ" },
    ],
  },
  ID: {
    populationWeight: 280,
    cities: [
      { en: "Jakarta", th: "จาการ์ตา" },
      { en: "Surabaya", th: "สุราบายา" },
      { en: "Bandung", th: "บันดุง" },
      { en: "Medan", th: "เมดาน" },
      { en: "Denpasar", th: "เดนปาซาร์" },
      { en: "Yogyakarta", th: "ยอกยาการ์ตา" },
    ],
  },
  VN: {
    populationWeight: 100,
    cities: [
      { en: "Hanoi", th: "ฮานอย" },
      { en: "Ho Chi Minh City", th: "โฮจิมินห์" },
      { en: "Da Nang", th: "ดานัง" },
      { en: "Hue", th: "เว้" },
      { en: "Hai Phong", th: "ไฮฟอง" },
      { en: "Nha Trang", th: "ญาจาง" },
    ],
  },
  PH: {
    populationWeight: 118,
    cities: [
      { en: "Manila", th: "มะนิลา" },
      { en: "Cebu", th: "เซบู" },
      { en: "Davao", th: "ดาเวา" },
      { en: "Quezon City", th: "เกซอนซิตี" },
      { en: "Iloilo", th: "อิโลอิโล" },
      { en: "Baguio", th: "บาเกียว" },
    ],
  },
  US: {
    populationWeight: 340,
    cities: [
      { en: "New York", th: "นิวยอร์ก" },
      { en: "Los Angeles", th: "ลอสแอนเจลิส" },
      { en: "Chicago", th: "ชิคาโก" },
      { en: "Seattle", th: "ซีแอตเทิล" },
      { en: "Austin", th: "ออสติน" },
      { en: "Boston", th: "บอสตัน" },
    ],
  },
  GB: {
    populationWeight: 68,
    cities: [
      { en: "London", th: "ลอนดอน" },
      { en: "Manchester", th: "แมนเชสเตอร์" },
      { en: "Edinburgh", th: "เอดินบะระ" },
      { en: "Liverpool", th: "ลิเวอร์พูล" },
      { en: "Bristol", th: "บริสตอล" },
      { en: "Oxford", th: "ออกซ์ฟอร์ด" },
    ],
  },
  CA: {
    populationWeight: 40,
    cities: [
      { en: "Toronto", th: "โตรอนโต" },
      { en: "Vancouver", th: "แวนคูเวอร์" },
      { en: "Montreal", th: "มอนทรีออล" },
      { en: "Ottawa", th: "ออตตาวา" },
      { en: "Calgary", th: "แคลกะรี" },
      { en: "Halifax", th: "แฮลิแฟกซ์" },
    ],
  },
  AU: {
    populationWeight: 27,
    cities: [
      { en: "Sydney", th: "ซิดนีย์" },
      { en: "Melbourne", th: "เมลเบิร์น" },
      { en: "Brisbane", th: "บริสเบน" },
      { en: "Perth", th: "เพิร์ท" },
      { en: "Adelaide", th: "แอดิเลด" },
      { en: "Hobart", th: "โฮบาร์ต" },
    ],
  },
  DE: {
    populationWeight: 84,
    cities: [
      { en: "Berlin", th: "เบอร์ลิน" },
      { en: "Munich", th: "มิวนิก" },
      { en: "Hamburg", th: "ฮัมบูร์ก" },
      { en: "Frankfurt", th: "แฟรงก์เฟิร์ต" },
      { en: "Cologne", th: "โคโลญ" },
      { en: "Stuttgart", th: "ชตุทท์การ์ท" },
    ],
  },
  FR: {
    populationWeight: 68,
    cities: [
      { en: "Paris", th: "ปารีส" },
      { en: "Lyon", th: "ลียง" },
      { en: "Marseille", th: "มาร์กเซย" },
      { en: "Nice", th: "นีซ" },
      { en: "Bordeaux", th: "บอร์กโดซ์" },
      { en: "Toulouse", th: "ตูลูส" },
    ],
  },
  IT: {
    populationWeight: 59,
    cities: [
      { en: "Rome", th: "โรม" },
      { en: "Milan", th: "มิลาน" },
      { en: "Venice", th: "เวนิส" },
      { en: "Florence", th: "ฟลอเรนซ์" },
      { en: "Naples", th: "เนเปิลส์" },
      { en: "Turin", th: "ตูริน" },
    ],
  },
  ES: {
    populationWeight: 48,
    cities: [
      { en: "Madrid", th: "มาดริด" },
      { en: "Barcelona", th: "บาร์เซโลนา" },
      { en: "Seville", th: "เซบียา" },
      { en: "Valencia", th: "บาเลนเซีย" },
      { en: "Bilbao", th: "บิลเบา" },
      { en: "Granada", th: "กรานาดา" },
    ],
  },
  BR: {
    populationWeight: 216,
    cities: [
      { en: "Sao Paulo", th: "เซาเปาลู" },
      { en: "Rio de Janeiro", th: "รีโอเดจาเนโร" },
      { en: "Brasilia", th: "บราซิเลีย" },
      { en: "Salvador", th: "ซัลวาดอร์" },
      { en: "Recife", th: "เรซีฟี" },
      { en: "Curitiba", th: "กูรีชีบา" },
    ],
  },
  MX: {
    populationWeight: 129,
    cities: [
      { en: "Mexico City", th: "เม็กซิโกซิตี" },
      { en: "Guadalajara", th: "กัวดาลาฮารา" },
      { en: "Monterrey", th: "มอนเตร์เรย์" },
      { en: "Puebla", th: "ปวยบลา" },
      { en: "Cancun", th: "แคนคูน" },
      { en: "Oaxaca", th: "โออาซากา" },
    ],
  },
  NG: {
    populationWeight: 229,
    cities: [
      { en: "Lagos", th: "ลากอส" },
      { en: "Abuja", th: "อาบูจา" },
      { en: "Kano", th: "คาโน" },
      { en: "Ibadan", th: "อิบาดัน" },
      { en: "Port Harcourt", th: "พอร์ตฮาร์คอร์ต" },
      { en: "Enugu", th: "เอนูกู" },
    ],
  },
  EG: {
    populationWeight: 114,
    cities: [
      { en: "Cairo", th: "ไคโร" },
      { en: "Alexandria", th: "อเล็กซานเดรีย" },
      { en: "Giza", th: "กิซา" },
      { en: "Luxor", th: "ลักซอร์" },
      { en: "Aswan", th: "อัสวาน" },
      { en: "Suez", th: "สุเอซ" },
    ],
  },
  TR: {
    populationWeight: 86,
    cities: [
      { en: "Istanbul", th: "อิสตันบูล" },
      { en: "Ankara", th: "อังการา" },
      { en: "Izmir", th: "อิซมีร์" },
      { en: "Antalya", th: "อันตัลยา" },
      { en: "Bursa", th: "บูร์ซา" },
      { en: "Konya", th: "คอนยา" },
    ],
  },
  PL: {
    populationWeight: 38,
    cities: [
      { en: "Warsaw", th: "วอร์ซอ" },
      { en: "Krakow", th: "กรากุฟ" },
      { en: "Gdansk", th: "กดัญสก์" },
      { en: "Wroclaw", th: "วรอตสวัฟ" },
      { en: "Poznan", th: "พอซนัญ" },
      { en: "Lodz", th: "วุช" },
    ],
  },
  NL: {
    populationWeight: 18,
    cities: [
      { en: "Amsterdam", th: "อัมสเตอร์ดัม" },
      { en: "Rotterdam", th: "รอตเทอร์ดาม" },
      { en: "Utrecht", th: "อูเทรคต์" },
      { en: "The Hague", th: "เฮก" },
      { en: "Eindhoven", th: "ไอนด์โฮเฟน" },
      { en: "Groningen", th: "โกรนิงเงิน" },
    ],
  },
  SE: {
    populationWeight: 11,
    cities: [
      { en: "Stockholm", th: "สตอกโฮล์ม" },
      { en: "Gothenburg", th: "กอเทนเบิร์ก" },
      { en: "Malmo", th: "มัลเมอ" },
      { en: "Uppsala", th: "อุปซอลา" },
      { en: "Lund", th: "ลุนด์" },
      { en: "Umea", th: "อูเมโอ" },
    ],
  },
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
  return chars.length <= maxChars ? cleaned : chars.slice(0, maxChars).join("").trim();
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
    if (label && label.trim().length > 0) return truncateChars(label, 22);
  } catch {
    // Fallback to code
  }
  return code;
}

export async function generateIdentityPool(
  worldDir: string,
  world: WorldSourceConfig,
): Promise<{ outPath: string; pool: IdentityPool }> {
  let allFakers: Record<
    string,
    {
      seed(n: number): void;
      person: { firstName(): string; lastName(): string; jobTitle(): string; jobType(): string };
    }
  >;
  try {
    const mod = (await import("@faker-js/faker")) as { allFakers: typeof allFakers };
    allFakers = mod.allFakers;
  } catch {
    throw new OptionalDependencyError("@faker-js/faker", "zerostory generate identity");
  }

  const resolveFaker = (locale: string) => {
    const normalized = locale.replace("-", "_");
    const exact = allFakers[normalized];
    if (exact) return exact;
    const base = normalized.split("_")[0] ?? "en";
    const byBase = allFakers[base];
    if (byBase) return byBase;
    const fallback = allFakers.en;
    if (!fallback) throw new Error("Missing English faker locale.");
    return fallback;
  };

  const config = world.identity ?? {
    weighting: "population" as const,
    enableProseTokens: false,
    birthReveal: false,
  };
  const targetLocales = Array.from(new Set(world.locales));
  const selectedCodes: ReadonlyArray<IdentityCountryCode> =
    config.countries && config.countries.length > 0 ? config.countries : IDENTITY_COUNTRY_CODES;

  const baseSeed = hashSlugToSeed(world.slug);
  const countries: IdentityPoolCountry[] = [];

  for (let cIdx = 0; cIdx < selectedCodes.length; cIdx++) {
    const code = selectedCodes[cIdx];
    if (!code) continue;
    const entry = COUNTRY_CATALOG[code];
    const weight = config.weighting === "uniform" ? 1 : entry.populationWeight;

    const labels: Record<string, string> = {};
    for (const locale of targetLocales) labels[locale] = getCountryLabel(code, locale);

    const names: Record<string, string[]> = {};
    for (let lIdx = 0; lIdx < targetLocales.length; lIdx++) {
      const locale = targetLocales[lIdx];
      if (!locale) continue;
      const faker = resolveFaker(locale);
      faker.seed((baseSeed + cIdx * 977 + lIdx * 4099 + 13) >>> 0);
      names[locale] = sampleUniqueCapped(
        NAMES_PER_COUNTRY,
        24,
        () => `${faker.person.firstName()} ${faker.person.lastName()}`,
        `Traveler ${code}`,
      );
    }

    const cities: Record<string, string[]> = {};
    for (const locale of targetLocales) {
      const baseLang = locale.toLowerCase().split(/[-_]/)[0];
      cities[locale] = entry.cities.slice(0, CITIES_PER_COUNTRY).map((city) => {
        // Bundled COUNTRY_CATALOG covers en/th; other locales fall back to city.en
        const localized = baseLang === "th" ? city.th : city.en;
        return truncateChars(localized, 20);
      });
    }

    countries.push({ code, weight, labels, names, cities });
  }

  const jobs: Record<string, string[]> = {};
  for (let lIdx = 0; lIdx < targetLocales.length; lIdx++) {
    const locale = targetLocales[lIdx];
    if (!locale) continue;
    const faker = resolveFaker(locale);
    faker.seed((baseSeed + lIdx * 7919 + 101) >>> 0);
    jobs[locale] = sampleUniqueCapped(
      JOBS_COUNT,
      24,
      () => {
        const title = faker.person.jobTitle();
        return Array.from(title).length <= 24 ? title : faker.person.jobType();
      },
      "Specialist",
    );
  }

  const pool = IdentityPoolSchema.parse({ schemaVersion: 1, countries, jobs });
  const json = `${JSON.stringify(pool, null, 2)}\n`;
  const gzipBytes = gzipSync(Buffer.from(json, "utf8")).byteLength;
  if (gzipBytes > MAX_IDENTITY_POOL_GZIP_BYTES) {
    throw new Error(
      `Compiled identity-pool.json gzipped size (${gzipBytes} bytes) exceeds ${MAX_IDENTITY_POOL_GZIP_BYTES} byte ceiling.`,
    );
  }

  const outPath = confinePath(worldDir, "identity-pool.json", "identity-pool.json");
  writeFileAtomic(outPath, json);
  return { outPath: join(worldDir, "identity-pool.json"), pool };
}
