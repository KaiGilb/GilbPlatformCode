// @vitest-environment node
// resvg 2.6.2 removes every tab, line feed and carriage return from a `data:` address, wherever it stands (measured with the real library). Each row below is a place where it DRAWS the picture; each must be refused here.
import { describe, expect, it } from "vitest";
import { boundSvg } from "./svgBounds";

const enc = (s: string) => new TextEncoder().encode(s);
const svg = (inner: string) => enc(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${inner}</svg>`);
const big = new Uint8Array(33);
big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
new DataView(big.buffer).setUint32(16, 40000);
new DataView(big.buffer).setUint32(20, 40000);
const pct = [...big].map((c) => "%" + c.toString(16).padStart(2, "0")).join("");
const b64 = Buffer.from(big).toString("base64");
const ins = (s: string, at: number, x: string) => s.slice(0, at) + x + s.slice(at);
const draw = (href: string) => enc(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10" height="10"><image width="1" height="1" xlink:href="${href}"/></svg>`);

const REFS = ["&#9;", "&#10;", "&#13;"];
const b64Url = "data:image/png;base64," + b64;
const pctUrl = "data:image/png," + pct;
const b64Positions: Record<string, number> = { "before data": 0, "inside data": 2, "before :": 4, "inside the MIME type": 10, "between ; and base64": 15, "inside base64": 18, "before the comma": 21, "first in the payload": 22, "inside the payload": 32, last: b64Url.length };
// (resvg does not draw it with the reference inside a %XX escape; the bounds read more loosely there, so it is not a row.)
const pctPositions: Record<string, number> = { "before data": 0, "inside data": 2, "before :": 4, "inside the MIME type": 10, "before the comma": 14, "first in the payload": 15, "inside the magic number": 21, last: pctUrl.length };

// Where the word `data:` itself is split, the text holds one more `data:` after the references are turned into characters: refused as "unreadable" (the check
// for a hidden address). Anywhere else the picture's size is read and the file is "too-big".
const inWord = (where: string) => where === "inside data" || where === "before :";

describe("tab, line feed and carriage return inside an address are removed before it is read", () => {
  it("the plain forms are refused (control)", async () => {
    expect(await boundSvg(draw(b64Url))).toBe("too-big");
    expect(await boundSvg(draw(pctUrl))).toBe("too-big");
  });
  for (const ref of REFS) {
    for (const [where, at] of Object.entries(b64Positions)) {
      it(`base64 form, ${ref} ${where}`, async () => expect(await boundSvg(draw(ins(b64Url, at, ref)))).toBe(inWord(where) ? "unreadable" : "too-big"));
    }
    for (const [where, at] of Object.entries(pctPositions)) {
      it(`percent form, ${ref} ${where}`, async () => expect(await boundSvg(draw(ins(pctUrl, at, ref)))).toBe(inWord(where) ? "unreadable" : "too-big"));
    }
    it(`no MIME type, ${ref} first in the payload`, async () => expect(await boundSvg(draw("data:," + ref + pct))).toBe("too-big"));
  }
  it("a tab and a line feed in the same address, in two places", async () => {
    expect(await boundSvg(draw("d&#13;a&#10;ta:image/png;base&#9;64," + b64))).toBe("unreadable");
  });
  it("a split word inside CSS text is refused too", async () => {
    expect(await boundSvg(svg(`<style>a{b:url(da&#10;ta:image/png,${pct})}</style>`))).toBe("unreadable");
  });
  it("a literal line break inside a word of ordinary text does not make the file unreadable", async () => {
    const r = await boundSvg(svg("<text>da\nta: a tab\there, da\r\nta:</text>"));
    expect(typeof r).toBe("object");
  });
  it("a literal line break between ordinary words and a harmless picture is still allowed", async () => {
    const small = new Uint8Array(33);
    small.set(big.subarray(0, 16));
    new DataView(small.buffer).setUint32(16, 4);
    new DataView(small.buffer).setUint32(20, 4);
    const r = await boundSvg(draw("data:image/png;base64,&#10;" + Buffer.from(small).toString("base64")));
    expect(typeof r).toBe("object");
  });
});
