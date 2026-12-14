import { describe, expect, it } from "vitest";
import { unpremultiply } from "./svg.pixels";

const run = (px: number[]): number[] => {
  const a = new Uint8ClampedArray(px);
  unpremultiply(a);
  return [...a];
};

describe("unpremultiply", () => {
  it("leaves an opaque pixel exactly as it is", () => expect(run([10, 200, 255, 255])).toEqual([10, 200, 255, 255]));
  it("makes a fully transparent pixel 0,0,0,0", () => expect(run([7, 8, 9, 0])).toEqual([0, 0, 0, 0]));
  it("divides a 50 % pixel back to the straight colour (to within the one step the premultiplied byte lost)", () => expect(run([26, 51, 102, 128])).toEqual([52, 102, 203, 128]));
  it("is exact where nothing was lost", () => expect(run([50, 100, 150, 255])).toEqual([50, 100, 150, 255]));
  it("a = 1 scales by 255 and clamps at 255", () => expect(run([1, 0, 1, 1])).toEqual([255, 0, 255, 1]));
  it("a = 254 changes a channel by at most one step", () => expect(run([254, 127, 0, 254])).toEqual([255, 128, 0, 254]));
  it("clamps a channel larger than its alpha (not valid premultiplied) at 255", () => expect(run([200, 10, 0, 100])).toEqual([255, 26, 0, 100]));
  it("handles many pixels and ignores a trailing partial pixel", () => {
    expect(run([26, 51, 102, 128, 5, 6, 7, 0, 1, 2, 3])).toEqual([52, 102, 203, 128, 0, 0, 0, 0, 1, 2, 3]);
  });
});
