// @vitest-environment node
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { ALL_FACES, facesFor } from "./svgFaces";

const R = "LiberationSans-Regular.ttf";
const B = "LiberationSans-Bold.ttf";
const I = "LiberationSans-Italic.ttf";
const BI = "LiberationSans-BoldItalic.ttf";
const faces = (inner: string) => facesFor(new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`));

describe("which faces the text needs", () => {
  it("no text element at all: no font", () => {
    expect(faces('<rect width="5" height="5"/><circle r="2"/>')).toEqual([]);
    expect(faces('<g font-weight="bold" font-style="italic"><rect/></g><style>.a{font:italic bold 12px serif}</style>')).toEqual([]);
    expect(faces("<title>text</title><desc>a &lt;text&gt;</desc>")).toEqual([]);
  });

  it.each([
    ["<text>", "<text>a</text>"],
    ["<text with attributes", '<text x="1">a</text>'],
    ["<textPath>", '<path id="p"/><textPath href="#p">a</textPath>'],
    ["<tspan>", "<tspan>a</tspan>"],
    ["a prefixed <svg:text>", "<svg:text>a</svg:text>"],
    ["a capital <TEXT>", "<TEXT>a</TEXT>"],
  ])("%s: Regular only", (_n, inner) => {
    expect(faces(inner)).toEqual([R]);
  });

  it.each([
    ['font-weight="bold"', '<text font-weight="bold">a</text>'],
    ["font-weight='bolder'", "<text font-weight='bolder'>a</text>"],
    ["font-weight: bold in a style attribute", '<text style="font-weight: bold">a</text>'],
    ["font-weight:700 in CSS", "<style>.a{font-weight:700}</style><text class=\"a\">a</text>"],
    ["font-weight 600", '<text font-weight="600">a</text>'],
    ["font-weight 900", '<text font-weight="900">a</text>'],
    ["the font shorthand with a weight", '<text style="font: bold 12px sans-serif">a</text>'],
    ["the font shorthand with a number weight", '<style>t{font:italic 700 12px/1.2 Arial}</style><text>a</text>'.replace("italic ", "")],
  ])("bold is added for %s", (_n, inner) => {
    expect(faces(inner)).toEqual([R, B]);
  });

  it.each([
    ["font-weight normal", '<text font-weight="normal">a</text>'],
    ["font-weight 400", '<text font-weight="400">a</text>'],
    ["font-weight 500", '<text font-weight="500">a</text>'],
    ["font-weight lighter", '<text font-weight="lighter">a</text>'],
    ["a size that starts like a weight (600px)", '<text style="font: 600px serif">a</text>'],
    ["a family that has bold in its name", '<text font-family="Boldonse">a</text>'],
  ])("bold is NOT added for %s", (_n, inner) => {
    expect(faces(inner)).toEqual([R]);
  });

  it.each([
    ['font-style="italic"', '<text font-style="italic">a</text>'],
    ["font-style: oblique in CSS", "<style>text{font-style: oblique}</style><text>a</text>"],
    ["the font shorthand with italic", '<text style="font: italic 12px serif">a</text>'],
  ])("italic is added for %s", (_n, inner) => {
    expect(faces(inner)).toEqual([R, I]);
  });

  it("italic is NOT added for font-style normal", () => {
    expect(faces('<text font-style="normal">a</text>')).toEqual([R]);
  });

  it("bold and italic together add BoldItalic too, in the renderer's order", () => {
    expect(faces('<text font-weight="bold" font-style="italic">a</text>')).toEqual([R, B, I, BI]);
    expect(faces('<text font-weight="bold">a</text><text font-style="italic">b</text>')).toEqual([R, B, I, BI]);
    expect(faces('<text style="font: italic bold 12px serif">a</text>')).toEqual([R, B, I, BI]);
  });

  it("a gzip's text cannot be read here: every face", () => {
    expect(facesFor(gzipSync(Buffer.from("<svg><rect/></svg>")))).toEqual(ALL_FACES);
  });

  it("text that a plain look cannot see (an SVG inside a data: address, an entity that holds markup) still gets Regular", () => {
    expect(faces('<image href="data:image/svg+xml;base64,PHN2Zy8+"/>')).toEqual([R]);
    expect(faces('<image href="data:;base64,PHN2Zy8+"/>')).toEqual([R]);
    expect(facesFor(new TextEncoder().encode('<!DOCTYPE svg [<!ENTITY t "<text>a</text>">]><svg>&t;</svg>'))).toEqual([R]);
    expect(facesFor(new TextEncoder().encode('<!DOCTYPE svg [<!ENTITY t "&#60;text>a&#60;/text>">]><svg>&t;</svg>'))).toEqual([R]);
  });

  it("a picture with a raster inside and no text still needs no font", () => {
    expect(faces('<image href="data:image/png;base64,AAAA"/><metadata>x</metadata>')).toEqual([]);
    expect(facesFor(new TextEncoder().encode('<!DOCTYPE svg [<!ENTITY ns "http://ns.adobe.com/x/1.0/">]><svg xmlns:x="&ns;"><rect/></svg>'))).toEqual([]);
  });

  it("is fast on a flood of font shorthands (no run-away search)", () => {
    const t0 = Date.now();
    faces(`<text>${"font:".repeat(900_000)}</text>`);
    faces(`<text style="${"font-weight:".repeat(400_000)}">`);
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it("reads an entity that holds markup, and one that is never closed, without a search from every `<`", () => {
    expect(facesFor(new TextEncoder().encode('<svg><!DOCTYPE x [<!ENTITY a "<text>x</text>">]></svg>'))).toEqual([R]);
    expect(facesFor(new TextEncoder().encode('<svg><!DOCTYPE x [<!ENTITY a "&#x3C;g/>">]></svg>'))).toEqual([R]);
    expect(facesFor(new TextEncoder().encode("<svg><!DOCTYPE x [<!ENTITY a 'plain'>]></svg>"))).toEqual([]);
    const t0 = Date.now();
    facesFor(new TextEncoder().encode('<svg><!DOCTYPE x [<!ENTITY a "' + "<".repeat(1_000_000)));
    facesFor(new TextEncoder().encode("<svg><!DOCTYPE x [" + "<!ENTITY".repeat(300_000)));
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it("finds a bold or italic word in the shorthand once, even when `font` repeats inside its window", () => {
    expect(faces("<text style=\"font: font: font: bold 12px serif\">a</text>")).toEqual([R, B]);
    expect(faces("<text style=\"font: a; bold\">a</text>")).toEqual([R]);
    expect(faces("<text style=\"font:italic bold 12px serif\">a</text>")).toEqual([R, B, I, "LiberationSans-BoldItalic.ttf"]);
    expect(faces("<text style=\"font:12px bolder-ish\">a</text>")).toEqual([R]);
  });
});
