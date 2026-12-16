// @vitest-environment node
// Step.WinInProcessPush, PR3: the pack of the in-process push, made by a REAL `git pack-objects --stdout --revs` and spooled to a file.
// Own data: a repo made here (commits with made-up names), no network, no clock. The fake child of the abort and stderr tests is a GUESS of a git that never ends or talks a lot
// (Rule_Code_testing.RuleTestFakePlatform): a real pack-objects of a tiny repo ends in milliseconds, so a stalled one cannot be made from git itself.
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { execFileSync, spawn as realSpawn } from "node:child_process";
import { plainGit } from "../gitTestKit.mjs";
import { removeTestDir } from "../testTeardown.mjs";
import { PUSH_MAX_PACK_BYTES, spoolPack } from "./pack.ts";
import { WinPushWireError } from "./wire.ts";

const win = process.platform === "win32";
const dirs = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await removeTestDir(d).catch(() => {});
});
const tmp = (p) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  dirs.push(d);
  return d;
};
const commit = (repo, name) => {
  fs.writeFileSync(path.join(repo, name), `${name}\n`.repeat(50));
  plainGit(repo, ["add", name]);
  plainGit(repo, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", name]);
  return plainGit(repo, ["rev-parse", "HEAD"]).trim();
};
const rejection = async (p) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
};
/** Two commits in a repo, and the options for spoolPack with a spy on spawn. */
function fixture() {
  const repo = tmp("winpush-pack-repo-");
  plainGit(repo, ["init", "-q", "-b", "main"]);
  const first = commit(repo, "a.txt");
  const second = commit(repo, "b.txt");
  const root = tmp("winpush-pack-root-");
  const calls = [];
  const spawnFn = (bin, args, opts) => {
    calls.push({ bin, args, opts });
    return realSpawn(bin, args, opts);
  };
  const base = { bin: "git", args: ["-c", "gc.auto=0"], env: { PATH: process.env.PATH, HOME: root }, cwd: repo, tmpRoot: root, signal: new AbortController().signal, spawnFn };
  return { repo, first, second, root, calls, base };
}
const spoolDirs = (root) => fs.readdirSync(root).filter((n) => n.startsWith("spool-"));

describe("spoolPack with a real git", () => {
  // Spec: Step.WinInProcessPush — `git pack-objects --stdout --revs` makes the pack; its stdout goes to a file in a fresh private folder; the size is known before any network write.
  it("writes a pack that a fresh repo can unpack, for a new branch (no ^ line, no --thin)", async () => {
    // Wrong reading: the pack is kept in memory, or --thin is always added (a thin pack for an empty remote has no base to complete it).
    const f = fixture();
    const pack = await spoolPack({ ...f.base, newSha: f.second, thin: false });
    try {
      expect(pack.size).toBe(fs.statSync(pack.path).size);
      expect(fs.readFileSync(pack.path).subarray(0, 4).toString()).toBe("PACK");
      expect(path.dirname(path.dirname(pack.path))).toBe(f.root);
      if (!win) expect(fs.statSync(pack.path).mode & 0o777).toBe(0o600);
      const dest = tmp("winpush-pack-dest-");
      plainGit(dest, ["init", "-q", "--bare"]);
      gitIn(dest, ["unpack-objects", "-q"], fs.readFileSync(pack.path));
      expect(plainGit(dest, ["cat-file", "-t", f.second]).trim()).toBe("commit");
    } finally {
      await pack.dispose();
    }
    expect(f.calls).toHaveLength(1);
    expect(f.calls[0].args).toEqual(["-c", "gc.auto=0", "pack-objects", "--stdout", "--revs", "-q"]);
    expect(f.calls[0].opts).toMatchObject({ windowsHide: true, cwd: f.repo });
    expect(f.calls[0].opts.shell).toBeUndefined();
    expect(spoolDirs(f.root)).toEqual([]);
  });
  it("a pack the remote can complete: with a known remote tip and --thin it holds only the new commit, and a repo that has the old one takes it", async () => {
    const f = fixture();
    const full = await spoolPack({ ...f.base, newSha: f.second, thin: false });
    const thin = await spoolPack({ ...f.base, newSha: f.second, oldSha: f.first, thin: true });
    try {
      expect(f.calls[1].args.slice(-5)).toEqual(["pack-objects", "--stdout", "--revs", "-q", "--thin"]);
      expect(thin.size).toBeLessThan(full.size);
      // A bare repo that holds the first commit takes the thin pack and then has the second.
      const dest = tmp("winpush-pack-dest-");
      plainGit(dest, ["init", "-q", "--bare"]);
      plainGit(f.repo, ["push", "-q", dest, `${f.first}:refs/heads/main`]);
      gitIn(dest, ["index-pack", "--stdin", "--fix-thin"], fs.readFileSync(thin.path));
      expect(plainGit(dest, ["cat-file", "-t", f.second]).trim()).toBe("commit");
    } finally {
      await full.dispose();
      await thin.dispose();
    }
  });
  // Spec: Step.WinInProcessPush — the pack is capped (PUSH_MAX_PACK_BYTES = 2 GiB); the cap is injectable. One test at the cap, one a byte past it; past it nothing is kept and the child is ended.
  it("keeps a pack of exactly the cap, and refuses one byte more as too-large with no file left and the child ended", async () => {
    // Wrong reading: the cap is checked with >= (a pack of exactly the cap is refused), or after the whole pack is written.
    const f = fixture();
    const probe = await spoolPack({ ...f.base, newSha: f.second, thin: false });
    const n = probe.size;
    await probe.dispose();
    const at = await spoolPack({ ...f.base, newSha: f.second, thin: false, maxBytes: n });
    expect(at.size).toBe(n);
    await at.dispose();
    const e = await rejection(spoolPack({ ...f.base, newSha: f.second, thin: false, maxBytes: n - 1 }));
    expect([e.code, e.retry]).toEqual(["too-large", false]);
    expect(e.message).toContain(String(n - 1));
    expect(spoolDirs(f.root)).toEqual([]);
    expect(PUSH_MAX_PACK_BYTES).toBe(2147483648);
  });
  // Spec: Step.WinInProcessPush — a failed pack-objects is a loud failure with its exit code, and leaves no file.
  it("fails with the exit code for a commit the repo does not have, and removes the folder", async () => {
    const f = fixture();
    const e = await rejection(spoolPack({ ...f.base, newSha: "1".repeat(40), thin: false }));
    expect([e.code, e.retry]).toEqual(["unknown", false]);
    expect(e.message).toMatch(/^git pack-objects ended with exit \d+/);
    expect(spoolDirs(f.root)).toEqual([]);
  });
  it("fails for a git that cannot be started, naming the error code only", async () => {
    const f = fixture();
    const e = await rejection(spoolPack({ ...f.base, bin: path.join(f.root, "no-such-git"), newSha: f.second, thin: false }));
    expect([e.code, e.message]).toEqual(["unknown", "git could not be started (ENOENT)."]);
    expect(spoolDirs(f.root)).toEqual([]);
  });
  // Spec: Step.WinInProcessPush — Rule_Code_secure-code.Input: an option line, a short id or text with a line break never reaches git's stdin; no process is started.
  it("refuses an option line as the new id and a CR in the old id before any process starts", async () => {
    // Wrong reading: the ids are joined into the stdin text unchecked, and "--all" packs every ref of the repo.
    const f = fixture();
    for (const [newSha, oldSha] of [["--all", undefined], [f.second, "--all"], [f.second, `${f.first}\r`], [`${f.second}\n--all`, undefined], [f.second.toUpperCase(), undefined]]) {
      const e = await rejection(spoolPack({ ...f.base, newSha, oldSha, thin: false }));
      expect(e).toBeInstanceOf(WinPushWireError);
    }
    expect(f.calls).toHaveLength(0);
    expect(spoolDirs(f.root)).toEqual([]);
  });
  it("dispose removes the folder and may be called twice", async () => {
    const f = fixture();
    const pack = await spoolPack({ ...f.base, newSha: f.second, thin: false });
    expect(spoolDirs(f.root)).toHaveLength(1);
    await pack.dispose();
    await pack.dispose();
    expect(spoolDirs(f.root)).toEqual([]);
  });
});

/** Runs git with `input` on stdin (a test's own reader; plainGit takes no input). */
function gitIn(cwd, args, input) {
  return execFileSync("git", ["-c", "core.fsmonitor=false", "-c", "gc.auto=0", ...args], { cwd, input, env: { PATH: process.env.PATH, HOME: os.tmpdir(), GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C" } });
}

describe("spoolPack with a fake child (a GUESS of a git that never ends, or talks a lot)", () => {
  const fakeSpawn = (script) => () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.killed = false;
    child.kill = () => {
      child.killed = true;
      child.stdout.destroy();
      child.emit("close", null);
    };
    queueMicrotask(() => script(child));
    return child;
  };
  // Spec: Step.WinInProcessPush — one signal ends the pack-objects child and removes the temp file.
  it("an abort while git runs kills the child, rejects as stopped and removes the folder; an aborted signal starts nothing", async () => {
    // Wrong reading: the abort is only honoured between steps, so a stalled git holds the push until its own timeout.
    const f = fixture();
    let child;
    const ac = new AbortController();
    const p = rejection(spoolPack({ ...f.base, newSha: f.second, thin: false, signal: ac.signal, spawnFn: fakeSpawn((c) => { child = c; c.stdout.write(Buffer.from("PACK")); }) }));
    await new Promise((r) => setTimeout(r, 50));
    ac.abort();
    const e = await p;
    expect([e.code, e.retry, e.stopped]).toEqual(["network", true, true]);
    expect(child.killed).toBe(true);
    expect(spoolDirs(f.root)).toEqual([]);
    const pre = new AbortController();
    pre.abort();
    let started = 0;
    const e2 = await rejection(spoolPack({ ...f.base, newSha: f.second, thin: false, signal: pre.signal, spawnFn: fakeSpawn(() => { started++; }) }));
    expect(e2.stopped).toBe(true);
    expect(started).toBe(0);
    expect(spoolDirs(f.root)).toEqual([]);
  });
  it("keeps at most a few KB of stderr in the failure text", async () => {
    const f = fixture();
    const e = await rejection(spoolPack({ ...f.base, newSha: f.second, thin: false, spawnFn: fakeSpawn((c) => { c.stderr.write("x".repeat(100_000)); c.stdout.end(); c.emit("close", 128); }) }));
    expect(e.message.length).toBeLessThan(400);
    expect(e.message).toContain("exit 128");
  });
  it("registers each child in `children` while it runs and removes it after", async () => {
    const f = fixture();
    const added = [];
    const children = new (class extends Set { add(c) { added.push(c); return super.add(c); } })();
    const pack = await spoolPack({ ...f.base, newSha: f.second, thin: false, children });
    await pack.dispose();
    expect(added).toHaveLength(1);
    expect(children.size).toBe(0);
  });
});
