// id -> label Record builder for the { id, label }[] payload arrays on
// StoryletsResponse (stats, axes, items, milestones), extracted from four
// identical $derived.by blocks in the storylets page so the mapping is
// unit-testable outside the .svelte component.

export function toLabelMap(
  items: ReadonlyArray<{ id: string; label: string }>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const item of items) map[item.id] = item.label;
  return map;
}
