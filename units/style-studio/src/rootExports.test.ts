import { describe, expect, it } from "vitest";
import { FONT_CATALOGUE, type CatalogueFont, type FontCategory } from "./index";

describe("the package root exports the font catalogue", () => {
  it("lists the bundled fonts with family, category and weights", () => {
    expect(FONT_CATALOGUE.length).toBeGreaterThan(40);
    const first: CatalogueFont = FONT_CATALOGUE[0]!;
    const cat: FontCategory = first.category;
    expect(typeof first.family).toBe("string");
    expect(["sans", "serif", "display", "mono", "handwriting"]).toContain(cat);
    expect(first.weights.length).toBeGreaterThan(0);
  });
});
