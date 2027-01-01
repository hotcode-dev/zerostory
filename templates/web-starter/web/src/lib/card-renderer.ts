import type { ShareCardSnapshot } from "@zerostory/engine";
import { SITE_CONFIG } from "../config/site.ts";
import { t } from "../i18n/index.ts";

export type SocialCardFormat = "feed" | "story";

export interface CardLayer {
  url: string;
  pixelated: boolean;
  x?: number;
  y?: number;
  canvasWidth?: number;
  canvasHeight?: number;
}

export interface RenderCardOptions {
  format?: SocialCardFormat;
  characterLayers?: CardLayer[];
}

const FONT_STACK =
  'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans Thai", sans-serif';
const MONO_STACK = "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

interface CardSpec {
  width: number;
  height: number;
  heroTopY: number;
  fadeStartY: number;
  fadeEndY: number;
  padX: number;
  portraitSize: number;
  titlePx: number;
  titleLineH: number;
  bodyPx: number;
  bodyLineH: number;
  statsH: number;
  footerH: number;
}

const SPECS: Record<SocialCardFormat, CardSpec> = {
  feed: {
    width: 1080,
    height: 1350,
    heroTopY: -220,
    fadeStartY: 390,
    fadeEndY: 560,
    padX: 56,
    portraitSize: 140,
    titlePx: 44,
    titleLineH: 54,
    bodyPx: 23,
    bodyLineH: 32,
    statsH: 96,
    footerH: 58,
  },
  story: {
    width: 1080,
    height: 1920,
    heroTopY: -60,
    fadeStartY: 620,
    fadeEndY: 880,
    padX: 66,
    portraitSize: 168,
    titlePx: 54,
    titleLineH: 66,
    bodyPx: 28,
    bodyLineH: 40,
    statsH: 118,
    footerH: 68,
  },
};

function loadImage(url: string): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  locale: string,
): string[] {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return [];

  let segments: string[];
  const IntlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (
      loc: string,
      opts: { granularity: "word" },
    ) => { segment(s: string): Iterable<{ segment: string }> };
  };
  if (typeof IntlWithSegmenter.Segmenter === "function") {
    const segmenter = new IntlWithSegmenter.Segmenter(locale, { granularity: "word" });
    segments = Array.from(segmenter.segment(normalized), (s) => s.segment);
  } else {
    segments = normalized.split(/(\s+)/);
  }

  const lines: string[] = [];
  let line = "";
  for (const seg of segments) {
    const candidate = line + seg;
    if (ctx.measureText(candidate).width <= maxWidth || line.length === 0) {
      line = candidate;
    } else {
      lines.push(line.trimEnd());
      line = seg.trimStart();
    }
  }
  if (line.trim()) lines.push(line.trimEnd());
  return lines;
}

/**
 * Renders a 4:5 (1080×1350) or 9:16 (1080×1920) PNG social card from a
 * locale-live `ShareCardSnapshot` (works for BOTH live endings and Past Runs).
 */
export async function renderShareCardPng(
  snapshot: ShareCardSnapshot,
  options: RenderCardOptions = {},
): Promise<File> {
  const format: SocialCardFormat = options.format ?? "feed";
  const spec = SPECS[format];
  const theme = SITE_CONFIG.cardTheme;

  const canvas = document.createElement("canvas");
  canvas.width = spec.width;
  canvas.height = spec.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context unavailable");

  // Background surface
  ctx.fillStyle = theme.surface;
  ctx.fillRect(0, 0, spec.width, spec.height);

  // 1:1 Hero Scene Artwork with smooth bottom fade
  const heroImg = await loadImage(snapshot.ending.bgUrl);
  if (heroImg) {
    ctx.save();
    const pixelated =
      snapshot.ending.bgAsset?.kind === "image" && Boolean(snapshot.ending.bgAsset.pixelated);
    ctx.imageSmoothingEnabled = !pixelated;
    const size = spec.width;
    ctx.drawImage(heroImg, 0, spec.heroTopY, size, size);
    ctx.restore();
  }

  const fadeGrad = ctx.createLinearGradient(0, spec.fadeStartY, 0, spec.fadeEndY);
  fadeGrad.addColorStop(0, "rgba(0,0,0,0)");
  fadeGrad.addColorStop(0.55, `${theme.surface}cc`);
  fadeGrad.addColorStop(1, theme.surface);
  ctx.fillStyle = fadeGrad;
  ctx.fillRect(0, spec.fadeStartY, spec.width, spec.height - spec.fadeStartY);

  // Top Header Strip (World Title + Daily / Category pill)
  const contentW = spec.width - spec.padX * 2;
  ctx.save();
  const topScrim = ctx.createLinearGradient(0, 0, 0, 120);
  topScrim.addColorStop(0, "rgba(15,23,42,0.72)");
  topScrim.addColorStop(1, "rgba(15,23,42,0)");
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, spec.width, 120);

  ctx.fillStyle = "#ffffff";
  ctx.font = `800 24px ${FONT_STACK}`;
  ctx.fillText(snapshot.worldTitle, spec.padX, 54, contentW - 220);

  const badgeText = snapshot.dailyDate
    ? `${t(snapshot.locale, "dailyBadge")} · ${snapshot.dailyDate}`
    : t(snapshot.locale, `ending_${snapshot.ending.category}`);
  ctx.font = `700 20px ${FONT_STACK}`;
  const badgeW = Math.min(260, ctx.measureText(badgeText).width + 32);
  ctx.fillStyle = snapshot.ending.category === "death" ? "#b91c1c" : theme.accent;
  drawRoundedRect(ctx, spec.width - spec.padX - badgeW, 28, badgeW, 38, 19);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.fillText(badgeText, spec.width - spec.padX - badgeW / 2, 54, badgeW - 20);
  ctx.textAlign = "left";
  ctx.restore();

  // Optional Character Rig Portrait floating on right horizon
  const layers = options.characterLayers ?? [];
  if (layers.length > 0) {
    const loadedLayers = await Promise.all(
      layers.map(async (layer) => ({ layer, img: await loadImage(layer.url) })),
    );
    const valid = loadedLayers.filter((entry) => entry.img !== null);
    if (valid.length > 0) {
      const boxX = spec.width - spec.padX - spec.portraitSize;
      const boxY = spec.fadeEndY - spec.portraitSize + 24;
      ctx.save();
      ctx.fillStyle = theme.surface;
      drawRoundedRect(ctx, boxX, boxY, spec.portraitSize, spec.portraitSize, 22);
      ctx.fill();
      ctx.strokeStyle = theme.rule;
      ctx.lineWidth = 3;
      drawRoundedRect(ctx, boxX, boxY, spec.portraitSize, spec.portraitSize, 22);
      ctx.stroke();
      ctx.clip();

      for (const { layer, img } of valid) {
        if (!img) continue;
        ctx.imageSmoothingEnabled = !layer.pixelated;
        if (layer.canvasWidth && layer.canvasHeight) {
          const sx = spec.portraitSize / layer.canvasWidth;
          const sy = spec.portraitSize / layer.canvasHeight;
          ctx.drawImage(
            img,
            boxX + (layer.x ?? 0) * sx,
            boxY + (layer.y ?? 0) * sy,
            img.naturalWidth * sx,
            img.naturalHeight * sy,
          );
        } else {
          ctx.drawImage(img, boxX, boxY, spec.portraitSize, spec.portraitSize);
        }
      }
      ctx.restore();
    }
  }

  // Title, Persona, Archetype
  let cursorY = spec.fadeEndY + 24;
  const titleMaxW = layers.length > 0 ? contentW - spec.portraitSize - 24 : contentW;

  if (snapshot.persona) {
    ctx.fillStyle = theme.muted;
    ctx.font = `600 22px ${FONT_STACK}`;
    const personaLine = [snapshot.persona.displayName, snapshot.persona.job]
      .filter(Boolean)
      .join(" · ");
    ctx.fillText(personaLine, spec.padX, cursorY, titleMaxW);
    cursorY += 36;
  }

  ctx.fillStyle = theme.ink;
  ctx.font = `800 ${spec.titlePx}px ${FONT_STACK}`;
  const titleLines = wrapText(ctx, snapshot.ending.title, titleMaxW, snapshot.locale).slice(0, 2);
  for (const line of titleLines) {
    ctx.fillText(line, spec.padX, cursorY, titleMaxW);
    cursorY += spec.titleLineH;
  }

  if (snapshot.ending.archetype?.title) {
    ctx.fillStyle = theme.accent;
    ctx.font = `700 ${Math.round(spec.bodyPx * 1.15)}px ${FONT_STACK}`;
    ctx.fillText(snapshot.ending.archetype.title, spec.padX, cursorY + 4, contentW);
    cursorY += spec.bodyLineH + 10;
  }

  // Reserve bottom bands (Footer + Stats + Axes)
  const visibleStats = snapshot.stats
    .filter((s) => s.displayMode === "bar" || s.displayMode === "value")
    .slice(0, 4);
  const footerTopY = spec.height - spec.footerH;
  const statsY = visibleStats.length > 0 ? footerTopY - 18 - spec.statsH : footerTopY;
  const axesRows = Math.ceil(Math.min(4, snapshot.axes.length) / 2);
  const axesH = axesRows > 0 ? 34 + axesRows * (format === "feed" ? 58 : 74) : 0;
  const axesY = axesH > 0 ? statsY - 18 - axesH : statsY;

  // Epilogue quote
  const epilogue = snapshot.ending.epilogue.replace(/\s+/g, " ").trim();
  const msReserve =
    snapshot.ending.topMilestones.length > 0
      ? 40 + Math.min(3, snapshot.ending.topMilestones.length) * (spec.bodyLineH + 6)
      : 0;
  if (epilogue && cursorY + 40 < axesY - msReserve) {
    ctx.font = `500 ${spec.bodyPx}px ${FONT_STACK}`;
    const qLines = wrapText(ctx, epilogue, contentW - 20, snapshot.locale).slice(
      0,
      format === "feed" ? 2 : 3,
    );
    const barH = qLines.length * spec.bodyLineH;
    ctx.fillStyle = theme.accent;
    drawRoundedRect(ctx, spec.padX, cursorY, 4, barH, 2);
    ctx.fill();
    ctx.fillStyle = theme.muted;
    let qy = cursorY + spec.bodyPx;
    for (const qLine of qLines) {
      ctx.fillText(qLine, spec.padX + 18, qy, contentW - 20);
      qy += spec.bodyLineH;
    }
    cursorY += barH + 24;
  }

  // Key Milestones
  if (snapshot.ending.topMilestones.length > 0 && cursorY + 50 < axesY) {
    ctx.fillStyle = theme.secondary;
    ctx.font = `800 19px ${FONT_STACK}`;
    ctx.fillText(t(snapshot.locale, "keyMilestones").toUpperCase(), spec.padX, cursorY);
    cursorY += 32;

    for (let i = 0; i < Math.min(3, snapshot.ending.topMilestones.length); i++) {
      const ms = snapshot.ending.topMilestones[i];
      if (!ms || cursorY > axesY - 16) break;
      ctx.fillStyle = theme.accent;
      ctx.font = `700 ${spec.bodyPx - 2}px ${MONO_STACK}`;
      ctx.fillText(`0${i + 1}`, spec.padX, cursorY);
      ctx.fillStyle = theme.ink;
      ctx.font = `500 ${spec.bodyPx}px ${FONT_STACK}`;
      const line = wrapText(ctx, ms, contentW - 44, snapshot.locale)[0] ?? ms;
      ctx.fillText(line, spec.padX + 44, cursorY, contentW - 44);
      cursorY += spec.bodyLineH + 4;
    }
  }

  // Personality Axes Compass
  if (axesRows > 0) {
    ctx.fillStyle = theme.secondary;
    ctx.font = `800 18px ${FONT_STACK}`;
    ctx.fillText(t(snapshot.locale, "personalityAxes").toUpperCase(), spec.padX, axesY + 14);
    const colGap = 28;
    const colW = (contentW - colGap) / 2;
    const rowH = format === "feed" ? 58 : 74;
    snapshot.axes.slice(0, 4).forEach((axis, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const ax = spec.padX + col * (colW + colGap);
      const ay = axesY + 38 + row * rowH;
      ctx.fillStyle = theme.ink;
      ctx.font = `600 19px ${FONT_STACK}`;
      ctx.fillText(axis.label, ax, ay, colW - 64);
      ctx.fillStyle = theme.muted;
      ctx.textAlign = "right";
      ctx.font = `700 18px ${MONO_STACK}`;
      ctx.fillText(String(axis.value), ax + colW, ay);
      ctx.textAlign = "left";

      const trackY = ay + 12;
      const trackH = 10;
      ctx.fillStyle = theme.surfaceAlt;
      drawRoundedRect(ctx, ax, trackY, colW, trackH, 5);
      ctx.fill();
      const maxVal = axis.max ?? 100;
      const ratio =
        maxVal > axis.min
          ? Math.max(0, Math.min(1, (axis.value - axis.min) / (maxVal - axis.min)))
          : 0.5;
      ctx.fillStyle = theme.accent;
      drawRoundedRect(ctx, ax, trackY, Math.max(10, colW * ratio), trackH, 5);
      ctx.fill();
    });
  }

  // Final Stats Band
  if (visibleStats.length > 0) {
    ctx.fillStyle = theme.surfaceAlt;
    drawRoundedRect(ctx, spec.padX, statsY, contentW, spec.statsH, 14);
    ctx.fill();
    ctx.strokeStyle = theme.rule;
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, spec.padX, statsY, contentW, spec.statsH, 14);
    ctx.stroke();

    const colW = contentW / visibleStats.length;
    visibleStats.forEach((stat, idx) => {
      if (idx > 0) {
        ctx.strokeStyle = theme.rule;
        ctx.beginPath();
        ctx.moveTo(spec.padX + idx * colW, statsY + 18);
        ctx.lineTo(spec.padX + idx * colW, statsY + spec.statsH - 18);
        ctx.stroke();
      }
      const sx = spec.padX + idx * colW + 18;
      const maxW = Math.max(40, colW - 32);
      ctx.fillStyle = theme.muted;
      ctx.font = `600 19px ${FONT_STACK}`;
      ctx.fillText(stat.label, sx, statsY + 34, maxW);
      ctx.fillStyle = theme.ink;
      ctx.font = `800 ${format === "feed" ? 30 : 36}px ${FONT_STACK}`;
      const valText =
        stat.displayMode === "bar" && stat.max !== undefined
          ? `${stat.value}/${stat.max}`
          : String(stat.value);
      ctx.fillText(valText, sx, statsY + (format === "feed" ? 76 : 92), maxW);
    });
  }

  // Footer
  ctx.strokeStyle = theme.rule;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(spec.padX, footerTopY);
  ctx.lineTo(spec.width - spec.padX, footerTopY);
  ctx.stroke();

  ctx.fillStyle = theme.muted;
  ctx.font = `700 20px ${MONO_STACK}`;
  const footerLeft = [
    `#${snapshot.seed}`,
    `${t(snapshot.locale, "phaseLabel")} ${snapshot.phase}/${snapshot.maxPhase}`,
    snapshot.age !== undefined ? `${t(snapshot.locale, "ageLabel")} ${snapshot.age}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  ctx.fillText(footerLeft, spec.padX, footerTopY + 38);

  ctx.textAlign = "right";
  ctx.fillStyle = theme.accent;
  ctx.fillText(SITE_CONFIG.shareHashtag, spec.width - spec.padX, footerTopY + 38);
  ctx.textAlign = "left";

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error("Canvas PNG encoding failed"));
    }, "image/png");
  });

  return new File([blob], `${SITE_CONFIG.slug}-${snapshot.seed}-${format}.png`, {
    type: "image/png",
  });
}

export function buildShareCaption(snapshot: ShareCardSnapshot, shareUrl: string): string {
  const parts = [
    `${snapshot.worldTitle} (#${snapshot.seed})`,
    snapshot.ending.title,
    snapshot.ending.archetype?.title ?? null,
    `${SITE_CONFIG.shareHashtag} ${shareUrl}`,
  ].filter(Boolean);
  return parts.join("\n");
}

export function downloadCardFile(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareCardFile(
  file: File,
  caption: string,
  title: string,
): Promise<"native" | "downloaded"> {
  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
  };
  if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title, text: caption });
      return "native";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return "native";
      }
    }
  }
  downloadCardFile(file);
  return "downloaded";
}
