import type { ResultCardPayload } from "@zerostory/engine";

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1920;
const FONT_STACK =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Sarabun", "Thonburi", "Noto Sans Thai", sans-serif';

interface SegmenterLike {
  segment(input: string): Iterable<{ segment: string }>;
}

interface IntlWithSegmenter {
  Segmenter?: new (locale: string, options: { granularity: "word" | "grapheme" }) => SegmenterLike;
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

      // Grapheme-cluster fallback if a single segment still exceeds maxWidth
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

async function drawSvgBackground(ctx: CanvasRenderingContext2D, svgText: string): Promise<void> {
  const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.width = CARD_WIDTH;
    img.height = CARD_HEIGHT;
    img.src = url;
    await img.decode();
    ctx.drawImage(img, 0, 0, CARD_WIDTH, CARD_HEIGHT);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function renderResultCardPng(
  payload: ResultCardPayload,
  svgText: string,
): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  // Fallback dark background
  ctx.fillStyle = "#0B132B";
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  try {
    await drawSvgBackground(ctx, svgText);
  } catch {
    // Keep gradient backdrop if SVG decode fails
  }

  // Scrim overlay for contrast
  const scrim = ctx.createLinearGradient(0, 0, 0, CARD_HEIGHT);
  scrim.addColorStop(0, "rgba(11, 19, 43, 0.55)");
  scrim.addColorStop(0.45, "rgba(11, 19, 43, 0.45)");
  scrim.addColorStop(0.75, "rgba(11, 19, 43, 0.92)");
  scrim.addColorStop(1, "rgba(11, 19, 43, 0.98)");
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  const padX = 84;
  const contentWidth = CARD_WIDTH - padX * 2;
  let cursorY = 120;

  // World title
  ctx.fillStyle = "#5BC0BE";
  ctx.font = `700 34px ${FONT_STACK}`;
  ctx.fillText(payload.worldTitle.toUpperCase(), padX, cursorY);

  // Category badge
  cursorY += 56;
  const badgeText = payload.endingCategory.toUpperCase();
  ctx.font = `700 28px ${FONT_STACK}`;
  const badgeWidth = ctx.measureText(badgeText).width + 44;
  ctx.fillStyle =
    payload.endingCategory === "death" ? "rgba(231, 111, 81, 0.85)" : "rgba(42, 157, 143, 0.9)";
  ctx.fillRect(padX, cursorY - 34, badgeWidth, 48);
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText(badgeText, padX + 22, cursorY);

  // Move to lower storytelling panel
  cursorY = 820;

  // Authored Ending Title
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `800 68px ${FONT_STACK}`;
  const titleLines = wrapText(ctx, payload.endingTitle, contentWidth, payload.locale);
  for (const line of titleLines.slice(0, 3)) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 86;
  }

  // Playstyle Archetype
  cursorY += 8;
  ctx.fillStyle = "#F4A261";
  ctx.font = `700 40px ${FONT_STACK}`;
  const archLines = wrapText(ctx, payload.archetypeTitle, contentWidth, payload.locale);
  for (const line of archLines.slice(0, 2)) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 54;
  }

  // Epilogue
  cursorY += 20;
  ctx.fillStyle = "#E2E8F0";
  ctx.font = `400 34px ${FONT_STACK}`;
  const epilogueLines = wrapText(ctx, payload.endingEpilogue, contentWidth, payload.locale);
  for (const line of epilogueLines.slice(0, 5)) {
    ctx.fillText(line, padX, cursorY);
    cursorY += 50;
  }

  // Milestones
  if (payload.topMilestones.length > 0) {
    cursorY += 28;
    ctx.fillStyle = "#5BC0BE";
    ctx.font = `700 28px ${FONT_STACK}`;
    ctx.fillText("KEY MILESTONES", padX, cursorY);
    cursorY += 44;

    ctx.fillStyle = "#CBD5E1";
    ctx.font = `400 30px ${FONT_STACK}`;
    for (const milestone of payload.topMilestones.slice(0, 3)) {
      const mLines = wrapText(ctx, `• ${milestone}`, contentWidth, payload.locale);
      for (const line of mLines.slice(0, 2)) {
        ctx.fillText(line, padX, cursorY);
        cursorY += 42;
      }
    }
  }

  // Stats Footer Box
  const footerY = CARD_HEIGHT - 270;
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(padX, footerY, contentWidth, 160);

  const statCount = Math.max(1, payload.stats.length);
  const colW = contentWidth / statCount;
  payload.stats.forEach((stat, index) => {
    const x = padX + index * colW + 24;
    ctx.fillStyle = "#94A3B8";
    ctx.font = `600 26px ${FONT_STACK}`;
    ctx.fillText(stat.label, x, footerY + 56);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = `800 44px ${FONT_STACK}`;
    ctx.fillText(`${stat.value}/${stat.max}`, x, footerY + 116);
  });

  // Bottom metadata
  ctx.fillStyle = "#94A3B8";
  ctx.font = `600 26px ${FONT_STACK}`;
  ctx.fillText(
    `DAY ${payload.phase}/${payload.maxPhase}  •  TURN ${payload.turn}  •  ZEROSTORY`,
    padX,
    CARD_HEIGHT - 56,
  );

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
