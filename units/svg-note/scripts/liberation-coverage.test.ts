// The table of characters Liberation Sans Regular has a glyph for (src/liberationCoverage.ts) is rebuilt from the font here and compared,
// so the table cannot drift from the font. Rebuild it with: node scripts/build-liberation-coverage.mjs
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LIBERATION_RANGES } from "../src/liberationCoverage";
import { coveredCodePoints, FONT, OUT, rangesOf, sourceOf } from "./build-liberation-coverage.mjs";

describe("the Liberation Sans coverage table", () => {
  const set = coveredCodePoints(readFileSync(FONT));
  const rebuilt = rangesOf(set);

  it("equals the ranges rebuilt from the vendored font", () => {
    expect(LIBERATION_RANGES).toEqual(rebuilt);
  });

  it("is the file the script writes, byte for byte", () => {
    expect(readFileSync(OUT, "utf8")).toBe(sourceOf(rebuilt));
  });

  it("covers what the font covers and nothing else (decoded back, character by character)", () => {
    const back = new Set<number>();
    let at = 0;
    for (let i = 0; i < LIBERATION_RANGES.length; i += 2) {
      at += LIBERATION_RANGES[i]!;
      for (let k = 0; k < LIBERATION_RANGES[i + 1]!; k++) back.add(at + k);
      at += LIBERATION_RANGES[i + 1]!;
    }
    expect(back.size).toBe(set.size);
    expect([...back].every((c) => set.has(c))).toBe(true);
  });

  it("holds Latin, Greek and Cyrillic and not CJK or emoji", () => {
    for (const c of [0x41, 0x7a, 0xe9, 0x3b1, 0x416, 0x20ac]) expect(set.has(c)).toBe(true);
    for (const c of [0x65e5, 0x3042, 0x1f600, 0x0627]) expect(set.has(c)).toBe(false);
  });
});
