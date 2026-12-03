// @vitest-environment node
// Agent.Hacker round on 90fc6e5a, findings F1, F4 and F11 of the local git save:
//   F1  the secret scan takes type and size from git (`cat-file --batch-check` on the staged ids), never from the work tree, and the commit is the tree that was scanned.
//   F4  the quarantine is walked after the last git that writes objects and before its objects are adopted.
//   F11 a `.git` that is not a real folder is refused before any git call.
// Each attack test below fails on 90fc6e5a; the tests named "guard" pass on it and after. No test binds a port: the save is called directly.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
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

const temps = [];
afterEach(() => {
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true });
});

const gitEnv = (extra = {}) => ({ PATH: process.env.PATH, HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", LC_ALL: "C", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid", ...extra });
const gitIn = (cwd, args, input, extraEnv) =>
  execFileSync("git", ["-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "core.autocrlf=false", "-c", "core.precomposeunicode=false", ...args], { cwd, input, encoding: "utf8", env: gitEnv(extraEnv), maxBuffer: 1 << 28 }).trim();

/** A project folder with one saved commit (a.txt), and the folder the bridge keeps its own state in. */
async function project(extra = {}) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-")));
  temps.push(d);
  const t = { d, proj: path.join(d, "proj"), priv: path.join(d, "priv"), n: 0 };
  fs.mkdirSync(t.proj);
  fs.writeFileSync(path.join(t.proj, "a.txt"), "alpha\n");
  t.save = (o = {}) => bridge.saveTurnToGit({ folder: t.proj, summary: "s", turnId: `t${++t.n}`, env: process.env, privateDir: t.priv, ...extra, ...o });
  const r = await t.save();
  expect(r.ok && r.commit).toBeTruthy();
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
      expect(r.ok).toBe(true);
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

  it("guard: a submodule entry (mode 160000) is saved as it is", async () => {
    const t = await project();
    // A nested repo with a commit: `add --all` stages it as a gitlink, whose commit lives in the nested repo and not in this one.
    const sub = path.join(t.proj, "sub");
    fs.mkdirSync(sub);
    gitIn(sub, ["init", "-q"]);
    fs.writeFileSync(path.join(sub, "s.txt"), "s\n");
    gitIn(sub, ["add", "s.txt"]);
    gitIn(sub, ["commit", "-q", "-m", "s"]);
    t.write("b.txt", "b\n");
    const r = await t.save();
    expect(r.ok).toBe(true);
    expect(r.skipped).toEqual([]);
    expect(r.files).toEqual(["b.txt", "sub"]);
    expect(t.git(["ls-tree", "HEAD", "sub"])).toMatch(/^160000 commit /);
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
    temps.push(q);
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
    temps.push(out);
    fs.symlinkSync(out, path.join(q, "cd"), "dir");
    expect(() => bridge.walkQuarantine(q)).toThrow(/link \(cd\)/);
  });

  it("only the files the walk listed are adopted", () => {
    const q = quarantine();
    fs.writeFileSync(path.join(q, "ab", "cd11"), "late");
    const objects = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-a90-objects-"));
    temps.push(objects);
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
