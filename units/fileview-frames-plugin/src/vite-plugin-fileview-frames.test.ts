// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error: a plain .mjs test helper, no types
import { makeAppRoot } from "../test/appRoot.mjs";
import { buildFrameEntry, fileviewFrames, listFrameEntries } from "./vite-plugin-fileview-frames.mjs";

const app = makeAppRoot();
const root: string = app.root;
const scratch = path.join(root, "scratch");
afterAll(() => app.remove());

describe("fileviewFrames", () => {
  it("finds the markdown entry and no test file", () => {
    const names = listFrameEntries(root).map((e: { viewer: string }) => e.viewer);
    expect(names).toContain("markdown");
    expect(names).toContain("word");
    expect(names).toContain("excel");
    expect(names).toContain("powerpoint");
    expect(names).toContain("svg");
    // A part of a viewer (its worker, its renderer file) or a test is not a viewer.
    expect(names.some((n: string) => n.includes(".") || n.includes("worker") || n.includes("resvg"))).toBe(false);
    expect(names.some((n: string) => n.includes("test"))).toBe(false);
  });

  it("bundles an entry, even one with a dynamic import, to one self-contained module", async () => {
    mkdirSync(scratch, { recursive: true });
    writeFileSync(path.join(scratch, "b.ts"), "export const v = 'inner';\n");
    writeFileSync(path.join(scratch, "a.ts"), "export default async function () { return (await import('./b')).v; }\n");
    const bytes: Buffer = await buildFrameEntry(root, path.join(scratch, "a.ts"));
    const text = bytes.toString("utf8");
    expect(text).toContain("inner");
    expect(text).not.toMatch(/\bfrom\s*["']\.\//);
    expect(text).toMatch(/export\s*\{/);
  }, 60_000);

  it("emits one hashed asset and lists it in the virtual module (build)", async () => {
    const saved = process.env.VITEST;
    delete process.env.VITEST;
    try {
      const plugin = fileviewFrames();
      plugin.config({}, { command: "build" });
      plugin.configResolved({ root, base: "/app/" });
      const emitted: Array<{ type: string; fileName: string; source: Buffer }> = [];
      await plugin.buildStart.call({ emitFile: (f: (typeof emitted)[number]) => void emitted.push(f) });
      // Every viewer's module, its worker, its static files and its lazy files are emitted under hashed names.
      expect(emitted.length).toBeGreaterThan(1);
      const md = emitted.find((f) => /^assets\/fileview-markdown-[0-9a-f]{10}\.js$/.test(f.fileName))!;
      expect(md).toBeTruthy();
      const sha = createHash("sha256").update(md.source).digest("hex");
      expect(md.fileName).toBe(`assets/fileview-markdown-${sha.slice(0, 10)}.js`);
      const code = (await plugin.load("\0virtual:fileview-frames")) as string;
      const frames = JSON.parse(code.replace(/^export const FRAMES = /, "").replace(/;$/, ""));
      expect(frames.markdown.js).toEqual({ url: `/app/${md.fileName}`, sha256: sha });
      expect(Object.keys(frames.markdown.assets)).toEqual(["worker"]);
      expect(frames.markdown.lazy).toBeNull();
      expect(frames.pdf.lazy.url).toMatch(/^\/app\/assets\/fileview-pdf-lazy-/);
      expect(Object.keys(frames.word.assets)).toEqual(["docx_parser_bg.wasm"]);
      expect(frames.word.assets["docx_parser_bg.wasm"].url).toMatch(/^\/app\/assets\/fileview-word-docx_parser_bg-[0-9a-f]{10}\.wasm$/);
      expect(frames.word.js.url).toMatch(/^\/app\/assets\/fileview-word-[0-9a-f]{10}\.js$/);
      expect(frames.word.lazy).toBeNull();
      for (const [kind, wasm] of [["excel", "xlsx_parser_bg"], ["powerpoint", "pptx_parser_bg"]] as [string, string][]) {
        expect(Object.keys(frames[kind].assets)).toEqual([`${wasm}.wasm`]);
        expect(frames[kind].assets[`${wasm}.wasm`].url).toMatch(new RegExp(`^/app/assets/fileview-${kind}-${wasm}-[0-9a-f]{10}\\.wasm$`));
        expect(frames[kind].js.url).toMatch(new RegExp(`^/app/assets/fileview-${kind}-[0-9a-f]{10}\\.js$`));
        expect(frames[kind].lazy).toBeNull();
      }
      // The SVG viewer: its worker and resvg's wasm are fetched when an SVG opens; the four fonts only when the frame asks (lazy); the licence file is only shipped, never fetched.
      expect(Object.keys(frames.svg.assets).sort()).toEqual(["resvg.wasm", "worker"]);
      expect(frames.svg.lazy.url).toMatch(/^\/app\/assets\/fileview-svg-lazy-[0-9a-f]{10}\.json$/);
      expect(frames.svg.assets["resvg.wasm"].url).toMatch(/^\/app\/assets\/fileview-svg-resvg-[0-9a-f]{10}\.wasm$/);
      const licence = emitted.find((f) => f.fileName === "assets/fileview-svg-LICENSE.txt")!;
      expect(licence).toBeTruthy();
      const text = licence.source.toString("utf8");
      expect(text).toContain("https://github.com/linebender/resvg");
      expect(text).toContain("Mozilla Public License Version 2.0");
      expect(text).toContain("SIL OPEN FONT LICENSE Version 1.1");
      expect(text).not.toContain("LIBERATION font software");
      // The PDF viewer ships a notice too (OFL for Liberation, BSD for the Foxit fonts), and its Liberation files are the vendored 2.1.5 ones.
      const pdfNotice = emitted.find((f) => f.fileName === "assets/fileview-pdf-LICENSE.txt")!.source.toString("utf8");
      expect(pdfNotice).toContain("SIL OPEN FONT LICENSE Version 1.1");
      expect(pdfNotice).toContain("PDFium Authors");
      const vendored = createHash("sha256").update(readFileSync(path.join(root, "vendor/fonts/liberation-2.1.5/LiberationSans-Regular.ttf"))).digest("hex");
      expect(emitted.some((f) => f.fileName === `assets/fileview-svg-LiberationSans-Regular-${vendored.slice(0, 10)}.ttf`)).toBe(true);
      expect(JSON.stringify(frames)).not.toContain("LICENSE");
    } finally {
      if (saved !== undefined) process.env.VITEST = saved;
    }
  }, 60_000);

  it("gives dummy urls and builds nothing under vitest", async () => {
    const plugin = fileviewFrames();
    plugin.config({}, { command: "build" });
    plugin.configResolved({ root, base: "/app/" });
    const emitted: unknown[] = [];
    await plugin.buildStart.call({ emitFile: (f: unknown) => void emitted.push(f) });
    expect(emitted).toEqual([]);
    const code = (await plugin.load("\0virtual:fileview-frames")) as string;
    expect(code).toContain('"url":"/app/@fileview/markdown.js"');
    expect(code).toContain('"sha256":null');
  });
});
