// vite-plugin-licences.mjs: the "Open-source licences" file. At the end of the build it reads the module ids of every output chunk (the app's)
// plus the ones the frames plugin noted (the viewers' own builds and the files it copies), lists the packages under node_modules among them
// with their licence and source, adds the vendored parts by hand, fails the build on a licence outside the list, and emits one JSON asset with a
// fixed name, `licences.json` at the root of dist/ (not hashed, so no chunk holds its address and no chunk changes after Rollup names it).
// The page fetches `<base>licences.json`. In dev the same list is made from package.json's dependencies (a dev convenience).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { modificationNotice } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";
import { BUNDLED, sectionOf, uncoveredFiles } from "./licences-bundled.mjs";
import { checkLicences, collectPackages, FIRST_PARTY, licencesJson, notedFiles, packageDirOf, readPackage } from "./licences-collect.mjs";

/** The file's name, at the root of dist/ and of the dev server. */
export const LICENCES_FILE = "licences.json";

/**
 * The parts we ship that are not an npm package of their own: resvg (the wasm; replaces its npm wrapper), Liberation, the Foxit fonts, and the parts inside
 * packages (licences-bundled.mjs: pdf.js's decoders, the Office parsers' crates and data). `covers` is the dist files a row accounts for (the build check).
 */
export function vendoredEntries(root) {
  const read = (rel) => readFileSync(path.join(root, rel), "utf8").trim();
  const resvg = readPackage(path.join(root, "node_modules/@resvg/resvg-wasm"));
  const pdfjs = readPackage(path.join(root, "node_modules/pdfjs-dist"));
  const own = [
    { name: "resvg", replaces: "@resvg/resvg-wasm", version: resvg.version, license: "MPL-2.0", source: "https://github.com/linebender/resvg", text: `${modificationNotice()}\n\n----\n\n${read("src/fileview-frames/notices/resvg-MPL-2.0.txt")}`, covers: /^assets\/fileview-svg-resvg-[0-9a-f]{10}\.wasm$/ },
    { name: "Liberation Sans", version: "2.1.5", license: "OFL-1.1", source: "https://github.com/liberationfonts/liberation-fonts", text: read("vendor/fonts/liberation-2.1.5/LICENSE"), covers: /^assets\/fileview-(?:pdf|svg)-LiberationSans-(?:Regular|Bold|Italic|BoldItalic)-[0-9a-f]{10}\.ttf$/ },
    { name: "Foxit standard fonts (in pdfjs-dist)", version: pdfjs.version, license: "BSD-3-Clause", source: "https://github.com/mozilla/pdf.js/tree/master/external/standard_fonts", text: read("node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT"), covers: /^assets\/fileview-pdf-Foxit[A-Za-z]+-[0-9a-f]{10}\.pfb$/ },
  ];
  const inside = BUNDLED.map((b) => ({
    name: b.name,
    version: readPackage(path.join(root, "node_modules", b.inside)).version,
    license: b.license,
    source: b.source,
    text: b.texts.map((t) => (typeof t === "string" ? read(t) : t.sections.map((h) => sectionOf(read(t.file), h)).join("\n\n"))).join("\n\n----\n\n"),
    inside: b.inside,
    covers: b.covers,
  }));
  return [...own, ...inside];
}

/** The npm package name of a source file id (`.../node_modules/@fontsource/x/files/y.woff2` gives `@fontsource/x`), or null. */
const packageNameOf = (id) => packageDirOf(String(id).replace(/^(\.\.\/)+/, "/"))?.split("node_modules/").pop() ?? null;

/** Every file under a folder, as paths from it with `/`. */
function filesUnder(dir, from = dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name), from) : [path.relative(from, path.join(dir, e.name)).split(path.sep).join("/")]));
}

/** Throws one clear line per shipped file that no npm row and no "bundled inside" row accounts for (a part cannot ship without its licence on the page). */
export function checkShippedFiles({ root, outDir, list, originals, ownGenerated = [] }) {
  const packageNames = new Set(list.map((p) => p.name));
  const bad = uncoveredFiles({ files: filesUnder(outDir), originals, packageNames, rows: vendoredEntries(root), root, packageOf: packageNameOf, ownGenerated });
  if (bad.length === 0) return;
  const lines = bad.map((f) => `licences: ${f} ships in dist/ but no licence row accounts for it. Add the npm package it comes from to the build, or name it in the plugin's \`ownGenerated\` option if your build makes it.`);
  throw new Error(`\n${lines.join("\n")}\n`);
}

const idsOf = (bundle) => Object.values(bundle).flatMap((c) => (c.type === "chunk" ? (c.moduleIds ?? Object.keys(c.modules ?? {})) : []));

/** The whole list for this build. */
export function browserPackages(root, bundleIds, firstParty = FIRST_PARTY) {
  return collectPackages([...bundleIds, ...notedFiles()], root, vendoredEntries(root), firstParty);
}

/** At the end of a build: list, check, emit the JSON. */
function emitLicences(ctx, env, bundle) {
  const list = browserPackages(env.root, idsOf(bundle), env.firstParty);
  env.list = list;
  env.originals = new Map(Object.values(bundle).filter((o) => o.type === "asset").map((o) => [o.fileName, o.originalFileNames ?? []]));
  try {
    checkLicences(list);
  } catch (e) {
    // Another plugin's closeBundle reports its own error over this one, so say it here first.
    console.error(`\n${e.message}\n`);
    throw e;
  }
  const source = Buffer.from(licencesJson(list), "utf8");
  ctx.emitFile({ type: "asset", fileName: LICENCES_FILE, source });
  console.log(`licences: ${list.length} packages -> ${LICENCES_FILE}`);
}

/** Dev: the same list from package.json's dependencies. */
function serveLicences(env, req, res, next) {
  if ((req.url ?? "").split("?")[0] !== `${env.base}${LICENCES_FILE}`) return next();
  const pkg = JSON.parse(readFileSync(path.join(env.root, "package.json"), "utf8"));
  const ids = Object.keys(pkg.dependencies ?? {}).map((n) => path.join(env.root, "node_modules", n, "package.json"));
  res.setHeader("content-type", "application/json");
  res.end(licencesJson(collectPackages(ids, env.root, vendoredEntries(env.root), env.firstParty)));
}

export function licencesPlugin(options = {}) {
  const { firstParty = FIRST_PARTY, ownGenerated = [] } = options;
  const env = { root: process.cwd(), base: "/", outDir: "", build: false, test: false, list: [], originals: new Map(), firstParty, ownGenerated };
  return {
    name: "licences",
    config(_c, e) {
      env.build = e.command === "build";
    },
    configResolved(r) {
      env.root = r.root;
      env.base = r.base.endsWith("/") ? r.base : r.base + "/";
      env.outDir = path.resolve(r.root, r.build?.outDir ?? "dist");
      env.test = !!process.env.VITEST;
    },
    generateBundle(_o, bundle) {
      if (env.build && !env.test) emitLicences(this, env, bundle);
    },
    // After the files are written (the public folder is copied by then): every non-code file of dist/ must have a row.
    writeBundle() {
      if (env.build && !env.test) {
        try {
          checkShippedFiles({ root: env.root, outDir: env.outDir, list: env.list, originals: env.originals, ownGenerated: env.ownGenerated });
        } catch (e) {
          console.error(e.message);
          throw e;
        }
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => serveLicences(env, req, res, next));
    },
  };
}
