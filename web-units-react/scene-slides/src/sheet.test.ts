// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./scene-slides.css", import.meta.url), "utf8");

describe("the page's edge", () => {
  test("is --gw-edge when the site sets it, and today's room when not", () => {
    expect(css).toContain("scroll-padding-inline: var(--gw-edge, var(--gw-slides-gap));");
    expect(css).toContain("margin-top: 0.5rem; padding-inline: var(--gw-edge, var(--gw-slides-gap));");
  });
});
