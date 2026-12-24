// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./list.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("the names take the display face's style as well", () => {
    expect(css).toMatch(/:where\(\.gw-list-heading, \.gw-list-name\) \{[^}]*text-transform: var\(--gw-display-case[^}]*font-style: var\(--gw-display-style/);
  });
});
