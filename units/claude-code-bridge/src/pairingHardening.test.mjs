// @vitest-environment node
// Fix round 2, batch 1 (Agent.Hacker round 1 on #324, H1): the pairing code must not reach any file, the log files are out of a sandboxed turn's reach,
// a relay header never grants ship authority, and code guesses are rate-limited with a short-lived single-use code.
// Tags: REAL = the real built bridge file as a program (CLI) or in process, real HTTP routes and file system, temp folders only.
// MOCK = the emitted sandbox settings are read, the real Claude Code sandbox is not run. UNPROVEN is said where it applies. No real key, no network beyond 127.0.0.1.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createBridge, bridgeLogPlaces, DEFAULT_LABEL } from "../bridge/bridge.mjs";
import { makeOpenSshKey } from "./shipKeyFixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BUILT = path.join(HERE, "..", "bridge", "bridge.mjs");
const FAKE = path.join(HERE, "fake-claude.mjs");
const GOOD = "https://gilb.com";
const APP = "http://localhost:5197";
const LIVE = "a".repeat(40);
const TARGET = "b".repeat(40);

let dir;
const bridges = [];
const kids = [];
const fds = [];
/**
 * Cleanup that can never fail a test: every step is guarded, the folder is removed with retries (Windows keeps a log file locked for a moment after its
 * writer exits), and `dir` is ALWAYS reset, so the next test makes its own folder and bridge. A leftover temp folder is logged, not an error.
 */
afterEach(async () => {
  try {
    for (const k of kids.splice(0)) {
      // Windows will not remove a folder holding an open log file: wait until the child is really gone.
      const gone = new Promise((r) => (k.exitCode !== null || k.signalCode !== null ? r() : k.once("exit", () => r())));
      try { k.kill("SIGKILL"); } catch { /* gone */ }
      await Promise.race([gone, sleep(10000)]);
    }
    for (const fd of fds.splice(0)) { try { fs.closeSync(fd); } catch { /* closed anyway */ } }
    for (const b of bridges.splice(0)) await b.close().catch(() => {});
  } catch (e) {
    console.warn(`pairingHardening: stopping a bridge failed: ${e?.message ?? e}`);
  }
  const d = dir;
  dir = undefined; // before anything can throw: the next test never shares this folder
  if (d) {
    try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { console.warn(`pairingHardening: could not remove ${d} (left behind): ${e?.message ?? e}`); }
  }
});
const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn().catch(() => null); if (v) return v; await sleep(50); } throw new Error("timed out"); }
/** Every regular file under the given folders (links are not followed), with its text. */
function filesUnder(...roots) {
  const out = [];
  const walk = (p) => {
    let st; try { st = fs.lstatSync(p); } catch { return; }
    if (st.isDirectory()) { for (const e of fs.readdirSync(p)) walk(path.join(p, e)); } else if (st.isFile()) out.push(p);
  };
  for (const r of roots) walk(r);
  return out;
}
const grep = (files, needle) => files.filter((f) => { try { return fs.readFileSync(f).toString("latin1").includes(needle); } catch { return false; } });

describe("T1.1 the pairing code is in no file (REAL: the built bridge run as a program with stdout and stderr redirected to a file)", () => {
  // Spec: Pairing.NoFile
  it("start, fetch the code over the control door, pair, read the next code: 0 hits for either code in the log file, the state folder, the work folder and the temp folder", async () => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pairhard-")));
    const home = path.join(dir, "home");
    const logs = path.join(home, "Library", "Logs");
    const tmpd = path.join(home, "tmp");
    fs.mkdirSync(logs, { recursive: true }); fs.mkdirSync(tmpd, { recursive: true });
    const logFile = path.join(logs, "gilb-claude-code-bridge.log");
    const out = fs.openSync(logFile, "w", 0o600);
    fds.push(out);
    const port = await freePort();
    const state = path.join(home, ".gilb-claude-code-bridge");
    const kid = spawn(process.execPath, [BUILT, "--claude", FAKE, "--port", String(port), "--allow-origin", APP], { stdio: ["ignore", out, out], env: { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: tmpd, TEMP: tmpd, TMP: tmpd, FAKE_CLAUDE_LOG: path.join(dir, "claude.log") } });
    kids.push(kid);
    const token = await until(async () => fs.readFileSync(path.join(state, "control-token"), "utf8"));
    await until(async () => (await fetch(`http://127.0.0.1:${port}/v1/hello`)).ok);
    const codeOf = async () => (await (await fetch(`http://127.0.0.1:${port}/control/code`, { headers: { "x-bridge-control": token } })).json()).code;
    const code1 = await codeOf();
    expect(code1).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
    // `--code` prints the code to a PIPE too (scripts and the CI end-to-end steps read it that way): it is behind the same control token as the control door
    const viaCli = spawnSync(process.execPath, [BUILT, "--code"], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home }, timeout: 20000 });
    expect(viaCli.status).toBe(0);
    // Batch 6 (R2-2): every use of the control door issues a FRESH code (and clears the wrong-guess lock), so the CLI's code is not code1.
    const codeCli = /Pairing code: ([A-Z0-9]{3}-[A-Z0-9]{3})/.exec(viaCli.stdout)?.[1];
    expect(codeCli).toBeTruthy();
    expect(codeCli).not.toBe(code1);
    const res = await fetch(`http://127.0.0.1:${port}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify({ code: codeCli }) });
    expect(res.status).toBe(200);
    const code2 = await codeOf();
    expect(code2).not.toBe(codeCli); // single use: a new code after a pairing
    await sleep(300);
    const files = filesUnder(home);
    expect(files).toContain(logFile);
    expect(files.some((f) => f.startsWith(state))).toBe(true);
    for (const c of [code1, codeCli, code2, code1.replace("-", ""), codeCli.replace("-", ""), code2.replace("-", "")]) expect(grep(files, c), `${c} in a file`).toEqual([]);
    const text = fs.readFileSync(logFile, "utf8");
    expect(text).toMatch(/Listening/); // the log is not empty: the start banner is there
    expect(text).toMatch(/--code/); // and it says how to pair
    expect(text).toMatch(/pairing code issued \(not logged\)/);
  }, 60000);
});

/** An in-process bridge on a temp state folder with a mock shipper and a fake key. */
async function start(opts = {}, n = "") {
  dir ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pairhard-")));
  const home = path.join(dir, "home");
  const stateDir = path.join(home, `.gilb-claude-code-bridge${n}`);
  const ws = path.join(home, "Code");
  fs.mkdirSync(path.join(ws, "p1"), { recursive: true });
  fs.mkdirSync(path.join(stateDir, "ship"), { recursive: true });
  const key = path.join(stateDir, "ship", "gilb_ship_kai-bridge");
  fs.writeFileSync(key, makeOpenSshKey().text, { mode: 0o600 });
  fs.chmodSync(key, 0o600);
  const logFile = path.join(dir, `claude${n}.log`);
  const lines = [];
  const deps = {
    isMock: true, runs: [],
    async fetchVersion() { return LIVE; }, async onMain() { return true; },
    async range(live, head) { return { relation: "ahead", prs: [{ number: 7, title: "t", mergedBy: "kai", merged: true, review: "approved" }], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; },
    async ci() { return "success"; }, async changelogDryRun() { return { available: true, uncovered: [] }; },
    async run(argv, env, onLine) { deps.runs.push({ argv }); onLine("shipped"); return 0; }, async gather() { return { pr: 1 }; },
  };
  const b = createBridge({
    port: 0, claudeBin: FAKE, allowedOrigins: [GOOD, APP], workDir: path.join(dir, "work"), home, workspace: fs.realpathSync.native(ws), stateDir, codePlatform: "darwin",
    codeEnvExtraPrefixes: ["FAKE_"], env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, sandboxWritableAreas: [], shipOrigin: GOOD, shipProjects: ["p1"], shipDeps: deps,
    pairingsFile: path.join(stateDir, "pairings.json"), log: (l) => lines.push(l), ...opts,
  });
  bridges.push(b);
  await b.start();
  return { b, base: `http://127.0.0.1:${b.port}`, deps, lines, stateDir, logFile, home };
}
/** Pairs with an explicit header set; returns the caller. */
async function pairWith(a, headers) {
  const res = await fetch(`${a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify({ code: a.b.pairingCode }) });
  const j = await res.json();
  return { status: res.status, secret: j.secret, headers, base: a.base };
}
const call = (c, route, body = {}) => fetch(`${c.base}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": c.secret, ...c.headers }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
const rowsOf = (a, ev) => (fs.existsSync(a.logFile) ? fs.readFileSync(a.logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === ev) : []);
const wait = async (fn) => until(async () => fn());
async function askCard(a, c) {
  const n = rowsOf(a, "reqact").length;
  const res = await fetch(`${a.base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": c.secret, ...c.headers }, body: JSON.stringify({ system: "s", prompt: `REQACT:${JSON.stringify([{ tool: "request_action", arguments: { kind: "ship.backend", args: { sha: TARGET } } }])}`, mode: "code", project: "p1" }) });
  await res.text();
  const reply = JSON.parse(rowsOf(a, "reqact")[n].reply.content[0].text);
  return (await wait(async () => (await call(c, "/v1/actions/requests")).json.requests.find((x) => x.card.requestId === reply.requestId))).card;
}

describe("T1.2 / T1.3 the recorded origin is the real Origin header only", () => {
  // Spec: Pairing.RelayNoShip
  it("T1.2: a pairing made with Origin http://127.0.0.1:<port> and x-gilb-relay-origin https://gilb.com is refused a ship approval (403); the file records the real origin; nothing ships", async () => {
    const a = await start();
    const own = `http://127.0.0.1:${a.b.port}`;
    const c = await pairWith(a, { origin: own, "x-gilb-relay-origin": GOOD });
    expect(c.status).toBe(200); // it can still pair and do what it could before
    // Batch 5 (5e): a pairing that may not approve cannot even create the ship request, so there is no card to approve. An approval from it is still 403.
    const n = rowsOf(a, "reqact").length;
    const res = await fetch(`${a.base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": c.secret, ...c.headers }, body: JSON.stringify({ system: "s", prompt: `REQACT:${JSON.stringify([{ tool: "request_action", arguments: { kind: "ship.backend", args: { sha: "b".repeat(40) } } }])}`, mode: "code", project: "p1" }) });
    await res.text();
    // 0.5.0: a relay pairing is refused for want of the relay proof (this request carries none), and the answer says so
    expect(rowsOf(a, "reqact")[n].reply.content[0].text).toMatch(/could not prove it is the app.*\(relay-unproven\)/);
    expect((await call(c, "/v1/actions/requests")).json.requests).toEqual([]);
    expect((await call(c, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) })).status).toBe(403);
    expect(a.deps.runs).toEqual([]);
    const row = JSON.parse(fs.readFileSync(path.join(a.stateDir, "pairings.json"), "utf8")).pairings[0];
    expect(row.authOrigin).toBe(own); // 127.0.0.1, not https://gilb.com
    expect(row.authOrigin).not.toBe(GOOD);
    expect((await call(c, "/v1/check")).status).toBe(200); // not a ship: still works
  });
  // Spec: Pairing.RelayNoShip
  it.each([["http://localhost:5173"], ["http://127.0.0.1:5173"]])("a plain pairing from %s (a dev origin on this computer) is refused a ship approval too", async (o) => {
    const a = await start({ allowedOrigins: [GOOD, APP, "http://localhost:5173", "http://127.0.0.1:5173"] });
    const c = await pairWith(a, { origin: o });
    expect(c.secret).toBeTruthy();
    expect((await call(c, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) })).status).toBe(403);
  });
  // Spec: Pairing.RelayNoShip
  it("the relay window reached as http://localhost:<port> (its own origin) with the relay header naming the ship origin: the same refusal", async () => {
    const a = await start();
    const alt = `http://localhost:${a.b.port}`;
    const res = await fetch(`${alt}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: alt, "x-gilb-relay-origin": GOOD }, body: JSON.stringify({ code: a.b.pairingCode }) });
    expect(res.status).toBe(200);
    const c = { base: alt, secret: (await res.json()).secret, headers: { origin: alt, "x-gilb-relay-origin": GOOD } };
    expect((await call(c, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) })).status).toBe(403);
  });
  // Spec: Pairing.RelayNoShip
  it("T1.3: a direct pairing whose Origin is the ship origin and that owns the session may approve: 202, the (mock) ship runs once", async () => {
    const a = await start();
    const c = await pairWith(a, { origin: GOOD });
    const card = await askCard(a, c);
    expect((await call(c, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash })).status).toBe(202);
    await wait(() => a.deps.runs.length === 1);
    expect(JSON.parse(fs.readFileSync(path.join(a.stateDir, "pairings.json"), "utf8")).pairings[0].authOrigin).toBe(GOOD);
  });
  // Spec: Pairing.RelayNoShip
  it("a pairing saved by an older bridge (no authOrigin) cannot approve a ship until it is made again", async () => {
    const a = await start();
    const c = await pairWith(a, { origin: GOOD });
    const card = await askCard(a, c);
    await a.b.close();
    const f = path.join(a.stateDir, "pairings.json");
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    for (const r of j.pairings) delete r.authOrigin;
    fs.writeFileSync(f, JSON.stringify(j));
    const b2 = await start();
    expect((await call({ ...c, base: b2.base }, "/v1/actions/approve", { requestId: card.requestId, hash: card.hash })).status).toBe(403);
  });
  // Spec: Pairing.RelayNoShip — (tester F1a) the load path must never give a saved pairing without `authOrigin` the origin it had as its page origin: such a pairing
  // (made through the relay window as gilb.com before 0.4.2) must not regain ship authority. It can neither ASK for nor approve a ship after a restart.
  it("a pairing saved without authOrigin (origin gilb.com) can neither ask for nor approve a ship after a restart, but still works for everything else", async () => {
    const a = await start();
    const c = await pairWith(a, { origin: GOOD });
    await a.b.close();
    const f = path.join(a.stateDir, "pairings.json");
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    expect(j.pairings[0].origin).toBe(GOOD);
    for (const r of j.pairings) delete r.authOrigin;
    fs.writeFileSync(f, JSON.stringify(j));
    const b2 = await start();
    const old = { ...c, base: b2.base };
    expect((await call(old, "/v1/check")).status).toBe(200); // the pairing itself still works
    const n = rowsOf(b2, "reqact").length;
    const res = await fetch(`${b2.base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": old.secret, ...old.headers }, body: JSON.stringify({ system: "s", prompt: `REQACT:${JSON.stringify([{ tool: "request_action", arguments: { kind: "ship.backend", args: { sha: TARGET } } }])}`, mode: "code", project: "p1" }) });
    await res.text();
    expect(rowsOf(b2, "reqact")[n].reply.content[0].text).toMatch(/may not approve a ship, so it may not ask/);
    expect((await call(old, "/v1/actions/requests")).json.requests).toEqual([]);
    expect((await call(old, "/v1/actions/approve", { requestId: "0".repeat(24), hash: "0".repeat(64) })).status).toBe(403);
    expect(b2.deps.runs).toEqual([]);
  });
});

describe("1d the code is single-use, short-lived, and guesses are rate-limited", () => {
  const guess = (a, code, origin = APP) => fetch(`${a.base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify({ code }) });
  // Spec: Pairing.RateLimit
  it("after the allowed wrong guesses every pairing attempt, even with the right code, is 429 with retryAfterSec until the wait is over; the burned code is replaced", async () => {
    let t = 1_000_000;
    const a = await start({ now: () => t, maxPairFailures: 3 });
    const first = a.b.pairingCode;
    for (let i = 0; i < 3; i++) expect((await guess(a, "ZZZ-ZZZ")).status).toBe(401);
    const second = a.b.pairingCode;
    expect(second).not.toBe(first);
    const locked = await guess(a, second);
    expect(locked.status).toBe(429);
    expect((await locked.json()).retryAfterSec).toBeGreaterThan(0);
    t += 29_000;
    expect((await guess(a, second)).status).toBe(429);
    t += 2_000;
    expect((await guess(a, second)).status).toBe(200);
  });
  // Spec: Pairing.RateLimit
  it("each lock is longer than the one before it (the wait doubles, up to a cap), and a good pairing resets it", async () => {
    let t = 1_000_000;
    const a = await start({ now: () => t, maxPairFailures: 2 });
    const waits = [];
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 2; i++) await guess(a, "ZZZ-ZZZ");
      const r = await guess(a, "ZZZ-ZZZ");
      expect(r.status).toBe(429);
      waits.push((await r.json()).retryAfterSec);
      t += waits.at(-1) * 1000 + 1;
    }
    expect(waits[1]).toBeGreaterThan(waits[0]);
    expect(waits[2]).toBeGreaterThan(waits[1]);
  });
  // Spec: Pairing.RateLimit
  it("a good pairing starts the wait over: after burn, burn, a good pairing, the next burn waits the first (short) time again", async () => {
    let t = 1_000_000;
    const a = await start({ now: () => t, maxPairFailures: 1 });
    const burn = async () => { await guess(a, "ZZZ-ZZZ"); const r = await guess(a, "ZZZ-ZZZ"); expect(r.status).toBe(429); const w = (await r.json()).retryAfterSec; t += w * 1000 + 1; return w; };
    const w1 = await burn();
    const w2 = await burn();
    expect(w2).toBeGreaterThan(w1);
    expect((await guess(a, a.b.pairingCode)).status).toBe(200);
    expect(await burn()).toBe(w1);
  });
  // Spec: Pairing.RateLimit
  it("the control door (--code) gives a fresh code once the old one has expired", async () => {
    let t = 7_000_000;
    const a = await start({ now: () => t, controlToken: "c".repeat(64) });
    const get = async () => (await (await fetch(`${a.base}/control/code`, { headers: { "x-bridge-control": "c".repeat(64) } })).json()).code;
    const first = await get();
    t += 10 * 60_000 + 1_000;
    const second = await get();
    expect(second).not.toBe(first);
    expect(second).toBe(a.b.pairingCode);
  });
  const TOKEN = "c".repeat(64);
  const fresh = async (a, token = TOKEN) => fetch(`${a.base}/control/code`, { headers: { "x-bridge-control": token } });
  // Spec: Pairing.RateLimit — (hacker R2-2, tester F2) the person's `--code` (control door, token file) always has a way in: it clears the wrong-guess lock and the lock level, and
  // hands out a FRESH code. Anyone without the token cannot.
  it("--code clears the wrong-guess lock and issues a fresh code; a wrong token clears nothing; the next lock starts at the first step", async () => {
    let t = 1_000_000;
    const a = await start({ now: () => t, maxPairFailures: 1, controlToken: TOKEN });
    const burn = async () => { await guess(a, "ZZZ-ZZZ"); const r = await guess(a, "ZZZ-ZZZ"); expect(r.status).toBe(429); const w = (await r.json()).retryAfterSec; return w; };
    const w1 = await burn();
    t += w1 * 1000 + 1;
    const w2 = await burn(); // level 2: longer
    expect(w2).toBeGreaterThan(w1);
    const burned = a.b.pairingCode;
    expect((await fresh(a, "d".repeat(64))).status).toBe(401); // no token: nothing cleared
    expect((await guess(a, burned)).status).toBe(429);
    const r = await fresh(a);
    expect(r.status).toBe(200);
    const code = (await r.json()).code;
    expect(code).not.toBe(burned); // a fresh code, not the burned one
    expect((await guess(a, code)).status).toBe(200); // pairs at once, inside the lock's old wait
  });
  // Spec: Pairing.RateLimit — the lock LEVEL is cleared by --code too (not only by a good pairing): after two burns and a --code, the next burn waits the first step again.
  it("--code resets the lock level without any pairing", async () => {
    let t = 1_000_000;
    const a = await start({ now: () => t, maxPairFailures: 1, controlToken: TOKEN });
    const burn = async () => { await guess(a, "ZZZ-ZZZ"); const r = await guess(a, "ZZZ-ZZZ"); expect(r.status).toBe(429); const w = (await r.json()).retryAfterSec; t += w * 1000 + 1; return w; };
    const w1 = await burn();
    const w2 = await burn();
    expect(w2).toBeGreaterThan(w1);
    expect((await fresh(a)).status).toBe(200);
    expect(await burn()).toBe(w1);
  });
  // Spec: Pairing.RateLimit — the 5-guess burn and the 10-minute life are NOT weakened by clearing: after --code, 4 wrong guesses do not lock, the 5th does, and the new code still expires.
  it("after --code the allowed number of wrong guesses is still 5, and the fresh code still lives 10 minutes", async () => {
    let t = 1_000_000;
    const a = await start({ now: () => t, controlToken: TOKEN });
    for (let i = 0; i < 5; i++) await guess(a, "ZZZ-ZZZ");
    expect((await guess(a, a.b.pairingCode)).status).toBe(429);
    const code = (await (await fresh(a)).json()).code;
    for (let i = 0; i < 4; i++) expect((await guess(a, "ZZZ-ZZZ")).status).toBe(401);
    expect((await guess(a, code)).status).toBe(200); // 4 wrong did not lock
    const code2 = (await (await fresh(a)).json()).code;
    for (let i = 0; i < 5; i++) await guess(a, "ZZZ-ZZZ");
    expect((await guess(a, a.b.pairingCode)).status).toBe(429); // the 5th did
    const code3 = (await (await fresh(a)).json()).code;
    t += 10 * 60_000 + 1_000;
    expect((await guess(a, code3)).status).toBe(401); // expired after 10 minutes
    expect(code2).toBeTruthy();
  });
  // Spec: Pairing.RateLimit — the lock level decays back to the first step after one hour without a wrong guess, so a prodder cannot keep it at the cap for good.
  it("the lock level falls back to the first step after 1 hour without failures, and not before", async () => {
    let t = 1_000_000;
    const a = await start({ now: () => t, maxPairFailures: 1 });
    const burn = async () => { await guess(a, "ZZZ-ZZZ"); const r = await guess(a, "ZZZ-ZZZ"); expect(r.status).toBe(429); const w = (await r.json()).retryAfterSec; t += w * 1000 + 1; return w; };
    const w1 = await burn();
    const w2 = await burn();
    t += 58 * 60_000; // about 59 minutes quiet since the last wrong guess: not yet an hour
    const w3 = await burn();
    expect(w3).toBeGreaterThan(w2);
    expect(w2).toBeGreaterThan(w1);
    t += 61 * 60_000; // more than an hour quiet
    expect(await burn()).toBe(w1);
  });
  // Spec: Pairing.RateLimit
  it("a code is single-use: a second pairing with the same code fails", async () => {
    const a = await start();
    const code = a.b.pairingCode;
    expect((await guess(a, code)).status).toBe(200);
    expect((await guess(a, code)).status).toBe(401);
  });
  // Spec: Pairing.RateLimit
  it("a code lives 10 minutes: at 9:59 it works, at 10:01 it is refused and a new one is shown", async () => {
    let t = 5_000_000;
    const a = await start({ now: () => t });
    const code = a.b.pairingCode;
    t += 9 * 60_000 + 59_000;
    expect(a.b.pairingCode).toBe(code);
    const ok = await guess(a, code);
    expect(ok.status).toBe(200);
    const b = await start({ now: () => t }, "-2");
    const old = b.b.pairingCode;
    t += 10 * 60_000 + 1_000;
    expect((await guess(b, old)).status).toBe(401);
    expect(b.b.pairingCode).not.toBe(old);
    expect((await guess(b, b.b.pairingCode)).status).toBe(200);
  });
});

describe("1a the log line, 1b the log files are denied to a sandboxed turn", () => {
  // Spec: Pairing.NoFile
  it("the bridge's own log never holds a pairing code: neither at a pairing nor after one", async () => {
    const a = await start();
    const code = a.b.pairingCode;
    await pairWith(a, { origin: GOOD });
    const next = a.b.pairingCode;
    const text = a.lines.join("\n");
    expect(text).not.toContain(code);
    expect(text).not.toContain(next);
    expect(text).toMatch(/pairing code issued \(not logged\)/);
  });
  // Spec: Pairing.LogsDenied
  it("bridgeLogPlaces: macOS names the log, its label variant and the rotated copies; Windows names the whole log folder; Linux has no bridge log", () => {
    const home = "/Users/p";
    const mac = bridgeLogPlaces(home, "darwin", DEFAULT_LABEL, {});
    expect(mac).toEqual(expect.arrayContaining([`${home}/Library/Logs/gilb-claude-code-bridge.log`, `${home}/Library/Logs/${DEFAULT_LABEL}.log`, `${home}/Library/Logs/gilb-claude-code-bridge*`, `${home}/Library/Logs/${DEFAULT_LABEL}*`]));
    expect(bridgeLogPlaces(home, "darwin", "com.other.x", {})).toEqual(expect.arrayContaining([`${home}/Library/Logs/com.other.x.log`, `${home}/Library/Logs/com.other.x*`]));
    expect(bridgeLogPlaces("C:\\Users\\p", "win32", DEFAULT_LABEL, { LOCALAPPDATA: "D:\\AppData\\Local" })).toEqual(["D:\\AppData\\Local\\gilb-claude-code-bridge"]);
    expect(bridgeLogPlaces("C:\\Users\\p", "win32", DEFAULT_LABEL, {})).toEqual(["C:\\Users\\p\\AppData\\Local\\gilb-claude-code-bridge"]);
    expect(bridgeLogPlaces(home, "linux", DEFAULT_LABEL, {})).toEqual([]);
  });
  const settingsOf = (run) => JSON.parse(run.argv[run.argv.indexOf("--settings") + 1]);
  // Spec: Pairing.LogsDenied
  it.each([["folder mode", false], ["computer mode", true]])("MOCK (the emitted settings, not the real sandbox): %s names every bridge log place in denyRead (and, in computer mode, denyWrite) and the file tools' Read rules", async (_n, full) => {
    const a = await start(full ? { fullAccess: true } : {});
    const c = await pairWith(a, { origin: GOOD });
    await fetch(`${a.base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": c.secret, ...c.headers }, body: JSON.stringify({ system: "s", prompt: "hello", mode: "code", project: "p1" }) }).then((r) => r.text());
    const s = settingsOf(rowsOf(a, "run").at(-1));
    for (const place of bridgeLogPlaces(a.home, "darwin", DEFAULT_LABEL, {})) {
      expect(s.sandbox.filesystem.denyRead, place).toContain(place);
      if (full) expect(s.sandbox.filesystem.denyWrite, place).toContain(place); // folder mode writes only inside the project already
      // A darwin target: the rule is `//` + the place, or `/` + it when it starts with `/`; the same string-to-rule step on every host (the home of this test is a folder of the host).
      expect(s.permissions.deny, place).toContain(`Read(${place.startsWith("/") ? "/" : "//"}${place})`);
    }
  });
  // Spec: Pairing.LogsDenied
  // A home whose folder name holds backslashes (only a POSIX host can make one): a Windows target must turn each into `/`, a darwin target must leave it; process.platform (the host) must not decide.
  it.skipIf(process.platform === "win32")("MOCK (the emitted settings, not the real sandbox): a Windows code turn gets its file-tool rules in the Windows form on any host (the target is the turn's platform, not process.platform)", async () => {
    dir ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "pairhard-")));
    const h = path.join(dir, "C:\\Users\\kai");
    fs.mkdirSync(path.join(h, "Code", "p1"), { recursive: true });
    const a = await start({ fullAccess: true, codePlatform: "win32", home: h, workspace: fs.realpathSync.native(path.join(h, "Code")) });
    const c = await pairWith(a, { origin: GOOD });
    await fetch(`${a.base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": c.secret, ...c.headers }, body: JSON.stringify({ system: "s", prompt: "hello", mode: "code", project: "p1" }) }).then((r) => r.text());
    const deny = settingsOf(rowsOf(a, "run").at(-1)).permissions.deny;
    const root = h.replace(/\\/g, "/");
    for (const t of ["Read", "Edit"]) for (const p of [".ssh", ".aws", ".base-deploy", "Developer/.base-deploy"]) {
      expect(deny, `${t} ${p}`).toContain(`${t}(/${root}/${p})`);
      expect(deny, `${t} ${p}/**`).toContain(`${t}(/${root}/${p}/**)`);
    }
    expect(deny.filter((r) => r.includes("\\")), "no backslash in a rule for a Windows target").toEqual([]);
  });
});

describe("T1.4 from inside a sandboxed turn (UNPROVEN here)", () => {
  // Spec: Pairing.LogsDenied
  it("approve without the pairing secret is 401 (REAL route); reading the log from the real Claude Code sandbox is UNPROVEN: the real binary needs a logged-in account and is not run here", async () => {
    const a = await start();
    const c = await pairWith(a, { origin: GOOD });
    const card = await askCard(a, c);
    for (const secret of [undefined, "", "f".repeat(64)]) {
      const r = await fetch(`${a.base}/v1/actions/approve`, { method: "POST", headers: { "content-type": "application/json", origin: GOOD, ...(secret !== undefined ? { "x-bridge-secret": secret } : {}) }, body: JSON.stringify({ requestId: card.requestId, hash: card.hash }) });
      expect(r.status).toBe(401);
    }
    expect(a.deps.runs).toEqual([]);
  });
});
