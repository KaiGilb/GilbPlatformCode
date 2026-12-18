import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { contrastRatio, parseColor, type StyleSheet } from "@kaigilb/gilbplatformcode-style-runtime";
import { StyleStudio } from "./index";
import { accentTextProblems, makeAccentReadable } from "./studio/model";
import { validSheet } from "./fixtures";

afterEach(cleanup);

const hue = (c: string) => parseColor(c)!.h;
const hueGap = (a: string, b: string) => {
  const d = Math.abs(hue(a) - hue(b)) % 360;
  return Math.min(d, 360 - d);
};
const light = (accent: string): StyleSheet => {
  const s = validSheet();
  s.palette = { ...s.palette, accent, paper: "#ffffff", surface: "#fafafa", ink: "#111111", onAccent: undefined };
  s.dark = { accent: "#d68b5e", paper: "#151719", ink: "#e9e3da" };
  return s;
};
const dark = (accent: string): StyleSheet => {
  const s = light("#8a3a10");
  s.dark = { accent, paper: "#151719", surface: "#1c1f22", ink: "#f2f2f2" };
  return s;
};
const openSave = (s: StyleSheet) => {
  render(<StyleStudio initial={s} />);
  fireEvent.click(screen.getByRole("tab", { name: "Check & export" }));
};

describe("accent as text at 4.5:1", () => {
  it("light: #F4A04A on #FFFFFF shows the failing line and the button; the fix reaches 4.5:1 in the same hue family", () => {
    const s = light("#F4A04A");
    const probs = accentTextProblems(s);
    expect(probs).toHaveLength(1);
    expect(probs[0]!.line).toMatch(/^Accent as text: \d\.\d:1, needs 4\.5:1$/);
    openSave(s);
    expect(screen.getByTestId("gs-accent-text-line").textContent).toMatch(/Accent as text: 2\.\d:1, needs 4\.5:1/);
    const fixed = makeAccentReadable(s);
    expect(contrastRatio(fixed.palette.accent, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(fixed.palette.accent, "#fafafa")).toBeGreaterThanOrEqual(4.5);
    expect(hueGap(fixed.palette.accent, "#F4A04A")).toBeLessThanOrEqual(15);
    expect(fixed.palette.paper).toBe("#ffffff");
    expect(fixed.palette.ink).toBe("#111111");
    expect(accentTextProblems(fixed)).toHaveLength(0);
  });

  it("the button applies the fix through the normal apply path and the line goes", () => {
    openSave(light("#F4A04A"));
    fireEvent.click(screen.getByRole("button", { name: "Make it readable" }));
    expect(screen.queryByTestId("gs-accent-text")).toBeNull();
    expect(screen.queryByRole("button", { name: "Make it readable" })).toBeNull();
  });

  it("dark: a dark palette whose accent is too dim for its paper fails and is fixed in the same hue", () => {
    const s = dark("#5a2a10");
    const probs = accentTextProblems(s);
    expect(probs.map((p) => p.mode)).toEqual(["dark"]);
    expect(probs[0]!.line).toMatch(/^Accent as text \(dark\): \d\.\d:1, needs 4\.5:1$/);
    const fixed = makeAccentReadable(s);
    expect(contrastRatio(fixed.dark!.accent, "#151719")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(fixed.dark!.accent, "#1c1f22")).toBeGreaterThanOrEqual(4.5);
    expect(hueGap(fixed.dark!.accent, "#5a2a10")).toBeLessThanOrEqual(15);
    expect(fixed.dark!.paper).toBe("#151719");
    expect(fixed.palette).toEqual(s.palette);
  });

  it("a palette that already passes shows no line and no button", () => {
    const s = light("#8a3a10");
    expect(accentTextProblems(s)).toHaveLength(0);
    openSave(s);
    expect(screen.queryByTestId("gs-accent-text")).toBeNull();
    expect(screen.queryByRole("button", { name: "Make it readable" })).toBeNull();
  });

  it("the fix keeps an explicit on-accent colour readable on the moved accent", () => {
    const s = light("#F4A04A");
    s.palette.onAccent = "#ffffff";
    const fixed = makeAccentReadable(s);
    expect(contrastRatio(fixed.palette.onAccent!, fixed.palette.accent)).toBeGreaterThanOrEqual(4.5);
  });

  it("the contrast table names its accent row as a shapes check at 3:1, in light and dark, apart from the 4.5:1 text line", () => {
    openSave(light("#F4A04A"));
    const rows = screen.getAllByText("Accent on paper (shapes, 3:1)");
    expect(rows).toHaveLength(2);
    expect(rows.map((el) => el.closest("tr")!.firstElementChild!.textContent)).toEqual(["light", "dark"]);
    expect(screen.queryByText("accent/paper")).toBeNull();
  });
});
