import { describe, expect, it } from "vitest";
import { toCssText, toCssVars } from "./css";
import { COLOR_PATTERNS } from "./schema";
import { validSheet } from "./fixtures";
import { ACTION_ROW_CSS } from "./actionRowCss";

const decls = (css: string) =>
  css.split("\n").map((l) => l.trim()).filter((l) => /^--[a-z0-9-]+: .*;$/.test(l)).map((l) => {
    const m = /^(--[a-z0-9-]+): (.*);$/.exec(l)!;
    return [m[1]!, m[2]!] as const;
  });

describe("toCssText", () => {
  const css = toCssText(validSheet());
  const all = decls(css);

  it("emits the anchors, constants and the shared vocabulary", () => {
    for (const k of ["--accent", "--paper", "--ink", "--surface", "--lines", "--tint-hi", "--on-accent", "--ok", "--warn", "--bad", "--serif", "--sans", "--mono", "--r-sm", "--r-md", "--r-lg", "--r-xl", "--shadow-sm", "--shadow-md", "--shadow-lg", "--signin-brand", "--signin-on-brand"])
      expect(css).toContain(`${k}:`);
    expect(css).not.toContain("--paper-2");
    expect(css).not.toContain("--ink-soft");
  });

  it("emits root, dark and system blocks", () => {
    expect(css).toContain(":root {");
    expect(css).toContain('[data-theme="dark"] {');
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain(":root:not([data-theme])");
    const light = validSheet();
    light.mode = "light";
    expect(toCssText(light)).not.toContain("prefers-color-scheme");
  });

  it("every declaration is one name, one value, no stray separators; colour values match the validator", () => {
    expect(all.length).toBeGreaterThan(30);
    for (const [k, v] of all) {
      expect(v, k).not.toMatch(/[;{}<>\\]/);
      if (["--accent", "--paper", "--ink", "--on-accent", "--ok", "--warn", "--bad"].includes(k)) {
        expect(COLOR_PATTERNS.some((re) => re.test(v)), `${k}: ${v}`).toBe(true);
      }
    }
    // the text outside declarations is only selectors, braces and the media query
    // (the appended ACTION_ROW_CSS block is checked in actionRow.test.tsx, so it is cut off here)
    const rest = css.replace(ACTION_ROW_CSS, "").split("\n").filter((l) => !/^\s*--[a-z0-9-]+: .*;$/.test(l) && l.trim() !== "");
    for (const l of rest) expect(l.trim()).toMatch(/^(:root|\[data-theme="dark"\]|@media \(prefers-color-scheme: dark\)|:root:not\(\[data-theme\]\)) \{$|^\}$/);
  });

  it("maps radius, density, fonts and pill", () => {
    const v = toCssVars({ ...validSheet(), shape: { radius: 10, shadow: "none", density: "spacious" }, button: "pill" }, "light");
    expect(v["--r-sm"]).toBe("6px");
    expect(v["--r-md"]).toBe("10px");
    expect(v["--r-lg"]).toBe("15px");
    expect(v["--r-xl"]).toBe("20px");
    expect(v["--shadow-md"]).toBe("none");
    expect(v["--gs-space"]).toBe("8px");
    expect(v["--gs-control-h"]).toBe("44px");
    expect(v["--gs-button-radius"]).toBe("999px");
    expect(v["--sans"]).toMatch(/^"Inter", ui-sans-serif/);
    expect(toCssVars({ ...validSheet(), shape: { radius: 0, shadow: "soft", density: "compact" } }, "light")["--r-xl"]).toBe("0px");
  });

  it("glass window", () => {
    const v = toCssVars({ ...validSheet(), window: "glass" }, "light");
    expect(v["--gs-window-bg"]).toContain("color-mix");
    expect(v["--gs-window-backdrop"]).toBe("blur(14px)");
  });

  it("throws on an invalid sheet", () => {
    const bad = validSheet();
    bad.palette.accent = "red;}body{display:none";
    expect(() => toCssText(bad)).toThrow(/invalid style sheet/);
    expect(() => toCssText({} as never)).toThrow();
  });

  it("a name that tries to break out is rejected, never emitted", () => {
    const bad = validSheet();
    bad.fonts.sans.family = 'x"; } body { display:none';
    expect(() => toCssText(bad)).toThrow();
  });
});

describe("system font names", () => {
  const SANS = `ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
  const SERIF = `"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, "Times New Roman", serif`;
  const MONO = `ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace`;
  const withFonts = (fonts: Record<string, unknown>) => ({ ...validSheet(), fonts: { ...validSheet().fonts, ...fonts } }) as ReturnType<typeof validSheet>;

  it("System Sans in the serif role gives the heading the sans stack", () => {
    const v = toCssVars(withFonts({ serif: { family: "System Sans", source: "system" } }), "light");
    expect(v["--gs-font-heading"]).toBe(SANS);
    expect(v["--serif"]).toBe(SANS);
  });
  it("System Sans in the sans role is the sans stack, as the unquoted name could only have fallen back to it", () => {
    const v = toCssVars(withFonts({ sans: { family: "System Sans", source: "system" } }), "light");
    expect(v["--sans"]).toBe(SANS);
  });
  it("System Serif and System Mono mean their own stacks in any role", () => {
    const v = toCssVars(withFonts({ sans: { family: "System Serif", source: "system" }, serif: { family: "System Mono", source: "system" }, mono: { family: "System Sans", source: "system" } }), "light");
    expect([v["--sans"], v["--gs-font-heading"], v["--mono"]]).toEqual([SERIF, MONO, SANS]);
  });
  it("any other family is quoted in front of the role's stack, as before", () => {
    const v = toCssVars(withFonts({ serif: { family: "Source Serif 4", source: "system" } }), "light");
    expect(v["--gs-font-heading"]).toBe(`"Source Serif 4", ${SERIF}`);
    expect(v["--sans"]).toBe(`"Inter", ${SANS}`);
  });
});

