import { type ChunkLoader, isDailyCompleted } from "@zerostory/engine";
import type {
  AnyCharacterAssetManifest,
  NpcCategory,
  ResolvedCharacterLayer,
} from "@zerostory/schema";
import type { CharacterCardLayer } from "./card-renderer.ts";

export class SafeStorage {
  private readonly memory = new Map<string, string>();
  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return this.memory.get(key) ?? null;
    }
  }
  setItem(key: string, value: string): void {
    this.memory.set(key, value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore restricted webview storage errors
    }
  }
  removeItem(key: string): void {
    this.memory.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  }
}

export function getPackBaseUrl(): string {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="zerostory-pack-base"]');
  return (meta?.content?.trim() || ".").replace(/\/+$/, "") || ".";
}

export function getParam(name: string): string | undefined {
  return new URLSearchParams(window.location.search).get(name) ?? undefined;
}

export function getExplicitSeedParam(): number | undefined {
  const raw = getParam("seed")?.trim();
  if (raw !== undefined && /^\d{1,10}$/.test(raw)) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 0x7fffffff) return parsed;
  }
  return undefined;
}

export function isDailyQueryParam(): boolean {
  const raw = getParam("daily");
  return raw === "1" || raw === "true";
}

export function stripQueryParams(names: ReadonlyArray<string>): void {
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const name of names) {
      if (url.searchParams.has(name)) {
        url.searchParams.delete(name);
        changed = true;
      }
    }
    if (!changed) return;
    const qs = url.searchParams.toString();
    const nextUrl = `${url.pathname}${qs ? `?${qs}` : ""}${url.hash}`;
    window.history.replaceState(null, "", nextUrl);
  } catch {
    // Ignore restricted history API errors
  }
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function createIconSvg(paths: string[], className: string): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.75");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", className);
  for (const d of paths) {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", d);
    svg.appendChild(p);
  }
  return svg;
}

export const ICON_BOOK = [
  "M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z",
  "M4 5.5v16",
  "M8 7h8",
  "M8 11h6",
];
export const ICON_USER = ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M5 20a7 7 0 0 1 14 0"];
export const ICON_CAST = [
  "M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M8 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  "M2.5 20a5.5 5.5 0 0 1 11 0",
  "M15 19.5a4.5 4.5 0 0 1 6.5-4",
];
export const ICON_LOGS = ["M8 6h12", "M8 12h12", "M8 18h12", "M4 6h.01", "M4 12h.01", "M4 18h.01"];
export const ICON_CHEVRON = ["M9 6l6 6-6 6"];
export const ICON_AUDIO_ON = [
  "M11 5L6 9H2v6h4l5 4V5z",
  "M15.54 8.46a5 5 0 0 1 0 7.07",
  "M19.07 4.93a10 10 0 0 1 0 14.14",
];
export const ICON_AUDIO_OFF = ["M11 5L6 9H2v6h4l5 4V5z", "M23 9l-6 6", "M17 9l6 6"];

export const CATEGORY_ICONS: Record<NpcCategory, string[]> = {
  family: ["M3 10.5L12 3l9 7.5", "M5 9.5V20h14V9.5", "M9.5 20v-6h5v6"],
  friend: ["M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M3 19a6 6 0 0 1 12 0", "M16 7h5", "M18.5 4.5v5"],
  partner: ["M12 20s-7-4.5-9-8.5A5 5 0 0 1 12 7a5 5 0 0 1 9 4.5C19 15.5 12 20 12 20z"],
  pet: [
    "M8.5 14.5c1.2-1.5 5.8-1.5 7 0 1 1.3.5 3.5-1.5 3.5h-4c-2 0-2.5-2.2-1.5-3.5z",
    "M7 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    "M12 7.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
    "M17 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z",
  ],
};

export interface RigRendererDeps {
  loader: ChunkLoader;
  characterPack: AnyCharacterAssetManifest | null;
  isCharacterFailed: () => boolean;
  markCharacterFailed: () => void;
}

export function toCardLayers(
  deps: RigRendererDeps,
  layers?: ResolvedCharacterLayer[],
  canvas?: { width: number; height: number },
  isMc = true,
): CharacterCardLayer[] | undefined {
  if (!layers || layers.length === 0) return undefined;
  if (isMc && (!deps.characterPack || deps.isCharacterFailed())) return undefined;
  const canvasW =
    canvas?.width ??
    (isMc && deps.characterPack?.schemaVersion === 2 ? deps.characterPack.canvas.width : undefined);
  const canvasH =
    canvas?.height ??
    (isMc && deps.characterPack?.schemaVersion === 2
      ? deps.characterPack.canvas.height
      : undefined);
  return layers.map((layer) => ({
    url: deps.loader.resolveUrl(layer.path, layer.sha256?.slice(0, 12)),
    pixelated: layer.pixelated,
    x: layer.x,
    y: layer.y,
    canvasWidth: canvasW,
    canvasHeight: canvasH,
  }));
}

export function buildCharacterRigEl(
  deps: RigRendererDeps,
  layers?: ResolvedCharacterLayer[],
  canvas?: { width: number; height: number },
  isMc = true,
): HTMLElement | null {
  const cardLayers = toCardLayers(deps, layers, canvas, isMc);
  if (!cardLayers || cardLayers.length === 0) return null;
  if (cardLayers.length === 1 && cardLayers[0]?.x === 0 && cardLayers[0]?.y === 0) {
    const only = cardLayers[0];
    const img = createEl("img", only.pixelated ? "avatar-img pixelated" : "avatar-img");
    img.src = only.url;
    img.alt = "";
    img.addEventListener("error", () => {
      if (isMc) deps.markCharacterFailed();
      img.hidden = true;
    });
    return img;
  }
  const rig = createEl("div", "character-rig");
  for (const layer of cardLayers) {
    const img = createEl("img", layer.pixelated ? "character-layer pixelated" : "character-layer");
    img.src = layer.url;
    img.alt = "";
    if (layer.x || layer.y) {
      const px = layer.canvasWidth ? (layer.x ?? 0) / layer.canvasWidth : 0;
      const py = layer.canvasHeight ? (layer.y ?? 0) / layer.canvasHeight : 0;
      img.style.transform = `translate(${px * 100}%, ${py * 100}%)`;
    }
    img.addEventListener("error", () => {
      img.hidden = true;
    });
    rig.appendChild(img);
  }
  return rig;
}

export function buildEffectChipsEl(
  effects: ReadonlyArray<{ statId: string; label: string; delta: number }> | undefined,
  extraClass?: string,
  itemEffects?: ReadonlyArray<{ itemId: string; label: string; delta: number }>,
): HTMLElement | null {
  const hasStats = Boolean(effects && effects.length > 0);
  const hasItems = Boolean(itemEffects && itemEffects.length > 0);
  if (!hasStats && !hasItems) return null;
  const row = createEl("div", extraClass ? `effect-chips ${extraClass}` : "effect-chips");
  for (const effect of effects ?? []) {
    const sign = effect.delta > 0 ? `+${effect.delta}` : String(effect.delta);
    const chip = createEl(
      "span",
      effect.delta > 0 ? "effect-chip pos" : "effect-chip neg",
      `${effect.label} ${sign}`,
    );
    chip.dataset.effectStat = effect.statId;
    row.appendChild(chip);
  }
  for (const item of itemEffects ?? []) {
    const text =
      item.delta === 1
        ? `+ ${item.label}`
        : item.delta > 1
          ? `+${item.delta} ${item.label}`
          : item.delta === -1
            ? `- ${item.label}`
            : `${item.delta} ${item.label}`;
    const chip = createEl(
      "span",
      item.delta > 0 ? "effect-chip item pos" : "effect-chip item neg",
      text,
    );
    chip.dataset.effectItem = item.itemId;
    row.appendChild(chip);
  }
  return row;
}

export interface AxisRenderItem {
  id: string;
  label: string;
  description?: string;
  value: number;
  min: number;
  max?: number;
}

export function buildAxesSectionEl(
  axes: ReadonlyArray<AxisRenderItem> | undefined,
  opts: { heading: string; balancedLabel: string; compact?: boolean },
): HTMLElement | null {
  if (!axes || axes.length === 0) return null;
  const sec = createEl("div", opts.compact ? "axes-section is-compact" : "axes-section");
  sec.dataset.axesSection = opts.compact ? "ending" : "dossier";

  const head = createEl("div", "axes-section-head");
  head.appendChild(createEl("span", "axes-section-title", opts.heading));
  sec.appendChild(head);

  const list = createEl("div", "axes-list");
  for (const axis of axes) {
    const parts = axis.label.split(/\s+vs\.?\s+/i);
    const hasSplit = parts.length === 2 && Boolean(parts[0]?.trim()) && Boolean(parts[1]?.trim());
    const posPole = hasSplit ? (parts[0]?.trim() ?? axis.label) : axis.label;
    const negPole = hasSplit ? (parts[1]?.trim() ?? "") : "";
    const halfSpan = Math.max(1, Math.max(Math.abs(axis.min), Math.abs(axis.max ?? 20)));
    const pct = Math.min(50, (Math.abs(axis.value) / halfSpan) * 50);

    const row = createEl("div", "axis-row");
    row.dataset.axisId = axis.id;
    row.dataset.axisValue = String(axis.value);

    const poles = createEl("div", "axis-poles");
    const leftSpan = createEl(
      "span",
      axis.value > 0 ? "axis-pole is-pos is-active" : "axis-pole is-pos",
      posPole,
    );
    const leanText =
      axis.value === 0
        ? opts.balancedLabel
        : axis.value > 0
          ? `${posPole} +${axis.value}`
          : hasSplit
            ? `${negPole} +${Math.abs(axis.value)}`
            : String(axis.value);
    const leanBadge = createEl(
      "span",
      axis.value > 0
        ? "axis-lean-pill is-pos"
        : axis.value < 0
          ? "axis-lean-pill is-neg"
          : "axis-lean-pill is-neutral",
      leanText,
    );
    poles.appendChild(leftSpan);
    poles.appendChild(leanBadge);
    if (hasSplit) {
      poles.appendChild(
        createEl(
          "span",
          axis.value < 0 ? "axis-pole is-neg is-active" : "axis-pole is-neg",
          negPole,
        ),
      );
    }
    row.appendChild(poles);

    const track = createEl("div", "axis-track");
    track.setAttribute("role", "meter");
    track.setAttribute("aria-label", axis.label);
    track.setAttribute("aria-valuemin", String(axis.min));
    track.setAttribute("aria-valuemax", String(axis.max ?? 20));
    track.setAttribute("aria-valuenow", String(axis.value));
    track.appendChild(createEl("span", "axis-center-tick"));
    if (axis.value !== 0) {
      const fill = createEl("span", axis.value > 0 ? "axis-fill is-pos" : "axis-fill is-neg");
      fill.style.width = `${pct}%`;
      track.appendChild(fill);
    }
    row.appendChild(track);

    if (!opts.compact && axis.description) {
      row.appendChild(createEl("p", "axis-desc", axis.description));
    }
    list.appendChild(row);
  }
  sec.appendChild(list);
  return sec;
}

export function buildDailyChallengeButton(
  view: { compendium: { lastDailyDate?: string }; locale: string },
  ctx: {
    todayIso: string;
    busy: boolean;
    logText: (locale: string, key: string, en: string, th: string) => string;
    onStartDaily: () => void;
  },
  opts?: { markCompleted?: boolean },
): HTMLButtonElement {
  const dailyDone = isDailyCompleted(view.compendium, ctx.todayIso);
  const dailyLabel = ctx.logText(view.locale, "ui.daily.play", "Daily Challenge", "ชาเลนจ์รายวัน");
  const dailyDoneLabel = ctx.logText(view.locale, "ui.daily.completed", "Completed", "พิชิตแล้ว");
  const btn = createEl(
    "button",
    "action-btn secondary",
    dailyDone ? `${dailyLabel} · ${dailyDoneLabel}` : dailyLabel,
  );
  btn.type = "button";
  btn.dataset.action = "start-daily";
  if (opts?.markCompleted) btn.dataset.dailyCompleted = String(dailyDone);
  btn.disabled = ctx.busy;
  btn.addEventListener("click", ctx.onStartDaily);
  return btn;
}
