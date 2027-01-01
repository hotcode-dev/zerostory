import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";
import {
  CHARACTER_STYLE_IDS,
  buildGeneratorConfig,
  clampVariants,
} from "../ui/src/lib/dicebear-generator.ts";

// Behavior pins for the shared DiceBear generator fields, deduped from the two
// inline generator-blocks (MC tab + character-profile tab) in the recipe editor.
// The pure helpers (clamp/config-build) are unit-tested directly; the component's
// rendered contract (style options, None option, aria-label prefixes, seed/
// variants fields, variants min/max/step) is pinned by compiling the real
// component source to SSR and rendering it — the same mechanism
// remove_button.test.ts / target_picker.test.ts use. Tests import the real UI
// source (relative path, explicit .ts — the $lib alias does not resolve under
// bare bun test).
const DICEBEAR_FIELDS = resolve(
  import.meta.dir,
  "../ui/src/lib/components/DiceBearGeneratorFields.svelte",
);
const tmpDir = mkdtempSync(join(tmpdir(), "dicebear-fields-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const internalServer = import.meta.resolve("svelte/internal/server");

// The compiled module imports svelte internals and the shared lib by bare
// specifier; rewrite both to resolvable absolute paths so the temp copy loads
// outside the workspace tree. The lib's own `import type` from @zerostory/schema
// is erased by the TS transpiler, so no schema resolution is needed at runtime.
const compiledFields = (async () => {
  const source = readFileSync(DICEBEAR_FIELDS, "utf8");
  const { js } = compile(source, { generate: "server", dev: false, name: "DiceBearFields" });
  let code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
  code = code.replace(
    /(['"])\$lib\/dicebear-generator\1/g,
    JSON.stringify(resolve(import.meta.dir, "../ui/src/lib/dicebear-generator.ts")),
  );
  const file = join(tmpDir, "dicebear-fields.mjs");
  writeFileSync(file, code);
  return await import(file);
})();

async function renderFields(props: Record<string, unknown>): Promise<string> {
  const mod = await compiledFields;
  const { html } = render(mod.default, { props });
  return html;
}

const noop = (): void => {};

describe("clampVariants (apps/studio/ui/src/lib/dicebear-generator.ts)", () => {
  it("keeps in-range integers unchanged", () => {
    expect(clampVariants("1")).toBe(1);
    expect(clampVariants("5")).toBe(5);
    expect(clampVariants("16")).toBe(16);
  });

  it("clamps below the minimum and above the maximum into [1, 16]", () => {
    expect(clampVariants("0")).toBe(1);
    expect(clampVariants("-5")).toBe(1);
    expect(clampVariants("17")).toBe(16);
    expect(clampVariants("999")).toBe(16);
  });

  it("truncates fractional values toward zero before clamping", () => {
    expect(clampVariants("3.9")).toBe(3);
    expect(clampVariants("0.5")).toBe(1); // trunc → 0 → clamped up to 1
  });

  it("falls back to 1 for non-finite input (empty, NaN, Infinity)", () => {
    expect(clampVariants("")).toBe(1);
    expect(clampVariants("abc")).toBe(1);
    expect(clampVariants("Infinity")).toBe(1);
  });
});

describe("buildGeneratorConfig (apps/studio/ui/src/lib/dicebear-generator.ts)", () => {
  it("clears the generator (undefined) for the empty 'None (static pack)' value", () => {
    expect(buildGeneratorConfig("", "existing", "fallback")).toBeUndefined();
    expect(buildGeneratorConfig("", undefined, "fallback")).toBeUndefined();
  });

  it("keeps the existing seed when one is present", () => {
    expect(buildGeneratorConfig("cats", "my-seed", "fallback")).toEqual({
      kind: "dicebear",
      styleId: "cats",
      seed: "my-seed",
    });
  });

  it("falls back to the call-site seed when no generator/seed exists yet", () => {
    // MC tab passes draft.slug; profile tab passes `${slug}-${profileId}`.
    expect(buildGeneratorConfig("open-peeps", undefined, "lighthouse-test")).toEqual({
      kind: "dicebear",
      styleId: "open-peeps",
      seed: "lighthouse-test",
    });
    expect(buildGeneratorConfig("dogs", undefined, "world-pet_1")).toEqual({
      kind: "dicebear",
      styleId: "dogs",
      seed: "world-pet_1",
    });
  });
});

describe("CHARACTER_STYLE_IDS (apps/studio/ui/src/lib/dicebear-generator.ts)", () => {
  it("matches the schema's DiceBear style enum, in order", () => {
    expect(CHARACTER_STYLE_IDS).toEqual(["open-peeps", "notionists", "dogs", "cats"]);
  });
});

describe("DiceBearGeneratorFields (apps/studio/ui/src/lib/components/DiceBearGeneratorFields.svelte)", () => {
  it("renders the grid-3 with the None option and every style option", async () => {
    const html = await renderFields({
      generator: undefined,
      ariaPrefix: "MC",
      seedFallback: "lighthouse-test",
      onChange: noop,
    });
    expect(html).toContain('<div class="grid-3');
    expect(html).toContain('<span class="field-label">DiceBear Generator</span>');
    // None option present (its `selected` state is pinned by the next test).
    expect(html).toContain(">None (static pack)</option>");
    for (const styleId of CHARACTER_STYLE_IDS) {
      expect(html).toContain(`<option value="${styleId}">${styleId}</option>`);
    }
  });

  it("marks the None option selected when no generator is configured", async () => {
    const html = await renderFields({
      generator: undefined,
      ariaPrefix: "MC",
      seedFallback: "s",
      onChange: noop,
    });
    // SSR marks the select's current value ("") option `selected`.
    expect(html).toContain('<option value="" selected="">None (static pack)</option>');
  });

  it("marks the configured styleId option selected", async () => {
    const html = await renderFields({
      generator: { kind: "dicebear", styleId: "cats", seed: "s" },
      ariaPrefix: "MC",
      seedFallback: "s",
      onChange: noop,
    });
    expect(html).toContain('<option value="cats" selected="">cats</option>');
    expect(html).not.toContain('<option value="" selected="">');
  });

  it("prefixes every control's aria-label with the supplied ariaPrefix", async () => {
    const html = await renderFields({
      generator: { kind: "dicebear", styleId: "dogs", seed: "s", variants: 4 },
      ariaPrefix: "Profile pet_1",
      seedFallback: "world-pet_1",
      onChange: noop,
    });
    expect(html).toContain('aria-label="Profile pet_1 DiceBear style"');
    expect(html).toContain('aria-label="Profile pet_1 DiceBear seed"');
    expect(html).toContain('aria-label="Profile pet_1 DiceBear variants"');
  });

  it("hides the seed/variants fields when no generator is configured", async () => {
    const html = await renderFields({
      generator: undefined,
      ariaPrefix: "MC",
      seedFallback: "s",
      onChange: noop,
    });
    // The style select is always present; the two conditional inputs are not.
    expect(html).toContain("DiceBear style");
    expect(html).not.toContain("Generator Seed");
    expect(html).not.toContain(">Variants<");
    expect(html).not.toContain("DiceBear seed");
    expect(html).not.toContain("DiceBear variants");
  });

  it("binds the seed input to the current seed and the variants input to variants ?? 1", async () => {
    const withVariants = await renderFields({
      generator: { kind: "dicebear", styleId: "cats", seed: "abc", variants: 7 },
      ariaPrefix: "MC",
      seedFallback: "s",
      onChange: noop,
    });
    expect(withVariants).toContain('value="abc"');
    expect(withVariants).toContain('value="7"');

    // variants omitted → defaults to 1 in the rendered input.
    const noVariants = await renderFields({
      generator: { kind: "dicebear", styleId: "dogs", seed: "xyz" },
      ariaPrefix: "MC",
      seedFallback: "s",
      onChange: noop,
    });
    expect(noVariants).toContain('value="xyz"');
    expect(noVariants).toContain('value="1"');
  });

  it("constrains the variants input to the schema range (min 1, max 16, step 1)", async () => {
    const html = await renderFields({
      generator: { kind: "dicebear", styleId: "cats", seed: "s", variants: 2 },
      ariaPrefix: "MC",
      seedFallback: "s",
      onChange: noop,
    });
    expect(html).toContain('min="1"');
    expect(html).toContain('max="16"');
    expect(html).toContain('step="1"');
  });
});
