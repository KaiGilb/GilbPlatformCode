// @vitest-environment node
import { describe, expect, it } from "vitest";
import { unsupportedCss } from "./svgCss";

const sheet = (css: string) => `<svg xmlns="http://www.w3.org/2000/svg"><style>${css}</style><rect class="a" width="1" height="1"/></svg>`;
const attr = (style: string) => `<svg xmlns="http://www.w3.org/2000/svg"><rect style="${style}" width="1" height="1"/></svg>`;
const says = (text: string, word: string) => unsupportedCss(text).some((r) => r.includes(word));

describe("CSS that resvg 2.6.2 does not apply (each measured with the real resvg: svgCss.real.test.ts)", () => {
  it.each(["x", "y", "cx", "cy", "r", "rx", "ry", "width", "height", "d", "x1", "y2"])("geometry %s set from CSS: in a sheet and in a style attribute", (p) => {
    expect(says(sheet(`.a{${p}:10px}`), `CSS ${p}`)).toBe(true);
    expect(says(attr(`${p}: 10px`), `CSS ${p}`)).toBe(true);
    expect(says(sheet(`.a{fill:red;${p}:10px;stroke:blue}`), `CSS ${p}`)).toBe(true);
  });

  it.each([
    ["transform with px", ".a{transform:translate(40px,40px)}"],
    ["transform with deg", ".a{transform:rotate(45deg)}"],
    ["transform with %", ".a{transform:translate(10%,10%)}"],
    ["transform with a function SVG has not", ".a{transform:translateX(40)}"],
    ["transform scaleX", ".a{transform:scaleX(2)}"],
    ["transform with a unit, important", ".a{transform:rotate(1turn) !important}"],
    ["transform-origin", ".a{transform:rotate(45);transform-origin:center}"],
    ["transform-box", ".a{transform-box:fill-box}"],
    ["the font shorthand", ".a{font:bold 20px serif}"],
    ["the font shorthand with another size", ".a{font:14px sans-serif}"],
    ["the font shorthand with a style", ".a{font:italic 12px sans-serif}"],
    ["var()", ".a{fill:var(--c)}"],
    ["calc()", ".a{width:calc(1px + 2px)}"],
  ])("says so for %s", (_n, css) => {
    expect(unsupportedCss(sheet(css)).length).toBeGreaterThan(0);
    expect(unsupportedCss(attr(css.replace(/^\.a\{|\}$/g, ""))).length).toBeGreaterThan(0);
  });

  it("says so for the font shorthand as an attribute", () => {
    expect(unsupportedCss('<svg><text font="bold 20px serif">a</text></svg>')).toContain("font shorthand");
  });

  it.each([
    ["@media", "@media (min-width: 100px){.a{fill:red}}"],
    ["@supports", "@supports (fill:red){.a{fill:red}}"],
    ["@import", '@import url("x.css");.a{fill:red}'],
    ["@keyframes", "@keyframes k{from{fill:red}to{fill:blue}}.a{animation:k 1s}"],
  ])("says so for %s", (name, css) => {
    expect(unsupportedCss(sheet(css))).toContain(`CSS ${name}`);
  });

  it.each([
    [":nth-child", "rect:nth-child(odd){fill:red}"],
    [":nth-of-type", "rect:nth-of-type(1){fill:red}"],
    [":not", ".a:not(.b){fill:red}"],
    [":last-child", "rect:last-child{fill:red}"],
    [":first-of-type", "rect:first-of-type{fill:red}"],
    [":has", "g:has(.a){fill:red}"],
    ["::pseudo-element", "rect::before{fill:red}"],
    ["attribute selector", "[data-x^=foo]{fill:red}"],
    ["attribute selector", "[data-x$=bar]{fill:red}"],
    ["attribute selector", "[data-x*=oba]{fill:red}"],
    ["attribute selector", "[data-x=foo i]{fill:red}"],
    ["~ selector", "#r1 ~ rect{fill:red}"],
    [":nth-child", ".a, rect:nth-child(2){fill:red}"],
    [":nth-child", "svg > g > rect:not(.x):nth-child(odd){opacity:.9}"],
  ])("says so for %s in %s", (word, css) => {
    expect(says(sheet(css), word)).toBe(true);
  });

  it.each([
    ["geometry attributes", '<svg><rect x="1" y="1" width="2" height="2" rx="1"/><circle r="3"/></svg>'],
    ["a class rule", ".a{fill:red;stroke:blue;stroke-width:3px}"],
    ["a transform with plain numbers", ".a{transform:translate(40,40) rotate(10)}"],
    ["a transform with a matrix", ".a{transform:matrix(1 0 0 1 40 40)}"],
    ["transform none", ".a{transform:none}"],
    [":first-child", "rect:first-child{fill:red}"],
    [":hover (a browser at rest does not apply it either)", ".a:hover{fill:red}"],
    [":focus", ".k:focus{fill:red}"],
    ["attribute presence, =, ~=, |=", '[data-x]{fill:red}[data-x="y"]{fill:red}[data-x~=y]{fill:red}[lang|=en]{fill:red}'],
    ["child, adjacent and descendant", "g > rect{fill:red} g + rect{fill:red} svg rect{fill:red}"],
    ["!important", ".a{fill:red !important}"],
    ["a font shorthand that is only 12px and a family (resvg's own size)", ".a{font:12px sans-serif}.b{font:12px/1.2 Arial, sans-serif}"],
    ["stroke-width and font-size", ".a{stroke-width:2;font-size:12px;font-weight:bold;font-family:serif}"],
    ["a class named r or d with a pseudo-class", ".r:first-child{fill:red}.d{fill:blue}"],
    ["an attribute selector with a colon", "[xlink\\:href]{fill:red}"],
    ["a ~ inside an attribute value", '[title="a~b"]{fill:red}'],
    ["a comment that holds the words", "/* @media rx: 5px var(--x) rect:nth-child(2) */.a{fill:red}"],
  ])("is quiet for %s", (_n, css) => {
    const text = css.startsWith("<svg") ? css : sheet(css);
    expect(unsupportedCss(text)).toEqual([]);
  });

  it("the CSS box of the root <svg> (max-width, height:auto) is not a shape and is not flagged; the same on an inner element is", () => {
    const root = (style: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1" style="${style}"><rect width="1"/></svg>`;
    expect(unsupportedCss(root("max-width:100%;height:auto;"))).toEqual([]);
    expect(unsupportedCss(root("width:50%; height: auto"))).toEqual([]);
    expect(says(root("height:auto;rx:5px"), "CSS rx")).toBe(true);
    expect(says(root("font:bold 12px serif"), "font shorthand")).toBe(true);
    expect(says('<svg width="1"><rect style="height:5px"/></svg>', "CSS height")).toBe(true);
    expect(says('<svg width="1"><svg style="height:5px"/></svg>', "CSS height")).toBe(true);
  });

  it("finds what a CDATA sheet, a second sheet and a capital <STYLE> hold", () => {
    expect(says(`<svg><style><![CDATA[ .a{rx:5} ]]></style></svg>`, "CSS rx")).toBe(true);
    expect(says(`<svg><style>.a{fill:red}</style><style>.b{r:5px}</style></svg>`, "CSS r")).toBe(true);
    expect(says(`<svg><STYLE>.a{rx:5}</STYLE></svg>`, "CSS rx")).toBe(true);
  });

  it("is quiet for a file with no style at all, and fast on hostile text", () => {
    expect(unsupportedCss('<svg><rect width="1"/></svg>')).toEqual([]);
    const t0 = Date.now();
    unsupportedCss(`<svg>${"<style ".repeat(700_000)}`);
    unsupportedCss(`<svg><style>${"{".repeat(2_000_000)}`);
    unsupportedCss(`<svg><style>${"a{b:c".repeat(400_000)}`);
    unsupportedCss(`<svg>${'<rect style="'.repeat(300_000)}`);
    unsupportedCss(`<svg>${"<style></style>".repeat(300_000)}`);
    expect(Date.now() - t0).toBeLessThan(4000);
  });

  it("a `}` with no block open adds nothing, and `;` at the top level is not a quadratic trim", () => {
    const t0 = Date.now();
    expect(unsupportedCss(`<svg><style>a{x:1}${"}".repeat(1_000_000)}</style></svg>`)).toEqual(["CSS x"]);
    expect(unsupportedCss(`<svg><style> ${";".repeat(1_000_000)}</style></svg>`)).toEqual([]);
    expect(unsupportedCss(`<svg><style>x${"[".repeat(1_000_000)}{k:v}</style></svg>`)).toEqual([]);
    expect(unsupportedCss(`<svg><style>a{transform:rotate(1)${" ".repeat(500_000)}x}</style></svg>`)).toEqual(["CSS transform with units"]);
    expect(Date.now() - t0).toBeLessThan(2500);
  });
});

describe("reasons that change no pixel are not given", () => {
  it("a rule that sets only custom properties gives no selector reason (`:root`, `:nth-child`, `::before`), however many it has", () => {
    expect(unsupportedCss(sheet(":root{--mermaid-font-family:'trebuchet ms',verdana}"))).toEqual([]);
    expect(unsupportedCss(sheet(":root{--a:1;--b:2;}.b:nth-child(2){--c:3}.d::before{--e:4}:root{}"))).toEqual([]);
  });

  it("a `:root` rule with a real declaration still gives its reason (resvg leaves the root's fill unset: real-resvg test)", () => {
    expect(unsupportedCss(sheet(":root{fill:#00f}"))).toEqual(["CSS :root"]);
    expect(unsupportedCss(sheet(":root{--c:#00f;fill:#00f}"))).toEqual(["CSS :root"]);
  });

  it("var() used for a custom property is still its own reason", () => {
    expect(unsupportedCss(sheet(":root{--c:#00f}.a{fill:var(--c)}"))).toEqual(["CSS var()"]);
  });

  it("a `style` attribute inside a foreignObject (the HTML resvg never draws) gives no reason; outside one it does; a <style> sheet always does", () => {
    const html = '<foreignObject width="9" height="9"><div xmlns="http://www.w3.org/1999/xhtml" style="display:flex;width:118px;height:1px"></div></foreignObject>';
    const doc = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
    expect(unsupportedCss(doc(html))).toEqual([]);
    expect(unsupportedCss(doc(`${html}<rect style="width:5px"/>`))).toEqual(["CSS width"]);
    expect(unsupportedCss(doc(`<rect style="width:5px"/>${html}`))).toEqual(["CSS width"]);
    expect(unsupportedCss(doc(`<svg:foreignObject><div style="width:1px"/></svg:foreignObject><g style="height:2px"/>`))).toEqual(["CSS height"]);
    expect(unsupportedCss(doc(`<foreignObject><style>.a{width:1px}</style></foreignObject>`))).toEqual(["CSS width"]);
  });
});
