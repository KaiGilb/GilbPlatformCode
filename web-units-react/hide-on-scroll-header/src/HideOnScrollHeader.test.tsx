// The Vue unit's HideOnScrollHeader tests, for the React part. jsdom has no layout, so the slide itself (CSS) is
// read from the style; the state that drives it is driven here with real events and fake timers.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { StrictMode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { HideOnScrollHeader, type HideOnScrollHeaderProps } from "./index";
import { enhanceHideOnScrollHeader, enhanceHideOnScrollHeaders } from "./enhance";

let io: { cb: (e: { isIntersecting: boolean }[]) => void; observed: Element[]; disconnected: boolean } | undefined;
let scrollY = 0;
// axe waits on real timers, so the fake clock is put aside for the run.
const axeIds = async () => {
  vi.useRealTimers();
  try {
    return (await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map((v) => v.id);
  } finally {
    vi.useFakeTimers();
  }
};

beforeEach(() => {
  vi.useFakeTimers();
  scrollY = 0;
  Object.defineProperty(window, "scrollY", { configurable: true, get: () => scrollY });
  io = undefined;
  vi.stubGlobal("IntersectionObserver", class {
    cb: (e: { isIntersecting: boolean }[]) => void;
    observed: Element[] = [];
    disconnected = false;
    constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
      this.cb = cb;
      io = this as unknown as typeof io;
    }
    observe(el: Element) { this.observed.push(el); }
    disconnect() { this.disconnected = true; }
  });
  vi.stubGlobal("requestAnimationFrame", (cb: () => void) => setTimeout(cb, 16) as unknown as number);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("style");
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const SLOTS = {
  logo: <a href="/">Logo</a>,
  nav: <nav aria-label="Sections"><a href="#a">A</a> <a href="#b">B</a></nav>,
  cta: <a href="#meeting" className="mine">Book</a>,
};
const draw = (props: HideOnScrollHeaderProps = SLOTS) => render(<HideOnScrollHeader {...props} />);
const header = () => document.querySelector("header")!;
const solid = () => header().hasAttribute("data-solid");
const away = () => header().hasAttribute("data-away");
const past = () => header().hasAttribute("data-past");
const scrollTo = (y: number) => { scrollY = y; window.dispatchEvent(new Event("scroll")); vi.advanceTimersByTime(20); };
const input = () => window.dispatchEvent(new Event("wheel"));
const sentinel = (visible: boolean) => io!.cb([{ isIntersecting: visible }]);

describe("HideOnScrollHeader, markup", () => {
  test("the three parts land in the bar; a default call to action is drawn from ctaLabel only when none is given", () => {
    draw();
    expect(header().textContent).toContain("Logo");
    expect(header().querySelector("nav")!.getAttribute("aria-label")).toBe("Sections");
    expect(header().querySelector(".mine")).not.toBeNull();
    cleanup();
    draw({ ctaLabel: "Book a meeting", ctaHref: "#go" });
    expect(header().querySelector(".gw-header-cta-link")!.getAttribute("href")).toBe("#go");
    cleanup();
    draw({});
    expect(header().querySelector(".gw-header-cta-link")).toBeNull();
  });
  test("the skip link comes first, points at the main content and says so in words the host can change", () => {
    draw();
    const a = document.querySelector("a")!;
    expect(a.getAttribute("href")).toBe("#main");
    expect(a.textContent).toBe("Skip to content");
    cleanup();
    draw({ skipTarget: "#innhold", skipLabel: "Hopp til innhold" });
    expect(document.querySelector("a")!.getAttribute("href")).toBe("#innhold");
    expect(document.querySelector("a")!.textContent).toBe("Hopp til innhold");
  });
  test("the built HTML has every part, is found by data-enhance, hides the sentinel and carries no state", () => {
    const html = renderToStaticMarkup(<HideOnScrollHeader {...SLOTS} />);
    for (const t of ["Logo", "Sections", "Book", "Skip to content", 'data-enhance="hide-on-scroll-header"']) expect(html).toContain(t);
    expect(html).not.toMatch(/\son[a-z]+=|data-solid|data-away|data-overlay|data-enhanced/);
    expect(html).toContain('class="gw-header-sentinel" aria-hidden="true"');
  });
  test("overlay and thresholds are written on the part, for the script", () => {
    const html = renderToStaticMarkup(<HideOnScrollHeader overlay thresholds={{ hideAfterPx: 10 }} />);
    expect(html).toContain('data-overlay=""');
    expect(html).toContain("hideAfterPx");
  });
  test("the server's HTML hydrates with no mismatch", () => {
    const el = document.body.appendChild(document.createElement("div"));
    el.innerHTML = renderToString(<HideOnScrollHeader {...SLOTS} />);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    let root!: ReturnType<typeof hydrateRoot>;
    act(() => void (root = hydrateRoot(el, <HideOnScrollHeader {...SLOTS} />, { onRecoverableError: (e) => console.error(e) })));
    expect(errors.mock.calls).toEqual([]);
    act(() => root.unmount());
  });
  test("axe: no violations, at the top, away and solid", async () => {
    draw();
    expect(await axeIds()).toEqual([]);
    sentinel(false); scrollTo(300);
    expect(away()).toBe(true);
    expect(await axeIds()).toEqual([]);
    scrollTo(250);
    expect(solid()).toBe(true);
    expect(await axeIds()).toEqual([]);
  });
});

describe("behaviour, in the flow of the page (the default)", () => {
  test("the sentinel is watched; leaving it marks the bar past the top and solid", () => {
    draw();
    expect(io!.observed[0]).toBe(document.querySelector(".gw-header-sentinel"));
    expect(solid()).toBe(false);
    sentinel(false);
    expect(past()).toBe(true);
    expect(solid()).toBe(true);
  });
  test("scroll down hides; scroll up shows", () => {
    draw();
    sentinel(false);
    scrollTo(60);
    expect(away()).toBe(false);
    scrollTo(200);
    expect(away()).toBe(true);
    scrollTo(150);
    expect(away()).toBe(false);
  });
  test("a shown bar ignores a downward nudge with no input after a scroll up, and hides after a wheel", () => {
    draw();
    sentinel(false);
    scrollTo(200); scrollTo(150);
    vi.advanceTimersByTime(2000);
    scrollTo(190);
    expect(away()).toBe(false);
    input();
    scrollTo(260);
    expect(away()).toBe(true);
  });
  test("a page opened in its middle is solid at once", () => {
    scrollY = 600;
    draw();
    expect(solid()).toBe(true);
    expect(away()).toBe(false);
  });
  test("the thresholds can be set by the host", () => {
    draw({ ...SLOTS, thresholds: { hideAfterPx: 10 } });
    sentinel(false);
    scrollTo(40);
    expect(away()).toBe(true);
  });
  test("the page is told the bar's height for links into it, unless the site already says; off puts it back", () => {
    const view = draw();
    expect(document.documentElement.style.scrollPaddingTop).toBe("0px");
    view.unmount();
    expect(document.documentElement.style.scrollPaddingTop).toBe("");
    document.documentElement.style.scrollPaddingTop = "80px";
    draw().unmount();
    expect(document.documentElement.style.scrollPaddingTop).toBe("80px");
  });
});

describe("behaviour, over a hero (overlay)", () => {
  test("clear to hidden, never solid on the way down; solid on the way up", () => {
    draw({ ...SLOTS, overlay: true });
    sentinel(false);
    scrollTo(60);
    expect(solid()).toBe(false);
    scrollTo(200);
    expect(away()).toBe(true);
    expect(solid()).toBe(false);
    scrollTo(150);
    expect(away()).toBe(false);
    expect(solid()).toBe(true);
  });
  test("a page opened past the hero turns solid once it has been still for 150 ms", () => {
    scrollY = 600;
    draw({ ...SLOTS, overlay: true });
    sentinel(false);
    expect(solid()).toBe(false);
    vi.advanceTimersByTime(160);
    expect(solid()).toBe(true);
  });
  test("with no IntersectionObserver the bar still hides and shows", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    delete (window as unknown as Record<string, unknown>).IntersectionObserver;
    draw({ ...SLOTS, overlay: true });
    scrollTo(200);
    expect(away()).toBe(true);
    scrollTo(100);
    expect(away()).toBe(false);
  });
});

describe("taking it on and off", () => {
  test("off removes every listener, stops the observer and clears the state", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const view = draw();
    const added = add.mock.calls.map((c) => c[0]).sort();
    expect(added).toEqual(["keydown", "pointerdown", "scroll", "touchmove", "touchstart", "wheel"]);
    view.unmount();
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual(added);
    expect(io!.disconnected).toBe(true);
    vi.advanceTimersByTime(1000);
  });
  test("a second call adds nothing; on a built page it is found by data-enhance", () => {
    document.body.innerHTML = renderToStaticMarkup(<HideOnScrollHeader {...SLOTS} />);
    const add = vi.spyOn(window, "addEventListener");
    const offAll = enhanceHideOnScrollHeaders();
    const root = document.querySelector<HTMLElement>("[data-enhance]")!;
    const off = enhanceHideOnScrollHeader(root);
    enhanceHideOnScrollHeaders();
    expect(add.mock.calls.length).toBe(6);
    off();
    expect(root.hasAttribute("data-enhanced")).toBe(false);
    offAll();
  });
  test("StrictMode takes it on once", () => {
    render(<StrictMode><HideOnScrollHeader {...SLOTS} /></StrictMode>);
    sentinel(false);
    scrollTo(300);
    expect(away()).toBe(true);
  });
});

describe("beside a menu in the bar", () => {
  test("the away rules do not apply while something inside is open or keyboard focus is inside", () => {
    const css = readFileSync(join(process.cwd(), "src", "hide-on-scroll-header.css"), "utf8");
    const rules = css.split("\n").filter((l) => l.startsWith(".gw-header[data-away]"));
    expect(rules.length).toBeGreaterThanOrEqual(5);
    for (const l of rules) expect(l).toContain(':not(:has(:focus-visible)):not(:has([aria-expanded="true"], details[open]))');
  });
});

describe("the style", () => {
  const css = readFileSync(join(process.cwd(), "src", "hide-on-scroll-header.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  test("sticky by default, fixed only over a hero", () => {
    expect(css).toContain(".gw-header { position: sticky; top: 0;");
    expect(css).toContain(".gw-header-root[data-overlay] > .gw-header { position: fixed;");
  });
  test("nothing hides what can take focus", () => {
    expect(css).not.toContain("visibility: hidden");
  });
  test("every colour literal sits inside a var(--site-block-*, ...) fallback", () => {
    const bad = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black|gray|grey)\b(?!-)/g)]
      .filter((m) => !/var\(--site-block-[a-z-]+,\s*$/.test(css.slice(Math.max(0, m.index - 80), m.index)));
    expect(bad.map((m) => m[0])).toEqual([]);
  });
  test("reduced motion turns every transition off", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\)[\s\S]*transition: none/);
  });
});
