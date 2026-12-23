// The options added in 0.2.0. Each is opt-in: without it the part is drawn as in 0.1.0.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { ContactForm } from "./index";
import { $, axeOptions } from "../test/helpers";

const CSS = readFileSync(join(process.cwd(), "src", "contact-form.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
afterEach(cleanup);
const BORDER = /border: 1px solid var\(--site-block-field-border, color-mix\(in srgb, var\(--site-block-muted, #4b5563\) (\d+)%, transparent\)\);/;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const over = (top: string, under: string, share: number) => rgb(top).map((v, i) => v * share + rgb(under)[i]! * (1 - share));
const luminance = (c: number[]) =>
  c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("size and fullWidth", () => {
  test("the default values, written out, add no class", () => {
    render(<ContactForm size="md" fullWidth={false} />);
    expect($("form")!.className).toBe("gw-contact");
  });
  test("size lg: fields and button are at least 44 px high", () => {
    render(<ContactForm size="lg" />);
    expect($("form")!.className).toBe("gw-contact gw-contact-size-lg");
    expect(CSS).toMatch(/\.gw-contact-size-lg \.gw-contact-field \{ min-height: 44px;/);
    expect(CSS).toMatch(/\.gw-contact-size-lg \.gw-contact-button \{ min-height: 44px;/);
  });
  test("fullWidth takes the width limit off", () => {
    render(<ContactForm fullWidth compact />);
    expect($("form")!.className).toBe("gw-contact gw-contact-compact gw-contact-full");
    expect(CSS).toContain(".gw-contact-full { max-width: none; }");
  });
  test("the field border is a variable; its fallback is a share of the muted colour", () => {
    expect(CSS).toMatch(BORDER);
  });
  // The site's muted and field colours in a light and a dark theme; the light ones are the CSS fallbacks.
  const fallback = (name: string) => CSS.match(new RegExp(`var\\(--site-block-${name}, (#[0-9a-f]{6})\\)`))![1]!;
  test.each([
    ["light (the fallbacks)", fallback("muted"), fallback("bg")],
    ["dark", "#a3a8b0", "#222222"],
    ["a muted text colour just at 4.5 to 1", "#767676", fallback("bg")],
  ])("%s: the field edge is at least 3 to 1 against the field", (_n, muted, bg) => {
    const share = Number(CSS.match(BORDER)![1]) / 100;
    expect(contrast(over(muted, bg, share), rgb(bg))).toBeGreaterThanOrEqual(3);
  });
  test("the check can fail: the 0.1.0 share of 30 % does not reach 3 to 1", () => {
    expect(contrast(over(fallback("muted"), fallback("bg"), 0.3), rgb(fallback("bg")))).toBeLessThan(3);
  });
  test("axe: no violations, large and full width", async () => {
    render(<ContactForm size="lg" fullWidth showCompany />);
    const r = await axe.run(document.body, axeOptions);
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("focus, paper and forced colours (the look itself is checked in a browser)", () => {
  test("every control has a visible keyboard focus", () => {
    expect(CSS).toMatch(/\.gw-contact-field:focus-visible[^{}]*\{\s*outline: 2px solid/);
    expect(CSS).toMatch(/\.gw-contact-button:focus-visible[^{}]*\{\s*outline: 2px solid/);
  });
  test("there are rules for print and for forced colours", () => {
    expect(CSS).toContain("@media print {");
    expect(CSS).toContain("@media (forced-colors: active) {");
  });
});

test("a long word breaks instead of overflowing (measured at 320 px in a browser)", () => {
  expect(CSS).toContain("max-width: 32rem; overflow-wrap: anywhere; }");
});
