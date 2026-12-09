import { describe, expect, test } from "vitest";
import { STYLES, promptFor, styleById, validateChoices } from "./index";
import type { StyleEntry } from "./index";

const ctx = { repo: "KaiGilb/GilbPlatformCode", ref: "main" };
const get = (id: string): StyleEntry => {
  const e = styleById(id);
  if (!e) throw new Error(`no style ${id}`);
  return e;
};

const recipeLine = (id: string) =>
  `Take it from the GilbPlatformCode library this app already uses (the "file:" path of its @kaigilb units in package.json); update that library to its latest main first. Folder units/style-effects/src/recipes/${id}: read its README.md first; it says what to copy and where.`;
const LAST = "Change nothing else. Run the app's build and tests, then tell me what changed and how to take it back.";
const TOKENS = "Use the app's own style tokens (--accent, --paper, --ink, --surface, --lines) and keep the recipe's reduced-motion rule.";

describe("promptFor: scope app", () => {
  test("with choices", () => {
    expect(promptFor(get("minimal-swiss"), {}, null, ctx)).toBe(
      [
        'Add the style "Minimal (Swiss)" (Clean grid) to the whole app.',
        recipeLine("minimal-swiss"),
        "Choices: rule = 1px.",
        TOKENS,
        LAST,
      ].join("\n"),
    );
  });
  test("without choices there is no Choices line", () => {
    expect(promptFor(get("dark-mode-switch"), {}, null, ctx)).toBe(
      [
        'Add the style "Dark Mode Switch" (Light or dark) to the whole app.',
        recipeLine("dark-mode-switch"),
        TOKENS,
        LAST,
      ].join("\n"),
    );
  });
  test("a place is ignored for an app style", () => {
    expect(promptFor(get("dark-mode-switch"), {}, "the header", ctx)).toBe(promptFor(get("dark-mode-switch"), {}, null, ctx));
  });
});

describe("promptFor: scope place", () => {
  test("with a place and chosen values (a range takes its unit, a select does not)", () => {
    expect(promptFor(get("bento-grid"), { gap: "16" }, "the Dashboard page", ctx)).toBe(
      [
        'Add the style "Bento Grid" (Apple-style cards) to this place in my app: the Dashboard page.',
        recipeLine("bento-grid"),
        "Choices: gap = 16px; radius = 16px.",
        TOKENS,
        LAST,
      ].join("\n"),
    );
  });
  test("without a place it asks where", () => {
    expect(promptFor(get("halftone"), {}, null, ctx)).toBe(
      [
        'Add the style "Halftone" (Retro dots) to this place in my app: [say where, for example "the Save button on the Settings page"].',
        recipeLine("halftone"),
        "Choices: dot = 8px; density = 38%.",
        TOKENS,
        LAST,
      ].join("\n"),
    );
  });
  test("a colour choice is written as its hex", () => {
    expect(promptFor(get("duotone"), { shadow: "#112233" }, "the team photo", ctx)).toContain("Choices: shadow = #112233; highlight = #f4c7a1.");
  });
});

describe("promptFor: scope both", () => {
  test("with a place it reads as a place style", () => {
    const text = promptFor(get("glassmorphism"), {}, "the sign-in card", ctx);
    expect(text.split("\n")[0]).toBe('Add the style "Glassmorphism" (Frosted glass) to this place in my app: the sign-in card.');
  });
  test("without a place it offers the whole app or a place", () => {
    expect(promptFor(get("glassmorphism"), { blur: "24", tint: "50" }, null, ctx)).toBe(
      [
        'Add the style "Glassmorphism" (Frosted glass) to [the whole app, or say where].',
        recipeLine("glassmorphism"),
        "Choices: blur = 24px; tint = 50%.",
        TOKENS,
        LAST,
      ].join("\n"),
    );
  });
});

describe("promptFor: Basics (style-runtime)", () => {
  test("names no recipe folder", () => {
    expect(promptFor(get("colours"), {}, null, ctx)).toBe(
      [
        "Change the app's colours in its style record (style-runtime): palette and accents.",
        "Make the change in the style record the app loads at start (style.tokens.json or the saved style record), not in component code.",
        LAST,
      ].join("\n"),
    );
    for (const s of STYLES.filter((x) => x.via === "style-runtime")) {
      const t = promptFor(s, {}, "somewhere", ctx);
      expect(t).not.toContain("recipes/");
      expect(t).not.toContain("GitHubStandard");
    }
  });
});

describe("validateChoices", () => {
  const glass = get("glassmorphism");
  const swiss = get("minimal-swiss");
  const duo = get("duotone");
  const spring = get("spring");

  test("fills missing ids with the defaults", () => {
    expect(validateChoices(glass, {})).toEqual({ blur: "16", tint: "35" });
    expect(validateChoices(glass, { blur: "8" })).toEqual({ blur: "8", tint: "35" });
  });
  test("an entry with no choices gives an empty map", () => {
    expect(validateChoices(get("colours"), {})).toEqual({});
  });
  test("an unknown choice id throws, naming it", () => {
    expect(() => validateChoices(glass, { bogus: "1" })).toThrow(/bogus/);
    expect(() => validateChoices(get("colours"), { x: "1" })).toThrow(/x/);
  });
  test.each([
    ["not a number", { blur: "wide" }],
    ["empty", { blur: "" }],
    ["Infinity", { blur: "Infinity" }],
    ["NaN", { blur: "NaN" }],
    ["below the minimum", { blur: "3" }],
    ["above the maximum", { blur: "33" }],
  ])("a range value that is %s throws, naming the choice", (_n, v) => {
    expect(() => validateChoices(glass, v)).toThrow(/blur/);
  });
  test("range edges pass", () => {
    expect(validateChoices(glass, { blur: "4" }).blur).toBe("4");
    expect(validateChoices(glass, { blur: "32" }).blur).toBe("32");
    expect(validateChoices(swiss, { rule: "2.5" }).rule).toBe("2.5");
  });
  test("a select value outside the options throws", () => {
    expect(() => validateChoices(spring, { feel: "wild" })).toThrow(/feel/);
    expect(validateChoices(spring, { feel: "soft" }).feel).toBe("soft");
  });
  test.each(["red", "#fff", "#12345", "#1234567", "#ggg000", "123456", " #123456"])("a colour %j throws", (v) => {
    expect(() => validateChoices(duo, { shadow: v })).toThrow(/shadow/);
  });
  test("a six-digit hex passes, either case", () => {
    expect(validateChoices(duo, { shadow: "#AbC123" }).shadow).toBe("#AbC123");
  });
  test("promptFor throws on every invalid value", () => {
    expect(() => promptFor(glass, { blur: "99" }, null, ctx)).toThrow(/blur/);
    expect(() => promptFor(duo, { highlight: "pink" }, "x", ctx)).toThrow(/highlight/);
    expect(() => promptFor(glass, { nope: "1" }, null, ctx)).toThrow(/nope/);
  });
});

describe("place sanitising", () => {
  const first = (place: string | null) => promptFor(get("halftone"), {}, place, ctx).split("\n")[0];
  test("a newline becomes a space", () => {
    expect(first("the hero\nof the home page")).toBe('Add the style "Halftone" (Retro dots) to this place in my app: the hero of the home page.');
  });
  test("backticks are removed", () => {
    expect(first("the `Save` button")).toBe('Add the style "Halftone" (Retro dots) to this place in my app: the Save button.');
  });
  test("angle brackets are removed", () => {
    const line = first("<script>alert(1)</script>");
    expect(line).toBe('Add the style "Halftone" (Retro dots) to this place in my app: scriptalert(1)/script.');
  });
  test("300 characters are cut to 200", () => {
    const line = first("a".repeat(300));
    expect(line).toBe(`Add the style "Halftone" (Retro dots) to this place in my app: ${"a".repeat(200)}.`);
  });
  test("it is trimmed; blank means none", () => {
    expect(first("   the footer  ")).toContain("app: the footer.");
    expect(first("   ")).toContain("[say where");
    expect(first("`<>`")).toContain("[say where");
    expect(first("")).toContain("[say where");
  });
});

describe("every prompt", () => {
  test("never holds an angle bracket or the word undefined, for every entry, with and without a place", () => {
    for (const s of STYLES) {
      for (const place of [null, "the \"Save\" button <b>on</b> the\nSettings page `now`", "x".repeat(500)]) {
        const t = promptFor(s, {}, place, ctx);
        expect(t, s.id).not.toMatch(/[<>]/);
        expect(t, s.id).not.toContain("undefined");
        expect(t, s.id).not.toContain("null");
      }
    }
  });
  test("a recipe prompt names its own recipe folder", () => {
    for (const s of STYLES.filter((x) => x.via === "recipe")) {
      expect(promptFor(s, {}, null, ctx).split("\n"), s.id).toContain(recipeLine(s.id));
    }
  });
  test("the repository and ref are no longer printed", () => {
    const t = promptFor(get("halftone"), {}, "x", { repo: "A/<b>\nB", ref: "ma`in" });
    expect(t).not.toContain("A/");
    expect(t).not.toContain("ma`in");
    expect(t).toBe(promptFor(get("halftone"), {}, "x", ctx));
    expect(promptFor(get("halftone"), {}, "x")).toBe(t);
  });
  test("a recipe with a behavior.js adds the line that says to copy it; one without does not", () => {
    const withB = { ...get("halftone"), hasBehavior: true };
    const lines = promptFor(withB, {}, "x", ctx).split("\n");
    expect(lines[1]).toBe(recipeLine("halftone"));
    expect(lines[2]).toBe("Copy behavior.js too and call attach() as the README says.");
    expect(promptFor(get("halftone"), {}, "x", ctx)).not.toContain("behavior.js");
  });
});
