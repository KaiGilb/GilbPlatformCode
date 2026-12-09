// @vitest-environment node
// Data-driven: every recipe folder on disk, and every entry of every category that has previews, is checked.
// A category coder adds a folder and a preview; no test file needs to change.
import { describe, expect, test } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATEGORIES, STYLES, loadPreviews, styleById } from "./index";
import type { CategoryId } from "./index";
import { BEHAVIOR_IDS } from "./recipes/behaviors.generated";

const recipes = fileURLToPath(new URL("./recipes/", import.meta.url));
const folders = readdirSync(recipes).filter((n) => statSync(join(recipes, n)).isDirectory()).sort();

const previewKeys = new Map<CategoryId, string[]>();
for (const c of CATEGORIES) previewKeys.set(c.id, Object.keys(await loadPreviews(c.id)));

const NAMED_COLOURS = /\b(?:white|black|red|green|blue|yellow|orange|purple|pink|gray|grey|silver|gold|navy|teal|maroon|olive|lime|aqua|fuchsia|cyan|magenta|brown|coral|crimson|indigo|violet)\b/i;
// A family is a generic keyword, a var(), or a font every computer already has. No web font, no @font-face.
const SYSTEM_FAMILY = /^(?:inherit|initial|unset|serif|sans-serif|monospace|cursive|system-ui|ui-[a-z-]+|var\(.*\)|"?(?:Helvetica Neue|Helvetica|Arial|Georgia|Times New Roman|Courier New|Menlo|Consolas|Monaco)"?)$/i;

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const stripInlineSvg = (s: string) => s.replace(/url\("data:image\/svg\+xml,[^"]*"\)/g, "");
const stripVar = (s: string) => {
  let out = s;
  for (let i = 0; i < 6; i++) out = out.replace(/var\([^()]*\)/g, "");
  return out;
};

describe("the recipe folders", () => {
  test("there is at least one, and the 13 Visual Styles are among them", () => {
    expect(folders.length).toBeGreaterThanOrEqual(13);
    for (const s of STYLES.filter((x) => x.category === "visual")) expect(folders).toContain(s.id);
  });
  test("every folder belongs to a catalogue entry that takes a recipe", () => {
    for (const f of folders) {
      const e = styleById(f);
      expect(e, `recipes/${f} has no catalogue entry`).toBeDefined();
      expect(e?.via, `recipes/${f} belongs to a style-runtime entry`).toBe("recipe");
    }
  });
  test("a style-runtime entry has no folder, and hasBehavior matches the files", () => {
    for (const s of STYLES) {
      if (s.via === "style-runtime") expect(folders, s.id).not.toContain(s.id);
      expect(s.hasBehavior, s.id).toBe(existsSync(join(recipes, s.id, "behavior.js")));
    }
    expect([...BEHAVIOR_IDS]).toEqual(folders.filter((f) => existsSync(join(recipes, f, "behavior.js"))));
  });
});

describe("a category with previews is complete", () => {
  test.each(CATEGORIES.map((c) => [c.id] as const))("%s", (id) => {
    const keys = previewKeys.get(id) ?? [];
    const entries = STYLES.filter((s) => s.category === id);
    for (const k of keys) expect(entries.map((e) => e.id), `preview "${k}" is not an entry of ${id}`).toContain(k);
    if (keys.length === 0) return;
    for (const e of entries.filter((x) => x.via !== "style-runtime")) {
      expect(existsSync(join(recipes, e.id, "README.md")), `${e.id}: README.md`).toBe(true);
      expect(existsSync(join(recipes, e.id, "style.css")), `${e.id}: style.css`).toBe(true);
      expect(keys, `${e.id}: preview`).toContain(e.id);
    }
  });
});

describe.each(folders.map((f) => [f] as const))("recipe %s", (id) => {
  const entry = styleById(id);
  const dir = join(recipes, id);
  const read = (n: string) => (existsSync(join(dir, n)) ? readFileSync(join(dir, n), "utf8") : "");
  const readme = read("README.md");
  const css = read("style.css");
  const code = stripInlineSvg(stripComments(css));
  const bare = stripVar(code.replace(/@supports[^{]*/g, ""));

  test("has a README.md of at most 40 lines with the house sections", () => {
    expect(readme, "README.md").not.toBe("");
    expect(readme.trimEnd().split("\n").length).toBeLessThanOrEqual(40);
    for (const h of ["What it does", "Copy", "Apply", "Take it back", "Reduced motion"]) expect(readme, h).toContain(`## ${h}`);
    if (entry && entry.choices.length) expect(readme).toContain("## Choices");
  });
  test("has a style.css that holds its own class .se-<id>", () => {
    expect(css, "style.css").not.toBe("");
    expect(css).toContain(`.se-${id}`);
  });
  test("every class it defines starts with se-<id>", () => {
    // Classes of the host app inside :where() / :not() / :is() / :has() are allowed; they are targets, not definitions.
    const own = code.replace(/:(?:where|is|not|has)\((?:[^()]|\([^()]*\))*\)/g, "").replace(/"[^"]*"|'[^']*'/g, "");
    const bad = [...own.matchAll(/(?<![\w.%-])\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]!).filter((c) => !new RegExp(`^se-${id}(?![a-z0-9])`).test(c ?? ""));
    expect(bad).toEqual([]);
  });
  test("pulls nothing in: no @import, no url( except an inline SVG, no @font-face", () => {
    expect(code).not.toMatch(/@import/i);
    expect(code).not.toMatch(/@font-face/i);
    expect(code).not.toMatch(/url\(/i);
  });
  test("sets no font: font-family only inherits or names a generic, system or var() family", () => {
    for (const m of bare.matchAll(/font-family\s*:\s*([^;}]+)/gi)) for (const fam of m[1]!.split(",")) expect(fam.trim(), "a font that is not a system font").toMatch(SYSTEM_FAMILY);
    for (const m of code.matchAll(/font(?!-)\s*:\s*([^;}]+)/gi)) expect(m[1]!, "font shorthand").toMatch(/var\(|inherit/);
  });
  test("hard-codes no colour except as a var() fallback", () => {
    expect(bare, "a hex colour outside a var() fallback").not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(bare).not.toMatch(/\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\((?!from\b)/);
    expect(bare, "a named colour").not.toMatch(NAMED_COLOURS);
  });
  test("has a reduced-motion rule when it moves", () => {
    if (entry && entry.motion !== "none") expect(css).toContain("prefers-reduced-motion");
  });
  test("every choice has a custom property with a fallback", () => {
    for (const c of entry?.choices ?? []) expect(css, c.id).toMatch(new RegExp(`var\\(--se-${id}-${c.id},\\s*\\S`));
  });

  const behavior = read("behavior.js");
  test.skipIf(behavior === "")("behavior.js is plain, offline and honours reduced motion", () => {
    const js = behavior.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(js).toMatch(/export\s+function\s+attach\s*\(/);
    expect(behavior).toContain("prefers-reduced-motion");
    expect(js).not.toMatch(/\bimport\b/);
    for (const re of [/\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bsendBeacon\b/, /\blocalStorage\b/, /\bsessionStorage\b/, /\bindexedDB\b/, /\bdocument\.cookie\b/, /\beval\s*\(/, /\bnew\s+Function\b/]) {
      expect(js).not.toMatch(re);
    }
    expect(entry?.motion, "a recipe with a behavior.js says what it does under reduced motion").toBeDefined();
  });
});

describe("dark-mode-switch", () => {
  test("points to ThemeToggle in style-runtime and does not rewrite it", () => {
    const readme = readFileSync(join(recipes, "dark-mode-switch", "README.md"), "utf8");
    expect(readme).toContain("ThemeToggle");
    expect(readme).toContain("@kaigilb/gilbplatformcode-style-runtime/react");
    expect(existsSync(join(recipes, "dark-mode-switch", "ThemeToggle.tsx"))).toBe(false);
  });
});
