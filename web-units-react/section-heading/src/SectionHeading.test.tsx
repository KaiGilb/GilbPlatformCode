// The Vue unit's SectionHeading.test.ts and neutralAccent.test.ts, for the React part.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SectionHeading, type SectionHeadingProps } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "heading.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
afterEach(cleanup);
const P = { pill: "Why us", line1: "Why choose us.", line2: "Built around you.", body: "A paragraph." };
const draw = (props: Partial<SectionHeadingProps> = {}) => render(<SectionHeading {...P} {...props} />);
const one = (s: string) => document.querySelector(s);

describe("SectionHeading", () => {
  test("pill, a heading with two lines read once, and a paragraph", () => {
    draw();
    expect(one(".gw-heading-pill")!.textContent).toBe("Why us");
    expect(one("h2")!.textContent).toBe("Why choose us. Built around you.");
    expect(one(".gw-heading-second")!.textContent).toBe("Built around you.");
    expect(one("p.gw-heading-body")!.textContent).toBe("A paragraph.");
    expect(document.body.textContent!.split("Built around you.")).toHaveLength(2);
  });
  test("works with no pill, no line 2 and no paragraph", () => {
    render(<SectionHeading line1="Only this" />);
    expect(one(".gw-heading-pill")).toBeNull();
    expect(one(".gw-heading-second")).toBeNull();
    expect(one(".gw-heading-body")).toBeNull();
    expect(one("h2")!.textContent).toBe("Only this");
    expect(CSS).toContain(".gw-heading-title:first-child { margin-top: 0; }");
  });
  test("the heading level is the host's to set", () => {
    draw({ headingLevel: 3 });
    expect(one("h3")).not.toBeNull();
    expect(one("h2")).toBeNull();
  });
  test.each(["center", "start"] as const)("align %s", (align) => {
    draw({ align });
    expect(one(".gw-heading")!.className).toBe(`gw-heading gw-heading-align-${align}`);
  });
  test("block attributes go on the pill, the headline and the paragraph", () => {
    draw({ blockAttrs: { "data-mark": "" } });
    expect(document.querySelectorAll("[data-mark]")).toHaveLength(3);
  });
  test("line 2 rests muted and brightens from 78 % to 65 % of the screen", () => {
    expect(CSS).toContain(".gw-heading-second { color: var(--site-block-muted, #4b5563); }");
    expect(CSS).toContain("animation-range: cover 22vh cover 35vh;");
    expect(CSS).toContain("@keyframes gw-heading-light { to { color: var(--site-block-fg, #1a1a1a); } }");
    expect(CSS).not.toContain("transition");
  });
  test("the heading font and weight come from variables", () => {
    expect(CSS).toContain("font-weight: var(--site-block-heading-weight, 650)");
    expect(CSS).toContain(":where(.gw-heading-title) { font-family: var(--site-block-heading-font, inherit); }");
  });
  test("every accent fallback is the neutral #2563eb", () => {
    const fallbacks = [...CSS.matchAll(/var\(--site-block-accent,\s*([^)]*)\)/g)].map((m) => m[1]);
    expect(new Set(fallbacks)).toEqual(new Set(["#2563eb"]));
  });
});
