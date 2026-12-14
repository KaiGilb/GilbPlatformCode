import { describe, expect, it } from "vitest";
import { hasUndrawnParts, undrawnReasons } from "./svgWords";

describe("hasUndrawnParts: the SVG holds something resvg does not draw", () => {
  it.each([
    ["foreignObject", '<svg><foreignObject width="9"/></svg>'],
    ["lower-case foreignobject", "<svg><foreignobject/></svg>"],
    ["animate", '<svg><rect><animate attributeName="x"/></rect></svg>'],
    ["animateTransform", "<svg><g><animateTransform/></g></svg>"],
    ["animateMotion", "<svg><g><animateMotion/></g></svg>"],
    ["set", '<svg><rect><set attributeName="x" to="1"/></rect></svg>'],
    ["set with a prefix", "<svg:svg><svg:set to='1'/></svg:svg>"],
    ["script", "<svg><script>x()</script></svg>"],
    ["script with a newline after the name", "<svg><script\nhref='a'/></svg>"],
  ])("says so for %s", (_n, text) => {
    expect(hasUndrawnParts(text)).toBe(true);
  });

  it.each([
    ["a plain picture", '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>'],
    ["an element that only starts with set", "<svg><settings/><setx/></svg>"],
    ["an element that only starts with script", "<svg><scripture/></svg>"],
    ["the words in text and attributes", '<svg><text>a <set> b</text><rect id="animate"/></svg>'.replace("<set>", "&lt;set&gt;")],
  ])("is quiet for %s", (_n, text) => {
    expect(hasUndrawnParts(text)).toBe(false);
  });

  // Measured with the real resvg and in Firefox and Chromium: a foreignObject whose requiredExtensions is not
  // the XHTML namespace is skipped by the browser too (in a switch the fallback is drawn; out of one nothing is), so it is no reason for a line.
  const XHTML = "http://www.w3.org/1999/xhtml";
  const AI = "http://ns.adobe.com/AdobeIllustrator/10.0/";
  it.each([
    ["Illustrator's namespace in a switch", `<svg><switch><foreignObject requiredExtensions="${AI}" width="1" height="1"/><g/></switch></svg>`],
    ["Illustrator's namespace by an entity (its own file)", `<!DOCTYPE svg [<!ENTITY ns_ai "${AI}">]><svg><switch><foreignObject requiredExtensions="&ns_ai;"/><g/></switch></svg>`],
    ["Illustrator's namespace, out of a switch", `<svg><foreignObject requiredExtensions="${AI}"/></svg>`],
    ["an empty requiredExtensions", '<svg><switch><foreignObject requiredExtensions=""/><g/></switch></svg>'],
    ["XHTML and another namespace", `<svg><foreignObject requiredExtensions='${XHTML} ${AI}'/></svg>`],
    ["a prefix on the element", `<svg><svg:foreignObject requiredExtensions="${AI}"/></svg>`],
  ])("is quiet for a foreignObject a browser skips: %s", (_n, text) => {
    expect(hasUndrawnParts(text)).toBe(false);
    expect(undrawnReasons(text)).toEqual([]);
  });

  it.each([
    ["no requiredExtensions", '<svg><foreignObject width="9"/></svg>'],
    ["XHTML", `<svg><switch><foreignObject requiredExtensions="${XHTML}"/><g/></switch></svg>`],
    ["XHTML by an entity", `<!DOCTYPE svg [<!ENTITY xh "${XHTML}">]><svg><foreignObject requiredExtensions="&xh;"/></svg>`],
    ["XHTML as a character reference", `<svg><foreignObject requiredExtensions="http://www.w3.org/1999/xhtml&#x20;"/></svg>`],
    ["a skipped one and a drawn one", `<svg><foreignObject requiredExtensions="${AI}"/><foreignObject/></svg>`],
  ])("says so for a foreignObject a browser draws: %s", (_n, text) => {
    expect(hasUndrawnParts(text)).toBe(true);
    expect(undrawnReasons(text)).toEqual(["foreignObject"]);
  });

  it("an undeclared entity in requiredExtensions is not XHTML, so the element is skipped", () => {
    expect(hasUndrawnParts('<svg><foreignObject requiredExtensions="&nope;"/></svg>')).toBe(false);
  });

  it("a flood of foreignObject tags is read in linear time", () => {
    const t0 = Date.now();
    hasUndrawnParts(`<svg>${'<foreignObject requiredExtensions="a'.repeat(200_000)}`);
    hasUndrawnParts(`<svg>${`<foreignObject requiredExtensions="${AI}"/>`.repeat(100_000)}`);
    hasUndrawnParts(`<!DOCTYPE s [${'<!ENTITY a "x">'.repeat(100_000)}]><svg><foreignObject requiredExtensions="&b;"/></svg>`);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
