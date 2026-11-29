#!/usr/bin/env node
/**
 * Browser proof for the relay window's key and proof headers (0.5.0; not part of `npm test`). Runs the BUILT bridge/bridge.mjs in this process on a free port, with a
 * scratch state folder (a temp dir, never ~/.gilb-claude-code-bridge), a mock shipper and the stand-in claude, and plays an https opener page at https://gilb.com
 * (served by context.route) that opens the bridge window. In each browser engine given (default: webkit and chromium) it checks:
 *   1  the page pairs through the window and gets its secret, and the answer the page got has NO relayKey
 *   2  a ship is asked for in a turn through the window, the card is read, and the approve through the window is 202 and the mock ship runs once
 *   3  across the whole flow, no message the opener received holds the relay key (hex, base64, base64url, raw, upper-case): the opener logs every message
 *   4  the relay page and /relay.js have CSP "default-src 'self'; frame-ancestors 'none'..." and X-Frame-Options DENY, and the page has no inline script
 *   5  a replay of the captured approve (headers and body as the browser sent them) is 403 relay-unproven; a forged request with the right secret but no or a made-up MAC is 403
 *   6  an opener at https://evil.example gets no answer from the window (its messages are dropped), and a frame of /relay does not show the window
 *   7  after the opener navigates to evil.example, the window drops the next message from the new page
 * Run (the folder with playwright-core and its browsers):  PW=<path to playwright-core> node scripts/check-relay-proof-browser.mjs [webkit] [chromium]
 * Exit 0 only if every check passed in every engine.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { makeOpenSshKey } from "../src/shipKeyFixture.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pw = await import(process.env.PW ? pathToFileURL(path.join(process.env.PW, "index.mjs")).href : "playwright-core");
const OPENER = "https://gilb.com";
const EVIL = "https://evil.example";
const engines = process.argv.slice(2).length ? process.argv.slice(2) : ["webkit", "chromium"];

let failed = false;
const say = (ok, name, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ": " + detail : ""}`); if (!ok) failed = true; };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relay-proof-"));
const home = path.join(dir, "home");
const stateDir = path.join(home, ".gilb-claude-code-bridge");
const ws = path.join(home, "MyCode");
fs.mkdirSync(path.join(ws, "p1"), { recursive: true });
fs.mkdirSync(path.join(stateDir, "ship"), { recursive: true });
fs.writeFileSync(path.join(stateDir, "ship", "gilb_ship_kai-bridge"), makeOpenSshKey().text, { mode: 0o600 });
const logFile = path.join(dir, "claude.log");
const pairingsFile = path.join(stateDir, "pairings.json");
const runs = [];
const LIVE = "a".repeat(40);
const TARGET = "b".repeat(40);
const deps = {
  isMock: true,
  async fetchVersion() { return LIVE; }, async onMain() { return true; },
  async range(live, head) { return { relation: "ahead", prs: [{ number: 7, title: "t", mergedBy: "kai", merged: true, review: "approved" }], aheadBy: 1, commits: [head], noPr: [], mergeBase: live }; },
  async ci() { return "success"; }, async changelogDryRun() { return { available: true, uncovered: [] }; },
  async run(argv, env, onLine) { runs.push(argv); onLine("shipped"); return 0; }, async gather() { return { pr: 1 }; },
};
const bridge = createBridge({
  port: 0, claudeBin: path.join(root, "src/fake-claude.mjs"), allowedOrigins: [OPENER], workDir: path.join(dir, "work"), home, workspace: fs.realpathSync.native(ws), stateDir, pairingsFile,
  codePlatform: "darwin", codeEnvExtraPrefixes: ["FAKE_"], env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, sandboxWritableAreas: [], shipOrigin: OPENER, shipProjects: ["p1"], shipDeps: deps,
});
await bridge.start();
const base = `http://127.0.0.1:${bridge.port}`;

const openerHtml = (who) => `<!doctype html><button id="open">open</button><script>
  window.popup = null; window.msgs = []; const waiters = new Map(); let n = 0;
  addEventListener("message", (ev) => {
    if (ev.source !== window.popup) return;
    window.msgs.push({ origin: ev.origin, data: ev.data });   // everything the window ever sent this page
    const m = ev.data || {};
    if (waiters.has(m.id) && (m.type === "gilb-bridge-res" || m.type === "gilb-bridge-end" || m.type === "gilb-bridge-err")) waiters.get(m.id)(m);
  });
  document.getElementById("open").onclick = () => { window.popup = window.open(${JSON.stringify(base + "/relay")}, "gilb-bridge", "width=420,height=200"); };
  window.relay = (req, ms = 8000) => new Promise((resolve) => {
    const id = ++n; const t = setTimeout(() => resolve({ type: "timeout" }), ms);
    waiters.set(id, (m) => { clearTimeout(t); waiters.delete(id); resolve(m); });
    window.popup.postMessage({ type: "gilb-bridge-req", id, ...req }, ${JSON.stringify(base)});
  });
</script><!-- ${who} -->`;

const spellings = (key) => { const b = Buffer.from(key, "hex"); return [key, key.toUpperCase(), b.toString("base64"), b.toString("base64url"), b.toString("latin1")]; };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const askShip = JSON.stringify([{ tool: "request_action", arguments: { kind: "ship.backend", args: { sha: TARGET } } }]);

async function oneEngine(name) {
  console.log(`--- ${name} ---`);
  const browser = await pw[name].launch();
  const context = await browser.newContext();
  const ok = (c, n, d) => say(c, `[${name}] ${n}`, d);
  try {
    await context.route(`${OPENER}/proof`, (r) => r.fulfill({ contentType: "text/html", body: openerHtml("gilb") }));
    await context.route(`${EVIL}/proof`, (r) => r.fulfill({ contentType: "text/html", body: openerHtml("evil") }));
    await context.route(`${EVIL}/frame`, (r) => r.fulfill({ contentType: "text/html", body: `<iframe id="f" src="${base}/relay" width="300" height="100"></iframe>` }));
    const page = await context.newPage();
    await page.goto(`${OPENER}/proof`);
    const popupP = page.waitForEvent("popup");
    await page.click("#open");
    const popup = await popupP;
    const sent = []; // what the browser itself sent from the window: url, method, headers, body
    popup.on("request", (rq) => { if (rq.url().includes("/v1/")) sent.push({ url: rq.url(), method: rq.method(), headers: rq.headers(), body: rq.postData() }); });
    await page.waitForFunction(() => window.msgs.some((m) => m.data && m.data.type === "gilb-bridge-ready"), null, { timeout: 10000 });
    const json = { "content-type": "application/json" };

    // 1 pair through the window
    const pair = await page.evaluate((c) => window.relay({ path: "/v1/pair", method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: c }) }), bridge.pairingCode);
    const pb = JSON.parse(pair.body || "null");
    ok(pair.status === 200 && /^[0-9a-f]{64}$/.test(pb?.secret ?? ""), "pairing through the window gives the page a secret", `status ${pair.status}`);
    ok(pb && !("relayKey" in pb) && Object.keys(pb).join() === "secret", "the answer the page got has no relayKey", Object.keys(pb ?? {}).join());
    const secret = pb.secret;
    const H = { ...json, "x-bridge-secret": secret };
    const saved = JSON.parse(fs.readFileSync(pairingsFile, "utf8")).pairings;
    const key = saved.filter((r) => typeof r.relayKey === "string").at(-1)?.relayKey ?? "";
    ok(/^[0-9a-f]{64}$/.test(key), "the bridge made and kept a relay key for this pairing (read from its own pairings file)");

    // 2 a ship asked for in a turn, the card read, the approve through the window
    const nTurn = sent.length;
    await page.evaluate((a) => window.relay({ path: "/v1/turn", method: "POST", headers: a.h, body: JSON.stringify({ system: "s", prompt: `REQACT:${a.ask}`, mode: "code", project: "p1" }) }, 20000), { h: H, ask: askShip });
    ok(sent.length > nTurn && !!sent[sent.length - 1].headers["x-gilb-relay-mac"], "the turn request carried the proof headers the window made", Object.keys(sent.at(-1) ?? {}).length ? `mac ${String(sent.at(-1).headers["x-gilb-relay-mac"]).slice(0, 8)}...` : "");
    let card = null;
    for (let i = 0; i < 40 && !card; i++) {
      const list = await page.evaluate((h) => window.relay({ path: "/v1/actions/requests", method: "POST", headers: h, body: "{}" }), H);
      card = JSON.parse(list.body || "{}").requests?.[0]?.card ?? null;
      if (!card) await sleep(150);
    }
    ok(!!card, "the ship card is read through the window", card?.kind);
    const before = runs.length;
    const nAp = sent.length;
    const ap = await page.evaluate((a) => window.relay({ path: "/v1/actions/approve", method: "POST", headers: a.h, body: JSON.stringify({ requestId: a.id, hash: a.hash }) }), { h: H, id: card.requestId, hash: card.hash });
    ok(ap.status === 202, "the approve through the window is 202 (a relay pairing approved a ship)", `status ${ap.status} ${ap.body}`);
    for (let i = 0; i < 40 && runs.length === before; i++) await sleep(100);
    ok(runs.length === before + 1, "the mock ship ran once");

    // 3 the key is in nothing the opener received
    const all = JSON.stringify(await page.evaluate(() => window.msgs));
    const found = spellings(key).filter((x) => all.includes(x) || all.includes(JSON.stringify(x).slice(1, -1)));
    ok(found.length === 0, "no message the opener received holds the relay key in any spelling", `${(await page.evaluate(() => window.msgs.length))} messages scanned`);

    // 4 headers and no inline script
    const rp = await context.request.get(`${base}/relay`);
    const csp = rp.headers()["content-security-policy"];
    ok(csp === "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" && rp.headers()["x-frame-options"] === "DENY", "the relay page has CSP default-src 'self' + frame-ancestors 'none' and X-Frame-Options DENY", csp);
    const html = await rp.text();
    ok(!/<script>|<script [^>]*>[^<]/.test(html.replace('<script src="/relay.js"></script>', "")) && !/ on\w+=|style=/.test(html), "the page has no inline script, handler or style");
    const rj = await context.request.get(`${base}/relay.js`);
    ok(rj.headers()["content-security-policy"] === csp && rj.headers()["x-frame-options"] === "DENY", "/relay.js has the same headers");

    // 5 replay and forgery (the request exactly as the browser sent it)
    const real = sent.slice(nAp).find((r) => r.url.endsWith("/v1/actions/approve"));
    ok(!!real && !!real.headers["x-gilb-relay-mac"] && !!real.headers["x-gilb-relay-nonce"], "the approve the browser sent carries mac, nonce and ts", real ? Object.keys(real.headers).filter((k) => k.startsWith("x-gilb")).join(",") : "not captured");
    const drop = new Set(["host", "content-length", "connection", "accept-encoding", "accept-language", "sec-fetch-mode", "sec-fetch-site", "sec-fetch-dest", "user-agent", "referer", "accept"]);
    const copy = (h, over = {}) => ({ ...Object.fromEntries(Object.entries(h).filter(([k]) => !drop.has(k))), ...over });
    const replayAt = async (over, body = real.body) => { const r = await fetch(`${base}/v1/actions/approve`, { method: "POST", headers: copy(real.headers, over), body }); return { status: r.status, json: await r.json().catch(() => null) }; };
    await sleep(1000);
    const r1 = await replayAt({});
    ok(r1.status === 403 && r1.json?.code === "relay-unproven", "a replay of the captured approve after 1 s is refused 403 relay-unproven", JSON.stringify(r1));
    const r2 = await replayAt({ "x-gilb-relay-mac": "0".repeat(64), "x-gilb-relay-nonce": crypto.randomBytes(8).toString("hex") });
    ok(r2.status === 403 && r2.json?.code === "relay-unproven", "a forged MAC with the real secret is refused", JSON.stringify(r2));
    const strip = copy(real.headers); for (const k of ["x-gilb-relay-mac", "x-gilb-relay-nonce", "x-gilb-relay-ts"]) delete strip[k];
    const r3 = await (await fetch(`${base}/v1/actions/approve`, { method: "POST", headers: strip, body: real.body })).json();
    ok(r3.code === "relay-unproven", "the same request without any proof headers (a program that only knows the secret) is refused", JSON.stringify(r3));
    ok(runs.length === before + 1, "still exactly one ship ran");

    // 6 evil opener and a frame
    const ep = await context.newPage();
    await ep.goto(`${EVIL}/proof`);
    const pe = ep.waitForEvent("popup"); await ep.click("#open"); const evilPop = await pe;
    const nEvil = sent.length;
    const evilReply = await ep.evaluate(() => window.relay({ path: "/v1/hello", method: "GET", headers: {} }, 2500));
    ok(evilReply.type === "timeout", "an opener at https://evil.example gets no answer from the window", evilReply.type);
    ok((await ep.evaluate(() => window.msgs.length)) === 0, "and received no message at all (not even 'ready')");
    void evilPop;
    // 6b a window opened afresh keeps the key (localStorage of the bridge origin): the page approves again with the SAME pairing, no new code
    const keyIn = (pg) => pg.evaluate(() => Object.values(JSON.parse(localStorage.getItem("gilb-relay-keys") || "{}")));
    ok((await keyIn(popup)).includes(key), "the key is in the window origin's localStorage");
    const readyBefore = await page.evaluate(() => window.msgs.filter((m) => m.data && m.data.type === "gilb-bridge-ready").length);
    await popup.close();
    const p2P = page.waitForEvent("popup"); await page.click("#open"); const popup2 = await p2P;
    popup2.on("request", (rq) => { if (rq.url().includes("/v1/")) sent.push({ url: rq.url(), method: rq.method(), headers: rq.headers(), body: rq.postData() }); });
    await page.waitForFunction((n) => window.msgs.filter((m) => m.data && m.data.type === "gilb-bridge-ready").length > n, readyBefore, { timeout: 10000 });
    const before2 = runs.length;
    await page.evaluate((a) => window.relay({ path: "/v1/turn", method: "POST", headers: a.h, body: JSON.stringify({ system: "s", prompt: `REQACT:${a.ask}`, mode: "code", project: "p1" }) }, 20000), { h: H, ask: askShip });
    let card2 = null;
    for (let i = 0; i < 40 && !card2; i++) {
      const list = await page.evaluate((h) => window.relay({ path: "/v1/actions/requests", method: "POST", headers: h, body: "{}" }), H);
      card2 = (JSON.parse(list.body || "{}").requests ?? []).map((x) => x.card).find((c) => c.status !== "done" && c.requestId !== card.requestId) ?? null;
      if (!card2) await sleep(150);
    }
    const ap2 = card2 ? await page.evaluate((a) => window.relay({ path: "/v1/actions/approve", method: "POST", headers: a.h, body: JSON.stringify({ requestId: a.id, hash: a.hash }) }), { h: H, id: card2.requestId, hash: card2.hash }) : { status: 0 };
    ok(ap2.status === 202, "a new window (no new pairing) approves a second ship with the stored key", `status ${ap2.status}`);
    for (let i = 0; i < 40 && runs.length === before2; i++) await sleep(100);
    ok(runs.length === before2 + 1, "and the mock ship ran");
    const all2 = JSON.stringify(await page.evaluate(() => window.msgs));
    ok(spellings(key).every((x) => !all2.includes(x)), "still no message to the opener holds the key");
    // unpair through the window: the key goes from localStorage and the bridge forgets the pairing
    const un = await page.evaluate((h) => window.relay({ path: "/v1/unpair", method: "POST", headers: h, body: "{}" }), H);
    ok((await keyIn(popup2)).length === 0 || !(await keyIn(popup2)).includes(key), "after unpair the key is gone from the window's storage", `unpair status ${un.status}`);
    const after = await page.evaluate((h) => window.relay({ path: "/v1/actions/requests", method: "POST", headers: h, body: "{}" }), H);
    ok(after.status === 401, "and the old secret is refused by the bridge", `status ${after.status}`);

    // 7 the opener navigates away while the window is open (a page of its own, paired through the window first, so the window holds a bound origin)
    const np = await context.newPage();
    await np.goto(`${OPENER}/proof`);
    const pn = np.waitForEvent("popup"); await np.click("#open"); const navPop = await pn;
    const nNav = sent.length;
    navPop.on("request", (rq) => { if (rq.url().includes("/v1/")) sent.push({ url: rq.url() }); });
    await np.waitForFunction(() => window.msgs.some((m) => m.data && m.data.type === "gilb-bridge-ready"), null, { timeout: 10000 });
    const hello = await np.evaluate(() => window.relay({ path: "/v1/hello", method: "GET", headers: {} }));
    ok(hello.status === 200, "(control) before it navigates, the opener's hello is answered", `status ${hello.status}`);
    const nBefore = sent.length;
    await np.goto(`${EVIL}/proof`);
    const reached = await np.evaluate(() => { const w = window.open("", "gilb-bridge"); window.popup = w; return !!w && w !== window; });
    const navReply = reached ? await np.evaluate(() => window.relay({ path: "/v1/hello", method: "GET", headers: {} }, 2500)) : { type: "no-window" };
    ok(navReply.type === "timeout" || navReply.type === "no-window", "after the opener navigated to evil.example, the window drops its next message", `${navReply.type}${reached ? "" : " (the new page could not even reach the window)"}`);
    ok(sent.length === nBefore, "and the window made no request for it");
    void nNav;
    // 8 a frame of /relay (last: in WebKit a refused frame can take the context down, so it gets a context of its own)
    const c2 = await browser.newContext();
    try {
      await c2.route(`${EVIL}/frame`, (r) => r.fulfill({ contentType: "text/html", body: `<iframe id="f" src="${base}/relay" width="300" height="100"></iframe>` }));
      const fp = await c2.newPage();
      await fp.goto(`${EVIL}/frame`);
      await sleep(1500);
      const fr = fp.frames().find((f) => f !== fp.mainFrame());
      const inner = fr ? await fr.content().catch(() => "") : "";
      ok(!inner.includes("Claude Code bridge window"), "a page that frames /relay does not get the window (frame refused)", `frame content ${inner.length} bytes`);
    } finally { await c2.close().catch(() => {}); }
    void nEvil;
  } catch (e) {
    say(false, `[${name}] script`, e.stack || String(e));
  } finally {
    await browser.close().catch(() => {});
  }
}

try {
  for (const e of engines) await oneEngine(e);
} finally {
  await bridge.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
