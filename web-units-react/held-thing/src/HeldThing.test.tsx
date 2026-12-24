import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HeldThing } from "./index";
import { letters } from "./fit";

const STEPS = [{ image: "1.svg", title: ["One", "pull"], text: "Thrown." }, { image: "2.svg", title: "Dipped", text: "Poured." }, { image: "3.svg" }, { image: "4.svg", title: "Fired", text: "Hot." }];
const root = () => document.querySelector<HTMLElement>(".gw-held")!;
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const CSS = readFileSync(join(process.cwd(), "src", "held-thing.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
afterEach(cleanup);
const v = (i: number, name: string) => parseFloat(all(".gw-held-step")[i]!.style.getPropertyValue(`--gw-held-${name}`));

describe("HeldThing", () => {
  test("one item per step, each with its picture and its words", () => {
    render(<HeldThing steps={STEPS} />);
    expect(all("li.gw-held-step")).toHaveLength(4);
    expect(all(".gw-held-media img")).toHaveLength(4);
    expect(all("h2").map((h) => h.textContent)).toEqual(["One pull", "Dipped", "Fired"]);
    expect(root().style.getPropertyValue("--gw-held-n")).toBe("4");
  });
  test("a step with no words keeps the words before it, and the counter counts the spoken ones", () => {
    render(<HeldThing steps={STEPS} />);
    expect(all(".gw-held-step")[2]!.querySelector(".gw-held-words")).toBeNull();
    expect(all(".gw-held-count")[1]!.textContent).toBe("0203");
    // The second words stay until the fourth step begins.
    expect(v(1, "hush-b")).toBe(75);
  });
  test("the pictures change across the step borders, and the two ranges of a border are the same", () => {
    render(<HeldThing steps={STEPS} />);
    expect([v(1, "in-a"), v(1, "in-b")]).toEqual([21.5, 28.5]);
    expect([v(0, "out-a"), v(0, "out-b")]).toEqual([21.5, 28.5]);
  });
  test("the old words have left before the new ones come", () => {
    render(<HeldThing steps={STEPS} />);
    expect(v(0, "hush-b")).toBe(v(1, "say-a"));
  });
  test("counter off, fit, side, heading level and priority", () => {
    render(<HeldThing steps={STEPS} counter={false} fit="cover" side="start" headingLevel={3} priority />);
    expect(all(".gw-held-count")).toHaveLength(0);
    expect(root().classList.contains("gw-held-cover")).toBe(true);
    expect(root().classList.contains("gw-held-object-start")).toBe(true);
    expect(all("h3")).toHaveLength(3);
    expect(all("img")[0]!.getAttribute("fetchpriority")).toBe("high");
    expect(all("img")[1]!.getAttribute("loading")).toBe("eager");
  });
});

describe("still and held", () => {
  const held = CSS.slice(CSS.indexOf("@supports"), CSS.indexOf("@keyframes"));
  const still = CSS.slice(0, CSS.indexOf("@supports"));
  test("the screen holds only behind scroll support, for a screen, without reduced motion", () => {
    expect(held).toContain("@media screen and (prefers-reduced-motion: no-preference)");
    expect(held).toContain("position: sticky");
    expect(still).not.toMatch(/position: sticky|animation|[;{\s]height: calc\(\(var\(--gw-held-n\)/);
  });
  test("in the still form nothing is faded or moved: every step is complete", () => {
    expect(still.replace(/\.gw-held-(tick|on) \{[^}]*\}/g, "")).not.toMatch(/(^|[;{\s])(opacity|visibility|translate|transform):/);
  });
});

describe("the ground", () => {
  test("page, ink and accent are classes; any other colour is a variable; ink sets the words", () => {
    for (const g of ["page", "ink", "accent"]) {
      render(<HeldThing steps={STEPS} ground={g} />);
      expect(root().classList.contains(`gw-held-on-${g}`)).toBe(true);
      expect(root().getAttribute("style") ?? "").not.toContain("--gw-ground");
      cleanup();
    }
    render(<HeldThing steps={STEPS} ground="#123456" ink="#fedcba" />);
    expect(root().classList.contains("gw-held-on-own")).toBe(true);
    expect(root().style.getPropertyValue("--gw-ground")).toBe("#123456");
    expect(root().style.getPropertyValue("--gw-ink")).toBe("#fedcba");
  });
});
describe("the letter count", () => {
  test("longest line, wide letters and capitals count more, rounded up", () => {
    expect(letters(["abc", "abcdef"])).toBe(6);
    expect(letters(["mm"])).toBe(3);
    expect(letters(["Åker"])).toBe(5);
    expect(letters([""])).toBe(1);
  });
});
