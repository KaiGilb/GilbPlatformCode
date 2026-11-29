/**
 * Sign commit (0.4.3, redesigned): works out the exact bytes of the next bridge file from ONE pull request commit, without running any repository code and
 * without a checkout. This file replaces the old worktree-and-child design (the child ran the pull request's code under sandbox-exec and could be walked out of
 * it, could print a false hash, and read other credentials; review round 1, F1 to F8).
 *
 * THE RULE: the bridge runs no repository code and makes no worktree. It only
 *  1. fetches the commit's objects into a bridge-owned BARE cache (`git fetch --no-tags --no-recurse-submodules origin <sha>`),
 *  2. reads files with `git cat-file blob <sha>:<path>` (never with filters; a symlink or submodule entry is refused; every read is capped),
 *  3. unpacks the vendored tarball IN MEMORY (gunzip with an output cap, then a strict ustar reader), and
 *  4. computes the bytes with the RUNNING bridge's own injector (`injectBridge`, bridgeInject.ts) on the tarball's `bridge.mjs`, and hashes them itself.
 * The only program ever started is git. Every git call has a fixed minimal environment and the hardening flags in `realGit`.
 *
 * WHAT IS CHECKED BEFORE THE BYTES ARE TRUSTED (anchors and refusals):
 *  - the fetched commit is the commit on the card;
 *  - the tarball's sha512 equals the `integrity` in the app's package-lock.json at the same commit (consistency only: the lock is the pull request's own file);
 *  - THE RELEASE ANCHOR (main is not the pull request's to write). The vendored `SOURCE` file names a GilbPlatformCode commit that is on the FIRST-PARENT history of
 *    that repository's `main` (a second bridge-owned bare cache; the walk is bounded). The bridge file SOURCE carries must be THE bridge file of main's newest first-parent
 *    commit that touches it, and that file must parse and say the version asked: BRIDGE_BUILD does not change with every edit of the file, and a version main has moved past
 *    must not be signable, so nothing is skipped (a commit that cannot be read, a line that does not parse or a deleted file refuses: "main has a newer bridge build (<v>); vendor
 *    that", "the newest bridge build on main cannot be read"). And EVERY file of the vendored package must be
 *    byte for byte the file of that commit under units/claude-code-bridge (compared by git blob id, no extra reads), so no part of the package is the pull request's;
 *  - the tarball's package.json version and the bridge file's own BRIDGE_BUILD both equal the version asked for;
 *  - the repository's `bridge-update-keys.json` equals the bridge's OWN update keys (a pull request cannot swap the keys; key rotation is held, not built here);
 *  - INJECTOR SKEW RULE: the tarball's injector (the marked block in its vite-plugin.mjs) must be byte for byte the running bridge's own injector. If it is not,
 *    the bridge refuses: "injector changed - install a bridge release with it first". The app's build-time signature check still refuses any mismatch.
 *
 * Imports only fs, path, crypto and zlib (scripts/build-bridge.mjs inlines this file); child_process is injected (`spawn`), never imported.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import type { ChildProcess, SpawnOptions } from "node:child_process";
import type { InjectOptions } from "./bridgeInject.js";

/** What one git call gave back. `code` -1: git could not start, was stopped for time, or printed more than allowed. */
export interface GitResult { code: number; out: Buffer; stderr: string; timedOut?: boolean | undefined; tooBig?: boolean | undefined }
/** Runs git with exactly these arguments (no shell) and never rejects. The hardening is the runner's, not the caller's. */
export type GitRun = (args: string[], o: { cwd?: string | undefined; maxOut?: number | undefined; timeoutMs?: number | undefined; watch?: { dir: string; maxBytes: number } | undefined }) => Promise<GitResult>;
export type SpawnImpl = (file: string, args: string[], o: SpawnOptions) => ChildProcess;
export type Res<T extends object = object> = ({ ok: true } & T) | { ok: false; reason: string };

/** The injector the bridge computes with: its own function, the sha256 of its source block, and how to find that block in a vite-plugin.mjs text. */
export interface InjectorConfig {
  inject: (source: string, o: InjectOptions) => string;
  /** sha256 of the injector block as built into this bridge (INJECTOR_SHA256). Empty: signing is not offered. */
  sha256: string;
  /** Test-only: another way to find the injector text in the tarball's vite-plugin.mjs. Default `injectorBlockOf`. */
  extract?: ((pluginText: string) => string | null) | undefined;
}

export interface SignCommitConfig {
  /** The bridge's bare cache of the app repository (host-chosen path inside the sign area). */
  repoDir: string;
  /** The bridge's bare cache of GilbPlatformCode (a second one: the two histories never mix). */
  platformDir: string;
  /** A folder only the bridge uses: git's HOME and the place of its empty global config. */
  homeDir: string;
  /** The app repository address (host-written GILBAPP_REMOTE), compared as a whole string with the cache's origin. */
  remote: string;
  /** The GilbPlatformCode address (host-written PLATFORM_REMOTE). */
  platformRemote: string;
  run: GitRun;
  /** The absolute path of the git the runner starts (from `resolveGit`). Empty: signing is not offered. */
  gitPath?: string | undefined;
  injector: InjectorConfig;
  /** The host-written values the injector writes: allowedOrigins, updateOrigin, updateKeys (the bridge's own) and the other host lines. */
  inject: InjectOptions;
  /** Host-written address of the live signed manifest (LIVE_SIG_URL). */
  liveSigUrl?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  /** Test-only: a shorter first-parent walk than FIRST_PARENT_WALK, to prove the bound. */
  limits?: { firstParent?: number | undefined } | undefined;
  /** Test-only: now, for the stale lock age. */
  now?: (() => number) | undefined;
}

/** The pinned name of the vendored package in the app's lock file. */
export const PACKAGE_NAME = "@kaigilb/gilbplatformcode-claude-code-bridge";
const LOCK_KEY = `node_modules/${PACKAGE_NAME}`;
/** Where the platform repository keeps the built bridge file. */
export const PLATFORM_UNIT_DIR = "units/claude-code-bridge";
export const PLATFORM_BRIDGE_PATH = `${PLATFORM_UNIT_DIR}/bridge/bridge.mjs`;
/** The file in the app repository that holds the signature main serves today. */
export const MAIN_SIG_FILE = "public/claude-code-bridge.sig.json";
/** The only folder entries a package may list. */
export const TAR_FOLDERS: readonly string[] = ["package", "package/bridge", "package/src"];
export const KEYS_FILE = "bridge-update-keys.json";
/** Fetch size caps (a watchdog on the cache folder, see realGit): the app cache holds one pull request's objects; the platform cache holds main's whole history (about 80 MB today). */
/** A fetch that does not answer in this time is refused (a hung server must not hold a request for minutes). The platform cache's FIRST fetch is its whole history (about 80 MB), so that one alone may take longer. */
export const FETCH_TIMEOUT_MS = 60_000;
export const FIRST_PLATFORM_FETCH_TIMEOUT_MS = 300_000;
export const NO_ANSWER = "the repository did not answer in time";
export const APP_CACHE_CAP = 200 * 1024 * 1024;
export const PLATFORM_CACHE_CAP = 400 * 1024 * 1024;
/** How far the walk looks for SOURCE: commits on main's first-parent history. (The newest change to the bridge file is simply the first one found.) */
export const FIRST_PARENT_WALK = 5000;
export const BLOB_CAP = 20 * 1024 * 1024;
export const JSON_CAP = 4 * 1024 * 1024;
/** What the gunzipped tarball may be, and the biggest single file the reader copies out of it. */
export const TAR_CAP = 64 * 1024 * 1024;
export const TAR_FILE_CAP = 8 * 1024 * 1024;
/** The marker line of the injector block (scripts/build-bridge.mjs INJECTOR_MARKER) and the line that closes it. */
export const INJECTOR_MARKER = "/* inlined from src/bridgeInject.ts by build-bridge.mjs; do not edit */";
const INJECTOR_OPEN = "const { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin } = (() => { ";
const INJECTOR_CLOSE = "\nreturn { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin };\n})();";
export const SKEW_MESSAGE = "injector changed - install a bridge release with it first";

const SHA40 = /^[0-9a-f]{40}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const LOCK_STALE_MS = 15 * 60 * 1000;
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const firstLine = (s: string) => s.trim().split("\n")[0]!.slice(0, 200);
const sha256Of = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");

// --- Argument checks ------------------------------------------------------------------------------------------------

/** @returns null when `b` is a branch name this file accepts (it is only a label on the card now), else the plain reason. */
export function checkBranch(b: unknown): string | null {
  if (typeof b !== "string" || !BRANCH.test(b)) return "the branch name is not allowed (letters, digits, dot, dash, underscore and slash only, and it cannot start with a dash)";
  if (b.includes("..") || b.includes("//") || b.endsWith("/") || b.endsWith(".") || b.endsWith(".lock") || /(^|\/)\./.test(b)) return "the branch name is not allowed (a dot or slash in a place git refuses)";
  return null;
}
/** @returns null when `s` is a full lowercase 40-hex commit id, else the plain reason. */
export function checkSha(s: unknown): string | null {
  return typeof s === "string" && SHA40.test(s) ? null : "the commit id must be 40 lowercase hex characters";
}
/** A bridge build number: three dot-separated numbers, no leading zero, nothing else (no "v", no pre-release or build suffix, no spaces). Use `semverOk` (it also bounds each number and the length). */
export const SEMVER = /^(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})\.(0|[1-9]\d{0,9})$/;
/** Each number at most 2^31-1, the whole string at most 64 characters. */
export function semverOk(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 64) return false;
  const m = SEMVER.exec(v);
  return m !== null && [m[1], m[2], m[3]].every((x) => Number(x) <= 2147483647);
}
/** @returns null when `v` is a version this file accepts, else the plain reason. */
export function checkVersionArg(v: unknown): string | null {
  return semverOk(v) ? null : "the version must be three numbers like 0.4.3";
}
/** @returns null when `s` is a lowercase 64-hex sha256, else the plain reason. */
export function checkSha256(s: unknown): string | null {
  return typeof s === "string" && HEX64.test(s) ? null : "the sha256 must be 64 lowercase hex characters";
}
/** Compares two versions number by number: -1, 0 or 1; null when either is not a SEMVER (so a caller can only refuse on it). */
export function compareSemver(a: unknown, b: unknown): number | null {
  if (!semverOk(a) || !semverOk(b)) return null;
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i]! !== y[i]!) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}

// --- The real git runner ----------------------------------------------------------------------------------------------

/** The one place git is run from: macOS's own /usr/bin/git (SIP-protected). No Homebrew or /usr/local fallback: those folders can be written by the person's own programs. */
export const GIT_PATHS: readonly string[] = ["/usr/bin/git"];
/** The PATH git gets: system folders only. */
export const GIT_PATH_ENV = "/usr/bin:/bin";
/** Why a path is not a git the bridge will run, or null when it is: the binary (after links) and every folder above it must be owned by root and not writable by group or others. */
export function gitUntrusted(p: string, o: { stat?: (p: string) => { uid: number; mode: number }; realpath?: (p: string) => string } = {}): string | null {
  const stat = o.stat ?? ((x: string) => fs.statSync(x)), real = o.realpath ?? ((x: string) => fs.realpathSync(x));
  let r: string;
  try { r = real(p); } catch { return `${p} cannot be resolved`; }
  for (let d = r; ; d = path.dirname(d)) {
    let st: { uid: number; mode: number };
    try { st = stat(d); } catch { return `${d} cannot be looked at`; }
    if (st.uid !== 0) return `${d} is not owned by root`;
    if ((st.mode & 0o022) !== 0) return `${d} can be written by group or others`;
    if (d === path.dirname(d)) break;
  }
  return null;
}
/** @returns the first of the candidates that exists, is absolute and passes `gitUntrusted`; else `path: null` and the reason (logged; signing is then not offered). */
export function resolveGit(o: { exists?: (p: string) => boolean; candidates?: readonly string[]; untrusted?: (p: string) => string | null } = {}): { path: string | null; reason: string } {
  const exists = o.exists ?? fs.existsSync, untrusted = o.untrusted ?? ((p: string) => gitUntrusted(p));
  const reasons: string[] = [];
  for (const p of o.candidates ?? GIT_PATHS) {
    if (!path.isAbsolute(p)) { reasons.push(`${p} is not an absolute path`); continue; }
    let there = false;
    try { there = exists(p); } catch { /* not there */ }
    if (!there) { reasons.push(`${p} does not exist`); continue; }
    const bad = untrusted(p);
    if (bad) { reasons.push(`${p}: ${bad}`); continue; }
    return { path: p, reason: "" };
  }
  return { path: null, reason: `no usable git (${reasons.join("; ")})` };
}

/**
 * Options on EVERY git call. `-c` beats any config file. No repository hook can run (hooksPath), no filter or lfs program can run on a read, no external or
 * file transport is used unless a test asks, no file-system monitor starts.
 */
export function gitFlags(allowFile: boolean): string[] {
  return [
    "-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", `protocol.file.allow=${allowFile ? "always" : "never"}`, "-c", "protocol.ext.allow=never",
    "-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false", "-c", "core.autocrlf=false",
    // No background `gc --auto` (it would leave our process group and touch the cache while the next call runs); every fetched object is checked.
    "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true",
  ];
}

/**
 * The environment of every git call: only these variables, never ours. HOME is the bridge's own folder and the global config is an EMPTY file there, so the
 * person's own git config (aliases, url rewrites, lfs, hooks, credential helpers) has no effect; no system config; no prompt; no askpass program.
 */
export function gitEnv(homeDir: string, from: NodeJS.ProcessEnv = process.env, platform: string = process.platform, pathEnv?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    GIT_CONFIG_GLOBAL: path.join(homeDir, "gitconfig-empty"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/bin/false", HOME: homeDir,
  };
  if (pathEnv !== undefined) env.PATH = pathEnv;
  else if (typeof from.PATH === "string") env.PATH = from.PATH;
  if (platform === "win32") for (const k of ["SystemRoot", "TEMP", "TMP"]) if (typeof from[k] === "string") env[k] = from[k];
  return env;
}

/**
 * Makes the real runner. `spawnImpl` is node's spawn (handed in because this file cannot import child_process). Never a shell. The child leads its own process group
 * (off Windows) and on a timeout or too much output the WHOLE group is killed, so a helper git started cannot outlive the call (review F7).
 * @param o.homeDir - the bridge's own folder (git's HOME; holds the empty global config)
 * @param o.gitPath - production: an absolute path from `resolveGit`; `pathEnv` - production: GIT_PATH_ENV (tests leave both out and use git from their PATH)
 * @param o.allowFile - TEST-ONLY: let git use a local path or file:// remote (the real remotes are https)
 */
export function realGit(spawnImpl: SpawnImpl, o: { homeDir: string; gitPath?: string | undefined; pathEnv?: string | undefined; allowFile?: boolean | undefined; timeoutMs?: number | undefined; env?: NodeJS.ProcessEnv | undefined; platform?: string | undefined }): GitRun {
  const platform = o.platform ?? process.platform;
  return (args, run) => new Promise((resolve) => {
    const maxOut = run.maxOut ?? 1024 * 1024;
    const timeoutMs = run.timeoutMs ?? o.timeoutMs ?? 120_000;
    let child: ChildProcess;
    try {
      fs.mkdirSync(o.homeDir, { recursive: true });
      fs.writeFileSync(path.join(o.homeDir, "gitconfig-empty"), "", { mode: 0o600 });
      child = spawnImpl(o.gitPath ?? "git", [...gitFlags(o.allowFile === true), ...args], {
        cwd: run.cwd ?? o.homeDir, env: gitEnv(o.homeDir, o.env ?? process.env, platform, o.pathEnv), shell: false, windowsHide: true, detached: platform !== "win32", stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (e) {
      resolve({ code: -1, out: Buffer.alloc(0), stderr: e instanceof Error ? e.message : String(e) });
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0, errText = "", done = false, timedOut = false, tooBig = false;
    const killGroup = () => {
      try {
        if (platform !== "win32" && typeof child.pid === "number") process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch { try { child.kill("SIGKILL"); } catch { /* already gone */ } }
    };
    const finish = (code: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (watcher) clearInterval(watcher);
      resolve({ code, out: Buffer.concat(chunks), stderr: errText, ...(timedOut ? { timedOut } : {}), ...(tooBig ? { tooBig } : {}) });
    };
    const timer = setTimeout(() => { timedOut = true; killGroup(); finish(-1); }, timeoutMs);
    // A size watchdog (git has no size limit for a fetch): the folder is measured twice a second and the whole group is killed once it is over the cap.
    const watcher = run.watch ? setInterval(() => { if (dirBytes(run.watch!.dir, run.watch!.maxBytes) > run.watch!.maxBytes) { tooBig = true; killGroup(); finish(-1); } }, 400) : null;
    child.stdout?.on("data", (c: Buffer) => {
      size += c.length;
      if (size > maxOut) { tooBig = true; killGroup(); finish(-1); return; }
      chunks.push(c);
    });
    child.stderr?.on("data", (c: Buffer) => { if (errText.length < 8192) errText += c.toString("utf8"); });
    child.on("error", (e) => { errText += e.message; finish(-1); });
    child.on("close", (code) => finish(typeof code === "number" ? code : -1));
  });
}

/** The bytes under a folder, counting stops once it passes `stopAt` (so a huge folder is not walked to the end). Links are not followed. */
export function dirBytes(dir: string, stopAt: number): number {
  let total = 0;
  const walk = (d: string) => {
    let names: string[];
    try { names = fs.readdirSync(d); } catch { return; }
    for (const n of names) {
      if (total > stopAt) return;
      const p = path.join(d, n);
      let st: fs.Stats;
      try { st = fs.lstatSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p); else total += st.size;
    }
  };
  walk(dir);
  return total;
}

/** Runs git against one bare cache (`--git-dir`), so no working folder or config of any other repository is ever consulted. */
const git = (cfg: SignCommitConfig, dir: string, args: string[], o: { maxOut?: number; timeoutMs?: number; watch?: { dir: string; maxBytes: number } } = {}): Promise<GitResult> =>
  cfg.run([`--git-dir=${dir}`, ...args], { cwd: cfg.homeDir, ...o });
const text = (r: GitResult) => r.out.toString("utf8");

// --- The lock around a cache ----------------------------------------------------------------------------------------------

/** Runs `fn` holding `<dir>.lock` (created with the exclusive flag, so two requests cannot fetch into one cache at once). A lock older than 15 minutes is a dead one. */
async function withLock<T extends object>(cfg: SignCommitConfig, dir: string, fn: () => Promise<Res<T>>): Promise<Res<T>> {
  const lock = `${dir}.lock`;
  try { fs.mkdirSync(path.dirname(lock), { recursive: true }); } catch { /* the open below says it */ }
  let fd: number | null = null;
  for (let attempt = 0; attempt < 2 && fd === null; attempt++) {
    try {
      fd = fs.openSync(lock, "wx", 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") return fail("could not take the lock on the signing cache");
      let stale = false, seenAt = 0;
      try { seenAt = fs.statSync(lock).mtimeMs; stale = (cfg.now?.() ?? Date.now()) - seenAt > LOCK_STALE_MS; } catch { stale = true; }
      if (!stale) return fail("another signing step is using the cache; try again in a minute");
      // Atomic takeover (as in signer.ts): the stale lock is MOVED to a name of our own (only one of two racing requests can move it) and looked at once more. If what we moved
      // is not the lock we judged stale (the other request had already replaced it, so we moved ITS fresh one), it is put back and we refuse.
      const mine = `${lock}.stale-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
      try { fs.renameSync(lock, mine); } catch { continue; }
      let movedAt = -1;
      try { movedAt = fs.statSync(mine).mtimeMs; } catch { /* gone */ }
      if (movedAt !== seenAt) {
        try { fs.renameSync(mine, lock); } catch { try { fs.unlinkSync(mine); } catch { /* ignore */ } }
        return fail("another signing step is using the cache; try again in a minute");
      }
      try { fs.unlinkSync(mine); } catch { /* ignore */ }
    }
  }
  if (fd === null) return fail("could not take the lock on the signing cache");
  try {
    return await fn();
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(lock); } catch { /* ignore */ }
  }
}

// --- The caches and the fetch ---------------------------------------------------------------------------------------------

/** The only keys a cache made by the bridge has in its own config (`git init --bare` and `git remote add origin`), with the values the bridge expects where they matter. */
const CACHE_CONFIG_KEYS = new Set(["core.repositoryformatversion", "core.filemode", "core.bare", "core.logallrefupdates", "core.ignorecase", "core.precomposeunicode", "core.symlinks", "remote.origin.url", "remote.origin.fetch"]);
/** @returns null when the `git config --local --list -z` output holds only those keys (with the right bare flag, origin url and fetch refspec), else the first thing wrong. */
export function unexpectedConfig(listZ: string, remote: string): string | null {
  for (const entry of listZ.split("\0").filter((x) => x !== "")) {
    const nl = entry.indexOf("\n");
    const key = nl === -1 ? entry : entry.slice(0, nl), value = nl === -1 ? "" : entry.slice(nl + 1);
    if (!CACHE_CONFIG_KEYS.has(key)) return `unexpected setting ${key.slice(0, 60)}`;
    if (key === "core.bare" && value !== "true") return "core.bare is not true";
    if (key === "core.repositoryformatversion" && value !== "0") return "an unexpected repository format";
    if (key === "remote.origin.url" && value !== remote) return "the origin is not the expected repository";
    if (key === "remote.origin.fetch" && value !== "+refs/heads/*:refs/remotes/origin/*") return "an unexpected fetch refspec";
  }
  return null;
}

/** Makes the bare cache when it is missing (no templates, so no hooks), or checks the existing one is bare and its origin is `remote`. */
async function ensureCache(cfg: SignCommitConfig, dir: string, remote: string): Promise<Res> {
  if (typeof remote !== "string" || remote === "" || remote.startsWith("-")) return fail("the repository address is not set");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    const i = await cfg.run(["init", "--bare", "--template=", "--", dir], { cwd: cfg.homeDir });
    if (i.code !== 0) return fail(`could not make the signing cache (${firstLine(i.stderr) || "git failed"})`);
    const a = await git(cfg, dir, ["remote", "add", "origin", "--", remote]);
    if (a.code !== 0) return fail("could not set the signing cache's origin");
  }
  const bare = await git(cfg, dir, ["rev-parse", "--is-bare-repository"]);
  if (bare.code !== 0 || text(bare).trim() !== "true") return fail("the signing cache is not a bare git folder");
  const url = await git(cfg, dir, ["config", "--get", "remote.origin.url"]);
  if (url.code !== 0 || text(url).trim() !== remote) return fail("the signing cache's origin is not the expected repository");
  // The cache's own config may hold only what the bridge wrote when it made the cache. Any other key (an include, a url rewrite, http or credential settings, a hook path,
  // a program to run) means someone changed it: the cache is refused and removed, and the next request makes a clean one.
  const cf = await git(cfg, dir, ["config", "--local", "--list", "-z"], { maxOut: 64 * 1024 });
  const bad = cf.code !== 0 ? "it could not be read" : unexpectedConfig(text(cf), remote);
  if (bad) { tooBigCache(dir); return fail(`the signing cache's own configuration was changed (${bad}); it was removed`); }
  return { ok: true };
}

/** A fetch that grew past its cap leaves a cache full of what it fetched: the cache is removed, so the next request starts clean. */
function tooBigCache(dir: string): void { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* the next ensureCache says what is wrong */ } }

/**
 * Fetches what a signing needs, and nothing else: the app repository's commit named on the card (plus main, for the version rule), and GilbPlatformCode's main
 * (for the ancestor check). Submodules are never fetched. The fetched commit must be exactly `sha` and a commit.
 */
export async function fetchCommit(cfg: SignCommitConfig, sha: string): Promise<Res> {
  const bad = checkSha(sha);
  if (bad) return fail(bad);
  const app = await withLock(cfg, cfg.repoDir, async () => {
    const c = await ensureCache(cfg, cfg.repoDir, cfg.remote);
    if (!c.ok) return c;
    const f = await git(cfg, cfg.repoDir, ["fetch", "--no-tags", "--no-recurse-submodules", "origin", sha, "+refs/heads/main:refs/remotes/origin/main"], { timeoutMs: FETCH_TIMEOUT_MS, watch: { dir: cfg.repoDir, maxBytes: APP_CACHE_CAP } });
    if (f.code !== 0) { if (f.tooBig) tooBigCache(cfg.repoDir); return fail(`could not fetch the commit (${f.tooBig ? "it is bigger than the bridge fetches" : f.timedOut ? NO_ANSWER : firstLine(f.stderr) || "git failed"})`); }
    const t = await git(cfg, cfg.repoDir, ["cat-file", "-t", sha]);
    if (t.code !== 0 || text(t).trim() !== "commit") return fail("the fetched object is not a commit");
    const v = await git(cfg, cfg.repoDir, ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
    return v.code === 0 && text(v).trim() === sha ? ({ ok: true } as Res) : fail("the fetched commit is not the commit on the card");
  });
  if (!app.ok) return app;
  return withLock(cfg, cfg.platformDir, async () => {
    const c = await ensureCache(cfg, cfg.platformDir, cfg.platformRemote);
    if (!c.ok) return fail(`GilbPlatformCode: ${c.reason}`);
    // The first fetch is the whole history; "first" means main has never been fetched into this cache (so a first fetch that timed out is not made to fit 60 s again).
    const first = (await git(cfg, cfg.platformDir, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"])).code !== 0;
    const f = await git(cfg, cfg.platformDir, ["fetch", "--no-tags", "--no-recurse-submodules", "origin", "+refs/heads/main:refs/remotes/origin/main"], { timeoutMs: first ? FIRST_PLATFORM_FETCH_TIMEOUT_MS : FETCH_TIMEOUT_MS, watch: { dir: cfg.platformDir, maxBytes: PLATFORM_CACHE_CAP } });
    if (f.code !== 0 && f.tooBig) tooBigCache(cfg.platformDir);
    return f.code === 0 ? ({ ok: true } as Res) : fail(`could not fetch GilbPlatformCode main (${f.tooBig ? "it is bigger than the bridge fetches" : f.timedOut ? NO_ANSWER : firstLine(f.stderr) || "git failed"})`);
  });
}

// --- Reading files from objects --------------------------------------------------------------------------------------------

/**
 * Reads one file of a commit with `git cat-file blob <treeish>:<path>` and nothing else (no filters, no checkout). The tree entry must be a plain file: `git ls-tree`
 * is asked first, and a symlink (120000), a submodule (160000), a folder or a missing path is refused. The size is asked before the read and capped.
 */
export async function readBlob(cfg: SignCommitConfig, dir: string, treeish: string, file: string, cap: number = BLOB_CAP): Promise<Res<{ data: Buffer }>> {
  const ls = await git(cfg, dir, ["ls-tree", "-z", "--full-tree", treeish, "--", file], { maxOut: 8192 });
  if (ls.code !== 0) return fail(`${file} could not be looked up`);
  const entries = text(ls).split("\0").filter((x) => x !== "");
  const m = entries.length === 1 ? /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t(.*)$/s.exec(entries[0]!) : null;
  if (!m || m[4] !== file) return fail(`${file} is missing at that commit`);
  if (m[2] !== "blob" || (m[1] !== "100644" && m[1] !== "100755")) return fail(`${file} is not a plain file at that commit (a link, a submodule or a folder is refused)`);
  const sz = await git(cfg, dir, ["cat-file", "-s", `${treeish}:${file}`], { maxOut: 64 });
  const size = sz.code === 0 ? Number(text(sz).trim()) : NaN;
  if (!Number.isSafeInteger(size) || size < 0) return fail(`${file} could not be measured`);
  if (size > cap) return fail(`${file} is bigger than the ${Math.round(cap / 1024 / 1024)} MB the bridge reads`);
  const b = await git(cfg, dir, ["cat-file", "blob", `${treeish}:${file}`], { maxOut: cap + 1, timeoutMs: 120_000 });
  if (b.code !== 0 || b.tooBig || b.out.length !== size) return fail(`${file} could not be read`);
  return { ok: true, data: b.out };
}

// --- The tarball, in memory ------------------------------------------------------------------------------------------------

/** Reads an octal number field of a tar header; null when it is not plain octal (a base-256 size is refused). */
function octal(b: Buffer): number | null {
  if (b.length > 0 && (b[0]! & 0x80) !== 0) return null;
  const s = b.toString("latin1").replace(/[\0 ]+$/g, "").replace(/^ +/, "");
  if (s === "") return 0;
  return /^[0-7]+$/.test(s) ? parseInt(s, 8) : null;
}
const cstr = (b: Buffer) => { const z = b.indexOf(0); return b.subarray(0, z === -1 ? b.length : z).toString("latin1"); };

/**
 * Unpacks a .tgz in memory and returns only the named regular files. Gunzip has an output cap. The reader is strict: ustar only; every entry's header checksum must
 * hold; names must be plain printable paths under `package/` with no `..`, no leading slash, no backslash; a name may not appear twice (anywhere in the archive);
 * links, devices, pax headers (`x`, `g`) and GNU long names are refused (a path override would let one reader see another file than this one); nothing but zeros may
 * follow the end marker. Nothing is written to disk.
 * @param wanted - the names to copy out; each must be present as a regular file no bigger than TAR_FILE_CAP
 */
export function readTar(gz: Buffer, wanted: readonly string[]): Res<{ files: Map<string, Buffer>; all: Map<string, Buffer> }> {
  let tar: Buffer;
  try { tar = zlib.gunzipSync(gz, { maxOutputLength: TAR_CAP }); } catch (e) {
    return fail((e as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? "the vendored package unpacks to more than the bridge allows" : "the vendored package is not a valid gzip file");
  }
  const seen = new Set<string>();
  const files = new Map<string, Buffer>();
  const all = new Map<string, Buffer>(); // every regular file (views into the unpacked archive, not copies)
  let off = 0;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((x) => x === 0)) {
      if (tar.subarray(off).some((x) => x !== 0)) return fail("the vendored package has data after its end marker");
      off = tar.length;
      break;
    }
    const stored = octal(h.subarray(148, 156));
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i]!;
    if (stored === null || stored !== sum) return fail("the vendored package has a damaged header");
    // Exact POSIX ustar only: "ustar\0" and version "00". GNU "ustar  \0" and anything else are refused, because another extractor may read such a header differently.
    if (h.subarray(257, 265).toString("latin1") !== "ustar\x0000") return fail("the vendored package is not a POSIX ustar archive");
    const type = String.fromCharCode(h[156]!);
    if (type === "x" || type === "g" || type === "L" || type === "K") return fail("the vendored package has a path override (pax or long-name header)");
    if (type === "1" || type === "2") return fail("the vendored package has a link");
    if (type !== "0" && type !== "\0" && type !== "5") return fail("the vendored package has an entry that is not a file or folder");
    const size = octal(h.subarray(124, 136));
    if (size === null) return fail("the vendored package has an entry size the bridge does not accept");
    // The prefix field must be empty: a path split into prefix and name is a place where extractors differ, and a pack of this package has none.
    if (h.subarray(345, 500).some((x) => x !== 0)) return fail("the vendored package has a name in the ustar prefix field");
    let name = cstr(h.subarray(0, 100));
    if (type === "5") name = name.replace(/\/+$/, "");
    if (name === "" || /[\\\0-\x1f\x7f-\xff]/.test(name) || name.startsWith("/") || /^[A-Za-z]:/.test(name) || name.includes(":") || name.split("/").some((s) => /[. ]$/.test(s)) || name.split("/").some((s) => s === ".." || s === "." || s === "") || !(name.startsWith("package/") || (type === "5" && name === "package"))) return fail("the vendored package has a file name the bridge does not accept");
    // Duplicates are judged on the form a case-insensitive, normalising file system would see (NFC, lower case); a name with a trailing dot or space was refused above.
    const key = name.normalize("NFC").toLowerCase();
    if (seen.has(key)) return fail("the vendored package lists a file name twice");
    seen.add(key);
    const data = off + 512;
    const span = type === "5" ? 0 : Math.ceil(size / 512) * 512;
    if (type === "5" && size !== 0) return fail("the vendored package has a folder entry with data");
    // Folder entries are not compared with anything, so only the folders a package of this unit has are accepted (an empty `node_modules/` or `.git/` is not).
    if (type === "5" && !TAR_FOLDERS.includes(name)) return fail("the vendored package has a folder the bridge does not accept");
    if (data + span > tar.length || data + size > tar.length) return fail("the vendored package is cut short");
    if (type !== "5") all.set(name, tar.subarray(data, data + size));
    if (wanted.includes(name)) {
      if (type === "5") return fail(`${name} is a folder in the vendored package`);
      if (size > TAR_FILE_CAP) return fail(`${name} is bigger than the bridge reads from a package`);
      files.set(name, Buffer.from(tar.subarray(data, data + size)));
    }
    off = data + span;
  }
  if (off < tar.length) return fail("the vendored package is cut short");
  for (const w of wanted) if (!files.has(w)) return fail(`${w} is not in the vendored package`);
  return { ok: true, files, all };
}

// --- The injector and the keys ---------------------------------------------------------------------------------------------

/**
 * The injector block of a built vite-plugin.mjs: from its open line through its close line, exactly once, or null. This is the text whose sha256 the bridge was
 * built with (INJECTOR_SHA256).
 */
export function injectorBlockOf(pluginText: string): string | null {
  const open = `${INJECTOR_OPEN}${INJECTOR_MARKER}\n`;
  const a = pluginText.indexOf(open);
  if (a === -1 || pluginText.indexOf(open, a + 1) !== -1) return null;
  const z = pluginText.indexOf(INJECTOR_CLOSE, a);
  return z === -1 ? null : pluginText.slice(a, z + INJECTOR_CLOSE.length);
}

/** Does this keys file hold exactly the bridge's own keys, in the same order, with no other field? (The order is part of the injected bytes.) @returns null when it does, else the reason. */
export function sameKeys(fileText: string, own: readonly { id: string; key: string }[]): string | null {
  let list: unknown;
  try { list = JSON.parse(fileText); } catch { return `${KEYS_FILE} cannot be read`; }
  const same = Array.isArray(list) && list.length === own.length && own.length > 0 && list.every((k, i) => {
    if (!k || typeof k !== "object" || Array.isArray(k)) return false;
    const e = k as Record<string, unknown>;
    return Object.keys(e).sort().join(",") === "id,key" && e.id === own[i]!.id && e.key === own[i]!.key;
  });
  return same ? null : `${KEYS_FILE} on that commit is not the update key list this bridge holds; a pull request cannot change the update keys`;
}

// --- S2: the bytes, worked out from objects only ---------------------------------------------------------------------------

/** What the bytes are: their sha256 and size (computed here, never reported by anything else) and the version inside them. */
export interface ServedBytes { sha256: string; size: number; version: string }
/** The result of the release anchor: the GilbPlatformCode commit the vendored package was proven to be built from, and that it is the newest build of its version. */
export interface Release { platformCommit: string; /** how many files of the vendored package were each proven byte for byte the platform commit's */ files: number }

/** The same bytes as when the card was made? (recomputed just before use; any difference refuses.) @returns null when the same, else the reason. */
export function sameBytes(card: ServedBytes, now: ServedBytes): string | null {
  if (card.sha256 !== now.sha256 || card.size !== now.size || card.version !== now.version) return "the bridge file changed after the card was made; ask again";
  return null;
}

/** What `computeBytes` needs to have been fetched already (`fetchCommit`); it asks the caches only and uses no network. */
export async function computeBytes(cfg: SignCommitConfig, a: { sha: string; version: string }): Promise<Res<{ served: ServedBytes; release: Release; bytes: Buffer }>> {
  const bad = checkSha(a.sha) ?? checkVersionArg(a.version);
  if (bad) return fail(bad);
  // --- the commit is the card's ---
  const t = await git(cfg, cfg.repoDir, ["cat-file", "-t", a.sha]);
  if (t.code !== 0 || text(t).trim() !== "commit") return fail("that commit is not in the signing cache");
  // --- the lock file names the tarball and its integrity ---
  const lockBlob = await readBlob(cfg, cfg.repoDir, a.sha, "package-lock.json", JSON_CAP);
  if (!lockBlob.ok) return lockBlob;
  let entry: Record<string, unknown> | undefined;
  try { entry = (JSON.parse(lockBlob.data.toString("utf8")) as { packages?: Record<string, Record<string, unknown>> }).packages?.[LOCK_KEY]; } catch { return fail("package-lock.json cannot be read"); }
  const resolved = typeof entry?.resolved === "string" ? /^file:(vendor\/gilbplatformcode-claude-code-bridge\/[A-Za-z0-9._-]+\.tgz)$/.exec(entry.resolved) : null;
  const integrity = typeof entry?.integrity === "string" ? /^sha512-([A-Za-z0-9+/]{86}==)$/.exec(entry.integrity) : null;
  if (!resolved || !integrity) return fail("package-lock.json does not name the vendored bridge package the way the bridge expects");
  if (entry!.version !== a.version) return fail(`package-lock.json says version ${String(entry!.version).slice(0, 20)}, not ${a.version}`);
  const tarPath = resolved[1]!;
  // --- the tarball and its integrity ---
  const tgz = await readBlob(cfg, cfg.repoDir, a.sha, tarPath);
  if (!tgz.ok) return tgz;
  if (crypto.createHash("sha512").update(tgz.data).digest("base64") !== integrity[1]) return fail("the vendored package does not match the integrity in package-lock.json");
  const tar = readTar(tgz.data, ["package/bridge/bridge.mjs", "package/bridge/vite-plugin.mjs", "package/package.json"]);
  if (!tar.ok) return tar;
  const bridgeBytes = tar.files.get("package/bridge/bridge.mjs")!;
  const pluginText = tar.files.get("package/bridge/vite-plugin.mjs")!.toString("utf8");
  let pkg: { name?: unknown; version?: unknown };
  try { pkg = JSON.parse(tar.files.get("package/package.json")!.toString("utf8")) as { name?: unknown; version?: unknown }; } catch { return fail("the vendored package's package.json cannot be read"); }
  if (pkg.name !== PACKAGE_NAME) return fail("the vendored package is not the claude-code-bridge package");
  if (pkg.version !== a.version) return fail(`the vendored package is version ${String(pkg.version).slice(0, 20)}, not ${a.version}`);
  const builds = [...bridgeBytes.toString("utf8").matchAll(/^export const BRIDGE_BUILD = "([^"]*)";$/gm)];
  if (builds.length !== 1 || builds[0]![1] !== a.version) return fail(`the bridge file inside the package does not say version ${a.version}`);
  // --- the release anchor: SOURCE names a platform commit on main, and the bridge file is that commit's ---
  const dirOf = tarPath.slice(0, tarPath.lastIndexOf("/"));
  const src = await readBlob(cfg, cfg.repoDir, a.sha, `${dirOf}/SOURCE`, 1024);
  if (!src.ok) return src;
  const m = /^([0-9a-f]{40})\n?$/.exec(src.data.toString("utf8"));
  if (!m) return fail("the vendored package's SOURCE file is not one 40-character commit id");
  const platformCommit = m[1]!;
  const pt = await git(cfg, cfg.platformDir, ["cat-file", "-t", platformCommit]);
  if (pt.code !== 0 || text(pt).trim() !== "commit") return fail(`the commit ${platformCommit.slice(0, 12)} named in SOURCE is not on GilbPlatformCode`);
  const fpWalk = cfg.limits?.firstParent ?? FIRST_PARENT_WALK;
  // On main's FIRST-PARENT history (bounded): a side-branch commit, or one main no longer has, is refused. Being an ancestor is not enough.
  const fp = await git(cfg, cfg.platformDir, ["rev-list", "--first-parent", `--max-count=${fpWalk}`, "refs/remotes/origin/main"], { maxOut: fpWalk * 42 });
  if (fp.code !== 0) return fail("could not walk GilbPlatformCode main");
  if (!text(fp).split("\n").includes(platformCommit)) return fail(`the commit ${platformCommit.slice(0, 12)} named in SOURCE is not on GilbPlatformCode main (first-parent history, last ${fpWalk} commits)`);
  const rel = await readBlob(cfg, cfg.platformDir, platformCommit, PLATFORM_BRIDGE_PATH);
  if (!rel.ok) return fail(`GilbPlatformCode ${platformCommit.slice(0, 12)}: ${rel.reason}`);
  if (!rel.data.equals(bridgeBytes)) return fail(`the bridge file in the vendored package is not the one GilbPlatformCode has at ${platformCommit.slice(0, 12)}`);
  // --- the NEWEST bridge file on main, and nothing else: BRIDGE_BUILD does not change with every edit of the file, and a version main has moved past must not be signable.
  // The newest first-parent commit that touches the file must have it, parse its BRIDGE_BUILD, say the version asked, and be SOURCE's file. Nothing is skipped: a commit that
  // cannot be read, a line that does not parse or a deleted file REFUSES (skipping would let an older build stand in for the newest).
  const touched = await git(cfg, cfg.platformDir, ["rev-list", "--first-parent", "--max-count=1", "refs/remotes/origin/main", "--", PLATFORM_BRIDGE_PATH], { maxOut: 4096 });
  const newestCommit = touched.code === 0 ? text(touched).trim() : "";
  if (!SHA40.test(newestCommit)) return fail("the newest bridge build on main cannot be read");
  const nb = await readBlob(cfg, cfg.platformDir, newestCommit, PLATFORM_BRIDGE_PATH);
  if (!nb.ok) return fail("the newest bridge build on main cannot be read");
  const nbuilds = [...nb.data.toString("utf8").matchAll(/^export const BRIDGE_BUILD = "([^"]*)";$/gm)];
  const newestBuild = nbuilds.length === 1 ? nbuilds[0]![1]! : "";
  if (!semverOk(newestBuild)) return fail("the newest bridge build on main cannot be read");
  if (newestBuild !== a.version) return fail(compareSemver(newestBuild, a.version) === 1 ? `main has a newer bridge build (${newestBuild}); vendor that` : `the newest bridge build on main is ${newestBuild}, not ${a.version}`);
  if (!rel.data.equals(nb.data)) return fail(`the commit ${platformCommit.slice(0, 12)} named in SOURCE has an older build of ${a.version}; vendor the newest one`);
  // --- the WHOLE package is that commit's: every file by git blob id, against the commit's tree under units/claude-code-bridge ---
  const ls = await git(cfg, cfg.platformDir, ["ls-tree", "-r", "-z", "--full-tree", platformCommit, "--", PLATFORM_UNIT_DIR], { maxOut: 4 * 1024 * 1024 });
  if (ls.code !== 0) return fail("could not list the files of the commit named in SOURCE");
  const tree = new Map<string, string>();
  for (const e of text(ls).split("\0").filter((x) => x !== "")) {
    const mm = /^(100644|100755) blob ([0-9a-f]{40,64})\t(.*)$/s.exec(e);
    if (mm && mm[3]!.startsWith(`${PLATFORM_UNIT_DIR}/`)) tree.set(mm[3]!.slice(PLATFORM_UNIT_DIR.length + 1), mm[2]!);
  }
  for (const [name, data] of tar.all) {
    const relName = name.slice("package/".length);
    const oid = tree.get(relName);
    const alg = oid && oid.length === 64 ? "sha256" : "sha1";
    const got = crypto.createHash(alg).update(`blob ${data.length}\0`).update(data).digest("hex");
    if (oid === undefined || oid !== got) return fail(`${relName} in the vendored package is ${oid === undefined ? "not a file" : "not the file"} GilbPlatformCode has at ${platformCommit.slice(0, 12)}`);
  }
  if (tree.has("bridge/vite-plugin.d.mts") && !tar.all.has("package/bridge/vite-plugin.d.mts")) return fail("bridge/vite-plugin.d.mts is missing from the vendored package");
  // --- the update keys are ours ---
  const keys = await readBlob(cfg, cfg.repoDir, a.sha, KEYS_FILE, JSON_CAP);
  if (!keys.ok) return keys;
  const kbad = sameKeys(keys.data.toString("utf8"), cfg.inject.updateKeys ?? []);
  if (kbad) return fail(kbad);
  // --- injector skew ---
  const block = (cfg.injector.extract ?? injectorBlockOf)(pluginText);
  if (block === null || cfg.injector.sha256 === "" || sha256Of(block) !== cfg.injector.sha256) return fail(SKEW_MESSAGE);
  // --- the bytes: our injector on the anchored file; the hash is ours ---
  let out: string;
  try { out = cfg.injector.inject(bridgeBytes.toString("utf8"), cfg.inject); } catch (e) { return fail(`the bridge file could not be prepared (${e instanceof Error ? e.message.slice(0, 160) : "error"})`); }
  const bytes = Buffer.from(out, "utf8");
  return { ok: true, served: { sha256: sha256Of(bytes), size: bytes.length, version: a.version }, release: { platformCommit, files: tar.all.size }, bytes };
}

/** The version in the signature main serves, from the fetched origin/main; null when it cannot be read (the caller refuses). */
async function mainSignedVersion(cfg: SignCommitConfig): Promise<string | null> {
  const r = await readBlob(cfg, cfg.repoDir, "refs/remotes/origin/main", MAIN_SIG_FILE, 65_536);
  if (!r.ok) return null;
  try { const v = (JSON.parse(r.data.toString("utf8")) as { version?: unknown }).version; return semverOk(v) ? v : null; } catch { return null; }
}
/** The version the live site's signed manifest says; null when it cannot be read (fail closed: no read, no signing). */
async function liveSignedVersion(cfg: SignCommitConfig): Promise<string | null> {
  if (!cfg.liveSigUrl) return null;
  try {
    const f = cfg.fetchImpl ?? fetch;
    const res = await f(cfg.liveSigUrl, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    if (!res.ok) return null;
    const body = await res.text();
    if (body.length > 65_536) return null;
    const v = (JSON.parse(body) as { version?: unknown }).version;
    return semverOk(v) ? v : null;
  } catch { return null; }
}

/** The version rules: the version is strictly greater than the one main signs today and than the live one. Needs the fetched origin/main. */
export async function checkVersions(cfg: SignCommitConfig, a: { version: string }): Promise<Res<{ main: string; live: string }>> {
  const bad = checkVersionArg(a.version);
  if (bad) return fail(bad);
  const main = await mainSignedVersion(cfg);
  if (main === null) return fail("could not read the version main signs today");
  if (compareSemver(a.version, main) !== 1) return fail(`version ${a.version} is not newer than ${main}, which main signs today`);
  const live = await liveSignedVersion(cfg);
  if (live === null) return fail("could not read the live signed version, so nothing is signed");
  if (compareSemver(a.version, live) !== 1) return fail(`version ${a.version} is not newer than ${live}, which is live`);
  return { ok: true, main, live };
}

/** What a signing needs from the machine, said plainly. Only macOS in this version (the key file's checks and the person's key folder are the macOS ones). */
export function signKindOffered(platform: string): { offered: true } | { offered: false; reason: string } {
  return platform === "darwin" ? { offered: true } : { offered: false, reason: "signing needs macOS on this version" };
}

/**
 * Request creation for a signing: strict arguments first (before git is touched), then the fetch, then the bytes and the versions. The sha256 on the card is the one
 * computed here; if the agent passed one, it must equal it.
 * @returns the bytes' sha256, size and version for the card, the release anchor, and the versions of main's signature and of the live one
 */
export async function prepareSigning(cfg: SignCommitConfig, a: { branch: string; sha: string; version: string; sha256?: string | undefined }): Promise<Res<{ served: ServedBytes; release: Release; mainVersion: string; liveVersion: string }>> {
  const bad = checkBranch(a.branch) ?? checkSha(a.sha) ?? checkVersionArg(a.version) ?? (a.sha256 === undefined ? null : checkSha256(a.sha256));
  if (bad) return fail(bad);
  const f = await fetchCommit(cfg, a.sha);
  if (!f.ok) return f;
  const c = await computeBytes(cfg, a);
  if (!c.ok) return c;
  const v = await checkVersions(cfg, { version: a.version });
  if (!v.ok) return v;
  if (a.sha256 !== undefined && a.sha256 !== c.served.sha256) return fail("the hash the agent named is not the hash the bridge worked out");
  return { ok: true, served: c.served, release: c.release, mainVersion: v.main, liveVersion: v.live };
}

/**
 * At confirm time, everything again from the sources: the commit and both mains are fetched afresh, the blobs are read again, the bytes are rebuilt, and the version rules are
 * checked again. The caller compares the hash, size and both versions with the ones the person approved.
 */
export async function recomputeFresh(cfg: SignCommitConfig, a: { sha: string; version: string }): Promise<Res<{ served: ServedBytes; mainVersion: string; liveVersion: string }>> {
  const f = await fetchCommit(cfg, a.sha);
  if (!f.ok) return f;
  const c = await computeBytes(cfg, a);
  if (!c.ok) return c;
  const v = await checkVersions(cfg, { version: a.version });
  if (!v.ok) return v;
  return { ok: true, served: c.served, mainVersion: v.main, liveVersion: v.live };
}

/** Just before use: the bytes again from the caches (no network), and the same as on the card. */
export async function recomputeSame(cfg: SignCommitConfig, a: { sha: string; version: string }, card: ServedBytes): Promise<Res<{ served: ServedBytes }>> {
  const c = await computeBytes(cfg, a);
  if (!c.ok) return c;
  const why = sameBytes(card, c.served);
  return why ? fail(why) : { ok: true, served: c.served };
}
