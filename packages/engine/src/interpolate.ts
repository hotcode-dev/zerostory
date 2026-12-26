import type { GameState, ResolvedPersonaView } from "@zerostory/schema";
import type { ActiveNpcContext } from "./cast-resolver.ts";

const TOKEN_PATTERN = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

export interface InterpolationContext {
  persona?: ResolvedPersonaView;
  activeNpc?: ActiveNpcContext;
}

function defaultWarn(message: string): void {
  const globalConsole = (globalThis as { console?: { warn?: (msg: string) => void } }).console;
  globalConsole?.warn?.(message);
}

function normalizeContext(
  contextOrPersona?: InterpolationContext | ResolvedPersonaView,
): InterpolationContext {
  if (!contextOrPersona) return {};
  if ("displayName" in contextOrPersona) {
    return { persona: contextOrPersona };
  }
  return contextOrPersona;
}

export function interpolateText(
  template: string,
  state: GameState,
  onWarn: (message: string) => void = defaultWarn,
  contextOrPersona?: InterpolationContext | ResolvedPersonaView,
): string {
  const { persona, activeNpc } = normalizeContext(contextOrPersona);

  return template.replace(TOKEN_PATTERN, (_match, rawToken: string) => {
    if (rawToken === "phase") {
      return String(state.phase);
    }
    if (rawToken === "turn") {
      return String(state.turn);
    }
    if (rawToken === "tick") {
      return String(state.tick);
    }
    if (rawToken === "age") {
      if (state.age !== undefined) return String(state.age);
    } else if (rawToken === "startAge") {
      if (state.startAge !== undefined) return String(state.startAge);
    } else if (rawToken === "yearsTraveled") {
      if (state.age !== undefined && state.startAge !== undefined) {
        return String(Math.max(0, state.age - state.startAge));
      }
    }
    if (rawToken === "persona.name") {
      if (persona) return persona.displayName;
    } else if (rawToken === "persona.city") {
      if (persona) return persona.city;
    } else if (rawToken === "persona.job") {
      if (persona) return persona.job;
    } else if (rawToken === "persona.country") {
      if (persona) return persona.country;
    } else if (rawToken === "npc.name") {
      if (activeNpc) return activeNpc.name;
    } else if (rawToken === "npc.role") {
      if (activeNpc) return activeNpc.role;
    } else if (rawToken === "npc.affinity") {
      if (activeNpc) return String(activeNpc.affinity);
    } else if (rawToken === "npc.trait") {
      if (activeNpc) return activeNpc.trait;
    } else if (rawToken.startsWith("stat.")) {
      const statId = rawToken.slice("stat.".length);
      const val = state.stats[statId];
      if (val !== undefined) {
        return String(val);
      }
    } else if (rawToken.startsWith("axis.")) {
      const axisId = rawToken.slice("axis.".length);
      const val = state.axes[axisId];
      if (val !== undefined) {
        return String(val);
      }
    }

    onWarn(`[ZeroStory] Unresolved interpolation token: {{${rawToken}}}`);
    return "";
  });
}
