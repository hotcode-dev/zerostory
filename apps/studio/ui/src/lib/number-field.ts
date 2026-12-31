// Shared numeric-input binding helpers for the Studio effect editor, deduped
// from ten inline oninput handlers in EffectListEditor (NumberField.svelte).
//
// Two parse modes, matching the original inline handlers exactly:
// - "float" (default): Number(raw); any finite number is kept, non-finite
//   (including "abc", "Infinity", "NaN") falls back to `fallback`.
// - "int": Number.parseInt(raw, 10); a finite integer is clamped up to
//   `clampMin` (Math.max semantics, so values below it snap to it),
//   non-finite falls back to `fallback`.
//
// `onClear` (optional) marks a field that drops its value when the input is
// emptied: a whitespace-only/empty raw value invokes onClear and emits nothing;
// any other value parses and emits as usual. Fields without onClear always
// parse (an empty float raw is "0", an empty int raw is the fallback), which
// preserves the nine non-clearing handlers byte-for-byte.
export type NumberFieldMode = "float" | "int";

export interface NumberFieldConfig {
  mode?: NumberFieldMode;
  fallback?: number;
  /** Lower clamp bound for "int" mode; values below it clamp up to it. */
  clampMin?: number;
  onClear?: () => void;
}

// Parse a raw numeric-input value into the number to store.
export function parseNumberField(raw: string, config: NumberFieldConfig = {}): number {
  const { mode = "float", fallback = 0, clampMin } = config;
  if (mode === "int") {
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(clampMin ?? Number.NEGATIVE_INFINITY, n);
  }
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

// NumberField's oninput handler: read the event value, then either clear the
// field (onClear set + empty/whitespace raw) or parse and emit via `emit`.
export function handleNumberFieldInput(
  e: Event,
  config: NumberFieldConfig,
  emit: (n: number) => void,
): void {
  const raw = (e.currentTarget as HTMLInputElement).value;
  const { onClear } = config;
  if (onClear !== undefined && raw.trim() === "") {
    onClear();
    return;
  }
  emit(parseNumberField(raw, config));
}
