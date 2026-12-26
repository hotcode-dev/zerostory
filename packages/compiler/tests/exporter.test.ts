import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportWorld } from "../src/exporter.ts";
import { probeImageBuffer } from "../src/media/image-probe.ts";
import { createVirtualPreviewServer } from "../src/preview-server.ts";
import { loadWorldSource } from "../src/source-loader.ts";

const tempDirs: string[] = [];

function makeTemp(prefix = "zs-exp-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeValidWorld(dir: string): void {
  mkdirSync(join(dir, "storylets/c1"), { recursive: true });
  mkdirSync(join(dir, "assets/scenes"), { recursive: true });
  writeFileSync(
    join(dir, "world.json"),
    JSON.stringify({
      sourceSchemaVersion: 3,
      slug: "exp-world",
      title: 'Export "Test" World',
      authorNotes: "Short summary for OG tags.",
      defaultLocale: "en",
      locales: ["en"],
      ticksPerPhase: 3,
      maxPhase: 1,
      chunkStrategy: "single",
      chunks: [{ id: "c1" }],
      stats: [{ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }],
      axes: [{ id: "grit", label: "Grit", initial: 0, min: -10, max: 10 }],
      endings: [
        {
          id: "e1",
          title: "End",
          epilogue: "Done",
          priority: 1,
          category: "rescue",
          bgTag: "room",
          condition: { op: "cmp_phase", cmp: "gte", value: 1 },
        },
      ],
      fallbackEndingId: "e1",
      archetypes: [{ id: "a1", title: "A1", priority: 1 }],
    }),
  );
  writeFileSync(
    join(dir, "storylets/c1/s1.json"),
    JSON.stringify({
      id: "s1",
      title: "Start",
      body: "You begin.",
      bgTag: "room",
      actions: [
        {
          id: "go",
          label: "Go",
          outcomeText: "Went.",
          timeCost: 1,
          effects: [{ op: "stat_delta", stat: "hp", delta: -1 }],
        },
      ],
    }),
  );
  writeFileSync(
    join(dir, "assets/scenes/room.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#123"/></svg>',
  );
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("exporter & preview-server", () => {
  test("produces deterministic worldHash and headless dist/ without web shell files", () => {
    const worldDir = makeTemp();
    makeValidWorld(worldDir);
    const out1 = makeTemp("zs-out1-");
    const out2 = makeTemp("zs-out2-");

    const loaded1 = loadWorldSource(worldDir);
    const loaded2 = loadWorldSource(worldDir);
    const r1 = exportWorld(loaded1, { outDir: out1 });
    const r2 = exportWorld(loaded2, { outDir: out2 });

    expect(r1.worldHash).toBe(r2.worldHash);
    expect(r1.worldHash).toMatch(/^[a-f0-9]{12}$/);
    const files = readdirSync(out1);
    expect(files).toContain("manifest.json");
    expect(files.some((f) => /\.(html|js|css)$/i.test(f))).toBe(false);
  });

  test("--with-web emits dist/ and dist-web/__pack__/ with rewritten OG and pack-base meta", () => {
    const worldDir = makeTemp();
    makeValidWorld(worldDir);
    const shellDir = makeTemp("zs-shell-");
    writeFileSync(
      join(shellDir, "index.html"),
      '<html><head><title>__OG_TITLE__</title><meta name="description" content="__OG_DESCRIPTION__" /><meta name="zerostory-pack-base" content="." /></head><body>ok</body></html>',
    );
    writeFileSync(join(shellDir, "app.js"), "console.log('shell');");

    const loaded = loadWorldSource(worldDir);
    const res = exportWorld(loaded, { withWebShell: true, shellDir });
    expect(existsSync(join(res.distDir, "manifest.json"))).toBe(true);
    expect(res.webOutDir).toBeDefined();
    const webOut = res.webOutDir ?? "";
    expect(existsSync(join(webOut, "__pack__/manifest.json"))).toBe(true);
    const html = readFileSync(join(webOut, "index.html"), "utf8");
    expect(html).toContain('content="./__pack__"');
    expect(html).toContain("Export &quot;Test&quot; World");
    expect(html).toContain("Short summary for OG tags.");
  });

  test("--with-web injects localized html lang, title, description, OG, and twitter:card with HTML escaping", () => {
    const worldDir = makeTemp();
    mkdirSync(join(worldDir, "storylets/c1"), { recursive: true });
    mkdirSync(join(worldDir, "assets/scenes"), { recursive: true });
    writeFileSync(
      join(worldDir, "world.json"),
      JSON.stringify({
        sourceSchemaVersion: 3,
        slug: "og-escape-world",
        title: `Bangkok <"Night"> & 'Rain' $& $' $$`,
        authorNotes: `  Line1\n  <script>"bad"</script> & 'quotes' $& $$  `,
        defaultLocale: "th",
        locales: ["th"],
        ticksPerPhase: 3,
        maxPhase: 1,
        chunkStrategy: "single",
        chunks: [{ id: "c1" }],
        stats: [{ id: "hp", label: "HP", initial: 50, min: 0, max: 100 }],
        axes: [{ id: "grit", label: "Grit", initial: 0, min: -10, max: 10 }],
        endings: [
          {
            id: "e1",
            title: "End",
            epilogue: "Done",
            priority: 1,
            category: "rescue",
            bgTag: "room",
            condition: { op: "cmp_phase", cmp: "gte", value: 1 },
          },
        ],
        fallbackEndingId: "e1",
        archetypes: [{ id: "a1", title: "A1", priority: 1 }],
      }),
    );
    writeFileSync(
      join(worldDir, "storylets/c1/s1.json"),
      JSON.stringify({
        id: "s1",
        title: "Start",
        body: "You begin.",
        bgTag: "room",
        actions: [
          {
            id: "go",
            label: "Go",
            outcomeText: "Went.",
            timeCost: 1,
            effects: [{ op: "stat_delta", stat: "hp", delta: -1 }],
          },
        ],
      }),
    );
    writeFileSync(
      join(worldDir, "assets/scenes/room.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#123"/></svg>',
    );

    const shellDir = makeTemp("zs-shell-og-");
    writeFileSync(
      join(shellDir, "index.html"),
      [
        "<!doctype html>",
        '<html lang="en">',
        "  <head>",
        '    <meta name="zerostory-pack-base" content="." />',
        '    <meta name="description" content="__OG_DESCRIPTION__" />',
        '    <meta property="og:type" content="website" />',
        '    <meta property="og:title" content="__OG_TITLE__" />',
        '    <meta property="og:description" content="__OG_DESCRIPTION__" />',
        '    <meta name="twitter:card" content="summary" />',
        "    <title>__OG_TITLE__</title>",
        "  </head>",
        "  <body>ok</body>",
        "</html>",
      ].join("\n"),
    );
    writeFileSync(join(shellDir, "app.js"), "console.log('shell');");

    const loaded = loadWorldSource(worldDir);
    const res = exportWorld(loaded, { withWebShell: true, shellDir });
    const html = readFileSync(join(res.webOutDir ?? "", "index.html"), "utf8");

    const expectedTitle = "Bangkok &lt;&quot;Night&quot;&gt; &amp; &#39;Rain&#39; $&amp; $&#39; $$";
    const expectedDesc =
      "Line1 &lt;script&gt;&quot;bad&quot;&lt;/script&gt; &amp; &#39;quotes&#39; $&amp; $$";

    expect(html).toContain('<html lang="th">');
    expect(html).toContain(`<title>${expectedTitle}</title>`);
    expect(html).toContain(`<meta name="description" content="${expectedDesc}" />`);
    expect(html).toContain(`<meta property="og:title" content="${expectedTitle}" />`);
    expect(html).toContain(`<meta property="og:description" content="${expectedDesc}" />`);
    expect(html).toContain('<meta property="og:type" content="website" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<meta property="og:image" content="./og-image.png" />');
    expect(html).not.toContain("__OG_TITLE__");
    expect(html).not.toContain("__OG_DESCRIPTION__");

    // Also verify fallback injection on minimal shell without lang or OG tags
    const minShellDir = makeTemp("zs-shell-min-");
    writeFileSync(
      join(minShellDir, "index.html"),
      "<html><head><title>ZeroStory</title></head><body>ok</body></html>",
    );
    writeFileSync(join(minShellDir, "app.js"), "console.log('shell');");
    const minOut = makeTemp("zs-web-min-");
    const resMin = exportWorld(loaded, {
      withWebShell: true,
      shellDir: minShellDir,
      webOutDir: minOut,
      force: true,
    });
    const minHtml = readFileSync(join(resMin.webOutDir ?? "", "index.html"), "utf8");
    expect(minHtml).toContain('<html lang="th">');
    expect(minHtml).toContain(`<title>${expectedTitle}</title>`);
    expect(minHtml).toContain(`<meta name="description" content="${expectedDesc}" />`);
    expect(minHtml).toContain(`<meta property="og:title" content="${expectedTitle}" />`);
    expect(minHtml).toContain(`<meta property="og:description" content="${expectedDesc}" />`);
    expect(minHtml).toContain('<meta property="og:type" content="website" />');
    expect(minHtml).toContain('<meta property="og:image" content="./og-image.png" />');
    expect(minHtml).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(minHtml).toContain('<link rel="manifest" href="./manifest.webmanifest" />');

    const ogPngPath = join(resMin.webOutDir ?? "", "og-image.png");
    expect(existsSync(ogPngPath)).toBe(true);
    const probed = probeImageBuffer(readFileSync(ogPngPath), "png");
    expect(probed.width).toBe(1200);
    expect(probed.height).toBe(630);

    const manifestPath = join(resMin.webOutDir ?? "", "manifest.webmanifest");
    expect(existsSync(manifestPath)).toBe(true);
    const pwa = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      display: string;
      lang: string;
      name: string;
    };
    expect(pwa.display).toBe("standalone");
    expect(pwa.lang).toBe("th");
  });

  test("createVirtualPreviewServer serves /__pack__/, injects pack-base, sets nosniff, and blocks traversal", async () => {
    const worldDir = makeTemp();
    makeValidWorld(worldDir);
    const shellDir = makeTemp("zs-shell-");
    writeFileSync(
      join(shellDir, "index.html"),
      '<html><head><meta name="zerostory-pack-base" content="." /></head><body>preview</body></html>',
    );
    writeFileSync(join(shellDir, "app.js"), "export const ok = true;");

    const loaded = loadWorldSource(worldDir);
    const res = exportWorld(loaded);
    const srv = createVirtualPreviewServer({ distDir: res.distDir, shellDir });
    try {
      const indexRes = await fetch(`${srv.url}/`);
      expect(indexRes.status).toBe(200);
      expect(indexRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await indexRes.text()).toContain('content="/__pack__"');

      const manifestRes = await fetch(`${srv.url}/__pack__/manifest.json`);
      expect(manifestRes.status).toBe(200);
      expect(manifestRes.headers.get("x-content-type-options")).toBe("nosniff");
      const m = (await manifestRes.json()) as { worldHash: string };
      expect(m.worldHash).toBe(loaded.worldHash);

      const travRes = await fetch(`${srv.url}/__pack__/..%2Fworld.json`);
      expect(travRes.status).toBe(403);

      // Byte-range requests for audio/media streaming
      expect(manifestRes.headers.get("accept-ranges")).toBe("bytes");
      const rangeRes = await fetch(`${srv.url}/__pack__/manifest.json`, {
        headers: { Range: "bytes=0-15" },
      });
      expect(rangeRes.status).toBe(206);
      expect(rangeRes.headers.get("content-range")).toMatch(/^bytes 0-15\/\d+$/);
      expect((await rangeRes.arrayBuffer()).byteLength).toBe(16);

      const badRangeRes = await fetch(`${srv.url}/__pack__/manifest.json`, {
        headers: { Range: "bytes=999999-1000000" },
      });
      expect(badRangeRes.status).toBe(416);
    } finally {
      srv.stop();
    }
  });
});
