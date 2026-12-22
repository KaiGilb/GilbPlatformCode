import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { CtaSection } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};

describe("CtaSection", () => {
  test("heading h2, the line only when given, and one link to /contact/ unless ctaTo says otherwise", () => {
    const el = draw(<CtaSection title="Ready" ctaLabel="Start" />);
    expect(el.querySelector("h2")!.textContent).toBe("Ready");
    expect(el.querySelector(".gw-cta-subtitle")).toBeNull();
    expect([...el.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Start", "/contact/"]]);
    expect(draw(<CtaSection title="t" ctaLabel="c" ctaTo="/book/" />).querySelector("a")!.getAttribute("href")).toBe("/book/");
    expect(el.firstElementChild!.className).toBe("gw-cta");
  });
  test("a host link component gets the route as `to`", () => {
    const Fake = ({ to, ...rest }: { to: string }) => <a data-to={to} {...rest} />;
    expect(draw(<CtaSection title="t" ctaLabel="c" linkComponent={Fake} />).querySelector("a")!.getAttribute("data-to")).toBe("/contact/");
  });
  test("a second link needs both its words and its route", () => {
    expect(draw(<CtaSection title="t" ctaLabel="c" secondaryLabel="More" />).querySelectorAll("a")).toHaveLength(1);
    expect(draw(<CtaSection title="t" ctaLabel="c" secondaryLabel="More" secondaryTo="/m/" />).querySelectorAll("a")).toHaveLength(2);
  });
  test("tone picture draws the picture as decoration; without one the band stays accent", () => {
    const el = draw(<CtaSection title="t" ctaLabel="c" tone="picture" image="/a.jpg" />);
    expect(el.firstElementChild!.className).toContain("gw-cta-picture");
    expect(el.querySelector("img")!.getAttribute("alt")).toBe("");
    expect(draw(<CtaSection title="t" ctaLabel="c" tone="picture" />).firstElementChild!.className).toBe("gw-cta");
  });
  test("quiet, start and the heading level", () => {
    const el = draw(<CtaSection title="t" ctaLabel="c" tone="quiet" align="start" headingLevel={3} />);
    expect(el.firstElementChild!.className).toBe("gw-cta gw-cta-quiet gw-cta-align-start");
    expect(el.querySelector("h3")).not.toBeNull();
  });
  test("the line is drawn in the on-accent colour itself, which clears 4.5:1 on the default accent", () => {
    const css = readFileSync("src/cta-section.css", "utf8");
    expect(css).toContain(".gw-cta-subtitle { margin: 1rem 0 0; color: var(--site-block-on-accent-soft, var(--site-block-on-accent, #ffffff)); }");
  });
});
