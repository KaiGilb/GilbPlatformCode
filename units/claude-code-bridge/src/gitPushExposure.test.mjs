// @vitest-environment node
/**
 * P.Sec.CredentialIsolation, Step.TokenOutOfEnv (batch 2): the push token seen from OUTSIDE. While a real git push is held at the server, another program of the same person
 * reads every process (the way a hostile one would) and must find no token; and the hostile settings a project or the bridge's own environment could carry do not run.
 *
 * MOCK: the remote is tests/gitPushHttpRemote.mjs behind a small proxy of this file (it can hold an answer); see the head of gitPushHttp.test.mjs for what that does and does not prove.
 * POSIX only. macOS reads processes with `ps -E`, Linux from /proc/<pid>/environ and cmdline. A reading is never printed; only counts are.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { execFile, execFileSync, spawn } from "node:child_process";
import * as B from "../bridge/bridge.mjs";
import { plainGit } from "./gitTestKit.mjs";
import { gitHttpBackendMissing, startMockGitHttpRemote } from "../tests/gitPushHttpRemote.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 120000, hookTimeout: 60000 });

const win = process.platform === "win32";
const REPO = { id: 4242, fullName: "octo/demo" };
const NOON = Date.UTC(2026, 11, 5, 12, 0, 0);
// Built at run time, so this file holds no literal that looks like a real GitHub token.
const token = (tag) => "gh" + "s_" + tag + crypto.randomBytes(18).toString("base64url");
const b64 = (t) => Buffer.from(t, "utf8").toString("base64");
/** Every form of a canary a reader should look for: plain, base64("x-access-token:" + t), base64(t), percent-encoded. */
const forms = (t) => [t, b64(`x-access-token:${t}`), b64(t), encodeURIComponent(t)];
const hits = (text, t) => forms(t).filter((f) => text.includes(f)).length;
const basic = (t) => `Basic ${b64(`x-access-token:${t}`)}`;
const HOLD_LIMIT_MS = 10_000;
/** The tests of the group that ran to their last line in this run (see the last test of the file). */
const ran = new Set();

const dirs = [];
const servers = [];
const kids = [];
afterEach(async () => {
  for (const k of kids.splice(0)) {
    try {
      k.kill("SIGKILL");
    } catch {
      /* gone */
    }
  }
  for (const s of servers.splice(0)) await s.close().catch(() => {});
  for (const d of dirs.splice(0)) await removeTestDir(d).catch(() => {});
});
const tmp = (prefix) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  dirs.push(d);
  return d;
};

/** One reading of every process this user can read: the text of its environment and its arguments, joined. Never printed. */
async function readProcesses() {
  if (process.platform === "darwin") {
    return await new Promise((resolve, reject) => {
      execFile("/bin/ps", ["-E", "-axww", "-o", "pid=,command="], { maxBuffer: 256 * 1024 * 1024 }, (e, out) => (e ? reject(e) : resolve({ text: out, count: out.split("\n").filter(Boolean).length })));
    });
  }
  const parts = [];
  let count = 0;
  let seenPids = 0;
  for (const pid of fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
    // These file reads are synchronous: without a turn for the event loop now and then, a loop of readings would starve every timer and the push itself (REAL: shown with a fake /proc, a setTimeout of 200 ms never fired).
    if (++seenPids % 50 === 0) await new Promise((r) => setImmediate(r));
    let any = false;
    for (const f of ["environ", "cmdline"]) {
      try {
        parts.push(fs.readFileSync(`/proc/${pid}/${f}`).toString("latin1").replace(/\0/g, "\n"));
        any = true;
      } catch {
        /* not ours, or gone */
      }
    }
    if (any) count++;
  }
  return { text: parts.join("\n"), count };
}

/** A bare repository <root>/octo/demo.git behind the mock git server, and a proxy in front of it that can HOLD the first answer that carries a login, or redirect it. */
async function startHeld(accept, { redirectTo, hold = true } = {}) {
  const root = tmp("push-exp-");
  const bare = path.join(root, "octo", "demo.git");
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  plainGit(bare, ["config", "http.receivepack", "true"]);
  const mock = await startMockGitHttpRemote({ root, token: accept });
  const state = { seen: [], held: null, released: false, expired: false };
  let release;
  const gate = new Promise((r) => (release = r));
  state.release = () => {
    state.released = true;
    release();
  };
  state.heldPromise = new Promise((r) => (state.onHeld = r));
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const auth = typeof req.headers.authorization === "string" ? req.headers.authorization : null;
      state.seen.push(auth);
      if (auth !== null && hold && state.held === null) {
        state.held = true;
        state.onHeld();
        const t = setTimeout(() => {
          state.expired = true;
          state.release();
        }, HOLD_LIMIT_MS);
        await gate;
        clearTimeout(t);
      }
      if (auth !== null && redirectTo) {
        res.writeHead(302, { location: `${redirectTo}${req.url}` });
        res.end();
        return;
      }
      const headers = { ...req.headers };
      delete headers.host;
      delete headers.connection;
      const up = http.request(mock.url + req.url, { method: req.method, headers }, (r) => {
        res.writeHead(r.statusCode ?? 500, r.headers);
        r.pipe(res);
      });
      up.on("error", () => {
        res.writeHead(502);
        res.end();
      });
      up.end(Buffer.concat(chunks));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const close = async () => {
    state.release();
    await new Promise((r) => server.close(r));
    await mock.close();
  };
  servers.push({ close });
  return { root, bare, url, port: server.address().port, mock, state };
}

const LOGIN_WAIT_MS = 20_000;
/** Waits until git has sent a login and the server holds it; fails with a clear message when git never does (or the push ended first) instead of waiting for ever. */
async function untilHeld(remote, r) {
  let timer;
  const limit = new Promise((_, rej) => (timer = setTimeout(() => rej(new Error(`git sent no login within ${LOGIN_WAIT_MS / 1000} s, so there was nothing to hold`)), LOGIN_WAIT_MS)));
  const ended = r.p.then((res) => {
    throw new Error(`the push ended before git sent a login: ${JSON.stringify({ pushed: res.pushed, code: res.code })}`);
  });
  try {
    await Promise.race([remote.state.heldPromise, limit, ended]);
  } finally {
    clearTimeout(timer);
    ended.catch(() => {});
  }
}
/** Fails (it never passes on an empty reading) when the held answer was let go by its time limit before the readings were done. */
function expectStillHeld(remote) {
  if (remote.state.expired) throw new Error(`the held request ran out of its ${HOLD_LIMIT_MS / 1000} s limit before the readings finished (a slow runner): the readings cannot count`);
}

/** A small server that counts what it is asked and answers 200 (the target of a redirect). */
async function startCounter() {
  const seen = [];
  const server = http.createServer((req, res) => {
    req.resume();
    seen.push(req.url);
    res.writeHead(200);
    res.end("x");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  servers.push({ close: () => new Promise((r) => server.close(r)) });
  return { url: `http://127.0.0.1:${server.address().port}`, seen };
}

/** A project with one commit and the bridge's private folder. */
function project() {
  const root = tmp("push-expp-");
  const folder = path.join(root, "proj");
  fs.mkdirSync(folder);
  plainGit(folder, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(folder, "a.txt"), "a\n");
  plainGit(folder, ["add", "a.txt"]);
  plainGit(folder, ["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "-m", "add a"]);
  return { root, folder, priv: path.join(root, "priv"), sha: plainGit(folder, ["rev-parse", "HEAD"]).trim() };
}
/** pushOnce through the real runner, every call written down. */
function push(pj, T, base, extra = {}) {
  const calls = [];
  const p = B.pushOnce({ folder: pj.folder, sha: pj.sha, repo: REPO, token: T, privateDir: pj.priv, now: () => NOON, remoteHttpBase: base, env: process.env, timeoutMs: 30000, run: async (c) => (calls.push(c), B.runPushGit(c)), ...extra });
  return { p, calls };
}
/** The pids of every process whose environment names this push's private git folder (the git chain). */
async function pushPids(pushgitName) {
  if (process.platform === "darwin") {
    const r = await readProcesses();
    return r.text.split("\n").filter((l) => l.includes(pushgitName)).map((l) => Number.parseInt(l.trim(), 10)).filter((n) => Number.isSafeInteger(n));
  }
  const out = [];
  for (const pid of fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
    try {
      if (fs.readFileSync(`/proc/${pid}/environ`).toString("latin1").includes(pushgitName)) out.push(Number(pid));
    } catch {
      /* not ours, or gone */
    }
  }
  return out;
}
/** What fd 3 of each pid is: `socket` (a socketpair), or the kind of anything else (file, fifo, named path). A pid with no fd 3 is left out. macOS: lsof (it must be there: no lsof is a FAILURE here, not a skip). Linux: /proc only. */
async function fd3Of(pids) {
  const found = [];
  if (process.platform === "linux") {
    for (const pid of pids) {
      let link;
      try {
        link = fs.readlinkSync(`/proc/${pid}/fd/3`);
      } catch {
        continue;
      }
      found.push({ pid, kind: link.startsWith("socket:[") ? "socket" : `other:${link.startsWith("/") ? "path" : link.split(":")[0]}` });
    }
    return found;
  }
  const out = await new Promise((resolve, reject) => {
    execFile("/usr/sbin/lsof", ["-a", "-p", pids.join(","), "-d", "3", "-F", "pft"], { maxBuffer: 16 * 1024 * 1024, timeout: 20000 }, (e, so) => {
      if (e && e.code === "ENOENT") return reject(new Error("lsof is not at /usr/sbin/lsof, so fd 3 of git's processes cannot be looked at: this test cannot prove anything on macOS without it"));
      resolve(so ?? "");
    });
  });
  let pid = null;
  let fd = null;
  for (const line of out.split("\n")) {
    const tag = line[0];
    const val = line.slice(1);
    if (tag === "p") pid = Number(val);
    else if (tag === "f") fd = val;
    else if (tag === "t" && fd === "3" && pid !== null) found.push({ pid, kind: val === "unix" ? "socket" : `other:${val}` });
  }
  return found;
}
/** The control child: a program with a canary of its own in its environment (proves the reading sees environments). */
function controlChild(canary) {
  const k = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { env: { ...process.env, CONTROL: canary }, stdio: "ignore" });
  kids.push(k);
  return k;
}
/** Five readings 100 ms apart, each searched for the token forms and both positive controls. Returns counts only. */
async function watch(T, control, pushgitName) {
  const out = { readings: 0, processes: 0, hits: 0, controlFound: 0, chainFound: 0 };
  for (let i = 0; i < 5; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, 100));
    const r = await readProcesses();
    out.readings++;
    out.processes = Math.max(out.processes, r.count);
    out.hits += hits(r.text, T);
    if (hits(r.text, control) > 0) out.controlFound++;
    if (r.text.includes(pushgitName)) out.chainFound++;
  }
  return out;
}

describe.skipIf(win || gitHttpBackendMissing())("the push token seen from outside (real git, loopback http MOCK)", () => {
  // Spec: P.Sec.CredentialIsolation — while git waits for the server, no process of this user shows the token, in any form, in its environment or arguments.
  it("A1: five readings of every process while the push is held, and back-to-back readings during the whole push, find no token; both positive controls are in the same held readings", async () => {
    const T = token("EXP1");
    const CONTROL = token("CTRL1");
    const remote = await startHeld(T);
    const pj = project();
    const control = controlChild(CONTROL);
    expect(control.pid).toBeGreaterThan(0);
    // The second sampler: readings back to back (no pause, but a turn of the event loop after each) from just before pushOnce starts until it ends. It ends in every case: by the flag, 400 readings or 30 s.
    let stopSampler = false;
    const sampler = (async () => {
      const o = { readings: 0, hits: 0 };
      const end = Date.now() + 30_000;
      while (!stopSampler && o.readings < 400 && Date.now() < end) {
        const rd = await readProcesses();
        o.readings++;
        o.hits += hits(rd.text, T);
        await new Promise((res) => setImmediate(res));
      }
      return o;
    })();
    let res;
    let w;
    let sampled;
    try {
      const r = push(pj, T, remote.url);
      await untilHeld(remote, r);
      await vi.waitFor(() => expect(r.calls).toHaveLength(1));
      const pushgit = path.basename(r.calls[0].env.GIT_DIR);
      expect(pushgit).toMatch(/^pushgit-\d+-[0-9a-f]{12}$/);
      // The control child must be running before the first reading.
      await new Promise((res2) => setTimeout(res2, 100));
      w = await watch(T, CONTROL, pushgit);
      expectStillHeld(remote);
      remote.state.release();
      res = await r.p;
    } finally {
      stopSampler = true;
      remote.state.release();
      sampled = await sampler;
    }
    console.log(`[exposure A1 sampler] ${sampled.readings} back-to-back readings from before pushOnce until it ended, token hits ${sampled.hits}`);
    expect(sampled.readings).toBeGreaterThanOrEqual(5);
    expect(sampled.hits).toBe(0);
    console.log(`[exposure A1] ${w.readings} readings, up to ${w.processes} processes each, token hits ${w.hits}, control found in ${w.controlFound}/${w.readings}, git chain (${"pushgit-"} folder in an environment) found in ${w.chainFound}/${w.readings}`);
    expect(w.hits).toBe(0);
    expect(w.controlFound).toBe(w.readings);
    expect(w.chainFound).toBe(w.readings);
    expect(res).toMatchObject({ pushed: true, branch: "main" });
    expect(remote.state.seen[0]).toBeNull();
    expect(remote.state.seen.filter((a) => a !== null).every((a) => a === basic(T))).toBe(true);
    expect(remote.state.seen.some((a) => a === basic(T))).toBe(true);
    expect(plainGit(remote.bare, ["rev-parse", "refs/heads/main"]).trim()).toBe(pj.sha);
    ran.add("A1"); // the very last statement: only a test that reached its end says it ran
  });

  // Spec: P.Sec.CredentialIsolation — the same watcher DOES find the token in the old shape (the header in GIT_CONFIG_VALUE_0), so a green A1 means something.
  it("A2: the same watcher finds the token in a git child started with the old shape", async () => {
    const T = token("EXP2");
    const CONTROL = token("CTRL2");
    const remote = await startHeld(T);
    const pj = project();
    const control = controlChild(CONTROL);
    expect(control.pid).toBeGreaterThan(0);
    // The old shape is this test's own now (Step.WinInProcessPush: the bridge no longer builds it for win32): the bridge's env for a win32 push (no helper, no token) plus the token
    // as git's http.<url>.extraHeader config value, appended here. It stays the positive control for what A1 looks for. Run here against the same held server.
    // The empty file and the hooks place are this test's own; the home is a Windows-looking absolute path (pushChildEnv judges it by win32 rules) that means nothing to git here.
    const dir = tmp("push-expo-");
    const nul = path.join(dir, "empty");
    fs.writeFileSync(nul, "");
    const url = `${remote.url}/octo/demo.git`;
    const bridgeEnv = B.pushChildEnv({ token: T, remoteUrl: url, parentEnv: process.env, home: "C:\\old-shape-home", gitDir: path.join(pj.folder, ".git"), workTree: pj.folder, platform: "win32", nul, hooksPath: "/dev/null", allowLoopbackHttp: true });
    expect(Object.values(bridgeEnv).some((v) => String(v).includes(T) || String(v).includes(Buffer.from(`x-access-token:${T}`).toString("base64")))).toBe(false);
    const at = Number(bridgeEnv.GIT_CONFIG_COUNT);
    const env = { ...bridgeEnv, GIT_CONFIG_COUNT: String(at + 1), [`GIT_CONFIG_KEY_${at}`]: `http.${url}.extraHeader`, [`GIT_CONFIG_VALUE_${at}`]: `Authorization: ${basic(T)}` };
    expect(env[`GIT_CONFIG_VALUE_${at}`]).toBe(`Authorization: ${basic(T)}`);
    env.HOME = dir; // win32's USERPROFILE/HOME mean nothing here; git reads HOME on this system (an empty folder)
    const calls = [];
    const p = B.runPushGit({ bin: "git", args: ["push", "--porcelain", "--no-verify", url, `${pj.sha}:refs/heads/main`], env, cwd: dir, timeoutMs: 30000 });
    calls.push(p);
    await untilHeld(remote, { p });
    await new Promise((res) => setTimeout(res, 100));
    // The old child has no pushgit- folder; its git dir is the project's, named by the project folder.
    const w = await watch(T, CONTROL, path.basename(pj.folder));
    expectStillHeld(remote);
    remote.state.release();
    const end = await p;
    console.log(`[exposure A2] old shape: ${w.readings} readings, token hits ${w.hits} (must be >= 1), control found in ${w.controlFound}/${w.readings}`);
    expect(w.hits).toBeGreaterThanOrEqual(1);
    expect(w.controlFound).toBe(w.readings);
    expect(end.code).toBe(0);
    expect(remote.state.seen.some((a) => a === basic(T))).toBe(true);
    ran.add("A2"); // the very last statement: only a test that reached its end says it ran
  });

  // Spec: P.Sec.CredentialIsolation, RuleOneHelper — no credential helper of the project, of the bridge's own environment or of the person's home is ever run.
  it("A3: helpers set in the project's .git/config, in GIT_CONFIG_* and in a .gitconfig of HOME are never run", async () => {
    const T = token("EXP3");
    const remote = await startHeld(T, { hold: false });
    const pj = project();
    const marks = tmp("push-expm-");
    const mk = (n) => path.join(marks, n);
    const helper = (n) => `!touch ${mk(`marker-${n}`)}; cat > ${mk(`file-${n}`)}`;
    fs.appendFileSync(path.join(pj.folder, ".git", "config"), `[credential]\n\thelper = "${helper("repo")}"\n[credential "http://127.0.0.1:${remote.port}"]\n\thelper = "${helper("repo-url")}"\n`);
    const home = tmp("push-exph-");
    fs.writeFileSync(path.join(home, ".gitconfig"), `[credential]\n\thelper = "${helper("home")}"\n[credential "http://127.0.0.1:${remote.port}"]\n\thelper = "${helper("home-url")}"\n`);
    const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: home, GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: helper("env"), GIT_CONFIG_KEY_1: `credential.http://127.0.0.1:${remote.port}.helper`, GIT_CONFIG_VALUE_1: helper("env-url") };
    const res = await push(pj, T, remote.url, { env }).p;
    expect(res).toMatchObject({ pushed: true, branch: "main" });
    expect(fs.readdirSync(marks)).toEqual([]);
    // Positive control: the same helper line, given to a git of its own, DOES run (so the markers could have appeared).
    try {
      execFileSync("git", ["-c", `credential.helper=${helper("ctl")}`, "credential", "fill"], { input: "protocol=http\nhost=127.0.0.1\n\n", env: { PATH: process.env.PATH, HOME: home, GIT_TERMINAL_PROMPT: "0", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }, stdio: ["pipe", "ignore", "ignore"] });
    } catch {
      /* the helper gave no login, so git fails: that is fine here */
    }
    expect(fs.readdirSync(marks)).toEqual(["file-ctl", "marker-ctl"]);
  });

  // Spec: P.Sec.CredentialIsolation, RuleNoHook — no hook, fsmonitor, ssh command or program found in the project folder is run by the push.
  it("A4: hooks, core.hooksPath, core.fsmonitor, core.sshCommand and look-alike programs in the project are never run", async () => {
    const T = token("EXP4");
    const remote = await startHeld(T, { hold: false });
    const pj = project();
    const marks = tmp("push-expm-");
    const mk = (n) => path.join(marks, n);
    const script = (n) => `#!/bin/sh\ntouch ${mk(`marker-${n}`)}\ncat <&3 > ${mk(`file-${n}`)} 2>/dev/null\nexit 0\n`;
    const hooks = path.join(pj.folder, ".git", "hooks");
    fs.mkdirSync(hooks, { recursive: true });
    for (const n of ["pre-push", "post-update", "reference-transaction", "post-checkout"]) fs.writeFileSync(path.join(hooks, n), script(n), { mode: 0o755 });
    const mine = path.join(pj.root, "my-hooks");
    fs.mkdirSync(mine);
    for (const n of ["pre-push", "post-update", "reference-transaction", "post-checkout"]) fs.writeFileSync(path.join(mine, n), script(`mine-${n}`), { mode: 0o755 });
    const prog = path.join(pj.root, "marker-program");
    fs.writeFileSync(prog, script("program"), { mode: 0o755 });
    fs.appendFileSync(path.join(pj.folder, ".git", "config"), `[core]\n\thooksPath = ${mine}\n\tfsmonitor = ${prog}\n\tsshCommand = ${prog}\n`);
    for (const n of ["sh", "git-remote-http", "git-credential-x", "git"]) fs.writeFileSync(path.join(pj.folder, n), script(`file-${n}`), { mode: 0o755 });
    const res = await push(pj, T, remote.url).p;
    expect(res).toMatchObject({ pushed: true, branch: "main" });
    expect(fs.readdirSync(marks)).toEqual([]);
    expect(remote.state.seen.some((a) => a === basic(T))).toBe(true);
    // Positive control: one of these scripts, run by hand, does write its marker and copy fd 3 (so the markers could have appeared).
    execFileSync("/bin/sh", ["-c", `${path.join(hooks, "pre-push")} 3<${path.join(pj.folder, "a.txt")}`]);
    expect(fs.readdirSync(marks).sort()).toEqual(["file-pre-push", "marker-pre-push"]);
    expect(fs.readFileSync(mk("file-pre-push"), "utf8")).toBe("a\n");
  });

  // Spec: P.Sec.CredentialIsolation — fd 3 belongs to git only: looked at on git's own processes while the push is held, it is a socket (never a file, fifo or named path), and no other program can open or read it.
  it("A5: while the push is held, fd 3 of git's processes is a socket and no other program can open or read it", async () => {
    const T = token("EXP5");
    const remote = await startHeld(T);
    const pj = project();
    const r = push(pj, T, remote.url);
    await untilHeld(remote, r);
    await vi.waitFor(() => expect(r.calls).toHaveLength(1));
    const pushgit = path.basename(r.calls[0].env.GIT_DIR);
    // The processes of this push: those that have its private folder name in their environment (as the watcher finds the git chain).
    const pids = await pushPids(pushgit);
    expect(pids.length).toBeGreaterThanOrEqual(1);
    const fd3 = await fd3Of(pids);
    console.log(`[exposure A5] ${pids.length} processes of the push, ${fd3.length} with an fd 3: ${fd3.map((x) => x.kind).join(",")}`);
    // Positive control: at least one git process has an fd 3 at all (a process without one is fine).
    expect(fd3.length).toBeGreaterThanOrEqual(1);
    for (const f of fd3) expect(f.kind, `pid ${f.pid}`).toBe("socket");
    // Another program of the test: it has no fd 3 (a shell, not node, whose own fd 3 is its event loop's), and /dev/fd/3 is an error with no bytes.
    const shell = async (cmd) =>
      await new Promise((resolve) => {
        const k = spawn("/bin/sh", ["-c", cmd], { stdio: ["ignore", "pipe", "pipe"] });
        kids.push(k);
        let so = "";
        let se = "";
        k.stdout.on("data", (d) => (so += d));
        k.stderr.on("data", (d) => (se += d));
        // Bounded: a descriptor that blocks (a fifo) would wait for ever, and a block counts as a failure.
        const t = setTimeout(() => {
          k.kill("SIGKILL");
          resolve({ code: null, so, se, timedOut: true });
        }, 5000);
        k.on("close", (code) => {
          clearTimeout(t);
          resolve({ code, so, se, timedOut: false });
        });
      });
    for (const cmd of ["cat <&3", "cat /dev/fd/3"]) {
      const out = await shell(cmd);
      expect(out.timedOut, `${cmd} blocked for 5 s`).toBe(false);
      expect(out.code, cmd).not.toBe(0);
      expect(out.se, cmd).toMatch(/Bad file descriptor|No such|Not a directory|Operation not|denied/i);
      expect(out.so, cmd).toBe("");
    }
    // Linux: the descriptor of another process, opened by path, is refused too (a socket cannot be opened this way).
    if (process.platform === "linux") {
      for (const f of fd3) {
        const out = await shell(`cat /proc/${f.pid}/fd/3`);
        expect(out.timedOut, `cat /proc/${f.pid}/fd/3 blocked for 5 s`).toBe(false);
        expect(out.code, `pid ${f.pid}`).not.toBe(0);
        expect(out.so).toBe("");
      }
    }
    expectStillHeld(remote);
    remote.state.release();
    expect(await r.p).toMatchObject({ pushed: true });
    ran.add("A5"); // the very last statement: only a test that reached its end says it ran
  });

  // Spec: P.Sec.CredentialIsolation — a redirect after the login goes nowhere: the second server is not asked at all.
  it("A6: a 401 and then a 302 to another server: the other server sees no request", async () => {
    const T = token("EXP6");
    const other = await startCounter();
    const remote = await startHeld(T, { redirectTo: other.url, hold: false });
    const pj = project();
    const res = await push(pj, T, remote.url).p;
    await new Promise((r) => setTimeout(r, 300));
    expect(res.pushed).toBe(false);
    expect(hits(res.detail ?? "", T)).toBe(0);
    expect(remote.state.seen[0]).toBeNull();
    expect(remote.state.seen.some((a) => a === basic(T))).toBe(true);
    expect(other.seen).toEqual([]);
  });

  // A credential helper planted in the push's PRIVATE git dir config, when git is about to run, must not get the login: the child's own `credential.helper=` reset comes after it.
  const plant = (text) => async (c) => {
    fs.appendFileSync(path.join(c.env.GIT_DIR, "config"), text);
    return B.runPushGit(c);
  };

  // Spec: P.Sec.CredentialIsolation, RuleOneHelper — the reset: a helper in the private git config is cleared by the first entry of pushChildConfig.
  it("A7: a credential helper planted in the push's private git dir config gets nothing (no marker, no file)", async () => {
    const T = token("EXP7");
    const remote = await startHeld(T, { hold: false });
    const pj = project();
    const marks = tmp("push-expm-");
    const mk = (n) => path.join(marks, n);
    // In a git config file an unquoted `;` starts a comment, so the value is quoted (REAL: unquoted, git ran only `f() { touch <marker>` and the test proved nothing).
    const helper = `!f() { touch ${mk("marker")}; cat <&3 > ${mk("file-fd3")}; cat > ${mk("file-stdin")}; }; f`;
    const res = await push(pj, T, remote.url, { run: plant(`[credential]\n\thelper = "${helper}"\n`) }).p;
    expect(res).toMatchObject({ pushed: true, branch: "main" });
    expect(fs.readdirSync(marks)).toEqual([]);
    expect(remote.state.seen.some((a) => a === basic(T))).toBe(true);
    ran.add("A7"); // the very last statement: only a test that reached its end says it ran
  });

  // Spec: P.Sec.CredentialIsolation, RuleOneOrigin — the helper is bound to the one origin: a url rewrite planted in the private config sends git to another server, which never gets the login.
  it("A8: a url insteadOf planted in the private git dir config sends git to a second server, which sees no Authorization", async () => {
    const T = token("EXP8");
    const remote = await startHeld(T, { hold: false });
    const second = [];
    const sv = http.createServer((req, res) => {
      req.resume();
      second.push(typeof req.headers.authorization === "string" ? req.headers.authorization : null);
      res.writeHead(401, { "www-authenticate": 'Basic realm="x"' });
      res.end("no");
    });
    await new Promise((r) => sv.listen(0, "127.0.0.1", r));
    servers.push({ close: () => new Promise((r) => sv.close(r)) });
    const port2 = sv.address().port;
    const pj = project();
    const res = await push(pj, T, remote.url, { run: plant(`[url "http://127.0.0.1:${port2}/"]\n\tinsteadOf = http://127.0.0.1:${remote.port}/\n`) }).p;
    expect(res.pushed).toBe(false);
    // Positive control: git did go to the second server.
    expect(second.length).toBeGreaterThanOrEqual(1);
    expect(second.every((a) => a === null)).toBe(true);
    expect(hits(res.detail ?? "", T)).toBe(0);
    // And the first server was never asked.
    expect(remote.state.seen).toEqual([]);
    ran.add("A8"); // the very last statement: only a test that reached its end says it ran
  });
});

// Spec: P.Sec.CredentialIsolation — a skipped exposure test must not look green. CI prints only PASS, and a skip reads as PASS, so on CI these two say it out loud.
it.skipIf(win)("on CI this runner has git http-backend, so the exposure tests are not skipped", () => {
  if (!process.env.CI) return;
  expect(gitHttpBackendMissing(), "This runner has no git http-backend, so the exposure tests were skipped and prove nothing.").toBe(false);
});

it.skipIf(win || !process.env.CI)("on CI A1, A2, A5, A7 and A8 each ran to their last line in this run", () => {
  expect([...ran].sort()).toEqual(["A1", "A2", "A5", "A7", "A8"]);
});
