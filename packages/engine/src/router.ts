import type {
  Action,
  ActionRouter,
  GameState,
  PlayerInput,
  RouteResult,
  Storylet,
} from "@zerostory/schema";
import { evaluatePredicate } from "./predicate-eval.ts";

export class DeterministicButtonRouter implements ActionRouter {
  private readonly actionMaps = new WeakMap<Storylet, Map<string, Action>>();

  private getActionMap(storylet: Storylet): Map<string, Action> {
    let map = this.actionMaps.get(storylet);
    if (!map) {
      map = new Map<string, Action>();
      for (const action of storylet.actions) {
        map.set(action.id, action);
      }
      this.actionMaps.set(storylet, map);
    }
    return map;
  }

  async route(state: GameState, storylet: Storylet, input: PlayerInput): Promise<RouteResult> {
    if (input.kind === "free_text") {
      return {
        kind: "deflect",
        deflectionTextKey: "ui.free_text_disabled",
      };
    }

    const action = this.getActionMap(storylet).get(input.actionId);
    if (!action) {
      return {
        kind: "deflect",
        deflectionTextKey: "ui.invalid_action",
      };
    }

    if (action.condition !== undefined && !evaluatePredicate(action.condition, state)) {
      return {
        kind: "deflect",
        deflectionTextKey: "ui.invalid_action",
      };
    }

    return {
      kind: "apply",
      effects: action.effects,
      timeCost: action.timeCost,
      outcomeTextKey: action.outcomeTextKey,
    };
  }
}
