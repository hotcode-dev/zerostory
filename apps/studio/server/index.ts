import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import {
  type StudioContext,
  handleStudioRequest,
  isAuthenticatedRequest,
  parseAllowedOrigins,
} from "./routes.ts";
import { RunEventHub, type WsClientData } from "./ws.ts";

export interface StartStudioOptions {
  hostname?: string;
  port?: number;
  allowedOrigins?: string[];
  rootDir?: string;
  uiBuildDir?: string;
  shellDir?: string;
  avatarsDir?: string;
  launchSecret?: string;
  skipPlaywrightDefault?: boolean;
  monteCarloRunsPerStrategy?: number;
}

export interface StudioServerHandle {
  url: string;
  authUrl: string;
  port: number;
  hostname: string;
  launchSecret: string;
  stop(): void;
}

export function startStudioServer(options: StartStudioOptions = {}): StudioServerHandle {
  const hostname = options.hostname?.trim() || "127.0.0.1";
  const allowedOrigins = (options.allowedOrigins ?? []).flatMap((entry) =>
    parseAllowedOrigins(entry),
  );
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const uiBuildDir = resolve(options.uiBuildDir ?? joinUiBuildDir());
  const shellDir = resolve(options.shellDir ?? resolve(rootDir, "apps/web/dist-shell"));
  const avatarsDir = resolve(options.avatarsDir ?? resolve(rootDir, "apps/web/dist-avatars"));
  const launchSecret = options.launchSecret ?? randomBytes(24).toString("hex");
  const hub = new RunEventHub();

  const ctx: StudioContext = {
    rootDir,
    uiBuildDir,
    shellDir,
    avatarsDir,
    launchSecret,
    allowedOrigins,
    hub,
    skipPlaywrightDefault: options.skipPlaywrightDefault,
    monteCarloRunsPerStrategy: options.monteCarloRunsPerStrategy,
    activeRun: null,
  };

  const server = Bun.serve<WsClientData>({
    hostname,
    port: options.port ?? 4173,
    idleTimeout: 255,
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === "/ws/runs") {
        if (!isAuthenticatedRequest(req, launchSecret, allowedOrigins)) {
          return new Response("Unauthorized", { status: 401 });
        }
        const upgraded = srv.upgrade(req, { data: { authenticated: true } });
        if (upgraded) return undefined;
        return new Response("WebSocket upgrade failed", { status: 400 });
      }
      return handleStudioRequest(req, ctx);
    },
    websocket: {
      open(ws) {
        hub.addClient(ws);
      },
      message() {
        // Read-only event stream
      },
      close(ws) {
        hub.removeClient(ws);
      },
    },
  });

  const boundPort = server.port ?? 0;
  const boundHost = server.hostname ?? "127.0.0.1";
  const baseUrl = `http://${boundHost}:${boundPort}`;
  return {
    url: baseUrl,
    authUrl: `${baseUrl}/auth?token=${launchSecret}`,
    port: boundPort,
    hostname: boundHost,
    launchSecret,
    stop: () => server.stop(true),
  };
}

function joinUiBuildDir(): string {
  return resolve(import.meta.dir, "../ui/build");
}

if (import.meta.main) {
  const hostname = process.env.ZEROSTORY_STUDIO_HOST?.trim() || "127.0.0.1";
  const port = Number.parseInt(process.env.ZEROSTORY_STUDIO_PORT ?? "4173", 10);
  const allowedOrigins = parseAllowedOrigins(process.env.ZEROSTORY_STUDIO_ALLOW_ORIGIN);
  const handle = startStudioServer({
    hostname,
    port: Number.isFinite(port) ? port : 4173,
    allowedOrigins,
  });
  console.log(`ZeroStory Studio running at ${handle.url}`);
  console.log(`Open this launch URL to authenticate:\n  ${handle.authUrl}`);
  for (const origin of allowedOrigins) {
    console.log(`Allowed origin launch URL:\n  ${origin}/auth?token=${handle.launchSecret}`);
  }
}
