import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";
import {
  normalizeCardSurface,
  selectReadableTextColor,
  truncateMilestonesToHeight,
} from "../src/card-renderer.ts";

const DIST_SHELL_DIR = resolve(import.meta.dir, "../dist-shell");
const MINI_ISLAND_DIR = resolve(
  import.meta.dir,
  "../../../packages/engine/tests/fixtures/mini-island",
);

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

describe("apps/web Playwright 9:16 smoke test (mini-island)", () => {
  let bundleDir = "";
  let server: ReturnType<typeof Bun.serve> | null = null;
  let baseUrl = "";
  let browser: Browser | null = null;

  beforeAll(async () => {
    if (!existsSync(join(DIST_SHELL_DIR, "app.js"))) {
      throw new Error("apps/web/dist-shell/ is missing. Run `bun run build:web` first.");
    }

    bundleDir = mkdtempSync(join(tmpdir(), "zerostory-smoke-"));
    cpSync(DIST_SHELL_DIR, bundleDir, { recursive: true });
    cpSync(MINI_ISLAND_DIR, bundleDir, { recursive: true });

    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
        const filePath = join(bundleDir, rel);
        const file = Bun.file(filePath);
        if (!(await file.exists())) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response(file, {
          headers: { "Content-Type": getMimeType(filePath) },
        });
      },
    });
    baseUrl = `http://127.0.0.1:${server.port}`;
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    if (browser) {
      await browser.close();
    }
    if (server) {
      server.stop(true);
    }
    if (bundleDir) {
      rmSync(bundleDir, { recursive: true, force: true });
    }
  });

  const matrix = [
    { locale: "en", width: 360, height: 640 },
    { locale: "en", width: 390, height: 844 },
    { locale: "th", width: 360, height: 640 },
    { locale: "th", width: 390, height: 844 },
  ] as const;

  for (const { locale, width, height } of matrix) {
    test(`plays through in ${locale} at ${width}x${height} with lazy chunk-2 load and 1080x1350 PNG card`, async () => {
      if (!browser) throw new Error("Browser not launched");
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();

      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const failedRequests: string[] = [];
      const fetchedUrls: string[] = [];

      page.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      page.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });
      page.on("requestfailed", (req) => {
        failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? "failed"})`);
      });
      page.on("response", (res) => {
        fetchedUrls.push(res.url());
        if (res.status() >= 400) {
          failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
        }
      });

      await page.goto(`${baseUrl}/?lang=${locale}&seed=42`, { waitUntil: "networkidle" });

      // Wait for initial storylet and scene SVG
      await page.waitForSelector(".story-title");
      await page.waitForSelector(".action-btn");

      // Check SVG bounding box
      const svgBox = await page.locator(".scene-svg").boundingBox();
      expect(svgBox).not.toBeNull();
      expect(svgBox?.width ?? 0).toBeGreaterThan(0);
      expect(svgBox?.height ?? 0).toBeGreaterThan(0);

      // Check zero horizontal/vertical overflow on document & action buttons
      const overflowCheck = await page.evaluate(() => {
        const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
        const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(".action-btn"));
        const overflowingButtons = buttons
          .filter(
            (btn) =>
              btn.scrollWidth > btn.clientWidth + 1 || btn.scrollHeight > btn.clientHeight + 1,
          )
          .map((btn) => btn.textContent ?? "");
        const smallButtons = buttons
          .filter((btn) => {
            const rect = btn.getBoundingClientRect();
            return rect.height < 44 || rect.width < 44;
          })
          .map((btn) => btn.textContent ?? "");
        return { docOverflow, overflowingButtons, smallButtons };
      });
      expect(overflowCheck.docOverflow).toBe(false);
      expect(overflowCheck.overflowingButtons).toEqual([]);
      expect(overflowCheck.smallButtons).toEqual([]);

      // Click first available action until game over (reaches chunk-2 on turn 2, ending on turn 3)
      for (let step = 0; step < 10; step++) {
        const isOver = (await page.locator('[data-action="play-again"]').count()) > 0;
        if (isOver) break;
        const firstAction = page.locator(".action-btn[data-action-id]").first();
        await firstAction.click();
        await page.waitForTimeout(80);
      }

      // Verify game over and pre-rendered 1080x1920 PNG card
      const cardImg = page.locator('img[data-card-ready="true"]');
      await cardImg.waitFor({ state: "visible", timeout: 10_000 });

      const cardStats = await page.evaluate(async () => {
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

        // Sample pixels across the image to compute non-blank variance
        let sum = 0;
        let sumSq = 0;
        let samples = 0;
        for (let i = 0; i < data.length; i += 4 * 97) {
          const r = data[i] ?? 0;
          const g = data[i + 1] ?? 0;
          const b = data[i + 2] ?? 0;
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          sum += lum;
          sumSq += lum * lum;
          samples++;
        }
        const mean = sum / Math.max(1, samples);
        const variance = sumSq / Math.max(1, samples) - mean * mean;
        return {
          width: img.naturalWidth,
          height: img.naturalHeight,
          variance,
        };
      });

      expect(cardStats).not.toBeNull();
      expect(cardStats?.width).toBe(1080);
      expect(cardStats?.height).toBe(1350);
      expect(cardStats?.variance ?? 0).toBeGreaterThan(25);

      // Verify chunk-2 lazy-load fetch happened
      expect(fetchedUrls.some((u) => u.includes("chunks/chunk-2.json"))).toBe(true);
      expect(fetchedUrls.some((u) => u.includes(`locales/${locale}/chunk-2.json`))).toBe(true);

      // Verify zero errors
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(failedRequests).toEqual([]);

      await context.close();
    }, 30_000);
  }

  test("card-renderer pure helpers enforce WCAG surface luminance, readable text color, and Thai truncation", () => {
    expect(normalizeCardSurface(undefined)).toBe("#0B132B");
    expect(normalizeCardSurface(["#0B132B"])).toBe("#0B132B");
    // Bright white surface is darkened well below bright luminance
    const darkened = normalizeCardSurface(["#FFFFFF"]);
    expect(darkened).not.toBe("#FFFFFF");
    expect(selectReadableTextColor(darkened)).toBe("#F8FAFC");
    expect(selectReadableTextColor("#F8FAFC")).toBe("#0B132B");

    const thaiLines = [
      "• จุดไฟสัญญาณบนยอดผาหินท่ามกลางพายุฝน",
      "• ค้นพบแหล่งน้ำจืดกลางป่าทึบในวันที่สอง",
      "• ซ่อมวิทยุฉุกเฉินจากซากเรืออับปางสำเร็จ",
      "• ส่งสัญญาณขอความช่วยเหลือไปยังเรือสินค้า",
    ];
    const truncated = truncateMilestonesToHeight(thaiLines, 38, 960, 1040);
    expect(truncated.length).toBe(3);
    expect(truncated[2]?.endsWith("…")).toBe(true);
  });
});
