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

export const IdentityPoolCountrySchema = z
  .object({
    code: IdentityCountryCodeSchema,
    weight: z.number().positive(),
    labels: z.record(z.string().min(2), z.string().min(1).max(22)),
    names: z.record(z.string().min(2), z.array(z.string().min(1).max(24)).min(1)),
    cities: z.record(z.string().min(2), z.array(z.string().min(1).max(20)).min(1)),
  })
  .superRefine((val, ctx) => {
    if (val.labels.en === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["labels"],
        message: 'Country labels must include the "en" locale.',
      });
    }
    const enNames = val.names.en;
    if (!enNames) {
      ctx.addIssue({
        code: "custom",
        path: ["names"],
        message: 'Country names must include the "en" locale.',
      });
    } else {
      for (const [locale, list] of Object.entries(val.names)) {
        if (list.length !== enNames.length) {
          ctx.addIssue({
            code: "custom",
            path: ["names", locale],
            message: `Country "${val.code}" names["${locale}"] length (${list.length}) must match names.en length (${enNames.length}).`,
          });
        }
      }
    }
    const enCities = val.cities.en;
    if (!enCities) {
      ctx.addIssue({
        code: "custom",
        path: ["cities"],
        message: 'Country cities must include the "en" locale.',
      });
      return;
    }
    for (const [locale, list] of Object.entries(val.cities)) {
      if (list.length !== enCities.length) {
        ctx.addIssue({
          code: "custom",
          path: ["cities", locale],
          message: `Country "${val.code}" cities["${locale}"] length (${list.length}) must match cities.en length (${enCities.length}).`,
        });
      }
    }
  });
export type IdentityPoolCountry = z.infer<typeof IdentityPoolCountrySchema>;

export const IdentityPoolSchema = z
  .object({
    schemaVersion: z.literal(1),
    countries: z.array(IdentityPoolCountrySchema).min(1),
    jobs: z.record(z.string().min(2), z.array(z.string().min(1).max(24)).min(1)),
  })
  .superRefine((val, ctx) => {
    const enJobs = val.jobs.en;
    if (!enJobs) {
      ctx.addIssue({
        code: "custom",
        path: ["jobs"],
        message: 'Pool jobs must include the "en" locale.',
      });
      return;
    }
    for (const [locale, list] of Object.entries(val.jobs)) {
      if (list.length !== enJobs.length) {
        ctx.addIssue({
          code: "custom",
          path: ["jobs", locale],
          message: `Pool jobs["${locale}"] length (${list.length}) must match jobs.en length (${enJobs.length}).`,
        });
      }
    }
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
