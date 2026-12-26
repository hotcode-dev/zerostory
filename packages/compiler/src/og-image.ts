import { deflateSync } from "node:zlib";
import { resolveThemeTokens } from "@zerostory/engine";
import type { ThemeTokens } from "@zerostory/schema";

const OG_WIDTH = 1200;
const OG_HEIGHT = 630;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (CRC_TABLE[(c ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  out.set(data, 8);
  const crc = crc32(out.subarray(4, 8 + data.length));
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return [244, 239, 228];
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.max(0, Math.min(255, Math.round(a + (b - a) * t)));
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [lerpChannel(a[0], b[0], t), lerpChannel(a[1], b[1], t), lerpChannel(a[2], b[2], t)];
}

// Crisp 5x7 uppercase bitmap font for deterministic world-title poster rendering
const FONT_5X7: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01110"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["01110", "10000", "11110", "10001", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

/**
 * Generates a deterministic, zero-dependency 1200x630 PNG social card
 * using the world's resolved theme palette, slug, and metadata.
 */
export function generateOgImagePng(options: {
  slug: string;
  title: string;
  theme?: ThemeTokens;
}): Buffer {
  const resolved = resolveThemeTokens(options.theme);
  const surface = parseHexRgb(resolved.surface);
  const elevated = parseHexRgb(resolved.surfaceElevated);
  const sunk = parseHexRgb(resolved.surfaceSunk);
  const ink = parseHexRgb(resolved.ink);
  const accent = parseHexRgb(resolved.accent);
  const secondary = parseHexRgb(resolved.secondary);
  const rule = parseHexRgb(resolved.rule);

  const stride = OG_WIDTH * 3 + 1;
  const raw = Buffer.alloc(stride * OG_HEIGHT);

  const setPixel = (x: number, y: number, rgb: [number, number, number]) => {
    if (x < 0 || y < 0 || x >= OG_WIDTH || y >= OG_HEIGHT) return;
    const idx = y * stride + 1 + x * 3;
    raw[idx] = rgb[0];
    raw[idx + 1] = rgb[1];
    raw[idx + 2] = rgb[2];
  };

  const fillRect = (x: number, y: number, w: number, h: number, rgb: [number, number, number]) => {
    const x0 = Math.max(0, Math.trunc(x));
    const y0 = Math.max(0, Math.trunc(y));
    const x1 = Math.min(OG_WIDTH, Math.trunc(x + w));
    const y1 = Math.min(OG_HEIGHT, Math.trunc(y + h));
    for (let py = y0; py < y1; py++) {
      let idx = py * stride + 1 + x0 * 3;
      for (let px = x0; px < x1; px++) {
        raw[idx] = rgb[0];
        raw[idx + 1] = rgb[1];
        raw[idx + 2] = rgb[2];
        idx += 3;
      }
    }
  };

  // Subtle vertical atmospheric surface gradient
  for (let y = 0; y < OG_HEIGHT; y++) {
    raw[y * stride] = 0; // PNG filter type 0 (None)
    const rowRgb = mixRgb(surface, sunk, (y / OG_HEIGHT) * 0.45);
    let idx = y * stride + 1;
    for (let x = 0; x < OG_WIDTH; x++) {
      raw[idx] = rowRgb[0];
      raw[idx + 1] = rowRgb[1];
      raw[idx + 2] = rowRgb[2];
      idx += 3;
    }
  }

  // Editorial poster inner card & double rule frame
  fillRect(48, 48, OG_WIDTH - 96, OG_HEIGHT - 96, elevated);
  fillRect(48, 48, OG_WIDTH - 96, 8, accent);
  fillRect(48, OG_HEIGHT - 56, OG_WIDTH - 96, 4, secondary);
  fillRect(48, 48, 2, OG_HEIGHT - 96, rule);
  fillRect(OG_WIDTH - 50, 48, 2, OG_HEIGHT - 96, rule);

  // Right-side architectural emblem (concentric compass rings & cardinal ticks)
  const cx = 960;
  const cy = 315;
  for (let y = cy - 165; y <= cy + 165; y++) {
    for (let x = cx - 165; x <= cx + 165; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= 152 && dist >= 142) {
        setPixel(x, y, accent);
      } else if (dist <= 116 && dist >= 111) {
        setPixel(x, y, secondary);
      } else if (dist <= 78 && dist >= 75) {
        setPixel(x, y, rule);
      } else if (dist <= 28) {
        setPixel(x, y, dist <= 16 ? accent : secondary);
      } else if (Math.abs(dx) <= 2 && Math.abs(dy) <= 136 && Math.abs(dy) >= 40) {
        setPixel(x, y, rule);
      } else if (Math.abs(dy) <= 2 && Math.abs(dx) <= 136 && Math.abs(dx) >= 40) {
        setPixel(x, y, rule);
      }
    }
  }

  const drawText = (
    text: string,
    startX: number,
    startY: number,
    scale: number,
    rgb: [number, number, number],
  ) => {
    let cursorX = startX;
    for (const ch of text.toUpperCase()) {
      const glyph = FONT_5X7[ch] ?? FONT_5X7[" "];
      if (!glyph) continue;
      for (let row = 0; row < glyph.length; row++) {
        const line = glyph[row] ?? "";
        for (let col = 0; col < line.length; col++) {
          if (line[col] === "1") {
            fillRect(cursorX + col * scale, startY + row * scale, scale, scale, rgb);
          }
        }
      }
      cursorX += 6 * scale;
    }
  };

  // Top badge ribbon
  fillRect(104, 118, 224, 42, accent);
  drawText("ZEROSTORY", 122, 129, 3, elevated);

  // Main slug / ASCII title block (capped at 16 chars to stay strictly clear of compass ring at x = 808)
  const asciiTitle = options.title
    .replace(/[^A-Za-z0-9 .:-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const hasEnoughLatinLetters = /[A-Za-z].*[A-Za-z].*[A-Za-z]/.test(asciiTitle);
  const displayHeadline = (hasEnoughLatinLetters ? asciiTitle : options.slug.replaceAll("-", " "))
    .slice(0, 16)
    .toUpperCase();
  drawText(displayHeadline, 104, 226, 7, ink);

  // Accent divider bar
  fillRect(104, 304, 140, 6, secondary);

  // Subtitle slug + interactive tag
  drawText(options.slug.slice(0, 26), 104, 342, 4, secondary);
  drawText("INTERACTIVE WORLD PACK", 104, 410, 3, mixRgb(ink, surface, 0.42));

  // Bottom decorative three-bar palette swatch
  fillRect(104, 502, 84, 10, accent);
  fillRect(198, 502, 84, 10, secondary);
  fillRect(292, 502, 84, 10, ink);

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(OG_WIDTH, 0);
  ihdr.writeUInt32BE(OG_HEIGHT, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}
