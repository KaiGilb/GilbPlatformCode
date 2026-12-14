// @vitest-environment node
// A frame's code must not carry React (nor the sealed-frame entry's virtual module): built the way the plugin builds a
// viewer (`buildFrameEntry`), the Markdown viewer and its worker come out as one file each, with none of React in them.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const unit = fileURLToPath(new URL("..", import.meta.url));
const pluginFile = createRequire(import.meta.url).resolve("@kaigilb/gilbplatformcode-fileview-frames-plugin/plugin");
const { buildFrameEntry } = (await import(pathToFileURL(pluginFile).href)) as {
  buildFrameEntry: (root: string, entry: string, mode?: string, format?: string) => Promise<Buffer>;
};
const FORBIDDEN = ["react.production", "react.transitional.element", "__SECRET_INTERNALS", "useState", "virtual:fileview-frames"];

describe("the viewer's bundle", () => {
  it("builds markdown.ts to one file with no React and no virtual module", async () => {
    const code = (await buildFrameEntry(unit, path.join(unit, "src/markdown.ts"))).toString("utf8");
    expect(code.length).toBeGreaterThan(5_000);
    expect(code.length).toBeLessThan(60_000);
    for (const word of FORBIDDEN) expect(code.includes(word), word).toBe(false);
  }, 30_000);
  it("builds markdown.worker.ts to one classic script with no React", async () => {
    const code = (await buildFrameEntry(unit, path.join(unit, "src/markdown.worker.ts"), "production", "iife")).toString("utf8");
    expect(code.length).toBeGreaterThan(5_000);
    for (const word of FORBIDDEN) expect(code.includes(word), word).toBe(false);
  }, 30_000);
});
