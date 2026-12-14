// New in this unit: the plugin's own type (written out, so Vite is not needed to read it) is assignable to Vite's Plugin, and the options and the frames plugin's callback are typed.
import { describe, expect, it } from "vitest";
import type { Plugin } from "vite";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";
import { licencesPlugin, noteBrowserFiles, type LicencesOptions } from "./index.mjs";

describe("types", () => {
  it("licencesPlugin() is a Vite Plugin, with and without options", () => {
    const plain: Plugin = licencesPlugin();
    const options: LicencesOptions = { firstParty: /^my-/ };
    const full: Plugin = licencesPlugin(options);
    expect(plain.name).toBe("licences");
    expect(full.name).toBe("licences");
  });
  it("noteBrowserFiles is what the frames plugin's onBrowserFiles option takes", () => {
    const plugin: Plugin = fileviewFrames({ onBrowserFiles: noteBrowserFiles });
    expect(plugin.name).toBe("fileview-frames");
  });
});
