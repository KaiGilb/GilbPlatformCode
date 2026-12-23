// The Vue unit's ScrubText.test.ts, the parts that still have meaning, for the React part.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ScrubText, type ScrubTextProps } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "scrub.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
afterEach(cleanup);
const LINES = ["First line.", "Second line.", "Third line."];
const draw = (props: Partial<ScrubTextProps> = {}) => render(<ScrubText lines={LINES} {...props} />);
const vars = () => {
  const style = document.querySelector<HTMLElement>(".gw-scrub")!.style;
  return ["dim", "lit", "from", "to"].map((n) => style.getPropertyValue(`--gw-scrub-${n}`));
};

describe("ScrubText", () => {
  test("one paragraph per line, in order", () => {
    draw();
    expect([...document.querySelectorAll("p.gw-scrub-line")].map((p) => p.textContent)).toEqual(LINES);
  });
  test("defaults: dim 0.49, lit 1, from 85 % to 55 % of the screen", () => {
    draw();
    // 85 % down the screen is 15 % of a screen after the line comes in; 55 % is 45 % after.
    expect(vars()).toEqual(["0.49", "1", "15vh", "45vh"]);
  });
  test("dim, lit and the zone are props", () => {
    draw({ dim: 0.5, lit: 0.9, fadeStart: 0.9, fadeEnd: 0.333 });
    expect(vars()).toEqual(["0.5", "0.9", "10vh", "66.7vh"]);
  });
  test("each line follows its own place, with a smoothstep", () => {
    expect(CSS).toContain("animation-timeline: view(), scroll(nearest);");
    expect(CSS).toContain("gw-scrub-light cubic-bezier(0.333333, 0, 0.666667, 1) both");
    expect(CSS).toContain("animation-range: cover var(--gw-scrub-from) cover var(--gw-scrub-to), calc(100% - 30vh) 100%;");
  });
  test("at the very end of a page no line stays dim", () => {
    expect(CSS).toContain("gw-scrub-end linear forwards");
    expect(CSS).toContain("@keyframes gw-scrub-end { to { opacity: var(--gw-scrub-lit); } }");
  });
  test("there is no transition, and every box sizes with border-box", () => {
    expect(CSS).not.toContain("transition");
    expect(CSS).toContain(".gw-scrub, .gw-scrub * { box-sizing: border-box; }");
  });
  test("the default dim keeps a waiting line at 3.2 to 1 or more, on the light and the dark sample", () => {
    draw();
    const dim = Number(vars()[0]);
    const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    const L = (c: number[]) => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!);
    const ratio = (fg: number[], bg: number[], a: number) => {
      const x = L(fg.map((v, i) => Math.round(v * a + bg[i]! * (1 - a))));
      const y = L(bg);
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    const light = [[0x1a, 0x1a, 0x1a], [255, 255, 255]] as const;
    const dark = [[0xed, 0xef, 0xf5], [0x0b, 0x0b, 0x0f]] as const;
    for (const [fg, bg] of [light, dark]) expect(ratio([...fg], [...bg], dim)).toBeGreaterThanOrEqual(3.2);
    // No lower two-decimal value would do: the light sample decides.
    expect(ratio([...light[0]], [...light[1]], dim - 0.01)).toBeLessThan(3.2);
  });
});
