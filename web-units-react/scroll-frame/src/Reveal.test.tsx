// The Vue unit's scroll.test.ts, the parts that still have meaning, for the React part.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Reveal } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "reveal.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
afterEach(cleanup);
const el = () => document.querySelector<HTMLElement>(".gw-reveal")!;

describe("Reveal", () => {
  test("wraps its content in a div, or the element given, with other attributes passed on", () => {
    render(<Reveal><h2>Our work</h2></Reveal>);
    expect(el().tagName).toBe("DIV");
    expect(el().className).toBe("gw-reveal");
    expect(el().getAttribute("style")).toBeNull();
    expect(el().querySelector("h2")!.textContent).toBe("Our work");
    cleanup();
    render(<Reveal as="section" id="work" className="mine">x</Reveal>);
    expect([el().tagName, el().id, el().className]).toEqual(["SECTION", "work", "gw-reveal mine"]);
  });
  test("delay and distance become variables; delay stays between 0 and 5", () => {
    render(<Reveal delay={2} distance={48}>x</Reveal>);
    expect(el().style.getPropertyValue("--gw-reveal-delay")).toBe("2");
    expect(el().style.getPropertyValue("--gw-reveal-distance")).toBe("48px");
    cleanup();
    render(<Reveal delay={99}>x</Reveal>);
    expect(el().style.getPropertyValue("--gw-reveal-delay")).toBe("5");
    cleanup();
    render(<Reveal delay={-1}>x</Reveal>);
    expect(el().style.getPropertyValue("--gw-reveal-delay")).toBe("0");
  });
  test("stagger marks the wrapper; each child starts a step after the one before, at most 5 steps", () => {
    render(<Reveal stagger><p>a</p><p>b</p></Reveal>);
    expect(el().classList.contains("gw-reveal-stagger")).toBe(true);
    for (const n of [2, 3, 4, 5]) expect(CSS).toContain(`.gw-reveal-stagger > :nth-child(${n}) { --gw-reveal-index: ${n - 1}; }`);
    expect(CSS).toContain(".gw-reveal-stagger > :nth-child(n + 6) { --gw-reveal-index: 5; }");
  });
  test("anything fully on screen is at full strength: the range ends inside the entry, never later", () => {
    expect(CSS).toContain("animation-range: entry calc(var(--gw-reveal-step) * min(12%, 1.2rem)) entry min(100%, 10rem);");
    expect(CSS).toContain("animation-timeline: view();");
  });
  test("what has the keyboard's focus is shown at once", () => {
    expect(CSS).toContain(".gw-reveal:focus-within, .gw-reveal-stagger > :focus-within { animation: none; }");
  });
  test("off on paper and in forced colours", () => {
    expect(CSS).toContain("@media screen and (prefers-reduced-motion: no-preference) and (forced-colors: none)");
  });
});
