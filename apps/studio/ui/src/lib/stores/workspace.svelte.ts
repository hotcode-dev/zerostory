import {
  type ChatMetrics,
  type ImpactPlan,
  type LocaleStringEdit,
  type ProjectSummary,
  studioApi,
} from "$lib/api";
import type { WorldRecipe } from "@zerostory/schema";

export interface ChatThreadItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  changeSummary?: string;
  proposedRecipe?: WorldRecipe;
  recipeDiff?: string[];
  localeEdits?: LocaleStringEdit[];
  applied?: boolean;
  metrics?: ChatMetrics;
}

const CHAT_STORAGE_KEY = "zerostory.studio.chatBySlug.v1";
const MAX_STORED_MESSAGES_PER_SLUG = 50;

function loadStoredChats(): Record<string, ChatThreadItem[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: Record<string, ChatThreadItem[]> = {};
    for (const [slug, items] of Object.entries(parsed)) {
      if (Array.isArray(items)) {
        result[slug] = items.filter(
          (m): m is ChatThreadItem =>
            typeof m === "object" &&
            m !== null &&
            typeof (m as ChatThreadItem).id === "string" &&
            ((m as ChatThreadItem).role === "user" || (m as ChatThreadItem).role === "assistant") &&
            typeof (m as ChatThreadItem).content === "string",
        );
      }
    }
    return result;
  } catch {
    return {};
  }
}

function saveStoredChats(chats: Record<string, ChatThreadItem[]>): void {
  if (typeof window === "undefined") return;
  try {
    const trimmed: Record<string, ChatThreadItem[]> = {};
    for (const [slug, items] of Object.entries(chats)) {
      if (items.length > 0) {
        trimmed[slug] = items.slice(-MAX_STORED_MESSAGES_PER_SLUG);
      }
    }
    window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or security errors
  }
}

class WorkspaceStore {
  projects = $state<ProjectSummary[]>([]);
  loadingProjects = $state(true);
  projectsError = $state("");

  providerModel = $state("");
  providerBaseUrl = $state("");
  hasApiKey = $state(false);
  loadedSettings = $state(false);

  recipeVersion = $state(0);
  impactPlanBySlug = $state<Record<string, ImpactPlan>>({});
  chatOpen = $state(false);
  chatBySlug = $state<Record<string, ChatThreadItem[]>>(loadStoredChats());

  bumpRecipeVersion(): void {
    this.recipeVersion++;
  }

  async refreshPlan(slug: string): Promise<ImpactPlan | null> {
    try {
      const plan = await studioApi.getPlan(slug);
      this.impactPlanBySlug = { ...this.impactPlanBySlug, [slug]: plan };
      return plan;
    } catch {
      return null;
    }
  }

  getChatThread(slug: string): ChatThreadItem[] {
    return this.chatBySlug[slug] ?? [];
  }

  setChatThread(slug: string, items: ChatThreadItem[]): void {
    const next = { ...this.chatBySlug, [slug]: items };
    this.chatBySlug = next;
    saveStoredChats(next);
  }

  clearChatThread(slug: string): void {
    const next = { ...this.chatBySlug, [slug]: [] };
    this.chatBySlug = next;
    saveStoredChats(next);
  }

  async refreshProjects(): Promise<void> {
    this.loadingProjects = true;
    this.projectsError = "";
    try {
      const res = await studioApi.listProjects();
      this.projects = res.projects;
    } catch (err) {
      this.projectsError = err instanceof Error ? err.message : String(err);
    } finally {
      this.loadingProjects = false;
    }
  }

  async refreshSettings(): Promise<void> {
    try {
      const res = await studioApi.getSettings();
      this.providerModel = res.config.model;
      this.providerBaseUrl = res.config.baseUrl;
      this.hasApiKey = res.hasApiKey;
      this.loadedSettings = true;
    } catch {
      // Keep rail status quiet if settings haven't loaded
    }
  }

  async refreshAll(): Promise<void> {
    await Promise.all([this.refreshProjects(), this.refreshSettings()]);
  }

  findProject(slug: string): ProjectSummary | undefined {
    return this.projects.find((p) => p.slug === slug);
  }
}

export const workspace = new WorkspaceStore();
