// The Vue unit's ShimmerHeadline.test.ts, what the component draws and its style sheet.
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ShimmerHeadline } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "shimmer.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const el = () => document.querySelector<HTMLElement>(".gw-shimmer")!;

describe("ShimmerHeadline", () => {
  test("a plain h2 with the content and nothing around it", () => {
    render(<ShimmerHeadline>Build things.</ShimmerHeadline>);
    expect(el().tagName).toBe("H2");
    expect(el().className).toBe("gw-shimmer");
    expect(el().children).toHaveLength(0);
    expect(el().textContent).toBe("Build things.");
    expect(el().getAttribute("style")).toBeNull();
    expect(el().getAttribute("data-enhance")).toBe("shimmer-headline");
  });
  test("tag, headingLevel, onDark, className and other attributes", () => {
    render(<ShimmerHeadline headingLevel={3}>a</ShimmerHeadline>);
    expect(el().tagName).toBe("H3");
    cleanup();
    render(<ShimmerHeadline tag="h1" onDark className="mine" id="x">a</ShimmerHeadline>);
    expect([el().tagName, el().className, el().id]).toEqual(["H1", "gw-shimmer gw-shimmer-dark mine", "x"]);
  });
  test("in React it arms itself and takes itself off again", () => {
    let disconnected = 0;
    const observed: Element[] = [];
    vi.stubGlobal("IntersectionObserver", class { observe(e: Element) { observed.push(e); } disconnect() { disconnected++; } });
    const r = render(<ShimmerHeadline>a</ShimmerHeadline>);
    expect(observed).toEqual([el()]);
    r.unmount();
    expect(disconnected).toBe(1);
  });
  test("the sweep: once over 3.2s, on the site variables, only on a screen that wants motion", () => {
    expect(CSS).toContain("animation: gw-shimmer-sweep 3.2s ease-in-out both;");
    expect(CSS).toContain("var(--site-block-shimmer, var(--site-block-accent, #2563eb)) 50%");
    expect(CSS).toContain("@media screen and (prefers-reduced-motion: no-preference) and (forced-colors: none)");
    expect(CSS).toContain("from { background-position: 100% 0; } to { background-position: 0% 0; }");
  });
  test("printed during the pass it is still plain dark text", () => {
    expect(CSS).toContain("@media print { .gw-shimmer.gw-shimmer { color: var(--site-block-print-fg, #1a1a1a); -webkit-text-fill-color: currentColor; } }");
  });
});
