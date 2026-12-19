import { describe, expect, test } from "bun:test";
import { WorldRecipeSchema } from "@zerostory/schema";
import {
  LlmClient,
  type StudioChatProgressEvent,
  extractStructuredChatWip,
  runStudioChatTurn,
} from "../src/index.ts";

describe("extractStructuredChatWip", () => {
  test("extracts partial unescaped reply text and edit flags from streaming JSON", () => {
    const partial1 = '{"reply": "I will tighten the pacing\\nLine 2';
    const wip1 = extractStructuredChatWip(partial1);
    expect(wip1.replyText).toBe("I will tighten the pacing\nLine 2");
    expect(wip1.hasUpdatedRecipe).toBe(false);
    expect(wip1.hasLocaleEdits).toBe(false);

    const partial2 = '{"reply": "Done! \\"Harder\\" mode ready.", "updatedRecipe": {"slug": "test"';
    const wip2 = extractStructuredChatWip(partial2);
    expect(wip2.replyText).toBe('Done! "Harder" mode ready.');
    expect(wip2.hasUpdatedRecipe).toBe(true);
    expect(wip2.hasLocaleEdits).toBe(false);
  });
});

describe("LlmClient & runStudioChatTurn streaming", () => {
  test("streams SSE reasoning + content deltas and reports live tokensPerSec", async () => {
    const recipe = WorldRecipeSchema.parse({
      slug: "stream-island",
      title: "Stream Island",
      themePrompt: "Survive a coastal storm.",
      locales: ["en", "th"],
      chunkStrategy: "by_phase",
      ticksPerPhase: 3,
      maxPhase: 3,
      targetStorylets: 12,
      targetEndings: 3,
      stats: [
        {
          id: "hp",
          labelEn: "Health",
          labelTh: "พลังชีวิต",
          initial: 100,
          min: 0,
          max: 100,
          critical: true,
        },
      ],
      axes: [],
      svgPalette: ["#102030", "#203040", "#304050", "#405060"],
      enExemplars: ["The tide rises."],
      thExemplars: ["น้ำทะเลหนุนสูง"],
      winRateBand: { min: 0.25, max: 0.6 },
      maxEndingShare: 0.5,
    });

    const fullJson = JSON.stringify({
      reply: "Updated the title to Tempest Island.",
      changeSummary: "Renamed title",
      updatedRecipe: { ...recipe, title: "Tempest Island" },
    });

    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname.endsWith("/chat/completions")) {
          const encoder = new TextEncoder();
          const chunks = [
            `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "Checking recipe title..." } }] })}\n\n`,
            `data: ${JSON.stringify({ choices: [{ delta: { content: fullJson.slice(0, 45) } }] })}\n\n`,
            `data: ${JSON.stringify({ choices: [{ delta: { content: fullJson.slice(45) }, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 48 } })}\n\n`,
            "data: [DONE]\n\n",
          ];
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              for (const c of chunks) {
                controller.enqueue(encoder.encode(c));
              }
              controller.close();
            },
          });
          return new Response(stream, {
            headers: { "Content-Type": "text/event-stream; charset=utf-8" },
          });
        }
        return new Response("Not found", { status: 404 });
      },
    });

    try {
      const llm = new LlmClient({
        config: {
          baseUrl: `http://127.0.0.1:${server.port}/v1`,
          model: "mock-stream",
          structuredOutputMode: "json_schema",
          timeoutMs: 10_000,
        },
      });

      const events: StudioChatProgressEvent[] = [];
      const result = await runStudioChatTurn({
        llm,
        context: { recipe },
        messages: [{ role: "user", content: "Rename to Tempest Island" }],
        onProgress: (ev) => events.push(ev),
      });

      expect(result.reply).toBe("Updated the title to Tempest Island.");
      expect(result.proposedRecipe?.title).toBe("Tempest Island");
      expect(result.metrics?.completionTokens).toBe(48);
      expect(result.metrics?.tokensPerSec).toBeGreaterThan(0);

      expect(events.length).toBeGreaterThanOrEqual(3);
      expect(events[0]?.phase).toBe("thinking");
      expect(events[0]?.reasoningText).toContain("Checking recipe title");
      expect(events.some((e) => e.wipText.includes("Updated the title"))).toBe(true);
      expect(events.some((e) => e.phase === "editing")).toBe(true);
      expect(events.some((e) => e.tokensPerSec > 0)).toBe(true);
    } finally {
      server.stop(true);
    }
  });
});
