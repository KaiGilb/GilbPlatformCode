import { describe, expect, test, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { SiteFooter } from "./index";

const draw = (node: React.ReactNode) => {
  const el = document.createElement("div");
  el.innerHTML = renderToStaticMarkup(node);
  return el;
};
const links = [{ label: "About", href: "/about/" }, { label: "Privacy", href: "/privacy/" }, { label: "News", href: "/news/" }];
const css = () => readFileSync("src/site-footer.css", "utf8");

describe("SiteFooter", () => {
  test("the brand name and the tagline; no tagline paragraph when it is empty", () => {
    const el = draw(<SiteFooter brandName="Acme" tagline="We make things." />);
    expect(el.querySelector(".gw-footer-name")!.textContent).toBe("Acme");
    expect(el.querySelector(".gw-footer-tagline")!.tagName).toBe("P");
    expect(draw(<SiteFooter brandName="Acme" tagline="" />).querySelectorAll(".gw-footer-brand p")).toHaveLength(1);
  });
  test("no nav without links; a footer element", () => {
    const el = draw(<SiteFooter brandName="Acme" />);
    expect(el.querySelector("nav")).toBeNull();
    expect(el.querySelector("[data-site-footer]")!.tagName).toBe("FOOTER");
    expect(el.querySelector("footer")!.className).toBe("gw-footer");
  });
  test("links in order inside a nav named Footer, or as navLabel says; one link still draws the nav", () => {
    const el = draw(<SiteFooter brandName="Acme" links={links} />);
    expect(el.querySelector("nav")!.getAttribute("aria-label")).toBe("Footer");
    expect([...el.querySelectorAll("nav a")].map((a) => a.textContent)).toEqual(["About", "Privacy", "News"]);
    expect(draw(<SiteFooter brandName="A" links={[links[0]!]} navLabel="Site" />).querySelector("nav")!.getAttribute("aria-label")).toBe("Site");
  });
  test("brand replaces the brand-name paragraph", () => {
    const el = draw(<SiteFooter brandName="Acme" brand={<img src="/l.svg" alt="Acme" />} />);
    expect(el.querySelector(".gw-footer-name")).toBeNull();
    expect(el.querySelector(".gw-footer-brand img")).not.toBeNull();
  });
  test("the copyright line: the year the module was loaded by default, or year; copyrightName wins", () => {
    expect(draw(<SiteFooter brandName="Acme" />).querySelector(".gw-footer-copy")!.textContent).toBe(`© ${new Date().getFullYear()} Acme.`);
    expect(draw(<SiteFooter brandName="Acme" copyrightName="Acme Ltd" year={2001} />).querySelector(".gw-footer-copy")!.textContent).toBe("© 2001 Acme Ltd.");
  });
  test("drawing does not read the clock", () => {
    vi.useFakeTimers({ now: new Date("2099-06-01") });
    const text = draw(<SiteFooter brandName="Acme" />).textContent;
    vi.useRealTimers();
    expect(text).not.toContain("2099");
  });
  test("endLink is a plain link with no target, and absent when null", () => {
    const end = draw(<SiteFooter brandName="A" endLink={{ label: "By us", href: "https://example.test/" }} />).querySelector(".gw-footer-end")!;
    expect([end.getAttribute("href"), end.getAttribute("target")]).toEqual(["https://example.test/", null]);
    expect(draw(<SiteFooter brandName="A" endLink={null} />).querySelector(".gw-footer-end")).toBeNull();
  });
  test("linkComponent receives `to` for internal links; an external link stays an anchor with rel=noopener", () => {
    const Fake = ({ to, ...rest }: { to: string }) => <a data-to={to} {...rest} />;
    const el = draw(<SiteFooter brandName="A" linkComponent={Fake} links={[links[0]!, { label: "Out", href: "https://example.test/", external: true }]} />);
    const [a, b] = el.querySelectorAll("nav a");
    expect([a!.getAttribute("data-to"), a!.getAttribute("href")]).toEqual(["/about/", null]);
    expect([b!.getAttribute("href"), b!.getAttribute("rel"), b!.getAttribute("data-to")]).toEqual(["https://example.test/", "noopener", null]);
  });
  test("maxWidth is the inner width, set once on the footer", () => {
    expect(draw(<SiteFooter brandName="A" maxWidth="900px" />).querySelector("footer")!.style.getPropertyValue("--gw-footer-max")).toBe("900px");
  });
  test("columns, contact details, social and legal links", () => {
    const el = draw(<SiteFooter brandName="A" columns={[{ heading: "Help", links }]} contact={{ address: ["Street 1", "Town"], phone: "+1 (555) 010-0", email: "a@example.test" }}
      social={[{ label: "Social one", href: "https://example.test/x" }]} legal={[links[1]!]} />);
    expect([...el.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Help", "Contact", "Follow"]);
    expect([...el.querySelectorAll("address a")].map((a) => a.getAttribute("href"))).toEqual(["tel:+15550100", "mailto:a@example.test"]);
    expect([...el.querySelectorAll("nav")].map((n) => n.getAttribute("aria-label"))).toEqual(["Help", "Legal"]);
    expect([...el.querySelectorAll("a")].find((a) => a.textContent === "Social one")!.getAttribute("rel")).toBe("noopener");
    expect(el.querySelector("footer")!.className).toBe("gw-footer gw-footer-rich");
    expect(draw(<SiteFooter brandName="A" contact={{}} />).querySelector("address")).toBeNull();
  });
  test("links are at least 44px and have a focus outline", () => {
    expect(css()).toContain("display: inline-flex; align-items: center; min-height: 44px;");
    expect(css()).toContain("outline: 2px solid var(--site-block-focus, var(--site-block-accent, #2563eb)); outline-offset: 2px;");
  });
});

test("the headings' words and level and the legal links' name are the site's", () => {
  const el = draw(<SiteFooter brandName="A" headingLevel={3} contact={{ email: "a@example.test" }} contactHeading="Kontakt"
    social={[links[0]!]} socialHeading="Folg" legal={[links[1]!]} legalLabel="Juridisk" />);
  expect([...el.querySelectorAll("h3")].map((h) => h.textContent)).toEqual(["Kontakt", "Folg"]);
  expect(el.querySelector(".gw-footer-legal")!.getAttribute("aria-label")).toBe("Juridisk");
});
test("measured sizes: 48ch tagline, two columns from 768px, the paddings, motion only when allowed", () => {
  for (const s of ["max-width: 48ch", "@media (min-width: 768px)", "padding: 3.5rem 1rem", "padding: 1.5rem 1rem", "justify-content: space-between", "font-size: 0.75rem; line-height: 1rem;", "@media (prefers-reduced-motion: no-preference)"]) expect(css()).toContain(s);
});
