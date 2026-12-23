import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { TitledSection } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};

describe("TitledSection", () => {
  test("a section with an h2 of the title, labelled by it, no ornament, a hidden rule", () => {
    const el = draw(<TitledSection title="About" />);
    const h = el.querySelector("h2")!;
    expect(h.textContent).toBe("About");
    expect(el.querySelector("section")!.getAttribute("aria-labelledby")).toBe(h.id);
    expect(el.querySelector("section")!.getAttribute("id")).toBeNull();
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector(".gw-titled-rule")!.getAttribute("aria-hidden")).toBe("true");
  });
  test.each(["h1", "h2", "h3"] as const)("headingLevel %s is the heading element", (level) => {
    expect(draw(<TitledSection title="t" headingLevel={level} />).querySelector(level)).not.toBeNull();
  });
  test("ornamentSrc draws a decorative image at 25 by 29", () => {
    const img = draw(<TitledSection title="t" ornamentSrc="/o.svg" />).querySelector("img")!;
    expect([img.getAttribute("alt"), img.getAttribute("aria-hidden"), img.getAttribute("width"), img.getAttribute("height")]).toEqual(["", "true", "25", "29"]);
  });
  test("a body wrapper only when there is content", () => {
    expect(draw(<TitledSection title="t" />).querySelector(".gw-titled-body")).toBeNull();
    expect(draw(<TitledSection title="t">{false}</TitledSection>).querySelector(".gw-titled-body")).toBeNull();
    expect(draw(<TitledSection title="t"><p>x</p></TitledSection>).querySelector(".gw-titled-body p")!.textContent).toBe("x");
  });
  test("tone, padding, align and rule", () => {
    const el = draw(<TitledSection title="t" tone="alt" padding="sm" align="start" rule={false} />);
    expect(el.querySelector("section")!.className).toBe("gw-titled gw-titled-alt gw-titled-sm gw-titled-start");
    expect(el.querySelector(".gw-titled-rule")).toBeNull();
  });
  test("id is the section's id and the heading's id is id-title; two bands without id differ", () => {
    expect(draw(<TitledSection title="t" id="about" />).querySelector("h2")!.id).toBe("about-title");
    const [a, b] = draw(<><TitledSection title="a" /><TitledSection title="b" /></>).querySelectorAll("h2");
    expect(a!.id).not.toBe(b!.id);
  });
  test("maxWidth is the inner element's width", () => {
    expect(draw(<TitledSection title="t" maxWidth="800px" />).querySelector<HTMLElement>(".gw-titled-inner")!.style.getPropertyValue("--gw-titled-max")).toBe("800px");
  });
  test("the measured defaults: 39px title, 50 then 100px padding, the neutral accent", () => {
    const css = readFileSync("src/titled-section.css", "utf8");
    for (const s of ["var(--site-block-section-title-size, 39px)", "padding-block: 50px", "padding-block: 100px", "background: var(--site-block-accent, #2563eb)"]) expect(css).toContain(s);
  });
});
