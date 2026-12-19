import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const WEB_DIR = import.meta.dir;
const DIST_SHELL_DIR = resolve(WEB_DIR, "dist-shell");
const DIST_AVATARS_DIR = resolve(WEB_DIR, "dist-avatars");
const AVATAR_STYLES = ["open-peeps", "notionists"] as const;
const MAX_SHELL_GZIP_BYTES = 20 * 1024;
const MAX_AVATAR_GZIP_BYTES = 140 * 1024;

rmSync(DIST_SHELL_DIR, { recursive: true, force: true });
mkdirSync(DIST_SHELL_DIR, { recursive: true });

const buildResult = await Bun.build({
  entrypoints: [join(WEB_DIR, "src/main.ts")],
  outdir: DIST_SHELL_DIR,
  naming: "app.js",
  target: "browser",
  minify: true,
  sourcemap: "none",
});

if (!buildResult.success) {
  for (const log of buildResult.logs) {
    console.error(log);
  }
  process.exit(1);
}

copyFileSync(join(WEB_DIR, "index.html"), join(DIST_SHELL_DIR, "index.html"));
copyFileSync(join(WEB_DIR, "src/styles.css"), join(DIST_SHELL_DIR, "app.css"));

const jsBytes = await Bun.file(join(DIST_SHELL_DIR, "app.js")).arrayBuffer();
const gzipped = Bun.gzipSync(new Uint8Array(jsBytes));
const gzipKb = (gzipped.byteLength / 1024).toFixed(2);
console.log(`Built apps/web/dist-shell/ (app.js: ${jsBytes.byteLength} B raw, ${gzipKb} KB gzip)`);

if (gzipped.byteLength > MAX_SHELL_GZIP_BYTES) {
  console.error(`ERROR: app.js gzipped size (${gzipKb} KB) exceeds 20 KB budget`);
  process.exit(1);
}

rmSync(DIST_AVATARS_DIR, { recursive: true, force: true });
mkdirSync(DIST_AVATARS_DIR, { recursive: true });

for (const styleId of AVATAR_STYLES) {
  const avatarBuild = await Bun.build({
    entrypoints: [join(WEB_DIR, `src/avatars/${styleId}.ts`)],
    outdir: DIST_AVATARS_DIR,
    naming: `${styleId}.js`,
    target: "browser",
    format: "esm",
    minify: true,
    sourcemap: "none",
  });

  if (!avatarBuild.success) {
    for (const log of avatarBuild.logs) {
      console.error(log);
    }
    process.exit(1);
  }

  const chunkBytes = await Bun.file(join(DIST_AVATARS_DIR, `${styleId}.js`)).arrayBuffer();
  const chunkGzip = Bun.gzipSync(new Uint8Array(chunkBytes));
  const chunkGzipKb = (chunkGzip.byteLength / 1024).toFixed(2);
  console.log(
    `Built apps/web/dist-avatars/${styleId}.js (${chunkBytes.byteLength} B raw, ${chunkGzipKb} KB gzip)`,
  );

  if (chunkGzip.byteLength > MAX_AVATAR_GZIP_BYTES) {
    console.error(
      `ERROR: ${styleId}.js gzipped size (${chunkGzipKb} KB) exceeds ${MAX_AVATAR_GZIP_BYTES / 1024} KB budget`,
    );
    process.exit(1);
  }
}
