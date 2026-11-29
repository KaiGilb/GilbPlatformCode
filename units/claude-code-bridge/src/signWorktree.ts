/**
 * Sign worktree (0.4.3, batch 3 step S1): the bridge-owned checkout of the app's repository that a bridge signing request works in, and every check that
 * must pass before anything in it is run.
 *
 * WHY THIS EXISTS: signing the bridge means running the app repo's own script with a private key in reach. A vendor pull request can change files in that
 * repo, so the folder it runs in must be (1) made by the bridge, never the person's own working copy, (2) exactly the commit the person was shown on the
 * card, (3) clean (nothing the pull request did not commit), and (4) carry the key-touching scripts byte for byte as they are on the main branch. Each
 * refusal here says a plain reason; none of them runs anything from the checkout.
 *
 * Shape: one clone at `repoDir` (made from `remote`), and one DETACHED worktree per request at `<signRoot>/<requestId8>`, made when the request is created and
 * removed when it ends. The repo path, the sign root and the remote URL are handed in by the host (this file names no host). Git is run through an injected
 * runner (`GitRun`, no shell) so this file imports only fs and path, as the build requires (scripts/build-bridge.mjs, settingGrants.ts); `realGit` makes the real
 * runner from `execFile`.
 */
import fs from "node:fs";
import path from "node:path";

/** What one git call gave back. `code` -1: git could not start. */
export interface GitResult { code: number; stdout: string; stderr: string }
/** Runs git with exactly these arguments (no shell) in `cwd` and never rejects. */
export type GitRun = (args: string[], o: { cwd?: string | undefined }) => Promise<GitResult>;

export interface SignWorktreeConfig {
  /** The bridge's own clone (host-written SIGN_REPO_DIR). Never the person's working copy. */
  repoDir: string;
  /** The folder the per-request worktrees live in (host-written SIGN_ROOT; short on Windows). */
  signRoot: string;
  /** The URL the clone's origin must have (host-written GILBAPP_REMOTE), compared as a whole string. */
  remote: string;
  run: GitRun;
  /** Test-only: the platform for case folding of paths. Default process.platform. */
  platform?: string | undefined;
  /** Files that must be identical to origin/main's. Default SCRIPT_FILES. */
  scriptFiles?: readonly string[] | undefined;
  /** Test-only: now, for the stale lock age. */
  now?: (() => number) | undefined;
}
export type Res<T extends object = object> = ({ ok: true } & T) | { ok: false; reason: string };

/** The scripts the byte computation and the key use (S0): the signer and the module it imports. Identical to origin/main's, or no signing. */
export const SCRIPT_FILES: readonly string[] = ["scripts/sign-bridge.mjs", "scripts/bridge-selfupdate.mjs"];
/** The only value package.json may have under scripts["sign-bridge"]. */
export const SIGN_SCRIPT_LINE = "node scripts/sign-bridge.mjs";
/** Paths git may report as ignored without a refusal. */
export const IGNORED_ALLOWED: readonly string[] = ["node_modules/"];
const SHA40 = /^[0-9a-f]{40}$/;
const ID8 = /^[0-9a-f]{8}$/;
const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const LOCK_STALE_MS = 15 * 60 * 1000;
/** Options on every git call. Command-line `-c` beats the person's global git config, so a global core.autocrlf=true cannot change the bytes we sign (the signed file is hashed). */
const GIT_BASE = ["-c", "core.longpaths=true", "-c", "core.autocrlf=false", "-c", "core.fsmonitor=false", "-c", "protocol.ext.allow=never"];

// --- Argument checks ------------------------------------------------------------------------------------------------

/** @returns null when `b` is a branch name this file will pass to git, else the plain reason. Strict on purpose: it goes into a refspec. */
export function checkBranch(b: unknown): string | null {
  if (typeof b !== "string" || !BRANCH.test(b)) return "the branch name is not allowed (letters, digits, dot, dash, underscore and slash only, and it cannot start with a dash)";
  if (b.includes("..") || b.includes("//") || b.endsWith("/") || b.endsWith(".") || b.endsWith(".lock") || /(^|\/)\./.test(b)) return "the branch name is not allowed (a dot or slash in a place git refuses)";
  return null;
}
/** @returns null when `s` is a full lowercase 40-hex commit id, else the plain reason. */
export function checkSha(s: unknown): string | null {
  return typeof s === "string" && SHA40.test(s) ? null : "the commit id must be 40 lowercase hex characters";
}
/** The worktree folder of a request: its id's first 8 hex under the sign root. */
export function worktreeDir(signRoot: string, requestId: string): string {
  return path.join(signRoot, requestId.slice(0, 8));
}

// --- The real git runner ----------------------------------------------------------------------------------------------

/**
 * Makes the real runner. `execFileImpl` is node's execFile (handed in because this file cannot import child_process). Never a shell, never a prompt.
 * @param o.env - the environment git runs in (default: ours)
 */
export function realGit(execFileImpl: typeof import("node:child_process").execFile, o: { gitPath?: string; env?: NodeJS.ProcessEnv } = {}): GitRun {
  return (args, run) => new Promise((resolve) => {
    try {
      execFileImpl(o.gitPath ?? "git", args, { cwd: run.cwd, env: { ...(o.env ?? process.env), GIT_TERMINAL_PROMPT: "0" }, shell: false, windowsHide: true, maxBuffer: 16 * 1024 * 1024, encoding: "utf8", timeout: 120_000 }, (err, stdout, stderr) => {
        const c = err ? (err as { code?: unknown }).code : 0;
        resolve({ code: typeof c === "number" ? c : -1, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      });
    } catch (e) {
      resolve({ code: -1, stdout: "", stderr: e instanceof Error ? e.message : String(e) });
    }
  });
}

const git = (cfg: SignWorktreeConfig, args: string[], cwd?: string) => cfg.run([...GIT_BASE, ...args], { cwd });
const fold = (p: string, platform: string) => (platform === "win32" || platform === "darwin" ? p.toLowerCase() : p);
const firstLine = (s: string) => s.trim().split("\n")[0]!.slice(0, 200);
const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });
const real = (p: string): string | null => { try { return fs.realpathSync.native(p); } catch { return null; } };
/** True when `child` is strictly inside `root` (both already resolved). */
function inside(root: string, child: string, platform: string): boolean {
  const rel = path.relative(fold(root, platform), fold(child, platform));
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel);
}

// --- The lock around the shared clone -------------------------------------------------------------------------------------

/** Runs `fn` holding `<repoDir>.lock` (created with the exclusive flag, so two bridges or two requests cannot fetch into the clone at once). A lock older than 15 minutes is a dead one and is replaced. */
async function withLock<T extends object>(cfg: SignWorktreeConfig, fn: () => Promise<Res<T>>): Promise<Res<T>> {
  const lock = `${cfg.repoDir}.lock`;
  try { fs.mkdirSync(path.dirname(lock), { recursive: true }); } catch { /* the open below says it */ }
  let fd: number | null = null;
  for (let attempt = 0; attempt < 2 && fd === null; attempt++) {
    try {
      fd = fs.openSync(lock, "wx", 0o600);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") return fail("could not take the lock on the signing clone");
      let stale = false;
      try { stale = (cfg.now?.() ?? Date.now()) - fs.statSync(lock).mtimeMs > LOCK_STALE_MS; } catch { /* gone: try again */ stale = true; }
      if (!stale) return fail("another signing step is using the clone; try again in a minute");
      try { fs.unlinkSync(lock); } catch { /* the next open decides */ }
    }
  }
  if (fd === null) return fail("could not take the lock on the signing clone");
  try {
    return await fn();
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    try { fs.unlinkSync(lock); } catch { /* ignore */ }
  }
}

// --- The bridge's clone ---------------------------------------------------------------------------------------------------

/** Makes the clone from the remote when it is missing, or checks the existing one is a git folder whose origin is the remote; then prunes worktrees whose folders are gone. */
async function ensureClone(cfg: SignWorktreeConfig): Promise<Res> {
  if (typeof cfg.remote !== "string" || cfg.remote === "" || cfg.remote.startsWith("-")) return fail("the app repository address is not set");
  if (!fs.existsSync(cfg.repoDir)) {
    fs.mkdirSync(path.dirname(cfg.repoDir), { recursive: true });
    // --no-checkout: the clone's own working folder is never used; only worktrees are.
    const c = await git(cfg, ["clone", "--no-checkout", "--", cfg.remote, cfg.repoDir]);
    if (c.code !== 0) return fail(`could not clone the app repository (${firstLine(c.stderr) || "git failed"})`);
  }
  const top = await git(cfg, ["rev-parse", "--git-dir"], cfg.repoDir);
  if (top.code !== 0) return fail("the signing clone is not a git folder");
  const url = await git(cfg, ["config", "--get", "remote.origin.url"], cfg.repoDir);
  if (url.code !== 0 || url.stdout.trim() !== cfg.remote) return fail("the signing clone's origin is not the app repository");
  await git(cfg, ["config", "core.autocrlf", "false"], cfg.repoDir);
  await git(cfg, ["config", "core.longpaths", "true"], cfg.repoDir);
  await git(cfg, ["worktree", "prune"], cfg.repoDir);
  return { ok: true };
}

/** Fetches the named branch and main into refs/remotes/origin/*. The branch was already checked. */
async function fetchRefs(cfg: SignWorktreeConfig, branch: string): Promise<Res> {
  const f = await git(cfg, ["fetch", "--no-tags", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`, "+refs/heads/main:refs/remotes/origin/main"], cfg.repoDir);
  return f.code === 0 ? { ok: true } : fail(`could not fetch the branch (${firstLine(f.stderr) || "git failed"})`);
}

/** The commit the fetched branch points at now, or a refusal. */
async function fetchedTip(cfg: SignWorktreeConfig, branch: string): Promise<Res<{ sha: string }>> {
  const r = await git(cfg, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}^{commit}`], cfg.repoDir);
  const sha = r.stdout.trim();
  return r.code === 0 && SHA40.test(sha) ? { ok: true, sha } : fail("the branch is not on the app repository");
}

// --- Create and remove ----------------------------------------------------------------------------------------------------

/**
 * Makes the worktree for one request: clone if missing, fetch the branch, require that it still points at `sha` (the commit on the card), add a DETACHED
 * worktree at that commit under the sign root, then run every preflight check once. A refusal removes what it made.
 * @returns the worktree folder, or the plain reason
 */
export async function prepareWorktree(cfg: SignWorktreeConfig, a: { requestId: string; branch: string; sha: string }): Promise<Res<{ dir: string }>> {
  const bad = checkBranch(a.branch) ?? checkSha(a.sha) ?? (ID8.test(String(a.requestId).slice(0, 8)) ? null : "the request id is not valid");
  if (bad) return fail(bad);
  const dir = worktreeDir(cfg.signRoot, a.requestId);
  const made = await withLock(cfg, async () => {
    const c = await ensureClone(cfg);
    if (!c.ok) return c;
    const f = await fetchRefs(cfg, a.branch);
    if (!f.ok) return f;
    const tip = await fetchedTip(cfg, a.branch);
    if (!tip.ok) return tip;
    if (tip.sha !== a.sha) return fail("the branch has a newer commit than the one on the card; ask again");
    if (fs.existsSync(dir)) return fail("the signing folder for this request already exists");
    fs.mkdirSync(cfg.signRoot, { recursive: true });
    const w = await git(cfg, ["worktree", "add", "--detach", dir, a.sha], cfg.repoDir);
    return w.code === 0 ? ({ ok: true } as Res) : fail(`could not make the signing folder (${firstLine(w.stderr) || "git failed"})`);
  });
  if (!made.ok) return made;
  const pre = await preflight(cfg, { dir, branch: a.branch, sha: a.sha });
  if (!pre.ok) {
    await removeWorktree(cfg, dir);
    return pre;
  }
  return { ok: true, dir };
}

/**
 * Removes a request's worktree and prunes. Only a folder inside the sign root is touched; a link is unlinked, never followed.
 * @returns ok, or why the folder could not be removed
 */
export async function removeWorktree(cfg: SignWorktreeConfig, dir: string): Promise<Res> {
  const platform = cfg.platform ?? process.platform;
  const rootReal = real(cfg.signRoot);
  if (!rootReal || !inside(path.resolve(cfg.signRoot), path.resolve(dir), platform)) return fail("that folder is not inside the signing folder");
  let st: fs.Stats | null = null;
  try { st = fs.lstatSync(dir); } catch { /* already gone */ }
  if (st?.isSymbolicLink()) {
    try { fs.unlinkSync(dir); } catch { /* a junction on Windows needs rmdir */ try { fs.rmdirSync(dir); } catch { return fail("could not remove the link in the signing folder"); } }
  } else if (st) {
    const r = await git(cfg, ["worktree", "remove", "--force", dir], cfg.repoDir);
    if (r.code !== 0) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { return fail("could not remove the signing folder"); }
    }
  }
  await git(cfg, ["worktree", "prune"], cfg.repoDir);
  return fs.existsSync(dir) ? fail("the signing folder is still there") : { ok: true };
}

// --- Preflight --------------------------------------------------------------------------------------------------------------

/**
 * Every check that must pass just before the signer runs, in this order, each a plain refusal. Asks git afresh each time; remembers nothing.
 *  1 arguments;  2 the folder is inside the sign root (by name);  3 it is not a link and its REAL path is inside the real sign root;
 *  4 git's top level of it is that real path, and its git folder is the bridge clone's;  5 origin is the app repository;
 *  6 FETCH the branch again: it must still point at exactly `sha`;  7 the folder's HEAD is `sha`, detached;
 *  8 clean: no tracked or staged change, no untracked file, no ignored file outside IGNORED_ALLOWED, no hidden-change flag;
 *  9 each script file has the same git object as origin/main's;  10 package.json's sign-bridge line is exactly SIGN_SCRIPT_LINE.
 */
export async function preflight(cfg: SignWorktreeConfig, a: { dir: string; branch: string; sha: string }): Promise<Res> {
  const platform = cfg.platform ?? process.platform;
  // --- 1 arguments ---
  const bad = checkBranch(a.branch) ?? checkSha(a.sha);
  if (bad) return fail(bad);
  // --- 2 and 3 where the folder is ---
  if (!inside(path.resolve(cfg.signRoot), path.resolve(a.dir), platform)) return fail("the signing folder is outside the signing area");
  let st: fs.Stats;
  try { st = fs.lstatSync(a.dir); } catch { return fail("the signing folder is missing"); }
  if (st.isSymbolicLink()) return fail("the signing folder is a link, not a real folder");
  if (!st.isDirectory()) return fail("the signing folder is not a folder");
  // realpath, not path.resolve: a link anywhere on the way (not only at the end) must show as a different real path.
  const rootReal = real(cfg.signRoot);
  const dirReal = real(a.dir);
  if (!rootReal || !dirReal || !inside(rootReal, dirReal, platform)) return fail("the signing folder's real location is outside the signing area");
  // --- 4 git's view of it ---
  const top = await git(cfg, ["rev-parse", "--show-toplevel"], a.dir);
  const topReal = top.code === 0 ? real(top.stdout.trim()) : null;
  if (!topReal || fold(topReal, platform) !== fold(dirReal, platform)) return fail("the signing folder is not the top of its own git checkout");
  const common = await git(cfg, ["rev-parse", "--git-common-dir"], a.dir);
  const commonReal = common.code === 0 ? real(path.resolve(a.dir, common.stdout.trim())) : null;
  const cloneGit = real(path.join(cfg.repoDir, ".git"));
  if (!commonReal || !cloneGit || fold(commonReal, platform) !== fold(cloneGit, platform)) return fail("the signing folder does not belong to the bridge's own clone");
  // --- 5 origin ---
  const url = await git(cfg, ["config", "--get", "remote.origin.url"], a.dir);
  if (url.code !== 0 || url.stdout.trim() !== cfg.remote) return fail("the clone's origin is not the app repository");
  // --- 6 fetch again: the card's commit must still be the branch's tip ---
  const fetched = await withLock(cfg, async () => {
    const f = await fetchRefs(cfg, a.branch);
    return f.ok ? await fetchedTip(cfg, a.branch) : f;
  });
  if (!fetched.ok) return fetched;
  // The FETCHED tip, not the folder's own HEAD: HEAD is what we made, it can never show that the branch moved on.
  if (fetched.sha !== a.sha) return fail("the branch has a newer commit than the one on the card; ask again");
  // --- 7 head ---
  const head = await git(cfg, ["rev-parse", "HEAD"], a.dir);
  if (head.code !== 0 || head.stdout.trim() !== a.sha) return fail("the signing folder is not at the commit on the card");
  const sym = await git(cfg, ["symbolic-ref", "-q", "HEAD"], a.dir);
  if (sym.code === 0) return fail("the signing folder is on a branch, not on the commit itself");
  // --- 8 clean ---
  const stat = await git(cfg, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignored"], a.dir);
  if (stat.code !== 0) return fail("could not read the signing folder's state");
  const parts = stat.stdout.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i]!;
    if (e === "") continue;
    const code = e.slice(0, 2);
    const p = e.slice(3);
    if (code[0] === "R" || code[0] === "C") i++; // a rename lists the old name next
    if (code === "!!") {
      if (!IGNORED_ALLOWED.some((ok) => p === ok || p.startsWith(ok))) return fail(`the signing folder has an ignored file that is not allowed: ${p.slice(0, 80)}`);
      continue;
    }
    return fail(code === "??" ? `the signing folder has a file that is not in the commit: ${p.slice(0, 80)}` : `the signing folder has a change that is not in the commit: ${p.slice(0, 80)}`);
  }
  const flags = await git(cfg, ["ls-files", "-v"], a.dir);
  if (flags.code !== 0) return fail("could not read the signing folder's index");
  // A tracked file marked assume-unchanged (lowercase) or skip-worktree (S) would hide an edit from `status`.
  const hidden = flags.stdout.split("\n").find((l) => /^[a-zS] /.test(l));
  if (hidden) return fail(`a tracked file is marked as unchanged by hand: ${hidden.slice(2, 82)}`);
  // --- 9 the scripts are main's ---
  for (const f of cfg.scriptFiles ?? SCRIPT_FILES) {
    const mine = await git(cfg, ["rev-parse", "--verify", "--quiet", `${a.sha}:${f}`], cfg.repoDir);
    const main = await git(cfg, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/main:${f}`], cfg.repoDir);
    if (mine.code !== 0 || main.code !== 0) return fail(`${f} is missing on the branch or on main`);
    if (mine.stdout.trim() !== main.stdout.trim()) return fail(`${f} on the branch is not the same as on main`);
  }
  // --- 10 the one npm script ---
  const pj = await git(cfg, ["show", `${a.sha}:package.json`], cfg.repoDir);
  let line: unknown;
  try { line = (JSON.parse(pj.stdout) as { scripts?: Record<string, unknown> }).scripts?.["sign-bridge"]; } catch { return fail("package.json on the branch cannot be read"); }
  if (pj.code !== 0 || line !== SIGN_SCRIPT_LINE) return fail('package.json on the branch does not have the exact sign-bridge line "node scripts/sign-bridge.mjs"');
  return { ok: true };
}

// =====================================================================================================================
// S2: the version, and the bytes the bridge itself works out
// =====================================================================================================================
//
// The card's hash is the bridge's OWN value, never the agent's: the bridge asks the checked-out repo's own byte computation (scripts/bridge-selfupdate.mjs
// `servedBridgeBytes`) in a CHILD process. The child runs as the same user, so an environment without HOME is NOT enough to keep a key out of its reach (PR code
// can open the key by its absolute path, or find the home itself): on macOS it is run under `sandbox-exec` with a profile that denies reading and writing
// ~/.base-deploy, ~/.ssh and the bridge's own state, and denies writing outside its worktree (see sandboxProfile). Where that is not available, signing is not
// offered (signKindOffered). It prints one JSON line that the parent parses strictly. The signer itself (signer.ts) is the bridge's own fixed code; it never
// imports anything from the checkout.

/** A bridge build number: three dot-separated numbers, nothing else (no "v", no suffix, no spaces). */
export const SEMVER = /^\d+\.\d+\.\d+$/;
const HEX64 = /^[0-9a-f]{64}$/;
export const CHILD_TIMEOUT_MS = 120_000;
/** The file in the app repository that holds the signature main serves today. */
export const MAIN_SIG_FILE = "public/claude-code-bridge.sig.json";

/** What the child reports about the bytes a build would serve. */
export interface ServedBytes { sha256: string; size: number; version: string }

/** @returns null when `v` is a version this file accepts, else the plain reason. */
export function checkVersionArg(v: unknown): string | null {
  return typeof v === "string" && SEMVER.test(v) ? null : "the version must be three numbers like 0.4.3";
}
/** @returns null when `s` is a lowercase 64-hex sha256, else the plain reason. */
export function checkSha256(s: unknown): string | null {
  return typeof s === "string" && HEX64.test(s) ? null : "the sha256 must be 64 lowercase hex characters";
}
/** Compares two versions number by number: -1, 0 or 1; null when either is not a SEMVER (so a caller can only refuse on it). */
export function compareSemver(a: unknown, b: unknown): number | null {
  if (typeof a !== "string" || typeof b !== "string" || !SEMVER.test(a) || !SEMVER.test(b)) return null;
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (x[i]! !== y[i]!) return x[i]! < y[i]! ? -1 : 1;
  return 0;
}

/**
 * Reads the child's stdout. Exactly one JSON object with exactly the fields sha256 (64 lowercase hex), size (a positive whole number) and version (SEMVER);
 * anything else, including extra fields and text around it, is refused. The child's own claim is not trusted beyond its shape.
 */
export function parseServed(stdout: string): Res<{ served: ServedBytes }> {
  const bad = fail("the byte computation gave an answer in a shape the bridge does not accept");
  if (typeof stdout !== "string" || stdout.length === 0 || stdout.length > 4096) return bad;
  let o: unknown;
  try { o = JSON.parse(stdout.trim()); } catch { return bad; }
  if (o === null || typeof o !== "object" || Array.isArray(o)) return bad;
  const keys = Object.keys(o).sort().join(",");
  const { sha256, size, version } = o as Record<string, unknown>;
  if (keys !== "sha256,size,version") return bad;
  if (typeof sha256 !== "string" || !HEX64.test(sha256) || typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0 || typeof version !== "string" || !SEMVER.test(version)) return bad;
  return { ok: true, served: { sha256, size, version } };
}

/** The same bytes as when the card was made? (B13: recomputed just before use; any difference refuses.) @returns null when the same, else the reason. */
export function sameBytes(card: ServedBytes, now: ServedBytes): string | null {
  if (card.sha256 !== now.sha256 || card.size !== now.size || card.version !== now.version) return "the bridge file changed after the card was made; ask again";
  return null;
}

/**
 * Finds npm's own script next to node (never `npm` itself, which on Windows is a .cmd that needs a shell). Tries the Windows layout (`<node dir>/node_modules/npm`),
 * the Unix layout (`<node dir>/../lib/node_modules/npm`) and the one with `lib` beside the binary. @returns the path, or null.
 */
export function findNpmCli(execPath: string, exists: (p: string) => boolean = fs.existsSync): string | null {
  const dir = path.dirname(execPath);
  const tail = path.join("node_modules", "npm", "bin", "npm-cli.js");
  for (const c of [path.join(dir, tail), path.join(dir, "..", "lib", tail), path.join(dir, "lib", tail)]) if (exists(c)) return c;
  return null;
}

export interface SignBytesConfig extends SignWorktreeConfig {
  /** node's execFile; handed in because this file cannot import child_process. */
  execFile?: typeof import("node:child_process").execFile | undefined;
  /** Default process.execPath. */
  execPath?: string | undefined;
  /** npm's npm-cli.js. Undefined: look next to node. null: none (test of the plain message). */
  npmCli?: string | null | undefined;
  childTimeoutMs?: number | undefined;
  /** The environment the child's is taken from (default process.env); test-only to prove what is NOT passed on. */
  env?: NodeJS.ProcessEnv | undefined;
  /** Host-written address of the live signed manifest (LIVE_SIG_URL). */
  liveSigUrl?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  /**
   * Confinement of the child (macOS, `sandbox-exec`). The child runs as the same user, so env alone cannot keep PR code from opening a key by its absolute path:
   * the profile DENIES reading and writing the person's `~/.base-deploy` and `~/.ssh` (and `stateDir`, the bridge's own state with the ship key and grant secret)
   * and denies writing anywhere but the worktree, the npm cache under the sign root and the temp folder. `home` is the REAL home (os.userInfo().homedir, never
   * $HOME). Without this option the child is not confined: the signing path (signNow) refuses to run that way.
   */
  sandbox?: SandboxOptions | undefined;
}
export interface SandboxOptions { home: string; tmpdir: string; stateDir?: string | undefined; sandboxExec?: string | undefined }
export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** The ONLY variables a child gets: PATH and, for node and npm on Windows, SystemRoot, TEMP and TMP. No HOME or USERPROFILE (no reach to a person's key folder), nothing named BRIDGE_*, no tokens. */
export function childEnv(from: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const k of ["PATH", "SystemRoot", "TEMP", "TMP"]) if (typeof from[k] === "string") out[k] = from[k];
  return out;
}

/** The child's program (module code, run with `--input-type=module -e`): imports the checkout's own computation by file URL and prints the one JSON line. No file is written for it. */
const CHILD_PROGRAM = [
  "const m = await import(process.argv[1]);",
  "const bytes = await m.servedBridgeBytes();",
  "const { bridge } = await m.loadVendoredBridge();",
  "process.stdout.write(JSON.stringify({ sha256: m.sha256Hex(bytes), size: bytes.length, version: bridge.BRIDGE_BUILD }));",
].join("\n");

/** A path as a quoted SBPL string. A newline or NUL would end the string early, so such a path is not accepted at all (throws). */
function sbplString(p: string): string {
  if (/[\0\r\n]/.test(p)) throw new Error("a path in the sandbox profile has a control character");
  return `"${p.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}
/** The folder as its real path when it exists (macOS /var is /private/var; the profile matches REAL paths), else as given. */
const realOr = (p: string) => real(p) ?? path.posix.resolve(p);

/**
 * The sandbox profile (Apple's SBPL, run by `sandbox-exec -p`). Allows everything by default, then DENIES: any read or write under the real home's `.base-deploy`
 * and `.ssh` (and `stateDir`), and any write outside `writable`. Each protected folder is listed as given AND as its real path, so a link cannot reach round it.
 */
// POSIX path functions on purpose: the profile is only ever built on macOS, and its text must not depend on the machine that runs a test of it.
export function sandboxProfile(o: { home: string; stateDir?: string | undefined; writable: readonly string[] }): string {
  const protectedDirs = new Set<string>();
  for (const d of [path.posix.join(o.home, ".base-deploy"), path.posix.join(o.home, ".ssh"), ...(o.stateDir ? [o.stateDir] : [])]) { protectedDirs.add(path.posix.resolve(d)); protectedDirs.add(realOr(d)); }
  const writable = new Set<string>(["/dev"]);
  for (const w of o.writable) { writable.add(path.posix.resolve(w)); writable.add(realOr(w)); }
  return [
    "(version 1)",
    "(allow default)",
    `(deny file-read* file-write* ${[...protectedDirs].map((d) => `(subpath ${sbplString(d)})`).join(" ")})`,
    `(deny file-write* (require-not (require-any ${[...writable].map((d) => `(subpath ${sbplString(d)})`).join(" ")})))`,
  ].join("\n");
}

/** What a signing needs from the machine, said plainly. Only macOS has a usable confinement in this version. */
export function signKindOffered(platform: string, exists: (p: string) => boolean = fs.existsSync, sandboxExec: string = SANDBOX_EXEC): { offered: true } | { offered: false; reason: string } {
  if (platform !== "darwin" || !exists(sandboxExec)) return { offered: false, reason: "signing needs macOS on this version" };
  return { offered: true };
}

type Ran = { code: number; stdout: string; timedOut: boolean; leaked: boolean };
/** What the output scan looks for (B19): a child that prints a key, or anything shaped like one, has its whole output discarded and the run refused. */
export const KEY_SHAPED = /PRIVATE KEY|BEGIN/;
function runChild(cfg: SignBytesConfig, args: string[], cwd: string, env: NodeJS.ProcessEnv, writable: readonly string[]): Promise<Ran> {
  return new Promise((resolve) => {
    if (!cfg.execFile) { resolve({ code: -1, stdout: "", timedOut: false, leaked: false }); return; }
    let file = cfg.execPath ?? process.execPath;
    let argv = args;
    try {
      if (cfg.sandbox) {
        const profile = sandboxProfile({ home: cfg.sandbox.home, stateDir: cfg.sandbox.stateDir, writable });
        argv = ["-p", profile, file, ...args];
        file = cfg.sandbox.sandboxExec ?? SANDBOX_EXEC;
      }
      cfg.execFile(file, argv, { cwd, env, shell: false, windowsHide: true, timeout: cfg.childTimeoutMs ?? CHILD_TIMEOUT_MS, maxBuffer: 1024 * 1024, encoding: "utf8" }, (err, stdout, stderr) => {
        const e = err as (NodeJS.ErrnoException & { killed?: boolean; signal?: string | null }) | null;
        const out = String(stdout ?? "");
        const leaked = KEY_SHAPED.test(out) || KEY_SHAPED.test(String(stderr ?? ""));
        resolve({ code: e ? (typeof e.code === "number" ? e.code : -1) : 0, stdout: leaked ? "" : out, timedOut: !!e && (e.killed === true || e.signal === "SIGTERM"), leaked });
      });
    } catch { resolve({ code: -1, stdout: "", timedOut: false, leaked: false }); }
  });
}

const LEAK_MESSAGE = "the byte computation printed something shaped like a key; its output was thrown away and nothing was signed";
/** Where a confined child may write: its worktree, the npm cache under the sign root, and the temp folder. */
const writableFor = (cfg: SignBytesConfig, dir: string): string[] => [dir, path.join(cfg.signRoot, ".npm-cache"), cfg.sandbox?.tmpdir ?? ""].filter((x) => x !== "");

/**
 * Works out the bytes the checkout would serve, in a child with the restricted environment (see childEnv), in the worktree as cwd, confined by the sandbox when `cfg.sandbox` is set. If the worktree has no
 * node_modules, `npm ci --ignore-scripts` runs first the same way (npm's own script run by node, no shell; its cache is inside the sign root, not a person's home).
 * @returns the child's report after the strict parse, or the plain reason (also on a timeout)
 */
export async function computeServed(cfg: SignBytesConfig, dir: string): Promise<Res<{ served: ServedBytes; confined: boolean }>> {
  const env = childEnv(cfg.env ?? process.env);
  if (!fs.existsSync(path.join(dir, "node_modules"))) {
    const npm = cfg.npmCli === undefined ? findNpmCli(cfg.execPath ?? process.execPath) : cfg.npmCli;
    if (!npm) return fail("npm was not found next to node, so the signing folder's packages cannot be installed");
    const cache = path.join(cfg.signRoot, ".npm-cache");
    const i = await runChild(cfg, [npm, "ci", "--ignore-scripts"], dir, { ...env, npm_config_cache: cache, npm_config_ignore_scripts: "true" }, writableFor(cfg, dir));
    if (i.leaked) return fail(LEAK_MESSAGE);
    if (i.timedOut) return fail("installing the signing folder's packages took too long");
    if (i.code !== 0) return fail("installing the signing folder's packages failed");
  }
  const r = await runChild(cfg, ["--input-type=module", "-e", CHILD_PROGRAM, pathToFileUrl(path.join(dir, "scripts", "bridge-selfupdate.mjs"))], dir, env, writableFor(cfg, dir));
  if (r.leaked) return fail(LEAK_MESSAGE);
  if (r.timedOut) return fail("working out the bridge file's hash took too long");
  if (r.code !== 0) return fail("working out the bridge file's hash failed");
  const p = parseServed(r.stdout);
  // `confined` says the child really ran under the sandbox; the signing act refuses a run that was not.
  return p.ok ? { ok: true, served: p.served, confined: !!cfg.sandbox } : p;
}

/** A file URL without the `url` module (this file imports only fs and path): the `file://` form node's import() takes, on any platform. */
function pathToFileUrl(p: string): string {
  const abs = path.resolve(p).split(path.sep).map(encodeURIComponent).join("/");
  return "file://" + (abs.startsWith("/") ? abs : "/" + abs);
}

/** The version in the signature main serves, from the fetched origin/main; null when it cannot be read (the caller refuses). */
async function mainSignedVersion(cfg: SignWorktreeConfig): Promise<string | null> {
  const r = await git(cfg, ["show", `refs/remotes/origin/main:${MAIN_SIG_FILE}`], cfg.repoDir);
  if (r.code !== 0) return null;
  try { const v = (JSON.parse(r.stdout) as { version?: unknown }).version; return typeof v === "string" && SEMVER.test(v) ? v : null; } catch { return null; }
}
/** The version the live site's signed manifest says; null when it cannot be read (fail closed: no read, no signing). */
async function liveSignedVersion(cfg: SignBytesConfig): Promise<string | null> {
  if (!cfg.liveSigUrl) return null;
  try {
    const f = cfg.fetchImpl ?? fetch;
    const res = await f(cfg.liveSigUrl, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > 65_536) return null;
    const v = (JSON.parse(text) as { version?: unknown }).version;
    return typeof v === "string" && SEMVER.test(v) ? v : null;
  } catch { return null; }
}

/**
 * The version rules: the arg is the version inside the bytes (B22), and it is strictly greater than the version main signs today and than the live one (B21).
 * Needs the fetched origin/main (preflight fetched it).
 */
export async function checkVersions(cfg: SignBytesConfig, a: { version: string; served: ServedBytes }): Promise<Res<{ main: string; live: string }>> {
  const bad = checkVersionArg(a.version);
  if (bad) return fail(bad);
  if (a.served.version !== a.version) return fail(`the bridge file says version ${a.served.version}, not ${a.version}`);
  const main = await mainSignedVersion(cfg);
  if (main === null) return fail("could not read the version main signs today");
  if (compareSemver(a.version, main) !== 1) return fail(`version ${a.version} is not newer than ${main}, which main signs today`);
  const live = await liveSignedVersion(cfg);
  if (live === null) return fail("could not read the live signed version, so nothing is signed");
  if (compareSemver(a.version, live) !== 1) return fail(`version ${a.version} is not newer than ${live}, which is live`);
  return { ok: true, main, live };
}

/**
 * Request creation for a signing: strict arguments first (before git is touched), then the worktree and its preflight, then the bytes and the versions.
 * The sha256 on the card is the one computed here; if the agent passed one, it must equal it (D5). A refusal removes the worktree.
 * @returns the worktree, the bytes' sha256, size and version for the card, and the versions of main's signature and of the live one
 */
export async function prepareSigning(cfg: SignBytesConfig, a: { requestId: string; branch: string; sha: string; version: string; sha256?: string | undefined }): Promise<Res<{ dir: string; served: ServedBytes; mainVersion: string; liveVersion: string }>> {
  const bad = checkVersionArg(a.version) ?? (a.sha256 === undefined ? null : checkSha256(a.sha256));
  if (bad) return fail(bad);
  const w = await prepareWorktree(cfg, a);
  if (!w.ok) return w;
  const undo = async (reason: string) => { await removeWorktree(cfg, w.dir); return fail(reason); };
  const c = await computeServed(cfg, w.dir);
  if (!c.ok) return undo(c.reason);
  const v = await checkVersions(cfg, { version: a.version, served: c.served });
  if (!v.ok) return undo(v.reason);
  if (a.sha256 !== undefined && a.sha256 !== c.served.sha256) return undo("the hash the agent named is not the hash the bridge worked out");
  return { ok: true, dir: w.dir, served: c.served, mainVersion: v.main, liveVersion: v.live };
}

/** Just before use: the bytes again, and the same as on the card (B13). */
export async function recomputeSame(cfg: SignBytesConfig, dir: string, card: ServedBytes): Promise<Res<{ served: ServedBytes; confined: boolean }>> {
  const c = await computeServed(cfg, dir);
  if (!c.ok) return c;
  const why = sameBytes(card, c.served);
  return why ? fail(why) : c;
}
