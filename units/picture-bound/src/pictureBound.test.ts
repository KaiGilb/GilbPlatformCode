import { describe, expect, it } from "vitest";
import * as unit from "./index";
import {
  heifBitDepth, heifLargest, isRasterMagic, jpegFrames, jpegLargestFrame, MAX_PICTURE_PIXELS, PLAIN_MAX_ANIMATED_FRAME_PIXELS, PLAIN_MAX_FRAME_PIXELS,
  PLAIN_MAX_FRAMES, PLAIN_MAX_WEIGHTED, plainImageRefusal, readImageSize, scanRaster, sniff, tooManyPixels,
} from "./index";
import { animWebp, avif, bmp, gif, ico, png, REAL, tiff, unknown } from "../test/plainShapes.testkit";

const hex = (s: string) => Uint8Array.from(s.replace(/\s+/g, "").match(/../g)!.map((h) => parseInt(h, 16)));
const text = (s: string) => Uint8Array.from(Array.from(s, (c) => c.charCodeAt(0)));
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((a) => Array.from(a)));
const jpeg = (w: number, h: number, precision = 8) =>
  cat(hex("ffd8"), hex("ffc0000b" + precision.toString(16).padStart(2, "0") + h.toString(16).padStart(4, "0") + w.toString(16).padStart(4, "0") + "01011100"));

describe("the package entry", () => {
  it("exports what the three files export, and nothing else", () => {
    expect(Object.keys(unit).sort()).toEqual([
      "MAX_PICTURE_PIXELS", "PLAIN_MAX_ANIMATED_FRAME_PIXELS", "PLAIN_MAX_FRAMES", "PLAIN_MAX_FRAME_PIXELS", "PLAIN_MAX_WEIGHTED",
      "depthWeight", "heifBitDepth", "heifLargest", "isRasterMagic", "jpegFrames", "jpegLargestFrame", "plainImageRefusal", "readImageSize",
      "scanRaster", "sniff", "tooManyPixels",
    ]);
  });
  it("the constants are the app's numbers", () => {
    expect(PLAIN_MAX_FRAMES).toBe(1000);
    expect(PLAIN_MAX_FRAME_PIXELS).toBe(1_000_000_000);
    expect(PLAIN_MAX_ANIMATED_FRAME_PIXELS).toBe(10_000_000);
    expect(PLAIN_MAX_WEIGHTED).toBe(49_000_000);
    expect(MAX_PICTURE_PIXELS).toBe(100_000_000);
  });
  it("MAX_PICTURE_PIXELS and tooManyPixels are kept from the app, where nothing uses them: tooManyPixels is the 100 million line, not the 49 million one", () => {
    expect(tooManyPixels(png(10000, 10000, null))).toBe(false);
    expect(tooManyPixels(png(10001, 10000, null))).toBe(true);
    expect(plainImageRefusal(png(10000, 10000, null))).toBe("too-big");
  });
});

describe("sniff", () => {
  it.each([
    ["png", REAL.png], ["gif", REAL.gif], ["bmp", REAL.bmp], ["webp", REAL.webp], ["heif", REAL.avif], ["ico", REAL.ico],
  ] as const)("names a real %s by its signature and reads its size", (format, bytes) => {
    const hit = sniff(bytes);
    expect(hit?.format).toBe(format);
    // an icon's bitmap height counts its mask too, so the 4 x 4 bitmap inside the real icon reads 8 high
    expect(hit?.size).toEqual(format === "ico" ? { width: 4, height: 8 } : { width: 4, height: 4 });
  });
  it("names a JPEG", () => expect(sniff(jpeg(640, 480))).toMatchObject({ format: "jpeg", size: { width: 640, height: 480 } }));
  it("hands back the reader: the bytes and their length", () => {
    const hit = sniff(REAL.png)!;
    expect(hit.r.n).toBe(REAL.png.length);
    expect(hit.r.bytes).toBe(REAL.png);
  });
  it("a known signature with a damaged size answers with a null size, not null", () => {
    expect(sniff(png(0, 0, null))).toMatchObject({ format: "png", size: null });
  });
  it("is null for unknown bytes, TIFF and nothing", () => {
    expect(sniff(unknown())).toBeNull();
    expect(sniff(tiff())).toBeNull();
    expect(sniff(new Uint8Array(0))).toBeNull();
  });
});

describe("isRasterMagic and scanRaster", () => {
  it("isRasterMagic is true for PNG, JPEG, GIF and WebP starts, and false for BMP, ICO, AVIF and text", () => {
    for (const b of [REAL.png, REAL.gif, REAL.webp, jpeg(8, 8), hex("ffd8ff")]) expect(isRasterMagic(b), String(b.slice(0, 4))).toBe(true);
    for (const b of [REAL.bmp, REAL.ico, REAL.avif, text("<svg/>"), new Uint8Array(0), hex("ffd8")]) expect(isRasterMagic(b), String(b.slice(0, 4))).toBe(false);
  });
  it("scanRaster gives the pixels and frames of each of the four kinds", () => {
    expect(scanRaster(REAL.png)).toEqual({ pixels: 16, frames: 1 });
    expect(scanRaster(REAL.gif)).toEqual({ pixels: 16, frames: 1 });
    expect(scanRaster(REAL.webp)).toEqual({ pixels: 16, frames: 1 });
    expect(scanRaster(gif(16, 16, 16, 16, 3))).toEqual({ pixels: 256, frames: 3 });
    expect(scanRaster(png(16, 16, 3, [[16, 16], [16, 16], [16, 16]]))).toEqual({ pixels: 256, frames: 3 });
    expect(scanRaster(animWebp(16, 16, [[16, 16], [32, 32]]))).toEqual({ pixels: 1024, frames: 2 });
  });
  it("scanRaster says null for a kind it does not scan, and unreadable for a start with no size", () => {
    expect(scanRaster(REAL.bmp)).toBeNull();
    expect(scanRaster(unknown())).toBeNull();
    expect(scanRaster(png(0, 0, null))).toBe("unreadable");
    expect(scanRaster(hex("ffd8ff"))).toBe("unreadable");
  });
  it("a JPEG's pixels are the larger of the walked frame and the largest frame header anywhere", () => {
    expect(scanRaster(jpeg(100, 50))).toEqual({ pixels: 5000, frames: 1 });
    expect(scanRaster(cat(jpeg(100, 50), hex("ffc0000b08" + "0400" + "0400" + "01011100")))).toEqual({ pixels: 1024 * 1024, frames: 1 });
  });
});

describe("jpegFrames and jpegLargestFrame", () => {
  it("lists every plausible frame header with its precision, in order", () => {
    const two = cat(jpeg(100, 50, 8), hex("ffc2000b0c" + "0010" + "0020" + "01011100"));
    expect(Array.from(jpegFrames(two))).toEqual([{ width: 100, height: 50, precision: 8 }, { width: 32, height: 16, precision: 12 }]);
  });
  it("skips a header whose length, precision, component count or size is not plausible", () => {
    expect(Array.from(jpegFrames(hex("ffc0000a08000100010101110000")))).toEqual([]);
    expect(Array.from(jpegFrames(hex("ffc0000b09000100010101110000")))).toEqual([]);
    expect(Array.from(jpegFrames(hex("ffc0000b08000100010201110000")))).toEqual([]);
    expect(Array.from(jpegFrames(jpeg(0, 5)))).toEqual([]);
    expect(Array.from(jpegFrames(hex("ffc4000b08000100010101110000")))).toEqual([]);
  });
  it("jpegLargestFrame is the biggest by area, or null with none", () => {
    expect(jpegLargestFrame(cat(jpeg(10, 10), jpeg(12, 5)))).toEqual({ width: 10, height: 10 });
    expect(jpegLargestFrame(cat(jpeg(10, 10), jpeg(30, 40)))).toEqual({ width: 30, height: 40 });
    expect(jpegLargestFrame(text("no frame"))).toBeNull();
  });
});

describe("heifLargest and heifBitDepth", () => {
  it("heifLargest is the largest ispe of a file with a HEIF brand, and null without a brand or an ispe", () => {
    expect(heifLargest(avif([[16, 16], [64, 32]]))).toEqual({ width: 64, height: 32 });
    expect(heifLargest(avif([[16, 16]], ["isom", "mp41"]))).toBeNull();
    expect(heifLargest(avif([]))).toBeNull();
    expect(heifLargest(new Uint8Array(10))).toBeNull();
  });
  it("heifBitDepth is the largest depth of any pixi box, and 8 when there is none", () => {
    expect(heifBitDepth(avif([[16, 16]]))).toBe(8);
    expect(heifBitDepth(avif([[16, 16]], ["avif", "mif1"], 0, [8, 8, 8]))).toBe(8);
    expect(heifBitDepth(avif([[16, 16]], ["avif", "mif1"], 0, [10, 10, 10]))).toBe(10);
    expect(heifBitDepth(avif([[16, 16]], ["avif", "mif1"], 0, [8, 12, 8]))).toBe(12);
  });
});

describe("readImageSize across the kinds the testkit builds", () => {
  it("reads a bitmap, an icon and an AVIF", () => {
    expect(readImageSize(bmp(640, 480))).toEqual({ width: 640, height: 480 });
    expect(readImageSize(ico(0, 0, { png: [300, 200] }))).toEqual({ width: 300, height: 256 });
    expect(readImageSize(avif([[1000, 500]]))).toEqual({ width: 1000, height: 500 });
  });
});

describe("the edges of each bound and each header read", () => {
  const same = (n: number, w: number, h: number) => Array.from({ length: n }, () => [w, h] as [number, number]);
  it("frames times the largest frame's pixels: exactly 1,000,000,000 is shown, one more frame is refused", () => {
    expect(plainImageRefusal(gif(4000, 2500, 4000, 2500, 100))).toBeNull();
    expect(plainImageRefusal(gif(4000, 2500, 4000, 2500, 101))).toBe("too-big");
    expect(plainImageRefusal(animWebp(4000, 2500, same(100, 4000, 2500)))).toBeNull();
    expect(plainImageRefusal(animWebp(4000, 2500, same(101, 4000, 2500)))).toBe("too-big");
  });
  it("an animation's frame: exactly 10,000,000 pixels is shown, one more pixel is refused", () => {
    expect(plainImageRefusal(png(4000, 2500, 2, same(2, 4000, 2500)))).toBeNull();
    expect(plainImageRefusal(png(1, 10_000_001, 2, same(2, 1, 10_000_001)))).toBe("too-big");
    expect(plainImageRefusal(png(1, 10_000_001, null))).toBeNull();
  });
  it("a bitmap cut to 29 bytes is unreadable, not an error; at 30 bytes it is read", () => {
    expect(plainImageRefusal(bmp(10, 10).subarray(0, 29))).toBe("unreadable");
    expect(plainImageRefusal(bmp(10, 10).subarray(0, 30))).toBeNull();
  });
  it("a JPEG whose frame header is cut short is not read, one byte more is", () => {
    expect(readImageSize(jpeg(10, 10).subarray(0, 11))).toBeNull();
    expect(readImageSize(jpeg(10, 10).subarray(0, 12))).toEqual({ width: 10, height: 10 });
  });
  it("every start-of-frame marker counts but C4, C8 and CC", () => {
    const sof = (m: string) => hex("ff" + m + "000b0800010001" + "01011100");
    for (const m of ["c0", "c1", "c2", "c3", "c5", "c6", "c7", "c9", "ca", "cb", "cd", "ce", "cf"]) expect(Array.from(jpegFrames(sof(m))), m).toHaveLength(1);
    for (const m of ["c4", "c8", "cc", "bf", "d0"]) expect(Array.from(jpegFrames(sof(m))), m).toHaveLength(0);
  });
  it("a frame with 4 components (length 20) or 16-bit precision is plausible", () => {
    const four = hex("ffc00014080001000104" + "010011" + "020011" + "030011" + "040011");
    expect(Array.from(jpegFrames(four))).toEqual([{ width: 1, height: 1, precision: 8 }]);
    expect(Array.from(jpegFrames(jpeg(3, 3, 16)))).toEqual([{ width: 3, height: 3, precision: 16 }]);
    expect(plainImageRefusal(jpeg(5000, 5000, 16))).toBe("too-big");
    expect(plainImageRefusal(jpeg(5000, 5000, 8))).toBeNull();
  });
  it("an icon whose directory says 0 is 256 wide and high, whatever is smaller inside", () => {
    expect(readImageSize(ico(0, 0, { png: [100, 100] }))).toEqual({ width: 256, height: 256 });
    expect(readImageSize(ico(255, 255, { png: [100, 100] }))).toEqual({ width: 255, height: 255 });
  });
  it("isRasterMagic is true for a WebP start of exactly 12 bytes", () => {
    expect(isRasterMagic(cat(text("RIFF"), new Uint8Array(4), text("WEBP")))).toBe(true);
    expect(isRasterMagic(cat(text("RIFF"), new Uint8Array(4), text("WEB")))).toBe(false);
  });
});
