export interface RecordedLlmRequest {
  path: string;
  body: Record<string, unknown>;
}

export interface MockLlmServerHandle {
  baseUrl: string;
  requests: RecordedLlmRequest[];
  stop(): void;
}

const PREMISES = [
  "Driftwood wreckage washes onto the golden shore at sunrise with scattered crates.",
  "Towering coconut palms bend in the warm coastal trade winds above the dunes.",
  "Shallow coral tidepools shimmer with trapped shellfish during low tide.",
  "Steep volcanic cliffs overlook the shipping lane with dry brush for a beacon.",
  "A cool freshwater spring trickles through moss-covered basalt boulders inland.",
  "Overgrown jungle vines conceal an abandoned stone cairn and rusted compass.",
  "Sudden tropical squall drums heavy silver rain across the dense palm canopy.",
  "Moonlit lagoon reflects distant freighter deck lights flickering past the reef.",
  "Bitter salt spray stings your face near the jagged outer breakwater rocks.",
  "Quiet cove shelters a weathered wooden skiff tucked beneath mangrove roots.",
  "Wind-carved limestone arches echo with nesting seabirds above the southern headland.",
  "Black obsidian shingle crunches underfoot beside a sunken brass telescope casing.",
];

function translateMockToThai(batch: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(batch)) {
    const tokens = val.match(/\{\{[^}]+\}\}/g) ?? [];
    const tokenSuffix = tokens.length > 0 ? ` ${tokens.join(" ")}` : "";
    if (key === "ui.phase_label") {
      out[key] = "วันที่";
    } else if (key === "ui.turn_label") {
      out[key] = "ตา";
    } else if (key === "ui.key_milestones") {
      out[key] = "เหตุการณ์สำคัญ";
    } else if (key.endsWith(".label")) {
      out[key] = `เลือกดำเนินการทันที${tokenSuffix}`.slice(0, 44);
    } else if (key.endsWith(".title")) {
      out[key] = `เหตุการณ์บนเกาะร้าง${tokenSuffix}`.slice(0, 56);
    } else {
      out[key] = `คุณเผชิญเหตุการณ์สำคัญกลางเกาะร้างท่ามกลางลมทะเลและแสงแดด${tokenSuffix}`;
    }
  }
  return out;
}

export interface MockLlmServerOptions {
  omitFlareGunInDay1?: boolean;
}

export function startMockLlmServer(options?: MockLlmServerOptions): MockLlmServerHandle {
  const requests: RecordedLlmRequest[] = [];
  let storyletCounter = 0;

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);

      if (url.pathname.endsWith("/models") && req.method === "GET") {
        return Response.json({ data: [{ id: "mock-qwen4-35b" }] });
      }

      if (url.pathname.endsWith("/chat/completions") && req.method === "POST") {
        const body = (await req.json()) as Record<string, unknown>;
        requests.push({ path: url.pathname, body });

        const messages = (body.messages as Array<{ role: string; content: string }>) ?? [];
        const sys = messages[0]?.content ?? "";
        const usr = messages[messages.length - 1]?.content ?? "";

        let content = "OK";

        if (sys.includes("ZeroStory Studio Fix & Edit Assistant")) {
          const recipeMatch = sys.match(/Current WorldRecipe[^\n]*:\n(\{[\s\S]*?\n\})(?:\n\n|$)/);
          const currentRecipe = recipeMatch?.[1]
            ? (JSON.parse(recipeMatch[1]) as Record<string, unknown>)
            : null;
          if (usr.toLowerCase().includes("rename") || usr.toLowerCase().includes("locale")) {
            content = JSON.stringify({
              reply: "Updated the global world title string in English.",
              changeSummary: "Edit English world title string",
              localeEdits: [
                {
                  locale: "en",
                  chunkId: "global",
                  key: "ui.world_title",
                  value: "Stormbound Island Edited",
                },
              ],
            });
          } else if (usr.toLowerCase().includes("title") && currentRecipe) {
            content = JSON.stringify({
              reply: "Updated the world title to Stormbound Island.",
              changeSummary: "Update world title",
              updatedRecipe: {
                ...currentRecipe,
                title: "Stormbound Island",
              },
            });
          } else {
            content = JSON.stringify({
              reply: "Your world recipe looks balanced and ready to forge.",
            });
          }
        } else if (sys.includes("Delta Phase Expansion")) {
          const parsedUsr = JSON.parse(usr) as { phasesToAdd?: number[] };
          const phasesToAdd = parsedUsr.phasesToAdd ?? [3];
          const newOutline = phasesToAdd.map((p, idx) => ({
            id: `s_phase_${p}_${idx + 1}`,
            chunkId: `day-${p}`,
            phase: p,
            bgTag: "beach_day",
            isBeatCheckpoint: true,
            premise: `Expanded encounter for phase ${p}`,
            producesFlags: [],
            requiresFlags: [],
          }));
          content = JSON.stringify({
            outline: newOutline,
            newBgTags: [],
            newFlags: [],
            newItems: [],
            newEndings: [],
            newGlobalEn: {},
          });
        } else if (sys.includes("Stage 1")) {
          const targetMatch = usr.match(/"targetStorylets"\s*:\s*(\d+)/);
          const outlineLen = Math.max(10, Number(targetMatch?.[1] ?? 10));
          const outline = Array.from({ length: outlineLen }, (_, idx) => ({
            id: `s${idx + 1}`,
            chunkId: idx < 5 ? "day-1" : "day-2",
            phase: idx < 5 ? 1 : 2,
            bgTag: idx < 5 ? "beach_day" : "jungle_night",
            isBeatCheckpoint: idx === 0 || idx === 5,
            premise: PREMISES[idx] ?? `Unique island encounter ${idx + 1}`,
            producesFlags: idx === 5 ? ["signal_lit"] : [],
            requiresFlags: [],
          }));

          content = JSON.stringify({
            bible: {
              stats: ["health", "hydration"],
              axes: ["cautious_bold"],
              flags: ["signal_lit", "camp_built"],
              items: ["flare_gun"],
              phases: [1, 2],
              bgTags: [
                { id: "beach_day", brief: "Sunny deserted beach" },
                { id: "jungle_night", brief: "Starlit tropical jungle" },
              ],
              endings: [
                {
                  id: "end_rescue",
                  priority: 1,
                  category: "rescue",
                  trigger: options?.omitFlareGunInDay1
                    ? {
                        op: "and",
                        predicates: [
                          { op: "has_flag", flag: "signal_lit" },
                          { op: "has_item", item: "flare_gun" },
                        ],
                      }
                    : { op: "has_flag", flag: "signal_lit" },
                  titleKey: "end.rescue.title",
                  epilogueKey: "end.rescue.epilogue",
                  bgTag: "beach_day",
                },
                {
                  id: "end_death",
                  priority: 100,
                  category: "death",
                  trigger: {
                    op: "or",
                    predicates: [
                      { op: "cmp", target: "stat", id: "health", cmp: "lte", value: 0 },
                      { op: "cmp_phase", cmp: "gte", value: 3 },
                    ],
                  },
                  titleKey: "end.death.title",
                  epilogueKey: "end.death.epilogue",
                  bgTag: "jungle_night",
                },
              ],
              archetypes: [
                {
                  id: "arch_survivor",
                  titleKey: "arch.survivor",
                  priority: 1,
                  condition: { op: "cmp_phase", cmp: "gte", value: 1 },
                },
              ],
              outline,
            },
            globalEn: {
              "arch.survivor": "Island Pathfinder",
              "end.rescue.title": "Rescued at Dawn",
              "end.rescue.epilogue": "A freighter spots your flare on Day {{phase}}.",
              "end.death.title": "Lost to the Tide",
              "end.death.epilogue": "The island claims you on Day {{phase}}.",
            },
          });
        } else if (sys.includes("Stage 2")) {
          storyletCounter++;
          const idMatch = usr.match(/"id"\s*:\s*"([^"]+)"/) ?? usr.match(/id "([^"]+)"/);
          const chunkMatch = usr.match(/"chunkId"\s*:\s*"([^"]+)"/) ?? usr.match(/chunk "([^"]+)"/);
          const bgMatch = usr.match(/"bgTag"\s*:\s*"([^"]+)"/) ?? usr.match(/bgTag "([^"]+)"/);

          const id = idMatch?.[1] ?? `s_gen_${storyletCounter}`;
          const chunkId = chunkMatch?.[1] ?? "day-1";
          const bgTag = bgMatch?.[1] ?? "beach_day";
          const isDay2 = chunkId === "day-2";
          const isMissingProducerBridge = usr.includes('"reason":"missing_producer"');
          const missingItemMatch = usr.match(/"missingItem"\s*:\s*"([^"]+)"/);
          const missingFlagMatch = usr.match(/"missingFlag"\s*:\s*"([^"]+)"/);
          const premise = isMissingProducerBridge
            ? `Unique recovery bridge ${storyletCounter} for ${missingItemMatch?.[1] ?? missingFlagMatch?.[1] ?? id} near the salt marsh jetty.`
            : (PREMISES[(storyletCounter - 1) % PREMISES.length] ?? `Scene ${id}`);

          const action1Effects: Array<Record<string, unknown>> = isMissingProducerBridge
            ? [
                ...(missingItemMatch?.[1] ? [{ op: "add_item", item: missingItemMatch[1] }] : []),
                ...(missingFlagMatch?.[1] ? [{ op: "set_flag", flag: missingFlagMatch[1] }] : []),
                { op: "stat_delta", stat: "hydration", delta: -5 },
              ]
            : isDay2
              ? [
                  { op: "set_flag", flag: "signal_lit" },
                  { op: "stat_delta", stat: "health", delta: -5 },
                ]
              : [
                  ...(options?.omitFlareGunInDay1 ? [] : [{ op: "add_item", item: "flare_gun" }]),
                  { op: "stat_delta", stat: "hydration", delta: -10 },
                ];

          content = JSON.stringify({
            storylet: {
              id,
              chunkId,
              titleKey: `${id}.title`,
              bodyKey: `${id}.body`,
              bgTag,
              condition:
                isDay2 && !isMissingProducerBridge
                  ? { op: "cmp_phase", cmp: "gte", value: 2 }
                  : undefined,
              isBeatCheckpoint: id === "s1" || id === "s6",
              priority: id === "s1" || id === "s6" ? 1 : 10,
              weight: 10,
              cooldownTurns: 2,
              repeatable: id === "s5" || id === "s10",
              actions: [
                {
                  id: `${id}_a1`,
                  labelKey: `${id}.a1.label`,
                  outcomeTextKey: `${id}.a1.outcome`,
                  timeCost: 6,
                  effects: action1Effects,
                },
                {
                  id: `${id}_a2`,
                  labelKey: `${id}.a2.label`,
                  outcomeTextKey: `${id}.a2.outcome`,
                  timeCost: 6,
                  effects: [
                    { op: "stat_delta", stat: "health", delta: -40 },
                    { op: "set_flag", flag: "camp_built" },
                  ],
                },
              ],
            },
            enStrings: {
              [`${id}.title`]: `Encounter ${storyletCounter}`,
              [`${id}.body`]: `${premise} Day {{phase}} HP {{stat.health}}.`,
              [`${id}.a1.label`]: `Take bold route ${storyletCounter}`,
              [`${id}.a1.outcome`]: "You push forward despite the heat.",
              [`${id}.a2.label`]: `Rest and conserve ${storyletCounter}`,
              [`${id}.a2.outcome`]: "You pause to steady your breath.",
            },
          });
        } else if (sys.includes("Stage 3")) {
          const isNight =
            usr.toLowerCase().includes("night") || usr.toLowerCase().includes("jungle");
          content = JSON.stringify(
            isNight
              ? {
                  biome: "jungle",
                  timeOfDay: "night",
                  weather: "clear",
                  lighting: "moonlit",
                  motif: "campfire",
                  accentHex: "#F4A261",
                }
              : {
                  biome: "coast",
                  timeOfDay: "day",
                  weather: "clear",
                  lighting: "warm",
                  motif: "palm_grove",
                  accentHex: "#F4A261",
                },
          );
        } else if (sys.includes("Translate the following JSON")) {
          const jsonPart = usr.split("\n\nRespond with a valid JSON object")[0] ?? usr;
          const batch = JSON.parse(jsonPart) as Record<string, string>;
          content = JSON.stringify(translateMockToThai(batch));
        }

        return Response.json({
          id: "mock-chat",
          choices: [{ index: 0, message: { role: "assistant", content } }],
          usage: { prompt_tokens: 500, completion_tokens: 150 },
        });
      }

      return new Response("Not Found", { status: 404 });
    },
  });

  return {
    baseUrl: `http://127.0.0.1:${server.port}/v1`,
    requests,
    stop: () => server.stop(true),
  };
}
