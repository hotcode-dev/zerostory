import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import type { HarnessDiagnostic } from "@zerostory/schema";
import { resolveSkillFilePath } from "../assets.ts";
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
    const skillSrcPath = resolveSkillFilePath();
    const skillBytes = readFileSync(skillSrcPath);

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

    for (const dest of targets) {
      if (existsSync(dest)) {
        const existing = readFileSync(dest);
        if (existing.equals(skillBytes)) {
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
            message: `Existing SKILL.md differs from bundled copy at ${dest}; skipped (pass --force to overwrite).`,
          });
          continue;
        }
      }
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, skillBytes);
      installed.push(dest);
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
