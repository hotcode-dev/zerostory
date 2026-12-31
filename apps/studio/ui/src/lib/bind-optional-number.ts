// Shared optional-number input binding helpers for the Studio recipe editor,
// deduped from five byte-identical inline oninput handlers (3 integer, 2 float).
//
// Both helpers keep the previous value when the input is non-numeric; only an
// empty (trimmed) value clears the field. The `set` callback assigns the parsed
// number or `undefined` to the target reactive field.
type NumberSetter = (value: number | undefined) => void;

function readTrimmedValue(e: Event): string {
  return (e.currentTarget as HTMLInputElement).value.trim();
}

// Optional integer, min 1: empty clears; a finite int >= 1 assigns; anything
// else (non-numeric or below the floor) keeps the previous value.
export function bindOptionalInt(e: Event, set: NumberSetter): void {
  const raw = readTrimmedValue(e);
  if (raw === "") {
    set(undefined);
    return;
  }
  const n = Number.parseInt(raw, 10);
  if (Number.isFinite(n) && n >= 1) set(n);
}

// Optional float, no floor: empty clears; any finite number assigns;
// non-numeric (including Infinity/NaN) keeps the previous value.
export function bindOptionalFloat(e: Event, set: NumberSetter): void {
  const raw = readTrimmedValue(e);
  if (raw === "") {
    set(undefined);
    return;
  }
  const n = Number(raw);
  if (Number.isFinite(n)) set(n);
}
