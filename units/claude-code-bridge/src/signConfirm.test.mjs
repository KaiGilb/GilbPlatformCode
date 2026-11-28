// @vitest-environment node
// Sign confirm (0.4.3, batch 3, S3): the click opens a challenge; only a typed, timed, one-use confirmation from the page can follow. Pure state machine, fake clock.
// Spec: B20 — a ship-like act needs a second step the chat cannot take: B20a skip, B20b replay, B20c time window, B20d other pairing/session, B20e typed characters, B20f channel.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import * as C from "./signConfirm.ts";

const SHA = "abcdef0123456789".repeat(4); // a made-up 64-hex hash
const SHA8 = "abcdef01";
const WHO = { pairingId: "p1", sessionId: "s1" };
const PAGE = { ...WHO, channel: "page" };

/** A book with a fake clock the test moves; one request opened and clicked. */
function clicked(extra = {}) {
  let t = 1_000_000;
  const clock = { now: () => t, set: (x) => { t = x; }, at: (d) => { t = 1_000_000 + d; } };
  const book = C.createConfirmBook({ now: clock.now });
  book.open("r1", SHA);
  const ch = book.approve("r1", WHO);
  return { book, ch, clock, ...extra };
}

describe("signConfirm", () => {
  describe("approve", () => {
    it("opens a challenge instead of running: confirm state, 32-byte base64url nonce, notBefore +1 s, expiry +60 s", () => {
      const { book, ch } = clicked();
      expect(ch).toMatchObject({ ok: true, state: "confirm", notBefore: 1_001_000, expiresAt: 1_060_000 });
      expect(ch.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(ch.nonce, "base64url").length).toBe(32);
      expect(ch.challengeId).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(book.status("r1")).toEqual({ state: "confirm" });
    });
    it("gives a different nonce each time and never a second challenge for the same request", () => {
      const a = clicked(); const b = clicked();
      expect(a.ch.nonce).not.toBe(b.ch.nonce);
      expect(a.book.approve("r1", WHO)).toMatchObject({ ok: false });
      expect(a.book.approve("nope", WHO)).toMatchObject({ ok: false });
    });
    it("keeps only a hash of the nonce (the state holds nothing that equals it)", () => {
      const src = fs.readFileSync(new URL("./signConfirm.ts", import.meta.url), "utf8");
      expect(src).not.toMatch(/\bnonce:\s*nonce/); // no entry field stores the nonce itself
      expect(src).toMatch(/nonceHash/);
    });
  });

  describe("a good confirmation", () => {
    // Spec: B20 — the exact flow passes: same pairing and session, page channel, in the window, right nonce, the first 8 hex
    it("passes at exactly notBefore and one ms before expiry, and the request is then confirmed", () => {
      for (const d of [1000, 59_999]) {
        const { book, ch, clock } = clicked();
        clock.at(d);
        expect(book.confirm("r1", ch.challengeId, ch.nonce, SHA8, PAGE)).toEqual({ ok: true, state: "confirmed" });
        expect(book.status("r1")).toEqual({ state: "confirmed" });
      }
    });
  });

  describe("B20a: the click alone signs nothing", () => {
    // Spec: B20a — after approve, nothing is confirmed until the typed confirm arrives; a confirm with no challenge is refused
    it("is not confirmed after approve, and a confirm for a request that was never clicked is refused", () => {
      const { book } = clicked();
      expect(book.status("r1").state).toBe("confirm");
      book.open("r2", SHA);
      const r = book.confirm("r2", "x", "y", SHA8, PAGE);
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/no confirmation was asked for/);
      expect(book.status("r2").state).toBe("pending");
    });
  });

  describe("B20b: replay", () => {
    // Spec: B20b — the nonce works once: a second call is refused as used, after a pass and after a failure alike
    it("refuses the same confirmation a second time (after a pass)", () => {
      const { book, ch, clock } = clicked(); clock.at(2000);
      expect(book.confirm("r1", ch.challengeId, ch.nonce, SHA8, PAGE).ok).toBe(true);
      const r = book.confirm("r1", ch.challengeId, ch.nonce, SHA8, PAGE);
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/already used/);
    });
    it("a wrong try ends the request and the right one after it is refused as used", () => {
      const { book, ch, clock } = clicked(); clock.at(2000);
      expect(book.confirm("r1", ch.challengeId, ch.nonce, "00000000", PAGE).ok).toBe(false);
      expect(book.status("r1").state).toBe("ended");
      const r = book.confirm("r1", ch.challengeId, ch.nonce, SHA8, PAGE);
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/already used/);
      expect(book.approve("r1", WHO).ok).toBe(false); // no second challenge
    });
  });

  describe("B20c: the time window", () => {
    // Spec: B20c — too late (+60001 ms and exactly +60000) and too early (+999 ms) end the request
    it.each([[60_001, /too long/], [60_000, /too long/]])("refuses at +%i ms and ends the request", (d, re) => {
      const { book, ch, clock } = clicked(); clock.at(d);
      const r = book.confirm("r1", ch.challengeId, ch.nonce, SHA8, PAGE);
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(re);
      expect(book.status("r1").state).toBe("ended");
    });
    it("refuses 999 ms after the click (too early) and ends the request", () => {
      const { book, ch, clock } = clicked(); clock.at(999);
      const r = book.confirm("r1", ch.challengeId, ch.nonce, SHA8, PAGE);
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/too early/);
      expect(book.status("r1").state).toBe("ended");
    });
    it("a challenge nobody answers ends by itself at 60 s", () => {
      const { book, clock } = clicked(); clock.at(59_999);
      expect(book.status("r1").state).toBe("confirm");
      clock.at(60_000);
      expect(book.status("r1")).toMatchObject({ state: "ended" });
      expect(book.approve("r1", WHO).ok).toBe(false);
    });
  });

  describe("B20d: another pairing or session", () => {
    // Spec: B20d — only the pairing and session that clicked can confirm
    it.each([["pairing", { pairingId: "p2", sessionId: "s1" }], ["session", { pairingId: "p1", sessionId: "s2" }]])("refuses another %s and ends the request", (_n, who) => {
      const { book, ch, clock } = clicked(); clock.at(2000);
      const r = book.confirm("r1", ch.challengeId, ch.nonce, SHA8, { ...who, channel: "page" });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/another pairing or session/);
      expect(book.status("r1").state).toBe("ended");
    });
    it("refuses a wrong challenge id or a wrong nonce", () => {
      const a = clicked(); a.clock.at(2000);
      expect(a.book.confirm("r1", "other", a.ch.nonce, SHA8, PAGE).reason).toMatch(/not the challenge/);
      const b = clicked(); b.clock.at(2000);
      expect(b.book.confirm("r1", b.ch.challengeId, "x".repeat(43), SHA8, PAGE).reason).toMatch(/nonce is wrong/);
    });
  });

  describe("B20e: the typed characters", () => {
    // Spec: B20e — exactly the first 8 lowercase hex of the bridge's sha256
    it.each(["ABCDEF01", "abcdef0", "abcdef012", "abcdef02", "", "abcdef0 ", " abcdef01"])("refuses %j and ends the request", (typed) => {
      const { book, ch, clock } = clicked(); clock.at(2000);
      const r = book.confirm("r1", ch.challengeId, ch.nonce, typed, PAGE);
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/not the start of the hash/);
      expect(book.status("r1").state).toBe("ended");
    });
    it("refuses a non-string", () => {
      const { book, ch, clock } = clicked(); clock.at(2000);
      expect(book.confirm("r1", ch.challengeId, ch.nonce, undefined, PAGE).ok).toBe(false);
    });
  });

  describe("B20f: the tool channel", () => {
    // Spec: B20f — a confirmation from a chat tool never counts, even with every other thing right
    it.each(["tool", "", "Page", undefined])("refuses channel %j and ends the request", (channel) => {
      const { book, ch, clock } = clicked(); clock.at(2000);
      const r = book.confirm("r1", ch.challengeId, ch.nonce, SHA8, { ...WHO, channel });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/types it on the page/);
      expect(book.status("r1").state).toBe("ended");
    });
  });

  describe("build constraints", () => {
    // Spec: the build inlines this file: crypto is its only import and `export`s are strippable
    it("imports only crypto and parses after the build's stripping", async () => {
      const ts = (await import("typescript")).default;
      const text = fs.readFileSync(new URL("./signConfirm.ts", import.meta.url), "utf8");
      let js = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
      expect([...js.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1])).toEqual(["node:crypto"]);
      js = js.replace(/^import\s[^;]*?;[ \t]*\n/gm, "").replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
      expect(/^(import|export) /m.test(js)).toBe(false);
      const names = Object.keys(C);
      expect(Object.keys(new Function("crypto", js + `\nreturn { ${names.join(", ")} };`)(await import("node:crypto"))).sort()).toEqual([...names].sort());
    });
  });
});
