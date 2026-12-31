import { z } from "zod";

export const ENTITY_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const LOCALE_TAG_REGEX = /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-[A-Z]{2}|-[0-9]{3})?$/;

export const EntityIdSchema = z.string().regex(ENTITY_ID_REGEX);
export const LocaleTagSchema = z.string().regex(LOCALE_TAG_REGEX);

export const NpcCategorySchema = z.enum(["family", "friend", "partner", "pet"]);
export type NpcCategory = z.infer<typeof NpcCategorySchema>;

export const NpcStatusSchema = z.enum(["alive", "departed", "deceased"]);
export type NpcStatus = z.infer<typeof NpcStatusSchema>;

export function checkEqualLocaleArrayLengths(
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

/**
 * Shared stat-bounds validation for SourceStatSchema / StatDefinitionSchema and
 * their bounded variants. Structurally typed so all four schemas can pass their
 * parsed value directly; bounded variants (required max) are exact special cases
 * of the full helper. Error messages are asserted by schema tests — keep them
 * byte-identical.
 */
export function refineStatBounds(
  val: {
    id: string;
    initial: number;
    min: number;
    max?: number;
    displayMode?: string;
    labelRules?: { id: string; displayMode?: string }[];
    initialRange?: [number, number];
  },
  ctx: z.RefinementCtx,
): void {
  if (val.max !== undefined && val.min > val.max) {
    ctx.addIssue({
      code: "custom",
      path: ["min"],
      message: `Stat "${val.id}" min (${val.min}) must be <= max (${val.max}).`,
    });
  } else if (val.initial < val.min || (val.max !== undefined && val.initial > val.max)) {
    ctx.addIssue({
      code: "custom",
      path: ["initial"],
      message:
        val.max !== undefined
          ? `Stat "${val.id}" initial (${val.initial}) must be within [${val.min}, ${val.max}].`
          : `Stat "${val.id}" initial (${val.initial}) must be >= min (${val.min}).`,
    });
  }
  if (val.displayMode === "bar" && val.max === undefined) {
    ctx.addIssue({
      code: "custom",
      path: ["displayMode"],
      message: `Stat "${val.id}" cannot use displayMode "bar" without a finite max.`,
    });
  }
  for (let i = 0; i < (val.labelRules?.length ?? 0); i++) {
    const rule = val.labelRules?.[i];
    if (rule?.displayMode === "bar" && val.max === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["labelRules", i, "displayMode"],
        message: `Stat "${val.id}" labelRule "${rule.id}" cannot use displayMode "bar" without a finite max.`,
      });
    }
  }
  if (val.initialRange !== undefined) {
    const [lo, hi] = val.initialRange;
    if (lo > hi) {
      ctx.addIssue({
        code: "custom",
        path: ["initialRange"],
        message: `Stat "${val.id}" initialRange [${lo}, ${hi}] must satisfy min <= max.`,
      });
    } else if (lo < val.min || (val.max !== undefined && hi > val.max)) {
      ctx.addIssue({
        code: "custom",
        path: ["initialRange"],
        message:
          val.max !== undefined
            ? `Stat "${val.id}" initialRange [${lo}, ${hi}] must be within [${val.min}, ${val.max}].`
            : `Stat "${val.id}" initialRange [${lo}, ${hi}] must be >= min (${val.min}).`,
      });
    }
  }
}
