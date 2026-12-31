import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, chromium } from "playwright";

const RENDERER_SRC = resolve(import.meta.dir, "../src/story-renderer.ts");

// Mirrors NpcView (packages/engine/src/session.ts); status is a NpcStatus enum value.
const NPC = {
  id: "npc-mira",
  templateId: "mira",
  category: "friend",
  role: "Guide",
  name: "Mira",
  traits: [] as string[],
  status: "alive",
  affinity: 42,
  actions: [] as unknown[],
  canGift: false,
  // x/y: 0 keeps buildCharacterRigEl on the single-layer <img> path.
  characterLayers: [{ path: "npc/mira.png", pixelated: false, x: 0, y: 0 }],
};

function viewSpec(opts: { hasMc: boolean; withNpc: boolean }) {
  return {
    worldTitle: "Test World",
    characterLayers: opts.hasMc ? [{ path: "mc/body.png", pixelated: false }] : undefined,
    activeNpc: opts.withNpc ? NPC : undefined,
  };
}

// ---------------------------------------------------------------------------
// Source guards: lock the dedupe so the NPC button construction can never
// silently fork across the pair/solo branches again.
// ---------------------------------------------------------------------------

describe("story-renderer NPC wrap button dedupe (source guards)", () => {
  const src = readFileSync(RENDERER_SRC, "utf8");

  test("buildNpcWrapButton is defined exactly once", () => {
    expect((src.match(/function buildNpcWrapButton\(/g) ?? []).length).toBe(1);
  });

  test("NPC button construction lines exist exactly once (single source of truth)", () => {
    expect((src.match(/npcWrap\.dataset\.action = "open-npc-detail"/g) ?? []).length).toBe(1);
    expect((src.match(/npcWrap\.dataset\.npcId = activeNpc\.id/g) ?? []).length).toBe(1);
    expect((src.match(/createEl\("span", "stage-npc-pill"/g) ?? []).length).toBe(1);
    expect((src.match(/npcWrap\.type = "button"/g) ?? []).length).toBe(1);
  });

  test("pair branch routes the NPC button through the helper without an extra class", () => {
    expect(src).toContain('buildNpcWrapButton(ctx, activeNpc, "")');
  });

  test("solo branch routes the NPC button through the helper with stage-npc-solo", () => {
    expect(src).toContain('buildNpcWrapButton(ctx, activeNpc, "stage-npc-solo")');
  });
});

// ---------------------------------------------------------------------------
// Behavioral DOM tests: bundle the real renderer for the browser and assert
// both portrait layouts render identically apart from class/parent.
// ---------------------------------------------------------------------------

// Runtime entry bundled by Bun.build; exposes the renderer on window so
// page.evaluate can drive it with JSON-serializable specs.
const WRAPPER_ENTRY = `
import { renderStoryMediaStage } from ${JSON.stringify(RENDERER_SRC)};

const w = window;
w.__npcCalls = [];
w.__npcRender = (view, ctxSpec) => {
  const ctx = {
    manifest: { defaultSceneAspect: { width: 4, height: 3 } },
    rigDeps: {
      loader: { resolveUrl: (p) => p },
      characterPack: ctxSpec.hasMc ? { schemaVersion: 1 } : null,
      isCharacterFailed: () => false,
      markCharacterFailed: () => {},
    },
    ui: (k) => k,
    transitionBannerText: null,
    onOpenCharacter: () => {},
    onOpenNpcDetail: (id) => {
      w.__npcCalls.push(id);
    },
  };
  document.body.replaceChildren(renderStoryMediaStage(view, ctx));
};
`;

describe("renderStoryMediaStage NPC stage layouts (browser DOM)", () => {
  let browser: Browser | null = null;
  let tmpDir = "";
  let bundlePath = "";

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), "npc-stage-test-"));
    const entryPath = join(tmpDir, "npc-render-entry.ts");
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
    bundlePath = join(tmpDir, "out", "npc-render-entry.js");
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    if (browser) await browser.close();
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true });
  });

  async function renderStage(opts: { hasMc: boolean; withNpc: boolean }) {
    if (!browser) throw new Error("browser not launched");
    const page = await browser.newPage();
    await page.addScriptTag({
      content: readFileSync(bundlePath, "utf8"),
      type: "module",
    });
    await page.waitForFunction(() => {
      const w = window as unknown as { __npcRender?: unknown };
      return typeof w.__npcRender === "function";
    });
    await page.evaluate(
      (spec) => {
        const w = window as unknown as {
          __npcRender: (view: unknown, ctx: unknown) => void;
        };
        w.__npcRender(spec.view, spec.ctx);
      },
      { view: viewSpec(opts), ctx: { hasMc: opts.hasMc } },
    );
    return page;
  }

  async function npcClickCalls(page: Awaited<ReturnType<typeof renderStage>>) {
    await page.locator(".stage-npc-wrap").evaluate((el) => (el as HTMLElement).click());
    return page.evaluate(() => {
      const w = window as unknown as { __npcCalls?: string[] };
      return w.__npcCalls ?? [];
    });
  }

  test("pair layout: NPC button lives in the portrait pair, no solo class", async () => {
    const page = await renderStage({ hasMc: true, withNpc: true });
    try {
      const wrap = page.locator(".stage-portrait-pair .stage-npc-wrap");
      expect(await wrap.count()).toBe(1);
      expect(await wrap.getAttribute("class")).toBe("stage-npc-wrap status-alive");
      expect(await wrap.getAttribute("type")).toBe("button");
      expect(await wrap.getAttribute("data-action")).toBe("open-npc-detail");
      expect(await wrap.getAttribute("data-npc-id")).toBe("npc-mira");
      expect(await wrap.getAttribute("aria-label")).toBe("Mira (Guide)");
      // Shared construction: avatar badge with rig image + affinity pill.
      expect(await wrap.locator(".avatar-badge.pair-npc").count()).toBe(1);
      expect(await wrap.locator(".avatar-badge.pair-npc img").getAttribute("src")).toBe(
        "npc/mira.png",
      );
      expect(await wrap.locator(".stage-npc-pill").textContent()).toBe("Mira · 42");
      // Pair layout keeps the static MC badge next to it.
      expect(await page.locator(".stage-portrait-pair .avatar-badge-static.pair-mc").count()).toBe(
        1,
      );
      expect(await npcClickCalls(page)).toEqual(["npc-mira"]);
    } finally {
      await page.close();
    }
  });

  test("solo layout: NPC button is a direct stage child with stage-npc-solo, everything else identical", async () => {
    const page = await renderStage({ hasMc: false, withNpc: true });
    try {
      expect(await page.locator(".stage-portrait-pair").count()).toBe(0);
      const wrap = page.locator(".scene-stage > .stage-npc-wrap");
      expect(await wrap.count()).toBe(1);
      expect(await wrap.getAttribute("class")).toBe("stage-npc-wrap stage-npc-solo status-alive");
      expect(await wrap.getAttribute("type")).toBe("button");
      expect(await wrap.getAttribute("data-action")).toBe("open-npc-detail");
      expect(await wrap.getAttribute("data-npc-id")).toBe("npc-mira");
      expect(await wrap.getAttribute("aria-label")).toBe("Mira (Guide)");
      expect(await wrap.locator(".avatar-badge.pair-npc").count()).toBe(1);
      expect(await wrap.locator(".avatar-badge.pair-npc img").getAttribute("src")).toBe(
        "npc/mira.png",
      );
      expect(await wrap.locator(".stage-npc-pill").textContent()).toBe("Mira · 42");
      expect(await npcClickCalls(page)).toEqual(["npc-mira"]);
    } finally {
      await page.close();
    }
  });

  test("no portraits: no NPC stage button is rendered", async () => {
    const page = await renderStage({ hasMc: false, withNpc: false });
    try {
      expect(await page.locator(".scene-stage").count()).toBe(1);
      expect(await page.locator(".stage-npc-wrap").count()).toBe(0);
    } finally {
      await page.close();
    }
  });
});
