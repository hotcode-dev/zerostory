import type { HarnessDiagnostic, LocaleChunk } from "@zerostory/schema";

const TOKEN_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const THAI_CHAR_REGEX = /[\u0E00-\u0E7F]/g;

export interface I18nQaResult {
  passed: boolean;
  diagnostics: HarnessDiagnostic[];
  failedKeys: string[];
}

function extractTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const match of text.matchAll(TOKEN_REGEX)) {
    const token = match[1];
    if (token !== undefined) tokens.push(token);
  }
  return tokens.sort();
}

function isShortLabelKey(key: string): boolean {
  return (
    key.endsWith(".label") ||
    key.endsWith(".title") ||
    key.startsWith("stat.") ||
    key.startsWith("axis.") ||
    key.startsWith("arch.") ||
    key.startsWith("ui.") ||
    key.startsWith("m.")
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

function getCharBudget(key: string, locale: string): number | null {
  if (key.endsWith(".title")) return 60;
  if (key.endsWith(".label")) return 48;
  if (key.endsWith(".body")) return locale === "th" ? 360 : 320;
  return null;
}

export function validateLocalePair(
  sourceEn: LocaleChunk,
  targetChunk: LocaleChunk,
  targetLocale: string,
  chunkId?: string,
): I18nQaResult {
  const diagnostics: HarnessDiagnostic[] = [];
  const failedKeySet = new Set<string>();

  const sourceKeys = Object.keys(sourceEn);
  const targetKeys = new Set(Object.keys(targetChunk));

  // 1. Key parity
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
    if (sourceEn[key] === undefined) {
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

  // 2. Per-key placeholder parity, Thai ratio, and character budgets
  for (const key of sourceKeys) {
    const enVal = sourceEn[key];
    const tgtVal = targetChunk[key];
    if (enVal === undefined || tgtVal === undefined) continue;

    // Check EN budget too if validating same locale
    const enTokens = extractTokens(enVal);
    const tgtTokens = extractTokens(tgtVal);
    if (enTokens.join("|") !== tgtTokens.join("|")) {
      failedKeySet.add(key);
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_TOKEN_MISMATCH",
        locale: targetLocale,
        chunkId,
        message: `Placeholder mismatch for "${key}": expected [${enTokens.join(", ")}], got [${tgtTokens.join(", ")}].`,
      });
    }

    const budget = getCharBudget(key, targetLocale);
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

    if (targetLocale === "th") {
      const { thaiCount, ratio } = computeStrippedThaiRatio(tgtVal);
      if (isShortLabelKey(key)) {
        if (thaiCount < 1) {
          failedKeySet.add(key);
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "I18N_THAI_MISSING",
            locale: targetLocale,
            chunkId,
            message: `Short label key "${key}" must contain at least 1 Thai character.`,
          });
        }
      } else if (ratio < 0.5) {
        failedKeySet.add(key);
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "I18N_THAI_RATIO_LOW",
          locale: targetLocale,
          chunkId,
          message: `Prose key "${key}" Thai Unicode ratio ${(ratio * 100).toFixed(1)}% is below 50%.`,
        });
      }
    }
  }

  return {
    passed: diagnostics.length === 0,
    diagnostics,
    failedKeys: [...failedKeySet],
  };
}

export function validateAllLocales(
  locales: Record<string, Record<string, LocaleChunk>>,
  defaultLocale = "en",
): I18nQaResult {
  const diagnostics: HarnessDiagnostic[] = [];
  const failedKeys = new Set<string>();
  const baseChunks = locales[defaultLocale];
  if (!baseChunks) {
    return {
      passed: false,
      diagnostics: [
        {
          severity: "error",
          tier: 3,
          code: "I18N_MISSING_DEFAULT_LOCALE",
          locale: defaultLocale,
          message: `Default locale "${defaultLocale}" not found.`,
        },
      ],
      failedKeys: [],
    };
  }

  // Validate EN character budgets first
  for (const [chunkId, enChunk] of Object.entries(baseChunks)) {
    for (const [key, val] of Object.entries(enChunk)) {
      const budget = getCharBudget(key, defaultLocale);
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
    }
  }

  for (const [lang, targetChunks] of Object.entries(locales)) {
    if (lang === defaultLocale) continue;
    for (const [chunkId, enChunk] of Object.entries(baseChunks)) {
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
      const res = validateLocalePair(enChunk, tgtChunk, lang, chunkId);
      diagnostics.push(...res.diagnostics);
      for (const k of res.failedKeys) failedKeys.add(k);
    }
  }

  return {
    passed: diagnostics.length === 0,
    diagnostics,
    failedKeys: [...failedKeys],
  };
}
