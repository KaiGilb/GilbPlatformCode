// New in this unit: each option of fileviewFrames and of the functions it reaches, with and without; no options = the app's behaviour; the build settings pinned.
import { createHash } from "node:crypto";
import { appendFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { makeAppRoot, unitDir } from "../test/appRoot.mjs";
import { fileviewFrames, buildFrameEntry, classicWorkerFromModule, FRAMES_DIR, lazyFiles, listFrameEntries, noticeFiles, NOTICE_FILES, staticBytes, STATIC_FILES, workerEntry } from "./vite-plugin-fileview-frames.mjs";
import { capMemory, memoryOf, RESVG_MEMORY_MAX_PAGES } from "./resvg-memory-cap.mjs";
import * as entry from "./index.mjs";

const app = makeAppRoot();
const root = app.root;
const frames = path.join(unitDir, "test/fixtures/frames");
afterAll(() => app.remove());
beforeEach(() => {
  rmSync(path.join(root, "alt"), { recursive: true, force: true });
});

const sha = (b) => createHash("sha256").update(b).digest("hex");
const parse = (code) => JSON.parse(code.replace(/^export const FRAMES = /, "").replace(/;$/, ""));
const VIRTUAL = "\0virtual:fileview-frames";

/** The plugin as Vite calls it: in a real production build (VITEST is taken away for the call). */
async function build(options) {
  const saved = process.env.VITEST;
  delete process.env.VITEST;
  try {
    const plugin = fileviewFrames(options);
    plugin.config({}, { command: "build" });
    plugin.configResolved({ root, base: "/b/" });
    const emitted = [];
    await plugin.buildStart.call({ emitFile: (f) => void emitted.push(f) });
    return { emitted, frames: parse(await plugin.load(VIRTUAL)) };
  } finally {
    if (saved !== undefined) process.env.VITEST = saved;
  }
}

/** The plugin as the dev server and the tests see it: dummy addresses, nothing built. */
async function dev(options) {
  const plugin = fileviewFrames(options);
  plugin.config({}, { command: "build" });
  plugin.configResolved({ root, base: "/b/" });
  const code = await plugin.load(VIRTUAL);
  return { code, frames: parse(code) };
}

const altFrames = (...names) => {
  mkdirSync(path.join(root, "alt/frames"), { recursive: true });
  for (const n of names) cpSync(path.join(frames, n), path.join(root, "alt/frames", n));
};

describe("no options is the app's behaviour", () => {
  it("looks in src/fileview-frames and vendor/fonts/liberation-2.1.5/, and the defaults are those", () => {
    expect(FRAMES_DIR).toBe("src/fileview-frames");
    expect(listFrameEntries(root).map((e) => e.viewer)).toEqual(["excel", "markdown", "pdf", "powerpoint", "svg", "word"]);
    expect(listFrameEntries(root)).toEqual(listFrameEntries(root, "src/fileview-frames", null));
    expect(workerEntry(root, "markdown")).toBe(workerEntry(root, "markdown", "src/fileview-frames", null));
    expect(workerEntry(root, "markdown")).toBe(path.join(root, "src/fileview-frames/markdown.worker.ts"));
    expect([...lazyFiles(root, "svg").entries()]).toEqual([...lazyFiles(root, "svg", "vendor/fonts/liberation-2.1.5/").entries()]);
    expect(noticeFiles()).toEqual(NOTICE_FILES);
  });

  it("fileviewFrames(), fileviewFrames({}) and the defaults written out give the same virtual module, in dev and in a build", async () => {
    const written = { framesDir: "src/fileview-frames", entries: undefined, workers: undefined, fontsDir: "vendor/fonts/liberation-2.1.5/", onBrowserFiles: undefined };
    const a = await dev();
    expect((await dev({})).code).toBe(a.code);
    expect((await dev(written)).code).toBe(a.code);
    expect(a.code.startsWith("export const FRAMES = {")).toBe(true);
    expect(Object.keys(a.frames)).toEqual(["excel", "markdown", "pdf", "powerpoint", "svg", "word"]);
    for (const f of Object.values(a.frames)) expect(Object.keys(f)).toEqual(["js", "assets", "lazy"]);
    const b = await build();
    const c = await build(written);
    expect(JSON.stringify(c.frames)).toBe(JSON.stringify(b.frames));
    expect(c.emitted.map((f) => f.fileName)).toEqual(b.emitted.map((f) => f.fileName));
    expect(b.emitted.length).toBeGreaterThan(20);
  }, 120_000);

  it("ships the PDF worker as a classic script, and every file under a name with the first 10 hex of its own sha256", async () => {
    const { emitted, frames: f } = await build();
    const worker = emitted.find((e) => /^assets\/fileview-pdf-worker-[0-9a-f]{10}\.js$/.test(e.fileName));
    expect(worker).toBeTruthy();
    const text = Buffer.from(worker.source).toString("utf8");
    expect(text).not.toMatch(/import\.meta/);
    expect(text).not.toMatch(/export\s*\{/);
    expect(f.pdf.assets.worker.sha256).toBe(sha(worker.source));
    for (const e of emitted) {
      const m = /-([0-9a-f]{10})\.[a-z]+$/.exec(e.fileName);
      if (m) expect(sha(e.source).startsWith(m[1])).toBe(true);
    }
    for (const rec of Object.values(f)) for (const a of [rec.js, ...Object.values(rec.assets), ...(rec.lazy ? [rec.lazy] : [])]) expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
  }, 60_000);

  it("staticBytes turns only the file named worker into a classic script", () => {
    const pdfWorker = path.join(root, STATIC_FILES.pdf.worker);
    const out = staticBytes("pdf", "worker", pdfWorker).toString("utf8");
    expect(out).not.toMatch(/import\.meta/);
    expect(Buffer.compare(staticBytes("pdf", "worker", pdfWorker), classicWorkerFromModule(readFileSync(pdfWorker)))).toBe(0);
    expect(Buffer.compare(staticBytes("pdf", "jbig2.wasm", path.join(root, STATIC_FILES.pdf["jbig2.wasm"])), readFileSync(path.join(root, STATIC_FILES.pdf["jbig2.wasm"])))).toBe(0);
  });
});

describe("framesDir", () => {
  it("looks for viewers and workers in the folder given, relative to the root, and not in the default folder", async () => {
    altFrames("markdown.ts", "markdown.worker.ts", "svg.ts");
    expect(listFrameEntries(root, "alt/frames").map((e) => e.viewer)).toEqual(["markdown", "svg"]);
    expect(listFrameEntries(root, "alt/frames")[0].file).toBe(path.join(root, "alt/frames/markdown.ts"));
    expect(workerEntry(root, "markdown", "alt/frames")).toBe(path.join(root, "alt/frames/markdown.worker.ts"));
    expect(workerEntry(root, "svg", "alt/frames")).toBeNull();
    expect(listFrameEntries(root, "alt/none")).toEqual([]);
    const d = await dev({ framesDir: "alt/frames" });
    expect(Object.keys(d.frames)).toEqual(["markdown", "svg"]);
    expect(Object.keys(d.frames.markdown.assets)).toEqual(["worker"]);
    const b = await build({ framesDir: "alt/frames" });
    expect(Object.keys(b.frames)).toEqual(["markdown", "svg"]);
    expect(b.emitted.some((e) => /fileview-excel-/.test(e.fileName))).toBe(false);
  }, 60_000);
});

describe("entries and workers", () => {
  const entries = () => ({ zed: path.join(frames, "markdown.ts"), alpha: path.join(frames, "pdf.ts") });

  it("entries are used instead of scanning, sorted by viewer name", () => {
    expect(listFrameEntries(root, "src/fileview-frames", entries())).toEqual([
      { viewer: "alpha", file: path.join(frames, "pdf.ts") },
      { viewer: "zed", file: path.join(frames, "markdown.ts") },
    ]);
  });

  it("builds the viewers named, from where they are, even outside the root, and finds none of the folder's own", async () => {
    const d = await dev({ entries: entries() });
    expect(Object.keys(d.frames)).toEqual(["alpha", "zed"]);
    expect(d.frames.zed.js).toEqual({ url: "/b/@fileview/zed.js", sha256: null });
    const b = await build({ entries: entries() });
    expect(Object.keys(b.frames)).toEqual(["alpha", "zed"]);
    const js = b.emitted.find((e) => e.fileName === b.frames.zed.js.url.slice(3));
    expect(js).toBeTruthy();
    expect(b.frames.zed.js.sha256).toBe(sha(js.source));
    expect(b.frames.zed.assets).toEqual({});
    expect(b.frames.zed.lazy).toBeNull();
  }, 60_000);

  it("workers are used instead of looking for <viewer>.worker.ts; a name it does not hold has none", async () => {
    const workers = { zed: path.join(frames, "svg.worker.ts") };
    expect(workerEntry(root, "zed", "src/fileview-frames", workers)).toBe(path.join(frames, "svg.worker.ts"));
    expect(workerEntry(root, "markdown", "src/fileview-frames", workers)).toBeNull();
    expect(workerEntry(root, "constructor", "src/fileview-frames", workers)).toBeNull();
    expect(workerEntry(root, "markdown", "src/fileview-frames", {})).toBeNull();
    const b = await build({ entries: entries(), workers });
    expect(Object.keys(b.frames.zed.assets)).toEqual(["worker"]);
    expect(b.frames.alpha.assets).toEqual({});
    const code = Buffer.from(b.emitted.find((e) => e.fileName === b.frames.zed.assets.worker.url.slice(3)).source).toString("utf8");
    expect(code).toMatch(/worker:.svg./);
  }, 60_000);

  it("entries without workers: the folder is still looked in for a worker", async () => {
    const d = await dev({ entries: { markdown: path.join(frames, "markdown.ts") } });
    expect(Object.keys(d.frames.markdown.assets)).toEqual(["worker"]);
    const e = await dev({ entries: { markdown: path.join(frames, "markdown.ts") }, framesDir: "alt/none" });
    expect(e.frames.markdown.assets).toEqual({});
  });
});

describe("fontsDir", () => {
  const fonts = () => {
    cpSync(path.join(unitDir, "test/fixtures/fonts"), path.join(root, "alt/fonts"), { recursive: true });
    appendFileSync(path.join(root, "alt/fonts/LiberationSans-Regular.ttf"), Buffer.from([1, 2, 3]));
    appendFileSync(path.join(root, "alt/fonts/LICENSE"), "\nALT-FONTS-LICENCE-MARKER\n");
  };

  it("reads the Liberation files from the folder given, with or without the closing slash, for the SVG and the PDF viewer", () => {
    fonts();
    for (const dir of ["alt/fonts", "alt/fonts/"]) {
      const svg = lazyFiles(root, "svg", dir);
      expect([...svg.keys()]).toEqual(["LiberationSans-Bold.ttf", "LiberationSans-BoldItalic.ttf", "LiberationSans-Italic.ttf", "LiberationSans-Regular.ttf"]);
      for (const f of svg.values()) expect(f).toContain(path.join("alt", "fonts"));
      expect(lazyFiles(root, "pdf", dir).get("LiberationSans-Bold.ttf")).toBe(path.join(root, "alt/fonts/LiberationSans-Bold.ttf"));
    }
    expect(lazyFiles(root, "svg", "alt/none").size).toBe(0);
  });

  it("a build ships those files, and their licence, and not the default folder's", async () => {
    fonts();
    const own = await build();
    const alt = await build({ fontsDir: "alt/fonts" });
    const regular = sha(readFileSync(path.join(root, "alt/fonts/LiberationSans-Regular.ttf")));
    expect(alt.emitted.some((e) => e.fileName === `assets/fileview-svg-LiberationSans-Regular-${regular.slice(0, 10)}.ttf`)).toBe(true);
    expect(own.emitted.some((e) => e.fileName === `assets/fileview-svg-LiberationSans-Regular-${regular.slice(0, 10)}.ttf`)).toBe(false);
    const licence = (r) => Buffer.from(r.emitted.find((e) => e.fileName === "assets/fileview-svg-LICENSE.txt").source).toString("utf8");
    expect(licence(alt)).toContain("ALT-FONTS-LICENCE-MARKER");
    expect(licence(own)).not.toContain("ALT-FONTS-LICENCE-MARKER");
    expect(Buffer.from(alt.emitted.find((e) => e.fileName === "assets/fileview-pdf-LICENSE.txt").source).toString("utf8")).toContain("ALT-FONTS-LICENCE-MARKER");
  }, 120_000);
});

describe("the dev server", () => {
  const answer = async (middleware, url) => {
    const res = { headers: {}, statusCode: 200, body: null, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
    let nextCalled = false;
    await middleware({ url }, res, () => { nextCalled = true; });
    return { res, nextCalled };
  };
  const serve = (options) => {
    const plugin = fileviewFrames(options);
    plugin.config({}, { command: "serve" });
    plugin.configResolved({ root, base: "/b/" });
    const handlers = {};
    let middleware;
    plugin.configureServer({ watcher: { on: (ev, fn) => void (handlers[ev] = fn) }, middlewares: { use: (fn) => void (middleware = fn) } });
    return { handlers, ask: (url) => answer(middleware, url) };
  };

  it("serves the viewer of the framesDir, builds it once, and builds it again after a change inside that folder", async () => {
    altFrames("markdown.ts");
    const file = path.join(root, "alt/frames/markdown.ts");
    const s = serve({ framesDir: "alt/frames" });
    const first = Buffer.from((await s.ask("/b/@fileview/markdown.js")).res.body).toString("utf8");
    expect(first).toContain("markdown");
    writeFileSync(file, 'export const viewer: string = "changed-viewer";\n');
    expect(Buffer.from((await s.ask("/b/@fileview/markdown.js")).res.body).toString("utf8")).toBe(first);
    s.handlers.change(file);
    expect(Buffer.from((await s.ask("/b/@fileview/markdown.js")).res.body).toString("utf8")).toContain("changed-viewer");
    expect((await s.ask("/b/@fileview/svg.js")).res.statusCode).toBe(404);
  }, 60_000);

  it("a change outside the folder clears nothing", async () => {
    altFrames("markdown.ts");
    const file = path.join(root, "alt/frames/markdown.ts");
    const s = serve({ framesDir: "alt/frames" });
    const first = Buffer.from((await s.ask("/b/@fileview/markdown.js")).res.body).toString("utf8");
    writeFileSync(file, 'export const viewer: string = "changed-viewer";\n');
    s.handlers.change(path.join(root, "src/fileview-frames/markdown.ts"));
    expect(Buffer.from((await s.ask("/b/@fileview/markdown.js")).res.body).toString("utf8")).toBe(first);
  }, 60_000);

  it("serves a lazy font from the fontsDir given", async () => {
    cpSync(path.join(unitDir, "test/fixtures/fonts"), path.join(root, "alt/fonts"), { recursive: true });
    appendFileSync(path.join(root, "alt/fonts/LiberationSans-Regular.ttf"), Buffer.from([9, 9, 9]));
    const url = "/b/@fileview/svg/lazy/LiberationSans-Regular.ttf";
    const alt = (await serve({ fontsDir: "alt/fonts" }).ask(url)).res.body;
    expect(Buffer.compare(alt, readFileSync(path.join(root, "alt/fonts/LiberationSans-Regular.ttf")))).toBe(0);
    expect(Buffer.compare((await serve().ask(url)).res.body, alt)).not.toBe(0);
    expect((await serve({ fontsDir: "alt/none" }).ask(url)).res.statusCode).toBe(404);
  });

  it("lists the lazy fonts of the SVG viewer only when the fontsDir has them", async () => {
    expect((await dev()).frames.svg.lazy).toEqual({ url: "/b/@fileview/svg/lazy.json", sha256: null });
    expect((await dev({ fontsDir: "alt/none" })).frames.svg.lazy).toBeNull();
    const s = serve({ fontsDir: "alt/none" });
    expect(JSON.parse((await s.ask("/b/@fileview/svg/lazy.json")).res.body)).toEqual({});
    expect(JSON.parse((await serve().ask("/b/@fileview/svg/lazy.json")).res.body)["LiberationSans-Bold.ttf"].url).toBe("/b/@fileview/svg/lazy/LiberationSans-Bold.ttf");
  }, 60_000);
});

describe("onBrowserFiles", () => {
  it("a production build calls it with each viewer's module ids and with its copied files and folders", async () => {
    mkdirSync(path.join(root, "alt"), { recursive: true });
    const calls = [];
    await build({ onBrowserFiles: (files) => void calls.push(files) });
    const flat = calls.flat();
    expect(calls.length).toBeGreaterThanOrEqual(6 * 2);
    expect(flat.some((f) => f.endsWith("src/fileview-frames/markdown.ts"))).toBe(true);
    expect(flat.some((f) => f.endsWith("src/fileview-frames/markdown.worker.ts"))).toBe(true);
    expect(flat.some((f) => f.includes("@silurus/ooxml"))).toBe(true);
    expect(flat).toContain("node_modules/@resvg/resvg-wasm/index_bg.wasm");
    expect(flat).toContain("node_modules/pdfjs-dist/cmaps/");
    expect(flat).toContain("vendor/fonts/liberation-2.1.5/");
  }, 60_000);

  it("names the fontsDir it was given, among the folders", async () => {
    const calls = [];
    await build({ fontsDir: "vendor/fonts/liberation-2.1.5", onBrowserFiles: (files) => void calls.push(files) });
    expect(calls.flat()).toContain("vendor/fonts/liberation-2.1.5/");
  }, 60_000);

  it("is never called in development, and buildFrameEntry calls it once for a production build", async () => {
    const calls = [];
    const file = path.join(frames, "markdown.ts");
    await buildFrameEntry(root, file, "development", "es", (f) => void calls.push(f));
    expect(calls).toEqual([]);
    await buildFrameEntry(root, file, "production", "es", (f) => void calls.push(f));
    expect(calls.length).toBe(1);
    expect(calls[0].some((f) => f.endsWith("markdown.ts"))).toBe(true);
  });

  it("without it nothing is noted and nothing fails", async () => {
    const b = await build();
    expect(b.emitted.length).toBeGreaterThan(20);
    await expect(buildFrameEntry(root, path.join(frames, "markdown.ts"), "production")).resolves.toBeInstanceOf(Buffer);
    expect(fileviewFrames({ onBrowserFiles: undefined }).name).toBe("fileview-frames");
  }, 60_000);
});

describe("the build settings (RuleGhsBuildSettings)", () => {
  const source = readFileSync(path.join(unitDir, "src/vite-plugin-fileview-frames.mjs"), "utf8");

  it("code splitting is off, and an entry with a dynamic import still comes out as one file", async () => {
    expect(source).toMatch(/rolldownOptions:\s*\{\s*output:\s*\{\s*codeSplitting:\s*false\s*\}\s*\}/);
    const dir = path.join(root, "alt/split");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "b.ts"), "export const v = 'inner-code';\n");
    writeFileSync(path.join(dir, "a.ts"), "export default async function () { return (await import('./b')).v; }\n");
    const text = (await buildFrameEntry(root, path.join(dir, "a.ts"))).toString("utf8");
    expect(text).toContain("inner-code");
  });

  it("resvg's memory maximum is 14336 pages, and the wasm that is shipped has it", () => {
    expect(RESVG_MEMORY_MAX_PAGES).toBe(14336);
    expect(RESVG_MEMORY_MAX_PAGES * 64).toBe(896 * 1024);
    const wasm = path.join(root, STATIC_FILES.svg["resvg.wasm"]);
    expect(memoryOf(staticBytes("svg", "resvg.wasm", wasm)).max).toBe(14336);
    expect(memoryOf(capMemory(readFileSync(wasm), RESVG_MEMORY_MAX_PAGES)).max).toBe(14336);
  });

  it("the files are named by sha256 (not another hash), and the workers are classic scripts (iife)", async () => {
    expect(source).toContain('createHash("sha256")');
    expect(source).not.toMatch(/createHash\("(sha1|md5)"\)/);
    const worker = (await buildFrameEntry(root, path.join(frames, "svg.worker.ts"), "production", "iife")).toString("utf8");
    expect(worker).not.toMatch(/^\s*export\s/m);
  });

  it("the unit's entry exports the plugin and the cap", () => {
    expect(Object.keys(entry).sort()).toEqual(["RESVG_MEMORY_MAX_PAGES", "capMemory", "fileviewFrames", "memoryOf", "modificationNotice"]);
  });
});
