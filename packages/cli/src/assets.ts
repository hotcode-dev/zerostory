import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

function resolveCandidate(candidates: ReadonlyArray<string>, label: string): string {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not locate bundled ${label}. Checked:\n- ${candidates.join("\n- ")}`);
}

export function resolveSkillFilePath(): string {
  const here = import.meta.dir;
  return resolveCandidate(
    [
      resolve(here, "../assets/skills/zerostory/SKILL.md"),
      resolve(here, "../../../skills/zerostory/SKILL.md"),
    ],
    "SKILL.md",
  );
}

export function resolveWebShellDir(): string {
  const here = import.meta.dir;
  return resolveCandidate(
    [resolve(here, "../assets/web-shell"), resolve(here, "../../../apps/web/dist-shell")],
    "apps/web/dist-shell (run bun run build:web)",
  );
}

export function resolveLighthouseTemplateDir(): string | undefined {
  const here = import.meta.dir;
  const candidate = resolve(here, "../../../worlds/lighthouse-test");
  return existsSync(join(candidate, "world.json")) ? candidate : undefined;
}
