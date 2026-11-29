/**
 * The guards INSIDE the relay page's script, run as the browser would run them.
 * The page is built by the real `relayPage()` from the built bridge/bridge.mjs (the file the other tests import); its inline
 * script is pulled out of the html and run in a node:vm context with a hand-made window, document, location and fetch.
 * One source of truth: the script text in bridge.ts. Nothing here copies the guards.
 */
import { describe, expect, it } from "vitest";
import vm from "node:vm";
import crypto from "node:crypto";
import * as RA from "./releaseAuthority.ts";
import { relayPage } from "../bridge/bridge.mjs";

const GILB = "https://gilb.com";
const OTHER = "https://other.example";
const EVIL = "https://evil.example";
const SELF = "http://127.0.0.1:47821";

/** Runs the page script. Returns helpers to post a message "from" a source/origin and to read what the page did. */
function boot({ pending = false, ship = "", storage = {}, fetchBody = "{}", fetchStatus = 200 } = {}) {
  const { script } = relayPage([GILB, OTHER], ship);
  const m = [null, script];
  const sent = []; // what the page posted to its opener: { msg, target }
  const fetches = []; // what the page fetched: { url, init }
  const opener = { closed: false, postMessage: (msg, target) => sent.push({ msg, target }) };
  const status = { textContent: "" };
  const intervals = []; // the page's setInterval callbacks
  const aborted = []; // the paths of requests whose fetch was aborted (only when `pending`)
  let handler = null;
  let counter = 0;
  const win = {
    opener,
    document: { getElementById: () => status },
    location: { origin: SELF },
    addEventListener: (type, fn) => {
      if (type === "message") handler = fn;
    },
    setInterval: (fn) => {
      intervals.push(fn);
      return 0;
    },
    fetch: (url, init) => {
      fetches.push({ url, init });
      if (pending) {
        // A request that never answers, like a turn's stream: it ends only when the page's signal aborts it.
        return new Promise((_, reject) => init.signal.addEventListener("abort", () => { aborted.push(url); reject(new Error("aborted")); }));
      }
      return Promise.resolve({
        status: typeof fetchStatus === "function" ? fetchStatus(url, init) : fetchStatus,
        headers: { get: (k) => (k === "content-type" ? "application/json" : null) },
        text: () => Promise.resolve(typeof fetchBody === "function" ? fetchBody(url, init) : fetchBody),
      });
    },
  };
  const ctx = vm.createContext({
    window: win,
    document: win.document,
    location: win.location,
    addEventListener: win.addEventListener,
    setInterval: win.setInterval,
    fetch: win.fetch,
    localStorage: { getItem: (k) => storage[k] ?? null, setItem: (k, v) => { storage[k] = String(v); } },
    crypto: { getRandomValues: (a) => { counter += 1; for (let i = 0; i < a.length; i++) a[i] = (i * 37 + counter) & 255; return a; } },
    TextEncoder,
    URL,
    AbortController,
    TextDecoder,
  });
  vm.runInContext(m[1], ctx);
  expect(handler).toBeTypeOf("function");
  const post = (data, { source = opener, origin = GILB } = {}) => handler({ data, source, origin });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const replies = () => sent.filter((s) => s.msg.type !== "gilb-bridge-ready");
  return { post, settle, sent, fetches, opener, status, replies, intervals, aborted, storage };
}

const req = (path, extra = {}) => ({ type: "gilb-bridge-req", id: "1", path, ...extra });

describe("relay page script guards", () => {
  it("says ready to each allowed origin only, and answers a good request through fetch", async () => {
    const p = boot();
    expect(p.sent.map((s) => s.target)).toEqual([GILB, OTHER]);
    p.post(req("/v1/hello"));
    await p.settle();
    expect(p.fetches.length).toBe(1);
    expect(p.fetches[0].url).toBe("/v1/hello");
    expect(p.replies().map((r) => r.msg.type)).toEqual(["gilb-bridge-head", "gilb-bridge-res"]);
  });

  it("ignores a message whose source is not the opener", async () => {
    const p = boot();
    p.post(req("/v1/hello"), { source: { postMessage() {} } });
    p.post(req("/v1/hello"), { source: null });
    await p.settle();
    expect(p.fetches.length).toBe(0);
    expect(p.replies().length).toBe(0);
  });

  it("ignores a message from an origin that is not on the allow-list", async () => {
    const p = boot();
    for (const origin of [EVIL, SELF, "null", ""]) p.post(req("/v1/hello"), { origin });
    await p.settle();
    expect(p.fetches.length).toBe(0);
    expect(p.replies().length).toBe(0);
    expect(p.status.textContent).toBe("");
  });

  it("binds to the first accepted origin and ignores a second listed origin", async () => {
    const p = boot();
    p.post(req("/v1/hello"), { origin: GILB });
    await p.settle();
    const before = p.fetches.length;
    p.post(req("/v1/hello", { id: "2" }), { origin: OTHER });
    p.post({ type: "gilb-bridge-abort", id: "1" }, { origin: OTHER });
    await p.settle();
    expect(p.fetches.length).toBe(before);
    expect(p.replies().every((r) => r.target === GILB)).toBe(true);
    expect(p.status.textContent).toBe(`Connected to ${GILB}`);
  });

  it.each([
    "/v1/../control/code",
    "/v1/%2e%2e/control/code",
    "/v1/%2E%2E/control/unpair-all",
    "/v1/hello/../../control/code",
    "/v1",
    "/V1/hello",
    "/relay",
    "/control/code",
    "//evil.example/v1/hello",
    "/\\evil.example/v1/hello",
    "http://evil.example/v1/hello",
    "https://gilb.com/v1/hello",
    "",
  ])("refuses path %j and never fetches", async (path) => {
    const p = boot();
    p.post(req(path));
    await p.settle();
    expect(p.fetches.length).toBe(0);
    expect(p.replies()).toEqual([{ msg: { type: "gilb-bridge-err", message: "Not an allowed request.", id: "1" }, target: GILB }]);
  });

  it("refuses odd methods and non-string paths", async () => {
    const p = boot();
    for (const method of ["PUT", "DELETE", "post", "OPTIONS", "HEAD"]) p.post(req("/v1/hello", { method }));
    p.post(req(null));
    p.post(req({ toString: () => "/control/code" }, {}));
    await p.settle();
    // a path object that stringifies to /control/code is still outside /v1/
    expect(p.fetches.length).toBe(0);
  });

  it("drops headers outside the whitelist and sets x-gilb-relay-origin last, to the bound origin", async () => {
    const p = boot();
    p.post(
      req("/v1/hello", {
        headers: {
          "Content-Type": "application/json",
          "x-bridge-secret": "s3",
          Accept: "*/*",
          "x-gilb-relay-origin": EVIL,
          "X-Gilb-Relay-Origin": OTHER,
          cookie: "a=b",
          host: "evil.com",
          origin: EVIL,
          authorization: "Bearer x",
        },
      }),
    );
    await p.settle();
    expect(p.fetches.length).toBe(1);
    expect(p.fetches[0].init.headers).toEqual({
      "content-type": "application/json",
      "x-bridge-secret": "s3",
      accept: "*/*",
      "x-gilb-relay-origin": GILB,
    });
  });
});

describe("relay page: the opener goes away (0.3.2)", () => {
  const open = (p, n) => {
    for (let i = 1; i <= n; i++) p.post(req("/v1/turn", { id: String(i), method: "POST", body: "{}" }));
  };

  it("a gilb-bridge-bye from the page aborts every open request, and tells each one it was aborted", async () => {
    const p = boot({ pending: true });
    open(p, 2);
    await p.settle();
    expect(p.fetches.length).toBe(2);
    expect(p.aborted).toEqual([]);
    p.post({ type: "gilb-bridge-bye" });
    await p.settle();
    expect(p.aborted).toEqual(["/v1/turn", "/v1/turn"]);
    expect(p.replies().map((r) => r.msg.message)).toEqual(["aborted", "aborted"]);
  });

  it("the opener closing aborts them too (the window's own check)", async () => {
    const p = boot({ pending: true });
    open(p, 1);
    await p.settle();
    expect(p.intervals.length).toBe(1);
    p.intervals[0](); // the opener is still there: nothing happens
    await p.settle();
    expect(p.aborted).toEqual([]);
    p.opener.closed = true;
    p.intervals[0]();
    await p.settle();
    expect(p.aborted).toEqual(["/v1/turn"]);
    expect(p.status.textContent).toMatch(/has closed/);
  });

  it("a bye from a page that is not the opener, or from another origin, aborts nothing", async () => {
    const p = boot({ pending: true });
    open(p, 1);
    await p.settle();
    p.post({ type: "gilb-bridge-bye" }, { source: { postMessage() {} } });
    p.post({ type: "gilb-bridge-bye" }, { origin: EVIL });
    p.post({ type: "gilb-bridge-bye" }, { origin: OTHER }); // allowed, but the window is bound to the first origin
    await p.settle();
    expect(p.aborted).toEqual([]);
  });
});

// --- 0.5.0: the relay key stays in this window; the proof headers are made here ---------------------------------------------------
// Spec: Chat.ApprovedActions.SafariApprove — the bridge window keeps the relay key and computes the proof per relayed request; it never posts the key to the opener
const KEY = crypto.randomBytes(32);
const KEY_HEX = KEY.toString("hex");
const SECRET = "s".repeat(64);
const PAIR_ANSWER = JSON.stringify({ secret: SECRET, relayKey: KEY_HEX });
const answer = (url) => (String(url).startsWith("/v1/pair") ? PAIR_ANSWER : "{}");
/** Every spelling of the key that could be found in a message: hex, base64 and base64url of the bytes, the raw bytes as latin1, and the hex upper-cased. */
const spellings = () => [KEY_HEX, KEY_HEX.toUpperCase(), KEY.toString("base64"), KEY.toString("base64url"), KEY.toString("latin1"), KEY.toString("base64").replace(/=+$/, "")];
const leaks = (sent) => { const all = JSON.stringify(sent); return spellings().filter((x) => all.includes(JSON.stringify(x).slice(1, -1)) || all.includes(x)); };
const proofOf = (init) => ({ ts: init.headers["x-gilb-relay-ts"], nonce: init.headers["x-gilb-relay-nonce"], mac: init.headers["x-gilb-relay-mac"] });
const expectMac = (init, method, path, body, origin = GILB) => {
  const p = proofOf(init);
  const want = RA.relayMac(KEY_HEX, RA.relayMacInput(method, path, body, origin, p.nonce, p.ts));
  return { p, want };
};

describe("the relay key and the proof headers (0.5.0)", () => {
  it("strips relayKey from the pairing answer before it is posted, and the page still gets its secret", async () => {
    const p = boot({ ship: GILB, fetchBody: answer });
    p.post(req("/v1/pair", { method: "POST", body: JSON.stringify({ code: "123456" }) }));
    await p.settle();
    const res = p.replies().find((r) => r.msg.type === "gilb-bridge-res");
    expect(JSON.parse(res.msg.body)).toEqual({ secret: SECRET });
    expect(res.target).toBe(GILB);
    expect(leaks(p.sent)).toEqual([]);
  });

  it("a pairing answer without a key is passed on unchanged", async () => {
    const p = boot({ ship: GILB, fetchBody: JSON.stringify({ secret: SECRET }) });
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    expect(p.replies().find((r) => r.msg.type === "gilb-bridge-res").msg.body).toBe(JSON.stringify({ secret: SECRET }));
  });

  it("a pairing answer that is not JSON is never passed on as it was (a key could hide in it)", async () => {
    const p = boot({ ship: GILB, fetchBody: () => "relayKey=" + KEY_HEX });
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    expect(leaks(p.sent)).toEqual([]);
  });

  it("after pairing, a request with that secret carries ts, nonce and a MAC the bridge's own check accepts; the key is in no message", async () => {
    const p = boot({ ship: GILB, fetchBody: answer });
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    const body = JSON.stringify({ requestId: "r1", hash: "h1" });
    p.post(req("/v1/actions/approve?x=1", { id: "2", method: "POST", body, headers: { "x-bridge-secret": SECRET, "content-type": "application/json" } }));
    await p.settle();
    const init = p.fetches.at(-1).init;
    const { p: pr, want } = expectMac(init, "POST", "/v1/actions/approve?x=1", body);
    expect(pr.mac).toBe(want);
    expect(Math.abs(Date.now() - Number(pr.ts))).toBeLessThan(5000);
    // the bridge's own verdict on exactly these headers
    const req2 = { authOrigin: SELF, shipOrigin: GILB, method: "POST", path: "/v1/actions/approve?x=1", body, origin: SELF, host: "127.0.0.1:47821", remoteAddress: "127.0.0.1", port: 47821, nowMs: Date.now(), nonces: RA.createNonceCache(), headers: init.headers };
    expect(RA.relayProof({ kind: "relay", relayKey: KEY_HEX, attestedOrigin: GILB }, req2)).toEqual({ ok: true });
    expect(leaks(p.sent)).toEqual([]);
  });

  it("the MAC is right for bodies of every padding length, an empty body, a GET and a body with non-ASCII text", async () => {
    const p = boot({ ship: GILB, fetchBody: answer });
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    const bodies = ["", "a", "é€😀", ...[54, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000].map((n) => "x".repeat(n))];
    let i = 10;
    for (const body of bodies) {
      p.post(req("/v1/actions/status", { id: String(i++), method: "POST", body, headers: { "x-bridge-secret": SECRET } }));
      await p.settle();
      const { p: pr, want } = expectMac(p.fetches.at(-1).init, "POST", "/v1/actions/status", body);
      expect(pr.mac, `body length ${body.length}`).toBe(want);
    }
    p.post(req("/v1/actions/requests", { id: "99", method: "GET", headers: { "x-bridge-secret": SECRET } }));
    await p.settle();
    const { p: gp, want } = expectMac(p.fetches.at(-1).init, "GET", "/v1/actions/requests", "");
    expect(gp.mac).toBe(want);
  });

  it("every request has its own nonce", async () => {
    const p = boot({ ship: GILB, fetchBody: answer });
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    for (const id of ["a", "b", "c"]) p.post(req("/v1/hello", { id, headers: { "x-bridge-secret": SECRET } }));
    await p.settle();
    const nonces = p.fetches.slice(1).map((f) => f.init.headers["x-gilb-relay-nonce"]);
    expect(new Set(nonces).size).toBe(3);
    expect(nonces.every((n) => /^[0-9a-f]{32}$/.test(n))).toBe(true);
  });

  it("no proof headers for another secret, for no secret, for a page that is not the ship origin, or when the window has no ship origin", async () => {
    const asks = async (opts, secret, origin = GILB) => {
      const p = boot({ fetchBody: answer, ...opts });
      p.post(req("/v1/pair", { method: "POST", body: "{}" }), { origin });
      await p.settle();
      p.post(req("/v1/hello", { id: "z", headers: secret ? { "x-bridge-secret": secret } : {} }), { origin });
      await p.settle();
      return p.fetches.at(-1).init.headers;
    };
    for (const h of [await asks({ ship: GILB }, "t".repeat(64)), await asks({ ship: GILB }, null), await asks({ ship: GILB }, SECRET, OTHER), await asks({ ship: "" }, SECRET)]) {
      expect(Object.keys(h).filter((k) => /^x-gilb-relay-(mac|nonce|ts)$/.test(k))).toEqual([]);
    }
  });

  it("a proof header written by the page is dropped, not forwarded", async () => {
    const p = boot({ ship: GILB });
    p.post(req("/v1/hello", { headers: { "x-gilb-relay-mac": "0".repeat(64), "x-gilb-relay-ts": "1", "x-gilb-relay-nonce": "n", "x-gilb-relay-origin": EVIL } }));
    await p.settle();
    const h = p.fetches[0].init.headers;
    expect(h["x-gilb-relay-mac"]).toBeUndefined();
    expect(h["x-gilb-relay-ts"]).toBeUndefined();
    expect(h["x-gilb-relay-nonce"]).toBeUndefined();
    expect(h["x-gilb-relay-origin"]).toBe(GILB);
  });

  it("the key is kept in localStorage only as a hash of the secret to the key, and a window opened afresh proves with it", async () => {
    const storage = {};
    const p = boot({ ship: GILB, fetchBody: answer, storage });
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    expect(Object.keys(storage)).toEqual(["gilb-relay-keys"]);
    const kept = JSON.parse(storage["gilb-relay-keys"]);
    expect(Object.keys(kept)).toEqual([crypto.createHash("sha256").update(SECRET).digest("hex")]);
    expect(JSON.stringify(kept)).not.toContain(SECRET);
    const again = boot({ ship: GILB, storage }); // a new window of the same origin: new script, same storage
    again.post(req("/v1/actions/approve", { id: "q", method: "POST", body: "{}", headers: { "x-bridge-secret": SECRET } }));
    await again.settle();
    const { p: pr, want } = expectMac(again.fetches[0].init, "POST", "/v1/actions/approve", "{}");
    expect(pr.mac).toBe(want);
    expect(leaks(again.sent)).toEqual([]);
    expect(leaks(p.sent)).toEqual([]);
  });

  it("unpair through the window forgets the key, whatever the answer, and a new window cannot prove with it", async () => {
    const storage = {};
    const p = boot({ ship: GILB, fetchBody: answer, storage });
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    p.post(req("/v1/unpair", { id: "u", method: "POST", body: "{}", headers: { "x-bridge-secret": SECRET } }));
    await p.settle();
    expect(JSON.parse(storage["gilb-relay-keys"])).toEqual({});
    const again = boot({ ship: GILB, storage });
    again.post(req("/v1/actions/approve", { id: "q", method: "POST", body: "{}", headers: { "x-bridge-secret": SECRET } }));
    await again.settle();
    expect(again.fetches[0].init.headers["x-gilb-relay-mac"]).toBeUndefined();
  });

  it("a 401 for a secret (revoked, expired, or unpaired by --unpair-all) forgets its key; another secret's key stays", async () => {
    const storage = {};
    const OTHER_SECRET = "o".repeat(64);
    const other = JSON.stringify({ secret: OTHER_SECRET, relayKey: crypto.randomBytes(32).toString("hex") });
    const p = boot({ ship: GILB, storage, fetchBody: (url) => (String(url).startsWith("/v1/pair") ? (p.n++ === 0 ? PAIR_ANSWER : other) : "{}"), fetchStatus: (url, init) => (init.headers["x-bridge-secret"] === SECRET && String(url).startsWith("/v1/hello") ? 401 : 200) });
    p.n = 0;
    p.post(req("/v1/pair", { method: "POST", body: "{}" }));
    await p.settle();
    p.post(req("/v1/pair", { id: "2", method: "POST", body: "{}" }));
    await p.settle();
    expect(Object.keys(JSON.parse(storage["gilb-relay-keys"]))).toHaveLength(2);
    p.post(req("/v1/hello", { id: "3", headers: { "x-bridge-secret": SECRET } }));
    await p.settle();
    const left = Object.keys(JSON.parse(storage["gilb-relay-keys"]));
    expect(left).toEqual([crypto.createHash("sha256").update(OTHER_SECRET).digest("hex")]);
  });

  it("re-pairing replaces the key: the new secret proves with the new key, the old key does not prove the new secret", async () => {
    const storage = {};
    const KEY2 = crypto.randomBytes(32);
    const SECRET2 = "n".repeat(64);
    let n = 0;
    const p = boot({ ship: GILB, storage, fetchBody: (url) => (String(url).startsWith("/v1/pair") ? (n++ === 0 ? PAIR_ANSWER : JSON.stringify({ secret: SECRET2, relayKey: KEY2.toString("hex") })) : "{}") });
    p.post(req("/v1/pair", { method: "POST", body: "{}" })); await p.settle();
    p.post(req("/v1/pair", { id: "2", method: "POST", body: "{}" })); await p.settle();
    p.post(req("/v1/hello", { id: "3", headers: { "x-bridge-secret": SECRET2 } })); await p.settle();
    const init = p.fetches.at(-1).init;
    const pr = proofOf(init);
    expect(pr.mac).toBe(RA.relayMac(KEY2.toString("hex"), RA.relayMacInput("GET", "/v1/hello", "", GILB, pr.nonce, pr.ts)));
    expect(pr.mac).not.toBe(RA.relayMac(KEY_HEX, RA.relayMacInput("GET", "/v1/hello", "", GILB, pr.nonce, pr.ts)));
  });

  it("the stored map is capped, the oldest pairing going first", async () => {
    const storage = {};
    let n = 0;
    const p = boot({ ship: GILB, storage, fetchBody: (url) => (String(url).startsWith("/v1/pair") ? JSON.stringify({ secret: `s${n++}`.padEnd(64, "x"), relayKey: crypto.randomBytes(32).toString("hex") }) : "{}") });
    for (let i = 0; i < 20; i++) { p.post(req("/v1/pair", { id: String(i + 1), method: "POST", body: "{}" })); await p.settle(); }
    const kept = Object.keys(JSON.parse(storage["gilb-relay-keys"]));
    expect(kept).toHaveLength(16);
    expect(kept).not.toContain(crypto.createHash("sha256").update("s0".padEnd(64, "x")).digest("hex"));
    expect(kept).toContain(crypto.createHash("sha256").update("s19".padEnd(64, "x")).digest("hex"));
  });

  it("a full pairing and approve flow: nothing posted to the opener holds the key in any spelling", async () => {
    const p = boot({ ship: GILB, fetchBody: (url) => (String(url).startsWith("/v1/pair") ? PAIR_ANSWER : JSON.stringify({ status: "running" })) });
    p.post(req("/v1/pair", { method: "POST", body: JSON.stringify({ code: "1" }) }));
    await p.settle();
    p.post(req("/v1/actions/approve", { id: "5", method: "POST", body: "{}", headers: { "x-bridge-secret": SECRET } }));
    p.post(req("/v1/actions/confirm", { id: "6", method: "POST", body: "{}", headers: { "x-bridge-secret": SECRET } }));
    p.post({ type: "gilb-bridge-req", id: "7", path: "/v1/../x" });
    await p.settle();
    expect(p.sent.length).toBeGreaterThan(5);
    expect(leaks(p.sent)).toEqual([]);
    expect(p.sent.every((s) => s.target === GILB || s.target === OTHER)).toBe(true);
    expect(p.sent.some((s) => s.target === "*")).toBe(false);
  });
});
