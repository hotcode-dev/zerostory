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
