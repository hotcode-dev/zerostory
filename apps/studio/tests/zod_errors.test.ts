import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { formatZodError } from "../ui/src/lib/zod-errors.ts";

const UI_SRC = resolve(import.meta.dir, "../ui/src");
const SHARED_MODULE = join(UI_SRC, "lib", "zod-errors.ts");
const RECIPE_PAGE = join(UI_SRC, "routes/projects/[slug]/recipe/+page.svelte");
const STORYLETS_PAGE = join(UI_SRC, "routes/projects/[slug]/storylets/+page.svelte");

// Behavior pins for the shared helper: any change to the output format (the
// 5-issue cap, the separator, the "(root)" fallback) must be deliberate.
describe("formatZodError (apps/studio/ui/src/lib/zod-errors.ts)", () => {
  it("joins nested path segments with dots and appends ': ' + message", () => {
    expect(formatZodError([{ path: ["stats", 0, "id"], message: "Required" }])).toBe(
      "stats.0.id: Required",
    );
  });

  it("renders an empty path as '(root)'", () => {
    expect(formatZodError([{ path: [], message: "Invalid input" }])).toBe("(root): Invalid input");
  });

  it("stringifies numeric path segments", () => {
    expect(formatZodError([{ path: [0], message: "bad" }])).toBe("0: bad");
  });

  it("joins multiple issues with '; ' preserving input order", () => {
    const out = formatZodError([
      { path: ["a"], message: "first" },
      { path: ["b", "c"], message: "second" },
    ]);
    expect(out).toBe("a: first; b.c: second");
  });

  it("caps output at the first 5 issues, in order", () => {
    const issues = Array.from({ length: 8 }, (_, i) => ({ path: [`p${i}`], message: `m${i}` }));
    expect(formatZodError(issues)).toBe("p0: m0; p1: m1; p2: m2; p3: m3; p4: m4");
  });

  it("keeps all issues when there are exactly 5", () => {
    const issues = Array.from({ length: 5 }, (_, i) => ({ path: [`p${i}`], message: `m${i}` }));
    expect(formatZodError(issues)).toBe("p0: m0; p1: m1; p2: m2; p3: m3; p4: m4");
  });

  it("returns an empty string for no issues", () => {
    expect(formatZodError([])).toBe("");
  });
});

// Dedup guards: the recipe and storylets pages previously carried byte-identical
// private copies of formatZodError; the shared module is now the single source.
describe("formatZodError dedup: single source of truth", () => {
  const shared = readFileSync(SHARED_MODULE, "utf8");
  const recipe = readFileSync(RECIPE_PAGE, "utf8");
  const storylets = readFileSync(STORYLETS_PAGE, "utf8");

  it("defines formatZodError exactly once, as an export in the shared module", () => {
    expect((shared.match(/function formatZodError\(/g) ?? []).length).toBe(1);
    expect(shared).toContain("export function formatZodError");
  });

  it("keeps no private copies and imports the shared helper in both route pages", () => {
    for (const src of [recipe, storylets]) {
      expect(src).not.toContain("function formatZodError");
      expect(
        (src.match(/import \{ formatZodError \} from "\$lib\/zod-errors";/g) ?? []).length,
      ).toBe(1);
      // Each page keeps its two original call sites (mode switch + save).
      expect((src.match(/formatZodError\(/g) ?? []).length).toBe(2);
    }
  });

  it("preserves the original error-message prefixes at all four call sites", () => {
    expect(recipe).toContain("Cannot switch to Form view — schema error: ${formatZodError(");
    expect(recipe).toContain("Validation failed: ${formatZodError(");
    expect(storylets).toContain("Schema error — fix before leaving Raw JSON: ${formatZodError(");
    expect(storylets).toContain("Validation failed: ${formatZodError(");
  });
});
