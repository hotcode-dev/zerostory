import { studioApi } from "$lib/api";
import type { ProjectSummary } from "@zerostory/schema";

class WorkspaceStore {
  projects = $state<ProjectSummary[]>([]);
  loadingProjects = $state(true);
  projectsError = $state("");
  worldVersion = $state(0);

  bumpWorldVersion(): void {
    this.worldVersion++;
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

  findProject(slug: string): ProjectSummary | undefined {
    return this.projects.find((p) => p.slug === slug);
  }
}

export const workspace = new WorkspaceStore();
