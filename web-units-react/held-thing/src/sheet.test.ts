// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./held-thing.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("on a narrow screen the words stand clear of the picture", () => {
    expect(css).toContain("top: calc(62% + 2rem);");
  });
  test("small captions grow on a computer", () => {
    expect(css.split("font-size: clamp(0.875rem, 0.8rem + 0.25vw, 1.125rem)").length - 1).toBe(1);
    expect(css).not.toMatch(/font-size: 0\.8[0-9]*rem/);
  });
});
