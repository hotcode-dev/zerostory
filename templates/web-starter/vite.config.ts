import { copyFileSync, cpSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { type Plugin, defineConfig } from "vite";
import { SITE_CONFIG } from "./web/src/config/site.ts";

const ROOT_DIR = import.meta.dirname;
const DIST_PACK_DIR = resolve(ROOT_DIR, "dist");
const DIST_SITE_DIR = resolve(ROOT_DIR, "dist-site");
const OG_IMAGE_PATH = resolve(ROOT_DIR, "assets/og-image.png");

const MIME_TYPES: Record<string, string> = {
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

const PWA_MANIFEST = {
  name: SITE_CONFIG.title,
  short_name: SITE_CONFIG.shortTitle,
  description: SITE_CONFIG.description,
  start_url: "./",
  display: "standalone",
  background_color: SITE_CONFIG.themeColor,
  theme_color: SITE_CONFIG.themeColor,
  lang: SITE_CONFIG.defaultLocale,
};

function serveFileWithRange(
  absPath: string,
  req: { headers: Record<string, string | string[] | undefined> },
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(chunk?: Buffer | string): void;
  },
): void {
  const buf = readFileSync(absPath);
  const contentType = MIME_TYPES[extname(absPath).toLowerCase()] ?? "application/octet-stream";
  const total = buf.byteLength;
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Type", contentType);
  res.setHeader("Accept-Ranges", "bytes");

  const rawRange = req.headers.range;
  const range = Array.isArray(rawRange) ? rawRange[0] : rawRange;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (m && (m[1] !== "" || m[2] !== "") && total > 0) {
      const start =
        m[1] === ""
          ? Math.max(0, total - Number.parseInt(m[2] ?? "0", 10))
          : Number.parseInt(m[1] ?? "0", 10);
      let end = m[1] === "" ? total - 1 : m[2] ? Number.parseInt(m[2], 10) : total - 1;
      if (
        Number.isFinite(start) &&
        Number.isFinite(end) &&
        start >= 0 &&
        start < total &&
        end >= start
      ) {
        end = Math.min(end, total - 1);
        const slice = buf.subarray(start, end + 1);
        res.statusCode = 206;
        res.setHeader("Content-Range", `bytes ${start}-${end}/${total}`);
        res.setHeader("Content-Length", String(slice.byteLength));
        res.end(slice);
        return;
      }
      res.statusCode = 416;
      res.setHeader("Content-Range", `bytes */${total}`);
      res.end();
      return;
    }
  }
  res.statusCode = 200;
  res.setHeader("Content-Length", String(total));
  res.end(buf);
}

function zerostoryPackPlugin(): Plugin {
  return {
    name: "zerostory-pack",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
        if (urlPath === "/manifest.webmanifest") {
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
          res.end(`${JSON.stringify(PWA_MANIFEST, null, 2)}\n`);
          return;
        }
        if (urlPath === "/og-image.png" && existsSync(OG_IMAGE_PATH)) {
          serveFileWithRange(OG_IMAGE_PATH, req, res);
          return;
        }
        if (urlPath.startsWith("/__pack__/")) {
          const rel = decodeURIComponent(urlPath.slice("/__pack__/".length));
          const abs = resolve(DIST_PACK_DIR, rel);
          if (abs.startsWith(DIST_PACK_DIR) && existsSync(abs) && statSync(abs).isFile()) {
            serveFileWithRange(abs, req, res);
            return;
          }
          res.statusCode = 404;
          res.end("Pack asset not found");
          return;
        }
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
        if (urlPath.startsWith("/__pack__/")) {
          const rel = decodeURIComponent(urlPath.slice("/__pack__/".length));
          const abs = resolve(DIST_SITE_DIR, "__pack__", rel);
          if (
            abs.startsWith(join(DIST_SITE_DIR, "__pack__")) &&
            existsSync(abs) &&
            statSync(abs).isFile()
          ) {
            serveFileWithRange(abs, req, res);
            return;
          }
        }
        next();
      });
    },
    buildStart() {
      if (this.meta.watchMode) return;
      if (!existsSync(join(DIST_PACK_DIR, "manifest.json"))) {
        this.error(
          `Missing compiled World Pack at ${DIST_PACK_DIR}. Run "bun run build:pack" first.`,
        );
      }
    },
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === "chunk") {
          const zodIds = Object.keys(chunk.modules).filter((id) =>
            /(?:^|[\\/])node_modules[\\/]zod(?:[\\/]|$)/i.test(id),
          );
          if (zodIds.length > 0) {
            this.error(`Client bundle must not include runtime zod:\n${zodIds.join("\n")}`);
          }
        }
      }
    },
    closeBundle() {
      if (!existsSync(DIST_SITE_DIR)) return;
      if (existsSync(join(DIST_PACK_DIR, "manifest.json"))) {
        cpSync(DIST_PACK_DIR, join(DIST_SITE_DIR, "__pack__"), { recursive: true });
      }
      if (existsSync(OG_IMAGE_PATH)) {
        copyFileSync(OG_IMAGE_PATH, join(DIST_SITE_DIR, "og-image.png"));
      }
      writeFileSync(
        join(DIST_SITE_DIR, "manifest.webmanifest"),
        `${JSON.stringify(PWA_MANIFEST, null, 2)}\n`,
        "utf8",
      );
    },
  };
}

export default defineConfig({
  root: resolve(ROOT_DIR, "web"),
  base: "./",
  plugins: [tailwindcss(), svelte(), zerostoryPackPlugin()],
  build: {
    outDir: DIST_SITE_DIR,
    emptyOutDir: true,
    target: "es2022",
    sourcemap: false,
  },
  server: {
    port: 4173,
    strictPort: false,
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
});
