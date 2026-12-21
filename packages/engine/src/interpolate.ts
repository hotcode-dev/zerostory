import type { GameState, ResolvedPersonaView } from "@zerostory/schema";

const TOKEN_PATTERN = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

function defaultWarn(message: string): void {
  const globalConsole = (globalThis as { console?: { warn?: (msg: string) => void } }).console;
  globalConsole?.warn?.(message);
}

export function interpolateText(
  template: string,
  state: GameState,
  onWarn: (message: string) => void = defaultWarn,
  persona?: ResolvedPersonaView,
): string {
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
    if (rawToken === "persona.name") {
      if (persona) return persona.displayName;
    } else if (rawToken === "persona.city") {
      if (persona) return persona.city;
    } else if (rawToken === "persona.job") {
      if (persona) return persona.job;
    } else if (rawToken === "persona.country") {
      if (persona) return persona.country;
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
