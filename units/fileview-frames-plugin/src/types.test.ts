// New in this unit: the plugin's own type (written out, so Vite is not needed to read it) is assignable to Vite's Plugin, and the options are typed.
import { describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { fileviewFrames, type FileviewFramesOptions } from "./index.mjs";

describe("types", () => {
  it("fileviewFrames() is a Vite Plugin, with and without options", () => {
    const plain: Plugin = fileviewFrames();
    const options: FileviewFramesOptions = { framesDir: "a", entries: { x: "/x.ts" }, workers: { x: "/w.ts" }, fontsDir: "f/", onBrowserFiles: (files) => files.length };
    const full: Plugin = fileviewFrames(options);
    expect(plain.name).toBe("fileview-frames");
    expect(full.name).toBe("fileview-frames");
  });
});
