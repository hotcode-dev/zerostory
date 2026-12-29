export interface PreviewThemeTokens {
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

export const PREVIEW_THEME: PreviewThemeTokens = {
  surface: "#F6F1E7",
  ink: "#1B1712",
  accent: "#9E3E16",
  secondary: "#1B5E63",
  isDark: false,
  surfaceElevated: "#FCF9F3",
  surfaceSunk: "#ECE4D5",
  inkMuted: "#595046",
  rule: "#D7CCB8",
  cardSurface: "#FAF6EE",
  statsBoxFill: "#EFE8DA",
};

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = hex.trim().match(/^#([0-9a-fA-F]{6})$/);
  if (!match?.[1]) return null;
  const n = Number.parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0;
  return (
    0.2126 * channelLuminance(rgb[0]) +
    0.7152 * channelLuminance(rgb[1]) +
    0.0722 * channelLuminance(rgb[2])
  );
}

export function selectReadableTextColor(bgHex: string): "#FFFFFF" | "#111111" {
  const lum = relativeLuminance(bgHex);
  const whiteContrast = (1.0 + 0.05) / (lum + 0.05);
  const darkContrast = (lum + 0.05) / (0.0056 + 0.05);
  return whiteContrast >= darkContrast ? "#FFFFFF" : "#111111";
}
