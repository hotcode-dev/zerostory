import type {
  BgTagBrief,
  BridgeBrief,
  OutlineItem,
  WorldBible,
  WorldRecipe,
} from "@zerostory/schema";
import type { ChatMessage } from "./llm-client.ts";

export const PROMPT_VERSION = "v1";

export interface PhaseOrderContext {
  phaseOrder: number[];
  archivedPhases: number[];
}

export function buildStage1Messages(recipe: WorldRecipe): ChatMessage[] {
  const systemParts = [
    'You are ZeroStory Forge Stage 1. Design a complete, coherent Quality-Based Narrative (QBN) WorldBible JSON with stats, axes, flags, items, phases, bgTags, endings, archetypes, and a storylet outline. Every outline item MUST include a canonical integer phase in 1..maxPhase matching its narrative phase. Every ending trigger must use only declared stats, axes, flags, and items, with numeric thresholds inside stat/axis bounds and zero duplicate triggers. Keep non-secret rescue/win ending triggers achievable (1-2 conditions or an "or" of simple paths, NOT 4+ required flags/items in a single "and"). In globalEn, you MUST include a non-empty English string for EVERY ending.titleKey, ending.epilogueKey, and archetype.titleKey (e.g. "ending.rescue.title": "Dawn Escape", "ending.rescue.epilogue": "You break free at first light."). For multi-phase worlds (maxPhase >= 2), include at least one reflective phase-transition storylet with isBeatCheckpoint: true and repeatable: false per phase boundary that records a milestone (add_milestone).',
  ];

  const userPayload: Record<string, unknown> = {
    title: recipe.title,
    themePrompt: recipe.themePrompt,
    chunkStrategy: recipe.chunkStrategy,
    ticksPerPhase: recipe.ticksPerPhase,
    maxPhase: recipe.maxPhase,
    targetStorylets: recipe.targetStorylets,
    targetEndings: recipe.targetEndings,
    stats: recipe.stats.filter((s) => !s.archived),
    axes: recipe.axes.filter((a) => !a.archived),
    enExemplars: recipe.enExemplars,
  };

  return [
    {
      role: "system",
      content: systemParts.join("\n\n"),
    },
    {
      role: "user",
      content: JSON.stringify(userPayload, null, 2),
    },
  ];
}

export function buildStage1PhaseExpansionMessages(
  recipe: WorldRecipe,
  existingBible: WorldBible,
  phasesToAdd: ReadonlyArray<number>,
  phaseOrderContext?: PhaseOrderContext,
): ChatMessage[] {
  const existingPhaseCount = Math.max(1, existingBible.phases.length);
  const perPhaseStorylets = Math.max(
    1,
    Math.round(recipe.targetStorylets / Math.max(1, recipe.maxPhase)),
  );
  const targetNewStorylets = Math.max(phasesToAdd.length, perPhaseStorylets * phasesToAdd.length);

  const systemContent = [
    "You are ZeroStory Forge Stage 1 (Delta Phase Expansion).",
    `Generate ONLY new outline items for the added canonical phase(s): [${phasesToAdd.join(", ")}].`,
    "Rules:",
    "1. Do NOT re-emit or modify existing outline items, existing endings, or archetypes.",
    "2. Every new outline item MUST have a unique id not present in existingOutlineIds, and its phase MUST be one of phasesToAdd.",
    "3. You may optionally declare newBgTags, newFlags, newItems, and additive newEndings (with unique ids and matching newGlobalEn entries).",
    "4. If phaseOrderContext places a new phase between existing phases, bridge the narrative cleanly between its preceding and following phases.",
  ].join("\n");

  const userPayload = {
    title: recipe.title,
    themePrompt: recipe.themePrompt,
    chunkStrategy: recipe.chunkStrategy,
    phasesToAdd,
    targetNewStorylets,
    existingPhaseCount,
    ...(phaseOrderContext ? { phaseOrderContext } : {}),
    existingBibleSummary: {
      stats: existingBible.stats,
      axes: existingBible.axes,
      flags: existingBible.flags,
      items: existingBible.items,
      phases: existingBible.phases,
      bgTagIds: existingBible.bgTags.map((b) => b.id),
      existingOutlineIds: existingBible.outline.map((o) => o.id),
      existingEndingIds: existingBible.endings.map((e) => e.id),
      outlineByPhase: existingBible.outline.map((o) => ({
        id: o.id,
        phase: o.phase,
        chunkId: o.chunkId,
        premise: o.premise,
        producesFlags: o.producesFlags,
      })),
    },
    enExemplars: recipe.enExemplars,
  };

  return [
    { role: "system", content: systemContent },
    { role: "user", content: JSON.stringify(userPayload, null, 2) },
  ];
}

/**
 * Byte-identical System + World Bible prefix shared across every Stage 2 & Stage 4 call
 * so local vLLM/SGLang servers achieve high KV-cache prefix reuse.
 */
export function buildStage2Prefix(
  bible: WorldBible,
  enExemplars: ReadonlyArray<string>,
  enableProseTokens = false,
): ChatMessage {
  const structuralBible = {
    stats: bible.stats,
    axes: bible.axes,
    flags: bible.flags,
    items: bible.items,
    phases: bible.phases,
    bgTagIds: bible.bgTags.map((b) => b.id),
  };

  const rules = [
    "You are ZeroStory Forge Stage 2. Expand a single QBN storylet and its English locale strings.",
    "Rules:",
    "1. Use ONLY stats, axes, flags, items, and bgTagIds declared in WORLD_BIBLE. Never invent new items, flags, stats, axes, or bgTags.",
    '2. At least one action MUST be unconditional (omit "condition" or set "condition": null). Do NOT put a condition on every action.',
    "3. Keep titles <= 60 chars, bodies <= 320 chars, button labels <= 48 chars.",
    "4. Match the voice and pacing of EN_EXEMPLARS.",
    "5. Include meaningful stat_delta (and axis_delta when relevant) trade-offs across actions — including real risk/damage (e.g. -15 to -35 on 0-100 stats) on risky choices so failure/death endings are genuinely reachable, alongside safer or recovery choices.",
    '6. Every titleKey, bodyKey, action labelKey, action outcomeTextKey, and add_milestone milestoneKey MUST have a non-empty string in enStrings (never prefix keys with "en.").',
    'Example shape: {"storylet":{"id":"s1","chunkId":"day-1","titleKey":"s1.title","bodyKey":"s1.body","bgTag":"<declared_bgTag>","isBeatCheckpoint":false,"priority":1,"weight":10,"cooldownTurns":2,"repeatable":false,"actions":[{"id":"a1","labelKey":"s1.a1.label","outcomeTextKey":"s1.a1.outcome","timeCost":1,"effects":[{"op":"stat_delta","stat":"<declared_stat>","delta":-10},{"op":"add_milestone","milestoneKey":"s1.m1"}]}]},"enStrings":{"s1.title":"Short Title","s1.body":"Concise scene prose.","s1.a1.label":"Take risk","s1.a1.outcome":"Consequence text.","s1.m1":"Short milestone"}}',
  ];
  if (enableProseTokens) {
    rules.push(
      "7. You may optionally use {{persona.name}}, {{persona.city}}, and {{persona.country}} ONLY in storylet body (*.body) prose using gender-neutral 2nd-person phrasing. NEVER use {{persona.*}} in titles (*.title), button labels (*.label), outcome text (*.outcome), or ending epilogues.",
    );
  }
  rules.push(
    "",
    `WORLD_BIBLE=${JSON.stringify(structuralBible)}`,
    `EN_EXEMPLARS=${JSON.stringify(enExemplars)}`,
  );

  return {
    role: "system",
    content: rules.join("\n"),
  };
}

export function buildStage2UserMessage(
  outlineItem: OutlineItem,
  negativeConstraint?: string,
): ChatMessage {
  const lines = [
    "Expand this storylet outline item into a full Storylet + English strings:",
    JSON.stringify(outlineItem),
    'REQUIRED: At least one action in storylet.actions MUST omit the "condition" field completely (an unconditional fallback choice).',
  ];
  if (negativeConstraint) {
    lines.push(
      `IMPORTANT: Your previous draft failed validation or collided with another premise. Fix this issue: ${negativeConstraint}`,
    );
  }
  return { role: "user", content: lines.join("\n\n") };
}

export function buildStage3Messages(
  bgTagBrief: BgTagBrief,
  svgPalette: ReadonlyArray<string>,
): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "You are ZeroStory Forge Stage 3. Classify a scene brief into a closed-vocabulary SceneSpec JSON object.",
        "Allowed enum values:",
        '- biome: "coast" | "ocean" | "jungle" | "forest" | "mountain" | "desert" | "city" | "village" | "interior" | "ruins" | "lighthouse" | "storm_sea"',
        '- timeOfDay: "dawn" | "day" | "dusk" | "night" | "eclipse"',
        '- weather: "clear" | "cloudy" | "rain" | "storm" | "fog" | "snow" | "ash"',
        '- lighting: "warm" | "cool" | "moonlit" | "harsh" | "eerie"',
        '- motif: "lighthouse" | "wrecked_boat" | "campfire" | "cabin" | "shrine" | "tower" | "pine_grove" | "palm_grove" | "waves" | "dock" | "cliff_arch" | "lantern" | "ruin_pillar" | "skyline" | "moon_gate" | "none"',
        `- accentHex (optional): pick a #RRGGBB highlight color from ${svgPalette.join(", ")}.`,
      ].join("\n"),
    },
    {
      role: "user",
      content: `Produce a SceneSpec JSON for bgTag "${bgTagBrief.id}": ${bgTagBrief.brief}`,
    },
  ];
}

export function buildStage4BridgeUserMessage(
  brief: BridgeBrief,
  newStoryletId: string,
  defaultBgTag: string,
  negativeConstraint?: string,
): ChatMessage {
  const lines = [
    `Create a bridge Storylet with id "${newStoryletId}" in chunk "${brief.chunkId}" (bgTag "${defaultBgTag}") to resolve this harness gap:`,
    JSON.stringify(brief),
  ];
  if (brief.reason === "missing_producer") {
    if (brief.missingItem) {
      lines.push(
        `REQUIRED: Include an action that produces item "${brief.missingItem}" via { "op": "add_item", "item": "${brief.missingItem}" } WITHOUT requiring has_item("${brief.missingItem}") on the storylet or action.`,
      );
    } else if (brief.missingFlag) {
      lines.push(
        `REQUIRED: Include an action that produces flag "${brief.missingFlag}" via { "op": "set_flag", "flag": "${brief.missingFlag}" } WITHOUT requiring has_flag("${brief.missingFlag}") on the storylet or action.`,
      );
    }
  } else {
    lines.push("Ensure an unconditional action produces the missing flag or item if specified.");
  }
  if (negativeConstraint) {
    lines.push(
      `IMPORTANT: Your previous draft failed validation or collided with another premise. Fix this issue: ${negativeConstraint}`,
    );
  }
  return {
    role: "user",
    content: lines.join("\n\n"),
  };
}

export function buildStage5Messages(
  batch: Record<string, string>,
  targetLocale: string,
  exemplars: ReadonlyArray<string>,
  retryFeedback?: string,
  enableProseTokens = false,
): ChatMessage[] {
  const lines = [
    `Translate the following JSON key-value map from English to "${targetLocale}".`,
    "Rules:",
    "1. Preserve every key exactly.",
    "2. Preserve every {{token}} placeholder verbatim (do not translate or drop tokens).",
    "3. Keep titles <= 60 chars, button labels <= 48 chars, bodies <= 360 chars.",
    `4. Match the tone of these ${targetLocale} exemplars: ${JSON.stringify(exemplars)}`,
  ];
  if (enableProseTokens) {
    lines.push(
      "5. Keep {{persona.name}}, {{persona.city}}, and {{persona.country}} verbatim in storylet body (*.body) prose only, using gender-neutral 2nd-person phrasing.",
    );
  }
  if (retryFeedback) {
    lines.push(`Fix these QA errors from the previous attempt: ${retryFeedback}`);
  }
  return [
    { role: "system", content: lines.join("\n") },
    { role: "user", content: JSON.stringify(batch, null, 2) },
  ];
}
