// Each build setting this app needs is pinned here (RuleGhsEntryPoints): the six frame entries and the two workers, the licences wiring,
// Tailwind, the JSX setting for dev, and the two ports.
// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import makeConfig from "../vite.config";

const source = readFileSync("vite.config.ts", "utf8");
const run = (mode: string) => (makeConfig as unknown as (e: { mode: string; command: string }) => { server: { port: number; strictPort: boolean }; preview: { port: number; strictPort: boolean }; plugins: { name?: string }[]; oxc: unknown; esbuild: unknown }) ({ mode, command: "serve" });

describe("vite.config.ts", () => {
  it("names the six viewers and the two workers", () => {
    for (const v of ["word", "excel", "powerpoint", "markdown", "pdf", "svg"]) expect(source).toMatch(new RegExp(`\\b${v}: frame\\("${v}-frame", "${v}\\.ts"\\)`));
    expect(source).toMatch(/markdown: frame\("markdown-frame", "markdown\.worker\.ts"\)/);
    expect(source).toMatch(/svg: frame\("svg-frame", "svg\.worker\.ts"\)/);
  });
  it("hands the frames plugin's file list to the licences plugin, and runs both", () => {
    expect(source).toContain("onBrowserFiles: noteBrowserFiles");
    expect(source).toContain("licencesPlugin()");
    const names = run("fake").plugins.flat().map((p) => p.name);
    expect(names).toContain("fileview-frames");
  });
  it("runs Tailwind and the automatic JSX runtime", () => {
    expect(source).toContain("tailwindcss()");
    expect(run("fake").esbuild).toEqual({ jsx: "automatic" });
    expect(run("fake").oxc).toEqual({ jsx: { runtime: "automatic" } });
  });
  it("pins dev:fake to 5283 and dev:live to 5251, each strict, and the preview likewise", () => {
    for (const [mode, port] of [["fake", 5283], ["live", 5251]] as const) {
      const c = run(mode);
      expect(c.server).toMatchObject({ port, strictPort: true });
      expect(c.preview).toMatchObject({ port, strictPort: true });
    }
  });
});
