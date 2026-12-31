// Shared types + option shaping for the TargetPicker component used by
// EffectListEditor (the picker template was deduped from 7 inline copies).

export type TargetOption = { id: string; label: string };

// NPC templates carry `role` instead of `label`; map them so TargetPicker's
// shared "label (id)" option rendering applies unchanged.
export function npcTemplateOptions(
  templates: ReadonlyArray<{ id: string; role: string }>,
): TargetOption[] {
  return templates.map((template) => ({ id: template.id, label: template.role }));
}
