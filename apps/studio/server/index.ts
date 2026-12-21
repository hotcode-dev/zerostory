import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { StudioEventHub } from "./events.ts";
import {
  type StudioContext,
  generateLaunchSecret,
  handlePreviewHostRequest,
  handleStudioRequest,
} from "./routes.ts";

export interface StartStudioOptions {
  rootDir?: string;
  port?: number;
  previewPort?: number;
  uiBuildDir?: string;
  shellDir?: string;
  launchSecret?: string;
  noOpen?: boolean;
}

export interface StudioServerHandle {
  url: string;
  authUrl: string;
  previewOrigin: string;
  port: number;
  previewPort: number;
  launchSecret: string;
  stop(): void;
}

function joinUiBuildDir(): string {
  const compiledCandidate = resolve(import.meta.dir, "../../ui/build");
  if (existsSync(compiledCandidate)) return compiledCandidate;
  return resolve(import.meta.dir, "../ui/build");
}

export async function startStudioServer(
  options: StartStudioOptions = {},
): Promise<StudioServerHandle> {
  const studioHost = "127.0.0.1";
  const previewHost = "localhost";
  const rootDir = resolve(options.rootDir ?? process.cwd());
  const uiBuildDir = resolve(options.uiBuildDir ?? joinUiBuildDir());
  const shellDir = options.shellDir
    ? resolve(options.shellDir)
    : existsSync(resolve(rootDir, "apps/web/dist-shell"))
      ? resolve(rootDir, "apps/web/dist-shell")
      : undefined;
  const launchSecret = options.launchSecret ?? generateLaunchSecret();
  const hub = new StudioEventHub();
  const activeWorldOps = new Set<string>();

  const ctx: StudioContext = {
    rootDir,
    uiBuildDir,
    shellDir,
    launchSecret,
    studioHost,
    previewHost,
    studioPort: 0,
    previewPort: 0,
    hub,
    activeWorldOps,
  };

  // Cookie-free preview & report listener on localhost (distinct RFC 6265 cookie domain from 127.0.0.1)
  const previewServer = Bun.serve({
    hostname: previewHost,
    port: options.previewPort ?? 0,
    fetch(req) {
      return handlePreviewHostRequest(req, ctx);
    },
  });
  ctx.previewPort = previewServer.port ?? 0;

  const studioServer = Bun.serve({
    hostname: studioHost,
    port: options.port ?? 4173,
    idleTimeout: 255,
    fetch(req) {
      return handleStudioRequest(req, ctx);
    },
  });
  ctx.studioPort = studioServer.port ?? 0;

  const url = `http://${studioHost}:${ctx.studioPort}`;
  const authUrl = `${url}/auth?token=${launchSecret}`;
  const previewOrigin = `http://${previewHost}:${ctx.previewPort}`;

  if (import.meta.main) {
    console.log(`ZeroStory Studio running at ${url}`);
    console.log(`Cookie-free preview host at ${previewOrigin}`);
    console.log(`Open this launch URL to authenticate:\n  ${authUrl}`);
    console.log(
      "Note: If your browser cookie is cleared or lost, restart Studio to generate a new launchSecret.",
    );
  }

  return {
    url,
    authUrl,
    previewOrigin,
    port: ctx.studioPort,
    previewPort: ctx.previewPort,
    launchSecret,
    stop() {
      hub.closeAll();
      studioServer.stop(true);
      previewServer.stop(true);
    },
  };
}

if (import.meta.main) {
  const port = Number.parseInt(process.env.ZEROSTORY_STUDIO_PORT ?? "4173", 10);
  void startStudioServer({ port: Number.isFinite(port) ? port : 4173 });
}
