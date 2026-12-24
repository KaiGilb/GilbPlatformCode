// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./pairs.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("a second-level title takes the display face's capitals, style and letter spacing", () => {
    expect(css).toContain(":where(.gw-pairs-name) { text-transform: var(--gw-display-case, none); font-style: var(--gw-display-style, normal); }");
    for (const rule of css.match(/(^|\n)[^\n{]*-(title|name)\b[^\n{,]*\{[^}]*letter-spacing:[^}]*\}/g) ?? []) {
      if (/gw-pairs-name/.test(rule)) expect(rule).toContain("var(--gw-display-tracking,");
    }
  });
  test("small captions grow on a computer", () => {
    expect(css.split("font-size: clamp(0.875rem, 0.8rem + 0.25vw, 1.125rem)").length - 1).toBe(2);
    expect(css).not.toMatch(/font-size: 0\.8[0-9]*rem/);
  });
});
