#!/usr/bin/env node
/**
 * Brings this unit's installed copy of the bridge unit up to date, so `npm test` never runs against a stale copy.
 *
 * Why: .npmrc has install-links=true, so `npm ci` installs the `file:../claude-code-bridge` dev dependency as a COPY in
 * node_modules/@kaigilb/gilbplatformcode-claude-code-bridge. The tests import the bridge, fake-claude and fake-codex from that copy.
 * When the bridge unit changes, the copy stays old until it is refreshed. This script does that (it is the `pretest` and `refresh:bridge` step).
 *
 *   1. Build: when ../claude-code-bridge has typescript installed, run its buildAll() (returns the built files' text, writes nothing)
 *      and write only the files in bridge/ whose text differs from the file on disk. Otherwise the build is skipped and said so.
 *   2. Mirror: copy the folders named by the bridge package.json "files" (today src and bridge) into the copy: new or changed files are
 *      copied, files that are gone from the source are deleted from the copy. package.json and README.md are copied when they differ.
 *      Nothing else in the copy is touched (a nested node_modules stays). Symlinks in the source are not followed (skipped).
 *      No path outside the copy folder is ever written or deleted.
 *
 * Exit 0 with one summary line; exit 1 with `bridge copy missing: run npm ci in units/claude-code-client first` when the copy is not installed.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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

/** Writes the bridge's built files that differ from disk. Returns the names written, or null when the build is skipped (no typescript there). */
export async function rebuildBridge(bridgeDir, log = console.log) {
  if (!existsSync(join(bridgeDir, "node_modules", "typescript"))) {
    log("bridge build skipped (no node_modules in claude-code-bridge)");
    return null;
  }
  const { buildAll } = await import(pathToFileURL(join(bridgeDir, "scripts", "build-bridge.mjs")).href);
  const built = buildAll(); // measured: keys are the target paths relative to the bridge unit, "bridge/bridge.mjs" and "bridge/vite-plugin.mjs" (the build script header says bare names; it is wrong)
  const written = [];
  for (const [name, text] of Object.entries(built)) {
    const file = join(bridgeDir, name);
    if (!inside(bridgeDir, file)) throw new Error(`refusing to write outside the bridge unit: ${file}`);
    if (existsSync(file) && readFileSync(file, "utf8") === text) continue;
    writeFileSync(file, text);
    written.push(name);
    log(`rebuilt ${name}`);
  }
  if (written.length === 0) log("bridge build up to date");
  return written;
}

const SOURCE_NAME = "claude-code-bridge";
const COPY_PATH = ["node_modules", "@kaigilb", "gilbplatformcode-claude-code-bridge"];

export async function main(unitRoot = join(dirname(fileURLToPath(import.meta.url)), "..")) {
  const sourceDir = resolve(unitRoot, "..", SOURCE_NAME);
  const copyDir = join(unitRoot, ...COPY_PATH);
  if (!existsSync(copyDir)) {
    console.log("bridge copy missing: run npm ci in units/claude-code-client first");
    return 1;
  }
  await rebuildBridge(sourceDir);
  const r = mirrorCopy(sourceDir, copyDir);
  console.log(`bridge copy: ${r.changed} changed, ${r.removed} removed (source ${r.version})`);
  return 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main().then((code) => process.exit(code), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(2); });
}
