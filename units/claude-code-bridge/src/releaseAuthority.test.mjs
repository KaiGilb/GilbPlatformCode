// @vitest-environment node
/**
 * The release authority (0.5.0), unit level: `isReleaseAuthority` and `relayProof` on plain objects, with the clock and the nonce cache handed in. REAL: the code under
 * test and node's crypto. Nothing here talks to a bridge, a network or a key file (the bridge routes are in releaseAuthority.bridge.test.mjs).
 * Sonnet, 2026-11-29.
 */
import { describe, expect, it } from "vitest";
import * as R from "./releaseAuthority.ts";

const SHIP = "https://gilb.com";
const PORT = 41234;
const KEY = "ab".repeat(32);
const NOW = 1_800_000_000_000;
const BODY = JSON.stringify({ requestId: "r1", hash: "h1" });

const relayPairing = (over = {}) => ({ kind: "relay", relayKey: KEY, attestedOrigin: SHIP, ...over });
/** A request that passes every check; each test spoils one thing. */
function goodReq(over = {}) {
  const base = { method: "POST", path: "/v1/actions/approve", body: BODY, nonce: "n-1", ts: String(NOW), relayOrigin: SHIP, key: KEY, ...over };
  const input = R.relayMacInput(base.method, base.path, base.body, base.relayOrigin, base.nonce, base.ts);
  const mac = base.mac ?? R.relayMac(base.key, input);
  return {
    authOrigin: `http://127.0.0.1:${PORT}`, shipOrigin: SHIP, method: base.method, path: base.path, body: base.sentBody ?? base.body,
    origin: `http://127.0.0.1:${PORT}`, host: `127.0.0.1:${PORT}`, remoteAddress: "127.0.0.1", port: PORT, nowMs: NOW, nonces: R.createNonceCache(),
    headers: { "x-gilb-relay-origin": base.sentRelayOrigin ?? base.relayOrigin, "x-gilb-relay-nonce": base.nonce, "x-gilb-relay-ts": base.ts, "x-gilb-relay-mac": mac },
    ...(over.reqOver ?? {}),
  };
}
const SESSION = { keyHolder: true, ownsSession: true };
const direct = (over = {}) => ({ authOrigin: SHIP, shipOrigin: SHIP, ...over });

describe("isReleaseAuthority: the direct branch", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — T1 a direct pairing from the ship origin that owns the session on a key holder is ok
  it("T1: direct + the ship origin + owner + key holder is ok", () => {
    expect(R.isReleaseAuthority({ kind: "direct" }, direct(), SESSION)).toEqual({ ok: true });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a direct pairing from any other origin (or none) is refused with 'origin'
  it.each([["another origin", "https://evil.com"], ["a different case", "https://GILB.com"], ["a path", "https://gilb.com/x"], ["none", null]])("direct from %s: refused 'origin'", (_n, o) => {
    expect(R.isReleaseAuthority({ kind: "direct" }, direct({ authOrigin: o }), SESSION)).toEqual({ ok: false, reason: "origin" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — an empty ship origin (a build without one) lets nobody in, even a pairing whose origin is empty
  it("an empty ship origin refuses everyone, even an empty origin", () => {
    expect(R.isReleaseAuthority({ kind: "direct" }, { authOrigin: "", shipOrigin: "" }, SESSION)).toEqual({ ok: false, reason: "origin" });
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ reqOver: { shipOrigin: "" } }), SESSION)).toMatchObject({ ok: false });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — an unknown kind is refused
  it("a pairing of an unknown kind is refused", () => {
    expect(R.isReleaseAuthority({ kind: "other" }, direct(), SESSION)).toEqual({ ok: false, reason: "origin" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a direct pairing never takes its origin from a relay header
  it("a direct pairing's X-Relay-Origin header counts for nothing", () => {
    const req = direct({ authOrigin: "https://evil.com", headers: { "x-gilb-relay-origin": SHIP } });
    expect(R.isReleaseAuthority({ kind: "direct" }, req, SESSION)).toEqual({ ok: false, reason: "origin" });
  });
});

describe("isReleaseAuthority: key and owner", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — no key on this computer: refused 'not-key-holder' for both kinds, before anything else is judged
  it("not a key holder: refused for direct and relay", () => {
    const s = { keyHolder: false, ownsSession: true };
    expect(R.isReleaseAuthority({ kind: "direct" }, direct(), s)).toEqual({ ok: false, reason: "not-key-holder" });
    expect(R.isReleaseAuthority(relayPairing(), goodReq(), s)).toEqual({ ok: false, reason: "not-key-holder" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — T6 not the owner: refused even with the full proof
  it("T6: not the owner is refused 'not-owner' even with a full relay proof, and with a direct pairing", () => {
    const s = { keyHolder: true, ownsSession: false };
    expect(R.isReleaseAuthority(relayPairing(), goodReq(), s)).toEqual({ ok: false, reason: "not-owner" });
    expect(R.isReleaseAuthority({ kind: "direct" }, direct(), s)).toEqual({ ok: false, reason: "not-owner" });
  });
});

describe("relayProof and the relay branch", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — T2 a relay request with every proof is ok
  it("T2: a relay pairing with every proof is ok (for the ship and the signing routes alike)", () => {
    expect(R.isReleaseAuthority(relayPairing(), goodReq(), SESSION)).toEqual({ ok: true });
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ path: "/v1/actions/confirm", nonce: "n-2" }), SESSION)).toEqual({ ok: true });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a: no key
  it("a: no (or a malformed) relay key: the pairing must pair again", () => {
    for (const k of [undefined, null, "", "zz", "ab".repeat(31)]) {
      expect(R.isReleaseAuthority(relayPairing({ relayKey: k }), goodReq(), SESSION)).toEqual({ ok: false, reason: "relay-repair-needed" });
    }
  });
  // Spec: Chat.ApprovedActions.SafariApprove — T3 an old relay pairing (made before 0.5.0) has no key
  it("T3: an old relay pairing (no relayKey, no attestedOrigin) is 'relay-repair-needed'", () => {
    expect(R.isReleaseAuthority({ kind: "relay" }, goodReq(), SESSION)).toEqual({ ok: false, reason: "relay-repair-needed" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — b: the real Origin must be the bridge's own
  it("b: a real Origin that is not this bridge's own is refused", () => {
    for (const o of ["https://evil.com", `http://127.0.0.1:${PORT + 1}`, undefined, `http://localhost:${PORT}`]) {
      expect(R.isReleaseAuthority(relayPairing(), goodReq({ reqOver: { origin: o } }), SESSION), String(o)).toEqual({ ok: false, reason: "relay-unproven" });
    }
  });
  // Spec: Chat.ApprovedActions.SafariApprove — c: Host is the bridge's own (DNS rebinding)
  it("c: a Host that is not 127.0.0.1:<port> or localhost:<port> is refused (DNS rebinding)", () => {
    for (const h of ["attacker.example", `attacker.example:${PORT}`, "127.0.0.1", `127.0.0.1:${PORT + 1}`, undefined]) {
      expect(R.isReleaseAuthority(relayPairing(), goodReq({ reqOver: { host: h, origin: h ? `http://${h}` : undefined } }), SESSION), String(h)).toEqual({ ok: false, reason: "relay-unproven" });
    }
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ reqOver: { host: `localhost:${PORT}`, origin: `http://localhost:${PORT}` } }), SESSION)).toEqual({ ok: true });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — c: the socket is loopback
  it("c: a socket that is not loopback is refused", () => {
    for (const a of ["192.168.1.20", "10.0.0.5", "::ffff:192.168.1.20", "2001:db8::1", undefined]) {
      expect(R.isReleaseAuthority(relayPairing(), goodReq({ reqOver: { remoteAddress: a } }), SESSION), String(a)).toEqual({ ok: false, reason: "relay-unproven" });
    }
    for (const a of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) expect(R.isReleaseAuthority(relayPairing(), goodReq({ reqOver: { remoteAddress: a, nonces: R.createNonceCache() } }), SESSION).ok, a).toBe(true);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — d: X-Relay-Origin is the ship origin
  it("d: X-Relay-Origin = https://evil.com is refused 'origin' (even with a MAC made for it)", () => {
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ relayOrigin: "https://evil.com" }), SESSION)).toEqual({ ok: false, reason: "origin" });
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ sentRelayOrigin: "https://evil.com" }), SESSION)).toEqual({ ok: false, reason: "origin" });
    const noHeader = goodReq(); delete noHeader.headers["x-gilb-relay-origin"];
    expect(R.isReleaseAuthority(relayPairing(), noHeader, SESSION)).toEqual({ ok: false, reason: "origin" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — e: the MAC covers the body
  it("e: a MAC made for a different body is refused", () => {
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ sentBody: JSON.stringify({ requestId: "r2", hash: "h1" }) }), SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — e: the MAC covers the method and the path
  it("e: a MAC made for a different path or method is refused", () => {
    const r = goodReq(); r.path = "/v1/actions/confirm";
    expect(R.isReleaseAuthority(relayPairing(), r, SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
    const m = goodReq(); m.method = "GET";
    expect(R.isReleaseAuthority(relayPairing(), m, SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — e: a MAC made with a wrong key
  it("e: a MAC with a wrong key is refused", () => {
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ key: "cd".repeat(32) }), SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — e: the whole MAC counts, not a prefix; a bad shape is refused
  it("e: a MAC that is only right in its first bytes, or not 64 hex, is refused", () => {
    const good = goodReq().headers["x-gilb-relay-mac"];
    for (const m of [good.slice(0, 32), good.slice(0, 62) + "00", good.toUpperCase(), "", "x".repeat(64)]) {
      expect(R.isReleaseAuthority(relayPairing(), goodReq({ mac: m }), SESSION), m).toEqual({ ok: false, reason: "relay-unproven" });
    }
  });
  // Spec: Chat.ApprovedActions.SafariApprove — e: a missing header is refused
  it.each(["x-gilb-relay-nonce", "x-gilb-relay-ts", "x-gilb-relay-mac"])("a request without %s is refused", (h) => {
    const r = goodReq(); delete r.headers[h];
    expect(R.isReleaseAuthority(relayPairing(), r, SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — f: the past window is 60 s, the future allowance 5 s
  it("f: 61 s old is refused and 60 s old is ok; 4 s ahead is ok, 5 s ahead is ok, 6 s ahead is refused; 60 s ahead is refused", () => {
    const at = (age, n) => goodReq({ ts: String(NOW - age), nonce: n });
    expect(R.isReleaseAuthority(relayPairing(), at(61_000, "a1"), SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
    expect(R.isReleaseAuthority(relayPairing(), at(60_000, "a2"), SESSION)).toEqual({ ok: true });
    expect(R.isReleaseAuthority(relayPairing(), at(-4_000, "a3"), SESSION)).toEqual({ ok: true });
    expect(R.isReleaseAuthority(relayPairing(), at(-5_000, "a4"), SESSION)).toEqual({ ok: true });
    expect(R.isReleaseAuthority(relayPairing(), at(-6_000, "a5"), SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
    expect(R.isReleaseAuthority(relayPairing(), at(-60_000, "a6"), SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
    expect(R.RELAY_TS_WINDOW_MS).toBe(60_000);
    expect(R.RELAY_TS_FUTURE_MS).toBe(5_000);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — f: a nonce works once
  it("f: a replayed nonce is refused, and a refused request burns none", () => {
    const nonces = R.createNonceCache();
    const first = goodReq({ reqOver: { nonces } });
    expect(R.isReleaseAuthority(relayPairing(), first, SESSION)).toEqual({ ok: true });
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ reqOver: { nonces } }), SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
    const burn = goodReq({ nonce: "n-burn", key: "cd".repeat(32), reqOver: { nonces } }); // wrong key: refused, and the nonce stays unused
    expect(R.isReleaseAuthority(relayPairing(), burn, SESSION).ok).toBe(false);
    expect(R.isReleaseAuthority(relayPairing(), goodReq({ nonce: "n-burn", reqOver: { nonces } }), SESSION)).toEqual({ ok: true });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — f: the nonce is kept 120 s
  it("f: the nonce cache keeps a nonce for 120 s and then forgets it; a missing cache refuses", () => {
    const c = R.createNonceCache();
    c.add("p", "a", NOW);
    expect(c.seen("p", "a", NOW + 119_999)).toBe(true);
    expect(c.seen("p", "a", NOW + 120_001)).toBe(false);
    expect(R.NONCE_TTL_MS).toBe(120_000);
    const r = goodReq(); delete r.nonces;
    expect(R.isReleaseAuthority(relayPairing(), r, SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — f: a full cache REFUSES; it never evicts an unexpired nonce (so no proof can be replayed inside its window)
  it("f: 10,050 fresh proofs, then the first replayed inside 60 s, is refused; the cache refuses new proofs once full instead of evicting", () => {
    const nonces = R.createNonceCache();
    const proof = (n, key = KEY, over = {}) => goodReq({ nonce: `n${n}`, key, reqOver: { nonces, ...over } });
    const pairing = relayPairing();
    let ok = 0;
    const first = proof(0);
    for (let i = 0; i < 10_050; i++) if (R.isReleaseAuthority(pairing, proof(i), SESSION).ok) ok++;
    expect(ok).toBe(10_000);
    // the first proof's nonce is still remembered: replaying it (same headers) is refused
    expect(R.isReleaseAuthority(pairing, first, SESSION)).toEqual({ ok: false, reason: "relay-unproven" });
    expect(R.isReleaseAuthority(pairing, proof(10_050), SESSION)).toEqual({ ok: false, reason: "relay-unproven" }); // a new, valid proof is refused while the cache is full
    expect(R.isReleaseAuthority(pairing, proof(5_000), SESSION)).toEqual({ ok: false, reason: "relay-unproven" }); // a nonce in the middle is not forgotten either
  });
  // Spec: Chat.ApprovedActions.SafariApprove — f: one pairing filling its cache does not shut another pairing out
  it("f: the cache is per pairing: a full cache of one pairing leaves another pairing's proofs working", () => {
    const nonces = R.createNonceCache(120_000, 50);
    const A = relayPairing();
    const B = relayPairing({ relayKey: "cd".repeat(32) });
    for (let i = 0; i < 60; i++) R.isReleaseAuthority(A, goodReq({ nonce: `a${i}`, reqOver: { nonces } }), SESSION);
    expect(R.isReleaseAuthority(A, goodReq({ nonce: "a-new", reqOver: { nonces } }), SESSION).ok).toBe(false);
    expect(R.isReleaseAuthority(B, goodReq({ nonce: "b1", key: "cd".repeat(32), reqOver: { nonces } }), SESSION)).toEqual({ ok: true });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — f: expired nonces free room again
  it("f: when the oldest nonces have expired, room is made and new proofs work again", () => {
    const c = R.createNonceCache(1_000, 3);
    expect(c.add("p", "a", 0) && c.add("p", "b", 10) && c.add("p", "c", 20)).toBe(true);
    expect(c.add("p", "d", 500)).toBe(false);
    expect(c.add("p", "d", 1_005)).toBe(true); // a and b expired, c not
    expect(c.seen("p", "c", 1_005)).toBe(true);
    expect(c.add("p", "c", 1_005)).toBe(false); // already there
    expect(c.seen("other", "c", 1_005)).toBe(false);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — g: the pairing was attested from the ship origin
  it("g: an attestedOrigin that is not the ship origin is refused 'origin', whatever the proof", () => {
    for (const a of ["https://evil.com", null, undefined, "http://gilb.com"]) {
      expect(R.isReleaseAuthority(relayPairing({ attestedOrigin: a }), goodReq(), SESSION), String(a)).toEqual({ ok: false, reason: "origin" });
    }
  });
  // Spec: Chat.ApprovedActions.SafariApprove — the turn's tool call is judged by the verdict of the request that started the turn
  it("a verdict given in `proven` stands in for a request that has none (the chat tool call), and a failed one refuses", () => {
    expect(R.isReleaseAuthority(relayPairing(), { authOrigin: null, shipOrigin: SHIP, proven: { ok: true } }, SESSION)).toEqual({ ok: true });
    expect(R.isReleaseAuthority(relayPairing(), { authOrigin: null, shipOrigin: SHIP, proven: { ok: false, reason: "relay-repair-needed" } }, SESSION)).toEqual({ ok: false, reason: "relay-repair-needed" });
    expect(R.isReleaseAuthority(relayPairing(), { authOrigin: null, shipOrigin: SHIP }, SESSION).ok).toBe(false);
  });
  // Spec: Chat.ApprovedActions.SafariApprove — a relay pairing never passes through the direct branch
  it("a relay pairing whose authOrigin is the ship origin (taken from a header) still needs the proof", () => {
    const r = goodReq({ reqOver: { authOrigin: SHIP, headers: { "x-gilb-relay-origin": SHIP } } });
    expect(R.isReleaseAuthority(relayPairing(), r, SESSION).ok).toBe(false);
    expect(R.isReleaseAuthority({ kind: "relay", relayKey: null }, { authOrigin: SHIP, shipOrigin: SHIP, headers: { "x-gilb-relay-origin": SHIP } }, SESSION)).toEqual({ ok: false, reason: "relay-repair-needed" });
  });
});

describe("relayWindowCheck, releaseFor, reasonSentence", () => {
  // Spec: Chat.ApprovedActions.SafariApprove — the pairing request passes the same window checks before a key is made
  it("relayWindowCheck needs the Host, the own Origin, a loopback socket and the ship origin behind the window", () => {
    expect(R.relayWindowCheck(goodReq())).toEqual({ ok: true });
    expect(R.relayWindowCheck(goodReq({ reqOver: { host: "attacker.example", origin: "http://attacker.example" } }))).toMatchObject({ ok: false });
    expect(R.relayWindowCheck(goodReq({ reqOver: { remoteAddress: "10.0.0.1" } }))).toMatchObject({ ok: false });
    expect(R.relayWindowCheck(goodReq({ sentRelayOrigin: "https://evil.com" }))).toEqual({ ok: false, reason: "origin" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — the books' helper: no pairing means a direct one with the origin given
  it("releaseFor treats a caller with only an origin as a direct pairing, and keeps the ship origin the book gives", () => {
    expect(R.releaseFor({ owner: "o", pairingOrigin: SHIP }, SHIP, SESSION)).toEqual({ ok: true });
    expect(R.releaseFor({ owner: "o", pairingOrigin: "https://evil.com" }, SHIP, SESSION)).toEqual({ ok: false, reason: "origin" });
    expect(R.releaseFor({ owner: "o", pairingOrigin: null }, SHIP, SESSION)).toEqual({ ok: false, reason: "origin" });
    expect(R.releaseFor({ owner: "o", pairingOrigin: SHIP, req: { authOrigin: "https://evil.com", shipOrigin: "https://evil.com" } }, SHIP, SESSION)).toEqual({ ok: false, reason: "origin" });
  });
  // Spec: Chat.ApprovedActions.SafariApprove — every reason has a sentence
  it("every reason has its own sentence, and the key sentence is not given for another reason", () => {
    const s = ["relay-unproven", "relay-repair-needed", "not-key-holder", "not-owner", "origin"].map((r) => R.reasonSentence(r, "approve a ship"));
    expect(new Set(s).size).toBe(5);
    expect(s[1]).toMatch(/paired again/);
  });
});
