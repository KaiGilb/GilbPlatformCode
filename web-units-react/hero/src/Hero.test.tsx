// The Vue unit's Hero.test.ts, for the React part.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import axe from "axe-core";
import { Hero, type HeroProps } from "./index";

afterEach(cleanup);
const draw = (props: Partial<HeroProps> = {}) => render(<Hero title="Leaks fixed today" {...props} />);
const one = <T extends Element = Element>(selector: string) => document.querySelector<T>(selector);

// A stand-in for a router link: it takes `to`, never `href`.
const FakeLink = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => (
  <a href={`#route:${to}`} className={className} data-fake-link="">{children}</a>
);

describe("Hero", () => {
  describe("content", () => {
    test("draws the title as the page's one h1, and the line only when given", () => {
      draw();
      expect(document.querySelectorAll("h1")).toHaveLength(1);
      expect(one("h1")!.textContent).toBe("Leaks fixed today");
      expect(one(".gw-hero-subtitle")).toBeNull();
      cleanup();
      draw({ subtitle: "Same day, all of Oslo." });
      expect(one(".gw-hero-subtitle")!.textContent).toBe("Same day, all of Oslo.");
    });
    test("draws the button only with ctaLabel; it goes to /contact/ unless ctaTo says otherwise", () => {
      draw();
      expect(one(".gw-hero-cta")).toBeNull();
      cleanup();
      draw({ ctaLabel: "Book a visit" });
      expect(one("a.gw-hero-cta")!.getAttribute("href")).toBe("/contact/");
      cleanup();
      draw({ ctaLabel: "Book a visit", ctaTo: "/book" });
      expect(one("a.gw-hero-cta")!.getAttribute("href")).toBe("/book");
    });
    test("a host link component gets the route as `to` and keeps the button's class", () => {
      draw({ ctaLabel: "Book", ctaTo: "/book", linkComponent: FakeLink });
      expect(one("[data-fake-link].gw-hero-cta")!.getAttribute("href")).toBe("#route:/book");
    });
  });

  describe("picture", () => {
    test("no picture: the text is centred and spans both columns", () => {
      draw();
      expect(one(".gw-hero-inner")!.classList.contains("gw-hero-has-image")).toBe(false);
      expect(one("img")).toBeNull();
    });
    test("a picture loads eagerly and first, its alt is imageAlt or else the title", () => {
      draw({ image: "/van.jpg" });
      const img = one("img")!;
      expect(img.getAttribute("src")).toBe("/van.jpg");
      expect(img.getAttribute("alt")).toBe("Leaks fixed today");
      expect(img.getAttribute("loading")).toBe("eager");
      expect(img.getAttribute("fetchpriority")).toBe("high");
      expect(img.hasAttribute("width")).toBe(false);
      expect(one(".gw-hero-inner")!.classList.contains("gw-hero-has-image")).toBe(true);
      cleanup();
      draw({ image: "/van.jpg", imageAlt: "Our van", imageWidth: 1200, imageHeight: 800 });
      expect(one("img")!.getAttribute("alt")).toBe("Our van");
      expect([one("img")!.getAttribute("width"), one("img")!.getAttribute("height")]).toEqual(["1200", "800"]);
    });
    test("the site's own picture is drawn in the slot instead of image", () => {
      draw({
        image: "/van.jpg",
        picture: <picture><source srcSet="/van.avif" type="image/avif" /><img src="/van.webp" alt="Our van" /></picture>,
      });
      expect(document.querySelectorAll("img")).toHaveLength(1);
      expect(one(".gw-hero-picture img")!.getAttribute("src")).toBe("/van.webp");
      expect(one(".gw-hero-image")).toBeNull();
      expect(one(".gw-hero-inner")!.classList.contains("gw-hero-has-image")).toBe(true);
    });
  });

  test("renders on the server with no browser (static site generation)", () => {
    const html = renderToStaticMarkup(<Hero title="T" ctaLabel="Go" />);
    expect(html).toContain("<h1");
    expect(html).toContain('href="/contact/"');
  });

  test("axe: no violations with every part drawn (jsdom; colour contrast not measurable here)", async () => {
    draw({ subtitle: "Line", ctaLabel: "Go", image: "/a.jpg", imageAlt: "A van" });
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});
