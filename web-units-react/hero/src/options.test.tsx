// The options added in 0.2.0. Each is opt-in: without it the part is drawn as in 0.1.0.
import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { Hero, type HeroProps } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "hero.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
afterEach(cleanup);
const draw = (props: Partial<HeroProps> = {}) => render(<Hero title="Title" {...props} />);
const one = (selector: string) => document.querySelector(selector);
const classes = () => one("section")!.className;
const full: Partial<HeroProps> = {
  eyebrow: "New", subtitle: "Line", ctaLabel: "Go", secondaryLabel: "More", secondaryTo: "/more/",
  image: "/a.jpg", imageAlt: "A van", children: <p>Own words</p>,
};

describe("defaults are 0.1.0", () => {
  test("no new option: the same markup, no new class, no new element", () => {
    expect(renderToStaticMarkup(<Hero title="T" subtitle="S" ctaLabel="Go" />)).toBe(
      '<section class="gw-hero"><div class="gw-hero-inner"><div class="gw-hero-text"><h1 class="gw-hero-title">T</h1>' +
        '<p class="gw-hero-subtitle">S</p><a href="/contact/" class="gw-hero-cta">Go</a></div></div></section>',
    );
  });
  test("the default values, written out, add nothing", () => {
    draw({ size: "md", layout: "split" });
    expect(classes()).toBe("gw-hero");
  });
});

describe("the picture's text alternative", () => {
  test("only an unset imageAlt falls back to the title; an empty one stays empty", () => {
    draw({ image: "/a.jpg" });
    expect(one("img")!.getAttribute("alt")).toBe("Title");
    cleanup();
    draw({ image: "/a.jpg", imageAlt: "", layout: "cover" });
    expect(one("img")!.getAttribute("alt")).toBe("");
  });
});

describe("align and size", () => {
  test.each(["center", "start"] as const)("align %s", (align) => {
    draw({ align });
    expect(classes()).toBe(`gw-hero gw-hero-align-${align}`);
  });
  test.each(["lg", "xl"] as const)("size %s is fluid", (size) => {
    draw({ size });
    expect(classes()).toBe(`gw-hero gw-hero-size-${size}`);
    expect(CSS).toMatch(new RegExp(`\\.gw-hero-size-${size} \\.gw-hero-title \\{ font-size: clamp\\(`));
  });
  test("a long word breaks at every size", () => {
    expect(CSS).toContain(".gw-hero-text { text-align: center; min-width: 0; overflow-wrap: anywhere; }");
    expect(CSS).not.toContain("hyphens");
  });
  test("the heading font and weight come from variables, with today's values as fallbacks", () => {
    expect(CSS).toContain(":where(.gw-hero-title) { font-family: var(--site-block-heading-font, inherit); }");
    expect(CSS).toContain("font-weight: var(--site-block-heading-weight, 700)");
  });
});

describe("eyebrow, second link, own content", () => {
  test("drawn in order: eyebrow, h1, line, buttons, own content", () => {
    draw(full);
    expect([...one(".gw-hero-text")!.children].map((c) => c.className)).toEqual([
      "gw-hero-eyebrow", "gw-hero-title", "gw-hero-subtitle", "gw-hero-actions", "gw-hero-extra",
    ]);
    expect(one(".gw-hero-secondary")!.getAttribute("href")).toBe("/more/");
    expect(one(".gw-hero-extra")!.textContent).toBe("Own words");
  });
  test("a second link needs both words and route; it works without a first button", () => {
    draw({ secondaryLabel: "More" });
    expect(one(".gw-hero-secondary")).toBeNull();
    cleanup();
    draw({ secondaryLabel: "More", secondaryTo: "/more/" });
    expect(one(".gw-hero-cta")).toBeNull();
    expect(one(".gw-hero-secondary")!.textContent).toBe("More");
  });
  test("a host link component draws both links", () => {
    const Link = ({ to, className, children }: { to?: string; className?: string; children?: React.ReactNode }) => (
      <a href={`#${to}`} className={className}>{children}</a>
    );
    draw({ ...full, linkComponent: Link });
    expect([...document.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["#/contact/", "#/more/"]);
  });
});

describe("layout", () => {
  test("stacked: the picture stays after the text", () => {
    draw({ layout: "stacked", image: "/a.jpg" });
    expect(classes()).toBe("gw-hero gw-hero-stacked");
    expect(one(".gw-hero-inner")!.lastElementChild!.tagName).toBe("IMG");
  });
  test("cover: the picture is behind the text, outside the column", () => {
    draw({ layout: "cover", image: "/a.jpg" });
    expect(classes()).toBe("gw-hero gw-hero-cover");
    expect(one("section")!.firstElementChild!.className).toBe("gw-hero-media");
    expect(one(".gw-hero-media > img")!.getAttribute("loading")).toBe("eager");
    expect(one(".gw-hero-inner img")).toBeNull();
    expect(one(".gw-hero-inner")!.className).toBe("gw-hero-inner");
  });
  test("cover takes the site's own picture too", () => {
    draw({ layout: "cover", picture: <picture><img src="/a.webp" alt="A" /></picture> });
    expect(one(".gw-hero-media .gw-hero-picture img")).not.toBeNull();
  });
  test("cover without a picture is drawn as split, so no light text on a light ground", () => {
    draw({ layout: "cover" });
    expect(classes()).toBe("gw-hero");
  });
  test("cover's height is a minimum, in svh with a vh fallback, so it grows with the text", () => {
    expect(CSS).toContain("min-height: 70vh; min-height: 70svh;");
    expect(CSS).not.toMatch(/(?<!min-|max-|line-)height: \d+s?vh/);
  });
});

// The shade is the same everywhere over the picture, so the two extreme pictures bound every picture.
describe("cover contrast", () => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const luminance = (c: number[]) => {
    const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ratio = (a: number[], b: number[]) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const fallback = (name: string) => CSS.match(new RegExp(`var\\(--site-block-${name}, ([#0-9a-f.]+)\\)`))![1]!;
  const strength = Number(fallback("cover-shade"));
  const shade = rgb(fallback("cover-shade-color"));
  const over = (picture: number[]) => picture.map((v, i) => shade[i]! * strength + v * (1 - strength));

  test.each([["white", [255, 255, 255]], ["black", [0, 0, 0]]] as const)("over a %s picture both text colours pass 4.5 to 1", (_n, picture) => {
    for (const name of ["cover-fg", "cover-muted"]) expect(ratio(rgb(fallback(name)), over([...picture]))).toBeGreaterThanOrEqual(4.5);
  });
  test("the check can fail: a shade of 0.4 over white is not enough", () => {
    const weak = [255, 255, 255].map((v, i) => shade[i]! * 0.4 + v * 0.6);
    expect(ratio(rgb(fallback("cover-fg")), weak)).toBeLessThan(4.5);
  });
});

describe("axe on each layout", () => {
  test.each(["split", "stacked", "cover"] as const)("%s", async (layout) => {
    draw({ ...full, layout, size: "xl" });
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("focus, paper and forced colours (the look itself is checked in a browser)", () => {
  test("every control has a visible keyboard focus", () => {
    expect(CSS).toMatch(/\.gw-hero-cta:focus-visible[^{}]*\{\s*outline: 2px solid/);
    expect(CSS).toMatch(/\.gw-hero-secondary:focus-visible[^{}]*\{\s*outline: 2px solid/);
  });
  test("there are rules for print and for forced colours", () => {
    expect(CSS).toContain("@media print {");
    expect(CSS).toContain("@media (forced-colors: active) {");
  });
  test("the picture's focus is one variable, for cover and stacked, the slot's picture too", () => {
    expect(CSS.match(/object-position: var\(--gw-hero-focus, center\)/g)).toHaveLength(2);
    expect(CSS).toContain(".gw-hero-media .gw-hero-picture img");
    expect(CSS).toContain(".gw-hero-stacked .gw-hero-picture img");
  });
});
