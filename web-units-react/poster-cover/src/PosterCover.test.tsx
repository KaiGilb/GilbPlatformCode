import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { letters, PosterCover } from "./index";
import { halve } from "./fit";

afterEach(cleanup);
const CSS = readFileSync(join(process.cwd(), "src", "poster.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const one = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const section = () => one("section")!;
const v = (name: string) => section().style.getPropertyValue(name);
const FakeLink = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => (
  <a data-to={to} href={to} className={className}>{children}</a>
);

describe("counting letters", () => {
  test("wide letters and capitals count for more, always rounded up", () => {
    expect(letters("kiln")).toBe(4);
    expect(letters("Kiln")).toBe(5);
    expect(letters("mm")).toBe(3);
    expect(letters("Å")).toBe(2);
    expect(letters("ø")).toBe(1);
    expect(letters("MW")).toBe(4);
    expect(letters("Åkerbærsyltetøy")).toBe(16);
  });
  test("a decomposed letter counts once", () => {
    expect(letters("A\u030a")).toBe(letters("\u00c5"));
  });
  test("a long line breaks between words into the two most equal halves; a short line or one word stays", () => {
    expect(halve("Slow bread, early light")).toEqual(["Slow bread,", "early light"]);
    expect(halve("Slow bread")).toEqual(["Slow bread"]);
    expect(halve("Dienstleistungen")).toEqual(["Dienstleistungen"]);
  });
});

describe("PosterCover", () => {
  test("one h1 that reads as the whole headline with spaces, and the longest line's count goes to CSS", () => {
    render(<PosterCover lines={["Slow bread,", " early ", ""]} />);
    expect(all("h1")).toHaveLength(1);
    expect(one("h1")!.textContent).toBe("Slow bread, early");
    expect(v("--gw-letters")).toBe(String(letters("Slow bread,")));
    expect(v("--gw-count")).toBe("2");
  });
  test("given phone lines: their own count, drawn hidden from readers, and no word said twice", () => {
    render(<PosterCover lines={["Our bakery services"]} phoneLines={["Our bakery", "services"]} />);
    expect(one("h1")!.textContent).toBe("Our bakery services");
    const phone = one(".gw-poster-phone")!;
    expect(phone.getAttribute("aria-hidden")).toBe("true");
    expect(all(".gw-poster-phone .gw-poster-words").map((e) => e.dataset.words)).toEqual(["Our bakery", "services"]);
    expect(v("--gw-letters-phone")).toBe(String(letters("Our bakery")));
    expect(v("--gw-count-phone")).toBe("2");
  });
  test("without phone lines, long lines break in two for the phone; never in `low`, never three lines or more", () => {
    render(<PosterCover lines={["Slow bread, early light"]} />);
    expect(all(".gw-poster-phone .gw-poster-words")).toHaveLength(2);
    cleanup();
    render(<PosterCover look="low" lines={["Washed by hand, packed the same day"]} />);
    expect(one(".gw-poster-phone")).toBeNull();
    cleanup();
    render(<PosterCover lines={["Flour and water", "salt and patience", "nothing more here"]} />);
    expect(one(".gw-poster-phone")).toBeNull();
  });
  test("the picture loads at once with high priority, is decoration by default, and can wait", () => {
    render(<PosterCover lines={["x"]} image="/a.jpg" />);
    const img = one("img")!;
    expect([img.getAttribute("loading"), img.getAttribute("fetchpriority"), img.getAttribute("alt")]).toEqual(["eager", "high", ""]);
    cleanup();
    render(<PosterCover lines={["x"]} image="/a.jpg" priority={false} imageAlt="Bread" />);
    expect([one("img")!.getAttribute("loading"), one("img")!.getAttribute("alt")]).toEqual(["lazy", "Bread"]);
  });
  test("a tall crop for the phone, both focus points, or the site's own picture", () => {
    render(<PosterCover lines={["x"]} image="/a.jpg" phoneImage="/tall.jpg" focus="10% 20%" />);
    expect(one("source")!.getAttribute("srcset")).toBe("/tall.jpg");
    expect(one("source")!.getAttribute("media")).toBe("(max-width: 600px)");
    expect([v("--gw-focus"), v("--gw-focus-phone")]).toEqual(["10% 20%", "10% 20%"]);
    cleanup();
    render(<PosterCover lines={["x"]} image="/a.jpg" phoneImage="/t.jpg" picture={<b>own</b>} />);
    expect(one("img")).toBeNull();
    expect(one(".gw-poster-media b")).not.toBeNull();
  });
  test("the shade and the header fade are there only where words lie on a picture, and can be taken off", () => {
    render(<PosterCover lines={["x"]} image="/a.jpg" />);
    expect(section().className).toContain("gw-poster-shaded");
    expect(one(".gw-poster-shade")).not.toBeNull();
    for (const p of [{ image: "/a.jpg", shade: false }, {}, { image: "/a.jpg", look: "behind" as const }, { image: "/a.jpg", look: "claim" as const }]) {
      cleanup();
      render(<PosterCover lines={["x"]} {...p} />);
      expect(section().className).not.toContain("gw-poster-shaded");
      expect(one(".gw-poster-shade")).toBeNull();
    }
    cleanup();
    render(<PosterCover lines={["x"]} image="/a.jpg" shade="light" />);
    expect(section().className).toContain("gw-poster-shaded gw-poster-shade-light");
  });
  test("split: step by default with the small text on the free side; corners put the last half at the foot", () => {
    render(<PosterCover lines={["a", "b"]} />);
    expect(section().className).toContain("gw-poster-step gw-poster-free-left");
    cleanup();
    render(<PosterCover lines={["a", "b", "c"]} />);
    expect(section().className).toContain("gw-poster-free-right");
    cleanup();
    render(<PosterCover arrange="corners" lines={["a", "b", "c", "d"]} />);
    expect(section().className).toContain("gw-poster-corners gw-poster-free-left");
    expect(all(".gw-poster-wide .gw-poster-low-half").map((e) => e.textContent!.trim())).toEqual(["c", "d"]);
    expect(all(".gw-poster-wide .gw-poster-turn")).toHaveLength(1);
  });
  test("behind: the object comes after the word, stands where the owner says, held within bounds", () => {
    render(<PosterCover look="behind" lines={["Jug"]} image="/j.png" imageWidth={500} imageHeight={1000} stand={{ x: 30, height: 200, overlap: 2 }} />);
    expect([v("--gw-x"), v("--gw-object-h"), v("--gw-overlap"), v("--gw-aspect")]).toEqual(["30%", "80", "0.8", "0.5"]);
    expect(section().className).toContain("gw-poster-free-right");
    expect(one(".gw-poster-title")!.nextElementSibling!.className).toBe("gw-poster-object");
    expect(section().className).toContain("gw-poster-ground-accent");
  });
  test("claim: words first, then the picture; without a picture it says so", () => {
    render(<PosterCover look="claim" lines={["Clear books"]} image="/a.jpg" text="t" />);
    expect(one(".gw-poster-stage")!.lastElementChild!.className).toBe("gw-poster-media");
    expect(section().className).toContain("gw-poster-ground-page");
    cleanup();
    render(<PosterCover look="claim" lines={["x"]} />);
    expect(section().className).toContain("gw-poster-bare");
  });
  test("ground: a name is a class, any colour is a variable; ink and header space are variables", () => {
    render(<PosterCover lines={["x"]} ground="ink" />);
    expect(section().className).toContain("gw-poster-ground-ink");
    expect(v("--gw-poster-ground")).toBe("");
    cleanup();
    render(<PosterCover lines={["x"]} ground="#123456" ink="red" headerSpace="96px" />);
    expect([v("--gw-poster-ground"), v("--gw-poster-ink"), v("--gw-header-space")]).toEqual(["#123456", "red", "96px"]);
  });
  test("one action: a plain link, the host's link, the site's own, or none", () => {
    render(<PosterCover lines={["x"]} ctaLabel="Order" />);
    expect(one("a")!.getAttribute("href")).toBe("/contact/");
    cleanup();
    render(<PosterCover lines={["x"]} ctaLabel="Order" ctaTo="/o/" linkComponent={FakeLink} />);
    expect(one("a")!.getAttribute("data-to")).toBe("/o/");
    cleanup();
    render(<PosterCover lines={["x"]} ctaLabel="no"><button type="button">own</button></PosterCover>);
    expect(one("a")).toBeNull();
    expect(one(".gw-poster-action button")).not.toBeNull();
    cleanup();
    render(<PosterCover lines={["x"]} headingLevel={2} />);
    expect(one(".gw-poster-aside")).toBeNull();
    expect(one("h2")).not.toBeNull();
  });
});

describe("the style sheet", () => {
  test("movement: only with a view timeline and no reduced motion, by transform and opacity; the word never fades in", () => {
    expect(CSS).toContain("@supports (animation-timeline: view()) { @media screen and (prefers-reduced-motion: no-preference)");
    for (const frames of CSS.matchAll(/@keyframes [\w-]+ \{ (.*?\}) \}/g)) {
      for (const decl of frames[1]!.matchAll(/([a-z-]+):/g)) expect(["transform", "opacity"]).toContain(decl[1]);
    }
    expect(CSS).not.toMatch(/from \{[^}]*opacity/);
  });
  test("the display type is the site's: no baked heading weight", () => {
    expect(CSS).toContain("font-weight: var(--gw-display-weight, var(--site-block-heading-weight, 400))");
    expect(CSS).toContain("line-height: var(--gw-lead)");
  });
});
