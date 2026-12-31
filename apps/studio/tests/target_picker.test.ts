import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";
import { npcTemplateOptions } from "../ui/src/lib/target-picker.ts";

// Bun imports .svelte files as raw source text (no compilation), so to pin the
// picker's rendered behavior we compile the real component source to SSR here
// and render it — the same mechanism SvelteKit uses for SSR output. This keeps
// the 7 deduped call sites' contract (select vs text-input fallback, unknown
// option, label format, aria-labels) enforced by behavior tests, not source
// string matching.
const TARGET_PICKER = resolve(import.meta.dir, "../ui/src/lib/components/TargetPicker.svelte");
const tmpDir = mkdtempSync(join(tmpdir(), "target-picker-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const compiledPicker = (async () => {
  const source = readFileSync(TARGET_PICKER, "utf8");
  const { js } = compile(source, { generate: "server", dev: false, name: "TargetPicker" });
  // The compiled module imports svelte internals by bare specifier; rewrite it
  // to an absolute URL so the temp copy resolves outside the workspace tree.
  const internalServer = import.meta.resolve("svelte/internal/server");
  const code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
  const file = join(tmpDir, "target-picker.mjs");
  writeFileSync(file, code);
  return await import(file);
})();

async function renderPicker(props: Record<string, unknown>): Promise<string> {
  const mod = await compiledPicker;
  const { html } = render(mod.default, { props });
  return html;
}

const noop = (): void => {};

describe("npcTemplateOptions (apps/studio/ui/src/lib/target-picker.ts)", () => {
  it("maps template role to the option label so the shared renderer applies", () => {
    expect(npcTemplateOptions([{ id: "t1", role: "merchant" }])).toEqual([
      { id: "t1", label: "merchant" },
    ]);
  });

  it("preserves order and ignores extra fields", () => {
    // Real npcTemplates carry `category` too; the mapper must drop it.
    const templates: Array<{ id: string; category: string; role: string }> = [
      { id: "b", role: "guard", category: "npc" },
      { id: "a", role: "smith", category: "npc" },
    ];
    expect(npcTemplateOptions(templates)).toEqual([
      { id: "b", label: "guard" },
      { id: "a", label: "smith" },
    ]);
  });

  it("maps an empty template list to an empty option list", () => {
    expect(npcTemplateOptions([])).toEqual([]);
  });
});

describe("TargetPicker (apps/studio/ui/src/lib/components/TargetPicker.svelte)", () => {
  it("renders a select with one 'label (id)' option per entry", async () => {
    const html = await renderPicker({
      options: [
        { id: "health", label: "Health" },
        { id: "resolve", label: "Resolve" },
      ],
      value: "health",
      ariaLabel: "Stat",
      onPick: noop,
    });
    // SSR marks the current value's option `selected` (no value attr on select);
    // the class carries a per-component scope hash, so match the class prefix.
    expect(html).toContain('<select class="select eff-target');
    expect(html).toContain('aria-label="Stat"');
    expect(html).toContain('value="health" selected=""');
    expect(html).toContain(">Health (health)</option>");
    expect(html).toContain(">Resolve (resolve)</option>");
  });

  it("omits the unknown fallback option when the value is among the options", async () => {
    const html = await renderPicker({
      options: [{ id: "health", label: "Health" }],
      value: "health",
      ariaLabel: "Stat",
      onPick: noop,
    });
    expect(html).not.toContain("unknown");
  });

  it("prepends an '(unknown)' fallback option when the value is not among the options", async () => {
    const html = await renderPicker({
      options: [{ id: "health", label: "Health" }],
      value: "mana",
      ariaLabel: "Stat",
      onPick: noop,
    });
    expect(html).toContain('value="mana" selected=""');
    expect(html).toContain(">mana (unknown)</option>");
    // The fallback must come first so the current value stays selected.
    const fallbackIdx = html.indexOf("mana (unknown)");
    const knownIdx = html.indexOf("Health (health)");
    expect(fallbackIdx).toBeGreaterThan(-1);
    expect(knownIdx).toBeGreaterThan(fallbackIdx);
  });

  it("drops the suffix when unknownSuffix is empty (NPC template variant)", async () => {
    const html = await renderPicker({
      options: npcTemplateOptions([{ id: "npc_1", role: "merchant" }]),
      value: "npc_9",
      ariaLabel: "NPC template",
      unknownSuffix: "",
      onPick: noop,
    });
    expect(html).toContain('value="npc_9" selected=""');
    expect(html).toContain(">npc_9</option>");
    expect(html).not.toContain("(unknown)");
    // The role-based label still renders through the shared format.
    expect(html).toContain(">merchant (npc_1)</option>");
  });

  it("appends a custom unknownSuffix when provided", async () => {
    const html = await renderPicker({
      options: [{ id: "a", label: "A" }],
      value: "b",
      ariaLabel: "Stat",
      unknownSuffix: " ??",
      onPick: noop,
    });
    expect(html).toContain(">b ??</option>");
  });

  it("renders a free-text input fallback (aria-label '<x> ID') when options are empty", async () => {
    const html = await renderPicker({
      options: [],
      value: "custom_stat",
      ariaLabel: "Stat",
      onPick: noop,
    });
    expect(html).toContain('<input type="text"');
    expect(html).toContain('class="input eff-target mono');
    expect(html).toContain('aria-label="Stat ID"');
    expect(html).toContain('value="custom_stat"');
    expect(html).not.toContain("<select");
  });

  it("derives the fallback input aria-label per picker kind", async () => {
    for (const [ariaLabel, expected] of [
      ["Axis", "Axis ID"],
      ["Item", "Item ID"],
      ["Milestone", "Milestone ID"],
      ["NPC template", "NPC template ID"],
    ] as const) {
      const html = await renderPicker({ options: [], value: "x", ariaLabel, onPick: noop });
      expect(html).toContain(`aria-label="${expected}"`);
    }
  });
});
