// @vitest-environment node
// Step.WinInProcessPush, PR4: the in-process push as pushOnce runs it on win32, against git's own `git http-backend` served on 127.0.0.1 (port 0) by tests/gitPushHttpRemote.mjs.
// LOOPBACK only; it still passes with the network off. `platform: "win32"` is NAMED to pushOnce (the module takes the platform as a parameter), so the in-process path runs on every system;
// on Windows CI it is also the real platform. What the wrapper does besides git's own answers (a stall, 401) is a GUESS of GitHub, not measured on GitHub (Rule_Code_testing.RuleTestFakePlatform).
// The token is a made-up string (tests/winPushFixture.mjs); every spawn is spied (the runner of pushOnce and the spawn of pack-objects).
import { afterEach, describe, expect, it, vi } from "vitest";
// A harness wait, not a Value: these tests run real git and git http-backend (many processes each), as the other real-process files of this unit do (closeGitSave, bgLong). At machine load 45 the 5 s default cut tests that pass alone; a real hang still fails.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
import fs from "node:fs";
import path from "node:path";
import * as B from "../../bridge/bridge.mjs";
import { gitHttpBackendMissing } from "../../tests/gitPushHttpRemote.mjs";
import { BASIC, holdsToken, makeFixture, NOON, SYNC, TOKEN } from "../../tests/winPushFixture.mjs";
import { plainGit } from "../gitTestKit.mjs";
import { runWinPush, winPushApplies } from "./index.ts";

const open = [];
afterEach(async () => {
  for (const f of open.splice(0)) await f.close();
});
const fixture = async (o) => {
  const fx = await makeFixture(o);
  open.push(fx);
  return fx;
};
const filesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : [])) : []);

describe("the entry of the module", () => {
  // Spec: Step.WinInProcessPush R1 — one platform seam: win32 and an https (or loopback http) remote go in-process; a file: remote and every other platform stay on git push.
  it("winPushApplies: win32 with https or loopback http, nothing else", () => {
    // Wrong reading: an all-platform switch (the in-process path on macOS and Linux too), or file: remotes on win32 going in-process (no token is involved there).
    expect(winPushApplies("win32", "https://github.com/octo/demo.git")).toBe(true);
    expect(winPushApplies("win32", "http://127.0.0.1:5000/octo/demo.git")).toBe(true);
    for (const platform of ["darwin", "linux", "freebsd"]) expect(winPushApplies(platform, "https://github.com/octo/demo.git")).toBe(false);
    for (const url of ["file:///r/octo/demo.git", "http://github.com/octo/demo.git", "http://localhost:5000/octo/demo.git", "http://127.0.0.2:5000/o/d.git", "ssh://git@github.com/o/d.git", ""]) expect(winPushApplies("win32", url), url).toBe(false);
  });
  it("runWinPush is exported by the entry and is the function pushOnce calls", () => {
    expect(typeof runWinPush).toBe("function");
  });
});

describe.skipIf(gitHttpBackendMissing())("pushOnce on the in-process path, against git http-backend (REAL git answers)", () => {
  // Spec: Step.WinInProcessPush — a push of a new commit to a remote that has no ref: GET info/refs with the Authorization header at once (no 401 round), then POST; the commit is on the remote; git was asked nothing.
  it("pushes the first commit of an empty remote to main in one try: the header on every request, no runner call, pack-objects without ^ and without --thin", async () => {
    // Wrong reading: the header is sent only after a 401 (git's way), or a first push is treated as non-fast-forward and goes to the sync branch.
    const fx = await fixture();
    const sha = fx.commit("a.txt");
    const res = await fx.push(sha);
    expect(res).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.remoteRef("main")).toBe(sha);
    expect(fx.remoteBranches()).toEqual(["main"]);
    expect(fx.mock.seen.map((r) => [r.method, r.status, r.authorization])).toEqual([["GET", 200, BASIC], ["POST", 200, BASIC]]);
    expect(fx.calls).toHaveLength(0);
    expect(fx.spawns).toHaveLength(1);
    expect(fx.spawns[0].args.slice(-4)).toEqual(["pack-objects", "--stdout", "--revs", "-q"]);
  });
  // Spec: Step.WinInProcessPush — a fast-forward of a known remote tip: merge-base --is-ancestor decides (exit 0), the pack is thin, the remote moves to the new commit.
  it("fast-forwards main from a tip it has: rev-parse, then merge-base --is-ancestor, then a thin pack", async () => {
    // Wrong reading: --thin is used without a known base, or the ancestor test is skipped when the tip is known.
    const fx = await fixture();
    const a = fx.commit("a.txt");
    expect(await fx.push(a)).toMatchObject({ pushed: true, branch: "main" });
    const b = fx.commit("b.txt");
    fx.calls.length = 0;
    fx.spawns.length = 0;
    expect(await fx.push(b)).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.remoteRef("main")).toBe(b);
    expect(fx.calls.map((c) => c.args.filter((x) => ["rev-parse", "merge-base"].includes(x)))).toEqual([["rev-parse"], ["merge-base"]]);
    expect(fx.calls[1].args.slice(-3)).toEqual(["--is-ancestor", a, b]);
    expect(fx.spawns[0].args.slice(-5)).toEqual(["pack-objects", "--stdout", "--revs", "-q", "--thin"]);
    // The remote holds a complete history after a thin push.
    expect(plainGit(fx.bare, ["fsck", "--strict", "--no-progress"]).length).toBeGreaterThanOrEqual(0);
  });
  // Spec: Step.WinInProcessPush — the same commit already on main: git says "up to date" and exits 0; nothing is sent.
  it("an up-to-date main is pushed without a POST and without pack-objects", async () => {
    const fx = await fixture();
    const a = fx.commit("a.txt");
    await fx.push(a);
    fx.mock.seen.length = 0;
    fx.spawns.length = 0;
    expect(await fx.push(a)).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.mock.seen.map((r) => r.method)).toEqual(["GET"]);
    expect(fx.spawns).toHaveLength(0);
  });
  // Spec: Step.WinInProcessPush — main holds history the local repo has never seen (the common non-fast-forward): it is not a fast-forward, nothing is sent to main, the commit goes to gilb/sync-<date>.
  it("main moved by another clone (its tip is not in the local repo): the commit goes to the sync branch, main is untouched, 2 tries", async () => {
    // Wrong reading: merge-base --is-ancestor on a tip that is not local exits 128 and the push ends as "unknown" instead of falling back.
    const fx = await fixture();
    const other = path.join(fx.root, "other");
    fs.mkdirSync(other);
    plainGit(other, ["init", "-q", "-b", "main"]);
    fs.writeFileSync(path.join(other, "x"), "x");
    plainGit(other, ["add", "x"]);
    plainGit(other, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", "other"]);
    plainGit(other, ["push", "-q", fx.bare, "HEAD:refs/heads/main"]);
    const theirs = plainGit(other, ["rev-parse", "HEAD"]).trim();
    const mine = fx.commit("a.txt");
    const res = await fx.push(mine);
    expect(res).toMatchObject({ pushed: true, branch: SYNC, tries: 2 });
    expect(fx.remoteRef("main")).toBe(theirs);
    expect(fx.remoteRef(SYNC)).toBe(mine);
    expect(fx.calls.map((c) => c.args.find((x) => x === "merge-base"))).toEqual([undefined]);
    // One GET serves both branches: the advertisement is read once.
    expect(fx.mock.seen.filter((r) => r.method === "GET")).toHaveLength(1);
  });
  it("main diverged from a tip the local repo has: merge-base exits 1, the sync branch gets the commit; the next commit of the day fast-forwards the same sync branch", async () => {
    const fx = await fixture();
    const base = fx.commit("a.txt");
    const sideBase = fx.commit("b.txt");
    plainGit(fx.folder, ["push", "-q", fx.bare, `${sideBase}:refs/heads/main`]);
    plainGit(fx.folder, ["checkout", "-q", "-b", "side", base]);
    const mine = fx.commit("c.txt");
    expect(await fx.push(mine)).toMatchObject({ pushed: true, branch: SYNC, tries: 2 });
    expect(fx.remoteRef("main")).toBe(sideBase);
    const next = fx.commit("d.txt");
    const res = await fx.push(next);
    expect(res).toMatchObject({ pushed: true, branch: SYNC, tries: 2 });
    expect(fx.remoteRef(SYNC)).toBe(next);
    expect(fx.remoteRef("main")).toBe(sideBase);
  });
  // Spec: Step.WinInProcessPush — main and the day's sync branches (-2 … -9) all hold other history: nothing is pushed, and the answer says so (unknown, no retry).
  it("when main and all nine sync branches hold other history, nothing is pushed", async () => {
    const fx = await fixture();
    const base = fx.commit("a.txt");
    const names = ["main", SYNC, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${SYNC}-${n}`)];
    plainGit(fx.folder, ["checkout", "-q", "-b", "side", base]);
    for (const [i, name] of names.entries()) {
      const c = fx.commit(`s${i}.txt`);
      plainGit(fx.folder, ["push", "-q", fx.bare, `${c}:refs/heads/${name}`]);
    }
    plainGit(fx.folder, ["checkout", "-q", "-b", "mine", base]);
    const res = await fx.push(fx.commit("mine.txt"));
    expect(res).toMatchObject({ pushed: false, code: "unknown", retry: false, tries: 10 });
    expect(res.detail).toContain("hold other history");
    expect(fx.mock.seen.filter((r) => r.method === "POST")).toHaveLength(0);
  });
  // Spec: Step.WinInProcessPush — a file: remote has no token, so on win32 it stays on `git push` (the same pushOnce, the runner is asked for the push).
  it("a file: remote on win32 still goes through git push", async () => {
    // Wrong reading: every remote on win32 goes in-process.
    const fx = await fixture();
    const sha = fx.commit("a.txt");
    const remoteRoot = path.join(fx.root, "fileremote");
    const bare = path.join(remoteRoot, "octo", "demo.git");
    fs.mkdirSync(path.dirname(bare), { recursive: true });
    plainGit(fx.root, ["init", "-q", "--bare", "-b", "main", bare]);
    const res = await fx.push(sha, { remoteHttpBase: undefined, remoteBase: `file:///${remoteRoot.replace(/\\/g, "/").replace(/^\//, "")}` });
    expect(res).toMatchObject({ pushed: true, branch: "main" });
    expect(fx.calls.some((c) => c.args.includes("push"))).toBe(true);
    expect(fx.spawns).toHaveLength(0);
  });
});

describe.skipIf(gitHttpBackendMissing())("the canary: the token is in no child environment and no child argv on the win32 path", () => {
  /** True when the call (program, arguments, working folder, every environment value and key) holds the token in any form. */
  const callHoldsToken = (c) => [c.bin, c.cwd, ...c.args, ...Object.keys(c.env ?? {}), ...Object.values(c.env ?? {}).map(String)].some(holdsToken);
  // Spec: Step.WinInProcessPush ACCEPT B — plant a fake token, spy on every spawn, assert it appears nowhere: not in an argument, an environment value, a working folder, a file of the bridge's state, the project's .git or the result.
  it("a first push and a fast-forward push: every runner call and every pack-objects spawn is free of the token, and so is every file and the result", async () => {
    // Wrong reading: only the runner's calls are spied (pack-objects, started by the module itself, is not), or only the argv is looked at and the env is not.
    const fx = await fixture();
    const results = [await fx.push(fx.commit("a.txt")), await fx.push(fx.commit("b.txt")), await fx.push(fx.commit("c.txt"))];
    expect(results.map((r) => r.pushed)).toEqual([true, true, true]);
    // The spies saw real work: rev-parse and merge-base through the runner, and three pack-objects (one without a base, two thin).
    expect(fx.calls.length).toBeGreaterThanOrEqual(4);
    expect(fx.spawns).toHaveLength(3);
    for (const c of [...fx.calls, ...fx.spawns.map((s) => ({ bin: s.bin, args: s.args, cwd: s.opts.cwd, env: s.opts.env }))]) expect(callHoldsToken(c), `${c.args.slice(-4).join(" ")}`).toBe(false);
    expect(fx.spawns.every((s) => s.opts.shell === undefined && s.opts.windowsHide === true && Array.isArray(s.args))).toBe(true);
    // Positive controls: the detector finds the token where it is put, and the token DID travel, as the Authorization header only.
    expect(callHoldsToken({ bin: "git", cwd: "/", args: ["push"], env: { GIT_CONFIG_VALUE_0: `Authorization: ${BASIC}` } })).toBe(true);
    expect(callHoldsToken({ bin: "git", cwd: "/", args: [`--x=${TOKEN}`], env: {} })).toBe(true);
    expect(fx.mock.seen.length).toBeGreaterThanOrEqual(6);
    expect(fx.mock.seen.every((r) => r.authorization === BASIC)).toBe(true);
    // No file of the bridge's state, the project, the remote's own files (a pack or a ref), and nothing returned.
    for (const f of [...filesUnder(fx.priv), ...filesUnder(path.join(fx.folder, ".git")), ...filesUnder(fx.bare)]) expect(holdsToken(fs.readFileSync(f, "latin1")), path.basename(f)).toBe(false);
    expect(holdsToken(JSON.stringify(results))).toBe(false);
  });
  it("a refused push (wrong token) puts the token in no result text, and the temp folder of the pack is gone", async () => {
    const fx = await fixture();
    const sha = fx.commit("a.txt");
    fx.mock.setToken("another-token");
    const res = await fx.push(sha);
    expect(res).toMatchObject({ pushed: false, code: "auth", retry: false, tries: 1 });
    expect(holdsToken(JSON.stringify(res))).toBe(false);
    expect(fx.spawns).toHaveLength(0);
    expect(filesUnder(fx.priv).filter((f) => /spool-/.test(f))).toEqual([]);
  });
});

/** A clock that only moves when the test says so, and timers that fire only when the test says so (no real time is waited for). */
function fakeClock(start = 1_000_000) {
  const c = { t: start, timers: [] };
  c.now = () => c.t;
  c.setTimer = (fn, ms) => {
    const timer = { fn, ms, cancelled: false };
    c.timers.push(timer);
    return () => {
      timer.cancelled = true;
    };
  };
  return c;
}
const waitUntil = async (cond) => {
  for (let i = 0; i < 1000 && !cond(); i++) await new Promise((r) => setTimeout(r, 10));
  if (!cond()) throw new Error("waitUntil: not true after 10 s");
};

describe.skipIf(gitHttpBackendMissing())("the time limits of the in-process push (a fake clock; the stalling server is the wrapper's, a GUESS of a hung connection)", () => {
  // Spec: Step.WinInProcessPush — deadlineAt bounds the whole push: with less than minStartMs left nothing is started; no request, no git, tries 0, the deadline result (network, retry).
  it("with less than minStartMs left, nothing is begun: no request, no spawn, the deadline answer", async () => {
    // Wrong reading: the deadline is only checked after the first request, so a push that cannot finish still opens a connection.
    const fx = await fixture();
    const clock = fakeClock();
    const res = await fx.push(fx.commit("a.txt"), { deadlineAt: clock.t + 9_999, minStartMs: 10_000, winPush: { clock } });
    expect(res).toMatchObject({ pushed: false, code: "network", retry: true, deadline: true, tries: 0 });
    expect(fx.mock.seen).toHaveLength(0);
    expect(fx.spawns).toHaveLength(0);
    const ok = await fx.push(fx.commit("b.txt"), { deadlineAt: clock.t + 10_000, minStartMs: 10_000, winPush: { clock } });
    expect(ok).toMatchObject({ pushed: true, branch: "main" });
  });
  // Spec: Step.WinInProcessPush — one signal from deadlineAt ends the GET: the window is what is left of the deadline, and when it fires the request is closed and the answer is the deadline one.
  it("a server that holds the GET: the window is what is left of deadlineAt; firing it ends the push as deadline, retry true", async () => {
    // Wrong reading: the window is the per-push limit (2 minutes) and not what is left of deadlineAt.
    const fx = await fixture({ override: () => "stall" });
    const clock = fakeClock();
    const p = fx.push(fx.commit("a.txt"), { deadlineAt: clock.t + 15_000, minStartMs: 10_000, winPush: { clock } });
    await waitUntil(() => fx.mock.seen.length === 1);
    expect(clock.timers.map((t) => t.ms)).toEqual([15_000]);
    clock.timers[0].fn();
    const res = await p;
    expect(res).toMatchObject({ pushed: false, code: "network", retry: true, deadline: true, tries: 1 });
    await waitUntil(() => fx.mock.seen[0].closed === true);
    expect(clock.timers[0].cancelled).toBe(true);
  });
  it("a server that holds the POST: the pack-objects temp folder is removed and the answer is the deadline one", async () => {
    const fx = await fixture({ override: (q) => (q.method === "POST" ? "stall" : undefined) });
    const clock = fakeClock();
    const p = fx.push(fx.commit("a.txt"), { deadlineAt: clock.t + 20_000, minStartMs: 10_000, winPush: { clock } });
    await waitUntil(() => fx.mock.seen.length === 2);
    expect(filesUnder(fx.priv).some((f) => /spool-[^/\\]+[/\\]pack$/.test(f))).toBe(true);
    clock.timers[0].fn();
    expect(await p).toMatchObject({ pushed: false, code: "network", retry: true, deadline: true });
    expect(filesUnder(fx.priv).filter((f) => /spool-/.test(f))).toEqual([]);
  });
  // Spec: Step.WinInProcessPush — without a deadline each push gets the usual per-push limit (timeoutMs); when it is up the push is a network failure to try again, and it is not the deadline answer.
  it("the per-push limit: the window is timeoutMs, and firing it is a network failure that retries and is not a deadline", async () => {
    const fx = await fixture({ override: () => "stall" });
    const clock = fakeClock();
    const p = fx.push(fx.commit("a.txt"), { timeoutMs: 777, winPush: { clock } });
    await waitUntil(() => fx.mock.seen.length === 1);
    expect(clock.timers.map((t) => t.ms)).toEqual([777]);
    clock.timers[0].fn();
    const res = await p;
    expect(res).toMatchObject({ pushed: false, code: "network", retry: true, tries: 1 });
    expect(res.deadline).toBeUndefined();
    expect(res.detail).toContain("too long");
  });
});
