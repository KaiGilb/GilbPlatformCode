// @vitest-environment node
// Agent.Hacker round on 90fc6e5a, findings F1, F4 and F11 of the local git save:
//   F1  the secret scan takes type and size from git (`cat-file --batch-check` on the staged ids), never from the work tree, and the commit is the tree that was scanned.
//   F4  the quarantine is walked after the last git that writes objects and before its objects are adopted.
//   F11 a `.git` that is not a real folder is refused before any git call.
// Second round, same commit:
//   F2  the config files are looked at with lstat before any git call: a pipe, a link or more than 1 MiB is refused; a git that can never be proven gone says "restart".
//   F3  the memory of a git that may still run is keyed by the git dir's device and inode as well as its path, so a rename or a move does not pass it.
//   F5  a git found by name is taken only from PATH entries outside the project, the code folder and the working folder; the same PATH is the child's.
//   F8  the real git.exe is "inside the project" by what the paths really are, not by their text.
//   F6  the refusal for a hard link in an undeletable leftover names the file and the way out.
// Each attack test below fails on 90fc6e5a; the tests named "guard" pass on it and after. No test binds a port: the save is called directly.
import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import * as bridge from "../bridge/bridge.mjs";

const posix = process.platform !== "win32";
/** A made-up AWS key id, written in two parts so this file holds no whole key. */
const KEY = `AKIA${"ABCDEFGHIJKLMNOP"}`;
const SECRET = `aws = ${KEY}\n`;
const BIG = "x".repeat(2 << 20); // over the scan's 1 MiB limit

// Same probe as gitSave.d4c.test.mjs: a test that needs a symlink is skipped only when this account may not make one (EPERM).
const skipSymlink = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-probe-"));
  try {
    fs.symlinkSync(d, path.join(d, "l"));
    return false;
  } catch (e) {
    return e?.code === "EPERM";
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
})();

/** Folders stay until the last test: the bridge remembers a git that may still run by device and inode, and ext4 gives a freed inode to the next new .git (tmpfs does not), which that memory would refuse. */
const kept = [];
afterAll(() => {
  for (const k of kept) fs.rmSync(k, { recursive: true, force: true });
});

const seenGitDirs = new Map();
/** Throws when a new folder's .git has the device and inode of an earlier folder's: the test would fail on a refusal that has nothing to do with what it checks. */
function guardFreshGit(gitPath) {
  const s = fs.statSync(gitPath, { bigint: true });
  const key = `${s.dev}:${s.ino}`;
  const earlier = seenGitDirs.get(key);
  if (earlier !== undefined)
    throw new Error(`The file system gave a freed inode (${key}) to a new folder: ${gitPath} has the inode of ${earlier}, so the bridge's "may still be running" memory would refuse it.`);
  seenGitDirs.set(key, gitPath);
}

const gitEnv = (extra = {}) => ({ PATH: process.env.PATH, HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", LC_ALL: "C", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid", ...extra });
const gitIn = (cwd, args, input, extraEnv) =>
  execFileSync("git", ["-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "core.autocrlf=false", "-c", "core.precomposeunicode=false", ...args], { cwd, input, encoding: "utf8", env: gitEnv(extraEnv), maxBuffer: 1 << 28 }).trim();

/** A project folder with one saved commit (a.txt), and the folder the bridge keeps its own state in. */
async function project(extra = {}) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-")));
  kept.push(d);
  const t = { d, proj: path.join(d, "proj"), priv: path.join(d, "priv"), n: 0 };
  fs.mkdirSync(t.proj);
  fs.writeFileSync(path.join(t.proj, "a.txt"), "alpha\n");
  t.save = (o = {}) => bridge.saveTurnToGit({ folder: t.proj, summary: "s", turnId: `t${++t.n}`, env: process.env, privateDir: t.priv, ...extra, ...o });
  const r = await t.save();
  expect(r.ok && r.commit).toBeTruthy();
  guardFreshGit(path.join(t.proj, ".git"));
  t.write = (name, text) => fs.writeFileSync(path.join(t.proj, name), text);
  t.git = (args, input, env) => gitIn(t.proj, args, input, env);
  t.history = (needle) => {
    try {
      return gitIn(t.proj, ["log", "--all", "-p", "--text"]).includes(needle);
    } catch {
      return false;
    }
  };
  t.tip = () => gitIn(t.proj, ["rev-parse", "HEAD"]);
  return t;
}
/** `.git` files whose name starts with `prefix`, without a `.lock` ending: the bridge's quarantine folder or its index copy of the save that is running. */
const dotGitEntry = (t, prefix) => path.join(t.proj, ".git", fs.readdirSync(path.join(t.proj, ".git")).find((n) => n.startsWith(prefix) && !n.endsWith(".lock")));

describe("F1: the scan takes sizes and types from git, never from the work tree", () => {
  it("a blob staged with --skip-worktree and no file on disk is scanned", async () => {
    const t = await project();
    const id = t.git(["hash-object", "-w", "--stdin"], SECRET);
    t.git(["update-index", "--add", "--cacheinfo", `100644,${id},notes.txt`]);
    t.git(["update-index", "--skip-worktree", "notes.txt"]);
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ path: "notes.txt", reason: "an AWS access key" }]);
    expect(t.history(KEY)).toBe(false);
    expect(r.files).toEqual(["b.txt"]);
  });

  it("a blob staged with --assume-unchanged while the file on disk is a clean 2 MiB file is scanned", async () => {
    const t = await project();
    const id = t.git(["hash-object", "-w", "--stdin"], SECRET);
    t.write("notes.txt", BIG);
    t.git(["update-index", "--add", "--cacheinfo", `100644,${id},notes.txt`]);
    t.git(["update-index", "--assume-unchanged", "notes.txt"]);
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ path: "notes.txt", reason: "an AWS access key" }]);
    expect(t.history(KEY)).toBe(false);
  });

  it("a file swapped for a clean 2 MiB file right after the add is still scanned by what was added", async () => {
    const t = await project();
    t.write("notes.txt", SECRET);
    let swapped = false;
    const r = await t.save({
      onGitRun: (args) => {
        // The first listing after the add: what a process of the turn that outlived it could do at any moment.
        if (!swapped && args[0] === "diff") {
          swapped = true;
          fs.writeFileSync(path.join(t.proj, "notes.txt"), BIG);
        }
      },
    });
    expect(swapped).toBe(true);
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ path: "notes.txt", reason: "an AWS access key" }]);
    expect(t.history(KEY)).toBe(false);
  });

  it("a process that flips the file between a small key and a clean 2 MiB file during 30 saves leaks nothing", async () => {
    // The racer is a plain process, not a hook: it renames one of two prepared files over notes.txt every 3 to 28 ms until told to stop.
    // A rename that fails (a Windows file that git holds open at that moment) is skipped: the racer only needs to win some of the time.
    const racer = `const fs=require("fs");const [f,a,b,stop]=process.argv.slice(1);const A=fs.readFileSync(a),B=fs.readFileSync(b);let n=0;while(!fs.existsSync(stop)){try{fs.writeFileSync(stop+".t",n++%2?A:B);fs.renameSync(stop+".t",f);}catch{}const e=Date.now()+3+Math.random()*25;while(Date.now()<e);}`;
    let leaked = 0;
    for (let i = 0; i < 30; i++) {
      const t = await project();
      const stop = path.join(t.d, "stop");
      fs.writeFileSync(path.join(t.d, "A"), SECRET);
      fs.writeFileSync(path.join(t.d, "B"), BIG);
      t.write("notes.txt", SECRET);
      const child = spawn(process.execPath, ["-e", racer, path.join(t.proj, "notes.txt"), path.join(t.d, "A"), path.join(t.d, "B"), stop], { stdio: "ignore" });
      const gone = new Promise((resolve) => child.once("exit", resolve));
      await new Promise((resolve) => setTimeout(resolve, 70 + Math.random() * 30));
      const r = await t.save();
      fs.writeFileSync(stop, "");
      await gone;
      // Item C (seen on windows (22), PR #353, and about 1 in 10 on a Mac before #348): the save sometimes answers ok:false here. The cause is not known yet,
      // so a failure prints the whole answer and the round it happened in. The check itself is unchanged.
      expect(r.ok, `round ${i}: ${JSON.stringify(r)}`).toBe(true);
      if (t.history(KEY)) leaked++;
    }
    expect(leaked).toBe(0);
  }, 180_000);

  // An index entry with a name that is not UTF-8 (a Linux file name can be any bytes) is made with update-index --index-info here; Windows file systems and git there may
  // refuse or rewrite such a name, so the row is skipped on win32.
  it.skipIf(!posix)("a name that is not UTF-8 is scanned by its bytes, and the clean name next to it is saved", async () => {
    const t = await project();
    const bad = t.git(["hash-object", "-w", "--stdin"], `k ${KEY}\n`);
    const clean = t.git(["hash-object", "-w", "--stdin"], "clean\n");
    t.git(["update-index", "-z", "--add", "--index-info"], Buffer.concat([Buffer.from(`100644 ${bad} 0\tn`), Buffer.from([0xfe, 0]), Buffer.from(`100644 ${clean} 0\tn`), Buffer.from([0xff, 0])]));
    t.git(["update-index", "-z", "--skip-worktree", "--stdin"], Buffer.from([0x6e, 0xfe, 0, 0x6e, 0xff, 0]));
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toHaveLength(1);
    expect(r.skipped[0].reason).toBe("an AWS access key");
    expect(t.history(KEY)).toBe(false);
    const names = execFileSync("git", ["ls-tree", "-r", "--name-only", "-z", "HEAD"], { cwd: t.proj, env: gitEnv() }).toString("latin1").split("\0").filter(Boolean);
    expect(names).toContain("n\xff");
    expect(names).not.toContain("n\xfe");
  });

  it("an entry whose blob is missing is left out as 'could not be checked' and the other files are saved", async () => {
    const t = await project();
    t.git(["update-index", "--add", "--cacheinfo", `100644,${"1".repeat(40)},missing.txt`]);
    // With no file on disk, `add --all` would drop the entry; the flag keeps it, as in a real index with such an entry.
    t.git(["update-index", "--skip-worktree", "missing.txt"]);
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ path: "missing.txt", reason: "could not be checked" }]);
    expect(r.files).toEqual(["b.txt"]);
    expect(t.git(["ls-tree", "-r", "--name-only", "HEAD"]).split("\n").sort()).toEqual([".gitignore", "a.txt", "b.txt"]);
  });

  it("the commit is the tree that was scanned: an index copy changed after the scan stops the save", async () => {
    const t = await project();
    const id = t.git(["hash-object", "-w", "--stdin"], SECRET);
    t.write("b.txt", "b\n");
    let done = false;
    const r = await t.save({
      onGitRun: (args) => {
        // The turn's process writes the bridge's index copy (it is inside .git) between the scan and write-tree.
        if (!done && args[0] === "write-tree") {
          done = true;
          t.git(["update-index", "--add", "--cacheinfo", `100644,${id},sneaked.txt`], undefined, { GIT_INDEX_FILE: dotGitEntry(t, "gilb-bridge-index-") });
        }
      },
    });
    expect(done).toBe(true);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/staged files changed while the bridge was checking them/);
    expect(t.history(KEY)).toBe(false);
    expect(t.git(["rev-list", "--count", "HEAD"])).toBe("1");
  });

  it("guard: a nested repo (it would be a mode 160000 entry) is left out and listed in skipped; the other files are saved", async () => {
    const t = await project();
    // A nested repo with a commit: since 67868329 no git of the save runs in it, so it is not staged as a gitlink; it is named in `skipped`.
    const sub = path.join(t.proj, "sub");
    fs.mkdirSync(sub);
    gitIn(sub, ["init", "-q"]);
    fs.writeFileSync(path.join(sub, "s.txt"), "s\n");
    gitIn(sub, ["add", "s.txt"]);
    gitIn(sub, ["commit", "-q", "-m", "s"]);
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ path: "sub/", reason: "has its own git folder; its changes were not saved." }]);
    expect(r.files).toEqual(["b.txt"]);
    expect(t.git(["ls-tree", "HEAD", "sub"])).toBe("");
    expect(t.git(["ls-tree", "-r", "--name-only", "HEAD"])).toBe(".gitignore\na.txt\nb.txt"); // .gitignore is the bridge's own; nothing of sub/
  });

  it("guard: blåbær.env holding a key is left out by its content, a clean file next to it is saved, and the result names the file as text", async () => {
    const t = await project();
    t.write("blåbær.env", SECRET);
    t.write("ok.txt", "ok\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ path: "blåbær.env", reason: "an AWS access key" }]);
    expect(r.files).toEqual(["ok.txt"]);
    expect(t.history(KEY)).toBe(false);
  });

  it("guard: a clean 2 MiB file is saved (over 1 MiB is not read)", async () => {
    const t = await project();
    t.write("big.txt", BIG);
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([]);
    expect(r.files).toEqual(["big.txt"]);
  });

  it("guard: a name with brackets is left out by its own name, not as a pattern", async () => {
    const t = await project();
    t.write("[a].txt", SECRET);
    t.write("a.txt", "alpha-2\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([{ path: "[a].txt", reason: "an AWS access key" }]);
    expect(r.files).toEqual(["a.txt"]);
  });
});

describe("F4: the quarantine is walked before its objects are adopted", () => {
  const quarantine = () => {
    const q = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-q-"));
    kept.push(q);
    fs.mkdirSync(path.join(q, "ab"));
    fs.writeFileSync(path.join(q, "ab", "cdef"), "x");
    fs.mkdirSync(path.join(q, "pack"));
    fs.writeFileSync(path.join(q, "pack", "pack-1.pack"), "p");
    return q;
  };

  it("a clean quarantine lists exactly its files", () => {
    expect([...bridge.walkQuarantine(quarantine())].sort()).toEqual(["ab/cdef", "pack/pack-1.pack"]);
  });

  it("an info folder (alternates) refuses", () => {
    const q = quarantine();
    fs.mkdirSync(path.join(q, "info"));
    fs.writeFileSync(path.join(q, "info", "alternates"), "/elsewhere/objects\n");
    expect(() => bridge.walkQuarantine(q)).toThrow(/does not belong \(info\)/);
  });

  it("a hard-linked object file refuses", () => {
    const q = quarantine();
    fs.linkSync(path.join(q, "ab", "cdef"), path.join(q, "ab", "cd00"));
    expect(() => bridge.walkQuarantine(q)).toThrow(/hard-linked file \(ab\//);
  });

  it.skipIf(skipSymlink)("a link at an xx folder refuses", () => {
    const q = quarantine();
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-out-"));
    kept.push(out);
    fs.symlinkSync(out, path.join(q, "cd"), "dir");
    expect(() => bridge.walkQuarantine(q)).toThrow(/link \(cd\)/);
  });

  it("only the files the walk listed are adopted", () => {
    const q = quarantine();
    fs.writeFileSync(path.join(q, "ab", "cd11"), "late");
    const objects = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-objects-"));
    kept.push(objects);
    const listed = new Set(["ab/cdef"]);
    bridge.adoptQuarantineObjects(q, objects, new Set(["abcdef", "abcd11"]), listed);
    expect(fs.readdirSync(path.join(objects, "ab"))).toEqual(["cdef"]);
  });

  it("an info/alternates planted before the add refuses the save, and the repo has no commit that lacks a blob", async () => {
    // The other repo already holds the blob of the new file; with its objects as an alternate git does not write that blob into the quarantine, and the commit would name a blob the repo does not have.
    const t = await project();
    const other = path.join(t.d, "other");
    fs.mkdirSync(other);
    gitIn(other, ["init", "-q"]);
    const body = "only in the other repo\n";
    gitIn(other, ["hash-object", "-w", "--stdin"], body);
    t.write("new.txt", body);
    const before = t.tip();
    let planted = false;
    const r = await t.save({
      onGitRun: (args) => {
        if (!planted && args[0] === "add") {
          planted = true;
          const q = dotGitEntry(t, "gilb-bridge-q-");
          fs.mkdirSync(path.join(q, "info"));
          fs.writeFileSync(path.join(q, "info", "alternates"), `${path.join(other, ".git", "objects")}\n`);
        }
      },
    });
    expect(planted).toBe(true);
    expect(r.ok).toBe(false);
    expect(t.tip()).toBe(before);
    expect(() => gitIn(t.proj, ["fsck", "--no-dangling", "--no-progress"])).not.toThrow();
  });

  it.skipIf(skipSymlink)("links at every xx folder refuse the save, and the quarantine is removed without following them", async () => {
    const t = await project();
    const out = path.join(t.d, "outside");
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, "keep.txt"), "must stay");
    t.write("new.txt", "new\n");
    const before = t.tip();
    let planted = false;
    const r = await t.save({
      onGitRun: (args) => {
        if (!planted && args[0] === "add") {
          planted = true;
          const q = dotGitEntry(t, "gilb-bridge-q-");
          for (let i = 0; i < 256; i++) {
            const xx = path.join(q, i.toString(16).padStart(2, "0"));
            fs.rmSync(xx, { recursive: true, force: true }); // the empty tree's folder is there already
            fs.symlinkSync(out, xx, "dir");
          }
        }
      },
    });
    expect(planted).toBe(true);
    expect(r.ok).toBe(false);
    expect(t.tip()).toBe(before);
    expect(fs.readFileSync(path.join(out, "keep.txt"), "utf8")).toBe("must stay");
    expect(fs.readdirSync(path.join(t.proj, ".git")).filter((n) => n.startsWith("gilb-bridge-q-"))).toEqual([]);
  });
});

describe("F11: a .git that is not a real folder is refused before any git call", () => {
  it("a gitdir: pointer to a folder inside the project is refused with no git started", async () => {
    const t = await project();
    fs.renameSync(path.join(t.proj, ".git"), path.join(t.proj, "inner"));
    fs.writeFileSync(path.join(t.proj, ".git"), "gitdir: inner\n");
    t.write("a.txt", "alpha-2\n");
    const starts = [];
    const r = await t.save({ onGitRun: (args) => starts.push(args[0]) });
    expect(r).toEqual({ ok: false, reason: "The git folder is inside the project but is not .git. Move it to .git, then save again." });
    expect(starts).toEqual([]);
    expect(fs.readFileSync(path.join(t.proj, ".git"), "utf8")).toBe("gitdir: inner\n");
  });

  it("a pointer to a folder with a name of its own is refused the same way", async () => {
    const t = await project();
    fs.mkdirSync(path.join(t.proj, "store"));
    fs.renameSync(path.join(t.proj, ".git"), path.join(t.proj, "store", "g"));
    fs.writeFileSync(path.join(t.proj, ".git"), "gitdir: store/g\n");
    const r = await t.save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/inside the project but is not \.git/);
  });

  it("guard: a pointer to a repo outside the project keeps its own refusal", async () => {
    const t = await project();
    const out = path.join(t.d, "outside");
    fs.mkdirSync(out);
    gitIn(out, ["init", "-q"]);
    fs.rmSync(path.join(t.proj, ".git"), { recursive: true, force: true });
    fs.writeFileSync(path.join(t.proj, ".git"), `gitdir: ${path.join(out, ".git")}\n`);
    const r = await t.save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/outside the project folder/);
  });

  it("guard: a pointer that names no folder keeps its own refusal", async () => {
    const t = await project();
    fs.rmSync(path.join(t.proj, ".git"), { recursive: true, force: true });
    fs.writeFileSync(path.join(t.proj, ".git"), "gitdir: nowhere\n");
    const r = await t.save();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/does not exist/);
  });

  it("guard: an ordinary .git folder is saved", async () => {
    const t = await project();
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.files).toEqual(["b.txt"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Second round

const empty = Buffer.alloc(0);
/** A git that is still running as far as the bridge can see: it never exits until `finish()`. Stands for a Windows git that taskkill could not end. */
let nextPid = 700_000;
function hungGit() {
  const c = new EventEmitter();
  Object.assign(c, { pid: ++nextPid, exitCode: null, signalCode: null, kill: () => true });
  c.stdin = Object.assign(new EventEmitter(), { end() {} });
  c.stdout = Object.assign(new EventEmitter(), { pause() {}, resume() {} });
  c.stderr = new EventEmitter();
  c.finish = () => {
    c.exitCode = 1;
    c.emit("exit", 1, null);
    c.stdout.emit("end");
    c.stderr.emit("end");
    c.emit("close", 1, null);
  };
  return c;
}
const taskkillFails = (_f, _a, _o, cb) => queueMicrotask(() => cb(new Error("taskkill failed")));
/** A win32 save (the real git of this machine, the Windows branches) whose `add` hangs for good: the save is refused and its leftovers stay. */
async function hungSave(t, folder = t.proj) {
  fs.writeFileSync(path.join(folder, `n${++nextPid}.txt`), "n");
  let child;
  const r = await t.save({
    folder,
    platform: "win32",
    timeoutMs: 1500,
    testWin: {
      direct: true,
      taskkill: taskkillFails,
      endStepMs: 100,
      execFile: (f, a, o, cb) => {
        if (!a.includes("add")) return execFile(f, a, o, cb);
        child = hungGit();
        child.once("close", () => cb(Object.assign(new Error("killed"), { code: 1 }), empty, empty));
        return child;
      },
    },
  });
  return { r, child };
}
const win32Save = (t, folder, extra = {}) => t.save({ folder, platform: "win32", testWin: { direct: true, taskkill: taskkillFails, endStepMs: 100 }, ...extra });
const leftovers = (folder) => fs.readdirSync(path.join(folder, ".git")).filter((n) => /^gilb-bridge-(q|index)-/.test(n)).sort();
/** Every git the save starts, through the two seams every start goes through. */
const counting = (starts) => ({ testWin: { execFile: (f, a, o, cb) => (starts.push(a[0]), execFile(f, a, o, cb)), spawn: (f, a, o) => (starts.push(a[0]), spawn(f, a, o)) } });
/** The config file made exactly `size` bytes long with comment lines (valid for git), after the text it had. */
function padConfig(t, size) {
  const file = path.join(t.proj, ".git", "config");
  const base = fs.readFileSync(file, "utf8");
  let pad = size - Buffer.byteLength(base);
  let text = "";
  while (pad > 0) {
    const n = Math.min(pad, 80);
    text += n === 1 ? "\n" : `#${"c".repeat(n - 2)}\n`;
    pad -= n;
  }
  fs.writeFileSync(file, base + text);
  expect(fs.statSync(file).size).toBe(size);
  return base;
}

describe("F2: the config files are looked at before any git call", () => {
  it("1 MiB + 1 byte is refused naming the file, no git starts, and the next save (config back) works", async () => {
    const t = await project();
    const base = padConfig(t, 1048577);
    t.write("b.txt", "b\n");
    const starts = [];
    const r = await t.save(counting(starts));
    expect(r).toEqual({ ok: false, reason: "The repo's .git/config is larger than 1 MiB, so the bridge does not save there." });
    expect(starts).toEqual([]);
    fs.writeFileSync(path.join(t.proj, ".git", "config"), base);
    const again = await t.save();
    expect(again.ok).toBe(true);
    expect(again.files).toEqual(["b.txt"]);
  });

  it("guard: exactly 1 MiB (a valid config of comment lines) is saved", async () => {
    const t = await project();
    padConfig(t, 1048576);
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.files).toEqual(["b.txt"]);
  });

  it("a config.worktree over 1 MiB is refused naming that file, no git starts", async () => {
    const t = await project();
    fs.writeFileSync(path.join(t.proj, ".git", "config.worktree"), `#${"w".repeat(1048576)}\n`);
    const starts = [];
    const r = await t.save(counting(starts));
    expect(r).toEqual({ ok: false, reason: "The repo's .git/config.worktree is larger than 1 MiB, so the bridge does not save there." });
    expect(starts).toEqual([]);
  });

  describe.skipIf(!posix)("a pipe in place of a config file", () => {
    // On 90fc6e5a this row also refuses (the walk of .git sees the pipe first, because the git version is cached by then), so it is a guard there. Its worth is the new build: no open, no hang.
    for (const name of ["config", "config.worktree"]) {
      it(`${name} as a pipe: refused naming it, no git starts, no hang`, async () => {
        const t = await project();
        const file = path.join(t.proj, ".git", name);
        fs.rmSync(file, { force: true });
        expect(spawnSync("/usr/bin/mkfifo", [file]).status).toBe(0);
        const starts = [];
        const r = await t.save(counting(starts));
        expect(r.ok).toBe(false);
        expect(r.reason).toContain(`.git/${name}`);
        expect(starts).toEqual([]);
        fs.rmSync(file, { force: true });
        if (name === "config") fs.writeFileSync(file, "[core]\n\trepositoryformatversion = 0\n\tbare = false\n");
        expect((await t.save()).ok).toBe(true);
      }, 20_000);
    }
  });

  it.skipIf(skipSymlink)("a link in place of .git/config is refused naming it, no git starts", async () => {
    const t = await project();
    const real = path.join(t.d, "real-config");
    fs.renameSync(path.join(t.proj, ".git", "config"), real);
    fs.symlinkSync(real, path.join(t.proj, ".git", "config"));
    const starts = [];
    const r = await t.save(counting(starts));
    expect(r.ok).toBe(false);
    expect(r.reason).toContain(".git/config");
    expect(starts).toEqual([]);
  });

  it("a git whose output Node cut can never be proven gone: this and every later save say to restart the bridge, an ordinary one keeps its words", async () => {
    const t = await project();
    t.write("b.txt", "b\n");
    let child;
    const cut = {
      platform: "win32",
      testWin: {
        direct: false,
        taskkill: taskkillFails,
        endStepMs: 100,
        execFile: (f, a, o, cb) => {
          if (!a.includes("add")) return execFile(f, a, o, cb);
          child = hungGit();
          queueMicrotask(() => cb(Object.assign(new Error("maxBuffer length exceeded"), { code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }), empty, empty));
          return child;
        },
      },
    };
    const restart = "git may still be running in this project, so nothing was saved this time. Restart the bridge, then save again.";
    expect(await t.save(cut)).toEqual({ ok: false, reason: restart });
    child.finish(); // it has exited and its output has ended, and still no proof: Node cut it
    expect(await t.save({ platform: "win32", testWin: { direct: true, taskkill: taskkillFails, endStepMs: 100 } })).toEqual({ ok: false, reason: restart });
  }, 30_000);

  it("guard: a git that is merely not proven gone yet keeps 'It will try again at the next turn.'", async () => {
    const t = await project();
    const h = await hungSave(t);
    expect(h.r.reason).toMatch(/may still be running/);
    const again = await win32Save(t, t.proj);
    expect(again).toEqual({ ok: false, reason: "git may still be running in this project, so nothing was saved this time. It will try again at the next turn." });
    h.child.finish();
    expect((await win32Save(t, t.proj)).ok).toBe(true);
  }, 30_000);
});

describe("F3: the memory of a git that may still run is keyed by the git dir's inode too", () => {
  it("the project folder renamed: still refused, the leftovers stay, another project saves; once the git is proven gone it saves under the new name", async () => {
    const t = await project();
    const h = await hungSave(t);
    expect(h.r.ok).toBe(false);
    const before = leftovers(t.proj);
    expect(before.length).toBeGreaterThan(0);
    const moved = path.join(t.d, "proj-renamed");
    fs.renameSync(t.proj, moved);
    const r = await win32Save(t, moved);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/may still be running/);
    expect(leftovers(moved)).toEqual(before);
    const other = await project();
    other.write("c.txt", "c\n");
    expect((await win32Save(other, other.proj)).ok).toBe(true);
    h.child.finish();
    expect((await win32Save(t, moved)).ok).toBe(true);
  }, 40_000);

  it(".git moved into another folder: still refused, the leftovers stay", async () => {
    const t = await project();
    const h = await hungSave(t);
    expect(h.r.ok).toBe(false);
    const before = leftovers(t.proj);
    const other = path.join(t.d, "other");
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, "x.txt"), "x\n");
    fs.renameSync(path.join(t.proj, ".git"), path.join(other, ".git"));
    const r = await win32Save(t, other);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/may still be running/);
    expect(leftovers(other)).toEqual(before);
    h.child.finish();
    expect((await win32Save(t, other)).ok).toBe(true);
  }, 40_000);

  it("guard: the same folder is refused by its path too, and a folder never seen saves", async () => {
    const t = await project();
    const h = await hungSave(t);
    expect((await win32Save(t, t.proj)).reason).toMatch(/may still be running/);
    const fresh = await project();
    fresh.write("d.txt", "d\n");
    expect((await win32Save(fresh, fresh.proj)).ok).toBe(true);
    h.child.finish();
    expect((await win32Save(t, t.proj)).ok).toBe(true);
  }, 40_000);

  it("a first save: the git dir does not exist when the memory is first keyed, and a hung add is still caught by the inode after a rename", async () => {
    const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-first-")));
    kept.push(d);
    const proj = path.join(d, "proj");
    fs.mkdirSync(proj);
    fs.writeFileSync(path.join(proj, "a.txt"), "a\n");
    const t = { d, proj, priv: path.join(d, "priv"), n: 0 };
    t.save = (o = {}) => bridge.saveTurnToGit({ folder: t.proj, summary: "s", turnId: `f${++t.n}`, env: process.env, privateDir: t.priv, ...o });
    const h = await hungSave(t);
    expect(h.r.ok).toBe(false);
    if (fs.existsSync(path.join(proj, ".git"))) guardFreshGit(path.join(proj, ".git"));
    const before = leftovers(proj);
    expect(before.length).toBeGreaterThan(0);
    const moved = path.join(d, "moved");
    fs.renameSync(proj, moved);
    const r = await win32Save(t, moved);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/may still be running/);
    expect(leftovers(moved)).toEqual(before);
    h.child.finish();
    expect((await win32Save(t, moved)).ok).toBe(true);
  }, 40_000);
});

describe("F6: the refusal for a hard link in an undeletable leftover names the file and the way out", () => {
  const dead = spawnSync(process.execPath, ["-e", ""]).pid; // a pid of a process that has ended
  it.skipIf(!posix || process.getuid?.() === 0)("names the path (relative to the project) and says to delete the file", async () => {
    const t = await project();
    const q = path.join(t.proj, ".git", `gilb-bridge-q-${dead}-deadbeef`);
    const xx = path.join(q, "ab");
    fs.mkdirSync(xx, { recursive: true });
    fs.writeFileSync(path.join(t.d, "other-file"), "o");
    fs.linkSync(path.join(t.d, "other-file"), path.join(xx, "cdef"));
    fs.chmodSync(xx, 0o500); // a folder that cannot be emptied: the bridge cannot delete the leftover
    try {
      t.write("b.txt", "b\n");
      const r = await t.save();
      expect(r.ok).toBe(false);
      // relative to the project: a refusal carries no absolute path
      expect(r.reason).toContain(path.relative(t.proj, path.join(xx, "cdef")).split(path.sep).join("/"));
      expect(r.reason).not.toContain(t.d);
      expect(r.reason).toContain("Delete this file, then save again.");
    } finally {
      fs.chmodSync(xx, 0o700);
    }
    fs.rmSync(q, { recursive: true, force: true });
    expect((await t.save()).ok).toBe(true);
  });
});

describe.skipIf(!posix)("F5: a git planted where a PATH entry points into the project, or at the working folder, is never run", () => {
  const sh = (marker, body = "exit 1") => `#!/bin/sh\n: > '${marker}'\n${body}\n`;
  const plant = (dir, marker, body) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "git"), sh(marker, body), { mode: 0o755 });
  };
  /** The save, with a changed file so that there is something to commit, on a PATH that starts with `prefix` (entries and their colon) before the real one. */
  async function saveWith(t, prefix, extra = {}) {
    t.write("b.txt", `b ${Math.random()}\n`);
    return t.save({ env: { ...process.env, PATH: `${prefix}${process.env.PATH}` }, ...extra });
  }
  // [label, the PATH prefix, where the planted git is]
  const rows = [
    ["an absolute entry inside the project", (t) => `${path.join(t.proj, "node_modules", ".bin")}:`, (t) => path.join(t.proj, "node_modules", ".bin")],
    ["a relative entry (the git's working folder is the bridge's private folder)", () => "bin:", (t) => path.join(t.priv, "bin")],
    ["an empty entry (the working folder again)", () => ":", (t) => t.priv],
    ["a link to the project folder", (t) => `${path.join(t.d, "lnk")}:`, (t) => t.proj],
  ];
  for (const [label, prefix, where] of rows) {
    it(`${label}: its marker is never made and the save is ok`, async () => {
      const t = await project();
      const marker = path.join(t.d, "MARKER");
      if (label.startsWith("a link")) fs.symlinkSync(t.proj, path.join(t.d, "lnk"), "dir");
      plant(where(t), marker);
      const r = await saveWith(t, prefix(t));
      expect(fs.existsSync(marker), "the planted git ran").toBe(false);
      expect(r.ok).toBe(true);
    });
  }

  it("an entry inside the code folder (keepOutOfPath), outside this project, is not used either", async () => {
    const t = await project();
    const ws = path.join(t.d, "ws");
    const bin = path.join(ws, "other-project", "bin");
    const marker = path.join(t.d, "MARKER");
    plant(bin, marker);
    const r = await saveWith(t, `${bin}:`, { keepOutOfPath: [ws] });
    expect(fs.existsSync(marker), "the planted git ran").toBe(false);
    expect(r.ok).toBe(true);
  });

  it("guard: a git in an entry outside every such folder is still the one that runs", async () => {
    const t = await project();
    const marker = path.join(t.d, "USED");
    const real = process.env.PATH.split(":").map((d) => path.join(d, "git")).find((f) => fs.existsSync(f));
    plant(path.join(t.d, "tools"), marker, `exec '${real}' "$@"`);
    const r = await saveWith(t, `${path.join(t.d, "tools")}:`);
    expect(fs.existsSync(marker), "the wrapper was not used").toBe(true);
    expect(r.ok).toBe(true);
  });

  it("guard: with no usable git on the PATH the save says git is not installed, and starts nothing", async () => {
    const t = await project();
    t.write("b.txt", "b\n");
    const r = await t.save({ env: { ...process.env, PATH: path.join(t.d, "nothing") } });
    expect(r).toEqual({ ok: false, reason: "git is not installed on this computer (or not on the bridge's PATH), so nothing was saved." });
  });
});

describe("F8: the real git.exe is inside the project by what the paths really are (MOCK: made-up Windows paths and a made-up realpath)", () => {
  const ex = (root) => (f, a, o, cb) => cb(null, a[0] === "--version" ? "git version 2.50.1" : `${root}/mingw64/libexec/git-core`, "");
  /** A made-up file system: `links` maps a lower-case path prefix to what it really is; every other path is itself. */
  const fsOf = (links) => (p) => {
    const w = path.win32.normalize(p);
    for (const [from, to] of Object.entries(links)) if (w.toLowerCase().startsWith(from)) return to + w.slice(from.length);
    return w;
  };
  const go = (root, folder, realpath) => bridge.resolveRealGit({ env: {}, privateDir: "C:\\priv", folder, execFile: ex(root), isFile: () => true, realpath });
  const cases = [
    ["a subst drive", "X:/g", { "x:": "C:\\proj" }],
    ["a junction", "C:/link/g", { "c:\\link": "C:\\proj\\sub" }],
    ["an 8.3 name", "C:/MYPROJ~1/g", { "c:\\myproj~1": "C:\\MyProjectFolder" }],
  ];
  for (const [label, root, links] of cases) {
    it(`${label} that really is the project folder is refused, and the same layout elsewhere is accepted`, async () => {
      const folder = label === "an 8.3 name" ? "C:\\MyProjectFolder" : "C:\\proj";
      expect(await go(root, folder, fsOf(links))).toBeNull();
      expect(await go(root, "C:\\unrelated", fsOf(links))).not.toBeNull();
    });
  }
  it("a path that cannot be resolved counts as inside: the git is not used", async () => {
    expect(await go("D:/tools/g", "C:\\proj", () => { throw new Error("ENOENT"); })).toBeNull();
    expect(await go("D:/tools/g", "C:\\proj", fsOf({}))).not.toBeNull();
  });
  it("guard: a sibling folder whose name starts like the project's is not inside it", async () => {
    expect(await go("C:/repo2/g", "C:\\repo", fsOf({}))).not.toBeNull();
  });
});

describe.skipIf(!posix)("a git that exits before it has read its stdin (EPIPE on the write)", () => {
  // Since the bridge keeps running after a stray socket error, a write error nobody listened to is no longer a crash, so only a listener on the child's stdin keeps it from being
  // a stray error at all. The stand-in git refuses the call that gets a long name list on stdin at once, without reading it; every other call is the real git.
  it("the save fails cleanly (git's own refusal), raises no uncaught error, and the next save with the real git works", async () => {
    const t = await project();
    const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const stub = path.join(t.d, "git-exits-early.sh");
    fs.writeFileSync(stub, `#!/bin/sh\nfor a in "$@"; do if [ "$a" = "--pathspec-from-file=-" ]; then echo "fatal: stand-in git quits" >&2; exit 1; fi; done\nexec "${real}" "$@"\n`, { mode: 0o755 });
    // 2,000 names of 70 bytes: over the pipe's buffer, so the write is still going when the git is gone. They must be tracked already: a folder left out by `exclude` is unstaged only then.
    fs.mkdirSync(path.join(t.proj, "big"));
    const bigFiles = Array.from({ length: 2000 }, (_, i) => path.join(t.proj, "big", `${String(i).padStart(4, "0")}-${"n".repeat(60)}.txt`));
    for (const b of bigFiles) fs.writeFileSync(b, "x\n");
    expect((await t.save()).ok).toBe(true);
    for (const b of bigFiles) fs.writeFileSync(b, "y\n");
    t.write("c.txt", "c\n");
    // vitest ends the run with a failure on any uncaught error or unhandled rejection raised while this test (or after it) runs; the bridge code installs no handler of its own.
    const failed = await t.save({ gitBin: stub, exclude: ["big"] });
    expect(failed.ok).toBe(false);
    expect(failed.reason).toMatch(/^git failed: fatal: stand-in git quits/);
    expect(t.git(["log", "--format=%s"]).trim().split("\n")).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 200)); // WHY: a late EPIPE is emitted after the write fails, which can be after the call back
    const next = await t.save();
    expect(next.ok, next.ok ? "" : next.reason).toBe(true);
    expect(t.git(["ls-tree", "-r", "--name-only", "HEAD"]).split("\n")).toContain("c.txt");
  }, 60_000);
});
