import { describe, expect, test } from "bun:test";
import {
  deriveDailySeed,
  getDailyDateString,
  isDailyCompleted,
  isIsoDateString,
  loadCompendium,
  recordCompletedRun,
  sanitizeCompendiumState,
} from "../src/index.ts";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

describe("daily-seed and compendium daily tracking", () => {
  test("deriveDailySeed is deterministic per (slug, YYYY-MM-DD) and always positive 31-bit", () => {
    const a = deriveDailySeed("siam-chronos", "2026-12-26");
    const b = deriveDailySeed("siam-chronos", "2026-12-26");
    const c = deriveDailySeed("siam-chronos", "2026-12-27");
    const d = deriveDailySeed("lighthouse-test", "2026-12-26");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThanOrEqual(0x7fffffff);
  });

  test("getDailyDateString formats YYYY-MM-DD cleanly and rejects impossible calendar dates", () => {
    const iso = getDailyDateString(new Date("2026-03-05T12:00:00Z"), true);
    expect(iso).toBe("2026-03-05");
    expect(isIsoDateString(iso)).toBe(true);
    expect(isIsoDateString("2024-02-29")).toBe(true);
    expect(isIsoDateString("2026/03/05")).toBe(false);
    expect(isIsoDateString("2026-02-29")).toBe(false);
    expect(isIsoDateString("2026-02-31")).toBe(false);
    expect(isIsoDateString("9999-99-99")).toBe(false);
    expect(isIsoDateString("2026-00-10")).toBe(false);
  });

  test("CompendiumState persists and sanitizes lastDailyDate", () => {
    const storage = new MemoryStorage();
    recordCompletedRun(storage, "test-world", {
      seed: deriveDailySeed("test-world", "2026-12-26"),
      endedAt: 1000,
      endingId: "end_win",
      earnedMilestoneIds: [],
      topMilestoneIds: [],
      finalPhase: 3,
      finalTurn: 10,
      finalFocusTicks: 0,
      choiceTraceLength: 5,
      dailyDate: "2026-12-26",
    });

    const loaded = loadCompendium(storage, "test-world");
    expect(loaded.lastDailyDate).toBe("2026-12-26");
    expect(isDailyCompleted(loaded, "2026-12-26")).toBe(true);
    expect(isDailyCompleted(loaded, "2026-12-27")).toBe(false);

    // Invalid lastDailyDate is stripped during sanitization
    const sanitized = sanitizeCompendiumState({
      v: 1,
      unlockedEndings: [],
      unlockedArchetypes: [],
      unlockedMilestones: [],
      memorialLog: [],
      lastDailyDate: "not-a-date",
    });
    expect(sanitized.lastDailyDate).toBeUndefined();
  });
});
