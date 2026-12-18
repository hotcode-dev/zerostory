import type { PipelineEvent, ProviderConfig, WorldRecipe } from "@zerostory/schema";

export interface ProjectSummary {
  slug: string;
  title: string;
  hasDist: boolean;
  hasReport: boolean;
}

export interface SettingsResponse {
  config: ProviderConfig;
  hasApiKey: boolean;
  apiKeySource?: "session" | "env" | "none";
}

export type SaveSettingsPayload = ProviderConfig & {
  apiKey?: string;
  clearApiKey?: boolean;
};

export type TestProviderPayload = ProviderConfig & {
  apiKey?: string;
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
  startRun: (slug: string, options?: { cleanCache?: boolean; skipPlaywright?: boolean }) =>
    apiJson<{ started: boolean; slug: string }>(`/api/projects/${slug}/runs`, {
      method: "POST",
      body: JSON.stringify(options ?? {}),
    }),
  cancelRun: (slug: string) =>
    apiJson<{ cancelled: boolean }>(`/api/projects/${slug}/runs/active`, {
      method: "DELETE",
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
