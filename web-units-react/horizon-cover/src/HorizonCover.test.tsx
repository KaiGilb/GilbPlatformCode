import { afterEach, describe, expect, test } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { HorizonCover } from "./index";

afterEach(cleanup);
const CSS = readFileSync(join(process.cwd(), "src", "horizon.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
const one = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s);
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const FakeLink = ({ to, className, children }: { to?: string; className?: string; children?: ReactNode }) => (
  <a data-to={to} href={to} className={className}>
    {children}
  </a>
);

describe("HorizonCover", () => {
  test("the two headline parts are one heading, level 1, read with a space between", () => {
    render(<HorizonCover title="Bowls made slowly" titleSecond="for quick mornings." />);
    expect(one("h1")!.textContent).toBe("Bowls made slowly for quick mornings.");
    expect(all("h1")).toHaveLength(1);
  });
  test("closing: night sky with stars, level 2, whatever time was asked", () => {
    render(<HorizonCover variant="closing" time="day" title="x" />);
    expect(one("section")!.className).toBe("gw-horizon gw-horizon-closing gw-horizon-night");
    expect(one("h2")).not.toBeNull();
    expect(all(".gw-horizon-stars circle").length).toBeGreaterThan(20);
  });
  test("the cover has no stars, dusk by default, and each time and level can be asked for", () => {
    render(<HorizonCover title="x" />);
    expect(one("section")!.className).toBe("gw-horizon gw-horizon-dusk");
    expect(one(".gw-horizon-stars")).toBeNull();
    cleanup();
    render(<HorizonCover title="x" time="dawn" headingLevel={2} align="start" />);
    expect(one("section")!.className).toBe("gw-horizon gw-horizon-dawn gw-horizon-align-start");
    expect(one("h2")).not.toBeNull();
  });
  test("without layers it draws four hills, hidden from readers, the front one still and the back one fastest", () => {
    render(<HorizonCover title="x" />);
    const hills = all(".gw-horizon-hill");
    expect(hills.map((h) => h.style.getPropertyValue("--gw-horizon-rate"))).toEqual(["0.24", "0.16", "0.08", "0"]);
    expect(one(".gw-horizon-land")!.getAttribute("aria-hidden")).toBe("true");
    const ids = all("linearGradient").map((g) => g.id);
    expect(new Set(ids).size).toBe(4);
  });
  test("two scenes on a page do not share a gradient id", () => {
    render(<><HorizonCover title="a" /><HorizonCover title="b" variant="closing" /></>);
    expect(new Set(all("linearGradient").map((g) => g.id)).size).toBe(8);
  });
  test("own layers replace the hills: at most four, the back one loads first, a shade is added", () => {
    render(<HorizonCover title="x" layers={[1, 2, 3, 4, 5].map((i) => ({ image: `/l${i}.png` }))} />);
    expect(all(".gw-horizon-hill")).toHaveLength(0);
    const imgs = all("img");
    expect(imgs).toHaveLength(4);
    expect(imgs.map((i) => i.getAttribute("alt"))).toEqual(["", "", "", ""]);
    expect(imgs.map((i) => i.getAttribute("fetchpriority"))).toEqual(["high", "auto", "auto", "auto"]);
    expect(imgs.every((i) => i.getAttribute("loading") === "eager")).toBe(true);
    expect(one(".gw-horizon-shade")).not.toBeNull();
  });
  test("the closing scene's pictures wait, and a layer's height is held within bounds", () => {
    render(<HorizonCover variant="closing" title="x" layers={[{ image: "/a.png", height: 9 }, { picture: <b>p</b>, height: 0 }]} />);
    expect(one("img")!.getAttribute("loading")).toBe("lazy");
    expect(all(".gw-horizon-layer").map((l) => l.style.getPropertyValue("--gw-horizon-h"))).toEqual(["0.7", "0.08"]);
    expect(one("b")).not.toBeNull();
  });
  test("a button: plain link by default, the host's link with `to`, none without a label", () => {
    render(<HorizonCover title="x" ctaLabel="Visit" />);
    expect(one("a")!.getAttribute("href")).toBe("/contact/");
    cleanup();
    render(<HorizonCover title="x" ctaLabel="Visit" ctaTo="/v/" linkComponent={FakeLink} />);
    expect(one("a")!.getAttribute("data-to")).toBe("/v/");
    cleanup();
    render(<HorizonCover title="x" />);
    expect(one(".gw-horizon-action")).toBeNull();
  });
  test("the site's own action sits on a panel, or bare; it takes the button's place", () => {
    render(<HorizonCover title="x" ctaLabel="no"><form /></HorizonCover>);
    expect(one(".gw-horizon-panel form")).not.toBeNull();
    expect(one(".gw-horizon-cta")).toBeNull();
    cleanup();
    render(<HorizonCover title="x" bare><form /></HorizonCover>);
    expect(one(".gw-horizon-panel")).toBeNull();
    expect(one(".gw-horizon-action form")).not.toBeNull();
  });
  test("movement: only with a view timeline and no reduced motion, along the scroll, by translate alone", () => {
    expect(CSS).toMatch(/@supports \(animation-timeline: view\(\)\) \{ @media screen and \(prefers-reduced-motion: no-preference\) \{ \.gw-horizon \{ view-timeline: --gw-horizon block; \}/);
    expect(CSS).toContain("animation-range: exit 0% exit 100%");
    expect(CSS).toContain("@keyframes gw-horizon-sink { to { translate: 0 calc(var(--gw-horizon-rate) * var(--gw-horizon-screen)); } }");
    const before = CSS.slice(0, CSS.indexOf("@supports (animation-timeline"));
    expect(before).not.toMatch(/animation|translate:|(^|[;{ ])transform:/);
  });
  test("the front hill is the page's own ground, and no star lies behind the words", () => {
    expect(CSS).toContain(".gw-horizon-hill-4 { --gw-horizon-c: var(--gw-horizon-land-4, var(--site-block-bg, #ffffff)); }");
    expect(CSS).toContain("mask-image: linear-gradient(90deg");
  });
});
