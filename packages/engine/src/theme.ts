import type { ThemeTokens } from "@zerostory/schema";

export const ENGINE_SCHEMA_VERSION = 5 as const;

export const DEFAULT_THEME: ThemeTokens = {
  surface: "#F6F1E7",
  ink: "#1B1712",
  accent: "#9E3E16",
  secondary: "#1B5E63",
};

export interface ResolvedThemeTokens {
  surface: string;
  ink: string;
  accent: string;
  secondary: string;
  isDark: boolean;
  surfaceElevated: string;
  surfaceSunk: string;
  inkMuted: string;
  rule: string;
  cardSurface: string;
  statsBoxFill: string;
}

export interface ThemeContrastViolation {
  pair: "ink_on_surface" | "ink_on_cardSurface" | "accent_on_surface" | "secondary_on_surface";
  foreground: string;
  background: string;
  ratio: number;
  required: number;
}

export function parseHexRgb(hex: string): [number, number, number] | null {
  const match = hex.trim().match(/^#([0-9a-fA-F]{6})$/);
  if (!match?.[1]) return null;
  const n = Number.parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHexRgb(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (v: number) => clamp(v).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

export function relativeLuminance(r: number, g: number, b: number): number {
  const linearize = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function hexContrastRatio(hexA: string, hexB: string): number {
  const rgbA = parseHexRgb(hexA);
  const rgbB = parseHexRgb(hexB);
  if (!rgbA || !rgbB) return 1;
  return contrastRatio(
    relativeLuminance(rgbA[0], rgbA[1], rgbA[2]),
    relativeLuminance(rgbB[0], rgbB[1], rgbB[2]),
  );
}

export function selectReadableTextColor(surfaceHex: string): "#F8FAFC" | "#0B132B" {
  const rgb = parseHexRgb(surfaceHex) ?? [11, 19, 43];
  const bgLum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
  const lightLum = relativeLuminance(248, 250, 252);
  const darkLum = relativeLuminance(11, 19, 43);
  return contrastRatio(lightLum, bgLum) >= contrastRatio(darkLum, bgLum) ? "#F8FAFC" : "#0B132B";
}

function normalizeHex(hex: string, fallback: string): string {
  const rgb = parseHexRgb(hex);
  return rgb ? toHexRgb(rgb[0], rgb[1], rgb[2]) : fallback;
}

function mixHex(baseHex: string, targetHex: string, targetWeight: number): string {
  const a = parseHexRgb(baseHex) ?? [0, 0, 0];
  const b = parseHexRgb(targetHex) ?? [255, 255, 255];
  const w = Math.max(0, Math.min(1, targetWeight));
  return toHexRgb(a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w);
}

export function resolveThemeTokens(theme?: ThemeTokens): ResolvedThemeTokens {
  const src = theme ?? DEFAULT_THEME;
  const surface = normalizeHex(src.surface, DEFAULT_THEME.surface);
  const ink = normalizeHex(src.ink, DEFAULT_THEME.ink);
  const accent = normalizeHex(src.accent, DEFAULT_THEME.accent);
  const secondary = normalizeHex(src.secondary, DEFAULT_THEME.secondary);

  const surfaceRgb = parseHexRgb(surface) ?? [246, 241, 231];
  const isDark = relativeLuminance(surfaceRgb[0], surfaceRgb[1], surfaceRgb[2]) < 0.22;

  const surfaceElevated = isDark
    ? mixHex(surface, "#FFFFFF", 0.08)
    : mixHex(surface, "#FFFFFF", 0.55);
  const surfaceSunk = isDark ? mixHex(surface, "#000000", 0.24) : mixHex(surface, ink, 0.08);
  const inkMuted = isDark ? mixHex(ink, surface, 0.24) : mixHex(ink, surface, 0.3);
  const rule = isDark ? mixHex(surface, ink, 0.2) : mixHex(surface, ink, 0.16);
  const cardSurface = surface;
  const statsBoxFill = isDark ? mixHex(surface, "#FFFFFF", 0.09) : mixHex(surface, ink, 0.06);

  return {
    surface,
    ink,
    accent,
    secondary,
    isDark,
    surfaceElevated,
    surfaceSunk,
    inkMuted,
    rule,
    cardSurface,
    statsBoxFill,
  };
}

export function validateThemeContrast(theme: ResolvedThemeTokens): ThemeContrastViolation[] {
  const violations: ThemeContrastViolation[] = [];
  const checks: Array<{
    pair: ThemeContrastViolation["pair"];
    foreground: string;
    background: string;
    required: number;
  }> = [
    {
      pair: "ink_on_surface",
      foreground: theme.ink,
      background: theme.surface,
      required: 4.5,
    },
    {
      pair: "ink_on_cardSurface",
      foreground: theme.ink,
      background: theme.cardSurface,
      required: 4.5,
    },
    {
      pair: "accent_on_surface",
      foreground: theme.accent,
      background: theme.surface,
      required: 3.0,
    },
    {
      pair: "secondary_on_surface",
      foreground: theme.secondary,
      background: theme.surface,
      required: 3.0,
    },
  ];

  for (const c of checks) {
    const ratio = hexContrastRatio(c.foreground, c.background);
    if (ratio < c.required) {
      violations.push({
        pair: c.pair,
        foreground: c.foreground,
        background: c.background,
        ratio,
        required: c.required,
      });
    }
  }

  return violations;
}
