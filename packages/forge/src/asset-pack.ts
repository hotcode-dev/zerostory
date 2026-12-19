import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";

export const MAX_WEBP_BYTES = 512 * 1024;

export function assertRelativeNoTraversal(relPath: string, label: string): void {
  if (!relPath || isAbsolute(relPath)) {
    throw new Error(`Invalid ${label}: must be a relative path (${relPath})`);
  }
  const segments = relPath.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) {
    throw new Error(`Invalid ${label}: path traversal ("..") is not allowed (${relPath})`);
  }
}

export function confinePackRoot(
  packPath: string,
  worldDir: string,
  label: string,
): { realPackRoot: string; realManifestFile: string } {
  assertRelativeNoTraversal(packPath, label);

  const realWorldDir = realpathSync(resolve(worldDir));
  const candidatePackRoot = resolve(realWorldDir, packPath);
  if (!existsSync(candidatePackRoot)) {
    throw new Error(`Asset pack directory does not exist: ${candidatePackRoot}`);
  }

  const realPackRoot = realpathSync(candidatePackRoot);
  if (realPackRoot !== realWorldDir && !realPackRoot.startsWith(realWorldDir + sep)) {
    throw new Error(`Asset pack path escapes worldDir: ${packPath}`);
  }

  const manifestFile = resolve(realPackRoot, "pack.json");
  if (!existsSync(manifestFile)) {
    throw new Error(`Missing pack.json in asset pack: ${realPackRoot}`);
  }
  const realManifestFile = realpathSync(manifestFile);
  if (!realManifestFile.startsWith(realPackRoot + sep)) {
    throw new Error(`pack.json symlink escapes pack root: ${realPackRoot}`);
  }

  return { realPackRoot, realManifestFile };
}

export function confinePackEntry(
  entryPath: string,
  realPackRoot: string,
  entryKey: string,
): string {
  assertRelativeNoTraversal(entryPath, `pack entry "${entryKey}"`);
  const candidateTarget = resolve(realPackRoot, entryPath);
  if (!existsSync(candidateTarget)) {
    throw new Error(`Asset pack entry file not found for "${entryKey}": ${entryPath}`);
  }

  const realTarget = realpathSync(candidateTarget);
  if (!realTarget.startsWith(realPackRoot + sep)) {
    throw new Error(`Asset pack entry "${entryKey}" escapes pack root: ${entryPath}`);
  }
  return realTarget;
}

export function assertWebpMagicAndSize(buf: Buffer, entryPath: string, kind = "asset"): void {
  if (buf.byteLength > MAX_WEBP_BYTES) {
    throw new Error(
      `WebP ${kind} "${entryPath}" exceeds ${MAX_WEBP_BYTES} byte limit (${buf.byteLength} bytes)`,
    );
  }
  if (
    buf.byteLength < 12 ||
    buf.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buf.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    throw new Error(`Invalid WebP binary header for ${kind} "${entryPath}"`);
  }
}
