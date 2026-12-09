import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as unit from "./index.mjs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { bin: Record<string, string>; peerDependencies: Record<string, string>; dependencies?: Record<string, string>; exports: Record<string, unknown> };

describe("exports", () => {
  it("exports exactly the documented API", () => {
    expect(Object.keys(unit).sort()).toEqual(["MANIFEST", "MARKER", "createStudioSaveMiddleware", "exportFonts", "fontsourceSlug", "rewriteFontCss", "writeStyleFiles"]);
  });
  it("names the bin and it exists", () => {
    expect(pkg.bin).toEqual({ "style-app-fonts": "./bin/style-app-fonts.mjs" });
    expect(existsSync(new URL("../bin/style-app-fonts.mjs", import.meta.url))).toBe(true);
  });
  it("has style-runtime as its only peer, and only @fontsource packages as dependencies", () => {
    expect(Object.keys(pkg.peerDependencies)).toEqual(["@kaigilb/gilbplatformcode-style-runtime"]);
    expect(Object.keys(pkg.dependencies ?? {}).every((n) => n.startsWith("@fontsource/"))).toBe(true);
  });
  it("brings exactly the @fontsource packages style-studio lists, so the two cannot drift", () => {
    const studio = JSON.parse(readFileSync(new URL("../../style-studio/package.json", import.meta.url), "utf8")) as { dependencies: Record<string, string> };
    const fonts = (d: Record<string, string>) => Object.entries(d).filter(([n]) => n.startsWith("@fontsource/")).sort(([a], [b]) => (a < b ? -1 : 1));
    expect(fonts(pkg.dependencies ?? {}).length).toBeGreaterThan(40);
    expect(fonts(pkg.dependencies ?? {})).toEqual(fonts(studio.dependencies));
  });
  it("has the ./vite subpath, whose exports are styleAppFonts and stylePlacePicker", async () => {
    expect(Object.keys(pkg.exports)).toEqual([".", "./vite"]);
    expect(Object.keys(await import("./vite.mjs")).sort()).toEqual(["styleAppFonts", "stylePlacePicker"]);
  });
});
