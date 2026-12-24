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
  "clipPath",
  "mask",
  "use",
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
  "preserveAspectRatio",
  "clip-path",
  "mask",
  "href",
  "xlink:href",
]);

export const DEFAULT_MAX_SVG_BYTES = 32 * 1024;
export const DEFAULT_MAX_SVG_ELEMENTS = 300;
export const MAX_SVG_DEPTH = 32;
const LOCAL_URL_REGEX = /^url\(#[-a-zA-Z0-9_]+\)$/;
const LOCAL_FRAGMENT_REGEX = /^#[-a-zA-Z0-9_]+$/;

export interface SvgSanitizerWarning {
  code: "SVG_STRIPPED_TAG" | "SVG_STRIPPED_ATTR";
  tag?: string;
  attr?: string;
  message: string;
}

export interface SanitizeSvgOptions {
  targetDimensions?: { width: number; height: number };
  maxBytes?: number;
  maxElements?: number;
  maxDepth?: number;
}

export type SanitizeSvgResult =
  | {
      ok: true;
      svg: string;
      elementCount: number;
      drawableCount: number;
      rawBytes: number;
      width: number;
      height: number;
      warnings: SvgSanitizerWarning[];
    }
  | {
      ok: false;
      code:
        | "SVG_SCRIPT_TAG"
        | "SVG_FOREIGN_OBJECT"
        | "SVG_EVENT_HANDLER"
        | "SVG_EXTERNAL_REF"
        | "SVG_DOCTYPE"
        | "SVG_DEPTH_EXCEEDED"
        | "SVG_SIZE_EXCEEDED"
        | "SVG_ELEMENT_LIMIT"
        | "SVG_MISSING_DIMENSIONS"
        | "SVG_MALFORMED";
      reason: string;
    };

function parsePositiveNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.endsWith("%")) return null;
  const match = trimmed.match(/^([0-9]+(?:\.[0-9]+)?)(?:px)?$/i);
  if (!match?.[1]) return null;
  const num = Number.parseFloat(match[1]);
  return Number.isFinite(num) && num > 0 ? Math.round(num) : null;
}

function parseViewBoxDimensions(raw: string | undefined): { width: number; height: number } | null {
  if (!raw) return null;
  const parts = raw
    .trim()
    .split(/[\s,]+/)
    .map((p) => Number.parseFloat(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const width = parts[2] ?? 0;
  const height = parts[3] ?? 0;
  if (width <= 0 || height <= 0) return null;
  return { width: Math.round(width), height: Math.round(height) };
}

type OrderedNode = Record<string, unknown>;

interface RejectError {
  code:
    | "SVG_SCRIPT_TAG"
    | "SVG_FOREIGN_OBJECT"
    | "SVG_EVENT_HANDLER"
    | "SVG_EXTERNAL_REF"
    | "SVG_DEPTH_EXCEEDED";
  reason: string;
}

function sanitizeNodeList(
  nodes: OrderedNode[],
  depth: number,
  maxDepth: number,
  counters: { elements: number; drawables: number },
  warnings: SvgSanitizerWarning[],
): { nodes: OrderedNode[]; error?: RejectError } {
  if (depth > maxDepth) {
    return {
      nodes: [],
      error: {
        code: "SVG_DEPTH_EXCEEDED",
        reason: `SVG XML nesting depth exceeds MAX_SVG_DEPTH (${maxDepth}).`,
      },
    };
  }

  const out: OrderedNode[] = [];

  for (const node of nodes) {
    const keys = Object.keys(node).filter((k) => k !== ":@");
    const tag = keys[0];
    if (!tag || tag === "#text" || tag === "?xml" || tag === "#comment") {
      continue;
    }

    const lowerTag = tag.toLowerCase();
    if (lowerTag === "script") {
      return {
        nodes: [],
        error: { code: "SVG_SCRIPT_TAG", reason: "Disallowed <script> element in SVG." },
      };
    }
    if (lowerTag === "foreignobject") {
      return {
        nodes: [],
        error: {
          code: "SVG_FOREIGN_OBJECT",
          reason: "Disallowed <foreignObject> element in SVG.",
        },
      };
    }

    if (!ALLOWED_TAGS.has(tag)) {
      warnings.push({
        code: "SVG_STRIPPED_TAG",
        tag,
        message: `Stripped non-rendering or disallowed tag <${tag}>.`,
      });
      continue;
    }

    counters.elements++;
    if (DRAWABLE_TAGS.has(tag)) counters.drawables++;

    const rawAttrs = (node[":@"] as Record<string, unknown> | undefined) ?? {};
    const cleanAttrs: Record<string, string> = {};
    for (const [rawKey, rawVal] of Object.entries(rawAttrs)) {
      if (!rawKey.startsWith("@_")) continue;
      const attrName = rawKey.slice(2);
      const lowerAttr = attrName.toLowerCase();
      const strVal = String(rawVal);

      if (lowerAttr.startsWith("on")) {
        return {
          nodes: [],
          error: {
            code: "SVG_EVENT_HANDLER",
            reason: `Disallowed event handler attribute "${attrName}" on <${tag}>.`,
          },
        };
      }
      if (/javascript:/i.test(strVal)) {
        return {
          nodes: [],
          error: {
            code: "SVG_EXTERNAL_REF",
            reason: `Disallowed javascript: URL in "${attrName}" on <${tag}>.`,
          },
        };
      }
      if (lowerAttr === "href" || lowerAttr === "xlink:href") {
        if (!LOCAL_FRAGMENT_REGEX.test(strVal.trim())) {
          return {
            nodes: [],
            error: {
              code: "SVG_EXTERNAL_REF",
              reason: `Disallowed external reference "${attrName}"="${strVal}" on <${tag}>.`,
            },
          };
        }
      }
      if (/url\s*\(/i.test(strVal) && !LOCAL_URL_REGEX.test(strVal.trim())) {
        return {
          nodes: [],
          error: {
            code: "SVG_EXTERNAL_REF",
            reason: `Disallowed external url() in "${attrName}" on <${tag}>.`,
          },
        };
      }
      if (lowerAttr === "style") {
        warnings.push({
          code: "SVG_STRIPPED_ATTR",
          tag,
          attr: attrName,
          message: `Stripped style attribute on <${tag}>.`,
        });
        continue;
      }
      if (!ALLOWED_ATTRS.has(attrName)) {
        warnings.push({
          code: "SVG_STRIPPED_ATTR",
          tag,
          attr: attrName,
          message: `Stripped disallowed attribute "${attrName}" on <${tag}>.`,
        });
        continue;
      }
      cleanAttrs[rawKey] = strVal;
    }

    const rawChildren = Array.isArray(node[tag]) ? (node[tag] as OrderedNode[]) : [];
    const childRes = sanitizeNodeList(rawChildren, depth + 1, maxDepth, counters, warnings);
    if (childRes.error) return childRes;

    const cleanNode: OrderedNode = { [tag]: childRes.nodes };
    if (Object.keys(cleanAttrs).length > 0) cleanNode[":@"] = cleanAttrs;
    out.push(cleanNode);
  }

  return { nodes: out };
}

export function sanitizeSvg(rawSvg: string, options: SanitizeSvgOptions = {}): SanitizeSvgResult {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SVG_BYTES;
  const maxElements = options.maxElements ?? DEFAULT_MAX_SVG_ELEMENTS;
  const maxDepth = options.maxDepth ?? MAX_SVG_DEPTH;

  const rawBytes = Buffer.byteLength(rawSvg, "utf8");
  if (rawBytes > maxBytes) {
    return {
      ok: false,
      code: "SVG_SIZE_EXCEEDED",
      reason: `SVG exceeds ${maxBytes} byte limit (${rawBytes} bytes).`,
    };
  }

  // Explicit DOCTYPE / entity declaration rejection before parsing
  if (/<!DOCTYPE\b/i.test(rawSvg) || /<!ENTITY\b/i.test(rawSvg)) {
    return {
      ok: false,
      code: "SVG_DOCTYPE",
      reason: "Disallowed <!DOCTYPE or <!ENTITY declaration in SVG.",
    };
  }

  const trimmed = rawSvg.trim();
  let parsed: OrderedNode[];
  try {
    const parser = new XMLParser({
      preserveOrder: true,
      ignoreAttributes: false,
      attributeNamePrefix: "@_",
      processEntities: false,
    });
    parsed = parser.parse(trimmed) as OrderedNode[];
  } catch (err) {
    return {
      ok: false,
      code: "SVG_MALFORMED",
      reason: `Malformed SVG XML: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { ok: false, code: "SVG_MALFORMED", reason: "Empty SVG document." };
  }

  const counters = { elements: 0, drawables: 0 };
  const warnings: SvgSanitizerWarning[] = [];
  const res = sanitizeNodeList(parsed, 0, maxDepth, counters, warnings);
  if (res.error) {
    return { ok: false, code: res.error.code, reason: res.error.reason };
  }

  const svgRoot = res.nodes.find((n) => Object.prototype.hasOwnProperty.call(n, "svg"));
  if (!svgRoot) {
    return { ok: false, code: "SVG_MALFORMED", reason: "Missing root <svg> element." };
  }
  if (counters.elements > maxElements) {
    return {
      ok: false,
      code: "SVG_ELEMENT_LIMIT",
      reason: `SVG exceeds ${maxElements} elements (${counters.elements}).`,
    };
  }
  if (counters.drawables === 0) {
    return {
      ok: false,
      code: "SVG_MALFORMED",
      reason: "SVG contains 0 drawable elements after sanitization.",
    };
  }

  const rootAttrs = (svgRoot[":@"] as Record<string, string> | undefined) ?? {};
  let finalWidth: number;
  let finalHeight: number;
  let finalViewBox: string;

  if (options.targetDimensions) {
    finalWidth = Math.round(options.targetDimensions.width);
    finalHeight = Math.round(options.targetDimensions.height);
    const existingVb = parseViewBoxDimensions(rootAttrs["@_viewBox"]);
    finalViewBox = existingVb
      ? (rootAttrs["@_viewBox"] as string).trim()
      : `0 0 ${finalWidth} ${finalHeight}`;
  } else {
    const attrW = parsePositiveNumber(rootAttrs["@_width"]);
    const attrH = parsePositiveNumber(rootAttrs["@_height"]);
    const vbDims = parseViewBoxDimensions(rootAttrs["@_viewBox"]);

    if (attrW && attrH) {
      finalWidth = attrW;
      finalHeight = attrH;
      finalViewBox = vbDims
        ? (rootAttrs["@_viewBox"] as string).trim()
        : `0 0 ${finalWidth} ${finalHeight}`;
    } else if (vbDims) {
      finalWidth = vbDims.width;
      finalHeight = vbDims.height;
      finalViewBox = (rootAttrs["@_viewBox"] as string).trim();
    } else {
      return {
        ok: false,
        code: "SVG_MISSING_DIMENSIONS",
        reason: "SVG is missing numeric width/height or viewBox.",
      };
    }
  }

  svgRoot[":@"] = {
    ...rootAttrs,
    "@_xmlns": "http://www.w3.org/2000/svg",
    "@_width": String(finalWidth),
    "@_height": String(finalHeight),
    "@_viewBox": finalViewBox,
  };

  const builder = new XMLBuilder({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    suppressEmptyNode: true,
  });

  const built = String(builder.build([svgRoot])).trim();
  if (Buffer.byteLength(built, "utf8") > maxBytes) {
    return {
      ok: false,
      code: "SVG_SIZE_EXCEEDED",
      reason: `Sanitized SVG exceeds ${maxBytes} byte limit.`,
    };
  }

  return {
    ok: true,
    svg: built,
    elementCount: counters.elements,
    drawableCount: counters.drawables,
    rawBytes,
    width: finalWidth,
    height: finalHeight,
    warnings,
  };
}
