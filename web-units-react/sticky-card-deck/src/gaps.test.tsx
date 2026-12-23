// What a built page needs from the part: all text in its HTML, no mismatch when React takes it over, and
// styles that hide nothing where the effect is not supported or not wanted.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { StickyCardDeck } from "./index";

const CSS = readFileSync(join(process.cwd(), "src", "deck.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const part = () => <StickyCardDeck steps={[{ title: "Meet", body: "We talk.", tag: "Meeting 1" }, { title: "Build", body: "We build." }]} />;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

/** The style sheet without the blocks that apply only where the effect runs. */
function outside(css: string, opener: RegExp): string {
  let out = css;
  for (;;) {
    const m = opener.exec(out);
    if (!m) return out;
    let depth = 0;
    let i = out.indexOf("{", m.index);
    for (; i < out.length; i++) {
      if (out[i] === "{") depth++;
      else if (out[i] === "}" && --depth === 0) break;
    }
    out = out.slice(0, m.index) + out.slice(i + 1);
  }
}
/** The style sheet as a browser without scroll-driven animation, or a printer, reads it. */
const still = () => outside(outside(CSS, /@supports [^{]*\{/), /@keyframes [^{]*\{/);

describe("built page", () => {
  test("drawn without a browser, every text is in the HTML and there is no handler or inline opacity", () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);
    const html = renderToStaticMarkup(part());
    for (const t of ['Meet', 'We talk.', 'Meeting 1', 'Build', 'We build.']) expect(html).toContain(t);
    expect(html).not.toMatch(/\son[a-z]+=|opacity:|transform:/);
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
    const result = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe("the style sheet", () => {
  test("outside the effect's own block nothing is hidden, faded or moved", () => {
    const rest = still().replace(/\.gw-deck-veil \{[^}]*\}/g, "");
    expect(rest).not.toMatch(/(^|[;{\s])opacity:|visibility:|translate:|transform:|(^|[;{\s])scale:|animation:/);
  });
  test("every rule that fades, moves or colours is for a screen without reduced motion", () => {
    // Each block behind @supports holds its rules inside one such media query.
    const blocks = CSS.match(/@supports \((?:animation-timeline|background-clip)[^{]*\{\s*[^{]*/g) ?? [];
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) expect(b).toMatch(/@media screen and \(prefers-reduced-motion: no-preference\)/);
  });
  test("no selector reaches outside the part, and colours are variables with fallbacks", () => {
    for (const rule of CSS.matchAll(/(^|[{}])\s*([^{}@;]+)\{/g)) {
      const selector = rule[2]!.trim();
      if (/^(from|to|\d+%)$/.test(selector)) continue;
      for (const one of selector.split(/,(?![^(]*\))/)) expect(one.trim()).toMatch(/^(\.gw-|:where\(\.gw-)/);
    }
    const bare = [...CSS.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g)].filter(
      (m) => !/var\(--site-block-[a-z-]+,\s*$/.test(CSS.slice(Math.max(0, m.index! - 80), m.index)),
    );
    expect(bare).toEqual([]);
  });
});
