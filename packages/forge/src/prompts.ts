import type {
  BgTagBrief,
  BridgeBrief,
  OutlineItem,
  WorldBible,
  WorldRecipe,
} from "@zerostory/schema";
import type { ChatMessage } from "./llm-client.ts";

export const PROMPT_VERSION = "v1";

export interface Stage1PreservationContext {
  lockedOutlineItems: OutlineItem[];
  lockedFlags: string[];
  lockedItems: string[];
  lockedBgTags: BgTagBrief[];
  existingEndings?: WorldBible["endings"];
  existingArchetypes?: WorldBible["archetypes"];
}

export function buildStage1Messages(
  recipe: WorldRecipe,
  preservation?: Stage1PreservationContext,
): ChatMessage[] {
  const hasLockedStorylets = Boolean(preservation && preservation.lockedOutlineItems.length > 0);
  const systemParts = [
    "You are ZeroStory Forge Stage 1. Design a complete, coherent Quality-Based Narrative (QBN) WorldBible JSON with stats, axes, flags, items, phases, bgTags, endings, archetypes, and a storylet outline. Every ending trigger must use only declared stats, axes, flags, and items, with numeric thresholds inside stat/axis bounds and zero duplicate triggers. For multi-phase worlds (maxPhase >= 2), include at least one reflective phase-transition storylet with isBeatCheckpoint: true and repeatable: false per phase boundary that records a milestone (add_milestone).",
  ];

  if (hasLockedStorylets) {
    systemParts.push(
      "INCREMENTAL PRESERVATION MODE: Existing Stage 2 storylets are already generated and cached. You MUST preserve every item in preservation.lockedOutlineItems with its exact id, chunkId, bgTag, and isBeatCheckpoint (do not delete or rename them), and keep all preservation.lockedFlags, preservation.lockedItems, and preservation.lockedBgTags declared in bible.flags, bible.items, and bible.bgTags. Build on top of them by adding new outline items, flags, items, or bgTags and updating endings/archetypes/globalEn as needed to satisfy the updated recipe.",
    );
  }

  const userPayload: Record<string, unknown> = {
    title: recipe.title,
    themePrompt: recipe.themePrompt,
    chunkStrategy: recipe.chunkStrategy,
    ticksPerPhase: recipe.ticksPerPhase,
    maxPhase: recipe.maxPhase,
    targetStorylets: recipe.targetStorylets,
    targetEndings: recipe.targetEndings,
    stats: recipe.stats,
    axes: recipe.axes,
    enExemplars: recipe.enExemplars,
  };

  if (hasLockedStorylets && preservation) {
    userPayload.preservation = {
      lockedOutlineItems: preservation.lockedOutlineItems,
      lockedFlags: preservation.lockedFlags,
      lockedItems: preservation.lockedItems,
      lockedBgTags: preservation.lockedBgTags,
      ...(preservation.existingEndings ? { existingEndings: preservation.existingEndings } : {}),
      ...(preservation.existingArchetypes
        ? { existingArchetypes: preservation.existingArchetypes }
        : {}),
    };
  }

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
    "1. Use ONLY stats, axes, flags, items, and bgTagIds declared in WORLD_BIBLE.",
    '2. At least one action MUST omit the "condition" field completely (an unconditional fallback choice; do NOT put a condition on every action).',
    "3. Keep titles <= 60 chars, bodies <= 320 chars, button labels <= 48 chars.",
    "4. Match the voice and pacing of EN_EXEMPLARS.",
    "5. Include meaningful stat_delta (and axis_delta when relevant) trade-offs across actions — including real risk/damage (e.g. -15 to -35 on 0-100 stats) on risky choices so failure/death endings are genuinely reachable, alongside safer or recovery choices.",
    '6. Every titleKey, bodyKey, action labelKey, action outcomeTextKey, and add_milestone milestoneKey MUST exist in enStrings (never prefix keys with "en.").',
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
