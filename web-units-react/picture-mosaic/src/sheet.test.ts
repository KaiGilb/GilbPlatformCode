// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./picture-mosaic.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("a second-level title takes the display face's capitals, style and letter spacing", () => {
    expect(css).toContain(":where(.gw-mosaic-title) { text-transform: var(--gw-display-case, none); font-style: var(--gw-display-style, normal); }");
    for (const rule of css.match(/(^|\n)[^\n{]*-(title|name)\b[^\n{,]*\{[^}]*letter-spacing:[^}]*\}/g) ?? []) {
      if (/gw-mosaic-title/.test(rule)) expect(rule).toContain("var(--gw-display-tracking,");
    }
  });
});

describe("the page's edge", () => {
  test("is --gw-edge when the site sets it, and today's room when not", () => {
    expect(css).toContain("max-width: calc(80rem + (var(--gw-edge, -1px) + 1px) * 100000)");
    expect(css).toContain("var(--gw-edge, clamp(1rem, 4vw, 3rem))");
  });
});
