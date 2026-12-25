import type { HarnessDiagnostic, I18nProfile, LocaleChunk, LocaleQaRule } from "@zerostory/schema";

const TOKEN_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const THAI_CHAR_REGEX = /[\u0E00-\u0E7F]/g;
export const ALLOWED_PERSONA_TOKENS: ReadonlySet<string> = new Set([
  "persona.name",
  "persona.city",
  "persona.job",
  "persona.country",
]);

export interface I18nQaResult {
  passed: boolean;
  diagnostics: HarnessDiagnostic[];
  failedKeys: string[];
}

export interface I18nQaOptions {
  defaultLocale?: string;
  allowPersonaProseTokens?: boolean;
  profile?: I18nProfile;
  localeRules?: Record<string, LocaleQaRule>;
  latinAllowlist?: ReadonlySet<string>;
}

function extractTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.matchAll(TOKEN_REGEX)) {
    const token = match[1];
    if (token !== undefined) tokens.push(token);
  }
  return tokens.sort();
}

export function validatePersonaProseTokens(
  chunk: LocaleChunk,
  allowPersonaProseTokens: boolean,
  locale: string,
  chunkId?: string,
): I18nQaResult {
  const diagnostics: HarnessDiagnostic[] = [];
  const failedKeySet = new Set<string>();

  for (const [key, val] of Object.entries(chunk)) {
    const personaTokens = extractTokens(val).filter((t) => t.startsWith("persona."));
    if (personaTokens.length === 0) continue;

    const allowedSlot = key.endsWith(".body") || key.endsWith(".epilogue");
    for (const token of personaTokens) {
      if (!ALLOWED_PERSONA_TOKENS.has(token)) {
        failedKeySet.add(key);
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "I18N_PERSONA_TOKEN_UNKNOWN",
          locale,
          chunkId,
          message: `Unsupported persona token "{{${token}}}" in key "${key}" (allowed: persona.name, persona.city, persona.job, persona.country).`,
        });
      } else if (!allowPersonaProseTokens) {
        diagnostics.push({
          severity: "warning",
          tier: 2,
          code: "I18N_PERSONA_TOKEN_DISABLED",
          locale,
          chunkId,
          message: `Persona token "{{${token}}}" in "${key}" will not be substituted while identity.enableProseTokens is false.`,
        });
      } else if (!allowedSlot) {
        failedKeySet.add(key);
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "I18N_PERSONA_TOKEN_DISALLOWED_SLOT",
          locale,
          chunkId,
          message: `Persona token "{{${token}}}" is only allowed in *.body or *.epilogue prose, not "${key}".`,
        });
      }
    }
  }

  return {
    passed: diagnostics.every((d) => d.severity !== "error"),
    diagnostics,
    failedKeys: [...failedKeySet],
  };
}

function isShortLabelKey(key: string): boolean {
  return (
    key.endsWith(".label") ||
    key.endsWith(".title") ||
    key.endsWith(".hint") ||
    key.startsWith("card.stamp.") ||
    (key.startsWith("stat.") && !key.endsWith(".desc")) ||
    (key.startsWith("axis.") && !key.endsWith(".desc")) ||
    key.startsWith("arch.") ||
    key.startsWith("ui.") ||
    key.startsWith("m.") ||
    (key.startsWith("item.") && !key.endsWith(".desc")) ||
    key.startsWith("cast.role.") ||
    key.startsWith("cast.pool.") ||
    key.startsWith("cast.trait.")
  );
}

export function computeStrippedThaiRatio(text: string): {
  thaiCount: number;
  letterCount: number;
  ratio: number;
} {
  const stripped = text.replace(TOKEN_REGEX, "").replace(/[0-9\s\p{P}\p{S}]/gu, "");
  const letterCount = Array.from(stripped).length;
  const thaiMatches = stripped.match(THAI_CHAR_REGEX);
  const thaiCount = thaiMatches ? thaiMatches.length : 0;
  return {
    thaiCount,
    letterCount,
    ratio: letterCount > 0 ? thaiCount / letterCount : 0,
  };
}

const NON_LATIN_DENSE_PREFIXES = new Set(["zh", "ja", "ko"]);

function getCharBudget(
  key: string,
  locale: string,
  profile: I18nProfile,
  rule?: LocaleQaRule,
): number | null {
  if (key.endsWith(".title")) {
    return rule?.maxTitleChars ?? (profile === "mobile-compact" ? 60 : null);
  }
  if (key.endsWith(".label")) {
    return rule?.maxLabelChars ?? (profile === "mobile-compact" ? 48 : null);
  }
  if (key.endsWith(".body")) {
    if (rule?.maxBodyChars !== undefined) return rule.maxBodyChars;
    if (profile !== "mobile-compact") return null;
    const baseLang = locale.toLowerCase().split(/[-_]/)[0] ?? "";
    if (baseLang === "th") return 360;
    if (NON_LATIN_DENSE_PREFIXES.has(baseLang)) return 320;
    return 360;
  }
  return null;
}

export const DEFAULT_THAI_LATIN_ALLOWLIST: ReadonlySet<string> = new Set([
  "SOS",
  "GPS",
  "VHF",
  "LED",
  "DNA",
  "USB",
]);

const LATIN_WORD_REGEX = /\b[A-Za-z]{3,}\b/g;

function findLeakedLatinTokens(text: string, allowlist: ReadonlySet<string>): string[] {
  const stripped = text.replace(/\{\{[^}]+\}\}/g, " ");
  const matches = stripped.match(LATIN_WORD_REGEX) ?? [];
  const leaked = new Set<string>();
  for (const token of matches) {
    if (!allowlist.has(token)) {
      leaked.add(token);
    }
  }
  return [...leaked];
}

function buildLatinAllowlist(
  optionsAllowlist?: ReadonlySet<string>,
  ruleAllowlist?: ReadonlyArray<string>,
): ReadonlySet<string> {
  const base = optionsAllowlist ?? DEFAULT_THAI_LATIN_ALLOWLIST;
  if (!ruleAllowlist || ruleAllowlist.length === 0) return base;
  const merged = new Set(base);
  for (const word of ruleAllowlist) {
    merged.add(word);
  }
  return merged;
}

function checkThaiScriptEntry(
  key: string,
  val: string,
  locale: string,
  chunkId: string | undefined,
  latinAllowlist: ReadonlySet<string>,
  diagnostics: HarnessDiagnostic[],
  failedKeySet: Set<string>,
): void {
  const { thaiCount, letterCount, ratio } = computeStrippedThaiRatio(val);
  if (isShortLabelKey(key)) {
    if (letterCount > 0 && thaiCount < 1) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_THAI_MISSING",
        locale,
        chunkId,
        message: `Short label key "${key}" must contain at least 1 Thai character.`,
      });
    }
  } else if (letterCount > 0 && ratio < 0.5) {
    failedKeySet.add(key);
    diagnostics.push({
      severity: "error",
      tier: 2,
      code: "I18N_THAI_RATIO_LOW",
      locale,
      chunkId,
      message: `Prose key "${key}" Thai Unicode ratio ${(ratio * 100).toFixed(1)}% is below 50%.`,
    });
  }

  if (key !== "ui.world_title") {
    const leakedTokens = findLeakedLatinTokens(val, latinAllowlist);
    if (leakedTokens.length > 0) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_LATIN_LEAK",
        locale,
        chunkId,
        message: `Key "${key}" contains leaked Latin word(s) in Thai locale: [${leakedTokens.join(", ")}].`,
      });
    }
  }
}

export function validateLocalePair(
  sourceChunk: LocaleChunk,
  targetChunk: LocaleChunk,
  targetLocale: string,
  chunkId?: string,
  options: I18nQaOptions = {},
): I18nQaResult {
  const profile = options.profile ?? "generic";
  const rule = options.localeRules?.[targetLocale];
  const allowPersonaProseTokens = options.allowPersonaProseTokens ?? false;
  const latinAllowlist = buildLatinAllowlist(options.latinAllowlist, rule?.latinAllowlist);
  const checkThaiScript =
    targetLocale === "th" && (profile === "mobile-compact" || rule?.checkScriptRatio === true);

  const diagnostics: HarnessDiagnostic[] = [];
  const failedKeySet = new Set<string>();

  const targetPersonaCheck = validatePersonaProseTokens(
    targetChunk,
    allowPersonaProseTokens,
    targetLocale,
    chunkId,
  );
  diagnostics.push(...targetPersonaCheck.diagnostics);
  for (const k of targetPersonaCheck.failedKeys) failedKeySet.add(k);

  const sourceKeys = Object.keys(sourceChunk);
  const targetKeys = new Set(Object.keys(targetChunk));

  for (const key of sourceKeys) {
    if (!targetKeys.has(key)) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_MISSING_KEY",
        locale: targetLocale,
        chunkId,
        message: `Missing translation key "${key}" in locale "${targetLocale}".`,
      });
    }
  }
  for (const key of targetKeys) {
    if (sourceChunk[key] === undefined) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_EXTRA_KEY",
        locale: targetLocale,
        chunkId,
        message: `Unexpected extra key "${key}" in locale "${targetLocale}".`,
      });
    }
  }

  for (const key of sourceKeys) {
    const srcVal = sourceChunk[key];
    const tgtVal = targetChunk[key];
    if (srcVal === undefined || tgtVal === undefined) continue;

    if (tgtVal.trim().length === 0) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_EMPTY_VALUE",
        locale: targetLocale,
        chunkId,
        message: `Empty translation value for "${key}" in locale "${targetLocale}".`,
      });
      continue;
    }

    const srcTokens = extractTokens(srcVal);
    const tgtTokens = extractTokens(tgtVal);
    if (srcTokens.join("|") !== tgtTokens.join("|")) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_TOKEN_MISMATCH",
        locale: targetLocale,
        chunkId,
        message: `Placeholder mismatch for "${key}": expected [${srcTokens.join(", ")}], got [${tgtTokens.join(", ")}].`,
      });
    }

    const budget = getCharBudget(key, targetLocale, profile, rule);
    const charLen = Array.from(tgtVal).length;
    if (budget !== null && charLen > budget) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_CHAR_BUDGET_EXCEEDED",
        locale: targetLocale,
        chunkId,
        message: `Key "${key}" (${charLen} chars) exceeds ${targetLocale} budget of ${budget} chars.`,
      });
    }

    if (checkThaiScript) {
      checkThaiScriptEntry(
        key,
        tgtVal,
        targetLocale,
        chunkId,
        latinAllowlist,
        diagnostics,
        failedKeySet,
      );
    }
  }

  return {
    passed: diagnostics.every((d) => d.severity !== "error"),
    diagnostics,
    failedKeys: [...failedKeySet],
  };
}

export function validateAllLocales(
  locales: Record<string, Record<string, LocaleChunk>>,
  defaultLocale: string,
  options: I18nQaOptions = {},
): I18nQaResult {
  const profile = options.profile ?? "generic";
  const allowPersonaProseTokens = options.allowPersonaProseTokens ?? false;
  const baseRule = options.localeRules?.[defaultLocale];
  const diagnostics: HarnessDiagnostic[] = [];
  const failedKeys = new Set<string>();
  const baseChunks = locales[defaultLocale];

  if (!baseChunks) {
    return {
      passed: false,
      diagnostics: [
        {
          severity: "error",
          tier: 1,
          code: "I18N_MISSING_DEFAULT_LOCALE",
          locale: defaultLocale,
          message: `Default locale "${defaultLocale}" not found.`,
        },
      ],
      failedKeys: [],
    };
  }

  const checkDefaultThaiScript =
    defaultLocale === "th" && (profile === "mobile-compact" || baseRule?.checkScriptRatio === true);
  const defaultLatinAllowlist = buildLatinAllowlist(
    options.latinAllowlist,
    baseRule?.latinAllowlist,
  );

  for (const [chunkId, baseChunk] of Object.entries(baseChunks)) {
    const personaCheck = validatePersonaProseTokens(
      baseChunk,
      allowPersonaProseTokens,
      defaultLocale,
      chunkId,
    );
    diagnostics.push(...personaCheck.diagnostics);
    for (const k of personaCheck.failedKeys) failedKeys.add(k);

    for (const [key, val] of Object.entries(baseChunk)) {
      const budget = getCharBudget(key, defaultLocale, profile, baseRule);
      const len = Array.from(val).length;
      if (budget !== null && len > budget) {
        failedKeys.add(key);
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "I18N_CHAR_BUDGET_EXCEEDED",
          locale: defaultLocale,
          chunkId,
          message: `Key "${key}" (${len} chars) exceeds ${defaultLocale} budget of ${budget} chars.`,
        });
      }
      if (checkDefaultThaiScript) {
        checkThaiScriptEntry(
          key,
          val,
          defaultLocale,
          chunkId,
          defaultLatinAllowlist,
          diagnostics,
          failedKeys,
        );
      }
    }
  }

  for (const [lang, targetChunks] of Object.entries(locales)) {
    if (lang === defaultLocale) continue;
    for (const [chunkId, baseChunk] of Object.entries(baseChunks)) {
      const tgtChunk = targetChunks[chunkId];
      if (!tgtChunk) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "I18N_MISSING_CHUNK",
          locale: lang,
          chunkId,
          message: `Missing locale chunk "${chunkId}" for locale "${lang}".`,
        });
        continue;
      }
      const res = validateLocalePair(baseChunk, tgtChunk, lang, chunkId, options);
      diagnostics.push(...res.diagnostics);
      for (const k of res.failedKeys) failedKeys.add(k);
    }
  }

  return {
    passed: diagnostics.every((d) => d.severity !== "error"),
    diagnostics,
    failedKeys: [...failedKeys],
  };
}
