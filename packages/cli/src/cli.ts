#!/usr/bin/env bun
import { runBuild } from "./commands/build.ts";
import { runGenerate } from "./commands/generate.ts";
import { runI18n } from "./commands/i18n.ts";
import { runInit } from "./commands/init.ts";
import { runInspect } from "./commands/inspect.ts";
import { runPreview } from "./commands/preview.ts";
import { runReplay } from "./commands/replay.ts";
import { runSchema } from "./commands/schema.ts";
import { runSimulate } from "./commands/simulate.ts";
import { runSkills } from "./commands/skills.ts";
import { runStudio } from "./commands/studio.ts";
import { runValidate } from "./commands/validate.ts";
import { getCliVersion } from "./envelope.ts";

function printHelp(): void {
  process.stdout.write(`zerostory v${getCliVersion()} — Deterministic interactive fiction toolchain

Usage:
  zerostory init [dir] [--template minimal|lighthouse] [--json]
  zerostory schema <world|storylet|locale|identity|manifest|diagnostics|all> [--json]
  zerostory validate [worldDir] [--only static,dedup,i18n,media] [--chunk <id>] [--storylet <id>] [--locale <lang>] [--limit 50|--all] [--strict] [--json]
  zerostory i18n diff [worldDir] [--locale <lang>] [--update-lock] [--all-locales] [--allow-partial] [--json]
  zerostory simulate [worldDir] [--runs 5000] [--seed 1] [--strategy all|smart_human|greedy|cautious|reckless|explorer|random] [--report] [--include-traces] [--max-traces 3] [--limit 50|--all] [--json]
  zerostory replay [worldDir] --seed <n> [--strategy random|greedy|reckless|cautious|explorer|smart_human] [--choices <id,id,...>] [--json]
  zerostory inspect [worldDir] --id <id> [--kind <kind>] [--json]
  zerostory generate <characters|identity|sfx> [worldDir] [--preset <name> --tag <id> --seed <str>] [--json]
  zerostory build [worldDir] [--out <dir>] [--with-web] [--web-out <dir>] [--force] [--strict] [--json]
  zerostory preview [worldDir] [--port 4174] [--no-open]
  zerostory studio [dir] [--port 4173] [--no-open]
  zerostory skills install [--target <path>] [--harness agents|claude|codex|antigravity|pi|all] [--force] [--json]
`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const rest = argv.slice(1);

  if (!cmd || cmd === "-h" || cmd === "--help" || cmd === "help") {
    printHelp();
    process.exit(0);
  }
  if (cmd === "-v" || cmd === "--version") {
    process.stdout.write(`${getCliVersion()}\n`);
    process.exit(0);
  }

  let code = 2;
  switch (cmd) {
    case "init":
      code = await runInit(rest);
      break;
    case "schema":
      code = await runSchema(rest);
      break;
    case "validate":
      code = await runValidate(rest);
      break;
    case "i18n":
      code = await runI18n(rest);
      break;
    case "simulate":
      code = await runSimulate(rest);
      break;
    case "replay":
      code = await runReplay(rest);
      break;
    case "inspect":
      code = await runInspect(rest);
      break;
    case "generate":
      code = await runGenerate(rest);
      break;
    case "build":
      code = await runBuild(rest);
      break;
    case "preview":
      code = await runPreview(rest);
      break;
    case "studio":
      code = await runStudio(rest);
      break;
    case "skills":
      code = await runSkills(rest);
      break;
    default:
      process.stderr.write(`Unknown command "${cmd}". Run "zerostory --help" for usage.\n`);
      code = 2;
  }
  process.exit(code);
}

main();
