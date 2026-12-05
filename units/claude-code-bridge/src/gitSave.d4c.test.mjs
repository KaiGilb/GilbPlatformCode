// @vitest-environment node
// GitHubSync Step 1, D4c (Agent.Tester round 7, defects D-R7-1 to D-R7-7): the local git save never commits over foreign object
// bytes, never writes outside the repo, never follows a link, and a refusal leaves the repo as it was.
// What this file covers: the sweep before any git write (hard links, links, pack files), the quarantine build (a refusal leaves
// .git byte for byte as it was), and the check of every object the commit reaches (a same-size swap with the old mtime, a swap with
// no saved state, a crafted pack), the refusal texts (whole sentences, the next step last), and a bad pack set aside when every object
// in it has a good copy elsewhere. No test binds a port: the save is called directly.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { execFileSync, spawnSync } from "node:child_process";
import { saveTurnToGit, rehashNow, retryWhileBusy, moveObjectFile, objectBatchVerifier, objectBatchReader, adoptQuarantineObjects, sweepObjectFiles, objectFormatOf, clipToSentences } from "../bridge/bridge.mjs";
import { fsckOk, plainGit } from "./gitTestKit.mjs";

const posix = process.platform !== "win32"; // only the named-pipe test (mkfifo) needs this: a named pipe cannot be made from Node on Windows
/**
 * Whether this account can make a symbolic link. On Windows that needs Developer Mode or an elevated account; the CI runners are elevated, so these tests run there.
 * A test that needs a symlink is skipped ONLY when making one fails with EPERM ("this account is not allowed to create symbolic links"); any other error lets it run and fail.
 * Hard links (fs.link) work on NTFS: no hard-link test is skipped on any system.
 */
const symlinkProbe = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-d4c-probe-"));
  try {
    fs.symlinkSync(d, path.join(d, "l"));
    return "ok";
  } catch (e) {
    return e?.code === "EPERM" ? "EPERM" : `other:${e?.code}`;
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
})();
const skipSymlink = symlinkProbe === "EPERM";
const temps = [];
afterEach(() => {
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true });
});
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const gitIn = (cwd, args, input) =>
  execFileSync("git", ["-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "core.autocrlf=false", "-c", "core.safecrlf=false", ...args], { cwd, input, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid" } }).trim();
// Spec: P.Turn.NoDelay (verified tip) with D4c: a save whose parent is the bridge's verified tip hashes only what the new commit newly reaches; the bridge's idle re-hash hashes the rest while
// idle and clears the tip when it finds a bad object. A test that changes an OLD object between two saves (an at-rest change) and expects the next save to find it sets `idle: true` on its
// sandbox: its first save queues the re-hash, and the re-hash is run (and waited for) just before the next save, as the bridge does between two turns. Tests without it are unchanged.
const idleOpts = (t) => (t.idle ? { rehash: true, rehashIdleMs: 1e9 } : {});
const idleRun = async (t) => {
  if (t.idle) await rehashNow(path.join(fs.realpathSync.native(t.proj), ".git"));
};
const save = async (t, summary = "save") => {
  await idleRun(t);
  return saveTurnToGit({ folder: t.proj, summary, turnId: `t${Math.random()}`, env: process.env, privateDir: t.priv, ...idleOpts(t) });
};
const objPath = (repo, id) => path.join(repo, ".git", "objects", id.slice(0, 2), id.slice(2));

const readEnv = () => ({ PATH: process.env.PATH, HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", LC_ALL: "C" });
/** The running git as [major, minor] (the git the tests find first on PATH). */
const gitVersion = () => {
  const m = /git version (\d+)\.(\d+)/.exec(execFileSync("git", ["--version"], { encoding: "utf8", env: readEnv() }));
  return [Number(m[1]), Number(m[2])];
};
/**
 * Which copy `git cat-file --batch` prints the bytes of when a crafted pack and a good loose copy hold the same id. Recorded with
 * real gits, same repo, same request: git 2.50.1 (Apple Git-155) prints the PACK's bytes, git 2.56.1 prints the LOOSE copy's
 * (d4c2-2-probe-git2.50.1.txt and d4c2-2-probe-git2.56.1.txt, lines "--batch"). The probes pin 2.50.1 and 2.56.1 only; the boundary
 * between them is taken as 2.56 (the minor of the newer probe, and the version that broke the reader on CI r8-9): a git older than 2.56
 * must give the pack's form, a git of 2.56 or newer the loose form. No other answer passes.
 */
const looseFirst = () => {
  const [ma, mi] = gitVersion();
  return ma > 2 || (ma === 2 && mi >= 56);
};
/** The raw bytes of `git cat-file --batch` for one id, as text (latin1), untrimmed. */
const rawBatch = (cwd, id) => execFileSync("git", ["cat-file", "--batch"], { cwd, input: `${id}\n`, encoding: "latin1", env: readEnv() });
/** The exact raw answer: `<id> <type> <header size>\n<bytes>\n`, the bytes being the pack's (git < 2.56) or the loose copy's (git >= 2.56). */
const expectPlantAnswer = (proj, id, headerSize, packBytes, looseBytes) => {
  const v = gitVersion().join(".");
  expect(rawBatch(proj, id), `raw --batch answer of git ${v} (${looseFirst() ? "loose form, probe git2.56.1" : "pack form, probe git2.50.1"})`).toBe(`${id} blob ${headerSize}\n${looseFirst() ? looseBytes : packBytes}\n`);
};
/** A copy of the repo kept outside t.d: with "pack-only" the loose copy of a.txt's blob is removed, with "loose-only" every pack file is. */
const storeCopy = (t, which) => {
  const dst = path.join(fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-git-d4c-copy-"))), "proj");
  temps.push(path.dirname(dst));
  fs.cpSync(t.proj, dst, { recursive: true });
  const pd = path.join(dst, ".git", "objects", "pack");
  if (which === "pack-only") fs.rmSync(objPath(dst, t.A));
  else for (const n of fs.readdirSync(pd)) fs.rmSync(path.join(pd, n));
  // The copy is what its name says (CI Windows once read the good bytes from a "pack-only" copy): the files that must be gone are gone, the others are there.
  if (which === "pack-only") {
    expect(fs.existsSync(objPath(dst, t.A)), "pack-only copy: no loose copy of a.txt's blob").toBe(false);
    expect(fs.readdirSync(pd).some((n) => n.endsWith(".pack")), "pack-only copy: the pack is there").toBe(true);
  } else {
    expect(fs.readdirSync(pd), "loose-only copy: no pack file").toEqual([]);
    expect(fs.existsSync(objPath(dst, t.A)), "loose-only copy: the loose copy is there").toBe(true);
  }
  return dst;
};

/** A saved repo (a.txt, b.txt, sub/c.txt; a.txt's blob is unchanged from now on), a foreign repo X with a foreign object, and a place outside. */
async function primed({ sha256 = false, plainFirst = false, idle = false } = {}) {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-git-d4c-")));
  temps.push(d);
  const t = { d, proj: path.join(d, "proj"), priv: path.join(d, "priv"), out: path.join(d, "outside"), X: path.join(d, "x"), idle };
  for (const p of [t.proj, t.out, t.X]) fs.mkdirSync(p);
  gitIn(t.proj, ["init", "-q", "-b", "main", ...(sha256 ? ["--object-format=sha256"] : [])]);
  gitIn(t.X, ["init", "-q", "--template=", ...(sha256 ? ["--object-format=sha256"] : [])]);
  fs.writeFileSync(path.join(t.proj, "a.txt"), "alpha\n");
  fs.writeFileSync(path.join(t.proj, "b.txt"), "beta\n");
  fs.mkdirSync(path.join(t.proj, "sub"));
  fs.writeFileSync(path.join(t.proj, "sub", "c.txt"), "gamma\n");
  if (plainFirst) {
    gitIn(t.proj, ["config", "user.name", "t"]);
    gitIn(t.proj, ["config", "user.email", "t@t.invalid"]);
    gitIn(t.proj, ["add", "-A"]);
    gitIn(t.proj, ["commit", "-q", "-m", "plain first commit"]); // no state of the bridge at all
  } else {
    const r = await save(t, "first");
    expect(r.ok && r.commit).toBeTruthy();
  }
  t.A = gitIn(t.proj, ["rev-parse", "HEAD:a.txt"]);
  t.P = gitIn(t.proj, ["rev-parse", "HEAD"]);
  t.Ap = objPath(t.proj, t.A);
  fs.writeFileSync(path.join(t.proj, "b.txt"), "beta-2\n"); // the turn's change: a.txt stays unchanged
  return t;
}
/** A foreign loose object's file (bytes that hash to another id), as a file outside the repo. */
function foreignFile(t, text = "FOREIGN SECRET\n") {
  const id = gitIn(t.X, ["hash-object", "-w", "--stdin"], text);
  const f = path.join(t.X, ".git", "objects", id.slice(0, 2), id.slice(2));
  return f;
}
/** The state a refusal must not change: every file under .git (name, bytes) and every link text. */
function gitBytes(proj) {
  const out = {};
  const walk = (d, rel) => {
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n);
      const r = rel ? `${rel}/${n}` : n;
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink()) out[r] = `link:${fs.readlinkSync(p)}`;
      else if (st.isDirectory()) walk(p, r);
      else out[r] = sha(fs.readFileSync(p));
    }
  };
  walk(path.join(proj, ".git"), "");
  return out;
}
const diffKeys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
const stat = (p) => {
  const s = fs.statSync(p, { bigint: true });
  return { mtimeNs: s.mtimeNs, ino: s.ino, nlink: s.nlink, ctimeNs: s.ctimeNs, bytes: sha(fs.readFileSync(p)) };
};
/** Sets an old mtime so a later write by anything shows. */
const backdate = (p) => {
  const old = new Date(1577829600000);
  try {
    fs.utimesSync(p, old, old);
  } catch (e) {
    if (!["EPERM", "EACCES"].includes(e?.code)) throw e;
    fs.chmodSync(p, 0o666); // Windows: a read-only file (git's objects and packs are 0444); only a file of the test's own is ever passed here
    fs.utimesSync(p, old, old);
  }
};
/** Proof that `a` and `b` are one file (a hard link): the same device and file number, a link count of 2 or more, the same bytes. */
const expectHardLinked = (a, b) => {
  const x = fs.lstatSync(a, { bigint: true });
  const y = fs.lstatSync(b, { bigint: true });
  expect(x.isFile() && x.ino === y.ino && x.dev === y.dev, `${a} and ${b} are one file`).toBe(true);
  expect(x.nlink >= 2n, `link count ${x.nlink}`).toBe(true);
  expect(fs.readFileSync(a).equals(fs.readFileSync(b))).toBe(true);
};
/** Proof that `p` is a symbolic link that leads to the file `target`. */
const expectSymlinkTo = (p, target) => {
  expect(fs.lstatSync(p).isSymbolicLink()).toBe(true);
  expect(fs.realpathSync.native(p)).toBe(fs.realpathSync.native(target));
};
const noQuarantineLeft = (proj) => expect(fs.readdirSync(path.join(proj, ".git")).filter((n) => /^gilb-bridge-(q|index)-|^gilb-quarantine$/.test(n))).toEqual([]);
/** The bridge's own temp folders and index copies are gone (the held bad files in .git/gilb-quarantine stay, by design). */
const noTempLeft = (proj) => expect(fs.readdirSync(path.join(proj, ".git")).filter((n) => /^gilb-bridge-(q|index)-/.test(n))).toEqual([]);
/** A heal: the save went on (no refusal) and says what it healed. */
const healedOk = (r) => {
  expect(r.ok, r.reason).toBe(true);
  expect(r.healed?.length ?? 0).toBeGreaterThan(0);
};
/** Names of the loose object files (xx/rest). After a save every one of them must still be there: no object file is ever deleted. */
const looseNames = (proj) => {
  const root = path.join(proj, ".git", "objects");
  return fs.readdirSync(root).filter((d) => /^[0-9a-f]{2}$/.test(d)).flatMap((d) => fs.readdirSync(path.join(root, d)).filter((n) => !n.startsWith("tmp_")).map((n) => `${d}${n}`)).sort();
};
const noObjectDeleted = (proj, before) => {
  const now = new Set(looseNames(proj));
  expect(before.filter((x) => !now.has(x))).toEqual([]);
};
/** Every file the quarantine holds, by name. */
const held = (proj) => {
  try {
    return fs.readdirSync(path.join(proj, ".git", "gilb-quarantine")).sort();
  } catch {
    return [];
  }
};
/** After a refusal: one more save, and the repo must be whole and carry the turn's change. */
async function nextSaveClean(t) {
  const r = await save(t, "next");
  expect(r.ok, r.reason).toBe(true);
  expect(fsckOk(t.proj)).toBe(true);
  expect(plainGit(t.proj, ["show", "HEAD:a.txt"])).toBe("alpha\n");
  expect(plainGit(t.proj, ["show", "HEAD:b.txt"])).toBe("beta-2\n");
}

/** git fsck's findings, sorted, so "nothing new is broken" is a comparison of two lists. */
const fsckFindings = (proj) => {
  const r = spawnSync("git", ["fsck", "--strict", "--no-progress"], { cwd: proj, encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", LC_ALL: "C" } });
  return r.status === 0 ? [] : `${r.stdout}${r.stderr}`.split("\n").filter(Boolean).sort();
};
/** A refusal text that is ONE whole sentence: it names the object (full id and path), says what was done, and ends with the next step. */
function expectWholeSentences(reason, id) {
  expect(reason.trim()).toMatch(/\.$/);
  expect(reason.trim().split(/(?<=[.!?])\s+/)).toHaveLength(1);
  expect(reason).toContain("nothing was saved; the branch was not moved");
  expect(reason).toMatch(/restore the project from a backup or from a fresh clone, or ask for help and quote this message\.$/);
  if (id) {
    expect(reason).toContain(`object ${id} (.git/objects/${id.slice(0, 2)}/${id.slice(2)})`);
    expect(reason).toMatch(/\.git\/gilb-quarantine\//);
  }
}

describe("D4c sweep: hard links, before any git write (D-R7-1, D-R7-5)", () => {
  // Spec: Step 1 (automatic local commit), D4c: the hard-link plants below need fs.link, and the git in use is named in the log so a CI log pins it against the 2.56 boundary (see looseFirst).
  it("this system makes hard links (the tests below run everywhere) and names its git", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-d4c-link-"));
    temps.push(d);
    fs.writeFileSync(path.join(d, "a"), "x");
    fs.linkSync(path.join(d, "a"), path.join(d, "b"));
    expectHardLinked(path.join(d, "a"), path.join(d, "b"));
    console.log(`[d4c] platform ${process.platform}, git ${gitVersion().join(".")}, symlink probe ${symlinkProbe}, looseFirst ${looseFirst()}`);
  });
  // Spec: P.Rel.NoCorruption (H5, D-R7-1): an object hard-linked to an outside file whose bytes ARE the object is re-owned, so a later write to the outside file cannot change history; the outside file keeps its bytes and mtime.
  it("an object hard-linked to an outside copy of its own bytes: saved, re-owned (link count 1), the outside file's bytes and mtime are unchanged", async () => {
    const t = await primed();
    const O = path.join(t.out, "copy-of-a");
    fs.copyFileSync(t.Ap, O);
    fs.chmodSync(O, 0o644);
    fs.rmSync(t.Ap);
    fs.linkSync(O, t.Ap);
    backdate(O);
    expectHardLinked(t.Ap, O); // the plant is in place
    const before = stat(O);
    expect(before.nlink).toBe(2n);
    const r = await save(t);
    expect(r.ok, r.reason).toBe(true);
    const after = stat(O);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs); // the write that git's freshen would have made through the link
    expect(after.ino).toBe(before.ino);
    expect(after.nlink).toBe(1n); // the repo let go of it (its ctime moves: that is the link count changing, not a write)
    expect(fs.lstatSync(t.Ap).nlink).toBe(1);
    expect(fs.lstatSync(t.Ap).ino).not.toBe(Number(before.ino));
    expect(fsckOk(t.proj)).toBe(true);
    // Writing the outside file now no longer changes the repo.
    fs.writeFileSync(O, "OVERWRITTEN\n");
    expect(plainGit(t.proj, ["show", "HEAD:a.txt"])).toBe("alpha\n");
  });

  // Spec: P.Rel.NoCorruption (P3/P4, D-R7-5): a hard link to FOREIGN bytes is refused, the foreign file is not written (not even its mtime), the repo heals on the next save.
  it("an object hard-linked to a foreign object: refused before git runs, the foreign file keeps its mtime, the next save is clean", async () => {
    const t = await primed();
    const F = foreignFile(t);
    backdate(F);
    fs.rmSync(t.Ap);
    fs.linkSync(F, t.Ap);
    expectHardLinked(t.Ap, F); // the plant is in place: the blob's name leads to the foreign file
    expect(fs.readFileSync(t.Ap, "latin1")).not.toContain("alpha");
    const before = stat(F);
    const r = await save(t);
    healedOk(r);
    const after = stat(F);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
    expect(held(t.proj)).toEqual([t.A]); // the foreign bytes are held, not deleted
    noTempLeft(t.proj);
    await nextSaveClean(t);
  });

  // Spec: P.Rel.NoCorruption (P4, D-R7-5): a hard link to a plain outside file is refused without touching that file.
  it("an object hard-linked to a plain outside file: refused, that file keeps its bytes and mtime, the next save is clean", async () => {
    const t = await primed();
    const O = path.join(t.out, "victim");
    fs.writeFileSync(O, "VICTIM\n");
    backdate(O);
    fs.rmSync(t.Ap);
    fs.linkSync(O, t.Ap);
    expectHardLinked(t.Ap, O); // the plant is in place: the blob's name leads to the outside file
    const before = stat(O);
    const r = await save(t);
    healedOk(r);
    const after = stat(O);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(held(t.proj)).toEqual([t.A]);
    await nextSaveClean(t);
  });

  // Spec: P.Rel.NoCorruption (H7b, D-R7-2): the parent commit hard-linked to a foreign commit is never saved over; the branch does not move.
  it("the parent commit hard-linked to a foreign commit: refused, HEAD is where it was, the foreign file is untouched", async () => {
    const t = await primed();
    const tree = gitIn(t.X, ["mktree"], `100644 blob ${gitIn(t.X, ["hash-object", "-w", "--stdin"], "x\n")}\tx\n`);
    const fc = gitIn(t.X, ["commit-tree", tree, "-m", "foreign commit"]);
    const F = objPath(t.X, fc);
    backdate(F);
    fs.rmSync(objPath(t.proj, t.P));
    fs.linkSync(F, objPath(t.proj, t.P));
    expectHardLinked(objPath(t.proj, t.P), F); // the plant is in place: the parent commit's name leads to the foreign commit
    const before = stat(F);
    const r = await save(t);
    expect(r.ok).toBe(false);
    expectWholeSentences(r.reason, t.P);
    expect(stat(F).mtimeNs).toBe(before.mtimeNs);
    expect(stat(F).bytes).toBe(before.bytes);
    expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
    expect(held(t.proj)).toEqual([t.P]); // the bad commit file is held, not deleted
  });

  // Spec: P.Rel.NoCorruption (B′, D4c settled): a linked object whose bytes match its own name is re-owned from ONE checked read of one handle. The parent commit (which no work tree or index can rebuild) is
  // hard-linked to an outside copy of its own bytes: the save goes on, the repo's name is now a NEW file of link count 1, and the outside file keeps its bytes, mtime and inode (its link count drops to 1).
  it("the parent commit hard-linked to an outside copy of its own bytes: re-owned from one checked read, saved, the outside file is untouched", async () => {
    const t = await primed();
    const Pp = objPath(t.proj, t.P);
    const O = path.join(t.out, "copy-of-parent-commit");
    fs.copyFileSync(Pp, O);
    fs.chmodSync(O, 0o644);
    fs.rmSync(Pp);
    fs.linkSync(O, Pp);
    backdate(O);
    expectHardLinked(Pp, O); // the plant is in place: the commit's name is the outside file
    expect(fs.readFileSync(O).equals(fs.readFileSync(Pp)), "known answer: the bytes ARE the commit's own").toBe(true);
    const before = stat(O);
    const r = await save(t);
    expect(r.ok, r.reason).toBe(true);
    expect(gitIn(t.proj, ["rev-parse", "HEAD~1"])).toBe(t.P);
    const after = stat(O);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
    expect(after.nlink).toBe(1n); // the repo let go of it
    const now = fs.lstatSync(Pp);
    expect(now.nlink).toBe(1); // a new file of its own
    expect(BigInt(now.ino)).not.toBe(before.ino);
    expect(fs.readFileSync(Pp).equals(fs.readFileSync(O))).toBe(true);
    expect(fsckOk(t.proj)).toBe(true);
  });

  // Spec: P.Rel.NoCorruption (B′): the same re-own for OLDER history (the first commit, or a blob only it holds) under a later commit: saved, link count 1, the outside file untouched.
  for (const [what, pick] of [
    ["the first commit", (t) => ({ id: t.P })],
    ["a blob that only the first commit holds", (t) => ({ id: gitIn(t.proj, ["rev-parse", `${t.P}:b.txt`]) })],
  ]) {
    it(`${what} hard-linked to an outside copy of its own bytes, a later commit on top: re-owned and saved, the outside file is untouched`, async () => {
      const t = await primed();
      const r1 = await save(t, "second"); // commit 2 holds b.txt = beta-2; the blob "beta" is now held only by commit 1
      expect(r1.ok, r1.reason).toBe(true);
      fs.writeFileSync(path.join(t.proj, "b.txt"), "beta-3\n"); // the next turn's change
      const { id } = pick(t);
      const Op = objPath(t.proj, id);
      const O = path.join(t.out, "copy-of-old-object");
      fs.copyFileSync(Op, O);
      fs.chmodSync(O, 0o644);
      fs.rmSync(Op);
      fs.linkSync(O, Op);
      backdate(O);
      expectHardLinked(Op, O); // the plant is in place
      const namesBefore = looseNames(t.proj);
      const before = stat(O);
      const r = await save(t, "third");
      expect(r.ok, r.reason).toBe(true);
      noObjectDeleted(t.proj, namesBefore);
      const after = stat(O);
      expect(after.bytes).toBe(before.bytes);
      expect(after.mtimeNs).toBe(before.mtimeNs);
      expect(after.ino).toBe(before.ino);
      expect(after.nlink).toBe(1n);
      expect(fs.lstatSync(Op).nlink).toBe(1);
      expect(fsckOk(t.proj)).toBe(true);
    });
  }

  /** Plants the parent commit as a hard link to an outside file holding `bytes`; returns the outside path. */
  const plantParentLink = (t, bytes) => {
    const Pp = objPath(t.proj, t.P);
    const O = path.join(t.out, "linked-parent");
    fs.writeFileSync(O, bytes);
    fs.chmodSync(O, 0o644);
    fs.rmSync(Pp);
    fs.linkSync(O, Pp);
    backdate(O);
    expectHardLinked(Pp, O);
    return { Pp, O };
  };
  /** A zlib object of another commit-shaped body: a valid object that hashes to a different id. */
  const otherCommitBytes = () => zlib.deflateSync(Buffer.from("commit 0\0"));

  // Spec: P.Rel.NoCorruption (B′, step 8): a linked object with WRONG bytes and NO trusted source (a commit: neither work tree nor index can rebuild it) is refused; the origin's bytes and inode are
  // unchanged, the repo's link stays, the branch does not move, nothing is copied into the repo.
  it("a linked object with wrong bytes and no trusted source: refused, the origin's bytes and inode are unchanged", async () => {
    const t = await primed();
    const wrong = otherCommitBytes();
    const { Pp, O } = plantParentLink(t, wrong);
    const before = stat(O);
    const r = await save(t);
    expect(r.ok, "the bytes do not match the name and no source can make a checked copy").toBe(false);
    expect(r.reason).toMatch(/hard-linked/);
    expect(r.reason).toMatch(/no good copy/);
    expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
    const after = stat(O);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
    expect(after.nlink).toBe(2n); // nothing of the repo was changed
    expectHardLinked(Pp, O);
    expect(fs.readFileSync(O).equals(wrong)).toBe(true);
    expect(fs.readdirSync(path.dirname(Pp)).filter((n) => n.startsWith("tmp_obj_gilb")), "no temp file is left").toEqual([]);
  });

  // Spec: P.Rel.NoCorruption (B′, step 8, second case): the same wrong-bytes link where a trusted source EXISTS (the unchanged blob's work-tree file): healed from the work tree, the save goes on,
  // the repo's name is a new file of link count 1, and the origin keeps its (wrong) bytes, mtime and inode.
  it("a linked object with wrong bytes and a trusted source (the work-tree file): healed, the origin is untouched", async () => {
    const t = await primed();
    const F = foreignFile(t);
    backdate(F);
    fs.rmSync(t.Ap);
    fs.linkSync(F, t.Ap);
    expectHardLinked(t.Ap, F);
    const before = stat(F);
    const r = await save(t);
    healedOk(r);
    const after = stat(F);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
    expect(fs.lstatSync(t.Ap).nlink).toBe(1);
    expect(fs.lstatSync(t.Ap).isFile()).toBe(true);
    expect(fsckOk(t.proj)).toBe(true);
    expect(plainGit(t.proj, ["show", "HEAD:a.txt"])).toBe("alpha\n");
  });

  // Spec: P.Rel.NoCorruption (B′, step 9): the object's path is a SYMLINK to an outside file holding the object's own correct bytes, and no trusted source exists (the parent commit): the link is never
  // opened or followed, so the save is refused and the target keeps its bytes, mtime, inode and link count.
  it.skipIf(skipSymlink)("the object's path is a symlink to a file with its own bytes: refused, the target is untouched", async () => {
    const t = await primed();
    const Pp = objPath(t.proj, t.P);
    const O = path.join(t.out, "target-of-link");
    fs.copyFileSync(Pp, O);
    fs.chmodSync(O, 0o644);
    fs.rmSync(Pp);
    fs.symlinkSync(O, Pp);
    backdate(O);
    expectSymlinkTo(Pp, O); // the plant is in place
    const bytes = fs.readFileSync(O);
    const before = stat(O);
    const r = await save(t);
    expect(r.ok, "a link is never followed, so no checked copy exists").toBe(false);
    expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
    const after = stat(O);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
    expect(after.nlink).toBe(1n);
    expect(fs.readFileSync(O).equals(bytes)).toBe(true);
    expect(fs.lstatSync(Pp, { throwIfNoEntry: false })?.nlink ?? 1, "the repo's name is not the target's file").toBeGreaterThanOrEqual(1);
    expect(fs.readdirSync(path.dirname(Pp)).filter((n) => n.startsWith("tmp_obj_gilb")), "no temp file is left").toEqual([]);
  });

  // Spec: P.Rel.NoCorruption (B′, step 10): the origin's content changes AFTER the bridge opened it and BEFORE it reads it (a test-only hook between open and read writes other bytes into the same file,
  // so the handle reads the swapped bytes). The bytes no longer hash to the name: refused, not copied into the repo, the link stays, and the bridge wrote nothing to the origin (it holds exactly the swap).
  it("the origin's content changes between open and read: the hash fails, refused, the swapped bytes are not copied", async () => {
    const t = await primed();
    const Pp = objPath(t.proj, t.P);
    const O = path.join(t.out, "copy-of-parent-commit");
    fs.copyFileSync(Pp, O);
    fs.chmodSync(O, 0o644);
    fs.rmSync(Pp);
    fs.linkSync(O, Pp);
    backdate(O);
    expectHardLinked(Pp, O);
    const swapped = otherCommitBytes();
    const seen = [];
    const r = await saveTurnToGit({
      folder: t.proj, summary: "save", turnId: "t-swap", env: process.env, privateDir: t.priv,
      afterObjectOpen: (f) => {
        seen.push(f);
        fs.writeFileSync(O, swapped); // the same file (one inode), other bytes
      },
    });
    expect(seen, "the hook ran for the linked object, between open and read").toEqual([Pp]);
    expect(r.ok, "the swapped bytes do not hash to the name").toBe(false);
    expect(r.reason).toMatch(/hard-linked/);
    expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
    expect(fs.readFileSync(O).equals(swapped), "the bridge wrote nothing to the origin").toBe(true);
    expectHardLinked(Pp, O); // not re-owned
    expect(fs.readFileSync(Pp).equals(swapped)).toBe(true);
    expect(fs.lstatSync(Pp).nlink).toBe(2);
    expect(fs.readdirSync(path.dirname(Pp)).filter((n) => n.startsWith("tmp_obj_gilb")), "no temp file is left").toEqual([]);
  });

  // Spec: P.Rel.NoCorruption (D-R7-1): a pack file with link count above 1 is refused, never copied, and nothing at all is changed.
  it("a pack hard-linked to an outside file: refused with nothing changed (not copied), the outside file keeps its mtime", async () => {
    const t = await primed();
    gitIn(t.proj, ["repack", "-a", "-d", "-q"]);
    const pd = path.join(t.proj, ".git", "objects", "pack");
    const pk = fs.readdirSync(pd).find((n) => n.endsWith(".pack"));
    const O = path.join(t.out, "pack-link");
    fs.linkSync(path.join(pd, pk), O);
    expectHardLinked(path.join(pd, pk), O); // the plant is in place: the pack is shared with an outside name
    backdate(O);
    const gb = gitBytes(t.proj);
    const before = stat(O);
    const r = await save(t);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/hard-linked/);
    expect(diffKeys(gb, gitBytes(t.proj))).toEqual([]);
    expect(stat(O).mtimeNs).toBe(before.mtimeNs);
    noQuarantineLeft(t.proj);
  });

  // Spec: P.Rel.NoCorruption (D-R7-1): a link inside objects/pack is refused and not removed.
  it.skipIf(skipSymlink)("a symlink in objects/pack: refused, nothing changed", async () => {
    const t = await primed();
    const pd = path.join(t.proj, ".git", "objects", "pack");
    fs.mkdirSync(pd, { recursive: true });
    fs.symlinkSync(path.join(t.out, "nowhere"), path.join(pd, "pack-evil.pack"));
    expect(fs.lstatSync(path.join(pd, "pack-evil.pack")).isSymbolicLink()).toBe(true); // the plant is in place (a link to a name that does not exist)
    expect(fs.readlinkSync(path.join(pd, "pack-evil.pack"))).toContain("nowhere");
    const gb = gitBytes(t.proj);
    const r = await save(t);
    expect(r.ok).toBe(false);
    expect(diffKeys(gb, gitBytes(t.proj))).toEqual([]);
  });

  // Spec: P.Rel.NoCorruption (never follows a link): a clone made with hard links (git clone --local) still saves; the origin's objects are not changed.
  it("a git clone (objects hard-linked to the origin) saves; the origin's object files keep their bytes", async () => {
    const t = await primed();
    const r0 = await save(t, "second");
    expect(r0.ok).toBe(true);
    const clone = path.join(t.d, "clone");
    gitIn(t.d, ["clone", "-q", "--local", t.proj, clone]);
    const looseInClone = looseNames(clone);
    expect(looseInClone.length).toBeGreaterThan(0);
    const some = looseInClone[0];
    expect(fs.lstatSync(objPath(clone, some)).nlink, "the clone's object is hard-linked to the origin's (the plant)").toBeGreaterThan(1);
    expectHardLinked(objPath(clone, some), objPath(t.proj, some));
    const originBefore = gitBytes(t.proj);
    fs.writeFileSync(path.join(clone, "b.txt"), "changed in the clone\n");
    const t2 = { ...t, proj: clone, priv: path.join(t.d, "priv-clone") };
    // REAL on every platform (a measurement, no assert on time): how long the save spends on the linked objects. On Windows this is the number that showed the
    // 910 ms wait per object (a rename onto a read-only hard link is refused, then the delete, then the second move). The spies call through.
    const linkedCount = looseNames(clone).filter((n) => fs.lstatSync(objPath(clone, n)).nlink > 1).length;
    const objRoot = path.join(clone, ".git", "objects") + path.sep;
    const spent = { rename: 0, delete: 0, secondMove: 0 };
    const deleted = new Set();
    const timed = (kind, file, run) => {
      const p = path.resolve(String(file));
      const mine = p.startsWith(objRoot) && !path.basename(p).startsWith("tmp_");
      if (!mine) return run();
      const bucket = kind === "rename" && deleted.has(p) ? "secondMove" : kind;
      if (kind === "delete") deleted.add(p);
      const t0 = performance.now();
      try {
        return run();
      } finally {
        spent[bucket] += performance.now() - t0;
      }
    };
    const realRename = fs.renameSync;
    const realRm = fs.rmSync;
    const spyRename = vi.spyOn(fs, "renameSync").mockImplementation((a, b) => timed("rename", b, () => realRename(a, b)));
    const spyRm = vi.spyOn(fs, "rmSync").mockImplementation((f, o) => timed("delete", f, () => realRm(f, o)));
    const s0 = performance.now();
    let r;
    try {
      r = await save(t2, "clone save");
    } finally {
      spyRename.mockRestore();
      spyRm.mockRestore();
    }
    const totalMs = performance.now() - s0;
    const per = (ms) => (linkedCount ? (ms / linkedCount).toFixed(1) : "n/a");
    console.log(`[d4c-clone] ${process.platform} node ${process.version}: ${linkedCount} linked objects; ms per object: rename ${per(spent.rename)}, delete ${per(spent.delete)}, second move ${per(spent.secondMove)}; total save ${totalMs.toFixed(0)} ms`);
    expect(r.ok, r.reason).toBe(true);
    expect(diffKeys(originBefore, gitBytes(t.proj))).toEqual([]);
    expect(fsckOk(clone)).toBe(true);
    expect(fsckOk(t.proj)).toBe(true);
  });
});

describe("D4c links and planted names under objects/ (the repo heals, nothing outside is touched)", () => {
  // Spec: P.Rel.NoCorruption (P1/P2, never follows a link): a symlink where an unchanged blob was is removed (only the name), the blob is written back, the next save is clean.
  it.skipIf(skipSymlink)("a symlink at an unchanged blob: refused, the name is removed, the foreign target is untouched, the next save is clean", async () => {
    const t = await primed();
    const F = foreignFile(t);
    backdate(F);
    const before = stat(F);
    fs.rmSync(t.Ap);
    fs.symlinkSync(F, t.Ap);
    expectSymlinkTo(t.Ap, F); // the plant is in place
    const r = await save(t);
    healedOk(r);
    expect(stat(F)).toEqual(before);
    expect(held(t.proj)).toEqual([t.A]); // a plain file that says what the link was (the link itself is not kept or followed)
    expect(fs.lstatSync(t.Ap).isFile()).toBe(true); // written back from the work tree
    await nextSaveClean(t);
  });

  // Spec: P.Rel.NoCorruption (H3): a pipe at an object name is never opened (that would hang); refused and healed.
  // Skipped on Windows only: Node cannot make a named pipe in the file system there (mkfifo does not exist), so the plant cannot be built; named residual, nothing replaces it.
  it.skipIf(!posix)("a named pipe at an object: refused (not opened), healed", async () => {
    const t = await primed();
    fs.rmSync(t.Ap);
    expect(spawnSync("mkfifo", [t.Ap]).status).toBe(0);
    const r = await save(t);
    healedOk(r);
    expect(held(t.proj)).toEqual([t.A]);
    await nextSaveClean(t);
  });
});

describe("D4c every reached object is hashed, every save (D-R7-3, D-R7-4)", () => {
  /** Overwrites a loose object in place with a same-size forged one and puts its old mtime back. */
  function swapInPlace(file) {
    const size = fs.statSync(file).size;
    const old = fs.statSync(file);
    for (let pad = 0; pad < 300; pad++) {
      for (let level = 1; level <= 9; level++) {
        const body = Buffer.from("FOREIGN-" + "x".repeat(pad));
        const z = zlib.deflateSync(Buffer.concat([Buffer.from(`blob ${body.length}\0`), body]), { level });
        if (z.length === size) {
          fs.chmodSync(file, 0o644);
          fs.writeFileSync(file, z);
          fs.chmodSync(file, 0o444);
          fs.utimesSync(file, old.atime, old.mtime);
          return;
        }
      }
    }
    // No same-size forgery found: a different size still must not be committed over.
    fs.chmodSync(file, 0o644);
    fs.writeFileSync(file, zlib.deflateSync(Buffer.from("blob 8\0FOREIGN-")));
    fs.chmodSync(file, 0o444);
    fs.utimesSync(file, old.atime, old.mtime);
  }
  // Spec: P.Rel.NoCorruption (C4-4a, D-R7-3): an unchanged blob overwritten in place with its old mtime is never committed over; the repo heals.
  it("a blob overwritten in place with the old mtime and size: refused; no foreign bytes in any commit; the next save is clean", async () => {
    const t = await primed({ idle: true });
    const goodBytes = fs.readFileSync(t.Ap);
    swapInPlace(t.Ap);
    const forged = fs.readFileSync(t.Ap);
    expect(forged.equals(goodBytes), "the plant: the blob's file holds other bytes now").toBe(false);
    expect(fs.statSync(t.Ap).size).toBeGreaterThan(0);
    const r = await save(t);
    healedOk(r);
    expect(gitIn(t.proj, ["rev-parse", "HEAD^"])).toBe(t.P); // the save went on over the healed repo
    expect(held(t.proj)).toEqual([t.A]);
    expect(fs.readFileSync(path.join(t.proj, ".git", "gilb-quarantine", t.A)).equals(forged)).toBe(true); // the bad bytes are held, not deleted
    noTempLeft(t.proj);
    await nextSaveClean(t);
    expect(plainGit(t.proj, ["cat-file", "-p", t.A])).toBe("alpha\n");
  });

  // Spec: P.Rel.NoCorruption (C4-4b, D-R7-3): the same swap done by rename of a sibling file.
  it("a blob replaced by rename of a forged sibling with the old mtime: refused, healed", async () => {
    const t = await primed({ idle: true });
    const sib = `${t.Ap}.sib`;
    const goodBytes = fs.readFileSync(t.Ap);
    fs.copyFileSync(t.Ap, sib);
    swapInPlace(sib);
    fs.utimesSync(sib, fs.statSync(t.Ap).atime, fs.statSync(t.Ap).mtime);
    const forgedBytes = fs.readFileSync(sib);
    // Windows will not rename a file onto git's read-only (0444) object file (CI: EPERM at this line): the plant makes ITS OWN target writable first (link count 1).
    expect(fs.lstatSync(t.Ap).nlink).toBe(1);
    fs.chmodSync(t.Ap, 0o666);
    fs.renameSync(sib, t.Ap);
    expect(fs.existsSync(sib)).toBe(false);
    expect(fs.readFileSync(t.Ap).equals(forgedBytes), "the plant: the blob's name now holds the forged sibling's bytes").toBe(true);
    expect(forgedBytes.equals(goodBytes)).toBe(false);
    const r = await save(t);
    healedOk(r);
    expect(held(t.proj)).toEqual([t.A]);
    await nextSaveClean(t);
  });

  // Spec: P.Rel.NoCorruption (C4-4e, D-R7-4): the repo's history was made by plain git, so the bridge has no saved state; the swap is caught all the same.
  it("with no saved state (first commit by plain git): the swap is refused", async () => {
    const t = await primed({ plainFirst: true });
    expect(fs.existsSync(path.join(t.priv, "saved"))).toBe(false);
    swapInPlace(t.Ap);
    const r = await save(t);
    healedOk(r);
    expect(held(t.proj)).toEqual([t.A]);
    await nextSaveClean(t);
  });

  // Spec: P.Rel.NoCorruption (D-R7-3): a forged tree of the parent is caught too (every tree the set reaches is hashed).
  it("the parent's tree object overwritten with forged bytes: healed from the index, the save goes on", async () => {
    const t = await primed();
    const tree = gitIn(t.proj, ["rev-parse", "HEAD:sub"]);
    fs.chmodSync(objPath(t.proj, tree), 0o644);
    fs.writeFileSync(objPath(t.proj, tree), zlib.deflateSync(Buffer.from("tree 0\0")));
    expect(fs.readFileSync(objPath(t.proj, tree)).equals(zlib.deflateSync(Buffer.from("tree 0\0"))), "the plant: the tree's file holds the forged bytes").toBe(true);
    const r = await save(t);
    healedOk(r); // rebuilt from the index (write-tree over its entries), accepted because the id is the same
    expect(held(t.proj)).toEqual([tree]);
    expect(fsckOk(t.proj)).toBe(true);
  });
});

describe("D4c crafted pack (D-R7-7) and the refusal leaves .git byte-identical (D-R7-6)", () => {
  /** A pack of one foreign object whose .idx claims `target` as that object's id (SHA-1 only), copied into the repo. */
  function craftedPack(t, target) {
    const g0 = gitIn(t.X, ["hash-object", "-w", "--stdin"], "FOREIGN-PACKED\n");
    const pk = path.join(t.d, "pk");
    fs.mkdirSync(pk);
    const r = spawnSync("git", ["pack-objects", path.join(pk, "pk")], { cwd: t.X, input: g0 + "\n", encoding: "utf8", env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
    const h = r.stdout.trim();
    const idxFile = path.join(pk, `pk-${h}.idx`);
    fs.chmodSync(idxFile, 0o644);
    const b = fs.readFileSync(idxFile);
    const oid = Buffer.from(target, "hex");
    for (let i = 0; i < 256; i++) b.writeUInt32BE(i >= oid[0] ? 1 : 0, 8 + i * 4);
    oid.copy(b, 8 + 1024);
    crypto.createHash("sha1").update(b.subarray(0, b.length - 20)).digest().copy(b, b.length - 20);
    fs.writeFileSync(idxFile, b);
    const pd = path.join(t.proj, ".git", "objects", "pack");
    fs.mkdirSync(pd, { recursive: true });
    fs.copyFileSync(path.join(pk, `pk-${h}.pack`), path.join(pd, `pk-${h}.pack`));
    fs.copyFileSync(idxFile, path.join(pd, `pk-${h}.idx`));
    expect(plainGit(t.proj, ["cat-file", "blob", target])).toBe("FOREIGN-PACKED\n"); // known answer: the plant works
  }
  // Spec: Step 1 (automatic local commit), scene C7 D4c-1 (and P.Rel.NoCorruption D-R7-7, D-R7-6): an unchanged blob that git reads only from a crafted pack (no good copy anywhere) is not
  // committed over; the pack is not changed (no byte of .git), no unpack ran, and the refusal text is plain.
  it("D4c-1: blob only in the crafted pack, a good copy in the work tree: healed, the pack set aside, the save goes on, nothing unpacked", async () => {
    const t = await primed({ idle: true });
    fs.rmSync(t.Ap);
    const looseBefore = looseNames(t.proj);
    craftedPack(t, t.A);
    const gb = gitBytes(t.proj);
    const calls = [];
    await idleRun(t);
    const r = await saveTurnToGit({ folder: t.proj, summary: "s", turnId: "t1", env: process.env, privateDir: t.priv, ...idleOpts(t), onGitRun: (args) => calls.push(args[0]) });
    healedOk(r); // the work tree has a.txt: a good loose copy is written, the crafted pack is set aside, the save goes on
    for (const c of ["unpack-objects", "gc", "repack", "prune", "pack-objects"]) expect(calls).not.toContain(c);
    expect(diffKeys(gb, gitBytes(t.proj)).some((k) => k.includes("objects/pack/"))).toBe(true); // the pack moved (a rename) into the quarantine...
    expect(held(t.proj).length).toBe(1); // ...a folder named by the time, holding .pack and .idx: nothing deleted
    expect(fsckOk(t.proj)).toBe(true);
    expect(plainGit(t.proj, ["cat-file", "blob", t.A])).toBe("alpha\n");
    expect(gitIn(t.proj, ["rev-parse", "HEAD^"])).toBe(t.P); // the branch moved once, over the healed repo
    noObjectDeleted(t.proj, looseBefore);
    noTempLeft(t.proj);
    await nextSaveClean(t);
  });
  // Spec: P.Rel.NoCorruption (D-R7-7): the NEW blob (b.txt's) sits in a crafted pack, so git add skips writing it; its hash is still checked.
  it("the new blob already 'exists' in a crafted pack: healed from the work tree, the save goes on with the right bytes", async () => {
    const t = await primed();
    craftedPack(t, gitIn(t.proj, ["hash-object", "--stdin"], "beta-2\n"));
    const gb = gitBytes(t.proj);
    const r = await save(t);
    healedOk(r); // b.txt's blob is rebuilt from the work tree; the crafted pack is set aside
    expect(fsckOk(t.proj)).toBe(true);
    expect(plainGit(t.proj, ["show", "HEAD:b.txt"])).toBe("beta-2\n");
    expect(diffKeys(gb, gitBytes(t.proj)).length).toBeGreaterThan(0);
  });
  // Spec: P.Rel.NoCorruption (D-R7-6): a refusal for a secret-free reason leaves index, ORIG_HEAD, refs and the object list as they were.
  it("a refusal because of a lock another git holds changes nothing in .git", async () => {
    const t = await primed();
    fs.writeFileSync(path.join(t.proj, ".git", "index.lock"), "");
    const gb = gitBytes(t.proj);
    const r = await save(t);
    expect(r.ok).toBe(false);
    expect(diffKeys(gb, gitBytes(t.proj))).toEqual([]);
    expect(fs.existsSync(path.join(t.proj, ".git", "ORIG_HEAD"))).toBe(false);
  });
});

/** A SHA-1 pack and its v2 index built by hand: `entries` are { id, raw } (raw = the entry's bytes as stored in the pack). The index may name ids the entries do not hash to. */
function buildPack(entries) {
  const crc32 = (buf) => {
    let crc = 0xffffffff;
    for (const x of buf) {
      crc ^= x;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const u32 = (n) => Buffer.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const head = Buffer.concat([Buffer.from("PACK"), u32(2), u32(entries.length)]);
  let off = head.length;
  const placed = entries.map((e) => {
    const at = off;
    off += e.raw.length;
    return { ...e, at, crc: crc32(e.raw) };
  });
  const body = Buffer.concat([head, ...entries.map((e) => e.raw)]);
  const packSha = crypto.createHash("sha1").update(body).digest();
  const pack = Buffer.concat([body, packSha]);
  const sorted = [...placed].sort((a, b) => (a.id < b.id ? -1 : 1));
  const fan = Buffer.concat(Array.from({ length: 256 }, (_, i) => u32(sorted.filter((e) => parseInt(e.id.slice(0, 2), 16) <= i).length)));
  const idxBody = Buffer.concat([Buffer.from([0xff, 0x74, 0x4f, 0x63]), u32(2), fan, ...sorted.map((e) => Buffer.from(e.id, "hex")), ...sorted.map((e) => u32(e.crc)), ...sorted.map((e) => u32(e.at)), packSha]);
  const idx = Buffer.concat([idxBody, crypto.createHash("sha1").update(idxBody).digest()]);
  return { pack, idx, name: `pk-${packSha.toString("hex")}` };
}
const entryHead = (type, size) => {
  const out = [];
  let b = (type << 4) | (size & 15);
  size >>>= 4;
  while (size > 0) {
    out.push(b | 0x80);
    b = size & 0x7f;
    size >>>= 7;
  }
  out.push(b);
  return Buffer.from(out);
};
const plantPack = (t, built) => {
  const pd = path.join(t.proj, ".git", "objects", "pack");
  fs.mkdirSync(pd, { recursive: true });
  fs.writeFileSync(path.join(pd, `${built.name}.pack`), built.pack);
  fs.writeFileSync(path.join(pd, `${built.name}.idx`), built.idx);
  return pd;
};
/**
 * Makes `built`'s pack the one git opens FIRST: git tries packs newest first (by file time), so two packs planted in the same instant were
 * read in whatever order the file system listed them (CI r8-9: the honest pack won on ubuntu-26.04 and the lie was never read, so
 * nothing needed healing). The other packs get an old time.
 */
const makeNewest = (t, built) => {
  const pd = path.join(t.proj, ".git", "objects", "pack");
  const old = new Date(1577829600000);
  for (const n of fs.readdirSync(pd).filter((x) => /\.(pack|idx)$/.test(x))) {
    const when = n.startsWith(`${built.name}.`) ? new Date() : old;
    fs.utimesSync(path.join(pd, n), when, when);
  }
};
/** The git commands (first word) a save ran. */
const savedWithCalls = async (t, summary = "save") => {
  const calls = [];
  await idleRun(t);
  const r = await saveTurnToGit({ folder: t.proj, summary, turnId: `t${Math.random()}`, env: process.env, privateDir: t.priv, ...idleOpts(t), onGitRun: (args) => calls.push(args[0]) });
  return { r, calls };
};
const packFilesOf = (proj) => fs.readdirSync(path.join(proj, ".git", "objects", "pack")).filter((n) => /\.(pack|idx)$/.test(n));

describe("D4c-2: a bad pack entry hides a good copy; the pack is set aside by a plain rename", () => {
  /** A pack of one foreign blob whose index says it is `target` (the same plant as above). */
  function liePack(t, target) {
    const body = Buffer.from("FOREIGN-PACKED\n");
    const raw = Buffer.concat([entryHead(3, body.length), zlib.deflateSync(body)]);
    const built = buildPack([{ id: target, raw }]);
    plantPack(t, built);
    return { ...built, foreignId: gitIn(t.X, ["hash-object", "--stdin"], "FOREIGN-PACKED\n") };
  }
  const quarantineRoot = (proj) => path.join(proj, ".git", "gilb-quarantine");
  const heldFiles = (proj) => (fs.existsSync(quarantineRoot(proj)) ? fs.readdirSync(quarantineRoot(proj)).flatMap((d) => fs.readdirSync(path.join(quarantineRoot(proj), d)).map((f) => `${d}/${f}`)) : []);
  // Spec: Step 1 (automatic local commit), scene C7 D4c-2 (and P.Rel.NoCorruption): a good loose copy exists under a crafted pack's lie. The pack set is renamed into .git/gilb-quarantine/<UTC time>/,
  // fsck is clean, the save goes on (no refusal), and the next save works and commits the work tree's bytes.
  it("a pack with a bad object whose good copy is loose: the pack set is renamed away, fsck is clean, the save goes on, the next save works", async () => {
    const t = await primed({ idle: true });
    const looseBefore = looseNames(t.proj);
    const planted = liePack(t, t.A);
    // Known answers: the plant is real. The size always comes from the lying pack (15; the good copy is 6). The bytes: git up to 2.50 reads
    // the pack first (FOREIGN-PACKED); git 2.56 reads the loose copy before any pack (alpha), so there the lie shows in the size only.
    expect(plainGit(t.proj, ["cat-file", "-s", t.A])).toBe("15\n");
    expectPlantAnswer(t.proj, t.A, 15, "FOREIGN-PACKED\n", "alpha\n"); // exact raw --batch answer, by git version (see looseFirst)
    // The two copies alone, on copies of the store: the plant holds the foreign bytes; the loose copy holds the good ones.
    expect(plainGit(storeCopy(t, "pack-only"), ["cat-file", "blob", t.A])).toBe("FOREIGN-PACKED\n");
    expect(plainGit(storeCopy(t, "loose-only"), ["cat-file", "blob", t.A])).toBe("alpha\n");
    expect(fsckOk(t.proj)).toBe(false); // the plant is real: git itself finds the bad entry
    const outside = fs.readdirSync(t.d).sort();
    const xBefore = sha(fs.readFileSync(path.join(t.X, ".git", "HEAD")));
    const packBytes = sha(fs.readFileSync(path.join(t.proj, ".git", "objects", "pack", `${planted.name}.pack`)));
    const { r, calls } = await savedWithCalls(t);
    healedOk(r); // no refusal: the pack is set aside and the save goes on
    for (const c of ["unpack-objects", "gc", "repack", "prune", "pack-objects"]) expect(calls).not.toContain(c);
    expect(r.healed.join(" ")).toMatch(/gilb-quarantine\/\d{4}-\d\d-\d\dT[\d-]+Z/);
    expect(packFilesOf(t.proj)).toEqual([]);
    const heldNow = heldFiles(t.proj);
    expect(heldNow.map((f) => f.split("/")[1]).sort()).toEqual([`${planted.name}.idx`, `${planted.name}.pack`]);
    expect(sha(fs.readFileSync(path.join(quarantineRoot(t.proj), heldNow.find((f) => f.endsWith(".pack")))))).toBe(packBytes); // a rename: the same bytes
    expect(fsckOk(t.proj)).toBe(true);
    expect(gitIn(t.proj, ["rev-parse", "HEAD^"])).toBe(t.P); // the save went on over the healed repo
    noObjectDeleted(t.proj, looseBefore);
    expect(plainGit(t.proj, ["cat-file", "blob", t.A])).toBe("alpha\n");
    expect(() => plainGit(t.proj, ["cat-file", "-e", planted.foreignId])).toThrow(); // the foreign bytes did not enter the repo
    expect(fs.existsSync(path.join(t.proj, ".git", "ORIG_HEAD"))).toBe(false);
    expect(fs.readdirSync(t.d).sort()).toEqual(outside);
    expect(sha(fs.readFileSync(path.join(t.X, ".git", "HEAD")))).toBe(xBefore);
    expect(fs.readFileSync(path.join(t.proj, "a.txt"), "utf8")).toBe("alpha\n");
    // The next save works; the pack set is still held; the commit carries the right bytes.
    const r2 = await save(t, "next");
    expect(r2.ok, r2.reason).toBe(true);
    expect(fsckOk(t.proj)).toBe(true);
    expect(heldFiles(t.proj)).toEqual(heldNow);
    expect(plainGit(t.proj, ["show", "HEAD:a.txt"])).toBe("alpha\n");
    expect(plainGit(t.proj, ["show", "HEAD:b.txt"])).toBe("beta-2\n");
    expect(fs.readFileSync(path.join(t.proj, "a.txt"), "utf8")).toBe("alpha\n");
  });

  /** Every object of the repo as git prints it, to find bytes that must never have entered it. */
  const allObjectBytes = (proj) => execFileSync("git", ["cat-file", "--batch-all-objects", "--batch"], { cwd: proj, encoding: "latin1", env: readEnv(), maxBuffer: 1 << 26 });
  // Spec: Step.LocalCommit D4c-2 / P.Rel.NoCorruption: the blob read for the secret scan goes through the one batch reader. A NEW blob (b.txt's) sits in a
  // crafted pack whose size (15) is not the blob's (7), and a good loose copy exists. git < 2.56 prints the pack's bytes, git >= 2.56 prints the loose
  // bytes under the pack's size (see looseFirst). Either way the answer is refused as bad: the foreign bytes are never used, the pack is set aside,
  // and the next save commits "beta-2\n".
  it("a crafted pack over a good loose copy of a NEW blob, read for the secret scan: never the foreign bytes, never the next answer's bytes", async () => {
    const t = await primed();
    const newId = gitIn(t.proj, ["hash-object", "--stdin"], "beta-2\n");
    liePack(t, newId); // a one-entry pack: "FOREIGN-PACKED\n" (15 bytes) under the id of beta-2's blob (7 bytes)
    expect(plainGit(t.proj, ["cat-file", "blob", newId])).toBe("FOREIGN-PACKED\n"); // known answer: while only the pack holds it, git prints the foreign bytes
    fs.mkdirSync(path.dirname(objPath(t.proj, newId)), { recursive: true });
    fs.writeFileSync(objPath(t.proj, newId), zlib.deflateSync(Buffer.from("blob 7\0beta-2\n")), { mode: 0o444 }); // the good loose copy
    expectPlantAnswer(t.proj, newId, 15, "FOREIGN-PACKED\n", "beta-2\n");
    const { r } = await savedWithCalls(t);
    healedOk(r);
    expect(heldFiles(t.proj).length).toBe(2); // the crafted pack's .pack and .idx, renamed away
    expect(packFilesOf(t.proj)).toEqual([]);
    expect(fsckOk(t.proj)).toBe(true);
    expect(allObjectBytes(t.proj)).not.toContain("FOREIGN-PACKED");
    expect(plainGit(t.proj, ["cat-file", "blob", newId])).toBe("beta-2\n");
    await nextSaveClean(t);
    expect(allObjectBytes(t.proj)).not.toContain("FOREIGN-PACKED");
  });

  // Spec: Step.LocalCommit D4c-2 / P.Rel.NoCorruption: the parent's root tree has a lying pack entry (a blob under the tree's id). With a good loose copy
  // the parent check (loadObjects) reads the loose file; with NO loose copy it reads through git and the one batch reader marks the bytes bad.
  // Either way: a refusal or a heal, never a commit over the lie, never the foreign bytes read as the tree. (What happens after the first save
  // is not asserted: on both gits tested a later git command, `add`, still reads the lying pack and the save is refused with git's own words;
  // that is open, see the report.)
  for (const loose of [true, false]) {
    it(`the parent's root tree: lying pack entry, ${loose ? "good loose copy" : "no loose copy"}: the foreign bytes are never read as the tree`, async () => {
      const t = await primed();
      const tree = gitIn(t.proj, ["rev-parse", "HEAD^{tree}"]);
      const treeBytes = fs.readFileSync(objPath(t.proj, tree));
      liePack(t, tree);
      if (!loose) fs.rmSync(objPath(t.proj, tree));
      const { r } = await savedWithCalls(t);
      // A refusal (the branch stays on the parent, nothing new is committed) or a heal; never a commit over the lie.
      if (r.ok) {
        expect(r.healed?.length ?? 0).toBeGreaterThan(0);
        expect(fsckOk(t.proj)).toBe(true);
        expect(allObjectBytes(t.proj)).not.toContain("FOREIGN-PACKED");
        expect(plainGit(t.proj, ["show", "HEAD:a.txt"])).toBe("alpha\n");
      } else {
        expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
        expect(plainGit(t.proj, ["rev-list", "--count", "HEAD"])).toBe("1\n");
        expect(r.reason).not.toMatch(/FOREIGN-PACKED/);
      }
      if (loose) expect(fs.readFileSync(objPath(t.proj, tree)).equals(treeBytes)).toBe(true); // the good loose copy was not touched
    });
  }

  // Spec: Step.LocalCommit D4c-2 / P.Rel.NoCorruption, residual R-LyingPack (NOT fixed this round, no heal code): this pins TODAY's behaviour. A lying pack over the parent's ROOT TREE
  // (a one-entry pack whose index says it is the tree's id, its entry a foreign blob) gives a refusal (ok:false, git's own words) and no commit, and the next save is refused the same way.
  // Both cases are pinned: the tree also has a good loose copy, and the tree has none. If a later change makes this save or heal, this test must be changed ON PURPOSE, with the heal's own proof.
  it("R-LyingPack (open): a lying pack over the parent's root tree: refused (ok:false), no commit, and the next save is refused the same way", async () => {
    for (const loose of [true, false]) {
      const t = await primed();
      const tree = gitIn(t.proj, ["rev-parse", "HEAD^{tree}"]);
      liePack(t, tree);
      if (!loose) fs.rmSync(objPath(t.proj, tree));
      // Known answers: the plant is real (git reads the lying entry's size, 15; the tree's own is not 15), and git itself finds the damage.
      expect(plainGit(t.proj, ["cat-file", "-s", tree]), `loose copy ${loose}`).toBe("15\n");
      expect(fsckOk(t.proj), `loose copy ${loose}`).toBe(false);
      const reasons = [];
      for (let i = 1; i <= 2; i++) {
        fs.writeFileSync(path.join(t.proj, `new${i}.txt`), `new ${i}\n`);
        const { r } = await savedWithCalls(t, `save ${i}`);
        expect(r.ok, `save ${i}, loose copy ${loose}: refused`).toBe(false);
        expect(r.commit ?? null).toBeNull();
        expect(gitIn(t.proj, ["rev-parse", "HEAD"]), `save ${i}: no commit`).toBe(t.P);
        expect(plainGit(t.proj, ["rev-list", "--count", "HEAD"])).toBe("1\n");
        expect(r.reason).not.toMatch(/FOREIGN-PACKED/);
        reasons.push(r.reason);
      }
      expect(reasons[1], "the next save is refused the same way").toBe(reasons[0]);
      // 67868329: the save now reads the parent's tree with `ls-tree` (to find its gitlinks) before any other git call, and git words the same damage "not a tree object" there; it was "bad tree object" from `add`. Same refusal, still git's own text for the tree the pack lied about.
      expect(reasons[0]).toMatch(/bad tree object|not a tree object/);
    }
  });

  // Spec: P.Rel.NoCorruption (D4c-2): the good copy of the bad object may be in ANOTHER pack, not only loose.
  it("the good copy is in another pack: the bad pack is set aside, the repo is whole", async () => {
    const t = await primed({ idle: true });
    fs.rmSync(objPath(t.proj, t.A)); // no loose copy; the good one goes into a second, honest pack
    const good = Buffer.concat([entryHead(3, 6), zlib.deflateSync(Buffer.from("alpha\n"))]);
    const honest = buildPack([{ id: t.A, raw: good }]);
    const lying = liePack(t, t.A);
    plantPack(t, honest);
    makeNewest(t, lying); // the lie is opened first, so it hides the good copy in the other pack
    // The pack order took effect: the lying pack is the newer file, and with no loose copy git answers from it (on every git, so the lie is really read first).
    const packTime = (n) => fs.statSync(path.join(t.proj, ".git", "objects", "pack", n)).mtimeMs;
    expect(packTime(`${lying.name}.pack`)).toBeGreaterThan(packTime(`${honest.name}.pack`));
    expect(plainGit(t.proj, ["cat-file", "blob", t.A])).toBe("FOREIGN-PACKED\n");
    const { r } = await savedWithCalls(t);
    healedOk(r);
    expect(packFilesOf(t.proj).sort()).toEqual([`${honest.name}.idx`, `${honest.name}.pack`].sort());
    expect(heldFiles(t.proj).map((f) => f.split("/")[1]).sort()).toEqual([`${lying.name}.idx`, `${lying.name}.pack`]);
    expect(fsckOk(t.proj)).toBe(true);
    expect(plainGit(t.proj, ["cat-file", "blob", t.A])).toBe("alpha\n");
    await nextSaveClean(t);
  });

  // Spec: P.Rel.NoCorruption (D4c-2, D-R7-1): the sweep ran before anything else. A loose object hard-linked to a file outside is taken out of the
  // sharing first, so no later step reaches the outside file.
  it("the sweep comes first: a hard-linked loose object's outside file keeps its mtime and bytes", async () => {
    const t = await primed({ idle: true });
    const C = gitIn(t.proj, ["rev-parse", "HEAD:sub/c.txt"]);
    const Cp = objPath(t.proj, C);
    const O = path.join(t.out, "copy");
    fs.copyFileSync(Cp, O);
    fs.chmodSync(O, 0o644);
    fs.rmSync(Cp);
    fs.linkSync(O, Cp);
    backdate(O);
    expectHardLinked(Cp, O); // the plant is in place
    liePack(t, t.A);
    const before = stat(O);
    const { r } = await savedWithCalls(t);
    healedOk(r);
    expect(stat(O).mtimeNs).toBe(before.mtimeNs);
    expect(stat(O).bytes).toBe(before.bytes);
    expect(fs.lstatSync(Cp).nlink).toBe(1);
    await nextSaveClean(t);
  });

  // Spec: P.Rel.NoCorruption (D4c-2): one object of the pack (D) has no other copy. Nothing moves (no byte of .git changes), the text is whole
  // sentences ending in the next step, and the save is refused.
  it("a pack holding an object with no other copy: nothing is moved, the refusal ends in the next step", async () => {
    const t = await primed({ idle: true });
    const D = gitIn(t.proj, ["rev-parse", "HEAD:sub/c.txt"]);
    fs.rmSync(objPath(t.proj, D)); // D has no good copy (its work-tree file is edited below); A has one
    fs.writeFileSync(path.join(t.proj, "sub", "c.txt"), "gamma, edited\n");
    const forgedBase = Buffer.from("FORGED"); // 6 bytes, like "alpha\n"
    const baseRaw = Buffer.concat([entryHead(3, 6), zlib.deflateSync(forgedBase)]);
    const delta = Buffer.concat([Buffer.from([6, 11, 0x90, 6, 5]), Buffer.from("EXTRA")]); // copy all 6 base bytes, then insert EXTRA
    const deltaRaw = Buffer.concat([entryHead(7, delta.length), Buffer.from(t.A, "hex"), zlib.deflateSync(delta)]);
    plantPack(t, buildPack([{ id: t.A, raw: baseRaw }, { id: D, raw: deltaRaw }]));
    // Known answers: the plant works. A has a loose copy; its header size is 6 in both copies. git < 2.56 prints the pack's FORGED, git >= 2.56 the loose copy's alpha (see looseFirst); D has only the pack.
    expectPlantAnswer(t.proj, t.A, 6, "FORGED", "alpha\n");
    expect(plainGit(storeCopy(t, "pack-only"), ["cat-file", "blob", t.A])).toBe("FORGED");
    expect(plainGit(storeCopy(t, "loose-only"), ["cat-file", "blob", t.A])).toBe("alpha\n");
    expect(plainGit(t.proj, ["cat-file", "blob", D])).toBe("FORGEDEXTRA");
    expect(fsckOk(t.proj)).toBe(false);
    const gb = gitBytes(t.proj);
    const { r, calls } = await savedWithCalls(t);
    expect(r.ok).toBe(false);
    expect(calls).not.toContain("unpack-objects");
    // A has a good loose copy already, so nothing is written; the pack and everything else are where they were.
    expect(diffKeys(gb, gitBytes(t.proj))).toEqual([]);
    expect(heldFiles(t.proj)).toEqual([]);
    expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
    expect(plainGit(t.proj, ["cat-file", "blob", D])).toBe("FORGEDEXTRA"); // the pack is where it was
    expectWholeSentences(r.reason);
    expect(r.reason).toMatch(/the same pack holds 1 object that has no other copy on this computer, so the bridge did not move the pack and changed nothing/);
    expect(fs.existsSync(path.join(t.proj, ".git", "ORIG_HEAD"))).toBe(false);
  });

  // Spec: P.Rel.NoCorruption (D4c-2): fsck must be clean after the move. Another fault in the repo (a branch that points at nothing) keeps it
  // unclean, so the pack set goes back byte for byte and the save is refused with the next step.
  it("fsck not clean after the move: the pack set is put back as it was, refused, nothing held", async () => {
    const t = await primed({ idle: true });
    liePack(t, t.A);
    fs.writeFileSync(path.join(t.proj, ".git", "refs", "heads", "broken"), `${"ab".repeat(20)}\n`);
    const gb = gitBytes(t.proj);
    const { r } = await savedWithCalls(t);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/the pack was put back as it was/);
    expectWholeSentences(r.reason);
    expect(diffKeys(gb, gitBytes(t.proj))).toEqual([]);
    expect(heldFiles(t.proj)).toEqual([]);
    expect(fs.existsSync(quarantineRoot(t.proj))).toBe(false);
  });

  // Spec: Step 1 (automatic local commit), D4c-2 / P.Rel.NoCorruption: a pack file that cannot be moved (after trying again for a second) means nothing is moved, nothing is saved, the pack stays as it was, and the text says so in plain words.
  // POSIX only: a folder that cannot be written is how the move is made to fail here (Windows folders have no such lock, so the plant cannot be built there); named residual: the Windows busy-file case is covered by the retry unit test above and by CI only.
  it.skipIf(!posix || process.getuid?.() === 0)("a pack file that cannot be moved: nothing moved, the pack is as it was, refused in plain words", async () => {
    const t = await primed({ idle: true });
    liePack(t, t.A);
    const pd = path.join(t.proj, ".git", "objects", "pack");
    const gb = gitBytes(t.proj);
    fs.chmodSync(pd, 0o555);
    let r;
    try {
      expect(() => fs.writeFileSync(path.join(pd, "probe"), "x"), "the plant: the pack folder cannot be written").toThrow(/EACCES|EPERM/);
      r = await save(t);
    } finally {
      fs.chmodSync(pd, 0o755);
    }
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/a file of the pack could not be moved \(pk-[0-9a-f]+\.(idx|pack): (EACCES|EPERM)\) even after trying again for a second, so the pack was not moved and the pack was put back as it was; nothing was saved; the branch was not moved/);
    expectWholeSentences(r.reason);
    expect(diffKeys(gb, gitBytes(t.proj))).toEqual([]);
    expect(heldFiles(t.proj)).toEqual([]);
    expect(fs.existsSync(quarantineRoot(t.proj))).toBe(false);
  });

  // Spec: P.Rel.NoCorruption (D4c-2): a pack someone asked to keep is part of the pack set and moves with it.
  it("a .keep file is part of the pack set", async () => {
    const t = await primed({ idle: true });
    const planted = liePack(t, t.A);
    fs.writeFileSync(path.join(t.proj, ".git", "objects", "pack", `${planted.name}.keep`), "");
    const { r } = await savedWithCalls(t);
    healedOk(r);
    expect(fs.readdirSync(path.join(t.proj, ".git", "objects", "pack"))).toEqual([]);
    expect(heldFiles(t.proj).map((f) => f.split("/")[1]).sort()).toEqual([`${planted.name}.idx`, `${planted.name}.keep`, `${planted.name}.pack`]);
    expect(fsckOk(t.proj)).toBe(true);
  });
});

describe("C4 4a/4c/4d: a damaged object is healed from a verified copy, or set aside in .git/gilb-quarantine/<id> with one whole refusal sentence", () => {
  const rnd = (n) => {
    let a = 12345,
      o = "";
    for (let i = 0; i < n; i++) {
      a = (Math.imul(a, 1103515245) + 12345) >>> 0;
      o += String.fromCharCode(97 + ((a >>> 16) % 26));
    }
    return o;
  };
  /** Overwrites a loose object of `type` in place with a forged one of the same compressed size, and puts the old mtime back. */
  function forgeSameSize(file, type) {
    const size = fs.statSync(file).size;
    const old = fs.statSync(file);
    for (const pre of ["FOREIGN-", "FOREIGN", "F"])
      for (let pad = 0; pad < 400; pad++)
        for (let level = 1; level <= 9; level++) {
          const body = Buffer.from(pre + rnd(pad));
          const z = zlib.deflateSync(Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]), { level });
          if (z.length === size) {
            fs.chmodSync(file, 0o644);
            fs.writeFileSync(file, z);
            fs.chmodSync(file, 0o444);
            fs.utimesSync(file, old.atime, old.mtime);
            return;
          }
        }
    throw new Error("no same-size forgery found"); // not a code defect: the plant could not be made
  }
  /** The refusal path of Question 1 (no good copy): the bad file is in the quarantine (its bytes kept), the text names the object, the repo is no worse, the next save says the same. */
  async function expectSetAsideAndRefused(t, id, forgedBytes, { what, why = /does not hash back to its id/ }) {
    const headBefore = fs.readFileSync(path.join(t.proj, ".git", "refs", "heads", "main"), "utf8").trim();
    const fsckBefore = fsckFindings(t.proj);
    const r = await save(t);
    expect(r.ok).toBe(false);
    expectWholeSentences(r.reason, id);
    expect(r.reason).toMatch(what);
    expect(r.reason).toMatch(why);
    expect(r.reason).toMatch(/found no good copy of it on this computer, so the bridge set the damaged file aside in \.git\/gilb-quarantine\//);
    expect(held(t.proj)).toEqual([id]); // the quarantine holds it ...
    expect(fs.readFileSync(path.join(t.proj, ".git", "gilb-quarantine", id)).equals(forgedBytes)).toBe(true); // ... byte for byte: nothing was deleted
    expect(fs.readFileSync(path.join(t.proj, ".git", "refs", "heads", "main"), "utf8").trim()).toBe(headBefore); // the branch did not move
    expect(fs.existsSync(path.join(t.proj, ".git", "ORIG_HEAD"))).toBe(false);
    noTempLeft(t.proj);
    // fsck: only the one object we set aside is in it (no other finding).
    const after = fsckFindings(t.proj);
    expect(after.length).toBeGreaterThan(0);
    for (const line of after) expect(line.includes(id) || /No default references|^broken link from|^dangling /.test(line), line).toBe(true); // ("broken link from <parent>" is the first line of the finding that names the object)
    expect(after.length).toBeLessThanOrEqual(fsckBefore.length + 1);
    // The second save refuses clearly too (never "git failed"), and changes nothing more.
    const r2 = await save(t, "again");
    expect(r2.ok).toBe(false);
    expectWholeSentences(r2.reason, id);
    expect(r2.reason).not.toMatch(/git failed|too-short|not a valid object/);
    expect(r2.reason).toMatch(/set aside earlier in \.git\/gilb-quarantine\//);
    expect(held(t.proj)).toEqual([id]);
    expect(fsckFindings(t.proj)).toEqual(after);
    expect(fs.readFileSync(path.join(t.proj, "b.txt"), "utf8")).toBe("beta-2\n");
    return r;
  }
  // Spec: Step 1 (automatic local commit), scene C4 4d: the last save's own record is overwritten (same size, old mtime) and nothing else has a copy of a commit.
  // Question 1, option 1: the bad file is moved into .git/gilb-quarantine/<id>, the save is refused with one whole sentence that names the object, the
  // branch is not moved, and the next save gives the same clear refusal. Before: the text was cut mid-sentence and the file was removed with nothing put back.
  it("4d: a damaged last-save record with no copy: set aside in the quarantine, one whole refusal sentence, the branch stays, the next save says the same", async () => {
    const t = await primed();
    forgeSameSize(objPath(t.proj, t.P), "commit");
    const forged = fs.readFileSync(objPath(t.proj, t.P));
    expect(fsckFindings(t.proj).length).toBeGreaterThan(0); // the plant is real
    await expectSetAsideAndRefused(t, t.P, forged, { what: /^The record of your last save is damaged: object /});
  });
  // Spec: Step 1 (automatic local commit), scene C4 4c: the parent's tree `sub` is overwritten with same-size foreign bytes. Before: git read it first and said
  // "too-short tree object" (raw git text). Now the tree is checked before git parses it, rebuilt from the index, accepted only with the same id, the bad file
  // is set aside in .git/gilb-quarantine/<id>, and the save goes on: no refusal, fsck clean, a second save works.
  it("4c: a forged parent tree is healed from the index and the save goes on (no raw git text), fsck is clean, a second save works", async () => {
    const t = await primed();
    const tree = gitIn(t.proj, ["rev-parse", "HEAD:sub"]);
    forgeSameSize(objPath(t.proj, tree), "tree");
    const forged = fs.readFileSync(objPath(t.proj, tree));
    expect(fsckFindings(t.proj).length).toBeGreaterThan(0);
    const head = gitIn(t.proj, ["rev-parse", "HEAD"]);
    const r = await save(t);
    expect(r.ok, r.reason).toBe(true); // the save went through
    expect(r.healed.join(" ")).toContain(tree);
    expect(gitIn(t.proj, ["rev-parse", "HEAD^"])).toBe(head);
    expect(fsckOk(t.proj)).toBe(true); // git fsck --full exits 0
    expect(held(t.proj)).toEqual([tree]);
    expect(fs.readFileSync(path.join(t.proj, ".git", "gilb-quarantine", tree)).equals(forged)).toBe(true);
    expect(plainGit(t.proj, ["cat-file", "-p", "HEAD:sub"])).toMatch(/c\.txt/);
    noTempLeft(t.proj);
    fs.writeFileSync(path.join(t.proj, "b.txt"), "beta-3\n");
    const r2 = await save(t, "second");
    expect(r2.ok && r2.commit, r2.reason).toBeTruthy();
    expect(fsckOk(t.proj)).toBe(true);
  });
  // Spec: Step 1 (automatic local commit), scene C4 4c: the same forged tree, but the index cannot rebuild it (sub/c.txt was edited and staged): no copy exists,
  // so Question 1 applies: the tree is set aside, one whole refusal sentence names it, the branch stays, and the next save refuses the same way.
  it("4c: a forged parent tree the index cannot rebuild: set aside, one whole refusal sentence, never the raw git text, the next save says the same", async () => {
    const t = await primed();
    const tree = gitIn(t.proj, ["rev-parse", "HEAD:sub"]);
    forgeSameSize(objPath(t.proj, tree), "tree");
    const forged = fs.readFileSync(objPath(t.proj, tree));
    fs.writeFileSync(path.join(t.proj, "sub", "c.txt"), "gamma, edited\n");
    gitIn(t.proj, ["add", "sub/c.txt"]); // the index now holds a different sub tree: its entries cannot make the old id
    await expectSetAsideAndRefused(t, tree, forged, { what: /^A part of the saved history of this project is damaged: object /});
  });
  // Spec: Step 1 (automatic local commit), scene C4 4a: a damaged blob is named by its file's path; the damaged copy is replaced from the work-tree file, the bad file is
  // set aside, and the save goes on.
  it("4a: a damaged blob is healed from the file, the bad copy is in the quarantine, and the save goes on", async () => {
    const t = await primed({ idle: true });
    forgeSameSize(t.Ap, "blob");
    const forged = fs.readFileSync(t.Ap);
    const r = await save(t);
    healedOk(r);
    expect(fs.readFileSync(path.join(t.proj, ".git", "gilb-quarantine", t.A)).equals(forged)).toBe(true);
    expect(plainGit(t.proj, ["cat-file", "blob", t.A])).toBe("alpha\n");
    await nextSaveClean(t);
  });
  // Spec: Step 1 (automatic local commit), scene C4 4d (blob): the work-tree file no longer matches the saved blob (edited), so there is no good copy. Question 1:
  // the bad file is set aside, the refusal names the object, the branch stays.
  it("4d: a damaged blob whose file was edited since: no copy, set aside, one whole refusal sentence, the next save says the same", async () => {
    const t = await primed({ idle: true });
    forgeSameSize(t.Ap, "blob");
    const forged = fs.readFileSync(t.Ap);
    fs.writeFileSync(path.join(t.proj, "a.txt"), "alpha-edited\n");
    await expectSetAsideAndRefused(t, t.A, forged, { what: /^The saved copy of your file "a\.txt" is damaged: object /});
    expect(fs.readFileSync(path.join(t.proj, "a.txt"), "utf8")).toBe("alpha-edited\n");
  });
  // Spec: Step 1 (automatic local commit), scene C4 4d (link): a symlink where the last-save record was has no good copy; the link is set aside (a plain file says
  // what it was), nothing outside is touched, the branch stays.
  it.skipIf(skipSymlink)("4d: a link where the last-save record was: no copy, set aside, the foreign file is untouched, the next save says the same", async () => {
    const t = await primed();
    const F = foreignFile(t);
    backdate(F);
    const before = stat(F);
    fs.rmSync(objPath(t.proj, t.P));
    fs.symlinkSync(F, objPath(t.proj, t.P));
    expectSymlinkTo(objPath(t.proj, t.P), F); // the plant is in place
    const r = await save(t);
    expect(r.ok).toBe(false);
    expectWholeSentences(r.reason, t.P);
    expect(held(t.proj)).toEqual([t.P]);
    expect(fs.readFileSync(path.join(t.proj, ".git", "gilb-quarantine", t.P), "utf8")).toMatch(/symbolic link/);
    expect(stat(F)).toEqual(before);
    expect(fs.readFileSync(path.join(t.proj, ".git", "refs", "heads", "main"), "utf8").trim()).toBe(t.P);
    const r2 = await save(t, "again");
    expect(r2.ok).toBe(false);
    expectWholeSentences(r2.reason, t.P);
    expect(stat(F)).toEqual(before);
  });
});

describe("D4c a good save", () => {
  // Spec: P.Rel.NoCorruption: a normal save leaves a whole repo, no quarantine behind, no ORIG_HEAD, the index equal to the new commit, the branch moved once.
  it("saves, fscks clean, leaves no quarantine and no ORIG_HEAD, and the index matches the commit", async () => {
    const t = await primed();
    const r = await save(t);
    expect(r.ok && r.commit).toBeTruthy();
    expect(fsckOk(t.proj)).toBe(true);
    noQuarantineLeft(t.proj);
    expect(fs.existsSync(path.join(t.proj, ".git", "ORIG_HEAD"))).toBe(false);
    expect(plainGit(t.proj, ["status", "--porcelain"]).trim()).toBe("");
    expect(plainGit(t.proj, ["rev-parse", "HEAD"]).trim()).toBe(r.commit);
    expect(plainGit(t.proj, ["rev-parse", "HEAD^"]).trim()).toBe(t.P);
  });
  // Spec: P.Rel.NoCorruption: a flagged secret never enters the repo (it stays in the quarantine, which is deleted).
  it("a secret kept out is not left as an object in .git", async () => {
    const t = await primed();
    const secret = "-----BEGIN RSA PRIVATE KEY-----\nSECRETSECRETSECRET\n";
    fs.writeFileSync(path.join(t.proj, "notes.txt"), secret);
    const id = gitIn(t.proj, ["hash-object", "--stdin"], secret);
    const r = await save(t);
    expect(r.ok, r.reason).toBe(true);
    expect(fs.existsSync(objPath(t.proj, id))).toBe(false);
  });
  // Spec: P.Rel.NoCorruption: the repo's own hash is read from extensions.objectFormat; a SHA-256 repo saves and its hard-linked object is re-owned with the right hash.
  it("a SHA-256 repo: saves; a hard-linked object of the right bytes is re-owned", async () => {
    let t;
    try {
      t = await primed({ sha256: true });
    } catch {
      return; // this git cannot make a SHA-256 repo
    }
    expect(objectFormatOf(path.join(t.proj, ".git"))).toBe("sha256");
    const O = path.join(t.out, "copy");
    fs.copyFileSync(t.Ap, O);
    fs.chmodSync(O, 0o644);
    fs.rmSync(t.Ap);
    fs.linkSync(O, t.Ap);
    backdate(O);
    expectHardLinked(t.Ap, O); // the plant is in place
    const before = stat(O);
    const r = await save(t);
    expect(r.ok, r.reason).toBe(true);
    expect(stat(O).mtimeNs).toBe(before.mtimeNs);
    expect(fs.lstatSync(t.Ap).nlink).toBe(1);
    expect(fsckOk(t.proj)).toBe(true);
  });
});

describe("D4c units", () => {
  // Spec: P.Rel.NoCorruption: the verifier hashes objects as git prints them, whatever the chunking of the output.
  it("objectBatchVerifier: right objects pass, a wrong body or a missing object is named, odd chunk sizes do not matter", () => {
    const mk = (type, body) => {
      const b = Buffer.from(body);
      return { id: crypto.createHash("sha1").update(Buffer.concat([Buffer.from(`${type} ${b.length}\0`), b])).digest("hex"), type, b };
    };
    const a = mk("blob", "hello\n");
    const e = mk("blob", "");
    const c = mk("blob", "x".repeat(100000));
    const wrongId = crypto.createHash("sha1").update("nope").digest("hex");
    const ids = [a.id, e.id, c.id, wrongId, "0".repeat(40)];
    // After every id the bridge asks for a name that cannot exist, and git answers "<name> missing" (the end of that answer's body).
    const NONCE = "00112233445566778899aabbccddeeff";
    const end = (i) => Buffer.from(`gilb-end-${NONCE}-${i} missing\n`);
    const out = Buffer.concat([
      Buffer.from(`${a.id} blob ${a.b.length}\n`), a.b, Buffer.from("\n"), end(0),
      Buffer.from(`${e.id} blob 0\n\n`), end(1),
      Buffer.from(`${c.id} blob ${c.b.length}\n`), c.b, Buffer.from("\n"), end(2),
      Buffer.from(`${wrongId} blob 5\n`), Buffer.from("other"), Buffer.from("\n"), end(3),
      Buffer.from(`${"0".repeat(40)} missing\n`), end(4),
    ]);
    for (const step of [1, 7, 4096, out.length]) {
      const v = objectBatchVerifier(ids, () => "sha1", NONCE);
      for (let i = 0; i < out.length; i += step) v.push(out.subarray(i, i + step));
      const r = v.finish();
      expect(r.error).toBeNull();
      expect(r.bad.map((x) => `${x.id.slice(0, 6)}:${x.why}`)).toEqual([`${wrongId.slice(0, 6)}:does not hash back to its id`, "000000:is missing"]);
    }
    const short = objectBatchVerifier(ids, () => "sha1", NONCE);
    short.push(out.subarray(0, 30));
    expect(short.finish().error).toMatch(/could not be read back/);
  });
  // Spec: Step.LocalCommit D4c / CI r8-9 — known answers. The two raw answers below were recorded from real gits with the SAME request (the
  // ids and the end names the verifier writes, nonce fixed) over a repo where a crafted pack lies about a.txt's blob (a one-entry pack
  // whose size is 15, "FOREIGN-PACKED\n") and a good loose copy ("alpha\n", 6 bytes) exists. git 2.50.1 prints the packed size AND the
  // packed bytes; git 2.56.1 prints the packed size (15) but the LOOSE bytes (6), which broke a reader that counted `size` bytes and made
  // the save refuse with "not asked for" on ubuntu-26.04. Both must name the blob as bad (so the pack is set aside), keep the good blob,
  // and never lose the place in the stream, whatever the chunking.
  it("objectBatchVerifier: the recorded answers of git 2.50.1 and git 2.56.1 for a crafted pack over a good loose copy", () => {
    const NONCE = "0123456789abcdef0123456789abcdef";
    const A = "4a58007052a65fbc2fc3f910f2855f45a4058e74"; // blob "alpha\n"
    const B = "65b2df87f7df3aeedef04be96703e55ac19c2cfb"; // blob "beta\n"
    const Z = "0".repeat(40);
    const recorded = {
      "2.50.1": { raw: `${A} blob 15\nFOREIGN-PACKED\n\ngilb-end-${NONCE}-0 missing\n${B} blob 5\nbeta\n\ngilb-end-${NONCE}-1 missing\n${Z} missing\ngilb-end-${NONCE}-2 missing\n`, whyA: "does not hash back to its id" },
      "2.56.1": { raw: `${A} blob 15\nalpha\n\ngilb-end-${NONCE}-0 missing\n${B} blob 5\nbeta\n\ngilb-end-${NONCE}-1 missing\n${Z} missing\ngilb-end-${NONCE}-2 missing\n`, whyA: "is answered with a size that is not the length of the bytes git sent" },
    };
    for (const [gitVer, { raw, whyA }] of Object.entries(recorded)) {
      const buf = Buffer.from(raw, "latin1");
      for (const step of [1, 5, buf.length]) {
        const v = objectBatchVerifier([A, B, Z], () => "sha1", NONCE);
        expect(v.input).toBe(`${A}\ngilb-end-${NONCE}-0\n${B}\ngilb-end-${NONCE}-1\n${Z}\ngilb-end-${NONCE}-2\n`);
        for (let i = 0; i < buf.length; i += step) v.push(buf.subarray(i, i + step));
        const r = v.finish();
        expect(r.error, `git ${gitVer}`).toBeNull();
        expect(r.bad.map((x) => `${x.id.slice(0, 6)}:${x.why}`), `git ${gitVer}`).toEqual([`4a5800:${whyA}`, "000000:is missing"]);
      }
    }
  });
  // Spec: Step.LocalCommit D4c-2 / P.Rel.NoCorruption: objectBatchReader (the one reader behind the check of reached objects, loadObjects and the blob read for the
  // secret scan) with the bytes kept. The recorded answers of git 2.50.1 and 2.56.1 (probe files d4c2-2-probe-git2.50.1.txt, ...2.56.1.txt): the lying
  // blob A is bad and its bytes are NOT returned (not the pack's FOREIGN-PACKED, not the loose "alpha\n" under a size that is not its own); B comes back
  // with exactly its own bytes, whatever the chunking, and no byte of an end line or of the next answer sits in any body.
  it("objectBatchReader keeps the bytes of a good object only: the recorded answers of git 2.50.1 and git 2.56.1", () => {
    const NONCE = "0123456789abcdef0123456789abcdef";
    const A = "4a58007052a65fbc2fc3f910f2855f45a4058e74";
    const B = "65b2df87f7df3aeedef04be96703e55ac19c2cfb";
    const Z = "0".repeat(40);
    for (const body of ["FOREIGN-PACKED\n", "alpha\n"]) {
      const buf = Buffer.from(`${A} blob 15\n${body}\ngilb-end-${NONCE}-0 missing\n${B} blob 5\nbeta\n\ngilb-end-${NONCE}-1 missing\n${Z} missing\ngilb-end-${NONCE}-2 missing\n`, "latin1");
      for (const step of [1, 5, buf.length]) {
        const rd = objectBatchReader([A, B, Z], () => "sha1", NONCE, true);
        for (let i = 0; i < buf.length; i += step) rd.push(buf.subarray(i, i + step));
        const r = rd.finish();
        expect(r.error, JSON.stringify(body)).toBeNull();
        expect([...r.got.keys()], JSON.stringify(body)).toEqual([B]);
        expect(r.got.get(B).body.toString("latin1")).toBe("beta\n");
        expect(r.got.get(B).type).toBe("blob");
        expect(r.bad.map((x) => x.id.slice(0, 6))).toEqual(["4a5800", "000000"]);
      }
    }
    // The known right answer passes and its bytes come back whole.
    const ok = objectBatchReader([A], () => "sha1", NONCE, true);
    ok.push(Buffer.from(`${A} blob 6\nalpha\n\ngilb-end-${NONCE}-0 missing\n`, "latin1"));
    expect([...ok.finish().got.get(A).body]).toEqual([...Buffer.from("alpha\n")]);
  });
  // Spec: Step.LocalCommit D4c / CI r8-9 — an answer that is not the one asked for, or not a documented form, is a refusal that quotes git.
  it("objectBatchVerifier: a wrong id, an unknown answer form, a missing end line or extra output refuses and quotes git", () => {
    const NONCE = "0123456789abcdef0123456789abcdef";
    const A = "4a58007052a65fbc2fc3f910f2855f45a4058e74";
    const B = "65b2df87f7df3aeedef04be96703e55ac19c2cfb";
    const run = (raw) => {
      const v = objectBatchVerifier([A], () => "sha1", NONCE);
      v.push(Buffer.from(raw, "latin1"));
      return v.finish();
    };
    const mark = `gilb-end-${NONCE}-0 missing\n`;
    expect(run(`${B} blob 6\nalpha\n\n${mark}`).error).toMatch(/not asked for.*"65b2df87f7df3aeedef04be96703e55ac19c2cfb blob 6"/);
    expect(run(`${A} blob six\nalpha\n\n${mark}`).error).toMatch(/git answered "4a58007052a65fbc2fc3f910f2855f45a4058e74 blob six", which is not a form the bridge knows/);
    expect(run(`${A} unknown 6\nalpha\n\n${mark}`).error).toMatch(/not a form the bridge knows/);
    expect(run(`${A} blob 6\nalpha\n\n`).error).toMatch(/could not be read back/); // no end line: the stream is not whole
    expect(run(`${A} blob 6\nalpha\n\n${mark}${A} blob 6\n`).error).toMatch(/after every object asked for was answered/);
    expect(run(`${A} ambiguous\n${mark}`)).toEqual({ bad: [{ id: A, why: "is ambiguous" }], error: null });
    expect(run(`${A} blob 6\nalpha\n\n${mark}`)).toEqual({ bad: [], error: null }); // the known answer: a right blob passes
  });
  // Spec: P.Rel.NoCorruption (C4-4d): a shortened message is cut only at a sentence end, and the last (next-step) sentence stays.
  it("clipToSentences: a short text is unchanged; a long one loses whole middle sentences and keeps the first and the last", () => {
    expect(clipToSentences("One. Two.", 100)).toBe("One. Two.");
    const text = "First sentence here. The second is long enough to be dropped from the middle. Third. Last: do this next.";
    const out = clipToSentences(text, 60);
    expect(out).toBe("First sentence here. Last: do this next.");
    for (const x of out.split(/(?<=[.!?])\s+/)) expect(x).toMatch(/[.!?]$/);
    expect(out.endsWith("Last: do this next.")).toBe(true);
    // Dots inside names are not sentence ends.
    expect(clipToSentences("Bad .git/objects/4a/58.txt is damaged. Middle middle middle middle. Do this.", 50)).toBe("Bad .git/objects/4a/58.txt is damaged. Do this.");
    // A last sentence longer than the limit is kept whole, never cut.
    const longLast = `Short. ${"word ".repeat(30).trim()}.`;
    expect(clipToSentences(longLast, 20)).toBe(longLast.replace("Short. ", "") );
    expect(clipToSentences("", 5)).toBe("");
  });
  // Spec: P.Rel.NoCorruption (never overwrite): moving the quarantine into the repo skips an object that exists, moves only the ids kept, and refuses a link as the target folder.
  it.skipIf(skipSymlink)("adoptQuarantineObjects: no overwrite, only kept ids, a linked target folder is refused", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-adopt-"));
    temps.push(d);
    const q = path.join(d, "q");
    const real = path.join(d, "objects");
    fs.mkdirSync(path.join(q, "ab"), { recursive: true });
    fs.mkdirSync(path.join(real, "ab"), { recursive: true });
    fs.writeFileSync(path.join(q, "ab", "new1"), "NEW");
    fs.writeFileSync(path.join(q, "ab", "old1"), "FROM-QUARANTINE");
    fs.writeFileSync(path.join(q, "ab", "drop1"), "NOT KEPT");
    fs.writeFileSync(path.join(real, "ab", "old1"), "ALREADY-THERE");
    expect(adoptQuarantineObjects(q, real, new Set(["abnew1", "abold1"]))).toBe(1);
    expect(fs.readFileSync(path.join(real, "ab", "old1"), "utf8")).toBe("ALREADY-THERE");
    expect(fs.readFileSync(path.join(real, "ab", "new1"), "utf8")).toBe("NEW");
    expect(fs.existsSync(path.join(real, "ab", "drop1"))).toBe(false);
    fs.mkdirSync(path.join(q, "cd"));
    fs.writeFileSync(path.join(q, "cd", "x1"), "X");
    fs.symlinkSync(d, path.join(real, "cd"));
    expectSymlinkTo(path.join(real, "cd"), d); // the plant is in place
    expect(() => adoptQuarantineObjects(q, real, new Set(["cdx1"]))).toThrow(/not a plain folder/);
  });
  // Spec: Step 1 (automatic local commit), D4c / P.Rel.NoCorruption (Windows: an object file may be held for a moment): a rename or delete is tried again on EPERM, EACCES and EBUSY for at most 1 s, and on nothing else.
  it("retryWhileBusy: a busy answer is tried again and then succeeds; it gives up at the limit with that error; any other error is thrown at once", () => {
    for (const code of ["EPERM", "EACCES", "EBUSY"]) {
      let n = 0;
      expect(retryWhileBusy(() => { if (++n < 4) throw Object.assign(new Error("busy"), { code }); return "done"; })).toBe("done");
      expect(n).toBe(4);
    }
    let tries = 0;
    const t0 = Date.now();
    expect(() => retryWhileBusy(() => { tries++; throw Object.assign(new Error("busy"), { code: "EBUSY" }); }, 150)).toThrow(/busy/);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50); // it waited through several pauses before giving up (the limit is 150 ms here)
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(tries).toBeGreaterThan(2);
    let once = 0;
    expect(() => retryWhileBusy(() => { once++; throw Object.assign(new Error("gone"), { code: "ENOENT" }); })).toThrow(/gone/);
    expect(once).toBe(1);
  });
  // Spec: Step 1 (automatic local commit), D4c / P.Rel.NoCorruption: a read-only object file (git's 0444) is made writable before it is renamed over; a hard-linked name keeps the OUTSIDE file's mode and bytes (never changed).
  it("moveObjectFile itself keeps its busy retry: a read-only target of link count 1 is replaced, and a read-only hard-linked target never has its mode or bytes changed (the replace path of the sweep does not wait: see the REAL test below)", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-move-"));
    temps.push(d);
    const w = (n, text, mode) => { fs.writeFileSync(path.join(d, n), text, { mode }); fs.chmodSync(path.join(d, n), mode); return path.join(d, n); };
    const target = w("target", "OLD", 0o444);
    const from = w("from", "NEW", 0o444);
    moveObjectFile(from, target);
    expect(fs.readFileSync(target, "utf8")).toBe("NEW");
    expect(fs.existsSync(from)).toBe(false);
    const outside = w("outside", "OUTSIDE", 0o444);
    const linked = path.join(d, "linked");
    fs.linkSync(outside, linked);
    expectHardLinked(linked, outside);
    const from2 = w("from2", "NEW2", 0o444);
    try {
      moveObjectFile(from2, linked); // POSIX replaces the name; Windows refuses a rename over a read-only hard link, which is also right (the caller then removes the name)
    } catch (e) {
      expect(["EPERM", "EACCES", "EBUSY"]).toContain(e.code);
    }
    expect(fs.readFileSync(outside, "utf8")).toBe("OUTSIDE"); // the outside file's bytes
    expect(fs.statSync(outside).mode & 0o200).toBe(0); // and its read-only mode: not chmod-ed through the link
  });
  // Spec: P.Rel.NoCorruption: the sweep reports a hash-mismatching hard link, and leaves a repo with none alone.
  it("sweepObjectFiles: a clean repo has no problems; a hard-linked foreign object is a removable problem", async () => {
    const t = await primed();
    expect(sweepObjectFiles(path.join(t.proj, ".git"), "sha1")).toEqual({ problems: [] }); // B: the sweep no longer re-owns (no `reowned` field): a linked object is a problem for the caller to heal or refuse
    const F = foreignFile(t);
    fs.rmSync(t.Ap);
    fs.linkSync(F, t.Ap);
    expectHardLinked(t.Ap, F); // the plant is in place
    const s = sweepObjectFiles(path.join(t.proj, ".git"), "sha1");
    expect(s.problems.map((p) => [p.id, p.removable])).toEqual([[t.A, true]]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// Windows: a rename onto a read-only HARD LINK is always refused. The bridge must not wait the whole retry time for it, and must never lose the last good copy.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
const eperm = (op) => Object.assign(new Error(`EPERM: operation not permitted, ${op}`), { code: "EPERM" });
const ebusy = (op) => Object.assign(new Error(`EBUSY: resource busy or locked, ${op}`), { code: "EBUSY" });
/** Runs `fn` (synchronous only) with process.platform saying win32; always put back. */
const asWindows = (fn) => {
  const was = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { value: "win32", configurable: true });
  try {
    return fn();
  } finally {
    Object.defineProperty(process, "platform", was);
  }
};
/** Makes the first `n` loose objects of the saved repo hard links to read-only files outside (as a clone made with hard links has them). */
const linkOut = (t, n) =>
  looseNames(t.proj).slice(0, n).map((id) => {
    const name = objPath(t.proj, id);
    const out = path.join(t.out, `out-${id}`);
    fs.chmodSync(name, 0o444);
    fs.linkSync(name, out);
    expectHardLinked(name, out);
    expect(fs.statSync(out).mode & 0o222, "the outside file is read-only").toBe(0);
    return { id, name, out, bytes: fs.readFileSync(out), mode: fs.statSync(out).mode & 0o777 };
  });
const expectOutsideUnchanged = (links) => {
  for (const l of links) {
    expect(fs.readFileSync(l.out).equals(l.bytes), `outside bytes of ${l.id}`).toBe(true);
    // Off Windows only: what a replace does to the shared read-only flag on Windows depends on the node version (measured: node 20.20.2 clears it on the other name, 22.23.5 keeps it; other versions are not measured), so no mode is asserted there.
    if (process.platform !== "win32") expect(fs.statSync(l.out).mode & 0o777, `outside mode of ${l.id}`).toBe(l.mode);
  }
};
const tmpsIn = (name) => fs.readdirSync(path.dirname(name)).filter((n) => n.startsWith("tmp_obj_gilb"));
/** True: the file's bytes inflate and hash (as a git object) to `id`. */
const hashesTo = (file, id) => crypto.createHash("sha1").update(zlib.inflateSync(fs.readFileSync(file))).digest("hex") === id;
const underObjects = (t, p) => path.resolve(String(p)).startsWith(path.join(t.proj, ".git", "objects") + path.sep);

describe("D4c Windows: a read-only hard-linked object name (mocks; the real Windows run is the [d4c-clone] and [d4c-probe] lines)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  /** Every rename onto an EXISTING hard-linked name under this repo's objects is refused with EPERM; every other rename is the real one. */
  const refuseRenameOntoLinks = (t) => {
    const real = fs.renameSync;
    return vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (underObjects(t, b) && (fs.lstatSync(b, { throwIfNoEntry: false })?.nlink ?? 0) > 1) throw eperm("rename");
      return real(a, b);
    });
  };

  // Spec: Step 1 (automatic local commit), D4c / P.Turn.NoDelay: five read-only hard-linked objects (a clone made with hard links) are re-owned without ONE pause. Old code waited 910 ms for each (CI Windows node 22 timed out at 15 s).
  // Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM).
  it("Windows mock: five read-only linked objects are re-owned with no wait at all, and the outside files keep their bytes and, off Windows, mode", async () => {
    const t = await primed();
    const links = linkOut(t, 5);
    expect(links).toHaveLength(5);
    refuseRenameOntoLinks(t);
    const waits = vi.spyOn(Atomics, "wait");
    const s = asWindows(() => sweepObjectFiles(path.join(t.proj, ".git"), "sha1"));
    expect(waits.mock.calls.length, "the bridge did not sleep").toBe(0);
    expect(s).toEqual({ problems: [] });
    for (const l of links) {
      const st = fs.lstatSync(l.name);
      expect(st.nlink, `${l.id} is its own file`).toBe(1);
      expect(fs.readFileSync(l.name).equals(l.bytes)).toBe(true);
      expect(fs.lstatSync(l.out).nlink).toBe(1);
    }
    expectOutsideUnchanged(links);
    expect(looseNames(t.proj).length).toBeGreaterThanOrEqual(5);
    expect(links.flatMap((l) => tmpsIn(l.name))).toEqual([]);
  });

  // Spec: Step 1 (automatic local commit), D4c / P.Turn.NoDelay: the same five read-only hard-linked objects through the sweep's replace path (replaceObjectFile is private), with NO fakes: no pause at all.
  // On POSIX the rename just replaces the name; on Windows it is the real refusal (MEASURED: EPERM, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155), which must end the retry at once.
  // On a real Windows a scanner holding a file could still cause one EBUSY wait: that is accepted and no retry is added for it, so a run there that fails only by one wait is that scanner, not this code.
  // (The Atomics.wait spy only counts; it calls through.)
  it("REAL, no fakes: five read-only linked objects are re-owned through the sweep without one pause on this system", async () => {
    const t = await primed();
    const links = linkOut(t, 5);
    expect(links).toHaveLength(5);
    const waits = vi.spyOn(Atomics, "wait");
    const s = sweepObjectFiles(path.join(t.proj, ".git"), "sha1");
    expect(waits.mock.calls.length, "the bridge did not sleep").toBe(0);
    expect(s).toEqual({ problems: [] });
    for (const l of links) {
      expect(fs.lstatSync(l.name).nlink, `${l.id} is its own file`).toBe(1);
      expect(fs.readFileSync(l.name).equals(l.bytes)).toBe(true);
    }
    expectOutsideUnchanged(links);
    expect(links.flatMap((l) => tmpsIn(l.name))).toEqual([]);
  });

  // Spec: Step 1 (automatic local commit), D4c / P.Rel.NoCorruption: a busy answer (EBUSY) on the rename is still tried again, and nothing is deleted. Fake: EBUSY once on a rename is a guess (a scanner holding the file; not measured).
  it("Windows mock: EBUSY once on the rename is tried again; the name is never deleted", async () => {
    const t = await primed();
    const links = linkOut(t, 1);
    const real = fs.renameSync;
    let n = 0;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (b === links[0].name && ++n === 1) throw ebusy("rename");
      if (b === links[0].name) {
        // The replace is done here by hand: a real rename onto a read-only hard link is refused on real Windows (and replaces on POSIX), so the test would differ by system.
        // The old name is moved away (no delete), so the outside file keeps its link count 2 on every system; that count is not asserted.
        real(b, path.join(t.out, "moved-away-name"));
      }
      return real(a, b);
    });
    const rm = vi.spyOn(fs, "rmSync");
    const waits = vi.spyOn(Atomics, "wait");
    const s = asWindows(() => sweepObjectFiles(path.join(t.proj, ".git"), "sha1"));
    expect(s).toEqual({ problems: [] });
    expect(n, "the rename was tried twice").toBe(2);
    expect(waits.mock.calls.length, "one pause between the two tries").toBe(1);
    expect(rm.mock.calls.filter(([f]) => f === links[0].name)).toEqual([]);
    expect(fs.lstatSync(links[0].name).nlink).toBe(1);
    expectOutsideUnchanged(links);
  });

  // Spec: Step 1 (automatic local commit), D4c / P.Rel.NoCorruption: a busy answer on the DELETE is tried again. Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM); EBUSY on a delete is a guess.
  it("Windows mock: the rename is refused, EBUSY once on the delete is tried again, and the object is re-owned", async () => {
    const t = await primed();
    const links = linkOut(t, 1);
    refuseRenameOntoLinks(t);
    const real = fs.rmSync;
    let n = 0;
    vi.spyOn(fs, "rmSync").mockImplementation((f, o) => {
      if (f === links[0].name && ++n === 1) throw ebusy("unlink");
      return real(f, o);
    });
    const s = asWindows(() => sweepObjectFiles(path.join(t.proj, ".git"), "sha1"));
    expect(s).toEqual({ problems: [] });
    expect(n, "the delete was tried twice").toBe(2);
    expect(fs.lstatSync(links[0].name).nlink).toBe(1);
    expect(fs.readFileSync(links[0].name).equals(links[0].bytes)).toBe(true);
    expectOutsideUnchanged(links);
  });

  // Spec: P.Rel.NoCorruption (the last good copy of an object is never lost): the name was deleted, the second move AND the link are refused: the checked bytes stay in a temp file and the problem says where.
  // Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM) (EPERM on the second move and on fs.linkSync is a guess, not measured).
  it("Windows mock: the name is deleted, the second move and the link both fail: the last copy is kept in a temp file and named in the reason", async () => {
    const t = await primed();
    const links = linkOut(t, 1);
    const [l] = links;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (b === l.name) throw eperm("rename");
      throw new Error(`unexpected rename onto ${b}`);
    });
    const realLink = fs.linkSync;
    vi.spyOn(fs, "linkSync").mockImplementation((a, b) => {
      if (b === l.name) throw eperm("link");
      return realLink(a, b);
    });
    const s = asWindows(() => sweepObjectFiles(path.join(t.proj, ".git"), "sha1"));
    expect(fs.lstatSync(l.name, { throwIfNoEntry: false }), "the name is gone").toBeUndefined();
    const tmps = tmpsIn(l.name);
    expect(tmps, "exactly one temp file keeps the bytes").toHaveLength(1);
    const tmp = path.join(path.dirname(l.name), tmps[0]);
    expect(hashesTo(tmp, l.id), "its bytes inflate and hash to the id").toBe(true);
    expect(s.problems).toHaveLength(1);
    expect(s.problems[0]).toMatchObject({ id: l.id, linked: true });
    expect(s.problems[0].why).toContain(l.id);
    expect(s.problems[0].why).toContain(tmp);
    expect(s.problems[0].why).toContain("do not run git gc or prune");
    expectOutsideUnchanged(links);
  });

  // Spec: P.Rel.NoCorruption: the same, but the link works: the name has the good bytes again as its own file, no temp file is left.
  // Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM) (EPERM on the second move is a guess, not measured).
  it("Windows mock: the name is deleted, the second move fails, the link works: re-owned, no temp file, nlink 1", async () => {
    const t = await primed();
    const links = linkOut(t, 1);
    const [l] = links;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (b === l.name) throw eperm("rename");
      throw new Error(`unexpected rename onto ${b}`);
    });
    const s = asWindows(() => sweepObjectFiles(path.join(t.proj, ".git"), "sha1"));
    expect(s).toEqual({ problems: [] });
    const st = fs.lstatSync(l.name);
    expect(st.isFile() && st.nlink).toBe(1);
    expect(fs.readFileSync(l.name).equals(l.bytes)).toBe(true);
    expect(hashesTo(l.name, l.id)).toBe(true);
    expect(tmpsIn(l.name)).toEqual([]);
    expectOutsideUnchanged(links);
  });

  // Spec: P.Rel.NoCorruption (guard, true on the old code too): when the DELETE itself is refused for good, the name is untouched, no temp file is left, the outside file is untouched. This test waits about 1 s by design (the delete is tried again).
  // Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM) (a delete refused for good is a guess).
  it("Windows mock: the delete is always refused: the name stays, no temp file is left", async () => {
    const t = await primed();
    const links = linkOut(t, 1);
    const [l] = links;
    refuseRenameOntoLinks(t);
    const real = fs.rmSync;
    vi.spyOn(fs, "rmSync").mockImplementation((f, o) => {
      if (f === l.name) throw eperm("unlink");
      return real(f, o);
    });
    const s = asWindows(() => sweepObjectFiles(path.join(t.proj, ".git"), "sha1"));
    expect(s.problems).toHaveLength(1);
    expect(s.problems[0]).toMatchObject({ id: l.id, linked: true });
    expect(fs.lstatSync(l.name).nlink, "the name is still the link").toBe(2);
    expect(tmpsIn(l.name)).toEqual([]);
    expectOutsideUnchanged(links);
  });

  /** A repo whose a.txt blob is a hard link to a read-only outside file with WRONG bytes; the work-tree file is the trusted source (see "a linked object with wrong bytes and a trusted source"). */
  const wrongLinkWithSource = (t) => {
    const F = foreignFile(t);
    backdate(F);
    fs.rmSync(t.Ap);
    fs.linkSync(F, t.Ap);
    expectHardLinked(t.Ap, F);
    return { F, before: stat(F) };
  };

  // Spec: P.Rel.NoCorruption through a real save (installGood): the bad name is deleted, the second move and the link are refused: nothing is saved, the branch stays, the good bytes are kept in a temp file named in the one-sentence refusal.
  // Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM). (process.platform is not faked here: the save is asynchronous, so the first rename is tried again for its full time.)
  it("Windows mock, a real save: installGood loses the name and cannot put the copy back: refused in one sentence naming the id and the kept file", async () => {
    const t = await primed();
    const { F, before } = wrongLinkWithSource(t);
    const real = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (b === t.Ap) throw eperm("rename");
      return real(a, b);
    });
    const realLink = fs.linkSync;
    vi.spyOn(fs, "linkSync").mockImplementation((a, b) => {
      if (b === t.Ap) throw eperm("link");
      return realLink(a, b);
    });
    const r = await save(t);
    expect(r.ok, "the last copy could not be put back").toBe(false);
    expect(fs.lstatSync(t.Ap, { throwIfNoEntry: false }), "the name is gone").toBeUndefined();
    const tmps = tmpsIn(t.Ap);
    expect(tmps).toHaveLength(1);
    const tmp = path.join(path.dirname(t.Ap), tmps[0]);
    expect(hashesTo(tmp, t.A)).toBe(true);
    expect(r.reason).toContain(t.A);
    // the temp file is named relative to the project (a refusal carries no absolute path)
    expect(r.reason).toContain(path.relative(t.proj, tmp).split(path.sep).join("/"));
    expect(r.reason).not.toContain(t.d);
    expect(r.reason).toContain("nothing was saved");
    expect(r.reason).toContain("the branch was not moved");
    expect(r.reason.trim()).toMatch(/\.$/);
    expect(r.reason.trim().split(/(?<=[.!?])\s+/), "one sentence").toHaveLength(1);
    expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
    const after = stat(F);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
  });

  // Spec: P.Rel.NoCorruption through a real save (installGood): the same, but the link works: the save goes on, the name is the good bytes as its own file, no temp file is left, the outside file is untouched.
  // Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM).
  it("Windows mock, a real save: installGood loses the name, the second move fails, the link works: healed, no temp file", async () => {
    const t = await primed();
    const { F, before } = wrongLinkWithSource(t);
    const real = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (b === t.Ap) throw eperm("rename");
      return real(a, b);
    });
    const r = await save(t);
    healedOk(r);
    expect(fs.lstatSync(t.Ap).nlink).toBe(1);
    expect(hashesTo(t.Ap, t.A)).toBe(true);
    expect(tmpsIn(t.Ap)).toEqual([]);
    const after = stat(F);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
    expect(fsckOk(t.proj)).toBe(true);
  });

  // Spec: P.Rel.NoCorruption through a real save: the linked object has the RIGHT bytes, no trusted source can make a copy (the work-tree file was edited), the bridge takes the link off the name and cannot put the bytes back: the one-sentence refusal says the bytes are kept in the temp file, and does not say the repo was left unchanged.
  // Fakes: MOCK of Windows; copies the CI measurement: a rename onto a read-only hard link waits out 910 ms (Windows node 20 and 22, 2026-12); the error code EPERM for it is MEASURED (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155: renameSync onto a read-only hard link gives EPERM) (EPERM on fs.linkSync is a guess, not measured).
  it("Windows mock, a real save: a linked object with right bytes and no other source, put back refused: the refusal says the bytes are kept in the temp file", async () => {
    const t = await primed();
    const F = path.join(t.out, "right-bytes-outside");
    fs.copyFileSync(t.Ap, F);
    fs.chmodSync(F, 0o444);
    backdate(F);
    fs.rmSync(t.Ap);
    fs.linkSync(F, t.Ap);
    expectHardLinked(t.Ap, F);
    fs.writeFileSync(path.join(t.proj, "a.txt"), "alpha-edited\n"); // the work-tree file no longer matches the blob: no trusted source for it
    const before = stat(F);
    const real = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((a, b) => {
      if (b === t.Ap) throw eperm("rename");
      return real(a, b);
    });
    const realLink = fs.linkSync;
    vi.spyOn(fs, "linkSync").mockImplementation((a, b) => {
      if (b === t.Ap) throw eperm("link");
      return realLink(a, b);
    });
    const r = await save(t);
    expect(r.ok, "the last copy could not be put back").toBe(false);
    const tmps = tmpsIn(t.Ap);
    expect(tmps).toHaveLength(1);
    const tmp = path.join(path.dirname(t.Ap), tmps[0]);
    expect(hashesTo(tmp, t.A)).toBe(true);
    expect(r.reason).toContain(t.A);
    // the temp file is named relative to the project (a refusal carries no absolute path)
    expect(r.reason).toContain(path.relative(t.proj, tmp).split(path.sep).join("/"));
    expect(r.reason).not.toContain(t.d);
    expect(r.reason).toContain("do not run git gc or prune");
    expect(r.reason).not.toContain("in a pack");
    expect(r.reason.trim()).toMatch(/\.$/);
    expect(r.reason.trim().split(/(?<=[.!?])\s+/), "one sentence").toHaveLength(1);
    expect(gitIn(t.proj, ["rev-parse", "HEAD"])).toBe(t.P);
    const after = stat(F);
    expect(after.bytes).toBe(before.bytes);
    expect(after.mtimeNs).toBe(before.mtimeNs);
    expect(after.ino).toBe(before.ino);
  });
});

describe("D4c [d4c-probe]: what this system does with a read-only hard link (REAL on every platform; prints; asserts the outside bytes everywhere, and the outside mode only on Windows with node 22)", () => {
  // Spec: Step 1 (automatic local commit), D4c / P.Turn.NoDelay: the measurement that turns the Windows guesses above (error codes, time) into facts when it runs on Windows. No assert on code or time.
  // MEASURED: renameSync onto a read-only hard link gives EPERM (Windows CI, node 20.20.2 and 22.23.5, 2026-12-02, head a1114155). The outside mode after unlink and rmSync is asserted (444) only on win32 with node 22 (measured on 22.23.5):
  // node 20.20.2 on Windows clears the read-only flag on the other name, and no other version was measured, so elsewhere the mode is only printed (a fixed expectation there would be a guess).
  it("[d4c-probe] rename onto, unlink and rmSync of a read-only hard-linked name: code, ms, and the outside file's mode and link count", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-d4c-probe-"));
    temps.push(d);
    const modeOf = (p) => (fs.statSync(p).mode & 0o777).toString(8);
    const say = (...a) => console.log("[d4c-probe]", ...a);
    try {
      for (const [n, m] of [["known-0444", 0o444], ["known-0666", 0o666]]) {
        fs.writeFileSync(path.join(d, n), "x");
        fs.chmodSync(path.join(d, n), m);
        say(`known answer: a file set to 0${m.toString(8)} reads back mode ${modeOf(path.join(d, n))} on ${process.platform}`);
      }
      const acts = {
        "renameSync onto": (name, i) => {
          const from = path.join(d, `new-${i}`);
          fs.writeFileSync(from, "NEW");
          fs.renameSync(from, name);
        },
        unlinkSync: (name) => fs.unlinkSync(name),
        "rmSync force": (name) => fs.rmSync(name, { force: true }),
      };
      let i = 0;
      for (const [act, run] of Object.entries(acts)) {
        i++;
        const out = path.join(d, `outside-${i}`);
        const name = path.join(d, `linked-${i}`);
        fs.writeFileSync(out, "OUTSIDE");
        fs.chmodSync(out, 0o444);
        fs.linkSync(out, name);
        expectHardLinked(name, out);
        const before = `mode ${modeOf(out)} nlink ${fs.statSync(out).nlink}`;
        const t0 = performance.now();
        let result = "ok";
        try {
          run(name, i);
        } catch (e) {
          result = String(e?.code);
        }
        const ms = (performance.now() - t0).toFixed(1);
        say(`node ${process.version} libuv ${process.versions.uv} ${process.platform}: ${act} -> ${result} in ${ms} ms; outside file before: ${before}; after: mode ${modeOf(out)} nlink ${fs.statSync(out).nlink}`);
        expect(fs.readFileSync(out, "utf8"), `${act}: the outside file's bytes`).toBe("OUTSIDE");
        if (process.platform === "win32" && Number(process.versions.node.split(".")[0]) === 22 && act !== "renameSync onto") expect(modeOf(out), `${act}: the outside file's mode (measured on node 22.23.5)`).toBe("444");
      }
    } finally {
      // A read-only leftover (a refused delete) must not break the cleanup: these are the test's own files.
      for (const n of fs.readdirSync(d)) {
        try {
          fs.chmodSync(path.join(d, n), 0o666);
        } catch {
          /* gone already */
        }
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
// The save's own temporary names (quarantine folder, index copy, its lock, excludes file): a refused delete of them never changes the save's result.
// Windows 22 CI on a1114155: the first save of 5000 files threw ENOTEMPTY out of the `finally` that removed the quarantine folder, and the throw replaced the save's result.
// Labels: ENOTEMPTY below is "copied from the Windows 22 CI red on a1114155, 2026-12-02"; EBUSY and EPERM are "a guess" (never measured for these names). Fakes: fs.rmSync only, limited to the exact name pattern; every other call is the real one.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------
describe("D4c cleanup: a delete of the save's own temporary names that is refused never changes the save's result", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });
  const isQDir = (p) => /[\\/]\.git[\\/]gilb-bridge-q-\d+-[0-9a-f]{8}$/.test(p);
  const isIndex = (p) => /[\\/]\.git[\\/]gilb-bridge-index-\d+-[0-9a-f]{8}$/.test(p);
  const isLock = (p) => /[\\/]\.git[\\/]gilb-bridge-index-\d+-[0-9a-f]{8}\.lock$/.test(p);
  const isExcludes = (p) => /[\\/]excludes-\d+-[0-9a-f]{12}$/.test(p);
  /** Every rmSync of a path that `match` names throws `code` (the first `times` of them); the others are the real one. */
  const refuseRm = (match, code, times = Infinity) => {
    const real = fs.rmSync;
    let n = 0;
    return vi.spyOn(fs, "rmSync").mockImplementation((p, o) => {
      if (match(String(p)) && n < times) {
        n++;
        throw Object.assign(new Error(`${code}: fake refusal, rm '${p}'`), { code });
      }
      return real(p, o);
    });
  };
  const run = (t, extra = {}) => saveTurnToGit({ folder: t.proj, summary: "cleanup", turnId: `t${Math.random()}`, env: process.env, privateDir: t.priv, cleanupWait: async () => {}, ...extra });
  const head = (t) => gitIn(t.proj, ["rev-parse", "HEAD"]);
  const mineLeft = (t) => fs.readdirSync(path.join(t.proj, ".git")).filter((n) => /^gilb-bridge-(q|index)-/.test(n));
  const dropLeftovers = (t) => {
    for (const n of mineLeft(t)) fs.rmSync(path.join(t.proj, ".git", n), { recursive: true, force: true });
  };
  /** A refusal that has a quarantine folder: another git moves the branch after the bridge checked it and before it takes the ref lock. */
  const moveBranch = (t) => () => {
    fs.writeFileSync(path.join(t.proj, "other.txt"), "other\n");
    gitIn(t.proj, ["add", "other.txt"]);
    gitIn(t.proj, ["commit", "-q", "-m", "other"]);
  };
  const MOVED = "Another git moved the branch while the bridge saved, so nothing was saved this time.";

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: the ok result of a save whose quarantine folder cannot be removed (ENOTEMPTY, every time) reaches the caller unchanged: the commit is made and the branch moved. Old code: "The save failed: ENOTEMPTY".
  it("ENOTEMPTY on the quarantine folder every time: the ok result reaches the caller, the commit is made, the branch moved, and the log names the folder without its path", async () => {
    const t = await primed();
    const waits = [];
    const lines = [];
    const rm = refuseRm(isQDir, "ENOTEMPTY");
    const r = await run(t, { cleanupWait: async (ms) => void waits.push(ms), log: (l) => void lines.push(l) });
    rm.mockRestore();
    expect(r.ok, r.ok ? "" : r.reason).toBe(true);
    expect(r.commit).toBeTruthy();
    expect(head(t)).toBe(r.commit);
    expect(r.commit).not.toBe(t.P);
    expect(waits, "awaited waits, one budget").toEqual([100, 200, 400, 800]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/gilb-bridge-q-\d+-[0-9a-f]{8} \(ENOTEMPTY\)/);
    expect(lines[0], "no full path in the log").not.toContain(t.d);
    expect(mineLeft(t).filter((n) => n.startsWith("gilb-bridge-q-"))).toHaveLength(1);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: a refusal's reason reaches the caller unchanged when the quarantine folder cannot be removed (ENOTEMPTY, every time). The same refusal without the fake is the baseline.
  it("ENOTEMPTY on the quarantine folder every time: a refusal's reason reaches the caller word for word", async () => {
    const base = await primed();
    const r0 = await run(base, { beforeRefWrite: moveBranch(base) });
    expect(r0).toEqual({ ok: false, reason: MOVED });
    const t = await primed();
    const rm = refuseRm(isQDir, "ENOTEMPTY");
    const r = await run(t, { beforeRefWrite: moveBranch(t) });
    rm.mockRestore();
    expect(r).toEqual({ ok: false, reason: MOVED });
    expect(mineLeft(t).filter((n) => n.startsWith("gilb-bridge-q-"))).toHaveLength(1);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: ENOTEMPTY on the first three tries, then the delete works: the same ok result, the folder is gone, after two awaited waits and three tries. (The first try is the one in mid-save.)
  it("ENOTEMPTY three times then works: the same ok result, the folder is gone after waits of 100 and 200 ms", async () => {
    const t = await primed();
    const waits = [];
    const info = {};
    const rm = refuseRm(isQDir, "ENOTEMPTY", 3);
    const r = await run(t, { cleanupWait: async (ms) => void waits.push(ms), onPhase: (n, ms) => { if (n.startsWith("cleanup")) info[n] = ms; } });
    rm.mockRestore();
    expect(r.ok, r.ok ? "" : r.reason).toBe(true);
    expect(head(t)).toBe(r.commit);
    expect(waits).toEqual([100, 200]);
    expect(info["cleanup-tries"]).toBe(3);
    expect(mineLeft(t)).toEqual([]);
  });

  // Spec: Step 1 (automatic local commit) / P.Commit.Coverage: the delete in mid-save (after the objects are adopted, before the ref is written) is refused: the branch still moves, and the repo does not need that folder (fsck --strict in a clean environment: nothing missing, HEAD reads).
  // EBUSY on a delete is a guess (never measured).
  it("the mid-save delete of the quarantine folder is refused (EBUSY, a guess): the branch moves; with the folder removed by the test, fsck --strict finds nothing and HEAD reads", async () => {
    const t = await primed();
    const rm = refuseRm(isQDir, "EBUSY");
    const r = await run(t);
    rm.mockRestore();
    expect(r.ok, r.ok ? "" : r.reason).toBe(true);
    expect(head(t)).toBe(r.commit);
    expect(mineLeft(t).filter((n) => n.startsWith("gilb-bridge-q-"))).toHaveLength(1);
    dropLeftovers(t);
    expect(fsckFindings(t.proj)).toEqual([]);
    expect(gitIn(t.proj, ["cat-file", "-t", "HEAD"])).toBe("commit");
    expect(gitIn(t.proj, ["show", "HEAD:b.txt"])).toBe("beta-2");
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: a leftover quarantine folder of this process (the result of the test above) is removed at the start of the next save, though that save's own cleanup never named it.
  it("a leftover quarantine folder and index copy of this process go at the next save", async () => {
    const t = await primed();
    const rm = refuseRm((p) => isQDir(p) || isIndex(p) || isLock(p), "ENOTEMPTY");
    const r1 = await run(t);
    rm.mockRestore();
    expect(r1.ok, r1.ok ? "" : r1.reason).toBe(true);
    expect(mineLeft(t).length).toBeGreaterThan(0);
    fs.writeFileSync(path.join(t.proj, "b.txt"), "beta-3\n");
    const r2 = await run(t);
    expect(r2.ok, r2.ok ? "" : r2.reason).toBe(true);
    expect(r2.commit).toBeTruthy();
    expect(mineLeft(t)).toEqual([]);
    expect(fsckOk(t.proj)).toBe(true);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: a save that is running keeps its quarantine folder and index copy when another save of the same repo starts: that one removes the stale leftover of this pid and nothing else.
  // (Green on old code only in its last two lines; the first part needs the mid-save delete to be survivable. EBUSY on a delete is a guess.)
  it("a second save in the same repo removes a stale leftover of this pid but not the folder and index copy of the save that is running", async () => {
    const t = await primed();
    const gd = path.join(t.proj, ".git");
    const stale = path.join(gd, `gilb-bridge-q-${process.pid}-deadbeef`);
    fs.mkdirSync(stale);
    fs.writeFileSync(path.join(stale, "x"), "stale");
    let failing = true;
    const real = fs.rmSync;
    vi.spyOn(fs, "rmSync").mockImplementation((p, o) => {
      if (failing && isQDir(String(p)) && String(p) !== stale) throw Object.assign(new Error(`EBUSY: fake refusal, rm '${p}'`), { code: "EBUSY" });
      return real(p, o);
    });
    let release;
    const gate = new Promise((r) => (release = r));
    let aHeld;
    const reached = new Promise((r) => (aHeld = r));
    const a = run(t, { beforeRefWrite: async () => { failing = false; aHeld(true); await gate; } });
    const first = await Promise.race([reached, a.then(() => "A ended before it was held")]);
    expect(first, "A is held with its quarantine folder still there").toBe(true);
    const aNames = mineLeft(t);
    expect(aNames.filter((n) => n.startsWith("gilb-bridge-q-") && !n.includes("deadbeef"))).toHaveLength(1);
    expect(aNames.some((n) => n.startsWith("gilb-bridge-index-"))).toBe(true);
    let seen = null;
    const b = await run(t, { summary: "B", beforeRefWrite: () => { seen = { stale: fs.existsSync(stale), names: mineLeft(t) }; } });
    expect(b.ok, b.ok ? "" : b.reason).toBe(true);
    release();
    const ra = await a; // A finds the branch moved by B: a refusal, never a throw
    expect(ra.ok).toBe(false);
    expect(seen.stale, "the stale leftover was removed by the second save").toBe(false);
    for (const n of aNames.filter((x) => !x.includes("deadbeef"))) expect(seen.names, `${n} was still there while A ran`).toContain(n);
    expect(mineLeft(t)).toEqual([]);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: a symbolic link with a matching name and this pid in .git is never followed and never removed by the leftover rule; its targets are untouched.
  // scanGitDir refuses a link anywhere in .git, so the save is refused: that refusal is asserted (and the same on old code: the own-pid rule never touched such names).
  it("a symbolic link named like a quarantine folder or index copy of this pid: never followed, targets untouched, the save refused for the link", { skip: skipSymlink }, async () => {
    const t = await primed();
    const gd = path.join(t.proj, ".git");
    const dirTarget = path.join(t.out, "target-dir");
    fs.mkdirSync(dirTarget);
    fs.writeFileSync(path.join(dirTarget, "keep.txt"), "KEEP");
    const fileTarget = path.join(t.out, "target-file");
    fs.writeFileSync(fileTarget, "KEEP-FILE");
    const qLink = path.join(gd, `gilb-bridge-q-${process.pid}-0badf00d`);
    const iLink = path.join(gd, `gilb-bridge-index-${process.pid}-0badf00d`);
    fs.symlinkSync(dirTarget, qLink, "dir");
    fs.symlinkSync(fileTarget, iLink);
    const r = await run(t);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/The repo has a link at \.git\/gilb-bridge-(q|index)-/);
    expect(fs.readFileSync(path.join(dirTarget, "keep.txt"), "utf8")).toBe("KEEP");
    expect(fs.readFileSync(fileTarget, "utf8")).toBe("KEEP-FILE");
    expect(fs.lstatSync(qLink).isSymbolicLink()).toBe(true);
    expect(fs.lstatSync(iLink).isSymbolicLink()).toBe(true);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: the scan after the ref write skips only the CONTENT of this save's live quarantine folder, not the name: a link planted at that name during the save is refused, never followed.
  // The folder's delete is faked as refused (EBUSY, a guess) so the name is still there for the hook, which swaps it for a link to a folder outside.
  it("a symbolic link planted at the live quarantine folder's name during the save: refused for the link, the target untouched", { skip: skipSymlink }, async () => {
    const t = await primed();
    const gd = path.join(t.proj, ".git");
    const target = path.join(t.out, "target-dir");
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, "keep.txt"), "KEEP");
    const realRm = fs.rmSync;
    const rm = refuseRm(isQDir, "EBUSY");
    const plant = () => {
      const name = fs.readdirSync(gd).find((n) => /^gilb-bridge-q-\d+-[0-9a-f]{8}$/.test(n));
      expect(name, "the live folder is still there").toBeTruthy();
      realRm(path.join(gd, name), { recursive: true, force: true });
      fs.symlinkSync(target, path.join(gd, name), "dir");
    };
    const r = await run(t, { beforeRefWrite: plant });
    rm.mockRestore();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/The repo changed while the bridge saved.*link/);
    expect(fs.readFileSync(path.join(target, "keep.txt"), "utf8")).toBe("KEEP");
    expect(fs.readdirSync(target)).toEqual(["keep.txt"]);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: after the ref lock is linked, the delete of its temp file is part of the work: while that file exists the lock, and then the branch file, has link count 2 and every later save is refused. A refusal to delete it (EBUSY every time, a guess) fails this save with the branch not moved and no lock left; the next save is clean.
  it("the ref write's temp file cannot be deleted (EBUSY every time, a guess): the save fails, no ref lock is left, the branch is not moved; the next save works with a link count of 1", async () => {
    const t = await primed();
    const gd = path.join(t.proj, ".git");
    const rm = refuseRm((p) => /[\\/]\.git[\\/]gilb-bridge-ref-\d+-[0-9a-f]{8}\.tmp$/.test(p), "EBUSY");
    const r = await run(t);
    rm.mockRestore();
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/^The save failed: /);
    expect(head(t)).toBe(t.P);
    expect(fs.existsSync(path.join(gd, "refs", "heads", "main.lock"))).toBe(false);
    const r2 = await run(t);
    expect(r2.ok, r2.ok ? "" : r2.reason).toBe(true);
    expect(head(t)).toBe(r2.commit);
    expect(r2.commit).not.toBe(t.P);
    expect(fsckOk(t.proj)).toBe(true);
    expect(fs.lstatSync(path.join(gd, "refs", "heads", "main")).nlink).toBe(1);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: the same delete refused twice (EBUSY, a guess), then it works: the save is ok, the branch moved, link count 1.
  it("the ref write's temp file delete is refused twice (EBUSY, a guess) then works: ok, the branch moved, link count 1", async () => {
    const t = await primed();
    const rm = refuseRm((p) => /[\\/]\.git[\\/]gilb-bridge-ref-\d+-[0-9a-f]{8}\.tmp$/.test(p), "EBUSY", 2);
    const r = await run(t);
    rm.mockRestore();
    expect(r.ok, r.ok ? "" : r.reason).toBe(true);
    expect(head(t)).toBe(r.commit);
    expect(r.commit).not.toBe(t.P);
    expect(fs.lstatSync(path.join(t.proj, ".git", "refs", "heads", "main")).nlink).toBe(1);
  });

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: a refused delete of the excludes file, of the index copy, or of its .lock does not change the save's result. EPERM on these deletes is a guess (never measured).
  for (const [what, match] of [["excludes file", isExcludes], ["index copy", isIndex], ["index copy's .lock", isLock]]) {
    it(`a refused delete of the ${what} (EPERM, a guess): the ok result is the same, and the log names it without its path`, async () => {
      const t = await primed();
      const lines = [];
      const rm = refuseRm(match, "EPERM");
      const r = await run(t, { log: (l) => void lines.push(l) });
      rm.mockRestore();
      expect(r.ok, r.ok ? "" : r.reason).toBe(true);
      expect(head(t)).toBe(r.commit);
      expect(lines.join("\n")).toMatch(what === "excludes file" ? /excludes-\d+-[0-9a-f]{12} \(EPERM\)/ : what === "index copy" ? /gilb-bridge-index-\d+-[0-9a-f]{8} \(EPERM\)/ : /gilb-bridge-index-\d+-[0-9a-f]{8}\.lock \(EPERM\)/);
      expect(lines.join("\n")).not.toContain(t.d);
      fs.rmSync(path.join(t.d, "priv"), { recursive: true, force: true });
    });
  }

  // Spec: Step 1 (automatic local commit) / P.Rel.NoCorruption: the same for the copies made while a damaged tree is healed (treeCopies): a refused delete (ENOTEMPTY, copied from the Windows 22 CI red) does not replace the heal's result, and the leftovers go at the next save.
  it("healing a forged tree while the temporary folder cannot be removed (ENOTEMPTY): the save still heals and goes on; the leftovers go at the next save", async () => {
    const t = await primed();
    const tree = gitIn(t.proj, ["rev-parse", "HEAD:sub"]);
    fs.chmodSync(objPath(t.proj, tree), 0o644);
    fs.writeFileSync(objPath(t.proj, tree), zlib.deflateSync(Buffer.from("tree 0\0")));
    const rm = refuseRm((p) => isQDir(p) || isIndex(p) || isLock(p), "ENOTEMPTY");
    const r = await run(t);
    rm.mockRestore();
    healedOk(r);
    expect(mineLeft(t).length).toBeGreaterThan(0);
    fs.writeFileSync(path.join(t.proj, "b.txt"), "beta-4\n");
    const r2 = await run(t);
    expect(r2.ok, r2.ok ? "" : r2.reason).toBe(true);
    expect(mineLeft(t)).toEqual([]);
    expect(fsckOk(t.proj)).toBe(true);
  });
});
