import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";

// Bun imports .svelte files as raw source text (no compilation), so to pin the
// shared toggle row's rendered behavior we compile the REAL component source to
// SSR here and render it — the same mechanism remove_button.test.ts uses. The
// 7 deduped recipe-page call sites (ending secret, item "Sold in Shop", scene
// media, QA, MC character, identity, cast) all rely on this contract: the
// `.toggle-row compact` label wrapper, the checkbox bound to `checked`, and the
// children snippet rendered inside the span — including the one site whose
// label carries inline <code> markup. Event wiring beyond prop extraction is
// browser-only; the `onchange: (checked: boolean) => void` contract is pinned
// by the component's typed props + svelte-check on the call sites.
const TOGGLE_ROW = resolve(import.meta.dir, "../ui/src/lib/components/ToggleRow.svelte");
const tmpDir = mkdtempSync(join(tmpdir(), "toggle-row-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const internalServer = import.meta.resolve("svelte/internal/server");
const source = readFileSync(TOGGLE_ROW, "utf8");
const { js, css } = compile(source, { generate: "server", dev: false, name: "ToggleRowTest" });
const code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
const compiledFile = join(tmpDir, "toggle-row.mjs");
writeFileSync(compiledFile, code);
const compiled = import(compiledFile);

// A compiled snippet is a function that pushes its markup onto the SSR
// renderer (see svelte/compiler output for {@render children()}); the stubs
// below mirror that exact interface so the children prop receives what a real
// call site's snippet would.
function textSnippet(text: string) {
  return (renderer: { push: (s: string) => void }) => renderer.push(text);
}

async function renderRow(props: Record<string, unknown>): Promise<string> {
  const mod = await compiled;
  const { html } = render(mod.default, { props });
  return html;
}

const noop = (): void => {};

describe("ToggleRow (apps/studio/ui/src/lib/components/ToggleRow.svelte)", () => {
  it("renders the label/checkbox/span contract with the checked attribute when true", async () => {
    const html = await renderRow({
      checked: true,
      onchange: noop,
      children: textSnippet("Secret"),
    });
    expect(html).toContain('<label class="toggle-row compact');
    expect(html).toContain('<input type="checkbox" checked=""/>');
    expect(html).toContain("<span>Secret");
    expect(html).toContain("</span></label>");
  });

  it("omits the checked attribute when false (Boolean() semantics of all 7 call sites)", async () => {
    const html = await renderRow({
      checked: false,
      onchange: noop,
      children: textSnippet("Custom QA"),
    });
    expect(html).toContain('<input type="checkbox"/>');
    expect(html).not.toContain("checked");
    expect(html).toContain("<span>Custom QA");
  });

  it("passes rich label content through unescaped (MC character site's inline <code>)", async () => {
    const html = await renderRow({
      checked: false,
      onchange: noop,
      children: textSnippet(
        `Enable MC Reactive Character (human Cast templates can reuse <code class="mono">mc</code>)`,
      ),
    });
    expect(html).toContain(
      `<span>Enable MC Reactive Character (human Cast templates can reuse <code class="mono">mc</code>)`,
    );
    expect(html).not.toContain("&lt;code");
  });

  it("keeps the .toggle-row/.toggle-row.compact scoped styles with the component", async () => {
    // The recipe page's .toggle-row.compact rule was removed with the 7 inline
    // blocks; Svelte scopes styles per component, so the component must own the
    // rules or the toggles lose their layout/colors (the orphaned-CSS trap).
    const cssCode = css?.code ?? "";
    expect(cssCode).toMatch(/\.toggle-row[^{]*\{[^}]*inline-flex/);
    expect(cssCode).toMatch(/\.toggle-row\.compact[^{]*\{[^}]*12\.5px/);
    expect(cssCode).toContain("var(--ink-secondary)");
  });
});
