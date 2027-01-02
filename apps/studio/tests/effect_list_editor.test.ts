import { afterAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { compile } from "svelte/compiler";
import { render } from "svelte/server";

// The three byte-identical <TargetPicker> stat blocks (stat_delta,
// stat_delta_random, stat_set branches) in EffectListEditor were deduped into
// a single shared `statTargetPicker` snippet. Bun imports .svelte files as raw
// source text (no compilation), so we pin the contract with the two mechanisms
// the repo's other dedup tests use:
//
// 1. Compile the REAL EffectListEditor.svelte (plus its real Icon/NumberField/
//    TargetPicker dependencies) to SSR and render it — the same mechanism
//    remove_button.test.ts uses. This pins that all three effect branches still
//    render the stat picker (options/value/aria-label), that the axis_delta
//    branch keeps its distinct axis picker, and that neighboring branches
//    (add_item) are untouched.
// 2. Extract the REAL snippet source and render it through a stub TargetPicker
//    that records its props (the peer_chips.test.ts mechanism), then invoke the
//    recorded onPick to pin the wiring: updateAt(idx, { ...eff, stat: v }).
//
// svelte-check (bun run --cwd apps/studio check:ui) covers the real file's
// types; these tests pin behavior, not source strings.
const UI_SRC = resolve(import.meta.dir, "../ui/src");
const EFFECT_LIST_EDITOR = join(UI_SRC, "lib/components/EffectListEditor.svelte");
const NUMBER_FIELD = join(UI_SRC, "lib/components/NumberField.svelte");
const TARGET_PICKER = join(UI_SRC, "lib/components/TargetPicker.svelte");
const ICON = join(UI_SRC, "lib/components/Icon.svelte");
const TARGET_PICKER_LIB = join(UI_SRC, "lib/target-picker.ts");
const NUMBER_FIELD_LIB = join(UI_SRC, "lib/number-field.ts");
const tmpDir = mkdtempSync(join(tmpdir(), "effect-list-editor-test-"));
afterAll(() => rmSync(tmpDir, { recursive: true, force: true }));

const internalServer = import.meta.resolve("svelte/internal/server");

// The compiled modules import svelte internals (and sibling components) by
// bare specifier; rewrite them to resolvable paths so the temp copies load
// outside the workspace tree (the $lib alias does not resolve under bare bun
// test; plain .ts helper modules are imported natively by bun).
function compileSourceToServerModule(
  source: string,
  outName: string,
  rewriteSpecifiers: Record<string, string> = {},
): string {
  const { js } = compile(source, { generate: "server", dev: false, name: "EffectListEditorTest" });
  let code = js.code.replace(/(['"])svelte\/internal\/server\1/g, JSON.stringify(internalServer));
  for (const [specifier, replacement] of Object.entries(rewriteSpecifiers)) {
    code = code.replace(JSON.stringify(specifier), JSON.stringify(replacement));
  }
  const file = join(tmpDir, outName);
  writeFileSync(file, code);
  return file;
}

function compileFileToServerModule(
  sourcePath: string,
  outName: string,
  rewriteSpecifiers: Record<string, string> = {},
): string {
  return compileSourceToServerModule(readFileSync(sourcePath, "utf8"), outName, rewriteSpecifiers);
}

// Compile dependencies first: the main module's rewritten imports point at
// these temp paths, so they must exist on disk before it is imported.
const libRewrites: Record<string, string> = {
  "$lib/target-picker": TARGET_PICKER_LIB,
  "$lib/number-field": NUMBER_FIELD_LIB,
};
const iconFile = compileFileToServerModule(ICON, "icon.mjs");
const numberFieldFile = compileFileToServerModule(NUMBER_FIELD, "number-field.mjs", libRewrites);
const targetPickerFile = compileFileToServerModule(TARGET_PICKER, "target-picker.mjs", libRewrites);
const editorFile = compileFileToServerModule(EFFECT_LIST_EDITOR, "effect-list-editor.mjs", {
  "$lib/components/Icon.svelte": iconFile,
  "$lib/components/NumberField.svelte": numberFieldFile,
  "$lib/components/TargetPicker.svelte": targetPickerFile,
  ...libRewrites,
});
const compiledEditor = import(editorFile);

const noop = (): void => {};

// Svelte 5 SSR marks the selected <option> with selected="" instead of
// rendering a value attribute on the <select>; capture whole select elements
// (options are children) and read the selected value from there.
function selects(html: string, ariaLabel: string): string[] {
  return [...html.matchAll(/<select[^>]*>[\s\S]*?<\/select>/g)]
    .map((m) => m[0])
    .filter((el) => el.includes(`aria-label="${ariaLabel}"`));
}

function selectedValue(selectEl: string | undefined): string | null {
  return selectEl === undefined
    ? null
    : (/<option value="([^"]*)" selected="">/.exec(selectEl)?.[1] ?? null);
}

describe("EffectListEditor stat picker dedupe (real component, SSR)", () => {
  const stats = [
    { id: "hp", label: "HP" },
    { id: "mp", label: "MP" },
    { id: "stamina", label: "Stamina" },
  ];

  it("renders one stat picker per stat branch, wired to the branch's own stat value", async () => {
    const mod = await compiledEditor;
    const { html } = render(mod.default, {
      props: {
        effects: [
          { op: "stat_delta", stat: "hp", delta: 5 },
          { op: "stat_delta_random", stat: "mp", min: -10, max: 10 },
          { op: "stat_set", stat: "stamina", value: 3 },
        ],
        stats,
        onChange: noop,
      },
    });
    // Exactly one aria-label="Stat" select per stat branch, in row order,
    // each carrying its branch's current stat as the selected value.
    const statSelects = selects(html, "Stat");
    expect(statSelects).toHaveLength(3);
    expect(statSelects.map((s) => selectedValue(s))).toEqual(["hp", "mp", "stamina"]);
    // Every stat picker offers the full stats option list; each option list
    // renders once per stat picker (3 total).
    expect(html.match(/HP \(hp\)/g)).toHaveLength(3);
    expect(html.match(/MP \(mp\)/g)).toHaveLength(3);
    expect(html.match(/Stamina \(stamina\)/g)).toHaveLength(3);
  });

  it("keeps the per-branch numeric controls distinct (delta vs min+max vs value)", async () => {
    const mod = await compiledEditor;
    const { html } = render(mod.default, {
      props: {
        effects: [
          { op: "stat_delta", stat: "hp", delta: 5 },
          { op: "stat_delta_random", stat: "mp", min: -10, max: 10 },
          { op: "stat_set", stat: "stamina", value: 3 },
        ],
        stats,
        onChange: noop,
      },
    });
    for (const label of ["Stat delta", "Min delta", "Max delta", "Stat value"]) {
      expect(html).toContain(`aria-label="${label}"`);
    }
    expect(html).toContain('value="5"');
    expect(html).toContain('value="-10"');
    expect(html).toContain('value="10"');
    expect(html).toContain('value="3"');
  });

  it("leaves the axis_delta branch on its own picker (not deduped into the stat snippet)", async () => {
    const mod = await compiledEditor;
    const { html } = render(mod.default, {
      props: {
        effects: [{ op: "axis_delta", axis: "resolve", delta: 1 }],
        axes: [{ id: "resolve", label: "Resolve" }],
        onChange: noop,
      },
    });
    const axisSelects = selects(html, "Axis");
    expect(axisSelects).toHaveLength(1);
    expect(selectedValue(axisSelects[0])).toBe("resolve");
    expect(html).toContain('<option value="resolve" selected="">Resolve (resolve)</option>');
    // No stat picker may leak into the axis branch.
    expect(selects(html, "Stat")).toHaveLength(0);
    expect(html).toContain('aria-label="Axis delta"');
  });

  it("leaves neighboring TargetPicker branches (add_item) untouched", async () => {
    const mod = await compiledEditor;
    const { html } = render(mod.default, {
      props: {
        effects: [{ op: "add_item", item: "gold", qty: 2 }],
        items: [{ id: "gold", label: "Gold" }],
        onChange: noop,
      },
    });
    const itemSelects = selects(html, "Item");
    expect(itemSelects).toHaveLength(1);
    expect(selectedValue(itemSelects[0])).toBe("gold");
    expect(html).toContain('<option value="gold" selected="">Gold (gold)</option>');
    expect(html).toContain('aria-label="Quantity"');
  });
});

// --- Snippet wiring pin: render the REAL extracted snippet through a stub
// TargetPicker that records its props, then invoke the recorded onPick.

const recorderFile = join(tmpDir, "recorder.mjs");
writeFileSync(
  recorderFile,
  `export const calls = [];
export function record(call) {
  calls.push(call);
}
export function reset() {
  calls.length = 0;
}
`,
);

// Stub TargetPicker: records every render's props (including onPick) into the
// shared recorder module, so the test can invoke onPick and observe updateAt.
const stubPickerFile = compileSourceToServerModule(
  `<script lang="ts">
  import { record } from "./recorder.mjs";
  let { options, value, ariaLabel, onPick } = $props();
  record({ options, value, ariaLabel, onPick });
</script>
<div class="stub-picker" data-value={value} aria-label={ariaLabel}></div>
`,
  "stub-picker.mjs",
);

const editorSrc = readFileSync(EFFECT_LIST_EDITOR, "utf8");
const snippetMatch = editorSrc.match(/\{#snippet statTargetPicker\([\s\S]*?\{\/snippet\}/);
if (snippetMatch === null) {
  throw new Error("statTargetPicker snippet not found in EffectListEditor.svelte");
}

// Minimal wrapper: props feed the stubs the snippet closes over (stats,
// updateAt) plus the each-scoped parameters (eff, idx); the extracted snippet
// is rendered verbatim. No type annotations needed here — the compiler strips
// them at runtime and svelte-check covers the real file.
const wrapperFile = compileSourceToServerModule(
  `<script lang="ts">
  import TargetPicker from "./stub-picker.mjs";
  let { stats, updateAt, eff, idx } = $props();
</script>
${snippetMatch[0]}
{@render statTargetPicker(eff, idx)}
`,
  "wrapper.mjs",
);
const compiledWrapper = import(wrapperFile);
const compiledRecorder = import(recorderFile);

interface RecorderCall {
  options: Array<{ id: string }>;
  value: string;
  ariaLabel: string;
  onPick: (v: string) => void;
}

async function renderSnippet(
  eff: Record<string, unknown>,
  idx: number,
  updateAt: (index: number, next: Record<string, unknown>) => void,
): Promise<RecorderCall> {
  const [mod, recorder] = await Promise.all([compiledWrapper, compiledRecorder]);
  (recorder as { reset: () => void }).reset();
  const { html } = render(mod.default, {
    props: {
      stats: [
        { id: "hp", label: "HP" },
        { id: "mp", label: "MP" },
      ],
      updateAt,
      eff,
      idx,
    },
  });
  expect(html).toContain(`data-value="${String(eff.stat)}"`);
  expect(html).toContain('aria-label="Stat"');
  const calls = (recorder as { calls: RecorderCall[] }).calls;
  // The wrapper renders the snippet exactly once per render.
  const [call] = calls;
  if (call === undefined) {
    throw new Error("statTargetPicker snippet did not render the stub TargetPicker");
  }
  return call;
}

describe("statTargetPicker snippet wiring (extracted real snippet + stub picker)", () => {
  it("renders the stat picker with the stats options, the eff's stat, and aria-label Stat", async () => {
    const call = await renderSnippet({ op: "stat_delta", stat: "hp", delta: 5 }, 0, noop);
    expect(call.value).toBe("hp");
    expect(call.ariaLabel).toBe("Stat");
    expect(call.options.map((o) => o.id)).toEqual(["hp", "mp"]);
  });

  it("onPick emits updateAt(idx, { ...eff, stat: v }) preserving the other fields", async () => {
    const calls: Array<[number, Record<string, unknown>]> = [];
    const updateAt = (index: number, next: Record<string, unknown>): void => {
      calls.push([index, next]);
    };
    // Same contract for every stat-branch shape (delta, min/max, value).
    let call = await renderSnippet({ op: "stat_delta", stat: "hp", delta: 5 }, 2, updateAt);
    call.onPick("mp");
    expect(calls).toEqual([[2, { op: "stat_delta", stat: "mp", delta: 5 }]]);

    call = await renderSnippet(
      { op: "stat_delta_random", stat: "mp", min: -10, max: 10 },
      1,
      updateAt,
    );
    call.onPick("hp");
    expect(calls).toEqual([
      [2, { op: "stat_delta", stat: "mp", delta: 5 }],
      [1, { op: "stat_delta_random", stat: "hp", min: -10, max: 10 }],
    ]);

    call = await renderSnippet({ op: "stat_set", stat: "hp", value: 3 }, 0, updateAt);
    call.onPick("mp");
    expect(calls).toEqual([
      [2, { op: "stat_delta", stat: "mp", delta: 5 }],
      [1, { op: "stat_delta_random", stat: "hp", min: -10, max: 10 }],
      [0, { op: "stat_set", stat: "mp", value: 3 }],
    ]);
  });
});
