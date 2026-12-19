import { createAvatar } from "@dicebear/core";
import * as openPeeps from "@dicebear/open-peeps";
import type { Options as OpenPeepsOptions } from "@dicebear/open-peeps";
import type { AvatarMood, AvatarResolvedState } from "@zerostory/schema";
import { normalizeAvatarSvg } from "./types.ts";

const MOOD_FACES: Record<AvatarMood, NonNullable<OpenPeepsOptions["face"]>> = {
  neutral: ["calm"],
  happy: ["smile"],
  stressed: ["concerned"],
  distressed: ["fear"],
  triumphant: ["smileBig"],
  dead: ["eyesClosed"],
};

export function renderAvatarSvg(state: AvatarResolvedState): string {
  const canHaveFacialHair =
    (state.ageStage === "adult" || state.ageStage === "elder") && (state.seed & 1) === 1;

  const options: OpenPeepsOptions = {
    face: MOOD_FACES[state.mood],
    facialHairProbability: canHaveFacialHair ? 100 : 0,
  };

  if (state.ageStage === "elder") {
    options.headContrastColor = ["9e9e9e", "bdbdbd"];
    options.accessoriesProbability = 50;
  }

  const svg = createAvatar(openPeeps, {
    seed: String(state.seed),
    size: 256,
    ...options,
  }).toString();

  return normalizeAvatarSvg(svg);
}
