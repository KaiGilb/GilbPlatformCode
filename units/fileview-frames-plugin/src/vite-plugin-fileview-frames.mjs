// vite-plugin-fileview-frames.mjs: the code of each sealed viewer frame, built apart from the app.
//
// Why apart: a viewer reads other people's files, so it runs in an iframe that can reach nothing.
// Its code therefore must not sit in the app's chunks; the app fetches one file, as bytes, only when a
// file of that kind is opened, and hands the bytes to the frame (the frame cannot fetch).
//
// Each `src/fileview-frames/<viewer>.ts` is bundled by a nested vite build into ONE self-contained
// ES module (no second chunk, no CSS file, no import left outside it), and emitted through rollup as
// `assets/fileview-<viewer>-<10 hex of sha256>.js` so the artefact manifest lists it from the bundle record.
// `virtual:fileview-frames` exports FRAMES: where each viewer's file is and its sha256.
// A viewer may also have: a worker (`src/fileview-frames/<viewer>.worker.ts`, built the same way), plain files copied from a
// package (STATIC_FILES, sent with `start`), and files sent only when the frame asks (LAZY_DIRS: one index file lists them).
// Each of these is emitted with the hash of its own bytes in its name, and FRAMES carries that hash so the app can check it.
// In dev a middleware serves `<base>@fileview/<viewer>.js` (and `<viewer>/<name>` for the rest), built on first request and again after a change.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { build } from "vite";
import { capMemory, modificationNotice, RESVG_MEMORY_MAX_PAGES } from "./resvg-memory-cap.mjs";

export const FRAMES_DIR = "src/fileview-frames";

/** Files copied as they are and sent to the frame with `start`: viewer -> name -> path from the repo root. */
const LIBERATION_DIR = "vendor/fonts/liberation-2.1.5/";
/** Liberation Sans 2.1.5 (SIL OFL 1.1), served under the names pdf.js asks for in place of its own 1.07.4 files (GPL v2 with the font exception). */
export const liberationFiles = (dir = LIBERATION_DIR) => Object.fromEntries(["Regular", "Bold", "Italic", "BoldItalic"].map((n) => [`LiberationSans-${n}.ttf`, `${dir}LiberationSans-${n}.ttf`]));
export const LIBERATION_FILES = liberationFiles();
export const STATIC_FILES = {
  // The SVG viewer: resvg's wasm. The four Liberation Sans faces it draws text with (a worker has no system fonts) are in LAZY_DIRS below:
  // the frame asks only for the faces the picture's text needs (svgFaces.ts), and a picture with no text fetches none.
  // To swap the renderer (svgRender.resvg.ts), change the wasm line here; ThorVG would also need only one font face.
  svg: {
    "resvg.wasm": "node_modules/@resvg/resvg-wasm/index_bg.wasm",
  },
  pdf: {
    // The PDF viewer's fonts come from the lazy folder below (the Foxit files from pdfjs-dist, Liberation from LIBERATION_FILES).
    worker: "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
    "jbig2.wasm": "node_modules/pdfjs-dist/wasm/jbig2.wasm",
    "openjpeg.wasm": "node_modules/pdfjs-dist/wasm/openjpeg.wasm",
  },
  word: {
    "docx_parser_bg.wasm": "node_modules/@silurus/ooxml/dist/docx_parser_bg.wasm",
  },
  excel: {
    "xlsx_parser_bg.wasm": "node_modules/@silurus/ooxml/dist/xlsx_parser_bg.wasm",
  },
  powerpoint: {
    "pptx_parser_bg.wasm": "node_modules/@silurus/ooxml/dist/pptx_parser_bg.wasm",
  },
};
/**
 * Licence texts that ship in dist/ next to a viewer's files and are never sent to the frame: viewer -> output file name -> parts.
 * A part is a literal line (`text`) or a file read at build time (`file`, from the repo root). resvg is MPL-2.0; Liberation Sans 2.1.5 is SIL OFL 1.1;
 * the Foxit fonts have their own licence (from pdfjs-dist): the texts and the source address travel with the wasm and the fonts.
 */
export const noticeFiles = (dir = LIBERATION_DIR) => ({
  svg: {
    "LICENSE.txt": [
      { text: "SVG viewer: licences of the files it ships (fileview-svg-resvg-*.wasm and fileview-svg-LiberationSans-*.ttf)\n" },
      { text: "resvg (@resvg/resvg-wasm 2.6.2), WebAssembly build: Mozilla Public License 2.0. Source code: https://github.com/linebender/resvg (the wasm build: https://github.com/yisibl/resvg-js).\n" },
      { text: modificationNotice() + "\n\n" },
      { file: "src/fileview-frames/notices/resvg-MPL-2.0.txt" },
      { text: "\n\n----\nLiberation Sans 2.1.5 (the four faces shipped here): SIL Open Font License 1.1. Source: https://github.com/liberationfonts/liberation-fonts\n\n" },
      { file: `${dir}LICENSE` },
    ],
  },
  pdf: {
    "LICENSE.txt": [
      { text: "PDF viewer: licences of the font files it ships (fileview-pdf-LiberationSans-*.ttf and fileview-pdf-Foxit*.pfb)\n" },
      { text: "Liberation Sans 2.1.5: SIL Open Font License 1.1. Source: https://github.com/liberationfonts/liberation-fonts\n\n" },
      { file: `${dir}LICENSE` },
      { text: "\n\n----\nFoxit fonts (from the pdfjs-dist package):\n\n" },
      { file: "node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT" },
    ],
  },
});
export const NOTICE_FILES = noticeFiles();
/** Files the frame asks for by name, one at a time: viewer -> folders and the extensions that count. */
export const lazyDirs = (dir = LIBERATION_DIR) => ({
  svg: [{ dir: dir.slice(0, -1), exts: [".ttf"] }],
  pdf: [
    { dir: "node_modules/pdfjs-dist/cmaps", exts: [".bcmap"] },
    { dir: "node_modules/pdfjs-dist/standard_fonts", exts: [".pfb", ".ttf"] },
  ],
});
export const LAZY_DIRS = lazyDirs();
/** The fonts folder with one closing slash, as the three tables above expect it. */
const withSlash = (dir) => (dir.endsWith("/") ? dir : dir + "/");
const VIRTUAL = "virtual:fileview-frames";
const RESOLVED = "\0" + VIRTUAL;

/** The viewer names: one per `<viewer>.ts` that is not a test. */
export function listFrameEntries(root, framesDir = FRAMES_DIR, entries = null) {
  if (entries) return Object.entries(entries).map(([viewer, file]) => ({ viewer, file })).sort((a, b) => a.viewer.localeCompare(b.viewer));
  const dir = path.join(root, framesDir);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    // A viewer's name has no dot: `svg.worker.ts`, `svgRender.resvg.ts`, `excel.test.ts` and `x.d.ts` are parts or tests, not viewers.
    .filter((f) => f.endsWith(".ts") && !f.slice(0, -3).includes("."))
    .map((f) => ({ viewer: f.slice(0, -3), file: path.join(dir, f) }))
    .sort((a, b) => a.viewer.localeCompare(b.viewer));
}

/**
 * Bundle one entry to one self-contained module. Throws when the result is not exactly one JS chunk
 * with nothing else beside it (a second chunk, a CSS file or any asset would be a file the frame could not load).
 * The plain entity table is used (the DOM build of decode-named-character-reference sets innerHTML).
 */
export async function buildFrameEntry(root, entry, mode = "production", format = "es", onBrowserFiles = undefined) {
  const result = await build({
    root,
    configFile: false,
    logLevel: "silent",
    mode,
    define: { "process.env.NODE_ENV": JSON.stringify(mode === "production" ? "production" : "development") },
    plugins: [
      {
        // silurus names its own files with `new URL("<file>", import.meta.url)` (the parser wasm, the render worker, the model-source
        // workers). Vite would inline each as a data URL (3 to 4 MB each). The frame has no address to load from, so the names are
        // turned into a fixed placeholder; the frame gets the wasm as a separate asset and never loads the others (see word.ts).
        name: "fileview-frame-no-asset-urls",
        enforce: "pre",
        transform(code, id) {
          if (!id.includes("/@silurus/ooxml/dist/") || !code.includes("import.meta.url")) return null;
          const out = code.replace(/new URL\((["'`])([^"'`]+)\1\s*,\s*import\.meta\.url\)/g, (_m, _q, name) => `new URL(${JSON.stringify("fv-asset/" + path.basename(name))},"https://fv.invalid/")`);
          return out === code ? null : { code: out, map: null };
        },
      },
      {
        name: "fileview-frame-plain-entities",
        enforce: "pre",
        async resolveId(id, importer) {
          if (id !== "decode-named-character-reference") return null;
          const r = await this.resolve(id, importer, { skipSelf: true });
          return r ? { id: r.id.replace(/index\.dom\.js$/, "index.js") } : null;
        },
      },
    ],
    build: {
      write: false,
      minify: mode === "production",
      target: "es2022",
      cssCodeSplit: false,
      modulePreload: false,
      reportCompressedSize: false,
      lib: { entry, formats: [format], name: "FileviewWorker", fileName: () => "frame.js" },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
  const chunks = outputs.filter((o) => o.type === "chunk");
  if (outputs.length !== 1 || chunks.length !== 1) {
    throw new Error(
      `fileview-frames: ${entry} must bundle to exactly one JS file; got ${outputs.map((o) => o.fileName).join(", ")}`,
    );
  }
  noteChunk(mode, chunks[0], onBrowserFiles);
  const code = chunks[0].code;
  // Nothing left to load by address: rollup lists every file or package the chunk still imports.
  const left = [...chunks[0].imports, ...chunks[0].dynamicImports].filter((f) => f !== chunks[0].fileName);
  if (left.length > 0) {
    throw new Error(`fileview-frames: ${entry} still imports ${left.join(", ")}`);
  }
  return Buffer.from(code, "utf8");
}

/** The licence page lists the packages inside a production build of a viewer. */
const noteChunk = (mode, chunk, onBrowserFiles) => mode === "production" && onBrowserFiles?.(chunk.moduleIds ?? Object.keys(chunk.modules ?? {}));

const sha256Hex = (bytes) => createHash("sha256").update(bytes).digest("hex");

/**
 * A Worker made from a blob inside the sandboxed frame can only be a classic one: Chromium refuses a module worker there
 * (the frame's origin is opaque, so the module fetch is cross-origin). So a viewer's own worker is built as an IIFE, and
 * PDF.js's worker (an ES module) has its two `import.meta.url` (in the wasm glue, inside try/catch) and its final `export`
 * taken out. The result is the same code, readable as a classic script.
 */
export function classicWorkerFromModule(code) {
  const text = Buffer.from(code).toString("utf8");
  const out = text.replace(/import\.meta\.url/g, '""').replace(/export\s*\{\s*WorkerMessageHandler\s*\}\s*;?\s*$/, "");
  if (/import\.meta|\bexport\s*\{/.test(out)) throw new Error("fileview-frames: the PDF worker still has module-only syntax");
  return Buffer.from(out, "utf8");
}

/** The viewer's worker entry, when it has one. */
export function workerEntry(root, viewer, framesDir = FRAMES_DIR, workers = null) {
  if (workers) return Object.hasOwn(workers, viewer) ? workers[viewer] : null;
  const file = path.join(root, framesDir, `${viewer}.worker.ts`);
  return existsSync(file) ? file : null;
}

/** The names of the viewer's lazy files, sorted: name -> path. */
export function lazyFiles(root, viewer, fontsDir = LIBERATION_DIR) {
  const out = new Map();
  const liberation = liberationFiles(withSlash(fontsDir));
  for (const { dir, exts } of lazyDirs(withSlash(fontsDir))[viewer] ?? []) {
    const abs = path.join(root, dir);
    if (!existsSync(abs)) continue;
    for (const f of readdirSync(abs).sort()) if (exts.some((e) => f.endsWith(e))) out.set(f, liberation[f] ? path.join(root, liberation[f]) : path.join(abs, f));
  }
  return out;
}

/** The text of one licence file. */
export function noticeText(root, parts) {
  return Buffer.from(parts.map((p) => (p.text ?? readFileSync(path.join(root, p.file), "utf8"))).join(""), "utf8");
}

/** A viewer's copied file, with the worker made classic. resvg's wasm gets its memory maximum (scripts/resvg-memory-cap.mjs): the build and the dev server both come through here. */
export const staticBytes = (viewer, name, file) => {
  const bytes = readFileSync(file);
  if (viewer === "svg" && name === "resvg.wasm") return Buffer.from(capMemory(bytes, RESVG_MEMORY_MAX_PAGES));
  return name === "worker" ? classicWorkerFromModule(bytes) : bytes;
};

const hashedName = (viewer, name, sha256) => {
  const dot = name.lastIndexOf(".");
  const base = (dot < 0 ? name : name.slice(0, dot)).replace(/[^A-Za-z0-9_-]/g, "_");
  const ext = dot < 0 ? ".js" : name.slice(dot) === ".mjs" ? ".js" : name.slice(dot);
  return `assets/fileview-${viewer}-${base}-${sha256.slice(0, 10)}${ext}`;
};

/** Builds one viewer's code and files for the production build, puts them in the bundle, and says where they will be. */
async function emitViewer(env, emitFile, viewer, file) {
  const { root, base, framesDir, workers, fontsDir, onBrowserFiles } = env;
  const bytes = await buildFrameEntry(root, file, "production", "es", onBrowserFiles);
  const sha256 = sha256Hex(bytes);
  const fileName = `assets/fileview-${viewer}-${sha256.slice(0, 10)}.js`;
  emitFile({ type: "asset", fileName, source: bytes });
  const assets = {};
  const emit = (name, data) => {
    const hash = sha256Hex(data);
    const out = hashedName(viewer, name, hash);
    emitFile({ type: "asset", fileName: out, source: data });
    return { url: base + out, sha256: hash };
  };
  // The copied files (wasm, fonts, the PDF worker) are in the licence list by the package they come from.
  onBrowserFiles?.(Object.values(STATIC_FILES[viewer] ?? {}).concat((lazyDirs(fontsDir)[viewer] ?? []).map((d) => d.dir + "/")));
  const wfile = workerEntry(root, viewer, framesDir, workers);
  if (wfile) assets.worker = emit("worker.js", await buildFrameEntry(root, wfile, "production", "iife", onBrowserFiles));
  for (const [name, rel] of Object.entries(STATIC_FILES[viewer] ?? {})) assets[name] = emit(name === "worker" ? "worker.js" : name, staticBytes(viewer, name, path.join(root, rel)));
  for (const [name, parts] of Object.entries(noticeFiles(fontsDir)[viewer] ?? {})) {
    emitFile({ type: "asset", fileName: `assets/fileview-${viewer}-${name}`, source: noticeText(root, parts) });
  }
  let lazy = null;
  const lazyList = lazyFiles(root, viewer, fontsDir);
  if (lazyList.size > 0) {
    const index = {};
    for (const [name, lazyFile] of lazyList) index[name] = emit(name, readFileSync(lazyFile));
    lazy = emit("lazy.json", Buffer.from(JSON.stringify(index), "utf8"));
  }
  return { js: { url: base + fileName, sha256 }, assets, lazy };
}

/** In dev (and under test) the same list, with the addresses of the dev server and no hashes. */
function devFrames(env, frames) {
  const { root, base, framesDir, entries, workers, fontsDir } = env;
  for (const { viewer } of listFrameEntries(root, framesDir, entries)) {
    const assets = {};
    if (workerEntry(root, viewer, framesDir, workers)) assets.worker = { url: `${base}@fileview/${viewer}/worker.js`, sha256: null };
    for (const name of Object.keys(STATIC_FILES[viewer] ?? {})) assets[name] = { url: `${base}@fileview/${viewer}/${name}`, sha256: null };
    const lazy = lazyFiles(root, viewer, fontsDir).size > 0 ? { url: `${base}@fileview/${viewer}/lazy.json`, sha256: null } : null;
    frames.set(viewer, { js: { url: `${base}@fileview/${viewer}.js`, sha256: null }, assets, lazy });
  }
}

/** The dev server's answers: send, not found, and one build kept per key (a failed one is not kept). */
function devHelpers(res, devCache) {
  const send = (bytes, type) => {
    res.setHeader("content-type", type);
    res.setHeader("cache-control", "no-store");
    res.end(bytes);
  };
  const notFound = () => {
    res.statusCode = 404;
    res.end();
  };
  const built = async (key, make) => {
    let pending = devCache.get(key);
    if (!pending) {
      pending = make();
      devCache.set(key, pending);
    }
    try {
      return await pending;
    } catch (e) {
      devCache.delete(key);
      throw e;
    }
  };
  return { send, notFound, built };
}

/** One of a viewer's other files: /@fileview/<viewer>/<name>. */
async function serveViewerFile(env, h, viewer, isLazy, name) {
  const { root, base, framesDir, workers, fontsDir } = env;
  if (isLazy) {
    const file = lazyFiles(root, viewer, fontsDir).get(name);
    return file ? h.send(readFileSync(file), "application/octet-stream") : h.notFound();
  }
  if (name === "lazy.json") {
    const index = {};
    for (const n of lazyFiles(root, viewer, fontsDir).keys()) index[n] = { url: `${base}@fileview/${viewer}/lazy/${n}`, sha256: null };
    return h.send(JSON.stringify(index), "application/json");
  }
  if (name === "worker.js" && workerEntry(root, viewer, framesDir, workers)) {
    return h.send(await h.built(`${viewer}/worker`, () => buildFrameEntry(root, workerEntry(root, viewer, framesDir, workers), "development", "iife")), "text/javascript; charset=utf-8");
  }
  const staticRel = (STATIC_FILES[viewer] ?? {})[name === "worker.js" ? "worker" : name];
  if (!staticRel) return h.notFound();
  return h.send(staticBytes(viewer, name === "worker.js" ? "worker" : name, path.join(root, staticRel)), name.endsWith(".wasm") ? "application/wasm" : "text/javascript; charset=utf-8");
}

/** What the dev server answers under /@fileview/ (the part after the prefix is `rest`); calls next() for what is not a viewer's. */
async function serveFileview(env, devCache, rest, res, next) {
  const { root, framesDir, entries } = env;
  const h = devHelpers(res, devCache);
  try {
    // The viewer's own code: /@fileview/<viewer>.js
    if (rest.endsWith(".js") && !rest.includes("/")) {
      const viewer = rest.slice(0, -3);
      const entry = listFrameEntries(root, framesDir, entries).find((e) => e.viewer === viewer);
      if (!entry) return h.notFound();
      return h.send(await h.built(viewer, () => buildFrameEntry(root, entry.file, "development")), "text/javascript; charset=utf-8");
    }
    const m = /^([A-Za-z0-9_-]+)\/(lazy\/)?([^/]+)$/.exec(rest);
    if (!m || !listFrameEntries(root, framesDir, entries).some((e) => e.viewer === m[1])) return next();
    return await serveViewerFile(env, h, m[1], m[2], m[3]);
  } catch (e) {
    res.statusCode = 500;
    res.end(String(e instanceof Error ? e.message : e));
  }
}

/** Clears the dev builds when a viewer's source changes, and answers /@fileview/ requests. */
function installDevServer(env, devCache, server) {
  const clear = (file) => {
    const rel = path.relative(env.root, file).split(path.sep).join("/");
    if (rel.startsWith(env.framesDir + "/") || rel.startsWith("src/lib/fileview/")) devCache.clear();
  };
  for (const ev of ["change", "add", "unlink"]) server.watcher.on(ev, clear);
  server.middlewares.use(async (req, res, next) => {
    const url = (req.url ?? "").split("?")[0];
    const prefix = `${env.base}@fileview/`;
    if (!url.startsWith(prefix)) return next();
    return serveFileview(env, devCache, url.slice(prefix.length), res, next);
  });
}

/** The viewer list as the app imports it: built for the production bundle, or with dev addresses in dev and under test. */
async function buildAllFrames(env, emitFile, frames) {
  for (const { viewer, file } of listFrameEntries(env.root, env.framesDir, env.entries)) frames.set(viewer, await emitViewer(env, emitFile, viewer, file));
}

export function fileviewFrames(options = {}) {
  const { framesDir = FRAMES_DIR, entries = null, workers = null, fontsDir = LIBERATION_DIR, onBrowserFiles = undefined } = options;
  const env = { root: process.cwd(), base: "/", isBuild: false, underTest: false, framesDir, entries, workers, fontsDir: withSlash(fontsDir), onBrowserFiles };
  /** @type {Map<string, { js: { url: string, sha256: string | null }, assets: Record<string, { url: string, sha256: string | null }>, lazy: { url: string, sha256: string | null } | null }>} */
  const frames = new Map();
  /** @type {Promise<void> | null} */
  let built = null;
  /** @type {Map<string, Promise<Buffer>>} */
  const devCache = new Map();

  return {
    name: "fileview-frames",
    config(_c, e) {
      env.isBuild = e.command === "build";
    },
    configResolved(resolved) {
      env.root = resolved.root;
      env.base = resolved.base.endsWith("/") ? resolved.base : resolved.base + "/";
      env.underTest = !!process.env.VITEST;
    },
    resolveId(id) {
      return id === VIRTUAL ? RESOLVED : null;
    },
    async buildStart() {
      if (!env.isBuild || env.underTest) return;
      built = buildAllFrames(env, (f) => this.emitFile(f), frames);
      await built;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      if (built) await built;
      if (!env.isBuild || env.underTest) devFrames(env, frames);
      return `export const FRAMES = ${JSON.stringify(Object.fromEntries(frames))};`;
    },
    configureServer(server) {
      installDevServer(env, devCache, server);
    },
  };
}
