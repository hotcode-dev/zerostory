import type { ResultCardPayload } from "@zerostory/engine";
import type { AvatarAgeStage, AvatarMood } from "@zerostory/schema";

export type AvatarCardSource =
  | { kind: "svg"; svg: string }
  | { kind: "image"; url: string; pixelated: boolean };

export function resolveAvatarPackEntryPath(
  entries: Record<string, { path: string }>,
  ageStage: AvatarAgeStage,
  mood: AvatarMood,
): string | null {
  return (
    entries[`${ageStage}_${mood}`]?.path ??
    entries[mood]?.path ??
    entries[ageStage]?.path ??
    entries.default?.path ??
    null
  );
}

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1350;
const SCENE_BAND_HEIGHT = 540;
const DIVIDER_HEIGHT = 3;
const DEFAULT_SURFACE_HEX = "#0B132B";
const MAX_SURFACE_LUMINANCE = 0.12;
const FONT_STACK =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Sarabun", "Thonburi", "Noto Sans Thai", sans-serif';

interface SegmenterLike {
  segment(input: string): Iterable<{ segment: string }>;
}

interface IntlWithSegmenter {
  Segmenter?: new (locale: string, options: { granularity: "word" | "grapheme" }) => SegmenterLike;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = hex.trim().match(/^#([0-9a-fA-F]{6})$/);
  if (!match?.[1]) return null;
  const n = Number.parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHexRgb(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (v: number) => clamp(v).toString(16).padStart(2, "0");
  return `#${hex(r)}${hex(g)}${hex(b)}`.toUpperCase();
}

function relativeLuminance(r: number, g: number, b: number): number {
  const linearize = (channel: number) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function contrastRatio(lumA: number, lumB: number): number {
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Normalizes palette[0] to a dark surface with WCAG relative luminance <= 0.12.
 * Defaults to #0B132B when palette is missing or invalid.
 */
export function normalizeCardSurface(palette?: readonly string[]): string {
  const candidate = palette?.[0];
  const rgb = candidate ? parseHexRgb(candidate) : null;
  if (!rgb) {
    return DEFAULT_SURFACE_HEX;
  }

  let [r, g, b] = rgb;
  let lum = relativeLuminance(r, g, b);
  let guard = 0;
  while (lum > MAX_SURFACE_LUMINANCE && guard < 24) {
    r *= 0.84;
    g *= 0.84;
    b *= 0.84;
    lum = relativeLuminance(r, g, b);
    guard++;
  }
  return toHexRgb(r, g, b);
}

/**
 * Selects #F8FAFC or #0B132B maximizing WCAG AA contrast (>= 4.5:1) against surfaceHex.
 */
export function selectReadableTextColor(surfaceHex: string): "#F8FAFC" | "#0B132B" {
  const rgb = parseHexRgb(surfaceHex) ?? [11, 19, 43];
  const bgLum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
  const lightLum = relativeLuminance(248, 250, 252);
  const darkLum = relativeLuminance(11, 19, 43);
  return contrastRatio(lightLum, bgLum) >= contrastRatio(darkLum, bgLum) ? "#F8FAFC" : "#0B132B";
}

/**
 * Truncates milestone lines to fit strictly before maxY, appending "…" when truncated.
 */
export function truncateMilestonesToHeight(
  lines: readonly string[],
  lineHeight: number,
  startY: number,
  maxY: number,
): string[] {
  if (lines.length === 0 || lineHeight <= 0 || startY > maxY) {
    return [];
  }
  const maxLines = Math.max(1, Math.floor((maxY - startY) / lineHeight) + 1);
  if (lines.length <= maxLines) {
    return [...lines];
  }
  const kept = lines.slice(0, maxLines);
  const lastIdx = kept.length - 1;
  const last = kept[lastIdx] ?? "";
  kept[lastIdx] = last.endsWith("…") ? last : `${last.replace(/[\s.]+$/, "")}…`;
  return kept;
}

function segmentText(text: string, locale: string, granularity: "word" | "grapheme"): string[] {
  const intlObj = Intl as unknown as IntlWithSegmenter;
  if (typeof intlObj.Segmenter === "function") {
    const segmenter = new intlObj.Segmenter(locale, { granularity });
    const out: string[] = [];
    for (const part of segmenter.segment(text)) {
      out.push(part.segment);
    }
    return out;
  }
  return granularity === "word" ? text.split(/(\s+)/) : Array.from(text);
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  locale: string,
): string[] {
  const lines: string[] = [];
  const paragraphs = text.split(/\r?\n/);

  for (const para of paragraphs) {
    if (para.trim() === "") {
      lines.push("");
      continue;
    }

    const words = segmentText(para, locale, "word");
    let current = "";

    for (const word of words) {
      const candidate = current + word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
        continue;
      }

      if (current.trim().length > 0) {
        lines.push(current.trimEnd());
        current = word.trimStart();
      } else {
        current = word;
      }

      if (ctx.measureText(current).width > maxWidth) {
        const graphemes = segmentText(current, locale, "grapheme");
        let chunk = "";
        for (const g of graphemes) {
          if (ctx.measureText(chunk + g).width > maxWidth && chunk.length > 0) {
            lines.push(chunk);
            chunk = g;
          } else {
            chunk += g;
          }
        }
        current = chunk;
      }
    }

    if (current.trim().length > 0) {
      lines.push(current.trimEnd());
    }
  }

  return lines;
}

async function drawSceneBand(
  ctx: CanvasRenderingContext2D,
  bgUrl: string,
  pixelated: boolean,
): Promise<void> {
  const response = await fetch(bgUrl);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} loading scene asset ${bgUrl}`);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = objectUrl;
    await img.decode();

    const srcW = img.naturalWidth || CARD_WIDTH;
    const srcH = img.naturalHeight || SCENE_BAND_HEIGHT;
    const targetAspect = CARD_WIDTH / SCENE_BAND_HEIGHT;
    const srcAspect = srcW / srcH;

    let sx = 0;
    let sy = 0;
    let sw = srcW;
    let sh = srcH;
    if (srcAspect > targetAspect) {
      sw = srcH * targetAspect;
      sx = (srcW - sw) / 2;
    } else if (srcAspect < targetAspect) {
      sh = srcW / targetAspect;
      sy = (srcH - sh) / 2;
    }

    ctx.save();
    ctx.imageSmoothingEnabled = !pixelated;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, CARD_WIDTH, SCENE_BAND_HEIGHT);
    ctx.restore();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function drawAvatarSlot(
  ctx: CanvasRenderingContext2D,
  source: AvatarCardSource,
  borderColor: string,
  surfaceColor: string,
): Promise<void> {
  const blob =
    source.kind === "svg"
      ? new Blob([source.svg], { type: "image/svg+xml;charset=utf-8" })
      : await fetch(source.url).then((res) => {
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} loading avatar asset ${source.url}`);
          }
          return res.blob();
        });

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = objectUrl;
    await img.decode();

    const x = 848;
    const y = 456;
    const size = 168;
    const cx = x + size / 2;
    const cy = y + size / 2;
    const r = size / 2;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = surfaceColor;
    ctx.fill();
    ctx.clip();

    ctx.imageSmoothingEnabled = source.kind === "image" ? !source.pixelated : true;
    ctx.drawImage(img, x, y, size, size);
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = borderColor;
    ctx.stroke();
    ctx.restore();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function renderResultCardPng(
  payload: ResultCardPayload,
  avatarSource?: AvatarCardSource,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  const surfaceColor = normalizeCardSurface(payload.palette);
  const fgColor = selectReadableTextColor(surfaceColor);
  const secondaryHighlight = payload.palette?.[1] ?? "#5BC0BE";
  const accentColor = payload.palette?.[2] ?? "#F4A261";
  const mutedColor = fgColor === "#F8FAFC" ? "#CBD5E1" : "#334155";

  // Top scene band backdrop
  ctx.fillStyle = "#050914";
  ctx.fillRect(0, 0, CARD_WIDTH, SCENE_BAND_HEIGHT);

  try {
    await drawSceneBand(ctx, payload.bgUrl, Boolean(payload.bgAsset?.pixelated));
  } catch (err) {
    console.error("[zerostory]", {
      assetKind: "card-scene",
      bgTag: payload.bgTag,
      locale: payload.locale,
      err,
    });
  }

  // Bottom solid typography band (zero scrim over scene art)
  ctx.fillStyle = surfaceColor;
  ctx.fillRect(0, SCENE_BAND_HEIGHT, CARD_WIDTH, CARD_HEIGHT - SCENE_BAND_HEIGHT);

  // 3px accent divider separating scene and typography bands
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, SCENE_BAND_HEIGHT, CARD_WIDTH, DIVIDER_HEIGHT);

  // Separate drawImage() pass for Milestone 2 avatar in reserved horizon slot (non-fatal fallback)
  if (avatarSource) {
    try {
      await drawAvatarSlot(ctx, avatarSource, accentColor, surfaceColor);
    } catch (err) {
      console.error("[zerostory]", {
        assetKind: "card-avatar",
        endingId: payload.endingId,
        locale: payload.locale,
        err,
      });
    }
  }

  const padX = 72;
  const contentWidth = CARD_WIDTH - padX * 2;
  // Constrain top row to x < 820, keeping Milestone 2's reserved horizon avatar slot (x >= 830) clear
  const topRowMaxWidth = 820 - padX;

  // Top typography row: Ending Category Badge + World Title
  const badgeText = payload.endingCategory.toUpperCase();
  ctx.font = `700 24px ${FONT_STACK}`;
  const badgeWidth = Math.min(topRowMaxWidth, ctx.measureText(badgeText).width + 36);
  const badgeY = SCENE_BAND_HEIGHT + 34;
  ctx.fillStyle = payload.endingCategory === "death" ? "#E76F51" : secondaryHighlight;
  ctx.fillRect(padX, badgeY, badgeWidth, 40);
  ctx.fillStyle = selectReadableTextColor(
    payload.endingCategory === "death" ? "#E76F51" : secondaryHighlight,
  );
  ctx.fillText(badgeText, padX + 18, badgeY + 28);

  const worldTitleX = padX + badgeWidth + 20;
  const remainingTopWidth = 820 - worldTitleX;
  if (remainingTopWidth > 120) {
    ctx.fillStyle = secondaryHighlight;
    ctx.font = `700 26px ${FONT_STACK}`;
    const titlePreview =
      wrapText(ctx, payload.worldTitle.toUpperCase(), remainingTopWidth, payload.locale)[0] ?? "";
    ctx.fillText(titlePreview, worldTitleX, badgeY + 29, remainingTopWidth);
  }

  // Optional Milestone 3 Identity Header Row (below category badge, clear of Milestone 2 avatar at x >= 830)
  let cursorY = SCENE_BAND_HEIGHT + 136;
  if (payload.persona) {
    const identityMaxWidth = avatarSource ? topRowMaxWidth : contentWidth;
    const identityBaselineY = SCENE_BAND_HEIGHT + 86 + 22;
    let idX = padX;

    ctx.fillStyle = fgColor;
    ctx.font = `700 28px ${FONT_STACK}`;
    const nameText =
      wrapText(ctx, payload.persona.displayName, identityMaxWidth, payload.locale)[0] ?? "";
    if (nameText) {
      ctx.fillText(nameText, idX, identityBaselineY, identityMaxWidth);
      idX += Math.min(identityMaxWidth, ctx.measureText(nameText).width) + 12;
    }

    const badgeMaxW = Math.min(220, Math.max(0, padX + identityMaxWidth - idX));
    const pillText = payload.persona.badge;
    ctx.font = `600 20px ${FONT_STACK}`;
    const pillW =
      pillText && badgeMaxW >= 72 ? Math.min(badgeMaxW, ctx.measureText(pillText).width + 24) : 0;

    const subtitleBudget = padX + identityMaxWidth - idX - (pillW > 0 ? pillW + 12 : 0);
    if (payload.persona.subtitle && subtitleBudget > 80) {
      ctx.fillStyle = mutedColor;
      ctx.font = `500 24px ${FONT_STACK}`;
      const subText =
        wrapText(ctx, `· ${payload.persona.subtitle}`, subtitleBudget, payload.locale)[0] ?? "";
      if (subText) {
        ctx.fillText(subText, idX, identityBaselineY, subtitleBudget);
        idX += Math.min(subtitleBudget, ctx.measureText(subText).width) + 12;
      }
    }

    if (pillW > 0 && pillText) {
      const pillY = SCENE_BAND_HEIGHT + 86;
      ctx.fillStyle = accentColor;
      ctx.fillRect(idX, pillY, pillW, 30);
      ctx.fillStyle = selectReadableTextColor(accentColor);
      ctx.font = `600 20px ${FONT_STACK}`;
      const clippedPill = wrapText(ctx, pillText, pillW - 24, payload.locale)[0] ?? pillText;
      ctx.fillText(clippedPill, idX + 12, pillY + 22, pillW - 24);
    }

    cursorY = SCENE_BAND_HEIGHT + 184;
  }

  // Ending Title (max 2 lines)
  ctx.fillStyle = fgColor;
  ctx.font = `800 58px ${FONT_STACK}`;
  const titleLines = wrapText(ctx, payload.endingTitle, contentWidth, payload.locale).slice(0, 2);
  for (const line of titleLines) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 72;
  }

  // Playstyle Archetype
  ctx.fillStyle = accentColor;
  ctx.font = `700 34px ${FONT_STACK}`;
  const archLine = wrapText(ctx, payload.archetypeTitle, contentWidth, payload.locale)[0] ?? "";
  if (archLine) {
    cursorY += 4;
    ctx.fillText(archLine, padX, cursorY);
    cursorY += 50;
  }

  // Localized Milestones (omitting endingEpilogue; strictly truncated before footer)
  const footerY = CARD_HEIGHT - 224;
  const milestonesCeiling = footerY - 26;
  if (payload.topMilestones.length > 0 && cursorY + 40 < milestonesCeiling) {
    cursorY += 16;
    ctx.fillStyle = secondaryHighlight;
    ctx.font = `700 24px ${FONT_STACK}`;
    ctx.fillText(payload.milestonesHeading, padX, cursorY);
    cursorY += 40;

    ctx.fillStyle = mutedColor;
    ctx.font = `400 28px ${FONT_STACK}`;
    const wrappedMilestones: string[] = [];
    for (const milestone of payload.topMilestones.slice(0, 3)) {
      const mLines = wrapText(ctx, `• ${milestone}`, contentWidth, payload.locale);
      wrappedMilestones.push(...mLines.slice(0, 2));
    }
    const visibleMilestones = truncateMilestonesToHeight(
      wrappedMilestones,
      38,
      cursorY,
      milestonesCeiling,
    );
    for (const line of visibleMilestones) {
      ctx.fillText(line, padX, cursorY);
      cursorY += 38;
    }
  }

  // Stats Footer Box
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(padX, footerY, contentWidth, 132);

  const statCount = Math.max(1, payload.stats.length);
  const colW = contentWidth / statCount;
  payload.stats.forEach((stat, index) => {
    const x = padX + index * colW + 24;
    ctx.fillStyle = mutedColor;
    ctx.font = `600 24px ${FONT_STACK}`;
    ctx.fillText(stat.label, x, footerY + 46);
    ctx.fillStyle = fgColor;
    ctx.font = `800 40px ${FONT_STACK}`;
    ctx.fillText(`${stat.value}/${stat.max}`, x, footerY + 100);
  });

  // Bottom localized metadata
  ctx.fillStyle = mutedColor;
  ctx.font = `600 24px ${FONT_STACK}`;
  ctx.fillText(`${payload.phaseLabel}  •  ZEROSTORY`, padX, CARD_HEIGHT - 44);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error("Canvas PNG encoding failed"));
      }
    }, "image/png");
  });

  return new File([blob], `zerostory-${payload.endingId}.png`, { type: "image/png" });
}

export function shareResultCard(file: File): void {
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string }) => Promise<void>;
  };

  if (typeof nav.canShare === "function" && typeof nav.share === "function") {
    try {
      if (nav.canShare({ files: [file] })) {
        void nav.share({ files: [file], title: file.name });
        return;
      }
    } catch {
      // Fall through to anchor download
    }
  }

  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
