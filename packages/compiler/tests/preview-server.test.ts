import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveVirtualPreviewRequest } from "../src/preview-server.ts";

const tempDirs: string[] = [];

function makeTemp(prefix = "zs-range-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function serveRange(distDir: string, file: string, rangeHeader: string | null) {
  return serveVirtualPreviewRequest(`/__pack__/${file}`, {
    distDir,
    shellDir: distDir,
    rangeHeader,
  });
}

describe("preview-server range handling", () => {
  test("unsatisfiable ranges return 416 with the shared header shape", async () => {
    const distDir = makeTemp();
    writeFileSync(join(distDir, "range.bin"), "0123456789A");
    writeFileSync(join(distDir, "empty.bin"), "");

    const cases: Array<{ file: string; range: string | null; total: number }> = [
      // Malformed (unparseable) range header.
      { file: "range.bin", range: "bytes=abc", total: 11 },
      // Empty explicit range (both bounds missing).
      { file: "range.bin", range: "bytes=-", total: 11 },
      // Zero-length file with any range.
      { file: "empty.bin", range: "bytes=0-0", total: 0 },
      // Invalid suffix-range value.
      { file: "range.bin", range: "bytes=-0", total: 11 },
      // Out-of-bounds explicit range.
      { file: "range.bin", range: "bytes=11-20", total: 11 },
      // Inverted explicit range.
      { file: "range.bin", range: "bytes=10-5", total: 11 },
    ];

    for (const { file, range, total } of cases) {
      const res = serveRange(distDir, file, range);
      expect(res.status).toBe(416);
      expect(res.headers.get("content-range")).toBe(`bytes */${total}`);
      expect(res.headers.get("accept-ranges")).toBe("bytes");
      // baseHeaders spread is preserved on the 416 response.
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  test("satisfiable ranges still return 206 with the correct slice", async () => {
    const distDir = makeTemp();
    writeFileSync(join(distDir, "range.bin"), "0123456789A");

    const res = serveRange(distDir, "range.bin", "bytes=2-4");
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-4/11");
    expect(await res.text()).toBe("234");

    // Suffix-range still resolves via the same code path.
    const suffixRes = serveRange(distDir, "range.bin", "bytes=-3");
    expect(suffixRes.status).toBe(206);
    expect(suffixRes.headers.get("content-range")).toBe("bytes 8-10/11");
    expect(await suffixRes.text()).toBe("89A");
  });
});
