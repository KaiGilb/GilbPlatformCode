// A built page: all text in the HTML, no mismatch when React takes it over, axe, and a style sheet that stays inside the part.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { BigWords } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "words.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const part = () => <><BigWords text="Clay from the hill behind us." label="About" /><BigWords look="number" value="4 200" text="pots." source="Ledger." sourceTo="/l/" /><BigWords look="quote" text="Best bread." who="Ada" role="Baker" /></>;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("built page", () => {
  test("drawn without a browser, every text is in the HTML and there is no handler", () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);
    const html = renderToStaticMarkup(part());
    for (const t of ["About", "Clay", "us.", "4 200", "pots.", "Ledger.", "Best bread.", "Ada", "Baker"]) expect(html).toContain(t);
    expect(html).not.toMatch(/\son[a-z]+=/);
    expect(renderToStaticMarkup(part())).toBe(html);
  });
  test("React takes over the server's HTML with no mismatch warning", async () => {
    const host = document.createElement("div");
    host.innerHTML = renderToString(part());
    document.body.appendChild(host);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const recovered = vi.fn();
    await act(async () => {
      hydrateRoot(host, part(), { onRecoverableError: recovered });
    });
    expect(recovered).not.toHaveBeenCalled();
    expect([...error.mock.calls, ...warn.mock.calls]).toEqual([]);
  });
  test("axe finds nothing in the built HTML", async () => {
    const host = document.createElement("main");
    host.innerHTML = renderToStaticMarkup(part());
    document.body.appendChild(host);
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("the style sheet", () => {
  test("no selector reaches outside the part, and colours are variables with fallbacks or the named grounds' own", () => {
    for (const rule of CSS.matchAll(/(^|[{};])\s*([^{}@;]+)\{/g)) {
      const selector = rule[2]!.trim();
      if (/^(from|to|\d+%)$/.test(selector)) continue;
      for (const one of selector.split(/,(?![^(]*\))/)) expect(one.trim()).toMatch(/^(\.gw-|:where\(\.gw-)/);
    }
    const bare = [...CSS.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g)].filter(
      (m) => !/(var\(--(site-block|gw)-[a-z-]+,\s*|-on-ink \{[^}]*)$/.test(CSS.slice(Math.max(0, m.index! - 200), m.index)),
    );
    expect(bare.map((m) => m[0])).toEqual([]);
  });
  test("all movement is inside @supports and off with reduced motion", () => {
    let outside = CSS;
    outside = outside.replace(/@supports \(animation-timeline: view\(\)\) \{[\s\S]*?\n\}\n/g, "").replace(/@media screen and \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/g, "");
    expect(outside).not.toMatch(/\n\s*(animation|transition)(-timeline|-name)?:(?!\s*none)/);
    for (const block of CSS.matchAll(/@supports \(animation-timeline: view\(\)\) \{[\s\S]*?\n\}\n/g)) expect(block[0]).toContain("prefers-reduced-motion: no-preference");
  });
});
