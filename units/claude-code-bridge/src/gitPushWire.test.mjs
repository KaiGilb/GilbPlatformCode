// @vitest-environment node
/**
 * GitHubSync Step 3 (Step.PushGitHub), PR4b-1: the token relay (`POST /v1/git/push/token`), the link of a project to its repository (`link.json`), the token store
 * (memory only) and the status read (`GET /v1/git/push/status`). The worker that pushes (PR4b-2) is tested in gitPushWorker.test.mjs.
 * NO TEST HERE REACHES GITHUB: every bridge of this file gets a stand-in for git's push (`push.run`), so a commit that is queued is "pushed" by the stand-in and by nothing else.
 *
 * Over real HTTP against a bridge from the createBridge test base (startGitBridge in gitTestKit.mjs), on 127.0.0.1 only. No GitHub, no real token.
 *
 * THE FAKE PAGE IS A GUESS (Rule_Code_testing, RuleTestFakePlatform). The requests below stand in for the GilbApp page (PR5) handing on what the token server (PR2/PR3)
 * answered. Neither is built, so there is NO measurement of a live page or server behind them. They are written from the contract line of the build brief alone:
 *     the page answers `git_push_token {project, token, expiresAt, repo:{id, fullName}}`      (brief of 2026-12-06, "Fixed, do not change")
 * What a real page sends (its headers, its field order, the real shape of `expiresAt` and of a GitHub token) is UNPROVEN until PR5 and the real GitHub run.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
// A namespace import: a helper that does not exist yet is then a failing test, not a failed import of the whole file.
import * as B from "../bridge/bridge.mjs";
import { APP, ev, plainGit, startGitBridge, writes } from "./gitTestKit.mjs";
import { startMockGitHttpRemote } from "../tests/gitPushHttpRemote.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 60000, hookTimeout: 30000 });

const win = process.platform === "win32";
const MIN = 60_000;
/** The test's clock: the bridge reads the time from here, so "5 minutes before expiry" is a line in the test and not a wait. */
const NOON = Date.UTC(2026, 11, 6, 12, 0, 0);
// Built from parts at run time, so this file never holds a literal that looks like a real GitHub token.
const TOKEN = "gh" + "s_" + "a1B2".repeat(9);
const REPO = { id: 4242, fullName: "octo/demo" };
const iso = (ms) => new Date(ms).toISOString();

let g;
let clock;
let logs;
let remote;
afterEach(async () => {
  vi.useRealTimers();
  await g?.close();
  g = undefined;
  await remote?.mock.close().catch(() => {});
  if (remote) await removeTestDir(remote.root).catch(() => {});
  remote = undefined;
});

/**
 * A bare repository octo/demo.git behind tests/gitPushHttpRemote.mjs (git http-backend on 127.0.0.1, which takes only this file's TOKEN). On win32 the push of an http(s) remote is done
 * in-process (src/winPush/) and `push.run` is never called, so a test that needs a push to land there gives the bridge this remote through `push.remoteHttpBase`.
 */
async function startRemote() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-wire-")));
  const bare = path.join(root, "octo", "demo.git");
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  plainGit(bare, ["config", "http.receivepack", "true"]);
  remote = { root, bare, mock: await startMockGitHttpRemote({ root, token: TOKEN }) };
}

/**
 * A paired bridge with one project ("app"), a state folder, the test's clock and its log lines kept.
 * `ticking`: for a test that runs a code turn. The clock then starts at NOON and moves with real time, because a turn waits on the bridge's clock in places
 * (a clock that stands still could make such a wait endless on a system this test was not run on). The other tests keep a clock that only the test moves.
 * `remoteHttp`: the bridge's pushes go to `remote` (see startRemote) over http instead of the stand-in; for the win32 half of a test that needs a push to land.
 */
async function start({ ticking = false, remoteHttp = false } = {}) {
  const t0 = Date.now();
  clock = ticking ? { get t() { return NOON + (Date.now() - t0); } } : { t: NOON };
  logs = [];
  // Off Windows the bridge gets a stand-in process list (empty), as closeGitSave.test.mjs does: the tests that run a code turn then need no `ps` (a sandbox may refuse to start it).
  // On Windows the real listing stays, exactly as the git save tests run there.
  const noProcs = win ? {} : { procList: async () => [], procListSync: () => [] };
  // The stand-in for `git push` (TEST-ONLY seam of createBridge): it writes down each call and answers with the words a real git gave for a new branch (REAL row of classifyPush).
  const pushCalls = [];
  const run = async (c) => {
    pushCalls.push(c);
    return { code: 0, stdout: `*\t${c.args.at(-1)}\t[new branch]\nDone\n`, stderr: "", timedOut: false };
  };
  g = await startGitBridge({ bridgeOpts: { now: () => clock.t, log: (line) => logs.push(line), push: { run, ...(remoteHttp ? { remoteHttpBase: remote.mock.url } : {}) }, ...noProcs } });
  g.pushCalls = pushCalls;
  g.answers = [];
  /** One request, with every answer written down (status, headers, body text) for the canary search. */
  g.req = async (method, route, { body, headers = {}, secret = g.secret } = {}) => {
    const r = await fetch(`${g.base}${route}`, { method, headers: { ...(secret ? { "x-bridge-secret": secret } : {}), ...headers }, ...(body !== undefined ? { body } : {}) });
    const text = await r.text();
    const answer = { status: r.status, headers: Object.fromEntries(r.headers.entries()), text, json: null };
    try {
      answer.json = text === "" ? null : JSON.parse(text);
    } catch {
      /* not JSON: `text` has it */
    }
    g.answers.push(answer);
    return answer;
  };
  /** The fake page's message (a GUESS, see the head of this file): the contract's fields and nothing else. */
  g.message = (over = {}) => ({ project: "app", token: TOKEN, expiresAt: iso(clock.t + 60 * MIN), repo: { ...REPO }, ...over });
  g.postToken = (msg = g.message(), extra = {}) => g.req("POST", "/v1/git/push/token", { body: typeof msg === "string" ? msg : JSON.stringify(msg), headers: { "content-type": "application/json" }, ...extra });
  g.status = (project = "app") => g.req("GET", `/v1/git/push/status?project=${encodeURIComponent(project)}`);
  /** Where the bridge keeps this project's push files: <state>/git/push/<key of the project's .git path>. */
  g.pushDir = B.pushStateDir(path.join(g.dir, "state", "git"), path.join(g.projPath, ".git"));
  g.linkFile = path.join(g.pushDir, B.PUSH_LINK_FILE);
  g.link = () => JSON.parse(fs.readFileSync(g.linkFile, "utf8"));
  return g;
}
/** Every file under `dir`, as full paths. */
const filesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : [])) : []);

describe("POST /v1/git/push/token: who may call it, and what a body must be", () => {
  // Spec: P.Sec.GrantScope (Step.PushGitHub, PR4b-1 C1) — the token route has the turn route's own pairing and origin check and its refusal; there is no second way in.
  it("refuses an unpaired caller, a wrong secret and a foreign origin exactly as /v1/turn does, and keeps nothing", async () => {
    await start();
    const body = JSON.stringify(g.message());
    const json = { "content-type": "application/json" };
    for (const [what, extra] of [
      ["no secret", { secret: "" }],
      ["a wrong secret", { secret: "f".repeat(64) }],
      // The pairing of this test was made with no Origin: the same secret from a browser origin is not that pairing.
      ["the secret from another origin on the list", { headers: { ...json, origin: APP } }],
      ["an origin that is not on the list", { headers: { ...json, origin: "https://other.example.test" } }],
    ]) {
      const turn = await g.req("POST", "/v1/turn", { body: JSON.stringify({ system: "s", prompt: "p" }), headers: json, ...extra });
      const token = await g.req("POST", "/v1/git/push/token", { body, headers: json, ...extra });
      const status = await g.req("GET", "/v1/git/push/status?project=app", { ...extra, headers: extra.headers?.origin ? { origin: extra.headers.origin } : {} });
      expect([401, 403], what).toContain(turn.status);
      expect([token.status, token.json], what).toEqual([turn.status, turn.json]);
      expect([status.status, status.json], what).toEqual([turn.status, turn.json]);
    }
    // The refusal when unpaired is the turn route's own sentence.
    expect((await g.postToken(g.message(), { secret: "" })).json).toEqual({ error: "Pair first." });
    expect(fs.existsSync(g.pushDir)).toBe(false);
    expect((await g.status()).json).toMatchObject({ state: "no-link", tokenHeld: false });
  });

  // Spec: P.Sec.GrantScope (PR4b-1 C2) — only a body that says it is JSON is read.
  it("answers 415 for a Content-Type that is not application/json, and takes one with a charset", async () => {
    await start();
    const body = JSON.stringify(g.message());
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonx", "text/json", ""]) {
      const r = await g.req("POST", "/v1/git/push/token", { body, headers: type ? { "content-type": type } : {} });
      // fetch itself adds text/plain for a string body with no type, so "" is "what a careless client sends".
      expect([r.status, r.json], type).toEqual([415, { error: "unsupported-type" }]);
    }
    expect(fs.existsSync(g.linkFile)).toBe(false);
    const ok = await g.req("POST", "/v1/git/push/token", { body, headers: { "content-type": "Application/JSON; charset=utf-8" } });
    expect([ok.status, ok.text]).toEqual([204, ""]);
  });

  // Spec: P.Sec.GrantScope (PR4b-1 C3) — the body is 4096 bytes at most, counted while it is read: 4096 is taken, 4097 is 413.
  it("takes a body of exactly 4096 bytes and answers 413 for 4097, declared or streamed", async () => {
    await start();
    // JSON may end in spaces: the same good message, padded to an exact length.
    const padded = (bytes) => {
      const text = JSON.stringify(g.message());
      return text + " ".repeat(bytes - Buffer.byteLength(text));
    };
    expect(B.PUSH_TOKEN_BODY_MAX).toBe(4096);
    const over = await g.postToken(padded(4097));
    expect([over.status, over.json]).toEqual([413, { error: "too-large" }]);
    // Nothing of a body that was too long is used: no link, no token.
    expect(fs.existsSync(g.linkFile)).toBe(false);
    expect((await g.status()).json).toMatchObject({ state: "no-link", tokenHeld: false });

    // Streamed with no declared length (chunked): only the count while reading can catch it. One socket write holds the whole request, so the answer does not depend on timing.
    const streamed = await new Promise((resolve, reject) => {
      const chunk = padded(4097);
      const sock = net.connect(g.bridge.port, "127.0.0.1", () => {
        sock.write(`POST /v1/git/push/token HTTP/1.1\r\nHost: 127.0.0.1:${g.bridge.port}\r\nContent-Type: application/json\r\nX-Bridge-Secret: ${g.secret}\r\nTransfer-Encoding: chunked\r\n\r\n${Buffer.byteLength(chunk).toString(16)}\r\n${chunk}\r\n0\r\n\r\n`);
      });
      let got = "";
      sock.on("data", (d) => (got += d.toString("latin1")));
      sock.on("close", () => resolve(got));
      sock.on("error", reject);
    });
    expect(streamed.split("\r\n")[0]).toBe("HTTP/1.1 413 Payload Too Large");
    expect(streamed).toMatch(/\r\nconnection: close\r\n/i);
    // The body may come chunked: the JSON is in it either way, and nothing of the request is.
    expect(streamed.includes('{"error":"too-large"}')).toBe(true);
    expect(streamed.includes(TOKEN)).toBe(false);
    expect(fs.existsSync(g.linkFile)).toBe(false);

    const exact = await g.postToken(padded(4096));
    expect([exact.status, exact.text]).toEqual([204, ""]);
    expect(g.link()).toMatchObject({ repoId: REPO.id, fullName: REPO.fullName, state: "linked" });
  });

  // Spec: P.Sec.GrantScope (PR4b-1 C4) — the keys are exactly project, token, expiresAt, repo.id and repo.fullName; one more or one fewer, at either level, is 400.
  it("answers 400 for any other key, a missing key, and a body that is not a JSON object", async () => {
    await start();
    const m = g.message();
    const without = (key) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== key));
    for (const [what, body, error] of [
      ["an extra key", { ...m, remote: "https://other.example.test/x.git" }, "bad-shape"],
      ["an extra key in repo", { ...m, repo: { ...m.repo, url: "https://other.example.test/x.git" } }, "bad-shape"],
      ["a path key", { ...m, path: "/tmp" }, "bad-shape"],
      ["__proto__ as a key", `{"project":"app","token":"${TOKEN}","expiresAt":"${m.expiresAt}","repo":{"id":4242,"fullName":"octo/demo"},"__proto__":{"x":1}}`, "bad-shape"],
      ["no project", without("project"), "bad-shape"],
      ["no token", without("token"), "bad-shape"],
      ["no expiresAt", without("expiresAt"), "bad-shape"],
      ["no repo", without("repo"), "bad-shape"],
      ["repo without id", { ...m, repo: { fullName: "octo/demo" } }, "bad-shape"],
      ["repo without fullName", { ...m, repo: { id: 4242 } }, "bad-shape"],
      ["repo as a string", { ...m, repo: "octo/demo" }, "bad-shape"],
      ["repo as a list", { ...m, repo: [4242, "octo/demo"] }, "bad-shape"],
      ["a list", [m], "bad-shape"],
      ["null", "null", "bad-shape"],
      ["a string", JSON.stringify(TOKEN), "bad-shape"],
      ["an empty object", {}, "bad-shape"],
      ["an empty body", "", "not-json"],
      ["half a body", JSON.stringify(m).slice(0, 40), "not-json"],
    ]) {
      const r = await g.postToken(body);
      expect([r.status, r.json], what).toEqual([400, { error }]);
    }
    expect(fs.existsSync(g.linkFile)).toBe(false);
    expect((await g.status()).json).toMatchObject({ state: "no-link", tokenHeld: false });
  });

  // Spec: P.Sec.GrantScope (PR4b-1 C5–C9) — each field has one form: a project name, a token of 20 to 2048 safe characters, an ISO time, a whole repository id above 0, an owner/name the bridge pushes to.
  it("answers 400 for each bad field, and names the field without repeating its value", async () => {
    await start();
    const m = g.message();
    const cases = [
      ["project: a number", { project: 7 }, "bad-project"],
      ["project: empty", { project: "" }, "bad-project"],
      ["project: a list", { project: ["app"] }, "bad-project"],
      ["token: 19 characters", { token: "a".repeat(19) }, "bad-token"],
      ["token: 2049 characters", { token: "a".repeat(2049) }, "bad-token"],
      ["token: a space", { token: `${TOKEN} x` }, "bad-token"],
      ["token: a line break", { token: `${TOKEN}\nx` }, "bad-token"],
      ["token: a trailing line break", { token: `${TOKEN}\n` }, "bad-token"],
      ["token: a slash", { token: `${TOKEN}/x` }, "bad-token"],
      ["token: a colon", { token: `x-access-token:${TOKEN}` }, "bad-token"],
      ["token: not a string", { token: 12345678901234567890 }, "bad-token"],
      ["token: null", { token: null }, "bad-token"],
      ["expiresAt: a number", { expiresAt: clock.t + 60 * MIN }, "bad-expires-at"],
      ["expiresAt: a date with no time", { expiresAt: "2026-12-06" }, "bad-expires-at"],
      ["expiresAt: no zone", { expiresAt: "2026-12-06T13:00:00" }, "bad-expires-at"],
      ["expiresAt: words", { expiresAt: "December 6, 2026 13:00 UTC" }, "bad-expires-at"],
      ["expiresAt: month 13", { expiresAt: "2026-13-06T13:00:00Z" }, "bad-expires-at"],
      ["expiresAt: empty", { expiresAt: "" }, "bad-expires-at"],
      ["repo.id: 0", { repo: { ...REPO, id: 0 } }, "bad-repo-id"],
      ["repo.id: negative", { repo: { ...REPO, id: -4242 } }, "bad-repo-id"],
      ["repo.id: a fraction", { repo: { ...REPO, id: 42.5 } }, "bad-repo-id"],
      ["repo.id: a string", { repo: { ...REPO, id: "4242" } }, "bad-repo-id"],
      ["repo.id: past the safe whole numbers", { repo: { ...REPO, id: 2 ** 53 } }, "bad-repo-id"],
      ["repo.fullName: no slash", { repo: { ...REPO, fullName: "octodemo" } }, "bad-repo-name"],
      ["repo.fullName: a name of ..", { repo: { ...REPO, fullName: "octo/.." } }, "bad-repo-name"],
      ["repo.fullName: a name of .", { repo: { ...REPO, fullName: "octo/." } }, "bad-repo-name"],
      ["repo.fullName: an owner of ..", { repo: { ...REPO, fullName: "../demo" } }, "bad-repo-name"],
      ["repo.fullName: a .git ending", { repo: { ...REPO, fullName: "octo/demo.git" } }, "bad-repo-name"],
      ["repo.fullName: an owner of 40", { repo: { ...REPO, fullName: `${"a".repeat(40)}/demo` } }, "bad-repo-name"],
      ["repo.fullName: a name of 101", { repo: { ...REPO, fullName: `octo/${"b".repeat(101)}` } }, "bad-repo-name"],
      ["repo.fullName: three parts", { repo: { ...REPO, fullName: "octo/demo/extra" } }, "bad-repo-name"],
      ["repo.fullName: a URL", { repo: { ...REPO, fullName: "https://other.example.test/octo/demo" } }, "bad-repo-name"],
      ["repo.fullName: a space", { repo: { ...REPO, fullName: "octo/de mo" } }, "bad-repo-name"],
      ["repo.fullName: a number", { repo: { ...REPO, fullName: 7 } }, "bad-repo-name"],
    ];
    for (const [what, over, error] of cases) {
      const r = await g.postToken({ ...m, ...over });
      expect([r.status, r.json], what).toEqual([400, { error }]);
    }
    expect(fs.existsSync(g.linkFile)).toBe(false);
    // The longest and the shortest good token are taken.
    for (const token of ["a".repeat(20), "a".repeat(2048), "eyJ.a-b_c.d".padEnd(40, "x")]) expect((await g.postToken({ ...m, token })).status, `token of ${token.length}`).toBe(204);
  });

  // Spec: P.Sec.TokenLife (PR4b-1 C7) — a token is taken only with more than 5 minutes left and at most 70 (60, plus 10 for a clock that differs).
  it("answers 422 expired at now + 5 min or less, and 422 too-long past now + 70 min", async () => {
    await start();
    expect([B.PUSH_TOKEN_EARLY_MS, B.PUSH_TOKEN_MAX_LIFE_MS]).toEqual([5 * MIN, 70 * MIN]);
    for (const [what, at, status, json] of [
      ["an hour ago", clock.t - 60 * MIN, 422, { error: "expired" }],
      ["now", clock.t, 422, { error: "expired" }],
      ["exactly 5 minutes from now", clock.t + 5 * MIN, 422, { error: "expired" }],
      ["70 minutes and a second", clock.t + 70 * MIN + 1000, 422, { error: "too-long" }],
      ["a day", clock.t + 24 * 60 * MIN, 422, { error: "too-long" }],
    ]) {
      const r = await g.postToken(g.message({ expiresAt: iso(at) }));
      expect([r.status, r.json], what).toEqual([status, json]);
    }
    expect(fs.existsSync(g.linkFile)).toBe(false);
    expect((await g.status()).json).toMatchObject({ state: "no-link", tokenHeld: false });
    // Just inside, at both ends; and the same moment written with an offset instead of Z.
    expect((await g.postToken(g.message({ expiresAt: iso(clock.t + 5 * MIN + 1000) }))).status).toBe(204);
    expect((await g.postToken(g.message({ expiresAt: iso(clock.t + 70 * MIN) }))).status).toBe(204);
    expect((await g.postToken(g.message({ expiresAt: "2026-12-06T14:00:00+01:00" }))).status).toBe(204);
  });

  // Spec: P.Sec.GrantScope (PR4b-1 C5) — the project is found by the turn's own resolver, by name, inside the code folder; the body never names a path.
  it("answers 404 for a project the bridge does not know, and never follows a path in the body", async () => {
    await start();
    const outside = path.join(g.dir, "outside");
    fs.mkdirSync(outside);
    // A link in the code folder that leads out of it: the resolver takes real folders only.
    let linked = false;
    try {
      fs.symlinkSync(outside, path.join(g.ws, "leads-out"), "dir");
      linked = true;
    } catch {
      /* Windows without the right to make links: the other rows still run */
    }
    const before = filesUnder(g.dir).length;
    for (const project of ["nope", "..", ".", "../outside", outside, g.projPath, "app/", "app/..", "app\\", "APP ", ...(linked ? ["leads-out"] : [])]) {
      const r = await g.postToken(g.message({ project }));
      expect([r.status, r.json], project).toEqual([404, { error: "unknown-project" }]);
      const s = await g.status(project);
      expect([s.status, s.json], project).toEqual([404, { error: "unknown-project" }]);
    }
    expect(fs.existsSync(path.join(g.dir, "state", "git", "push"))).toBe(false);
    expect(filesUnder(g.dir).length).toBe(before);
    expect(fs.readdirSync(outside)).toEqual([]);
  });

  // Spec: P.Sec.GrantScope (PR4b-1 B4) — the checks run in one order: shape, project known, expiry window, repository; the first that fails is the answer.
  it("judges in the order shape, project, time, repository", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    const other = { id: 9999, fullName: "octo/other" };
    const late = iso(clock.t + 24 * 60 * MIN);
    expect((await g.postToken({ ...g.message({ project: "nope", expiresAt: late, repo: other }), extra: 1 })).json).toEqual({ error: "bad-shape" });
    expect((await g.postToken(g.message({ project: "nope", expiresAt: late, repo: other }))).json).toEqual({ error: "unknown-project" });
    expect((await g.postToken(g.message({ expiresAt: late, repo: other }))).json).toEqual({ error: "too-long" });
    expect((await g.postToken(g.message({ repo: other }))).json).toEqual({ error: "repo-changed" });
  });

  // Spec: Step.PushGitHub PR4b-1 C — the route is POST only (and the status read GET only), as the bridge's other routes say it.
  it("answers 405 for the wrong method", async () => {
    await start();
    const t = await g.req("GET", "/v1/git/push/token");
    expect([t.status, t.headers.allow]).toEqual([405, "POST"]);
    const s = await g.req("POST", "/v1/git/push/status?project=app", { body: "{}", headers: { "content-type": "application/json" } });
    expect([s.status, s.headers.allow]).toEqual([405, "GET"]);
  });
});

describe("the link: the first accepted token pins the repository", () => {
  // Spec: P.Sec.GrantScope (PR4b-1 B1, B4) — the first token writes link.json as linked, with the repository's id and name and nothing else; the answer is 204 with no body.
  it("204 on accept: link.json is written with exactly repoId, fullName, state and at, and no token", async () => {
    await start();
    const r = await g.postToken();
    expect([r.status, r.text]).toEqual([204, ""]);
    expect(r.headers["cache-control"]).toBe("no-store");
    expect(g.link()).toEqual({ repoId: 4242, fullName: "octo/demo", state: "linked", at: NOON });
    expect(fs.readFileSync(g.linkFile, "utf8")).not.toContain(TOKEN);
    // The link is the only new file: no queue, no log, and no temp file left by the write.
    expect(fs.readdirSync(g.pushDir)).toEqual([B.PUSH_LINK_FILE]);
    // File modes are POSIX-only (Windows keeps no such bits).
    if (!win) {
      expect(fs.statSync(g.linkFile).mode & 0o777).toBe(0o600);
      expect(fs.statSync(g.pushDir).mode & 0o777).toBe(0o700);
    }
    // The same token again changes nothing on disk (the link keeps its time).
    clock.t += MIN;
    expect((await g.postToken()).status).toBe(204);
    expect(g.link()).toEqual({ repoId: 4242, fullName: "octo/demo", state: "linked", at: NOON });
  });

  // Spec: P.Sec.GrantScope (PR4b-1 B4) — the same repository id under a new name is the same repository (a rename keeps the id): accepted, and the name is written down.
  it("the same id with a new name updates fullName", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    clock.t += 3 * MIN;
    expect((await g.postToken(g.message({ repo: { id: 4242, fullName: "octo-renamed/demo.v2" } }))).status).toBe(204);
    expect(g.link()).toEqual({ repoId: 4242, fullName: "octo-renamed/demo.v2", state: "linked", at: NOON + 3 * MIN });
    expect((await g.status()).json.link).toEqual({ repoId: 4242, fullName: "octo-renamed/demo.v2" });
  });

  // Spec: P.Sec.GrantScope (PR4b-1 B4, B5) — a token for another repository is refused with 409 repo-changed (the compare is repoGuard's); the link file and the held token stay as they were.
  it("a changed repo.id gets 409 and the link is unchanged, byte for byte, and the token held before stays", async () => {
    await start();
    expect((await g.postToken()).status).toBe(204);
    const before = fs.readFileSync(g.linkFile);
    const stat = fs.statSync(g.linkFile);
    clock.t += MIN;
    for (const repo of [{ id: 4243, fullName: "octo/demo" }, { id: 1, fullName: "evil/elsewhere" }]) {
      const r = await g.postToken(g.message({ repo, token: "gh" + "s_" + "z9Y8".repeat(9) }));
      expect([r.status, r.json], JSON.stringify(repo)).toEqual([409, { error: "repo-changed" }]);
    }
    expect(fs.readFileSync(g.linkFile).equals(before)).toBe(true);
    expect(fs.statSync(g.linkFile).mtimeMs).toBe(stat.mtimeMs);
    expect(fs.readdirSync(g.pushDir)).toEqual([B.PUSH_LINK_FILE]);
    expect((await g.status()).json).toMatchObject({ state: "idle", link: { repoId: 4242, fullName: "octo/demo" }, tokenHeld: true });
    // repoGuard itself, on the same two cases (the route asks it and writes no compare of its own).
    expect(B.repoGuard({ repoId: 4242 }, { id: 4242 })).toEqual({ ok: true });
    expect(B.repoGuard({ repoId: 4242 }, { id: 4243 })).toEqual({ ok: false, code: "link-broken" });
  });

  // Spec: P.Sec.GrantScope (PR4b-1 B4) — a link the bridge marked broken is linked again by a token for the SAME repository ("relinked"), and by no other.
  it("a broken link is linked again by a token for the same repository, and stays broken for another", async () => {
    await start();
    B.writePushLink(g.pushDir, { repoId: 4242, fullName: "octo/demo", state: "broken", reason: "link-broken", at: NOON - MIN });
    expect((await g.status()).json).toMatchObject({ state: "stopped", link: { repoId: 4242, fullName: "octo/demo" }, tokenHeld: false, needsToken: false });
    expect((await g.postToken(g.message({ repo: { id: 7, fullName: "octo/demo" } }))).json).toEqual({ error: "repo-changed" });
    expect(g.link()).toEqual({ repoId: 4242, fullName: "octo/demo", state: "broken", reason: "link-broken", at: NOON - MIN });
    expect((await g.postToken()).status).toBe(204);
    // Linked, with no reason left behind.
    expect(g.link()).toEqual({ repoId: 4242, fullName: "octo/demo", state: "linked", at: NOON });
    expect((await g.status()).json).toMatchObject({ state: "idle", tokenHeld: true });
  });

  // Spec: P.Queue.NoLoss / P.Sec.GrantScope (PR4b-1 B1) — link.json is read like the queue: a file the bridge did not write is not believed, is said in the log without its content, and never crashes a request.
  it("a link file the bridge did not write is not believed: the status says stopped (link-not-believed), the log says why, and the next token writes a good one", async () => {
    await start();
    fs.mkdirSync(g.pushDir, { recursive: true });
    for (const [what, text, problem] of [
      ["not JSON", "{ repoId: 4242", "the push link file is not JSON"],
      ["a field too many", JSON.stringify({ repoId: 4242, fullName: "octo/demo", state: "linked", at: NOON, token: "planted-PLANTED-planted-1234" }), "the push link file does not have the shape the bridge writes"],
      ["an unknown state", JSON.stringify({ repoId: 4242, fullName: "octo/demo", state: "open", at: NOON }), "the push link file does not have the shape the bridge writes"],
      ["a reason on a linked one", JSON.stringify({ repoId: 4242, fullName: "octo/demo", state: "linked", reason: "auth", at: NOON }), "the push link file does not have the shape the bridge writes"],
      ["a name the bridge never pushes to", JSON.stringify({ repoId: 4242, fullName: "octo/../x", state: "linked", at: NOON }), "the push link file does not have the shape the bridge writes"],
      ["more than 4 KB", " ".repeat(4097), "the push link file is larger than 4 KB"],
    ]) {
      fs.writeFileSync(g.linkFile, text);
      expect(B.readPushLink(g.pushDir), what).toEqual({ link: null, problem });
      expect((await g.status()).json, what).toMatchObject({ state: "stopped", reason: "link-not-believed", link: null, needsToken: false });
      logs.length = 0;
      expect((await g.postToken()).status, what).toBe(204);
      expect(logs.filter((l) => l.startsWith("git push link:")), what).toEqual([`git push link: ${problem}; it is not used`]);
      expect(logs.join("\n")).not.toContain("planted-PLANTED");
      expect(g.link(), what).toEqual({ repoId: 4242, fullName: "octo/demo", state: "linked", at: NOON });
    }
    // writePushLink takes only a link: a token (or anything else) on the object never reaches the disk, and a bad link is refused.
    B.writePushLink(g.pushDir, { repoId: 5, fullName: "octo/five", state: "linked", at: 1000.9, token: TOKEN });
    expect(fs.readFileSync(g.linkFile, "utf8")).toBe('{"repoId":5,"fullName":"octo/five","state":"linked","at":1000}\n');
    for (const bad of [{ repoId: 0, fullName: "octo/five", state: "linked", at: 1 }, { repoId: 5, fullName: "octo/five.git", state: "linked", at: 1 }, { repoId: 5, fullName: "octo/five", state: "linked", reason: "auth", at: 1 }, { repoId: 5, fullName: "octo/five", state: "broken", reason: "fatal: raw words of git", at: 1 }, { repoId: 5, fullName: "octo/five", state: "linked", at: -1 }]) {
      expect(() => B.writePushLink(g.pushDir, bad), JSON.stringify(bad)).toThrow();
    }
    expect(B.readPushLink(path.join(g.dir, "no-such-folder"))).toEqual({ link: null });
  });
});

describe("the token store: memory only, gone 5 minutes before the token expires", () => {
  // Spec: P.Sec.TokenLife (PR4b-1 B2) — one timer per token deletes it at expiry minus 5 minutes, with no read needed; a fake clock stands in for the wait.
  it("the token is gone from memory at expiry minus 5 min (fake clock), and not a millisecond before", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: NOON });
    const store = B.createPushTokenStore();
    store.put("p", { token: TOKEN, expiresAtMs: NOON + 60 * MIN, repoId: 4242 });
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(55 * MIN - 1);
    expect(store.size()).toBe(1);
    expect(store.get("p")).toEqual({ token: TOKEN, expiresAtMs: NOON + 60 * MIN, repoId: 4242 });
    vi.advanceTimersByTime(1);
    // No get() ran in between: the timer alone removed it.
    expect(store.size()).toBe(0);
    expect(store.get("p")).toBe(null);
    expect(store.held("p")).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  // Spec: P.Sec.TokenLife (PR4b-1 B2) — a timer that fires late (a computer that slept) does not keep the token usable: every read checks the time too.
  it("a read past expiry minus 5 min gives no token even when the timer has not fired", () => {
    let t = NOON;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const store = B.createPushTokenStore({ now: () => t });
    store.put("p", { token: TOKEN, expiresAtMs: NOON + 60 * MIN, repoId: 4242 });
    t = NOON + 55 * MIN - 1;
    expect(store.held("p")).toBe(true);
    t = NOON + 55 * MIN;
    expect(store.size()).toBe(1);
    expect(store.held("p")).toBe(false);
    expect(store.size()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    // A token already inside its last 5 minutes is not kept at all.
    store.put("p", { token: TOKEN, expiresAtMs: t + 5 * MIN, repoId: 4242 });
    expect(store.size()).toBe(0);
  });

  // Spec: P.Sec.TokenLife (PR4b-1 B2) — one timer per token: a newer token replaces the older and its timer; close() clears every token and every timer.
  it("a new token replaces the old one and its timer; drop and close leave no token and no timer", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], now: NOON });
    const store = B.createPushTokenStore();
    const second = "gh" + "s_" + "z9Y8".repeat(9);
    store.put("p", { token: TOKEN, expiresAtMs: NOON + 10 * MIN, repoId: 4242 });
    store.put("p", { token: second, expiresAtMs: NOON + 60 * MIN, repoId: 4242 });
    store.put("q", { token: TOKEN, expiresAtMs: NOON + 30 * MIN, repoId: 7 });
    expect([store.size(), vi.getTimerCount()]).toEqual([2, 2]);
    // Past the first token's time: the newer one is still there (the old timer is gone, it did not delete the new token).
    vi.advanceTimersByTime(6 * MIN);
    expect(store.get("p")?.token).toBe(second);
    expect(store.drop("q")).toBe(true);
    expect(store.drop("q")).toBe(false);
    expect([store.size(), vi.getTimerCount()]).toEqual([1, 1]);
    store.close();
    expect([store.size(), vi.getTimerCount()]).toEqual([0, 0]);
    // After close nothing is kept any more.
    store.put("p", { token: TOKEN, expiresAtMs: Date.now() + 60 * MIN, repoId: 4242 });
    expect([store.size(), vi.getTimerCount()]).toEqual([0, 0]);
  });

  // Spec: P.Sec.TokenLife (PR4b-1 B2) — the token's timer never keeps the bridge's process alive.
  it("the timer is unref'd", () => {
    const real = globalThis.setTimeout;
    const made = [];
    globalThis.setTimeout = (...a) => {
      const t = real(...a);
      made.push(t);
      return t;
    };
    try {
      const store = B.createPushTokenStore();
      store.put("p", { token: TOKEN, expiresAtMs: Date.now() + 60 * MIN, repoId: 4242 });
      expect(made).toHaveLength(1);
      expect(made[0].hasRef()).toBe(false);
      store.close();
    } finally {
      globalThis.setTimeout = real;
    }
  });

  // Spec: P.Sec.TokenLife (PR4b-1 B2, C) — through the bridge: a held token stops being held 5 minutes before its expiry, and the status never says when that is.
  it("through the bridge: tokenHeld turns false at expiry minus 5 min, and close() leaves nothing held", async () => {
    await start();
    expect((await g.postToken(g.message({ expiresAt: iso(NOON + 30 * MIN) }))).status).toBe(204);
    expect((await g.status()).json.tokenHeld).toBe(true);
    clock.t = NOON + 25 * MIN - 1;
    expect((await g.status()).json.tokenHeld).toBe(true);
    clock.t = NOON + 25 * MIN;
    expect((await g.status()).json).toMatchObject({ state: "idle", tokenHeld: false, link: { repoId: 4242, fullName: "octo/demo" } });
    // The link outlives the token: it is the repository, not the permission.
    expect(g.link()).toMatchObject({ state: "linked" });
  });
});

describe("GET /v1/git/push/status", () => {
  const KEYS = ["error", "head", "link", "needsToken", "project", "pushed", "pushedHead", "pushedRef", "reason", "seq", "state", "tokenHeld"];

  // Spec: Step.PushGitHub PR4b-1 C (status), PR4b-2 rulings 6 and 8 — `no-link` before a token, `idle` after; the answer has exactly these twelve fields, and neither the token nor its expiry time.
  it("says no-link, then idle; the answer holds no token and no expiresAt", async () => {
    await start();
    const before = await g.status();
    expect(before.status).toBe(200);
    expect(before.json).toEqual({ project: "app", state: "no-link", link: null, tokenHeld: false, needsToken: false, head: null, reason: null, pushed: null, pushedHead: null, pushedRef: null, seq: 0, error: null });
    // The read made nothing: no push folder for a project that has no link.
    expect(fs.existsSync(g.pushDir)).toBe(false);
    const expiresAt = iso(clock.t + 60 * MIN);
    expect((await g.postToken(g.message({ expiresAt }))).status).toBe(204);
    const after = await g.status();
    expect(after.json).toEqual({ project: "app", state: "idle", link: { repoId: 4242, fullName: "octo/demo" }, tokenHeld: true, needsToken: false, head: null, reason: null, pushed: null, pushedHead: null, pushedRef: null, seq: 0, error: null });
    // A link with nothing saved yet: no git was started.
    expect(g.pushCalls).toEqual([]);
    expect(Object.keys(after.json).sort()).toEqual(KEYS);
    expect(after.headers["cache-control"]).toBe("no-store");
    for (const a of [before, after]) {
      expect(a.text.includes(TOKEN)).toBe(false);
      expect(a.text.includes(expiresAt)).toBe(false);
      expect(/expires|token"/i.test(a.text.replace(/"tokenHeld"|"needsToken"/g, ""))).toBe(false);
    }
    // No project named: there is none to report on.
    const none = await g.req("GET", "/v1/git/push/status");
    expect([none.status, none.json]).toEqual([404, { error: "unknown-project" }]);
  });

  // Spec: F.Push.AfterCommit (Step.PushGitHub, PR4b-2 E.6, F) — with a link and a held token a save says pushed: "pushing" and the commit goes to the push (here: the stand-in git);
  // the hello says the bridge pushes. The status' head is the commit the bridge's own save wrote, and after the push it equals pushedHead.
  it("a save in a linked project with a token says pushing, and the saved commit is the one pushed; the hello says push: true", async () => {
    if (win) await startRemote();
    await start({ ticking: true, remoteHttp: win });
    expect((await g.postToken()).status).toBe(204);
    const r = await g.turn([writes([{ p: "a.txt", c: "a" }]), "Wrote a"]);
    const saved = ev(r, "git_saved");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), pushed: "pushing" });
    await vi.waitFor(async () => expect((await g.status()).json.state).toBe("pushed"), { timeout: 20000, interval: 50 });
    if (win) {
      // Spec: Step.WinInProcessPush — on win32 the saved commit is pushed in-process: no `git push` runs, and the commit is on the remote's main.
      // Wrong reading: a commit left "queued" by a push that went nowhere would also stop the stand-in from being called; the remote's main is what shows it landed.
      expect(g.pushCalls).toHaveLength(0);
      expect(plainGit(remote.bare, ["rev-parse", "refs/heads/main"]).trim()).toBe(saved[0].commit);
    } else {
      expect(g.pushCalls).toHaveLength(1);
      expect(g.pushCalls[0].args.at(-1)).toBe(`${saved[0].commit}:refs/heads/main`);
    }
    const s = (await g.status()).json;
    expect(s).toMatchObject({ state: "pushed", link: { repoId: 4242, fullName: "octo/demo" }, tokenHeld: true, needsToken: false, head: saved[0].commit, pushedHead: saved[0].commit, pushedRef: "refs/heads/main", error: null });
    const hello = await g.req("GET", "/v1/hello");
    expect(hello.json.options.git).toEqual({ save: true, push: true });
  });

  // Spec: P.Queue.NoLoss (PR4b-1 C, status 5) — `pushed` and `error` are read from what PR4a's queue and log keep; `needsToken` is true while a commit waits on a good link with no token.
  it("reads pushed and error from the queue and the log of PR4a", async () => {
    await start();
    const A = "a".repeat(40);
    const C = "c".repeat(40);
    expect((await g.postToken(g.message({ expiresAt: iso(NOON + 30 * MIN) }))).status).toBe(204);
    // What the worker of PR4b-2 will write, written here by PR4a's own functions.
    B.appendPushLog(g.pushDir, { at: NOON + 1000, sha: A, outcome: "pushed", branch: "main", ms: 900, attempts: 1 });
    expect((await g.status()).json).toMatchObject({ state: "pushed", needsToken: false, pushed: { sha: A, ref: "refs/heads/main", at: iso(NOON + 1000), fallback: false }, pushedHead: A, pushedRef: "refs/heads/main", error: null });
    B.enqueuePush(g.pushDir, { repoId: 4242, fullName: "octo/demo", sha: C }, NOON + 2000);
    // A commit waits and a token is held: nothing to ask the page for. A commit that waits is "queued", whatever the log says of an older push.
    expect((await g.status()).json).toMatchObject({ state: "queued", tokenHeld: true, needsToken: false, error: null });
    B.appendPushLog(g.pushDir, { at: NOON + 3000, sha: C, outcome: "network", ms: 1200, attempts: 1 });
    B.markAttempt(g.pushDir, { sha: C, code: "network", nextAttemptAt: NOON + 5000 });
    B.appendPushLog(g.pushDir, { at: NOON + 6000, sha: C, outcome: "auth", ms: 300, attempts: 2 });
    B.markAttempt(g.pushDir, { sha: C, code: "auth", nextAttemptAt: NOON + 10000 });
    // Lines that are not rows of the log are passed over.
    fs.appendFileSync(path.join(g.pushDir, B.PUSH_LOG_FILE), 'not json\n{"at":"2026-12-06T12:00:09.000Z","sha":"zz","outcome":"pushed","branch":"main"}\n{"at":"soon","sha":"' + C + '","outcome":"auth"}\n');
    expect((await g.status()).json).toMatchObject({
      state: "retrying", tokenHeld: true, needsToken: false,
      pushed: { sha: A, ref: "refs/heads/main", at: iso(NOON + 1000), fallback: false },
      error: { reason: "auth", at: iso(NOON + 6000), attempts: 2, nextAttemptAt: iso(NOON + 10000) },
    });
    // The token's time is up: the commit still waits, so the page is to send a token.
    clock.t = NOON + 25 * MIN;
    expect((await g.status()).json).toMatchObject({ tokenHeld: false, needsToken: true });
    // A push that went to the day's sync branch is a fallback.
    B.appendPushLog(g.pushDir, { at: NOON + 26 * MIN, sha: C, outcome: "pushed", branch: "gilb/sync-2026-12-06", ms: 800, attempts: 3 });
    B.clearPushQueue(g.pushDir, C);
    expect((await g.status()).json).toMatchObject({ state: "pushed", needsToken: false, error: null, pushed: { sha: C, ref: "refs/heads/gilb/sync-2026-12-06", at: iso(NOON + 26 * MIN), fallback: true }, pushedHead: C, pushedRef: "refs/heads/gilb/sync-2026-12-06" });
  });
});

describe("the canary: the token is in memory and nowhere else", () => {
  // Spec: P.Sec.CredentialIsolation (PR4b-1 B3, test 6) — the token is in no file, log line, event or HTTP answer, on the accept path and on every refuse path.
  // MOCK: the fake page of this file (a guess, see its head). argv is not searched here because PR4b-1 starts no process with the token (the push child's argv is searched in gitPush.test.mjs).
  it("after accept and after every kind of refusal, the canary is in no HTTP answer, no log line, no event and no file", async () => {
    await start({ ticking: true });
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const CANARY = "gh" + "s_CANARY4B" + Array.from(crypto.randomBytes(24), (b) => alphabet[b % alphabet.length]).join("");
    expect(CANARY).toMatch(/^ghs_CANARY4B[A-Za-z0-9]{24}$/);
    // Every form the token could take in a file or a line: as it is, as base64, and as the Basic header a push will make of it.
    const needles = [CANARY, Buffer.from(CANARY).toString("base64"), Buffer.from(`x-access-token:${CANARY}`).toString("base64")];
    const holds = (text) => needles.some((n) => text.includes(n));
    const sent = [];
    const post = (body, headers = { "content-type": "application/json" }) => {
      const text = typeof body === "string" ? body : JSON.stringify(body);
      sent.push(text);
      return g.req("POST", "/v1/git/push/token", { body: text, headers });
    };
    const m = () => g.message({ token: CANARY });

    // --- accept ---
    expect((await post(m())).status).toBe(204);
    expect((await g.status()).json).toMatchObject({ state: "idle", tokenHeld: true });
    // --- refuse, one of each kind, each carrying the canary ---
    expect((await post({ ...m(), repo: { id: 9, fullName: "octo/other" } })).status).toBe(409);
    expect((await post({ ...m(), extra: CANARY })).status).toBe(400);
    expect((await post({ ...m(), token: `${CANARY}!` })).status).toBe(400);
    expect((await post({ ...m(), project: CANARY })).status).toBe(404);
    expect((await post({ ...m(), expiresAt: iso(clock.t) })).status).toBe(422);
    expect((await post({ ...m(), expiresAt: iso(clock.t + 24 * 60 * MIN) })).status).toBe(422);
    expect((await post({ ...m(), expiresAt: CANARY })).status).toBe(400);
    expect((await post({ ...m(), repo: { id: 4242, fullName: `octo/${CANARY}/x` } })).status).toBe(400);
    expect((await post(JSON.stringify(m()).slice(0, -1))).status).toBe(400);
    expect((await post(m(), { "content-type": "text/plain" })).status).toBe(415);
    expect((await post(JSON.stringify(m()) + " ".repeat(4096))).status).toBe(413);
    expect((await g.req("GET", `/v1/git/push/status?project=${CANARY}`)).status).toBe(404);
    expect((await g.postToken(m(), { secret: "" })).status).toBe(401);
    // --- a code turn in the linked project: its events, and what its save writes ---
    const turn = await g.turn([writes([{ p: "a.txt", c: "a" }]), "Wrote a"]);
    expect(ev(turn, "git_saved")).toHaveLength(1);
    expect((await g.status()).json.tokenHeld).toBe(true);
    await g.bridge.close();

    // Known answer for the search itself: it finds the canary where the canary is (the bodies this test sent), in each of its forms.
    expect(sent.length).toBe(12);
    expect(sent.every((s) => s.includes(CANARY))).toBe(true);
    for (const n of needles) expect(holds(`x ${n} y`)).toBe(true);
    const control = path.join(g.dir, "control.txt");
    fs.writeFileSync(control, `Authorization: Basic ${needles[2]}\n`);
    expect(holds(fs.readFileSync(control, "latin1"))).toBe(true);
    fs.rmSync(control);

    // 1. every HTTP answer: status, every header, the whole body.
    // 12 token posts, 3 status reads and the unpaired post (the turn's own stream is searched under 3).
    expect(g.answers.length).toBe(16);
    for (const a of g.answers) expect(holds(JSON.stringify([a.status, a.headers, a.text])), `answer ${a.status}`).toBe(false);
    // 2. every line the bridge logged.
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) expect(holds(l)).toBe(false);
    // 3. every event of the turn.
    expect(turn.events.length).toBeGreaterThan(0);
    expect(holds(JSON.stringify(turn.events))).toBe(false);
    // 4. every file under the test's folder: the bridge's state folder (pairings, the push folder with link.json, the private git folder), its work folder, and the code
    //    folder with the project's .git.
    const files = filesUnder(g.dir);
    expect(files).toContain(g.linkFile);
    expect(files.some((f) => f.startsWith(path.join(g.projPath, ".git") + path.sep))).toBe(true);
    let bytes = 0;
    for (const f of files) {
      const text = fs.readFileSync(f, "latin1");
      bytes += text.length;
      expect(holds(text), path.relative(g.dir, f)).toBe(false);
    }
    expect(bytes).toBeGreaterThan(0);
    // The coverage, for the hand-back (Kai-Zen.EvidenceRules.Zero: a zero says what was searched).
    console.log(`canary search (PR4b-1): 0 hits in ${files.length} files (${bytes} bytes), ${g.answers.length} HTTP answers, ${logs.length} log lines, ${turn.events.length} events; canary ${CANARY.slice(0, 12)}+24 random`);
  });
});
