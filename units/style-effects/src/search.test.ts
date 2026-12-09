import { describe, expect, test } from "vitest";
import { STYLES, searchStyles } from "./index";

const ids = (q: string) => searchStyles(q).map((s) => s.id);

describe("searchStyles", () => {
  test("an empty query returns all 140, in catalogue order", () => {
    expect(searchStyles("")).toHaveLength(140);
    expect(searchStyles("   ").map((s) => s.id)).toEqual(STYLES.map((s) => s.id));
  });
  test("glass finds glassmorphism", () => {
    expect(ids("glass")).toContain("glassmorphism");
  });
  test("frosted finds it by its short text", () => {
    expect(ids("frosted")).toContain("glassmorphism");
  });
  test("it is case-insensitive", () => {
    expect(ids("GLASSMORPHISM")).toEqual(ids("glassmorphism"));
    expect(ids("glassmorphism")).toContain("glassmorphism");
  });
  test("it finds by keyword and by about text", () => {
    expect(ids("translucent")).toContain("glassmorphism");
    expect(ids("dotted paper")).toContain("dot-grid-background");
  });
  test("every word must match", () => {
    expect(ids("frosted glass")).toContain("glassmorphism");
    expect(ids("frosted zebra")).toEqual([]);
    expect(ids("glass zebra")).toEqual([]);
  });
  test("results keep catalogue order", () => {
    const all = STYLES.map((s) => s.id);
    const found = ids("gradient");
    expect(found.length).toBeGreaterThan(1);
    expect(found).toEqual(all.filter((id) => found.includes(id)));
  });
  test("a query that matches nothing gives an empty list", () => {
    expect(searchStyles("qqqqqq")).toEqual([]);
  });
});
