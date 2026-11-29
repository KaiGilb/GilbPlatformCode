// @vitest-environment node
// The bridge.sign book (0.4.3, batch 3, S5) on FAKES: every effect (the fetch and bytes, the signing itself) is a stand-in labelled MOCK, the confirm state machine is the
// REAL one on a fake clock. Platform-neutral on purpose (Windows and Linux CI run it): where the real pipeline is needed it is in signCommit.test.mjs / signBook.bridge.test.mjs.
// Spec: B23 only an approving pairing may ask; B20 the click opens a challenge, only the page can answer; nothing is left per request; no output in the result.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import * as B from "./signBook.ts";
import * as W from "./signCommit.ts";
import { createConfirmBook } from "./signConfirm.ts";
import { injectBridge } from "./vitePlugin.ts";

const ORIGIN = "https://app.example.test";
const OWNER = "a".repeat(64);
const OTHER = "b".repeat(64);
const SHA = "c".repeat(40);
const PLATFORM = "d".repeat(40);
const SHA256 = "abcdef0123456789".repeat(4);
const SHA8 = "abcdef01";
const SERVED = { sha256: SHA256, size: 123, version: "0.4.3" };
const IDS = ["1".repeat(24), "2".repeat(24), "3".repeat(24), "4".repeat(24)];
const ARGS = { branch: "vendor/bridge-0-4-3", sha: SHA, version: "0.4.3" };
const S = (over = {}) => ({ projectId: "GilbApp", sessionId: "turn-1", owner: OWNER, pairingOrigin: ORIGIN, ...over });
const WHO = (over = {}) => ({ pairingOrigin: ORIGIN, owner: OWNER, ...over });

const CFG = { repoDir: "/fake/app.git", platformDir: "/fake/platform.git", homeDir: "/fake/home", remote: "https://repo.example.test/app.git", platformRemote: "https://platform.example.test/code.git", gitPath: "/usr/bin/git", liveSigUrl: "https://live.example.test/sig.json", injector: { inject: injectBridge, sha256: "e".repeat(64) }, inject: {}, run: async () => ({ code: 0, out: Buffer.alloc(0), stderr: "" }) };

/** One book on fakes. `t` is the fake clock the confirm machine and the book share. */
function make(over = {}, opsOver = {}) {
  const t = { ms: 1_000_000 };
  const rec = { prepared: [], signs: [], logs: [], computed: 0 };
  let n = 0;
  const gate = { prepare: null };
  const ops = {
    async prepareSigning(_cfg, a) {
      rec.prepared.push(a);
      if (gate.prepare) await gate.prepare;
      return { ok: true, served: { ...SERVED, version: a.version }, release: { platformCommit: PLATFORM, files: 54 }, mainVersion: "0.4.1", liveVersion: "0.4.2" };
    },
    async recomputeFresh(_cfg, a) { rec.computed++; rec.recomputed = a; return { ok: true, served: SERVED, mainVersion: rec.fresh?.main ?? "0.4.1", liveVersion: rec.fresh?.live ?? "0.4.2" }; },
    async signNow(a) {
      rec.signs.push(a);
      const again = await a.recompute();
      if (!again.ok) return again;
      return { ok: true, record: { version: a.card.version, sha256: a.card.sha256, size: a.card.size, signedAt: "2026-11-29T00:00:00Z", keyId: "bu1", signature: "s".repeat(88) } };
    },
    keyFileCheck: () => ({ ok: true, size: 119 }),
    signKindOffered: () => ({ offered: true }),
    checkBranch: W.checkBranch, checkSha: W.checkSha, checkVersionArg: W.checkVersionArg, checkSha256: W.checkSha256,
    confirmBook: createConfirmBook({ now: () => t.ms }),
    ...opsOver,
  };
  const book = B.createSignBook({
    ops, cfg: CFG,
    shipOrigin: ORIGIN, keyPath: "/fake/key.pem", updateKeys: [{ id: "bu1", key: "A".repeat(43) + "=" }], updateOrigin: ORIGIN, lockFile: "/fake/sign.lock",
    log: (s) => rec.logs.push(s), now: () => new Date(t.ms), platform: "darwin", newId: () => IDS[n++] ?? IDS[0], ...over,
  });
  return { book, ops, rec, t, gate };
}
/** Asks (as the owner) and waits for the card. */
async function ready(m = make(), args = ARGS) {
  const r = m.book.request(args, S(), "call-1");
  expect(r).toMatchObject({ ok: true, status: "pending" });
  await m.book.settled(r.requestId);
  const card = m.book.cards(OWNER).find((c) => c.card.requestId === r.requestId)?.card;
  return { ...m, id: r.requestId, card };
}
/** Asked, clicked: returns the challenge. */
async function challenged() {
  const m = await ready();
  const ap = await m.book.approve(m.id, m.card.hash, WHO());
  expect(ap.ok).toBe(true);
  return { ...m, ap };
}
const ctx = (m) => [m.id, m.ap.challengeId, m.ap.nonce];

describe("signBook: offering and asking", () => {
  // Spec: S5 — the kind is offered only when the build, the platform, the state folder and the key file all allow it
  it.each([
    ["no ship origin", { shipOrigin: "" }, {}],
    ["no pinned update keys", { updateKeys: [] }, {}],
    ["no update origin", { updateOrigin: "" }, {}],
    ["no app repository address", { cfg: { ...CFG, remote: "" } }, {}],
    ["no GilbPlatformCode address", { cfg: { ...CFG, platformRemote: "" } }, {}],
    ["no injector hash in this build", { cfg: { ...CFG, injector: { inject: injectBridge, sha256: "" } } }, {}],
    ["no live signature address", { cfg: { ...CFG, liveSigUrl: "" } }, {}],
    ["no git in a fixed place", { cfg: { ...CFG, gitPath: "" } }, {}],
    ["a platform that is not macOS", {}, { signKindOffered: () => ({ offered: false, reason: "signing needs macOS on this version" }) }],
    ["a key file that fails its checks", {}, { keyFileCheck: () => ({ ok: false, reason: "the signing key file is missing" }) }],
    ["a state folder a turn can write", { stateProblem: () => "inside the code folder" }, {}],
  ])("is not offered with %s: the request gets the one sentence, nothing is prepared, and the reason is only in the log", async (_n, over, opsOver) => {
    const m = make(over, opsOver);
    expect(m.book.offered()).toBe(false);
    const r = m.book.request(ARGS, S(), "c");
    expect(r).toMatchObject({ ok: false, reason: B.CANNOT_SIGN });
    expect(m.rec.prepared).toEqual([]);
    expect(m.rec.logs.join("\n")).toContain("bridge.sign refused (request)");
    expect(await m.book.approve(IDS[0], "x", WHO())).toMatchObject({ ok: false, status: 403, error: B.CANNOT_SIGN });
  });
  it("is offered when all of it holds", () => { expect(make().book.offered()).toBe(true); });

  describe("B23: only a pairing that may approve may ask", () => {
    // Spec: B23 — a relay-window pairing (or any origin but the ship origin, or none) is refused at the request and no card is made
    it.each([["null (an older pairing)", null], ["the relay's own address", "http://127.0.0.1:5000"], ["another origin", "https://other.example.test"], ["the ship origin with a path", ORIGIN + "/"], ["a different case", "https://APP.example.test"]])("refuses a pairing whose real origin is %s", (_n, origin) => {
      const m = make();
      const r = m.book.request(ARGS, S({ pairingOrigin: origin }), "c");
      expect(r).toMatchObject({ ok: false, reason: "this pairing may not approve a signing, so it may not ask for one." });
      expect(m.rec.prepared).toEqual([]);
      expect(m.book.cards(OWNER)).toEqual([]);
    });
    it("also refuses to approve and to confirm from such a pairing", async () => {
      const m = await challenged();
      expect(await m.book.approve(m.id, m.card.hash, WHO({ pairingOrigin: "http://127.0.0.1:5000" }))).toMatchObject({ ok: false, status: 403 });
      expect(await m.book.confirm(...ctx(m), SHA8, WHO({ pairingOrigin: null }), "page")).toMatchObject({ ok: false, status: 403 });
      expect(m.rec.signs).toEqual([]);
    });
  });

  describe("strict arguments", () => {
    // Spec: B28 — exact keys, a plain branch, 40-hex sha, three-number version, optional 64-hex sha256; nothing reaches git otherwise
    it.each([
      ["no args", undefined], ["an array", []], ["a missing key", { branch: ARGS.branch, sha: SHA }], ["an extra key", { ...ARGS, cwd: "/" }],
      ["an option-like branch", { ...ARGS, branch: "--upload-pack=x" }], ["a short sha", { ...ARGS, sha: "a".repeat(39) }], ["an upper-case sha", { ...ARGS, sha: "A".repeat(40) }],
      ["a version with text", { ...ARGS, version: "0.4.3 --x" }], ["a bad sha256", { ...ARGS, sha256: "z".repeat(64) }], ["a non-string", { ...ARGS, version: 5 }],
    ])("refuses %s", (_n, args) => {
      const m = make();
      expect(m.book.request(args, S(), "c").ok).toBe(false);
      expect(m.rec.prepared).toEqual([]);
    });
    it("refuses a chat in another project, and a 21st request in one turn", () => {
      const m = make();
      expect(m.book.request(ARGS, S({ projectId: "GilbPlatform" }), "c").ok).toBe(false);
      for (let i = 0; i < 20; i++) m.book.request(ARGS, S({ projectId: "x" }), "many");
      expect(m.book.request(ARGS, S(), "many")).toMatchObject({ ok: false, reason: expect.stringMatching(/too many/) });
    });
    it("forwards a sha256 the agent named to the bridge's own check (D5) and allows only one live request per project", async () => {
      const m = make();
      const r = m.book.request({ ...ARGS, sha256: SHA256 }, S(), "c");
      expect(r.ok).toBe(true);
      await m.book.settled(r.requestId);
      expect(m.rec.prepared[0]).toEqual({ ...ARGS, sha256: SHA256 });
      expect(m.book.request(ARGS, S(), "c2")).toMatchObject({ ok: false, reason: expect.stringMatching(/already waiting/) });
    });
  });
});

describe("signBook: the card", () => {
  // Spec: S5 — the card carries branch, head sha (12), version, sha256 (8 shown, full kept), size, live and main versions, from the bridge's own computation
  it("has the facts, never a nonce, and the hash is bound to the request", async () => {
    const m = await ready();
    expect(m.card).toMatchObject({ kind: "bridge.sign", project: "GilbApp", session: "turn-1", branch: ARGS.branch, headSha: SHA.slice(0, 12), version: "0.4.3", sha256: SHA256, sha8: SHA8, size: 123, liveVersion: "0.4.2", mainVersion: "0.4.1", buttons: ["Yes, sign", "No"] });
    expect(m.card.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(m.card)).not.toMatch(/nonce/);
    expect(m.book.status(m.id, OWNER)).toEqual({ status: "ready" });
    expect(m.book.status(m.id, OTHER)).toEqual({ status: "unknown" });
    expect(m.book.cards(OTHER)).toEqual([]);
  });
  it("a refusal of the bytes or versions is the request's end, with no card", async () => {
    const m = make({}, { prepareSigning: async () => ({ ok: false, reason: "version 0.4.3 is not newer than 0.4.3, which is live" }) });
    const r = m.book.request(ARGS, S(), "c"); await m.book.settled(r.requestId);
    expect(m.book.status(r.requestId, OWNER)).toEqual({ status: "refused", reason: "version 0.4.3 is not newer than 0.4.3, which is live" });
    expect(m.book.cards(OWNER)).toEqual([]);
  });
});

describe("signBook: the click opens a challenge, it does not sign", () => {
  // Spec: B20a — approve is not a run
  it("approve returns the challenge and the 8 characters, runs nothing, and the hash is spent", async () => {
    const m = await ready();
    const ap = await m.book.approve(m.id, m.card.hash, WHO());
    expect(ap).toMatchObject({ ok: true, status: "confirm", sha8: SHA8, notBefore: 1_001_500, expiresAt: 1_060_000 });
    expect(ap.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(m.rec.signs).toEqual([]);
    expect(m.rec.computed).toBe(0);
    expect(m.book.status(m.id, OWNER)).toEqual({ status: "confirm" });
    expect(await m.book.approve(m.id, m.card.hash, WHO())).toMatchObject({ ok: false });
    expect(JSON.stringify(m.book.status(m.id, OWNER))).not.toContain(ap.nonce);
  });
  it.each([["a wrong hash", (m) => [m.id, "0".repeat(64), WHO()], 409], ["another pairing", (m) => [m.id, m.card.hash, WHO({ owner: OTHER })], 404], ["an unknown request", () => ["9".repeat(24), "x", WHO()], 404]])("refuses %s", async (_n, mk, status) => {
    const m = await ready();
    expect(await m.book.approve(...mk(m))).toMatchObject({ ok: false, status });
    expect(m.book.status(m.id, OWNER).status).toBe("ready");
  });
  it("refuses while another signing is under way, and an expired card", async () => {
    const m = await challenged();
    const m2 = { ...m };
    expect(m2.book.request(ARGS, S({ projectId: "GilbApp" }), "c3")).toMatchObject({ ok: false }); // one live request per project
    const n = await ready();
    n.t.ms += 11 * 60 * 1000;
    expect(await n.book.approve(n.id, n.card.hash, WHO())).toMatchObject({ ok: false, status: 410 });
    await n.book.settled();
  });
});

describe("signBook: the confirm click", () => {
  it("a good confirmation signs: the bytes are recomputed, the result has the facts and the signature file, and nothing but those", async () => {
    const m = await challenged(); m.t.ms += 2000;
    const r = await m.book.confirm(...ctx(m), SHA8, WHO(), "page");
    expect(r).toEqual({ ok: true, status: "running" });
    await m.book.settled(m.id);
    expect(m.rec.signs).toHaveLength(1);
    expect(m.rec.computed).toBe(1);
    const st = m.book.status(m.id, OWNER);
    expect(st.status).toBe("done");
    expect(Object.keys(st.result).sort()).toEqual(["headSha", "keyId", "kind", "requestId", "sha256", "sigJson", "sigJsonSha256", "verified", "version"]);
    expect(st.result).toMatchObject({ version: "0.4.3", sha256: SHA256, headSha: SHA, keyId: "bu1", verified: true });
    expect(JSON.parse(st.result.sigJson)).toMatchObject({ version: "0.4.3", keyId: "bu1" });
    expect(st.result.sigJson.endsWith("}\n")).toBe(true);
    expect(st.result.sigJsonSha256).toBe(require("node:crypto").createHash("sha256").update(st.result.sigJson).digest("hex"));
    expect(JSON.stringify(st)).not.toMatch(/stdout|stderr|PRIVATE|BEGIN/);
    const audit = m.rec.logs.find((l) => l.startsWith("bridge.sign: signed bridge"));
    expect(audit).toMatch(/0\.4\.3 sha256 abcdef012345 from cccccccccccc with key bu1 for pairing [0-9a-f]{8}/);
    expect(audit).not.toMatch(/ssssssssss/); // not even the signature
    expect(m.book.cards(OWNER)[0]).toMatchObject({ status: "done" });
  });
  it("the signing is handed the book's own pinned keys, origin, card and a recompute of the same commit and version", async () => {
    const m = await challenged(); m.t.ms += 2000;
    await m.book.confirm(...ctx(m), SHA8, WHO(), "page"); await m.book.settled(m.id);
    expect(m.rec.signs[0]).toMatchObject({ keyPath: "/fake/key.pem", origin: ORIGIN, updateKeys: [{ id: "bu1" }], card: SERVED, lockFile: "/fake/sign.lock" });
    expect(m.rec.recomputed).toEqual({ sha: SHA, version: "0.4.3" });
  });
  it("the card names the release match, the commit and the version", async () => {
    const m = await ready();
    expect(m.card).toMatchObject({ headSha: SHA.slice(0, 12), version: "0.4.3", sha8: SHA8, release: `SOURCE ${PLATFORM.slice(0, 12)} is the newest bridge build on GilbPlatformCode main (0.4.3); all 54 files of the vendored package equal that commit's` });
    expect(m.card.sha256).toBe(SHA256);
  });

  describe("B20: what is refused, and that every failure ends the request", () => {
    // Spec: B20f — the tool channel never confirms; B20b/c/d/e through the whole book
    async function refusedEnd(mk, re, status = 403) {
      const m = await challenged(); m.t.ms += 2000;
      const r = await mk(m);
      expect(r).toMatchObject({ ok: false, status });
      expect(r.error).toMatch(re);
      expect(m.rec.signs).toEqual([]);
      await m.book.settled();
      expect(m.book.status(m.id, OWNER).status).toBe("refused");
      expect(await m.book.approve(m.id, m.card.hash, WHO())).toMatchObject({ ok: false }); // no second challenge
      return m;
    }
    it("B20f: the tool channel", () => refusedEnd((m) => m.book.confirm(...ctx(m), SHA8, WHO(), "tool"), /comes from the page/));
    it("B20e: a wrong or upper-case or short 8 characters", async () => {
      for (const typed of ["00000000", SHA8.toUpperCase(), SHA8.slice(0, 7), ""]) await refusedEnd((m) => m.book.confirm(...ctx(m), typed, WHO(), "page"), /not the start of the hash/);
    });
    // the book's own sweep ends a challenge that ran out before the confirmation is looked at, so the late call finds no confirmation waiting (409)
    it("B20c: too late", () => refusedEnd(async (m) => { m.t.ms += 60_000; return m.book.confirm(...ctx(m), SHA8, WHO(), "page"); }, /No confirmation is waiting/, 409));
    it("B20c: too early", async () => {
      const m = await challenged(); m.t.ms += 1499;
      expect(await m.book.confirm(...ctx(m), SHA8, WHO(), "page")).toMatchObject({ ok: false, status: 403 });
      expect(m.book.status(m.id, OWNER).status).toBe("refused");
    });
    it("a wrong nonce or challenge id", async () => {
      await refusedEnd((m) => m.book.confirm(m.id, m.ap.challengeId, "x".repeat(43), SHA8, WHO(), "page"), /nonce is wrong/);
      await refusedEnd((m) => m.book.confirm(m.id, "other", m.ap.nonce, SHA8, WHO(), "page"), /not the challenge/);
    });
    it("B20b: a second confirmation after a good one is refused and signs nothing more", async () => {
      const m = await challenged(); m.t.ms += 2000;
      expect((await m.book.confirm(...ctx(m), SHA8, WHO(), "page")).ok).toBe(true);
      expect(await m.book.confirm(...ctx(m), SHA8, WHO(), "page")).toMatchObject({ ok: false, status: 409 });
      await m.book.settled(m.id);
      expect(m.rec.signs).toHaveLength(1);
    });
    it("B20d: another pairing sees no such request, and does not end it", async () => {
      const m = await challenged(); m.t.ms += 2000;
      expect(await m.book.confirm(...ctx(m), SHA8, WHO({ owner: OTHER }), "page")).toMatchObject({ ok: false, status: 404 });
      expect(m.book.status(m.id, OWNER).status).toBe("confirm");
    });
    it("B20a: a confirmation for a request that was never clicked is refused", async () => {
      const m = await ready();
      expect(await m.book.confirm(m.id, "x", "y", SHA8, WHO(), "page")).toMatchObject({ ok: false, status: 409 });
      expect(m.book.status(m.id, OWNER).status).toBe("ready");
    });
  });

  it("a challenge nobody answers ends the request at 60 s", async () => {
    const m = await challenged();
    m.t.ms += 60_000;
    expect(m.book.status(m.id, OWNER).status).toBe("refused");
    await m.book.settled();
    expect(m.rec.signs).toEqual([]);
  });
  it("a refusal by the signing (changed bytes, key, timeout) is the request's end: no result, the reason", async () => {
    const m = make({}, { signNow: async () => ({ ok: false, reason: "the bridge file changed after the card was made; ask again" }) });
    const r = await ready(m); const ap = await r.book.approve(r.id, r.card.hash, WHO()); r.t.ms += 2000;
    await r.book.confirm(r.id, ap.challengeId, ap.nonce, SHA8, WHO(), "page"); await r.book.settled(r.id);
    expect(r.book.status(r.id, OWNER)).toEqual({ status: "refused", reason: "the bridge file changed after the card was made; ask again (nothing was signed)" });
    const t = make({}, { signNow: async () => { throw new Error("boom"); } });
    const q = await ready(t); const a2 = await q.book.approve(q.id, q.card.hash, WHO()); q.t.ms += 2000;
    await q.book.confirm(q.id, a2.challengeId, a2.nonce, SHA8, WHO(), "page"); await q.book.settled(q.id);
    expect(q.book.status(q.id, OWNER).status).toBe("refused");
  });
});

describe("signBook: at confirm everything is read again", () => {
  // Spec: batch 4 item 3 — hash, size, version and both versions must equal the approved ones, or nothing is signed
  async function confirmWith(fresh, signNow) {
    const m = make({}, signNow ? { signNow } : {}); m.rec.fresh = fresh;
    const r = await ready(m); const ap = await r.book.approve(r.id, r.card.hash, WHO()); r.t.ms += 2000;
    await r.book.confirm(r.id, ap.challengeId, ap.nonce, SHA8, WHO(), "page"); await r.book.settled(r.id);
    return r;
  }
  it("the same versions: signs, and the recompute was the fresh one", async () => {
    const r = await confirmWith(undefined);
    expect(r.book.status(r.id, OWNER).status).toBe("done");
    expect(r.rec.computed).toBe(1);
    expect(r.rec.recomputed).toEqual({ sha: SHA, version: "0.4.3" });
  });
  it.each([[{ live: "0.4.9" }, "live"], [{ main: "0.4.2" }, "main"]])("a changed %s version after the card refuses, and nothing is signed", async (fresh) => {
    const r = await confirmWith(fresh);
    expect(r.book.status(r.id, OWNER)).toEqual({ status: "refused", reason: "the versions changed after the card was made; ask again (nothing was signed)" });
    expect(r.book.status(r.id, OWNER).result).toBeUndefined();
  });
  it("a fresh recompute that fails refuses with its reason", async () => {
    const m = make({}, { recomputeFresh: async () => ({ ok: false, reason: "could not fetch the commit (down)" }) });
    const r = await ready(m); const ap = await r.book.approve(r.id, r.card.hash, WHO()); r.t.ms += 2000;
    await r.book.confirm(r.id, ap.challengeId, ap.nonce, SHA8, WHO(), "page"); await r.book.settled(r.id);
    expect(r.book.status(r.id, OWNER)).toEqual({ status: "refused", reason: "could not fetch the commit (down) (nothing was signed)" });
  });
  it("confirm is bound to the pairing that approved: another pairing is refused and the request is not ended", async () => {
    const m = await challenged(); m.t.ms += 2000;
    expect(await m.book.confirm(...ctx(m), SHA8, WHO({ owner: OTHER }), "page")).toMatchObject({ ok: false, status: 404 });
    expect(m.book.status(m.id, OWNER).status).toBe("confirm");
  });
});

describe("signBook: what reaches the chat", () => {
  // Spec: R2-6 — a refusal about the key or the state files goes to the bridge log only; the chat gets a generic sentence
  it("a key or state reason is generic in the status and whole in the log; an ordinary reason is shown", async () => {
    const secret = "that key is not one of this bridge's pinned update keys";
    const m = make({}, { signNow: async () => ({ ok: false, reason: secret, secret: true }) });
    const r = await ready(m); const ap = await r.book.approve(r.id, r.card.hash, WHO()); r.t.ms += 2000;
    await r.book.confirm(r.id, ap.challengeId, ap.nonce, SHA8, WHO(), "page"); await r.book.settled(r.id);
    expect(r.book.status(r.id, OWNER)).toEqual({ status: "refused", reason: "the signing could not be completed (nothing was signed)" });
    expect(JSON.stringify(r.book.cards(OWNER))).not.toContain("pinned");
    expect(r.rec.logs.join("\n")).toContain(secret);
  });
});

describe("signBook: declining and cancelling", () => {
  // Spec: S5 — a declined or cancelled request ends at once
  it.each([["ready", async (m) => m], ["confirm", async (m) => { await m.book.approve(m.id, m.card.hash, WHO()); return m; }]])("declining a %s request ends it", async (_n, up) => {
    const m = await up(await ready());
    expect(m.book.decline(m.id, OTHER)).toBe(false);
    expect(m.book.decline(m.id, OWNER)).toBe(true);
    await m.book.settled();
    expect(m.book.status(m.id, OWNER).status).toBe("declined");
    expect(m.book.decline(m.id, OWNER)).toBe(false);
  });
  it("cancelling while the checks run stands: no card appears when they finish", async () => {
    const m = make(); let release; m.gate.prepare = new Promise((r) => { release = r; });
    const r = m.book.request(ARGS, S(), "c");
    expect(m.book.decline(r.requestId, OWNER)).toBe(true);
    release(); await m.book.settled(r.requestId);
    expect(m.book.status(r.requestId, OWNER).status).toBe("declined");
    expect(m.book.cards(OWNER)).toEqual([]);
  });
});

describe("signBook: build constraints", () => {
  // Spec: the build inlines signBook.ts after the modules it is handed: type-only imports besides crypto, strippable exports
  it("has only crypto and the release authority as value imports, and parses after the build's stripping", async () => {
    const ts = (await import("typescript")).default;
    let js = ts.transpileModule(fs.readFileSync(new URL("./signBook.ts", import.meta.url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    expect([...js.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1])).toEqual(["./releaseAuthority.js", "node:crypto"]);
    js = js.replace(/^import\s[^;]*?;[ \t]*\n/gm, "").replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
    expect(/^(import|export) /m.test(js)).toBe(false);
    const names = Object.keys(B);
    expect(Object.keys(new Function("crypto", js + `\nreturn { ${names.join(", ")} };`)(await import("node:crypto"))).sort()).toEqual([...names].sort());
  });
});

describe("the host-written values (injectBridge)", () => {
  // Spec: S5 — GILBAPP_REMOTE and LIVE_SIG_URL are written by the host's build; each is an https address with no credentials; absent leaves the line empty (kind not offered)
  const SRC = 'export const DEFAULT_ALLOWED_ORIGINS = [];\nexport const UPDATE_ORIGIN = "";\nexport const SHIP_ORIGIN = "";\nexport const GILBAPP_REMOTE = "";\nexport const LIVE_SIG_URL = "";\nexport const PLATFORM_REMOTE = "";\nexport const UPDATE_KEYS = [];';
  it("writes both lines, and leaves them empty when absent", () => {
    const out = injectBridge(SRC, { signRemote: "https://repo.example.test/app.git", liveSigUrl: "https://live.example.test/sig.json" });
    expect(out).toContain('export const GILBAPP_REMOTE = "https://repo.example.test/app.git";');
    expect(out).toContain('export const LIVE_SIG_URL = "https://live.example.test/sig.json";');
    expect(injectBridge(SRC, { platformRemote: "https://platform.example.test/code.git" })).toContain('export const PLATFORM_REMOTE = "https://platform.example.test/code.git";');
    expect(injectBridge(SRC, {})).toContain('export const PLATFORM_REMOTE = "";');
    expect(injectBridge(SRC, {})).toBe(injectBridge(SRC, { signRemote: "", liveSigUrl: "" }));
    expect(injectBridge(SRC, {})).toContain('export const GILBAPP_REMOTE = "";');
  });
  it.each(["http://repo.example.test/a.git", "git@repo.example.test:a.git", "https://user:pw@repo.example.test/a.git", "--upload-pack=x", "https://repo.example.test/a b.git", "/local/path"])("refuses the address %j", (v) => {
    expect(() => injectBridge(SRC, { signRemote: v })).toThrow(/signRemote/);
    expect(() => injectBridge(SRC, { liveSigUrl: v })).toThrow(/liveSigUrl/);
    expect(() => injectBridge(SRC, { platformRemote: v })).toThrow(/platformRemote/);
  });
});
