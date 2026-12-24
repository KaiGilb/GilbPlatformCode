// What a built page needs from the part: all text in its HTML, no mismatch when React takes it over, axe clean,
// and a style sheet that stays inside the part.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { BentoPanels } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "bento.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const part = () => (<BentoPanels eyebrow="Workshop" title="Everything" intro="From the field." panels={[
  { label: "Clay", title: "Dug here", text: "We wash it.", image: "/a.png" },
  { label: "Glaze", title: "Mixed here", text: "Six colours." },
  { title: "Fired", to: "/f/" },
  { title: "Care", image: "/b.png", place: "fill" },
]} />);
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
    for (const t of ["Workshop", "Everything", "From the field.", "Clay", "Dug here", "We wash it.", "Mixed here", "Fired", "Care"]) expect(html).toContain(t);
    expect(html).not.toMatch(/\son[a-z]+=/);
  });
  test("drawn twice it is the same", () => {
    expect(renderToStaticMarkup(part())).toBe(renderToStaticMarkup(part()));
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
  test("axe finds nothing", async () => {
    const host = document.createElement("main");
    host.innerHTML = renderToStaticMarkup(part());
    document.body.appendChild(host);
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false }, "page-has-heading-one": { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("the style sheet", () => {
  test("no selector reaches outside the part", () => {
    for (const rule of CSS.matchAll(/(^|[{}])\s*([^{}@;]+)\{/g)) {
      const selector = rule[2]!.trim();
      if (/^(from|to|\d+%)$/.test(selector)) continue;
      for (const one of selector.split(/,(?![^(]*\))/)) expect(one.trim()).toMatch(/^(\.gw-|:where\(\.gw-)/);
    }
  });
  test("print and forced colours are handled", () => {
    expect(CSS).toContain("@media print");
    expect(CSS).toContain("@media (forced-colors: active)");
  });
});
