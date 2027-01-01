import { describe, expect, test } from "bun:test";
import {
  ENDING_SLIDE_DURATION_MS,
  SLIDE_DURATION_MS,
  createReelNav,
  reelDurationMs,
} from "../src/story-reel.ts";

// Pure Story Reel navigation-state tests (AC1): clamping bounds, boundary
// no-ops, progress-fill math, and duration selection — mirrored from
// templates/web-starter StoryReelOverlay.svelte (slideFill / goNext / goPrev).
describe("createReelNav", () => {
  test("goTo clamps to [0, total-1]", () => {
    const nav = createReelNav(3);
    nav.goTo(-5);
    expect(nav.index).toBe(0);
    nav.goTo(99);
    expect(nav.index).toBe(2);
    nav.goTo(1);
    expect(nav.index).toBe(1);
  });

  test("single-slide reel clamps to index 0 and is both first and last", () => {
    const nav = createReelNav(1);
    expect(nav.isFirst).toBe(true);
    expect(nav.isLast).toBe(true);
    nav.next();
    nav.next();
    expect(nav.index).toBe(0);
    nav.prev();
    expect(nav.index).toBe(0);
  });

  test("next/prev are boundary no-ops", () => {
    const nav = createReelNav(3);
    expect(nav.isFirst).toBe(true);
    nav.prev();
    expect(nav.index).toBe(0);
    nav.next();
    nav.next();
    expect(nav.index).toBe(2);
    expect(nav.isLast).toBe(true);
    nav.next();
    expect(nav.index).toBe(2);
    nav.prev();
    expect(nav.index).toBe(1);
    expect(nav.isLast).toBe(false);
  });

  test("fillPct: past slides 100%, current slide progress, future slides 0%", () => {
    const nav = createReelNav(4);
    nav.goTo(2);
    expect(nav.fillPct(0, 0)).toBe("100.0%");
    expect(nav.fillPct(1, 0.42)).toBe("100.0%");
    expect(nav.fillPct(2, 0.5)).toBe("50.0%");
    expect(nav.fillPct(3, 1)).toBe("0.0%");
  });

  test("fillPct clamps progress into [0, 1]", () => {
    const nav = createReelNav(2);
    expect(nav.fillPct(0, 1.7)).toBe("100.0%");
    expect(nav.fillPct(0, -0.3)).toBe("0.0%");
  });
});

describe("reelDurationMs", () => {
  test("non-final slides use the 4500 ms dwell", () => {
    expect(reelDurationMs(0, 3)).toBe(SLIDE_DURATION_MS);
    expect(SLIDE_DURATION_MS).toBe(4500);
    expect(reelDurationMs(1, 3)).toBe(4500);
  });

  test("the final slide uses the 5500 ms ending dwell", () => {
    expect(reelDurationMs(2, 3)).toBe(ENDING_SLIDE_DURATION_MS);
    expect(ENDING_SLIDE_DURATION_MS).toBe(5500);
  });

  test("a single-slide reel is its own ending slide", () => {
    expect(reelDurationMs(0, 1)).toBe(ENDING_SLIDE_DURATION_MS);
  });
});
