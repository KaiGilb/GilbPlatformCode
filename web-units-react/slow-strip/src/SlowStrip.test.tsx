import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SlowStrip, enhanceSlowStrip } from "./index";

const ITEMS = [{ image: "a.jpg", imageAlt: "Crumb" }, { image: "b.jpg" }, { image: "c.jpg", imageAlt: "Hands" }];
const root = () => document.querySelector<HTMLElement>(".gw-strip")!;
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const CSS = readFileSync(join(process.cwd(), "src", "slow-strip.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** jsdom has no layout and no media queries. */
function browser(reduced = false, width = 1200) {
  vi.stubGlobal("matchMedia", () => ({ matches: reduced, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, get: () => width });
}
const draw = (props: object = {}) => render(<SlowStrip items={ITEMS} {...props} />);
const button = () => document.querySelector<HTMLButtonElement>(".gw-strip-pause")!;

describe("SlowStrip", () => {
  test("the row is written twice, the copy hidden from screen readers and without alt text", () => {
    browser(true);
    draw();
    const sets = all(".gw-strip-set");
    expect(sets).toHaveLength(2);
    expect(sets[0]!.getAttribute("aria-hidden")).toBeNull();
    expect(sets[1]!.getAttribute("aria-hidden")).toBe("true");
    expect([...sets[1]!.querySelectorAll("img")].map((i) => i.getAttribute("alt"))).toEqual(["", "", ""]);
    expect(CSS).toMatch(/\.gw-strip-copy \{ display: none; \}/);
  });
  test("all words make a strip of words", () => {
    browser();
    render(<SlowStrip items={[{ word: "Washed" }, { word: "Sent" }]} />);
    expect(root().classList.contains("gw-strip-words")).toBe(true);
    expect(all(".gw-strip-word")[0]!.textContent).toBe("Washed");
  });
  test("moving: one round takes the row's width at 40 pixels a second", () => {
    browser(false, 1200);
    draw();
    expect(root().hasAttribute("data-moving")).toBe(true);
    expect(root().style.getPropertyValue("--gw-strip-time")).toBe("30s");
    expect(button().hidden).toBe(false);
  });
  test("speed is kept between 10 and 60", () => {
    browser(false, 1200);
    draw({ speed: 500 });
    expect(root().style.getPropertyValue("--gw-strip-time")).toBe("20s");
  });
  test("the button pauses and plays, and says which", () => {
    browser();
    draw();
    expect(button().getAttribute("aria-label")).toBe("Pause the moving strip");
    fireEvent.click(button());
    expect(root().hasAttribute("data-paused")).toBe(true);
    expect(button().getAttribute("aria-label")).toBe("Move the strip");
    fireEvent.click(button());
    expect(root().hasAttribute("data-paused")).toBe(false);
  });
  test("reduced motion: nothing moves and there is no button", () => {
    browser(true);
    draw();
    expect(root().hasAttribute("data-moving")).toBe(false);
    expect(button().hidden).toBe(true);
  });
  test("twice is once, and taking it off leaves the HTML as drawn", () => {
    browser();
    draw();
    const off = enhanceSlowStrip(root());
    expect(enhanceSlowStrip(root())).toBe(off);
    off();
    expect(root().hasAttribute("data-moving")).toBe(false);
    expect(button().hidden).toBe(true);
  });
  test("it moves only with the script and without reduced motion, and pointer or focus holds it", () => {
    const moving = CSS.slice(CSS.indexOf("prefers-reduced-motion: no-preference"), CSS.indexOf("@keyframes"));
    expect(moving).toContain(".gw-strip[data-moving] .gw-strip-track { animation: gw-strip-move");
    expect(moving).toContain(":is(:hover, :focus-within)");
    expect(CSS.slice(0, CSS.indexOf("prefers-reduced-motion: no-preference"))).not.toContain("animation:");
  });
});

describe("the ground", () => {
  test("page, ink and accent are classes; any other colour is a variable; ink sets the words", () => {
    for (const g of ["page", "ink", "accent"]) {
      render(<SlowStrip items={ITEMS} ground={g} />);
      expect(root().classList.contains(`gw-strip-on-${g}`)).toBe(true);
      expect(root().getAttribute("style") ?? "").not.toContain("--gw-ground");
      cleanup();
    }
    render(<SlowStrip items={ITEMS} ground="#123456" ink="#fedcba" />);
    expect(root().classList.contains("gw-strip-on-own")).toBe(true);
    expect(root().style.getPropertyValue("--gw-ground")).toBe("#123456");
    expect(root().style.getPropertyValue("--gw-ink")).toBe("#fedcba");
  });
});
