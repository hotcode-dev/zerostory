import { createAvatar } from "@dicebear/core";
import * as notionists from "@dicebear/notionists";
import type { Options as NotionistsOptions } from "@dicebear/notionists";
import type { AvatarMood, AvatarResolvedState } from "@zerostory/schema";
import { normalizeAvatarSvg } from "./types.ts";

const MOOD_OPTIONS: Record<AvatarMood, Pick<NotionistsOptions, "eyes" | "brows" | "lips">> = {
  neutral: { eyes: ["variant01"], brows: ["variant01"], lips: ["variant01"] },
  happy: { eyes: ["variant02"], brows: ["variant02"], lips: ["variant05"] },
  stressed: { eyes: ["variant03"], brows: ["variant08"], lips: ["variant12"] },
  distressed: { eyes: ["variant04"], brows: ["variant10"], lips: ["variant18"] },
  triumphant: { eyes: ["variant05"], brows: ["variant04"], lips: ["variant22"] },
  dead: { eyes: ["variant04"], brows: ["variant12"], lips: ["variant28"] },
};

export function renderAvatarSvg(state: AvatarResolvedState): string {
  const canHaveBeard =
    (state.ageStage === "adult" || state.ageStage === "elder") && (state.seed & 1) === 1;

  const moodOpts = MOOD_OPTIONS[state.mood];
  const options: NotionistsOptions = {
    ...moodOpts,
    beardProbability: canHaveBeard ? 100 : 0,
  };

  if (state.ageStage === "elder") {
    options.glassesProbability = 60;
  }

  const svg = createAvatar(notionists, {
    seed: String(state.seed),
    size: 256,
    ...options,
  }).toString();

  return normalizeAvatarSvg(svg);
}
