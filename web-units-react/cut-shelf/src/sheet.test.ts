// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./cut-shelf.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("a second-level title takes the display face's capitals, style and letter spacing", () => {
    expect(css).toContain(":where(.gw-shelf-name) { text-transform: var(--gw-display-case, none); font-style: var(--gw-display-style, normal); }");
    for (const rule of css.match(/(^|\n)[^\n{]*-(title|name)\b[^\n{,]*\{[^}]*letter-spacing:[^}]*\}/g) ?? []) {
      if (/gw-shelf-name/.test(rule)) expect(rule).toContain("var(--gw-display-tracking,");
    }
  });
});
