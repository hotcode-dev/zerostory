import { z } from "zod";
import { EffectSchema } from "./predicate.ts";
import type { GameState } from "./state.ts";
import type { Storylet } from "./world.ts";

export const PlayerInputSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("button"),
    actionId: z.string().min(1),
  }),
  z.object({
    kind: z.literal("free_text"),
    text: z.string(),
  }),
]);
export type PlayerInput = z.infer<typeof PlayerInputSchema>;

export const RouteResultSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("apply"),
    effects: z.array(EffectSchema),
    timeCost: z.number().int().min(0),
    outcomeTextKey: z.string().min(1),
  }),
  z.object({
    kind: z.literal("deflect"),
    deflectionTextKey: z.string().min(1),
  }),
]);
export type RouteResult = z.infer<typeof RouteResultSchema>;

export interface ActionRouter {
  route(state: GameState, storylet: Storylet, input: PlayerInput): Promise<RouteResult>;
}
