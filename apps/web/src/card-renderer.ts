import type { ResultCardPayload } from "@zerostory/engine";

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

export function normalizeCardSurface(palette?: readonly string[]): string {
  const candidate = palette?.[0];
  const rgb = candidate ? parseHexRgb(candidate) : null;
  if (!rgb) return DEFAULT_SURFACE_HEX;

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

export function selectReadableTextColor(surfaceHex: string): "#F8FAFC" | "#0B132B" {
  const rgb = parseHexRgb(surfaceHex) ?? [11, 19, 43];
  const bgLum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
  const lightLum = relativeLuminance(248, 250, 252);
  const darkLum = relativeLuminance(11, 19, 43);
  return contrastRatio(lightLum, bgLum) >= contrastRatio(darkLum, bgLum) ? "#F8FAFC" : "#0B132B";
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
  await img.decode();
  return { img, objectUrl };
}

async function drawCharacterSlot(
  ctx: CanvasRenderingContext2D,
  source: CharacterCardSource,
  borderColor: string,
  surfaceColor: string,
): Promise<void> {
  const layers = Array.isArray(source) ? source : [source];
  if (layers.length === 0) return;

  const loaded = await Promise.all(layers.map((layer) => loadImageFromUrl(layer.url)));
  try {
    const cx = CHARACTER_X + CHARACTER_SIZE / 2;
    const cy = CHARACTER_Y + CHARACTER_SIZE / 2;
    const r = CHARACTER_SIZE / 2;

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
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.lineWidth = 4;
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
  payload: ResultCardPayload,
  characterSource?: CharacterCardSource,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  const surfaceColor = normalizeCardSurface(payload.palette);
  const fgColor = selectReadableTextColor(surfaceColor);
  const secondaryHighlight = payload.palette?.[1] ?? "#5BC0BE";
  const accentColor = payload.palette?.[2] ?? "#F4A261";
  const mutedColor = fgColor === "#F8FAFC" ? "#CBD5E1" : "#334155";

  ctx.fillStyle = surfaceColor;
  ctx.fillRect(0, 0, CARD_WIDTH, SCENE_STAGE_HEIGHT);

  const bgPixelated =
    payload.bgAsset?.kind === "image" ? Boolean(payload.bgAsset.pixelated) : false;
  try {
    await drawSceneStage(ctx, payload.bgUrl, surfaceColor, bgPixelated);
  } catch (err) {
    console.error("[zerostory]", { assetKind: "card-scene", bgTag: payload.bgTag, err });
  }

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

  // Badge + World Title row (clear of horizon avatar at x = 848)
  const badgeText = payload.endingCategory.toUpperCase();
  ctx.font = `700 24px ${FONT_STACK}`;
  const badgeWidth = Math.min(topRowMaxWidth, ctx.measureText(badgeText).width + 36);
  const badgeY = SCENE_STAGE_HEIGHT + 44;
  ctx.fillStyle = payload.endingCategory === "death" ? "#E76F51" : secondaryHighlight;
  ctx.fillRect(padX, badgeY, badgeWidth, 42);
  ctx.fillStyle = selectReadableTextColor(
    payload.endingCategory === "death" ? "#E76F51" : secondaryHighlight,
  );
  ctx.fillText(badgeText, padX + 18, badgeY + 29);

  const worldTitleX = padX + badgeWidth + 20;
  const remainingTopWidth = 820 - worldTitleX;
  if (remainingTopWidth > 120) {
    ctx.fillStyle = secondaryHighlight;
    ctx.font = `700 26px ${FONT_STACK}`;
    const titlePreview =
      wrapText(ctx, payload.worldTitle.toUpperCase(), remainingTopWidth, payload.locale)[0] ?? "";
    ctx.fillText(titlePreview, worldTitleX, badgeY + 30, remainingTopWidth);
  }

  // Persona header row
  let cursorY = SCENE_STAGE_HEIGHT + 148;
  if (payload.persona) {
    const idMaxW = characterSource ? topRowMaxWidth : contentWidth;
    const baseY = SCENE_STAGE_HEIGHT + 108 + 20;
    let idX = padX;
    ctx.fillStyle = fgColor;
    ctx.font = `700 30px ${FONT_STACK}`;
    const nameText = wrapText(ctx, payload.persona.displayName, idMaxW, payload.locale)[0] ?? "";
    if (nameText) {
      ctx.fillText(nameText, idX, baseY, idMaxW);
      idX += Math.min(idMaxW, ctx.measureText(nameText).width) + 12;
    }
    const subBudget = padX + idMaxW - idX;
    if (payload.persona.subtitle && subBudget > 80) {
      ctx.fillStyle = mutedColor;
      ctx.font = `500 24px ${FONT_STACK}`;
      const subText =
        wrapText(ctx, `· ${payload.persona.subtitle}`, subBudget, payload.locale)[0] ?? "";
      if (subText) ctx.fillText(subText, idX, baseY, subBudget);
    }
    cursorY = SCENE_STAGE_HEIGHT + 216;
  }

  // Ending Title
  ctx.fillStyle = fgColor;
  ctx.font = `800 60px ${FONT_STACK}`;
  const titleLines = wrapText(ctx, payload.endingTitle, contentWidth, payload.locale).slice(0, 2);
  for (const line of titleLines) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 74;
  }

  // Archetype
  ctx.fillStyle = accentColor;
  ctx.font = `700 36px ${FONT_STACK}`;
  const archLine = wrapText(ctx, payload.archetypeTitle, contentWidth, payload.locale)[0] ?? "";
  if (archLine) {
    cursorY += 6;
    ctx.fillText(archLine, padX, cursorY);
    cursorY += 54;
  }

  // Milestones
  const footerY = CARD_HEIGHT - 248;
  const milestonesCeiling = footerY - 30;
  if (payload.topMilestones.length > 0 && cursorY + 40 < milestonesCeiling) {
    cursorY += 16;
    ctx.fillStyle = secondaryHighlight;
    ctx.font = `700 26px ${FONT_STACK}`;
    ctx.fillText(payload.milestonesHeading, padX, cursorY);
    cursorY += 44;

    ctx.fillStyle = mutedColor;
    ctx.font = `400 30px ${FONT_STACK}`;
    const wrapped: string[] = [];
    for (const m of payload.topMilestones.slice(0, 3)) {
      wrapped.push(...wrapText(ctx, `• ${m}`, contentWidth, payload.locale).slice(0, 2));
    }
    for (const line of truncateMilestonesToHeight(wrapped, 42, cursorY, milestonesCeiling)) {
      ctx.fillText(line, padX, cursorY);
      cursorY += 42;
    }
  }

  // Stats Footer Box
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(padX, footerY, contentWidth, 144);
  const statCount = Math.max(1, payload.stats.length);
  const colW = contentWidth / statCount;
  payload.stats.forEach((stat, index) => {
    const x = padX + index * colW + 24;
    ctx.fillStyle = mutedColor;
    ctx.font = `600 24px ${FONT_STACK}`;
    ctx.fillText(stat.label, x, footerY + 48);
    ctx.fillStyle = fgColor;
    ctx.font = `800 44px ${FONT_STACK}`;
    const valueText = stat.max !== undefined ? `${stat.value}/${stat.max}` : String(stat.value);
    ctx.fillText(valueText, x, footerY + 108);
  });

  // Metadata line
  ctx.fillStyle = mutedColor;
  ctx.font = `600 24px ${FONT_STACK}`;
  ctx.fillText(`${payload.phaseLabel}  •  ZEROSTORY`, padX, CARD_HEIGHT - 48);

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
