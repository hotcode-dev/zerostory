import type { SessionView } from "@zerostory/engine";
import {
  type CharacterCardLayer,
  type PreviewCardPayload,
  buildPreviewCardPayload,
  renderResultCardPng,
  shareResultCard,
} from "./card-renderer.ts";

export function buildSeedShareUrl(view: SessionView): string {
  const url = new URL(window.location.href);
  if (view.dailyDate) {
    url.searchParams.delete("seed");
    url.searchParams.set("daily", "1");
  } else {
    url.searchParams.delete("daily");
    url.searchParams.set("seed", String(view.state.seed));
  }
  url.searchParams.set("lang", view.locale);
  return url.toString();
}

export function buildWordleShareCaption(view: SessionView, url: string): string {
  const payload = buildPreviewCardPayload(view);
  if (!payload) return `${view.worldTitle} ${url}`;
  const runTag = payload.dailyDate
    ? `${payload.dailyBadgeLabel ?? "Daily"} ${payload.dailyDate}`
    : `${payload.seedPrefix}${payload.seed}`;
  const lines: string[] = [
    `${payload.worldTitle} (${runTag})`,
    `${payload.endingCategoryLabel}: ${payload.endingTitle}`,
    `${payload.archetypeTitle}`,
  ];
  if (payload.topMilestones.length > 0) {
    lines.push(payload.topMilestones.map((m) => `• ${m}`).join("\n"));
  }
  lines.push(url);
  return lines.join("\n");
}

export function copyTextToClipboard(text: string): void {
  try {
    void navigator.clipboard?.writeText(text)?.catch(() => {
      // Ignore restricted clipboard environments
    });
  } catch {
    // Ignore restricted clipboard environments
  }
}

export class CardShareController {
  private file: File | null = null;
  private url: string | null = null;
  private key: string | null = null;
  private inFlightKey: string | null = null;
  private failedKey: string | null = null;
  private epoch = 0;

  getFile(): File | null {
    return this.file;
  }

  getUrl(): string | null {
    return this.url;
  }

  clear(): void {
    this.epoch += 1;
    this.inFlightKey = null;
    this.failedKey = null;
    this.file = null;
    this.key = null;
    if (this.url) {
      URL.revokeObjectURL(this.url);
      this.url = null;
    }
  }

  share(): void {
    if (this.file) shareResultCard(this.file);
  }

  async prepare(
    payload: PreviewCardPayload,
    characterSource: CharacterCardLayer[] | undefined,
    onReady: () => void,
    onError: () => void,
  ): Promise<void> {
    const key = `${payload.endingId}:${payload.locale}:${payload.seed}:${payload.dailyDate ?? ""}`;
    if ((this.key === key && this.file) || this.inFlightKey === key || this.failedKey === key) {
      return;
    }
    const myEpoch = ++this.epoch;
    this.inFlightKey = key;
    try {
      const file = await renderResultCardPng(payload, characterSource);
      if (myEpoch !== this.epoch) return;
      if (this.url) {
        URL.revokeObjectURL(this.url);
      }
      this.file = file;
      this.key = key;
      this.failedKey = null;
      this.url = URL.createObjectURL(file);
      this.inFlightKey = null;
      onReady();
    } catch {
      if (myEpoch !== this.epoch) return;
      this.inFlightKey = null;
      this.failedKey = key;
      onError();
    }
  }
}
