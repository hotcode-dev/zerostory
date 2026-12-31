import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";

// Bun imports .svelte files as raw source text (no compilation), so to pin the
// shared remove-button's rendered behavior we compile the real component source
// (plus its Icon dependency) to SSR here and render it — the same mechanism
// SvelteKit uses for SSR output. This keeps the 12 deduped call sites' contract
// (aria-label, disabled, icon size, optional trailing "Remove" text, inline
// style) enforced by behavior tests, not source string matching.
const REMOVE_BUTTON = resolve(import.meta.dir, "../ui/src/lib/components/RemoveButton.svelte");
const ICON = resolve(import.meta.dir, "../ui/src/lib/components/Icon.svelte");
const tmpDir = mkdtempSync(join(tmpdir(), "remove-button-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const internalServer = import.meta.resolve("svelte/internal/server");

// The compiled module imports svelte internals (and, for RemoveButton, the Icon
// component) by bare specifier; rewrite them to resolvable absolute paths so the
// temp copies load outside the workspace tree (the $lib alias does not resolve
// under bare bun test).
function compileToServerModule(
  sourcePath: string,
  outName: string,
  rewriteSpecifiers: Record<string, string> = {},
) {
  const source = readFileSync(sourcePath, "utf8");
  const { js } = compile(source, { generate: "server", dev: false, name: "RemoveButtonTest" });
  let code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
  for (const [specifier, replacement] of Object.entries(rewriteSpecifiers)) {
    code = code.replace(JSON.stringify(specifier), JSON.stringify(replacement));
  }
  const file = join(tmpDir, outName);
  writeFileSync(file, code);
  return import(file);
}

const compiledButton = (async () => {
  // Compile + write Icon first: RemoveButton's compiled module imports it via
  // the temp path rewritten below, so the file must exist on disk beforehand.
  await compileToServerModule(ICON, "icon.mjs");
  return compileToServerModule(REMOVE_BUTTON, "remove-button.mjs", {
    "$lib/components/Icon.svelte": join(tmpDir, "icon.mjs"),
  });
})();

async function renderButton(props: Record<string, unknown>): Promise<string> {
  const mod = await compiledButton;
  const { html } = render(mod.default, { props });
  return html;
}

const noop = (): void => {};

describe("RemoveButton (apps/studio/ui/src/lib/components/RemoveButton.svelte)", () => {
  it("renders the ghost small button with the trash icon at the default size 14", async () => {
    const html = await renderButton({ ariaLabel: "Remove chunk chunk_day3", onclick: noop });
    expect(html).toContain('<button type="button" class="btn btn-ghost btn-sm"');
    expect(html).toContain('aria-label="Remove chunk chunk_day3"');
    // The real Icon component renders the trash glyph as an svg at width/height = size.
    expect(html).toContain('width="14" height="14"');
    expect(html).toContain("M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6");
  });

  it("omits the disabled attribute by default and renders it when disabled is true", async () => {
    const enabled = await renderButton({ ariaLabel: "Remove axis a1", onclick: noop });
    expect(enabled).not.toContain("disabled");
    const disabled = await renderButton({
      ariaLabel: "Remove stat hp",
      onclick: noop,
      disabled: true,
    });
    expect(disabled).toContain('disabled=""');
  });

  it("honors a custom iconSize (name-pool call site uses 13)", async () => {
    const html = await renderButton({
      ariaLabel: "Remove pool common",
      onclick: noop,
      iconSize: 13,
    });
    expect(html).toContain('width="13" height="13"');
    expect(html).not.toContain('width="14"');
  });

  it("renders no trailing text by default and ' Remove' when withText is set", async () => {
    const plain = await renderButton({ ariaLabel: "Remove item gold", onclick: noop });
    // Every real aria-label starts with "Remove" (no leading space), so a
    // leading-space " Remove" substring can only come from the text node.
    expect(plain).not.toContain(" Remove");
    const labeled = await renderButton({
      ariaLabel: "Remove profile mc",
      onclick: noop,
      withText: true,
    });
    // The leading space keeps the label separated from the icon glyph.
    expect(labeled).toContain(" Remove");
  });

  it("passes an explicit style through to the button (profile call site) and omits it otherwise", async () => {
    const styled = await renderButton({
      ariaLabel: "Remove profile mc",
      onclick: noop,
      style: "align-self: flex-end;",
    });
    expect(styled).toContain('style="align-self: flex-end;"');
    const unstyled = await renderButton({ ariaLabel: "Remove template t1", onclick: noop });
    expect(unstyled).not.toContain("style=");
  });
});
