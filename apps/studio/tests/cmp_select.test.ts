import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";

// CmpSelect.svelte is the single source of truth for the CMP_OPS comparator
// dropdown, extracted from the 3 byte-identical blocks in
// CharacterRulesEditor.svelte (cmp stat/axis, cmp_phase, npc_affinity). Bun
// imports .svelte files as raw source text (no compilation), so to pin the
// component's rendered contract we compile the real component source to SSR
// here and render it — the same mechanism target_picker.test.ts uses. This
// enforces the shared component's contract (classes, aria-label passthrough,
// option list and order, current value selected) by behavior, not source
// string matching.
const CMP_SELECT = resolve(import.meta.dir, "../ui/src/lib/components/CmpSelect.svelte");
const tmpDir = mkdtempSync(join(tmpdir(), "cmp-select-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const compiledCmpSelect = (async () => {
  const source = readFileSync(CMP_SELECT, "utf8");
  const { js } = compile(source, { generate: "server", dev: false, name: "CmpSelect" });
  // The compiled module imports svelte internals by bare specifier; rewrite it
  // to an absolute URL so the temp copy resolves outside the workspace tree.
  const internalServer = import.meta.resolve("svelte/internal/server");
  const code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
  const file = join(tmpDir, "cmp-select.mjs");
  writeFileSync(file, code);
  return await import(file);
})();

// Client compile of the same real source: the emitted scoped CSS is what
// styles the select in the browser. Svelte does not propagate a parent
// component's CSS scope to a child component's root element, so the rules
// that style this select (.cond-cmp width, .select-sm compact padding/font)
// must be emitted here — not in CharacterRulesEditor.svelte, where they
// would be stripped as unused and the select would render at DaisyUI
// defaults. This pins that contract at compile level (SSR renders no CSS).
const compiledCmpSelectCss = (async () => {
  const source = readFileSync(CMP_SELECT, "utf8");
  const { css } = compile(source, { generate: "client", dev: false, name: "CmpSelect" });
  return css?.code ?? "";
})();

async function renderCmpSelect(props: Record<string, unknown>): Promise<string> {
  const mod = await compiledCmpSelect;
  const { html } = render(mod.default, { props });
  return html;
}

describe("CmpSelect (apps/studio/ui/src/lib/components/CmpSelect.svelte)", () => {
  it("renders the comparator select with the shared class contract", async () => {
    const html = await renderCmpSelect({ value: "lte", ariaLabel: "Rule 1 comparator" });
    // SSR marks the current value's option `selected`; the class carries a
    // per-component scope hash, so match the class prefix.
    expect(html).toContain('<select class="select select-sm mono cond-cmp');
    expect(html).toContain('aria-label="Rule 1 comparator"');
  });

  it("renders all five CMP_OPS options in order, each labeled with its value", async () => {
    const html = await renderCmpSelect({ value: "eq", ariaLabel: "Rule 2 phase comparator" });
    // SSR appends selected="" to the bound option; the label must still equal the value.
    for (const op of ["lt", "lte", "eq", "gte", "gt"]) {
      expect(html).toMatch(new RegExp(`<option value="${op}"( selected="")?>${op}</option>`));
    }
    // Order matters: the dropdown must list ops in CMP_OPS order.
    let prevIdx = -1;
    for (const op of ["lt", "lte", "eq", "gte", "gt"]) {
      const idx = html.indexOf(`value="${op}"`);
      expect(idx).toBeGreaterThan(prevIdx);
      prevIdx = idx;
    }
  });

  it("marks only the bound value's option as selected", async () => {
    for (const value of ["lt", "lte", "eq", "gte", "gt"] as const) {
      const html = await renderCmpSelect({ value, ariaLabel: "Rule 3 affinity comparator" });
      expect(html).toContain(`value="${value}" selected=""`);
      const selectedCount = (html.match(/selected=""/g) ?? []).length;
      expect(selectedCount).toBe(1);
    }
  });

  it("passes the aria-label through per call site (comparator / phase / affinity)", async () => {
    for (const label of [
      "Rule 1 comparator",
      "Rule 1 phase comparator",
      "Rule 1 affinity comparator",
    ]) {
      const html = await renderCmpSelect({ value: "gte", ariaLabel: label });
      expect(html).toContain(`aria-label="${label}"`);
    }
  });

  it("emits scoped CSS styling the select (width + compact padding/font)", async () => {
    const css = await compiledCmpSelectCss;
    // Both rules must ship in this component's own scoped CSS: the select is
    // its root element, and a parent component's scoped rules cannot reach a
    // child component's root (the compiler would strip them as unused and the
    // select would fall back to DaisyUI defaults — a visual regression that
    // SSR/render tests cannot see).
    expect(css).toMatch(/\.cond-cmp[^{]*\{[^}]*width:\s*68px/);
    expect(css).toMatch(/\.select-sm[^{]*\{[^}]*padding:\s*4px\s+8px/);
    expect(css).toMatch(/\.select-sm[^{]*\{[^}]*font-size:\s*12px/);
  });
});
