// A built page: all text in the HTML, no mismatch when React takes it over, axe, and a style sheet that stays inside the part.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { LabelledPicture } from "./index";
const POINTS = [
  { name: "Rim", text: "Smoothed by hand.", x: 40, y: 20 },
  { name: "Glaze", text: "Wood ash.", x: 70, y: 50 },
  { name: "Foot", text: "Left bare.", x: 120, y: -5 },
];

const CSS = readFileSync(join(process.cwd(), "src", "labelled-picture.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const part = () => <LabelledPicture heading="One jug" points={POINTS} image="/a.svg" imageAlt="A jug" />;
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
    for (const t of ['One jug', 'Rim', 'Smoothed by hand.', 'Wood ash.', 'Left bare.']) expect(html).toContain(t);
    expect(html).not.toMatch(/\son[a-z]+=/);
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
  test("no selector reaches outside the part, and colours are variables with fallbacks", () => {
    for (const rule of CSS.matchAll(/(^|[{};])\s*([^{}@;]+)\{/g)) {
      const selector = rule[2]!.trim();
      if (/^(from|to|\d+%)$/.test(selector)) continue;
      for (const one of selector.split(/,(?![^(]*\))/)) expect(one.trim()).toMatch(/^(\.gw-|:where\(\.gw-)/);
    }
    const bare = [...CSS.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g)].filter(
      (m) => !/var\(--(site-block|gw)-[a-z-]+,\s*$/.test(CSS.slice(Math.max(0, m.index! - 80), m.index)),
    );
    expect(bare).toEqual([]);
  });
});
