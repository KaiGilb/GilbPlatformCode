// @vitest-environment node
// A new app is connected to the App Style Studio from the start: the plugin in vite.config.mjs exports the fonts the style names,
// at start and when the style changes. Run on a fresh app folder (no @fontsource of its own), as a taken app is.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { validateStyleSheet } from "@kaigilb/gilbplatformcode-style-runtime";
import { styleAppFonts } from "@kaigilb/gilbplatformcode-style-app-files/vite";

const base = JSON.parse(readFileSync(join(process.cwd(), "public/style.tokens.json"), "utf8")) as { fonts: Record<string, unknown> };
const sheet = (fonts: Record<string, unknown>) => JSON.stringify({ ...base, fonts: { ...base.fonts, ...fonts } });
const font = (family: string) => ({ family, source: "bundled" });

const dir = mkdtempSync(join(tmpdir(), "starter-connected-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("a new app exports the fonts its style names", () => {
  it("the default style is valid and names a sans-looking heading font, so headings do not switch to serif", () => {
    expect(validateStyleSheet(base).ok).toBe(true);
    expect(base.fonts.serif).toEqual({ family: "System Sans", source: "system" });
  });

  it("wires the plugin and the stylesheet", () => {
    expect(readFileSync(join(process.cwd(), "vite.config.mjs"), "utf8")).toContain("styleAppFonts()");
    expect(readFileSync(join(process.cwd(), "index.html"), "utf8")).toContain('href="/fonts.css"');
  });

  it("copies Caveat and Abril Fatface at start, and swaps to Inter when the style changes", async () => {
    writeFileSync(join(dir, "package.json"), "{}\n");
    mkdirSync(join(dir, "public"), { recursive: true });
    const tokens = join(dir, "public/style.tokens.json");
    writeFileSync(tokens, sheet({ sans: font("Caveat"), serif: font("Abril Fatface") }));

    const plugin = styleAppFonts();
    plugin.configResolved({ root: dir });
    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    plugin.configureServer({ watcher });
    await plugin.buildStart();

    const files = (slug: string) => readdirSync(join(dir, "public/fonts", slug));
    expect(files("caveat").some((f) => f.endsWith(".woff2"))).toBe(true);
    expect(files("abril-fatface").some((f) => f.endsWith(".woff2"))).toBe(true);
    const css = readFileSync(join(dir, "public/fonts.css"), "utf8");
    expect(css).toContain("/fonts/caveat/");
    expect(css).toContain("/fonts/abril-fatface/");
    expect(css).not.toContain("/fonts/inter/");

    writeFileSync(tokens, sheet({ sans: font("Inter"), serif: undefined }));
    watcher.emit("change", tokens);
    // The plugin copies Inter first and removes the old folders afterwards, so wait for the whole after-state.
    await vi.waitFor(
      () => {
        expect(existsSync(join(dir, "public/fonts/inter"))).toBe(true);
        expect(files("inter").some((f) => f.endsWith(".woff2"))).toBe(true);
        expect(existsSync(join(dir, "public/fonts/caveat"))).toBe(false);
        expect(existsSync(join(dir, "public/fonts/abril-fatface"))).toBe(false);
        const after = readFileSync(join(dir, "public/fonts.css"), "utf8");
        expect(after).toContain("/fonts/inter/");
        expect(after).not.toContain("caveat");
        expect(after).not.toContain("abril");
      },
      { timeout: 10000, interval: 50 },
    );
  }, 20000);
});
