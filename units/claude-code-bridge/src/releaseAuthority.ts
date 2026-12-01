/**
 * Release authority (0.5.0): the ONE place that decides whether a pairing may ask for, approve or confirm `ship.backend` and `bridge.sign`.
 *
 * `isReleaseAuthority(pairing, req, session)` answers `{ ok, reason }`. It is ok only when this computer holds the key AND the pairing owns the session AND
 *   - a DIRECT pairing was made from the ship origin (the REAL Origin header, kept by the bridge), or
 *   - a RELAY pairing (the Safari way: a bridge window the page opened, which sends every call from the bridge's own origin) proves, on each request, that the
 *     window and the page behind it are the ship origin. The proof is `relayProof`, an HMAC with a key made at pairing time and known to the bridge and the
 *     window only (the page never sees it). A relay header alone is a claim any local program can write; the MAC is what the claim is worth.
 *
 * WHY a function of its own: before 0.5.0 the same three checks sat inline in six places of two books; one place cannot drift. This file imports only crypto
 * (the build inlines it, see scripts/build-bridge.mjs) and reads no clock or state of its own: the clock and the nonce cache come in with the request.
 * Trust boundary, stated plainly: a program on this computer that can READ the relay key (or the pairing secret of a direct pairing) is as trusted as the person.
 */
import crypto from "node:crypto";

/** Why a request is refused. Every refusal answer carries one of these. */
export type ReleaseReason = "relay-unproven" | "relay-repair-needed" | "not-key-holder" | "not-owner" | "origin";
export interface ReleaseResult { ok: boolean; reason?: ReleaseReason }

/** What the bridge kept when the pairing was made. A pairing saved before 0.5.0 has no `relayKey`. */
export interface ReleasePairing {
  kind: "direct" | "relay";
  /** 32 random bytes as hex, made at pairing time for a relay pairing; null/absent on a direct pairing or one made before 0.5.0. */
  relayKey?: string | null;
  /** The origin the bridge window said it saw from the browser when the pairing was made (the X-Relay-Origin of the pairing request). */
  attestedOrigin?: string | null;
}

/**
 * Remembers each nonce for `ttlMs`, per pairing (`scope`). `seen` is read-only so a refused request burns nothing. `add` returns false when the nonce is already there OR when
 * this pairing's cache is full of nonces that have not expired: the proof is then REFUSED. Nothing unexpired is ever evicted, because evicting one would let its proof be replayed
 * inside its time window. One pairing filling its own cache cannot touch another's.
 */
export interface NonceCache { seen(scope: string, nonce: string, nowMs: number): boolean; add(scope: string, nonce: string, nowMs: number): boolean }
/** The request as the bridge saw it. Headers are lower-case, as Node gives them. */
export interface ReleaseReq {
  /** The REAL Origin header of this request (for a direct pairing: the one it was made with, kept by the bridge). */
  authOrigin: string | null;
  /** The origin a ship may be approved from (the build's SHIP_ORIGIN). Empty means nothing can be approved. */
  shipOrigin: string;
  method?: string;
  /** Path and query, as sent. */
  path?: string;
  /** The raw body text, as sent (the MAC covers its sha256). */
  body?: string;
  headers?: Record<string, string | string[] | undefined>;
  /** The real Origin header of THIS request (a relay request carries the bridge's own origin). */
  origin?: string | undefined;
  host?: string | undefined;
  remoteAddress?: string | undefined;
  /** The bridge's own port, for the Host check. */
  port?: number;
  nowMs?: number;
  nonces?: NonceCache;
  /**
   * A verdict `relayProof` already gave on an earlier request of the same pairing. Used for the one step that has no request of its own: the chat model's tool call
   * (request_action) runs inside the turn, so the turn keeps the verdict of the request that started it.
   */
  proven?: ReleaseResult;
}

/** The two facts the book knows and this file cannot: this computer holds the key, and the pairing owns the session (request). */
export interface ReleaseSession { keyHolder: boolean; ownsSession: boolean }

export const RELAY_TS_WINDOW_MS = 60_000;
/** A proof dated in the future is accepted only this far ahead (the window and the bridge share one clock; more is a made-up time). */
export const RELAY_TS_FUTURE_MS = 5_000;
export const NONCE_TTL_MS = 120_000;
const NONCE_CAP = 10_000;
const HEX64 = /^[0-9a-f]{64}$/;

/** A nonce cache per pairing, each holding at most `cap` unexpired nonces for `ttlMs`; see {@link NonceCache}. */
export function createNonceCache(ttlMs: number = NONCE_TTL_MS, cap: number = NONCE_CAP): NonceCache {
  const scopes = new Map<string, Map<string, number>>();
  const sweep = (m: Map<string, number>, nowMs: number) => { for (const [k, t] of m) { if (nowMs - t > ttlMs) m.delete(k); else break; } };
  return {
    seen(scope, nonce, nowMs) { const m = scopes.get(scope); if (!m) return false; sweep(m, nowMs); const t = m.get(nonce); return t !== undefined && nowMs - t <= ttlMs; },
    add(scope, nonce, nowMs) {
      let m = scopes.get(scope);
      if (!m) { m = new Map(); scopes.set(scope, m); }
      sweep(m, nowMs);
      if (m.has(nonce) || m.size >= cap) return false;
      m.set(nonce, nowMs);
      return true;
    },
  };
}

const sha256hex = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const one = (v: string | string[] | undefined): string | undefined => (typeof v === "string" ? v : undefined);

/** The text the MAC covers. The window builds the very same text, so this is exported for it and for the tests. */
export function relayMacInput(method: string, path: string, body: string, relayOrigin: string, nonce: string, ts: string): string {
  return [method, path, sha256hex(body), relayOrigin, nonce, ts].join("\n");
}
/** HMAC-SHA256, hex, of `relayMacInput` under the pairing's relay key. */
export function relayMac(relayKeyHex: string, input: string): string {
  return crypto.createHmac("sha256", Buffer.from(relayKeyHex, "hex")).update(input, "utf8").digest("hex");
}

const loopback = (a: string | undefined) => a === "::1" || a === "::ffff:127.0.0.1" || (a !== undefined && /^127\.\d+\.\d+\.\d+$/.test(a));

/**
 * The part of the proof that needs no key, and that a pairing request must pass too before a key is made for it: Host is this bridge's (DNS rebinding), the real Origin is
 * this bridge's own, the socket is loopback, and the window says the page behind it is the ship origin.
 */
export function relayWindowCheck(req: ReleaseReq): ReleaseResult {
  const host = req.host;
  const own = req.port === undefined ? [] : [`127.0.0.1:${req.port}`, `localhost:${req.port}`];
  // Host first: the Origin below is only "this bridge's own" when it is built from a Host that is this bridge's.
  if (host === undefined || !own.includes(host)) return { ok: false, reason: "relay-unproven" };
  if (req.origin !== `http://${host}`) return { ok: false, reason: "relay-unproven" };
  if (!loopback(req.remoteAddress)) return { ok: false, reason: "relay-unproven" };
  if (!req.shipOrigin || one((req.headers ?? {})["x-gilb-relay-origin"]) !== req.shipOrigin) return { ok: false, reason: "origin" };
  return { ok: true };
}

/**
 * Every check of the relay proof, in this order (the first that fails refuses; a nonce is used up only when ALL the others passed, so a refused request burns none):
 * the pairing has a key; the pairing was attested from the ship origin; the window checks (see relayWindowCheck); the time is within 60 s; the MAC fits; the nonce is new.
 */
export function relayProof(pairing: ReleasePairing, req: ReleaseReq): ReleaseResult {
  // A pairing made before 0.5.0 has no key and cannot be proven: the person pairs again.
  if (!pairing.relayKey || !HEX64.test(pairing.relayKey)) return { ok: false, reason: "relay-repair-needed" };
  if (!req.shipOrigin || pairing.attestedOrigin !== req.shipOrigin) return { ok: false, reason: "origin" };
  const w = relayWindowCheck(req);
  if (!w.ok) return w;
  const h = req.headers ?? {};
  const relayOrigin = one(h["x-gilb-relay-origin"]) ?? "";
  const nonce = one(h["x-gilb-relay-nonce"]);
  const tsText = one(h["x-gilb-relay-ts"]);
  const mac = one(h["x-gilb-relay-mac"]);
  if (!nonce || !tsText || !mac || nonce.length > 128 || !/^\d{1,16}$/.test(tsText) || !/^[0-9a-f]{64}$/.test(mac)) return { ok: false, reason: "relay-unproven" };
  const nowMs = req.nowMs ?? Date.now();
  const age = nowMs - Number(tsText);
  if (age > RELAY_TS_WINDOW_MS || -age > RELAY_TS_FUTURE_MS) return { ok: false, reason: "relay-unproven" };
  const want = Buffer.from(relayMac(pairing.relayKey, relayMacInput(req.method ?? "", req.path ?? "", req.body ?? "", relayOrigin, nonce, tsText)), "hex");
  if (!crypto.timingSafeEqual(want, Buffer.from(mac, "hex"))) return { ok: false, reason: "relay-unproven" };
  // One pairing's nonces are kept apart from every other's (scope = a hash of its key). A full cache refuses; it never evicts an unexpired nonce.
  const scope = sha256hex(pairing.relayKey);
  if (!req.nonces || req.nonces.seen(scope, nonce, nowMs)) return { ok: false, reason: "relay-unproven" };
  if (!req.nonces.add(scope, nonce, nowMs)) return { ok: false, reason: "relay-unproven" };
  return { ok: true };
}

/**
 * @returns ok when this computer holds the key, the pairing owns the session, and the pairing is a direct one from the ship origin or a relay one whose proof passes.
 * The reason of a refusal is the first thing that failed, in this order: key, then the origin side (origin or relay-*), then ownership.
 */
export function isReleaseAuthority(pairing: ReleasePairing, req: ReleaseReq, session: ReleaseSession): ReleaseResult {
  if (!session.keyHolder) return { ok: false, reason: "not-key-holder" };
  if (pairing.kind === "direct") {
    if (!req.shipOrigin || req.authOrigin !== req.shipOrigin) return { ok: false, reason: "origin" };
  } else if (pairing.kind === "relay") {
    const p = req.proven ?? relayProof(pairing, req);
    if (!p.ok) return { ok: false, reason: p.reason ?? "relay-unproven" };
  } else {
    return { ok: false, reason: "origin" };
  }
  if (!session.ownsSession) return { ok: false, reason: "not-owner" };
  return { ok: true };
}

/** Who is asking, as the books get it: the owner key, the old origin field (a direct pairing's real Origin), and, for a relay pairing, the pairing and the request. */
export interface ReleaseWho { owner: string; pairingOrigin: string | null; pairing?: ReleasePairing; req?: ReleaseReq }

/** What the books call: fills in a direct pairing when the caller gave none (the books' own tests and any caller that has only the origin). */
export function releaseFor(who: ReleaseWho, shipOrigin: string, session: ReleaseSession): ReleaseResult {
  const pairing: ReleasePairing = who.pairing ?? { kind: "direct" };
  const req: ReleaseReq = { ...(who.req ?? {}), authOrigin: who.req?.authOrigin ?? who.pairingOrigin, shipOrigin };
  return isReleaseAuthority(pairing, req, session);
}

/** One sentence for the person for each reason. Words only; the code is what a program reads. */
export function reasonSentence(r: ReleaseReason | undefined, what: string): string {
  switch (r) {
    case "relay-repair-needed": return `this browser must be paired again before it may ${what}.`;
    case "relay-unproven": return `this browser could not prove it is the app, so it may not ${what}.`;
    case "not-owner": return `this pairing does not own that request, so it may not ${what}.`;
    case "not-key-holder": return `this computer has no usable key, so nothing can ${what}.`;
    default: return `this pairing may not ${what}.`;
  }
}
