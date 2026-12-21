import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type HarnessDiagnostic,
  type I18nLock,
  I18nLockSchema,
  type LocaleChunk,
} from "@zerostory/schema";
import { confinePath, writeFileAtomic } from "./fs-security.ts";

export interface LocaleDiffReport {
  locale: string;
  lockFileExists: boolean;
  missingKeys: string[];
  staleKeys: string[];
  orphanedKeys: string[];
  lockUpdated: boolean;
}

export interface I18nDiffResult {
  ok: boolean;
  reports: LocaleDiffReport[];
  diagnostics: HarnessDiagnostic[];
}

function hashText(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function flattenLocaleChunks(
  chunks: Record<string, LocaleChunk> | undefined,
): Record<string, string> {
  const flat: Record<string, string> = {};
  if (!chunks) return flat;
  for (const chunkId of Object.keys(chunks).sort()) {
    const chunk = chunks[chunkId];
    if (!chunk) continue;
    for (const key of Object.keys(chunk).sort()) {
      flat[key] = chunk[key] ?? "";
    }
  }
  return flat;
}

export function runI18nDiff(options: {
  worldDir: string;
  defaultLocale: string;
  locales: ReadonlyArray<string>;
  compiledLocales: Record<string, Record<string, LocaleChunk>>;
  targetLocale?: string;
  updateLock?: boolean;
  allLocales?: boolean;
  allowPartial?: boolean;
}): I18nDiffResult {
  const secondaryLocales = options.locales.filter((l) => l !== options.defaultLocale);
  const selected = options.targetLocale
    ? secondaryLocales.filter((l) => l === options.targetLocale)
    : secondaryLocales;

  const baseFlat = flattenLocaleChunks(options.compiledLocales[options.defaultLocale]);
  const baseHashes: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseFlat)) {
    baseHashes[k] = hashText(v);
  }

  const reports: LocaleDiffReport[] = [];
  const diagnostics: HarnessDiagnostic[] = [];

  if (options.updateLock && !options.targetLocale && !options.allLocales) {
    diagnostics.push({
      severity: "error",
      tier: 2,
      code: "I18N_UPDATE_LOCK_SCOPE_REQUIRED",
      message: "--update-lock requires either --locale <lang> or --all-locales.",
    });
    return { ok: false, reports, diagnostics };
  }

  for (const lang of selected) {
    const relLock = `.zerostory-i18n/${lang}.lock.json`;
    const lockPath = join(options.worldDir, relLock);
    let existingLock: I18nLock | null = null;
    if (existsSync(lockPath)) {
      try {
        const safeLock = confinePath(options.worldDir, relLock, relLock);
        existingLock = I18nLockSchema.parse(JSON.parse(readFileSync(safeLock, "utf8")));
      } catch (err) {
        diagnostics.push({
          severity: "error",
          tier: 1,
          code: "I18N_INVALID_LOCKFILE",
          locale: lang,
          file: relLock,
          message: `Invalid lockfile: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    const targetFlat = flattenLocaleChunks(options.compiledLocales[lang]);
    const missingKeys: string[] = [];
    const staleKeys: string[] = [];
    const orphanedKeys: string[] = [];

    for (const [key, hash] of Object.entries(baseHashes)) {
      if (targetFlat[key] === undefined) {
        missingKeys.push(key);
      } else if (existingLock && existingLock.hashes[key] !== hash) {
        staleKeys.push(key);
      }
    }
    for (const key of Object.keys(targetFlat)) {
      if (baseHashes[key] === undefined) {
        orphanedKeys.push(key);
      }
    }

    if (!existingLock) {
      diagnostics.push({
        severity: "warning",
        tier: 2,
        code: "I18N_LOCKFILE_MISSING",
        locale: lang,
        file: relLock,
        message: `Missing lockfile ${relLock}; baseline stale-key tracking is not yet initialized.`,
        hint: `Run: zerostory i18n diff --update-lock --locale ${lang}`,
      });
    }

    for (const key of missingKeys) {
      diagnostics.push({
        severity: "error",
        tier: 2,
        code: "I18N_MISSING_KEY",
        locale: lang,
        entityId: key,
        message: `Missing translation key "${key}" in locale "${lang}".`,
      });
    }
    for (const key of staleKeys) {
      diagnostics.push({
        severity: "warning",
        tier: 2,
        code: "I18N_STALE_KEY",
        locale: lang,
        entityId: key,
        message: `Default-locale text changed for "${key}" since ${relLock} was last updated.`,
      });
    }
    for (const key of orphanedKeys) {
      diagnostics.push({
        severity: "warning",
        tier: 2,
        code: "I18N_ORPHANED_KEY",
        locale: lang,
        entityId: key,
        message: `Translation key "${key}" in locale "${lang}" no longer exists in ${options.defaultLocale}.`,
      });
    }

    let lockUpdated = false;
    if (options.updateLock) {
      if (missingKeys.length > 0 && !options.allowPartial) {
        diagnostics.push({
          severity: "error",
          tier: 2,
          code: "I18N_UPDATE_LOCK_MISSING_KEYS",
          locale: lang,
          file: relLock,
          message: `Cannot update ${relLock} while ${missingKeys.length} key(s) are missing. Pass --allow-partial to record only translated keys.`,
        });
      } else {
        const nextHashes: Record<string, string> = {};
        for (const [key, hash] of Object.entries(baseHashes)) {
          if (targetFlat[key] !== undefined) {
            nextHashes[key] = hash;
          }
        }
        const safeOut = confinePath(options.worldDir, relLock, relLock);
        mkdirSync(dirname(safeOut), { recursive: true });
        writeFileAtomic(
          safeOut,
          `${JSON.stringify({ version: 1, locale: lang, hashes: nextHashes }, null, 2)}\n`,
        );
        lockUpdated = true;
      }
    }

    reports.push({
      locale: lang,
      lockFileExists: existingLock !== null,
      missingKeys,
      staleKeys,
      orphanedKeys,
      lockUpdated,
    });
  }

  return {
    ok: diagnostics.every((d) => d.severity !== "error"),
    reports,
    diagnostics,
  };
}
