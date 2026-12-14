// @vitest-environment node
import { describe, expect, it } from "vitest";
import { svgNote } from "./svgNote";
import { SVG_OTHER_FONT, SVG_PARTS_NOT_SHOWN } from "./svgWords";

const svg = (inner: string, head = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${head}${inner}</svg>`;

describe("the one line above an SVG", () => {
  it("says nothing for a plain picture, a picture with plain text, and sans text", () => {
    expect(svgNote(svg('<rect width="1" height="1"/>'))).toBeNull();
    expect(svgNote(svg("<text>Hello</text>"))).toBeNull();
    expect(svgNote(svg('<text font-family="Arial, sans-serif">Hello</text>'))).toBeNull();
  });

  it.each([
    ["foreignObject", '<foreignObject width="1"/>', "foreignObject"],
    ["animation", '<rect><animate attributeName="x"/></rect>', "animation"],
    ["script", "<script>x()</script>", "script"],
    ["CSS the viewer does not apply", '<style>.a{rx:5px}</style><rect class="a"/>', "CSS rx"],
    ["a character the font lacks", "<text>日本</text>", "characters the font lacks"],
  ])("says some parts are not shown for %s, and names it in the title", (_n, inner, word) => {
    const n = svgNote(svg(inner))!;
    expect(n.line).toBe(SVG_PARTS_NOT_SHOWN);
    expect(n.title).toContain(word);
  });

  it("says some text is shown in another font when only that is so, and names the family", () => {
    const n = svgNote(svg('<text font-family="serif">a</text>'))!;
    expect(n.line).toBe(SVG_OTHER_FONT);
    expect(n.title).toBe("text in serif");
    expect(svgNote(svg('<text style="font-family: Georgia, serif">a</text>'))!.title).toBe("text in georgia");
  });

  it("a font family named in a file with no text says nothing", () => {
    expect(svgNote(svg('<style>.a{font-family:serif}</style><rect class="a"/>'))).toBeNull();
  });

  it("one line at a time: 'not shown' wins over 'another font', and the title lists every reason", () => {
    const n = svgNote(svg('<foreignObject width="1"/><style>.a{rx:5px}.b{fill:var(--c)}</style><text font-family="monospace">日本</text>'))!;
    expect(n.line).toBe(SVG_PARTS_NOT_SHOWN);
    expect(n.title).toBe("foreignObject; CSS var(); CSS rx; characters the font lacks; text in monospace");
  });

  it("the title lists at most eight reasons and then says there are more", () => {
    const css = ".a{rx:1px;font:12px serif;transform:rotate(1deg);transform-origin:0 0;width:calc(1px);fill:var(--c)}@media all{.b{fill:red}}@supports (k:v){.c{fill:red}}@import 'x';rect:nth-child(2){fill:red}";
    const n = svgNote(svg(`<foreignObject/><script/><rect><animate/></rect><style>${css}</style>`))!;
    expect(n.title.split("; ")).toHaveLength(9);
    expect(n.title.endsWith("and more")).toBe(true);
  });

  it("Illustrator's private foreignObject in a switch gives no line; a plain XHTML foreignObject still does", () => {
    const illustrator = '<!DOCTYPE svg [<!ENTITY ns_ai "http://ns.adobe.com/AdobeIllustrator/10.0/">]><svg xmlns:i="&ns_ai;"><switch><foreignObject requiredExtensions="&ns_ai;" x="0" y="0" width="1" height="1"></foreignObject><g i:extraneous="self"><rect width="9" height="9"/></g></switch></svg>';
    expect(svgNote(illustrator)).toBeNull();
    const xhtml = '<svg><foreignObject width="9" height="9"><div xmlns="http://www.w3.org/1999/xhtml">hello</div></foreignObject></svg>';
    expect(svgNote(xhtml)).toEqual({ line: SVG_PARTS_NOT_SHOWN, title: "foreignObject" });
    expect(svgNote('<svg><switch><foreignObject requiredExtensions="http://www.w3.org/1999/xhtml"/><g/></switch></svg>')?.title).toBe("foreignObject");
  });
});
