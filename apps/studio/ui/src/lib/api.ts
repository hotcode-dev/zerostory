import type { PipelineEvent, ProviderConfig, StudioSettings, WorldRecipe } from "@zerostory/schema";

export interface ProjectSummary {
  slug: string;
  title: string;
  hasDist: boolean;
  hasReport: boolean;
}

export type ForgeStage = "stage1" | "stage2" | "stage3" | "stage4" | "stage5" | "stage6";
export type EditableStage = "stage1" | "stage2" | "stage3" | "stage5";

export interface StageProgressStats {
  total: number;
  done: number;
  missing: number;
  error: number;
  changed: number;
}

export interface StageRunFilter {
  missing?: boolean;
  error?: boolean;
  changed?: boolean;
  all?: boolean;
}

export interface ImpactDiagnostic {
  code: string;
  severity: "error" | "warning";
  stage: string;
  itemId?: string;
  message: string;
}

export interface ImpactPlan {
  hardErrors: ImpactDiagnostic[];
  softWarnings: ImpactDiagnostic[];
  stages: {
    stage1: {
      action: "skip" | "sync_metadata" | "expand_phases" | "generate_full";
      addedPhases: number[];
      estimatedLlmCalls: number;
    };
    stage2: {
      toGenerate: string[];
      toRegenerate: string[];
      preserved: string[];
      archived: string[];
      estimatedLlmCalls: number;
    };
    stage3: {
      toGenerate: string[];
      toRegenerate: string[];
      preserved: string[];
      estimatedLlmCalls: number;
    };
    stage4: { willRun: boolean };
    stage5: {
      perLocale: Record<string, { keysToTranslate: string[]; preservedCount: number }>;
      estimatedLlmCalls: number;
    };
    stage6: { willExport: boolean };
  };
  totalEstimatedLlmCalls: number;
}

export interface ForgeCheckpointProgress {
  hasCheckpoint: boolean;
  hasLatestCheckpoint: boolean;
  stage1Stale: boolean;
  stage1Done: boolean;
  stage2Done: number;
  stage2Total: number;
  stage3Done: number;
  stage3Total: number;
  stage5Done: number;
  stage5Total: number;
  stageStats: {
    stage1: StageProgressStats;
    stage2: StageProgressStats;
    stage3: StageProgressStats;
    stage5: StageProgressStats;
  };
  nextStage: ForgeStage;
  hardErrors?: ImpactDiagnostic[];
  softWarnings?: ImpactDiagnostic[];
  impactPlan?: ImpactPlan;
}

export interface StageArtifactSummary {
  stage1: { exists: boolean; isOverride: boolean };
  stage2: { items: string[]; overrides: string[] };
  stage3: { items: string[]; overrides: string[] };
  stage5: { items: string[]; overrides: string[] };
}

export interface StageArtifactResponse {
  stage: EditableStage;
  itemKey: string | null;
  data: unknown;
  isOverride: boolean;
}

export interface RunStatusResponse {
  active: boolean;
  activeStage: string | null;
  progress: ForgeCheckpointProgress;
}

export interface ChatMessageInput {
  role: "user" | "assistant";
  content: string;
}

export interface LocaleStringEdit {
  locale: string;
  chunkId: string;
  key: string;
  value: string;
}

export interface ChatMetrics {
  tokensPerSec: number;
  promptTokens: number;
  completionTokens: number;
  durationMs: number;
}

export interface ChatStreamProgress {
  phase: "thinking" | "generating" | "editing" | "fallback";
  statusText: string;
  wipText: string;
  reasoningText?: string;
  completionTokens: number;
  tokensPerSec: number;
  elapsedMs: number;
}

export interface ChatTurnResponse {
  reply: string;
  changeSummary?: string;
  proposedRecipe?: WorldRecipe;
  recipeDiff?: string[];
  localeEdits?: LocaleStringEdit[];
  metrics?: ChatMetrics;
}

export interface ApplyChatResponse {
  applied: boolean;
  recipeUpdated: boolean;
  localeEditsApplied: number;
}

export interface SettingsResponse {
  config: StudioSettings;
  hasApiKey: boolean;
  apiKeySource?: "saved" | "env" | "none";
  hasTranslationApiKey?: boolean;
  translationApiKeySource?: "saved" | "env" | "none";
}

export type SaveSettingsPayload = StudioSettings & {
  apiKey?: string;
  clearApiKey?: boolean;
  translationApiKey?: string;
  clearTranslationApiKey?: boolean;
};

export type TestProviderPayload = ProviderConfig & {
  apiKey?: string;
  useTranslationKey?: boolean;
};

async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data;
}

export const studioApi = {
  getSettings: () => apiJson<SettingsResponse>("/api/settings"),
  saveSettings: (payload: SaveSettingsPayload) =>
    apiJson<SettingsResponse>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  fetchModels: (payload: { baseUrl: string; apiKey?: string; timeoutMs?: number }) =>
    apiJson<{ models: string[] }>("/api/provider/models", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  testProvider: (payload?: TestProviderPayload) =>
    apiJson<{ ok: boolean; models: string[]; tokensPerSec: number }>("/api/provider/test", {
      method: "POST",
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    }),
  listProjects: () => apiJson<{ projects: ProjectSummary[] }>("/api/projects"),
  createProject: (slug: string, title: string) =>
    apiJson<{ slug: string; recipe: WorldRecipe }>("/api/projects", {
      method: "POST",
      body: JSON.stringify({ slug, title }),
    }),
  getRecipe: (slug: string) => apiJson<WorldRecipe>(`/api/projects/${slug}/recipe`),
  saveRecipe: (slug: string, recipe: WorldRecipe) =>
    apiJson<WorldRecipe>(`/api/projects/${slug}/recipe`, {
      method: "PUT",
      body: JSON.stringify(recipe),
    }),
  getPlan: (slug: string) => apiJson<ImpactPlan>(`/api/projects/${slug}/plan`),
  getRunStatus: (slug: string) => apiJson<RunStatusResponse>(`/api/projects/${slug}/runs/status`),
  listStages: (slug: string) =>
    apiJson<{ stages: StageArtifactSummary }>(`/api/projects/${slug}/stages`),
  getStageArtifact: (slug: string, stage: EditableStage, itemKey?: string) =>
    apiJson<StageArtifactResponse>(
      `/api/projects/${slug}/stages/${stage}${itemKey ? `?item=${encodeURIComponent(itemKey)}` : ""}`,
    ),
  saveStageArtifact: (slug: string, stage: EditableStage, data: unknown, itemKey?: string) =>
    apiJson<{
      ok: boolean;
      stage: EditableStage;
      itemKey: string | null;
      data: unknown;
      isOverride: boolean;
    }>(
      `/api/projects/${slug}/stages/${stage}${itemKey ? `?item=${encodeURIComponent(itemKey)}` : ""}`,
      {
        method: "PUT",
        body: JSON.stringify(data),
      },
    ),
  startRun: (
    slug: string,
    options?: {
      cleanCache?: boolean;
      preserveCheckpoints?: boolean;
      stages?: ForgeStage[];
      stageRunFilter?: StageRunFilter;
      skipPlaywright?: boolean;
      skipTranslation?: boolean;
    },
  ) =>
    apiJson<{ started: boolean; slug: string }>(`/api/projects/${slug}/runs`, {
      method: "POST",
      body: JSON.stringify(options ?? {}),
    }),
  stopRun: (slug: string) =>
    apiJson<{ stopped: boolean; cancelled: boolean }>(`/api/projects/${slug}/runs/active`, {
      method: "DELETE",
    }),
  cancelRun: (slug: string) =>
    apiJson<{ stopped: boolean; cancelled: boolean }>(`/api/projects/${slug}/runs/active`, {
      method: "DELETE",
    }),
  sendChat: (slug: string, messages: ChatMessageInput[]) =>
    apiJson<ChatTurnResponse>(`/api/projects/${slug}/chat`, {
      method: "POST",
      body: JSON.stringify({ messages }),
    }),
  sendChatStream: async (
    slug: string,
    messages: ChatMessageInput[],
    options?: {
      onProgress?: (progress: ChatStreamProgress) => void;
      signal?: AbortSignal;
    },
  ): Promise<ChatTurnResponse> => {
    const res = await fetch(`/api/projects/${slug}/chat`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ messages }),
      signal: options?.signal,
    });

    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(data.error ?? `HTTP ${res.status}`);
    }

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("text/event-stream") || !res.body) {
      return (await res.json()) as ChatTurnResponse;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";
    let finalResult: ChatTurnResponse | null = null;

    const handleBlock = (block: string): void => {
      let eventName = "message";
      const dataLines: string[] = [];
      for (const rawLine of block.split("\n")) {
        const line = rawLine.replace(/\r$/, "");
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      const payloadStr = dataLines.join("\n");
      let parsed: unknown;
      try {
        parsed = JSON.parse(payloadStr);
      } catch {
        return;
      }

      if (eventName === "progress") {
        options?.onProgress?.(parsed as ChatStreamProgress);
      } else if (eventName === "done") {
        finalResult = parsed as ChatTurnResponse;
      } else if (eventName === "error") {
        const errObj = parsed as { error?: string };
        throw new Error(errObj.error ?? "Chat request failed");
      }
    };

    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        let sepIdx = buffer.indexOf("\n\n");
        while (sepIdx !== -1) {
          const block = buffer.slice(0, sepIdx);
          buffer = buffer.slice(sepIdx + 2);
          handleBlock(block);
          sepIdx = buffer.indexOf("\n\n");
        }
      }
      const tail = buffer + decoder.decode();
      if (tail.trim().length > 0) {
        handleBlock(tail);
      }
    } finally {
      reader.releaseLock();
    }

    if (!finalResult) {
      throw new Error("Chat stream ended before a final response was received");
    }
    return finalResult;
  },
  applyChatEdits: (
    slug: string,
    payload: { recipe?: WorldRecipe; localeEdits?: LocaleStringEdit[] },
  ) =>
    apiJson<ApplyChatResponse>(`/api/projects/${slug}/chat/apply`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export function connectRunEvents(
  onEvent: (event: PipelineEvent) => void,
  onStatus?: (connected: boolean) => void,
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const connect = (): void => {
    if (closed) return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    ws = new WebSocket(`${protocol}//${window.location.host}/ws/runs`);
    ws.onopen = () => onStatus?.(true);
    ws.onmessage = (msg) => {
      try {
        const parsed = JSON.parse(String(msg.data)) as PipelineEvent;
        onEvent(parsed);
      } catch {
        // Ignore malformed frames
      }
    };
    ws.onclose = () => {
      onStatus?.(false);
      if (!closed) {
        timer = setTimeout(connect, 1500);
      }
    };
  };

  connect();

  return () => {
    closed = true;
    if (timer) clearTimeout(timer);
    ws?.close();
  };
}
