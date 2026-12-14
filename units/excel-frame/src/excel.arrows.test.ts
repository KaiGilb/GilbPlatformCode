// silurus's own sheet arrows (the buttons beside its tab strip) are hidden; our Previous and Next sheet stay, and so does the tab strip.
// The real strip is looked at in a real browser (scripts/meter/fileview-b7-checks.mjs); this pins the rule in the viewer's style.
import { describe, expect, it } from "vitest";
import source from "./excel.ts?raw";

describe("the Excel frame's own style", () => {
  it("hides silurus's tab-scroll arrows and leaves the tab strip alone", () => {
    expect(source).toMatch(/\.xlsx-tab-nav\{display:none !important\}/);
    expect(source).not.toMatch(/xlsx-tab-strip\{[^}]*display:none/);
  });
});
