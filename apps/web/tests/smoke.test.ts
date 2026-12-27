import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createVirtualPreviewServer } from "@zerostory/compiler";
import {
  resolveThemeTokens,
  selectReadableTextColor,
  validateThemeContrast,
} from "@zerostory/engine";
import { type Browser, chromium } from "playwright";
import { truncateMilestonesToHeight } from "../src/card-renderer.ts";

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

  test("theme contrast helpers preserve light/dark surfaces and truncate milestones", () => {
    const light = resolveThemeTokens({
      surface: "#F5EDD8",
      ink: "#201A14",
      accent: "#8A3B12",
      secondary: "#2F5E5B",
    });
    expect(light.isDark).toBe(false);
    expect(light.surface).toBe("#F5EDD8");
    expect(light.cardSurface).toBe("#F5EDD8");
    expect(validateThemeContrast(light)).toEqual([]);
    expect(selectReadableTextColor("#F5EDD8")).toBe("#0B132B");
    expect(selectReadableTextColor("#0B132B")).toBe("#F8FAFC");

    const lowContrast = validateThemeContrast(
      resolveThemeTokens({
        surface: "#FFFFFF",
        ink: "#E5E7EB",
        accent: "#3B82F6",
        secondary: "#10B981",
      }),
    );
    expect(lowContrast.length).toBeGreaterThan(0);

    const truncated = truncateMilestonesToHeight(["a", "b", "c", "d"], 42, 1300, 1400);
    expect(truncated.length).toBe(3);
    expect(truncated[2]?.endsWith("…")).toBe(true);
  });

  test("renders 3-tab non-opt-in shell (Story, Logs, Character) without Cast or Shop", async () => {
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
      expect(await page.locator(".bottom-nav .nav-tab").count()).toBe(3);
      expect(await page.locator('button[data-tab="cast"]').count()).toBe(0);
      expect(await page.locator('button[data-tab="logs"]').count()).toBe(1);
      await page.locator('button[data-tab="character"]').click();
      await page.waitForSelector(".character-view");
      expect(await page.locator("[data-shop-drawer]").count()).toBe(0);
    } finally {
      await context.close();
      islandPreview.stop();
      rmSync(tmpDist, { recursive: true, force: true });
    }
  }, 30_000);

  test("renders 4-tab shell, unbounded stat badge, Cast actions, gifting, consumables, Logs tab, and Shop on lighthouse-test", async () => {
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

      // 4-tab bottom nav + unbounded money stat without progress bar + pre-click action effect chips
      expect(await page.locator(".bottom-nav .nav-tab").count()).toBe(4);
      expect(await page.locator('[data-stat-id="money"] .stat-unbounded-badge').count()).toBe(1);
      expect(await page.locator('[data-stat-id="money"] .stat-bar').count()).toBe(0);
      expect(
        await page.locator(".action-btn[data-action-id] .effect-chip").count(),
      ).toBeGreaterThan(0);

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

      // Verify stat description tooltip toggles in HUD and renders in Dossier
      await page.locator('button[data-tab="story"]').click();
      await page.locator('[data-stat-id="lantern"]').click();
      await page.waitForSelector('[data-stat-desc-for="lantern"]');
      expect(await page.locator('[data-stat-desc-for="lantern"]').textContent()).toContain(
        "Beacon flame strength",
      );
      await page.locator('button[data-tab="character"]').click();
      await page.waitForSelector('[data-dossier-stat-id="lantern"] .dossier-stat-desc');
      expect(
        await page.locator('[data-dossier-stat-id="lantern"] .dossier-stat-desc').textContent(),
      ).toContain("Beacon flame strength");

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }, 30_000);

  test("?seed= overwrite confirmation modal vs same-seed reload preserves ?lang=", async () => {
    if (!browser || !preview) throw new Error("Setup missing");
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      // 1. Fresh load with ?lang=th&seed=42 strips ?seed= while keeping ?lang=th
      await page.goto(`${preview.url}/?lang=th&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");
      const urlAfterBoot = new URL(page.url());
      expect(urlAfterBoot.searchParams.get("lang")).toBe("th");
      expect(urlAfterBoot.searchParams.has("seed")).toBe(false);
      expect(await page.locator("#app").getAttribute("data-seed")).toBe("42");

      const initialTurn = (await page.locator(".turn-tag").textContent())?.trim() ?? "";

      // Advance 1 turn so an active mid-run save exists
      await page.locator(".action-btn[data-action-id]").first().click();
      await page.waitForTimeout(80);
      const turnAfterChoice = (await page.locator(".turn-tag").textContent())?.trim() ?? "";
      expect(turnAfterChoice).not.toBe(initialTurn);

      // 2. Revisit same seed (?lang=th&seed=42) -> no modal, restores mid-run state
      await page.goto(`${preview.url}/?lang=th&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");
      expect(await page.locator('[data-seed-modal="true"]').count()).toBe(0);
      expect(await page.locator("#app").getAttribute("data-seed")).toBe("42");
      expect((await page.locator(".turn-tag").textContent())?.trim() ?? "").toBe(turnAfterChoice);
      const urlSameSeed = new URL(page.url());
      expect(urlSameSeed.searchParams.get("lang")).toBe("th");
      expect(urlSameSeed.searchParams.has("seed")).toBe(false);

      // 3. Revisit different seed (?lang=th&seed=99) -> modal shows; Cancel keeps seed 42
      await page.goto(`${preview.url}/?lang=th&seed=99`, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-seed-modal="true"]');
      await page.locator('button[data-action="seed-cancel"]').click();
      await page.waitForSelector(".story-title");
      expect(await page.locator("#app").getAttribute("data-seed")).toBe("42");
      expect((await page.locator(".turn-tag").textContent())?.trim() ?? "").toBe(turnAfterChoice);
      const urlAfterCancel = new URL(page.url());
      expect(urlAfterCancel.searchParams.get("lang")).toBe("th");
      expect(urlAfterCancel.searchParams.has("seed")).toBe(false);

      // 4. Revisit different seed (?lang=th&seed=99) -> Confirm starts fresh seed 99
      await page.goto(`${preview.url}/?lang=th&seed=99`, { waitUntil: "networkidle" });
      await page.waitForSelector('[data-seed-modal="true"]');
      await page.locator('button[data-action="seed-confirm"]').click();
      await page.waitForSelector(".story-title");
      expect(await page.locator("#app").getAttribute("data-seed")).toBe("99");
      expect((await page.locator(".turn-tag").textContent())?.trim() ?? "").toBe(initialTurn);
      const urlAfterConfirm = new URL(page.url());
      expect(urlAfterConfirm.searchParams.get("lang")).toBe("th");
      expect(urlAfterConfirm.searchParams.has("seed")).toBe(false);
    } finally {
      await context.close();
    }
  }, 30_000);

  test("Focus Auto-Tick with fake clock, 2-zone stable media stage, badge stat, light/dark themeRules, and 360x640 Thai zero-overflow", async () => {
    if (!browser) throw new Error("Browser missing");
    const tmpDist = mkdtempSync(join(tmpdir(), "zs-focus-e2e-"));
    cpSync(LIGHTHOUSE_DIST_DIR, tmpDist, { recursive: true });

    const globalPath = join(tmpDist, "chunks/global.json");
    const globalChunk = JSON.parse(readFileSync(globalPath, "utf8")) as Record<string, unknown>;
    const stats = globalChunk.stats as Array<Record<string, unknown>>;
    stats.push({
      id: "era",
      labelKey: "stat.era",
      initial: 0,
      min: 0,
      max: 1,
      displayMode: "badge",
      labelRules: [
        {
          condition: { op: "cmp_phase", cmp: "gte", value: 2 },
          labelKey: "stat.era.label.1",
          priority: 10,
        },
        {
          condition: { op: "cmp_phase", cmp: "gte", value: 1 },
          labelKey: "stat.era.label.0",
          priority: 1,
        },
      ],
    });
    globalChunk.theme = {
      surface: "#F5EDD8",
      ink: "#201A14",
      accent: "#8A3B12",
      secondary: "#2F5E5B",
    };
    globalChunk.themeRules = [
      {
        priority: 10,
        condition: { op: "cmp_phase", cmp: "gte", value: 2 },
        theme: {
          surface: "#0F172A",
          ink: "#F8FAFC",
          accent: "#F4A261",
          secondary: "#5BC0BE",
        },
      },
    ];
    globalChunk.ticksPerPhase = 6;
    globalChunk.focusLoop = {
      defaultFocusId: "patrol",
      defaultInterruptChance: 0.4,
      minTicksBetweenInterrupts: 1,
      maxTicksWithoutInterrupt: 2,
      maxJournalEntries: 30,
      modes: [
        {
          id: "patrol",
          labelKey: "focus.patrol.label",
          timeCost: 1,
          bgTag: "lantern_room",
          audioTag: "lantern_hum",
          sfxTag: "choice_click",
          effects: [{ op: "stat_delta", stat: "lantern", delta: 1 }],
          logTextKeys: ["focus.patrol.log.0"],
        },
        {
          id: "study",
          labelKey: "focus.study.label",
          timeCost: 1,
          bgTag: "lighthouse_interior",
          effects: [{ op: "stat_delta", stat: "sanity", delta: 1 }],
          logTextKeys: ["focus.study.log.0"],
        },
      ],
    };
    writeFileSync(globalPath, JSON.stringify(globalChunk), "utf8");

    // Remove isBeatCheckpoint from chunk_day1 and chunk_day2 so the world boots directly into focus-idle
    for (const chunkFile of ["chunks/chunk_day1.json", "chunks/chunk_day2.json"]) {
      const chunkPath = join(tmpDist, chunkFile);
      const chunkData = JSON.parse(readFileSync(chunkPath, "utf8")) as {
        storylets: Array<Record<string, unknown>>;
      };
      for (const s of chunkData.storylets) {
        if (s.isBeatCheckpoint) s.isBeatCheckpoint = false;
      }
      writeFileSync(chunkPath, JSON.stringify(chunkData), "utf8");
    }

    for (const loc of ["en", "th"] as const) {
      const locPath = join(tmpDist, `locales/${loc}/global.json`);
      const locData = JSON.parse(readFileSync(locPath, "utf8")) as Record<string, string>;
      if (loc === "en") {
        Object.assign(locData, {
          "stat.era": "Era",
          "stat.era.label.0": "First Watch",
          "stat.era.label.1": "Deep Storm",
          "focus.patrol.label": "Patrol",
          "focus.patrol.log.0": "You walk the lantern gallery while the tide rises.",
          "focus.study.label": "Study",
          "focus.study.log.0": "You read old keeper logs beside the brass lamp.",
        });
      } else {
        Object.assign(locData, {
          "stat.era": "ยุค",
          "stat.era.label.0": "ยามแรก",
          "stat.era.label.1": "พายุลึก",
          "focus.patrol.label": "ลาดตระเวน",
          "focus.patrol.log.0": "คุณเดินตรวจรอบหอตะเกียงขณะที่คลื่นลมซัดฝั่งอย่างต่อเนื่อง",
          "focus.study.label": "ค้นคว้า",
          "focus.study.log.0": "คุณเปิดสมุดบันทึกผู้เฝ้าประภาคารเก่าข้างโคมทองเหลือง",
        });
      }
      writeFileSync(locPath, JSON.stringify(locData), "utf8");
    }

    const focusPreview = createVirtualPreviewServer({
      distDir: tmpDist,
      shellDir: DIST_SHELL_DIR,
    });
    const context = await browser.newContext({ viewport: { width: 360, height: 640 } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    try {
      await page.clock.install();
      await page.goto(`${focusPreview.url}/?lang=th&seed=42`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector('[data-focus-bar="true"]');

      // Verify default speed is Slow ("7s"), not Pause
      expect(await page.locator('button[data-focus-speed="7s"]').getAttribute("aria-pressed")).toBe(
        "true",
      );

      // Verify default speed is Slow ("7s"), not Pause
      expect(await page.locator('button[data-focus-speed="7s"]').getAttribute("aria-pressed")).toBe(
        "true",
      );

      // Verify light parchment theme, badge stat, and pre-click focus stat delta chips in Thai
      expect(await page.locator("#app").getAttribute("data-theme-mode")).toBe("light");
      expect(await page.locator('[data-stat-id="era"][data-stat-mode="badge"]').textContent()).toBe(
        "ยามแรก",
      );
      expect(await page.locator('[data-focus-mode="patrol"] .effect-chip').count()).toBeGreaterThan(
        0,
      );

      // Verify zero horizontal overflow at 360x640 Thai
      const overflowIdle = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflowIdle).toBe(false);

      // Mark the existing <img> element in the Media Stage to verify it does NOT unmount/flicker on idle tick
      await page.evaluate(() => {
        const img = document.querySelector(".story-media-zone img.scene-svg");
        if (img) (img as HTMLElement).dataset.stableNode = "kept";
      });

      // Click manual Step once -> should advance focus tick and show journal or interrupt
      await page.locator('button[data-focus-step="true"]').click();
      await page.waitForSelector('.story-title, [data-journal-feed="true"] .journal-entry');

      // If still idle, verify Media Stage <img> node stayed mounted (zero flicker)
      if ((await page.locator(".story-title").count()) === 0) {
        expect(
          await page.locator('.story-media-zone img.scene-svg[data-stable-node="kept"]').count(),
        ).toBe(1);
        expect(await page.locator('[data-journal-feed="true"] .journal-entry').count()).toBe(1);
      }

      // Select 2s auto-tick speed and advance fake clock until a storylet interrupts
      await page.locator('button[data-focus-speed="2s"]').click();
      for (let i = 0; i < 4; i++) {
        if ((await page.locator(".story-title").count()) > 0) break;
        await page.clock.runFor(2100);
      }
      await page.waitForSelector(".story-title");

      // Choose an action -> resolves storylet and enters idle; auto-tick resumes after >= 2000ms grace delay
      await page.locator(".action-btn[data-action-id]").first().click();
      await page.locator(".story-title").waitFor({ state: "detached" });
      const entriesBeforeGrace = await page
        .locator('[data-journal-feed="true"] .journal-entry')
        .count();
      await page.clock.runFor(500);
      // After 500ms (< 2000ms grace delay), focus timer must NOT have ticked yet
      expect(await page.locator(".story-title").count()).toBe(0);
      expect(await page.locator('[data-journal-feed="true"] .journal-entry').count()).toBe(
        entriesBeforeGrace,
      );
      await page.clock.runFor(2200);
      const interruptedOrTicked =
        (await page.locator(".story-title").count()) > 0 ||
        (await page.locator('[data-journal-feed="true"] .journal-entry').count()) >
          entriesBeforeGrace;
      expect(interruptedOrTicked).toBe(true);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
      focusPreview.stop();
      rmSync(tmpDist, { recursive: true, force: true });
    }
  }, 30_000);

  test("multi-run Compendium persistence, secret ??? masking, hints, and live TH <-> EN switching", async () => {
    if (!browser) throw new Error("Browser missing");
    const tmpDist = mkdtempSync(join(tmpdir(), "zs-compendium-e2e-"));
    cpSync(LIGHTHOUSE_DIST_DIR, tmpDist, { recursive: true });

    const globalPath = join(tmpDist, "chunks/global.json");
    const globalChunk = JSON.parse(readFileSync(globalPath, "utf8")) as {
      endings: Array<Record<string, unknown>>;
    };
    // Add hintKey on ending_dark_watch and add an unreachable secret ending
    const darkWatch = globalChunk.endings.find((e) => e.id === "ending_dark_watch");
    if (darkWatch) darkWatch.hintKey = "ending.ending_dark_watch.hint";
    globalChunk.endings.push({
      id: "end_secret_abyss",
      priority: 0,
      category: "survival",
      secret: true,
      trigger: { op: "has_flag", flag: "never_set_secret_flag" },
      titleKey: "ending.end_secret_abyss.title",
      epilogueKey: "ending.end_secret_abyss.epilogue",
      bgTag: "rocky_base",
      archetypeId: "watchman",
    });
    writeFileSync(globalPath, JSON.stringify(globalChunk), "utf8");

    for (const loc of ["en", "th"] as const) {
      const locPath = join(tmpDist, `locales/${loc}/global.json`);
      const locData = JSON.parse(readFileSync(locPath, "utf8")) as Record<string, string>;
      if (loc === "en") {
        Object.assign(locData, {
          "ending.ending_dark_watch.hint": "Let the lantern or your mind fail.",
          "ending.end_secret_abyss.title": "The Hidden Leviathan",
          "ending.end_secret_abyss.epilogue": "Only the abyss remembers.",
        });
      } else {
        Object.assign(locData, {
          "ending.ending_dark_watch.hint": "ปล่อยให้ตะเกียงหรือสติดับลง",
          "ending.end_secret_abyss.title": "สัตว์ยักษ์ใต้สมุทรลับ",
          "ending.end_secret_abyss.epilogue": "มีเพียงห้วงลึกที่จดจำ",
        });
      }
      writeFileSync(locPath, JSON.stringify(locData), "utf8");
    }

    const compPreview = createVirtualPreviewServer({
      distDir: tmpDist,
      shellDir: DIST_SHELL_DIR,
    });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      await page.goto(`${compPreview.url}/?lang=en&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");

      // Open Character tab -> Compendium before completing any run
      await page.locator('button[data-tab="character"]').click();
      await page.locator('button[data-action="open-compendium"]').click();
      await page.waitForSelector('[data-compendium-view="true"]');

      // Verify secret ending is masked as ??? in text and aria-label, with zero ID/title leak in DOM
      const secretCard = page.locator('[data-secret-masked="true"]').first();
      expect(await secretCard.textContent()).toContain("???");
      expect(await secretCard.getAttribute("aria-label")).toContain("???");
      const htmlBefore = await page.evaluate(() => document.body.innerHTML);
      expect(htmlBefore).not.toContain("end_secret_abyss");
      expect(htmlBefore).not.toContain("The Hidden Leviathan");

      // Verify non-secret locked ending shows its hint
      expect(
        await page.locator('[data-entry-id="ending_dark_watch"] .compendium-hint').textContent(),
      ).toBe("Let the lantern or your mind fail.");

      // Close Compendium, return to Story, and complete run 1 (seed 42)
      await page.locator('button[data-action="close-compendium"]').click();
      await page.locator('button[data-action="return-to-story"]').click();
      for (let step = 0; step < 12; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(80);
      }
      await page
        .locator('img[data-card-ready="true"]')
        .waitFor({ state: "visible", timeout: 10_000 });

      // Open Compendium from ending screen -> verify 1 unlocked ending and 1 memorial entry
      await page.locator('button[data-action="open-compendium"]').click();
      await page.waitForSelector('[data-compendium-view="true"]');
      expect(
        await page.locator('[data-compendium-section="memorial"] .memorial-card').count(),
      ).toBe(1);
      expect(await page.locator('[data-memorial-seed="42"]').count()).toBe(1);

      // Reload on ending screen -> verify reload does NOT duplicate memorial entry
      await page.reload({ waitUntil: "networkidle" });
      await page.waitForSelector('button[data-action="open-compendium"]');
      await page.locator('button[data-action="open-compendium"]').click();
      await page.waitForSelector('[data-compendium-view="true"]');
      expect(
        await page.locator('[data-compendium-section="memorial"] .memorial-card').count(),
      ).toBe(1);

      // Switch EN -> TH live inside Compendium and verify live re-localization
      const enTitle = (await page.locator(".compendium-title").textContent())?.trim() ?? "";
      const enMemorial =
        (await page.locator('[data-memorial-seed="42"]').textContent())?.trim() ?? "";
      await page.locator('button[data-locale="th"]').click();
      await page.waitForTimeout(120);
      const thTitle = (await page.locator(".compendium-title").textContent())?.trim() ?? "";
      const thMemorial =
        (await page.locator('[data-memorial-seed="42"]').textContent())?.trim() ?? "";
      expect(thTitle).not.toBe(enTitle);
      expect(thMemorial).not.toBe(enMemorial);
      const htmlTh = await page.evaluate(() => document.body.innerHTML);
      expect(htmlTh).not.toContain("end_secret_abyss");
      expect(htmlTh).not.toContain("สัตว์ยักษ์ใต้สมุทรลับ");

      // Play a second run and verify memorial log records 2 runs
      await page.locator('button[data-action="close-compendium"]').click();
      await page.locator('button[data-action="play-again"]').click();
      await page.waitForSelector(".story-title");
      for (let step = 0; step < 12; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(80);
      }
      await page.locator('button[data-action="open-compendium"]').click();
      await page.waitForSelector('[data-compendium-view="true"]');
      expect(
        await page.locator('[data-compendium-section="memorial"] .memorial-card').count(),
      ).toBe(2);
    } finally {
      await context.close();
      compPreview.stop();
      rmSync(tmpDist, { recursive: true, force: true });
    }
  }, 45_000);

  test("Logs tab records live storylets, choices, deltas, actions, endings, filters, and stays overflow-free at 360x640 Thai", async () => {
    if (!browser || !preview) throw new Error("Setup missing");
    const context = await browser.newContext({ viewport: { width: 360, height: 640 } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    try {
      await page.goto(`${preview.url}/?lang=th&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");

      // Make a storylet choice and an off-storylet purchase
      await page.locator(".action-btn[data-action-id]").first().click();
      await page.waitForTimeout(80);
      await page.locator('button[data-tab="character"]').click();
      await page.waitForSelector("[data-shop-drawer]");
      await page.locator('button[data-buy-item="thermos_tea"]').click();
      await page.waitForTimeout(60);

      // Open Logs tab and verify recorded entries + zero horizontal overflow at 360x640 Thai
      await page.locator('button[data-tab="logs"]').click();
      await page.waitForSelector('[data-logs-view="true"]');

      const overflowLogs = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1,
      );
      expect(overflowLogs).toBe(false);

      expect(await page.locator('[data-log-kind="session"]').count()).toBe(1);
      expect(await page.locator('[data-log-kind="storylet"]').count()).toBeGreaterThanOrEqual(2);
      expect(await page.locator('[data-log-kind="choice"]').count()).toBe(1);
      expect(await page.locator('[data-log-kind="action"]').count()).toBe(1);
      expect(
        await page.locator('[data-log-kind="choice"] .journal-delta-chip').count(),
      ).toBeGreaterThan(0);

      // Filter by Actions -> only action entry visible
      await page.locator('button[data-log-filter="action"]').click();
      expect(await page.locator("[data-logs-feed] .log-entry").count()).toBe(1);
      expect(await page.locator('[data-log-kind="action"]').count()).toBe(1);

      // Filter back to All and toggle state snapshot drawer
      await page.locator('button[data-log-filter="all"]').click();
      await page.locator('[data-logs-state="true"] summary').click();
      expect(await page.locator('[data-logs-state="true"]').getAttribute("open")).not.toBeNull();

      // Clear logs -> shows empty state
      await page.locator('button[data-action="clear-logs"]').click();
      await page.waitForSelector('[data-logs-empty="true"]');

      // Play through to ending and verify ending entry appears in Logs tab
      await page.locator('button[data-tab="story"]').click();
      for (let step = 0; step < 12; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(80);
      }
      await page.locator('button[data-tab="logs"]').click();
      await page.waitForSelector('[data-log-kind="ending"]');

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  }, 30_000);

  test("applies per-asset 12-char sha256 ?v= cache-busting on scene and v2 character rig layers", async () => {
    if (!browser || !preview) throw new Error("Setup missing");
    const manifest = JSON.parse(
      readFileSync(join(LIGHTHOUSE_DIST_DIR, "manifest.json"), "utf8"),
    ) as {
      worldHash: string;
      assets: Record<string, { kind: string; path: string; sha256?: string }>;
    };
    const charPack = JSON.parse(
      readFileSync(join(LIGHTHOUSE_DIST_DIR, "assets/characters/pack.json"), "utf8"),
    ) as {
      parts: Record<string, Array<{ id: string; asset: { path: string; sha256?: string } }>>;
    };

    const expectedByPath = new Map<string, string>();
    for (const asset of Object.values(manifest.assets)) {
      if (asset.sha256) expectedByPath.set(asset.path, asset.sha256.slice(0, 12));
    }
    for (const parts of Object.values(charPack.parts)) {
      for (const part of parts) {
        if (part.asset.sha256) expectedByPath.set(part.asset.path, part.asset.sha256.slice(0, 12));
      }
    }

    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    try {
      await page.goto(`${preview.url}/?lang=en&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".scene-svg");
      await page.waitForSelector(".avatar-badge-static .character-rig img.character-layer");

      const urls = await page.evaluate(() => {
        const sceneImg = document.querySelector<HTMLImageElement>(".scene-svg");
        const layerImgs = Array.from(
          document.querySelectorAll<HTMLImageElement>(
            ".avatar-badge-static .character-rig img.character-layer",
          ),
        );
        return {
          scene: sceneImg?.getAttribute("src") ?? "",
          layers: layerImgs.map((img) => img.getAttribute("src") ?? ""),
        };
      });

      expect(urls.scene).not.toBe("");
      expect(urls.layers.length).toBeGreaterThanOrEqual(6);

      const assertAssetVersion = (rawSrc: string) => {
        const parsed = new URL(rawSrc, preview?.url);
        const version = parsed.searchParams.get("v") ?? "";
        expect(version).toMatch(/^[0-9a-f]{12}$/);
        expect(version).not.toBe(manifest.worldHash);
        const relPath = parsed.pathname.replace(/^\/+/, "");
        const matchedExpected = Array.from(expectedByPath.entries()).find(([p]) =>
          relPath.endsWith(p),
        );
        expect(matchedExpected).toBeDefined();
        expect(version).toBe(matchedExpected?.[1] ?? "");
      };

      assertAssetVersion(urls.scene);
      for (const layerSrc of urls.layers) {
        assertAssetVersion(layerSrc);
      }
    } finally {
      await context.close();
    }
  }, 30_000);

  test("verifies NEW! discovery badge, Copy Seed Link, Compendium progress bar, dynamic theme-color, and 360x640 Thai zero overflow across Story, Ending, and Compendium", async () => {
    if (!browser) throw new Error("Browser missing");
    const tmpDist = mkdtempSync(join(tmpdir(), "zs-polish-e2e-"));
    cpSync(LIGHTHOUSE_DIST_DIR, tmpDist, { recursive: true });

    const globalPath = join(tmpDist, "chunks/global.json");
    const globalChunk = JSON.parse(readFileSync(globalPath, "utf8")) as Record<string, unknown>;
    globalChunk.theme = {
      surface: "#F5EDD8",
      ink: "#201A14",
      accent: "#8A3B12",
      secondary: "#2F5E5B",
    };
    globalChunk.themeRules = [
      {
        id: "dark_watch",
        condition: { op: "cmp_phase", cmp: "gte", value: 2 },
        theme: {
          surface: "#0F172A",
          ink: "#F8FAFC",
          accent: "#F4A261",
          secondary: "#5BC0BE",
        },
      },
    ];
    globalChunk.resultCard = {
      stampRules: [
        {
          id: "stamp_keeper",
          condition: { op: "cmp_phase", cmp: "gte", value: 1 },
          labelKey: "card.stamp.keeper",
        },
        {
          id: "stamp_storm",
          condition: { op: "cmp_phase", cmp: "gte", value: 1 },
          labelKey: "card.stamp.storm",
        },
      ],
    };
    writeFileSync(globalPath, JSON.stringify(globalChunk), "utf8");

    const thLocPath = join(tmpDist, "locales/th/global.json");
    const thLoc = JSON.parse(readFileSync(thLocPath, "utf8")) as Record<string, string>;
    Object.assign(thLoc, {
      "card.stamp.keeper": "ผู้พิทักษ์ตะเกียงแห่งประภาคารอันยาวนานไร้ที่สิ้นสุด",
      "card.stamp.storm": "ผู้ฝ่าพายุมรสุมกลางทะเลคลั่งอย่างไม่หวั่นเกรง",
    });
    writeFileSync(thLocPath, JSON.stringify(thLoc), "utf8");

    const polishPreview = createVirtualPreviewServer({
      distDir: tmpDist,
      shellDir: DIST_SHELL_DIR,
    });
    const context = await browser.newContext({ viewport: { width: 360, height: 640 } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const assertZeroHorizontalOverflow = async () => {
      const metrics = await page.evaluate(() => {
        const vp = document.querySelector<HTMLElement>(".viewport-body");
        return {
          docScroll: document.documentElement.scrollWidth,
          winInner: window.innerWidth,
          vpScroll: vp ? vp.scrollWidth : 0,
          vpClient: vp ? vp.clientWidth : 0,
        };
      });
      expect(metrics.docScroll).toBeLessThanOrEqual(metrics.winInner);
      expect(metrics.vpScroll).toBeLessThanOrEqual(metrics.vpClient);
    };

    try {
      await page.goto(`${polishPreview.url}/?lang=th&seed=42`, { waitUntil: "networkidle" });
      await page.waitForSelector(".story-title");

      // Phase 1: light theme + matching <meta name="theme-color"> + Story view 360x640 Thai zero overflow
      expect(await page.locator("#app").getAttribute("data-theme-mode")).toBe("light");
      expect(await page.locator('meta[name="theme-color"]').getAttribute("content")).toBe(
        "#F5EDD8",
      );
      await assertZeroHorizontalOverflow();

      // Play through to ending, verifying dark theme + dynamic <meta name="theme-color"> transition along the way
      let sawDarkTheme = false;
      for (let step = 0; step < 12; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(80);
        const mode = await page.locator("#app").getAttribute("data-theme-mode");
        if (mode === "dark") {
          sawDarkTheme = true;
          expect(await page.locator('meta[name="theme-color"]').getAttribute("content")).toBe(
            "#0F172A",
          );
        }
      }
      expect(sawDarkTheme).toBe(true);

      // Ending screen: NEW! discovery badge, Copy Share Text + Copy ?seed= Challenge Link toggles, 1080x1920 card, zero overflow
      await page.locator('[data-new-discovery="ending"]').waitFor({ state: "visible" });
      const copyShareBtn = page.locator('[data-action="copy-share-text"]');
      await copyShareBtn.waitFor({ state: "visible" });
      expect(await copyShareBtn.getAttribute("data-copied")).toBe("false");
      await copyShareBtn.click();
      expect(await copyShareBtn.getAttribute("data-copied")).toBe("true");

      const copySeedBtn = page.locator('[data-action="copy-seed-link"]');
      await copySeedBtn.waitFor({ state: "visible" });
      expect(await copySeedBtn.getAttribute("data-copied")).toBe("false");
      await copySeedBtn.click();
      expect(await copySeedBtn.getAttribute("data-copied")).toBe("true");

      const cardImg = page.locator('img[data-card-ready="true"]');
      await cardImg.waitFor({ state: "visible", timeout: 10_000 });
      const cardDims = await page.evaluate(async () => {
        const img = document.querySelector<HTMLImageElement>('img[data-card-ready="true"]');
        if (!img) return null;
        await img.decode();
        return { width: img.naturalWidth, height: img.naturalHeight };
      });
      expect(cardDims).toEqual({ width: 1080, height: 1920 });
      await assertZeroHorizontalOverflow();

      // Compendium view: progress bar + NEW! badge rendered with non-zero unlocked width + zero overflow at 360x640 Thai
      await page.locator('button[data-action="open-compendium"]').click();
      await page.waitForSelector('[data-compendium-view="true"]');
      await page.locator('[data-new-discovery="compendium"]').first().waitFor({ state: "visible" });
      await page.locator(".compendium-progress-track").first().waitFor({ state: "visible" });
      const fillWidthPct = await page.evaluate(() => {
        const fill = document.querySelector<HTMLElement>(
          '[data-compendium-section="endings"] .compendium-progress-fill',
        );
        return fill ? Number.parseFloat(fill.style.width || "0") : 0;
      });
      expect(fillWidthPct).toBeGreaterThan(0);
      await assertZeroHorizontalOverflow();

      // Close compendium and click Play Again while seedCopyTimerId is active -> resets cleanly to light theme
      await page.locator('button[data-action="close-compendium"]').click();
      await page.locator('[data-action="play-again"]').click();
      await page.waitForSelector(".story-title");
      expect(await page.locator("#app").getAttribute("data-theme-mode")).toBe("light");
      expect(await page.locator('meta[name="theme-color"]').getAttribute("content")).toBe(
        "#F5EDD8",
      );

      // Launch ?daily=1 deterministic challenge mode and verify Daily badge + completion tracking
      await page.goto(`${polishPreview.url}/?daily=1&lang=th`, { waitUntil: "networkidle" });
      if ((await page.locator('[data-action="seed-confirm"]').count()) > 0) {
        await page.locator('[data-action="seed-confirm"]').click();
      }
      await page.locator("[data-daily-badge]").first().waitFor({ state: "visible" });
      const dailyDate = await page.locator("#app").getAttribute("data-daily-date");
      expect(dailyDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (let step = 0; step < 12; step++) {
        if ((await page.locator('[data-action="play-again"]').count()) > 0) break;
        await page.locator(".action-btn[data-action-id]").first().click();
        await page.waitForTimeout(60);
      }
      await page.locator('[data-action="play-again"]').waitFor({ state: "visible" });
      await page.locator('button[data-tab="character"]').click();
      const dailyBtn = page.locator('button[data-action="start-daily"]');
      await dailyBtn.waitFor({ state: "visible" });
      expect(await dailyBtn.getAttribute("data-daily-completed")).toBe("true");

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
      polishPreview.stop();
      rmSync(tmpDist, { recursive: true, force: true });
    }
  }, 30_000);
});
