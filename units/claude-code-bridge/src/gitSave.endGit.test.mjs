// @vitest-environment node
// Windows: the save ends git's whole process tree and never goes on, cleans up or removes a lock while that git may still run.
// Spec: P.Rel.NoCorruption (nothing of a save may touch the repo while its git can still write there) and P.Commit.Coverage
// (a git that was killed for its time limit leaves no half-saved state that a later save would take for a good one).
//
// MEASURED (real Windows 22 CI, head 8417d0de, 2026-12-03): the first save of 5 000 files had its `git add --all` killed at 120 006 ms
// (SIGTERM); `where git` listed C:\Program Files\Git\bin\git.exe first; afterwards the repo folder could not be deleted (EBUSY).
// MEASURED earlier (comment at the bridge's close()): taskkill answers in about 100 ms on GitHub's Windows runner.
// A GUESS, not measured on a live Windows: that bin\git.exe is only a starter (kill it and the real git keeps running), the exit codes of
// taskkill, and that a git that outlives a starter kill keeps its pipes open (so execFile's callback never comes). Every fake below that
// stands for one of these says so. Nothing here starts a real Windows tool: git is the real git of this machine, started with
// platform:"win32" so the Windows branches run; only the git that must hang, and taskkill, are fakes.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { execFile as realExecFile, spawn as realSpawn, spawnSync } from "node:child_process";
import * as B from "../bridge/bridge.mjs";

const temps = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const t of temps.splice(0)) fs.rmSync(t, { recursive: true, force: true });
});

let turn = 0;
function sandbox() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-endgit-")));
  temps.push(dir);
  const folder = path.join(dir, "proj");
  const priv = path.join(dir, "priv");
  fs.mkdirSync(folder);
  return {
    dir,
    folder,
    priv,
    git: path.join(folder, ".git"),
    w: (name, text) => fs.writeFileSync(path.join(folder, name), text),
    save: (o = {}) => B.saveTurnToGit({ folder, summary: "s", turnId: `t${++turn}`, env: process.env, privateDir: priv, ...o }),
  };
}

const empty = Buffer.alloc(0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * What the fakes write down and what they do. `taskkillOk:false` stands for taskkill failing (a GUESS at its failure: an error object).
 * `dieAfterMs`: how long after a good taskkill the git really exits (a GUESS: on a real runner taskkill returns when the tree is dead).
 */
function world({ taskkillOk = true, dieAfterMs = 0, direct = true, endStepMs = 150, rehashMaxMs } = {}) {
  const w = { log: [], logs: [], calls: [], children: new Map(), diedAt: undefined };
  /** A git process. Its kill() does NOT end it: a GUESS at a starter that is killed while the real git lives on. */
  w.fake = (pid) => {
    const c = new EventEmitter();
    Object.assign(c, { pid, exitCode: null, signalCode: null, killed: false });
    c.stdin = Object.assign(new EventEmitter(), { end() {} });
    c.stdout = Object.assign(new EventEmitter(), { pause() {}, resume() {} });
    c.stderr = new EventEmitter();
    c.kill = vi.fn(() => {
      w.log.push("kill");
      c.killed = true;
      return true;
    });
    c.finish = (code = 1) => {
      if (c.exitCode !== null) return;
      w.diedAt = Date.now();
      c.exitCode = code;
      c.emit("exit", code, null);
      c.emit("close", code, null);
    };
    w.children.set(pid, c);
    return c;
  };
  w.taskkill = (file, args, _opts, cb) => {
    w.log.push(`${path.win32.basename(file)} ${args.join(" ")}`);
    const c = w.children.get(Number(args[1]));
    if (!taskkillOk) return void queueMicrotask(() => cb(new Error("ERROR: the process could not be terminated")));
    if (dieAfterMs > 0) setTimeout(() => c?.finish(1), dieAfterMs);
    queueMicrotask(() => {
      if (dieAfterMs === 0) c?.finish(1);
      cb(null);
    });
  };
  w.seams = (extra = {}) => ({ direct, taskkill: w.taskkill, endStepMs, ...(rehashMaxMs ? { rehashMaxMs } : {}), ...extra });
  /** The call back execFile gives when the process has closed. */
  w.callBackOnClose = (c, cb) =>
    c.once("close", (code) => cb(code === 0 ? null : Object.assign(new Error("Command failed"), { code }), empty, empty));
  return w;
}

/** execFile that runs the real git, except for the call `hang` names, which gets a fake that never ends by itself. */
function execWith(w, hang, pid, onHang) {
  return (file, args, opts, cb) => {
    w.calls.push({ args, opts });
    if (!hang(args)) return realExecFile(file, args, opts, cb);
    const c = w.fake(pid);
    onHang?.(c, cb, args);
    return c;
  };
}
const isAdd = (args) => args.includes("add");

/** The folder's first save, the `add` of which hangs until the bridge ends it. */
async function hungAdd(o = {}) {
  const { timeoutMs = 1500, onHang, extra, ...wo } = o;
  const s = sandbox();
  s.w("a.txt", "a");
  const w = world(wo);
  const done = [];
  const hang = onHang ?? ((c, cb) => w.callBackOnClose(c, cb));
  const r = await s.save({
    platform: "win32",
    timeoutMs,
    log: (l) => w.logs.push(l),
    onGitDone: (args, d) => done.push([args, d]),
    testWin: w.seams({ execFile: execWith(w, isAdd, 4242, (c, cb) => {
      // The leftovers of a git that was running against the quarantine: its index lock (named like the one git takes).
      const q = fs.readdirSync(s.git).find((n) => n.startsWith("gilb-bridge-q-"));
      if (q) fs.writeFileSync(path.join(s.git, q.replace("-q-", "-index-") + ".lock"), "");
      hang(c, cb);
    }), ...extra }),
  });
  const left = fs.existsSync(s.git) ? fs.readdirSync(s.git).filter((n) => /^gilb-bridge-(q|index)-/.test(n)) : [];
  return { s, w, r, done, left };
}

const killLine = (pid) => `taskkill.exe /PID ${pid} /T /F`;

describe("a. every place that ends a git: taskkill of the tree first, with the right pid, before any child.kill()", () => {
  // Each driver runs one place with a live fake git and returns the world once that place has finished.
  const rows = [
    ["run: the time limit of one git call", 4242, async (o) => (await hungAdd({ ...o, timeoutMs: 1000 })).w],
    ["the streaming cat-file (verifyIds)", 4243, async (o) => {
      const s = sandbox();
      s.w("a.txt", "a");
      const w = world(o);
      let clock = 0;
      await s.save({
        platform: "win32",
        now: () => clock,
        // The save's own clock jumps, so what is left of the whole save when the streaming read starts is 1.5 s (it may use all of it).
        onGitRun: (args) => {
          if (args.includes("write-tree")) clock += 298_500;
        },
        testWin: w.seams({
          spawn: (file, args, opts) => {
            if (!args.includes("cat-file")) return realSpawn(file, args, opts);
            return w.fake(4243);
          },
        }),
      });
      return w;
    }],
    ["endGit before the objects move (a git of this save that has called back but not closed; the early call back is a GUESS: execFile calls back only after close)", 4244, async (o) => {
      const s = sandbox();
      s.w("a.txt", "a");
      const w = world(o);
      // write-tree gives its real result to the save, while the process the save tracks for it is a fake that does not close.
      const exec = (file, args, opts, cb) => {
        if (!args.includes("write-tree")) return realExecFile(file, args, opts, cb);
        const c = w.fake(4244);
        realExecFile(file, args, opts, cb);
        return c;
      };
      await s.save({ platform: "win32", rehash: false, testWin: w.seams({ execFile: exec }) });
      return w;
    }],
    ["endOwnGit in the cleanup (a git of this save still alive when the save ends; the early call back is a GUESS: execFile calls back only after close)", 4242, async (o) => {
      const { w } = await hungAdd({ ...o, onHang: (_c, cb) => queueMicrotask(() => cb(Object.assign(new Error("Command failed"), { code: 1 }), empty, empty)) });
      return w;
    }],
    ["the bridge's close", 4246, async (o) => {
      const w = world(o);
      await B.endGitChildren(new Set([w.fake(4246)]), { platform: "win32", env: process.env, taskkill: w.taskkill, waitMs: 150 });
      return w;
    }],
    ["the re-hash: its time cap", 4247, async (o) => {
      const s = sandbox();
      s.w("a.txt", "a");
      const w = world({ ...o, rehashMaxMs: 100 });
      const r = await s.save({ platform: "win32", children: new Set(), rehash: true, rehashIdleMs: 3_600_000, testWin: w.seams({ spawn: rehashSpawn(w, 4247) }) });
      expect(r.ok).toBe(true);
      await Promise.race([B.rehashNow(s.git), sleep(700)]);
      await B.cancelRehash(s.git);
      return w;
    }],
    ["the re-hash: cancel by the next save", 4248, async (o) => {
      const s = sandbox();
      s.w("a.txt", "a");
      const w = world(o);
      const r = await s.save({ platform: "win32", children: new Set(), rehash: true, rehashIdleMs: 3_600_000, testWin: w.seams({ spawn: rehashSpawn(w, 4248) }) });
      expect(r.ok).toBe(true);
      void B.rehashNow(s.git);
      await sleep(100);
      await B.cancelRehash(s.git);
      return w;
    }],
  ];

  it.each(rows.flatMap(([name, pid, drive]) => [[name, true, drive, pid], [name, false, drive, pid]]))(
    "%s (taskkill works: %s)",
    async (_name, taskkillOk, drive, pid) => {
      const w = await drive({ taskkillOk });
      expect(w.log[0]).toBe(killLine(pid));
      // kill() only after a failed taskkill, never before it
      if (taskkillOk) expect(w.log).not.toContain("kill");
      else expect(w.log.slice(0, 2)).toEqual([killLine(pid), "kill"]);
    },
    30_000,
  );
});

/** A spawn that runs the real git, except the re-hash's first call, which gets a git that does not end by itself. */
function rehashSpawn(w, pid) {
  return (file, args, opts) => (args.includes("--no-walk=unsorted") ? w.fake(pid) : realSpawn(file, args, opts));
}

describe("a2. two callers at once on one child share one ending", () => {
  it("taskkill runs once, and both get the same answer", async () => {
    const w = world({ dieAfterMs: 50 });
    const c = w.fake(4250);
    const o = { platform: "win32", env: process.env, taskkill: w.taskkill, waitMs: 2000 };
    const [x, y] = await Promise.all([B.endGitTree(c, o), B.endGitTree(c, o)]);
    expect(w.log).toEqual([killLine(4250)]);
    expect(x).toBe(y);
  });

  it("a child that exited because an ending of it was not proven stays not proven (the starter's exit proves nothing)", async () => {
    const w = world({ taskkillOk: false });
    const c = w.fake(4251);
    const o = { platform: "win32", env: process.env, taskkill: w.taskkill, waitMs: 50 };
    expect(await B.endGitTree(c, o)).toBe("notProven");
    c.finish(1); // the starter dies later, the real git behind it is not known to
    expect(await B.endGitTree(c, o)).toBe("notProven");
    expect(w.log).toEqual([killLine(4251), "kill"]);
  });

  it("a child that has exited on its own: nothing is called, and it is gone", async () => {
    const w = world({});
    const c = w.fake(4252);
    c.finish(0);
    expect(await B.endGitTree(c, { platform: "win32", env: process.env, taskkill: w.taskkill })).toBe("gone");
    expect(w.log).toEqual([]);
  });

  it("off win32 it is what the bridge always did: SIGTERM, a wait, and always gone", async () => {
    const w = world({});
    const c = w.fake(4253);
    expect(await B.endGitTree(c, { platform: "linux", waitMs: 30 })).toBe("gone");
    expect(c.kill).toHaveBeenCalledWith("SIGTERM");
    expect(w.log).toEqual(["kill"]);
  });
});

describe("b. the save does not return before git has exited", () => {
  it("taskkill answers at once, git exits 300 ms later: the refusal comes after the exit, and says it was stopped", async () => {
    const { r, w, done, left } = await hungAdd({ dieAfterMs: 300, endStepMs: 3000 });
    const returnedAt = Date.now();
    expect(w.diedAt, "git exited").toBeDefined();
    expect(returnedAt).toBeGreaterThanOrEqual(w.diedAt);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/^git took longer than \d+ s and was stopped, so nothing was saved\.$/);
    expect(w.log).toEqual([killLine(4242)]);
    // onGitDone still tells the call was ended by the limit
    expect(done.find(([a]) => isAdd(a))[1].killed).toBe(true);
    // gone: the quarantine and its lock are cleaned
    expect(left).toEqual([]);
  }, 20_000);
});

describe("c. taskkill fails, or git never exits: notProven", () => {
  it("taskkill fails: child.kill() is tried after it; git does not exit in the wait: the refusal says git may still be running, the quarantine and the lock stay, and it is told to the log", async () => {
    const { r, w, left, s } = await hungAdd({ taskkillOk: false, endStepMs: 150 });
    expect(w.log).toEqual([killLine(4242), "kill"]);
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("git took longer than 2 s and may still be running, so nothing was saved.");
    expect(left.some((n) => n.startsWith("gilb-bridge-q-"))).toBe(true);
    expect(left.some((n) => n.endsWith(".lock"))).toBe(true);
    expect(w.logs.join("\n")).toMatch(/may still be running/);
    expect(w.logs.join("\n")).not.toContain(s.dir);
    // the call record stays: a later save needs it to know what was running
    expect(fs.readdirSync(path.join(s.priv, "calls")).filter((n) => n.endsWith(".json")).length).toBe(1);
  }, 20_000);

  it("taskkill works and git exits, but the git is not a direct one (the pid may be a starter): not proven, the leftovers stay", async () => {
    const { r, left } = await hungAdd({ direct: false, dieAfterMs: 0 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/may still be running/);
    expect(left.some((n) => n.startsWith("gilb-bridge-q-"))).toBe(true);
  }, 20_000);

  it("what a later save of the SAME folder does (ruling R2): it is refused with the message, changes nothing, and logs the pid and the command but no path; another folder is saved as usual", async () => {
    const first = await hungAdd({ taskkillOk: false, endStepMs: 100 });
    const { s, left } = first;
    expect(left.length).toBeGreaterThan(0);
    const lines = [];
    const again = await s.save({ platform: "win32", log: (l) => lines.push(l), testWin: world({}).seams() });
    expect(again.ok).toBe(false);
    expect(again.reason).toBe("git may still be running in this project, so nothing was saved this time. It will try again at the next turn.");
    for (const n of left) expect(fs.existsSync(path.join(s.git, n)), n).toBe(true);
    expect(lines.join("\n")).toMatch(/pid 4242, add/);
    expect(lines.join("\n")).not.toContain(s.dir);
    const other = sandbox();
    other.w("b.txt", "b");
    const ok = await other.save({ platform: "win32", testWin: world({}).seams() });
    expect(ok.ok && ok.commit).toBeTruthy();
  }, 30_000);
});

describe("d. git exits 0 just before the limit: success, taskkill is not called", () => {
  it("git has exited when the timer fires, its call back comes later", async () => {
    const { r, w } = await hungAdd({
      timeoutMs: 1500,
      onHang: (c, cb) => {
        setTimeout(() => {
          c.exitCode = 0;
          c.emit("exit", 0, null);
        }, 1400);
        setTimeout(() => {
          c.emit("close", 0, null);
          cb(null, empty, empty);
        }, 1600);
      },
    });
    expect(r.ok).toBe(true);
    expect(w.log).toEqual([]);
  }, 20_000);
});

describe("e. the real git behind the starter (win32 only, no gitBin given)", () => {
  const ROOT = "C:\\Program Files\\Git";
  const FOLDER = "C:\\work\\proj";
  const PRIV = "C:\\Users\\p\\bridge\\git-private";
  const START = "git";
  /** Answers like Git for Windows (FROM MEMORY, not measured here): `git --exec-path` prints forward slashes. */
  function fakeExec({ starter, direct = {}, seen = [] }) {
    return (file, args, opts, cb) => {
      seen.push({ file, args, opts });
      const key = args.join(" ");
      const table = file === START ? starter : direct[file] ?? starter;
      const out = table[key];
      queueMicrotask(() => (out === undefined ? cb(Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }), "", "") : cb(null, `${out}\n`, "")));
    };
  }
  const answers = (execPath, version = "git version 2.50.1.windows.1") => ({ "--exec-path": execPath, "--version": version });
  const resolve = (o) =>
    B.resolveRealGit({ env: { Path: "C:\\x", GIT_EXEC_PATH: "C:\\nowhere", git_exec_path: "C:\\nowhere2" }, privateDir: PRIV, folder: FOLDER, isFile: () => true, ...o });

  it("mingw64: <prefix>\\bin\\git.exe, direct", async () => {
    const a = answers("C:/Program Files/Git/mingw64/libexec/git-core");
    const r = await resolve({ execFile: fakeExec({ starter: a }) });
    expect(r).toEqual({ bin: `${ROOT}\\mingw64\\bin\\git.exe`, direct: true });
  });

  it("ucrt64: the same, with no hardcoded prefix name", async () => {
    const a = answers("C:/Program Files/Git/ucrt64/libexec/git-core");
    const r = await resolve({ execFile: fakeExec({ starter: a }) });
    expect(r).toEqual({ bin: `${ROOT}\\ucrt64\\bin\\git.exe`, direct: true });
  });

  it("a shim in front (scoop style, a GUESS at how it answers): the real exe behind it is taken, not the shim", async () => {
    const a = answers("C:/Users/p/scoop/apps/git/current/mingw64/libexec/git-core");
    const r = await resolve({ execFile: fakeExec({ starter: a }) });
    expect(r).toEqual({ bin: "C:\\Users\\p\\scoop\\apps\\git\\current\\mingw64\\bin\\git.exe", direct: true });
  });

  it("the starter runs in the bridge's private folder, with every GIT_EXEC_PATH (any case) removed from the environment", async () => {
    const seen = [];
    await resolve({ execFile: fakeExec({ starter: answers("C:/Program Files/Git/mingw64/libexec/git-core"), seen }) });
    const first = seen[0];
    expect(first.file).toBe(START);
    expect(first.opts.cwd).toBe(PRIV);
    expect(Object.keys(first.opts.env).filter((k) => /^git_exec_path$/i.test(k))).toEqual([]);
    expect(first.opts.env.Path).toBe("C:\\x");
  });

  it.each([
    ["a POSIX path", "/usr/lib/git-core"],
    ["a UNC path (forward slashes)", "//server/share/Git/mingw64/libexec/git-core"],
    ["a UNC path (backslashes)", "\\\\server\\share\\Git\\mingw64\\libexec\\git-core"],
    ["a relative path", "mingw64/libexec/git-core"],
    ["a path that does not end in libexec\\git-core", "C:/Program Files/Git/mingw64/lib/git"],
    ["a path inside the repo folder", "C:/work/proj/tools/git/mingw64/libexec/git-core"],
    ["a path inside the bridge's private folder", "C:/Users/p/bridge/git-private/git/mingw64/libexec/git-core"],
  ])("refused: %s", async (_n, execPath) => {
    const r = await resolve({ execFile: fakeExec({ starter: answers(execPath) }) });
    expect(r).toBeNull();
  });

  it("refused: the file is missing", async () => {
    const r = await resolve({ isFile: () => false, execFile: fakeExec({ starter: answers("C:/Program Files/Git/mingw64/libexec/git-core") }) });
    expect(r).toBeNull();
  });

  it("refused: the exe gives another --version than the starter", async () => {
    const bin = `${ROOT}\\mingw64\\bin\\git.exe`;
    const r = await resolve({
      execFile: fakeExec({ starter: answers("C:/Program Files/Git/mingw64/libexec/git-core"), direct: { [bin]: answers("C:/Program Files/Git/mingw64/libexec/git-core", "git version 2.30.0.windows.1") } }),
    });
    expect(r).toBeNull();
  });

  it("refused: the exe gives another --exec-path than the starter", async () => {
    const bin = `${ROOT}\\mingw64\\bin\\git.exe`;
    const r = await resolve({
      execFile: fakeExec({ starter: answers("C:/Program Files/Git/mingw64/libexec/git-core"), direct: { [bin]: answers("C:/Elsewhere/mingw64/libexec/git-core") } }),
    });
    expect(r).toBeNull();
  });

  it("refused: the starter does not answer at all", async () => {
    const r = await resolve({ execFile: fakeExec({ starter: {} }) });
    expect(r).toBeNull();
  });
});

describe("f. on win32 a recorded pid proves git is gone only if its record says directGit: true", () => {
  const deadPid = () => spawnSync(process.execPath, ["-e", "0"]).pid;
  const X = "1".repeat(40);
  async function primed() {
    const s = sandbox();
    s.w("a.txt", "a");
    expect((await s.save()).ok).toBe(true);
    s.w("b.txt", "b");
    return s;
  }
  const plant = (s, rec) => {
    fs.mkdirSync(path.join(s.priv, "calls"), { recursive: true });
    const file = path.join(s.priv, "calls", `${crypto.createHash("sha256").update(s.git).digest("hex").slice(0, 32)}.json`);
    fs.writeFileSync(file, JSON.stringify({ gitDir: s.git, lockRel: "refs/heads/main.lock", start: Date.now() - 1000, limit: 20_000, expect: X, ...rec }));
  };

  it.each([
    ["win32, no directGit", "win32", {}, false],
    ["win32, directGit false", "win32", { directGit: false }, false],
    ["win32, directGit true", "win32", { directGit: true }, true],
    ["the default platform: removed unless it is win32 (macOS and Linux behave as before)", undefined, {}, process.platform !== "win32"],
  ])("%s: the ref lock is removed: %s", async (_n, platform, extra, removed) => {
    const s = await primed();
    const lock = path.join(s.git, "refs", "heads", "main.lock");
    fs.writeFileSync(lock, `${X}\n`);
    plant(s, { pid: deadPid(), ...extra });
    const r = await s.save({ ...(platform ? { platform } : {}), testWin: world({}).seams() });
    expect(fs.existsSync(lock)).toBe(!removed);
    if (removed) expect(r.ok && r.recovered).toEqual(["refs/heads/main.lock"]);
    else expect(r.ok).toBe(false);
  }, 30_000);

  it("a call record is written with directGit: true for a direct git, and without it for a git that may be a starter", async () => {
    for (const direct of [true, false]) {
      const { s } = await hungAdd({ direct, taskkillOk: false, endStepMs: 50 });
      const dir = path.join(s.priv, "calls");
      const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith(".json")) : [];
      expect(names.length, "a call record was left").toBe(1);
      const rec = JSON.parse(fs.readFileSync(path.join(dir, names[0]), "utf8"));
      if (direct) expect(rec.directGit).toBe(true);
      else expect("directGit" in rec).toBe(false);
    }
  }, 30_000);

  it("the bridge's own ref-write record holds the bridge's own pid, a true proof, so it says directGit: true (even with no real git resolved)", async () => {
    const s = sandbox();
    s.w("a.txt", "a");
    const seen = [];
    const orig = fs.renameSync;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      try {
        const j = JSON.parse(fs.readFileSync(from, "utf8"));
        if (j && typeof j.expect === "string") seen.push(j);
      } catch {
        /* not a record */
      }
      return orig(from, to);
    });
    const r = await s.save({ platform: "win32", testWin: world({ direct: false }).seams() });
    expect(r.ok).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    for (const j of seen) {
      expect(j.pid).toBe(process.pid);
      expect(j.directGit).toBe(true);
    }
  }, 30_000);
});

describe("g. -c core.fsyncMethod=batch: win32, the first save, `git add --all` only, in the started command line only", () => {
  const BATCH = "core.fsyncMethod=batch";
  // `hooked` is what onGitRun, onLimit and the call record see (many tests, on real Windows too, read args[0] === "add" there); `started` is what execFile was given.
  async function runs(o) {
    const s = sandbox();
    const hooked = [];
    const started = [];
    const exec = (file, args, opts, cb) => {
      started.push([...args]);
      return realExecFile(file, args, opts, cb);
    };
    const save = async (name) => {
      s.w(name, name);
      hooked.length = 0;
      started.length = 0;
      await s.save({ ...o, onGitRun: (args) => hooked.push([...args]), testWin: { ...o.testWin, execFile: exec } });
      return { hooked: [...hooked], started: [...started] };
    };
    const first = await save("a.txt");
    const second = await save("b.txt");
    return { first, second };
  }
  const withBatch = (calls) => calls.filter((a) => a.includes(BATCH));

  it("win32: the first save's started add has it in front of the subcommand, and no hook or record sees it: args stay add --all -- .", async () => {
    const { first, second } = await runs({ platform: "win32", testWin: world({}).seams() });
    const batch = withBatch(first.started);
    expect(batch.length).toBe(1);
    expect(batch[0][batch[0].indexOf(BATCH) - 1]).toBe("-c");
    expect(batch[0].indexOf(BATCH)).toBeLessThan(batch[0].indexOf("add"));
    expect(batch[0].slice(batch[0].indexOf("add"))).toEqual(["add", "--all", "--", "."]);
    expect(withBatch(first.hooked)).toEqual([]);
    expect(first.hooked.find((a) => a.includes("add"))).toEqual(["add", "--all", "--", "."]);
    expect(withBatch(second.started)).toEqual([]);
  }, 30_000);

  it("the default platform (macOS, Linux): never", async () => {
    // On a real Windows host the default platform IS win32, so the test asks for what that platform does.
    const { first, second } = await runs({});
    expect(withBatch(first.started).length).toBe(process.platform === "win32" ? 1 : 0);
    expect(withBatch(first.hooked)).toEqual([]);
    expect(withBatch(second.started)).toEqual([]);
  }, 30_000);

  it("no change of core.fsync or compression", async () => {
    const { first } = await runs({ platform: "win32", testWin: world({}).seams() });
    expect(first.started.flat().filter((a) => /core\.fsync(?!Method)|compression/i.test(a))).toEqual([]);
  }, 30_000);
});

describe("h. the first-save limit is 240 s, and each call gets the smaller of it and what is left of the 300 s", () => {
  it("the constant", () => {
    expect(B.GIT_FIRST_SAVE_TIMEOUT_MS).toBe(240_000);
    expect(B.GIT_FIRST_SAVE_TOTAL_MS).toBe(300_000);
  });

  async function addLimit(jump) {
    const s = sandbox();
    s.w("a.txt", "a");
    const limits = [];
    let clock = 1_000_000;
    // The jump comes at the config read just before the add, after the save knows it is a first save (its whole-save limit is 300 s from then on, 60 s before).
    const r = await s.save({ now: () => clock, onGitRun: (args) => { if (args.includes("--list")) clock += jump; }, testWin: { onLimit: (args, ms) => limits.push([args, ms]) } });
    return { r, add: limits.find(([a]) => isAdd(a))?.[1] };
  }

  it("nothing used up: the add gets the whole 240 s", async () => {
    const { r, add } = await addLimit(0);
    expect(r.ok).toBe(true);
    expect(add).toBe(240_000);
  }, 30_000);

  it("250 s used up: the add gets the 50 s that are left, not 240 s", async () => {
    const { add } = await addLimit(250_000);
    expect(add).toBe(50_000);
  }, 30_000);
});

describe("i. on win32 execFile gets no timeout and no killSignal (the bridge's own timer ends the tree)", () => {
  it("every git call of a first and a second save", async () => {
    const s = sandbox();
    const w = world({});
    const exec = (file, args, opts, cb) => {
      w.calls.push({ args, opts });
      return realExecFile(file, args, opts, cb);
    };
    for (const n of ["a.txt", "b.txt"]) {
      s.w(n, n);
      expect((await s.save({ platform: "win32", testWin: w.seams({ execFile: exec }) })).ok).toBe(true);
    }
    expect(w.calls.length).toBeGreaterThan(5);
    for (const c of w.calls) {
      expect("timeout" in c.opts, c.args.join(" ")).toBe(false);
      expect("killSignal" in c.opts, c.args.join(" ")).toBe(false);
    }
  }, 30_000);

  it("off win32 nothing changes: the call still carries timeout and killSignal SIGTERM (asked of the host's own platform)", async () => {
    const s = sandbox();
    const w = world({});
    s.w("a.txt", "a");
    const exec = (file, args, opts, cb) => {
      w.calls.push({ args, opts });
      return realExecFile(file, args, opts, cb);
    };
    await s.save({ testWin: { execFile: exec } });
    const win = process.platform === "win32";
    for (const c of w.calls) {
      expect("timeout" in c.opts).toBe(!win);
      expect(c.opts.killSignal).toBe(win ? undefined : "SIGTERM");
    }
  }, 30_000);
});

/** A fake git that exits by itself on taskkill but never closes (a GUESS: a process behind a starter holds the pipes, so 'close' and execFile's call back never come). */
const exitOnly = (c) => {
  c.finish = (code = 1) => {
    if (c.exitCode !== null) return;
    c.exitCode = code;
    c.emit("exit", code, null);
  };
  return c;
};

describe("j. no wait without end: a git that has exited but never closes", () => {
  it("run(): git exits before the limit, no call back ever comes: at the limit plus one end step the save refuses, git may still be running, the leftovers stay", async () => {
    const t0 = Date.now();
    const { r, left, w } = await hungAdd({
      timeoutMs: 1500,
      endStepMs: 200,
      onHang: (c) => setTimeout(() => exitOnly(c).finish(0), 100),
    });
    const ms = Date.now() - t0;
    expect(r.ok).toBe(false);
    expect(r.reason).toBe("git took longer than 2 s and may still be running, so nothing was saved.");
    expect(w.log).toEqual([]);
    expect(left.some((n) => n.startsWith("gilb-bridge-q-"))).toBe(true);
    expect(ms).toBeLessThan(1500 + 200 + 10_000);
  }, 30_000);

  /** The streaming read gets 1.5 s of the save (the save's clock jumps). */
  async function streaming(o, make) {
    const s = sandbox();
    s.w("a.txt", "a");
    const w = world(o);
    let clock = 0;
    const r = await s.save({
      platform: "win32",
      now: () => clock,
      onGitRun: (args) => {
        if (args.includes("write-tree")) clock += 298_500;
      },
      testWin: w.seams({ spawn: (file, args, opts) => (args.includes("cat-file") ? make(w) : realSpawn(file, args, opts)) }),
    });
    return { r, w };
  }

  it("the streaming cat-file: taskkill works and git exits, but no close comes within an end step: refused with the 'was stopped' words", async () => {
    const { r, w } = await streaming({ endStepMs: 200 }, (w) => exitOnly(w.fake(4243)));
    expect(w.log).toEqual([killLine(4243)]);
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/^Reading the objects took longer than the save's 300 s and was stopped, so nothing was saved\.$/);
  }, 30_000);

  it("the streaming cat-file: it exits by itself before the limit and never closes: refused, git may still be running", async () => {
    const { r, w } = await streaming({ endStepMs: 200 }, (w) => {
      const c = exitOnly(w.fake(4243));
      setTimeout(() => c.finish(0), 100);
      return c;
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/and git may still be running, so nothing was saved\.$/);
  }, 30_000);

  it("the re-hash: its git is gone after the time cap but never closes: the next save's cancel returns within an end step", async () => {
    const s = sandbox();
    s.w("a.txt", "a");
    const w = world({ rehashMaxMs: 100, endStepMs: 200 });
    const r = await s.save({
      platform: "win32",
      children: new Set(),
      rehash: true,
      rehashIdleMs: 3_600_000,
      testWin: w.seams({ spawn: (file, args, opts) => (args.includes("--no-walk=unsorted") ? exitOnly(w.fake(4247)) : realSpawn(file, args, opts)) }),
    });
    expect(r.ok).toBe(true);
    void B.rehashNow(s.git);
    await sleep(500);
    const result = await Promise.race([B.cancelRehash(s.git).then(() => "returned"), sleep(5000).then(() => "hung")]);
    expect(result).toBe("returned");
  }, 30_000);
});

describe("k. a save ends only the git of its own save (o.children is shared by every save of the bridge)", () => {
  it("save A ends its git while save B of another folder is held: B's process is still alive, and B's save is ok", async () => {
    const children = new Set();
    const a = sandbox();
    const b = sandbox();
    a.w("a.txt", "a");
    b.w("b.txt", "b");
    // Stands for the git of folder B: a long-lived process that sits in the bridge's shared set.
    const other = realSpawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    try {
      let release;
      const gate = new Promise((r) => (release = r));
      let held;
      const reached = new Promise((r) => (held = r));
      const savingB = b.save({
        children,
        rehash: false,
        beforeRefWrite: async () => {
          children.add(other);
          held();
          await gate;
        },
      });
      await reached;
      const ra = await a.save({ children, rehash: false });
      expect(ra.ok).toBe(true);
      expect(other.exitCode === null && other.signalCode === null, "B's process was ended by A's save").toBe(true);
      release();
      const rb = await savingB;
      expect(rb.ok).toBe(true);
    } finally {
      other.kill("SIGKILL");
    }
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------------------------
// Rulings R1 and R2 (2026-12-03). Every fake below stands for something never measured on a live Windows: the exit codes taskkill gives
// (128 for "no such process" is from Microsoft's documentation, a GUESS here), and a git that exits without a close.
const nodeErr = (code) => Object.assign(new Error(`taskkill exit ${code}`), { code });
const fakeTaskkillCodes = (w, steps) => {
  let n = 0;
  return (file, args, _o, cb) => {
    w.log.push(`${path.win32.basename(file)} ${args.join(" ")}`);
    const c = w.children.get(Number(args[1]));
    steps[Math.min(n++, steps.length - 1)](c, cb);
  };
};
/** The folder's first save, the write-tree of which (a git call that starts no process) hangs until the bridge ends it. */
async function hungWriteTree({ steps, taskkill, direct = true, endStepMs = 150 }) {
  const s = sandbox();
  s.w("a.txt", "a");
  const w = world({ direct, endStepMs });
  const tk = taskkill ?? fakeTaskkillCodes(w, steps);
  const lines = [];
  const r = await s.save({
    platform: "win32",
    timeoutMs: 1000,
    log: (l) => lines.push(l),
    testWin: w.seams({
      taskkill: tk,
      execFile: execWith(w, (a) => a.includes("write-tree") && !a.includes("--missing-ok"), 4242, (c, cb) => w.callBackOnClose(c, cb)),
    }),
  });
  const left = fs.existsSync(s.git) ? fs.readdirSync(s.git).filter((n) => /^gilb-bridge-(q|index)-/.test(n)) : [];
  return { s, w, r, lines, left, child: w.children.get(4242) };
}
const exitsWith = (code, tkCode, { close = true } = {}) => (c, cb) => {
  c.exitCode = code;
  c.emit("exit", code, null);
  if (close) c.emit("close", code, null);
  cb(tkCode === 0 ? null : nodeErr(tkCode));
};

const w0 = world({});
describe("l. R1: a direct git that starts no process is gone without a good taskkill only in the ruled cases", () => {
  it.each([
    ["git code 0, taskkill 128", 0, 128],
    ["git code 1, taskkill 128 at the first try", 1, 128],
  ])("%s: gone (the usual 'was stopped' words, the quarantine is cleaned)", async (_n, code, tk) => {
    const { r, left } = await hungWriteTree({ steps: [exitsWith(code, tk)] });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/was stopped, so nothing was saved\./);
    expect(left).toEqual([]);
  }, 20_000);

  it.each([
    ["git code 1, taskkill 1", 1, 1],
    ["git code 1, taskkill 255", 1, 255],
  ])("%s: notProven (the leftovers stay)", async (_n, code, tk) => {
    const { r, left } = await hungWriteTree({ steps: [exitsWith(code, tk)] });
    expect(r.reason).toMatch(/may still be running/);
    expect(left.some((n) => n.startsWith("gilb-bridge-q-"))).toBe(true);
  }, 20_000);

  it("git code 1, taskkill 128 on the SECOND try: notProven", async () => {
    const w2 = world({});
    const { child, w } = await hungWriteTree({ steps: [(c, cb) => cb(nodeErr(1))] });
    expect(child.exitCode).toBeNull();
    const second = (c, cb) => exitsWith(1, 128)(c, cb);
    const ended = await B.endGitTree(child, { platform: "win32", env: process.env, taskkill: fakeTaskkillCodes(w, [second]), waitMs: 200 });
    expect(w2.log).toEqual([]);
    expect(ended).toBe("notProven");
  }, 20_000);

  it("git code 0 but no close comes within the one limit: notProven", async () => {
    const t0 = Date.now();
    const { r, left } = await hungWriteTree({ steps: [exitsWith(0, 1, { close: false })] });
    expect(r.reason).toMatch(/may still be running/);
    expect(left.some((n) => n.startsWith("gilb-bridge-q-"))).toBe(true);
    expect(Date.now() - t0).toBeLessThan(15_000);
  }, 20_000);

  it("a git that is not a direct one keeps the strict rule: notProven even with code 0 and taskkill 128", async () => {
    const { r } = await hungWriteTree({ direct: false, steps: [exitsWith(0, 128)] });
    expect(r.reason).toMatch(/may still be running/);
  }, 20_000);

  it("add never takes the new road: a held add that exits with code 0 while taskkill says 128 is notProven (the leftovers stay)", async () => {
    let held;
    const { r, left } = await hungAdd({
      onHang: (c, cb) => {
        held = c;
        w0.callBackOnClose(c, cb);
      },
      extra: { taskkill: (_f, _a, _o, cb) => exitsWith(0, 128)(held, cb) },
    });
    expect(r.reason).toMatch(/may still be running/);
    expect(left.some((n) => n.startsWith("gilb-bridge-q-"))).toBe(true);
  }, 20_000);

  it("taskkill and the exit wait share ONE limit: a taskkill that never answers ends the whole thing at the limit, not at twice it", async () => {
    const w = world({});
    const c = w.fake(4260);
    const t0 = Date.now();
    const ended = await B.endGitTree(c, { platform: "win32", env: process.env, taskkill: () => undefined, waitMs: 300 });
    const ms = Date.now() - t0;
    expect(ended).toBe("notProven");
    expect(ms).toBeGreaterThanOrEqual(250);
    expect(ms).toBeLessThan(550);
    expect(c.kill).toHaveBeenCalledTimes(1);
  });
});

describe("l2. killChild's taskkill seam gives the exit code, whether it was the first taskkill on that child, and whether child.kill() was called", () => {
  it("success: code 0, first, no kill(); then a second taskkill on the same child is not first; a failure with code 128 calls kill()", async () => {
    const w = world({});
    const c = w.fake(4270);
    const seen = [];
    const run = (code) => (file, args, _o, cb) => queueMicrotask(() => cb(code === 0 ? null : nodeErr(code)));
    await B.killChild(c, process.env, { platform: "win32", execFile: run(0), taskkillOk: (ok, r) => seen.push([ok, r]) });
    await B.killChild(c, process.env, { platform: "win32", execFile: run(128), taskkillOk: (ok, r) => seen.push([ok, r]) });
    expect(seen).toEqual([
      [true, { code: 0, first: true, killed: false }],
      [false, { code: 128, first: false, killed: true }],
    ]);
  });
});

describe("m. the list of git calls that start no process (a pure function of the arguments)", () => {
  it.each([
    [["cat-file", "--batch"]],
    [["cat-file", "--batch-check=%(objectname)"]],
    [["cat-file", "--batch-all-objects", "--batch-check=%(objectname)"]],
    [["hash-object", "-w", "-t", "tree", "--stdin"]],
    [["hash-object", "--no-filters", "a.txt"]],
    [["read-tree", "--empty"]],
    [["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]],
    [["rev-list", "--objects", "--no-walk=unsorted", "abc^{tree}"]],
    [["rev-list", "--objects", "tree", "--not", "parent^{tree}"]],
    [["commit-tree", "abc", "-p", "def", "-F", "-"]],
    [["config", "--file", "/x/.git/config", "--no-includes", "--list", "--name-only", "-z"]],
    [["write-tree"]],
    [["write-tree", "--missing-ok"]],
    [["symbolic-ref", "HEAD", "refs/heads/main"]],
    [["ls-tree", "-r", "-t", "-z", "abc"]],
  ])("allowed: %j", (args) => {
    expect(B.gitStartsNoChild(args)).toBe(true);
  });

  it.each([
    [["cat-file", "--filters", "HEAD:a"]],
    [["cat-file", "--textconv", "HEAD:a"]],
    [["cat-file", "--batch-command"]],
    [["hash-object", "a.txt"]],
    [["hash-object", "--stdin", "--path=a.txt"]],
    [["hash-object", "--stdin-paths"]],
    [["read-tree", "-m", "abc"]],
    [["read-tree", "-u", "abc"]],
    [["read-tree", "--reset", "abc"]],
    [["read-tree", "--recurse-submodules", "abc"]],
    [["rev-parse", "--show-superproject-working-tree"]],
    [["rev-list", "--alternate-refs"]],
    [["rev-list", "--format=%GG", "HEAD"]],
    [["rev-list", "--pretty=%G?", "HEAD"]],
    [["commit-tree", "abc", "-S"]],
    [["commit-tree", "abc", "-SABCDEF"]],
    [["commit-tree", "abc", "--gpg-sign"]],
    [["config", "--edit"]],
    [["config", "-e"]],
    [["add", "--all", "--", "."]],
    [["diff", "--cached"]],
    [["status"]],
    [["reset", "--quiet"]],
    [["-c", "init.defaultBranch=main", "init"]],
    [["ls-files", "--stage", "-z"]],
    [["rev-parse", "--"]],
    [[]],
  ])("refused: %j", (args) => {
    expect(B.gitStartsNoChild(args)).toBe(false);
  });
});

describe("n. the environment of every git call turns the lazy fetch off", () => {
  it("GIT_NO_LAZY_FETCH=1, whatever the bridge's own environment says", () => {
    const env = B.gitHardenedEnv({ GIT_NO_LAZY_FETCH: "0", PATH: "x" }, B.GIT_DEFAULT_IDENTITY);
    expect(env.GIT_NO_LAZY_FETCH).toBe("1");
    expect(env.PATH).toBe("x");
  });
});

describe("o. R2: the memory of a git that is not proven gone, per folder", () => {
  /** A first save whose add never ends and whose taskkill fails: notProven, remembered under the folder. */
  const unproven = async () => {
    const x = await hungAdd({ taskkillOk: false, endStepMs: 100 });
    return { ...x, child: x.w.children.get(4242) };
  };
  const save2 = (s, log) => s.save({ platform: "win32", log, testWin: world({}).seams() });

  it("it is cleared when the git has exited and BOTH outputs have really ended: the next save of that folder goes on and removes the earlier save's leftovers", async () => {
    const { s, child, left } = await unproven();
    expect(left.length).toBeGreaterThan(0);
    child.exitCode = 1;
    child.emit("exit", 1, null);
    child.stdout.emit("end");
    child.stderr.emit("end");
    const again = await save2(s);
    expect(again.ok && again.commit).toBeTruthy();
    const rest = fs.readdirSync(s.git).filter((n) => /^gilb-bridge-(q|index)-/.test(n));
    expect(rest).toEqual([]);
  }, 30_000);

  it.each([
    ["only one output ended", (c) => c.stdout.emit("end")],
    ["no output ended", () => undefined],
    ["an output had an error", (c) => (c.stdout.emit("error", new Error("x")), c.stdout.emit("end"), c.stderr.emit("end"))],
  ])("it stays when %s (the exit alone proves nothing); nothing is removed", async (_n, act) => {
    const { s, child, left } = await unproven();
    child.exitCode = 1;
    child.emit("exit", 1, null);
    act(child);
    const again = await save2(s);
    expect(again.ok).toBe(false);
    expect(again.reason).toMatch(/It will try again at the next turn\.$/);
    for (const n of left) expect(fs.existsSync(path.join(s.git, n)), n).toBe(true);
  }, 30_000);

  it("it stays when the output has ended but the git has not exited", async () => {
    const { s, child } = await unproven();
    child.stdout.emit("end");
    child.stderr.emit("end");
    expect((await save2(s)).ok).toBe(false);
  }, 30_000);

  it("an off-win32 save remembers nothing and checks nothing: the same folder is saved again at once", async () => {
    const s = sandbox();
    s.w("a.txt", "a");
    expect((await s.save()).ok).toBe(true);
    s.w("b.txt", "b");
    expect((await s.save()).ok).toBe(true);
  }, 30_000);
});

describe("p. R2: the idle re-hash that cannot be ended is let go, and does not refuse saves", () => {
  it("its late result is dropped, no new re-hash of that repo starts until its child has exited, and a save of the folder is not refused", async () => {
    const s = sandbox();
    s.w("a.txt", "a");
    const w = world({ taskkillOk: false, endStepMs: 100 });
    let starts = 0;
    const spawnFn = (file, args, opts) => {
      if (!args.includes("--no-walk=unsorted")) return realSpawn(file, args, opts);
      starts++;
      return w.fake(4280);
    };
    const o = { platform: "win32", children: new Set(), rehash: true, rehashIdleMs: 3_600_000, testWin: w.seams({ spawn: spawnFn }) };
    expect((await s.save(o)).ok).toBe(true);
    void B.rehashNow(s.git);
    await sleep(50);
    await B.cancelRehash(s.git);
    expect(starts).toBe(1);
    s.w("b.txt", "b");
    expect((await s.save(o)).ok).toBe(true);
    await B.rehashNow(s.git);
    expect(starts).toBe(1);
    const child = w.children.get(4280);
    child.exitCode = 1;
    child.emit("exit", 1, null);
    s.w("c.txt", "c");
    expect((await s.save(o)).ok).toBe(true);
    void B.rehashNow(s.git);
    await sleep(50);
    expect(starts).toBe(2);
    await B.cancelRehash(s.git);
  }, 30_000);
});
