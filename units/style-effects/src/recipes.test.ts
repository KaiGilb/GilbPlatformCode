// @vitest-environment node
import { describe, expect, test } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stylesIn } from "./index";

const recipes = fileURLToPath(new URL("./recipes/", import.meta.url));
const visual = stylesIn("visual");

describe("recipes for the Visual Styles", () => {
  test("there are 13", () => {
    expect(visual).toHaveLength(13);
  });

  describe.each(visual.map((s) => [s.id, s] as const))("%s", (id, entry) => {
    const dir = join(recipes, id);
    test("has a README.md of at most 40 lines and a style.css", () => {
      expect(existsSync(join(dir, "README.md"))).toBe(true);
      expect(existsSync(join(dir, "style.css"))).toBe(true);
      expect(readFileSync(join(dir, "README.md"), "utf8").trimEnd().split("\n").length).toBeLessThanOrEqual(40);
    });
    const css = existsSync(join(dir, "style.css")) ? readFileSync(join(dir, "style.css"), "utf8") : "";
    const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
    test("holds its own class .se-<id>", () => {
      expect(css).toContain(`.se-${id}`);
    });
    test("pulls nothing in: no @import, and url( only as an inline SVG", () => {
      expect(code).not.toMatch(/@import/i);
      const withoutInline = code.replace(/url\("data:image\/svg\+xml,[^"]*"\)/g, "");
      expect(withoutInline).not.toMatch(/url\(/i);
    });
    test("has a reduced-motion rule when it moves", () => {
      if (entry.motion !== "none") expect(css).toContain("prefers-reduced-motion");
    });
    test("every choice has a custom property with a fallback", () => {
      for (const c of entry.choices) expect(css, c.id).toMatch(new RegExp(`var\\(--se-${id}-${c.id},\\s*\\S`));
    });
    test("hard-codes a colour only as a fallback inside var()", () => {
      const bare = code.replace(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "");
      expect(bare, "a hex colour outside a var() fallback").not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(bare).not.toMatch(/\b(?:rgba?|hsla?)\(/);
    });
  });

  test("dark-mode-switch points to ThemeToggle in style-runtime and does not rewrite it", () => {
    const readme = readFileSync(join(recipes, "dark-mode-switch", "README.md"), "utf8");
    expect(readme).toContain("ThemeToggle");
    expect(readme).toContain("@kaigilb/gilbplatformcode-style-runtime/react");
    expect(existsSync(join(recipes, "dark-mode-switch", "ThemeToggle.tsx"))).toBe(false);
  });
});
