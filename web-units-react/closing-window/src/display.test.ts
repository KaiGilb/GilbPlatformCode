// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./closing-window.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("a second-level title takes the display face's capitals, style and letter spacing", () => {
    expect(css).toContain(":where(.gw-window-caption) { text-transform: var(--gw-display-case, none); font-style: var(--gw-display-style, normal); }");
    for (const rule of css.match(/(^|\n)[^\n{]*-(title|name)\b[^\n{,]*\{[^}]*letter-spacing:[^}]*\}/g) ?? []) {
      if (/gw-window-caption/.test(rule)) expect(rule).toContain("var(--gw-display-tracking,");
    }
  });
});
