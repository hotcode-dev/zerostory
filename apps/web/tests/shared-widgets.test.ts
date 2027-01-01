import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const DOM_SRC = resolve(import.meta.dir, "../src/dom.ts");
const CAST_SRC = resolve(import.meta.dir, "../src/cast-shop-renderer.ts");

// Runtime entry bundled by Bun.build; exposes the shared widget builders on
// window so page.evaluate can drive them with JSON-serializable specs.
const WRAPPER_ENTRY = `
import { buildDailyChallengeButton } from ${JSON.stringify(DOM_SRC)};
import { buildAffinityBar } from ${JSON.stringify(CAST_SRC)};

const w = window;
w.__dailyClicks = 0;
w.__logTextCalls = [];

w.__dailyRender = (spec) => {
  w.__logTextCalls = [];
  const ctx = {
    todayIso: spec.todayIso,
    busy: Boolean(spec.busy),
    logText: (locale, key, en, th) => {
      w.__logTextCalls.push({ locale, key, en, th });
      return locale === "th" ? th : en;
    },
    onStartDaily: () => {
      w.__dailyClicks += 1;
    },
  };
  const btn = buildDailyChallengeButton(
    { compendium: spec.compendium, locale: spec.locale },
    ctx,
    spec.opts,
  );
  document.body.replaceChildren(btn);
  w.__dailyMeta = {
    text: btn.textContent,
    className: btn.className,
    type: btn.type,
    disabled: btn.disabled,
    action: btn.dataset.action ?? null,
    completed: btn.dataset.dailyCompleted ?? null,
  };
};

w.__affinityRender = (affinities) => {
  const rows = affinities.map((affinity) => buildAffinityBar({ affinity }));
  document.body.replaceChildren(...rows);
  w.__affinityMeta = rows.map((row) => ({
    rowClass: row.className,
    childCount: row.childElementCount,
    barClass: row.firstElementChild ? row.firstElementChild.className : null,
    fillClass:
      row.firstElementChild && row.firstElementChild.firstElementChild
        ? row.firstElementChild.firstElementChild.className
        : null,
    width:
      row.firstElementChild && row.firstElementChild.firstElementChild
        ? row.firstElementChild.firstElementChild.style.width
        : null,
  }));
};
`;

interface DailyMeta {
  text: string | null;
  className: string;
  type: string;
  disabled: boolean;
  action: string | null;
  completed: string | null;
}
interface LogTextCall {
  locale: string;
  key: string;
  en: string;
  th: string;
}
interface DailySpec {
  compendium: { lastDailyDate?: string };
  locale: string;
  todayIso: string;
  busy?: boolean;
  opts?: { markCompleted?: boolean };
}
interface AffinityMeta {
  rowClass: string;
  childCount: number;
  barClass: string | null;
  fillClass: string | null;
  width: string | null;
}

describe("buildDailyChallengeButton (browser DOM)", () => {
  let browser: Browser | null = null;
  let tmpDir = "";
  let bundlePath = "";

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "shared-widgets-test-"));
    const entryPath = join(tmpDir, "widgets-entry.ts");
    writeFileSync(entryPath, WRAPPER_ENTRY);
    const built = await Bun.build({
      entrypoints: [entryPath],
      outdir: join(tmpDir, "out"),
      naming: "[name].js",
      target: "browser",
      format: "esm",
    });
    if (!built.success) {
      throw new Error(
        `Bun.build failed: ${built.logs.map((l) => `${l.message}`).join("; ") || "unknown"}`,
      );
    }
    bundlePath = join(tmpDir, "out", "widgets-entry.js");
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    if (browser) await browser.close();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  async function renderDaily(spec: DailySpec) {
    if (!browser) throw new Error("browser not launched");
    const page = await browser.newPage();
    await page.addScriptTag({
      content: readFileSync(bundlePath, "utf8"),
      type: "module",
    });
    await page.waitForFunction(() => {
      const w = window as unknown as { __dailyRender?: unknown };
      return typeof w.__dailyRender === "function";
    });
    await page.evaluate((s) => {
      const w = window as unknown as { __dailyRender: (spec: unknown) => void };
      w.__dailyRender(s);
    }, spec);
    return page;
  }

  async function readDaily(page: Awaited<ReturnType<typeof renderDaily>>) {
    return page.evaluate(() => {
      const w = window as unknown as {
        __dailyMeta?: DailyMeta;
        __logTextCalls?: LogTextCall[];
        __dailyClicks?: number;
      };
      return {
        meta: w.__dailyMeta,
        calls: w.__logTextCalls ?? [],
        clicks: w.__dailyClicks ?? -1,
      };
    });
  }

  const baseSpec: DailySpec = {
    compendium: {},
    locale: "en",
    todayIso: "2026-01-01",
  };

  test("not completed: English label, no completed flag, enabled, wires click to onStartDaily", async () => {
    const page = await renderDaily(baseSpec);
    try {
      const { meta, calls, clicks } = await readDaily(page);
      expect(meta?.text).toBe("Daily Challenge");
      expect(meta?.className).toBe("action-btn secondary");
      expect(meta?.type).toBe("button");
      expect(meta?.disabled).toBe(false);
      expect(meta?.action).toBe("start-daily");
      expect(meta?.completed).toBeNull();
      expect(calls).toEqual([
        {
          locale: "en",
          key: "ui.daily.play",
          en: "Daily Challenge",
          th: "ชาเลนจ์รายวัน",
        },
        {
          locale: "en",
          key: "ui.daily.completed",
          en: "Completed",
          th: "พิชิตแล้ว",
        },
      ]);
      expect(clicks).toBe(0);
      await page.locator("button").click();
      const after = await readDaily(page);
      expect(after.clicks).toBe(1);
    } finally {
      await page.close();
    }
  });

  test("completed + markCompleted (cast-shop variant): joined label and data-daily-completed=true", async () => {
    const page = await renderDaily({
      ...baseSpec,
      compendium: { lastDailyDate: "2026-01-01" },
      opts: { markCompleted: true },
    });
    try {
      const { meta } = await readDaily(page);
      expect(meta?.text).toBe("Daily Challenge · Completed");
      expect(meta?.completed).toBe("true");
      expect(meta?.action).toBe("start-daily");
    } finally {
      await page.close();
    }
  });

  test("completed without markCompleted (story-renderer variant): no data-daily-completed", async () => {
    const page = await renderDaily({
      ...baseSpec,
      compendium: { lastDailyDate: "2026-01-01" },
    });
    try {
      const { meta } = await readDaily(page);
      expect(meta?.text).toBe("Daily Challenge · Completed");
      expect(meta?.completed).toBeNull();
    } finally {
      await page.close();
    }
  });

  test("busy disables the button", async () => {
    const page = await renderDaily({ ...baseSpec, busy: true });
    try {
      const { meta } = await readDaily(page);
      expect(meta?.disabled).toBe(true);
    } finally {
      await page.close();
    }
  });

  test("th locale routes through logText and renders the Thai label", async () => {
    const page = await renderDaily({ ...baseSpec, locale: "th" });
    try {
      const { meta, calls } = await readDaily(page);
      expect(meta?.text).toBe("ชาเลนจ์รายวัน");
      expect(calls[0]?.locale).toBe("th");
      expect(calls[0]?.key).toBe("ui.daily.play");
    } finally {
      await page.close();
    }
  });

  test("lastDailyDate from another day does not count as completed", async () => {
    const page = await renderDaily({
      ...baseSpec,
      compendium: { lastDailyDate: "2025-12-31" },
    });
    try {
      const { meta } = await readDaily(page);
      expect(meta?.text).toBe("Daily Challenge");
    } finally {
      await page.close();
    }
  });
});

describe("buildAffinityBar (browser DOM)", () => {
  let browser: Browser | null = null;
  let tmpDir = "";
  let bundlePath = "";

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "shared-affinity-test-"));
    const entryPath = join(tmpDir, "affinity-entry.ts");
    writeFileSync(entryPath, WRAPPER_ENTRY);
    const built = await Bun.build({
      entrypoints: [entryPath],
      outdir: join(tmpDir, "out"),
      naming: "[name].js",
      target: "browser",
      format: "esm",
    });
    if (!built.success) {
      throw new Error(
        `Bun.build failed: ${built.logs.map((l) => `${l.message}`).join("; ") || "unknown"}`,
      );
    }
    bundlePath = join(tmpDir, "out", "affinity-entry.js");
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    if (browser) await browser.close();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  async function renderAffinities(affinities: number[]) {
    if (!browser) throw new Error("browser not launched");
    const page = await browser.newPage();
    await page.addScriptTag({
      content: readFileSync(bundlePath, "utf8"),
      type: "module",
    });
    await page.waitForFunction(() => {
      const w = window as unknown as { __affinityRender?: unknown };
      return typeof w.__affinityRender === "function";
    });
    await page.evaluate((vals) => {
      const w = window as unknown as { __affinityRender: (affinities: number[]) => void };
      w.__affinityRender(vals);
    }, affinities);
    return page.evaluate(() => {
      const w = window as unknown as { __affinityMeta?: AffinityMeta[] };
      return w.__affinityMeta ?? [];
    });
  }

  test("row > bar > fill structure with exact width and no trailing text node", async () => {
    const metas = await renderAffinities([42]);
    expect(metas).toHaveLength(1);
    expect(metas[0]?.rowClass).toBe("npc-affinity-row");
    expect(metas[0]?.childCount).toBe(1);
    expect(metas[0]?.barClass).toBe("dossier-bar");
    expect(metas[0]?.fillClass).toBe("dossier-bar-fill");
    expect(metas[0]?.width).toBe("42%");
  });

  test("clamps affinity below 0 to 0% and above 100 to 100%", async () => {
    const metas = await renderAffinities([-5, 0, 100, 150]);
    expect(metas.map((m) => m.width)).toEqual(["0%", "0%", "100%", "100%"]);
    for (const meta of metas) {
      expect(meta.rowClass).toBe("npc-affinity-row");
      expect(meta.childCount).toBe(1);
    }
  });
});
