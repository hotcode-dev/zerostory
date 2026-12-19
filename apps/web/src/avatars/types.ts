import type { AvatarResolvedState } from "@zerostory/schema";

export interface AvatarPackModule {
  renderAvatarSvg(state: AvatarResolvedState): string;
}

const METADATA_RE = /<metadata\b[\s\S]*?<\/metadata>/gi;
const EXTERNAL_URL_RE = /https?:\/\//i;
const FOREIGN_OBJECT_RE = /<\s*foreignObject\b/i;

export function normalizeAvatarSvg(svg: string): string {
  const stripped = svg.replace(METADATA_RE, "");
  if (FOREIGN_OBJECT_RE.test(stripped)) {
    throw new Error("Avatar SVG must not contain <foreignObject>");
  }
  if (EXTERNAL_URL_RE.test(stripped.replace(/xmlns(?::\w+)?="[^"]*"/g, ""))) {
    throw new Error("Avatar SVG must not contain external HTTP(S) URLs");
  }

  return stripped.replace(/<svg\b[^>]*>/i, (openTag) => {
    const viewBoxMatch = openTag.match(/\bviewBox="([^"]*)"/i);
    const viewBox = viewBoxMatch?.[1] ?? "0 0 256 256";
    const cleaned = openTag
      .replace(/\s+width="[^"]*"/gi, "")
      .replace(/\s+height="[^"]*"/gi, "")
      .replace(/\s+viewBox="[^"]*"/gi, "");
    return cleaned.replace(/<svg\b/i, `<svg width="256" height="256" viewBox="${viewBox}"`);
  });
}
