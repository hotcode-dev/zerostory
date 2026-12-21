import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { confinePath } from "./fs-security.ts";

export interface VirtualPreviewServerOptions {
  distDir: string;
  shellDir: string;
  host?: string;
  port?: number;
  mountPrefix?: string;
  packBaseMeta?: string;
  cspHeader?: string;
}

export interface VirtualPreviewServerHandle {
  url: string;
  port: number;
  stop(): void;
}

export const PREVIEW_MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
};

export function getPreviewMimeType(filePath: string): string {
  return PREVIEW_MIME_TYPES[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

export function injectPackBaseMeta(html: string, packBase: string): string {
  if (/<meta\s+name="zerostory-pack-base"/i.test(html)) {
    return html.replace(
      /<meta\s+name="zerostory-pack-base"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="zerostory-pack-base" content="${packBase}" />`,
    );
  }
  return html.replace(
    "</head>",
    `  <meta name="zerostory-pack-base" content="${packBase}" />\n</head>`,
  );
}

export function serveVirtualPreviewRequest(
  pathname: string,
  options: {
    distDir: string;
    shellDir: string;
    mountPrefix?: string;
    packBaseMeta?: string;
    cspHeader?: string;
    rangeHeader?: string | null;
  },
): Response {
  const prefix = (options.mountPrefix ?? "").replace(/\/+$/, "");
  let localPath = pathname;
  if (prefix) {
    if (localPath === prefix) localPath = "/";
    else if (localPath.startsWith(`${prefix}/`)) localPath = localPath.slice(prefix.length);
    else return new Response("Not Found", { status: 404 });
  }

  const baseHeaders: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    ...(options.cspHeader ? { "Content-Security-Policy": options.cspHeader } : {}),
  };

  try {
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(localPath);
    } catch {
      return new Response("Bad Request", { status: 400, headers: baseHeaders });
    }
    if (decodedPath.includes("\0")) {
      return new Response("Forbidden", { status: 403, headers: baseHeaders });
    }

    if (decodedPath.startsWith("/__pack__/")) {
      const rel = decodedPath.slice("/__pack__/".length);
      const safeFile = confinePath(options.distDir, rel, "pack asset");
      if (!existsSync(safeFile))
        return new Response("Not Found", { status: 404, headers: baseHeaders });
      const buf = readFileSync(safeFile);
      const contentType = getPreviewMimeType(safeFile);
      const total = buf.byteLength;
      const rangeHeader = options.rangeHeader?.trim();
      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
        if (!match || (match[1] === "" && match[2] === "") || total === 0) {
          return new Response(null, {
            status: 416,
            headers: {
              ...baseHeaders,
              "Content-Range": `bytes */${total}`,
              "Accept-Ranges": "bytes",
            },
          });
        }
        let start: number;
        let end: number;
        if (match[1] === "") {
          const suffix = Number.parseInt(match[2] ?? "", 10);
          if (!Number.isFinite(suffix) || suffix <= 0) {
            return new Response(null, {
              status: 416,
              headers: {
                ...baseHeaders,
                "Content-Range": `bytes */${total}`,
                "Accept-Ranges": "bytes",
              },
            });
          }
          start = Math.max(0, total - suffix);
          end = total - 1;
        } else {
          start = Number.parseInt(match[1] ?? "", 10);
          end = match[2] ? Number.parseInt(match[2], 10) : total - 1;
          if (
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            start < 0 ||
            start >= total ||
            end < start
          ) {
            return new Response(null, {
              status: 416,
              headers: {
                ...baseHeaders,
                "Content-Range": `bytes */${total}`,
                "Accept-Ranges": "bytes",
              },
            });
          }
          end = Math.min(end, total - 1);
        }
        const chunk = buf.subarray(start, end + 1);
        return new Response(chunk, {
          status: 206,
          headers: {
            ...baseHeaders,
            "Content-Type": contentType,
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${total}`,
            "Content-Length": String(chunk.byteLength),
          },
        });
      }
      return new Response(buf, {
        headers: {
          ...baseHeaders,
          "Content-Type": contentType,
          "Accept-Ranges": "bytes",
          "Content-Length": String(total),
        },
      });
    }

    const rel = decodedPath === "/" ? "index.html" : decodedPath.replace(/^\/+/, "");
    const safeShellFile = confinePath(options.shellDir, rel, "shell asset");
    if (!existsSync(safeShellFile)) {
      return new Response("Not Found", { status: 404, headers: baseHeaders });
    }
    if (rel === "index.html") {
      const packBase = options.packBaseMeta ?? (prefix ? `${prefix}/__pack__` : "/__pack__");
      const html = injectPackBaseMeta(readFileSync(safeShellFile, "utf8"), packBase);
      return new Response(html, {
        headers: { ...baseHeaders, "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return new Response(readFileSync(safeShellFile), {
      headers: { ...baseHeaders, "Content-Type": getPreviewMimeType(safeShellFile) },
    });
  } catch {
    return new Response("Forbidden", { status: 403, headers: baseHeaders });
  }
}

export function createVirtualPreviewServer(
  options: VirtualPreviewServerOptions,
): VirtualPreviewServerHandle {
  const distDir = resolve(options.distDir);
  const shellDir = resolve(options.shellDir);
  const host = options.host ?? "127.0.0.1";
  const server = Bun.serve({
    hostname: host,
    port: options.port ?? 0,
    fetch(req) {
      const url = new URL(req.url);
      return serveVirtualPreviewRequest(url.pathname, {
        distDir,
        shellDir,
        mountPrefix: options.mountPrefix,
        packBaseMeta: options.packBaseMeta,
        cspHeader: options.cspHeader,
        rangeHeader: req.headers.get("range"),
      });
    },
  });

  return {
    url: `http://${host}:${server.port}`,
    port: server.port ?? 0,
    stop() {
      server.stop(true);
    },
  };
}
