import { type ChatMetrics, type LocaleStringEdit, type ProjectSummary, studioApi } from "$lib/api";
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

class WorkspaceStore {
  projects = $state<ProjectSummary[]>([]);
  loadingProjects = $state(true);
  projectsError = $state("");

  providerModel = $state("");
  providerBaseUrl = $state("");
  hasApiKey = $state(false);
  loadedSettings = $state(false);

  recipeVersion = $state(0);
  chatOpen = $state(false);
  chatBySlug = $state<Record<string, ChatThreadItem[]>>({});

  bumpRecipeVersion(): void {
    this.recipeVersion++;
  }

  getChatThread(slug: string): ChatThreadItem[] {
    return this.chatBySlug[slug] ?? [];
  }

  setChatThread(slug: string, items: ChatThreadItem[]): void {
    this.chatBySlug = { ...this.chatBySlug, [slug]: items };
  }

  clearChatThread(slug: string): void {
    this.chatBySlug = { ...this.chatBySlug, [slug]: [] };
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
