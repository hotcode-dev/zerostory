import { type HarnessDiagnostic, type WorldRecipe, WorldRecipeSchema } from "@zerostory/schema";
import { z } from "zod";
import type { ChatMessage, LlmClient } from "./llm-client.ts";

export const StudioChatMessageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1),
});
export type StudioChatMessage = z.infer<typeof StudioChatMessageSchema>;

export const StudioChatRequestSchema = z.object({
  messages: z.array(StudioChatMessageSchema).min(1),
});

export const LocaleStringEditSchema = z.object({
  locale: z.string().min(1),
  chunkId: z.string().min(1),
  key: z.string().min(1),
  value: z.string().min(1),
});
export type LocaleStringEdit = z.infer<typeof LocaleStringEditSchema>;

export const StudioChatApplySchema = z.object({
  recipe: WorldRecipeSchema.optional(),
  localeEdits: z.array(LocaleStringEditSchema).optional(),
});

const StudioChatResponseSchema = z.object({
  reply: z.string().min(1),
  changeSummary: z.string().optional(),
  updatedRecipe: WorldRecipeSchema.optional(),
  localeEdits: z.array(LocaleStringEditSchema).optional(),
});

export interface BuiltWorldSummary {
  locales: string[];
  chunks: string[];
  endings: string[];
  sampleStrings: Array<{ locale: string; chunkId: string; key: string; value: string }>;
}

export interface StudioChatContext {
  recipe: WorldRecipe;
  diagnostics?: ReadonlyArray<HarnessDiagnostic>;
  checkpointSummary?: string;
  builtWorldSummary?: BuiltWorldSummary;
}

export interface StudioChatTurnResult {
  reply: string;
  changeSummary?: string;
  proposedRecipe?: WorldRecipe;
  recipeDiff?: string[];
  localeEdits?: LocaleStringEdit[];
}

export function describeRecipeDiff(before: WorldRecipe, after: WorldRecipe): string[] {
  const changes: string[] = [];
  if (before.title !== after.title) {
    changes.push(`Title: "${before.title}" -> "${after.title}"`);
  }
  if (before.themePrompt !== after.themePrompt) {
    changes.push("Theme prompt updated");
  }
  if (before.chunkStrategy !== after.chunkStrategy) {
    changes.push(`Chunk strategy: ${before.chunkStrategy} -> ${after.chunkStrategy}`);
  }
  if (before.maxPhase !== after.maxPhase || before.ticksPerPhase !== after.ticksPerPhase) {
    changes.push(
      `Pacing: ${before.maxPhase} phases x ${before.ticksPerPhase} ticks -> ${after.maxPhase} phases x ${after.ticksPerPhase} ticks`,
    );
  }
  if (before.targetStorylets !== after.targetStorylets) {
    changes.push(`Target storylets: ${before.targetStorylets} -> ${after.targetStorylets}`);
  }
  if (before.targetEndings !== after.targetEndings) {
    changes.push(`Target endings: ${before.targetEndings} -> ${after.targetEndings}`);
  }
  if (JSON.stringify(before.locales) !== JSON.stringify(after.locales)) {
    changes.push(`Locales: ${before.locales.join(", ")} -> ${after.locales.join(", ")}`);
  }
  if (JSON.stringify(before.stats) !== JSON.stringify(after.stats)) {
    changes.push(`Stats updated (${after.stats.map((s) => s.id).join(", ")})`);
  }
  if (JSON.stringify(before.axes) !== JSON.stringify(after.axes)) {
    changes.push(`Axes updated (${after.axes.map((a) => a.id).join(", ") || "none"})`);
  }
  if (JSON.stringify(before.svgPalette) !== JSON.stringify(after.svgPalette)) {
    changes.push(`SVG palette updated (${after.svgPalette.length} colors)`);
  }
  if (JSON.stringify(before.enExemplars) !== JSON.stringify(after.enExemplars)) {
    changes.push(`EN exemplars updated (${after.enExemplars.length})`);
  }
  if (JSON.stringify(before.thExemplars) !== JSON.stringify(after.thExemplars)) {
    changes.push(`TH exemplars updated (${after.thExemplars.length})`);
  }
  if (
    before.winRateBand.min !== after.winRateBand.min ||
    before.winRateBand.max !== after.winRateBand.max
  ) {
    changes.push(
      `Win rate band: ${before.winRateBand.min}-${before.winRateBand.max} -> ${after.winRateBand.min}-${after.winRateBand.max}`,
    );
  }
  if (before.maxEndingShare !== after.maxEndingShare) {
    changes.push(`Max ending share: ${before.maxEndingShare} -> ${after.maxEndingShare}`);
  }
  if ((before.sceneArt?.packPath ?? "") !== (after.sceneArt?.packPath ?? "")) {
    changes.push(
      `Scene art pack: ${before.sceneArt?.packPath ?? "procedural"} -> ${after.sceneArt?.packPath ?? "procedural"}`,
    );
  }
  if (JSON.stringify(before.avatar ?? null) !== JSON.stringify(after.avatar ?? null)) {
    const beforeLabel = before.avatar
      ? before.avatar.mode === "vector"
        ? `vector:${before.avatar.styleId}`
        : `pack:${before.avatar.packPath}`
      : "disabled";
    const afterLabel = after.avatar
      ? after.avatar.mode === "vector"
        ? `vector:${after.avatar.styleId}`
        : `pack:${after.avatar.packPath}`
      : "disabled";
    changes.push(`Avatar: ${beforeLabel} -> ${afterLabel}`);
  }
  if (JSON.stringify(before.identity ?? null) !== JSON.stringify(after.identity ?? null)) {
    const beforeLabel = before.identity
      ? `${before.identity.weighting}${before.identity.enableProseTokens ? "+prose" : ""}`
      : "disabled";
    const afterLabel = after.identity
      ? `${after.identity.weighting}${after.identity.enableProseTokens ? "+prose" : ""}`
      : "disabled";
    changes.push(`Identity pool: ${beforeLabel} -> ${afterLabel}`);
  }
  return changes;
}

function buildStudioChatSystemPrompt(context: StudioChatContext): string {
  const sections: string[] = [
    "You are the ZeroStory Studio Fix & Edit Assistant.",
    "You help the author inspect, fix, and edit their interactive narrative world.",
    "",
    "Capabilities:",
    "1. Recipe edits: If the user asks to change theme, title, pacing, difficulty, winRateBand, maxEndingShare, stats, axes, svgPalette, sceneArt.packPath, avatar (mode, styleId, packPath, moodRules, ageStages, defaultMood), identity (weighting, countries, enableProseTokens), locales, or EN/TH exemplars — or fix Forge/Harness balance issues upstream — include the complete valid WorldRecipe in `updatedRecipe` (MUST keep `slug` unchanged) and a brief `changeSummary`.",
    "2. Built locale text edits: If a built world exists and the user asks to fix/edit specific storylet text, titles, action labels, or translations, include targeted entries in `localeEdits` with exact `locale`, `chunkId`, `key`, and new `value`.",
    "3. Q&A / advice: If the user is only asking a question or wants suggestions without applying changes yet, omit `updatedRecipe` and `localeEdits` and answer concisely in `reply`.",
    "",
    `Current WorldRecipe (slug locked to "${context.recipe.slug}"):`,
    JSON.stringify(context.recipe, null, 2),
  ];

  if (context.checkpointSummary) {
    sections.push("", `Forge checkpoint status: ${context.checkpointSummary}`);
  }

  if (context.diagnostics && context.diagnostics.length > 0) {
    const recent = context.diagnostics
      .slice(-15)
      .map((d) => `- [${d.severity.toUpperCase()} T${d.tier} ${d.code}] ${d.message}`);
    sections.push("", "Recent Forge / Harness diagnostics:", ...recent);
  }

  if (context.builtWorldSummary) {
    sections.push(
      "",
      "Built world bundle summary:",
      `- Locales: ${context.builtWorldSummary.locales.join(", ")}`,
      `- Chunks: ${context.builtWorldSummary.chunks.join(", ")}`,
      `- Endings: ${context.builtWorldSummary.endings.join(", ")}`,
    );
    if (context.builtWorldSummary.sampleStrings.length > 0) {
      sections.push(
        "- Sample locale strings (locale / chunkId / key = value):",
        ...context.builtWorldSummary.sampleStrings.map(
          (s) => `  [${s.locale}/${s.chunkId}] ${s.key} = ${JSON.stringify(s.value)}`,
        ),
      );
    }
  }

  return sections.join("\n");
}

export async function runStudioChatTurn(options: {
  llm: LlmClient;
  context: StudioChatContext;
  messages: ReadonlyArray<StudioChatMessage>;
}): Promise<StudioChatTurnResult> {
  const { llm, context, messages } = options;
  const recentMessages = messages.slice(-12);
  const chatMessages: ChatMessage[] = [
    { role: "system", content: buildStudioChatSystemPrompt(context) },
    ...recentMessages.map((m) => ({ role: m.role, content: m.content })),
  ];

  try {
    const res = await llm.completeStructured(
      "studio_chat_edit",
      StudioChatResponseSchema,
      chatMessages,
    );

    let proposedRecipe: WorldRecipe | undefined;
    let recipeDiff: string[] | undefined;

    if (res.data.updatedRecipe) {
      const normalized = WorldRecipeSchema.parse({
        ...res.data.updatedRecipe,
        slug: context.recipe.slug,
      });
      const diff = describeRecipeDiff(context.recipe, normalized);
      if (diff.length > 0) {
        proposedRecipe = normalized;
        recipeDiff = diff;
      }
    }

    const localeEdits =
      res.data.localeEdits && res.data.localeEdits.length > 0 ? res.data.localeEdits : undefined;

    return {
      reply: res.data.reply,
      changeSummary: res.data.changeSummary,
      proposedRecipe,
      recipeDiff,
      localeEdits,
    };
  } catch (err) {
    // Graceful fallback if the configured model fails strict structured JSON output
    if (err instanceof Error && err.name === "LlmHttpClientError") {
      throw err;
    }
    const textRes = await llm.completeText(chatMessages);
    return {
      reply: textRes.content.trim() || "I could not generate a structured edit for that request.",
    };
  }
}
