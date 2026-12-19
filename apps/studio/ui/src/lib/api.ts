import type { PipelineEvent, ProviderConfig, StudioSettings, WorldRecipe } from "@zerostory/schema";

export interface ProjectSummary {
  slug: string;
  title: string;
  hasDist: boolean;
  hasReport: boolean;
}

export interface ForgeCheckpointProgress {
  hasCheckpoint: boolean;
  stage1Done: boolean;
  stage2Done: number;
  stage2Total: number;
  stage3Done: number;
  stage3Total: number;
  stage5Done: number;
  stage5Total: number;
  nextStage: "stage1" | "stage2" | "stage3" | "stage4" | "stage5" | "stage6";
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

export interface ChatTurnResponse {
  reply: string;
  changeSummary?: string;
  proposedRecipe?: WorldRecipe;
  recipeDiff?: string[];
  localeEdits?: LocaleStringEdit[];
}

export interface ApplyChatResponse {
  applied: boolean;
  recipeUpdated: boolean;
  localeEditsApplied: number;
}

export interface SettingsResponse {
  config: StudioSettings;
  hasApiKey: boolean;
  apiKeySource?: "session" | "env" | "none";
  hasTranslationApiKey?: boolean;
  translationApiKeySource?: "session" | "env" | "none";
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
  getRunStatus: (slug: string) => apiJson<RunStatusResponse>(`/api/projects/${slug}/runs/status`),
  startRun: (
    slug: string,
    options?: { cleanCache?: boolean; skipPlaywright?: boolean; skipTranslation?: boolean },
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
