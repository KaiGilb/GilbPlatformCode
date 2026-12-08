import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { studioSections } from "./studio/sections";

const css = readFileSync(join(process.cwd(), "src/studio/studio.css"), "utf8");

describe("the themed fields", () => {
  it("one rule styles the text, url and search inputs and the select, so the Fonts search box has a border", () => {
    const rule = css.split("\n").find((l) => l.includes('.gs-studio input[type="text"]')) ?? "";
    for (const sel of ['input[type="text"]', 'input[type="url"]', 'input[type="search"]', "select"]) expect(rule).toContain(`.gs-studio ${sel}`);
    expect(rule).toMatch(/border: 1px solid/);
    expect(rule).toMatch(/background: var\(--gs-surface/);
  });
  it("the Palettes help is one short line", () => {
    expect(studioSections({ includeWada: true, website: false }).find((s) => s.id === "palettes")?.help).toBe("Ready-made colour sets.");
  });
});
