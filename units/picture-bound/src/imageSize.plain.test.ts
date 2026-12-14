// @vitest-environment node
// The plain-picture decision for a JPEG, in the shapes the browsers' decoders read but resvg's (and so `jpegSize`) does not.
// The rows are built here from a REAL 8 x 8 JPEG (a photo shrunk by macOS `sips`, its ICC and EXIF cut out). No file in the repo passes 64 KiB.
import { describe, expect, it } from "vitest";
import { scanRaster } from "./rasterScan";
import { jpegFrames, jpegLargestFrame, readImageSize } from "./imageSize";
import { plainImageRefusal } from "./plainImage";

const REAL_JPEG = Uint8Array.from(Buffer.from("/9j/wAARCAAIAAgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwACAgICAgIDAgIDBQMDAwUGBQUFBQYIBgYGBgYICggICAgICAoKCgoKCgoKDAwMDAwMDg4ODg4PDw8PDw8PDw8P/9sAQwECAgIEBAQHBAQHEAsJCxAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ/90ABAAB/9oADAMBAAIRAxEAPwDZ/aW8baNKtq2lW8lvcx2zR3sjzMySyh2YOiElV+UgcAHj8/ij/hNP9uve/wBoTpcfjXxtXheFuRYeWT0na3ol2XketnmMgqkb0k3Z3d5XfvS39622miWiXW7f/9k=", "base64"));
const SOF_AT = (b: Uint8Array) => Buffer.from(b).indexOf(Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x08, 0x00, 0x08]));
/** Where the first start-of-frame's precision byte is (whatever its size). */
const SOF_PREC = (b: Uint8Array) => Buffer.from(b).indexOf(Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08])) + 4;
const cat = (...p: ArrayLike<number>[]) => Uint8Array.from(p.flatMap((a) => Array.from(a)));
/** The real JPEG with its frame header set to w x h (what a hostile file claims). */
const sized = (w: number, h: number, jpg = REAL_JPEG) => {
  const c = Uint8Array.from(jpg);
  const at = SOF_AT(c);
  c[at + 5] = h >> 8; c[at + 6] = h & 255; c[at + 7] = w >> 8; c[at + 8] = w & 255;
  return c;
};
/** `ins` put in right after the start of image, before the frame header. */
const withBefore = (ins: ArrayLike<number>, jpg: Uint8Array) => cat(jpg.subarray(0, 2), ins, jpg.subarray(2));
const FAKE_SOF = [0xff, 0xc0, 0, 17, 8, 0, 4, 0, 4, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
const APP0 = [0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
/** A segment (marker, length, body). */
const seg = (m: number, body: ArrayLike<number>) => cat([0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255], body);
const pad = (n: number) => new Uint8Array(n).fill(0x20);

describe("the plain-picture decision for a picture (fails closed)", () => {
  it("the real JPEG is 8 x 8 and is shown", () => {
    expect(readImageSize(REAL_JPEG)).toEqual({ width: 8, height: 8 });
    expect(jpegLargestFrame(REAL_JPEG)).toEqual({ width: 8, height: 8 });
    expect(plainImageRefusal(REAL_JPEG)).toBeNull();
  });
  it("p1: a zero-length segment (FF ED 00 00) in front of the frame header; the walker cannot read it, the browsers do (22,000 x 22,000)", () => {
    const p1 = sized(22000, 22000, withBefore(cat(APP0, [0xff, 0xed, 0, 0]), REAL_JPEG));
    expect(readImageSize(p1)).toBeNull();
    expect(plainImageRefusal(p1)).not.toBeNull();
    expect(jpegLargestFrame(p1)).toEqual({ width: 22000, height: 22000 });
  });
  it("p2: a DHP (FF DE FF FF) jump to a fake 4 x 4 header 65,535 bytes on; the walker reads 4 x 4, the browsers the real 22,000 x 22,000", () => {
    const head = withBefore([0xff, 0xde, 0xff, 0xff], sized(22000, 22000));
    const p2 = cat(head, pad(Math.max(0, 2 + 2 + 0xffff - head.length)), FAKE_SOF);
    expect(readImageSize(p2)).toEqual({ width: 4, height: 4 });
    expect(plainImageRefusal(p2)).toBe("too-big");
  });
  it("p3: a small frame header in front of the big one", () => {
    const p3 = withBefore(FAKE_SOF, sized(22000, 22000));
    expect(readImageSize(p3)).toEqual({ width: 4, height: 4 });
    expect(plainImageRefusal(p3)).toBe("too-big");
  });
  it("a big frame header hidden in an APP segment's body counts, though the real one is 8 x 8", () => {
    const hidden = seg(0xe1, cat([0x41, 0x42], sized(30000, 30000).subarray(2, 40)));
    const jpg = withBefore(hidden, REAL_JPEG);
    expect(readImageSize(jpg)).toEqual({ width: 8, height: 8 });
    expect(jpegLargestFrame(jpg)).toEqual({ width: 30000, height: 30000 });
    expect(plainImageRefusal(jpg)).toBe("too-big");
  });
  it("a big frame header after the first scan or the end of image counts (a second picture in the file)", () => {
    const jpg = cat(REAL_JPEG, [0xff, 0xd9], sized(20000, 20000));
    expect(plainImageRefusal(jpg)).toBe("too-big");
  });
  it("a zero-length segment before a small real frame header: not readable by the walker, so refused, not passed on", () => {
    const jpg = withBefore([0xff, 0xed, 0, 0], REAL_JPEG);
    expect(readImageSize(jpg)).toBeNull();
    expect(plainImageRefusal(jpg)).toBe("unreadable");
  });
  it("an implausible FF C0 in an ICC-like body does NOT count (length, precision or component count wrong; or a zero side)", () => {
    const sofLike = (len: number, prec: number, h: number, w: number, comps: number) => [0xff, 0xc0, len >> 8, len & 255, prec, h >> 8, h & 255, w >> 8, w & 255, comps, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
    const icc = (...hits: number[][]) => seg(0xe2, cat([0x49, 0x43, 0x43, 0], ...hits));
    for (const hit of [sofLike(17, 8, 30000, 30000, 2), sofLike(16, 8, 30000, 30000, 3), sofLike(17, 7, 30000, 30000, 3), sofLike(17, 8, 0, 30000, 3), sofLike(17, 8, 30000, 0, 3)]) {
      const jpg = withBefore(icc(hit), REAL_JPEG);
      expect(jpegLargestFrame(jpg), `hit ${hit.slice(2, 10)}`).toEqual({ width: 8, height: 8 });
      expect(plainImageRefusal(jpg)).toBeNull();
    }
    // the same bytes, plausible (length 17, precision 8, 3 components), DO count
    const plausible = withBefore(icc(sofLike(17, 8, 30000, 30000, 3)), REAL_JPEG);
    expect(jpegLargestFrame(plausible)).toEqual({ width: 30000, height: 30000 });
  });
  it("C4, C8 and CC are not frame headers", () => {
    for (const m of [0xc4, 0xc8, 0xcc]) {
      const bytes = cat(REAL_JPEG, [0xff, m, 0, 17, 8, 0x75, 0x30, 0x75, 0x30, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
      expect(jpegLargestFrame(bytes)).toEqual({ width: 8, height: 8 });
    }
  });
  it("the 49 MP line: 8-bit 7,000 x 7,000 is shown, one pixel over is too big, with the size in either place", () => {
    expect(plainImageRefusal(sized(7000, 7000))).toBeNull();
    expect(plainImageRefusal(sized(7001, 7000))).toBe("too-big");
    expect(plainImageRefusal(sized(7000, 7001))).toBe("too-big");
    expect(plainImageRefusal(sized(8064, 6048))).toBeNull(); // the iPhone photo, 48,771,072 pixels
    expect(8064 * 6048).toBe(48_771_072);
  });
  it("the precision is read from the frame header: 8 for the real one; a 12-bit frame counts twice (exactly 24.5 MP shown, one pixel over refused)", () => {
    expect([...jpegFrames(REAL_JPEG)].map((f) => f.precision)).toEqual([8]);
    const twelve = (w: number, h: number) => {
      const c = sized(w, h);
      c[SOF_PREC(c)] = 12;
      return c;
    };
    expect([...jpegFrames(twelve(8, 8))].map((f) => f.precision)).toEqual([12]);
    expect(plainImageRefusal(twelve(4900, 5000))).toBeNull();
    expect(plainImageRefusal(twelve(4901, 5000))).toBe("too-big");
    expect(plainImageRefusal(twelve(7000, 7000))).toBe("too-big");
  });
  it("a 12-bit frame header hidden in an APP segment counts at its own weight", () => {
    const hidden = Uint8Array.from(sized(5001, 5000).subarray(2, 40));
    hidden[SOF_PREC(hidden)] = 12;
    const jpg = withBefore(seg(0xe1, cat([0x41, 0x42], hidden)), REAL_JPEG);
    expect(plainImageRefusal(jpg)).toBe("too-big");
  });
  it("a JPEG with no frame header at all is unreadable", () => {
    expect(jpegLargestFrame(cat([0xff, 0xd8], APP0, [0xff, 0xd9]))).toBeNull();
    expect(plainImageRefusal(cat([0xff, 0xd8], APP0, [0xff, 0xd9, 0, 0, 0, 0]))).toBe("unreadable");
  });
  it("PNG, GIF and WebP whose size cannot be read are refused, not passed on", () => {
    const png = (w: number, h: number) => cat([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, w >> 24, w >> 16, w >> 8, w, h >> 24, h >> 16, h >> 8, h], [8, 2, 0, 0, 0]);
    expect(plainImageRefusal(png(10, 10))).toBeNull();
    expect(plainImageRefusal(png(0, 10))).toBe("unreadable");
    expect(plainImageRefusal(png(70000, 70000))).toBe("too-big");
    const gif = (w: number, h: number) => cat(Array.from("GIF89a", (c) => c.charCodeAt(0)), [w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0]);
    expect(plainImageRefusal(gif(10, 10))).toBeNull();
    expect(plainImageRefusal(gif(0, 0))).toBe("unreadable");
    const riff = (chunk: string) => cat(Array.from("RIFF", (c) => c.charCodeAt(0)), [40, 0, 0, 0], Array.from("WEBP" + chunk, (c) => c.charCodeAt(0)), new Uint8Array(30));
    expect(plainImageRefusal(riff("ABCD"))).toBe("unreadable");
  });
  it("what is not a known picture is refused, not left to the browser (an HTML page named .jpg)", () => {
    expect(plainImageRefusal(Uint8Array.from(Array.from("<html>hello</html>", (c) => c.charCodeAt(0))))).toBe("unreadable");
  });
  it("the SVG path counts a JPEG's pixels as the larger of the two reads (a later, bigger plausible frame header costs only a refusal)", () => {
    const jpg = withBefore(seg(0xe1, cat([0x41, 0x42], sized(30000, 30000).subarray(2, 40))), REAL_JPEG);
    expect(scanRaster(jpg)).toEqual({ pixels: 30000 * 30000, frames: 1 });
    expect(scanRaster(REAL_JPEG)).toEqual({ pixels: 64, frames: 1 });
  });
});
