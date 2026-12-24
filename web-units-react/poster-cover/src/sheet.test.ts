// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./poster.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("one shade over the whole picture: nothing is shaded by a box around words", () => {
    expect(css).toMatch(/\.gw-poster-shade \{\s*position: absolute; inset: 0;/);
    expect(css).not.toMatch(/(words|aside)::(before|after)[^{]*\{[^}]*background/);
  });
});
