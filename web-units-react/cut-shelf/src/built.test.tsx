// What a built page needs from the part: all its words in the HTML, no mismatch when React takes it over,
// no axe finding, and a style sheet that reaches only itself.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { CutShelf } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "cut-shelf.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const part = () => (<CutShelf title="This week" items={[{ title: "Rye loaf", text: "Three days of sour.", meta: "89 kr", image: "a.jpg", to: "/rye/" }, { title: "Coffee", meta: "35 kr" }, { title: "Soup", color: "#000000", ink: "#ffffff" }]} />);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("built page", () => {
  test("drawn without a browser, every word is in the HTML and nothing is hidden inline", () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);
    const html = renderToStaticMarkup(part());
    for (const t of ["This week", "Rye loaf", "Three days of sour.", "89 kr", "Soup"]) expect(html).toContain(t);
    expect(html).not.toMatch(/\son[a-z]+=|opacity:|transform:/);
  });
  test("React takes over the server's HTML with no mismatch warning", async () => {
    const host = document.createElement("div");
    host.innerHTML = renderToString(part());
    document.body.appendChild(host);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const recovered = vi.fn();
    await act(async () => {
      hydrateRoot(host, part(), { onRecoverableError: recovered });
    });
    expect(recovered).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual([]);
  });
  test("axe finds nothing", async () => {
    const host = document.createElement("main");
    host.innerHTML = renderToStaticMarkup(part());
    document.body.appendChild(host);
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("the style sheet", () => {
  test("no selector reaches outside the part", () => {
    for (const rule of CSS.matchAll(/(^|[{};])\s*([^{}@;]+)\{/g)) {
      const selector = rule[2]!.trim();
      if (/^(from|to|\d+%)$/.test(selector)) continue;
      for (const one of selector.split(/,(?![^(]*\))/)) expect(one.trim()).toMatch(/^(\.gw-shelf|:where\(\.gw-shelf)/);
    }
  });
  test("print and forced colours have their own rules", () => {
    expect(CSS).toContain("@media print");
    expect(CSS).toContain("@media (forced-colors: active)");
  });
});
