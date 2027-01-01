import type { ArchivedRunView, EndingView, SessionView, StatView } from "@zerostory/engine";
import { formatEndingCategory, formatPhaseLabel, tPreview } from "./preview-i18n.ts";
import {
  PREVIEW_THEME,
  type PreviewThemeTokens,
  selectReadableTextColor,
} from "./preview-theme.ts";

export interface PreviewCardPayload {
  seed: number;
  seedPrefix: string;
  dailyDate?: string;
  dailyBadgeLabel?: string;
  worldTitle: string;
  endingId: string;
  endingCategory: EndingView["category"];
  endingCategoryLabel: string;
  endingTitle: string;
  archetypeTitle: string;
  topMilestones: string[];
  stamps: string[];
  stats: StatView[];
  age?: number;
  bgTag: string;
  bgUrl: string;
  bgPixelated: boolean;
  theme: PreviewThemeTokens;
  phaseLabel: string;
  milestonesHeading: string;
  locale: string;
  persona?: SessionView["persona"];
}

export function buildPreviewCardPayload(view: SessionView): PreviewCardPayload | null {
  if (!view.ending) return null;
  const stats = view.stats.filter((s) => s.displayMode === "bar" || s.displayMode === "value");
  return {
    seed: view.state.seed,
    seedPrefix: tPreview(view.locale, "ui.card.seedPrefix", "#"),
    ...(view.dailyDate
      ? {
          dailyDate: view.dailyDate,
          dailyBadgeLabel: tPreview(view.locale, "ui.daily.badge", "Daily"),
        }
      : {}),
    worldTitle: view.worldTitle,
    endingId: view.ending.id,
    endingCategory: view.ending.category,
    endingCategoryLabel: formatEndingCategory(view.locale, view.ending.category),
    endingTitle: view.ending.title,
    archetypeTitle:
      view.ending.archetype?.title ?? tPreview(view.locale, "ui.default_archetype", "Wanderer"),
    topMilestones: view.ending.topMilestones,
    stamps: [],
    stats,
    ...(view.age !== undefined ? { age: view.age } : {}),
    bgTag: view.ending.bgTag,
    bgUrl: view.ending.bgUrl,
    bgPixelated:
      view.ending.bgAsset?.kind === "image" ? Boolean(view.ending.bgAsset.pixelated) : false,
    theme: PREVIEW_THEME,
    phaseLabel: formatPhaseLabel(view),
    milestonesHeading: tPreview(view.locale, "ui.key_milestones", "Key Milestones"),
    locale: view.locale,
    persona: view.persona,
  };
}

/**
 * Adapt a projected past run (`ArchivedRunView`) into the shared card payload,
 * mirroring `buildPreviewCardPayload` field-for-field (including `stamps: []`)
 * so the single `renderResultCardPng` renderer serves live endings and Past
 * Runs with full parity. Purely additive: the live builder is untouched.
 */
export function buildArchivedRunCardPayload(run: ArchivedRunView): PreviewCardPayload {
  const stats = run.stats.filter((s) => s.displayMode === "bar" || s.displayMode === "value");
  return {
    seed: run.seed,
    seedPrefix: tPreview(run.locale, "ui.card.seedPrefix", "#"),
    ...(run.dailyDate
      ? {
          dailyDate: run.dailyDate,
          dailyBadgeLabel: tPreview(run.locale, "ui.daily.badge", "Daily"),
        }
      : {}),
    worldTitle: run.worldTitle,
    endingId: run.ending.id,
    endingCategory: run.ending.category,
    endingCategoryLabel: formatEndingCategory(run.locale, run.ending.category),
    endingTitle: run.ending.title,
    archetypeTitle:
      run.ending.archetype?.title ?? tPreview(run.locale, "ui.default_archetype", "Wanderer"),
    topMilestones: run.ending.topMilestones,
    stamps: [],
    stats,
    ...(run.age !== undefined ? { age: run.age } : {}),
    bgTag: run.ending.bgTag,
    bgUrl: run.ending.bgUrl,
    bgPixelated:
      run.ending.bgAsset?.kind === "image" ? Boolean(run.ending.bgAsset.pixelated) : false,
    theme: PREVIEW_THEME,
    phaseLabel: formatPhaseLabel(run),
    milestonesHeading: tPreview(run.locale, "ui.key_milestones", "Key Milestones"),
    locale: run.locale,
    persona: run.persona,
  };
}

export interface CharacterCardLayer {
  url: string;
  pixelated: boolean;
  x?: number;
  y?: number;
  canvasWidth?: number;
  canvasHeight?: number;
}

export type CharacterCardSource = CharacterCardLayer | CharacterCardLayer[];

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1920;
const SCENE_STAGE_HEIGHT = 1080;
const DIVIDER_HEIGHT = 4;
const CHARACTER_SIZE = 168;
const CHARACTER_X = 848;
const CHARACTER_Y = 996;
const FONT_STACK =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Sarabun", "Thonburi", "Noto Sans Thai", sans-serif';

interface SegmenterLike {
  segment(input: string): Iterable<{ segment: string }>;
}

interface IntlWithSegmenter {
  Segmenter?: new (locale: string, options: { granularity: "word" | "grapheme" }) => SegmenterLike;
}

export function truncateMilestonesToHeight(
  lines: readonly string[],
  lineHeight: number,
  startY: number,
  maxY: number,
): string[] {
  if (lines.length === 0 || lineHeight <= 0 || startY > maxY) return [];
  const maxLines = Math.max(1, Math.floor((maxY - startY) / lineHeight) + 1);
  if (lines.length <= maxLines) return [...lines];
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
    for (const part of segmenter.segment(text)) out.push(part.segment);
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
  for (const para of text.split(/\r?\n/)) {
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
    if (current.trim().length > 0) lines.push(current.trimEnd());
  }
  return lines;
}

async function drawSceneStage(
  ctx: CanvasRenderingContext2D,
  bgUrl: string,
  surfaceColor: string,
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
    const srcH = img.naturalHeight || SCENE_STAGE_HEIGHT;
    const scale = Math.min(CARD_WIDTH / srcW, SCENE_STAGE_HEIGHT / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const dx = (CARD_WIDTH - drawW) / 2;
    const dy = (SCENE_STAGE_HEIGHT - drawH) / 2;

    ctx.fillStyle = surfaceColor;
    ctx.fillRect(0, 0, CARD_WIDTH, SCENE_STAGE_HEIGHT);

    ctx.save();
    ctx.imageSmoothingEnabled = !pixelated;
    ctx.drawImage(img, 0, 0, srcW, srcH, dx, dy, drawW, drawH);
    ctx.restore();
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function loadImageFromUrl(
  url: string,
): Promise<{ img: HTMLImageElement; objectUrl: string }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} loading character asset ${url}`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const img = new Image();
  img.src = objectUrl;
  try {
    await img.decode();
    return { img, objectUrl };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

async function drawCharacterSlot(
  ctx: CanvasRenderingContext2D,
  source: CharacterCardSource,
  borderColor: string,
  surfaceColor: string,
): Promise<void> {
  const layers = Array.isArray(source) ? source : [source];
  if (layers.length === 0) return;

  const settled = await Promise.allSettled(layers.map((layer) => loadImageFromUrl(layer.url)));
  const loaded: Array<{ img: HTMLImageElement; objectUrl: string }> = [];
  let firstError: unknown = null;
  for (const res of settled) {
    if (res.status === "fulfilled") {
      loaded.push(res.value);
    } else if (firstError === null) {
      firstError = res.reason;
    }
  }
  try {
    if (firstError !== null) {
      throw firstError;
    }
    const cx = CHARACTER_X + CHARACTER_SIZE / 2;
    const cy = CHARACTER_Y + CHARACTER_SIZE / 2;
    const r = CHARACTER_SIZE / 2;

    // Soft elevated shadow ring behind circular portrait badge
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = surfaceColor;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = surfaceColor;
    ctx.fill();
    ctx.clip();

    for (let i = 0; i < layers.length; i++) {
      const layer = layers[i];
      const item = loaded[i];
      if (!layer || !item) continue;
      ctx.imageSmoothingEnabled = !layer.pixelated;
      const scaleX = layer.canvasWidth ? CHARACTER_SIZE / layer.canvasWidth : 1;
      const scaleY = layer.canvasHeight ? CHARACTER_SIZE / layer.canvasHeight : 1;
      const dx = CHARACTER_X + (layer.x ?? 0) * scaleX;
      const dy = CHARACTER_Y + (layer.y ?? 0) * scaleY;
      ctx.drawImage(item.img, dx, dy, CHARACTER_SIZE, CHARACTER_SIZE);
    }
    ctx.restore();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = borderColor;
    ctx.stroke();
    ctx.restore();
  } finally {
    for (const item of loaded) {
      URL.revokeObjectURL(item.objectUrl);
    }
  }
}

export async function renderResultCardPng(
  payload: PreviewCardPayload,
  characterSource?: CharacterCardSource,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  const surfaceColor = payload.theme.cardSurface;
  const fgColor = payload.theme.ink;
  const secondaryHighlight = payload.theme.secondary;
  const accentColor = payload.theme.accent;
  const mutedColor = payload.theme.inkMuted;

  ctx.fillStyle = surfaceColor;
  ctx.fillRect(0, 0, CARD_WIDTH, SCENE_STAGE_HEIGHT);

  const bgPixelated = payload.bgPixelated;
  try {
    await drawSceneStage(ctx, payload.bgUrl, surfaceColor, bgPixelated);
  } catch (err) {
    console.error("[zerostory]", { assetKind: "card-scene", bgTag: payload.bgTag, err });
  }

  // Subtle bottom stage vignette for clean horizon blend into card band
  const stageFade = ctx.createLinearGradient(0, SCENE_STAGE_HEIGHT - 96, 0, SCENE_STAGE_HEIGHT);
  stageFade.addColorStop(0, "rgba(0, 0, 0, 0)");
  stageFade.addColorStop(
    1,
    payload.theme.isDark ? "rgba(5, 10, 22, 0.52)" : "rgba(24, 18, 12, 0.24)",
  );
  ctx.fillStyle = stageFade;
  ctx.fillRect(0, SCENE_STAGE_HEIGHT - 96, CARD_WIDTH, 96);

  // Bottom solid typography band (840px: y = 1080..1920)
  ctx.fillStyle = surfaceColor;
  ctx.fillRect(0, SCENE_STAGE_HEIGHT, CARD_WIDTH, CARD_HEIGHT - SCENE_STAGE_HEIGHT);

  ctx.fillStyle = accentColor;
  ctx.fillRect(0, SCENE_STAGE_HEIGHT, CARD_WIDTH, DIVIDER_HEIGHT);

  if (characterSource) {
    try {
      await drawCharacterSlot(ctx, characterSource, accentColor, surfaceColor);
    } catch (err) {
      console.error("[zerostory]", {
        assetKind: "card-character",
        endingId: payload.endingId,
        err,
      });
    }
  }

  const padX = 72;
  const contentWidth = CARD_WIDTH - padX * 2;
  const topRowMaxWidth = 820 - padX;

  // Badge + optional Daily pill + World Title row (y = 1094..1130, clear of horizon avatar at x = 848)
  const badgeText = payload.endingCategoryLabel.toUpperCase();
  ctx.font = `700 22px ${FONT_STACK}`;
  const badgeWidth = Math.min(topRowMaxWidth, ctx.measureText(badgeText).width + 36);
  const badgeY = SCENE_STAGE_HEIGHT + 16;
  const badgeFill = payload.endingCategory === "death" ? "#C23B2B" : secondaryHighlight;
  ctx.fillStyle = badgeFill;
  drawRoundedRect(ctx, padX, badgeY, badgeWidth, 38, 19);
  ctx.fill();
  ctx.fillStyle = selectReadableTextColor(badgeFill);
  ctx.fillText(badgeText, padX + 18, badgeY + 26, badgeWidth - 36);

  let nextTopX = padX + badgeWidth + 14;
  if (payload.dailyDate) {
    const dailyText = `${(payload.dailyBadgeLabel ?? "DAILY").toUpperCase()} ${payload.dailyDate}`;
    ctx.font = `700 19px ${FONT_STACK}`;
    const dailyMaxW = Math.max(0, 820 - nextTopX);
    const dailyWidth = Math.min(dailyMaxW, ctx.measureText(dailyText).width + 28);
    if (dailyWidth >= 100) {
      ctx.fillStyle = accentColor;
      drawRoundedRect(ctx, nextTopX, badgeY, dailyWidth, 38, 19);
      ctx.fill();
      ctx.fillStyle = selectReadableTextColor(accentColor);
      ctx.fillText(dailyText, nextTopX + 14, badgeY + 25, dailyWidth - 28);
      nextTopX += dailyWidth + 14;
    }
  }

  const remainingTopWidth = 820 - nextTopX;
  if (remainingTopWidth > 110) {
    ctx.fillStyle = secondaryHighlight;
    ctx.font = `700 24px ${FONT_STACK}`;
    const titlePreview =
      wrapText(ctx, payload.worldTitle.toUpperCase(), remainingTopWidth, payload.locale)[0] ?? "";
    ctx.fillText(titlePreview, nextTopX, badgeY + 27, remainingTopWidth);
  }

  // Optional Result Card stamps row at y = 1140 (up to 3 stamps, strictly clear of avatar at x = 848)
  const stamps = payload.stamps.slice(0, 3);
  let nextBlockY = SCENE_STAGE_HEIGHT + 76;
  if (stamps.length > 0) {
    const stampY = 1140;
    const stampH = 42;
    const stampGap = 10;
    const maxStampRightX = 820;
    const totalStampBudget = maxStampRightX - padX;
    let stampX = padX;
    const stampFontPx = stamps.length >= 3 ? 18 : 20;
    ctx.font = `700 ${stampFontPx}px ${FONT_STACK}`;
    const rawWidths = stamps.map((s) => ctx.measureText(s).width + 26);
    const availBudget = totalStampBudget - stampGap * (stamps.length - 1);
    const rawSum = rawWidths.reduce((acc, w) => acc + w, 0);
    const pillWidths =
      rawSum <= availBudget
        ? rawWidths
        : rawWidths.map((w) => Math.floor((w / Math.max(1, rawSum)) * availBudget));
    for (let i = 0; i < stamps.length; i++) {
      const stamp = stamps[i];
      const remaining = maxStampRightX - stampX;
      const pillW = Math.min(remaining, pillWidths[i] ?? 0);
      if (!stamp || pillW < 60) break;
      ctx.fillStyle = payload.theme.statsBoxFill;
      drawRoundedRect(ctx, stampX, stampY, pillW, stampH, 21);
      ctx.fill();
      ctx.strokeStyle = payload.theme.rule;
      ctx.lineWidth = 2;
      drawRoundedRect(ctx, stampX, stampY, pillW, stampH, 21);
      ctx.stroke();
      ctx.fillStyle = accentColor;
      ctx.fillText(stamp, stampX + 13, stampY + 28, pillW - 26);
      stampX += pillW + stampGap;
    }
    nextBlockY = stampY + 58;
  }

  // Persona header row
  let cursorY = nextBlockY + 54;
  if (payload.persona) {
    const idMaxW = characterSource ? topRowMaxWidth : contentWidth;
    const baseY = nextBlockY + 26;
    let idX = padX;
    ctx.fillStyle = fgColor;
    ctx.font = `700 28px ${FONT_STACK}`;
    const nameText = wrapText(ctx, payload.persona.displayName, idMaxW, payload.locale)[0] ?? "";
    if (nameText) {
      ctx.fillText(nameText, idX, baseY, idMaxW);
      idX += Math.min(idMaxW, ctx.measureText(nameText).width) + 12;
    }
    const subBudget = padX + idMaxW - idX;
    if (payload.persona.subtitle && subBudget > 80) {
      ctx.fillStyle = mutedColor;
      ctx.font = `500 22px ${FONT_STACK}`;
      const subText =
        wrapText(ctx, `· ${payload.persona.subtitle}`, subBudget, payload.locale)[0] ?? "";
      if (subText) ctx.fillText(subText, idX, baseY, subBudget);
    }
    cursorY = baseY + 64;
  }

  // Ending Title
  ctx.fillStyle = fgColor;
  ctx.font = `800 54px ${FONT_STACK}`;
  const titleLines = wrapText(ctx, payload.endingTitle, contentWidth, payload.locale).slice(0, 2);
  for (const line of titleLines) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 68;
  }

  // Archetype
  ctx.fillStyle = accentColor;
  ctx.font = `700 34px ${FONT_STACK}`;
  const archLine = wrapText(ctx, payload.archetypeTitle, contentWidth, payload.locale)[0] ?? "";
  if (archLine) {
    cursorY += 6;
    ctx.fillText(archLine, padX, cursorY);
    cursorY += 48;
  }

  // Milestones (3 slots max, cleanly inside 1084..1860)
  const footerY = CARD_HEIGHT - 252;
  const milestonesCeiling = footerY - 26;
  if (payload.topMilestones.length > 0 && cursorY + 40 < milestonesCeiling) {
    cursorY += 10;
    ctx.fillStyle = secondaryHighlight;
    ctx.font = `700 24px ${FONT_STACK}`;
    ctx.fillText(payload.milestonesHeading, padX, cursorY);
    cursorY += 40;

    ctx.fillStyle = mutedColor;
    ctx.font = `500 27px ${FONT_STACK}`;
    const wrapped: string[] = [];
    for (const m of payload.topMilestones.slice(0, 3)) {
      wrapped.push(...wrapText(ctx, `• ${m}`, contentWidth, payload.locale).slice(0, 2));
    }
    for (const line of truncateMilestonesToHeight(wrapped, 40, cursorY, milestonesCeiling)) {
      ctx.fillText(line, padX, cursorY);
      cursorY += 40;
    }
  }

  // Stats Footer Box (displayMode-filtered: bar & value stats only)
  if (payload.stats.length > 0) {
    ctx.fillStyle = payload.theme.statsBoxFill;
    drawRoundedRect(ctx, padX, footerY, contentWidth, 148, 18);
    ctx.fill();
    ctx.strokeStyle = payload.theme.rule;
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, padX, footerY, contentWidth, 148, 18);
    ctx.stroke();

    const statCount = Math.max(1, payload.stats.length);
    const colW = contentWidth / statCount;
    payload.stats.forEach((stat, index) => {
      if (index > 0) {
        ctx.strokeStyle = payload.theme.rule;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(padX + index * colW, footerY + 26);
        ctx.lineTo(padX + index * colW, footerY + 122);
        ctx.stroke();
      }
      const x = padX + index * colW + 22;
      const labelMaxW = Math.max(40, colW - 36);
      ctx.fillStyle = mutedColor;
      ctx.font = `600 22px ${FONT_STACK}`;
      ctx.fillText(stat.label, x, footerY + 48, labelMaxW);
      ctx.fillStyle = fgColor;
      ctx.font = `800 40px ${FONT_STACK}`;
      const valueText =
        stat.max !== undefined
          ? `${stat.value}/${stat.max}`
          : stat.value.toLocaleString(payload.locale);
      ctx.fillText(valueText, x, footerY + 108, labelMaxW);
    });
  }

  // Metadata line (at y = 1864, strictly inside 1084..1868)
  ctx.fillStyle = mutedColor;
  ctx.font = `600 23px ${FONT_STACK}`;
  const footerLead =
    payload.age !== undefined
      ? payload.locale.toLowerCase().startsWith("th")
        ? `วัย ${payload.age} ปี`
        : `Age ${payload.age}`
      : payload.phaseLabel;
  ctx.fillText(
    `${footerLead}  •  ${payload.seedPrefix}${payload.seed}  •  ZEROSTORY`,
    padX,
    CARD_HEIGHT - 56,
    contentWidth,
  );

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((res) => {
      if (res) resolve(res);
      else reject(new Error("Canvas PNG encoding failed"));
    }, "image/png");
  });

  return new File([blob], `zerostory-${payload.endingId}.png`, { type: "image/png" });
}

let shareInFlight = false;

function downloadResultCard(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function shareResultCard(file: File): void {
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string }) => Promise<void>;
  };
  if (typeof nav.canShare === "function" && typeof nav.share === "function") {
    if (shareInFlight) {
      return;
    }
    try {
      if (nav.canShare({ files: [file] })) {
        shareInFlight = true;
        nav
          .share({ files: [file], title: file.name })
          .catch((err: unknown) => {
            const name = err instanceof Error ? err.name : "";
            if (name !== "AbortError") {
              downloadResultCard(file);
            }
          })
          .finally(() => {
            shareInFlight = false;
          });
        return;
      }
    } catch {
      shareInFlight = false;
      // Fall through to direct download
    }
  }
  downloadResultCard(file);
}
