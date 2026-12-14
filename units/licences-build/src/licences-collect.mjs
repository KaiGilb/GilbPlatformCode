// licences-collect.mjs: which open-source packages reach the browser, and under what licence (the "Open-source licences" page).
// Pure functions plus one module-level registry that the frames plugin fills (the viewers are built apart from the host's own bundle).
// The licence check fails the build when a browser-bound package has a licence outside ALLOWED (named in the error).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** SPDX ids a browser-bound package may have. An "A OR B" passes when one side is here; "A AND B" needs both. */
export const ALLOWED = new Set([
  "MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "OFL-1.1", "CC0-1.0", "Unlicense",
  // The Unicode data tables inside @silurus/ooxml (Unicode-3.0, a permissive data licence), and the Adobe Symbol / dingbat code tables, which carry only a
  // permission notice from Unicode, Inc. (no SPDX id: `LicenseRef-` is SPDX's own way to name one; the notice's text ships on the page). Kai, 2026-12-13: yes to both.
  "Unicode-3.0", "LicenseRef-Unicode-Symbol-Notice",
]);
/** MPL-2.0 is allowed for these parts only: resvg, with its wasm memory maximum set to 14336 pages at build time (Kai, 2026-12-13; first allowed unmodified, Kai, 2026-12-12); and the LibreOffice preset shape data inside @silurus/ooxml (Kai, 2026-12-13). */
export const MPL_ONLY = new Set(["@resvg/resvg-wasm", "LibreOffice preset shapes"]);
/** Our own units (the library's own packages): private, no licence field, not third-party. A host names its own packages with the `firstParty` option of licencesPlugin. */
export const FIRST_PARTY = /^@kaigilb\/gilbplatformcode-/;

const seen = new Set();
/** The frames plugin tells us the files a viewer build used (module ids, or paths of copied files). */
export const noteBrowserFiles = (ids) => ids.forEach((id) => seen.add(id));
export const notedFiles = () => [...seen];

/** The package a file belongs to: its folder under the last node_modules (scoped names have two parts). */
export function packageDirOf(id) {
  const clean = String(id).split("?")[0].replace(/\\/g, "/");
  const at = clean.lastIndexOf("/node_modules/");
  const start = at >= 0 ? at + "/node_modules/".length : clean.startsWith("node_modules/") ? "node_modules/".length : -1;
  if (start < 0) return null;
  const parts = clean.slice(start).split("/");
  const n = parts[0].startsWith("@") ? 2 : 1;
  return parts.length > n ? clean.slice(0, start) + parts.slice(0, n).join("/") : null;
}

/** Is this SPDX expression allowed for this package? (parentheses stripped; no WITH support: such a licence fails and is named). */
export function licenceAllowed(expr, name = "") {
  const text = String(expr ?? "").trim();
  if (!text) return false;
  const alts = text.replace(/[()]/g, " ").split(/\s+OR\s+/i);
  return alts.some((alt) => alt.trim().split(/\s+AND\s+/i).every((id) => ALLOWED.has(id.trim()) || (id.trim() === "MPL-2.0" && MPL_ONLY.has(name))));
}

const licenceOf = (pkg) => (typeof pkg.license === "string" ? pkg.license : typeof pkg.license?.type === "string" ? pkg.license.type : Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => l.type).join(" OR ") : "");
const sourceOf = (pkg) => {
  const r = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url ?? pkg.homepage ?? "";
  const url = r.replace(/^git\+/, "").replace(/\.git$/, "").replace(/^git:\/\//, "https://").replace(/^git@github\.com:/, "https://github.com/").replace(/^github:/, "https://github.com/");
  return /^[\w.-]+\/[\w.-]+$/.test(url) ? `https://github.com/${url}` : url;
};
const licenceText = (dir) => {
  const names = existsSync(dir) ? readdirSync(dir).filter((f) => /^((licen[cs]e|notice|copying)(\.|$|-)|third[-_ ]?party[-_ ]?notices?(\.|$))/i.test(f)).sort() : [];
  return names.map((f) => readFileSync(path.join(dir, f), "utf8").trim()).join("\n\n----\n\n");
};

/** One entry per package: name, version, licence, source, and the text of its LICENSE and NOTICE files. */
export function readPackage(dir) {
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  return { name: pkg.name, version: pkg.version, license: licenceOf(pkg), source: sourceOf(pkg), text: licenceText(dir) };
}

/** The package folders (under `root`) these file ids sit in. */
function packageDirs(ids, root) {
  const dirs = new Set();
  for (const id of ids) {
    const dir = packageDirOf(id);
    if (dir) dirs.add(path.isAbsolute(dir) ? dir : path.join(root, dir));
  }
  return [...dirs];
}

/** A vendored entry takes the place of the npm package it stands for. */
function addVendored(byName, v) {
  for (const key of [...byName.keys()]) if (v.replaces && key.startsWith(`${v.replaces}@`)) byName.delete(key);
  byName.set(`${v.name}@${v.version}`, { name: v.name, version: v.version, license: v.license, source: v.source, text: v.text, replaces: v.replaces, inside: v.inside });
}

/** The list for these file ids, from the packages they sit in; `vendored` entries (made by hand) replace a package of the same name. */
export function collectPackages(ids, root, vendored = [], firstParty = FIRST_PARTY) {
  const byName = new Map();
  for (const dir of packageDirs(ids, root)) {
    if (!existsSync(path.join(dir, "package.json"))) continue;
    const p = readPackage(dir);
    if (!firstParty.test(p.name)) byName.set(`${p.name}@${p.version}`, p);
  }
  for (const v of vendored) addVendored(byName, v);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

/** Throws, naming the package, when a licence is outside the list (or there is none). */
export function checkLicences(list) {
  const bad = list.filter((p) => !licenceAllowed(p.license, p.replaces ?? p.name));
  if (bad.length) throw new Error(`licences: not allowed: ${bad.map((p) => `${p.name}@${p.version} (${p.license || "no licence"})`).join(", ")}. Allowed: ${[...ALLOWED].join(", ")} (MPL-2.0 for resvg and the LibreOffice preset shapes only).`);
}

/** The JSON file: texts kept once each (many packages share one MIT text), packages point at their text by hash. */
export function licencesJson(list) {
  const texts = {};
  const packages = list.map(({ name, version, license, source, text, inside }) => {
    const key = text ? createHash("sha256").update(text).digest("hex").slice(0, 16) : null;
    if (key) texts[key] = text;
    // `inside` (the package or file a part comes in) is only for parts that are not an npm package of their own: the page puts it in the hover title.
    return inside ? { name, version, license, source, text: key, inside } : { name, version, license, source, text: key };
  });
  return JSON.stringify({ packages, texts });
}
