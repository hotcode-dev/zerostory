import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// ---------------------------------------------------------------------------
// Source guards: lock the dead-export removal (resolveSkillFilePath,
// checkWorldPathExists) so the unused wrappers can never silently
// reappear, and so the surviving sibling exports they sit next to are
// never deleted by an over-broad edit.
// ---------------------------------------------------------------------------

const ASSETS_SRC = resolve(import.meta.dir, "../src/assets.ts");
const ENVELOPE_SRC = resolve(import.meta.dir, "../src/envelope.ts");
const assetsSrc = readFileSync(ASSETS_SRC, "utf8");
const envelopeSrc = readFileSync(ENVELOPE_SRC, "utf8");

describe("cli dead-export removal (source guards)", () => {
  test("resolveSkillFilePath is gone from assets.ts", () => {
    expect(assetsSrc).not.toContain("resolveSkillFilePath");
  });

  test("checkWorldPathExists is gone from envelope.ts", () => {
    expect(envelopeSrc).not.toContain("checkWorldPathExists");
  });

  test("envelope.ts no longer imports join, but keeps resolve", () => {
    expect(envelopeSrc).toContain('import { resolve } from "node:path";');
    expect(envelopeSrc).not.toMatch(/import \{[^}]*\bjoin\b[^}]*\} from "node:path"/);
  });

  test("assets.ts keeps the join import for the surviving SKILL.md/world.json checks", () => {
    expect(assetsSrc).toContain('import { join, resolve } from "node:path";');
  });

  test("sibling exports in assets.ts survive exactly once each", () => {
    for (const name of [
      "resolveSkillDirPath",
      "resolveWebShellDir",
      "resolveLighthouseTemplateDir",
    ]) {
      expect((assetsSrc.match(new RegExp(`export function ${name}\\(`, "g")) ?? []).length).toBe(1);
    }
  });

  test("envelope.ts keeps its remaining exports", () => {
    expect(envelopeSrc).toContain("export function resolveWorldDir(");
    expect(envelopeSrc).toContain("export function getCliVersion(");
  });
});
