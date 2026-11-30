// @vitest-environment node
// bridge.sign through the running bridge (0.4.3, batch 3, S5). REAL: the bridge, its HTTP routes, its MCP tools, the key file checks. In the first group the signing
// modules' effects are stand-ins (MOCK, platform-neutral; the key file checks are real so those run off Windows). In the last group, on macOS, EVERYTHING is real
// but the two remotes (local bare repositories standing in for the app and for GilbPlatformCode, with a vendored package made in the test) and a throwaway key pinned as
// an update key: request, card, approve, challenge, confirm, signature that the bridge's own verifier accepts. Nothing leaves this computer; no real key is touched.
// Spec: B23 relay pairing refused; B20 the click opens a challenge, the page confirms; a chat tool can never approve or confirm; ship.backend stays one click.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, verifyUpdateManifest } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { makeOpenSshKey } from "./shipKeyFixture.mjs";
import { makeWorld, injectOf, expectedBytes, liveFetch, sha256Hex } from "./signFixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const GOOD = "https://app.example.test";
const RELAY = "http://127.0.0.1:5173";
const CANNOT = "this computer cannot sign; ask Kai";
const BRANCH = "vendor/bridge-0-4-3";
const SHA = "c".repeat(40);
const posix = process.platform !== "win32";
const mac = process.platform === "darwin";
const SHA256 = "abcdef0123456789".repeat(4);

let dir, home, stateDir, ws, logFile;
const bridges = [];
function world() {
  if (dir) return;
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "signbook-b-")));
  home = path.join(dir, "home");
  stateDir = path.join(home, ".gilb-claude-code-bridge");
  fs.mkdirSync(stateDir, { recursive: true });
  ws = path.join(home, "MyCode");
  fs.mkdirSync(path.join(ws, "p1"), { recursive: true });
  ws = fs.realpathSync.native(ws);
  logFile = path.join(dir, "claude.log");
}
// The tests name their own key path: none of them may look at the real home's key (the bridge's default, see signKeyPath.test.mjs).
const signKey = () => path.join(stateDir, "sign", "bridge-update-ed25519.pem");
function putSignKey(pem, mode = 0o600) {
  fs.mkdirSync(path.dirname(signKey()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(signKey(), pem, { mode });
  fs.chmodSync(signKey(), mode);
}
const FAKE_SERVED = { sha256: SHA256, size: 100, version: "0.4.3" };
/** MOCK effects of the signing modules: platform neutral, no git, no child, no key reads; signNow keeps the real order (recompute, then the "key"). */
function mockOps(rec = { signs: 0 }) {
  return {
    rec,
    signKindOffered: () => ({ offered: true }),
    async prepareSigning() { return { ok: true, served: FAKE_SERVED, release: { platformCommit: "d".repeat(40), files: 54 }, mainVersion: "0.4.1", liveVersion: "0.4.2" }; },
    async recomputeFresh() { return { ok: true, served: FAKE_SERVED, mainVersion: "0.4.1", liveVersion: "0.4.2" }; },
    async signNow(a) { rec.signs++; const again = await a.recompute(); if (!again.ok) return again; return { ok: true, record: { version: "0.4.3", sha256: SHA256, size: 100, signedAt: "2026-11-29T00:00:00Z", keyId: "bu1", signature: "s".repeat(88) } }; },
  };
}
const PIN = { id: "bu1", key: "A".repeat(43) + "=" };
async function start({ opts = {} } = {}) {
  world();
  const b = createBridge({
    port: 0, claudeBin: FAKE, allowedOrigins: [GOOD, RELAY], workDir: path.join(dir, "work"), home, workspace: ws, stateDir, codePlatform: "darwin",
    codeEnvExtraPrefixes: ["FAKE_"], env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, sandboxWritableAreas: [], shipOrigin: GOOD, shipProjects: ["p1"], signProjects: ["p1"],
    signKeyPath: signKey(), updateDeps: { keys: [PIN], origin: GOOD }, signRemote: "https://repo.example.test/app.git", signPlatformRemote: "https://platform.example.test/code.git", signGitPath: "/usr/bin/git", signLiveUrl: "https://live.example.test/sig.json", ...opts,
  });
  bridges.push(b);
  await b.start();
  return { bridge: b, base: `http://127.0.0.1:${b.port}` };
}
async function pairAt(b, origin) {
  const res = await fetch(`${b.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify({ code: b.bridge.pairingCode }) });
  return { secret: (await res.json()).secret, origin, base: b.base };
}
afterEach(async () => { for (const b of bridges.splice(0)) await b.close(); if (dir) await removeTestDir(dir); dir = undefined; });
const hdr = (c) => ({ "content-type": "application/json", ...(c.secret ? { "x-bridge-secret": c.secret } : {}), ...(c.origin ? { origin: c.origin } : {}) });
async function post(c, route, body = {}) { const res = await fetch(`${c.base}${route}`, { method: "POST", headers: hdr(c), body: JSON.stringify(body) }); return { status: res.status, json: await res.json().catch(() => null) }; }
const rows = (event) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
async function turn(c, prompt, project = "p1") {
  const res = await fetch(`${c.base}/v1/turn`, { method: "POST", headers: hdr(c), body: JSON.stringify({ system: "You are the agent.", prompt, mode: "code", project }) });
  return { status: res.status, text: await res.text() };
}
const REQ = (...calls) => `REQACT:${JSON.stringify(calls)}`;
const ASK = (args = { branch: BRANCH, sha: SHA, version: "0.4.3" }) => ({ tool: "request_action", arguments: { kind: "bridge.sign", args } });
const replyOf = (r) => r.reply?.content?.[0]?.text ?? JSON.stringify(r.reply);
const wait = async (fn, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error("timed out"); };
async function askAndCard(c, args) {
  const n = rows("reqact").length;
  await turn(c, REQ(ASK(args)));
  const reply = JSON.parse(replyOf(rows("reqact")[n]));
  const card = await wait(async () => (await post(c, "/v1/actions/requests")).json.requests.find((x) => x.card.requestId === reply.requestId));
  return card.card;
}
const kindsOfLastTurn = () => JSON.stringify(rows("reqactTools").at(-1)?.tools.find((t) => t.name === "request_action")?.inputSchema ?? {});

describe.skipIf(!posix)("bridge.sign through the bridge, effects MOCK", () => {
  describe("the kind is offered only with a usable key file", () => {
    // Spec: S5 — no key, a loose key, a link: the kind is not listed and a request gets exactly the one sentence
    it.each([
      ["no key", () => {}],
      ["mode 0644", () => putSignKey("x".repeat(100), 0o644)],
      ["an empty file", () => putSignKey("", 0o600)],
      ["a symlink", () => { fs.mkdirSync(path.dirname(signKey()), { recursive: true }); fs.writeFileSync(path.join(dir, "real"), "x".repeat(100), { mode: 0o600 }); fs.symlinkSync(path.join(dir, "real"), signKey()); }],
    ])("%s: not listed, refused with the one sentence, nothing prepared", async (_n, setup) => {
      world(); setup();
      const m = mockOps();
      const a = await start({ opts: { signOps: m } });
      const c = await pairAt(a, GOOD);
      await turn(c, REQ(ASK(), ASK()));
      expect(kindsOfLastTurn()).not.toContain("bridge.sign");
      expect(rows("reqact").map(replyOf)).toEqual([CANNOT, CANNOT]);
      expect((await post(c, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) })).status).not.toBe(202); // not a sign request: the ship book answers, and it has no ship key either
      expect(m.rec.signs).toBe(0);
    });
    it("a good key file: the kind is listed, with its arguments described", async () => {
      world(); putSignKey("x".repeat(100));
      const a = await start({ opts: { signOps: mockOps() } });
      const c = await pairAt(a, GOOD);
      await turn(c, REQ({ tool: "action_status", arguments: { requestId: "0".repeat(24) } }));
      expect(kindsOfLastTurn()).toContain("bridge.sign");
      expect(kindsOfLastTurn()).toContain("branch, sha, version");
    });
    it("without the host's build values (no remote, no platform remote, no git, no live address, no pinned keys) it is not offered", async () => {
      world(); putSignKey("x".repeat(100));
      for (const over of [{ signRemote: "" }, { signPlatformRemote: "" }, { signGitPath: null }, { signLiveUrl: "" }, { updateDeps: { keys: [], origin: GOOD } }]) {
        const a = await start({ opts: { signOps: mockOps(), ...over } });
        const c = await pairAt(a, GOOD);
        await turn(c, REQ({ tool: "action_status", arguments: { requestId: "0".repeat(24) } }));
        expect(kindsOfLastTurn(), JSON.stringify(over)).not.toContain("bridge.sign");
        await a.bridge.close(); bridges.pop();
      }
    });
  });

  describe("an unknown kind names only the kinds this bridge offers", () => {
    // Spec: the refusal for a kind that does not exist lists what is offered here, so a computer that cannot sign never advertises bridge.sign
    const KINDS = (n) => JSON.stringify(rows("reqact")[n].reply);
    it("with signing not offered, bridge.sign is not in the list; with it offered, it is", async () => {
      world();
      const a = await start({ opts: { signOps: mockOps() } }); // no key file: not offered
      const c = await pairAt(a, GOOD);
      let n = rows("reqact").length;
      await turn(c, REQ({ tool: "request_action", arguments: { kind: "no.such.kind", args: {} } }));
      expect(KINDS(n)).toMatch(/unknown kind/);
      expect(KINDS(n)).not.toContain("bridge.sign");
      putSignKey("x".repeat(100));
      n = rows("reqact").length;
      await turn(c, REQ({ tool: "request_action", arguments: { kind: "no.such.kind", args: {} } }));
      expect(KINDS(n)).toMatch(/Kinds: [^"]*bridge\.sign/);
    });
  });

  describe("B23: a relay pairing cannot ask", () => {
    // Spec: B23 — a pairing whose real origin is not the ship origin is refused at the request; no card, nothing prepared
    it("refuses a relay-window pairing at the request", async () => {
      world(); putSignKey("x".repeat(100));
      const a = await start({ opts: { signOps: mockOps() } });
      const c = await pairAt(a, RELAY);
      await turn(c, REQ(ASK()));
      expect(replyOf(rows("reqact")[0])).toMatch(/may not approve a signing, so it may not ask/);
      expect((await post(c, "/v1/actions/requests")).json.requests).toEqual([]);
    });
  });

  describe("request, card, click, challenge, confirm", () => {
    async function upTo() {
      world(); putSignKey("x".repeat(100));
      const m = mockOps();
      const a = await start({ opts: { signOps: m } });
      const c = await pairAt(a, GOOD);
      const card = await askAndCard(c);
      return { m, a, c, card };
    }
    // Spec: S5 — the card, then the click answers with a challenge and signs nothing; the page's confirm signs
    it("the card has the facts; approve answers with a challenge and signs nothing; confirm signs; status has the result", async () => {
      const { m, c, card } = await upTo();
      expect(card).toMatchObject({ kind: "bridge.sign", branch: BRANCH, headSha: SHA.slice(0, 12), version: "0.4.3", sha8: SHA256.slice(0, 8), liveVersion: "0.4.2", mainVersion: "0.4.1" });
      const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
      expect(ap.status).toBe(202);
      expect(ap.json).toMatchObject({ status: "confirm", sha8: SHA256.slice(0, 8) });
      expect(m.rec.signs).toBe(0);
      expect((await post(c, "/v1/actions/status", { requestId: card.requestId })).json.status).toBe("confirm");
      await new Promise((r) => setTimeout(r, 1700)); // the challenge opens after 1.5 s
      const cf = await post(c, "/v1/actions/confirm", { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: SHA256.slice(0, 8) });
      expect(cf).toMatchObject({ status: 202, json: { status: "running" } });
      const st = await wait(async () => { const s = (await post(c, "/v1/actions/status", { requestId: card.requestId })).json; return s.status === "done" ? s : null; });
      expect(st.result).toMatchObject({ version: "0.4.3", sha256: SHA256, headSha: SHA, keyId: "bu1", verified: true });
      expect(m.rec.signs).toBe(1);
    });
    it("a body that names another channel changes nothing: the route fixes the channel to the page", async () => {
      const { c, card } = await upTo();
      const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
      await new Promise((r) => setTimeout(r, 1700));
      const cf = await post(c, "/v1/actions/confirm", { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: SHA256.slice(0, 8), channel: "tool" });
      expect(cf.status).toBe(202); // the field is not read; there is no way to ask for the tool channel
    });
    it("a wrong typed sha8 ends the request: 403, status refused, no second challenge", async () => {
      const { m, c, card } = await upTo();
      const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
      await new Promise((r) => setTimeout(r, 1700));
      expect((await post(c, "/v1/actions/confirm", { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: "00000000" })).status).toBe(403);
      expect((await post(c, "/v1/actions/status", { requestId: card.requestId })).json.status).toBe("refused");
      expect(m.rec.signs).toBe(0);
      expect((await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash })).status).not.toBe(202);
    });
    it("a confirmation too early (under 1 s) ends it", async () => {
      const { c, card } = await upTo();
      const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
      const cf = await post(c, "/v1/actions/confirm", { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: SHA256.slice(0, 8) });
      expect(cf.status).toBe(403);
    });
    it("another pairing cannot see, approve, confirm or decline it", async () => {
      const { a, c, card } = await upTo();
      const other = await pairAt(a, GOOD);
      expect((await post(other, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash })).status).toBe(404);
      expect((await post(other, "/v1/actions/confirm", { requestId: card.requestId, challengeId: "x", nonce: "y", sha8: "z" })).status).toBe(404);
      expect((await post(other, "/v1/actions/decline", { requestId: card.requestId })).status).toBe(404);
      expect((await post(other, "/v1/actions/requests")).json.requests).toEqual([]);
      expect((await post(c, "/v1/actions/requests")).json.requests).toHaveLength(1);
    });
    it("decline ends the request", async () => {
      const { m, c, card } = await upTo();
      expect((await post(c, "/v1/actions/decline", { requestId: card.requestId })).status).toBe(200);
    });
    it("an unpaired caller reaches no sign route", async () => {
      const { a, card } = await upTo();
      for (const r of ["approve", "confirm", "decline", "status", "requests"]) expect((await post({ base: a.base }, `/v1/actions/${r}`, { requestId: card.requestId })).status).toBe(401);
    });
  });

  describe("B20f end to end: a chat tool can never approve or confirm", () => {
    // Spec: B20f — the tool list has no approve or confirm tool, a tool call by those names (or with a challenge in its arguments) does nothing, and the request stays unsigned
    it("the tools are request_action and action_status only; calling approve/confirm tools or smuggling a confirm into request_action signs nothing", async () => {
      world(); putSignKey("x".repeat(100));
      const m = mockOps();
      const a = await start({ opts: { signOps: m } });
      const c = await pairAt(a, GOOD);
      const card = await askAndCard(c);
      const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
      await new Promise((r) => setTimeout(r, 1700));
      const n = rows("reqact").length;
      await turn(c, REQ(
        { tool: "approve_action", arguments: { requestId: card.requestId, hash: card.hash } },
        { tool: "confirm_action", arguments: { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: SHA256.slice(0, 8), channel: "tool" } },
        { tool: "request_action", arguments: { kind: "bridge.sign.confirm", args: { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: SHA256.slice(0, 8) } } },
        { tool: "action_status", arguments: { requestId: card.requestId } },
      ));
      const replies = rows("reqact").slice(n);
      expect(replies).toHaveLength(4);
      for (const r of replies.slice(0, 3)) expect(JSON.stringify(r.reply)).toMatch(/error|unknown|Refused|isError/i);
      expect(JSON.parse(replyOf(replies[3]))).toMatchObject({ status: "confirm" });
      expect(m.rec.signs).toBe(0);
      const names = rows("reqactTools").at(-1).tools.map((t) => t.name);
      // bridge_approve is the older permission-prompt tool of Claude Code itself (it answers "may this tool run?"); it has nothing to do with actions
      expect(names.filter((x) => /confirm|sign|approve/i.test(x) && x !== "bridge_approve")).toEqual([]);
      expect(JSON.stringify(rows("reqactTools").at(-1).tools)).not.toContain(ap.json.nonce);
    });
  });

  describe("ship.backend is unchanged: one click", () => {
    // Spec: S5 — the ship card stays one click and gets no challenge
    it("approving a ship request runs the ship at once (202 running, no challenge)", async () => {
      world(); putSignKey("x".repeat(100));
      const shipKey = path.join(stateDir, "ship", "gilb_ship_kai-bridge");
      fs.mkdirSync(path.dirname(shipKey), { recursive: true }); fs.writeFileSync(shipKey, makeOpenSshKey().text, { mode: 0o600 });
      const LIVE = "a".repeat(40), TARGET = "b".repeat(40); const runs = [];
      const deps = { isMock: true, async fetchVersion() { return LIVE; }, async onMain() { return true; }, async range(live, head) { return { relation: "ahead", prs: [], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; }, async ci() { return "success"; }, async changelogDryRun() { return { available: true, uncovered: [] }; }, async run(argv, _e, onLine) { runs.push(argv); onLine("ok"); return 0; }, async gather() { return { pr: 1 }; } };
      const a = await start({ opts: { signOps: mockOps(), shipDeps: deps } });
      const c = await pairAt(a, GOOD);
      const n = rows("reqact").length;
      await turn(c, REQ({ tool: "request_action", arguments: { kind: "ship.backend", args: { sha: TARGET } } }));
      const reply = JSON.parse(replyOf(rows("reqact")[n]));
      const card = (await wait(async () => (await post(c, "/v1/actions/requests")).json.requests.find((x) => x.card.requestId === reply.requestId))).card;
      expect(card.kind).toBe("ship.backend");
      const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
      expect(ap).toMatchObject({ status: 202, json: { status: "running" } });
      expect(ap.json.challengeId).toBeUndefined();
      await wait(() => runs.length === 1);
    });
  });
});

describe.skipIf(!mac)("bridge.sign end to end on macOS: real fetch from git objects, real signer (throwaway key)", () => {
  // Spec: S5 — request -> card -> approve -> challenge -> confirm -> a signature the bridge's own verifier accepts; no worktree, no child, nothing of the work left per request
  it("signs the fixture package's bridge file, the record verifies, and only the two bare caches and git's home are left", async () => {
    world();
    const w = makeWorld(path.join(dir, "fx"));
    putSignKey(w.key.pem);
    const inject = injectOf(w, { allowedOrigins: [], updateOrigin: GOOD });
    const exp = sha256Hex(expectedBytes(w, inject));
    const a = await start({ opts: {
      signRemote: w.app.origin, signPlatformRemote: w.platform.origin, signAllowFileRemotes: true, signLiveUrl: "https://live.example.test/claude-code-bridge.json", updateDeps: { keys: [w.key.pin], origin: GOOD },
      signCfg: { inject, fetchImpl: liveFetch("0.4.2") },
    } });
    const c = await pairAt(a, GOOD);
    let card;
    try { card = await askAndCard(c, { branch: BRANCH, sha: w.sha, version: "0.4.3", sha256: exp }); } catch (e) { const rid = JSON.parse(replyOf(rows("reqact").at(-1))).requestId; throw new Error(`no card: ${JSON.stringify((await post(c, "/v1/actions/status", { requestId: rid })).json)}`); }
    expect(card).toMatchObject({ headSha: w.sha.slice(0, 12), sha256: exp, sha8: exp.slice(0, 8), liveVersion: "0.4.2", mainVersion: "0.4.1", release: `SOURCE ${w.platform.commit.slice(0, 12)} is the newest bridge build on GilbPlatformCode main (0.4.3); all 4 files of the vendored package equal that commit's` });
    const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    expect(ap.status).toBe(202);
    await new Promise((r) => setTimeout(r, 1700));
    expect((await post(c, "/v1/actions/confirm", { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: card.sha8 })).status).toBe(202);
    const st = await wait(async () => { const x = (await post(c, "/v1/actions/status", { requestId: card.requestId })).json; return x.status === "done" || x.status === "refused" ? x : null; }, 30_000);
    expect(st, JSON.stringify(st)).toMatchObject({ status: "done", result: { version: "0.4.3", sha256: exp, headSha: w.sha, keyId: "bu1", verified: true } });
    const rec = JSON.parse(st.result.sigJson);
    expect(Object.keys(rec)).toEqual(["version", "sha256", "size", "signedAt", "keyId", "signature"]);
    expect(verifyUpdateManifest({ format: 1, ...rec }, { running: "0", keys: [w.key.pin], now: new Date(), origin: GOOD })).toMatchObject({ ok: true });
    expect(fs.readdirSync(path.join(home, ".gilb-claude-code-bridge-sign")).filter((x) => !x.endsWith(".lock")).sort()).toEqual(["gilbapp.git", "home", "platform.git"]);
    expect(st.result.sigJson).not.toMatch(/PRIVATE|BEGIN/);
  }, 90_000);
});
