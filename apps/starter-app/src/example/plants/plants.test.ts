// Everything here is stated in the /** */ comments of index.ts; the tests reach the module only through it.
import { describe, expect, it } from "vitest";
import { checkPlant, largestPot, type Plant } from ".";

const problems = (name: string, potCm: string) => {
  const r = checkPlant(name, potCm);
  return r.ok ? "no problems" : r.problems;
};

describe("checkPlant", () => {
  it("returns the plant with the name trimmed and potCm as a number", () => {
    expect(checkPlant("  Fern ", " 12 ")).toEqual({ ok: true, plant: { name: "Fern", potCm: 12 } });
  });
  it("gives required on name or potCm when it is empty after trimming", () => {
    expect(problems("   ", "12")).toEqual([{ code: "required", field: "name" }]);
    expect(problems("Fern", "  ")).toEqual([{ code: "required", field: "potCm" }]);
  });
  it.each(["abc", "12.5", "-3", "1e3", "1 2"])("gives not-a-number on potCm for %j", (text) => {
    expect(problems("Fern", text)).toEqual([{ code: "not-a-number", field: "potCm" }]);
  });
  it("accepts 5 and gives too-small for 4 and for 0", () => {
    expect(checkPlant("Fern", "5")).toEqual({ ok: true, plant: { name: "Fern", potCm: 5 } });
    expect(problems("Fern", "4")).toEqual([{ code: "too-small", field: "potCm" }]);
    expect(problems("Fern", "0")).toEqual([{ code: "too-small", field: "potCm" }]);
  });
  it("lists the problem on name before the problem on potCm, one for each field", () => {
    expect(problems("", "x")).toEqual([{ code: "required", field: "name" }, { code: "not-a-number", field: "potCm" }]);
  });
});

describe("largestPot", () => {
  const [fern, cactus, ivy]: Plant[] = [{ name: "Fern", potCm: 12 }, { name: "Cactus", potCm: 8 }, { name: "Ivy", potCm: 12 }];
  it("gives undefined for an empty list", () => {
    expect(largestPot([])).toBeUndefined();
  });
  it("gives the biggest pot wherever it stands, and the first of several that share it", () => {
    expect(largestPot([cactus, fern])).toBe(fern);
    expect(largestPot([fern, cactus])).toBe(fern);
    expect(largestPot([cactus, ivy, fern])).toBe(ivy);
  });
});
