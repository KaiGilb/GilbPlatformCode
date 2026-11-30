// @vitest-environment node
/**
 * The release authority through the running bridge (0.5.0): a Safari-style RELAY pairing (every call comes from the bridge's own origin, with the page's origin in
 * a header) may ask for, approve and confirm a ship and a signing when each request carries the relay proof. REAL: the bridge, its HTTP routes, its MCP tools, the pairing
 * answer and the pairings file, the MAC, the nonce cache. MOCK: the ship's effects (gate call, gh, /version) and the signing's effects; no key is real, nothing leaves this
 * computer. The relay window itself (the page that computes the headers) is Batch 2; here the test plays it with the key the bridge handed out in the pairing answer.
 * Sonnet, 2026-11-29.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createBridge } from "../bridge/bridge.mjs";
import { makeOpenSshKey } from "./shipKeyFixture.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const GOOD = "https://gilb.com";
const DEV = "http://localhost:5173";
const LIVE = "a".repeat(40);
const TARGET = "b".repeat(40);
const SHA = "c".repeat(40);
const SHA256 = "abcdef0123456789".repeat(4);
const BRANCH = "vendor/bridge-0-5-0";
const posix = process.platform !== "win32";

let dir, home, stateDir, ws, logFile;
const bridges = [];
const logged = [];
function world() {
  if (dir) return;
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "relayauth-")));
  home = path.join(dir, "home");
  stateDir = path.join(home, ".gilb-claude-code-bridge");
  fs.mkdirSync(stateDir, { recursive: true });
  ws = path.join(home, "MyCode");
  fs.mkdirSync(path.join(ws, "p1"), { recursive: true });
  ws = fs.realpathSync.native(ws);
  logFile = path.join(dir, "claude.log");
  fs.mkdirSync(path.join(stateDir, "ship"), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "ship", "gilb_ship_kai-bridge"), makeOpenSshKey().text, { mode: 0o600 });
  fs.mkdirSync(path.join(stateDir, "sign"), { recursive: true });
  fs.writeFileSync(path.join(stateDir, "sign", "bridge-update-ed25519.pem"), "x".repeat(100), { mode: 0o600 });
}
const SERVED = { sha256: SHA256, size: 100, version: "0.5.0" };
function signOps(rec) {
  return {
    signKindOffered: () => ({ offered: true }),
    async prepareSigning() { return { ok: true, served: SERVED, release: { platformCommit: "d".repeat(40), files: 54 }, mainVersion: "0.4.3", liveVersion: "0.4.3" }; },
    async recomputeFresh() { return { ok: true, served: SERVED, mainVersion: "0.4.3", liveVersion: "0.4.3" }; },
    async signNow(a) { rec.signs++; const again = await a.recompute(); if (!again.ok) return again; return { ok: true, record: { version: "0.5.0", sha256: SHA256, size: 100, signedAt: "2026-11-29T00:00:00Z", keyId: "bu1", signature: "s".repeat(88) } }; },
  };
}
function shipDeps(runs) {
  return {
    isMock: true,
    async fetchVersion() { return LIVE; }, async onMain() { return true; },
    async range(live, head) { return { relation: "ahead", prs: [{ number: 7, title: "t", mergedBy: "kai", merged: true, review: "approved" }], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; },
    async ci() { return "success"; }, async changelogDryRun() { return { available: true, uncovered: [] }; },
    async run(argv, env, onLine) { runs.push(argv); onLine("shipped"); return 0; }, async gather() { return { pr: 1 }; },
  };
}
async function start({ opts = {} } = {}) {
  world();
  const rec = { signs: 0 }; const runs = [];
  const b = createBridge({
    port: 0, claudeBin: FAKE, allowedOrigins: [GOOD, DEV], workDir: path.join(dir, "work"), home, workspace: ws, stateDir, codePlatform: "darwin",
    codeEnvExtraPrefixes: ["FAKE_"], env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, sandboxWritableAreas: [], shipOrigin: GOOD, shipProjects: ["p1"], signProjects: ["p1"],
    shipDeps: shipDeps(runs), signOps: signOps(rec), signKeyPath: path.join(stateDir, "sign", "bridge-update-ed25519.pem"), updateDeps: { keys: [{ id: "bu1", key: "A".repeat(43) + "=" }], origin: GOOD },
    signRemote: "https://repo.example.test/app.git", signPlatformRemote: "https://platform.example.test/code.git", signGitPath: "/usr/bin/git", signLiveUrl: "https://live.example.test/x.json",
    log: (l) => logged.push(l), ...opts,
  });
  bridges.push(b);
  await b.start();
  return { bridge: b, base: `http://127.0.0.1:${b.port}`, own: `http://127.0.0.1:${b.port}`, rec, runs };
}
afterEach(async () => { for (const b of bridges.splice(0)) await b.close(); logged.length = 0; if (dir) await removeTestDir(dir); dir = undefined; });

const rows = (event) => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
const replyOf = (r) => r.reply?.content?.[0]?.text ?? JSON.stringify(r.reply);
const wait = async (fn, ms = 6000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error("timed out"); };
const sha256hex = (s) => crypto.createHash("sha256").update(s, "utf8").digest("hex");

/** A direct pairing (the real Origin is the page's). */
async function pairDirect(a, origin = GOOD) {
  const res = await fetch(`${a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ code: a.bridge.pairingCode }) });
  const j = await res.json();
  return { kind: "direct", secret: j.secret, origin, base: a.base, relayKey: j.relayKey };
}
/** A relay pairing: the bridge window's request carries the bridge's own origin and the page's origin in a header. */
async function pairRelay(a, page = GOOD, extraHeaders = {}) {
  const res = await fetch(`${a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: a.own, "x-gilb-relay-origin": page, ...extraHeaders }, body: JSON.stringify({ code: a.bridge.pairingCode }) });
  const j = await res.json();
  return { kind: "relay", status: res.status, json: j, secret: j.secret, relayKey: j.relayKey, page, own: a.own, base: a.base };
}
/** What the bridge window will do for every call: the headers of the relay proof, with `over` to spoil one thing. */
function proof(c, method, route, bodyText, over = {}) {
  const nonce = over.nonce ?? crypto.randomBytes(12).toString("hex");
  const ts = over.ts ?? String(Date.now());
  const relayOrigin = over.relayOrigin ?? c.page;
  const input = [method, route, sha256hex(over.macBody ?? bodyText), relayOrigin, nonce, ts].join("\n");
  const mac = over.mac ?? crypto.createHmac("sha256", Buffer.from(over.key ?? c.relayKey, "hex")).update(input, "utf8").digest("hex");
  return { "x-gilb-relay-origin": relayOrigin, "x-gilb-relay-nonce": nonce, "x-gilb-relay-ts": ts, "x-gilb-relay-mac": mac };
}
/** POST as this pairing. A relay pairing is proven unless `over === false`; a direct pairing sends its page's Origin. */
async function post(c, route, body = {}, over = {}) {
  const text = JSON.stringify(body);
  const headers = { "content-type": "application/json", "x-bridge-secret": c.secret, ...(c.kind === "direct" ? { origin: c.origin } : { origin: c.own, ...(over === false ? { "x-gilb-relay-origin": c.page } : proof(c, "POST", route, text, over)) }) };
  const res = await fetch(`${c.base}${route}`, { method: "POST", headers, body: text });
  return { status: res.status, json: await res.json().catch(() => null), headers, text };
}
async function turn(c, calls, over = {}) {
  const body = { system: "You are the agent.", prompt: `REQACT:${JSON.stringify(calls)}`, mode: "code", project: "p1" };
  const res = await post(c, "/v1/turn", body, over);
  return res;
}
const ASK_SHIP = { tool: "request_action", arguments: { kind: "ship.backend", args: { sha: TARGET } } };
const ASK_SIGN = { tool: "request_action", arguments: { kind: "bridge.sign", args: { branch: BRANCH, sha: SHA, version: "0.5.0" } } };
async function askCard(c, call, over = {}) {
  const n = rows("reqact").length;
  await turn(c, [call], over);
  await wait(() => rows("reqact").length > n);
  const reply = replyOf(rows("reqact")[n]);
  let id; try { id = JSON.parse(reply).requestId; } catch { return { reply }; }
  const card = (await wait(async () => (await post(c, "/v1/actions/requests", {}, over)).json?.requests?.find((x) => x.card.requestId === id)))?.card;
  return { reply, card };
}

describe.skipIf(!posix)("pairing a relay window", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — a relay pairing from the ship origin gets a 32-byte relay key, once, in the pairing answer
  it("gives a relay pairing from the ship origin a 64-hex relay key in its answer; a direct pairing gets none", async () => {
    const a = await start();
    const r = await pairRelay(a);
    expect(r.status).toBe(200);
    expect(r.relayKey).toMatch(/^[0-9a-f]{64}$/);
    expect(r.secret).toMatch(/^[0-9a-f]{64}$/);
    const d = await pairDirect(a);
    expect(d.secret).toBeTruthy();
    expect(d.relayKey).toBeUndefined();
    const r2 = await pairRelay(a);
    expect(r2.relayKey).toMatch(/^[0-9a-f]{64}$/);
    expect(r2.relayKey).not.toBe(r.relayKey); // one key per pairing
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a relay pairing whose page is not the ship origin gets no key (it can pair, it cannot approve)
  it("gives no key when the page behind the window is not the ship origin", async () => {
    const a = await start();
    const r = await pairRelay(a, DEV);
    expect(r.status).toBe(200);
    expect(r.secret).toBeTruthy();
    expect(r.relayKey).toBeUndefined();
    const asked = await askCard(r, ASK_SHIP, false);
    expect(asked.reply).toMatch(/relay-repair-needed/);
    expect(a.runs).toEqual([]);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — the pairing code rules stay: a wrong code gets no secret and no key, the code is single use
  it("a wrong code gets 401 with no secret and no key; a used code does not pair again", async () => {
    const a = await start();
    const bad = await fetch(`${a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: a.own, "x-gilb-relay-origin": GOOD }, body: JSON.stringify({ code: "000000" }) });
    expect(bad.status).toBe(401);
    expect(JSON.stringify(await bad.json())).not.toMatch(/relayKey|secret/);
    const code = a.bridge.pairingCode;
    const ok = await fetch(`${a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: a.own, "x-gilb-relay-origin": GOOD }, body: JSON.stringify({ code }) });
    expect(ok.status).toBe(200);
    const again = await fetch(`${a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: a.own, "x-gilb-relay-origin": GOOD }, body: JSON.stringify({ code }) });
    expect(again.status).toBe(401);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — the key is never in the log, hello, or any later answer
  it("the relay key is never logged and no later answer carries it", async () => {
    const a = await start();
    const c = await pairRelay(a);
    await askCard(c, ASK_SHIP);
    const hello = await fetch(`${a.base}/v1/hello`, { headers: { "x-bridge-secret": c.secret, origin: a.own, "x-gilb-relay-origin": GOOD } });
    expect(await hello.text()).not.toContain(c.relayKey);
    const reqs = await post(c, "/v1/actions/requests");
    expect(JSON.stringify(reqs.json)).not.toContain(c.relayKey);
    expect(logged.join("\n")).not.toContain(c.relayKey);
    expect(fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8") : "").not.toContain(c.relayKey);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — the key survives a restart in the bridge's own state (a 0600 file); a pairing saved by 0.4.3 has none
  it("keeps the key in the pairings file across a restart, and a row saved by 0.4.3 needs 'relay-repair-needed'", async () => {
    world();
    const pairingsFile = path.join(stateDir, "pairings.json");
    const a1 = await start({ opts: { pairingsFile } });
    const c1 = await pairRelay(a1);
    const d1 = await pairRelay(a1);
    if (process.platform !== "win32") expect(fs.statSync(pairingsFile).mode & 0o777).toBe(0o600);
    await a1.bridge.close(); bridges.pop();
    const rowsNow = JSON.parse(fs.readFileSync(pairingsFile, "utf8"));
    // The second pairing is rewritten the way 0.4.3 wrote it: no kind, no key, no attested origin.
    const crypt = (s) => crypto.createHash("sha256").update(s).digest("hex");
    for (const r of rowsNow.pairings) if (r.hash === crypt(d1.secret)) { delete r.kind; delete r.relayKey; delete r.attestedOrigin; }
    fs.writeFileSync(pairingsFile, JSON.stringify(rowsNow), { mode: 0o600 });
    const a2 = await start({ opts: { pairingsFile } });
    const upd = (c) => ({ ...c, base: a2.base, own: a2.own }); // the new bridge has a new port
    // the kept key still proves... but the origin of the saved relay row is the old port, so the pairing is judged by its key only
    const kept = upd(c1);
    const old = upd(d1);
    const refused = await post(old, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) });
    expect(refused.status).toBe(403);
    expect(refused.json.code).toBe("relay-repair-needed");
    const ok = await post(kept, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) });
    expect(ok.status).toBe(404); // proven, then "no such request"
    expect(ok.json.code).toBe("not-owner");
  });
});

describe.skipIf(!posix)("a relay pairing and ship.backend", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — T2 relay with every proof: the request, the card and the approve work, and the ship runs
  it("T2: proven turn -> card -> proven approve runs the ship", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { card } = await askCard(c, ASK_SHIP);
    expect(card.kind).toBe("ship.backend");
    const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    expect(ap).toMatchObject({ status: 202, json: { status: "running" } });
    await wait(() => a.runs.length === 1);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — T1 a direct pairing from the ship origin still works as before
  it("T1: a direct pairing from the ship origin still asks, approves and ships", async () => {
    const a = await start();
    const c = await pairDirect(a);
    const { card } = await askCard(c, ASK_SHIP);
    const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    expect(ap.status).toBe(202);
    await wait(() => a.runs.length === 1);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — the chat model's request is judged by the proof of the request that started the turn
  it("a turn started without the proof cannot ask: no card, the reason code is in the answer", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { reply } = await askCard(c, ASK_SHIP, { mac: "0".repeat(64) });
    expect(reply).toMatch(/Refused/);
    expect(reply).toContain("(relay-unproven)");
    expect((await post(c, "/v1/actions/requests")).json.requests).toEqual([]);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — approve without the proof is refused and ships nothing
  it("an approve with no proof, with a wrong MAC, or with another body's MAC is 403 relay-unproven and ships nothing", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { card } = await askCard(c, ASK_SHIP);
    const body = { requestId: card.requestId, hash: card.hash };
    for (const over of [false, { mac: "0".repeat(64) }, { macBody: JSON.stringify({ ...body, hash: "1".repeat(64) }) }, { key: "cd".repeat(32) }, { ts: String(Date.now() - 61_000) }]) {
      const r = await post(c, "/v1/actions/approve", body, over);
      expect(r.status, JSON.stringify(over)).toBe(403);
      expect(r.json.code, JSON.stringify(over)).toBe("relay-unproven");
    }
    expect(a.runs).toEqual([]);
    // and the request is still there for the person's real click
    expect((await post(c, "/v1/actions/approve", body)).status).toBe(202);
    await wait(() => a.runs.length === 1);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a relay claim from a page that is not the ship origin is refused with 'origin'
  it("X-Relay-Origin = https://evil.com is refused 'origin', even with a MAC made for it", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { card } = await askCard(c, ASK_SHIP);
    const r = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash }, { relayOrigin: "https://evil.com" });
    expect(r.status).toBe(403); // the bridge's own allow-list refuses an origin it does not know
    expect(a.runs).toEqual([]);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a captured request replayed is refused (nonce), at once and later
  it("replaying a captured approve is refused 403 relay-unproven", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { card } = await askCard(c, ASK_SHIP);
    const first = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    expect(first.status).toBe(202);
    const replay = await fetch(`${a.base}/v1/actions/approve`, { method: "POST", headers: first.headers, body: first.text });
    expect(replay.status).toBe(403);
    expect((await replay.json()).code).toBe("relay-unproven");
    await wait(() => a.runs.length === 1);
    expect(a.runs).toHaveLength(1);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — T6 another pairing cannot approve this pairing's request, even with a full proof
  it("T6: a second relay pairing with full proof is told 'not-owner' (404) and ships nothing", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const other = await pairRelay(a);
    const { card } = await askCard(c, ASK_SHIP);
    const r = await post(other, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    expect(r.status).toBe(404);
    expect(r.json).toMatchObject({ error: "No such pending request.", code: "not-owner" });
    expect(a.runs).toEqual([]);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — no ship key on this computer: 'not-key-holder' for a relay pairing too
  it("a computer with no ship key answers 'not-key-holder' with the one sentence", async () => {
    const a = await start();
    fs.rmSync(path.join(stateDir, "ship", "gilb_ship_kai-bridge"));
    const c = await pairRelay(a);
    const r = await post(c, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) });
    expect(r.status).toBe(403);
    expect(r.json).toEqual({ error: "this computer cannot ship; ask Kai", code: "not-key-holder" });
  });
});

describe.skipIf(!posix)("a relay pairing and bridge.sign", () => {
  const pause = () => new Promise((r) => setTimeout(r, 1700));
  // Spec: Chat.ApprovedActions.SafariApprove — T2 relay with every proof: request, approve and confirm each proven; signs
  it("T2: proven request, proven approve, proven confirm sign", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { card } = await askCard(c, ASK_SIGN);
    expect(card.kind).toBe("bridge.sign");
    const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    expect(ap.status).toBe(202);
    expect(a.rec.signs).toBe(0);
    await pause();
    const cf = await post(c, "/v1/actions/confirm", { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: ap.json.sha8 });
    expect(cf.status).toBe(202);
    await wait(() => a.rec.signs === 1);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — the confirm is proven on its own request
  it("an unproven confirm is refused 403 relay-unproven and ends nothing it should not; the proven one still signs", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { card } = await askCard(c, ASK_SIGN);
    const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    await pause();
    const body = { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: ap.json.sha8 };
    const bad = await post(c, "/v1/actions/confirm", body, false);
    expect(bad.status).toBe(403);
    expect(bad.json.code).toBe("relay-unproven");
    expect(a.rec.signs).toBe(0);
    expect((await post(c, "/v1/actions/confirm", body)).status).toBe(202);
    await wait(() => a.rec.signs === 1);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — T5 step 1 from one pairing and step 2 from another is refused, whether the other is relay or direct
  it("T5: step 1 from a relay pairing, step 2 from another pairing (relay, or direct) is refused and signs nothing", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const other = await pairRelay(a);
    const direct = await pairDirect(a);
    const { card } = await askCard(c, ASK_SIGN);
    const ap = await post(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash });
    expect(ap.status).toBe(202);
    await pause();
    const body = { requestId: card.requestId, challengeId: ap.json.challengeId, nonce: ap.json.nonce, sha8: ap.json.sha8 };
    for (const who of [other, direct]) {
      const r = await post(who, "/v1/actions/confirm", body);
      expect(r.status, who.kind).toBe(404);
      expect(r.json.code, who.kind).toBe("not-owner");
    }
    expect(a.rec.signs).toBe(0);
    // the owner's own step 2 still stands: the stranger's try did not end it
    expect((await post(c, "/v1/actions/confirm", body)).status).toBe(202);
    await wait(() => a.rec.signs === 1);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a turn without the proof cannot ask for a signing
  it("an unproven turn cannot ask for a signing", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const { reply } = await askCard(c, ASK_SIGN, false);
    expect(reply).toContain("(relay-unproven)");
    expect(a.rec.signs).toBe(0);
  });
});

describe.skipIf(!posix)("setting grants are unchanged for a relay pairing", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — T4 request_setting and the grant from a relay pairing work with no relay proof at all
  it("T4: a relay pairing with no proof headers asks for a setting and the person's grant stores it", async () => {
    const a = await start();
    const c = await pairRelay(a, DEV); // not even the ship origin
    const body = { system: "You are the agent.", prompt: `REQSET:${JSON.stringify([{ setting: "sandbox.network.allowedDomains", value: "github.com", reason: "the dev server needs it" }])}`, mode: "code", project: "p1" };
    const t = await post(c, "/v1/turn", body, false);
    expect(t.status).toBe(200);
    const list = await post(c, "/v1/settings/requests", { project: "p1" }, false);
    expect(list.json.requests).toHaveLength(1);
    const r = list.json.requests[0];
    const g = await post(c, "/v1/settings/grant", { requestId: r.requestId, nonce: r.nonce, hash: r.hash }, false);
    expect(g.status).toBe(200);
    expect((await post(c, "/v1/settings/grants", { project: "p1" }, false)).json.grants).toHaveLength(1);
  });
});

describe.skipIf(!posix)("the requests answer says what this pairing may do (the app's cards read it)", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — the answer of /v1/actions/requests carries `release`, the verdict on THIS request
  it("direct from the ship origin: ok; direct from another allowed origin: 'origin'", async () => {
    const a = await start();
    const d = await pairDirect(a);
    expect((await post(d, "/v1/actions/requests")).json.release).toEqual({ ok: true });
    const other = await pairDirect(a, DEV);
    expect((await post(other, "/v1/actions/requests")).json.release).toEqual({ ok: false, reason: "origin" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a relay pairing: ok when proven, 'relay-unproven' without the proof, 'relay-repair-needed' with no key
  it("relay: ok with the proof, relay-unproven without it, relay-repair-needed when the pairing has no key", async () => {
    const a = await start();
    const c = await pairRelay(a);
    expect((await post(c, "/v1/actions/requests")).json.release).toEqual({ ok: true });
    expect((await post(c, "/v1/actions/requests", {}, false)).json.release).toEqual({ ok: false, reason: "relay-unproven" });
    expect((await post(c, "/v1/actions/requests", {}, { mac: "0".repeat(64) })).json.release).toEqual({ ok: false, reason: "relay-unproven" });
    const noKey = await pairRelay(a, DEV);
    expect((await post(noKey, "/v1/actions/requests", {}, false)).json.release).toEqual({ ok: false, reason: "relay-repair-needed" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — `asked` is set only after this pairing's chat was refused for want of a key: the app says "pair again" then, not as a nag
  it("release.asked appears only after a ship or a signing was asked for and refused relay-repair-needed", async () => {
    const a = await start();
    const c = await pairRelay(a, DEV); // no key
    expect((await post(c, "/v1/actions/requests", {}, false)).json.release).toEqual({ ok: false, reason: "relay-repair-needed" });
    await askCard(c, ASK_SHIP, false);
    expect((await post(c, "/v1/actions/requests", {}, false)).json.release).toEqual({ ok: false, reason: "relay-repair-needed", asked: true });
    await askCard(c, ASK_SIGN, false);
    expect((await post(c, "/v1/actions/requests", {}, false)).json.release.asked).toBe(true);
    const other = await pairRelay(a, DEV);
    expect((await post(other, "/v1/actions/requests", {}, false)).json.release.asked).toBeUndefined(); // another pairing is not told
    const good = await pairRelay(a);
    await askCard(good, ASK_SHIP, false); // refused 'relay-unproven', not repair
    expect((await post(good, "/v1/actions/requests")).json.release).toEqual({ ok: true });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a replayed poll is not proven (a proof works once), so the answer never lends a proof out
  it("a replayed poll answers relay-unproven", async () => {
    const a = await start();
    const c = await pairRelay(a);
    const first = await post(c, "/v1/actions/requests");
    expect(first.json.release).toEqual({ ok: true });
    const replay = await fetch(`${a.base}/v1/actions/requests`, { method: "POST", headers: first.headers, body: first.text });
    expect((await replay.json()).release).toEqual({ ok: false, reason: "relay-unproven" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a pairing saved by 0.4.x answers relay-repair-needed
  it("an old relay pairing (saved by 0.4.x, no key) answers relay-repair-needed", async () => {
    world();
    const pairingsFile = path.join(stateDir, "pairings.json");
    const a1 = await start({ opts: { pairingsFile } });
    const c1 = await pairRelay(a1);
    await a1.bridge.close(); bridges.pop();
    const j = JSON.parse(fs.readFileSync(pairingsFile, "utf8"));
    for (const r of j.pairings) { delete r.kind; delete r.relayKey; delete r.attestedOrigin; }
    fs.writeFileSync(pairingsFile, JSON.stringify(j), { mode: 0o600 });
    const a2 = await start({ opts: { pairingsFile } });
    const r = await post({ ...c1, base: a2.base, own: a2.own }, "/v1/actions/requests", {}, false);
    expect(r.json.release).toEqual({ ok: false, reason: "relay-repair-needed" });
  });
});
