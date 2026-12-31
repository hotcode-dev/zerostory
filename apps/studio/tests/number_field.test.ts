import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";
import {
  type NumberFieldConfig,
  handleNumberFieldInput,
  parseNumberField,
} from "../ui/src/lib/number-field.ts";

// Behavior pins for the shared NumberField parse/binding helpers, deduped from
// ten inline oninput handlers in EffectListEditor. Each `it` mirrors one of the
// four original call-site configurations so any semantic drift must be
// deliberate. Tests import the real UI source (relative path, explicit .ts —
// the $lib alias does not resolve under bare bun test).

// Minimal stand-in for the browser event the Svelte oninput handler receives;
// the helper only reads currentTarget.value (bind_optional_number.test.ts pattern).
function ev(value: string): Event {
  return { currentTarget: { value } } as unknown as Event;
}

// Collector for what `emit` was called with; absence of a call = nothing emitted.
function collector() {
  const calls: number[] = [];
  return { calls, emit: (n: number) => void calls.push(n) };
}

// The four parse configurations the ten original call sites used:
// A: float, fallback 0 — stat_delta, stat_delta_random min/max, stat_set,
//    axis_delta, npc_delta affinityDelta (six sites).
// B: int, clampMin 1, fallback 1 — add_item/remove_item qty, advance_phase delta.
// C: int, clampMin -1000, fallback 0 — age_delta delta.
// D: float, fallback 50, onClear — npc_spawn initialAffinity (drops key on empty).
const CONFIG_A: NumberFieldConfig = {};
const CONFIG_B: NumberFieldConfig = { mode: "int", clampMin: 1, fallback: 1 };
const CONFIG_C: NumberFieldConfig = { mode: "int", clampMin: -1000 };
const CONFIG_D: NumberFieldConfig = { fallback: 50 };

describe("parseNumberField — float mode (config A: six plain numeric sites)", () => {
  it("keeps finite numbers as-is, including negatives, decimals, and zero", () => {
    expect(parseNumberField("5", CONFIG_A)).toBe(5);
    expect(parseNumberField("-2.5", CONFIG_A)).toBe(-2.5);
    expect(parseNumberField("0", CONFIG_A)).toBe(0);
    expect(parseNumberField("5.9", CONFIG_A)).toBe(5.9);
  });

  it("trims surrounding whitespace via Number() semantics", () => {
    expect(parseNumberField(" 7 ", CONFIG_A)).toBe(7);
  });

  it("falls back to 0 on non-numeric or non-finite input", () => {
    expect(parseNumberField("abc", CONFIG_A)).toBe(0);
    expect(parseNumberField("Infinity", CONFIG_A)).toBe(0);
    expect(parseNumberField("NaN", CONFIG_A)).toBe(0);
  });

  it("maps the empty string to 0 (Number('') === 0), matching the original parseFinite", () => {
    // The original float handlers had no empty-value branch; Number("") is 0.
    expect(parseNumberField("", CONFIG_A)).toBe(0);
  });
});

describe("parseNumberField — int mode clamped at 1 (config B: qty, phase delta)", () => {
  it("keeps integers >= 1 and truncates fractions via parseInt semantics", () => {
    expect(parseNumberField("5", CONFIG_B)).toBe(5);
    expect(parseNumberField("1", CONFIG_B)).toBe(1);
    expect(parseNumberField("5.9", CONFIG_B)).toBe(5);
  });

  it("clamps values below the floor up to 1 (Math.max semantics)", () => {
    expect(parseNumberField("0", CONFIG_B)).toBe(1);
    expect(parseNumberField("-3", CONFIG_B)).toBe(1);
  });

  it("falls back to 1 on non-numeric or empty input", () => {
    expect(parseNumberField("abc", CONFIG_B)).toBe(1);
    expect(parseNumberField("", CONFIG_B)).toBe(1);
  });
});

describe("parseNumberField — int mode clamped at -1000 (config C: age delta)", () => {
  it("keeps integers within the clamp range", () => {
    expect(parseNumberField("5", CONFIG_C)).toBe(5);
    expect(parseNumberField("0", CONFIG_C)).toBe(0);
    expect(parseNumberField("-1000", CONFIG_C)).toBe(-1000);
    expect(parseNumberField("-500", CONFIG_C)).toBe(-500);
  });

  it("clamps values below -1000 up to -1000", () => {
    expect(parseNumberField("-1001", CONFIG_C)).toBe(-1000);
    expect(parseNumberField("-99999", CONFIG_C)).toBe(-1000);
  });

  it("falls back to 0 on non-numeric or empty input", () => {
    expect(parseNumberField("abc", CONFIG_C)).toBe(0);
    expect(parseNumberField("", CONFIG_C)).toBe(0);
  });

  it("truncates fractions and honors the default fallback of 0 when unspecified", () => {
    expect(parseNumberField("2.9", CONFIG_C)).toBe(2);
    expect(parseNumberField("abc", { mode: "int" })).toBe(0);
  });
});

describe("handleNumberFieldInput — fields without onClear (the nine non-clearing sites)", () => {
  it("always parses and emits, even for empty or whitespace-only input", () => {
    // No clear branch existed in the original handlers: empty float raw parses
    // to 0, empty int raw falls back — the value is always reassigned.
    const c = collector();
    handleNumberFieldInput(ev("5"), CONFIG_A, c.emit);
    handleNumberFieldInput(ev(""), CONFIG_A, c.emit);
    handleNumberFieldInput(ev("   "), CONFIG_A, c.emit);
    expect(c.calls).toEqual([5, 0, 0]);

    const ci = collector();
    handleNumberFieldInput(ev("3"), CONFIG_B, ci.emit);
    handleNumberFieldInput(ev(""), CONFIG_B, ci.emit);
    expect(ci.calls).toEqual([3, 1]);
  });
});

describe("handleNumberFieldInput — initialAffinity field (config D: onClear drops the key)", () => {
  it("clears (invokes onClear, emits nothing) on empty or whitespace-only input", () => {
    let cleared = 0;
    const c = collector();
    const config: NumberFieldConfig = { ...CONFIG_D, onClear: () => void cleared++ };
    handleNumberFieldInput(ev(""), config, c.emit);
    handleNumberFieldInput(ev("   "), config, c.emit);
    expect(cleared).toBe(2);
    expect(c.calls).toEqual([]);
  });

  it("parses and emits without clearing for any non-empty input", () => {
    let cleared = 0;
    const c = collector();
    const config: NumberFieldConfig = { ...CONFIG_D, onClear: () => void cleared++ };
    handleNumberFieldInput(ev("70"), config, c.emit);
    handleNumberFieldInput(ev("0"), config, c.emit);
    handleNumberFieldInput(ev("abc"), config, c.emit);
    handleNumberFieldInput(ev(" 12 "), config, c.emit);
    // "0" is non-empty raw -> parses to 0 (not cleared); "abc" -> fallback 50.
    expect(cleared).toBe(0);
    expect(c.calls).toEqual([70, 0, 50, 12]);
  });
});

// --- NumberField.svelte rendered contract (SSR compile, target_picker.test.ts pattern) ---

const NUMBER_FIELD = resolve(import.meta.dir, "../ui/src/lib/components/NumberField.svelte");
const NUMBER_FIELD_MODULE = resolve(import.meta.dir, "../ui/src/lib/number-field.ts");
const tmpDir = mkdtempSync(join(tmpdir(), "number-field-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const compiledField = (async () => {
  const source = readFileSync(NUMBER_FIELD, "utf8");
  const { js } = compile(source, { generate: "server", dev: false, name: "NumberField" });
  // The compiled module imports svelte internals and the shared helper module
  // by bare specifier; rewrite both to absolute paths so the temp copy resolves
  // outside the workspace tree.
  const internalServer = import.meta.resolve("svelte/internal/server");
  let code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
  code = code.replace(/(['"])\$lib\/number-field\1/g, JSON.stringify(NUMBER_FIELD_MODULE));
  const file = join(tmpDir, "number-field.mjs");
  writeFileSync(file, code);
  return await import(file);
})();

async function renderField(props: Record<string, unknown>): Promise<string> {
  const mod = await compiledField;
  const { html } = render(mod.default, { props });
  return html;
}

const noop = (): void => {};

describe("NumberField (apps/studio/ui/src/lib/components/NumberField.svelte)", () => {
  it("renders a number input with the shared class, aria-label, and value", async () => {
    const html = await renderField({
      value: 5,
      ariaLabel: "Stat delta",
      step: "any",
      onInput: noop,
    });
    // The class carries a per-component scope hash; match the prefix.
    expect(html).toContain('<input type="number"');
    expect(html).toContain('class="input eff-num mono tabular');
    expect(html).toContain('aria-label="Stat delta"');
    expect(html).toContain('value="5"');
    expect(html).toContain('step="any"');
  });

  it("passes min/max/placeholder through and omits unset attributes", async () => {
    const html = await renderField({
      value: "",
      ariaLabel: "Initial affinity (optional)",
      min: "0",
      max: "100",
      placeholder: "affinity",
      fallback: 50,
      onClear: noop,
      onInput: noop,
    });
    expect(html).toContain('min="0"');
    expect(html).toContain('max="100"');
    expect(html).toContain('placeholder="affinity"');
    expect(html).toContain('value=""');
    // The original initialAffinity input had no step attribute.
    expect(html).not.toContain("step=");
  });

  it("omits step/min/max/placeholder entirely for a plain float site", async () => {
    const html = await renderField({ value: -2.5, ariaLabel: "Axis delta", onInput: noop });
    expect(html).toContain('value="-2.5"');
    expect(html).not.toContain("step=");
    expect(html).not.toContain("min=");
    expect(html).not.toContain("max=");
    expect(html).not.toContain("placeholder=");
  });

  it("renders int-site attributes (qty/phase variant) faithfully", async () => {
    const html = await renderField({
      value: 1,
      ariaLabel: "Quantity",
      min: "1",
      step: "1",
      mode: "int",
      clampMin: 1,
      fallback: 1,
      onInput: noop,
    });
    expect(html).toContain('min="1"');
    expect(html).toContain('step="1"');
    expect(html).toContain('value="1"');
  });
});
