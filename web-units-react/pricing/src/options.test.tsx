// The options added in 0.2.0. Each is opt-in: without it the part is drawn as in 0.1.0.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { Pricing, type Plan, type PricingProps } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "pricing.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
afterEach(() => { cleanup(); document.body.innerHTML = ""; });
const plans = (count: number): Plan[] => Array.from({ length: count }, (_, i) => ({ name: `Plan ${i}`, price: "$1", features: ["x"] }));
const draw = (props: Partial<PricingProps> = {}) => render(<Pricing plans={plans(3)} {...props} />);
const one = (selector: string) => document.querySelector(selector);
const tags = () => [...document.querySelectorAll("h1,h2,h3,h4,h5")].map((h) => h.tagName);

describe("defaults are 0.1.0", () => {
  test("no new option: the same markup, no new class, no new element", () => {
    expect(renderToStaticMarkup(<Pricing heading="H" plans={[{ name: "A", price: "$1", period: "mo", features: ["x"], featured: true }]} />)).toBe(
      '<section class="gw-pricing"><h2 class="gw-pricing-heading">H</h2><div class="gw-pricing-grid">' +
        '<div class="gw-pricing-plan gw-pricing-featured"><h3 class="gw-pricing-name">A</h3>' +
        '<p class="gw-pricing-price-line"><span class="gw-pricing-price">$1</span><span class="gw-pricing-period">/mo</span></p>' +
        '<ul class="gw-pricing-list"><li class="gw-pricing-item"><span class="gw-pricing-check" aria-hidden="true">✓</span>x</li></ul>' +
        "</div></div></section>",
    );
  });
});

describe("heading", () => {
  test.each([
    [{}, ["H2", "H2", "H2"]],
    [{ heading: "H" }, ["H2", "H3", "H3", "H3"]],
    [{ heading: "H", headingLevel: 3 as const }, ["H3", "H4", "H4", "H4"]],
    [{ headingLevel: 2 as const }, ["H2", "H2", "H2"]],
    [{ headingLevel: 3 as const }, ["H3", "H3", "H3"]],
  ])("%o draws %o", (props, expected) => {
    draw(props);
    expect(tags()).toEqual(expected);
  });
  test("align start", () => {
    draw({ align: "start" });
    expect(one("section")!.className).toBe("gw-pricing gw-pricing-align-start");
    cleanup();
    draw({ align: "center" });
    expect(one("section")!.className).toBe("gw-pricing");
  });
  test("the heading font and weight come from variables, with today's values as fallbacks", () => {
    expect(CSS).toContain(":where(.gw-pricing-heading), :where(.gw-pricing-name) { font-family: var(--site-block-heading-font, inherit); }");
    expect(CSS.match(/var\(--site-block-heading-weight, 600\)/g)).toHaveLength(2);
  });
});

describe("layout, columns and size", () => {
  test.each([
    [1, "gw-pricing-auto-1"],
    [2, "gw-pricing-auto-2"],
    [3, "gw-pricing-auto-3"],
    [4, "gw-pricing-auto-4"],
    [5, "gw-pricing-auto-many"],
    [6, "gw-pricing-auto-many"],
    [7, "gw-pricing-auto-many gw-pricing-auto-fours"],
  ])("columns auto with %i plans", (count, expected) => {
    draw({ plans: plans(count), columns: "auto" });
    expect(one("section > div")!.className).toBe(`gw-pricing-grid ${expected}`);
  });
  test("rows, which ignores columns", () => {
    draw({ layout: "rows", columns: "auto" });
    expect(one("section")!.className).toBe("gw-pricing gw-pricing-rows");
    expect(one("section > div")!.className).toBe("gw-pricing-grid");
  });
  test("size lg", () => {
    draw({ size: "lg" });
    expect(one("section")!.className).toBe("gw-pricing gw-pricing-size-lg");
  });
});

describe("note and featured label", () => {
  const two: Plan[] = [
    { name: "A", price: "$1", features: [], note: "billed yearly" },
    { name: "B", price: "$2", features: [], featured: true },
  ];
  test("the note sits under the price, only where given", () => {
    draw({ plans: two });
    expect(document.querySelectorAll(".gw-pricing-note")).toHaveLength(1);
    expect(one(".gw-pricing-price-line + .gw-pricing-note")!.textContent).toBe("billed yearly");
  });
  test("the label is real text on the featured plan only, after its name", () => {
    draw({ plans: two, featuredLabel: "Mest valgt" });
    expect(document.querySelectorAll(".gw-pricing-badge")).toHaveLength(1);
    expect(one(".gw-pricing-featured .gw-pricing-name + .gw-pricing-badge")!.textContent).toBe("Mest valgt");
    expect(one(".gw-pricing-badge")!.hasAttribute("aria-hidden")).toBe(false);
  });
  test("without the label there is no badge", () => {
    draw({ plans: two });
    expect(one(".gw-pricing-badge")).toBeNull();
  });
});

test("the label is anchored by its lower edge, so two lines grow away from the name", () => {
  expect(CSS).toMatch(/\.gw-pricing-badge \{\s*position: absolute; bottom: calc\(100% - 0\.75rem\);/);
});

describe("axe on each layout", () => {
  test.each(["grid", "rows"] as const)("%s", async (layout) => {
    draw({
      heading: "H", layout, columns: "auto", size: "lg", featuredLabel: "Chosen",
      plans: plans(3).map((p, i) => ({ ...p, note: "n", featured: i === 1, ctaLabel: "Go" })),
    });
    document.body.innerHTML = `<main><h1>Page</h1>${document.body.innerHTML}</main>`;
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("focus, paper and forced colours (the look itself is checked in a browser)", () => {
  test("every control has a visible keyboard focus", () => {
    expect(CSS).toMatch(/\.gw-pricing-cta:focus-visible[^{}]*\{\s*outline: 2px solid/);
  });
  test("there are rules for print and for forced colours", () => {
    expect(CSS).toContain("@media print {");
    expect(CSS).toContain("@media (forced-colors: active) {");
  });
});

test("a long word breaks instead of overflowing (measured at 320 px in a browser)", () => {
  expect(CSS).toContain("padding: 4rem 1rem; overflow-wrap: anywhere; }");
});
