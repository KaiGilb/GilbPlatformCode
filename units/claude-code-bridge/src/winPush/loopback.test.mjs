// @vitest-environment node
// Step.WinInProcessPush, PR5: the loopback suite of the in-process push (ACCEPT CHECK A): push accepted, non-ff to the fallback branch, 401, ng, unpack error, redirect refused, deadline,
// empty remote, size cap (one test at the limit, one just past it). It runs on macOS, Linux and Windows CI: `platform: "win32"` is NAMED to pushOnce, so the in-process path is the same on all three.
// LOOPBACK: servers on 127.0.0.1 port 0, git's own `git http-backend` (CGI) behind tests/gitPushHttpRemote.mjs; no other network, and it passes with the network off.
// What is REAL (git's own answer from the real http-backend): the advertisement, report-status, "unpack ..." and "ng ..." lines, the hook's text on side-band 2. What is a GUESS (wrapper behaviour,
// not measured on GitHub; Rule_Code_testing.RuleTestFakePlatform): 401 for a wrong token, 403, a redirect, the 413 status, and the words "pack exceeds maximum allowed size" and "GH001" in an answer.
// The "accepted", "non-ff", "empty remote" and "deadline" cases are in push.test.mjs (same fixture); this file holds the rest of the list, so the two files together are the A list.
import { afterEach, describe, expect, it, vi } from "vitest";
// A harness wait, not a Value: these tests run real git and git http-backend (many processes each), as the other real-process files of this unit do (closeGitSave, bgLong). At machine load 45 the 5 s default cut tests that pass alone; a real hang still fails.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as B from "../../bridge/bridge.mjs";
import { gitHttpBackendMissing, startMockGitHttpRemote } from "../../tests/gitPushHttpRemote.mjs";
import { holdsToken, makeFixture, TOKEN } from "../../tests/winPushFixture.mjs";
import { encodeUpdateCommand, ZERO_SHA } from "./wire.ts";

const open = [];
afterEach(async () => {
  for (const f of open.splice(0)) await f.close();
});
const fixture = async (o) => {
  const fx = await makeFixture(o);
  open.push(fx);
  return fx;
};
const pkt = (s) => Buffer.from(`${(Buffer.byteLength(s, "latin1") + 4).toString(16).padStart(4, "0")}${s}`, "latin1");
const FLUSH = Buffer.from("0000");
/** A side-band-64k receive-pack answer written by hand: band 1 holds the report-status lines, band 2 progress text, band 3 a fatal text. */
function answer({ report = [], progress = "", fatal = "" } = {}) {
  const inner = Buffer.concat([...report.map((l) => pkt(l)), FLUSH]).toString("latin1");
  return Buffer.concat([...(progress ? [pkt(`\x02${progress}`)] : []), ...(fatal ? [pkt(`\x03${fatal}`)] : []), ...(report.length ? [pkt(`\x01${inner}`)] : []), FLUSH]);
}
const post = (body, status = 200) => (q) => (q.method === "POST" ? { status, headers: { "content-type": "application/x-git-receive-pack-result" }, body } : undefined);
const REF = "refs/heads/main";

describe.skipIf(gitHttpBackendMissing())("401 and the other refusals of the server", () => {
  // Spec: Step.WinInProcessPush ACCEPT A (401) — a wrong token: class auth, no retry, one request, nothing packed or sent.
  it("a wrong token (the wrapper's 401, a GUESS of GitHub) is auth after one request, with no pack made", async () => {
    // Wrong reading: the 401 is read as "network" and retried, or the pack is made before the GET is known to pass.
    const fx = await fixture();
    fx.mock.setToken("not-the-token");
    const res = await fx.push(fx.commit("a.txt"));
    expect(res).toMatchObject({ pushed: false, code: "auth", retry: false, tries: 1 });
    expect(fx.mock.seen.map((r) => [r.method, r.status])).toEqual([["GET", 401]]);
    expect(fx.spawns).toHaveLength(0);
    expect(holdsToken(JSON.stringify(res))).toBe(false);
  });
  it("a 403 on the POST is auth too, and a 429 retries", async () => {
    const f403 = await fixture({ override: (q) => (q.method === "POST" ? { status: 403, body: "no" } : undefined) });
    expect(await f403.push(f403.commit("a.txt"))).toMatchObject({ pushed: false, code: "auth", retry: false });
    const f429 = await fixture({ override: (q) => (q.method === "POST" ? { status: 429, body: "slow down" } : undefined) });
    expect(await f429.push(f429.commit("a.txt"))).toMatchObject({ pushed: false, code: "rate-limited", retry: true });
  });
  // Spec: Step.WinInProcessPush ACCEPT A (redirect refused) — a 3xx is never followed; the class is unknown with the text "redirect refused"; the place it points to is never asked.
  it("a 302 on the GET ends the push as unknown, 'redirect refused', and the other server sees nothing", async () => {
    // Wrong reading: the redirect is followed (node's fetch default), carrying the token to the other host.
    const otherRoot = fs.mkdtempSync(path.join(os.tmpdir(), "winpush-other-"));
    const other = await startMockGitHttpRemote({ root: otherRoot, token: TOKEN });
    open.push({ close: async () => (await other.close(), fs.rmSync(otherRoot, { recursive: true, force: true })) });
    const fx = await fixture({ override: () => ({ status: 302, headers: { location: `${other.url}/octo/demo.git/info/refs?service=git-receive-pack` } }) });
    const res = await fx.push(fx.commit("a.txt"));
    expect(res).toMatchObject({ pushed: false, code: "unknown", retry: false, tries: 1 });
    expect(res.detail).toBe("redirect refused");
    expect(other.seen).toHaveLength(0);
    expect(fx.mock.seen).toHaveLength(1);
  });
});

describe.skipIf(gitHttpBackendMissing())("ng and unpack errors from the real http-backend", () => {
  // Spec: Step.WinInProcessPush ACCEPT A (ng) — a ref the server refuses (a pre-receive hook, git's own): class rejected with the server's reason and the hook's own words, no retry; the remote is unchanged.
  it("a hook that declines: rejected, with 'pre-receive hook declined' and the hook's text, and the remote has no ref", async () => {
    // Wrong reading: the ng line is read as ok because the unpack line said ok, or any ng is a network failure.
    const fx = await fixture();
    const hook = path.join(fx.bare, "hooks", "pre-receive");
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, "#!/bin/sh\necho 'declined by the test hook' >&2\nexit 1\n", { mode: 0o755 });
    const res = await fx.push(fx.commit("a.txt"));
    expect(res).toMatchObject({ pushed: false, code: "rejected", retry: false, tries: 1 });
    expect(res.detail).toContain("pre-receive hook declined");
    expect(res.detail).toContain("declined by the test hook");
    expect(fx.remoteBranches()).toEqual([]);
    expect(holdsToken(res.detail)).toBe(false);
  });
  // Spec: Step.WinInProcessPush ACCEPT A (unpack error) — the server cannot unpack the pack (a damaged pack sent through the wrapper): class rejected, the unpack words are in the detail; nothing lands.
  it("a damaged pack: the server's 'unpack' line is not ok, the answer is rejected and the remote has no ref", async () => {
    // Wrong reading: only the ng line is read, so an unpack failure that also lists ok for the ref is taken as success.
    const fx = await fixture({
      rewrite: (q) => {
        if (q.method !== "POST") return undefined;
        const at = q.body.indexOf("PACK");
        const bad = Buffer.from(q.body);
        for (let i = at + 12; i < bad.length - 20; i++) bad[i] = bad[i] ^ 0xff;
        return bad;
      },
    });
    const res = await fx.push(fx.commit("a.txt"));
    expect(res).toMatchObject({ pushed: false, code: "rejected", retry: false });
    // REAL words of git 2.50.1 (Apple Git-155) on a damaged pack, recorded 2026-12-15: "unpack unpack-objects abnormal exit".
    expect(res.detail).toBe("The server could not unpack the push: unpack-objects abnormal exit");
    expect(fx.remoteBranches()).toEqual([]);
  });
});

describe.skipIf(gitHttpBackendMissing())("too-large: the server's answers and the local cap", () => {
  // Spec: Step.WinInProcessPush R3 — a 413, an ng reason or a side-band text "pack exceeds maximum allowed size", or the bridge's classifier text, gives too-large; any other ng is rejected.
  it("413, the pack-size words in an ng reason, in side-band 2 and in a fatal band 3 are too-large; a plain ng reason is rejected", async () => {
    // Wrong reading: a second, narrower classifier for the pack-size words, or every ng is too-large.
    const cases = [
      ["413", { status: 413, body: "too big" }, "too-large"],
      ["ng reason", { status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: answer({ report: ["unpack ok\n", `ng ${REF} pack exceeds maximum allowed size\n`] }) }, "too-large"],
      ["band 2", { status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: answer({ progress: "remote: error: pack exceeds maximum allowed size\n", report: ["unpack ok\n", `ng ${REF} pre-receive hook declined\n`] }) }, "too-large"],
      ["band 3", { status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: answer({ fatal: "fatal: pack exceeds maximum allowed size\n" }) }, "too-large"],
      ["unpack words", { status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: answer({ report: ["unpack pack exceeds maximum allowed size\n", `ng ${REF} unpacker error\n`] }) }, "too-large"],
      ["GH001 (the git path's own row)", { status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: answer({ progress: "remote: error: GH001: Large files detected.\n", report: ["unpack ok\n", `ng ${REF} pre-receive hook declined\n`] }) }, "too-large"],
      ["plain ng", { status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: answer({ report: ["unpack ok\n", `ng ${REF} protected branch\n`] }) }, "rejected"],
      ["fatal text of another kind", { status: 200, headers: { "content-type": "application/x-git-receive-pack-result" }, body: answer({ fatal: "fatal: the disk is full\n" }) }, "unknown"],
    ];
    // One remote and one commit; only the POST answer changes from case to case.
    let current;
    const fx = await fixture({ override: (q) => (q.method === "POST" ? current : undefined) });
    const sha = fx.commit("a.txt");
    for (const [name, reply, code] of cases) {
      current = reply;
      const res = await fx.push(sha);
      expect([name, res.pushed, res.code, res.retry]).toEqual([name, false, code, false]);
    }
  });
  it("an answer that is not git's (HTML with status 200) is unknown and names the content type", async () => {
    const fx = await fixture({ override: (q) => (q.method === "POST" ? { status: 200, headers: { "content-type": "text/html" }, body: "<html></html>" } : undefined) });
    const res = await fx.push(fx.commit("a.txt"));
    expect(res).toMatchObject({ pushed: false, code: "unknown", retry: false });
    expect(res.detail).toContain("content-type");
  });
  // Spec: Step.WinInProcessPush ACCEPT A (size cap) — PUSH_MAX_PACK_BYTES is injectable; a pack of exactly the cap is pushed, one byte past it is too-large and NOTHING is sent (the server saw no POST), and no file is left.
  it("a pack of exactly the cap is pushed; with the cap one byte lower the push is too-large, no POST is sent and no temp folder is left", async () => {
    // Wrong reading: the cap is tested after the POST, or counts the whole request (command and flush included) against the pack's cap.
    const fx = await fixture();
    const sha = fx.commit("a.txt");
    const agent = `gilb-claude-code-bridge/${B.BRIDGE_BUILD}`;
    expect(await fx.push(sha)).toMatchObject({ pushed: true, branch: "main" });
    const head = encodeUpdateCommand({ oldSha: ZERO_SHA, newSha: sha, ref: REF, agent }).length;
    const post1 = fx.mock.seen.find((r) => r.method === "POST");
    const packBytes = post1.bodyLength - head;
    expect(packBytes).toBeGreaterThan(100);
    // The same commit again, to an empty remote: at the cap it goes, one byte lower it does not.
    fx.resetRemote();
    fx.mock.seen.length = 0;
    expect(await fx.push(sha, { winPush: { maxPackBytes: packBytes } })).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.remoteRef("main")).toBe(sha);
    fx.resetRemote();
    fx.mock.seen.length = 0;
    const past = await fx.push(sha, { winPush: { maxPackBytes: packBytes - 1 } });
    expect(past).toMatchObject({ pushed: false, code: "too-large", retry: false, tries: 1 });
    expect(fx.mock.seen.map((r) => r.method)).toEqual(["GET"]);
    expect(fx.remoteBranches()).toEqual([]);
    const left = fs.existsSync(fx.priv) ? fs.readdirSync(fx.priv, { recursive: true }).filter((n) => /spool-/.test(String(n))) : [];
    expect(left).toEqual([]);
  });
});
