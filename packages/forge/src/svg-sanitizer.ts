import { XMLBuilder, XMLParser } from "fast-xml-parser";

const ALLOWED_TAGS = new Set([
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "polygon",
  "polyline",
  "line",
  "defs",
  "linearGradient",
  "radialGradient",
  "stop",
]);

const DRAWABLE_TAGS = new Set(["path", "rect", "circle", "ellipse", "polygon", "polyline", "line"]);

const ALLOWED_ATTRS = new Set([
  "id",
  "viewBox",
  "width",
  "height",
  "xmlns",
  "d",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "points",
  "fill",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
  "transform",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientUnits",
  "gradientTransform",
]);

const MAX_SVG_BYTES = 32 * 1024;
const MAX_ELEMENTS = 300;
const LOCAL_URL_REGEX = /^url\(#[-a-zA-Z0-9_]+\)$/;

export type SanitizeSvgResult =
  | { ok: true; svg: string; elementCount: number; drawableCount: number }
  | { ok: false; reason: string };

type OrderedNode = Record<string, unknown>;

function extractSvgMarkup(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/<svg[\s\S]*<\/svg>/i);
  return match ? match[0] : trimmed;
}

function isSafeAttrValue(value: string): boolean {
  const trimmed = value.trim();
  if (/javascript:/i.test(trimmed)) return false;
  if (/url\s*\(/i.test(trimmed)) {
    return LOCAL_URL_REGEX.test(trimmed);
  }
  return true;
}

function sanitizeNodeList(
  nodes: OrderedNode[],
  counters: { elements: number; drawables: number },
): OrderedNode[] {
  const out: OrderedNode[] = [];

  for (const node of nodes) {
    const keys = Object.keys(node).filter((k) => k !== ":@");
    const tag = keys[0];
    if (!tag || tag === "#text" || tag === "?xml" || tag === "#comment") {
      continue;
    }

    if (!ALLOWED_TAGS.has(tag)) {
      continue;
    }

    counters.elements++;
    if (DRAWABLE_TAGS.has(tag)) {
      counters.drawables++;
    }

    const rawAttrs = (node[":@"] as Record<string, unknown> | undefined) ?? {};
    const cleanAttrs: Record<string, string> = {};
    for (const [rawKey, rawVal] of Object.entries(rawAttrs)) {
      if (!rawKey.startsWith("@_")) continue;
      const attrName = rawKey.slice(2);
      if (
        attrName === "style" ||
        attrName === "xlink:href" ||
        attrName === "href" ||
        attrName.toLowerCase().startsWith("on")
      ) {
        continue;
      }
      if (!ALLOWED_ATTRS.has(attrName)) continue;
      const strVal = String(rawVal);
      if (!isSafeAttrValue(strVal)) continue;
      cleanAttrs[rawKey] = strVal;
    }

    const rawChildren = Array.isArray(node[tag]) ? (node[tag] as OrderedNode[]) : [];
    const cleanChildren = sanitizeNodeList(rawChildren, counters);

    const cleanNode: OrderedNode = { [tag]: cleanChildren };
    if (Object.keys(cleanAttrs).length > 0) {
      cleanNode[":@"] = cleanAttrs;
    }
    out.push(cleanNode);
  }

  return out;
}

export function sanitizeSvg(rawSvg: string): SanitizeSvgResult {
  const markup = extractSvgMarkup(rawSvg);
  if (Buffer.byteLength(markup, "utf8") > MAX_SVG_BYTES) {
    return { ok: false, reason: `SVG exceeds ${MAX_SVG_BYTES} byte limit` };
  }

  let parsed: OrderedNode[];
  try {
    const parser = new XMLParser({
      preserveOrder: true,
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      processEntities: false,
    });
    parsed = parser.parse(markup) as OrderedNode[];
  } catch (err) {
    return {
      ok: false,
      reason: `Malformed SVG XML: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { ok: false, reason: "Empty SVG document" };
  }

  const counters = { elements: 0, drawables: 0 };
  const cleaned = sanitizeNodeList(parsed, counters);
  const svgRoot = cleaned.find((n) => Object.prototype.hasOwnProperty.call(n, "svg"));

  if (!svgRoot) {
    return { ok: false, reason: "Missing root <svg> element" };
  }
  if (counters.elements > MAX_ELEMENTS) {
    return { ok: false, reason: `SVG exceeds ${MAX_ELEMENTS} elements (${counters.elements})` };
  }
  if (counters.drawables === 0) {
    return { ok: false, reason: "SVG contains 0 drawable elements after sanitization" };
  }

  // Normalize root <svg> attributes to 1080x1920
  const rootAttrs = (svgRoot[":@"] as Record<string, string> | undefined) ?? {};
  svgRoot[":@"] = {
    ...rootAttrs,
    "@_xmlns": "http://www.w3.org/2000/svg",
    "@_width": "1080",
    "@_height": "1920",
    "@_viewBox": "0 0 1080 1920",
  };

  const builder = new XMLBuilder({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    suppressEmptyNode: true,
  });

  const built = String(builder.build([svgRoot])).trim();
  if (Buffer.byteLength(built, "utf8") > MAX_SVG_BYTES) {
    return { ok: false, reason: `Sanitized SVG exceeds ${MAX_SVG_BYTES} byte limit` };
  }

  return {
    ok: true,
    svg: built,
    elementCount: counters.elements,
    drawableCount: counters.drawables,
  };
}
