#!/usr/bin/env node
/**
 * Brings this unit's installed copy of the client unit up to date, so `npm test` never runs against a stale copy.
 * (A copy of units/claude-code-client/scripts/refresh-bridge-copy.mjs without the build step; the two units share no importable place.)
 *
 * Why: .npmrc has install-links=true, so `npm ci` installs the `file:../claude-code-client` dev dependency as a COPY in
 * node_modules/@kaigilb/gilbplatformcode-claude-code-client, and the tests import the client from that copy. This script (the `pretest`
 * and `refresh:client` step) mirrors the folders named by the client package.json "files" (today src) into the copy: new or changed
 * files are copied, files gone from the source are deleted, package.json and README.md are copied when they differ. Nothing else in the
 * copy is touched. Symlinks in the source are not followed. No path outside the copy folder is written or deleted.
 *
 * Exit 0 with one summary line; exit 1 with `client copy missing: run npm ci in units/claude-code-connect first` when the copy is not installed.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

/** Every regular file under `dir` as a sorted list of relative paths (with "/"). Symlinks are skipped unless `withLinks` (the copy side lists them so they can be deleted). */
function listFiles(dir, withLinks = false) {
  const out = [];
  const walk = (d, prefix) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isSymbolicLink()) {
        if (withLinks) out.push(rel);
      } else if (e.isDirectory()) walk(join(d, e.name), rel);
      else if (e.isFile()) out.push(rel);
    }
  };
  walk(dir, "");
  return out.sort();
}

function inside(root, target) {
  const r = resolve(root);
  const t = resolve(target);
  return t === r || t.startsWith(r + sep);
}

function sameBytes(a, b) {
  if (!existsSync(a) || !existsSync(b)) return false;
  if (lstatSync(a).isSymbolicLink() || lstatSync(b).isSymbolicLink()) return false;
  return readFileSync(a).equals(readFileSync(b));
}

/**
 * Mirrors the source unit's published folders into the copy. Both arguments are folders.
 * Returns { changed, removed, version } or { missing: true } when the copy folder does not exist.
 */
export function mirrorCopy(sourceDir, copyDir) {
  if (!existsSync(copyDir)) return { missing: true };
  const pkg = JSON.parse(readFileSync(join(sourceDir, "package.json"), "utf8"));
  const folders = Array.isArray(pkg.files) ? pkg.files.filter((f) => !/[\\/]|^\.\.?$/.test(f) && lstatSync(join(sourceDir, f), { throwIfNoEntry: false })?.isDirectory()) : [];
  let changed = 0;
  let removed = 0;
  const put = (rel) => {
    const from = join(sourceDir, rel);
    const to = join(copyDir, rel);
    if (!inside(copyDir, to)) throw new Error(`refusing to write outside the copy: ${to}`);
    if (sameBytes(from, to)) return;
    mkdirSync(dirname(to), { recursive: true });
    if (existsSync(to) || lstatSync(to, { throwIfNoEntry: false })) rmSync(to, { recursive: true, force: true }); // a changed kind (link or folder) is replaced, never written through
    writeFileSync(to, readFileSync(from));
    changed++;
  };
  for (const folder of folders) {
    const want = new Set(listFiles(join(sourceDir, folder)).map((f) => `${folder}/${f}`));
    for (const rel of want) put(rel);
    for (const f of listFiles(join(copyDir, folder), true)) {
      const rel = `${folder}/${f}`;
      if (want.has(rel)) continue;
      const to = join(copyDir, rel);
      if (!inside(copyDir, to)) throw new Error(`refusing to delete outside the copy: ${to}`);
      rmSync(to, { force: true });
      removed++;
    }
  }
  for (const rel of ["package.json", "README.md"]) if (existsSync(join(sourceDir, rel)) && lstatSync(join(sourceDir, rel)).isFile()) put(rel);
  return { changed, removed, version: pkg.version };
}

const SOURCE_NAME = "claude-code-client";
const COPY_PATH = ["node_modules", "@kaigilb", "gilbplatformcode-claude-code-client"];

export async function main(unitRoot = join(dirname(fileURLToPath(import.meta.url)), "..")) {
  const sourceDir = resolve(unitRoot, "..", SOURCE_NAME);
  const copyDir = join(unitRoot, ...COPY_PATH);
  if (!existsSync(copyDir)) {
    console.log("client copy missing: run npm ci in units/claude-code-connect first");
    return 1;
  }
  const r = mirrorCopy(sourceDir, copyDir);
  console.log(`client copy: ${r.changed} changed, ${r.removed} removed (source ${r.version})`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().then((code) => process.exit(code), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
}
