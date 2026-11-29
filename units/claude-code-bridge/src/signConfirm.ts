/**
 * Sign confirm (0.4.3, batch 3 step S3): the second step between the person's click and a signing, as a pure state machine with a clock handed in.
 *
 * WHY: one click on a card must not sign. The click only OPENS a challenge: a random nonce that the PAGE shows to the person together with the first 8 hex of the
 * bridge's own sha256; the person's second act is a confirm button on the page, and the page sends those 8 characters back with the nonce, so a confirmation of another hash fails. A chat tool can never answer it:
 * the confirm is accepted only from the `page` channel, from the same pairing that clicked, not before 1.5 s (a click that is also the confirm) and not
 * after 60 s. The nonce works ONCE: it is used up by the first confirm call, pass or fail, and any failure or timeout ENDS the request; there is no second challenge,
 * so a new card is needed. Only a hash of the nonce is kept here. This file imports only crypto (the build inlines it, see scripts/build-bridge.mjs).
 */
import crypto from "node:crypto";

/** The settled window is 1.5 s to 60 s after the click (the redesign brief said 120 s for the life; the shorter, settled one stays). */
export const CONFIRM_NOT_BEFORE_MS = 1_500;
export const CONFIRM_LIFE_MS = 60_000;
const HEX8 = /^[0-9a-f]{8}$/;

export type ConfirmState = "pending" | "confirm" | "confirmed" | "ended";
/** Who acts: the pairing (the hash of the page's bridge secret). The page has no session of its own beyond the pairing, so the confirm is bound to this pairing, the request id and the challenge. */
export type Who = { pairingId: string };
export type ConfirmRefusal = { ok: false; reason: string };
export type Challenge = { ok: true; state: "confirm"; challengeId: string; nonce: string; notBefore: number; expiresAt: number };

interface Entry {
  state: ConfirmState;
  sha256: string;
  endedFor?: string | undefined;
  who?: Who | undefined;
  challengeId?: string | undefined;
  nonceHash?: Buffer | undefined;
  notBefore?: number | undefined;
  expiresAt?: number | undefined;
  used: boolean;
}

const sha256Of = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest();

/**
 * @param o.now - the clock in ms (injected; tests use a fake)
 * @param o.randomBytes - test-only: the source of random bytes
 */
export function createConfirmBook(o: { now: () => number; randomBytes?: (n: number) => Buffer }) {
  const rnd = o.randomBytes ?? ((n: number) => crypto.randomBytes(n));
  const entries = new Map<string, Entry>();

  const end = (e: Entry, why: string): ConfirmRefusal => { e.state = "ended"; e.endedFor = why; return { ok: false, reason: why }; };
  /** A confirm that is waiting past its life has ended, whoever asks. */
  const age = (e: Entry) => { if (e.state === "confirm" && e.expiresAt !== undefined && o.now() >= e.expiresAt) end(e, "the confirmation took too long; ask again"); };

  return {
    /** Registers a request that is waiting for the person's click. `sha256` is the bridge's own 64-hex hash of the bytes it would sign. */
    open(requestId: string, sha256: string): void {
      entries.set(requestId, { state: "pending", sha256, used: false });
    },

    /**
     * The person's click. Does NOT sign: it opens the challenge for this pairing and returns the nonce for the page to show. Only the nonce's hash is stored.
     * A request that is not waiting for a click (unknown, already in confirm, ended) is refused, and no second challenge is ever made.
     */
    approve(requestId: string, who: Who): Challenge | ConfirmRefusal {
      const e = entries.get(requestId);
      if (!e) return { ok: false, reason: "unknown request" };
      age(e);
      if (e.state !== "pending") return { ok: false, reason: "this request is not waiting for a click" };
      const nonce = rnd(32).toString("base64url");
      const t = o.now();
      e.state = "confirm";
      e.who = { pairingId: who.pairingId };
      e.challengeId = rnd(16).toString("base64url");
      e.nonceHash = sha256Of(nonce);
      e.notBefore = t + CONFIRM_NOT_BEFORE_MS;
      e.expiresAt = t + CONFIRM_LIFE_MS;
      return { ok: true, state: "confirm", challengeId: e.challengeId, nonce, notBefore: e.notBefore, expiresAt: e.expiresAt };
    },

    /**
     * The second ask (a confirm button that names the version and the sha8). The nonce is used up by the FIRST call (pass or fail). Succeeds only when, all at once: the request is in confirm state, the challenge id
     * is the one issued, the pairing is the clicker's, the channel is "page", now is in [notBefore, expiresAt), the nonce is the issued one and
     * `sha8` is exactly the first 8 lowercase hex characters of the bridge's sha256. Any failure ENDS the request.
     */
    confirm(requestId: string, challengeId: string, nonce: string, sha8: string, from: Who & { channel: string }): { ok: true; state: "confirmed" } | ConfirmRefusal {
      const e = entries.get(requestId);
      if (!e) return { ok: false, reason: "unknown request" };
      // Used up first: a replay is told so, whatever else is wrong with it.
      if (e.used) return { ok: false, reason: "this confirmation was already used" };
      if (e.state === "confirm") e.used = true;
      if (e.state !== "confirm") return { ok: false, reason: e.state === "ended" ? `this request has ended (${e.endedFor})` : "no confirmation was asked for" };
      if (typeof challengeId !== "string" || challengeId !== e.challengeId) return end(e, "that is not the challenge that was issued");
      if (!e.who || from.pairingId !== e.who.pairingId) return end(e, "the confirmation came from another pairing");
      if (from.channel !== "page") return end(e, "a confirmation counts only when it comes from the page");
      const t = o.now();
      if (t >= e.expiresAt!) return end(e, "the confirmation took too long; ask again");
      if (t < e.notBefore!) return end(e, "the confirmation came too early");
      if (typeof nonce !== "string" || !e.nonceHash || !crypto.timingSafeEqual(sha256Of(nonce), e.nonceHash)) return end(e, "the nonce is wrong");
      if (typeof sha8 !== "string" || !HEX8.test(sha8) || sha8 !== e.sha256.slice(0, 8)) return end(e, "the hash named in the confirmation is not the start of the hash");
      e.state = "confirmed";
      return { ok: true, state: "confirmed" };
    },

    /** The request's state now (a confirm that ran out of time reads as ended). */
    status(requestId: string): { state: ConfirmState | "unknown"; reason?: string } {
      const e = entries.get(requestId);
      if (!e) return { state: "unknown" };
      age(e);
      return e.endedFor ? { state: e.state, reason: e.endedFor } : { state: e.state };
    },

    /** Drops a request (it ended for another reason, or its card was declined). */
    close(requestId: string): void { entries.delete(requestId); },
  };
}
