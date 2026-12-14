// @vitest-environment node
// "Find the size or refuse". Every way the drawing library reads a `data:` picture (measured with resvg 2.6.2), and every
// place a size can hide in the bytes (a JPEG's frame header after long segments, a GIF's image descriptors, a WebP's chunks, an animated PNG's frame count).
import { describe, expect, it } from "vitest";
import { boundSvg, MAX_FRAMES } from "./svgBounds";
import { isRasterMagic, scanRaster } from "@kaigilb/gilbplatformcode-picture-bound";

const enc = (s: string) => new TextEncoder().encode(s);
const svg = (inner: string) => enc(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${inner}</svg>`);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const pct = (b: Uint8Array | string) => [...(typeof b === "string" ? enc(b) : b)].map((c) => "%" + c.toString(16).padStart(2, "0")).join("");
const withHref = (href: string) => svg(`<image width="1" height="1" href="${href}"/>`);
const dv = (b: Uint8Array) => new DataView(b.buffer);

const png = (w: number, h: number, acTL = 0) => {
  const ihdr = new Uint8Array(33);
  ihdr.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  dv(ihdr).setUint32(16, w);
  dv(ihdr).setUint32(20, h);
  if (!acTL) return ihdr;
  const act = new Uint8Array(20);
  act.set(enc("\0\0\0\x08acTL"));
  dv(act).setUint32(8, acTL);
  const idat = new Uint8Array(12);
  idat.set(enc("\0\0\0\0IDAT"));
  return Buffer.concat([ihdr, act, idat]);
};
/** A JPEG with `before` bytes of comment segments in front of the frame header (each segment up to 65,533 bytes). */
const jpeg = (w: number, h: number, before = 0, sof = true) => {
  const parts: Uint8Array[] = [Uint8Array.from([0xff, 0xd8])];
  for (let left = before; left > 0; left -= 65_000) parts.push(Uint8Array.from([0xff, 0xfe, 0xfd, 0xe8]), new Uint8Array(Math.min(left, 65_000) > 0 ? 65_000 - 2 + 0 : 0).fill(0x41));
  const sofSeg = new Uint8Array([0xff, sof ? 0xc0 : 0xda, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 0, 0, 0]);
  parts.push(Uint8Array.from([0xff]), sofSeg.subarray(1));
  return Buffer.concat(parts);
};
/** `FF 00 FF FF` (or after the first segment, or behind fill bytes) in front of the real frame header, and a fake 4 x 4 frame header
 * where a walker that takes `00` for a marker (and `FF FF` for its length) lands, 65,535 bytes on. resvg's decoder (jpeg-decoder 0.3.1) reads `FF 00` as stuffing and decodes the real size. */
const steeredJpeg = (w: number, h: number, at: "soi" | "app0" | "fill" = "soi") => {
  const real = jpeg(w, h, 0);
  const app0 = Uint8Array.from([0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const withApp = Buffer.concat([real.subarray(0, 2), app0, real.subarray(2)]);
  const cut = at === "app0" ? 2 + app0.length : 2;
  const stuff = at === "fill" ? Uint8Array.from([0xff, 0xff, 0xff, 0, 0xff, 0xff]) : Uint8Array.from([0xff, 0, 0xff, 0xff]);
  const head = Buffer.concat([withApp.subarray(0, cut), stuff, withApp.subarray(cut)]);
  const fake = Uint8Array.from([0xff, 0xc0, 0, 17, 8, 0, 4, 0, 4, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([head, Buffer.alloc(Math.max(0, cut + 2 + 0xffff - head.length), 0x20), fake]);
};
/** A GIF whose logical screen is `sw` x `sh` and whose image descriptors are the `frames` given (each [w, h]). */
const gif = (sw: number, sh: number, frames: Array<[number, number]> = []) => {
  const head = new Uint8Array(13);
  head.set(enc("GIF89a"));
  dv(head).setUint16(6, sw, true);
  dv(head).setUint16(8, sh, true);
  const parts: Uint8Array[] = [head];
  for (const [w, h] of frames) {
    const d = new Uint8Array(12);
    d[0] = 0x2c;
    dv(d).setUint16(5, w, true);
    dv(d).setUint16(7, h, true);
    d[10] = 2;
    d[11] = 0;
    parts.push(d);
  }
  parts.push(Uint8Array.from([0x3b]));
  return Buffer.concat(parts);
};
const u24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const chunk = (type: string, body: number[]) => Buffer.concat([enc(type), Uint8Array.from([body.length & 255, (body.length >> 8) & 255, 0, 0]), Uint8Array.from(body), Uint8Array.from(body.length & 1 ? [0] : [])]);
const webpOf = (...chunks: Buffer[]) => {
  const body = Buffer.concat([enc("WEBP"), ...chunks]);
  const head = Buffer.concat([enc("RIFF"), Uint8Array.from([body.length & 255, (body.length >> 8) & 255, 0, 0])]);
  return Buffer.concat([head, body]);
};
const vp8x = (w: number, h: number) => chunk("VP8X", [0x02, 0, 0, 0, ...u24(w - 1), ...u24(h - 1)]);
const vp8l = (w: number, h: number) => chunk("VP8L", [0x2f, (w - 1) & 255, (((w - 1) >> 8) & 0x3f) | (((h - 1) & 3) << 6), ((h - 1) >> 2) & 255, ((h - 1) >> 10) & 15, 0]);
const anmf = (w: number, h: number) => chunk("ANMF", [0, 0, 0, 0, 0, 0, ...u24(w - 1), ...u24(h - 1), 1, 0, 0, 0]);

const BIG = png(40000, 40000);

describe("N1: every way the library reads a data: address is read the same way here", () => {
  const b = b64(BIG);
  const CASES: Array<[string, string]> = [
    ["plain base64", `data:image/png;base64,${b}`],
    ["every character percent-encoded", `data:image/png;base64,${pct(b)}`],
    ["percent-encoding mixed into base64", `data:image/png;base64,${b.slice(0, 10)}${pct(b.slice(10, 20))}${b.slice(20)}`],
    ["%2B and %2F and %3D", `data:image/png;base64,${b.replace(/\+/g, "%2b").replace(/\//g, "%2F").replace(/=/g, "%3D")}`],
    ["white space", `data:image/png;base64,${b.replace(/(.{8})/g, "$1 ")}`],
    ["percent-encoded newlines", `data:image/png;base64,${b.replace(/(.{8})/g, "$1%0A")}`],
    ["no padding", `data:image/png;base64,${b.replace(/=+$/, "")}`],
    ["URL-safe letters", `data:image/png;base64,${b.replace(/\+/g, "-").replace(/\//g, "_")}`],
    ["percent only, no base64", `data:image/png,${pct(BIG)}`],
    ["percent only, no MIME type", `data:,${pct(BIG)}`],
    ["no MIME type", `data:;base64,${b}`],
    ["text/plain", `data:text/plain;base64,${b}`],
    ["`;base64` twice", `data:image/png;base64;base64,${b}`],
    ["a parameter before `;base64`", `data:image/png;charset=utf-8;base64,${b}`],
    ["BASE64 in capitals and spaces around it", `data:image/png; BASE64 ,${b}`],
    ["a parameter after `;base64` (percent bytes)", `data:image/png;base64;charset=x,${pct(BIG)}`],
    ["a parameter after `;base64` (base64 text)", `data:image/png;base64;charset=x,${b}`],
    ["`=` in the middle", `data:image/png;base64,${b.slice(0, 8)}==${b.slice(8)}`],
  ];
  it.each(CASES)("%s", async (_name, href) => {
    expect(await boundSvg(withHref(href))).toBe("too-big");
  });

  it("white space and escapes in front of the bytes, more than the head holds, change nothing", async () => {
    expect(await boundSvg(withHref(`data:image/png;base64,${" ".repeat(9000)}${b}`))).toBe("too-big");
    expect(await boundSvg(withHref(`data:image/png;base64,${"%20".repeat(5000)}${b}`))).toBe("too-big");
  });

  it("a small picture written every way still passes", async () => {
    const small = png(10, 10);
    for (const href of [`data:image/png;base64,${pct(b64(small))}`, `data:image/png,${pct(small)}`, `data:;base64,${b64(small).replace(/(.{8})/g, "$1 ")}`]) {
      expect(typeof (await boundSvg(withHref(href)))).toBe("object");
    }
  });
});

describe("N2: the size is read from the whole bytes, not from the first ones", () => {
  it.each([[0], [260_000], [400_000], [1_000_000]])("a JPEG with %i bytes of comments before its frame header is sized (30000 x 30000 is too big)", async (before) => {
    expect(await boundSvg(withHref(`data:image/jpeg;base64,${b64(jpeg(30000, 30000, before))}`))).toBe("too-big");
    expect(typeof (await boundSvg(withHref(`data:image/jpeg;base64,${b64(jpeg(100, 100, before))}`)))).toBe("object");
  });

  it.each([[10500, 10000, "soi"], [30000, 30000, "soi"], [20000, 20000, "soi"], [30000, 30000, "app0"], [30000, 30000, "fill"]] as const)(
    "a JPEG with `FF 00` in front of its real %i x %i frame header (%s) is read at its real size, not at a fake small one",
    async (w, h, at) => {
      expect(await boundSvg(withHref(`data:image/jpeg;base64,${b64(steeredJpeg(w, h, at))}`))).toBe("too-big");
      expect(await boundSvg(withHref(`data:image/jpeg,${pct(steeredJpeg(w, h, at))}`))).toBe("too-big");
      expect(typeof (await boundSvg(withHref(`data:image/jpeg;base64,${b64(steeredJpeg(100, 100, at))}`)))).toBe("object");
    },
  );
  it("a JPEG with no frame header is refused, not left to the library", async () => {
    expect(await boundSvg(withHref(`data:image/jpeg;base64,${b64(jpeg(10, 10, 300_000, false))}`))).toBe("unreadable");
  });

  it("a GIF is as big as its biggest image descriptor, not only its screen", async () => {
    expect(await boundSvg(withHref(`data:image/gif;base64,${b64(gif(1, 1, [[60000, 60000]]))}`))).toBe("too-big");
    expect(typeof (await boundSvg(withHref(`data:image/gif;base64,${b64(gif(10, 10, [[10, 10], [5, 5]]))}`)))).toBe("object");
  });

  it("a GIF, an animated WebP and an animated PNG are counted by their frames", async () => {
    const f = (n: number) => Array.from({ length: n }, () => [1, 1] as [number, number]);
    expect(MAX_FRAMES).toBe(1000);
    expect(typeof (await boundSvg(withHref(`data:image/gif;base64,${b64(gif(1, 1, f(1000)))}`)))).toBe("object");
    expect(await boundSvg(withHref(`data:image/gif;base64,${b64(gif(1, 1, f(1001)))}`))).toBe("too-big");
    expect(await boundSvg(withHref(`data:image/gif;base64,${b64(gif(10000, 5000, f(3)))}`))).toBe("too-big");
    expect(typeof (await boundSvg(withHref(`data:image/gif;base64,${b64(gif(10000, 5000, f(2)))}`)))).toBe("object");
    expect(typeof (await boundSvg(withHref(`data:image/png;base64,${b64(png(5, 5, 1000))}`)))).toBe("object");
    expect(await boundSvg(withHref(`data:image/png;base64,${b64(png(5, 5, 1001))}`))).toBe("too-big");
    expect(await boundSvg(withHref(`data:image/png;base64,${b64(png(10000, 5000, 3))}`))).toBe("too-big");
    const frames = (n: number) => Array.from({ length: n }, () => anmf(2, 2));
    expect(typeof (await boundSvg(withHref(`data:image/webp;base64,${b64(webpOf(vp8x(4, 4), ...frames(1000)))}`)))).toBe("object");
    expect(await boundSvg(withHref(`data:image/webp;base64,${b64(webpOf(vp8x(4, 4), ...frames(1001)))}`))).toBe("too-big");
  });

  it("a WebP is as big as its largest chunk: a 1 x 1 canvas around a 16383 x 16383 picture is too big", async () => {
    expect(await boundSvg(withHref(`data:image/webp;base64,${b64(webpOf(vp8x(1, 1), vp8l(16383, 16383)))}`))).toBe("too-big");
    expect(await boundSvg(withHref(`data:image/webp;base64,${b64(webpOf(vp8x(1, 1), anmf(16383, 16383)))}`))).toBe("too-big");
    expect(typeof (await boundSvg(withHref(`data:image/webp;base64,${b64(webpOf(vp8x(8, 8), vp8l(8, 8)))}`)))).toBe("object");
  });

  it("bytes that start like a PNG, GIF or WebP and have no readable size are refused", async () => {
    for (const bytes of [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]), enc("GIF89a"), webpOf(chunk("JUNK", [1, 2]))]) {
      expect(await boundSvg(withHref(`data:image/png;base64,${b64(bytes)}`))).toBe("unreadable");
    }
  });

  it("bytes that are no picture are left alone", () => {
    expect(isRasterMagic(enc("hello world, nothing here"))).toBe(false);
    expect(scanRaster(enc("hello world, nothing here"))).toBeNull();
  });
});
