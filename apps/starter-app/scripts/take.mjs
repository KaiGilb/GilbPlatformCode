#!/usr/bin/env node
// Takes the starter for a new app: copies this folder to a new one, points its units at this library, and renames it.
//
//   node <library>/apps/starter-app/scripts/take.mjs <new-app-folder> --id <app-id> --name "<App name>" [--suffix <vault-suffix>] [--port <port>] [--no-update-check]
//
//   --id      lower-case letters, digits and hyphens: the app's short id (storage keys, package name)
//   --name    the app's name as people read it (sign-in card, header, sign-in email)
//   --suffix  added to a person's own name to name their vault for the app; default: the id without hyphens
//   --port    the app's own dev port; without it the starter's port is kept and you must change it before you run two apps
//   --no-update-check  take the starter as this clone has it, without asking GitHub whether the clone is current (offline work, at your own risk)
//
// It writes only inside <new-app-folder>, which must not exist yet or must be empty. It installs nothing. Before it
// copies, it asks GitHub (read only, `git ls-remote`) which commit main is at and refuses a library clone older than
// that; it writes nothing into the library. `--no-update-check` skips the check. Exit 0 = taken, 1 = refused (it says why), 2 = called wrong.
// The starter's LICENSE is the library's; the taken app gets it as LICENSE-GilbPlatformCode.txt and no `license` field.
import { spawnSync } from "node:child_process";
import { cpSync, realpathSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const STARTER = resolve(dirname(fileURLToPath(import.meta.url)), "..");
/** Not copied: what an install or a build makes, the lock file (its paths are this library's), and this script with its test. */
const LEFT_OUT = new Set(["node_modules", "dist", "proof-out", "package-lock.json", "tsconfig.tsbuildinfo", "scripts/take.mjs", "test/take.test.ts", "LICENSE"]);
/** The licence text of the library goes into a taken app under this name: the app is its owner's, so it has no LICENSE of its own saying otherwise. */
const LICENCE_COPY = "LICENSE-GilbPlatformCode.txt";
/** Ports no app may take: Gilb's own two rigs, and the two tool defaults that collide between projects. */
const REFUSED_PORTS = new Set([5197, 5251, 5173, 8787]);

/** The two marks in README.md around what is for the library only. */
const TAKE_START = "<!-- take: from here to the next take mark is for the library only; take.mjs replaces it in a new app -->\n";
const TAKE_END = "<!-- take: end -->";

export class TakeError extends Error {}

/** The library on GitHub: the one a new app must be taken from the latest main of. */
export const LIBRARY_URL = "https://github.com/KaiGilb/GilbPlatformCode.git";

/** The default git runner: never stops on a credential prompt (it would otherwise wait out the timeout with no word). */
export const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
const runGit = (args) => spawnSync("git", args, { encoding: "utf8", timeout: 30000, env: GIT_ENV });

/**
 * Checks that the library clone holds GitHub's main, asking GitHub read only (`git ls-remote`). Writes nothing into the clone.
 *
 * @param {string} root the library folder (the clone's top)
 * @param {{ url?: string, git?: (args: string[]) => { status: number | null, stdout?: string, stderr?: string } }} [o]
 * @returns {{ head: string, main: string }}
 * @throws {TakeError} when the folder is not a clone, GitHub cannot be reached, or the clone is older than main
 */
export function checkLibraryCurrent(root, { url = LIBRARY_URL, git = runGit } = {}) {
  const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
  const top = git(["-C", root, "rev-parse", "--show-toplevel"]);
  const topPath = top.status === 0 ? String(top.stdout ?? "").trim() : "";
  if (!topPath || real(topPath) !== real(root)) {
    throw new TakeError(`Cannot check that this library is current: ${root} is not a git clone. Take a fresh clone (git clone ${LIBRARY_URL}) and run take.mjs from it, or pass --no-update-check to take the starter as it is.`);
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
    `This library clone is older than GitHub main: it is at ${head.slice(0, 8)}, main is at ${main.slice(0, 8)}. A new app taken from it would miss what was added since, such as the connection to the App Style Studio. Update the clone, then run take.mjs again:\n` +
      `  git -C "${root}" fetch ${url} main && git -C "${root}" merge --ff-only FETCH_HEAD\n` +
      `If the merge refuses (local changes, or a branch of your own), take a fresh clone instead: git clone ${LIBRARY_URL}`,
  );
}

/**
 * Checks what was asked for.
 *
 * @param {{ id?: string, name?: string, suffix?: string, port?: string | number }} o
 * @returns {{ id: string, name: string, suffix: string, port: number | null }}
 * @throws {TakeError} with a plain sentence
 */
export function checkOptions(o) {
  const id = String(o.id ?? "");
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new TakeError("--id must start with a letter and hold only lower-case letters, digits and hyphens.");
  const name = String(o.name ?? "").trim();
  if (!name) throw new TakeError('--name is missing: give the app\'s name as people read it, for example --name "Plant Diary".');
  if (/["\\<>\n]/.test(name)) throw new TakeError('--name must not hold a quote, a backslash, "<", ">" or a line break.');
  const suffix = String(o.suffix ?? id.replace(/-/g, ""));
  if (!/^[a-z0-9]+$/.test(suffix)) throw new TakeError("--suffix must hold only lower-case letters and digits.");
  let port = null;
  if (o.port !== undefined) {
    port = Number(o.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new TakeError("--port must be a whole number from 1024 to 65535.");
    if (REFUSED_PORTS.has(port)) throw new TakeError(`--port ${port} is not free to take: 5197 and 5251 are Gilb's own rigs, 5173 and 8787 are tool defaults that collide.`);
  }
  return { id, name, suffix, port };
}

/** Replaces exactly one occurrence, and refuses when the text to replace is not there: the starter and this script must not drift apart. */
function swap(text, from, to, file) {
  const at = text.indexOf(from);
  if (at < 0 || text.indexOf(from, at + from.length) >= 0) throw new TakeError(`take: expected exactly one ${JSON.stringify(from)} in ${file}. The starter changed; this script must change with it.`);
  return text.slice(0, at) + to + text.slice(at + from.length);
}

/**
 * The new text of one copied file, or the same text for a file that is copied as it is.
 *
 * @param {string} file the path inside the app, with forward slashes
 * @param {string} text the starter's text
 * @param {{ id: string, name: string, suffix: string, port: number | null, unitsPath: string }} o `unitsPath` is the path from the new app to the library's units folder
 * @returns {string}
 */
export function rewriteFile(file, text, o) {
  if (file === "package.json") {
    const pkg = JSON.parse(text);
    pkg.name = o.id;
    pkg.version = "0.1.0";
    delete pkg.license; // the library's licence covers the code taken from it, not the whole app
    pkg.description = `${o.name}: a GilbPlatform app, started from the starter app.`;
    let units = 0;
    for (const group of ["dependencies", "devDependencies"]) {
      for (const [dep, value] of Object.entries(pkg[group] ?? {})) {
        if (typeof value === "string" && value.startsWith("file:../../units/")) {
          pkg[group][dep] = `file:${o.unitsPath}/${value.slice("file:../../units/".length)}`;
          units++;
        }
      }
    }
    if (units === 0) throw new TakeError("take: package.json names no unit of this library. The starter changed; this script must change with it.");
    return JSON.stringify(pkg, null, 2) + "\n";
  }
  if (file === "src/settings.ts") {
    let t = swap(text, 'appId: "starter"', `appId: ${JSON.stringify(o.id)}`, file);
    t = swap(t, 'appName: "Starter"', `appName: ${JSON.stringify(o.name)}`, file);
    return swap(t, 'vaultNameSuffix: "starter"', `vaultNameSuffix: ${JSON.stringify(o.suffix)}`, file);
  }
  if (file === "index.html") return swap(text, "<title>Starter</title>", `<title>${o.name.replace(/&/g, "&amp;")}</title>`, file);
  if (file === "vite.config.mjs" && o.port !== null) {
    let t = swap(text, "// Port 5262 is this app's allocation in the dev-port map (Rule_Code_dev-ports, RuleDevportPinConfig). A new app draws its own.", `// Port ${o.port} is this app's own dev port.`, file);
    t = swap(t, 'server: { port: 5262, strictPort: true, host: "localhost" }', `server: { port: ${o.port}, strictPort: true, host: "localhost" }`, file);
    return swap(t, 'preview: { port: 5262, strictPort: true, host: "localhost" }', `preview: { port: ${o.port}, strictPort: true, host: "localhost" }`, file);
  }
  if (file === "scripts/browser-proof.mjs" && o.port !== null) {
    // The address is written twice: in the comment that says what the script needs, and as the default it uses.
    const t = swap(text, "(default http://localhost:5262)", `(default http://localhost:${o.port})`, file);
    return swap(t, 'process.argv[3] ?? "http://localhost:5262"', `process.argv[3] ?? "http://localhost:${o.port}"`, file);
  }
  if (file === "README.md") {
    // The new app's README is its own: its name as the title, and where it came from in place of how to take the starter.
    const t = swap(text, "# starter-app\n", `# ${o.name}\n`, file);
    const from = t.indexOf(TAKE_START);
    const to = t.indexOf(TAKE_END);
    if (from < 0 || to < from || t.indexOf(TAKE_START, from + 1) >= 0) throw new TakeError(`take: expected one block between the two take marks in ${file}. The starter changed; this script must change with it.`);
    return `${t.slice(0, from)}## Where this app came from\n\nIt was taken from the starter app of the GilbPlatformCode library (\`apps/starter-app\`) with \`scripts/take.mjs\`. Its units are installed as copies from that library clone: the \`file:\` lines in \`package.json\` say where it is. Keep the clone there, or change those lines.\n\nThe code taken from the library is under the GilbPlatformCode Licence, in \`LICENSE-GilbPlatformCode.txt\`; the app and the changes made to it are the owner's.\n${o.port === null ? `\nIt still has the starter's own dev port, 5262. Give it a free port of its own in \`vite.config.mjs\` (never 5197, 5251, 5173 or 8787) before you run it beside another app.\n` : ""}${t.slice(to + TAKE_END.length + 1)}`;
  }
  return text;
}

function filesOf(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = relative(base, join(dir, entry.name)).split(sep).join("/");
    if (LEFT_OUT.has(rel)) continue;
    if (entry.isDirectory()) out.push(...filesOf(join(dir, entry.name), base));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

const REWRITTEN = new Set(["package.json", "src/settings.ts", "index.html", "vite.config.mjs", "scripts/browser-proof.mjs", "README.md"]);

/**
 * Copies the starter to `target` and renames it.
 *
 * @param {string} target the new app's folder; it must not exist or must be empty
 * @param {{ id?: string, name?: string, suffix?: string, port?: string | number }} options
 * @param {{ starter?: string }} [from] the starter folder (default: the one this script is in)
 * @returns {{ target: string, files: string[], options: ReturnType<typeof checkOptions>, unitsPath: string }}
 * @throws {TakeError}
 */
export function take(target, options, from = {}) {
  const starter = from.starter ?? STARTER;
  const o = checkOptions(options);
  const dest = resolve(target);
  if (existsSync(dest) && readdirSync(dest).length > 0) throw new TakeError(`${dest} is not empty. Name a folder that does not exist yet.`);
  const inside = relative(resolve(starter, "..", ".."), dest);
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside))) throw new TakeError("The new app must be outside the library's folder: it is its own project, not a part of the library.");
  const units = resolve(starter, "..", "..", "units");
  const rel = relative(dest, units).split(sep).join("/");
  const unitsPath = isAbsolute(rel) ? units.split(sep).join("/") : rel; // another drive: the full path
  const files = filesOf(starter);
  const licence = join(starter, "LICENSE");
  if (!existsSync(licence)) throw new TakeError(`take: ${licence} is missing. The starter must carry the library's licence; this script must not take it without.`);
  mkdirSync(dest, { recursive: true });
  for (const file of files) {
    const to = join(dest, file);
    mkdirSync(dirname(to), { recursive: true });
    if (REWRITTEN.has(file)) writeFileSync(to, rewriteFile(file, readFileSync(join(starter, file), "utf8"), { ...o, unitsPath }));
    else cpSync(join(starter, file), to);
  }
  cpSync(licence, join(dest, LICENCE_COPY));
  files.push(LICENCE_COPY);
  return { target: dest, files, options: o, unitsPath };
}

export function parseArgs(argv) {
  const out = { target: undefined, options: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--no-update-check") out.noUpdateCheck = true;
    else if (a.startsWith("--")) {
      const key = a.slice(2);
      if (!["id", "name", "suffix", "port"].includes(key) || argv[i + 1] === undefined) return null;
      out.options[key] = argv[++i];
    } else if (out.target === undefined) out.target = a;
    else return null;
  }
  return out.target === undefined ? null : out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href) {
  const args = parseArgs(process.argv.slice(2));
  if (!args) {
    console.error('usage: node take.mjs <new-app-folder> --id <app-id> --name "<App name>" [--suffix <vault-suffix>] [--port <port>] [--no-update-check]');
    process.exit(2);
  }
  try {
    const library = resolve(STARTER, "..", "..");
    if (args.noUpdateCheck) {
      const head = runGit(["-C", library, "rev-parse", "HEAD"]);
      const sha = head.status === 0 ? String(head.stdout).trim().slice(0, 8) : "";
      console.error(`Not checked against GitHub main (--no-update-check): this library is at ${sha || "an unknown commit"}. A new app taken from it may miss what was added since.`);
    } else checkLibraryCurrent(library);
    const done = take(args.target, args.options);
    console.log(`Took the starter as "${done.options.name}" (${done.options.id}) into ${done.target}: ${done.files.length} files.`);
    console.log(`Its units are installed from ${done.unitsPath} (this library). Keep the library where it is, or change those paths in package.json.`);
    if (done.options.port === null) console.log("The dev port is still the starter's, 5262. Give the app its own in vite.config.mjs before you run it beside another app.");
    console.log("Next, in the new folder: npm install, then npm test, then npm run dev:fake. The README says the rest.");
  } catch (e) {
    if (!(e instanceof TakeError)) throw e;
    console.error(e.message);
    process.exit(1);
  }
}
