import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AvatarAgeStage, AvatarMood } from "@zerostory/schema";
import { type Browser, chromium } from "playwright";
import { renderAvatarSvg as renderNotionistsSvg } from "../src/avatars/notionists.ts";
import { renderAvatarSvg as renderOpenPeepsSvg } from "../src/avatars/open-peeps.ts";
import { normalizeAvatarSvg } from "../src/avatars/types.ts";
import {
  normalizeCardSurface,
  resolveAvatarPackEntryPath,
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

  test("CC0 vector avatar adapters emit valid 256x256 SVGs across all 6 moods x 4 age stages and reject unsafe markup", () => {
    const moods: AvatarMood[] = [
      "neutral",
      "happy",
      "stressed",
      "distressed",
      "triumphant",
      "dead",
    ];
    const ages: AvatarAgeStage[] = ["child", "young", "adult", "elder"];

    for (const renderFn of [renderOpenPeepsSvg, renderNotionistsSvg]) {
      for (const ageStage of ages) {
        for (const mood of moods) {
          const svg = renderFn({ seed: 42, mood, ageStage });
          expect(svg).toContain('width="256"');
          expect(svg).toContain('height="256"');
          expect(svg).toContain("viewBox=");
          expect(svg).not.toMatch(/<foreignObject/i);
          expect(svg.replace(/xmlns(?::\w+)?="[^"]*"/g, "")).not.toMatch(/https?:\/\//i);
        }
      }
      // Determinism for same state
      expect(renderFn({ seed: 101, mood: "happy", ageStage: "adult" })).toBe(
        renderFn({ seed: 101, mood: "happy", ageStage: "adult" }),
      );
    }

    expect(() => normalizeAvatarSvg("<svg><foreignObject>bad</foreignObject></svg>")).toThrow();
    expect(() =>
      normalizeAvatarSvg('<svg><image href="https://evil.example/x.png"/></svg>'),
    ).toThrow();

    // Local avatar pack fallback key resolution
    const entries = {
      default: { path: "assets/avatars/default.webp" },
      distressed: { path: "assets/avatars/distressed.webp" },
      elder_happy: { path: "assets/avatars/elder_happy.webp" },
      elder: { path: "assets/avatars/elder.webp" },
    };
    expect(resolveAvatarPackEntryPath(entries, "elder", "happy")).toBe(
      "assets/avatars/elder_happy.webp",
    );
    expect(resolveAvatarPackEntryPath(entries, "elder", "distressed")).toBe(
      "assets/avatars/distressed.webp",
    );
    expect(resolveAvatarPackEntryPath(entries, "elder", "neutral")).toBe(
      "assets/avatars/elder.webp",
    );
    expect(resolveAvatarPackEntryPath(entries, "adult", "neutral")).toBe(
      "assets/avatars/default.webp",
    );
  });

  test("in-game Character Generator modal opens from avatar badge, rerolls seed, and applies character", async () => {
    if (!browser) throw new Error("Browser not launched");
    const distAvatarsDir = resolve(DIST_SHELL_DIR, "../dist-avatars");
    const avatarBundleDir = mkdtempSync(join(tmpdir(), "zerostory-chargen-"));
    cpSync(DIST_SHELL_DIR, avatarBundleDir, { recursive: true });
    cpSync(MINI_ISLAND_DIR, avatarBundleDir, { recursive: true });
    cpSync(join(distAvatarsDir, "open-peeps.js"), join(avatarBundleDir, "assets/avatar-pack.js"));

    const manifestPath = join(avatarBundleDir, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    manifest.avatarAsset = {
      mode: "vector",
      scriptPath: "./assets/avatar-pack.js",
      styleId: "open-peeps",
    };
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    const globalPath = join(avatarBundleDir, "chunks/global.json");
    const globalChunk = JSON.parse(readFileSync(globalPath, "utf8")) as Record<string, unknown>;
    globalChunk.avatar = { defaultMood: "neutral", moodRules: [] };
    writeFileSync(globalPath, JSON.stringify(globalChunk, null, 2), "utf8");

    const localServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
        const filePath = join(avatarBundleDir, rel);
        const file = Bun.file(filePath);
        if (!(await file.exists())) return new Response("Not Found", { status: 404 });
        return new Response(file, { headers: { "Content-Type": getMimeType(filePath) } });
      },
    });

    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    try {
      await page.goto(`http://127.0.0.1:${localServer.port}/?lang=en&seed=42`, {
        waitUntil: "networkidle",
      });
      const badgeBtn = page.locator('button[data-action="open-char-gen"]');
      await badgeBtn.waitFor({ state: "visible", timeout: 5_000 });
      await page.locator(".avatar-badge img").waitFor({ state: "visible", timeout: 5_000 });
      await badgeBtn.click();

      await page.locator(".char-gen-modal").waitFor({ state: "visible", timeout: 5_000 });
      const initialSeedText = await page.locator(".char-gen-seed").textContent();
      expect(initialSeedText).toBe("Seed #42");

      await page.locator('button[data-action="char-gen-reroll"]').click();
      const rerolledSeedText = await page.locator(".char-gen-seed").textContent();
      expect(rerolledSeedText).not.toBe("Seed #42");

      await page.locator('button[data-action="char-gen-apply"]').click();
      await page.locator(".char-gen-modal").waitFor({ state: "detached", timeout: 5_000 });
      await page.locator(".avatar-badge img").waitFor({ state: "visible", timeout: 5_000 });

      // Take one choice to advance midgame: character reroll must be disabled midgame
      await page.locator(".action-btn[data-action-id]").first().click();
      await page
        .locator(".avatar-badge.avatar-badge-static")
        .waitFor({ state: "visible", timeout: 5_000 });
      expect(await page.locator('button[data-action="open-char-gen"]').count()).toBe(0);

      // Character tab offers Reborn / Restart instead of reroll midgame
      await page.locator('button[data-tab="character"]').click();
      await page
        .locator('button[data-action="reborn-restart"]')
        .waitFor({ state: "visible", timeout: 5_000 });
      expect(await page.locator('button[data-action="open-char-gen"]').count()).toBe(0);

      // Clicking Reborn / Restart resets to turn 1 where character customization is available again
      await page.locator('button[data-action="reborn-restart"]').click();
      await page
        .locator('button[data-action="open-char-gen"]')
        .waitFor({ state: "visible", timeout: 5_000 });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      localServer.stop(true);
      rmSync(avatarBundleDir, { recursive: true, force: true });
    }
  }, 30_000);

  test("renders Milestone 3 .persona-chip, switches EN<->TH live, persists across reload, and exports 1080x1350 card", async () => {
    const idBundleDir = mkdtempSync(join(tmpdir(), "zs-web-identity-"));
    cpSync(DIST_SHELL_DIR, idBundleDir, { recursive: true });
    cpSync(MINI_ISLAND_DIR, idBundleDir, { recursive: true });

    const manifestPath = join(idBundleDir, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
    manifest.identityPoolPath = "assets/identity-pool.json";
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    writeFileSync(
      join(idBundleDir, "assets/identity-pool.json"),
      JSON.stringify({
        schemaVersion: 1,
        countries: [
          {
            code: "JP",
            weight: 100,
            labels: { en: "Japan", th: "ญี่ปุ่น" },
            names: { en: ["Kenji Sato"], th: ["เคนจิ ซาโตะ"] },
            cities: { en: ["Osaka"], th: ["โอซาก้า"] },
          },
        ],
        jobs: { en: ["Engineer"], th: ["วิศวกร"] },
      }),
      "utf8",
    );

    const localServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
        const filePath = join(idBundleDir, rel);
        const file = Bun.file(filePath);
        if (!(await file.exists())) return new Response("Not Found", { status: 404 });
        return new Response(file, { headers: { "Content-Type": getMimeType(filePath) } });
      },
    });

    if (!browser) throw new Error("Playwright browser not initialized");
    const context = await browser.newContext({ viewport: { width: 360, height: 640 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
    });

    try {
      await page.goto(`http://127.0.0.1:${localServer.port}/?lang=en&seed=42`, {
        waitUntil: "networkidle",
      });
      const chip = page.locator(".persona-chip");
      await chip.waitFor({ state: "visible", timeout: 5_000 });
      expect((await chip.textContent())?.trim()).toBe("Kenji Sato · Osaka, Japan");

      // Switch to Thai live -> re-localizes name, city & country
      await page.locator('button[data-locale="th"]').click();
      await page.waitForTimeout(100);
      expect((await chip.textContent())?.trim()).toBe("เคนจิ ซาโตะ · โอซาก้า, ญี่ปุ่น");

      // Reload -> preserves identical persona indices
      await page.reload({ waitUntil: "networkidle" });
      await chip.waitFor({ state: "visible", timeout: 5_000 });
      expect((await chip.textContent())?.trim()).toBe("Kenji Sato · Osaka, Japan");

      // Play to ending and verify 1080x1350 PNG card renders with identity header
      for (let step = 0; step < 10; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(80);
      }
      const cardImg = page.locator('img[data-card-ready="true"]');
      await cardImg.waitFor({ state: "visible", timeout: 10_000 });
      const dims = await page.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>('img[data-card-ready="true"]');
        if (!img) return null;
        await img.decode();
        return { width: img.naturalWidth, height: img.naturalHeight };
      });
      expect(dims).toEqual({ width: 1080, height: 1350 });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      localServer.stop(true);
      rmSync(idBundleDir, { recursive: true, force: true });
    }
  }, 30_000);
});
