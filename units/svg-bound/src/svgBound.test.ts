import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import * as unit from "./index";
import { boundSvg, MAX_ALL_PICTURE_PIXELS, MAX_FRAMES, MAX_NESTING, MAX_SVG_PICTURE_PIXELS } from "./index";

const enc = (s: string) => new TextEncoder().encode(s);

describe("the package entry", () => {
  it("exports boundSvg and the four constants, and nothing else", () => {
    expect(Object.keys(unit).sort()).toEqual(["MAX_ALL_PICTURE_PIXELS", "MAX_FRAMES", "MAX_NESTING", "MAX_SVG_PICTURE_PIXELS", "boundSvg"]);
  });
  it("the constants are the app's numbers", () => {
    expect(MAX_NESTING).toBe(4);
    expect(MAX_SVG_PICTURE_PIXELS).toBe(50_000_000);
    expect(MAX_ALL_PICTURE_PIXELS).toBe(100_000_000);
    expect(MAX_FRAMES).toBe(1000);
  });
});

describe("boundSvg through the package", () => {
  it("returns the bytes of a plain SVG, the same bytes", async () => {
    const bytes = enc(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="5" height="5"/></svg>`);
    const out = await boundSvg(bytes);
    expect(out).toBeInstanceOf(Uint8Array);
    expect(Array.from(out as Uint8Array)).toEqual(Array.from(bytes));
  });
  it("refuses an entity bomb as too big and a parameter entity as unreadable", async () => {
    const lol = Array.from({ length: 9 }, (_, i) => `<!ENTITY l${i} "${i === 0 ? "lol" : `&l${i - 1};`.repeat(10)}">`).join("");
    expect(await boundSvg(enc(`<!DOCTYPE svg [${lol}]><svg xmlns="http://www.w3.org/2000/svg">&l8;</svg>`))).toBe("too-big");
    expect(await boundSvg(enc(`<!DOCTYPE svg [<!ENTITY % p "x">]><svg xmlns="http://www.w3.org/2000/svg"/>`))).toBe("unreadable");
  });
  it("refuses an SVG over the 5 MiB input limit", async () => {
    expect(await boundSvg(new Uint8Array(5 * 1024 * 1024 + 1).fill(0x20))).toBe("too-big");
  });
});

describe("the byte limits, at their edges", () => {
  const LIMIT = 5 * 1024 * 1024;
  const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
  const inner = (len: number) => enc("<svg/>" + " ".repeat(len - 6));
  const wrap = (payload: string, pad = 0) => `<svg xmlns="http://www.w3.org/2000/svg">${" ".repeat(pad)}<image href="data:image/svg+xml;base64,${payload}"/></svg>`;

  it("a plain SVG of exactly 5 MiB is allowed, one byte more is too big", async () => {
    expect(typeof (await boundSvg(new Uint8Array(LIMIT).fill(0x20)))).toBe("object");
    expect(await boundSvg(new Uint8Array(LIMIT + 1).fill(0x20))).toBe("too-big");
  });

  it("an SVG inside a gzip that opens to exactly what is left of the budget is allowed, one byte more is too big", async () => {
    // the outer text is `pad` spaces longer when the lengths do not meet exactly (base64 grows in steps of 4)
    let at = 0, extra = 0;
    for (let pad = 0; pad < 6 && !at; pad++)
      for (let len = 2_000_000; len < 2_500_000 && !at; len++) if (len + wrap("", pad).length + 4 * Math.ceil(len / 3) === LIMIT) { at = len; extra = pad; }
    expect(at, "a length that fills the budget exactly").toBeGreaterThan(0);
    expect(typeof (await boundSvg(gzipSync(enc(wrap(b64(inner(at)), extra)))))).toBe("object");
    expect(await boundSvg(gzipSync(enc(wrap(b64(inner(at + 1)), extra))))).toBe("too-big");
  });

  it("the payload length check keeps a slack of 8 bytes: junk characters in a payload are not counted against the budget until they pass it", async () => {
    // payload = "<svg/>" in base64 followed by `p - 8` spaces; the outer text is gzipped so the budget is what its opened length leaves.
    let hit: { p: number; pad: number } | null = null;
    for (let pad = 0; pad < 8 && !hit; pad++)
      for (let p = 2_900_000; p < 3_100_000 && !hit; p++) {
        const budget = LIMIT - (wrap("", pad).length + p);
        if (4 * budget + 32 < 3 * p && 3 * p <= 4 * budget + 36) hit = { p, pad };
      }
    expect(hit, "a payload length just over the slack").not.toBeNull();
    const text = wrap("PHN2Zy8+" + " ".repeat(hit!.p - 8), hit!.pad);
    expect(await boundSvg(gzipSync(enc(text)))).toBe("too-big");
    const shorter = wrap("PHN2Zy8+" + " ".repeat(hit!.p - 8 - 3), hit!.pad);
    expect(typeof (await boundSvg(gzipSync(enc(shorter))))).toBe("object");
  });

  it("an address whose first 4096 characters decode to 15 bytes is read further, like one that decodes to fewer", async () => {
    const dib = new Uint8Array(54);
    dib.set(enc("BM"), 0);
    const dv = new DataView(dib.buffer);
    dv.setUint32(14, 40, true);
    dv.setInt32(18, 40000, true);
    dv.setInt32(22, 40000, true);
    const payload = b64(dib.subarray(0, 15)) + " ".repeat(5000) + b64(dib.subarray(15));
    expect(await boundSvg(enc(`<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/bmp;base64,${payload}"/></svg>`))).toBe("too-big");
  });
});
