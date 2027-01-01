import type { StateStorage } from "@zerostory/engine";

export class SafeStorage implements StateStorage {
  private readonly mem = new Map<string, string>();

  getItem(key: string): string | null {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return this.mem.get(key) ?? null;
    }
  }

  setItem(key: string, value: string): void {
    this.mem.set(key, value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // Ignore private-mode or quota restrictions
    }
  }

  removeItem(key: string): void {
    this.mem.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  }
}
