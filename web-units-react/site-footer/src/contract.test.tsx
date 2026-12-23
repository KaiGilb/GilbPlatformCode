// What every part of this folder promises: whole in the built HTML, same on server and browser, a safe style sheet.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, Fragment } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import * as Extra from "./index";

const Part = Extra.SiteFooter;
const CSS = readFileSync(join(process.cwd(), "src", "site-footer.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const sample = () => <Fragment>{[<Part key="a" brandName="Acme" tagline="We make." year={2030} links={[{ label: "About", href: "/about/" }]} columns={[{ heading: "Help", links: [{ label: "Docs", href: "/docs/" }] }]} contact={{ address: ["Street 1", "Town"], phone: "+1 555 0100", email: "a@example.test" }} social={[{ label: "Social one", href: "https://example.test/x" }]} legal={[{ label: "Privacy", href: "/privacy/" }]} />]}</Fragment>;
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); document.body.innerHTML = ""; });

// Drawn as the build draws it: no window and no document.
function onServer() {
  vi.stubGlobal("window", undefined);
  vi.stubGlobal("document", undefined);
  try {
    return renderToString(sample());
  } finally {
    vi.unstubAllGlobals();
  }
}

/** True when the position sits inside the fallback of a var(--site-block-*). */
function inFallback(at: number) {
  const open: boolean[] = [];
  for (let i = 0; i < at; i++) {
    if (CSS[i] === "(") open.push(CSS.slice(Math.max(0, i - 3), i) === "var" && CSS.startsWith("--site-block-", i + 1));
    if (CSS[i] === ")") open.pop();
  }
  return open.includes(true);
}

describe("SiteFooter as built HTML", () => {
  test("it draws on the server with no window and no document, with no script and no handler", () => {
    const el = document.createElement("div");
    el.innerHTML = onServer();
    expect(el.querySelector(".gw-footer, [class^='gw-footer']")).not.toBeNull();
    expect(el.querySelector("script")).toBeNull();
    expect([...el.querySelectorAll("*")].flatMap((n) => [...n.attributes]).filter((a) => a.name.startsWith("on"))).toEqual([]);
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
    await act(async () => { root = hydrateRoot(el, sample(), { onRecoverableError: recovered }); });
    expect(recovered).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });
  test("axe on the server HTML: no violations", async () => {
    document.body.innerHTML = "<main>" + renderToStaticMarkup(sample()) + "</main>";
    const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(r.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("SiteFooter style sheet", () => {
  test("every box sizes with border-box, so padding never widens it", () => {
    expect(CSS).toContain("box-sizing: border-box");
  });
  test("every colour literal sits inside a var(--site-block-*, ...) fallback", () => {
    const bad = [...CSS.matchAll(/(?<![-\w])#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|(?<![-\w])(white|black|gr[ae]y)(?![-\w])/g)]
      .filter((m) => !inFallback(m.index))
      .map((m) => CSS.slice(Math.max(0, m.index - 40), m.index + 10).replace(/\s+/g, " "));
    expect(bad).toEqual([]);
  });
  test("every accent fallback is the neutral #2563eb", () => {
    for (const m of CSS.matchAll(/--site-block-accent,\s*(#[0-9a-fA-F]+)/g)) expect(m[1]).toBe("#2563eb");
  });
  test("no selector reaches outside the part", () => {
    const selectors = [...CSS.replace(/@(media|supports)[^{]*\{/g, "").matchAll(/([^{}]+)\{/g)]
      .flatMap((m) => m[1]!.split(/,(?![^(]*\))/))
      .map((s) => s.trim())
      .filter(Boolean);
    expect(selectors.length).toBeGreaterThan(0);
    expect(selectors.filter((s) => !/^(a)?(:where\()?\.gw-footer(?![a-z])/.test(s))).toEqual([]);
    expect(CSS).not.toMatch(/url\(|@import/);
  });
  test("reduced motion is respected wherever something moves", () => {
    if (/(transition|animation)(-property)?:/.test(CSS)) expect(CSS).toContain("prefers-reduced-motion");
  });
});
