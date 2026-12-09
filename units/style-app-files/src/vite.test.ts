// @vitest-environment node
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, installFont, makeApp, sheetWith } from "./fixtures";
import { styleAppFonts } from "./vite.mjs";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const write = (app: string, sheet: unknown) => writeFileSync(path.join(app, "public/style.tokens.json"), typeof sheet === "string" ? sheet : JSON.stringify(sheet));
const sans = (family: string) => sheetWith({ sans: { family, source: "bundled" } });

describe("styleAppFonts", () => {
  it("exports the sheet's fonts at buildStart and always leaves a fonts.css", async () => {
    const app = makeApp();
    installFont(app, "inter");
    write(app, sans("Inter"));
    const p = styleAppFonts();
    p.configResolved({ root: app });
    await p.buildStart();
    expect(existsSync(path.join(app, "public/fonts/inter"))).toBe(true);
    expect(readFileSync(path.join(app, "public/fonts.css"), "utf8")).toContain("/fonts/inter/");
  });

  it("exports again when the watched sheet changes, and only for that file", async () => {
    const app = makeApp();
    installFont(app, "inter");
    installFont(app, "lora");
    write(app, sans("Inter"));
    const p = styleAppFonts();
    p.configResolved({ root: app });
    const watcher = Object.assign(new EventEmitter(), { add: vi.fn() });
    p.configureServer({ watcher });
    expect(watcher.add).toHaveBeenCalledWith(path.join(app, "public/style.tokens.json"));
    await p.buildStart();
    write(app, sans("Lora"));
    watcher.emit("change", path.join(app, "public/other.json"));
    await new Promise((r) => setTimeout(r, 100));
    expect(existsSync(path.join(app, "public/fonts/inter"))).toBe(true);
    watcher.emit("change", path.join(app, "public/style.tokens.json"));
    await vi.waitFor(() => expect(existsSync(path.join(app, "public/fonts/lora"))).toBe(true));
    expect(existsSync(path.join(app, "public/fonts/inter"))).toBe(false);
  });

  it("warns, and does not throw, for a sheet that does not parse or is missing", async () => {
    const app = makeApp();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const p = styleAppFonts();
    p.configResolved({ root: app });
    await expect(p.buildStart()).resolves.toBeUndefined();
    write(app, "{ not json");
    await expect(p.buildStart()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("finds a font in this package when the app does not have it", async () => {
    const app = makeApp();
    write(app, sans("Caveat"));
    const p = styleAppFonts();
    p.configResolved({ root: app });
    await p.buildStart();
    expect(existsSync(path.join(app, "public/fonts/caveat"))).toBe(true);
  });
});
