import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertRelativeNoTraversal,
  assertSafeCleanTarget,
  confinePackEntry,
  confinePackRoot,
  confinePath,
  writeFileAtomic,
} from "../src/fs-security.ts";

const tempDirs: string[] = [];

function makeTemp(prefix = "zs-fs-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("fs-security", () => {
  test("rejects relative traversal and absolute paths", () => {
    expect(() => assertRelativeNoTraversal("../secret", "asset")).toThrow();
    expect(() => assertRelativeNoTraversal("a/../../b", "asset")).toThrow();
    expect(() => assertRelativeNoTraversal("/etc/passwd", "asset")).toThrow();
    expect(() => assertRelativeNoTraversal("", "asset")).toThrow();
    expect(() => assertRelativeNoTraversal("assets/scenes/day.svg", "asset")).not.toThrow();
  });

  test("confinePath rejects prefix collision (/world vs /world-evil)", () => {
    const base = makeTemp();
    const worldDir = join(base, "world");
    const evilDir = join(base, "world-evil");
    mkdirSync(worldDir, { recursive: true });
    mkdirSync(evilDir, { recursive: true });
    writeFileSync(join(evilDir, "secret.txt"), "nope");

    expect(() => confinePath(worldDir, "../world-evil/secret.txt", "secret")).toThrow();
    const ok = confinePath(worldDir, "storylets/chunk1/a.json", "storylet");
    // Compare against the realpath'd base: macOS /tmp resolves under /private, Linux does not.
    expect(ok.startsWith(realpathSync(worldDir))).toBe(true);
    expect(ok.endsWith("world/storylets/chunk1/a.json")).toBe(true);
  });

  test("confinePath rejects symlinks along path chain and targets", () => {
    const worldDir = makeTemp("zs-world-");
    const outsideDir = makeTemp("zs-outside-");
    const secretFile = join(outsideDir, "secret.json");
    writeFileSync(secretFile, "{}");

    symlinkSync(secretFile, join(worldDir, "linked.json"));
    expect(() => confinePath(worldDir, "linked.json", "linked")).toThrow(/Symlink rejected/);

    symlinkSync(outsideDir, join(worldDir, "linked-dir"));
    expect(() => confinePath(worldDir, "linked-dir/secret.json", "nested")).toThrow(
      /Symlink rejected/,
    );
  });

  test("confinePackRoot and confinePackEntry enforce containment", () => {
    const worldDir = makeTemp();
    const packDir = join(worldDir, "assets", "characters");
    mkdirSync(packDir, { recursive: true });
    writeFileSync(join(packDir, "pack.json"), "{}");
    writeFileSync(join(packDir, "default.svg"), "<svg/>");

    const { realPackRoot, realManifestFile } = confinePackRoot(
      "assets/characters",
      worldDir,
      "characterPack",
    );
    expect(realManifestFile.endsWith("pack.json")).toBe(true);
    expect(confinePackEntry("default.svg", realPackRoot, "default").endsWith("default.svg")).toBe(
      true,
    );
    expect(() => confinePackEntry("../other.svg", realPackRoot, "bad")).toThrow();
  });

  test("assertSafeCleanTarget protects source directories even with --force", () => {
    const worldDir = makeTemp();
    for (const protectedName of ["storylets", "locales", "assets", ".zerostory-i18n", ".git"]) {
      const target = join(worldDir, protectedName);
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "keep.txt"), "keep");
      expect(() => assertSafeCleanTarget(worldDir, target, { force: true })).toThrow(
        /protected source directory/,
      );
    }
    expect(() => assertSafeCleanTarget(worldDir, worldDir, { force: true })).toThrow(
      /Refusing to clean worldDir/,
    );

    const nonEmpty = join(worldDir, "custom-out");
    mkdirSync(nonEmpty, { recursive: true });
    writeFileSync(join(nonEmpty, "notes.txt"), "hi");
    expect(() => assertSafeCleanTarget(worldDir, nonEmpty)).toThrow(/without manifest.json/);
    expect(() => assertSafeCleanTarget(worldDir, nonEmpty, { force: true })).not.toThrow();

    // External output directory is allowed
    const external = makeTemp("zs-ext-out-");
    expect(() => assertSafeCleanTarget(worldDir, join(external, "bundle"))).not.toThrow();
  });

  test("assertSafeCleanTarget allows top-level symlinked worldDir but rejects interior symlinks", () => {
    const realWorld = makeTemp("zs-real-world-");
    mkdirSync(join(realWorld, "storylets"), { recursive: true });
    const linkHost = makeTemp("zs-link-host-");
    const symlinkedWorld = join(linkHost, "demo-local");
    symlinkSync(realWorld, symlinkedWorld);

    // Non-existent dist/ inside top-level symlinked worldDir is allowed and resolves canonically
    const safeDist = assertSafeCleanTarget(symlinkedWorld, join(symlinkedWorld, "dist"));
    expect(safeDist.endsWith("/dist")).toBe(true);
    expect(safeDist.startsWith(symlinkedWorld)).toBe(false);

    // Protected source directory inside symlinked worldDir is still rejected (even if subdir does not exist yet)
    expect(() =>
      assertSafeCleanTarget(symlinkedWorld, join(symlinkedWorld, "storylets"), { force: true }),
    ).toThrow(/protected source directory/);
    expect(() =>
      assertSafeCleanTarget(symlinkedWorld, join(symlinkedWorld, "assets/sub"), { force: true }),
    ).toThrow(/protected source directory/);

    // Interior symlink under worldDir is strictly rejected
    const outside = makeTemp("zs-outside-clean-");
    symlinkSync(outside, join(realWorld, "evil-link"));
    expect(() =>
      assertSafeCleanTarget(symlinkedWorld, join(symlinkedWorld, "evil-link/sub"), {
        force: true,
      }),
    ).toThrow(/Symlink rejected/);
    expect(() =>
      assertSafeCleanTarget(realWorld, join(realWorld, "evil-link/sub"), { force: true }),
    ).toThrow(/Symlink rejected/);
  });

  test("writeFileAtomic writes content cleanly and rejects symlink targets", () => {
    const dir = makeTemp();
    const target = join(dir, "nested", "data.json");
    writeFileAtomic(target, '{"ok":true}\n');
    expect(existsSync(target)).toBe(true);
    expect(readFileSync(target, "utf8")).toBe('{"ok":true}\n');

    const outside = makeTemp();
    const extFile = join(outside, "target.json");
    writeFileSync(extFile, "orig");
    const linkPath = join(dir, "link.json");
    symlinkSync(extFile, linkPath);
    expect(() => writeFileAtomic(linkPath, "overwrite")).toThrow(/Symlink rejected/);
  });
});
