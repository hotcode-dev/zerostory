import {
  AvatarAgeStageRuleSchema,
  AvatarMoodSchema,
  AvatarStyleIdSchema,
  Depth1PredicateSchema,
  type HarnessDiagnostic,
  type WorldRecipe,
  WorldRecipeSchema,
} from "@zerostory/schema";
import { z } from "zod";
import {
  type ChatMessage,
  type LlmClient,
  type LlmMetrics,
  LlmStructuredParseError,
} from "./llm-client.ts";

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

// Non-recursive avatar schema (Depth1PredicateSchema instead of z.lazy PredicateSchema)
// so z.toJSONSchema produces zero recursive $ref entries for strict json_schema providers.
const ChatAvatarMoodRuleSchema = z.object({
  mood: AvatarMoodSchema,
  priority: z.number().int(),
  condition: Depth1PredicateSchema,
});

const ChatAvatarRuleFields = {
  moodRules: z.array(ChatAvatarMoodRuleSchema).default([]),
  ageStages: z.array(AvatarAgeStageRuleSchema).optional(),
  defaultMood: AvatarMoodSchema.default("neutral"),
};

const ChatAvatarConfigSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("vector"),
    styleId: AvatarStyleIdSchema,
    ...ChatAvatarRuleFields,
  }),
  z.object({
    mode: z.literal("pack"),
    packPath: z.string().min(1),
    ...ChatAvatarRuleFields,
  }),
]);

const ChatWorldRecipeSchema = WorldRecipeSchema.extend({
  avatar: ChatAvatarConfigSchema.optional(),
});

const StudioChatResponseSchema = z.object({
  reply: z.string().min(1),
  changeSummary: z.string().optional(),
  updatedRecipe: ChatWorldRecipeSchema.optional(),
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

export interface StudioChatProgressEvent {
  phase: "thinking" | "generating" | "editing" | "fallback";
  statusText: string;
  wipText: string;
  reasoningText?: string;
  completionTokens: number;
  tokensPerSec: number;
  elapsedMs: number;
}

export interface StudioChatTurnResult {
  reply: string;
  changeSummary?: string;
  proposedRecipe?: WorldRecipe;
  recipeDiff?: string[];
  localeEdits?: LocaleStringEdit[];
  metrics?: LlmMetrics;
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
    if (beforeLabel !== afterLabel) {
      changes.push(`Avatar: ${beforeLabel} -> ${afterLabel}`);
    }
    if (before.avatar && after.avatar) {
      if (before.avatar.defaultMood !== after.avatar.defaultMood) {
        changes.push(
          `Avatar default mood: ${before.avatar.defaultMood} -> ${after.avatar.defaultMood}`,
        );
      }
      if (JSON.stringify(before.avatar.moodRules) !== JSON.stringify(after.avatar.moodRules)) {
        const moods = after.avatar.moodRules.map((r) => r.mood).join(", ");
        changes.push(
          `Avatar mood rules: ${before.avatar.moodRules.length} -> ${after.avatar.moodRules.length}${moods ? ` (${moods})` : ""}`,
        );
      }
      if (
        JSON.stringify(before.avatar.ageStages ?? []) !==
        JSON.stringify(after.avatar.ageStages ?? [])
      ) {
        changes.push(
          `Avatar age stages: ${before.avatar.ageStages?.length ?? 0} -> ${after.avatar.ageStages?.length ?? 0}`,
        );
      }
    }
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
    "1. Recipe edits: Whenever the user asks to change, add, or remove ANY recipe setting — theme, title, pacing, difficulty, winRateBand, maxEndingShare, stats, axes, svgPalette, sceneArt.packPath, avatar (mode, styleId, packPath, moodRules, ageStages, defaultMood), identity (weighting, countries, enableProseTokens), locales, or EN/TH exemplars — or fix Forge/Harness balance issues upstream — you MUST include the complete valid WorldRecipe in `updatedRecipe` (MUST keep `slug` unchanged and preserve all unedited fields) and a brief `changeSummary`. Never just describe recipe edits in `reply` without including `updatedRecipe`.",
    '2. Avatar moodRules schema: Each item in `avatar.moodRules` has `{ mood, priority, condition }` where `mood` is one of `"neutral" | "happy" | "stressed" | "distressed" | "triumphant" | "dead"`, `priority` is an integer (higher wins), and `condition` is a predicate such as `{ "op": "cmp", "target": "stat", "id": "<statId>", "cmp": "lt" | "lte" | "eq" | "gte" | "gt", "value": <number> }` (or `target: "axis"` for axes, or `op: "and" | "or"` with `predicates: [...]`). Only reference stat/axis IDs declared in the recipe.',
    "3. Built locale text edits: If a built world exists and the user asks to fix/edit specific storylet text, titles, action labels, or translations, include targeted entries in `localeEdits` with exact `locale`, `chunkId`, `key`, and new `value`.",
    "4. Q&A / advice: If the user is only asking a question or wants suggestions without applying changes yet, omit `updatedRecipe` and `localeEdits` and answer concisely in `reply`.",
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

export function extractStructuredChatWip(raw: string): {
  replyText: string;
  hasUpdatedRecipe: boolean;
  hasLocaleEdits: boolean;
} {
  let replyText = "";
  const match = /"reply"\s*:\s*"/.exec(raw);
  if (match) {
    let i = match.index + match[0].length;
    while (i < raw.length) {
      const ch = raw[i] as string;
      if (ch === '"') {
        break;
      }
      if (ch === "\\") {
        const next = raw[i + 1];
        if (next === undefined) break;
        if (next === "n") {
          replyText += "\n";
          i += 2;
        } else if (next === "r") {
          replyText += "\r";
          i += 2;
        } else if (next === "t") {
          replyText += "\t";
          i += 2;
        } else if (next === '"' || next === "\\" || next === "/") {
          replyText += next;
          i += 2;
        } else if (next === "u" && i + 5 < raw.length) {
          const hex = raw.slice(i + 2, i + 6);
          const code = Number.parseInt(hex, 16);
          if (!Number.isNaN(code)) {
            replyText += String.fromCharCode(code);
          }
          i += 6;
        } else {
          replyText += next;
          i += 2;
        }
      } else {
        replyText += ch;
        i++;
      }
    }
  }

  return {
    replyText,
    hasUpdatedRecipe: /"updatedRecipe"\s*:/.test(raw),
    hasLocaleEdits: /"localeEdits"\s*:/.test(raw),
  };
}

const CMP_ALIASES: Record<string, "lt" | "lte" | "eq" | "gte" | "gt"> = {
  "<": "lt",
  lt: "lt",
  "<=": "lte",
  lte: "lte",
  "=": "eq",
  "==": "eq",
  "===": "eq",
  eq: "eq",
  ">=": "gte",
  gte: "gte",
  ">": "gt",
  gt: "gt",
};

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function normalizePredicate(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;

  if (raw.op === "and" || raw.op === "or") {
    return {
      ...raw,
      predicates: Array.isArray(raw.predicates) ? raw.predicates.map(normalizePredicate) : [],
    };
  }
  if (raw.op === "not") {
    return {
      ...raw,
      predicate: normalizePredicate(raw.predicate),
    };
  }
  if (raw.op === "cmp") {
    const cmpKey =
      typeof raw.cmp === "string" ? CMP_ALIASES[raw.cmp.trim().toLowerCase()] : undefined;
    const value = typeof raw.value === "string" ? Number(raw.value) : raw.value;
    return {
      ...raw,
      ...(cmpKey ? { cmp: cmpKey } : {}),
      value,
    };
  }
  if (raw.op === "cmp_phase") {
    const cmpKey =
      typeof raw.cmp === "string" ? CMP_ALIASES[raw.cmp.trim().toLowerCase()] : undefined;
    const value = typeof raw.value === "string" ? Number(raw.value) : raw.value;
    return {
      ...raw,
      ...(cmpKey ? { cmp: cmpKey } : {}),
      value,
    };
  }

  // Shorthand recovery: { stat: "hp", cmp: "<=", value: 25 } or { stat: "hp", op: "<=", value: 25 }
  const statId = typeof raw.stat === "string" ? raw.stat : undefined;
  const axisId = typeof raw.axis === "string" ? raw.axis : undefined;
  if (statId || axisId) {
    const rawCmp =
      typeof raw.cmp === "string"
        ? raw.cmp
        : typeof raw.op === "string"
          ? raw.op
          : typeof raw.operator === "string"
            ? raw.operator
            : undefined;
    const cmpKey = rawCmp ? CMP_ALIASES[rawCmp.trim().toLowerCase()] : undefined;
    const value = typeof raw.value === "string" ? Number(raw.value) : raw.value;
    if (cmpKey && typeof value === "number" && Number.isFinite(value)) {
      return {
        op: "cmp",
        target: statId ? "stat" : "axis",
        id: statId ?? axisId,
        cmp: cmpKey,
        value,
      };
    }
  }

  return raw;
}

export function normalizeProposedRecipe(
  current: WorldRecipe,
  candidate: Record<string, unknown>,
): WorldRecipe {
  const merged: Record<string, unknown> = {
    ...current,
    ...candidate,
    slug: current.slug,
  };

  if (isRecord(candidate.avatar)) {
    const mergedAvatar: Record<string, unknown> = {
      ...(current.avatar ?? {}),
      ...candidate.avatar,
    };
    if (Array.isArray(mergedAvatar.moodRules)) {
      mergedAvatar.moodRules = mergedAvatar.moodRules.map((rule) => {
        if (!isRecord(rule)) return rule;
        const priority =
          typeof rule.priority === "string" ? Number.parseInt(rule.priority, 10) : rule.priority;
        return {
          ...rule,
          priority:
            typeof priority === "number" && Number.isFinite(priority) ? Math.round(priority) : 50,
          condition: normalizePredicate(rule.condition),
        };
      });
    }
    merged.avatar = mergedAvatar;
  }

  return WorldRecipeSchema.parse(merged);
}

function tryRescueStructuredChatResponse(
  raw: string,
  context: StudioChatContext,
  metrics: LlmMetrics,
): StudioChatTurnResult | null {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const jsonText =
    fenceMatch?.[1]?.trim() ??
    (() => {
      const first = trimmed.indexOf("{");
      const last = trimmed.lastIndexOf("}");
      return first !== -1 && last > first ? trimmed.slice(first, last + 1) : trimmed;
    })();

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || typeof parsed.reply !== "string" || !parsed.reply.trim()) {
    return null;
  }

  let proposedRecipe: WorldRecipe | undefined;
  let recipeDiff: string[] | undefined;
  const rawRecipe = isRecord(parsed.updatedRecipe)
    ? parsed.updatedRecipe
    : isRecord(parsed.recipe)
      ? parsed.recipe
      : null;

  if (rawRecipe) {
    try {
      const normalized = normalizeProposedRecipe(context.recipe, rawRecipe);
      const diff = describeRecipeDiff(context.recipe, normalized);
      if (diff.length > 0) {
        proposedRecipe = normalized;
        recipeDiff = diff;
      }
    } catch {
      return null;
    }
  }

  let localeEdits: LocaleStringEdit[] | undefined;
  if (Array.isArray(parsed.localeEdits) && parsed.localeEdits.length > 0) {
    const parsedEdits = z.array(LocaleStringEditSchema).safeParse(parsed.localeEdits);
    if (parsedEdits.success && parsedEdits.data.length > 0) {
      localeEdits = parsedEdits.data;
    }
  }

  return {
    reply: parsed.reply,
    changeSummary: typeof parsed.changeSummary === "string" ? parsed.changeSummary : undefined,
    proposedRecipe,
    recipeDiff,
    localeEdits,
    metrics,
  };
}

export async function runStudioChatTurn(options: {
  llm: LlmClient;
  context: StudioChatContext;
  messages: ReadonlyArray<StudioChatMessage>;
  onProgress?: (event: StudioChatProgressEvent) => void;
}): Promise<StudioChatTurnResult> {
  const { llm, context, messages, onProgress } = options;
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
      onProgress
        ? {
            onDelta: (progress) => {
              const wip = extractStructuredChatWip(progress.content);
              let phase: StudioChatProgressEvent["phase"] = "generating";
              let statusText = "Generating reply...";

              if (progress.content.length === 0 && progress.reasoning.length > 0) {
                phase = "thinking";
                statusText = "Reasoning...";
              } else if (wip.hasUpdatedRecipe) {
                phase = "editing";
                statusText = "Drafting recipe edits...";
              } else if (wip.hasLocaleEdits) {
                phase = "editing";
                statusText = "Drafting text edits...";
              } else if (wip.replyText.length > 0) {
                phase = "generating";
                statusText = "Writing reply...";
              } else {
                phase = "generating";
                statusText = "Preparing structured edits...";
              }

              onProgress({
                phase,
                statusText,
                wipText: wip.replyText,
                ...(progress.reasoning ? { reasoningText: progress.reasoning.slice(-800) } : {}),
                completionTokens: progress.completionTokens,
                tokensPerSec: progress.tokensPerSec,
                elapsedMs: progress.elapsedMs,
              });
            },
          }
        : undefined,
    );

    let proposedRecipe: WorldRecipe | undefined;
    let recipeDiff: string[] | undefined;

    if (res.data.updatedRecipe) {
      const normalized = normalizeProposedRecipe(
        context.recipe,
        res.data.updatedRecipe as unknown as Record<string, unknown>,
      );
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
      metrics: res.metrics,
    };
  } catch (err) {
    // Graceful fallback if the configured model fails strict structured JSON output
    if (
      err instanceof Error &&
      (err.name === "LlmHttpClientError" ||
        err.name === "AbortError" ||
        err.message.toLowerCase().includes("aborted"))
    ) {
      throw err;
    }
    if (err instanceof LlmStructuredParseError) {
      const rescued = tryRescueStructuredChatResponse(err.raw, context, err.metrics);
      if (rescued) {
        return rescued;
      }
    }
    onProgress?.({
      phase: "fallback",
      statusText: "Retrying as plain reply...",
      wipText: "",
      completionTokens: 0,
      tokensPerSec: 0,
      elapsedMs: 0,
    });
    const textRes = await llm.completeText(
      chatMessages,
      undefined,
      onProgress
        ? {
            onDelta: (progress) => {
              onProgress({
                phase: "fallback",
                statusText:
                  progress.content.length === 0 && progress.reasoning.length > 0
                    ? "Reasoning..."
                    : "Writing reply...",
                wipText: progress.content,
                ...(progress.reasoning ? { reasoningText: progress.reasoning.slice(-800) } : {}),
                completionTokens: progress.completionTokens,
                tokensPerSec: progress.tokensPerSec,
                elapsedMs: progress.elapsedMs,
              });
            },
          }
        : undefined,
    );
    return {
      reply: textRes.content.trim() || "I could not generate a structured edit for that request.",
      metrics: textRes.metrics,
    };
  }
}
