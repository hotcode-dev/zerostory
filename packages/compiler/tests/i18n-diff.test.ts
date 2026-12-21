import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runI18nDiff } from "../src/i18n-diff.ts";

const tempDirs: string[] = [];

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "zs-i18n-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("i18n-diff", () => {
  test("warns when lockfile is missing and detects missing keys", () => {
    const dir = makeTemp();
    const res = runI18nDiff({
      worldDir: dir,
      defaultLocale: "en",
      locales: ["en", "th"],
      compiledLocales: {
        en: { global: { "a.title": "Hello", "a.body": "World" } },
        th: { global: { "a.title": "สวัสดี" } },
      },
    });
    expect(res.ok).toBe(false);
    expect(res.reports[0]?.lockFileExists).toBe(false);
    expect(res.reports[0]?.missingKeys).toEqual(["a.body"]);
    expect(res.diagnostics.some((d) => d.code === "I18N_LOCKFILE_MISSING")).toBe(true);
    expect(res.diagnostics.some((d) => d.code === "I18N_MISSING_KEY")).toBe(true);
  });

  test("enforces --update-lock scope and missing-key guard unless --allow-partial", () => {
    const dir = makeTemp();
    const baseOpts = {
      worldDir: dir,
      defaultLocale: "en",
      locales: ["en", "th", "ja"],
      compiledLocales: {
        en: { global: { "a.title": "Hello", "a.body": "World" } },
        th: { global: { "a.title": "สวัสดี" } },
        ja: { global: { "a.title": "こんにちは", "a.body": "世界" } },
      },
    };

    const unscoped = runI18nDiff({ ...baseOpts, updateLock: true });
    expect(unscoped.ok).toBe(false);
    expect(unscoped.diagnostics[0]?.code).toBe("I18N_UPDATE_LOCK_SCOPE_REQUIRED");

    const blocked = runI18nDiff({ ...baseOpts, updateLock: true, targetLocale: "th" });
    expect(blocked.ok).toBe(false);
    expect(blocked.diagnostics.some((d) => d.code === "I18N_UPDATE_LOCK_MISSING_KEYS")).toBe(true);
    expect(existsSync(join(dir, ".zerostory-i18n/th.lock.json"))).toBe(false);

    const partial = runI18nDiff({
      ...baseOpts,
      updateLock: true,
      targetLocale: "th",
      allowPartial: true,
    });
    expect(partial.reports[0]?.lockUpdated).toBe(true);
    expect(existsSync(join(dir, ".zerostory-i18n/th.lock.json"))).toBe(true);
    // Per-locale isolation: ja lockfile was NOT touched
    expect(existsSync(join(dir, ".zerostory-i18n/ja.lock.json"))).toBe(false);
  });

  test("detects stale and orphaned keys after updating lockfile", () => {
    const dir = makeTemp();
    const first = runI18nDiff({
      worldDir: dir,
      defaultLocale: "en",
      locales: ["en", "th"],
      compiledLocales: {
        en: { global: { k1: "One", k2: "Two" } },
        th: { global: { k1: "หนึ่ง", k2: "สอง" } },
      },
      updateLock: true,
      targetLocale: "th",
    });
    expect(first.ok).toBe(true);
    const lock = JSON.parse(readFileSync(join(dir, ".zerostory-i18n/th.lock.json"), "utf8"));
    expect(lock.locale).toBe("th");

    const second = runI18nDiff({
      worldDir: dir,
      defaultLocale: "en",
      locales: ["en", "th"],
      compiledLocales: {
        en: { global: { k1: "One (edited)" } },
        th: { global: { k1: "หนึ่ง", k2: "สอง" } },
      },
    });
    expect(second.ok).toBe(true);
    expect(second.reports[0]?.staleKeys).toEqual(["k1"]);
    expect(second.reports[0]?.orphanedKeys).toEqual(["k2"]);
  });
});
