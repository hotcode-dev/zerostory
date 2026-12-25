import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const WEB_DIR = import.meta.dir;
const DIST_SHELL_DIR = resolve(WEB_DIR, "dist-shell");
const MAX_SHELL_GZIP_BYTES = 1024 * 1024;

rmSync(DIST_SHELL_DIR, { recursive: true, force: true });
mkdirSync(DIST_SHELL_DIR, { recursive: true });

const buildResult = await Bun.build({
  entrypoints: [join(WEB_DIR, "src/main.ts")],
  outdir: DIST_SHELL_DIR,
  naming: "app.js",
  target: "browser",
  minify: true,
  sourcemap: "none",
  metafile: true,
});

if (!buildResult.success) {
  for (const log of buildResult.logs) {
    console.error(log);
  }
  process.exit(1);
}

const bundledInputs = Object.keys(buildResult.metafile?.inputs ?? {});
const zodInputs = bundledInputs.filter((inputPath) =>
  /(?:^|[\\/])(?:node_modules[\\/])?zod(?:[\\/]|$)/i.test(inputPath),
);
if (zodInputs.length > 0) {
  console.error(
    `ERROR: apps/web bundled runtime zod module(s) into app.js:\n${zodInputs.join("\n")}`,
  );
  process.exit(1);
}

copyFileSync(join(WEB_DIR, "index.html"), join(DIST_SHELL_DIR, "index.html"));
copyFileSync(join(WEB_DIR, "src/styles.css"), join(DIST_SHELL_DIR, "app.css"));

const jsBytes = await Bun.file(join(DIST_SHELL_DIR, "app.js")).arrayBuffer();
const gzipped = Bun.gzipSync(new Uint8Array(jsBytes));
const gzipKb = (gzipped.byteLength / 1024).toFixed(2);
console.log(`Built apps/web/dist-shell/ (app.js: ${jsBytes.byteLength} B raw, ${gzipKb} KB gzip)`);

if (gzipped.byteLength > MAX_SHELL_GZIP_BYTES) {
  console.error(`ERROR: app.js gzipped size (${gzipKb} KB) exceeds 1 MB budget`);
  process.exit(1);
}
