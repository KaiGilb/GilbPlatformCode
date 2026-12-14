// @vitest-environment node
import { describe, expect, it } from "vitest";
import { hasGlyph, hasUnshownCharacter, otherFamilies } from "./svgText";

const svg = (inner: string, attrs = "") => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${inner}</svg>`;

describe("text whose font-family names no sans family", () => {
  it.each([
    ["serif", '<text font-family="serif">a</text>', ["serif"]],
    ["monospace", '<text font-family="monospace">a</text>', ["monospace"]],
    ["cursive", '<text style="font-family: cursive">a</text>', ["cursive"]],
    ["fantasy", "<style>.a{font-family:fantasy}</style><text class='a'>a</text>", ["fantasy"]],
    ["a named family with no sans entry", '<text font-family="Georgia, \'Times New Roman\', serif">a</text>', ["georgia"]],
    ["a quoted name", "<text font-family=\"'Playfair Display'\">a</text>", ["playfair display"]],
    ["the family of a font shorthand", '<text style="font: bold 20px Courier, monospace">a</text>', ["courier"]],
  ])("counts as other: %s", (_n, inner, want) => {
    expect(otherFamilies(svg(inner))).toEqual(want);
  });

  it.each([
    ["no family at all", "<text>a</text>"],
    ["sans-serif", '<text font-family="sans-serif">a</text>'],
    ["Arial", '<text font-family="Arial">a</text>'],
    ["Helvetica", "<text font-family='Helvetica'>a</text>"],
    ["Liberation Sans", '<text font-family="Liberation Sans">a</text>'],
    ["Arimo", '<text font-family="Arimo">a</text>'],
    ["system-ui", '<text font-family="system-ui">a</text>'],
    ["a list with a sans entry after a named one", "<text style=\"font-family:'Foo', Arial, sans-serif\">a</text>"],
    ["a list with sans-serif last", '<text font-family="Georgia, sans-serif">a</text>'],
    ["capital letters", '<text font-family="ARIAL">a</text>'],
    ["inherit", '<text font-family="inherit">a</text>'],
    ["a PostScript or style variant of a sans name", "<text font-family=\"'Helvetica-Bold'\">a</text><text font-family=\"ArialMT\">b</text><text font-family=\"Helvetica Neue, Foo\">c</text><text font-family=\"Arial Narrow\">d</text>"],
    ["a family that only an @font-face declares (the text uses a list with sans)", "<style>@font-face{font-family:'Foo';src:local(Arial)}.l{font-family:'Foo',Arial,sans-serif}</style><text class=\"l\">a</text>"],
    ["a font shorthand with a sans family", '<text style="font: 12px/1.2 Helvetica, Arial">a</text>'],
  ])("counts as sans: %s", (_n, inner) => {
    expect(otherFamilies(svg(inner))).toEqual([]);
  });

  it("a family named in an @font-face block alone is not a family used", () => {
    expect(otherFamilies(svg("<style>@font-face{font-family:'Foo';src:url(x.woff)}</style><text>a</text>"))).toEqual([]);
    expect(otherFamilies(svg("<style>@font-face{font-family:'Foo';src:url(x.woff)}.l{font-family:Foo}</style><text class=\"l\">a</text>"))).toEqual(["foo"]);
  });

  it("lists each other family once", () => {
    expect(otherFamilies(svg('<text font-family="serif">a</text><text font-family="serif">b</text><text font-family="monospace">c</text>'))).toEqual(["serif", "monospace"]);
  });
});

describe("characters Liberation Sans Regular has no glyph for", () => {
  it.each([
    ["CJK", "<text>日本語</text>"],
    ["emoji", "<text>ok 😀</text>"],
    ["Arabic", "<text>مرحبا</text>"],
    ["a character written as a reference", "<text>&#x65E5;</text>"],
    ["inside a tspan", "<text>a<tspan>日</tspan></text>"],
    ["a prefixed element", "<svg:text>日</svg:text>"],
    ["in a second text", "<text>a</text><text>b 漢</text>"],
  ])("is found in %s", (_n, inner) => {
    expect(hasUnshownCharacter(svg(inner))).toBe(true);
  });

  it.each([
    ["plain ASCII", "<text>Hello, world 123 &amp; &lt;</text>"],
    ["Latin accents, Greek and Cyrillic", "<text>café Ångström αβγ Привет €</text>"],
    ["a bullet and a trade mark", "<text>• ™ – —</text>"],
    ["white space and new lines", "<text> \n\t a </text>"],
    ["CJK outside any text (a title, a comment, an attribute)", '<title>日本語</title><!-- 日本語 --><rect id="日"/><text>a</text>'],
    ["a text in the CDATA of a style", "<style>/* 日本 */</style><text>a</text>"],
    ["no text at all", "<rect/>"],
  ])("is not found in %s", (_n, inner) => {
    expect(hasUnshownCharacter(svg(inner))).toBe(false);
  });

  it("knows a few characters by the table", () => {
    expect(hasGlyph(0x41)).toBe(true);
    expect(hasGlyph(0xe9)).toBe(true);
    expect(hasGlyph(0x20ac)).toBe(true);
    expect(hasGlyph(0x65e5)).toBe(false);
    expect(hasGlyph(0x1f600)).toBe(false);
  });

  it("is fast on hostile text", () => {
    const t0 = Date.now();
    hasUnshownCharacter(svg(`<text>${"<".repeat(2_000_000)}`));
    hasUnshownCharacter(svg("<text>".repeat(500_000)));
    otherFamilies(svg("font:".repeat(900_000)));
    otherFamilies(svg("font-family:".repeat(400_000)));
    otherFamilies(svg(`<style>${"font:".repeat(900_000)}</style>`));
    otherFamilies(svg(`<style>${"font-family:'".repeat(300_000)}</style>`));
    otherFamilies(svg(`<style>${"font:1 ".repeat(500_000)}</style>`));
    expect(Date.now() - t0).toBeLessThan(4000);
  });

  it("every printable ASCII character has a glyph (hasUnshownCharacter does not search for them)", () => {
    for (let cp = 0x21; cp < 0x7f; cp++) expect(hasGlyph(cp)).toBe(true);
  });
});
