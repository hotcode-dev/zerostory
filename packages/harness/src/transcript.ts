import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { interpolateText, resolvePersonaView } from "@zerostory/engine";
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
  if (state.inventory.length > 0) {
    parts.push(`items=[${state.inventory.join(", ")}]`);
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

  const t = (key: string, state: GameState, chunkId?: string): string => {
    const raw = lookupLocalizedString(bundle, locale, chunkId, key);
    return interpolateText(raw, state, undefined, persona);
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
    const chunkId = step.storylet.chunkId;
    const title = t(step.storylet.titleKey, step.stateBefore, chunkId);
    const body = t(step.storylet.bodyKey, step.stateBefore, chunkId);
    const label = t(step.action.labelKey, step.stateBefore, chunkId);
    const outcome = t(step.action.outcomeTextKey, step.stateAfter, chunkId);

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
