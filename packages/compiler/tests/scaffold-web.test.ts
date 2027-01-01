import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { initWebStarter } from "../src/index.ts";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const TEMPLATE_DIR = join(REPO_ROOT, "templates/web-starter");
const tempDirs: string[] = [];

function makeTemp(): string {
  const dir = mkdtempSync(join(tmpdir(), "zs-web-starter-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("initWebStarter", () => {
  test("scaffolds into an existing world repo, injecting world.json metadata and preserving .gitignore", () => {
    const dir = makeTemp();
    writeFileSync(
      join(dir, "world.json"),
      JSON.stringify({
        sourceSchemaVersion: 3,
        slug: "bangkok-drift",
        title: "Bangkok Drift",
        defaultLocale: "th",
        locales: ["th", "en"],
      }),
      "utf8",
    );
    writeFileSync(join(dir, ".gitignore"), "dist/\nreport.html\n", "utf8");

    const res = initWebStarter(dir, { templateDir: TEMPLATE_DIR, engineVersion: "0.2.0" });
    expect(res.slug).toBe("bangkok-drift");
    expect(res.title).toBe("Bangkok Drift");
    expect(res.defaultLocale).toBe("th");
    expect(existsSync(join(dir, "vite.config.ts"))).toBe(true);
    expect(existsSync(join(dir, "wrangler.toml"))).toBe(true);
    expect(existsSync(join(dir, "web/index.html"))).toBe(true);
    expect(existsSync(join(dir, "web/src/App.svelte"))).toBe(true);

    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
      name: string;
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.name).toBe("bangkok-drift");
    expect(pkg.dependencies["@zerostory/engine"]).toBe("^0.2.0");
    expect(pkg.devDependencies["@zerostory/cli"]).toBe("^0.2.0");

    const wrangler = readFileSync(join(dir, "wrangler.toml"), "utf8");
    expect(wrangler).toContain('name = "bangkok-drift"');
    expect(wrangler).toContain('directory = "./dist-site"');

    const html = readFileSync(join(dir, "web/index.html"), "utf8");
    expect(html).toContain('<html lang="th">');
    expect(html).toContain("<title>Bangkok Drift</title>");
    expect(html).toContain('<meta property="og:title" content="Bangkok Drift" />');

    const siteTs = readFileSync(join(dir, "web/src/config/site.ts"), "utf8");
    expect(siteTs).toContain('slug: "bangkok-drift"');
    expect(siteTs).toContain('title: "Bangkok Drift"');
    expect(siteTs).toContain('defaultLocale: "th"');

    const gitignore = readFileSync(join(dir, ".gitignore"), "utf8");
    expect(gitignore).toContain("report.html");
    expect(gitignore).toContain("dist-site/");
    expect(gitignore).toContain(".wrangler/");
  });

  test("refuses to overwrite existing files unless force is true", () => {
    const dir = makeTemp();
    mkdirSync(dir, { recursive: true });
    initWebStarter(dir, { templateDir: TEMPLATE_DIR });

    expect(() => initWebStarter(dir, { templateDir: TEMPLATE_DIR })).toThrow(/--force/);

    const forced = initWebStarter(dir, { templateDir: TEMPLATE_DIR, force: true });
    expect(forced.createdFiles.length).toBeGreaterThan(10);
  });
});
