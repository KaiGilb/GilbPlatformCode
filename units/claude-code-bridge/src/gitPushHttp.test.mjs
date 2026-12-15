// @vitest-environment node
/**
 * GitHubSync Step 3 (Step.PushGitHub), PR4b-3 point 5: the push over http, against a local server.
 *
 * MOCK (Rule_Code_testing.FakePlatform: "A fake that refuses or allows something the live platform was never measured to do is a guess: label it so in the test."):
 *   - THE REMOTE IS A MOCK. It is tests/gitPushHttpRemote.mjs: a Node http server on 127.0.0.1 in front of `git http-backend` (git's own CGI), which answers 401 unless the
 *     header is `Authorization: Basic base64("x-access-token:<token>")`. That GitHub takes an installation token as Basic with the user `x-access-token` is written from GitHub's
 *     documentation and NOT measured by anything in this repository. What this file proves is what the BRIDGE does over a real http transport with a real git: where the token
 *     goes, what the bridge makes of a 401, and how many tokens it asks for. It proves nothing about GitHub's own answers. A REAL run on a throwaway GitHub repository is a human act and is UNPROVEN until it is made.
 *   - THE FAKE PAGE (the token messages) is the guess the other push tests make: see the head of gitPushWorker.test.mjs.
 *   - The address rule is not widened: pushRemoteUrl takes https://github.com and a file: test folder only. The http base is a TEST seam of createBridge (`push.remoteHttpBase`), only
 *     http://127.0.0.1:<port>, and no environment name, command-line flag or request reaches it.
 * The one skip in this file: the whole group is skipped when this computer's git has no `git http-backend` (it cannot be a server without it).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import * as B from "../bridge/bridge.mjs";
import { evAll, fsckOk, plainGit, startGitBridge, writes } from "./gitTestKit.mjs";
import { gitHttpBackendMissing, startMockGitHttpRemote } from "../tests/gitPushHttpRemote.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 120000, hookTimeout: 60000 });

const win = process.platform === "win32";
const MIN = 60_000;
const REPO = { id: 4242, fullName: "octo/demo" };
// Built at run time, so this file holds no literal that looks like a real GitHub token.
const token = (tag) => "gh" + "s_" + tag + crypto.randomBytes(18).toString("base64url");
const forms = (t) => [t, Buffer.from(t).toString("base64"), Buffer.from(`x-access-token:${t}`).toString("base64")];
const holds = (text, t) => forms(t).some((f) => text.includes(f));
const basic = (t) => `Basic ${Buffer.from(`x-access-token:${t}`, "utf8").toString("base64")}`;
const iso = (ms) => new Date(ms).toISOString();

let g;
let mock;
let extra = [];
let opened = [];
afterEach(async () => {
  for (const t of opened) await t.close().catch(() => {});
  opened = [];
  await g?.close();
  g = undefined;
  await mock?.close();
  mock = undefined;
  for (const d of extra) await removeTestDir(d).catch(() => {});
  extra = [];
});

const filesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : [])) : []);

/** A bare repository <root>/octo/demo.git that http-backend may take pushes into, and the mock server in front of it. */
async function startRemote(accept, onRequest) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-http-")));
  extra.push(root);
  const bare = path.join(root, "octo", "demo.git");
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  plainGit(bare, ["config", "http.receivepack", "true"]);
  mock = await startMockGitHttpRemote({ root, token: accept, onRequest });
  return { root, bare };
}

/** A paired bridge with project "app" whose pushes go to the mock server; every git push is written down (the real runner still runs it). */
async function startBridge(remote, { onRun } = {}) {
  const calls = [];
  const logs = [];
  const run = async (c) => {
    calls.push(c);
    await onRun?.(c);
    return B.runPushGit(c);
  };
  const noProcs = win ? {} : { procList: async () => [], procListSync: () => [] };
  g = await startGitBridge({ project: "app", bridgeOpts: { log: (l) => logs.push(l), push: { remoteHttpBase: mock.url, run, rand: () => 0.5 }, ...noProcs } });
  g.calls = calls;
  g.logs = logs;
  g.answers = [];
  g.privateDir = path.join(g.dir, "state", "git");
  g.pushDir = B.pushStateDir(g.privateDir, path.join(g.projPath, ".git"));
  g.req = async (method, route, body) => {
    const r = await fetch(`${g.base}${route}`, { method, headers: { "x-bridge-secret": g.secret, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    g.answers.push(text);
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  g.postToken = (t) => g.req("POST", "/v1/git/push/token", { project: "app", token: t, expiresAt: iso(Date.now() + 60 * MIN), repo: { ...REPO } });
  g.status = async () => (await g.req("GET", "/v1/git/push/status?project=app")).json;
  g.until = (state) => vi.waitFor(async () => expect((await g.status()).state).toBe(state), { timeout: 30000, interval: 40 });
  g.save = async (name) => {
    let r;
    await vi.waitFor(async () => {
      r = await g.turn([writes([{ p: name, c: name }]), `Wrote ${name}`]);
      expect(r.status).toBe(200);
    }, { timeout: 90000, interval: 50 });
    return { r, saved: evAll(r, "git_saved").find((d) => d.outside !== true) };
  };
  g.remoteMain = () => {
    try {
      return plainGit(remote.bare, ["rev-parse", "--verify", "-q", "refs/heads/main"]).trim();
    } catch {
      return null;
    }
  };
  return g;
}

/** A turn whose stream stays open, read event by event (as gitPushWorker.test.mjs does). */
async function openTurn() {
  const ac = new AbortController();
  const res = await fetch(`${g.base}/v1/turn`, {
    method: "POST", signal: ac.signal, headers: { "content-type": "application/json", "x-bridge-secret": g.secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "WAITFOREVER", mode: "code", project: "app" }),
  });
  expect(res.status).toBe(200);
  const events = [];
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  const done = (async () => {
    let buf = "";
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const blk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const name = /event: (.*)/.exec(blk)?.[1];
          const data = /data: (.*)/.exec(blk)?.[1];
          if (name) events.push([name, JSON.parse(data)]);
        }
      }
    } catch {
      /* the test closed the stream */
    }
  })();
  const t = {
    events,
    of: (name) => events.filter((e) => e[0] === name).map((e) => e[1]),
    until: (name, n = 1) => vi.waitFor(() => expect(events.filter((e) => e[0] === name).length).toBeGreaterThanOrEqual(n), { timeout: 30000, interval: 20 }),
    close: async () => {
      ac.abort();
      await done;
    },
  };
  opened.push(t);
  await t.until("start");
  return t;
}

describe("the address rule is not widened by the http test seam", () => {
  // Spec: Step.PushGitHub.4b3.P5 — production pushRemoteUrl stays github / file: only; pushChildConfig takes http only with the test flag and only for 127.0.0.1; the loopback URL
  // function takes nothing but http://127.0.0.1:<port>.
  it("refuses http everywhere except the test flag and this computer's own address", () => {
    for (const base of ["http://127.0.0.1:5000", "http://localhost:5000", "http://github.com"]) expect(() => B.pushRemoteUrl("octo/demo", base), base).toThrow();
    expect(B.pushRemoteLoopbackHttpUrl("octo/demo", "http://127.0.0.1:5000")).toBe("http://127.0.0.1:5000/octo/demo.git");
    for (const base of ["http://localhost:5000", "http://127.0.0.1", "https://127.0.0.1:5000", "http://127.0.0.1:5000/", "http://127.0.0.1:5000@evil.example.test", "http://127.0.0.1.evil.example.test:80", "http://evil.example.test:5000", ""]) {
      expect(() => B.pushRemoteLoopbackHttpUrl("octo/demo", base), base).toThrow();
    }
    // A name the push would never accept is refused here too.
    expect(() => B.pushRemoteLoopbackHttpUrl("octo/..", "http://127.0.0.1:5000")).toThrow();
    const url = "http://127.0.0.1:5000/octo/demo.git";
    const cfg = { token: "t".repeat(24), remoteUrl: url, hooksPath: "/dev/null" };
    expect(() => B.pushChildConfig(cfg)).toThrow();
    expect(() => B.pushChildConfig({ ...cfg, allowLoopbackHttp: true, remoteUrl: "http://evil.example.test/octo/demo.git" })).toThrow();
    // The POSIX half names its platform, so it runs the same on every system.
    const pairs = Object.fromEntries(B.pushChildConfig({ ...cfg, allowLoopbackHttp: true, platform: "linux" }));
    expect(pairs["protocol.http.allow"]).toBe("always");
    expect(pairs["protocol.allow"]).toBe("never");
    expect(pairs["http.followRedirects"]).toBe("false");
    // On POSIX the token is in no config value: no header, and a helper of the bridge's own for this one origin only.
    expect(Object.keys(pairs).filter((k) => k.startsWith("http.http://"))).toEqual([]);
    expect(Object.keys(pairs).filter((k) => k.startsWith("credential.http://"))).toEqual(["credential.http://127.0.0.1:5000.helper"]);
    expect(pairs["credential.http://127.0.0.1:5000.helper"]).toBe(B.PUSH_FD_HELPER);
    expect(Object.values(pairs).some((v) => v.includes(cfg.token))).toBe(false);
    // Spec: Step.WinInProcessPush — on Windows git is given no token and no helper: no header key, no helper for the origin (the push of an http(s) remote is done in-process, src/winPush/).
    // (This replaces "Windows keeps the header as it was": the token in the one extraHeader value.)
    const wpairs = B.pushChildConfig({ ...cfg, allowLoopbackHttp: true, platform: "win32" });
    expect(wpairs.filter(([k]) => /extraHeader/.test(k))).toEqual([]);
    expect(wpairs.filter(([k]) => k.startsWith("credential.http://"))).toEqual([]);
    expect(wpairs.some(([, v]) => v.includes(cfg.token))).toBe(false);
    expect(wpairs.map(([k]) => k)).toEqual(["credential.helper", "core.askPass", "core.hooksPath", "http.followRedirects", "protocol.allow", "protocol.http.allow", "push.recurseSubmodules"]);
  });
});

describe.skipIf(gitHttpBackendMissing())("a push over http to a mock GitHub (MOCK: see the head of this file)", () => {
  // Spec: Step.PushGitHub.4b3.P5 — the server saw the Basic header with the token; the push went through a real http transport to a real bare repository; and the token string is in
  // no argv, no remote URL, no .git/config, no file of the push folders (looked at WHILE the push runs, from the server's own handler), no event, answer or log line; it is in the git
  // child's environment at all on POSIX (git gets it through its credential helper from file descriptor 3, after a first request that carries no login); on win32 git is never started for the push (it is done in-process, src/winPush/), the token is
  // in no git environment, and the server sees the Basic header on every request (the GET and the POST).
  it("the server sees the Basic header; the token is nowhere else", async () => {
    const T = token("CANARY5");
    const remote = await startRemote(T, () => scan());
    const scans = [];
    /** Looks at every file of the bridge's state (the push folders among them) and of the project's .git, now. */
    const scan = () => {
      const files = [...filesUnder(path.join(g.dir, "state")), ...filesUnder(path.join(g.projPath, ".git"))];
      scans.push({ files: files.length, pushgit: files.filter((f) => /[\\/]pushgit-\d+-[0-9a-f]{12}[\\/]/.test(f)).length, hits: files.filter((f) => holds(fs.readFileSync(f, "latin1"), T)).map((f) => path.basename(f)) });
    };
    await startBridge(remote);
    const { saved } = await g.save("a.txt");
    expect(saved.pushed).toBe("no-link");
    const t = await openTurn();
    expect((await g.postToken(T)).status).toBe(204);
    await t.until("git_pushed");
    expect(g.remoteMain()).toBe(saved.commit);
    expect(fsckOk(remote.bare)).toBe(true);
    expect(await g.status()).toMatchObject({ state: "pushed", pushedHead: saved.commit });
    // --- POSIX: the server saw no login on the first request (git asks without one), said 401, and then saw the Basic header on every later request and let each through.
    // --- win32: the header is sent at once, so every request carried it and every one went through. ---
    expect(mock.seen.length).toBeGreaterThanOrEqual(win ? 2 : 3);
    if (!win) expect(mock.seen[0]).toMatchObject({ authorization: null, status: 401 });
    for (const r of win ? mock.seen : mock.seen.slice(1)) {
      expect(r.authorization).toBe(basic(T));
      expect(r.status).toBe(200);
    }
    expect(mock.seen.some((r) => r.method === "POST" && /git-receive-pack$/.test(r.url))).toBe(true);
    expect(Buffer.from(mock.seen[win ? 0 : 1].authorization.slice("Basic ".length), "base64").toString("utf8")).toBe(`x-access-token:${T}`);
    // --- POSIX: the token is in no environment value and no argument; it is only in what fd 3 was given. win32: no `git push` ran at all (in-process push; a first push to an empty remote asks git nothing through the runner) ---
    if (win) expect(g.calls).toHaveLength(0);
    else expect(g.calls).toHaveLength(1);
    for (const c of g.calls) {
      const argv = [c.bin, ...c.args, c.cwd];
      for (const a of argv) expect(holds(a, T)).toBe(false);
      const url = c.args.find((a) => a.startsWith("http://"));
      expect(url).toBe(`${mock.url}/octo/demo.git`);
      expect(holds(url, T)).toBe(false);
      expect(Object.entries(c.env).filter(([, v]) => typeof v === "string" && holds(v, T)).map(([k]) => k)).toEqual([]);
      expect(Object.keys(c.env).filter((k) => /^GIT_CONFIG_(KEY|VALUE)_/.test(k)).some((k) => /extraHeader|Authorization/i.test(c.env[k]))).toBe(false);
      // Positive control: the token did reach git, through the credential the call carries.
      expect(c.credential).toBe(`username=x-access-token\npassword=${T}\n`);
    }
    expect(holds(fs.readFileSync(path.join(g.projPath, ".git", "config"), "utf8"), T)).toBe(false);
    // The server's handler looked at the files while git ran: the push's own folder was there, and the token was in none of the files.
    expect(scans.length).toBeGreaterThanOrEqual(2);
    expect(scans.some((s) => s.pushgit > 0)).toBe(true);
    for (const s of scans) expect(s.hits).toEqual([]);
    // After the push: no file of the bridge's state, the project or the remote holds it; no event, answer or log line either.
    for (const f of [...filesUnder(g.dir), ...filesUnder(remote.root)]) expect(holds(fs.readFileSync(f, "latin1"), T), path.basename(f)).toBe(false);
    for (const e of t.events) expect(holds(JSON.stringify(e), T)).toBe(false);
    for (const a of g.answers) expect(holds(a, T)).toBe(false);
    for (const l of g.logs) expect(holds(l, T)).toBe(false);
    console.log(`[http remote] MOCK: ${mock.seen.length} requests (${win ? "every one with" : "the first without a login, the rest with"} the Basic header); ${scans.length} looks at ${scans[0].files}+ files during the push (${scans.filter((s) => s.pushgit > 0).length} with a pushgit folder): 0 hits`);
  });

  // Spec: Step.PushGitHub.4b3.P5 — a wrong token: the server answers 401, the bridge reads it as class "auth", drops the token, and asks the page for exactly ONE new token; the
  // right token then pushes, and no second request was made.
  it("a wrong token is class auth with one token request; the right token then pushes", async () => {
    const RIGHT = token("RIGHT5");
    const WRONG = token("WRONG5");
    const remote = await startRemote(RIGHT);
    await startBridge(remote);
    const { saved } = await g.save("a.txt");
    const t = await openTurn();
    expect((await g.postToken(WRONG)).status).toBe(204);
    await t.until("git_push_error");
    expect(t.of("git_push_error")[0]).toMatchObject({ sha: saved.commit, reason: "auth", retry: true });
    await vi.waitFor(() => expect(t.of("git_push_token_request")).toEqual([{ project: "app" }]), { timeout: 30000, interval: 20 });
    // The server saw the wrong header once and said 401; nothing reached the repository.
    // POSIX: git first asks without a login, then sends the wrong one once. win32: the wrong header is sent at once, once.
    expect(mock.seen.map((r) => [r.authorization, r.status])).toEqual(win ? [[basic(WRONG), 401]] : [[null, 401], [basic(WRONG), 401]]);
    expect(g.remoteMain()).toBeNull();
    expect(await g.status()).toMatchObject({ state: "queued", tokenHeld: false, needsToken: true, error: null });
    // The class is read from the words of a real git over http: the log row says "auth".
    expect(fs.readFileSync(path.join(g.pushDir, B.PUSH_LOG_FILE), "utf8")).toContain('"outcome":"auth"');
    // The page answers with the right token: pushed, and still one request in all.
    expect((await g.postToken(RIGHT)).status).toBe(204);
    await t.until("git_pushed");
    expect(g.remoteMain()).toBe(saved.commit);
    expect(mock.seen.filter((r) => r.authorization === basic(RIGHT)).every((r) => r.status === 200)).toBe(true);
    expect(t.of("git_push_token_request")).toHaveLength(1);
    // win32: the in-process push asks git nothing for a first push (no tip to compare), so the runner saw no call; POSIX: one `git push` each.
    expect(g.calls).toHaveLength(win ? 0 : 2);
    // Neither token is in the argv of either git or in any file.
    for (const a of g.calls.flatMap((c) => [c.bin, ...c.args, c.cwd])) expect(holds(a, WRONG) || holds(a, RIGHT)).toBe(false);
    for (const f of [...filesUnder(g.dir), ...filesUnder(remote.root)]) {
      const text = fs.readFileSync(f, "latin1");
      expect(holds(text, WRONG) || holds(text, RIGHT), path.basename(f)).toBe(false);
    }
    // And the server's words (the 401 body) did not become an event.
    expect(JSON.stringify(t.events)).not.toMatch(/mock: not signed in|Authentication failed/);
  });

  // Spec: Step.PushGitHub.4b3.P5 — a wrong token again after the one new token: the link stops with class auth, and the server is not asked a third time.
  it("a wrong token twice stops the link: two tries at the server, one token request", async () => {
    const RIGHT = token("RIGHT5");
    const WRONG = token("WRONG5");
    const remote = await startRemote(RIGHT);
    await startBridge(remote);
    await g.save("a.txt");
    const t = await openTurn();
    expect((await g.postToken(WRONG)).status).toBe(204);
    await t.until("git_push_error");
    expect((await g.postToken(token("WRONGAGAIN"))).status).toBe(204);
    await t.until("git_push_error", 2);
    expect(t.of("git_push_error")[1]).toMatchObject({ reason: "auth", retry: false });
    expect(await g.status()).toMatchObject({ state: "stopped", reason: "auth" });
    // POSIX: each of the two tries is a request without a login and one with the wrong one. win32: one request each.
    expect(mock.seen.map((r) => r.status)).toEqual(win ? [401, 401] : [401, 401, 401, 401]);
    expect(mock.seen.filter((r) => r.authorization === null)).toHaveLength(win ? 0 : 2);
    expect(t.of("git_push_token_request")).toHaveLength(1);
    expect(g.remoteMain()).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
// P.Sec.CredentialIsolation, Step.TokenOutOfEnv (batch 1): the push token goes to git through file descriptor 3 and a credential helper of the bridge's own, not through the environment.
// These run real git (pushOnce and runPushGit) over the loopback http server (MOCK as at the head of this file). POSIX only: win32 keeps the header (see pushChildEnv).
// ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------
describe.skipIf(win || gitHttpBackendMissing())("the push token goes through fd 3 and a credential helper (real git, loopback http MOCK)", () => {
  const NOON = Date.UTC(2026, 11, 5, 12, 0, 0);
  const day = "2026-12-05";
  const servers = [];
  afterEach(async () => {
    for (const sv of servers.splice(0)) await new Promise((r) => sv.close(r));
  });
  /** A project with one commit, and the bridge's private folder. */
  const project = () => {
    const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-fd3-")));
    extra.push(root);
    const folder = path.join(root, "proj");
    fs.mkdirSync(folder);
    plainGit(folder, ["init", "-q", "-b", "main"]);
    const commit = (name) => {
      fs.writeFileSync(path.join(folder, name), name + "\n");
      plainGit(folder, ["add", name]);
      plainGit(folder, ["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "-m", `add ${name}`]);
      return plainGit(folder, ["rev-parse", "HEAD"]).trim();
    };
    return { root, folder, priv: path.join(root, "priv"), commit };
  };
  /** One pushOnce through the real runner; every call and its end are written down. */
  const push = (pj, T, sha, base, opts = {}) => {
    const calls = [];
    const ends = [];
    const p = B.pushOnce({ folder: pj.folder, sha, repo: REPO, token: T, privateDir: pj.priv, now: () => NOON, remoteHttpBase: base, env: process.env, timeoutMs: 15000, run: async (c) => { calls.push(c); const e = await B.runPushGit(c); ends.push(e); return e; }, ...opts });
    return { p, calls, ends };
  };
  /** A server of our own that answers every request the same way, and writes down the Authorization header of each. */
  const fixed = async (status, headers = {}) => {
    const seen = [];
    const sv = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        seen.push(typeof req.headers.authorization === "string" ? req.headers.authorization : null);
        res.writeHead(status, { "content-type": "text/plain", ...headers });
        res.end(`${status} fixed\n`);
      });
    });
    servers.push(sv);
    await new Promise((r) => sv.listen(0, "127.0.0.1", r));
    return { base: `http://127.0.0.1:${sv.address().port}`, seen };
  };

  // Spec: Step.TokenOutOfEnv — a push through the loopback server works with no login in the first request and the Basic header in a later one; the ref is there; no env value holds the token.
  it("a push goes through: the first request has no login, a later one has the Basic header, and the ref is there", async () => {
    const T = token("FD3A");
    const remote = await startRemote(T);
    const pj = project();
    const sha = pj.commit("a.txt");
    const r = push(pj, T, sha, mock.url);
    expect(await r.p).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(mock.seen[0]).toMatchObject({ authorization: null, status: 401 });
    expect(mock.seen.slice(1).length).toBeGreaterThanOrEqual(1);
    expect(mock.seen.slice(1).every((x) => x.authorization === basic(T) && x.status === 200)).toBe(true);
    expect(plainGit(remote.bare, ["rev-parse", "refs/heads/main"]).trim()).toBe(sha);
    expect(fsckOk(remote.bare)).toBe(true);
    for (const c of r.calls) {
      expect(Object.values(c.env).some((v) => typeof v === "string" && holds(v, T))).toBe(false);
      expect(holds([c.bin, ...c.args, c.cwd].join("\n"), T)).toBe(false);
      expect(c.credential).toBe(`username=x-access-token\npassword=${T}\n`);
    }
  });

  // Spec: Step.TokenOutOfEnv — a wrong token: class auth, quick, no prompt, and the words do not hold the token.
  it("a wrong token is class auth in well under 20 s, with no prompt and no token in the detail", async () => {
    const RIGHT = token("FD3R");
    const WRONG = token("FD3W");
    await startRemote(RIGHT);
    const pj = project();
    const sha = pj.commit("a.txt");
    const t0 = Date.now();
    const r = push(pj, WRONG, sha, mock.url);
    const res = await r.p;
    expect(Date.now() - t0).toBeLessThan(20000);
    expect(res).toMatchObject({ pushed: false, code: "auth", retry: false });
    expect(holds(res.detail, WRONG)).toBe(false);
    expect(r.ends[0].timedOut).toBe(false);
    expect(r.ends[0].stderr).not.toMatch(/Username for|Password for/);
    expect(mock.seen.some((x) => x.authorization === basic(WRONG) && x.status === 401)).toBe(true);
  });

  // Spec: Step.TokenOutOfEnv — a server that says 401 for ever to everything does not hang the push.
  it("a server that answers 401 for ever ends the push as auth, and does not hang", async () => {
    const sv = await fixed(401, { "www-authenticate": 'Basic realm="never"' });
    const pj = project();
    const sha = pj.commit("a.txt");
    const T = token("FD3F");
    const t0 = Date.now();
    const res = await push(pj, T, sha, sv.base).p;
    expect(Date.now() - t0).toBeLessThan(20000);
    expect(res).toMatchObject({ pushed: false, code: "auth" });
    expect(holds(res.detail, T)).toBe(false);
    // git asked once without a login and once with it; it did not go on asking.
    expect(sv.seen.length).toBeLessThanOrEqual(4);
    expect(sv.seen.filter((a) => a !== null).every((a) => a === basic(T))).toBe(true);
  });

  // Spec: Step.TokenOutOfEnv — a 404 before any login: git never reads fd 3 (it ends at once), the class is link-broken, and the bridge gets no error from the closed socket.
  it("a 404 before any login is link-broken, and fd 3 raises no unhandled error", async () => {
    const sv = await fixed(404);
    const pj = project();
    const sha = pj.commit("a.txt");
    const T = token("FD3N");
    const errors = [];
    const onErr = (e) => errors.push(e);
    process.on("uncaughtException", onErr);
    process.on("unhandledRejection", onErr);
    try {
      const res = await push(pj, T, sha, sv.base).p;
      await new Promise((r) => setTimeout(r, 300));
      expect(res).toMatchObject({ pushed: false, code: "link-broken", retry: false });
      expect(holds(res.detail, T)).toBe(false);
      expect(sv.seen).toEqual([null]);
      expect(errors).toEqual([]);
    } finally {
      process.off("uncaughtException", onErr);
      process.off("unhandledRejection", onErr);
    }
  });

  // Spec: Step.TokenOutOfEnv — main holds other history, so the sync branch is tried: that second git gets its own credential and it succeeds.
  it("main is non-fast-forward: the sync branch is tried, and its git gets its own credential", async () => {
    const T = token("FD3S");
    const remote = await startRemote(T);
    const other = project();
    const otherSha = other.commit("other.txt");
    // Put other history on the remote's main (a push from elsewhere, through the same server).
    expect(await push(other, T, otherSha, mock.url).p).toMatchObject({ pushed: true, branch: "main" });
    const pj = project();
    const sha = pj.commit("mine.txt");
    const r = push(pj, T, sha, mock.url);
    expect(await r.p).toMatchObject({ pushed: true, branch: `gilb/sync-${day}`, tries: 2 });
    expect(r.calls).toHaveLength(2);
    expect(r.calls[0].credential).toBe(`username=x-access-token\npassword=${T}\n`);
    expect(r.calls[1].credential).toBe(r.calls[0].credential);
    expect(plainGit(remote.bare, ["rev-parse", `refs/heads/gilb/sync-${day}`]).trim()).toBe(sha);
    expect(plainGit(remote.bare, ["rev-parse", "refs/heads/main"]).trim()).toBe(otherSha);
    for (const c of r.calls) expect(Object.values(c.env).some((v) => typeof v === "string" && holds(v, T))).toBe(false);
  });
});
