import { z } from "zod";
import { checkEqualLocaleArrayLengths } from "./primitives.ts";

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
  birthReveal: z.boolean().default(false),
});
export type IdentityConfig = z.infer<typeof IdentityConfigSchema>;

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
    cityWeights: z.array(z.number().positive()).min(1).optional(),
  })
  .superRefine((val, ctx) => {
    checkEqualLocaleArrayLengths(val.names, `Country "${val.code}" names`, ctx, ["names"]);
    checkEqualLocaleArrayLengths(val.cities, `Country "${val.code}" cities`, ctx, ["cities"]);
    if (val.cityWeights !== undefined) {
      const firstCityList = Object.values(val.cities)[0];
      if (firstCityList && val.cityWeights.length !== firstCityList.length) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["cityWeights"],
          message: `Country "${val.code}" cityWeights length (${val.cityWeights.length}) must match cities length (${firstCityList.length}).`,
        });
      }
    }
  });
export type IdentityPoolCountry = z.infer<typeof IdentityPoolCountrySchema>;

export const IdentityJobProfileSchema = z.object({
  id: z.string().min(1).max(64),
  initialFlags: z.array(z.string().min(1)).optional(),
  initialStats: z.record(z.string().min(1), z.number()).optional(),
  initialAxes: z.record(z.string().min(1), z.number()).optional(),
  rarityLabel: z.record(z.string().min(2), z.string().min(1).max(32)).optional(),
  activeFlag: z.string().min(1).optional(),
});
export type IdentityJobProfile = z.infer<typeof IdentityJobProfileSchema>;

export const IdentityPoolSchema = z
  .object({
    schemaVersion: z.literal(1),
    countries: z.array(IdentityPoolCountrySchema).min(1),
    jobs: z.record(z.string().min(2), z.array(z.string().min(1).max(24)).min(1)),
    jobWeights: z.array(z.number().positive()).min(1).optional(),
    jobProfiles: z.array(IdentityJobProfileSchema).min(1).optional(),
  })
  .superRefine((val, ctx) => {
    checkEqualLocaleArrayLengths(val.jobs, "Pool jobs", ctx, ["jobs"]);
    const firstJobList = Object.values(val.jobs)[0];
    if (
      val.jobWeights !== undefined &&
      firstJobList &&
      val.jobWeights.length !== firstJobList.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["jobWeights"],
        message: `Pool jobWeights length (${val.jobWeights.length}) must match jobs length (${firstJobList.length}).`,
      });
    }
    if (
      val.jobProfiles !== undefined &&
      firstJobList &&
      val.jobProfiles.length !== firstJobList.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["jobProfiles"],
        message: `Pool jobProfiles length (${val.jobProfiles.length}) must match jobs length (${firstJobList.length}).`,
      });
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
  jobId?: string;
  jobChancePct?: number;
  cityChancePct?: number;
  rarityLabel?: string;
}
