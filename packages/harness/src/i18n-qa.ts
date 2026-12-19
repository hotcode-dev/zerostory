import type { HarnessDiagnostic, LocaleChunk } from "@zerostory/schema";

const TOKEN_REGEX = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;
const THAI_CHAR_REGEX = /[\u0E00-\u0E7F]/g;
const ALLOWED_PERSONA_TOKENS = new Set(["persona.name", "persona.city", "persona.country"]);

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

    for (const token of personaTokens) {
      if (!ALLOWED_PERSONA_TOKENS.has(token)) {
        failedKeySet.add(key);
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "I18N_PERSONA_TOKEN_UNKNOWN",
          locale,
          chunkId,
          message: `Unsupported persona token "{{${token}}}" in key "${key}" (allowed: persona.name, persona.city, persona.country).`,
        });
      } else if (!allowPersonaProseTokens || !key.endsWith(".body")) {
        failedKeySet.add(key);
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "I18N_PERSONA_TOKEN_DISALLOWED_SLOT",
          locale,
          chunkId,
          message: allowPersonaProseTokens
            ? `Persona token "{{${token}}}" is only allowed in storylet body (*.body) prose, not "${key}".`
            : `Persona token "{{${token}}}" in "${key}" is disallowed when identity.enableProseTokens is false.`,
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

export function validateLocalePair(
  sourceEn: LocaleChunk,
  targetChunk: LocaleChunk,
  targetLocale: string,
  chunkId?: string,
  allowPersonaProseTokens = false,
  latinAllowlist: ReadonlySet<string> = DEFAULT_THAI_LATIN_ALLOWLIST,
): I18nQaResult {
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

      if (key !== "ui.world_title") {
        const leakedTokens = findLeakedLatinTokens(tgtVal, latinAllowlist);
        if (leakedTokens.length > 0) {
          failedKeySet.add(key);
          diagnostics.push({
            severity: "error",
            tier: 2,
            code: "I18N_LATIN_LEAK",
            locale: targetLocale,
            chunkId,
            message: `Key "${key}" contains leaked Latin word(s) in Thai locale: [${leakedTokens.join(", ")}].`,
          });
        }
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
  allowPersonaProseTokens = false,
  latinAllowlist: ReadonlySet<string> = DEFAULT_THAI_LATIN_ALLOWLIST,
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

  // Validate EN character budgets and persona token slots first
  for (const [chunkId, enChunk] of Object.entries(baseChunks)) {
    const personaCheck = validatePersonaProseTokens(
      enChunk,
      allowPersonaProseTokens,
      defaultLocale,
      chunkId,
    );
    diagnostics.push(...personaCheck.diagnostics);
    for (const k of personaCheck.failedKeys) failedKeys.add(k);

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
      const res = validateLocalePair(
        enChunk,
        tgtChunk,
        lang,
        chunkId,
        allowPersonaProseTokens,
        latinAllowlist,
      );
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
