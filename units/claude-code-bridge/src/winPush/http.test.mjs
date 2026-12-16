// @vitest-environment node
// Step.WinInProcessPush, PR2: the http client of the in-process push, against git's own `git http-backend` (CGI) served by tests/gitPushHttpRemote.mjs.
// LOOPBACK: every server here listens on 127.0.0.1, port 0 (the system chooses). No other network. It still passes with the network off.
// What is REAL: the advertisement and the receive-pack answer of the real http-backend (git of this run). What is a GUESS (wrapper behaviour, Rule_Code_testing.RuleTestFakePlatform):
// that GitHub answers 401/403 for a wrong token, 404 for an unknown repo, 413 for a too-large push, 429 for a rate limit, 3xx for a moved repo, an HTML page for a missing login;
// the wrapper answers those on purpose. They are NOT measured on GitHub. The CONNECT proxy is a loopback server of this file, a GUESS of what a corporate proxy does.
// TLS through a tunnel is not run here (an own certificate would be needed); that no certificate check is switched off is tested on the SOURCE text.
import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { gitHttpBackendMissing, startMockGitHttpRemote } from "../../tests/gitPushHttpRemote.mjs";
import { plainGit } from "../gitTestKit.mjs";
import { removeTestDir } from "../testTeardown.mjs";
import { ADVERT_MAX_BYTES, getAdvertisement, postReceivePack, RESULT_MAX_BYTES } from "./http.ts";
import { WinPushFail } from "./fail.ts";
import { encodeUpdateCommand, parseReportStatus, parseSideBand, WinPushWireError, ZERO_SHA } from "./wire.ts";

const describeBackend = gitHttpBackendMissing() ? describe.skip.bind(describe) : describe;
// Built at run time, so this file holds no literal that looks like a real GitHub token.
const TOKEN = `gh${"s_"}${crypto.randomBytes(12).toString("hex")}`;
const AUTH = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`;
const dirs = [];
const servers = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close().catch(() => {});
  for (const d of dirs.splice(0)) await removeTestDir(d).catch(() => {});
});
const tmp = (p) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), p)));
  dirs.push(d);
  return d;
};
const pkt = (s) => Buffer.from(`${(Buffer.byteLength(s) + 4).toString(16).padStart(4, "0")}${s}`);
const holdsToken = (text) => [TOKEN, Buffer.from(TOKEN).toString("base64"), Buffer.from(`x-access-token:${TOKEN}`).toString("base64")].some((f) => text.includes(f));
const rejection = async (p) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
};

/** A bare repo octo/demo.git behind the wrapper; `override` makes the wrapper answer by itself. */
async function remote(override) {
  const root = tmp("winpush-http-");
  const bare = path.join(root, "octo", "demo.git");
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  plainGit(bare, ["config", "http.receivepack", "true"]);
  const mock = await startMockGitHttpRemote({ root, token: TOKEN, ...(override ? { override } : {}) });
  servers.push(mock);
  return { root, bare, mock, ctx: (extra = {}) => ({ baseUrl: `${mock.url}/octo/demo.git`, authorization: AUTH, signal: new AbortController().signal, ...extra }) };
}

describeBackend("getAdvertisement (info/refs) against the real http-backend", () => {
  // Spec: Step.WinInProcessPush — GET <url>/info/refs?service=git-receive-pack with the Authorization header set in Node; the answer is parsed.
  it("reads an empty remote as no refs, and sends exactly the Basic header and no other login", async () => {
    // Wrong reading: the empty remote's "capabilities^{}" line is an error, or the header is sent only after a 401 (git's way).
    const r = await remote();
    const a = await getAdvertisement(r.ctx());
    expect(a.refs.size).toBe(0);
    expect(a.capabilities).toEqual(expect.arrayContaining(["report-status", "side-band-64k"]));
    expect(r.mock.seen).toHaveLength(1);
    expect(r.mock.seen[0]).toMatchObject({ method: "GET", url: "/octo/demo.git/info/refs?service=git-receive-pack", authorization: AUTH, status: 200 });
  });
  it("reads the branches of a remote that has one", async () => {
    const r = await remote();
    const src = tmp("winpush-src-");
    plainGit(src, ["init", "-q", "-b", "main"]);
    plainGit(src, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "m"]);
    plainGit(src, ["push", "-q", r.bare, "HEAD:refs/heads/main"]);
    const sha = plainGit(src, ["rev-parse", "HEAD"]).trim();
    expect([...(await getAdvertisement(r.ctx())).refs]).toEqual([["refs/heads/main", sha]]);
  });
  // Spec: Step.WinInProcessPush — outcomes: 401/403 auth, 404 link-broken, 413 too-large, 429 rate-limited (retry), 5xx network (retry), anything else unknown; no error text holds the token.
  it("maps a wrong token (401, the wrapper's own rule), 403, 404, 413, 429, 500 and 418 to the classes, and no error holds the token", async () => {
    // Wrong reading: any non-200 is "network", or the status class is read from the body text.
    const wrong = await remote();
    wrong.mock.setToken("someone-elses-token");
    const e401 = await rejection(getAdvertisement(wrong.ctx()));
    expect([e401.code, e401.retry]).toEqual(["auth", false]);
    const answer = { status: 200 };
    const r = await remote(() => ({ status: answer.status, body: "x" }));
    const got = {};
    for (const status of [403, 404, 413, 429, 500, 503, 418]) {
      answer.status = status;
      const e = await rejection(getAdvertisement(r.ctx()));
      expect(e).toBeInstanceOf(WinPushFail);
      expect(holdsToken(`${e.message} ${JSON.stringify(e)} ${e.stack}`)).toBe(false);
      got[status] = [e.code, e.retry];
    }
    expect(got).toEqual({ 403: ["auth", false], 404: ["link-broken", false], 413: ["too-large", false], 429: ["rate-limited", true], 500: ["network", true], 503: ["network", true], 418: ["unknown", false] });
  });
  // Spec: Step.WinInProcessPush — a redirect is refused and never followed (the class git gives it is none, so: unknown, "redirect refused").
  it("refuses a 301, 302, 307 and 308 and does not ask the place it points to", async () => {
    // Wrong reading: node's default of following the Location, which would send the token to the other place.
    const other = await startMockGitHttpRemote({ root: tmp("winpush-other-"), token: TOKEN });
    servers.push(other);
    for (const status of [301, 302, 307, 308]) {
      const r = await remote(() => ({ status, headers: { location: `${other.url}/octo/demo.git/info/refs?service=git-receive-pack` } }));
      const e = await rejection(getAdvertisement(r.ctx()));
      expect([e.code, e.retry, e.message]).toEqual(["unknown", false, "redirect refused"]);
      expect(r.mock.seen).toHaveLength(1);
    }
    expect(other.seen).toHaveLength(0);
  });
  // Spec: Step.WinInProcessPush — info/refs must be git's advertisement: a login page with status 200 fails loud and names the field.
  it("fails with the field content-type for an HTML page answered with 200", async () => {
    const r = await remote(() => ({ status: 200, headers: { "content-type": "text/html" }, body: "<html>sign in</html>" }));
    const e = await rejection(getAdvertisement(r.ctx()));
    expect(e).toBeInstanceOf(WinPushWireError);
    expect(e.field).toBe("content-type");
  });
  // Spec: Step.WinInProcessPush — the info/refs answer is read up to a cap (16 MB by the brief, an assumption): one test at the cap and one a byte past it.
  it("reads an answer of exactly the cap and refuses one byte more", async () => {
    // Wrong reading: the cap is checked after the whole body is in memory, or counts the first chunk only.
    const probe = await remote();
    const exact = Buffer.from(await (await fetch(`${probe.mock.url}/octo/demo.git/info/refs?service=git-receive-pack`, { headers: { authorization: AUTH } })).arrayBuffer()).length;
    expect(exact).toBeGreaterThan(50);
    expect((await getAdvertisement(probe.ctx(), exact)).refs.size).toBe(0);
    const e = await rejection(getAdvertisement(probe.ctx(), exact - 1));
    expect([e.code, e.retry]).toEqual(["unknown", false]);
    expect(ADVERT_MAX_BYTES).toBe(16 * 1024 * 1024);
    // A body that grows past the cap in many chunks is stopped too.
    const big = await remote(() => ({ status: 200, headers: { "content-type": "application/x-git-receive-pack-advertisement" }, body: Buffer.alloc(200_000, 0x61) }));
    expect((await rejection(getAdvertisement(big.ctx(), 100_000))).message).toContain("longer than 100000");
  });
});

describeBackend("postReceivePack against the real http-backend", () => {
  /** A project with one commit, the real pack of it (git pack-objects, LF input), and the command for a new branch. */
  function pushFixture(ref = "refs/heads/main") {
    const src = tmp("winpush-src-");
    plainGit(src, ["init", "-q", "-b", "main"]);
    fs.writeFileSync(path.join(src, "a.txt"), "hello\n");
    plainGit(src, ["add", "a.txt"]);
    plainGit(src, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", "m"]);
    const sha = plainGit(src, ["rev-parse", "HEAD"]).trim();
    const pack = execFileSync("git", ["pack-objects", "--stdout", "--revs", "-q"], { cwd: src, input: `${sha}\n`, env: { PATH: process.env.PATH } });
    const file = path.join(tmp("winpush-pack-"), "p.pack");
    fs.writeFileSync(file, pack);
    return { sha, head: encodeUpdateCommand({ oldSha: ZERO_SHA, newSha: sha, ref, agent: "test/1" }), file: { path: file, size: pack.length } };
  }
  // Spec: Step.WinInProcessPush — POST /git-receive-pack with the command, a flush and the pack; the report-status says ok and the branch is on the remote.
  it("pushes a new branch: report-status is unpack ok and ok for the ref, and the remote holds the commit", async () => {
    // Wrong reading: the body is sent without a Content-Length (chunked), or the pack is sent before the command.
    const r = await remote();
    const f = pushFixture();
    const body = await postReceivePack(r.ctx(), { head: f.head, file: f.file });
    const side = parseSideBand(body);
    expect(side.fatal).toBeUndefined();
    expect(parseReportStatus(side.data)).toEqual({ unpack: "ok", refs: [{ ref: "refs/heads/main", ok: true }] });
    expect(plainGit(r.bare, ["rev-parse", "refs/heads/main"]).trim()).toBe(f.sha);
    expect(r.mock.seen[0]).toMatchObject({ method: "POST", url: "/octo/demo.git/git-receive-pack", authorization: AUTH, contentType: "application/x-git-receive-pack-request", contentLength: String(f.head.length + f.file.size), bodyLength: f.head.length + f.file.size });
  });
  it("sends the command alone when there is no pack file", async () => {
    const r = await remote(() => ({ status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: "0000" }));
    expect(await postReceivePack(r.ctx(), { head: Buffer.from("abc") })).toEqual(Buffer.from("0000"));
    expect(r.mock.seen[0]).toMatchObject({ contentLength: "3", bodyLength: 3 });
  });
  it("fails with the field content-type for a result that is not git's, and with a class for a wrong token", async () => {
    const html = await remote(() => ({ status: 200, headers: { "content-type": "text/html" }, body: "<html></html>" }));
    expect((await rejection(postReceivePack(html.ctx(), { head: Buffer.from("x") }))).field).toBe("content-type");
    const wrong = await remote();
    wrong.mock.setToken("x");
    expect((await rejection(postReceivePack(wrong.ctx(), { head: Buffer.from("x") }))).code).toBe("auth");
  });
  // Spec: Step.WinInProcessPush — the receive-pack answer is read up to a cap (1 MB, the brief's assumption): at the cap it is read, one byte past it fails.
  it("reads a result of exactly the cap and refuses one byte more", async () => {
    // Wrong reading: the cap of the advertisement (16 MB) is used for the result.
    const mk = (n) => remote(() => ({ status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: Buffer.alloc(n, 0x30) }));
    const at = await mk(1000);
    expect((await postReceivePack(at.ctx(), { head: Buffer.from("x") }, 1000)).length).toBe(1000);
    const past = await mk(1001);
    expect([(await rejection(postReceivePack(past.ctx(), { head: Buffer.from("x") }, 1000))).code]).toEqual(["unknown"]);
    expect(RESULT_MAX_BYTES).toBe(1024 * 1024);
  });
  it("maps a 413 on the POST to too-large", async () => {
    const r = await remote((q) => (q.method === "POST" ? { status: 413, body: "too big" } : undefined));
    const e = await rejection(postReceivePack(r.ctx(), { head: Buffer.from("x") }));
    expect([e.code, e.retry]).toEqual(["too-large", false]);
  });
});

describeBackend("the time limit (a stalling server; the abort is fired by the test, not by the clock)", () => {
  // Spec: Step.WinInProcessPush — one signal from the deadline ends the GET and the POST: the request and the socket are closed. GUESS: the stall is the wrapper's, not a measured GitHub behaviour.
  it("an abort while the server holds the GET ends it as stopped, and the server sees the connection close", async () => {
    // Wrong reading: the signal is only checked before the request starts, so a stalled server holds the push for ever.
    const r = await remote(() => "stall");
    const ac = new AbortController();
    const p = rejection(getAdvertisement(r.ctx({ signal: ac.signal })));
    await waitFor(() => r.mock.seen.length === 1);
    ac.abort();
    const e = await p;
    expect([e.code, e.retry, e.stopped]).toEqual(["network", true, true]);
    // The socket was closed from our side: the wrapper's own request sees its connection end.
    await waitFor(() => r.mock.seen[0].closed === true);
  });
  it("an abort while the server holds the POST ends it as stopped", async () => {
    const r = await remote((q) => (q.method === "POST" ? "stall" : undefined));
    const ac = new AbortController();
    const p = rejection(postReceivePack(r.ctx({ signal: ac.signal }), { head: Buffer.from("x") }));
    await waitFor(() => r.mock.seen.length === 1);
    ac.abort();
    expect((await p).stopped).toBe(true);
  });
  it("a signal that is already aborted sends nothing", async () => {
    const r = await remote();
    const ac = new AbortController();
    ac.abort();
    expect((await rejection(getAdvertisement(r.ctx({ signal: ac.signal })))).stopped).toBe(true);
    expect(r.mock.seen).toHaveLength(0);
  });
});

/** A tcp server on 127.0.0.1 whose open sockets are all destroyed when it closes (a stalled one would hold close() for ever). */
async function tcpServer(onSocket) {
  const open = new Set();
  const server = net.createServer((sock) => {
    open.add(sock);
    sock.on("close", () => open.delete(sock));
    sock.on("error", () => {});
    onSocket(sock);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const t = { port: server.address().port, close: () => new Promise((r) => (server.close(() => r()), open.forEach((s) => s.destroy()))) };
  servers.push(t);
  return t;
}

/** Waits (real, short polls) until `cond` is true; fails after 10 s. */
async function waitFor(cond) {
  const end = Date.now() + 10_000;
  while (!cond()) {
    if (Date.now() > end) throw new Error("waitFor: the condition did not come true");
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("the address rule and TLS", () => {
  // Spec: Step.WinInProcessPush — the module takes the base URL as an argument and accepts http only for 127.0.0.1 and ::1; every other host must be https; no login, query or fragment.
  it("refuses http to any other host, a login, a query, a fragment, a file: URL and text that is not a URL, before any request", async () => {
    // Wrong reading: "localhost" or a private address counts as loopback, or http is accepted for any port.
    const sig = new AbortController().signal;
    for (const baseUrl of ["http://example.com/o/r.git", "http://localhost:1/o/r.git", "http://10.0.0.1/o/r.git", "ftp://example.com/o/r.git", "file:///tmp/x", "https://u:p@example.com/o/r.git", "https://example.com/o/r.git?x=1", "https://example.com/o/r.git#f", "not a url", ""]) {
      const e = await rejection(getAdvertisement({ baseUrl, authorization: AUTH, signal: sig }));
      expect([baseUrl, e.code, e.retry]).toEqual([baseUrl, "unknown", false]);
      expect(holdsToken(e.message)).toBe(false);
    }
  });
  it("an address nothing listens on is a network failure that retries, with the error code only", async () => {
    // A port that was open a moment ago and is closed now (no name lookup, no network beyond this computer).
    const closed = await tcpServer(() => {});
    const port = closed.port;
    await closed.close();
    const e = await rejection(getAdvertisement({ baseUrl: `http://127.0.0.1:${port}/o/r.git`, authorization: AUTH, signal: AbortSignal.timeout(20000) }));
    expect([e.code, e.retry, e.message]).toEqual(["network", true, "The server could not be reached (ECONNREFUSED)."]);
  });
  // Spec: Step.WinInProcessPush — TLS is never off: rejectUnauthorized is only ever true, on the direct request and through the proxy tunnel, so NODE_TLS_REJECT_UNAUTHORIZED=0 in the bridge's environment cannot turn it off.
  it("the source of the module sets rejectUnauthorized: true on both TLS paths and never false", () => {
    // Wrong reading: leaving the option out is enough (Node then takes NODE_TLS_REJECT_UNAUTHORIZED from the bridge's environment).
    const dir = path.dirname(fileURLToPath(import.meta.url));
    let trues = 0;
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
      const text = fs.readFileSync(path.join(dir, f), "utf8");
      expect(text, f).not.toMatch(/rejectUnauthorized:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*[=!]|checkServerIdentity/);
      trues += (text.match(/rejectUnauthorized: true/g) ?? []).length;
    }
    expect(trues).toBe(2);
  });
  // Spec: Step.WinInProcessPush — the token goes to github.com only: the module pins the host itself, not only its caller.
  it("an https address on any host but github.com is refused before any request", async () => {
    // Wrong reading: any https host is fine because pushRemoteUrl already pins github.com.
    for (const baseUrl of ["https://example.com/o/r.git", "https://github.com.example.com/o/r.git", "https://api.github.com/o/r.git"]) {
      const e = await rejection(getAdvertisement({ baseUrl, authorization: AUTH, signal: AbortSignal.timeout(20000) }));
      expect([e.code, e.retry, e.message], baseUrl).toEqual(["unknown", false, "The push address is not on github.com, so nothing was pushed."]);
    }
  });
});

describeBackend("the proxy: a CONNECT tunnel (a loopback proxy of this file, a GUESS of a real proxy)", () => {
  /** A CONNECT proxy: records each request head, answers `status` (or opens the tunnel to the asked host and port when 200). */
  async function proxyServer(status = 200) {
    const heads = [];
    const server = await tcpServer((sock) => {
      let buf = Buffer.alloc(0);
      sock.on("data", function onData(c) {
        buf = Buffer.concat([buf, c]);
        const at = buf.indexOf("\r\n\r\n");
        if (at < 0) return;
        sock.off("data", onData);
        const head = buf.subarray(0, at).toString("latin1");
        heads.push(head);
        const m = /^CONNECT (\S+):(\d+) HTTP/.exec(head);
        if (status !== 200 || !m) return void sock.end(`HTTP/1.1 ${status} no\r\n\r\n`);
        const up = net.connect({ host: m[1], port: Number(m[2]) }, () => {
          sock.write("HTTP/1.1 200 Connection established\r\n\r\n");
          up.pipe(sock);
          sock.pipe(up);
        });
        up.on("error", () => sock.destroy());
        sock.on("close", () => up.destroy());
      });
    });
    return { heads, url: (login = "") => `http://${login}127.0.0.1:${server.port}` };
  }
  // Spec: Step.WinInProcessPush — proxy only from the settings the bridge read (PUSH_PROXY_NAMES): the request goes through a CONNECT tunnel to the target host and port.
  it("goes through the proxy with CONNECT <host>:<port> and the header Proxy-Authorization from the proxy URL's login", async () => {
    // Wrong reading: the request is sent to the proxy as an absolute-URI GET, or the proxy's login is dropped.
    const r = await remote();
    const proxy = await proxyServer();
    const a = await getAdvertisement(r.ctx({ proxy: { HTTPS_PROXY: proxy.url("pu:p%40ss@") } }));
    expect(a.refs.size).toBe(0);
    expect(proxy.heads).toHaveLength(1);
    const port = new URL(r.mock.url).port;
    expect(proxy.heads[0]).toContain(`CONNECT 127.0.0.1:${port} HTTP/1.1`);
    expect(proxy.heads[0]).toContain(`Proxy-Authorization: Basic ${Buffer.from("pu:p@ss").toString("base64")}`);
    // The target sees the token header once, and the proxy's request head never held it.
    expect(r.mock.seen).toHaveLength(1);
    expect(proxy.heads.join("")).not.toContain(Buffer.from(`x-access-token:${TOKEN}`).toString("base64"));
  });
  it("lowercase https_proxy is read, and NO_PROXY naming the host sends the request direct", async () => {
    const r = await remote();
    const proxy = await proxyServer();
    await getAdvertisement(r.ctx({ proxy: { https_proxy: proxy.url() } }));
    expect(proxy.heads).toHaveLength(1);
    await getAdvertisement(r.ctx({ proxy: { https_proxy: proxy.url(), NO_PROXY: "example.com, 127.0.0.1" } }));
    expect(proxy.heads).toHaveLength(1);
    await getAdvertisement(r.ctx({ proxy: { https_proxy: proxy.url(), no_proxy: "*" } }));
    expect(proxy.heads).toHaveLength(1);
    expect(r.mock.seen).toHaveLength(3);
    // A NO_PROXY of other hosts leaves the proxy in use.
    await getAdvertisement(r.ctx({ proxy: { https_proxy: proxy.url(), no_proxy: "example.com,.invalid" } }));
    expect(proxy.heads).toHaveLength(2);
  });
  // Spec: Step.WinInProcessPush — a proxy URL may hold a password: it is never in an error or a log.
  it("a refusing proxy (407, 502), an unreachable proxy and a bad proxy setting fail with classes, and no text holds the proxy's password, host or the token", async () => {
    const r = await remote();
    const secret = "pr0xy-secret";
    for (const [status, code, retry] of [[407, "unknown", false], [502, "network", true], [403, "unknown", false]]) {
      const proxy = await proxyServer(status);
      const e = await rejection(getAdvertisement(r.ctx({ proxy: { HTTPS_PROXY: proxy.url(`u:${secret}@`) } })));
      expect([e.code, e.retry]).toEqual([code, retry]);
      expect(`${e.message}${JSON.stringify(e)}${e.stack}`).not.toContain(secret);
      expect(e.message).toContain(String(status));
    }
    const dead = await rejection(getAdvertisement(r.ctx({ proxy: { HTTPS_PROXY: `http://u:${secret}@127.0.0.1:1` } })));
    expect([dead.code, dead.retry]).toEqual(["network", true]);
    expect(`${dead.message}${dead.stack}`).not.toContain(secret);
    for (const bad of [`https://u:${secret}@127.0.0.1:1`, `socks5://u:${secret}@127.0.0.1:1`, `http://u:${secret}@:`]) {
      const e = await rejection(getAdvertisement(r.ctx({ proxy: { HTTPS_PROXY: bad } })));
      expect([e.code, e.retry]).toEqual(["unknown", false]);
      expect(`${e.message}${e.stack}`).not.toContain(secret);
    }
    expect(r.mock.seen).toHaveLength(0);
  });
  it("an abort while the proxy holds the tunnel ends it as stopped", async () => {
    const hold = await tcpServer(() => {});
    const ac = new AbortController();
    const r = await remote();
    const p = rejection(getAdvertisement(r.ctx({ signal: ac.signal, proxy: { HTTPS_PROXY: `http://127.0.0.1:${hold.port}` } })));
    await new Promise((res) => setTimeout(res, 50));
    ac.abort();
    expect((await p).stopped).toBe(true);
  });
});
