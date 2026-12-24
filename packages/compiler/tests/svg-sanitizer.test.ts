import { describe, expect, test } from "bun:test";
import { sanitizeSvg } from "../src/media/svg-sanitizer.ts";

describe("svg-sanitizer", () => {
  test("accepts valid SVG, infers width/height from viewBox, and emits warnings for stripped tags/attrs", () => {
    const raw = `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
        <title>Ignored title</title>
        <rect x="0" y="0" width="128" height="128" fill="#112233" data-custom="x" style="border:none" />
      </svg>
    `;
    const res = sanitizeSvg(raw);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.width).toBe(128);
    expect(res.height).toBe(128);
    expect(res.drawableCount).toBe(1);
    expect(res.warnings.some((w) => w.code === "SVG_STRIPPED_TAG" && w.tag === "title")).toBe(true);
    expect(
      res.warnings.some((w) => w.code === "SVG_STRIPPED_ATTR" && w.attr === "data-custom"),
    ).toBe(true);
    expect(res.warnings.some((w) => w.code === "SVG_STRIPPED_ATTR" && w.attr === "style")).toBe(
      true,
    );
  });

  test("hard-rejects script, foreignObject, event handlers, external refs, and DOCTYPE", () => {
    expect(
      sanitizeSvg('<svg viewBox="0 0 10 10"><script>alert(1)</script><rect/></svg>'),
    ).toMatchObject({
      ok: false,
      code: "SVG_SCRIPT_TAG",
    });
    expect(
      sanitizeSvg('<svg viewBox="0 0 10 10"><foreignObject><div/></foreignObject><rect/></svg>'),
    ).toMatchObject({
      ok: false,
      code: "SVG_FOREIGN_OBJECT",
    });
    expect(sanitizeSvg('<svg viewBox="0 0 10 10"><rect onclick="alert(1)"/></svg>')).toMatchObject({
      ok: false,
      code: "SVG_EVENT_HANDLER",
    });
    expect(
      sanitizeSvg('<svg viewBox="0 0 10 10"><path href="https://evil.example/x"/></svg>'),
    ).toMatchObject({
      ok: false,
      code: "SVG_EXTERNAL_REF",
    });
    expect(
      sanitizeSvg('<svg viewBox="0 0 10 10"><rect fill="url(https://evil.example/p)"/></svg>'),
    ).toMatchObject({
      ok: false,
      code: "SVG_EXTERNAL_REF",
    });
    expect(
      sanitizeSvg('<!DOCTYPE svg [<!ENTITY xxe "bad">]><svg viewBox="0 0 10 10"><rect/></svg>'),
    ).toMatchObject({
      ok: false,
      code: "SVG_DOCTYPE",
    });
  });

  test("hard-rejects depth, size, element limit, and missing dimensions", () => {
    let nested = '<rect width="1" height="1"/>';
    for (let i = 0; i < 40; i++) nested = `<g>${nested}</g>`;
    expect(sanitizeSvg(`<svg viewBox="0 0 10 10">${nested}</svg>`)).toMatchObject({
      ok: false,
      code: "SVG_DEPTH_EXCEEDED",
    });

    expect(
      sanitizeSvg('<svg viewBox="0 0 10 10"><rect width="1" height="1"/></svg>', { maxBytes: 20 }),
    ).toMatchObject({ ok: false, code: "SVG_SIZE_EXCEEDED" });

    expect(
      sanitizeSvg('<svg viewBox="0 0 10 10"><rect/><rect/><rect/></svg>', { maxElements: 2 }),
    ).toMatchObject({ ok: false, code: "SVG_ELEMENT_LIMIT" });

    expect(sanitizeSvg("<svg><rect/></svg>")).toMatchObject({
      ok: false,
      code: "SVG_MISSING_DIMENSIONS",
    });
  });

  test("preserves local-fragment <use href='#id'> (DiceBear v11) and rejects external <use>", () => {
    const res = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><g id="dog_body"><rect width="40" height="40" fill="#e0b771"/></g></defs><g><use href="#dog_body" x="10" y="10"/></g></svg>',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.svg).toContain('<use href="#dog_body" x="10" y="10"/>');

    expect(
      sanitizeSvg('<svg viewBox="0 0 100 100"><use href="https://evil.example/a.svg#dog"/></svg>'),
    ).toMatchObject({ ok: false, code: "SVG_EXTERNAL_REF" });
  });

  test("preserves local-fragment <use href='#id'> (DiceBear v11) and rejects external <use>", () => {
    const res = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><g id="dog_body"><rect width="40" height="40" fill="#e0b771"/></g></defs><g><use href="#dog_body" x="10" y="10"/></g></svg>',
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.svg).toContain('<use href="#dog_body" x="10" y="10"/>');

    expect(
      sanitizeSvg('<svg viewBox="0 0 100 100"><use href="https://evil.example/a.svg#dog"/></svg>'),
    ).toMatchObject({ ok: false, code: "SVG_EXTERNAL_REF" });
  });
});
