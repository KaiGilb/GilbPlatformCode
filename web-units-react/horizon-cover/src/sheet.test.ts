// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./horizon.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("small captions grow on a computer", () => {
    expect(css.split("font-size: clamp(0.875rem, 0.8rem + 0.25vw, 1.125rem)").length - 1).toBe(1);
    expect(css).not.toMatch(/font-size: 0\.8[0-9]*rem/);
  });
});

describe("the page's edge", () => {
  test("is --gw-edge when the site sets it, and today's room when not", () => {
    expect(css).toContain("max-width: calc(76rem + (var(--gw-edge, -1px) + 1px) * 100000)");
    expect(css).toContain("var(--gw-edge, 1.25rem)");
  });
});
