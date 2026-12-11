// @vitest-environment node
/**
 * GitHubSync Step 3 (Step.PushGitHub), PR4b-2: the push worker. After a save in a linked project the bridge pushes the saved commit, off the turn path:
 * one run per project, a queue that survives a kill, a wait that grows after a failed try, one new token after "not signed in", a stop after a refusal,
 * the push events on the project's open turn streams, and the status read.
 *
 * Over real HTTP against a bridge from the createBridge test base (startGitBridge in gitTestKit.mjs), on 127.0.0.1 only. NO TEST HERE REACHES GITHUB.
 *
 * WHAT STANDS IN FOR WHAT (all MOCK; Rule_Code_testing, RuleTestFakePlatform):
 *   - GitHub: a local bare repository at <tmp>/octo/demo.git, reached over file: by a real git (createBridge's `push.remoteBase`, the seam PR4a's pushOnce already had).
 *   - GitHub's refusals (not signed in, repository gone, a server error): a stand-in for the git runner (`push.run`) that answers with the words of PUSH_CLASSIFIERS.
 *     Those rows are marked LEAD in the bridge: written from memory of git's https transport, NOT measured on GitHub. So these tests prove what the worker does with each
 *     outcome CLASS; that GitHub's real answers land in the right class is UNPROVEN until the real GitHub run. There is no fake HTTP remote: the push address rule
 *     (pushRemoteUrl) takes only https://github.com or a file: test folder, and it is not widened for a test.
 *   - THE FAKE PAGE IS A GUESS. The token messages below stand in for the GilbApp page (PR5) handing on what the token server (PR2/PR3) answered. Neither is built, so there
 *     is no measurement of a live page or server behind them. They are written from the contract line of the build brief alone (2026-12-06):
 *         the bridge asks `git_push_token_request {project}`; the page answers `git_push_token {project, token, expiresAt, repo:{id, fullName}}`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as B from "../bridge/bridge.mjs";
import { APP, FAKE, commitCount, ev, evAll, fsckOk, plainGit, startGitBridge, writes } from "./gitTestKit.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 120000, hookTimeout: 60000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const win = process.platform === "win32";
const MIN = 60_000;
const NOON = Date.UTC(2026, 11, 6, 12, 0, 0);
const DAY = "2026-12-06";
const REPO = { id: 4242, fullName: "octo/demo" };
// Built from parts at run time, so this file never holds a literal that looks like a real GitHub token.
const TOKEN = "gh" + "s_" + "a1B2".repeat(9);
const iso = (ms) => new Date(ms).toISOString();
// A line the save's secret scan keeps out (the shape of an AWS access key id; built from parts, never a real key).
const SECRET_LINE = `aws_access_key_id = ${"AK" + "IA"}${"ABCDEFGHIJKLMNOP"}\n`;
// The canary: a token no file, log line, event, answer or argument may ever hold. Built at run time, so this file holds no literal that looks like a real GitHub token.
const CANARY = "gh" + "s_CANARY4B" + crypto.randomBytes(18).toString("base64url");
const CANARY_FORMS = [CANARY, Buffer.from(CANARY).toString("base64"), Buffer.from(`x-access-token:${CANARY}`).toString("base64")];
const holdsCanary = (text) => CANARY_FORMS.some((f) => text.includes(f));

let g;
let clock;
let logs;
let calls;
let extraDirs = [];
let opened = [];
let kids = [];
afterEach(async () => {
  for (const t of opened) await t.close().catch(() => {});
  opened = [];
  for (const k of kids) {
    try {
      k.kill("SIGKILL");
    } catch {
      /* already gone */
    }
  }
  kids = [];
  g?.release?.();
  await g?.close();
  g = undefined;
  for (const d of extraDirs) await removeTestDir(d).catch(() => {});
  extraDirs = [];
});

/** Every file under `dir`, as full paths. */
const filesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : [])) : []);
/** Every file and folder under `dir`, as names relative to it. */
const namesUnder = (dir, at = "") => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => [path.join(at, e.name), ...(e.isDirectory() ? namesUnder(path.join(dir, e.name), path.join(at, e.name)) : [])]) : []);
/** A folder of bare repositories that stands in for GitHub: <root>/octo/demo.git. */
function makeRemote() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-remote-")));
  extraDirs.push(root);
  const bare = path.join(root, "octo", "demo.git");
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  return { root, bare, base: pathToFileURL(root).href };
}
const refOf = (repo, ref) => {
  try {
    return plainGit(repo, ["rev-parse", "--verify", "-q", ref]).trim();
  } catch {
    return null;
  }
};
/** The stand-in git's answers, in the words the bridge's own table names for each class (PUSH_CLASSIFIERS; REAL or LEAD as marked there). */
const WORDS = {
  pushed: (c) => ({ code: 0, stdout: `*\t${c.args.at(-1)}\t[new branch]\nDone\n`, stderr: "", timedOut: false }),
  // LEAD rows: git's https words for 401, 403, 404 and 503. Not measured on GitHub.
  auth401: () => ({ code: 128, stdout: "", stderr: "fatal: Authentication failed for 'https://github.com/octo/demo.git/'\n", timedOut: false }),
  auth403: () => ({ code: 128, stdout: "", stderr: "fatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 403\n", timedOut: false }),
  gone404: () => ({ code: 128, stdout: "", stderr: "remote: Repository not found.\nfatal: repository 'https://github.com/octo/demo.git/' not found\n", timedOut: false }),
  down503: () => ({ code: 128, stdout: "", stderr: "fatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 503\n", timedOut: false }),
  // REAL row: a refusal by the remote's own check.
  // Words no row of PUSH_CLASSIFIERS knows: the class "unknown".
  strange: () => ({ code: 1, stdout: "", stderr: "something git never said before\n", timedOut: false }),
  rejected: (c) => ({ code: 1, stdout: `!\t${c.args.at(-1)}\t[remote rejected] (pre-receive hook declined)\nDone\n`, stderr: "error: failed to push some refs\n", timedOut: false }),
};

/**
 * A paired bridge with one project ("app"), a state folder, a clock that moves with real time (and that a test can move ahead with `clock.skew`), its log lines kept,
 * and a local bare repository in place of GitHub. Every git push the worker starts goes through `g.run` (default: the real runner) and is written down in `calls`.
 */
async function start({ project = "app", token = TOKEN, push = {}, bridgeOpts = {} } = {}) {
  const t0 = Date.now();
  clock = { skew: 0, get t() { return NOON + (Date.now() - t0) + this.skew; } };
  logs = [];
  calls = [];
  const remote = makeRemote();
  let active = 0;
  let most = 0;
  const run = async (c) => {
    calls.push(c);
    active += 1;
    most = Math.max(most, active);
    try {
      return await g.run(c, calls.length);
    } finally {
      active -= 1;
    }
  };
  // Off Windows the bridge gets a stand-in process list (empty), as closeGitSave.test.mjs does: a code turn then needs no `ps` (a sandbox may refuse to start it).
  const noProcs = win ? {} : { procList: async () => [], procListSync: () => [] };
  g = await startGitBridge({ project, bridgeOpts: { now: () => clock.t, log: (line) => logs.push(line), push: { remoteBase: remote.base, run, rand: () => 0.5, ...push }, ...noProcs, ...bridgeOpts } });
  g.remote = remote;
  g.token = token;
  g.run = (c) => B.runPushGit(c);
  g.mostAtOnce = () => most;
  g.answers = [];
  g.req = async (method, route, { body, headers = {}, secret = g.secret } = {}) => {
    const r = await fetch(`${g.base}${route}`, { method, headers: { ...(secret ? { "x-bridge-secret": secret } : {}), ...headers }, ...(body !== undefined ? { body } : {}) });
    const text = await r.text();
    const answer = { status: r.status, text, json: null };
    try {
      answer.json = text === "" ? null : JSON.parse(text);
    } catch {
      /* not JSON: `text` has it */
    }
    g.answers.push(answer);
    return answer;
  };
  /** The fake page's token message (a GUESS, see the head of this file): the contract's fields and nothing else. */
  g.postToken = (over = {}) => g.req("POST", "/v1/git/push/token", { body: JSON.stringify({ project: project || "app", token: g.token, expiresAt: iso(clock.t + 60 * MIN), repo: { ...REPO }, ...over }), headers: { "content-type": "application/json" } });
  g.status = async (name = project || "app") => (await g.req("GET", `/v1/git/push/status?project=${encodeURIComponent(name)}`)).json;
  g.until = (state) => vi.waitFor(async () => expect((await g.status()).state).toBe(state), { timeout: 30000, interval: 40 });
  g.privateDir = path.join(g.dir, "state", "git");
  g.pushDir = B.pushStateDir(g.privateDir, path.join(g.projPath, ".git"));
  g.queue = () => B.readPushQueue(g.pushDir).entry;
  g.link = () => B.readPushLink(g.pushDir).link;
  g.pushLog = () => {
    const f = path.join(g.pushDir, B.PUSH_LOG_FILE);
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  };
  g.remoteRef = (ref) => refOf(remote.bare, `refs/heads/${ref}`);
  /**
   * One code turn that writes a file; gives the save's event. A turn the test closed (openTurn's close) takes a moment to end in the bridge, and until then the project
   * takes no other code turn (429): the turn is asked again until the bridge takes it.
   */
  g.save = async (name, text = name) => {
    let r;
    await vi.waitFor(async () => {
      r = await g.turn([writes([{ p: name, c: text }]), `Wrote ${name}`]);
      expect(r.status).toBe(200);
    }, { timeout: 90000, interval: 50 });
    return { r, saved: ev(r, "git_saved")[0] };
  };
  /** A code turn whose only file is kept out by the secret scan: a save with no new commit, which still reports. */
  g.saveOnlyASecret = async () => {
    const r = await g.turn([writes([{ p: "k.txt", c: SECRET_LINE }]), "Wrote a key"]);
    return ev(r, "git_saved")[0];
  };
  return g;
}
/**
 * A turn whose stream stays open (the stand-in claude waits for ever), read event by event: the test's window on what a page with an open stream is told.
 * `until(name, n)` waits for the n-th event of that name. `close()` ends it the way a page that leaves does.
 */
async function openTurn(project = "app") {
  const ac = new AbortController();
  const res = await fetch(`${g.base}/v1/turn`, {
    method: "POST", signal: ac.signal, headers: { "content-type": "application/json", "x-bridge-secret": g.secret },
    body: JSON.stringify({ system: "You are the agent.", prompt: "WAITFOREVER", mode: "code", project }),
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
    push: () => events.filter((e) => /^git_push/.test(e[0])),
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
/** No call may rewrite or remove history: `push --porcelain --no-verify <url> <40 hex>:refs/heads/<main or a sync branch>` and nothing else. */
function expectOnlyAdds(list) {
  for (const c of list) {
    let i = 0;
    while (c.args[i] === "-c") i += 2;
    const rest = c.args.slice(i);
    expect(rest.slice(0, 3)).toEqual(["push", "--porcelain", "--no-verify"]);
    expect(rest).toHaveLength(5);
    expect(rest[4]).toMatch(/^[0-9a-f]{40}:refs\/heads\/(main|gilb\/sync-\d{4}-\d{2}-\d{2}(-[2-9])?)$/);
    for (const a of c.args) expect(a === "--force" || a === "-f" || a === "--delete" || a.startsWith("--force-with-lease") || a.startsWith("+") || a.startsWith(":")).toBe(false);
  }
}

describe("a save in a linked project is pushed, off the turn path", () => {
  // Spec: F.Push.AfterCommit / P.Push.Reliability (Step.PushGitHub, PR4b-2 D, E.6; test 7) — one save with a link and a token gives one push; the remote's main is the saved commit.
  it("pushes the saved commit once: the remote's main equals the local head, and the status says pushed", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    // A link with nothing saved yet pushes nothing.
    expect(calls).toEqual([]);
    const { saved } = await g.save("a.txt");
    expect(saved).toMatchObject({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), pushed: "pushing" });
    await g.until("pushed");
    expect(g.remoteRef("main")).toBe(saved.commit);
    expect(refOf(g.projPath, "HEAD")).toBe(saved.commit);
    expect(calls).toHaveLength(1);
    expectOnlyAdds(calls);
    expect(g.queue()).toBeNull();
    expect(g.pushLog()).toEqual([{ at: expect.any(String), sha: saved.commit, outcome: "pushed", branch: "main", ms: expect.any(Number), attempts: 1 }]);
    const s = await g.status();
    expect(s).toMatchObject({ state: "pushed", tokenHeld: true, needsToken: false, head: saved.commit, pushedHead: saved.commit, pushedRef: "refs/heads/main", reason: null, error: null });
    expect(s.pushed).toMatchObject({ sha: saved.commit, ref: "refs/heads/main", fallback: false });
    // A second save goes the same way: a fast-forward of main.
    const b = await g.save("b.txt");
    expect(b.saved.pushed).toBe("pushing");
    await vi.waitFor(() => expect(g.remoteRef("main")).toBe(b.saved.commit), { timeout: 30000, interval: 40 });
    await g.until("pushed");
    expect(calls).toHaveLength(2);
    // Spec: PR4b-2 E.6 — a save with no new commit (its only file was kept out as a secret) in a linked project with nothing waiting says "pushed".
    expect(await g.saveOnlyASecret()).toMatchObject({ commit: null, skipped: [{ path: "k.txt" }], pushed: "pushed" });
    expect(calls).toHaveLength(2);
    expect(fsckOk(g.remote.bare)).toBe(true);
  });

  // Spec: P.Sec.TokenLife (PR4b-2 ruling 1) — the worker gives every push a whole-run limit: 240 s, and a git never gets more than what is left of it.
  it("gives the push its whole-run limit", async () => {
    expect(B.PUSH_RUN_MAX_MS).toBe(240_000);
    await start({ push: { runMaxMs: 30_000 } });
    g.run = (c) => WORDS.pushed(c);
    expect((await g.postToken()).status).toBe(204);
    await g.save("a.txt");
    await g.until("pushed");
    expect(calls[0].timeoutMs).toBeLessThanOrEqual(30_000);
    expect(calls[0].timeoutMs).toBeGreaterThan(10_000);
  });

  // Spec: F.Push.AfterCommit (PR4b-2 E.6; test 8) — a project with no link: "no-link", no queue, no file of the push, no request, no git.
  it("does nothing for a project with no link: no-link, no push folder, no request", async () => {
    await start();
    const { r, saved } = await g.save("a.txt");
    expect(saved.pushed).toBe("no-link");
    expect(r.events.map((e) => e[0]).filter((n) => /^git_push/.test(n))).toEqual([]);
    expect(fs.existsSync(g.pushDir)).toBe(false);
    expect(fs.existsSync(path.join(g.privateDir, "push"))).toBe(false);
    expect(calls).toEqual([]);
    expect(await g.status()).toMatchObject({ state: "no-link", needsToken: false, head: saved.commit });
  });

  // Spec: PR4b-2 ruling 3 — the code folder itself (a turn with no named project) is never linked and never queued for a push; its save says "no-link".
  it("never queues a push for the code folder itself", async () => {
    await start({ project: "" });
    // The token route knows named projects only: there is no way to link the code folder.
    for (const name of ["", ".", "MyCode"]) expect([400, 404], name).toContain((await g.postToken({ project: name })).status);
    const { r, saved } = await g.save("root.txt");
    expect(saved).toMatchObject({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), pushed: "no-link" });
    expect(r.events.map((e) => e[0]).filter((n) => /^git_push/.test(n))).toEqual([]);
    expect(fs.existsSync(path.join(g.privateDir, "push"))).toBe(false);
    expect(calls).toEqual([]);
  });

  // Spec: P.Push.Reliability (PR4b-2; test 12) — main on the remote holds other history: the commit goes to gilb/sync-<date>, never forced, and main stays as it was.
  it("pushes to gilb/sync-<date> when main moved on the remote, and leaves main alone", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    const a = await g.save("a.txt");
    await g.until("pushed");
    expect(g.remoteRef("main")).toBe(a.saved.commit);
    // Someone else pushes to main from another clone.
    const other = path.join(g.remote.root, "other");
    plainGit(g.remote.root, ["clone", "-q", g.remote.bare, other]);
    fs.writeFileSync(path.join(other, "theirs.txt"), "theirs\n");
    plainGit(other, ["add", "-A"]);
    plainGit(other, ["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "-m", "theirs"]);
    plainGit(other, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    const theirs = refOf(other, "HEAD");
    const b = await g.save("b.txt");
    await vi.waitFor(async () => expect((await g.status()).pushedHead).toBe(b.saved.commit), { timeout: 30000, interval: 40 });
    const s = await g.status();
    expect(s).toMatchObject({ state: "pushed", pushedRef: `refs/heads/gilb/sync-${DAY}` });
    expect(s.pushed.fallback).toBe(true);
    expect(g.remoteRef("main")).toBe(theirs);
    expect(g.remoteRef(`gilb/sync-${DAY}`)).toBe(b.saved.commit);
    expectOnlyAdds(calls);
    expect(fsckOk(g.remote.bare)).toBe(true);
  });
});

describe("no token: the commit waits, the page is asked, and nothing is lost", () => {
  // Spec: P.Queue.NoLoss (PR4b-2 D, E; test 9) — with no token the save says "queued" and the stream gets one token request; the fake page answers; the commit is pushed.
  it("queues the commit, asks the page once, and pushes when the page answers", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    // 56 minutes later the token (60 minutes) is inside its last 5: the bridge no longer holds it.
    clock.skew += 56 * MIN;
    expect(await g.status()).toMatchObject({ state: "idle", tokenHeld: false, needsToken: false });
    const { r, saved } = await g.save("a.txt");
    expect(saved.pushed).toBe("queued");
    const names = r.events.map((e) => e[0]);
    expect(evAll(r, "git_push_token_request")).toEqual([{ project: "app" }]);
    const queued = evAll(r, "git_push_queued");
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ project: "app", sha: saved.commit, reason: "no-token", seq: 1, status: { state: "queued", needsToken: true, tokenHeld: false } });
    // The page reads the request before it reads the save.
    expect(names.indexOf("git_push_token_request")).toBeLessThan(names.lastIndexOf("git_saved"));
    expect(calls).toEqual([]);
    expect(g.queue()).toMatchObject({ sha: saved.commit, repoId: 4242, attempts: 0 });
    // A turn stream that opens inside the 30 seconds of that request is NOT asked again (PR4b-3 point 8: one request per project per 30 s; this test said "asked at once" before).
    const r2 = await g.turn(["Nothing to do"]);
    expect(evAll(r2, "git_push_token_request")).toEqual([]);
    // The fake page answers (a GUESS of the real page, see the head of this file).
    expect((await g.postToken()).status).toBe(204);
    await g.until("pushed");
    expect(g.remoteRef("main")).toBe(saved.commit);
    expect(calls).toHaveLength(1);
    expect(g.queue()).toBeNull();
  });

  // Spec: Step.PushGitHub.4b3.P8 — one outstanding token request per project, at most one per 30 s: 50 streams open one after the other while a commit waits give at most ONE
  // git_push_token_request in all (the save's own stream got it). Only one code stream of a project can be open at a time (a second is refused 429), so the 50 are in a row.
  // At the cap: 29.999 s after the request a new stream is not asked; at 30 s it is, once (the stream that got the first request has closed).
  it("50 streams open while a commit waits: one token request, and the 30 s cap holds to the millisecond", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    // The clock stands still, so the cap is measured exactly (the push's own timers are not read from it).
    let frozen = clock.t + 56 * MIN;
    Object.defineProperty(clock, "t", { get: () => frozen });
    const { r, saved } = await g.save("a.txt");
    expect(saved.pushed).toBe("queued");
    const asked = evAll(r, "git_push_token_request").length;
    expect(asked).toBe(1);
    const requestAt = frozen;
    // A stream is opened only when the project takes it (the one before it takes a moment to end), as g.save does.
    const open = async () => {
      let t;
      await vi.waitFor(async () => {
        t = await openTurn();
      }, { timeout: 90000, interval: 30 });
      return t;
    };
    let more = 0;
    for (let i = 1; i <= 50; i++) {
      const t = await open();
      more += t.of("git_push_token_request").length;
      await t.close();
    }
    console.log(`[P8] 1 request on the save's stream, ${more} more on 50 streams opened one after the other`);
    expect(asked + more).toBe(1);
    expect(calls).toEqual([]);
    expect(g.queue()).toMatchObject({ sha: saved.commit, attempts: 0 });
    // One step before the cap: not asked.
    frozen = requestAt + 29_999;
    const early = await open();
    await new Promise((res) => setTimeout(res, 300));
    expect(early.of("git_push_token_request")).toEqual([]);
    await early.close();
    // At the cap: asked, once.
    frozen = requestAt + 30_000;
    const onTime = await open();
    expect(onTime.of("git_push_token_request")).toEqual([{ project: "app" }]);
    await onTime.close();
    // And the next stream is held again for 30 s from that request.
    frozen = requestAt + 30_000 + 29_999;
    const again = await open();
    await new Promise((res) => setTimeout(res, 300));
    expect(again.of("git_push_token_request")).toEqual([]);
  });

  // Spec: P.Queue.NoLoss (PR4b-2; test 11) — 50 commits saved with no token are ONE push when the token comes, and the remote then holds all 50.
  it("50 commits saved with no token go in one push", { timeout: 600000 }, async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    clock.skew += 56 * MIN;
    let last = "";
    const asked = [];
    for (let i = 1; i <= 50; i++) {
      const { r, saved } = await g.save(`f${i}.txt`);
      expect(saved.pushed, `save ${i}`).toBe("queued");
      asked.push(...evAll(r, "git_push_token_request"));
      last = saved.commit;
    }
    expect(calls).toEqual([]);
    // One entry, the newest commit: it contains the 49 before it.
    expect(g.queue()).toMatchObject({ sha: last, attempts: 0 });
    expect(commitCount(g.projPath)).toBe(50);
    expect((await g.postToken()).status).toBe(204);
    await g.until("pushed");
    console.log(`[50 commits] git pushes started: ${calls.length}; token requests seen by the 50 turns: ${asked.length}; commits on the remote: ${commitCount(g.remote.bare)}`);
    expect(calls).toHaveLength(1);
    expect(g.pushLog().filter((row) => row.outcome === "pushed")).toHaveLength(1);
    expect(g.remoteRef("main")).toBe(last);
    expect(commitCount(g.remote.bare)).toBe(50);
    expect(fsckOk(g.remote.bare)).toBe(true);
  });
});

describe("the push events go to the project's own open turn streams", () => {
  // Spec: S.StatusEvent (PR4b-2 E, ruling 11; test 16) — a stream of the project is told `git_pushed` with the whole status and the event number; another project's stream is told nothing.
  it("tells the project's stream git_pushed, and tells another project's stream nothing", async () => {
    await start();
    fs.mkdirSync(path.join(g.ws, "other"));
    // Saved before there is a link: nothing is pushed.
    const { saved } = await g.save("a.txt");
    expect(saved.pushed).toBe("no-link");
    const mine = await openTurn("app");
    const theirs = await openTurn("other");
    // The first token makes the link, and the commit that was already saved is pushed.
    expect((await g.postToken()).status).toBe(204);
    await mine.until("git_pushed");
    expect(mine.of("git_pushed")).toHaveLength(1);
    expect(mine.of("git_pushed")[0]).toMatchObject({
      project: "app", sha: saved.commit, ref: "refs/heads/main", fallback: false, seq: expect.any(Number),
      status: { project: "app", state: "pushed", head: saved.commit, pushedHead: saved.commit, pushedRef: "refs/heads/main", tokenHeld: true, needsToken: false },
    });
    expect(mine.of("git_pushed")[0].status.seq).toBe(mine.of("git_pushed")[0].seq);
    expect(g.remoteRef("main")).toBe(saved.commit);
    expect(theirs.push()).toEqual([]);
    // No event holds the token or its expiry time.
    expect(/expires|token"/i.test(JSON.stringify(mine.push()).replace(/"tokenHeld"|"needsToken"/g, ""))).toBe(false);
  });
});

describe("what the worker does with each outcome class (stand-in git, LEAD words: see the head of this file)", () => {
  // Spec: P.Sec.TokenLife / P.Push.Reliability (PR4b-2 D.6, ruling 8; test 13) — "not signed in" drops the token and asks for exactly ONE new one (not a failed try);
  // a second refusal in a row stops the link; a new token for the same repository links again and gives one try.
  // GAP, told to Agent.Coder: the bridge's table reads git's 401 and 403 words as one class ("auth"), so a 403 also gets the one new token before the stop.
  it("401 then 403: one new token is asked for, the second refusal stops the link, and a new token gives one try", async () => {
    await start();
    const { saved } = await g.save("a.txt");
    const t = await openTurn();
    g.run = (c, n) => (n === 1 ? WORDS.auth401() : n === 2 ? WORDS.auth403() : WORDS.pushed(c));
    expect((await g.postToken()).status).toBe(204);
    await t.until("git_push_error");
    expect(t.of("git_push_error")[0]).toMatchObject({ project: "app", sha: saved.commit, reason: "auth", retry: true });
    expect(t.of("git_push_token_request")).toEqual([{ project: "app" }]);
    // Not a failed try: the commit waits as before, the link is good, and the token is gone.
    expect(await g.status()).toMatchObject({ state: "queued", tokenHeld: false, needsToken: true, error: null, reason: null });
    expect(g.queue()).toMatchObject({ sha: saved.commit, attempts: 0, lastCode: null });
    expect(g.link()).toMatchObject({ state: "linked" });
    // The fake page answers with a new token; GitHub (the stand-in) refuses again.
    expect((await g.postToken()).status).toBe(204);
    await t.until("git_push_error", 2);
    expect(t.of("git_push_error")[1]).toMatchObject({ reason: "auth", retry: false, status: { state: "stopped", reason: "auth" } });
    expect(await g.status()).toMatchObject({ state: "stopped", reason: "auth", tokenHeld: false, needsToken: false, error: { reason: "auth", attempts: 1 } });
    expect(g.link()).toMatchObject({ repoId: 4242, state: "broken", reason: "auth" });
    // Stopped: the commit is kept, and no second request was sent.
    expect(g.queue()).toMatchObject({ sha: saved.commit });
    expect(t.of("git_push_token_request")).toHaveLength(1);
    expect(calls).toHaveLength(2);
    // A save while stopped is still queued, and starts nothing.
    await t.close();
    const b = await g.save("b.txt");
    expect(b.saved.pushed).toBe("queued");
    expect(evAll(b.r, "git_push_token_request")).toEqual([]);
    expect(g.queue()).toMatchObject({ sha: b.saved.commit, attempts: 0 });
    expect(calls).toHaveLength(2);
    // The person links again (a token for the same repository): one try, and it goes through.
    expect((await g.postToken()).status).toBe(204);
    await g.until("pushed");
    expect(calls).toHaveLength(3);
    expect(calls[2].args.at(-1)).toBe(`${b.saved.commit}:refs/heads/main`);
    expect(g.link()).toMatchObject({ state: "linked" });
    expect(g.queue()).toBeNull();
    // The words of git are in no event (only the class word is).
    expect(JSON.stringify(t.events)).not.toMatch(/Authentication failed|returned error/);
  });

  // Spec: Step.PushGitHub.4b3.P3 — at most one new token per try: 403, a new token, 403 again gives exactly ONE token request; the second refusal ends it (state "stopped", reason
  // "auth": the link is marked broken with that class) and nothing is tried again, however long it waits.
  it("403, a new token, 403 again: exactly one token request, then no further try", async () => {
    await start();
    const { saved } = await g.save("a.txt");
    const t = await openTurn();
    g.run = () => WORDS.auth403();
    expect((await g.postToken()).status).toBe(204);
    await t.until("git_push_error");
    expect(t.of("git_push_error")[0]).toMatchObject({ reason: "auth", retry: true });
    await vi.waitFor(() => expect(t.of("git_push_token_request")).toHaveLength(1), { timeout: 30000, interval: 20 });
    // The page answers with a new token; the remote refuses it too.
    expect((await g.postToken()).status).toBe(204);
    await t.until("git_push_error", 2);
    expect(t.of("git_push_error")[1]).toMatchObject({ reason: "auth", retry: false });
    expect(await g.status()).toMatchObject({ state: "stopped", reason: "auth", tokenHeld: false, needsToken: false });
    expect(g.link()).toMatchObject({ state: "broken", reason: "auth" });
    // Time passes and the worker is kicked: no third try, no second request.
    clock.skew += 10 * MIN;
    await new Promise((r) => setTimeout(r, 400));
    expect(calls).toHaveLength(2);
    expect(t.of("git_push_token_request")).toHaveLength(1);
    expect(g.queue()).toMatchObject({ sha: saved.commit, attempts: 1, lastCode: "auth" });
  });

  // Spec: Step.PushGitHub.4b3.P2 — a stop counts like a kill: a bridge that is closed (not killed) in the middle of a try leaves the entry with attempts 1, not 0.
  it("a bridge closed in the middle of a try leaves the try counted", async () => {
    await start();
    let letGo;
    const gate = new Promise((r) => (letGo = r));
    g.release = () => letGo();
    g.run = async (c) => {
      await gate;
      return WORDS.pushed(c);
    };
    expect((await g.postToken()).status).toBe(204);
    const a = await g.save("a.txt");
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 30000, interval: 20 });
    expect(await g.status()).toMatchObject({ state: "pushing" });
    await g.bridge.close();
    letGo();
    await new Promise((r) => setTimeout(r, 300));
    // The push's answer after the close is not used: the commit is still queued, and the try is counted.
    expect(g.queue()).toMatchObject({ sha: a.saved.commit, attempts: 1 });
    expect(g.pushLog()).toEqual([]);
    expect(g.remoteRef("main")).toBeNull();
  });

  // Spec: P.Push.Reliability (PR4b-2 D.6; test 13) — "repository not found" stops at once: link broken, token dropped, no wait, no request; the commit is kept.
  it("404: stops at once with no request and no retry; a new token for the same repository gives one try", async () => {
    await start();
    const { saved } = await g.save("a.txt");
    const t = await openTurn();
    g.run = (c, n) => (n === 1 ? WORDS.gone404() : WORDS.pushed(c));
    expect((await g.postToken()).status).toBe(204);
    await t.until("git_push_error");
    expect(t.of("git_push_error")).toHaveLength(1);
    expect(t.of("git_push_error")[0]).toMatchObject({ sha: saved.commit, reason: "link-broken", retry: false, status: { state: "stopped", reason: "link-broken" } });
    expect(t.of("git_push_error")[0].nextAttemptAt).toBeUndefined();
    expect(t.of("git_push_token_request")).toEqual([]);
    expect(await g.status()).toMatchObject({ state: "stopped", reason: "link-broken", tokenHeld: false, needsToken: false, error: { reason: "link-broken", attempts: 1 } });
    expect(g.link()).toMatchObject({ state: "broken", reason: "link-broken" });
    expect(g.queue()).toMatchObject({ sha: saved.commit, attempts: 1, lastCode: "link-broken" });
    // A token for ANOTHER repository does not link it again.
    expect((await g.postToken({ repo: { id: 999, fullName: "octo/else" } })).status).toBe(409);
    expect(calls).toHaveLength(1);
    expect((await g.postToken()).status).toBe(204);
    await t.until("git_pushed");
    expect(calls).toHaveLength(2);
    expect(await g.status()).toMatchObject({ state: "pushed", reason: null, pushedHead: saved.commit });
  });

  // Spec: P.Push.Reliability (PR4b-2 D.6, ruling 8; test 13) — a server error is tried again after the backoff (2 s for the first try, with the test's fixed random part),
  // and the state between the two tries is "retrying".
  it("503: retries after the backoff and then pushes; in between the state is retrying", async () => {
    await start();
    const { saved } = await g.save("a.txt");
    const t = await openTurn();
    g.run = (c, n) => (n === 1 ? WORDS.down503() : WORDS.pushed(c));
    expect((await g.postToken()).status).toBe(204);
    await t.until("git_push_error");
    const err = t.of("git_push_error")[0];
    expect(err).toMatchObject({ sha: saved.commit, reason: "network", retry: true, status: { state: "retrying", error: { reason: "network", attempts: 1 } } });
    // pushBackoffMs(1, () => 0.5) is exactly 2000 ms.
    expect(B.pushBackoffMs(1, () => 0.5)).toBe(2000);
    expect(Date.parse(err.nextAttemptAt)).toBe(Date.parse(err.status.error.nextAttemptAt));
    expect(g.queue()).toMatchObject({ attempts: 1, lastCode: "network" });
    expect(g.link()).toMatchObject({ state: "linked" });
    expect(t.of("git_push_token_request")).toEqual([]);
    await t.until("git_pushed");
    expect(calls).toHaveLength(2);
    expect(g.pushLog().map((row) => [row.outcome, row.attempts])).toEqual([["network", 1], ["pushed", 2]]);
    expect(await g.status()).toMatchObject({ state: "pushed", error: null });
  });

  // Spec: Step.PushGitHub.4b3.P2 — the count is reset by a push that goes through: tries before it are counted (the log row says which try it was), and the next commit starts at 0.
  it("a push that goes through resets the count: the next commit is tried from 0", async () => {
    await start();
    g.run = (c, n) => (n === 1 ? WORDS.down503() : WORDS.pushed(c));
    expect((await g.postToken()).status).toBe(204);
    const a = await g.save("a.txt");
    await g.until("pushed");
    expect(g.pushLog().map((row) => [row.outcome, row.attempts])).toEqual([["network", 1], ["pushed", 2]]);
    expect(g.queue()).toBeNull();
    // The queue holds the next commit with a count of 0 until it is tried, and its first push is try 1.
    let letGo;
    const gate = new Promise((r) => (letGo = r));
    g.release = () => letGo();
    g.run = async (c) => {
      await gate;
      return WORDS.pushed(c);
    };
    const b = await g.save("b.txt");
    expect(b.saved.commit).not.toBe(a.saved.commit);
    await vi.waitFor(() => expect(calls).toHaveLength(3), { timeout: 30000, interval: 20 });
    // While the try runs it is already counted.
    expect(g.queue()).toMatchObject({ sha: b.saved.commit, attempts: 1 });
    letGo();
    await vi.waitFor(() => expect(g.pushLog().at(-1)).toMatchObject({ sha: b.saved.commit, outcome: "pushed", attempts: 1 }), { timeout: 30000, interval: 40 });
    expect(g.queue()).toBeNull();
  });

  // Spec: P.Push.Reliability (PR4b-2 D.6) — a refusal by the remote's own rule (REAL words of a real git) is not tried again.
  // Spec: Step.PushGitHub.4b3.P4 — and it does not mark the link broken: the state is "failed" with the raw class, the link stays linked, and a newer commit is tried. (PR4b-3 changed
  // this test: it said state "stopped" with a broken link before.)
  it("a refusal by the remote's own check is a failed push with reason rejected: no retry, the link stays good, a newer commit is tried", async () => {
    await start();
    await g.save("a.txt");
    g.run = (c) => WORDS.rejected(c);
    expect((await g.postToken()).status).toBe(204);
    await g.until("failed");
    expect(await g.status()).toMatchObject({ state: "failed", reason: "rejected", needsToken: false, error: { reason: "rejected", attempts: 1 } });
    expect(g.link()).toMatchObject({ state: "linked" });
    expect(calls).toHaveLength(1);
    // A newer commit goes through.
    g.run = (c) => WORDS.pushed(c);
    const b = await g.save("b.txt");
    await g.until("pushed");
    expect(calls).toHaveLength(2);
    expect(calls[1].args.at(-1)).toBe(`${b.saved.commit}:refs/heads/main`);
  });

  // Spec: Step.PushGitHub.4b3.P4 — class "unknown" is tried again 3 times after the first try, with the usual backoff (2, 4, 8 s less 20 % here: the test's random part is 0), then the
  // state is "failed" with the raw class "unknown". It does NOT mark the link broken. At the limit: the 3rd retry is made. One step past: there is no 4th retry.
  it("unknown: the first try and 3 retries, then failed with reason unknown; the link stays linked", async () => {
    await start({ push: { rand: () => 0 } });
    const { saved } = await g.save("a.txt");
    const t = await openTurn();
    g.run = () => WORDS.strange();
    expect((await g.postToken()).status).toBe(204);
    await vi.waitFor(() => expect(t.of("git_push_error")).toHaveLength(4), { timeout: 60000, interval: 50 });
    const errs = t.of("git_push_error");
    // Three retries are announced (with their wait), the fourth answer is the end.
    expect(errs.slice(0, 3).map((e) => [e.reason, e.retry])).toEqual([["unknown", true], ["unknown", true], ["unknown", true]]);
    expect(errs.slice(0, 3).map((e) => Date.parse(e.nextAttemptAt) - Date.parse(e.status.error.at ?? e.nextAttemptAt)).every((n) => n >= 0)).toBe(true);
    expect(errs[3]).toMatchObject({ sha: saved.commit, reason: "unknown", retry: false, status: { state: "failed", reason: "unknown" } });
    expect(errs[3].nextAttemptAt).toBeUndefined();
    expect(calls).toHaveLength(4);
    expect(await g.status()).toMatchObject({ state: "failed", reason: "unknown", needsToken: false, tokenHeld: true, error: { reason: "unknown", attempts: 4 } });
    expect(g.queue()).toMatchObject({ sha: saved.commit, attempts: 4, lastCode: "unknown" });
    // The link was never marked broken, and the page was never asked for a token.
    expect(g.link()).toMatchObject({ state: "linked" });
    expect(g.link().reason).toBeUndefined();
    expect(t.of("git_push_token_request")).toEqual([]);
    expect(g.pushLog().map((row) => [row.outcome, row.attempts])).toEqual([["unknown", 1], ["unknown", 2], ["unknown", 3], ["unknown", 4]]);
    // Nothing more is tried: a new token (a kick of the worker) and the time that the 5th try would have waited change nothing.
    clock.skew += 10 * MIN;
    expect((await g.postToken()).status).toBe(204);
    await new Promise((r) => setTimeout(r, 400));
    expect(calls).toHaveLength(4);
    expect((await g.status()).state).toBe("failed");
    // A newer commit is tried at once and goes through.
    await t.close();
    g.run = (c) => WORDS.pushed(c);
    const b = await g.save("b.txt");
    await g.until("pushed");
    expect(calls).toHaveLength(5);
    expect(calls[4].args.at(-1)).toBe(`${b.saved.commit}:refs/heads/main`);
  });

  // Spec: Step.PushGitHub.4b3.P4 — the 3 retries are counted from the first "unknown", not from the first try of any class: a network failure before it does not use them up.
  it("unknown after a network failure still gets its 3 retries", async () => {
    await start({ push: { rand: () => 0 } });
    await g.save("a.txt");
    const t = await openTurn();
    g.run = (c, n) => (n === 1 ? WORDS.down503() : WORDS.strange());
    expect((await g.postToken()).status).toBe(204);
    await vi.waitFor(() => expect(t.of("git_push_error")).toHaveLength(5), { timeout: 60000, interval: 50 });
    expect(t.of("git_push_error").map((e) => [e.reason, e.retry])).toEqual([["network", true], ["unknown", true], ["unknown", true], ["unknown", true], ["unknown", false]]);
    expect(calls).toHaveLength(5);
    expect(await g.status()).toMatchObject({ state: "failed", reason: "unknown" });
    expect(g.link()).toMatchObject({ state: "linked" });
  });
});

describe("which repository: the link, the token and the waiting commit must name one", () => {
  // Spec: P.Sec.GrantScope (PR4b-2 ruling 7; D.5) — a link file the bridge did not write stops the push (no request for a token); a token then pins the repository anew,
  // and a commit that still waits for the OLD repository is never pushed with the new one's token: the link is marked broken instead.
  it("a link that is not believed asks for nothing; a commit queued for another repository than the token's is not pushed", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    const a = await g.save("a.txt");
    await g.until("pushed");
    clock.skew += 56 * MIN;
    const b = await g.save("b.txt");
    expect(b.saved.pushed).toBe("queued");
    // Something else writes the link file.
    fs.writeFileSync(path.join(g.pushDir, B.PUSH_LINK_FILE), JSON.stringify({ repoId: 999, fullName: "evil/elsewhere", state: "linked", at: 1, extra: true }));
    expect(await g.status()).toMatchObject({ state: "stopped", reason: "link-not-believed", link: null, needsToken: false });
    // A turn stream that opens now is NOT asked for a token, and a save says there is no link (the commit it made is on this computer, and the next linked save carries it).
    const c = await g.save("c.txt");
    expect(evAll(c.r, "git_push_token_request")).toEqual([]);
    expect(c.saved.pushed).toBe("no-link");
    expect(g.queue()).toMatchObject({ sha: b.saved.commit, repoId: 4242 });
    expect(calls).toHaveLength(1);
    // The person links again, to the same repository: the token pins it anew and the saved head goes there.
    expect((await g.postToken()).status).toBe(204);
    await vi.waitFor(() => expect(g.remoteRef("main")).toBe(c.saved.commit), { timeout: 30000, interval: 40 });
    await g.until("pushed");
    expect(calls).toHaveLength(2);
    // A commit left in the queue for ANOTHER repository than the link's and the token's (as an older queue file could hold) is never pushed: the link is marked broken.
    const d = "d".repeat(40);
    B.enqueuePush(g.pushDir, { repoId: 777, fullName: "octo/other", sha: d }, clock.t);
    expect((await g.postToken()).status).toBe(204);
    await g.until("stopped");
    expect(await g.status()).toMatchObject({ reason: "link-broken", tokenHeld: false, needsToken: false });
    expect(calls).toHaveLength(2);
    expect(g.remoteRef("main")).toBe(c.saved.commit);
    expect(a.saved.commit).not.toBe(c.saved.commit);
  });
});

describe("one push at a time, and a push never holds a turn", () => {
  // Spec: P.Rel.NoCorruption (PR4b-2 D.1; test 16) — two saves while a push runs give ONE push at a time: the second starts only after the first has ended.
  it("runs one push at a time for a project; a save during a push is pushed after it", async () => {
    await start();
    let letGo;
    const gate = new Promise((r) => (letGo = r));
    g.release = () => letGo();
    g.run = async (c) => {
      await gate;
      return WORDS.pushed(c);
    };
    expect((await g.postToken()).status).toBe(204);
    const a = await g.save("a.txt");
    expect(a.saved.pushed).toBe("pushing");
    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 30000, interval: 20 });
    expect(await g.status()).toMatchObject({ state: "pushing" });
    // A save with no new commit while the push runs says "pushing".
    expect(await g.saveOnlyASecret()).toMatchObject({ commit: null, skipped: [{ path: "k.txt" }], pushed: "pushing" });
    const b = await g.save("b.txt");
    const c = await g.save("c.txt");
    // Both were queued behind the running push: no second git was started.
    expect(calls).toHaveLength(1);
    expect(g.queue()).toMatchObject({ sha: c.saved.commit });
    letGo();
    await g.until("pushed");
    expect(g.mostAtOnce()).toBe(1);
    // Two pushes in all: the first commit, then the newest (which contains the one between).
    expect(calls.map((x) => x.args.at(-1))).toEqual([`${a.saved.commit}:refs/heads/main`, `${c.saved.commit}:refs/heads/main`]);
    expect(b.saved.commit).not.toBe(c.saved.commit);
    expect(g.queue()).toBeNull();
  });

  // Spec: Step.PushGitHub.4b3.P6 — a save and a push at the same time both complete, and neither's config file is changed by the other: the push reads its own empty file in its own
  // pushgit folder (the same inode and time before and after the save ran), and the file the save shares (`<private>/empty`, a Windows file; planted after the save) is not touched by the push.
  it("a save during a push: both complete, and the push's empty config file and the shared one stay as they were", async () => {
    await start();
    fs.mkdirSync(g.privateDir, { recursive: true });
    const shared = path.join(g.privateDir, "empty");
    const statOf = (f) => {
      const st = fs.statSync(f);
      return [st.ino, st.mtimeMs, st.size];
    };
    let letGo;
    const gate = new Promise((r) => (letGo = r));
    g.release = () => letGo();
    const seen = {};
    g.run = async (c, n) => {
      if (n > 1) return WORDS.pushed(c);
      const f = c.env.GIT_CONFIG_GLOBAL;
      seen.file = f;
      seen.before = statOf(f);
      seen.text = fs.readFileSync(f, "utf8");
      await gate;
      // The push's own folder is still there, and the save ran in between.
      seen.after = statOf(f);
      seen.textAfter = fs.readFileSync(f, "utf8");
      return WORDS.pushed(c);
    };
    expect((await g.postToken()).status).toBe(204);
    const a = await g.save("a.txt");
    await vi.waitFor(() => expect(seen.file).toBeDefined(), { timeout: 30000, interval: 20 });
    // The save of a second commit runs while the first push holds its git.
    const b = await g.save("b.txt");
    expect(b.saved.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(b.saved.commit).not.toBe(a.saved.commit);
    // On Windows the save empties its own shared file by design (that is how its config stays empty), so the marker goes in only
    // now, after the save: from here on only the push runs, and it must leave the save's file alone.
    fs.writeFileSync(shared, "not empty on purpose\n");
    letGo();
    await vi.waitFor(() => expect(g.queue()).toBeNull(), { timeout: 30000, interval: 40 });
    expect(path.basename(path.dirname(seen.file))).toMatch(new RegExp(`^pushgit-${process.pid}-[0-9a-f]{12}$`));
    expect(path.dirname(path.dirname(seen.file))).toBe(g.privateDir);
    expect([seen.text, seen.textAfter]).toEqual(["", ""]);
    expect(seen.after).toEqual(seen.before);
    expect(fs.readFileSync(shared, "utf8")).toBe("not empty on purpose\n");
    expect(calls).toHaveLength(2);
    expect(g.pushLog().map((row) => row.outcome)).toEqual(["pushed", "pushed"]);
    expect(refOf(g.projPath, "HEAD")).toBe(b.saved.commit);
    expect(fsckOk(g.projPath)).toBe(true);
  });

  // Spec: P.Turn.NoDelay (PR4b-2 D.2; test 14) — no turn waits for a push: 20 saves end while one push hangs the whole time. The two p95 are readings (MOCK), printed.
  it("20 saves end while a push hangs; the p95 of a save with and without it", { timeout: 600000 }, async () => {
    const p95 = (ms) => [...ms].sort((x, y) => x - y)[Math.ceil(ms.length * 0.95) - 1];
    const timed = async (n, tag) => {
      const ms = [];
      for (let i = 1; i <= n; i++) {
        const t0 = Date.now();
        const { saved } = await g.save(`${tag}${i}.txt`);
        ms.push(Date.now() - t0);
        expect(saved.commit, `${tag}${i}`).toMatch(/^[0-9a-f]{40}$/);
      }
      return ms;
    };
    // Without: a project with no link.
    await start();
    const plain = await timed(20, "p");
    await g.close();
    g = undefined;
    // With: a linked project whose first push never answers.
    await start();
    let letGo;
    const gate = new Promise((r) => (letGo = r));
    g.release = () => letGo();
    g.run = async () => {
      await gate;
      return WORDS.down503();
    };
    expect((await g.postToken()).status).toBe(204);
    const hung = await timed(20, "h");
    // The push hung the whole time: one git started, never ended, and all 20 turns came back.
    expect(calls).toHaveLength(1);
    expect(await g.status()).toMatchObject({ state: "pushing" });
    console.log(`[P.Turn.NoDelay] MOCK, ${os.platform()}, 20 code turns each (stand-in claude, real git save): p95 with no link ${p95(plain)} ms; p95 with a hung push ${p95(hung)} ms; medians ${[...plain].sort((x, y) => x - y)[9]} / ${[...hung].sort((x, y) => x - y)[9]} ms`);
    // A wide margin (a loaded runner moves both numbers): a turn that waited for the push would never come back at all.
    expect(p95(hung)).toBeLessThan(p95(plain) * 3 + 5000);
  });
});

describe("the push child's home, the relay, and the canary", () => {
  // Spec: P.Sec.CredentialIsolation (PR4b-2 ruling 9) — after a real push the bridge's empty home is still empty; something put there stops the push (state stopped,
  // reason push-home-not-empty), names only in the log, the commit kept; at the next bridge start it is emptied.
  it("the home is empty after a real push; a file planted there stops the push and is named, not read", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    const a = await g.save("a.txt");
    await g.until("pushed");
    const home = path.join(g.pushDir, "home");
    expect(fs.statSync(home).isDirectory()).toBe(true);
    expect(namesUnder(home)).toEqual([]);
    // Something writes a login into the push child's home.
    fs.writeFileSync(path.join(home, ".netrc"), "machine github.com login planted password PLANTED-CONTENT-1234\n");
    logs.length = 0;
    const b = await g.save("b.txt");
    await g.until("stopped");
    expect(await g.status()).toMatchObject({ state: "stopped", reason: "push-home-not-empty", needsToken: false });
    expect(calls).toHaveLength(1);
    expect(g.queue()).toMatchObject({ sha: b.saved.commit });
    expect(g.remoteRef("main")).toBe(a.saved.commit);
    expect(g.link()).toMatchObject({ state: "linked" });
    expect(logs.some((l) => l.includes("the push home is not empty") && l.includes(".netrc"))).toBe(true);
    expect(logs.join("\n")).not.toContain("PLANTED-CONTENT");
    // The start of a bridge empties it and names what was there (sweepPushHomes is what createBridge runs at start).
    const said = [];
    fs.mkdirSync(path.join(g.privateDir, "push", "not-a-project"), { recursive: true });
    fs.writeFileSync(path.join(g.privateDir, "push", "not-a-project", "keep.txt"), "keep");
    expect(B.sweepPushHomes(g.privateDir, (l) => said.push(l))).toBe(1);
    expect(namesUnder(home)).toEqual([]);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(".netrc");
    expect(said[0]).not.toContain("PLANTED-CONTENT");
    // Only the bridge's own project folders are looked at.
    expect(fs.readFileSync(path.join(g.privateDir, "push", "not-a-project", "keep.txt"), "utf8")).toBe("keep");
    expect(B.sweepPushHomes(g.privateDir, (l) => said.push(l))).toBe(0);
    // With the home empty again the next save's push goes through (the stop is looked at again on every run).
    const c = await g.save("c.txt");
    await vi.waitFor(() => expect(g.remoteRef("main")).toBe(c.saved.commit), { timeout: 30000, interval: 40 });
    expect(namesUnder(home)).toEqual([]);
  });

  // Spec: P.Sec.CredentialIsolation (PR4b-2 ruling 10) — the token route is direct only: a request through the relay window gets 403 `relay-not-allowed` before its body is read,
  // and nothing of it is kept. The status read may come through the relay.
  it("refuses a relayed request to the token route with 403 relay-not-allowed, and keeps nothing of it", async () => {
    await start();
    g.token = CANARY;
    const own = `http://127.0.0.1:${g.bridge.port}`;
    // A pairing made through the relay window: Origin is the bridge's own, and x-gilb-relay-origin names the page (as pairingHardening.test.mjs pairs).
    const pair = await fetch(`${g.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: own, "x-gilb-relay-origin": APP }, body: JSON.stringify({ code: g.bridge.pairingCode }) });
    expect(pair.status).toBe(200);
    const relay = { secret: (await pair.json()).secret, headers: { origin: own, "x-gilb-relay-origin": APP } };
    const body = JSON.stringify({ project: "app", token: CANARY, expiresAt: iso(clock.t + 60 * MIN), repo: { ...REPO } });
    logs.length = 0;
    const refused = await g.req("POST", "/v1/git/push/token", { body, headers: { "content-type": "application/json", ...relay.headers }, secret: relay.secret });
    expect([refused.status, refused.json]).toEqual([403, { error: "relay-not-allowed" }]);
    // Nothing was taken: no link, no token, no push folder.
    expect(fs.existsSync(g.pushDir)).toBe(false);
    const viaRelay = await g.req("GET", "/v1/git/push/status?project=app", { headers: relay.headers, secret: relay.secret });
    expect(viaRelay.status).toBe(200);
    expect(viaRelay.json).toMatchObject({ state: "no-link", tokenHeld: false });
    // The token is in no answer, no log line and no file of the test's folder (state, work and code folders).
    const files = filesUnder(g.dir);
    for (const a of g.answers) expect(holdsCanary(a.text)).toBe(false);
    for (const l of logs) expect(holdsCanary(l)).toBe(false);
    for (const f of files) expect(holdsCanary(fs.readFileSync(f, "latin1")), path.relative(g.dir, f)).toBe(false);
    console.log(`[relay] searched ${files.length} files, ${g.answers.length} answers, ${logs.length} log lines for the token: 0 hits`);
    // Positive control: the search finds the canary in what the test itself sent.
    expect(holdsCanary(body)).toBe(true);
  });

  // Spec: P.Sec.CredentialIsolation (PR4b-2; test 15) — the token is in no environment value of the git child on POSIX (one value on win32) and nowhere else: not in an argument, a file, a log line,
  // an event or an answer, through accept, a push that went through, a refusal and a stop.
  it("the canary token is in no argv, file, event, answer or log line; it is in no value of the git child's environment on POSIX", async () => {
    await start();
    g.token = CANARY;
    const { saved } = await g.save("a.txt");
    const t = await openTurn();
    // Real git for the push that goes through; the stand-in's refusals quote the token back, as a hostile remote could.
    const echo = (r) => ({ ...r, stderr: `${r.stderr}remote: you sent ${CANARY} ${CANARY_FORMS[2]}\n` });
    g.run = (c, n) => (n === 1 ? B.runPushGit(c) : n === 2 ? echo(WORDS.auth401()) : n === 3 ? echo(WORDS.down503()) : echo(WORDS.gone404()));
    expect((await g.postToken()).status).toBe(204); // accept, and a push that goes through
    await t.until("git_pushed");
    expect(g.remoteRef("main")).toBe(saved.commit);
    await t.close();
    const b = await g.save("b.txt"); // call 2: not signed in
    await vi.waitFor(() => expect(calls).toHaveLength(2), { timeout: 30000, interval: 20 });
    await vi.waitFor(async () => expect((await g.status()).needsToken).toBe(true), { timeout: 30000, interval: 40 });
    const t2 = await openTurn();
    expect((await g.postToken()).status).toBe(204); // call 3: a server error, with a wait
    await t2.until("git_push_error");
    await vi.waitFor(() => expect(calls).toHaveLength(4), { timeout: 30000, interval: 40 }); // call 4, after the backoff: repository gone, the link stops
    await g.until("stopped");
    expect((await g.postToken({ repo: { id: 7, fullName: "octo/else" } })).status).toBe(409); // a refused token
    await t2.close();
    expect(b.saved.commit).toMatch(/^[0-9a-f]{40}$/);
    // --- The search ---
    const files = filesUnder(g.dir).concat(filesUnder(g.remote.root));
    let bytes = 0;
    for (const f of files) {
      const text = fs.readFileSync(f, "latin1");
      bytes += text.length;
      expect(holdsCanary(text), path.relative(g.dir, f)).toBe(false);
    }
    const events = [...t.events, ...t2.events, ...b.r.events];
    for (const e of events) expect(holdsCanary(JSON.stringify(e)), e[0]).toBe(false);
    for (const a of g.answers) expect(holdsCanary(a.text), String(a.status)).toBe(false);
    for (const l of logs) expect(holdsCanary(l), l.slice(0, 60)).toBe(false);
    const argv = calls.flatMap((c) => [c.bin, ...c.args, c.cwd]);
    for (const a of argv) expect(holdsCanary(a)).toBe(false);
    console.log(`[canary] ${CANARY.slice(0, 12)}… + 24 random characters: 0 hits in ${files.length} files (${bytes} bytes), ${events.length} events, ${g.answers.length} answers, ${logs.length} log lines, ${argv.length} arguments of ${calls.length} git calls`);
    // --- Positive controls: no environment value holds the token on POSIX (win32: only the Basic header of the one URL); this remote is a file: folder, so no credential is passed ---
    for (const c of calls) {
      const withToken = Object.entries(c.env).filter(([, v]) => typeof v === "string" && holdsCanary(v));
      // POSIX: in no environment value (the token goes through fd 3, and only for an http(s) remote; this remote is a file: folder, so there is none). win32: the old shape.
      expect(withToken.map(([k]) => k)).toEqual(process.platform === "win32" ? ["GIT_CONFIG_VALUE_0"] : []);
      if (process.platform === "win32") expect(c.env.GIT_CONFIG_VALUE_0).toBe(`Authorization: Basic ${CANARY_FORMS[2]}`);
      else expect(c.credential).toBeUndefined();
    }
    // The log did write the refusals down (so "no hit" is not "nothing was logged").
    expect(logs.filter((l) => l.startsWith("git push in app:")).length).toBeGreaterThanOrEqual(3);
    expect(logs.join("\n")).toContain("[redacted]");
  });
});

describe("the private git folders of pushes (pushgit-<pid>-...)", () => {
  const H = 60 * 60_000;
  /** A folder named like a push's, with a file in it and its time set to `ageMs` before `at`. */
  const plant = (dir, pid, ageMs, at = Date.now(), tail = "0123456789ab") => {
    const d = path.join(dir, `pushgit-${pid}-${tail}`);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "config"), "[core]\n");
    // Whole seconds: the same number is read back, so the age is exact.
    const sec = Math.floor((at - ageMs) / 1000);
    fs.utimesSync(d, sec, sec);
    return { d, mtimeMs: fs.statSync(d).mtimeMs };
  };
  /** The id of a process that has ended (a child that ran and exited, and was waited for). */
  const deadPid = async () => {
    const kid = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    await new Promise((resolve) => kid.once("exit", resolve));
    return kid.pid;
  };

  // Spec: Step.PushGitHub.4b3.P12 — at bridge start a pushgit-<pid>-... folder is removed when its pid is dead AND it is older than 1 hour; a live pid's folder stays (even when old),
  // a dead pid's young folder stays, and a name that is not a push's own stays. Real start of createBridge on a state folder that holds them.
  it("a bridge start removes the old folder of a dead pid, and leaves a live pid's, a young one and other names", async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-sweep-")));
    extraDirs.push(dir);
    const priv = path.join(dir, "state", "git");
    fs.mkdirSync(priv, { recursive: true });
    const dead = await deadPid();
    const oldDead = plant(priv, dead, 2 * H);
    const oldLive = plant(priv, process.pid, 2 * H);
    const youngDead = plant(priv, dead, 5 * 60_000, Date.now(), "ba9876543210");
    const other = path.join(priv, "pushgit-notmine");
    fs.mkdirSync(other);
    fs.utimesSync(other, 1, 1);
    await start({ bridgeOpts: { stateDir: path.join(dir, "state") } });
    expect(fs.existsSync(oldDead.d)).toBe(false);
    expect(fs.existsSync(oldLive.d)).toBe(true);
    expect(fs.existsSync(youngDead.d)).toBe(true);
    expect(fs.existsSync(other)).toBe(true);
    expect(logs.filter((l) => l.includes("left by a bridge that is gone"))).toEqual([`git push: removed ${path.basename(oldDead.d)}, left by a bridge that is gone`]);
  });

  // Spec: Step.PushGitHub.4b3.P12 — the age limit, at the limit and one step past: exactly 1 hour old stays, 1 hour and 1 ms old goes. Both folders have a dead pid.
  it("sweeps at more than 1 hour, not at exactly 1 hour", () => {
    expect(B.PUSHGIT_SWEEP_AGE_MS).toBe(H);
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-sweep-")));
    extraDirs.push(dir);
    const at = Date.now();
    const a = plant(dir, 99999991, H, at);
    const b = plant(dir, 99999992, H, at, "ba9876543210");
    const dead = () => false;
    // Both are exactly 1 hour old at `now`.
    expect(B.sweepPushGitDirs(dir, { nowMs: () => a.mtimeMs + H, alive: dead })).toBe(0);
    expect([fs.existsSync(a.d), fs.existsSync(b.d)]).toEqual([true, true]);
    // One millisecond more: both go.
    expect(B.sweepPushGitDirs(dir, { nowMs: () => a.mtimeMs + H + 1, alive: dead })).toBe(2);
    expect([fs.existsSync(a.d), fs.existsSync(b.d)]).toEqual([false, false]);
  });

  // Spec: Step.PushGitHub.4b3.P12 — a process of another user (kill says EPERM) is alive: its folder is not removed. A link at the name is not followed or removed.
  it("keeps the folder of a live pid (EPERM counts as live), and does not touch a link or a file at the name", () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-sweep-")));
    extraDirs.push(dir);
    const elsewhere = path.join(dir, "elsewhere");
    fs.mkdirSync(elsewhere);
    fs.writeFileSync(path.join(elsewhere, "keep.txt"), "keep");
    const a = plant(dir, 99999993, 3 * H);
    if (!win) fs.symlinkSync(elsewhere, path.join(dir, "pushgit-99999994-0123456789ab"));
    fs.writeFileSync(path.join(dir, "pushgit-99999995-0123456789ab"), "a file");
    // The system's own answers: ESRCH for a pid that is not there is dead; pid 1 is not ours to signal (EPERM) or is signalled (root): alive either way.
    expect(B.pidAlive(99999996)).toBe(false);
    if (!win) expect(B.pidAlive(1)).toBe(true);
    expect(B.sweepPushGitDirs(dir, { alive: () => true })).toBe(0);
    expect(fs.existsSync(a.d)).toBe(true);
    expect(B.sweepPushGitDirs(dir, { alive: () => false })).toBe(1);
    expect(fs.existsSync(a.d)).toBe(false);
    expect(fs.readFileSync(path.join(elsewhere, "keep.txt"), "utf8")).toBe("keep");
    expect(fs.existsSync(path.join(dir, "pushgit-99999995-0123456789ab"))).toBe(true);
    if (!win) expect(fs.lstatSync(path.join(dir, "pushgit-99999994-0123456789ab")).isSymbolicLink()).toBe(true);
  });

  // Spec: Step.PushGitHub.4b3.P12 — a push's private folder is made with mode 0700. Windows has no such mode on a folder (the mode argument is ignored there), so it is not asserted there.
  it("makes the push's own folder with mode 0700", async () => {
    await start();
    let mode = null;
    let name = "";
    g.run = (c) => {
      const d = path.dirname(c.env.GIT_CONFIG_GLOBAL);
      name = path.basename(d);
      mode = fs.statSync(d).mode & 0o777;
      return WORDS.pushed(c);
    };
    expect((await g.postToken()).status).toBe(204);
    await g.save("a.txt");
    await g.until("pushed");
    expect(name).toMatch(/^pushgit-\d+-[0-9a-f]{12}$/);
    if (!win) expect(mode).toBe(0o700);
  });
});

describe("a bridge killed in the middle of a push (a real process)", () => {
  /** Starts gitPushWorker.child.mjs (a bridge as its own process), pairs with it, and keeps what it writes to stdout and stderr. */
  async function startChild(o, output) {
    const kid = spawn(process.execPath, [path.join(HERE, "gitPushWorker.child.mjs"), JSON.stringify(o)], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
    kids.push(kid);
    kid.stderr.on("data", (d) => output.push(d.toString("utf8")));
    const first = await new Promise((resolve, reject) => {
      let buf = "";
      kid.stdout.on("data", (d) => {
        output.push(d.toString("utf8"));
        buf += d.toString("utf8");
        if (buf.includes("\n")) resolve(buf.slice(0, buf.indexOf("\n")));
      });
      kid.once("exit", (code) => reject(new Error(`the bridge process ended early (${code}): ${output.join("").slice(0, 400)}`)));
    });
    const { port, code } = JSON.parse(first);
    const base = `http://127.0.0.1:${port}`;
    const secret = (await (await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).json()).secret;
    const answers = [];
    const req = async (method, route, body) => {
      const r = await fetch(`${base}${route}`, { method, headers: { "x-bridge-secret": secret, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      const text = await r.text();
      answers.push(text);
      return { status: r.status, json: text ? JSON.parse(text) : null };
    };
    return { kid, req, answers, status: async () => (await req("GET", "/v1/git/push/status?project=app")).json };
  }
  const gone = (kid) => new Promise((resolve) => (kid.exitCode !== null || kid.signalCode !== null ? resolve() : kid.once("exit", () => resolve())));

  // Spec: P.Queue.NoLoss / P.Rel.NoCorruption (PR4b-2 D.4, D.8; test 10) — the bridge is killed while its git push waits in the remote's check. After a new start the commit
  // still waits (retrying, needs a token); with a token it is pushed once, both repositories pass fsck, and the token is in no file and no output of either process.
  // Spec: Step.PushGitHub.4b3.P2 — the try is counted before it starts: after a kill in the middle of a try the entry's attempt count is 1, not 0, and the wait of the
  // first backoff is already written. (PR4b-3 changed two lines of this test: the count after the kill, 0 to 1, and the state of the new start, "queued" to "retrying".)
  it("after a kill mid-push and a new start the commit still waits, and one token later it is on the remote", async () => {
    const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-kill-")));
    extraDirs.push(dir);
    const remote = makeRemote();
    const ws = path.join(dir, "MyCode");
    const proj = path.join(ws, "app");
    const stateDir = path.join(dir, "state");
    fs.mkdirSync(proj, { recursive: true });
    plainGit(proj, ["init", "-q", "-b", "main"]);
    fs.writeFileSync(path.join(proj, "a.txt"), "a\n");
    plainGit(proj, ["add", "-A"]);
    plainGit(proj, ["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "-m", "add a"]);
    const sha = refOf(proj, "HEAD");
    // What a save in a linked project leaves on disk, written by the bridge's own functions: the link and the waiting commit.
    const pushDir = B.pushStateDir(path.join(stateDir, "git"), path.join(proj, ".git"));
    B.writePushLink(pushDir, { repoId: REPO.id, fullName: REPO.fullName, state: "linked", at: Date.now() });
    B.enqueuePush(pushDir, { repoId: REPO.id, fullName: REPO.fullName, sha }, Date.now());
    // The remote's own check waits for the test. Each run of it counts itself (run 1 is the first push, run 2 the second) and holds its push open until the test
    // writes `release-<n>` (the push goes through) or `abort-<n>` (the push is refused). The two files are per run, so what the test tells the first push can never
    // let the second one through or stop it, whether the first one's git outlived its bridge or not.
    // (Git runs a hook through its own sh on every system; PR4a's tests use a pre-receive hook the same way. Only `sleep` is not a builtin of that sh.)
    const gate = path.join(dir, "gate");
    fs.mkdirSync(gate);
    const gateSh = gate.replace(/\\/g, "/");
    fs.writeFileSync(
      path.join(remote.bare, "hooks", "pre-receive"),
      [
        "#!/bin/sh",
        `d="${gateSh}"`,
        'echo run >> "$d/runs"',
        'n=0; while read -r _; do n=$((n+1)); done < "$d/runs"',
        'while [ ! -f "$d/release-$n" ] && [ ! -f "$d/abort-$n" ]; do sleep 1; done',
        'if [ -f "$d/abort-$n" ]; then echo ended >> "$d/ended"; exit 1; fi',
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    const runs = () => (fs.existsSync(path.join(gate, "runs")) ? fs.readFileSync(path.join(gate, "runs"), "utf8").split("\n").filter(Boolean).length : 0);
    const o = { fake: FAKE, app: APP, workDir: path.join(dir, "work"), home: dir, ws, stateDir, remoteBase: remote.base };
    const token = () => ({ project: "app", token: CANARY, expiresAt: iso(Date.now() + 60 * MIN), repo: { ...REPO } });
    const output = [];

    // --- First process: the push starts and waits in the remote's check ---
    const one = await startChild(o, output);
    expect(await one.status()).toMatchObject({ state: "queued", needsToken: true, tokenHeld: false });
    expect((await one.req("POST", "/v1/git/push/token", token())).status).toBe(204);
    await vi.waitFor(() => expect(runs()).toBe(1), { timeout: 60000, interval: 50 });
    expect(await one.status()).toMatchObject({ state: "pushing" });
    // --- Kill it, hard ---
    one.kid.kill("SIGKILL");
    await gone(one.kid);
    // The git it had started is told no by the remote's check (run 1), so the first push can never reach the remote; the second push (run 2) may pass.
    fs.writeFileSync(path.join(gate, "abort-1"), "");
    fs.writeFileSync(path.join(gate, "release-2"), "");
    // Off Windows that git outlives its bridge (it leads its own process group), so the test can watch it end. On Windows it is not waited for: there the system may
    // end a child together with its parent (a LEAD from memory of how Node starts children there, not measured), and then nothing is left to write the mark.
    if (!win) await vi.waitFor(() => expect(fs.existsSync(path.join(gate, "ended"))).toBe(true), { timeout: 60000, interval: 50 });
    expect(refOf(remote.bare, "refs/heads/main")).toBeNull();
    // The waiting commit is still on disk, and the try the kill ended is counted.
    expect(B.readPushQueue(pushDir).entry).toMatchObject({ sha, attempts: 1, lastCode: null });
    expect(B.readPushQueue(pushDir).entry.nextAttemptAt).toBeGreaterThan(Date.now() - 60_000);

    // --- Second process, same state folder: the commit waits (one try counted) and a token is needed ---
    const two = await startChild(o, output);
    expect(await two.status()).toMatchObject({ state: "retrying", needsToken: true, tokenHeld: false });
    expect((await two.req("POST", "/v1/git/push/token", token())).status).toBe(204);
    await vi.waitFor(async () => expect((await two.status()).state).toBe("pushed"), { timeout: 60000, interval: 50 });
    expect(refOf(remote.bare, "refs/heads/main")).toBe(sha);
    expect(runs()).toBe(2);
    expect(B.readPushQueue(pushDir).entry).toBeNull();
    expect(fsckOk(proj)).toBe(true);
    expect(fsckOk(remote.bare)).toBe(true);
    // The private git folder the killed push left stays (the bridge removes only what its own process left). It holds a config, a HEAD and empty folders: the search
    // below shows the token is not in it. The second process left none of its own.
    const left = fs.readdirSync(path.join(stateDir, "git")).filter((n) => n.startsWith("pushgit-"));
    expect(left.length).toBeLessThanOrEqual(1);
    expect(left.some((n) => n.startsWith(`pushgit-${two.kid.pid}-`))).toBe(false);
    two.kid.kill("SIGKILL");
    await gone(two.kid);
    // --- The token: in no file of the state, code or remote folders, in no answer, and in nothing either process wrote to stdout or stderr ---
    const files = filesUnder(dir).concat(filesUnder(remote.root));
    for (const f of files) expect(holdsCanary(fs.readFileSync(f, "latin1")), path.relative(dir, f)).toBe(false);
    const said = output.join("");
    expect(holdsCanary(said)).toBe(false);
    for (const a of [...one.answers, ...two.answers]) expect(holdsCanary(a)).toBe(false);
    console.log(`[kill mid-push] hook runs ${runs()}; searched ${files.length} files and ${said.length} bytes of the two processes' output for the token: 0 hits`);
    expect(said).toContain("git push in app: pushed to main");
  });
});
