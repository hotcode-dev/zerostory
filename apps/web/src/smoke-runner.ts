import { createVirtualPreviewServer } from "@zerostory/compiler";
import { type Browser, chromium } from "playwright";

export interface SmokeOptions {
  distDir: string;
  shellDir: string;
  locale: string;
  viewport: { width: number; height: number };
  seed?: number;
}

export interface SmokeResult {
  passed: boolean;
  cardWidth: number;
  cardHeight: number;
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
}

export async function runPlaywrightSmoke(options: SmokeOptions): Promise<SmokeResult> {
  const server = createVirtualPreviewServer({
    distDir: options.distDir,
    shellDir: options.shellDir,
  });
  let browser: Browser | null = null;
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  let cardWidth = 0;
  let cardHeight = 0;

  try {
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: options.viewport });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("requestfailed", (req) => {
      failedRequests.push(`${req.url()} (${req.failure()?.errorText ?? "failed"})`);
    });
    page.on("response", (res) => {
      if (res.status() >= 400) failedRequests.push(`${res.url()} (HTTP ${res.status()})`);
    });

    await page.goto(
      `${server.url}/?lang=${encodeURIComponent(options.locale)}&seed=${options.seed ?? 42}`,
      {
        waitUntil: "networkidle",
      },
    );
    await page.waitForSelector(".story-title");
    await page.waitForSelector(".action-btn");

    // Exercise opt-in Cast, Possessions, and Shop flows when present
    const castTab = page.locator('button[data-tab="cast"]');
    if ((await castTab.count()) > 0) {
      await castTab.click();
      await page.waitForSelector("[data-npc-id]");
      const castActionBtn = page.locator("button[data-cast-action]:not([disabled])").first();
      if ((await castActionBtn.count()) > 0) {
        await castActionBtn.click();
        await page.waitForTimeout(60);
      }
      await page.locator('button[data-tab="character"]').click();
      await page.waitForTimeout(60);
      const buyBtn = page.locator("button[data-buy-item]:not([disabled])").first();
      if ((await buyBtn.count()) > 0) {
        await buyBtn.click();
        await page.waitForTimeout(60);
      }
      const useBtn = page.locator("button[data-use-item]:not([disabled])").first();
      if ((await useBtn.count()) > 0) {
        await useBtn.click();
        await page.waitForTimeout(60);
      }
      await page.locator('button[data-tab="story"]').click();
      await page.waitForSelector(".story-title");
    }

    for (let step = 0; step < 12; step++) {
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
    cardWidth = dims?.width ?? 0;
    cardHeight = dims?.height ?? 0;

    await context.close();
  } finally {
    if (browser) await browser.close();
    server.stop();
  }

  return {
    passed:
      cardWidth === 1080 &&
      cardHeight === 1920 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0 &&
      failedRequests.length === 0,
    cardWidth,
    cardHeight,
    consoleErrors,
    pageErrors,
    failedRequests,
  };
}
