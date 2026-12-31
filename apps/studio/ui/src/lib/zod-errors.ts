// Single source of truth for Zod error formatting shared by the Studio
// recipe and storylets editors (deduped from two byte-identical copies).
export function formatZodError(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues
    .slice(0, 5)
    .map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`)
    .join("; ");
}
