import { describe, expect, test } from "bun:test";
import { EN_LABELS, TH_LABELS } from "../src/preview-i18n.ts";

// EN/TH key-table parity guard (AC3): both tables are `Record<string, string>`,
// so the typechecker cannot catch a missing TH key — `tPreview` would silently
// fall back to EN. Assert key-set equality (count-independent, so the test
// never drifts with a hardcoded line total; the EN `ui.seed.promptBody` value
// spans two source lines while the TH one is single-line).
describe("preview-i18n EN/TH label parity", () => {
  test("EN and TH tables expose the exact same key set", () => {
    expect(Object.keys(TH_LABELS).sort()).toEqual(Object.keys(EN_LABELS).sort());
  });

  test("neither table is empty (guards against accidental table wipes)", () => {
    expect(Object.keys(EN_LABELS).length).toBeGreaterThan(0);
    expect(Object.keys(TH_LABELS).length).toBeGreaterThan(0);
  });

  test("all keys are flat ui.* keys", () => {
    for (const key of Object.keys(EN_LABELS)) {
      expect(key.startsWith("ui.")).toBe(true);
    }
  });
});
