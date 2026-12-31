import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const cliRoot = resolve(import.meta.dir, "..");
const repoRoot = resolve(cliRoot, "../..");
const assetsDir = join(cliRoot, "assets");
const skillDirSrc = join(repoRoot, "skills/zerostory");
const skillSrc = join(skillDirSrc, "SKILL.md");
const shellSrc = join(repoRoot, "apps/web/dist-shell");

if (!existsSync(skillSrc)) {
  throw new Error(`Missing skill file: ${skillSrc}`);
}
if (!existsSync(join(shellSrc, "index.html")) || !existsSync(join(shellSrc, "app.js"))) {
  throw new Error(
    `Missing prebuilt web shell at ${shellSrc}. Run "bun run build:web" before packaging @zerostory/cli.`,
  );
}

rmSync(assetsDir, { recursive: true, force: true });
mkdirSync(join(assetsDir, "skills"), { recursive: true });
cpSync(skillDirSrc, join(assetsDir, "skills/zerostory"), { recursive: true });
cpSync(shellSrc, join(assetsDir, "web-shell"), { recursive: true });

console.log(`Staged skills/zerostory and web-shell into ${assetsDir}`);
