import { describe, expect, test } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import axe from "axe-core";
import { SiteLogo } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  // Without the preload hint React adds for an eager picture.
  el.innerHTML = renderToStaticMarkup(node).replace(/<link [^>]*>/g, "");
  return el;
};
const Fake = ({ to, ...rest }: { to: string }) => <a data-to={to} {...rest} />;

describe("SiteLogo", () => {
  test("default: an anchor to / with the wordmark and no image", () => {
    const a = draw(<SiteLogo name="Acme" />).firstElementChild!;
    expect([a.tagName, a.getAttribute("href"), a.textContent, a.querySelector("img")]).toEqual(["A", "/", "Acme", null]);
  });
  test("a logo with the wordmark: empty alt, size attributes 32, eager, and the name once", () => {
    const el = draw(<SiteLogo name="Acme" logoSrc="/l.svg" />);
    const img = el.querySelector("img")!;
    expect([img.getAttribute("alt"), img.getAttribute("width"), img.getAttribute("height"), img.getAttribute("loading"), img.getAttribute("decoding")]).toEqual(["", "32", "32", "eager", "async"]);
    expect(el.textContent).toBe("Acme");
  });
  test("wordmark when-no-logo with a logo: no wordmark, alt is logoAlt or else the name", () => {
    expect(draw(<SiteLogo name="Acme" logoSrc="/l.svg" wordmark="when-no-logo" />).querySelector("img")!.getAttribute("alt")).toBe("Acme");
    const el = draw(<SiteLogo name="Acme" logoSrc="/l.svg" logoAlt="Home" wordmark="never" />);
    expect([el.querySelector("img")!.getAttribute("alt"), el.textContent]).toEqual(["Home", ""]);
  });
  test("wordmark never with no logo still draws the name", () => {
    expect(draw(<SiteLogo name="Acme" wordmark="never" />).textContent).toBe("Acme");
  });
  test("an external address stays an anchor with a route link; an internal one gets `to`", () => {
    expect(draw(<SiteLogo name="A" href="https://example.test/" external linkComponent={Fake} />).querySelector("a")!.getAttribute("href")).toBe("https://example.test/");
    expect(draw(<SiteLogo name="A" href="/x/" linkComponent={Fake} />).querySelector("a")!.getAttribute("data-to")).toBe("/x/");
  });
  test("decorative draws only the image, empty alt, hidden, eager, sized; nothing without a picture", () => {
    const el = draw(<SiteLogo name="Acme" logoSrc="/l.svg" decorative logoWidth={40} logoHeight={20} />);
    const img = el.firstElementChild!;
    expect([img.tagName, img.getAttribute("alt"), img.getAttribute("aria-hidden"), img.getAttribute("width"), img.getAttribute("height"), img.getAttribute("loading")]).toEqual(["IMG", "", "true", "40", "20", "eager"]);
    expect(el.querySelector("a")).toBeNull();
    expect(draw(<SiteLogo name="Acme" decorative />).innerHTML).toBe("");
  });
  test("the site's own picture: drawn instead, and the link keeps a name without the wordmark", async () => {
    const el = draw(<SiteLogo name="Acme" wordmark="never" picture={<img src="/own.webp" alt="" />} />);
    expect(el.querySelector(".gw-logo-picture")!.getAttribute("aria-label")).toBe("Acme");
    document.body.innerHTML = el.innerHTML;
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
    document.body.innerHTML = "";
  });
  test("44px link, 2rem picture, focus outline, accent colour", () => {
    const css = readFileSync("src/site-logo.css", "utf8");
    for (const s of ["min-height: 44px", "height: 2rem", ".gw-logo:focus-visible", "color: var(--site-block-accent, #2563eb)"]) expect(css).toContain(s);
  });
});
