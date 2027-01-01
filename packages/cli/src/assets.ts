import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

function resolveCandidate(candidates: ReadonlyArray<string>, label: string): string {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not locate bundled ${label}. Checked:\n- ${candidates.join("\n- ")}`);
}

export function resolveSkillDirPath(): string {
  const here = import.meta.dir;
  const dir = resolveCandidate(
    [resolve(here, "../../../skills/zerostory"), resolve(here, "../assets/skills/zerostory")],
    "skills/zerostory",
  );
  if (!existsSync(join(dir, "SKILL.md"))) {
    throw new Error(`Located skills directory at ${dir}, but SKILL.md is missing.`);
  }
  return dir;
}

export function resolveWebShellDir(): string {
  const here = import.meta.dir;
  return resolveCandidate(
    [resolve(here, "../../../apps/web/dist-shell"), resolve(here, "../assets/web-shell")],
    "apps/web/dist-shell (run bun run build:web)",
  );
}

export function resolveLighthouseTemplateDir(): string | undefined {
  const here = import.meta.dir;
  const candidate = resolve(here, "../../../worlds/lighthouse-test");
  return existsSync(join(candidate, "world.json")) ? candidate : undefined;
}

export function resolveWebStarterDir(): string {
  const here = import.meta.dir;
  return resolveCandidate(
    [resolve(here, "../../../templates/web-starter"), resolve(here, "../assets/web-starter")],
    "templates/web-starter",
  );
}
