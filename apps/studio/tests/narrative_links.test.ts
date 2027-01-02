import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// The storylets detail "Narrative links" section builds one row per referenced
// flag/item through a single shared collectLinkRows helper (extracted from two
// structurally identical loops — the flags and items groups). Bun imports
// .svelte files as raw source text and route files cannot be imported under
// bare bun test, so to pin the helper's behavior we extract its REAL source
// from the route file, write it to a temp module alongside the two type
// definitions it references (mirroring api.ts and the page interface), import
// it, and exercise it — the same mechanism peer_chips.test.ts /
// remove_button.test.ts use. This enforces the shared helper's contract
// (role computation, id sorting/dedup, producer/consumer self-id filtering,
// kind passthrough, missing-bucket fallback) by behavior, not source string
// matching; the typechecker (svelte-check) covers the real file's types.
const UI_SRC = resolve(import.meta.dir, "../ui/src");
const STORYLETS_PAGE = join(UI_SRC, "routes/projects/[slug]/storylets/+page.svelte");
const tmpDir = mkdtempSync(join(tmpdir(), "narrative-links-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

// The helper is top-level in the page script and every brace in its body is
// indented, so the first line-initial "}" closes the function.
const compiled = (async () => {
  const pageSrc = readFileSync(STORYLETS_PAGE, "utf8");
  const fnMatch = pageSrc.match(/function collectLinkRows\([\s\S]*?\n\}/);
  if (fnMatch === null) {
    throw new Error("collectLinkRows helper not found in storylets +page.svelte");
  }
  const moduleSource = `
interface ProducerConsumerEntry {
  producers: string[];
  consumers: string[];
}
interface NarrativeLinkRow {
  kind: "flag" | "item";
  id: string;
  role: "read" | "write" | "both";
  producers: string[];
  consumers: string[];
}
${fnMatch[0]}
export { collectLinkRows };
`;
  const moduleFile = join(tmpDir, "collect-link-rows.ts");
  writeFileSync(moduleFile, moduleSource);
  return import(moduleFile);
})();

interface PcBucket {
  [id: string]: { producers: string[]; consumers: string[] };
}

interface Row {
  kind: "flag" | "item";
  id: string;
  role: "read" | "write" | "both";
  producers: string[];
  consumers: string[];
}

async function rows(
  readIds: string[],
  writeA: string[],
  writeB: string[],
  bucket: PcBucket = {},
  kind: "flag" | "item" = "flag",
  selfId = "self",
): Promise<Row[]> {
  const { collectLinkRows } = await compiled;
  return collectLinkRows(readIds, writeA, writeB, bucket, kind, selfId);
}

describe("collectLinkRows (storylets +page.svelte narrativeLinks helper)", () => {
  it("computes the role per id: read-only, write-only, and both", async () => {
    const result = await rows(["r_only", "rw"], ["w_only", "rw"], ["wb_only"], {}, "flag", "self");
    const byId = new Map(result.map((row) => [row.id, row.role]));
    expect(byId.get("r_only")).toBe("read");
    expect(byId.get("w_only")).toBe("write");
    expect(byId.get("wb_only")).toBe("write");
    expect(byId.get("rw")).toBe("both");
  });

  it("treats the second write array (writeB) as a write on its own", async () => {
    // Flags: flagsWritten vs flagsCleared; items: itemsAdded vs itemsRemoved.
    const clearedOnly = await rows([], [], ["cleared"], {}, "flag", "self");
    expect(clearedOnly).toEqual([
      { kind: "flag", id: "cleared", role: "write", producers: [], consumers: [] },
    ]);
    const removedOnly = await rows([], [], ["removed"], {}, "item", "self");
    expect(removedOnly).toEqual([
      { kind: "item", id: "removed", role: "write", producers: [], consumers: [] },
    ]);
  });

  it("unions the three id arrays, dedups, and sorts lexicographically", async () => {
    const result = await rows(["b", "a", "a"], ["c", "a"], ["b", "z"], {}, "flag", "self");
    expect(result.map((row) => row.id)).toEqual(["a", "b", "c", "z"]);
  });

  it("passes the kind literal through to every row", async () => {
    const flags = await rows(["f"], [], [], {}, "flag", "self");
    const items = await rows(["i"], [], [], {}, "item", "self");
    expect(flags[0]?.kind).toBe("flag");
    expect(items[0]?.kind).toBe("item");
  });

  it("filters the selected storylet's own id out of producers and consumers", async () => {
    const result = await rows(
      ["f"],
      [],
      [],
      { f: { producers: ["self", "p1"], consumers: ["self", "c1"] } },
      "flag",
      "self",
    );
    expect(result).toEqual([
      { kind: "flag", id: "f", role: "read", producers: ["p1"], consumers: ["c1"] },
    ]);
  });

  it("keeps other storylets' ids in producers and consumers", async () => {
    const result = await rows(
      ["f"],
      [],
      [],
      { f: { producers: ["other"], consumers: ["third"] } },
      "flag",
      "self",
    );
    expect(result[0]?.producers).toEqual(["other"]);
    expect(result[0]?.consumers).toEqual(["third"]);
  });

  it("yields empty producer/consumer lists for ids missing from the bucket", async () => {
    const result = await rows(["ghost"], [], [], {}, "flag", "self");
    expect(result).toEqual([
      { kind: "flag", id: "ghost", role: "read", producers: [], consumers: [] },
    ]);
  });

  it("returns no rows when all three ref arrays are empty", async () => {
    expect(
      await rows([], [], [], { f: { producers: ["x"], consumers: ["y"] } }, "flag", "self"),
    ).toEqual([]);
  });
});
