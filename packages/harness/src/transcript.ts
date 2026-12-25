import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type ActiveNpcContext,
  interpolateText,
  resolveNpcContext,
  resolvePersonaView,
} from "@zerostory/engine";
import type { GameState, LocaleChunk, ReplayTrace } from "@zerostory/schema";
import { type MonteCarloReport, replayChoiceTrace } from "./monte-carlo.ts";
import type { WorldBundleData } from "./static-validator.ts";

function lookupLocalizedString(
  bundle: WorldBundleData,
  locale: string,
  chunkId: string | undefined,
  key: string,
): string {
  const locMap: Record<string, LocaleChunk> | undefined =
    bundle.locales[locale] ?? bundle.locales[bundle.manifest.defaultLocale];
  if (!locMap) return key;
  if (chunkId && locMap[chunkId]?.[key] !== undefined) {
    return locMap[chunkId][key] as string;
  }
  if (locMap.global?.[key] !== undefined) {
    return locMap.global[key] as string;
  }
  for (const chunk of Object.values(locMap)) {
    if (chunk[key] !== undefined) return chunk[key] as string;
  }
  return key;
}

function formatStatsLine(state: GameState, bundle: WorldBundleData): string {
  const parts: string[] = [];
  for (const statDef of bundle.globalChunk.stats) {
    const val = state.stats[statDef.id];
    if (val !== undefined) {
      parts.push(`${statDef.id}=${val}`);
    }
  }
  const invEntries = Object.entries(state.inventory).filter(([, qty]) => qty > 0);
  if (invEntries.length > 0) {
    const formatted = invEntries.map(([id, qty]) => (qty > 1 ? `${id} x${qty}` : id));
    parts.push(`items=[${formatted.join(", ")}]`);
  }
  if (state.flags.length > 0) {
    parts.push(`flags=[${state.flags.join(", ")}]`);
  }
  return parts.join(" | ");
}

export function renderLocaleTranscript(
  bundle: WorldBundleData,
  trace: ReplayTrace,
  locale: string,
): string {
  const replayed = replayChoiceTrace(bundle, trace);
  const persona =
    replayed.personaIndices && bundle.identityPool
      ? resolvePersonaView(
          replayed.personaIndices,
          bundle.identityPool,
          locale,
          bundle.manifest.defaultLocale,
        )
      : undefined;

  const resolveActiveNpc = (state: GameState, npcId?: string): ActiveNpcContext | undefined => {
    const id = npcId ?? state.activeNpcId;
    if (!id || !bundle.globalChunk.cast || !state.cast?.[id]) return undefined;
    const npc = state.cast[id];
    if (!npc) return undefined;
    return resolveNpcContext(
      npc,
      bundle.globalChunk.cast,
      (k) => lookupLocalizedString(bundle, locale, "global", k),
      {
        pool: bundle.identityPool,
        locale,
        defaultLocale: bundle.manifest.defaultLocale,
      },
    );
  };

  const t = (key: string, state: GameState, chunkId?: string, npcId?: string): string => {
    const raw = lookupLocalizedString(bundle, locale, chunkId, key);
    return interpolateText(raw, state, undefined, {
      persona,
      activeNpc: resolveActiveNpc(state, npcId),
    });
  };

  const worldTitle = t("ui.world_title", replayed.initialState, "global");
  const lines: string[] = [
    `# ${worldTitle}`,
    "",
    `- **Locale:** \`${locale}\``,
    `- **Strategy:** \`${trace.strategy}\``,
    `- **Seed:** \`${trace.seed}\``,
    `- **Turns:** \`${replayed.turns.length}\``,
    `- **Outcome:** \`${replayed.ending ? replayed.ending.id : "softlock"}\``,
    "",
  ];

  if (persona) {
    lines.push(`- **Persona:** ${persona.displayName} (${persona.subtitle} — ${persona.job})`, "");
  }

  for (const step of replayed.turns) {
    if (step.kind === "focus_tick") {
      const logLine = t(step.logKey, step.stateAfter, "global");
      lines.push(
        `### Focus Tick #${step.focusTicks} — Phase ${step.phase} (Tick ${step.tick}) — \`focus:${step.focusId}\`${step.interrupted ? " (interrupted)" : ""}`,
        "",
        logLine,
        "",
        `_State:_ ${formatStatsLine(step.stateAfter, bundle)}`,
        "",
      );
      continue;
    }

    if (step.kind === "off_storylet") {
      const targetNpcId =
        step.command.kind === "cast_action" || step.command.kind === "gift_item"
          ? step.command.npcId
          : undefined;
      const outcome = step.outcomeTextKey
        ? t(step.outcomeTextKey, step.stateAfter, "global", targetNpcId)
        : "";
      lines.push(
        `### Turn ${step.turn} — Phase ${step.phase} (Off-Storylet) — \`${step.commandToken}\``,
        "",
      );
      if (outcome) {
        lines.push(outcome, "");
      }
      lines.push(`_State:_ ${formatStatsLine(step.stateAfter, bundle)}`, "");
      continue;
    }

    const chunkId = step.storylet.chunkId;
    const title = t(step.storylet.titleKey, step.stateBefore, chunkId);
    const body = t(step.storylet.bodyKey, step.stateBefore, chunkId);
    const label = t(step.action.labelKey, step.stateBefore, chunkId);
    const outcome = t(
      step.action.outcomeTextKey,
      step.stateAfter,
      chunkId,
      step.stateBefore.activeNpcId,
    );

    lines.push(
      `## Turn ${step.turn} — Phase ${step.phase} (Tick ${step.tick}) — ${title}`,
      "",
      body,
      "",
      `> **Choice:** ${label}`,
      "",
      outcome,
      "",
      `_State:_ ${formatStatsLine(step.stateAfter, bundle)}`,
      "",
    );
  }

  if (replayed.ending) {
    const endingTitle = t(replayed.ending.titleKey, replayed.finalState, "global");
    const epilogue = t(replayed.ending.epilogueKey, replayed.finalState, "global");
    lines.push(
      `## Ending: ${endingTitle} (\`${replayed.ending.id}\` / ${replayed.ending.category})`,
      "",
      epilogue,
      "",
    );
  } else {
    lines.push("## Ending: Soft Lock (no ending reached)", "");
  }

  return lines.join("\n");
}

export function dumpLocaleTranscripts(
  bundle: WorldBundleData,
  mcReport: MonteCarloReport,
  outDir: string,
): string[] {
  const written: string[] = [];
  const softLockTrace = mcReport.diagnostics.find(
    (d) => d.code === "MONTE_CARLO_SOFT_LOCK" && d.replayTrace !== undefined,
  )?.replayTrace;

  for (const locale of bundle.manifest.locales) {
    if (!bundle.locales[locale]) continue;
    const localeDir = join(outDir, locale);
    mkdirSync(localeDir, { recursive: true });

    for (const cov of Object.values(mcReport.endingCoverage)) {
      if (!cov.sampleTrace) continue;
      const md = renderLocaleTranscript(bundle, cov.sampleTrace, locale);
      const filePath = join(localeDir, `${cov.endingId}.md`);
      writeFileSync(filePath, md, "utf8");
      written.push(filePath);
    }

    if (softLockTrace) {
      const md = renderLocaleTranscript(bundle, softLockTrace, locale);
      const filePath = join(localeDir, "softlock.md");
      writeFileSync(filePath, md, "utf8");
      written.push(filePath);
    }
  }

  return written;
}
