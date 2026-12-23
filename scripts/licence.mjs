#!/usr/bin/env node
// Every folder with a package.json under units/, web-units/, web-units-react/, apps/ and web-apps/ carries the same LICENSE as the top of the repository,
// and its package.json says `"license": "SEE LICENSE IN LICENSE"`. A unit is taken on its own (npm pack of one folder), so
// the licence must travel inside each folder.
// Usage: node scripts/licence.mjs check [--repo <path>]   report each folder whose LICENSE or license field is wrong
//        node scripts/licence.mjs write [--repo <path>]   put both right, touching nothing else
// package.json is edited as text (one line added or one value replaced), never re-serialised, so hand formatting stays.
// Exit: 0 ok · 1 a fault (check) · 2 bad input (no top LICENSE, unreadable package.json, unknown command).
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const FIELD = "SEE LICENSE IN LICENSE";
const FOLDERS = ["units", "web-units", "web-units-react", "apps", "web-apps"];
const FIX = "node scripts/licence.mjs write";

export class LicenceError extends Error {}

/** The top LICENSE as bytes. */
export function topLicence(repo) {
  const file = join(repo, "LICENSE");
  if (!existsSync(file) || !statSync(file).isFile()) throw new LicenceError(`no LICENSE at the top of ${repo}`);
  return readFileSync(file);
}

/** Every folder directly under units/, web-units/, web-units-react/, apps/ and web-apps/ that has a package.json, as "units/name", sorted. */
export function folders(repo) {
  const out = [];
  for (const top of FOLDERS) {
    const base = join(repo, top);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base).sort()) {
      if (statSync(join(base, name)).isDirectory() && existsSync(join(base, name, "package.json"))) out.push(`${top}/${name}`);
    }
  }
  return out;
}

// A small JSON scanner: it finds where each top-level member's value sits in the text, so a nested "version" is never mistaken.
function scan(text) {
  let i = 0;
  const ws = () => { while (i < text.length && " \t\r\n".includes(text[i])) i++; };
  const fail = (m) => { throw new LicenceError(`not JSON I can scan: ${m} at ${i}`); };
  const str = () => {
    if (text[i] !== '"') fail("expected a string");
    const s = i++;
    while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    if (i >= text.length) fail("unterminated string");
    i++;
    return text.slice(s, i);
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '"') return void str();
    if (c === "{" || c === "[") {
      const close = c === "{" ? "}" : "]";
      i++; ws();
      if (text[i] === close) { i++; return; }
      for (;;) {
        ws();
        if (c === "{") { str(); ws(); if (text[i++] !== ":") fail("expected :"); }
        value(); ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === close) { i++; return; }
        fail("expected , or close");
      }
    }
    const m = /^[^\s,\]}]+/.exec(text.slice(i));
    if (!m) fail("expected a value");
    i += m[0].length;
  };
  ws();
  if (text[i] !== "{") fail("expected {");
  i++; ws();
  const members = new Map();
  if (text[i] === "}") return members;
  for (;;) {
    ws();
    const key = JSON.parse(str());
    ws();
    if (text[i++] !== ":") fail("expected :");
    ws();
    const start = i;
    value();
    members.set(key, { start, end: i });
    ws();
    if (text[i] === ",") { i++; continue; }
    if (text[i] === "}") return members;
    fail("expected , or }");
  }
}

/**
 * The package.json text with `"license": "SEE LICENSE IN LICENSE"`: the value replaced when the field is there, else one
 * line inserted directly after the top-level "version" line, same indent and line ending. Pure. Throws LicenceError, and
 * never returns text that is not the old object plus `license`.
 */
export function withField(text) {
  const old = JSON.parse(text);
  const m = scan(text);
  const want = JSON.stringify(FIELD);
  let out;
  if (m.has("license")) {
    const { start, end } = m.get("license");
    out = text.slice(0, start) + want + text.slice(end);
  } else {
    if (!m.has("version")) throw new LicenceError("package.json has no top-level version to put the field after");
    const { end } = m.get("version");
    const lineStart = text.lastIndexOf("\n", end - 1) + 1;
    const indent = /^[ \t]*/.exec(text.slice(lineStart))[0];
    if (text.slice(lineStart, m.get("version").start).replace(/\s+/g, "") !== '"version":') throw new LicenceError("the version line holds more than the version");
    const tail = /^[ \t]*(,?)[ \t]*(\r?\n)/.exec(text.slice(end));
    if (!tail) throw new LicenceError("the version line does not end the line");
    const eol = tail[2];
    const at = end + tail[0].length;
    const comma = tail[1];
    out = comma
      ? text.slice(0, at) + `${indent}"license": ${want},${eol}` + text.slice(at)
      : text.slice(0, end) + `,${eol}${indent}"license": ${want}${eol}` + text.slice(at); // version was the last member
  }
  let now;
  try { now = JSON.parse(out); } catch (e) { throw new LicenceError(`the edit does not parse: ${e.message}`); }
  if (!isDeepStrictEqual(now, { ...old, license: FIELD })) throw new LicenceError("the edit changed more than the license field");
  return out;
}

/** One fault per folder per kind: [{ dir, what }]. Throws LicenceError on bad input. */
export function faults(repo) {
  const top = topLicence(repo);
  const out = [];
  for (const dir of folders(repo)) {
    const file = join(repo, dir, "LICENSE");
    if (!existsSync(file)) out.push({ dir, what: "LICENSE is missing" });
    else if (!readFileSync(file).equals(top)) out.push({ dir, what: "LICENSE differs from the top LICENSE" });
    let pkg;
    try { pkg = JSON.parse(readFileSync(join(repo, dir, "package.json"), "utf8")); }
    catch (e) { throw new LicenceError(`${dir}/package.json cannot be read: ${e.message}`); }
    if (!("license" in pkg)) out.push({ dir, what: 'package.json has no "license" field' });
    else if (pkg.license !== FIELD) out.push({ dir, what: `package.json "license" is ${JSON.stringify(pkg.license)}, want ${JSON.stringify(FIELD)}` });
  }
  return out;
}

/** Puts every folder right. Returns { licences, packages } counts written. A package.json whose edit fails is left as it was and named in the error. */
export function writeAll(repo) {
  const top = topLicence(repo);
  let licences = 0, packages = 0;
  for (const dir of folders(repo)) {
    const file = join(repo, dir, "LICENSE");
    if (!existsSync(file) || !readFileSync(file).equals(top)) { writeFileSync(file, top); licences++; }
    const pj = join(repo, dir, "package.json");
    const text = readFileSync(pj, "utf8");
    let next;
    try { next = withField(text); } catch (e) { throw new LicenceError(`${dir}/package.json left as it was: ${e.message}`); }
    if (next !== text) { writeFileSync(pj, next); packages++; }
  }
  return { licences, packages };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const usage = () => { console.error("usage: node scripts/licence.mjs check|write [--repo <path>]"); process.exit(2); };
  const cmd = argv[0];
  if (cmd !== "check" && cmd !== "write") usage();
  let repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const rest = argv.slice(1);
  if (rest.length) {
    if (rest[0] !== "--repo" || !rest[1] || rest.length > 2) usage();
    repo = resolve(rest[1]);
  }
  try {
    if (cmd === "write") {
      const { licences, packages } = writeAll(repo);
      console.log(`${licences} LICENSE file(s) written, ${packages} package.json file(s) changed`);
    } else {
      const bad = faults(repo);
      for (const f of bad) console.error(`${f.dir}: ${f.what}`);
      if (bad.length) { console.error(`${bad.length} fault(s); run: ${FIX}`); process.exit(1); }
      console.log(`every folder (${folders(repo).length}) carries the top LICENSE and the license field`);
    }
  } catch (e) {
    if (!(e instanceof LicenceError)) throw e;
    console.error(e.message);
    process.exit(2);
  }
}
