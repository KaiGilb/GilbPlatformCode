import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { GrainOverlay } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el.firstElementChild as HTMLElement;
};

describe("GrainOverlay", () => {
  test("one inert element: hidden from screen readers, no children, no role, no tabindex", () => {
    const el = draw(<GrainOverlay />);
    expect([el.tagName, el.className, el.getAttribute("aria-hidden"), el.children.length, el.getAttribute("role"), el.getAttribute("tabindex")]).toEqual(["DIV", "gw-grain", "true", 0, null, null]);
  });
  test("z-index is 30 by default, or as asked", () => {
    expect(draw(<GrainOverlay />).style.zIndex).toBe("30");
    expect(draw(<GrainOverlay zIndex={5} />).style.zIndex).toBe("5");
  });
  test("the texture is the 180px fractal-noise tile, and nothing else is set inline", () => {
    const el = draw(<GrainOverlay />);
    for (const s of ["data:image/svg+xml", "width='180'", "fractalNoise", "baseFrequency='0.9'"]) expect(el.getAttribute("style")).toContain(s);
    expect(el.getAttribute("style")).not.toContain("background-size");
  });
  test("fixed, inert, at 3 percent, repeated; off on paper and in forced colours", () => {
    const css = readFileSync("src/grain-overlay.css", "utf8");
    for (const s of ["position: fixed; inset: 0; pointer-events: none; opacity: 0.03; background-repeat: repeat;", "@media print, (forced-colors: active) { .gw-grain.gw-grain { display: none; } }"]) expect(css).toContain(s);
  });
});
