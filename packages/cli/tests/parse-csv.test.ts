import { describe, expect, test } from "bun:test";
import { parseCsvList } from "../src/parse-csv.ts";

describe("parseCsvList", () => {
  test("splits a comma-separated list into trimmed items", () => {
    expect(parseCsvList("a,b,c")).toEqual(["a", "b", "c"]);
  });

  test("trims whitespace around each item", () => {
    expect(parseCsvList(" a , b , c ")).toEqual(["a", "b", "c"]);
  });

  test("drops empty items from consecutive or edge commas", () => {
    expect(parseCsvList("a,,b")).toEqual(["a", "b"]);
    expect(parseCsvList(",a,b,")).toEqual(["a", "b"]);
  });

  test("drops whitespace-only items", () => {
    expect(parseCsvList("a, ,b")).toEqual(["a", "b"]);
    expect(parseCsvList(" , ")).toEqual([]);
  });

  test("returns an empty array for an empty or all-empty input", () => {
    expect(parseCsvList("")).toEqual([]);
    expect(parseCsvList(",,,")).toEqual([]);
  });

  test("returns a single-item array when there is no comma", () => {
    expect(parseCsvList("solo")).toEqual(["solo"]);
    expect(parseCsvList(" solo ")).toEqual(["solo"]);
  });

  test("preserves order and duplicates (caller may wrap in new Set)", () => {
    expect(parseCsvList("b,a,b")).toEqual(["b", "a", "b"]);
    expect([...new Set(parseCsvList("b,a,b"))]).toEqual(["b", "a"]);
  });
});
