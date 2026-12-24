// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./closing-window.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("the shade lies over the whole picture and leaves with the words", () => {
    const rule = /\.gw-window-picture::after \{[^}]*\}/.exec(css)![0];
    expect(rule).toContain("inset: 0;");
    expect(rule).toContain("animation: gw-window-leave");
    expect(css).not.toContain("blur(");
  });
  test("the closing starts only when the section fills the screen, whatever the page's scroll padding", () => {
    expect(css).toContain("view-timeline: --gw-window block; view-timeline-inset: 0;");
  });
});
