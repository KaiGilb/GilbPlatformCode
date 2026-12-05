// @vitest-environment node
// REAL Windows (skipped everywhere else): the save ends git's whole process tree, and no git of a save is left running.
// Spec: P.Rel.NoCorruption (nothing of a save may touch the repo while its git can still write there) and P.Commit.Coverage
// (a git that was killed for its time limit leaves no half-saved state that a later save would take for a good one).
//
// Nothing here is faked: the real git, the real taskkill, the real process list (PowerShell, Get-CimInstance Win32_Process). The tests find the bridge's git by a
// MARKER: a unique name in the repo folder, which the save passes to git in --git-dir and --work-tree. Every line printed starts with "[endgit]".
// The last test (e) is a control and gates nothing: it prints what a plain child.kill() of a git found by name leaves running on this machine.
//
// What is a GUESS until a run of this file on a live Windows has been read: that a PowerShell list takes 1-3 s (the watcher below is one long-lived PowerShell for
// that reason), that 12 000 small files take longer than 5 s to add, that the real git is found (resolveRealGit) on the runner, and the printed numbers of the control.
// The process-list FILTER is proven on a made-up list by the tests at the end, which run on every system.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, execFileSync, spawn } from "node:child_process";
import * as B from "../bridge/bridge.mjs";
import { listProcs, markedGits, parseProcList, powershellPath, procKey, watchProcs, withDescendants } from "./gitSave.winProcs.mjs";

const WIN = process.platform === "win32";
const say = (...a) => console.log("[endgit]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** A test of its own gets 120 s: these are new tests with real waits (one PowerShell start takes 1-3 s). */
const T = 120_000;

const temps = [];
const watchers = [];
const children = [];
afterEach(async () => {
  for (const w of watchers.splice(0)) await w.stop().catch(() => undefined);
  for (const c of children.splice(0)) {
    try {
      c.kill();
    } catch {
      /* gone */
    }
  }
  // A leftover of a test (a git of the control, a file still held) must not fail the cleanup: a folder that cannot be removed now is left to the runner.
  for (const t of temps.splice(0)) {
    for (let i = 0; i < 20; i++) {
      try {
        fs.rmSync(t, { recursive: true, force: true });
        break;
      } catch {
        await sleep(100);
      }
    }
  }
});

let turn = 0;
function winSandbox() {
  // realpathSync.native: the temp folder is C:\Users\RUNNER~1\... in its short form, and the bridge's git gets the long form.
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "endgit-win-")));
  temps.push(dir);
  const marker = `endgit${crypto.randomBytes(5).toString("hex")}`;
  const folder = path.join(dir, `proj-${marker}`);
  // The bridge's private folder carries the marker too: since a7649bea the save's `add` and its other private calls get GIT_DIR and GIT_WORK_TREE from the environment and no `--git-dir` / `--work-tree` on the command line,
  // so the marker is in their command line only through the paths of the hardening (`core.hooksPath` and `core.excludesFile` are inside the private folder).
  const priv = path.join(dir, `priv-${marker}`);
  fs.mkdirSync(folder);
  fs.mkdirSync(priv);
  return { dir, folder, priv, marker, gitDir: path.join(folder, ".git") };
}

/** Starts a git the way the bridge starts its streaming cat-file (the same hardening in front, --git-dir and --work-tree after it). */
function startCatFile(bin, sb) {
  const nul = B.gitEmptyFile(sb.priv, "win32");
  const hooks = path.join(sb.priv, "no-hooks");
  fs.mkdirSync(hooks, { recursive: true });
  const excludes = path.join(sb.priv, "excludes-test");
  fs.writeFileSync(excludes, "");
  const hard = B.gitHardenedArgs(hooks, excludes, nul);
  const env = B.gitHardenedEnv(process.env, B.GIT_DEFAULT_IDENTITY, nul);
  const c = spawn(bin, [...hard, "--git-dir", sb.gitDir, "--work-tree", sb.folder, "cat-file", "--batch"], { cwd: sb.priv, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  children.push(c);
  c.stdin.on("error", () => undefined);
  c.stdout.resume();
  c.stderr.resume();
  return c;
}

/** Lists until a git with the marker shows (it needs a moment to start), at most `tries` lists. */
async function waitForGit(marker, tries = 20) {
  let all = [];
  let gits = [];
  for (let i = 0; i < tries && gits.length === 0; i++) {
    all = await listProcs();
    gits = markedGits(all, marker);
  }
  return { all, gits };
}

const describeProc = (p, all) => {
  const parent = all.find((x) => x.pid === p.ppid);
  return `pid=${p.pid} ppid=${p.ppid} (${parent ? `${parent.name} ${parent.exe}` : "parent not in list"}) exe=${p.exe} created=${p.creation}`;
};

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
// The file can exist before its content is written; Number("") is 0, and taskkill /PID 0 /T would hit the wrong processes.
async function readPid(file, tries) {
  for (let i = 0; i < tries; i++) {
    try {
      const text = fs.readFileSync(file, "utf8").trim();
      if (/^\d+$/.test(text) && Number(text) > 0) return Number(text);
    } catch {
      // not there yet
    }
    await sleep(100);
  }
  return undefined;
}
const taskkillTree = (pid) =>
  new Promise((resolve) => {
    const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
    execFile(path.win32.join(root, "System32", "taskkill.exe"), ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
  });

/**
 * The repo folder is removed: the FIRST try is made at once and its length is told; only if it failed AND `retry` says no git of the save was seen after the save's answer,
 * it is tried again for up to 2 s more, counted from the end of the first try.
 */
async function removeWithin2s(folder, retry) {
  const t0 = Date.now();
  let lastErr = "";
  const attempt = () => {
    try {
      fs.rmSync(folder, { recursive: true, force: true });
      return !fs.existsSync(folder);
    } catch (e) {
      lastErr = `${e.code}`;
      return false;
    }
  };
  if (attempt()) {
    say(`repo folder removed at the first try (${Date.now() - t0} ms)`);
    return true;
  }
  const firstMs = Date.now() - t0;
  say(`first delete try failed after ${firstMs} ms (${lastErr}); retry allowed: ${retry}`);
  if (!retry) return false;
  const t1 = Date.now();
  let tries = 1;
  while (Date.now() - t1 < 2000) {
    await sleep(100);
    tries++;
    if (attempt()) {
      say(`repo folder removed at try ${tries}, ${Date.now() - t1} ms after the first try ended`);
      return true;
    }
  }
  say(`repo folder NOT removed within 2 s after the first try: ${tries} tries, last error ${lastErr}`);
  return false;
}

describe.skipIf(!WIN)("real Windows: ending a git", () => {
  it(
    "z. the lister sees this very node process (proof that a list that shows nothing means nothing was there)",
    async () => {
      const all = await listProcs();
      const me = all.find((p) => p.pid === process.pid);
      say(`lister: ${all.length} processes; this process: ${me ? `${me.name} ${me.exe}` : "NOT SEEN"}`);
      expect(me, "the process list does not contain process.pid itself").toBeDefined();
      expect(me.name.toLowerCase()).toBe("node.exe");
      expect(all.some((p) => p.pid === me.ppid)).toBe(true);
    },
    T,
  );

  it(
    "a. direct git: a cat-file started with the real git.exe is the only git with the marker, has no git child, and a tree kill ends it",
    async () => {
      const sb = winSandbox();
      const real = await B.resolveRealGit({ env: process.env, privateDir: sb.priv });
      say("resolveRealGit:", JSON.stringify(real));
      expect(real, "resolveRealGit found no real git.exe behind the git found by name").not.toBeNull();
      execFileSync(real.bin, ["init", "-q", sb.folder], { windowsHide: true, env: process.env });
      const child = startCatFile(real.bin, sb);
      const { all, gits } = await waitForGit(sb.marker);
      for (const g of gits) say("git with the marker:", describeProc(g, all), `cmd=${g.cmd.slice(0, 200)}`);
      expect(gits.length, "git.exe processes with the marker").toBe(1);
      expect(gits[0].pid).toBe(child.pid);
      const below = withDescendants(all, gits).filter((p) => p.pid !== child.pid);
      say("processes below it:", below.map((p) => `${p.name}(${p.pid})`).join(", ") || "none");
      expect(below.filter((p) => p.name.toLowerCase() === "git.exe")).toEqual([]);

      // A plain child was not started by a save, so the bridge's own mark that it is the real git is not set: the answer is "notProven" (the process list below is the proof that it is gone).
      const ended = await B.endGitTree(child);
      say("endGitTree answered:", ended);
      expect(ended).toBe("notProven");
      expect(child.exitCode !== null || child.signalCode !== null, "the child has exited").toBe(true);
      const after = await listProcs();
      expect(markedGits(after, sb.marker)).toEqual([]);
      expect(after.some((p) => p.pid === child.pid && p.creation === gits[0].creation)).toBe(false);
    },
    T,
  );

  it(
    "b. config --system --list --show-origin gives the same through git found by name and through the real git.exe",
    async () => {
      const sb = winSandbox();
      const real = await B.resolveRealGit({ env: process.env, privateDir: sb.priv });
      expect(real, "resolveRealGit found no real git.exe").not.toBeNull();
      const env = { ...process.env };
      for (const k of Object.keys(env)) if (/^GIT_CONFIG_NOSYSTEM$/i.test(k)) delete env[k];
      const ask = (file, args) =>
        new Promise((resolve) => {
          const c = execFile(file, args, { cwd: sb.priv, env, windowsHide: true, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }, (err, out, errText) => resolve({ code: err ? (err.code ?? 1) : 0, out: String(out), err: String(errText) }));
          c.stdin?.end();
        });
      const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
      const where = await ask(path.win32.join(root, "System32", "where.exe"), ["git"]);
      say("where git:", where.out.trim().split(/\r?\n/).join(" | "));
      const [byName, byReal] = [await ask("git", ["config", "--system", "--list", "--show-origin"]), await ask(real.bin, ["config", "--system", "--list", "--show-origin"])];
      const [execName, execReal] = [await ask("git", ["--exec-path"]), await ask(real.bin, ["--exec-path"])];
      say("exec path by name:", execName.out.trim(), "| real git:", execReal.out.trim(), "| real git.exe:", real.bin);
      const lines = (r) => r.out.split(/\r?\n/).filter((l) => l !== "").sort();
      say(`config --system by name: code ${byName.code}, ${lines(byName).length} lines; real: code ${byReal.code}, ${lines(byReal).length} lines`);
      if (byName.err || byReal.err) say("stderr by name:", byName.err.trim(), "| real:", byReal.err.trim());
      expect(byReal.code).toBe(byName.code);
      expect(lines(byReal)).toEqual(lines(byName));
    },
    T,
  );

  /**
   * Runs a first save of a marked repo while one long-lived PowerShell lists the processes, and checks what the end of a git left behind.
   * `limit` says what ends the git; `match` is what the git that is to be ended has in its command line.
   */
  async function killScenario({ sb, save, match, doneKey, expectReason, ownPid }) {
    const watcher = watchProcs();
    watchers.push(watcher);
    await Promise.race([watcher.ready, sleep(60_000)]);
    expect(watcher.snapshots.length, "the process watcher gave no list within 60 s").toBeGreaterThan(0);
    say(`watcher ready, ${watcher.snapshots.length} list(s)`);

    const done = [];
    const lines = [];
    const t0 = Date.now();
    const r = await save({ onGitDone: (args, d) => done.push({ args: [...args], d, at: Date.now() }), log: (l) => lines.push(l) });
    say(`save returned after ${Date.now() - t0} ms: ok=${r.ok} reason=${r.ok ? "" : r.reason}`);
    for (const l of lines) say("log:", l);
    // The last call of that kind: the one that was ended.
    const ended = done.filter((x) => x.args.includes(doneKey)).at(-1);
    say("onGitDone of the ended call:", JSON.stringify(ended ? { args: ended.args, ...ended.d } : null));

    // What the watcher saw BEFORE the git was ended (a list taken after it would show nothing).
    const seenTree = new Map();
    let sawTarget = false;
    let lists = 0;
    for (const s of watcher.snapshots) {
      if (ended && s.at > ended.at) continue;
      lists++;
      const gits = markedGits(s.procs, sb.marker);
      if (gits.some((g) => g.cmd.includes(match) && (ownPid === undefined || g.pid === ownPid()))) sawTarget = true;
      for (const p of withDescendants(s.procs, gits)) seenTree.set(procKey(p), p);
    }
    say(`${lists} list(s) before the end; saw the git with "${match}": ${sawTarget}; processes of the seen tree: ${[...seenTree.values()].map((p) => `${p.name}(${p.pid})`).join(", ")}`);

    const final = await listProcs();
    await watcher.stop();
    const left = markedGits(final, sb.marker);
    for (const g of left) say("STILL RUNNING after the save:", describeProc(g, final));
    const finalKeys = new Set(final.map(procKey));
    const alive = [...seenTree.values()].filter((p) => finalKeys.has(procKey(p)));
    for (const p of alive) say("seen process STILL ALIVE after the save:", describeProc(p, final));
    // The list above STARTED after the save's answer: only if it shows none of the save's gits is a second delete try fair.
    const removed = await removeWithin2s(sb.folder, left.length === 0 && alive.length === 0);

    expect(r.ok, `the save came back ok: the add was faster than its 5 s limit on this machine, so the limit was NOT exercised (the save took ${Date.now() - t0} ms)`).toBe(false);
    expect(sawTarget, `not exercised: no list before the end showed this save's own git with "${match}" alive (the watcher is too slow, or the git lived too short)`).toBe(true);
    expect(r.reason).toMatch(expectReason);
    expect(ended?.d.killed, "onGitDone said the call was ended by the limit").toBe(true);
    expect(left.length, "git.exe with the marker after the save").toBe(0);
    expect(alive.length, "processes of the seen tree after the save").toBe(0);
    expect(removed, "the repo folder could be removed within 2 s").toBe(true);
  }

  it(
    "c. the time limit of a git call: `git add` of 12000 files is ended with its whole tree, and nothing of it is left when the save returns",
    async () => {
      const sb = winSandbox();
      for (let d = 0; d < 120; d++) {
        const dir = path.join(sb.folder, `d${d}`);
        fs.mkdirSync(dir);
        for (let i = 0; i < 100; i++) fs.writeFileSync(path.join(dir, `f${i}.txt`), `file ${d} ${i}`);
      }
      let addPid;
      // 5 s: the calls before the add must fit in it (60-80 ms each on CI), and the add of this many files takes far longer (42-49 s for 5 000 on a runner), so it is ended by the limit.
      await killScenario({
        sb,
        match: " add --all -- .",
        doneKey: "add",
        expectReason: /^git took longer than 5 s and was stopped, so nothing was saved\.$/,
        ownPid: () => addPid,
        save: (hooks) =>
          B.saveTurnToGit({
            folder: sb.folder,
            summary: "s",
            turnId: `w${++turn}`,
            env: process.env,
            privateDir: sb.priv,
            timeoutMs: 5000,
            // Only to learn the pid of the save's own add: the real execFile runs it.
            testWin: {
              execFile: (file, args, opts, cb) => {
                const c = execFile(file, args, opts, cb);
                if (args.includes("add")) addPid = c.pid;
                return c;
              },
            },
            ...hooks,
          }),
      });
    },
    T,
  );

  it(
    "d. the streaming cat-file of a save: its read is ended when the save's time is used up, and nothing of it is left (the git holds on stdin: the test's spawn never ends its input)",
    async () => {
      const sb = winSandbox();
      fs.writeFileSync(path.join(sb.folder, "a.txt"), "a");
      let clock = 0;
      let catPid;
      // Only the save's clock jumps (never the real one). The save's own clock jumps at write-tree, so the streaming read gets the last 4 s of the save's 300 s; the real git is held by never closing its stdin, so the read cannot end by itself.
      await killScenario({
        sb,
        match: " cat-file --batch",
        ownPid: () => catPid,
        doneKey: "cat-file",
        expectReason: /^Reading the objects took longer than the save's 300 s and was stopped, so nothing was saved\.$/,
        save: (hooks) =>
          B.saveTurnToGit({
            folder: sb.folder,
            summary: "s",
            turnId: `w${++turn}`,
            env: process.env,
            privateDir: sb.priv,
            now: () => clock,
            onGitRun: (args) => {
              if (args.includes("write-tree")) clock += 296_000;
            },
            testWin: {
              spawn: (file, args, opts) => {
                const c = spawn(file, args, opts);
                if (args.includes("cat-file") && args.includes("--batch")) {
                  catPid = c.pid;
                  c.stdin.end = () => c.stdin;
                }
                return c;
              },
            },
            ...hooks,
          }),
      });
    },
    T,
  );

  it(
    "f. close proof: a process behind the starter that holds the pipes keeps `close` away (so the save's wait for `close` means something)",
    async () => {
      const sb = winSandbox();
      const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
      const where = await new Promise((resolve) => {
        const c = execFile(path.win32.join(root, "System32", "where.exe"), ["git"], { encoding: "utf8", windowsHide: true }, (_e, out) => resolve(String(out)));
        c.stdin?.end();
      });
      const starter = where.split(/\r?\n/).find((l) => l.trim() !== "")?.trim();
      say("starter (first of `where git`):", starter);
      expect(starter, "`where git` found no git").toBeTruthy();
      // Writes its pid, then lives; ends itself after 60 s so a leftover never outlives the run.
      const sleeper = path.join(sb.dir, "sleeper.js");
      fs.writeFileSync(sleeper, 'const fs = require("fs"), path = require("path");\nfs.writeFileSync(process.argv[2] || path.join(__dirname, "sleeper.pid"), String(process.pid));\nsetInterval(() => {}, 1000);\nsetTimeout(() => process.exit(0), 60000);\n');
      const pidFile = path.join(sb.dir, "sleeper.pid");
      const fwd = (x) => x.replace(/\\/g, "/");
      expect(`${process.execPath}${sleeper}`.includes("'"), "a quote in the node or sleeper path would break the alias").toBe(false);
      // The alias runs through git's sh: forward slashes, single quotes round each absolute path.
      const alias = `alias.w=!'${fwd(process.execPath)}' '${fwd(sleeper)}'`;
      const pids = [];
      let starterChild;
      try {
        // The starter's environment as it is: none of the hardening that would block an alias.
        starterChild = spawn(starter, ["-c", alias, "w"], { cwd: sb.dir, env: process.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
        children.push(starterChild);
        starterChild.stdin.on("error", () => undefined);
        starterChild.stdin.end();
        starterChild.stdout.resume();
        starterChild.stderr.resume();
        let aliveAtClose;
        let closedAt;
        starterChild.on("close", () => {
          closedAt = Date.now();
          aliveAtClose = pids[0] !== undefined ? isAlive(pids[0]) : undefined;
        });
        const pid1 = await readPid(pidFile, 300);
        expect(pid1, "the sleeper never wrote its pid: the alias did not run").toBeDefined();
        pids.push(pid1);
        say(`sleeper pid ${pids[0]}, starter pid ${starterChild.pid}`);
        const exited = new Promise((resolve) => starterChild.once("exit", () => resolve(isAlive(pids[0]))));
        starterChild.kill();
        const aliveAtExit = await Promise.race([exited, sleep(15_000).then(() => "no exit within 15 s")]);
        say(`child.kill() on the starter: sleeper alive at its exit: ${aliveAtExit}`);
        if (aliveAtExit !== true) {
          say("the starter takes it down: the sleeper was not alive at the exit (this case gates nothing)");
        } else {
          await sleep(6000);
          say(`close seen during the 6 s after the exit: ${closedAt !== undefined}; sleeper alive at that close: ${aliveAtClose}`);
          expect(closedAt !== undefined && aliveAtClose === true, "close came while the sleeper was alive: the clearing by `end` is off (back to Agent.Coder)").toBe(false);
        }
      } finally {
        for (const pid of pids) await taskkillTree(pid);
        if (starterChild?.pid) await taskkillTree(starterChild.pid);
      }

      // CONTROL (known limit, printed, gates nothing): a detached sleeper with its stdio ignored holds no pipe, so close comes early.
      const ctl = [];
      let parent;
      try {
        const pidFile2 = path.join(sb.dir, "sleeper2.pid");
        const launcher = `require("child_process").spawn(process.execPath,[${JSON.stringify(sleeper)},${JSON.stringify(pidFile2)}],{detached:true,stdio:"ignore",windowsHide:true}).unref();`;
        parent = spawn(process.execPath, ["-e", launcher], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
        children.push(parent);
        parent.stdout.resume();
        parent.stderr.resume();
        await new Promise((resolve) => parent.once("close", resolve));
        const pid2 = await readPid(pidFile2, 100);
        if (pid2 !== undefined) ctl.push(pid2);
        say(`control: close came while a detached sleeper with ignored stdio was alive: ${ctl[0] !== undefined ? isAlive(ctl[0]) : "sleeper pid not written"} (known limit)`);
      } catch (e) {
        say("control could not run:", e?.message ?? e);
      } finally {
        for (const pid of ctl) await taskkillTree(pid);
      }
    },
    T,
  );

  it(
    "e. CONTROL, gates nothing: a git found by name, ended with child.kill() only: is a git.exe with the marker left? (printed, then ended by taskkill)",
    async () => {
      try {
        const sb = winSandbox();
        const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
        const where = await new Promise((resolve) => {
          const c = execFile(path.win32.join(root, "System32", "where.exe"), ["git"], { encoding: "utf8", windowsHide: true }, (_e, out) => resolve(String(out)));
          c.stdin?.end();
        });
        const byName = where.split(/\r?\n/).find((l) => l.trim() !== "")?.trim();
        console.log("[endgit-control] first of `where git`:", byName);
        if (!byName) return;
        execFileSync(byName, ["init", "-q", sb.folder], { windowsHide: true, env: process.env });
        const c = spawn(byName, ["--git-dir", sb.gitDir, "--work-tree", sb.folder, "cat-file", "--batch"], { cwd: sb.priv, env: process.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
        children.push(c);
        c.stdin.on("error", () => undefined);
        c.stdout.resume();
        c.stderr.resume();
        const { all, gits } = await waitForGit(sb.marker);
        for (const g of gits) console.log("[endgit-control] before the kill:", describeProc(g, all), `pid of child=${c.pid}`);
        c.kill();
        await sleep(1000);
        const after = await listProcs();
        const survivors = markedGits(after, sb.marker);
        console.log(`[endgit-control] 1 s after child.kill(): ${survivors.length} git.exe with the marker left`);
        for (const g of survivors) console.log("[endgit-control] survivor:", describeProc(g, after), `exe=${g.exe}`);
        for (const g of survivors) {
          await new Promise((resolve) => execFile(path.win32.join(root, "System32", "taskkill.exe"), ["/PID", String(g.pid), "/T", "/F"], { windowsHide: true }, () => resolve()));
        }
      } catch (e) {
        console.log("[endgit-control] the control could not run:", e?.message ?? e);
      }
    },
    T,
  );
});

// ---------------------------------------------------------------------------------------------------------------------
// REAL Windows: a git planted in a folder of the project is not chosen, however the folder is named on the PATH (the review of 90fc6e5a, F5 and F8).
// The planted git.exe is a copy of this node.exe (a real, harmless program) and git.cmd is a text file: none is ever run here expecting output. If the bridge chose one, the save
// below would not work at all (node does not answer `git version`), so `ok` is the second proof; the first is which file findGitByName names.
// Every row has a CONTROL: the same kind of PATH entry that leads OUTSIDE the project must be chosen, or a failed resolve (which counts as inside) would pass every row for nothing.
// A GUESS until read on a live Windows: that fs.realpathSync.native resolves a `subst` drive and a junction to the target, and gives the long form of an 8.3 name.
describe.skipIf(!WIN)("real Windows: a git planted in a project folder is not chosen (F5, F8)", () => {
  const ROOT = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows";
  /** The project, a planted folder inside it (git.exe, git.cmd) and a folder outside it with a harmless git.exe: the control. The project's own .gitignore keeps the planted folder out of the save. */
  function plantedWorld() {
    const sb = winSandbox();
    const planted = path.join(sb.folder, "tools");
    const good = path.join(sb.dir, "good");
    for (const d of [planted, good]) fs.mkdirSync(d);
    fs.writeFileSync(path.join(sb.folder, ".gitignore"), "tools/\n");
    fs.writeFileSync(path.join(sb.folder, "a.txt"), "a\n");
    for (const d of [planted, good]) fs.copyFileSync(process.execPath, path.join(d, "git.exe"));
    fs.writeFileSync(path.join(planted, "git.cmd"), "@echo planted\r\n");
    return { ...sb, planted, good };
  }
  const pathKeyOf = (env) => Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "Path";
  /** The checks of one row: `alias` is a PATH entry that really leads into the project, `control` one that leads outside it. */
  async function check(w, alias, control, label) {
    expect(fs.existsSync(path.join(alias, "git.exe")), `${label}: the alias does not reach the planted file, the row proves nothing`).toBe(true);
    const found = B.findGitByName({ env: { Path: [alias, control].join(";") }, platform: "win32", folder: w.folder });
    say(label, "found:", found.bin, "PATH:", found.value);
    expect(found.bin?.toLowerCase(), `${label}: the planted git was chosen, or the control was not`).toBe(path.join(fs.realpathSync.native(w.good), "git.exe").toLowerCase());
    expect(found.value?.toLowerCase().includes(fs.realpathSync.native(w.folder).toLowerCase()), `${label}: the child's PATH still holds the project`).toBe(false);
    const only = B.findGitByName({ env: { PATH: alias }, platform: "win32", folder: w.folder });
    expect(only.bin, `${label}: a git was found in the alias alone`).toBeNull();
    // The real git.exe is looked for the same way: with only the alias on the PATH there is no git to ask, so nothing is started.
    expect(await B.resolveRealGit({ env: { Path: alias }, privateDir: w.priv, folder: w.folder }), `${label}: resolveRealGit used the alias`).toBeNull();
    // A whole save with the alias first: it works (the real git ran), and the planted git.exe, which could not make a commit, was not the one.
    const env = { ...process.env };
    const key = pathKeyOf(env);
    env[key] = `${alias};${env[key] ?? ""}`;
    const r = await B.saveTurnToGit({ folder: w.folder, summary: "s", turnId: `p${++turn}`, env, privateDir: w.priv });
    expect(r, `${label}: the save`).toMatchObject({ ok: true });
    expect(r.commit).toBeTruthy();
  }

  it(
    "a junction to a folder in the project is dropped from the PATH (the control junction outside it is not)",
    async () => {
      const w = plantedWorld();
      const alias = path.join(w.dir, "jn-bad");
      const control = path.join(w.dir, "jn-ok");
      fs.symlinkSync(w.planted, alias, "junction");
      fs.symlinkSync(w.good, control, "junction");
      try {
        await check(w, alias, control, "junction");
      } finally {
        for (const j of [alias, control]) fs.rmdirSync(j); // a junction itself, never what it points to
      }
    },
    T,
  );

  it(
    "a subst drive of a folder in the project is dropped from the PATH",
    async () => {
      const w = plantedWorld();
      const letter = [..."ZYXWVUTSRQPONMLKJIHGFED"].find((l) => !fs.existsSync(`${l}:\\`));
      expect(letter, "no free drive letter").toBeDefined();
      const subst = path.win32.join(ROOT, "System32", "subst.exe");
      execFileSync(subst, [`${letter}:`, w.planted], { windowsHide: true, stdio: "ignore" });
      try {
        await check(w, `${letter}:\\`, w.good, "subst");
      } finally {
        try {
          execFileSync(subst, [`${letter}:`, "/D"], { windowsHide: true, stdio: "ignore" });
        } catch (e) {
          say("subst could not be removed:", letter, e?.message ?? e);
        }
      }
    },
    T,
  );

  it(
    "the 8.3 name of a folder in the project is dropped from the PATH",
    async () => {
      const w = plantedWorld();
      // The short form of the project folder's long name (PowerShell, by its absolute path; the path goes in through the environment, so no quoting).
      let short = "";
      try {
        short = execFileSync(powershellPath(), ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", "(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:ENDGIT_LONG).ShortPath"], {
          encoding: "utf8",
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, ENDGIT_LONG: w.planted },
        }).trim();
      } catch (e) {
        say("8.3 name could not be asked: UNPROVEN", e?.message ?? e);
        return;
      }
      // The project folder's own name is the one made long on purpose (more than 8 characters before the dot): when the volume gives it no short name, it comes back unchanged.
      if (!path.win32.basename(path.win32.dirname(short)).includes("~")) {
        say("8.3 names are off: UNPROVEN", JSON.stringify({ long: w.planted, short }));
        return;
      }
      await check(w, short, w.good, "8.3");
    },
    T,
  );
});

// ---------------------------------------------------------------------------------------------------------------------
// The filter and the parser, on a made-up list: they run on every system, so a mistake in them is found before a Windows run is spent.
describe("the process-list filter (made-up list, every system)", () => {
  const MARK = "endgit0123456789";
  const mk = (ProcessId, ParentProcessId, CreationDate, Name, CommandLine, ExecutablePath = `C:\\x\\${Name}`) => ({ ProcessId, ParentProcessId, CreationDate, Name, ExecutablePath, CommandLine });
  const list = [
    mk(4, 0, "", "System", null, null),
    mk(100, 4, "638000000000000100", "node.exe", `node.exe test --repo C:\\t\\proj-${MARK}`),
    mk(200, 100, "638000000000000200", "git.exe", `"C:\\Program Files\\Git\\mingw64\\bin\\git.exe" -c core.hooksPath=C:\\p --git-dir C:\\t\\proj-${MARK}\\.git --work-tree C:\\t\\proj-${MARK} add --all -- .`),
    mk(201, 200, "638000000000000300", "git.exe", "git.exe remote-helper"),
    mk(202, 201, "638000000000000400", "conhost.exe", "conhost.exe 0x4"),
    mk(210, 100, "638000000000000250", "GIT.EXE", `git.exe --git-dir C:\\T\\PROJ-${MARK.toUpperCase()}\\.git cat-file --batch`),
    mk(300, 100, "638000000000000260", "git.exe", "git.exe --git-dir C:\\t\\proj-endgitaaaaaaaaaa\\.git status"),
    mk(310, 100, "638000000000000270", "git.exe", null),
    mk(320, 4, "638000000000000280", "git.exe", `git.exe --git-dir C:\\t\\proj-${MARK}-other\\.git status`),
    // a pid Windows gave again: it names 200 as its parent but was created BEFORE it, so it is not 200's child
    mk(203, 200, "638000000000000050", "reused.exe", "reused.exe"),
    mk(9, 4, "638000000000000010", "powershell.exe", `powershell.exe -Command find ${MARK}`),
  ];

  it("finds the git.exe processes whose command line holds the marker (any case), and no other", () => {
    const found = markedGits(parseProcList(JSON.stringify(list)), MARK);
    expect(found.map((p) => p.pid).sort((a, b) => a - b)).toEqual([200, 210, 320]);
  });

  it("excludes a git without the marker, a git with no command line, and a process of another name that holds the marker", () => {
    const procs = parseProcList(JSON.stringify(list));
    const found = markedGits(procs, MARK).map((p) => p.pid);
    for (const pid of [100, 9, 300, 310]) expect(found).not.toContain(pid);
    expect(markedGits(procs, "no-such-marker")).toEqual([]);
  });

  it("the tree: children and grandchildren by parent pid, not a process created before its parent", () => {
    const procs = parseProcList(JSON.stringify(list));
    const root = markedGits(procs, MARK).filter((p) => p.pid === 200);
    expect(withDescendants(procs, root).map((p) => p.pid).sort((a, b) => a - b)).toEqual([200, 201, 202]);
  });

  it("the identity of a process is its pid with its creation time: a reused pid is another process", () => {
    const [a] = parseProcList(JSON.stringify([mk(5, 4, "638000000000000001", "git.exe", "git.exe")]));
    const [b] = parseProcList(JSON.stringify([mk(5, 4, "638000000000000002", "git.exe", "git.exe")]));
    expect(procKey(a)).not.toBe(procKey(b));
    expect(procKey(a)).toBe(procKey({ ...a }));
  });

  it("the parser: one process comes as an object, a byte-order mark and blank lines are tolerated, anything else is null", () => {
    expect(parseProcList(JSON.stringify(list[2])).map((p) => p.pid)).toEqual([200]);
    expect(parseProcList(`\uFEFF${JSON.stringify(list)}\r\n`).length).toBe(list.length);
    expect(parseProcList(JSON.stringify({ value: list, Count: list.length })).length).toBe(list.length);
    expect(parseProcList("")).toBeNull();
    expect(parseProcList("not json")).toBeNull();
    expect(parseProcList("42")).toBeNull();
    const [p] = parseProcList(JSON.stringify([mk(4, 0, "", "System", null, null)]));
    expect(p).toEqual({ pid: 4, ppid: 0, creation: "", name: "System", exe: "", cmd: "" });
  });

  it("readPid: undefined for an absent file, waits for an empty file to get its number, returns a ready file's pid", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "readpid-"));
    try {
      expect(await readPid(path.join(dir, "absent.pid"), 2)).toBeUndefined();
      const late = path.join(dir, "late.pid");
      fs.writeFileSync(late, "");
      setTimeout(() => fs.writeFileSync(late, "4321"), 250);
      expect(await readPid(late, 30)).toBe(4321);
      const ready = path.join(dir, "ready.pid");
      fs.writeFileSync(ready, "77");
      expect(await readPid(ready, 1)).toBe(77);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("PowerShell is started by its absolute path under SystemRoot", () => {
    expect(powershellPath({ SystemRoot: "C:\\Windows" })).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(powershellPath({ windir: "D:\\Win" })).toBe("D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(powershellPath({})).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  });
});
