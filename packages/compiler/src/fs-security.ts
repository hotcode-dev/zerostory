import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse, resolve, sep } from "node:path";

const PROTECTED_SOURCE_DIRS = new Set([
  "storylets",
  "locales",
  "assets",
  ".zerostory-i18n",
  ".git",
]);

export function assertRelativeNoTraversal(relPath: string, label: string): void {
  if (!relPath || isAbsolute(relPath)) {
    throw new Error(`Invalid ${label}: must be a relative path (${relPath})`);
  }
  const segments = relPath.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) {
    throw new Error(`Invalid ${label}: path traversal ("..") is not allowed (${relPath})`);
  }
}

function isSymlinkPath(filePath: string): boolean {
  try {
    return lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

export function assertNoSymlink(filePath: string, label = "path"): void {
  if (isSymlinkPath(filePath)) {
    throw new Error(`Symlink rejected for ${label}: ${filePath}`);
  }
}

function rejectInteriorSymlinks(canonicalRoot: string, relPath: string, label: string): void {
  const relNormalized = relPath.replace(/^[/\\]+/, "");
  if (relNormalized.length === 0) return;
  let cursor = canonicalRoot;
  for (const seg of relNormalized.split(sep)) {
    if (!seg) continue;
    cursor = join(cursor, seg);
    if (isSymlinkPath(cursor)) {
      throw new Error(`Symlink rejected inside ${label}: ${cursor}`);
    }
    if (!existsSync(cursor)) {
      break;
    }
  }
}

export function confinePath(rootDir: string, relPath: string, label = "path"): string {
  assertRelativeNoTraversal(relPath, label);
  const canonicalRoot = realpathSync(resolve(rootDir));
  const candidate = resolve(canonicalRoot, relPath);

  if (candidate !== canonicalRoot && !candidate.startsWith(canonicalRoot + sep)) {
    throw new Error(`Path "${relPath}" escapes root directory "${rootDir}".`);
  }

  // Walk existing path segments to reject symlinks along the chain
  const relNormalized = candidate.slice(canonicalRoot.length).replace(/^[/\\]+/, "");
  rejectInteriorSymlinks(canonicalRoot, relNormalized, label);

  if (existsSync(candidate)) {
    const realTarget = realpathSync(candidate);
    if (realTarget !== canonicalRoot && !realTarget.startsWith(canonicalRoot + sep)) {
      throw new Error(`Resolved ${label} "${relPath}" escapes root directory.`);
    }
    return realTarget;
  }

  // Non-existent target (e.g., atomic write): verify nearest existing parent directory
  let parent = dirname(candidate);
  while (!existsSync(parent)) {
    const next = dirname(parent);
    if (next === parent) break;
    parent = next;
  }
  const realParent = realpathSync(parent);
  if (realParent !== canonicalRoot && !realParent.startsWith(canonicalRoot + sep)) {
    throw new Error(`Parent of ${label} "${relPath}" escapes root directory.`);
  }
  return candidate;
}

export function confinePackRoot(
  packPath: string,
  worldDir: string,
  label: string,
): { realPackRoot: string; realManifestFile: string } {
  const realPackRoot = confinePath(worldDir, packPath, label);
  if (!existsSync(realPackRoot)) {
    throw new Error(`Asset pack directory does not exist: ${realPackRoot}`);
  }
  const realManifestFile = confinePath(realPackRoot, "pack.json", `${label}/pack.json`);
  if (!existsSync(realManifestFile)) {
    throw new Error(`Missing pack.json in asset pack: ${realPackRoot}`);
  }
  return { realPackRoot, realManifestFile };
}

export function confinePackEntry(
  entryPath: string,
  realPackRoot: string,
  entryKey: string,
): string {
  const realTarget = confinePath(realPackRoot, entryPath, `pack entry "${entryKey}"`);
  if (!existsSync(realTarget)) {
    throw new Error(`Asset pack entry file not found for "${entryKey}": ${entryPath}`);
  }
  return realTarget;
}

function canonicalizeWithExistingParent(absPath: string): string {
  if (existsSync(absPath)) {
    return realpathSync(absPath);
  }
  const missingSegments: string[] = [];
  let cursor = absPath;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) break;
    missingSegments.unshift(cursor.slice(parent.length).replace(/^[/\\]+/, ""));
    cursor = parent;
  }
  const canonicalBase = existsSync(cursor) ? realpathSync(cursor) : cursor;
  return missingSegments.length > 0 ? join(canonicalBase, ...missingSegments) : canonicalBase;
}

export function assertSafeCleanTarget(
  worldDir: string,
  outDir: string,
  options: { force?: boolean } = {},
): string {
  const absWorld = resolve(worldDir);
  const resolvedWorld = existsSync(absWorld) ? realpathSync(absWorld) : absWorld;
  const resolvedOut = resolve(outDir);
  const parsedRoot = parse(resolvedOut).root;
  const home = resolve(homedir());
  const canonicalHome = existsSync(home) ? realpathSync(home) : home;

  if (resolvedOut === parsedRoot) {
    throw new Error(`Refusing to clean filesystem root: ${resolvedOut}`);
  }
  if (resolvedOut === home || resolvedOut === canonicalHome) {
    throw new Error(`Refusing to clean user home directory: ${resolvedOut}`);
  }
  if (resolvedOut === absWorld || resolvedOut === resolvedWorld) {
    throw new Error(`Refusing to clean worldDir itself: ${resolvedWorld}`);
  }

  let canonicalOut: string;
  if (resolvedOut.startsWith(absWorld + sep)) {
    const rel = resolvedOut.slice(absWorld.length + 1);
    rejectInteriorSymlinks(resolvedWorld, rel, "output directory");
    const candidate = join(resolvedWorld, rel);
    canonicalOut = existsSync(candidate) ? realpathSync(candidate) : candidate;
  } else if (resolvedOut.startsWith(resolvedWorld + sep)) {
    const rel = resolvedOut.slice(resolvedWorld.length + 1);
    rejectInteriorSymlinks(resolvedWorld, rel, "output directory");
    canonicalOut = existsSync(resolvedOut) ? realpathSync(resolvedOut) : resolvedOut;
  } else {
    assertNoSymlink(resolvedOut, "output directory");
    canonicalOut = canonicalizeWithExistingParent(resolvedOut);
    if (canonicalOut.startsWith(resolvedWorld + sep)) {
      const rel = canonicalOut.slice(resolvedWorld.length + 1);
      rejectInteriorSymlinks(resolvedWorld, rel, "output directory");
    }
  }

  if (canonicalOut === parse(canonicalOut).root) {
    throw new Error(`Refusing to clean filesystem root: ${canonicalOut}`);
  }
  if (canonicalOut === home || canonicalOut === canonicalHome) {
    throw new Error(`Refusing to clean user home directory: ${canonicalOut}`);
  }
  if (canonicalOut === resolvedWorld) {
    throw new Error(`Refusing to clean worldDir itself: ${canonicalOut}`);
  }
  if (resolvedWorld.startsWith(canonicalOut + sep)) {
    throw new Error(`Refusing to clean ancestor of worldDir: ${canonicalOut}`);
  }

  // Always protect source directories inside worldDir, even under --force
  if (canonicalOut.startsWith(resolvedWorld + sep)) {
    const rel = canonicalOut.slice(resolvedWorld.length + 1);
    const firstSeg = rel.split(sep)[0] ?? "";
    if (PROTECTED_SOURCE_DIRS.has(firstSeg)) {
      throw new Error(`Refusing to clean protected source directory: ${canonicalOut}`);
    }
  }

  if (existsSync(canonicalOut)) {
    const entries = readdirSync(canonicalOut);
    const hasPackManifest =
      entries.includes("manifest.json") ||
      existsSync(join(canonicalOut, "__pack__", "manifest.json"));
    if (entries.length > 0 && !hasPackManifest && !options.force) {
      throw new Error(
        `Refusing to clean non-empty directory without manifest.json: ${canonicalOut}. Pass --force to override.`,
      );
    }
  }

  return canonicalOut;
}

export function writeFileAtomic(filePath: string, content: string | Buffer): void {
  const absPath = resolve(filePath);
  if (existsSync(absPath)) {
    assertNoSymlink(absPath, "write target");
  }
  const dir = dirname(absPath);
  mkdirSync(dir, { recursive: true });
  const tmpPath = join(dir, `.${parse(absPath).base}.${process.pid}.${Date.now()}.tmp`);
  try {
    writeFileSync(tmpPath, content);
    renameSync(tmpPath, absPath);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup failure
    }
    throw err;
  }
}
