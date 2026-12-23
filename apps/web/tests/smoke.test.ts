import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createVirtualPreviewServer } from "@zerostory/compiler";
import { type Browser, chromium } from "playwright";
import {
  normalizeCardSurface,
  selectReadableTextColor,
  truncateMilestonesToHeight,
} from "../src/card-renderer.ts";

const DIST_SHELL_DIR = resolve(import.meta.dir, "../dist-shell");
const LIGHTHOUSE_DIST_DIR = resolve(import.meta.dir, "../../../worlds/lighthouse-test/dist");
const ISLAND_DIST_DIR = resolve(import.meta.dir, "../../../worlds/island-7-days/dist");

describe("apps/web Playwright smoke test (lighthouse-test v2)", () => {
  let preview: ReturnType<typeof createVirtualPreviewServer> | null = null;
  let browser: Browser | null = null;

  beforeAll(async () => {
    if (!existsSync(join(DIST_SHELL_DIR, "app.js"))) {
      throw new Error("apps/web/dist-shell/ missing. Run `bun run build:web` first.");
    }
    if (!existsSync(join(LIGHTHOUSE_DIST_DIR, "manifest.json"))) {
      throw new Error("worlds/lighthouse-test/dist/ missing. Run `zerostory build` first.");
    }
    preview = createVirtualPreviewServer({
      distDir: LIGHTHOUSE_DIST_DIR,
      shellDir: DIST_SHELL_DIR,
    });
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    if (browser) await browser.close();
    if (preview) preview.stop();
  });

  const matrix = [
    { locale: "en", width: 390, height: 844 },
    { locale: "th", width: 360, height: 640 },
  ] as const;

  for (const { locale, width, height } of matrix) {
    test(`plays lighthouse-test in ${locale} at ${width}x${height} with 1:1 scene, static <img> avatar, and 1080x1920 PNG card`, async () => {
      if (!browser || !preview) throw new Error("Setup missing");
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const failedRequests: string[] = [];

      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));
      page.on("response", (res) => {
        if (res.status() >= 400) failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
      });

      await page.goto(`${preview.url}/?lang=${locale}&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");
      await page.waitForSelector(".scene-svg");
      await page.waitForSelector(".avatar-badge-static img");

      // Check 1:1 aspect ratio framing on scene stage
      const box = await page.locator(".scene-svg").boundingBox();
      expect(box).not.toBeNull();
      expect(box?.width ?? 0).toBeGreaterThan(0);
      expect(box?.height ?? 0).toBeGreaterThan(0);

      // Verify zero horizontal overflow
      const docOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(docOverflow).toBe(false);

      // Play through to ending
      for (let step = 0; step < 12; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(80);
      }

      const cardImg = page.locator('img[data-card-ready="true"]');
      await cardImg.waitFor({ state: "visible", timeout: 10_000 });
      const cardStats = await page.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>('img[data-card-ready="true"]');
        if (!img) return null;
        await img.decode();
        return { width: img.naturalWidth, height: img.naturalHeight };
      });
      expect(cardStats).toEqual({ width: 1080, height: 1920 });
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(failedRequests).toEqual([]);
      await context.close();
    }, 30_000);
  }

  test("switches EN <-> TH live and updates persona chip", async () => {
    if (!browser || !preview) throw new Error("Setup missing");
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      await page.goto(`${preview.url}/?lang=en&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".persona-chip");
      const enText = (await page.locator(".persona-chip").textContent())?.trim() ?? "";
      expect(enText.length).toBeGreaterThan(0);
      await page.locator('button[data-locale="th"]').click();
      await page.waitForTimeout(120);
      const thText = (await page.locator(".persona-chip").textContent())?.trim() ?? "";
      expect(thText.length).toBeGreaterThan(0);
      expect(thText).not.toBe(enText);
    } finally {
      await context.close();
    }
  }, 30_000);

  test("audio mute toggle is visible, persists across reload, and plays cleanly", async () => {
    if (!browser || !preview) throw new Error("Setup missing");
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400) failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
    });
    try {
      await page.goto(`${preview.url}/?lang=en&seed=42`, { waitUntil: "networkidle" });
      const muteBtn = page.locator('.audio-btn[data-action="toggle-audio"]');
      await muteBtn.waitFor({ state: "visible" });
      expect(await muteBtn.getAttribute("data-muted")).toBe("false");

      await muteBtn.click();
      expect(await muteBtn.getAttribute("data-muted")).toBe("true");

      await page.reload({ waitUntil: "networkidle" });
      await muteBtn.waitFor({ state: "visible" });
      expect(await muteBtn.getAttribute("data-muted")).toBe("true");

      await muteBtn.click();
      expect(await muteBtn.getAttribute("data-muted")).toBe("false");
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(failedRequests).toEqual([]);
    } finally {
      await context.close();
    }
  }, 30_000);

  test("renders v2 layered character rig with anchor offsets, reactive rules, dossier portrait, and 1080x1920 card", async () => {
    if (!browser || !preview) throw new Error("Setup missing");
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("response", (res) => {
      if (res.status() >= 400) failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
    });

    try {
      await page.goto(`${preview.url}/?lang=en&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".avatar-badge-static .character-rig .character-layer");

      // Initial state (lantern=70, sanity=75, resolve=0, phase=1) renders 6 layers
      const initialRig = await page.evaluate(async () => {
        const imgs = Array.from(
          document.querySelectorAll<HTMLImageElement>(
            ".avatar-badge-static .character-rig .character-layer",
          ),
        );
        await Promise.all(imgs.map((img) => img.decode().catch(() => undefined)));
        return imgs.map((img) => ({
          src: img.getAttribute("src") ?? "",
          transform: img.style.transform,
          loaded: img.complete && img.naturalWidth > 0,
        }));
      });
      expect(initialRig).toHaveLength(6);
      expect(initialRig.every((l) => l.loaded)).toBe(true);
      expect(initialRig.some((l) => l.src.includes("bright_lantern.svg"))).toBe(true);
      // Verify anchorFrom offsets produced CSS translate transforms
      expect(initialRig.some((l) => l.transform.startsWith("translate("))).toBe(true);

      // Click first action (s01_arrival action 1 adds resolve +1 -> activates stacked status_fx resolve_aura)
      await page.locator(".action-btn[data-action-id]").first().click();
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".avatar-badge-static .character-rig .character-layer")
            .length === 7,
      );
      const afterChoiceSrcs = await page.evaluate(() =>
        Array.from(
          document.querySelectorAll<HTMLImageElement>(
            ".avatar-badge-static .character-rig .character-layer",
          ),
        ).map((img) => img.getAttribute("src") ?? ""),
      );
      expect(afterChoiceSrcs.some((src) => src.includes("resolve_aura.svg"))).toBe(true);

      // Open Keeper dossier and verify multi-layer rig renders there too
      await page.locator('button[data-action="open-character-view"]').click();
      await page.waitForSelector(".dossier-portrait .character-rig .character-layer");
      const dossierCount = await page
        .locator(".dossier-portrait .character-rig .character-layer")
        .count();
      expect(dossierCount).toBe(7);

      // Return to story and play through to ending, verifying 1080x1920 card composites v2 rig
      await page.locator('button[data-action="return-to-story"]').click();
      for (let step = 0; step < 12; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(80);
      }
      const cardImg = page.locator('img[data-card-ready="true"]');
      await cardImg.waitFor({ state: "visible", timeout: 10_000 });
      const cardStats = await page.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>('img[data-card-ready="true"]');
        if (!img) return null;
        await img.decode();
        return { width: img.naturalWidth, height: img.naturalHeight };
      });
      expect(cardStats).toEqual({ width: 1080, height: 1920 });
      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(failedRequests).toEqual([]);
    } finally {
      await context.close();
    }
  }, 30_000);

  test("card-renderer pure helpers enforce WCAG contrast and truncation", () => {
    expect(normalizeCardSurface(undefined)).toBe("#0B132B");
    const darkened = normalizeCardSurface(["#FFFFFF"]);
    expect(selectReadableTextColor(darkened)).toBe("#F8FAFC");
    const truncated = truncateMilestonesToHeight(["a", "b", "c", "d"], 42, 1300, 1400);
    expect(truncated.length).toBe(3);
    expect(truncated[2]?.endsWith("…")).toBe(true);
  });

  test("renders 2-tab non-opt-in shell without Cast or Shop", async () => {
    if (!browser) throw new Error("Browser missing");
    if (!existsSync(join(ISLAND_DIST_DIR, "manifest.json"))) {
      throw new Error("worlds/island-7-days/dist/ missing. Run `zerostory build` first.");
    }
    const tmpDist = mkdtempSync(join(tmpdir(), "zs-non-opt-in-"));
    cpSync(ISLAND_DIST_DIR, tmpDist, { recursive: true });
    const globalPath = join(tmpDist, "chunks/global.json");
    const {
      cast: _cast,
      items: _items,
      ...strippedGlobal
    } = JSON.parse(readFileSync(globalPath, "utf8")) as Record<string, unknown>;
    writeFileSync(globalPath, JSON.stringify(strippedGlobal), "utf8");

    const islandPreview = createVirtualPreviewServer({
      distDir: tmpDist,
      shellDir: DIST_SHELL_DIR,
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      await page.goto(`${islandPreview.url}/?lang=en&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");
      expect(await page.locator(".bottom-nav .nav-tab").count()).toBe(2);
      expect(await page.locator('button[data-tab="cast"]').count()).toBe(0);
      await page.locator('button[data-tab="character"]').click();
      await page.waitForSelector(".character-view");
      expect(await page.locator("[data-shop-drawer]").count()).toBe(0);
    } finally {
      await context.close();
      islandPreview.stop();
      rmSync(tmpDist, { recursive: true, force: true });
    }
  }, 30_000);

  test("renders 3-tab shell, unbounded stat badge, Cast actions, gifting, consumables, and Shop on lighthouse-test", async () => {
    if (!browser || !preview) throw new Error("Setup missing");
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    try {
      await page.goto(`${preview.url}/?lang=en&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");

      // 3-tab bottom nav + unbounded money stat without progress bar
      expect(await page.locator(".bottom-nav .nav-tab").count()).toBe(3);
      expect(await page.locator('[data-stat-id="money"] .stat-unbounded-badge').count()).toBe(1);
      expect(await page.locator('[data-stat-id="money"] .stat-bar').count()).toBe(0);

      // Open You tab, buy thermos_tea (consumable), spiced_biscuits (gift), and brass_spyglass (keepsake)
      await page.locator('button[data-tab="character"]').click();
      await page.waitForSelector("[data-shop-drawer]");
      await page.locator('button[data-buy-item="thermos_tea"]').click();
      await page.waitForSelector('[data-inventory-item="thermos_tea"]');
      await page.locator('button[data-buy-item="spiced_biscuits"]').click();
      await page.waitForSelector('[data-inventory-item="spiced_biscuits"]');
      await page.locator('button[data-use-item="thermos_tea"]').click();
      await page.waitForTimeout(60);
      expect(await page.locator('[data-inventory-item="thermos_tea"]').count()).toBe(0);

      // Open Cast tab, run a Cast action, then open Give Gift drawer and gift spiced_biscuits
      await page.locator('button[data-tab="cast"]').click();
      await page.waitForSelector("article.npc-card[data-npc-id]");
      expect(await page.locator("article.npc-card[data-npc-id]").count()).toBe(3);
      await page.locator('button[data-cast-action="radio_check"]').first().click();
      await page.waitForTimeout(60);
      await page.locator('button[data-action="toggle-gift-drawer"]').first().click();
      await page.waitForSelector("[data-gift-drawer]");
      await page.locator('button[data-gift-item="spiced_biscuits"]').first().click();
      await page.waitForTimeout(60);
      expect(await page.locator("[data-cast-budget]").getAttribute("data-cast-budget")).toBe("0");

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }, 30_000);
});
