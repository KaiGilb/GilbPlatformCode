#!/usr/bin/env node
// Takes the React website starter into a project folder: copies site/ there and gives it the site's own name.
//
//   node <library>/web-apps/website-starter-react/scripts/take.mjs <project-folder> --name "<Site name>" [--no-update-check]
//
//   --name             the site's name as people read it (header, page titles, share cards)
//   --no-update-check  take the starter as this clone has it, without asking GitHub whether the clone is current
//   --remove-library   after a successful take, remove the library copy this script ran from, but only when it is safe (see removeLibrary)
//
// The project folder may be one GilbApp has already prepared (for example `.git/`, `.gitignore`, `.npmrc`, `.npm-cache/`,
// `.claude/`): any item whose name starts with a dot is left alone. A folder of this library may lie inside the project
// (for example `.gilb-library/`, where an agent that can only write inside the project keeps its copy): it is allowed and
// is added to .gitignore. The site does not need it and it does no harm if it stays; with --remove-library this script
// removes it after a successful take, when every safety check holds.
// Anything else already there (AGENTS.md, CLAUDE.md, index.html, any file of the site) is a refusal that lists it.
// This script never overwrites or deletes anything. It installs nothing and writes nothing into the library.
//
// From a git clone it asks GitHub (read only, `git ls-remote`) which commit main is at and refuses a clone older than that.
// From a downloaded archive (no .git) it cannot check and says so; the commit comes from SOURCE-COMMIT, when git filled it in.
// Exit 0 = taken, 1 = refused or failed (it says why), 2 = called wrong. Every refusal or failure ends with FAILURE_LINE.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const APP = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(APP, "site");
export const FAILURE_LINE = "Engine A is not in place. Tell the person this in plain words before you build anything else.";
/** The library licence goes into the site's project under this name: the site is its owner's, so it has no LICENSE of its own saying otherwise. */
const LICENCE_COPY = "LICENSE-GilbPlatformCode.txt";
/** Which commit of the library the site was taken from: its commit and date, or null when not known. */
const SOURCE_NOTE = "STARTER-SOURCE.json";
/** In an archive git has put the commit and its date here (export-subst in .gitattributes). */
const SOURCE_FILE = "SOURCE-COMMIT";
const STARTER_ID = "website-starter-react";
const ISO_DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|[+-]\d\d:\d\d)$/;
/** The starter shows its own name under this one phrase (design tokens, sample texts); take.mjs puts the site's name in its place. */
export const STARTER_NAME = "Sample Studio";
/** What a working copy of the starter may also hold (installed packages, build output, local settings): never taken. */
const NOT_TAKEN = /(^|\/)(node_modules|dist|build|\.react-router|\.wrangler|\.kz-see[^/]*)(\/|$)|^(app\/generated|public\/_img|public\/_og|test\/\.tmp)(\/|$)|(^|\/)(\.env|\.env\.(?!example$)[^/]*|\.dev\.vars|\.DS_Store|[^/]*\.log)$/;
/** The list gate G7 compares a site's files with. A sample file that take.mjs renames stays recognised as a sample. */
const HASHES = "scripts/gates/starter-hashes.json";
export const LIBRARY_URL = "https://github.com/KaiGilb/GilbPlatformCode.git";

export class TakeError extends Error {}

/** The default git runner: never stops on a credential prompt (it would otherwise wait out the timeout with no word). */
export const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
const runGit = (args) => spawnSync("git", args, { encoding: "utf8", timeout: 30000, env: GIT_ENV });

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const isInside = (parent, child) => { const r = relative(parent, child); return r !== "" && !r.startsWith("..") && !isAbsolute(r); };

/** "clone" when the library folder has a .git (a clone), "archive" when it has none (a downloaded or `git archive` copy). */
export function libraryKind(root) {
  return existsSync(join(root, ".git")) ? "clone" : "archive";
}

/** The commit and date an archive names in SOURCE-COMMIT; empty when the line is unreplaced, missing or anything else. */
export function archiveSource(app = APP) {
  const m = /^([0-9a-f]{40}) (\S+)\r?\n?$/.exec(text(join(app, SOURCE_FILE)));
  return m && ISO_DATE.test(m[2]) ? { commit: m[1], date: m[2] } : {};
}

/** The committer date of `commit` in a clone, or undefined when git does not give one. */
function commitDate(root, commit) {
  const run = runGit(["-C", root, "show", "-s", "--format=%cI", commit]);
  const date = String(run.stdout ?? "").trim();
  return run.status === 0 && ISO_DATE.test(date) ? date : undefined;
}

/**
 * Checks that the library clone holds GitHub's main, asking GitHub read only. Writes nothing into the clone.
 *
 * @returns {{ head: string, main: string }}
 * @throws {TakeError} when the clone has no commit to read, GitHub cannot be reached, or the clone is older than main
 */
export function checkLibraryCurrent(root, { url = LIBRARY_URL, git = runGit } = {}) {
  const top = git(["-C", root, "rev-parse", "--show-toplevel"]);
  const topPath = top.status === 0 ? String(top.stdout ?? "").trim() : "";
  if (!topPath || real(topPath) !== real(root)) {
    throw new TakeError(`Cannot check that this library is current: ${root} is not the top of a git clone. Take a fresh clone (git clone ${LIBRARY_URL}) and run take.mjs from it, or pass --no-update-check to take the starter as it is.`);
  }
  const headRun = git(["-C", root, "rev-parse", "HEAD"]);
  const head = String(headRun.stdout ?? "").trim();
  if (headRun.status !== 0 || !/^[0-9a-f]{40}$/.test(head)) throw new TakeError(`Cannot check that this library is current: ${root} has no commit to read. Take a fresh clone (git clone ${LIBRARY_URL}) and run take.mjs from it, or pass --no-update-check to take the starter as it is.`);
  const remote = git(["ls-remote", url, "refs/heads/main"]);
  const main = remote.status === 0 ? (String(remote.stdout ?? "").match(/^([0-9a-f]{40})\s/m) ?? [])[1] : undefined;
  if (!main) {
    const why = String(remote.stderr ?? remote.error?.message ?? "").split("\n").find((l) => l.trim())?.trim() || "no answer";
    throw new TakeError(`Cannot reach GitHub to check that this library is current (${why}). Connect and run take.mjs again, or pass --no-update-check to take the starter as it is.`);
  }
  if (head === main) return { head, main };
  if (git(["-C", root, "cat-file", "-e", `${main}^{commit}`]).status === 0 && git(["-C", root, "merge-base", "--is-ancestor", main, "HEAD"]).status === 0) return { head, main };
  throw new TakeError(
    `This library clone is older than GitHub main: it is at ${head.slice(0, 8)}, main is at ${main.slice(0, 8)}. A site taken from it would miss what was added since. Update the clone, then run take.mjs again:\n` +
      `  git -C "${root}" fetch ${url} main && git -C "${root}" merge --ff-only FETCH_HEAD\n` +
      `If the merge refuses (local changes, or a branch of your own), take a fresh clone instead: git clone ${LIBRARY_URL}`,
  );
}

/** The site's name as asked for. */
export function checkName(raw) {
  const text = String(raw ?? "");
  if (/[\u0000-\u001f\u007f]/.test(text)) throw new TakeError("--name must not hold a control character or a line break.");
  const name = text.replace(/\s+/g, " ").trim();
  if (!name) throw new TakeError('--name is missing: give the site\'s name as people read it, for example --name "Hilltop Bakery".');
  if (name.length > 80) throw new TakeError("--name is longer than 80 characters.");
  if (/["\\<>]/.test(name)) throw new TakeError('--name must not hold a double quote, a backslash, "<" or ">".');
  return name;
}

/** A safe package and Cloudflare project name from the site's name: lower-case ASCII letters, digits and hyphens, starting with a letter. */
export function slugOf(name) {
  let s = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50).replace(/-+$/, "");
  if (!s) s = "site";
  if (!/^[a-z]/.test(s)) s = `site-${s}`;
  return s;
}

function filesOf(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    const rel = relative(base, full).split(sep).join("/");
    if (NOT_TAKEN.test(rel)) continue;
    if (entry.isSymbolicLink()) throw new TakeError(`take: ${rel} in the library's site/ is a link; the starter holds no links.`);
    if (entry.isDirectory()) out.push(...filesOf(full, base));
    else if (entry.isFile()) out.push(rel);
  }
  return out.sort();
}

/** Replaces every occurrence, and refuses when there is none: the starter and this script must not drift apart. */
function swapAll(text, from, to, file) {
  if (!text.includes(from)) throw new TakeError(`take: expected ${JSON.stringify(from)} in ${file}. The starter changed; this script must change with it.`);
  return text.split(from).join(to);
}

const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const jsonText = (s) => JSON.stringify(s).slice(1, -1);
const jsText = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const swap = (text, to) => text.split(STARTER_NAME).join(to);

/** A frontmatter value without quotes would break as YAML with a name holding ":" or "#": such a line is quoted. */
function swapInPage(text, name) {
  const head = /^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/.exec(text);
  if (!head) return swap(text, name);
  const lines = head[0].split("\n").map((line) => {
    const m = /^(\s*[\w-]+:[ \t]+)([^"'\s].*?)(\r?)$/.exec(line);
    return m && m[2].includes(STARTER_NAME) ? `${m[1]}${JSON.stringify(swap(m[2], name))}${m[3]}` : swap(line, name);
  });
  return lines.join("\n") + swap(text.slice(head[0].length), name);
}

/**
 * The new text of one file, or the same text for a file taken as it is.
 *
 * @param {string} file path inside the site, forward slashes
 * @param {string} text the starter's text
 * @param {{ name: string, slug: string }} o
 */
export function rewriteFile(file, text, o) {
  if (file === "package.json") {
    const pkg = JSON.parse(text);
    pkg.name = o.slug;
    pkg.version = "0.1.0";
    delete pkg.license; // the library's licence covers the code taken from it, not the whole site
    pkg.description = `${o.name}: a static website made with React.`;
    return JSON.stringify(pkg, null, 2) + "\n";
  }
  if (file === "package-lock.json") {
    const lock = JSON.parse(text);
    lock.name = o.slug;
    lock.version = "0.1.0";
    if (lock.packages?.[""]) { lock.packages[""].name = o.slug; lock.packages[""].version = "0.1.0"; delete lock.packages[""].license; }
    return JSON.stringify(lock, null, 2) + "\n";
  }
  if (file === "design-tokens.json") return swapAll(text, STARTER_NAME, jsonText(o.name), file);
  if (file === "wrangler.toml") {
    const m = /^name = "website-starter-react"(?=\r?$)/m.exec(text);
    if (!m) throw new TakeError(`take: expected name = "website-starter-react" in ${file}. The starter changed; this script must change with it.`);
    return text.replace(m[0], `name = "${o.slug}"`);
  }
  // The logo's spoken name is inside the picture file. The picture stays the starter's (gate G7 still asks for your own).
  if (file === "public/logo.svg") return text.replace(/aria-label="[^"]*"/, () => `aria-label="${xml(o.name)} logo"`);
  if (file === "site.config.ts") return swap(text, jsText(o.name));
  if (/^public\/[^/]+\.svg$/.test(file)) return swap(text, xml(o.name));
  if (/^content\/.*\.mdx?$/.test(file)) return swapInPage(text, o.name);
  return text;
}

/** Files that may be rewritten. Everything else is copied byte for byte. */
const rewritten = (file) => /^(package(-lock)?\.json|design-tokens\.json|wrangler\.toml|site\.config\.ts|public\/[^/]+\.svg|content\/.*\.mdx?)$/.test(file);

/** The hash gate G7 makes of a file (text files with "\n" line ends). Must match site/scripts/gates/made-yours.mjs. */
function hashOf(file, bytes) {
  const data = /\.(mdx?|svg)$/i.test(file) ? bytes.toString("utf8").replace(/\r\n/g, "\n") : bytes;
  return createHash("sha256").update(data).digest("hex");
}

const lineKey = (l) => l.trim();
/** The person's .gitignore with the starter's missing lines added after it; their own lines are kept as they are. */
export function mergeGitignore(existing, starter, extra = []) {
  const have = new Set(existing.split(/\r?\n/).map(lineKey).filter(Boolean));
  const eol = existing.includes("\r\n") ? "\r\n" : "\n";
  const add = [];
  for (const l of [...starter.split(/\r?\n/), ...extra]) {
    const k = lineKey(l);
    if (!k || k.startsWith("#")) continue;
    if (!have.has(k)) { add.push(l); have.add(k); }
  }
  if (add.length === 0) return existing;
  const base = existing.length === 0 || existing.endsWith("\n") ? existing : existing + eol;
  return `${base}${eol}# added by the website starter${eol}${add.join(eol)}${eol}`;
}

/**
 * Takes the starter into `project`.
 *
 * @param {string} project the project folder; it may exist with dot-items, a library copy and nothing else
 * @param {{ name?: string }} options
 * @param {{ starter?: string, libraryRoot?: string, libraryCommit?: string, libraryDate?: string }} [from]
 * @returns {{ project: string, files: string[], name: string, slug: string, libraryInside: string | null }}
 * @throws {TakeError}
 */
export function take(project, options, from = {}) {
  const app = from.starter ?? APP;
  const site = join(app, "site");
  const libraryRoot = real(from.libraryRoot ?? resolve(app, "..", ".."));
  const name = checkName(options.name);
  const slug = slugOf(name);
  if (!existsSync(site) || !existsSync(join(site, "package.json"))) throw new TakeError(`take: ${site} is missing or empty. This library copy is incomplete; take a fresh clone.`);
  const licence = join(app, "LICENSE");
  if (!existsSync(licence)) throw new TakeError(`take: ${licence} is missing. The starter must carry the library's licence; this script must not take it without.`);

  const dest = resolve(project);
  const destReal = real(dest);
  if (destReal === libraryRoot) throw new TakeError("The project folder is the library folder itself. Name the project's own folder.");
  if (isInside(libraryRoot, destReal)) throw new TakeError("The project folder is inside the library. The site is its own project: name a folder outside the library.");
  // A library copy inside the project is allowed: its top folder is not "in the way".
  const libraryInside = isInside(destReal, libraryRoot) ? relative(destReal, libraryRoot).split(sep)[0] : null;

  if (existsSync(dest) && !lstatSync(dest).isDirectory()) throw new TakeError(`${dest} is a file, not a folder.`);
  const existing = existsSync(dest) ? readdirSync(dest) : [];
  const inTheWay = existing.filter((n) => !n.startsWith(".") && n !== libraryInside).sort();
  const files = filesOf(site);
  // Dot-items of the site itself (.env.example) must not exist yet either: nothing is overwritten.
  const clashes = [...files, LICENCE_COPY, SOURCE_NOTE].filter((f) => f !== ".gitignore" && existsSync(join(dest, f)));
  const refused = [...new Set([...inTheWay, ...clashes])];
  if (refused.length > 0) {
    throw new TakeError(
      `${dest} already holds ${refused.length} item(s) that are not a prepared project's own dot-items:\n${refused.map((n) => `  ${n}`).join("\n")}\n` +
        "Nothing was written. Take the starter into a folder that holds only dot-items (such as .git, .gitignore, .npmrc, .npm-cache, .claude); this script never overwrites or deletes. " +
        "If the person already has a site here, tell them so instead of starting a new one.",
    );
  }

  // Everything is made before anything is written, so a starter this script does not know leaves no half a site.
  const o = { name, slug };
  const contents = new Map();
  const renamed = new Map();
  for (const file of files) {
    if (file === ".gitignore") continue;
    const source = readFileSync(join(site, file));
    let bytes = source;
    if (rewritten(file)) {
      const before = source.toString("utf8");
      const after = rewriteFile(file, before, o);
      if (after !== before) {
        bytes = Buffer.from(after, "utf8");
        renamed.set(file, hashOf(file, bytes));
      }
    }
    contents.set(file, bytes);
  }
  if (contents.has(HASHES)) {
    const list = JSON.parse(contents.get(HASHES).toString("utf8"));
    for (const [file, hash] of renamed) if (Object.hasOwn(list.files ?? {}, file)) list.files[file] = hash;
    contents.set(HASHES, Buffer.from(JSON.stringify(list, null, 2) + "\n", "utf8"));
  }
  mkdirSync(dest, { recursive: true });
  const written = [];
  for (const [file, bytes] of contents) {
    const to = join(dest, file);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, bytes, { flag: "wx" }); // wx: fails rather than overwrites
    written.push(file);
  }
  // .gitignore: the person's lines stay, the starter's missing ones are added, and a library copy inside the project is ignored.
  const giPath = join(dest, ".gitignore");
  const starterGi = readFileSync(join(site, ".gitignore"), "utf8");
  const extra = libraryInside ? [`/${libraryInside}/`] : [];
  const current = existsSync(giPath) ? readFileSync(giPath, "utf8") : "";
  const merged = existsSync(giPath) ? mergeGitignore(current, starterGi, extra) : mergeGitignore(starterGi, "", extra);
  if (merged !== current || !existsSync(giPath)) writeFileSync(giPath, merged);
  written.push(".gitignore");
  writeFileSync(join(dest, LICENCE_COPY), readFileSync(licence), { flag: "wx" });
  written.push(LICENCE_COPY);
  const source = { commit: from.libraryCommit ?? null, date: (from.libraryCommit && from.libraryDate) || null, starter: STARTER_ID };
  writeFileSync(join(dest, SOURCE_NOTE), JSON.stringify(source, null, 2) + "\n", { flag: "wx" });
  written.push(SOURCE_NOTE);
  return { project: dest, files: written, name, slug, libraryInside };
}

const OWN_PACKAGE = "@kaigilb/gilbwebsitecode-website-starter-react";
const REMOTE_OK = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)KaiGilb\/GilbPlatformCode(?:\.git)?\/?$/i;
const text = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };

/** True when `dir` holds this library: its README, licence and this app's package name say so. */
function isLibraryFolder(dir) {
  if (!/^#\s*GilbPlatformCode\b/.test(text(join(dir, "README.md")))) return false;
  if (!/^GilbPlatformCode Licence\b/.test(text(join(dir, "LICENSE")))) return false;
  try { return JSON.parse(text(join(dir, "web-apps", "website-starter-react", "package.json"))).name === OWN_PACKAGE; } catch { return false; }
}

/** Removes a folder; a read-only file (in .git, or on Windows) gets write permission and one more try. */
function removeTree(dir) {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); return; } catch { /* fall through */ }
  const open = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const f = join(d, e.name);
      if (e.isSymbolicLink()) continue;
      try { chmodSync(f, e.isDirectory() ? 0o700 : 0o666); } catch { /* try the removal anyway */ }
      if (e.isDirectory()) open(f);
    }
  };
  try { chmodSync(dir, 0o700); } catch { /* ignore */ }
  open(dir);
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

/**
 * With --remove-library: after a successful take, removes the library copy this script ran from, only when ALL hold:
 * the library lies inside the project; its top folder's name starts with a dot and is a real folder (not a link);
 * the top folder holds nothing but this library; and, for a clone, origin is the GilbPlatformCode address, HEAD is the
 * commit just taken, `git status --porcelain --ignored` is empty, there is no stash and no local branch holds a commit
 * that is not in HEAD; for an archive, the top folder holds only the library folder, which README, licence and
 * package name identify. When one does not hold the folder is kept. It never throws: the site is in place either way.
 *
 * @returns {{ removed: boolean, message: string }}
 */
export function removeLibrary({ project, libraryRoot, libraryCommit, git = runGit, rm = removeTree, chdir = (d) => process.chdir(d) }) {
  const keep = (why) => ({ removed: false, message: `Kept the library copy (--remove-library): ${why}. It does no harm if it stays.` });
  try {
    const proj = real(project);
    const lib = real(libraryRoot);
    if (!isInside(proj, lib)) return keep("it is not inside the project folder");
    const topName = relative(proj, lib).split(sep)[0];
    if (!topName.startsWith(".")) return keep(`its folder ${topName}/ does not start with a dot`);
    const top = join(proj, topName);
    let st;
    try { st = lstatSync(top); } catch { return keep(`${topName}/ cannot be read`); }
    if (st.isSymbolicLink() || !st.isDirectory()) return keep(`${topName}/ is a link, not a real folder`);
    if (real(top) !== top) return keep(`${topName}/ is reached through a link`);
    if (!isLibraryFolder(lib)) return keep("README, licence and package name do not identify the folder as this library");
    if (existsSync(join(lib, ".git"))) {
      if (lib !== top) return keep(`the clone is not the top folder ${topName}/ itself`);
      const g = (...a) => git(["-C", lib, ...a]);
      const origin = g("remote", "get-url", "origin");
      const url = origin.status === 0 ? String(origin.stdout ?? "").trim() : "";
      if (!REMOTE_OK.test(url)) return keep(`remote origin is ${url ? JSON.stringify(url) : "missing"}, not the GilbPlatformCode address`);
      const head = g("rev-parse", "HEAD");
      if (head.status !== 0 || !libraryCommit || String(head.stdout ?? "").trim() !== libraryCommit) return keep("HEAD is not the commit that was taken");
      const status = g("status", "--porcelain", "--ignored");
      if (status.status !== 0) return keep("git status could not be read");
      if (String(status.stdout ?? "").trim() !== "") return keep("the clone has changed, untracked or ignored files");
      const stash = g("stash", "list");
      if (stash.status !== 0 || String(stash.stdout ?? "").trim() !== "") return keep("the clone has a stash");
      const extra = g("rev-list", "--count", "--branches", "--not", "HEAD");
      if (extra.status !== 0 || String(extra.stdout ?? "").trim() !== "0") return keep("a local branch holds commits that are not in HEAD");
    } else {
      if (lib === top) return keep(`the archive layout is not the expected ${topName}/<library folder>/`);
      const entries = readdirSync(top);
      if (entries.length !== 1 || join(top, entries[0]) !== lib) return keep(`${topName}/ holds more than the library folder`);
    }
    try { chdir(proj); } catch { /* the folder this script runs in must not be the working folder (Windows cannot remove it then) */ }
    try {
      rm(top);
    } catch (e) {
      return { removed: false, message: `Could not remove all of the library copy ${topName}/ (${e && e.message ? String(e.message).split("\n")[0] : e}). It does no harm if it stays or is half removed; the site is in place.` };
    }
    return { removed: !existsSync(top), message: existsSync(top) ? `Could not remove all of the library copy ${topName}/. It does no harm if it stays.` : `Removed the library copy ${topName}/ (the site does not need it${libraryCommit ? "; the commit it came from is in STARTER-SOURCE.json as commit" : ""}).` };
  } catch (e) {
    return { removed: false, message: `Kept the library copy (--remove-library): the checks failed (${e && e.message ? e.message : e}). It does no harm if it stays.` };
  }
}

export function parseArgs(argv) {
  const out = { target: undefined, name: undefined, noUpdateCheck: false, removeLibrary: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-update-check") out.noUpdateCheck = true;
    else if (a === "--remove-library") out.removeLibrary = true;
    else if (a === "--name") { if (argv[i + 1] === undefined) return null; out.name = argv[++i]; }
    else if (a.startsWith("--")) return null;
    else if (out.target === undefined) out.target = a;
    else return null;
  }
  return out.target === undefined ? null : out;
}

function fail(message, code) {
  console.error(message);
  console.error(FAILURE_LINE);
  process.exit(code);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args) fail('usage: node take.mjs <project-folder> --name "<Site name>" [--no-update-check] [--remove-library]', 2);
  try {
    const library = resolve(APP, "..", "..");
    const kind = libraryKind(library);
    let { commit: libraryCommit, date: libraryDate } = kind === "archive" ? archiveSource() : {};
    if (args.noUpdateCheck) {
      console.error("Not checked against GitHub main (--no-update-check): the site may miss what was added since.");
    } else if (kind === "archive") {
      console.error("This library is a downloaded archive with no .git, so it cannot be checked against GitHub main. It is taken as it is" + (libraryCommit ? `, at commit ${libraryCommit} of ${libraryDate}.` : "."));
    } else {
      libraryCommit = checkLibraryCurrent(library).head;
    }
    if (!libraryCommit && kind === "clone") {
      const head = runGit(["-C", library, "rev-parse", "HEAD"]);
      if (head.status === 0 && /^[0-9a-f]{40}$/.test(String(head.stdout).trim())) libraryCommit = String(head.stdout).trim();
    }
    if (libraryCommit && kind === "clone") libraryDate = commitDate(library, libraryCommit);
    const done = take(args.target, { name: args.name }, { libraryCommit, libraryDate });
    console.log(`Took the React website starter as "${done.name}" (${done.slug}) into ${done.project}: ${done.files.length} files.`);
    if (!libraryCommit) console.log("Which library commit this is could not be told, so STARTER-SOURCE.json says null for it.");
    if (args.removeLibrary) {
      const r = removeLibrary({ project: done.project, libraryRoot: library, libraryCommit });
      console.log(r.message);
    } else if (done.libraryInside) {
      console.log(`The library copy in ${done.libraryInside}/ is not needed by the site and does no harm if it stays (it is in .gitignore). --remove-library removes it.`);
    }
    console.log("Its dependencies come from the npm registry and the packed blocks in vendor/; nothing was installed.");
    console.log("Next, in the project folder: npm ci, then npm run build (the site is in dist/).");
    console.log("Read AGENTS.md first.");
  } catch (e) {
    fail(e instanceof TakeError ? e.message : `take failed unexpectedly: ${e && e.message ? e.message : e}`, 1);
  }
}
