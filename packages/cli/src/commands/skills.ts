import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, relative, resolve } from "node:path";
import type { HarnessDiagnostic } from "@zerostory/schema";
import { resolveSkillDirPath } from "../assets.ts";
import {
  emitEnvelope,
  emitUsageOrRuntimeError,
  getFlagBool,
  getFlagString,
  parseArgs,
} from "../envelope.ts";

const HARNESS_TARGETS: Record<string, string> = {
  agents: ".agents/skills/zerostory/SKILL.md",
  claude: ".claude/skills/zerostory/SKILL.md",
  codex: ".codex/skills/zerostory/SKILL.md",
  antigravity: join(homedir(), ".gemini/antigravity/skills/zerostory/SKILL.md"),
  pi: ".pi/skills/zerostory/SKILL.md",
};

function collectSkillFiles(rootDir: string, currentDir = rootDir): string[] {
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSkillFiles(rootDir, full));
    } else if (entry.isFile()) {
      files.push(relative(rootDir, full));
    }
  }
  return files;
}

export async function runSkills(argv: ReadonlyArray<string>): Promise<number> {
  const { positionals, flags } = parseArgs(argv);
  const json = getFlagBool(flags, "json");
  const sub = positionals[0];
  if (sub !== "install") {
    return emitUsageOrRuntimeError(
      "skills",
      process.cwd(),
      new Error(`Unknown skills subcommand "${sub ?? ""}". Expected "install".`),
      json,
    );
  }

  const targetFlag = getFlagString(flags, "target");
  const harnessFlag = getFlagString(flags, "harness") ?? "agents";
  const force = getFlagBool(flags, "force");

  try {
    const skillDirPath = resolveSkillDirPath();
    const relFiles = collectSkillFiles(skillDirPath);
    const bundledFiles = relFiles.map((relPath) => ({
      relPath,
      bytes: readFileSync(join(skillDirPath, relPath)),
    }));

    let targets: string[];
    if (targetFlag) {
      const resolved = resolve(targetFlag);
      targets = [extname(resolved) === ".md" ? resolved : join(resolved, "SKILL.md")];
    } else if (harnessFlag === "all") {
      targets = Object.values(HARNESS_TARGETS).map((p) => resolve(p));
    } else {
      const mapped = HARNESS_TARGETS[harnessFlag];
      if (!mapped) {
        throw new Error(
          `Unknown --harness "${harnessFlag}". Expected one of: ${Object.keys(HARNESS_TARGETS).join(", ")}, all.`,
        );
      }
      targets = [resolve(mapped)];
    }

    const installed: string[] = [];
    const skipped: string[] = [];
    const diagnostics: HarnessDiagnostic[] = [];

    for (const primaryDest of targets) {
      const destDir = dirname(primaryDest);
      for (const { relPath, bytes } of bundledFiles) {
        const dest = relPath === "SKILL.md" ? primaryDest : join(destDir, relPath);
        if (existsSync(dest)) {
          const existing = readFileSync(dest);
          if (existing.equals(bytes)) {
            installed.push(dest);
            continue;
          }
          if (!force) {
            skipped.push(dest);
            diagnostics.push({
              severity: "warning",
              tier: 1,
              code: "SKILL_CONFLICT_SKIPPED",
              file: dest,
              message: `Existing ${relPath} differs from bundled copy at ${dest}; skipped (pass --force to overwrite).`,
            });
            continue;
          }
        }
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, bytes);
        installed.push(dest);
      }
    }

    return emitEnvelope({
      command: "skills install",
      worldDir: process.cwd(),
      diagnostics,
      data: { installed, skipped },
      json,
    });
  } catch (err) {
    return emitUsageOrRuntimeError("skills install", process.cwd(), err, json);
  }
}
