import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The recipe page's cast/template editors share one CSV-list helper,
// parseCsvList (route file: projects/[slug]/recipe/+page.svelte). Three sibling
// handlers used to re-inline an identical split/trim/filter block; this refactor
// swaps them for parseCsvList calls with `?? ["Name"]` (name pools) or `?? []`
// (trait pool, slot overrides) fallbacks. Bun imports .svelte files as raw text,
// so to pin the helper's contract by behavior we extract the REAL function
// source from the route file, write it to a temp .ts module and import it —
// the same extract-real-source mechanism peer_chips.test.ts / remove_button.test.ts
// use. The fallback adaptations are pinned as equivalence assertions against the
// legacy inline expressions over a battery of inputs, so a future change to
// parseCsvList semantics (or to a call site) fails here, not in the browser.
const UI_SRC = resolve(import.meta.dir, "../ui/src");
const RECIPE_PAGE = join(UI_SRC, "routes/projects/[slug]/recipe/+page.svelte");
const tmpDir = mkdtempSync(join(tmpdir(), "recipe-parse-csv-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const pageSrc = readFileSync(RECIPE_PAGE, "utf8");
const fnMatch = pageSrc.match(
  /function parseCsvList\(raw: string\): string\[\] \| undefined \{\n[\s\S]*?\n\}/,
);
if (fnMatch === null) {
  throw new Error("parseCsvList not found in recipe +page.svelte");
}

const moduleFile = join(tmpDir, "parse-csv-list.ts");
writeFileSync(moduleFile, `export ${fnMatch[0]}\n`);

type ParseCsvListModule = {
  parseCsvList: (raw: string) => string[] | undefined;
};
const loadHelper = async (): Promise<ParseCsvListModule> =>
  (await import(moduleFile)) as ParseCsvListModule;

// The legacy inline expressions the three call sites used to carry.
const legacyTrimFilter = (raw: string): string[] =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
const legacyFilterBoolean = (raw: string): string[] =>
  raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

const inputs = [
  "",
  " ",
  ",,,",
  "a",
  " a ",
  "a,b",
  "a, b ,c",
  "a,,b",
  ",a,",
  "  name  ,  x  ",
  "a=b, c=d",
  "a\tb",
  "0,false",
  "Name",
];

describe("parseCsvList (recipe page shared CSV helper)", () => {
  test("splits on commas and trims each element, dropping empties", async () => {
    const { parseCsvList } = await loadHelper();
    expect(parseCsvList("a, b ,c")).toEqual(["a", "b", "c"]);
    expect(parseCsvList(" a ,  b  ")).toEqual(["a", "b"]);
    expect(parseCsvList("Name")).toEqual(["Name"]);
  });

  test("returns undefined (not []) for empty/whitespace/comma-only input", async () => {
    const { parseCsvList } = await loadHelper();
    expect(parseCsvList("")).toBeUndefined();
    expect(parseCsvList("   ")).toBeUndefined();
    expect(parseCsvList(",,")).toBeUndefined();
    expect(parseCsvList(" , ")).toBeUndefined();
  });

  test("trims per element only — tabs inside an element survive", async () => {
    const { parseCsvList } = await loadHelper();
    expect(parseCsvList("a\tb")).toEqual(["a\tb"]);
  });
});

describe("fallback adaptations keep the three call sites behavior-identical", () => {
  test("name-pool site: parseCsvList(raw) ?? ['Name'] === legacy empty->['Name']", async () => {
    const { parseCsvList } = await loadHelper();
    for (const raw of inputs) {
      const values = legacyTrimFilter(raw);
      const legacy = values.length > 0 ? values : ["Name"];
      expect(parseCsvList(raw) ?? ["Name"]).toEqual(legacy);
    }
  });

  test("trait-pool site: parseCsvList(raw) ?? [] === legacy trim+length filter", async () => {
    const { parseCsvList } = await loadHelper();
    for (const raw of inputs) {
      expect(parseCsvList(raw) ?? []).toEqual(legacyTrimFilter(raw));
    }
  });

  test("slot-overrides site: parseCsvList(raw) ?? [] === legacy filter(Boolean)", async () => {
    const { parseCsvList } = await loadHelper();
    for (const raw of inputs) {
      expect(parseCsvList(raw) ?? []).toEqual(legacyFilterBoolean(raw));
    }
  });

  test(".filter(Boolean) and .filter((s) => s.length > 0) are equivalent for strings", () => {
    for (const raw of inputs) {
      expect(legacyFilterBoolean(raw)).toEqual(legacyTrimFilter(raw));
    }
  });
});
