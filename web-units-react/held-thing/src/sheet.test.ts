// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./held-thing.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("on a narrow screen the words stand clear of the picture", () => {
    expect(css).toContain("top: calc(62% + 2rem);");
  });
});
