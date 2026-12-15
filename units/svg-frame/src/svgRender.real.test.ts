// @vitest-environment node
// The REAL resvg (no mock): the wasm and the four fonts are read from disk and the real init and render of svgRender.resvg.ts run.
// All real-render tests live in this one file (initWasm runs once per process).
import fs from "node:fs";
import path from "node:path";
import { Resvg } from "@resvg/resvg-wasm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { capMemory, RESVG_MEMORY_MAX_PAGES } from "@kaigilb/gilbplatformcode-fileview-frames-plugin/resvg-memory-cap";
import { unsupportedCss } from "@kaigilb/gilbplatformcode-svg-note";
import { dropRequiredFeatures } from "@kaigilb/gilbplatformcode-svg-note";
import { otherFamilies, hasUnshownCharacter } from "@kaigilb/gilbplatformcode-svg-note";
import { init, intrinsicSize, optionsFor, outputSize, render } from "./svgRender.resvg";

const ROOT = path.resolve(__dirname, "..");
const FONTS = ["Regular", "Bold", "Italic", "BoldItalic"].map((f) => `test/fixtures/fonts/LiberationSans-${f}.ttf`);
const ab = (file: string): ArrayBuffer => {
  const b = fs.readFileSync(path.join(ROOT, file));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const bytes = (s: string) => new TextEncoder().encode(s);
const svg = (inner: string, attrs = 'width="100" height="100"') => bytes(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`);
const px = (r: { width: number; rgba: Uint8ClampedArray }, x: number, y: number) => [...r.rgba.slice((y * r.width + x) * 4, (y * r.width + x) * 4 + 4)];
const drawn = async (b: Uint8Array, w: number, h: number) => {
  const r = await render(b, w, h);
  if ("error" in r) throw new Error(r.error);
  return r;
};

beforeAll(async () => {
  // The wasm that ships: resvg's with its memory maximum set (scripts/resvg-memory-cap.mjs), so these tests run what the build sends.
  const capped = capMemory(new Uint8Array(ab("node_modules/@resvg/resvg-wasm/index_bg.wasm")), RESVG_MEMORY_MAX_PAGES);
  await init(capped.buffer.slice(capped.byteOffset, capped.byteOffset + capped.byteLength) as ArrayBuffer, FONTS.map(ab));
});

describe("real resvg: colours come out straight, not premultiplied", () => {
  it("a 50 % #3366cc rect has the centre pixel [51,102,204,128] within one step", async () => {
    const r = await drawn(svg('<rect width="100" height="100" fill="#3366cc" fill-opacity=".5"/>'), 100, 100);
    const p = px(r, 50, 50);
    [51, 102, 204, 128].forEach((v, i) => expect(Math.abs(p[i]! - v)).toBeLessThanOrEqual(1));
  });

  it("a gradient with stop-opacity: the colour stays #3366cc while the alpha follows the hand-computed ramp", async () => {
    const g = '<linearGradient id="g" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#3366cc" stop-opacity="1"/><stop offset="1" stop-color="#3366cc" stop-opacity=".2"/></linearGradient>';
    const r = await drawn(svg(`<defs>${g}</defs><rect width="100" height="100" fill="url(#g)"/>`), 100, 100);
    // Pixel 50 has its centre at x = 50.5, so t = .505 and alpha = 1 - .8 * .505 = .596 (152 of 255).
    const p = px(r, 50, 50);
    expect(Math.abs(p[3]! - 152)).toBeLessThanOrEqual(2);
    [51, 102, 204].forEach((v, i) => expect(Math.abs(p[i]! - v)).toBeLessThanOrEqual(3));
  });

  it("an opaque shape is exactly its colour", async () => {
    const r = await drawn(svg('<rect width="100" height="100" fill="#3366cc"/>'), 100, 100);
    expect(px(r, 50, 50)).toEqual([51, 102, 204, 255]);
  });
});

describe("real resvg: sizes", () => {
  it("draws `width` wide for an ordinary picture", async () => {
    const r = await drawn(svg("", 'width="100" height="50"'), 200, 1000);
    expect([r.width, r.height]).toEqual([200, 100]);
  });

  it("draws by height when the picture is much taller than the box (the 1.5 threshold, between 1.5 and 100)", async () => {
    const r = await drawn(svg("", 'width="100" height="400"'), 800, 600);
    expect([r.width, r.height]).toEqual([150, 600]);
  });

  it("draws by width for a picture only a little taller than the box", async () => {
    const r = await drawn(svg("", 'width="100" height="100"'), 600, 500);
    expect([r.width, r.height]).toEqual([600, 600]);
  });

  it("refuses a size over the pixel cap before drawing it", async () => {
    expect(await render(svg("", 'width="100" height="100"'), 5000, 5000)).toEqual({ error: "too-big" });
  });

  it("says unreadable for a file that is not an SVG", async () => {
    expect(await render(bytes("not svg"), 10, 10)).toEqual({ error: "unreadable" });
  });

  it("frees the drawing, once on the width path and twice (the first and the second) on the height path, and the image", async () => {
    const free = vi.spyOn(Resvg.prototype, "free");
    await drawn(svg("", 'width="100" height="100"'), 100, 100);
    expect(free).toHaveBeenCalledTimes(1);
    free.mockClear();
    await drawn(svg("", 'width="100" height="400"'), 800, 600);
    expect(free).toHaveBeenCalledTimes(2);
    free.mockRestore();
  });
});

describe("the options resvg is given", () => {
  it("our four fonts, Liberation Sans as every default, no system fonts, and the fit as asked", () => {
    const o = optionsFor({ mode: "width", value: 7 })!;
    expect(o.font).toMatchObject({ defaultFontFamily: "Liberation Sans", sansSerifFamily: "Liberation Sans", loadSystemFonts: false });
    expect((o.font as { fontBuffers: unknown[] }).fontBuffers).toHaveLength(4);
    expect(o.fitTo).toEqual({ mode: "width", value: 7 });
  });
});

describe("outputSize", () => {
  it("by width: the box's width and the proportional height (at least 1)", () => {
    expect(outputSize({ width: 100, height: 50 }, 200, 1000)).toEqual({ width: 200, height: 100, byHeight: false });
    expect(outputSize({ width: 1000, height: 1 }, 10, 10)).toEqual({ width: 10, height: 1, byHeight: false });
  });
  it("by height: the box's height and the proportional width, with width first", () => {
    expect(outputSize({ width: 100, height: 400 }, 800, 600)).toEqual({ width: 150, height: 600, byHeight: true });
    expect(outputSize({ width: 1, height: 100000 }, 800, 600)).toEqual({ width: 1, height: 600, byHeight: true });
  });
});

describe("intrinsicSize", () => {
  it("reads the root tag even when it comes after a long comment (the first 64 KiB are read)", () => {
    const b = bytes(`<?xml version="1.0"?><!--${"x".repeat(60000)}--><svg width="500" height="250"/>`);
    expect(intrinsicSize(b)).toEqual({ width: 500, height: 250 });
  });
  it("does not read a root tag that starts after the first 64 KiB", () => {
    const b = bytes(`<!--${"x".repeat(70000)}--><svg width="500" height="250"/>`);
    expect(intrinsicSize(b)).toEqual({ width: 300, height: 150 });
  });
  it("percent sizes are not sizes: the viewBox decides; units are converted", () => {
    expect(intrinsicSize(bytes('<svg width="50%" height="50%" viewBox="0 0 400 200"/>'))).toEqual({ width: 400, height: 200 });
    expect(intrinsicSize(bytes('<svg width="1in" height="72pt"/>'))).toEqual({ width: 96, height: 96 });
  });
});

describe("real resvg: the CSS the viewer says it does not apply is NOT applied, and what it does not say is applied (B18 Part 2)", () => {
  const sheet = (css: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><g>${body}</g><style>${css}</style></svg>`;
  const rect = '<rect class="a" x="10" y="10" width="30" height="30" fill="#00f"/>';
  const three = '<rect id="r1" class="a" width="30" height="30"/><rect id="r2" class="b" x="40" width="30" height="30"/><rect id="r3" class="a" y="40" width="30" height="30" data-x="foobar"/>';
  const pixels = async (svgText: string) => Buffer.from((await drawn(bytes(svgText), 100, 100)).rgba).toString("base64");
  // [name, css, body]: the CSS that is flagged. The picture with it is the picture without it.
  const NOT_APPLIED: Array<[string, string, string]> = [
    ["rx from CSS", ".a{rx:20px;ry:20px}", rect],
    ["x and y from CSS", ".a{x:40px;y:40px}", rect],
    ["width from CSS", ".a{width:60px}", rect],
    ["r from CSS", ".a{r:30px}", '<circle class="a" cx="50" cy="50" fill="#00f"/>'],
    ["d from CSS", '.a{d:path("M10 10h60v60h-60z")}', '<path class="a" fill="#00f"/>'],
    ["transform with px", ".a{transform:translate(40px,40px)}", rect],
    ["transform with deg", ".a{transform:rotate(45deg)}", rect],
    ["transform translateX", ".a{transform:translateX(40)}", rect],
    ["the font shorthand", ".a{font:bold 30px sans-serif}", '<text class="a" x="5" y="50">Agy</text>'],
    ["var()", ".a{fill:var(--c)}:root{--c:#00f}", '<rect class="a" width="50" height="50"/>'],
    ["@media", "@media (min-width:1px){.a{fill:#f00}}", '<rect class="a" width="50" height="50"/>'],
    ["@supports", "@supports (fill:red){.a{fill:#f00}}", '<rect class="a" width="50" height="50"/>'],
    [":nth-child", "rect:nth-child(2){fill:#f00}", three],
    [":not", ".a:not(#r3){fill:#f00}", three],
    [":last-child", "rect:last-child{fill:#f00}", three],
    ["[x^=]", "[data-x^=foo]{fill:#f00}", three],
    ["[x*=]", "[data-x*=oba]{fill:#f00}", three],
    ["~ combinator", "#r1 ~ rect{fill:#f00}", three],
    ["a ::before first in a list drops the whole rule", ".a::before, .a{fill:#f00}", three],
    ["a :nth-child first in a list drops the whole rule", "rect:nth-child(2), .a{fill:#f00}", three],
  ];
  it.each(NOT_APPLIED)("%s: flagged, and resvg draws the same with and without it", async (_n, css, body) => {
    const text = sheet(css, body);
    expect(unsupportedCss(text).length).toBeGreaterThan(0);
    expect(await pixels(text)).toBe(await pixels(sheet("", body)));
  });

  // [name, css, body]: not flagged, and it changes the picture (resvg applies it).
  const APPLIED: Array<[string, string, string]> = [
    ["a class fill", ".a{fill:#f00}", rect],
    ["transform with plain numbers", ".a{transform:translate(40,40)}", rect],
    ["transform scale", ".a{transform:scale(2)}", rect],
    [":first-child", "rect:first-child{fill:#f00}", three],
    ["[x~=]", "[data-x~=foobar]{fill:#f00}", three],
    ["#id + sibling", "#r1 + rect{fill:#f00}", three],
    ["child combinator", "g > rect.b{fill:#f00}", three],
    ["a rule after an @media block", "@media (min-width:1px){.z{fill:#0f0}}.b{fill:#f00}", three],
    ["a list that ends with a :hover", ".a, .a:hover{fill:#f00}", three],
    ["!important", ".a{fill:#f00 !important}", three],
  ];
  it("a font shorthand that is only 12px and a family is not flagged, and resvg draws the same with or without it (12 px is its own size)", async () => {
    const body = '<text class="a" x="5" y="50">Agy</text>';
    const text = sheet(".a{font:12px sans-serif}", body);
    expect(unsupportedCss(text)).toEqual([]);
    expect(await pixels(text)).toBe(await pixels(sheet("", body)));
  });
  it.each(APPLIED)("%s: not flagged, and resvg applies it", async (_n, css, body) => {
    const text = sheet(css, body);
    const flagged = unsupportedCss(text).filter((r) => !r.includes("@media"));
    expect(flagged).toEqual([]);
    expect(await pixels(text)).not.toBe(await pixels(sheet("", body)));
  });

  it("the black circle of o09: the fill sits in an @media block, which resvg drops (the flag says @media)", async () => {
    const body = '<circle class="c" cx="50" cy="50" r="30"/>';
    const inMedia = sheet("@media (min-width:100px){.c{fill:#06d6a0}}", body);
    const plain = sheet(".c{fill:#06d6a0}", body);
    expect(px(await drawn(bytes(inMedia), 100, 100), 50, 50)).toEqual([0, 0, 0, 255]);
    expect(px(await drawn(bytes(plain), 100, 100), 50, 50)).toEqual([6, 214, 160, 255]);
    expect(unsupportedCss(inMedia)).toContain("CSS @media");
  });

  it("serif and monospace text is drawn in Liberation Sans (the same pixels as no family), and the note says so; a CJK character is a box the note names", async () => {
    const t = (attrs: string, ch = "Agy") => `<text ${attrs} x="5" y="50" font-size="30">${ch}</text>`;
    const base = await pixels(sheet("", t("")));
    for (const fam of ["serif", "monospace", "cursive", "'Times New Roman'", "Courier"]) {
      const body = t(`font-family="${fam}"`);
      expect(await pixels(sheet("", body))).toBe(base);
      expect(otherFamilies(sheet("", body))).toHaveLength(1);
    }
    expect(otherFamilies(sheet("", t('font-family="Arial"')))).toEqual([]);
    expect(await pixels(sheet("", t("", "日本")))).not.toBe(await pixels(sheet("", t("", ""))));
    expect(hasUnshownCharacter(sheet("", t("", "日本")))).toBe(true);
  });
});

describe("real resvg: draw.io's switch (B20 Part 1)", () => {
  const EXT = "http://www.w3.org/TR/SVG11/feature#Extensibility";
  const switched = (inner: string) => svg(`<rect width="100" height="100" fill="white"/>${inner}`);
  const tail = `<switch><g requiredFeatures="${EXT}"/><a><rect width="100" height="100" fill="#c00"/></a></switch>`;

  it("measured: resvg skips a child whose requiredFeatures it does not support, so draw.io's empty <g> is not picked and the fallback after it is drawn", async () => {
    const r = await drawn(switched(tail), 100, 100);
    expect(px(r, 50, 50)).toEqual([204, 0, 0, 255]);
  });

  it("with the attribute taken off (as the worker does) the empty <g> is picked and nothing is drawn, as in a browser", async () => {
    const r = await drawn(dropRequiredFeatures(switched(tail)), 100, 100);
    expect(px(r, 50, 50)).toEqual([255, 255, 255, 255]);
  });

  it("a label switch still draws the <text> fallback, the foreignObject keeping its attribute", async () => {
    const label = `<switch><foreignObject requiredFeatures="${EXT}" width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml">A</div></foreignObject><rect width="100" height="100" fill="#0c0"/></switch>`;
    const r = await drawn(dropRequiredFeatures(switched(label)), 100, 100);
    expect(px(r, 50, 50)).toEqual([0, 204, 0, 255]);
  });
});

describe("real resvg: the CSS reasons that were dropped change no pixel, the ones kept do (B20 Part 3)", () => {
  const withStyle = (css: string, body = '<rect width="100" height="100"/>') => svg(`<style>${css}</style>${body}`);
  const centre = async (b: Uint8Array) => px(await drawn(b, 100, 100), 50, 50);

  it("`:root{--x:1}` draws the same pixels as no rule (so it gives no reason)", async () => {
    expect(await centre(withStyle(":root{--mermaid-font-family:serif}"))).toEqual(await centre(withStyle("")));
  });

  it("`:root{fill:#00f}` is NOT applied by resvg (a browser draws blue), so its reason is kept", async () => {
    expect(await centre(withStyle(":root{fill:#00f}"))).toEqual([0, 0, 0, 255]);
    expect(await centre(withStyle("svg{fill:#00f}"))).toEqual([0, 0, 255, 255]);
  });

  it("a `style` attribute with width, height and display inside a foreignObject draws the same pixels as without it (so it gives no reason)", async () => {
    const html = (style: string) => `<rect width="100" height="100" fill="#c00"/><foreignObject width="100" height="100"><div xmlns="http://www.w3.org/1999/xhtml" ${style}></div></foreignObject>`;
    expect(await centre(svg(html('style="display:flex;width:5px;height:5px;background:#00f"')))).toEqual(await centre(svg(html(""))));
  });

  it("`width` in a style attribute outside a foreignObject is NOT applied by resvg (the rect stays 100 wide), so its reason is kept", async () => {
    expect(await centre(svg('<rect width="100" height="100" fill="#c00" style="width:10px"/>'))).toEqual([204, 0, 0, 255]);
  });
});
