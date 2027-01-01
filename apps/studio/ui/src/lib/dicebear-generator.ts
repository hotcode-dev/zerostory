// Shared DiceBear generator logic for the Studio recipe editor, deduped from
// the two inline generator-field blocks (MC tab + character-profile tab).
// Kept as pure helpers so the clamp/config semantics can be pinned by unit
// tests; the shared DiceBearGeneratorFields.svelte component renders them.
import type { CharacterGeneratorConfig, CharacterStyleId } from "@zerostory/schema";

// DiceBear styles offered by the generator-style select (both call sites).
export const CHARACTER_STYLE_IDS: CharacterStyleId[] = ["open-peeps", "notionists", "dogs", "cats"];

// Clamp a raw variants input to the schema's 1–16 integer range: truncate to an
// integer and clamp into [1, 16]; non-finite input (empty string, "abc")
// falls back to 1. Matches the original inline oninput handlers exactly.
export function clampVariants(raw: string): number {
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(1, Math.min(16, Math.trunc(n))) : 1;
}

// Build the generator config for a style-select change. An empty value clears
// the generator (undefined → static pack); otherwise keep the existing seed or
// fall back to the call-site default (world slug / profile seed).
export function buildGeneratorConfig(
  raw: string,
  currentSeed: string | undefined,
  seedFallback: string,
): CharacterGeneratorConfig | undefined {
  if (raw === "") return undefined;
  return {
    kind: "dicebear",
    styleId: raw as CharacterStyleId,
    seed: currentSeed ?? seedFallback,
  };
}
