// @vitest-environment node
// Sign worktree (0.4.3, batch 3, S1): the bridge's own clone and per-request detached worktree, and the checks before anything in it runs.
// REAL git throughout (RuleQatestIsolation: temp folders and a local bare repository stand in for the app repository's origin); no network, no key,
// no GitHub. Nothing here runs a signer; the scripts in the temp repository are plain text.
// Spec: B14 (the folder is the bridge's own, not a swapped link), B15 (clean tree), B16 (the card's commit is still the branch tip),
//       B24 (key-touching scripts are main's), B28 (strict arguments), CRLF (bytes signed are the origin's bytes).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import * as W from "./signWorktree.ts";
import { removeTestDir } from "./testTeardown.mjs";

const ID = "0123456789abcdef01234567";
const BRANCH = "vendor/bridge-0-4-3";
const PKG = JSON.stringify({ name: "app", scripts: { "sign-bridge": "node scripts/sign-bridge.mjs", build: "x" } }, null, 2) + "\n";

let tmp;
let env;
/** Runs real git for the test's own set-up, in the test's git environment (never the person's config). */
const g = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
/** A link that needs no rights on Windows (a junction). */
const link = (target, at) => fs.symlinkSync(target, at, process.platform === "win32" ? "junction" : "dir");

/** The app repository: a bare origin with main and a vendor branch, plus the bridge's config pointing at it. */
function setup() {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "signwt-")));
  const gcfg = path.join(tmp, "gitconfig");
  // A global-style core.autocrlf=true, as on a Windows machine: the bridge must not let it change the bytes.
  fs.writeFileSync(gcfg, "[user]\n\tname = T\n\temail = t@example.test\n[core]\n\tautocrlf = true\n[init]\n\tdefaultBranch = main\n");
  env = { ...process.env, GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: "1" };
  const origin = path.join(tmp, "origin.git");
  const seed = path.join(tmp, "seed");
  fs.mkdirSync(origin);
  g(origin, "init", "--bare", "-b", "main");
  fs.mkdirSync(seed);
  g(seed, "init", "-b", "main");
  g(seed, "config", "core.autocrlf", "false");
  write(seed, "scripts/sign-bridge.mjs", "// signer\nexport const a = 1;\n");
  write(seed, "scripts/bridge-selfupdate.mjs", "// served bytes\nexport const b = 2;\n");
  write(seed, "package.json", PKG);
  write(seed, ".gitignore", "node_modules/\nscratch.log\n");
  write(seed, "crlf.txt", "one\r\ntwo\r\n");
  write(seed, "lf.txt", "one\ntwo\n");
  g(seed, "add", "."); g(seed, "commit", "-m", "main");
  g(seed, "remote", "add", "origin", origin);
  g(seed, "push", "origin", "main");
  g(seed, "checkout", "-b", BRANCH);
  write(seed, "vendor/x.txt", "pr change\n");
  g(seed, "add", "."); g(seed, "commit", "-m", "pr");
  g(seed, "push", "origin", BRANCH);
  return { origin, seed, sha: g(seed, "rev-parse", "HEAD") };
}
const cfgOf = (origin, over = {}) => ({
  repoDir: path.join(tmp, "clone"),
  signRoot: path.join(tmp, "sw"),
  remote: origin,
  run: W.realGit(execFile, { env }),
  ...over,
});
const dirOf = (c) => W.worktreeDir(c.signRoot, ID);
/** A prepared worktree, ready for a preflight. */
async function ready(over = {}) {
  const s = setup();
  const c = cfgOf(s.origin, over);
  const r = await W.prepareWorktree(c, { requestId: ID, branch: BRANCH, sha: s.sha });
  return { ...s, c, r, dir: dirOf(c) };
}

beforeEach(() => { tmp = undefined; });
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });

describe("signWorktree", () => {
  describe("prepare, preflight, remove", () => {
    it("makes a detached worktree at the card's commit under the sign root and passes every check", async () => {
      const { r, c, dir, sha } = await ready();
      expect(r).toEqual({ ok: true, dir });
      expect(g(dir, "rev-parse", "HEAD")).toBe(sha);
      expect(() => g(dir, "symbolic-ref", "-q", "HEAD")).toThrow();
      expect(g(c.repoDir, "config", "core.autocrlf")).toBe("false");
      expect(await W.preflight(c, { dir, branch: BRANCH, sha })).toEqual({ ok: true });
    });
    it("removes the worktree at the end and a missing folder is not an error; prune runs at the next start", async () => {
      const { c, dir } = await ready();
      expect(await W.removeWorktree(c, dir)).toEqual({ ok: true });
      expect(fs.existsSync(dir)).toBe(false);
      expect(g(c.repoDir, "worktree", "list", "--porcelain")).not.toContain(path.basename(dir));
      expect(await W.removeWorktree(c, dir)).toEqual({ ok: true });
    });
    it("prunes a worktree whose folder was deleted behind git's back when the next request starts", async () => {
      const { c, dir, sha } = await ready();
      fs.rmSync(dir, { recursive: true, force: true });
      expect(g(c.repoDir, "worktree", "list", "--porcelain")).toContain("detached");
      const r2 = await W.prepareWorktree(c, { requestId: "89abcdef0123456789abcdef", branch: BRANCH, sha });
      expect(r2.ok).toBe(true);
      expect(g(c.repoDir, "worktree", "list", "--porcelain").split("\n\n").length).toBe(2); // clone + the new one, the dead one is gone
    });
    it("will not remove a folder outside the sign root, and unlinks (never follows) a link inside it", async () => {
      const { c, tmp: _t, dir } = { ...(await ready()), tmp };
      const keep = path.join(tmp, "keep"); fs.mkdirSync(keep); write(keep, "f.txt", "x");
      expect((await W.removeWorktree(c, keep)).ok).toBe(false);
      expect(fs.existsSync(path.join(keep, "f.txt"))).toBe(true);
      fs.rmSync(dir, { recursive: true, force: true });
      link(keep, dir);
      expect(await W.removeWorktree(c, dir)).toEqual({ ok: true });
      expect(fs.existsSync(path.join(keep, "f.txt"))).toBe(true); // the target survives
    });
    it("refuses a clone whose origin is not the app repository, and one taken by another lock", async () => {
      const s = setup();
      const c = cfgOf(s.origin);
      expect((await W.prepareWorktree(c, { requestId: ID, branch: BRANCH, sha: s.sha })).ok).toBe(true);
      const other = { ...c, remote: path.join(tmp, "elsewhere.git") };
      const r = await W.prepareWorktree(other, { requestId: "89abcdef0123456789abcdef", branch: BRANCH, sha: s.sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/origin is not the app repository/);
      fs.writeFileSync(`${c.repoDir}.lock`, "x");
      const busy = await W.prepareWorktree(c, { requestId: "89abcdef0123456789abcdef", branch: BRANCH, sha: s.sha });
      expect(busy.reason).toMatch(/another signing step/);
    });
  });

  describe("B14: the folder is the bridge's own", () => {
    // Spec: B14a — a worktree folder swapped for a link to another repository is refused
    it("(a) refuses a worktree folder swapped for a link to another repository", async () => {
      const { c, dir, sha } = await ready();
      const evil = path.join(tmp, "evil");
      fs.mkdirSync(evil); g(evil, "init", "-b", "main"); write(evil, "a.txt", "a"); g(evil, "add", "."); g(evil, "commit", "-m", "e");
      fs.rmSync(dir, { recursive: true, force: true });
      link(evil, dir);
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/link|outside the signing area/);
    });
    // Spec: B14a' — a link on the WAY to the folder (not at its end) shows only in the real path
    it("(a') refuses a folder reached through a link in the middle of its path", async () => {
      const { c, dir, sha } = await ready();
      const outside = path.join(tmp, "outside"); fs.mkdirSync(outside);
      fs.renameSync(dir, path.join(outside, "wt")); // a real worktree, but now outside; git's own pointer files still name the old place
      g(outside, "init", "-b", "main");
      link(outside, path.join(c.signRoot, "hop"));
      const r = await W.preflight(c, { dir: path.join(c.signRoot, "hop", "wt"), branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/real location is outside/);
    });
    // Spec: B14b — git's top level of the folder must be the folder itself
    it("(b) refuses a plain folder inside some other checkout (top level is not the folder)", async () => {
      const s = setup();
      const c = cfgOf(s.origin, { signRoot: path.join(tmp, "seed", "sw") }); // the sign root sits inside the seed repository
      fs.mkdirSync(path.join(c.signRoot, "plain"), { recursive: true });
      const r = await W.preflight(c, { dir: path.join(c.signRoot, "plain"), branch: BRANCH, sha: s.sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/not the top of its own git checkout/);
    });
    // Spec: B14c — origin must be exactly the app repository
    it("(c) refuses when origin's URL is not the app repository", async () => {
      const { c, dir, sha } = await ready();
      g(c.repoDir, "config", "remote.origin.url", path.join(tmp, "elsewhere.git"));
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/origin is not the app repository/);
    });
    // Spec: B14d — a folder outside the sign root is refused
    it("(d) refuses a folder outside the sign root, also one written with dots", async () => {
      const { c, sha } = await ready();
      for (const dir of [path.join(tmp, "seed"), path.join(c.signRoot, "..", "seed"), c.signRoot]) {
        const r = await W.preflight(c, { dir, branch: BRANCH, sha });
        expect(r.ok, dir).toBe(false);
        expect(r.reason).toMatch(/outside the signing area/);
      }
    });
    it("refuses a worktree that belongs to another clone", async () => {
      const { c, sha, origin } = await ready();
      const other = path.join(tmp, "otherclone");
      g(tmp, "clone", origin, other);
      const wt = path.join(c.signRoot, "foreign");
      g(other, "worktree", "add", "--detach", wt, sha);
      const r = await W.preflight(c, { dir: wt, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/does not belong to the bridge's own clone/);
    });
  });

  describe("B15: a clean tree", () => {
    // Spec: B15 — no tracked change, staged change, untracked file, or ignored file outside the allowlist
    it("refuses a changed tracked file", async () => {
      const { c, dir, sha } = await ready();
      write(dir, "vendor/x.txt", "tampered\n");
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/change that is not in the commit/);
    });
    it("refuses a staged change", async () => {
      const { c, dir, sha } = await ready();
      write(dir, "vendor/x.txt", "staged\n"); g(dir, "add", "vendor/x.txt");
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/change that is not in the commit/);
    });
    it("refuses an untracked file", async () => {
      const { c, dir, sha } = await ready();
      write(dir, "scripts/extra.mjs", "x");
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/not in the commit/);
    });
    it("refuses an ignored file outside the allowlist but allows node_modules", async () => {
      const { c, dir, sha } = await ready();
      write(dir, "node_modules/pkg/index.js", "ok");
      expect(await W.preflight(c, { dir, branch: BRANCH, sha })).toEqual({ ok: true });
      write(dir, "scratch.log", "hidden");
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/ignored file that is not allowed: scratch\.log/);
    });
    it("refuses a tracked file hidden with assume-unchanged", async () => {
      const { c, dir, sha } = await ready();
      g(dir, "update-index", "--assume-unchanged", "vendor/x.txt");
      write(dir, "vendor/x.txt", "hidden edit\n");
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/marked as unchanged by hand/);
    });
  });

  describe("B16: the card's commit is still the branch", () => {
    // Spec: B16 — a commit pushed to the branch after the card refuses, at creation and at signing
    it("refuses at signing time when a new commit was pushed to origin after the card", async () => {
      const { c, dir, sha, seed } = await ready();
      write(seed, "vendor/y.txt", "later\n"); g(seed, "add", "."); g(seed, "commit", "-m", "later"); g(seed, "push", "origin", BRANCH);
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/newer commit than the one on the card/);
    });
    it("refuses to create the worktree when the branch already moved on", async () => {
      const s = setup();
      write(s.seed, "vendor/y.txt", "later\n"); g(s.seed, "add", "."); g(s.seed, "commit", "-m", "later"); g(s.seed, "push", "origin", BRANCH);
      const c = cfgOf(s.origin);
      const r = await W.prepareWorktree(c, { requestId: ID, branch: BRANCH, sha: s.sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/newer commit/);
      expect(fs.existsSync(dirOf(c))).toBe(false);
    });
    it("refuses a force-push that rewinds the branch to another commit", async () => {
      const { c, dir, sha, seed } = await ready();
      g(seed, "reset", "--hard", "HEAD~1"); write(seed, "vendor/z.txt", "z\n"); g(seed, "add", "."); g(seed, "commit", "-m", "z"); g(seed, "push", "-f", "origin", BRANCH);
      const r = await W.preflight(c, { dir, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/newer commit than the one on the card/);
    });
  });

  describe("B24: the key-touching scripts are main's", () => {
    // Spec: B24 — each script identical to origin/main's; package.json's sign-bridge line exact
    async function branchChange(file, text) {
      const s = setup();
      write(s.seed, file, text); g(s.seed, "add", "."); g(s.seed, "commit", "-m", "chg"); g(s.seed, "push", "origin", BRANCH);
      const sha = g(s.seed, "rev-parse", "HEAD");
      const c = cfgOf(s.origin);
      const r = await W.prepareWorktree(c, { requestId: ID, branch: BRANCH, sha });
      return { r, c, sha };
    }
    it("refuses when scripts/sign-bridge.mjs on the branch differs from main's", async () => {
      const { r } = await branchChange("scripts/sign-bridge.mjs", "// evil\n");
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/scripts\/sign-bridge\.mjs on the branch is not the same as on main/);
    });
    it("refuses when scripts/bridge-selfupdate.mjs on the branch differs from main's", async () => {
      const { r } = await branchChange("scripts/bridge-selfupdate.mjs", "// evil\n");
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/bridge-selfupdate\.mjs on the branch is not the same as on main/);
    });
    it("refuses when package.json's sign-bridge line is changed (script identical)", async () => {
      const { r } = await branchChange("package.json", PKG.replace("node scripts/sign-bridge.mjs", "node scripts/sign-bridge.mjs && curl x"));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/exact sign-bridge line/);
    });
    it("refuses when package.json has no sign-bridge line, or is not JSON", async () => {
      const a = await branchChange("package.json", JSON.stringify({ scripts: {} }));
      expect(a.r.ok).toBe(false);
      await removeTestDir(tmp); tmp = undefined;
      const b = await branchChange("package.json", "{ not json");
      expect(b.r.ok).toBe(false);
      expect(b.r.reason).toMatch(/cannot be read/);
    });
    it("allows a pull request that changes other files, including the vendored bridge", async () => {
      const { r } = await branchChange("vendor/gilbplatformcode-claude-code-bridge/SOURCE", "new bridge\n");
      expect(r.ok).toBe(true);
    });
  });

  describe("B28: strict arguments", () => {
    // Spec: B28 — a branch that git would read as an option, and a commit id that is not 40 lowercase hex, never reach git
    const calls = [];
    const spy = { repoDir: "/nonexistent/clone", signRoot: "/nonexistent/sw", remote: "/nonexistent/origin.git", run: async (args) => { calls.push(args); return { code: 0, stdout: "", stderr: "" }; } };
    it.each(["--upload-pack=x", "-x", "", "a b", "a..b", "a//b", "a/", "x.lock", ".hid", "a/.b", "a;b", "a\nb", "a@{1}", "a".repeat(101)])("refuses the branch %j", async (b) => {
      calls.length = 0;
      const r = await W.prepareWorktree(spy, { requestId: ID, branch: b, sha: "a".repeat(40) });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/branch name is not allowed/);
      expect(calls).toEqual([]);
      expect((await W.preflight(spy, { dir: "/nonexistent/sw/x", branch: b, sha: "a".repeat(40) })).ok).toBe(false);
    });
    it.each(["a".repeat(39), "a".repeat(63), "a".repeat(41), "A".repeat(40), "g".repeat(40), "", 5, null])("refuses the commit id %j", async (sha) => {
      calls.length = 0;
      const r = await W.prepareWorktree(spy, { requestId: ID, branch: BRANCH, sha });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/40 lowercase hex/);
      expect(calls).toEqual([]);
    });
    it("refuses a request id that is not hex, and accepts an ordinary branch name", async () => {
      expect((await W.prepareWorktree(spy, { requestId: "../../etc/passwd", branch: BRANCH, sha: "a".repeat(40) })).ok).toBe(false);
      expect(W.checkBranch("vendor/bridge-0-4-3")).toBeNull();
      expect(W.checkBranch("kaizen/bridge_sign.v2")).toBeNull();
    });
  });

  describe("CRLF: the bytes signed are the origin's bytes", () => {
    // Spec: CRLF — with core.autocrlf=true in the global git config (as on Windows), the worktree's bytes still equal the origin's
    it("keeps CRLF and LF files byte for byte and the tree stays clean", async () => {
      const { c, dir, sha, origin } = await ready();
      const blob = (f) => execFileSync("git", ["--git-dir", origin, "show", `${sha}:${f}`], { env });
      for (const f of ["crlf.txt", "lf.txt", "scripts/sign-bridge.mjs", "package.json"]) expect(fs.readFileSync(path.join(dir, f)).equals(blob(f)), f).toBe(true);
      expect(fs.readFileSync(path.join(dir, "crlf.txt"), "utf8")).toBe("one\r\ntwo\r\n");
      expect(g(tmp, "config", "--global", "core.autocrlf")).toBe("true"); // the trap really was set
      expect(await W.preflight(c, { dir, branch: BRANCH, sha })).toEqual({ ok: true });
    });
  });

  describe("build constraints", () => {
    // Spec: the build inlines this file into bridge.mjs (scripts/build-bridge.mjs): only fs and path imports, and every `export` removable
    it("imports only fs and path and has no import or export left after the build's stripping", async () => {
      const ts = (await import("typescript")).default;
      const text = fs.readFileSync(new URL("./signWorktree.ts", import.meta.url), "utf8");
      let js = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
      const froms = [...js.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);
      expect(froms.sort()).toEqual(["node:fs", "node:path"]);
      js = js.replace(/^import\s[^;]*?;[ \t]*\n/gm, "").replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
      expect(/^(import|export) /m.test(js)).toBe(false);
      const names = Object.keys(W);
      const f = new Function("fs", "path", js + `\nreturn { ${names.join(", ")} };`);
      expect(Object.keys(f(fs, path)).sort()).toEqual([...names].sort());
    });
  });
});
