import { describe, expect, it } from "vitest";
import { MAX_PICTURE_PIXELS, readImageSize, tooManyPixels } from "./imageSize";

const hex = (s: string) => Uint8Array.from(s.replace(/\s+/g, "").match(/../g)!.map((h) => parseInt(h, 16)));
const text = (s: string) => Uint8Array.from(Array.from(s, (c) => c.charCodeAt(0)));
const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((a) => Array.from(a)));

const PNG = (w: number, h: number) => cat(hex("89504e470d0a1a0a0000000d"), text("IHDR"), hex(w.toString(16).padStart(8, "0") + h.toString(16).padStart(8, "0")), hex("0100000000"));
const jpegWith = (w: number, h: number, pad = 0) =>
  cat(hex("ffd8"), pad ? cat(hex("ffe1"), hex((pad + 2).toString(16).padStart(4, "0")), new Uint8Array(pad)) : new Uint8Array(0), hex("ffdb00430001"), new Uint8Array(63), hex("ffc0000b08" + h.toString(16).padStart(4, "0") + w.toString(16).padStart(4, "0") + "01011100"));
const le16 = (v: number) => [v & 255, v >> 8];
/** The shape of three steered files. `FF 00` after the start of image (or after the first segment), then `FF FF`: a walker that reads `00` as a marker takes `FF FF` for a
 * length of 65,535 and lands on a fake 4 x 4 frame header placed there, over the real one (resvg's decoder treats `FF 00` as stuffing and reads the real one). */
const FAKE_SOF = hex("ffc00011080004000403012200021101031101");
const steered = (w: number, h: number, at: "soi" | "app0" | "fill" = "soi") => {
  const real = jpegWith(w, h, 100); // FF D8, one FFE1 segment of 100 bytes, DQT, the real frame header
  const cut = at === "app0" ? 4 + 102 : 2;
  const stuff = at === "fill" ? hex("ffffff00ffff") : hex("ff00ffff");
  const head = cat(real.subarray(0, cut), stuff, real.subarray(cut));
  return cat(head, new Uint8Array(Math.max(0, cut + 2 + 0xffff - head.length)).fill(0x20), FAKE_SOF);
};

describe("readImageSize", () => {
  it("reads real headers", () => {
    expect(readImageSize(PNG(50000, 50000))).toEqual({ width: 50000, height: 50000 });
    expect(readImageSize(PNG(300, 200))).toEqual({ width: 300, height: 200 });
    expect(readImageSize(jpegWith(65535, 65535))).toEqual({ width: 65535, height: 65535 });
    expect(readImageSize(jpegWith(640, 480, 5000))).toEqual({ width: 640, height: 480 });
    expect(readImageSize(cat(text("GIF89a"), Uint8Array.from([...le16(1200), ...le16(800), 0, 0, 0])))).toEqual({ width: 1200, height: 800 });
    expect(readImageSize(cat(text("BM"), new Uint8Array(12), hex("28000000"), hex("90010000"), hex("2c010000"), new Uint8Array(8)))).toEqual({ width: 400, height: 300 });
    // WebP: extended (24-bit width-1, height-1), lossless, lossy
    expect(readImageSize(cat(text("RIFF"), new Uint8Array(4), text("WEBPVP8X"), new Uint8Array(8), hex("ffff00ffff00"), new Uint8Array(4)))).toEqual({ width: 65536, height: 65536 });
    expect(readImageSize(cat(text("RIFF"), new Uint8Array(4), text("WEBPVP8L"), new Uint8Array(4), hex("2f"), hex("c7"), hex("c1"), hex("30"), hex("00"), new Uint8Array(8)))).toMatchObject({ width: 456, height: expect.any(Number) });
    expect(readImageSize(cat(text("RIFF"), new Uint8Array(4), text("WEBPVP8 "), new Uint8Array(7), hex("9d012a"), Uint8Array.from([...le16(320), ...le16(240)]), new Uint8Array(4)))).toEqual({ width: 320, height: 240 });
    // AVIF: ftyp then a meta box with an ispe box
    expect(readImageSize(cat(hex("00000018"), text("ftypavif"), new Uint8Array(12), hex("0000000c"), text("ispe"), hex("00000000"), hex("00002710"), hex("00002710")))).toEqual({ width: 10000, height: 10000 });
  });
  it("gives null for truncated, damaged and other files", () => {
    expect(readImageSize(PNG(10, 10).subarray(0, 20))).toBeNull();
    expect(readImageSize(jpegWith(10, 10).subarray(0, 40))).toBeNull();
    expect(readImageSize(text("GIF89"))).toBeNull();
    expect(readImageSize(text("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(readImageSize(new Uint8Array(0))).toBeNull();
    expect(readImageSize(cat(text("RIFF"), new Uint8Array(4), text("WEBPJUNKJUNKJUNKJUNKJUNK")))).toBeNull();
    expect(readImageSize(PNG(0, 5))).toBeNull();
  });
  it("reads `FF 00` as stuffing, as resvg's decoder does : the real frame header is read, not a fake one 65,535 bytes on", () => {
    for (const at of ["soi", "app0", "fill"] as const) {
      expect(readImageSize(steered(30000, 30000, at)), at).toEqual({ width: 30000, height: 30000 });
      expect(readImageSize(steered(20000, 20000, at)), at).toEqual({ width: 20000, height: 20000 });
      expect(readImageSize(steered(10500, 10000, at)), at).toEqual({ width: 10500, height: 10000 });
      expect(readImageSize(steered(320, 200, at)), at).toEqual({ width: 320, height: 200 });
    }
    // several stuffed zeros and fill bytes in a row, then an ordinary segment and the frame header
    expect(readImageSize(cat(hex("ffd8"), hex("ff00ff00ffffff00"), hex("ffe00004aaaa"), hex("ffc0001108012c01900301220002110103110100")))).toEqual({ width: 400, height: 300 });
    // the first frame header wins (the decoder reads no second one)
    expect(readImageSize(cat(hex("ffd8"), hex("ffc0001108000400040301220002110103110100"), hex("ffc0001108012c01900301220002110103110100")))).toEqual({ width: 4, height: 4 });
  });
  it("refuses over 100 million pixels and only then", () => {
    expect(MAX_PICTURE_PIXELS).toBe(100_000_000);
    expect(tooManyPixels(PNG(50000, 50000))).toBe(true);
    expect(tooManyPixels(PNG(10000, 10000))).toBe(false);
    expect(tooManyPixels(PNG(10001, 10000))).toBe(true);
    expect(tooManyPixels(text("not a picture"))).toBe(false);
  });
});
