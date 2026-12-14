import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { memoryOf, RESVG_MEMORY_MAX_PAGES } from "./resvg-memory-cap.mjs";
import { makeAppRoot } from "../test/appRoot.mjs";
import { buildFrameEntry, staticBytes, classicWorkerFromModule, lazyFiles, listFrameEntries, STATIC_FILES, workerEntry } from "./vite-plugin-fileview-frames.mjs";

const app = makeAppRoot();
const root = app.root;
afterAll(() => app.remove());

describe("fileview frames plugin", () => {
  it("lists the viewers, and a worker or a test is not a viewer", () => {
    const names = listFrameEntries(root).map((e) => e.viewer);
    expect(names).toContain("markdown");
    expect(names).toContain("pdf");
    expect(names.some((n) => n.includes("worker") || n.includes("test"))).toBe(false);
    expect(workerEntry(root, "markdown")).toMatch(/markdown\.worker\.ts$/);
    expect(workerEntry(root, "pdf")).toBeNull();
  });

  it("lists the PDF cmaps and standard fonts by name, and nothing else (no licence files)", () => {
    const files = [...lazyFiles(root, "pdf").keys()];
    expect(files.length).toBeGreaterThan(100);
    expect(files.every((f) => /\.(bcmap|pfb|ttf)$/.test(f))).toBe(true);
    expect(files).toContain("UniJIS-UTF16-H.bcmap");
    expect(files).toContain("LiberationSans-Regular.ttf");
    expect(files).toContain("FoxitSerif.pfb");
    // The Liberation files come from the vendored 2.1.5 folder (OFL), never from pdfjs-dist's 1.07.4 (GPL).
    const lib = lazyFiles(root, "pdf").get("LiberationSans-Bold.ttf");
    expect(lib).toContain(path.join("vendor", "fonts", "liberation-2.1.5"));
    expect(path.relative(root, lib)).not.toContain("node_modules");
    // The SVG viewer sends no font with `start`: its four faces are lazy (the frame asks for the ones the text needs), from the same vendored folder.
    expect(Object.keys(STATIC_FILES.svg)).toEqual(["resvg.wasm"]);
    const svgFonts = lazyFiles(root, "svg");
    expect([...svgFonts.keys()]).toEqual(["LiberationSans-Bold.ttf", "LiberationSans-BoldItalic.ttf", "LiberationSans-Italic.ttf", "LiberationSans-Regular.ttf"]);
    for (const f of svgFonts.values()) expect(f).toContain(path.join("vendor", "fonts", "liberation-2.1.5"));
    expect(files.every((f) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(f))).toBe(true);
    expect(lazyFiles(root, "markdown").size).toBe(0);
  });

  it("makes PDF.js's worker readable as a classic script (a module worker cannot start in the sealed frame in Chromium)", () => {
    const original = readFileSync(path.join(root, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs"));
    const classic = classicWorkerFromModule(original).toString("utf8");
    expect(classic).not.toMatch(/import\.meta/);
    expect(classic).not.toMatch(/export\s*\{/);
    expect(() => new vm.Script(classic)).not.toThrow();
    expect(classic.length).toBeGreaterThan(original.length - 1000);
  });

  it("refuses a worker that still has module-only syntax after the edit", () => {
    expect(() => classicWorkerFromModule(Buffer.from("export const a = 1; const u = import.meta.env;"))).toThrow();
  });

  it("builds the Markdown worker as a classic script with no export and no import", async () => {
    const code = (await buildFrameEntry(root, workerEntry(root, "markdown"), "production", "iife")).toString("utf8");
    expect(code).not.toMatch(/^\s*export\s/m);
    expect(code).not.toMatch(/\bimport\.meta\b/);
    expect(() => new vm.Script(code)).not.toThrow();
  });

  it("builds each viewer to one self-contained module", async () => {
    for (const e of listFrameEntries(root)) {
      const code = (await buildFrameEntry(root, e.file)).toString("utf8");
      expect(code.length).toBeGreaterThan(20);
    }
  });

  it("builds Word with silurus inside it, but not its wasm or its other files: those are named by a fixed placeholder", async () => {
    const entry = listFrameEntries(root).find((e) => e.viewer === "word");
    expect(entry).toBeTruthy();
    const code = (await buildFrameEntry(root, entry.file)).toString("utf8");
    expect(code).not.toMatch(/data:application\/wasm/);
    expect(code).not.toMatch(/data:text\/javascript;base64/);
    expect(code).toContain("fv-asset/docx_parser_bg.wasm");
    expect(code).not.toMatch(/new URL\([^)]*import\.meta\.url\)/);
    expect(code.length).toBeLessThan(6 * 1024 * 1024);
    expect(code.length).toBeGreaterThan(1024 * 1024);
  }, 120_000);

  it("copies the Word parser's wasm as a file of its own, and nothing else is listed for Word", () => {
    expect(Object.keys(STATIC_FILES.word)).toEqual(["docx_parser_bg.wasm"]);
    expect(STATIC_FILES.word["docx_parser_bg.wasm"]).toBe("node_modules/@silurus/ooxml/dist/docx_parser_bg.wasm");
    expect(workerEntry(root, "word")).toBeNull();
    expect(lazyFiles(root, "word").size).toBe(0);
  });

  it("the SVG viewer's wasm is sent with the memory maximum, and the other wasm files are sent as they are", () => {
    const capped = staticBytes("svg", "resvg.wasm", path.join(root, STATIC_FILES.svg["resvg.wasm"]));
    expect(memoryOf(capped)).toMatchObject({ flag: 1, min: 23, max: RESVG_MEMORY_MAX_PAGES });
    const word = path.join(root, STATIC_FILES.word["docx_parser_bg.wasm"]);
    expect(Buffer.compare(staticBytes("word", "docx_parser_bg.wasm", word), readFileSync(word))).toBe(0);
  });
});
