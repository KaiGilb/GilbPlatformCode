// The Vue unit's gaps.test.ts, for the React part, and what a built page needs: all text in the HTML.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { Pricing as Part } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "pricing.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const props = {
  heading: "Heading",
  plans: [
    { name: "Alpha", price: "$1", period: "mo", features: ["one"], ctaLabel: "Go" },
    { name: "Beta", price: "$2", features: ["two"], ctaLabel: "Buy", featured: true },
  ],
};
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

// Drawn as the build draws it: no window and no document.
function onServer() {
  vi.stubGlobal("window", undefined);
  vi.stubGlobal("document", undefined);
  try {
    return renderToString(<Part {...props} />);
  } finally {
    vi.unstubAllGlobals();
  }
}

describe("Pricing as built HTML", () => {
  test("the static markup holds all the text and no script", () => {
    const el = document.createElement("div");
    el.innerHTML = renderToStaticMarkup(<Part {...props} />);
    for (const text of ["Heading", "Alpha", "$1", "/mo", "one", "Go", "Beta", "$2", "two", "Buy"]) expect(el.textContent).toContain(text);
    expect(el.querySelector("script")).toBeNull();
    expect([...el.querySelectorAll("*")].flatMap((n) => [...n.attributes]).filter((a) => a.name.startsWith("on"))).toEqual([]);
  });
  test("it draws on the server with no window and no document", () => {
    expect(onServer()).toContain("gw-pricing");
  });
  test("the server's HTML hydrates in the browser with no mismatch", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const el = document.createElement("div");
    el.innerHTML = onServer();
    document.body.appendChild(el);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const recovered = vi.fn();
    let root!: ReturnType<typeof hydrateRoot>;
    await act(async () => { root = hydrateRoot(el, <Part {...props} />, { onRecoverableError: recovered }); });
    expect(recovered).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });
  test("axe on the server HTML: no violations", async () => {
    document.body.innerHTML = "<main>" + renderToStaticMarkup(<Part {...props} />) + "</main>";
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("Pricing style sheet", () => {
  test("every box of the part sizes with border-box, so padding never widens it", () => {
    expect(CSS).toContain(".gw-pricing, .gw-pricing * { box-sizing: border-box; }");
  });
  test("every colour literal sits inside a var(--site-block-*, ...) fallback", () => {
    const bad = [...CSS.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(white|black|gray|grey)\b(?!-)/g)]
      .filter((m) => !/var\(--site-block-[a-z-]+,\s*(var\(--site-block-[a-z-]+,\s*)?$/.test(CSS.slice(Math.max(0, m.index - 80), m.index)))
      .map((m) => CSS.slice(Math.max(0, m.index - 40), m.index + 10).replace(/\s+/g, " "));
    expect(bad).toEqual([]);
  });
  test("no selector reaches outside the part: each one starts at a gw-pricing class", () => {
    const selectors = [...CSS.replace(/@media[^{]*\{/g, "").matchAll(/([^{}]+)\{/g)]
      .flatMap((m) => m[1]!.split(/,(?![^(]*\))/))
      .map((s) => s.trim());
    expect(selectors.length).toBeGreaterThan(5);
    expect(selectors.filter((s) => !/^(:where\()?\.gw-pricing(?![a-z])/.test(s))).toEqual([]);
  });
  test("reduced motion is respected wherever something moves", () => {
    if (/transition|animation/.test(CSS)) expect(CSS).toContain("prefers-reduced-motion: reduce");
  });
});
