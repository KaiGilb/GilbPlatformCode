// @vitest-environment node
import { describe, expect, it } from "vitest";
import { dropRequiredFeatures } from "./svgRequiredFeatures";

const EXT = "http://www.w3.org/TR/SVG11/feature#Extensibility";
const enc = (s: string) => new TextEncoder().encode(s);
const run = (s: string) => new TextDecoder().decode(dropRequiredFeatures(enc(s)));

describe("requiredFeatures is taken off every element but foreignObject", () => {
  it("draw.io's closing switch: the empty <g> loses it, so it is the child that is picked", () => {
    expect(run(`<switch><g requiredFeatures="${EXT}"/><a><text>Text is not SVG - cannot display</text></a></switch>`)).toBe(`<switch><g/><a><text>Text is not SVG - cannot display</text></a></switch>`);
  });

  it("draw.io's label switch: the foreignObject keeps it, the <text> fallback has none to lose", () => {
    const s = `<switch><foreignObject requiredFeatures="${EXT}" x="0"><div xmlns="http://www.w3.org/1999/xhtml">A</div></foreignObject><text x="1">A</text></switch>`;
    const bytes = enc(s);
    expect(dropRequiredFeatures(bytes)).toBe(bytes);
  });

  it("works for single quotes, other values, an empty value, a prefix, and other attributes around it", () => {
    expect(run(`<g a="1" requiredFeatures='x' b="2"/>`)).toBe(`<g a="1" b="2"/>`);
    expect(run(`<svg:g requiredFeatures="" id="k">`)).toBe(`<svg:g id="k">`);
    expect(run(`<rect requiredFeatures = "${EXT}"\n width="1"></rect>`)).toBe(`<rect\n width="1"></rect>`);
    expect(run(`<svg:foreignObject requiredFeatures="${EXT}"/><a requiredFeatures="x"/>`)).toBe(`<svg:foreignObject requiredFeatures="${EXT}"/><a/>`);
  });

  it("leaves text, comments, CDATA, processing instructions and attribute values alone", () => {
    const s = `<!-- <g requiredFeatures="x"/> --><style><![CDATA[ <g requiredFeatures="x"/> ]]></style><?pi <g requiredFeatures="x"/> ?><text>requiredFeatures="x"</text><g id="requiredFeatures" title='requiredFeatures="x"'/>`;
    const bytes = enc(s);
    expect(dropRequiredFeatures(bytes)).toBe(bytes);
  });

  it("keeps every other byte (UTF-8 text, a byte-order mark, bytes no encoding makes) exactly", () => {
    const head = new Uint8Array([0xef, 0xbb, 0xbf, ...enc(`<g requiredFeatures="x" id="é"/>`), 0xff, 0x80, 0xfe]);
    const out = dropRequiredFeatures(head);
    expect([...out]).toEqual([0xef, 0xbb, 0xbf, ...enc(`<g id="é"/>`), 0xff, 0x80, 0xfe]);
  });

  it("a flood of tags with it is answered fast and stays a valid result", () => {
    const flood = `<svg>${`<g requiredFeatures="a" x="1"/>`.repeat(150_000)}</svg>`;
    const t0 = Date.now();
    const out = new TextDecoder().decode(dropRequiredFeatures(enc(flood)));
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(out.startsWith(`<svg><g x="1"/><g x="1"/>`)).toBe(true);
    expect(out.length).toBeLessThan(flood.length);
  });
});
