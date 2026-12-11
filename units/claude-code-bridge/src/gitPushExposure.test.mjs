// @vitest-environment node
/**
 * P.Sec.CredentialIsolation, Step.TokenOutOfEnv (batch 2): the push token seen from OUTSIDE. While a real git push is held at the server, another program of the same person
 * reads every process (the way a hostile one would) and must find no token; and the hostile settings a project or the bridge's own environment could carry do not run.
 *
 * MOCK: the remote is src/gitPushHttpRemote.mjs behind a small proxy of this file (it can hold an answer); see the head of gitPushHttp.test.mjs for what that does and does not prove.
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
import { gitHttpBackendMissing, startMockGitHttpRemote } from "./gitPushHttpRemote.mjs";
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
  for (const pid of fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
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
  const state = { seen: [], held: null, released: false };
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
        const t = setTimeout(state.release, HOLD_LIMIT_MS);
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
  it("A1: five readings of every process, while the push is held, find no token; both positive controls are in the same readings", async () => {
    const T = token("EXP1");
    const CONTROL = token("CTRL1");
    const remote = await startHeld(T);
    const pj = project();
    const control = controlChild(CONTROL);
    expect(control.pid).toBeGreaterThan(0);
    const r = push(pj, T, remote.url);
    await remote.state.heldPromise;
    await vi.waitFor(() => expect(r.calls).toHaveLength(1));
    const pushgit = path.basename(r.calls[0].env.GIT_DIR);
    expect(pushgit).toMatch(/^pushgit-\d+-[0-9a-f]{12}$/);
    // The control child must be running before the first reading.
    await new Promise((res) => setTimeout(res, 100));
    const w = await watch(T, CONTROL, pushgit);
    remote.state.release();
    const res = await r.p;
    console.log(`[exposure A1] ${w.readings} readings, up to ${w.processes} processes each, token hits ${w.hits}, control found in ${w.controlFound}/${w.readings}, git chain (${"pushgit-"} folder in an environment) found in ${w.chainFound}/${w.readings}`);
    expect(w.hits).toBe(0);
    expect(w.controlFound).toBe(w.readings);
    expect(w.chainFound).toBe(w.readings);
    expect(res).toMatchObject({ pushed: true, branch: "main" });
    expect(remote.state.seen[0]).toBeNull();
    expect(remote.state.seen.filter((a) => a !== null).every((a) => a === basic(T))).toBe(true);
    expect(remote.state.seen.some((a) => a === basic(T))).toBe(true);
    expect(plainGit(remote.bare, ["rev-parse", "refs/heads/main"]).trim()).toBe(pj.sha);
  });

  // Spec: P.Sec.CredentialIsolation — the same watcher DOES find the token in the old shape (the header in GIT_CONFIG_VALUE_0), so a green A1 means something.
  it("A2: the same watcher finds the token in a git child started with the old shape", async () => {
    const T = token("EXP2");
    const CONTROL = token("CTRL2");
    const remote = await startHeld(T);
    const pj = project();
    const control = controlChild(CONTROL);
    expect(control.pid).toBeGreaterThan(0);
    // The old environment is the one pushChildEnv builds for win32 (the header is the first config value). Run here against the same held server.
    // The empty file and the hooks place are this test's own; the home is a Windows-looking absolute path (pushChildEnv judges it by win32 rules) that means nothing to git here.
    const dir = tmp("push-expo-");
    const nul = path.join(dir, "empty");
    fs.writeFileSync(nul, "");
    const url = `${remote.url}/octo/demo.git`;
    const env = B.pushChildEnv({ token: T, remoteUrl: url, parentEnv: process.env, home: "C:\\old-shape-home", gitDir: path.join(pj.folder, ".git"), workTree: pj.folder, platform: "win32", nul, hooksPath: "/dev/null", allowLoopbackHttp: true });
    expect(env.GIT_CONFIG_VALUE_0).toBe(`Authorization: ${basic(T)}`);
    env.HOME = dir; // win32's USERPROFILE/HOME mean nothing here; git reads HOME on this system (an empty folder)
    const calls = [];
    const p = B.runPushGit({ bin: "git", args: ["push", "--porcelain", "--no-verify", url, `${pj.sha}:refs/heads/main`], env, cwd: dir, timeoutMs: 30000 });
    calls.push(p);
    await remote.state.heldPromise;
    await new Promise((res) => setTimeout(res, 100));
    // The old child has no pushgit- folder; its git dir is the project's, named by the project folder.
    const w = await watch(T, CONTROL, path.basename(pj.folder));
    remote.state.release();
    const end = await p;
    console.log(`[exposure A2] old shape: ${w.readings} readings, token hits ${w.hits} (must be >= 1), control found in ${w.controlFound}/${w.readings}`);
    expect(w.hits).toBeGreaterThanOrEqual(1);
    expect(w.controlFound).toBe(w.readings);
    expect(end.code).toBe(0);
    expect(remote.state.seen.some((a) => a === basic(T))).toBe(true);
  });

  // Spec: P.Sec.CredentialIsolation, RuleOneHelper — no credential helper of the project, of the bridge's own environment or of the person's home is ever run.
  it("A3: helpers set in the project's .git/config, in GIT_CONFIG_* and in a .gitconfig of HOME are never run", async () => {
    const T = token("EXP3");
    const remote = await startHeld(T, { hold: false });
    const pj = project();
    const marks = tmp("push-expm-");
    const mk = (n) => path.join(marks, n);
    const helper = (n) => `!touch ${mk(`marker-${n}`)}; cat > ${mk(`file-${n}`)}`;
    fs.appendFileSync(path.join(pj.folder, ".git", "config"), `[credential]\n\thelper = ${helper("repo")}\n[credential "http://127.0.0.1:${remote.port}"]\n\thelper = ${helper("repo-url")}\n`);
    const home = tmp("push-exph-");
    fs.writeFileSync(path.join(home, ".gitconfig"), `[credential]\n\thelper = ${helper("home")}\n[credential "http://127.0.0.1:${remote.port}"]\n\thelper = ${helper("home-url")}\n`);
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

  // Spec: P.Sec.CredentialIsolation — fd 3 belongs to git only: a program the test starts while the push is held cannot read it.
  it("A5: a plain child started while the push is held has no fd 3 (EBADF)", async () => {
    const T = token("EXP5");
    const remote = await startHeld(T);
    const pj = project();
    const r = push(pj, T, remote.url);
    await remote.state.heldPromise;
    // A shell, not node: a node child's own fd 3 is its event loop's descriptor (reading it gives ENXIO, REAL on macOS), which says nothing; sh has no fd 3 unless it is given one.
    const out = await new Promise((resolve) => {
      const k = spawn("/bin/sh", ["-c", "cat <&3"], { stdio: ["ignore", "pipe", "pipe"] });
      kids.push(k);
      let so = "";
      let se = "";
      k.stdout.on("data", (d) => (so += d));
      k.stderr.on("data", (d) => (se += d));
      k.on("close", (code) => resolve({ code, so, se }));
    });
    remote.state.release();
    expect(out.code).not.toBe(0);
    expect(out.se).toMatch(/Bad file descriptor/i);
    expect(out.so).toBe("");
    expect(await r.p).toMatchObject({ pushed: true });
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
});
