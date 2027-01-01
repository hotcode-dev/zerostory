import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { confinePath } from "./fs-security.ts";

export interface InitWebStarterOptions {
  templateDir: string;
  force?: boolean;
  engineVersion?: string;
}

export interface InitWebStarterResult {
  worldDir: string;
  slug: string;
  title: string;
  defaultLocale: string;
  createdFiles: string[];
}

const SKIP_ENTRIES = new Set([
  "node_modules",
  "dist",
  "dist-site",
  ".wrangler",
  ".DS_Store",
  "bun.lock",
]);

interface DetectedWorldMeta {
  slug: string;
  title: string;
  defaultLocale: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sanitizeSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "my-world"
  );
}

function detectWorldMeta(worldDir: string): DetectedWorldMeta {
  const fallbackSlug = sanitizeSlug(basename(worldDir));
  const worldJsonPath = join(worldDir, "world.json");
  if (!existsSync(worldJsonPath)) {
    return { slug: fallbackSlug, title: "Starter World", defaultLocale: "en" };
  }
  try {
    const parsed = JSON.parse(readFileSync(worldJsonPath, "utf8")) as Record<string, unknown>;
    const slug =
      typeof parsed.slug === "string" && parsed.slug.trim().length > 0
        ? sanitizeSlug(parsed.slug.trim())
        : fallbackSlug;
    const title =
      typeof parsed.title === "string" && parsed.title.trim().length > 0
        ? parsed.title.trim()
        : "Starter World";
    const defaultLocale =
      typeof parsed.defaultLocale === "string" && parsed.defaultLocale.trim().length > 0
        ? parsed.defaultLocale.trim()
        : "en";
    return { slug, title, defaultLocale };
  } catch {
    return { slug: fallbackSlug, title: "Starter World", defaultLocale: "en" };
  }
}

function collectTemplateFiles(rootDir: string, currentDir = rootDir): string[] {
  const out: string[] = [];
  for (const name of readdirSync(currentDir).sort()) {
    if (SKIP_ENTRIES.has(name)) continue;
    const abs = join(currentDir, name);
    const st = statSync(abs);
    if (st.isDirectory()) {
      out.push(...collectTemplateFiles(rootDir, abs));
    } else if (st.isFile()) {
      out.push(relative(rootDir, abs).replaceAll("\\", "/"));
    }
  }
  return out;
}

function patchTemplateFile(
  relPath: string,
  rawContent: string,
  meta: DetectedWorldMeta,
  engineVersion?: string,
): string {
  if (relPath === "package.json") {
    const pkg = JSON.parse(rawContent) as {
      name: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    pkg.name = meta.slug;
    const spec = engineVersion ? `^${engineVersion.replace(/^\^/, "")}` : undefined;
    if (spec) {
      if (pkg.dependencies?.["@zerostory/engine"]) {
        pkg.dependencies["@zerostory/engine"] = spec;
      }
      if (pkg.devDependencies?.["@zerostory/cli"]) {
        pkg.devDependencies["@zerostory/cli"] = spec;
      }
      if (pkg.devDependencies?.["@zerostory/schema"]) {
        pkg.devDependencies["@zerostory/schema"] = spec;
      }
    }
    return `${JSON.stringify(pkg, null, 2)}\n`;
  }

  if (relPath === "wrangler.toml") {
    return rawContent.replace(/^name\s*=\s*"[^"]*"/m, `name = ${JSON.stringify(meta.slug)}`);
  }

  if (relPath === "web/index.html") {
    const safeTitle = escapeHtml(meta.title);
    const safeLocale = escapeHtml(meta.defaultLocale);
    return rawContent
      .replace(/<html lang="[^"]*">/, `<html lang="${safeLocale}">`)
      .replace(/<title>[^<]*<\/title>/, `<title>${safeTitle}</title>`)
      .replace(
        /<meta property="og:title" content="[^"]*" \/>/,
        `<meta property="og:title" content="${safeTitle}" />`,
      )
      .replace(
        /<meta name="twitter:title" content="[^"]*" \/>/,
        `<meta name="twitter:title" content="${safeTitle}" />`,
      );
  }

  if (relPath === "web/src/config/site.ts") {
    const tagSlug = meta.slug.replace(/[^a-zA-Z0-9]+/g, "");
    const hashtag = tagSlug ? `#${tagSlug}` : "#ZeroStory";
    return rawContent
      .replace(/slug:\s*"my-world",/, `slug: ${JSON.stringify(meta.slug)},`)
      .replace(/title:\s*"Starter World",/, `title: ${JSON.stringify(meta.title)},`)
      .replace(/shortTitle:\s*"Starter World",/, `shortTitle: ${JSON.stringify(meta.title)},`)
      .replace(/defaultLocale:\s*"en",/, `defaultLocale: ${JSON.stringify(meta.defaultLocale)},`)
      .replace(/shareHashtag:\s*"#ZeroStory",/, `shareHashtag: ${JSON.stringify(hashtag)},`);
  }

  return rawContent;
}

function ensureGitignoreEntries(worldDir: string, entries: ReadonlyArray<string>): boolean {
  const gitignorePath = confinePath(worldDir, ".gitignore", ".gitignore");
  const existing = existsSync(gitignorePath) ? readFileSync(gitignorePath, "utf8") : "";
  const lines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = entries.filter((entry) => !lines.has(entry));
  if (missing.length === 0) return false;
  const prefix = existing.length === 0 || existing.endsWith("\n") ? existing : `${existing}\n`;
  writeFileSync(gitignorePath, `${prefix}${missing.join("\n")}\n`, "utf8");
  return true;
}

export function initWebStarter(
  targetDir: string,
  options: InitWebStarterOptions,
): InitWebStarterResult {
  const absDir = resolve(targetDir);
  const templateRoot = resolve(options.templateDir);
  if (
    !existsSync(join(templateRoot, "vite.config.ts")) ||
    !existsSync(join(templateRoot, "web/index.html"))
  ) {
    throw new Error(`Web starter template directory is missing or incomplete: ${templateRoot}`);
  }

  mkdirSync(absDir, { recursive: true });
  const meta = detectWorldMeta(absDir);
  const relFiles = collectTemplateFiles(templateRoot);

  if (!options.force) {
    const conflicts = relFiles.filter((rel) => existsSync(confinePath(absDir, rel, rel)));
    if (conflicts.length > 0) {
      throw new Error(
        `Refusing to overwrite existing web starter files (${conflicts.slice(0, 5).join(", ")}${conflicts.length > 5 ? ", ..." : ""}). Pass --force to overwrite.`,
      );
    }
  }

  const createdFiles: string[] = [];
  for (const rel of relFiles) {
    const srcAbs = join(templateRoot, rel);
    const dstAbs = confinePath(absDir, rel, rel);
    mkdirSync(dirname(dstAbs), { recursive: true });
    const raw = readFileSync(srcAbs, "utf8");
    const patched = patchTemplateFile(rel, raw, meta, options.engineVersion);
    writeFileSync(dstAbs, patched, "utf8");
    createdFiles.push(rel);
  }

  const updatedGitignore = ensureGitignoreEntries(absDir, [
    "dist/",
    "dist-site/",
    "node_modules/",
    ".wrangler/",
  ]);
  if (updatedGitignore) {
    createdFiles.push(".gitignore");
  }

  return {
    worldDir: absDir,
    slug: meta.slug,
    title: meta.title,
    defaultLocale: meta.defaultLocale,
    createdFiles,
  };
}
