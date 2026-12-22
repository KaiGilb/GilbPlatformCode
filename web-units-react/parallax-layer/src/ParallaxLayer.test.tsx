// The Vue unit's ParallaxLayer.test.ts, the parts that still have meaning, for the React part.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ParallaxLayer } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "parallax.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
afterEach(cleanup);
const outer = () => document.querySelector<HTMLElement>(".gw-parallax")!;
const inner = () => outer().firstElementChild as HTMLElement;

describe("ParallaxLayer", () => {
  test("decorative by default: inert and aria-hidden, the inner box holds the content and innerClass", () => {
    render(<ParallaxLayer innerClass="x y"><p>hi</p></ParallaxLayer>);
    expect(outer().tagName).toBe("DIV");
    expect(outer().classList.contains("gw-parallax-inert")).toBe(true);
    expect(outer().getAttribute("aria-hidden")).toBe("true");
    expect(outer().hasAttribute("inert")).toBe(true);
    expect(inner().className).toBe("gw-parallax-inner x y");
    expect(inner().innerHTML).toBe("<p>hi</p>");
  });
  test("decorative false: readable, reachable, no inert class", () => {
    render(<ParallaxLayer decorative={false}>x</ParallaxLayer>);
    expect(outer().hasAttribute("aria-hidden")).toBe(false);
    expect(outer().hasAttribute("inert")).toBe(false);
    expect(outer().classList.contains("gw-parallax-inert")).toBe(false);
  });
  test("tag and className set the outer element", () => {
    render(<ParallaxLayer tag="section" className="mine">x</ParallaxLayer>);
    expect(outer().tagName).toBe("SECTION");
    expect(outer().classList.contains("mine")).toBe(true);
  });
  test("rate reaches the style, default 0.12", () => {
    render(<ParallaxLayer>x</ParallaxLayer>);
    expect(inner().style.getPropertyValue("--gw-parallax-rate")).toBe("0.12");
    cleanup();
    render(<ParallaxLayer rate={-0.1}>x</ParallaxLayer>);
    expect(inner().style.getPropertyValue("--gw-parallax-rate")).toBe("-0.1");
  });
  test("the offset is the layer centre's distance from the screen centre times rate, negated, over the whole pass", () => {
    expect(CSS).toContain("from { translate: 0 calc(var(--gw-parallax-rate) * (-50vh - 50%)); }");
    expect(CSS).toContain("to { translate: 0 calc(var(--gw-parallax-rate) * (50vh + 50%)); }");
    expect(CSS).toContain("animation-range: cover 0% cover 100%;");
  });
  test("only the inner box moves, measured by the outer one", () => {
    expect(CSS).toContain(".gw-parallax { view-timeline: --gw-parallax block; }");
    expect(CSS).toContain(".gw-parallax > .gw-parallax-inner { animation: gw-parallax-drift linear both; animation-timeline: --gw-parallax;");
  });
});
