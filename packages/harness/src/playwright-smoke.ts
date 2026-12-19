import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HarnessDiagnostic, WorldManifest } from "@zerostory/schema";
import { chromium } from "playwright";

export interface PlaywrightSmokeOptions {
  distDir: string;
  locales?: string[];
  viewports?: ReadonlyArray<{ width: number; height: number }>;
  seed?: number;
  maxSteps?: number;
}

export interface PlaywrightSmokeResult {
  passed: boolean;
  diagnostics: HarnessDiagnostic[];
  checkedCases: number;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
};

function getMimeType(filePath: string): string {
  const dot = filePath.lastIndexOf(".");
  if (dot === -1) return "application/octet-stream";
  return MIME_TYPES[filePath.slice(dot)] ?? "application/octet-stream";
}

export async function runPlaywrightSmoke(
  options: PlaywrightSmokeOptions,
): Promise<PlaywrightSmokeResult> {
  const { distDir } = options;
  const diagnostics: HarnessDiagnostic[] = [];
  const viewports = options.viewports ?? [
    { width: 360, height: 640 },
    { width: 390, height: 844 },
  ];
  const seed = options.seed ?? 42;
  const maxSteps = options.maxSteps ?? 40;

  const manifestPath = join(distDir, "manifest.json");
  if (!existsSync(manifestPath)) {
    return {
      passed: false,
      checkedCases: 0,
      diagnostics: [
        {
          severity: "error",
          tier: 3,
          code: "SMOKE_MISSING_MANIFEST",
          message: `distDir "${distDir}" is missing manifest.json.`,
        },
      ],
    };
  }

  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as WorldManifest;
  const locales = options.locales ?? manifest.locales;
  const expectLazyChunk = Object.keys(manifest.chunks).length > 1;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
      const filePath = join(distDir, rel);
      const file = Bun.file(filePath);
      if (!(await file.exists())) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(file, {
        headers: { "Content-Type": getMimeType(filePath) },
      });
    },
  });

  const baseUrl = `http://127.0.0.1:${server.port}`;
  const browser = await chromium.launch({ headless: true });
  let checkedCases = 0;

  try {
    for (const locale of locales) {
      for (const vp of viewports) {
        checkedCases++;
        const context = await browser.newContext({ viewport: vp });
        const page = await context.newPage();

        const consoleErrors: string[] = [];
        const pageErrors: string[] = [];
        const failedRequests: string[] = [];
        const fetchedUrls: string[] = [];

        page.on("console", (msg) => {
          if (msg.type() === "error") consoleErrors.push(msg.text());
        });
        page.on("pageerror", (err) => pageErrors.push(err.message));
        page.on("requestfailed", (req) => {
          failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? "failed"})`);
        });
        page.on("response", (res) => {
          fetchedUrls.push(res.url());
          if (res.status() >= 400) {
            failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
          }
        });

        try {
          await page.goto(`${baseUrl}/?lang=${encodeURIComponent(locale)}&seed=${seed}`, {
            waitUntil: "networkidle",
          });
          await page.waitForSelector(".story-title", { timeout: 10_000 });

          const svgBox = await page.locator(".scene-svg").boundingBox();
          if (!svgBox || svgBox.width <= 0 || svgBox.height <= 0) {
            diagnostics.push({
              severity: "error",
              tier: 3,
              code: "SMOKE_SVG_ZERO_BOX",
              locale,
              message: `SVG scene has zero bounding box at ${vp.width}x${vp.height} (${locale}).`,
            });
          }

          if (manifest.avatarAsset) {
            const avatarImg = page.locator(".avatar-badge img");
            try {
              await avatarImg.waitFor({ state: "visible", timeout: 5_000 });
            } catch {
              // Handled by bounding box check below
            }
            const avatarBox = await avatarImg.boundingBox();
            if (!avatarBox || avatarBox.width <= 0 || avatarBox.height <= 0) {
              diagnostics.push({
                severity: "error",
                tier: 3,
                code: "SMOKE_AVATAR_ZERO_BOX",
                locale,
                message: `Avatar badge image has zero bounding box at ${vp.width}x${vp.height} (${locale}).`,
              });
            }
          }

          if (manifest.identityPoolPath) {
            const personaChip = page.locator(".persona-chip");
            const initialPersonaText = ((await personaChip.textContent()) ?? "").trim();
            if (initialPersonaText.length === 0) {
              diagnostics.push({
                severity: "error",
                tier: 3,
                code: "SMOKE_PERSONA_MISSING",
                locale,
                message: `Expected non-empty .persona-chip at ${vp.width}x${vp.height} (${locale}).`,
              });
            } else {
              await page.reload({ waitUntil: "networkidle" });
              await page.waitForSelector(".story-title", { timeout: 10_000 });
              const reloadedPersonaText = ((await personaChip.textContent()) ?? "").trim();
              if (reloadedPersonaText !== initialPersonaText) {
                diagnostics.push({
                  severity: "error",
                  tier: 3,
                  code: "SMOKE_PERSONA_MISSING",
                  locale,
                  message: `Reload changed .persona-chip text at ${vp.width}x${vp.height} (${locale}): "${initialPersonaText}" -> "${reloadedPersonaText}".`,
                });
              }
            }
          }

          const overflow = await page.evaluate(() => {
            const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
            const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".action-btn"));
            const badBtns = buttons.filter(
              (b) => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1,
            ).length;
            return { docOverflow, badBtns };
          });
          if (overflow.docOverflow || overflow.badBtns > 0) {
            diagnostics.push({
              severity: "error",
              tier: 3,
              code: "SMOKE_TEXT_OVERFLOW",
              locale,
              message: `UI overflow detected at ${vp.width}x${vp.height} (${locale}): docOverflow=${overflow.docOverflow}, badBtns=${overflow.badBtns}.`,
            });
          }

          for (let step = 0; step < maxSteps; step++) {
            const isOver = (await page.locator('[data-action="play-again"]').count()) > 0;
            if (isOver) break;
            const actionBtn = page.locator(".action-btn[data-action-id]").first();
            if ((await actionBtn.count()) === 0) break;
            await actionBtn.click();
            await page.waitForTimeout(60);
          }

          const cardImg = page.locator('img[data-card-ready="true"]');
          await cardImg.waitFor({ state: "visible", timeout: 10_000 });

          const cardCheck = await page.evaluate(async () => {
            const img = document.querySelector<HTMLImageElement>('img[data-card-ready="true"]');
            if (!img) return null;
            await img.decode();
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext("2d");
            if (!ctx) return null;
            ctx.drawImage(img, 0, 0);
            const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
            let sum = 0;
            let sumSq = 0;
            let count = 0;
            for (let i = 0; i < data.length; i += 4 * 97) {
              const lum =
                0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0);
              sum += lum;
              sumSq += lum * lum;
              count++;
            }
            const mean = sum / Math.max(1, count);
            return {
              width: img.naturalWidth,
              height: img.naturalHeight,
              variance: sumSq / Math.max(1, count) - mean * mean,
            };
          });

          if (
            !cardCheck ||
            cardCheck.width !== 1080 ||
            cardCheck.height !== 1350 ||
            cardCheck.variance <= 25
          ) {
            diagnostics.push({
              severity: "error",
              tier: 3,
              code: "SMOKE_INVALID_CARD_PNG",
              locale,
              message: `Invalid result card PNG at ${vp.width}x${vp.height} (${locale}): ${JSON.stringify(cardCheck)}.`,
            });
          }

          if (expectLazyChunk) {
            const nonInitialLoaded = Object.keys(manifest.chunks)
              .filter((id) => id !== manifest.initialChunkId)
              .some((id) => fetchedUrls.some((u) => u.includes(`chunks/${id}.json`)));
            if (!nonInitialLoaded) {
              diagnostics.push({
                severity: "warning",
                tier: 3,
                code: "SMOKE_NO_LAZY_CHUNK",
                locale,
                message: `No non-initial chunk was lazy-loaded during smoke playthrough (${locale}).`,
              });
            }
          }

          if (consoleErrors.length > 0 || pageErrors.length > 0 || failedRequests.length > 0) {
            diagnostics.push({
              severity: "error",
              tier: 3,
              code: "SMOKE_RUNTIME_ERRORS",
              locale,
              message: `Runtime errors at ${vp.width}x${vp.height} (${locale}): console=${JSON.stringify(consoleErrors)}, page=${JSON.stringify(pageErrors)}, net=${JSON.stringify(failedRequests)}.`,
            });
          }
        } catch (err) {
          diagnostics.push({
            severity: "error",
            tier: 3,
            code: "SMOKE_EXCEPTION",
            locale,
            message: `Playwright smoke failed at ${vp.width}x${vp.height} (${locale}): ${err instanceof Error ? err.message : String(err)}`,
          });
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.stop(true);
  }

  return {
    passed: diagnostics.every((d) => d.severity !== "error"),
    diagnostics,
    checkedCases,
  };
}
