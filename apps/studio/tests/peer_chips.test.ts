import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";

// The storylets detail "References" section renders producer/consumer chips via
// a single shared peerChips snippet (extracted from two byte-identical blocks).
// Bun imports .svelte files as raw source text (no compilation), so to pin the
// snippet's rendered behavior we extract the REAL snippet source from the route
// file, wrap it in a minimal component whose stubs feed it the same values the
// route provides (storyletById, selectStorylet, localizedTitle, currentLocale),
// compile it to SSR and render it — the same mechanism remove_button.test.ts
// uses. This enforces the shared snippet's contract (chip markup, jump button
// vs static fallback, label passthrough, empty-list suppression) by behavior,
// not source string matching.
const UI_SRC = resolve(import.meta.dir, "../ui/src");
const STORYLETS_PAGE = join(UI_SRC, "routes/projects/[slug]/storylets/+page.svelte");
const tmpDir = mkdtempSync(join(tmpdir(), "peer-chips-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const internalServer = import.meta.resolve("svelte/internal/server");

const pageSrc = readFileSync(STORYLETS_PAGE, "utf8");
const snippetMatch = pageSrc.match(
  /\{#snippet peerChips\(peers: string\[\], dirLabel: string, currentLocale: string\)\}\n[\s\S]*?\n\{\/snippet\}/,
);
if (snippetMatch === null) {
  throw new Error("peerChips snippet not found in storylets +page.svelte");
}

// Minimal component: props feed the stubs; the extracted snippet is rendered
// verbatim with the given peers/label. No type annotations needed here — the
// compiler strips them at runtime and svelte-check covers the real file.
const wrapperSource = `<script lang="ts">
  let { peers, dirLabel, storyletById, selectStorylet, localizedTitle, currentLocale } = $props();
</script>
${snippetMatch[0]}
{@render peerChips(peers, dirLabel, currentLocale)}
`;

const { js } = compile(wrapperSource, { generate: "server", dev: false, name: "PeerChipsTest" });
const code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
const compiledFile = join(tmpDir, "peer-chips.mjs");
writeFileSync(compiledFile, code);
const compiled = import(compiledFile);

interface StubStorylet {
  id: string;
  title: string;
  translations: Record<string, { title?: string } | undefined>;
}

async function renderChips(
  peers: string[],
  dirLabel: string,
  storylets: StubStorylet[] = [],
): Promise<string> {
  const mod = await compiled;
  const { html } = render(mod.default, {
    props: {
      peers,
      dirLabel,
      storyletById: new Map(storylets.map((s) => [s.id, s])),
      selectStorylet: (_id: string, _recordHistory: boolean) => {},
      localizedTitle: (s: StubStorylet, lang: string) => {
        const t = s.translations[lang]?.title;
        return t?.trim() ? t : s.title;
      },
      currentLocale: "en",
    },
  });
  return html;
}

const alice: StubStorylet = {
  id: "a",
  title: "Fallback Title",
  translations: { en: { title: "Alice's Tale" } },
};

describe("peerChips snippet (storylets +page.svelte References section)", () => {
  it("renders known peers as jump buttons with localized title and id", async () => {
    const html = await renderChips(["a"], "Produced by", [alice]);
    expect(html).toContain('<div class="peer-group">');
    expect(html).toContain('<span class="peer-dir">Produced by</span>');
    expect(html).toContain('<div class="peer-chips">');
    expect(html).toContain('<button type="button" class="peer-jump"');
    expect(html).toContain('<span class="peer-jump-title">Alice\'s Tale</span>');
    expect(html).toContain('<span class="mono peer-jump-id">a</span>');
  });

  it("falls back to localizedTitle when the locale has no translation", async () => {
    const html = await renderChips(["a"], "Consumed by", [
      { id: "a", title: "Plain Title", translations: {} },
    ]);
    expect(html).toContain('<span class="peer-jump-title">Plain Title</span>');
  });

  it("renders unknown peers as static mono chips (no jump button)", async () => {
    const html = await renderChips(["ghost", "a"], "Produced by", [alice]);
    expect(html).toContain('<span class="peer-static mono">ghost</span>');
    // The known peer still renders as a button in the same group.
    expect(html).toContain('<span class="peer-jump-title">Alice\'s Tale</span>');
  });

  it("passes the direction label through to the peer-dir span", async () => {
    const produced = await renderChips([], "Produced by");
    const consumed = await renderChips([], "Consumed by");
    // Empty lists suppress the whole group; verify labels via non-empty lists.
    const p = await renderChips(["a"], "Produced by", [alice]);
    const c = await renderChips(["a"], "Consumed by", [alice]);
    expect(p).toContain('<span class="peer-dir">Produced by</span>');
    expect(c).toContain('<span class="peer-dir">Consumed by</span>');
    expect(produced).not.toContain("peer-group");
    expect(consumed).not.toContain("peer-group");
  });

  it("renders nothing for an empty peer list", async () => {
    const html = await renderChips([], "Produced by");
    // Svelte SSR emits comment anchors around the {#if} block; strip them —
    // no visible markup may remain.
    expect(html.replace(/<!--[\s\S]*?-->/g, "")).toBe("");
  });
});

// Wiring guards: both References call sites must go through the shared snippet
// with the correct list and label (the dedupe contract), and the route must not
// re-inline the duplicated chip markup.
describe("storylets +page.svelte peer-chip wiring", () => {
  it("renders producers and consumers through peerChips with their labels", () => {
    expect(pageSrc).toContain('{@render peerChips(link.producers, "Produced by", currentLocale)}');
    expect(pageSrc).toContain('{@render peerChips(link.consumers, "Consumed by", currentLocale)}');
  });

  it("keeps a single snippet definition (no re-inlined chip blocks)", () => {
    expect((pageSrc.match(/\{#snippet peerChips/g) ?? []).length).toBe(1);
    expect((pageSrc.match(/class="peer-group"/g) ?? []).length).toBe(1);
    expect((pageSrc.match(/class="peer-static mono"/g) ?? []).length).toBe(1);
  });
});
