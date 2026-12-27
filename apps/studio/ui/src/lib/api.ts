import type {
  AnyCharacterPackManifest,
  BotStrategy,
  HarnessDiagnostic,
  StudioEvent,
  WorldSourceConfig,
} from "@zerostory/schema";

export type SimulateStrategy = "all" | BotStrategy;

export interface ProjectSummary {
  slug: string;
  baseSlug: string;
  disambiguated: boolean;
  title: string;
  dir: string;
  stale: boolean;
  hasDist: boolean;
  hasReport: boolean;
  worldHash?: string;
}

export interface CliEnvelope<T = unknown> {
  ok: boolean;
  command: string;
  cliVersion: string;
  sourceSchemaVersion: number;
  runtimeSchemaVersion: number;
  worldDir: string;
  worldHash?: string;
  summary: {
    errorCount: number;
    warningCount: number;
    countsByCode: Record<string, number>;
    totalDiagnostics: number;
    truncated: boolean;
  };
  diagnostics: HarnessDiagnostic[];
  data?: T;
}

export interface WorldResponse {
  world: WorldSourceConfig;
  etag: string;
  stale: boolean;
  sourceHash?: string;
  dir: string;
  disambiguated: boolean;
  diagnostics?: HarnessDiagnostic[];
  hasCharacterPack: boolean;
  characterPack?: AnyCharacterPackManifest;
  characterPacks?: Record<string, { hasPack: boolean; pack?: AnyCharacterPackManifest }>;
}

export interface SaveWorldResponse {
  world: WorldSourceConfig;
  etag: string;
  sourceHash?: string;
  stale: boolean;
  diagnostics: HarnessDiagnostic[];
  hasCharacterPack: boolean;
  characterPack?: AnyCharacterPackManifest;
  characterPacks?: Record<string, { hasPack: boolean; pack?: AnyCharacterPackManifest }>;
}

export interface GenerateCharactersResponse {
  ok: boolean;
  profileId: string;
  outDir: string;
  fileCount: number;
  rebuilt: boolean;
  stale: boolean;
  diagnostics: HarnessDiagnostic[];
  hasCharacterPack: boolean;
  characterPack?: AnyCharacterPackManifest;
  characterPacks?: Record<string, { hasPack: boolean; pack?: AnyCharacterPackManifest }>;
}

export interface PreviewUrlResponse {
  previewUrl: string;
  reportUrl: string;
  manifestUrl: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  constructor(status: number, message: string, body?: unknown) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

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
    throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`, data);
  }
  return data;
}

export const studioApi = {
  listProjects: () => apiJson<{ projects: ProjectSummary[] }>("/api/projects"),
  getWorld: (slug: string) =>
    apiJson<WorldResponse>(`/api/projects/${encodeURIComponent(slug)}/world`),
  saveWorld: (slug: string, world: WorldSourceConfig, etag: string) =>
    apiJson<SaveWorldResponse>(`/api/projects/${encodeURIComponent(slug)}/world`, {
      method: "PUT",
      headers: { "If-Match": etag },
      body: JSON.stringify(world),
    }),
  validate: (slug: string) =>
    apiJson<CliEnvelope>(`/api/projects/${encodeURIComponent(slug)}/validate`, { method: "POST" }),
  simulate: (slug: string, runs = 5000, seed = 1, strategy: SimulateStrategy = "all") =>
    apiJson<CliEnvelope>(`/api/projects/${encodeURIComponent(slug)}/simulate`, {
      method: "POST",
      body: JSON.stringify({
        runs,
        seed,
        ...(strategy !== "all" ? { strategy } : {}),
      }),
    }),
  build: (slug: string, withWeb = false) =>
    apiJson<CliEnvelope>(`/api/projects/${encodeURIComponent(slug)}/build`, {
      method: "POST",
      body: JSON.stringify({ withWeb }),
    }),
  generateCharacters: (slug: string, profileId?: string, rebuild = true) =>
    apiJson<GenerateCharactersResponse>(
      `/api/projects/${encodeURIComponent(slug)}/generate-characters`,
      {
        method: "POST",
        body: JSON.stringify({ profileId, rebuild }),
      },
    ),
  getPreviewUrls: (slug: string) =>
    apiJson<PreviewUrlResponse>(`/api/projects/${encodeURIComponent(slug)}/preview-url`),
};

export function connectStudioEvents(
  slug: string,
  onEvent: (event: StudioEvent) => void,
  onStatus?: (connected: boolean) => void,
): () => void {
  const es = new EventSource(`/api/projects/${encodeURIComponent(slug)}/events`);
  const types: StudioEvent["type"][] = [
    "source_changed",
    "validation_completed",
    "simulation_completed",
    "build_started",
    "build_completed",
  ];
  es.onopen = () => onStatus?.(true);
  es.onerror = () => onStatus?.(false);
  for (const type of types) {
    es.addEventListener(type, (ev) => {
      try {
        onEvent(JSON.parse((ev as MessageEvent).data) as StudioEvent);
      } catch {
        // Ignore malformed SSE payload
      }
    });
  }
  return () => es.close();
}
