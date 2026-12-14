import { describe, expect, it } from "vitest";
import { fitSize, MAX_PIXELS, overCap } from "./svgSize";

const box = (over: Partial<{ width: number; height: number; dpr: number; zoom: number }> = {}) => ({ width: 800, height: 600, dpr: 1, zoom: 1, ...over });

describe("fitSize: the size an SVG is drawn at", () => {
  it("fits the picture into the box and keeps its proportions", () => {
    const s = fitSize(200, 100, box());
    expect(s.width).toBe(800);
    expect(s.height).toBe(400);
    expect(s.cssWidth).toBe(800);
  });

  it("draws a small icon up to the box (a vector picture stays sharp)", () => {
    expect(fitSize(24, 24, box()).height).toBe(600);
  });

  it("multiplies by the pixel ratio and by the zoom, and keeps the screen size apart from the pixel count", () => {
    const s = fitSize(200, 100, box({ dpr: 2, zoom: 0.5 }));
    expect(s.cssWidth).toBe(400);
    expect(s.width).toBe(800);
  });

  it("never asks for more than MAX_PIXELS pixels, whatever the file's size, the box, the zoom or the pixel ratio", () => {
    const cases: Array<[number, number, ReturnType<typeof box>]> = [
      [1e9, 1e9, box()],
      [300, 150, box({ width: 5000, height: 4000, dpr: 3, zoom: 4 })],
      [1, 1e9, box({ width: 5000, height: 4000, dpr: 3, zoom: 4 })],
      [1e9, 1, box({ width: 5000, height: 4000, dpr: 3, zoom: 4 })],
      [0.001, 0.001, box({ width: 4000, height: 4000, dpr: 3, zoom: 4 })],
      [200, 100, box({ width: 1e6, height: 1e6, dpr: 3, zoom: 4 })],
    ];
    for (const [w, h, b] of cases) {
      const s = fitSize(w, h, b);
      expect(s.width * s.height).toBeLessThanOrEqual(MAX_PIXELS);
      expect(s.width).toBeGreaterThanOrEqual(1);
      expect(s.height).toBeGreaterThanOrEqual(1);
    }
  });

  it("holds the cap to the area it is given, and the screen size stays the one asked for", () => {
    const s = fitSize(200, 100, box({ width: 20000, height: 20000, dpr: 3, zoom: 4 }), 1_000_000);
    expect(s.width * s.height).toBeLessThanOrEqual(1_000_000);
    expect(s.cssWidth).toBe(80000);
    expect(overCap(s.width, s.height, 1_000_000)).toBe(false);
  });

  it("treats a size that is not a number, or is not above zero, as the default and never returns NaN", () => {
    for (const [w, h] of [[NaN, NaN], [0, 0], [-5, 10], [Infinity, 10]] as const) {
      const s = fitSize(w, h, box({ width: NaN, height: 0, dpr: NaN, zoom: NaN }));
      expect(Number.isFinite(s.width) && Number.isFinite(s.height) && Number.isFinite(s.cssWidth)).toBe(true);
      expect(s.width).toBeGreaterThanOrEqual(1);
    }
  });

  it("overCap says true for a size over the cap and for one that is not a number", () => {
    expect(overCap(4001, 4000)).toBe(true);
    expect(overCap(4000, 4000)).toBe(false);
    expect(overCap(NaN, 5)).toBe(true);
  });
});

describe("fitSize: the corners of the pixel cap and the screen size", () => {
  it("when one side is already at 1 and the other is still over the area limit, the area limit wins (the second fix)", () => {
    // 1 x 100 at a cap of 50 pixels: scaling both sides down leaves width 1 (floor) and height 70, which is 70 pixels; the height is cut to 50.
    const s = fitSize(1, 100, { width: 1, height: 10000, dpr: 1, zoom: 1 }, 50);
    expect(s.width * s.height).toBeLessThanOrEqual(50);
    expect(s).toMatchObject({ width: 1, height: 50 });
  });

  it("the screen size is never below one CSS pixel on a side, however thin the picture", () => {
    const s = fitSize(1, 1000, box());
    expect(s.cssWidth).toBe(1);
    expect(s.cssHeight).toBeCloseTo(600, 5);
    expect(fitSize(1000, 1, box()).cssHeight).toBe(1);
  });
});

