import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Publishes public packages in topological dependency order using `bun publish`,
 * which rewrites `workspace:*` specifiers to concrete versions and runs `prepack`
 * hooks (such as asset staging for `@zerostory/cli`).
 */
const PACKAGE_DIRS = [
  "packages/schema",
  "packages/engine",
  "packages/harness",
  "packages/compiler",
  "apps/studio",
  "packages/cli",
];

const repoRoot = resolve(import.meta.dir, "..");
const dryRun = process.argv.includes("--dry-run");

function isAlreadyPublished(name: string, version: string): boolean {
  const proc = Bun.spawnSync(["npm", "view", `${name}@${version}`, "version"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  return proc.exitCode === 0 && proc.stdout.toString().trim() === version;
}

for (const relDir of PACKAGE_DIRS) {
  const pkgDir = join(repoRoot, relDir);
  const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8")) as {
    name: string;
    version: string;
  };

  if (!dryRun && isAlreadyPublished(pkg.name, pkg.version)) {
    console.log(`Skipping ${pkg.name}@${pkg.version} (already published)`);
    continue;
  }

  const args = ["bun", "publish", "--access", "public"];
  if (dryRun) {
    args.push("--dry-run");
  }

  console.log(`Publishing ${pkg.name}@${pkg.version}${dryRun ? " (dry run)" : ""}...`);
  const proc = Bun.spawnSync(args, {
    cwd: pkgDir,
    stdout: "inherit",
    stderr: "inherit",
  });

  if (proc.exitCode !== 0) {
    throw new Error(`Failed to publish ${pkg.name}@${pkg.version} (exit ${proc.exitCode})`);
  }
}

if (!dryRun) {
  const tagProc = Bun.spawnSync(["bunx", "changeset", "tag"], {
    cwd: repoRoot,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (tagProc.exitCode !== 0) {
    throw new Error(`changeset tag failed (exit ${tagProc.exitCode})`);
  }
}
