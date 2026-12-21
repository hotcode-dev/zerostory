import { existsSync, readFileSync, watch } from "node:fs";
import { join, relative, sep } from "node:path";
import { loadWorldSource } from "@zerostory/compiler";
import type { StudioEvent } from "@zerostory/schema";

const IGNORED_SEGMENTS = new Set(["dist", "dist-web", ".git", "node_modules"]);
const IGNORED_FILES = new Set(["report.html", "report.json"]);

export function shouldIgnoreWatcherPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, "/");
  if (!normalized || normalized.endsWith(".tmp")) return true;
  const parts = normalized.split("/");
  for (const part of parts) {
    if (IGNORED_SEGMENTS.has(part)) return true;
  }
  const base = parts[parts.length - 1] ?? "";
  if (IGNORED_FILES.has(base)) return true;
  return false;
}

export class StudioEventHub {
  private readonly clientsBySlug = new Map<
    string,
    Set<ReadableStreamDefaultController<Uint8Array>>
  >();
  private readonly watchersBySlug = new Map<string, { close(): void }>();
  private readonly timersBySlug = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly changedPathsBySlug = new Map<string, Set<string>>();
  private readonly encoder = new TextEncoder();

  subscribe(slug: string, worldDir: string): ReadableStream<Uint8Array> {
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
    return new ReadableStream<Uint8Array>({
      start: (controller) => {
        controllerRef = controller;
        let set = this.clientsBySlug.get(slug);
        if (!set) {
          set = new Set();
          this.clientsBySlug.set(slug, set);
        }
        set.add(controller);
        this.ensureWatcher(slug, worldDir);
        controller.enqueue(this.encoder.encode(": connected\n\n"));
      },
      cancel: () => {
        if (!controllerRef) return;
        const set = this.clientsBySlug.get(slug);
        if (!set) return;
        set.delete(controllerRef);
        if (set.size === 0) {
          this.clientsBySlug.delete(slug);
          this.stopWatcher(slug);
        }
      },
    });
  }

  emit(event: StudioEvent): void {
    const set = this.clientsBySlug.get(event.slug);
    if (!set || set.size === 0) return;
    const payload = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    const bytes = this.encoder.encode(payload);
    for (const controller of [...set]) {
      try {
        controller.enqueue(bytes);
      } catch {
        set.delete(controller);
      }
    }
  }

  closeAll(): void {
    for (const timer of this.timersBySlug.values()) clearTimeout(timer);
    this.timersBySlug.clear();
    for (const watcher of this.watchersBySlug.values()) {
      try {
        watcher.close();
      } catch {
        // Ignore close error
      }
    }
    this.watchersBySlug.clear();
    this.clientsBySlug.clear();
  }

  private ensureWatcher(slug: string, worldDir: string): void {
    if (this.watchersBySlug.has(slug)) return;
    try {
      const watcher = watch(worldDir, { recursive: true }, (_eventType, filename) => {
        const raw = filename ? String(filename) : "";
        const rel = raw.startsWith(worldDir) ? relative(worldDir, raw) : raw;
        const normalized = rel.split(sep).join("/");
        if (shouldIgnoreWatcherPath(normalized)) return;

        let changed = this.changedPathsBySlug.get(slug);
        if (!changed) {
          changed = new Set();
          this.changedPathsBySlug.set(slug, changed);
        }
        changed.add(normalized);

        const prev = this.timersBySlug.get(slug);
        if (prev) clearTimeout(prev);
        this.timersBySlug.set(
          slug,
          setTimeout(() => {
            this.timersBySlug.delete(slug);
            const paths = [...(this.changedPathsBySlug.get(slug) ?? [])];
            this.changedPathsBySlug.delete(slug);
            this.broadcastSourceChanged(slug, worldDir, paths);
          }, 250),
        );
      });
      this.watchersBySlug.set(slug, watcher);
    } catch (err) {
      console.warn(
        `[studio] fs.watch unavailable for "${slug}" (${err instanceof Error ? err.message : String(err)}). Manual Validate/Build buttons remain active.`,
      );
    }
  }

  private stopWatcher(slug: string): void {
    const timer = this.timersBySlug.get(slug);
    if (timer) {
      clearTimeout(timer);
      this.timersBySlug.delete(slug);
    }
    const watcher = this.watchersBySlug.get(slug);
    if (watcher) {
      try {
        watcher.close();
      } catch {
        // Ignore
      }
      this.watchersBySlug.delete(slug);
    }
    this.changedPathsBySlug.delete(slug);
  }

  private broadcastSourceChanged(slug: string, worldDir: string, changedPaths: string[]): void {
    let stale = true;
    let error: string | undefined;
    try {
      const loaded = loadWorldSource(worldDir, { skipMedia: false });
      const manifestPath = join(worldDir, "dist/manifest.json");
      if (existsSync(manifestPath)) {
        const built = JSON.parse(readFileSync(manifestPath, "utf8")) as { worldHash?: string };
        stale = built.worldHash !== loaded.worldHash;
      } else {
        stale = true;
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      stale = true;
    }

    this.emit({
      type: "source_changed",
      slug,
      stale,
      changedPaths,
      timestamp: Date.now(),
      ...(error ? { error } : {}),
    });
  }
}
