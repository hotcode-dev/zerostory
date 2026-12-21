import { z } from "zod";

export const IDENTITY_COUNTRY_CODES = [
  "TH",
  "JP",
  "KR",
  "CN",
  "IN",
  "ID",
  "VN",
  "PH",
  "US",
  "GB",
  "CA",
  "AU",
  "DE",
  "FR",
  "IT",
  "ES",
  "BR",
  "MX",
  "NG",
  "EG",
  "TR",
  "PL",
  "NL",
  "SE",
] as const;

export const IdentityCountryCodeSchema = z.enum(IDENTITY_COUNTRY_CODES);
export type IdentityCountryCode = z.infer<typeof IdentityCountryCodeSchema>;

export const IdentityWeightingSchema = z.enum(["population", "uniform"]);
export type IdentityWeighting = z.infer<typeof IdentityWeightingSchema>;

export const IdentityConfigSchema = z.object({
  weighting: IdentityWeightingSchema.default("population"),
  countries: z.array(IdentityCountryCodeSchema).min(1).optional(),
  enableProseTokens: z.boolean().default(false),
});
export type IdentityConfig = z.infer<typeof IdentityConfigSchema>;

function checkEqualLocaleArrayLengths(
  record: Record<string, string[]>,
  fieldName: string,
  ctx: z.RefinementCtx,
  pathPrefix: (string | number)[],
): void {
  const entries = Object.entries(record);
  if (entries.length === 0) {
    ctx.addIssue({
      code: "custom",
      path: pathPrefix,
      message: `${fieldName} must include at least one locale.`,
    });
    return;
  }
  const first = entries[0];
  if (!first) return;
  const [refLocale, refList] = first;
  for (const [locale, list] of entries) {
    if (list.length !== refList.length) {
      ctx.addIssue({
        code: "custom",
        path: [...pathPrefix, locale],
        message: `${fieldName}["${locale}"] length (${list.length}) must match ${fieldName}["${refLocale}"] length (${refList.length}).`,
      });
    }
  }
}

export const IdentityPoolCountrySchema = z
  .object({
    code: IdentityCountryCodeSchema,
    weight: z.number().positive(),
    labels: z
      .record(z.string().min(2), z.string().min(1).max(22))
      .refine(
        (labels) => Object.keys(labels).length > 0,
        "Country labels must include at least one locale.",
      ),
    names: z.record(z.string().min(2), z.array(z.string().min(1).max(24)).min(1)),
    cities: z.record(z.string().min(2), z.array(z.string().min(1).max(20)).min(1)),
  })
  .superRefine((val, ctx) => {
    checkEqualLocaleArrayLengths(val.names, `Country "${val.code}" names`, ctx, ["names"]);
    checkEqualLocaleArrayLengths(val.cities, `Country "${val.code}" cities`, ctx, ["cities"]);
  });
export type IdentityPoolCountry = z.infer<typeof IdentityPoolCountrySchema>;

export const IdentityPoolSchema = z
  .object({
    schemaVersion: z.literal(1),
    countries: z.array(IdentityPoolCountrySchema).min(1),
    jobs: z.record(z.string().min(2), z.array(z.string().min(1).max(24)).min(1)),
  })
  .superRefine((val, ctx) => {
    checkEqualLocaleArrayLengths(val.jobs, "Pool jobs", ctx, ["jobs"]);
  });
export type IdentityPool = z.infer<typeof IdentityPoolSchema>;

export const PersonaIndicesSchema = z.object({
  countryIndex: z.number().int().nonnegative(),
  nameIndex: z.number().int().nonnegative(),
  cityIndex: z.number().int().nonnegative(),
  jobIndex: z.number().int().nonnegative(),
});
export type PersonaIndices = z.infer<typeof PersonaIndicesSchema>;

export interface ResolvedPersonaView {
  displayName: string;
  country: string;
  city: string;
  job: string;
  subtitle: string;
  badge: string;
}
