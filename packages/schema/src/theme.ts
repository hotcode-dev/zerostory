import { z } from "zod";
import { PredicateSchema } from "./predicate.ts";
import { EntityIdSchema } from "./primitives.ts";

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export type HexColor = z.infer<typeof HexColorSchema>;

export const ThemeTokensSchema = z.object({
  surface: HexColorSchema,
  ink: HexColorSchema,
  accent: HexColorSchema,
  secondary: HexColorSchema,
});
export type ThemeTokens = z.infer<typeof ThemeTokensSchema>;

export const ThemeRuleSchema = z.object({
  id: EntityIdSchema,
  condition: PredicateSchema,
  theme: ThemeTokensSchema,
});
export type ThemeRule = z.infer<typeof ThemeRuleSchema>;

export const SourceResultCardStampRuleSchema = z.object({
  id: EntityIdSchema,
  condition: PredicateSchema,
  label: z.string().min(1),
});
export type SourceResultCardStampRule = z.infer<typeof SourceResultCardStampRuleSchema>;

export const ResultCardStampRuleSchema = z.object({
  id: EntityIdSchema,
  condition: PredicateSchema,
  labelKey: z.string().min(1),
});
export type ResultCardStampRule = z.infer<typeof ResultCardStampRuleSchema>;

export const SourceResultCardConfigSchema = z.object({
  stampRules: z.array(SourceResultCardStampRuleSchema).optional(),
});
export type SourceResultCardConfig = z.infer<typeof SourceResultCardConfigSchema>;

export const ResultCardConfigSchema = z.object({
  stampRules: z.array(ResultCardStampRuleSchema).optional(),
});
export type ResultCardConfig = z.infer<typeof ResultCardConfigSchema>;
