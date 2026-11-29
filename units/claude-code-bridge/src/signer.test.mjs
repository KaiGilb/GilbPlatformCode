// @vitest-environment node
// The bridge's own signer (0.4.3, batch 3, S4 items 1-3): key file checks before any read, pinned-key match, canonical text, lock, timeout, B13 recompute order.
// Throwaway ed25519 keys made at test time; temp folders only; the real ~/.base-deploy and ~/.ssh are never touched. The byte computation is a fake `recompute` here
// (the real pipeline from git objects is tested in signCommit.test.mjs).
// Spec: B17 recompute before key, B18 key file checks, B25 one signing at a time, B26 timeout, contract = GilbApp's verifier and format (S0).
import { afterEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import * as S from "./signer.ts";
import * as W from "./signCommit.ts";
import { verifyUpdateManifest, updateSignedText, fileMatchesManifest } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { makeTmp, throwawayKey, write } from "./signFixture.mjs";

const posix = process.platform !== "win32";
const ORIGIN = "https://app.example.test";
const TEXT = 'export const BRIDGE_BUILD = "0.4.3";\n';
const SHA256 = crypto.createHash("sha256").update(TEXT).digest("hex");
const SERVED = { sha256: SHA256, size: Buffer.byteLength(TEXT), version: "0.4.3" };
const NOW = new Date("2026-11-29T12:34:56.789Z");

let tmp;
const T = () => (tmp ??= makeTmp());
afterEach(async () => { vi.restoreAllMocks(); if (tmp) await removeTestDir(tmp); tmp = undefined; });

/** A key file with the given bytes and mode, in a 0700 folder of the test's own. */
function keyFile(bytes, mode = 0o600, name = "bridge-update.pem") {
  const dir = path.join(T(), "keys"); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, name); fs.writeFileSync(f, bytes); fs.chmodSync(f, mode);
  return f;
}
/** Records every path handed to fs.openSync / fs.readFileSync, so a test can prove a file was never opened. */
function spyOpens() {
  const seen = [];
  const o = fs.openSync, r = fs.readFileSync;
  vi.spyOn(fs, "openSync").mockImplementation((...a) => { seen.push(String(a[0])); return o(...a); });
  vi.spyOn(fs, "readFileSync").mockImplementation((...a) => { seen.push(String(a[0])); return r(...a); });
  return seen;
}
const base = (k, f, over = {}) => ({ keyPath: f, updateKeys: [k.pin], origin: ORIGIN, served: SERVED, now: NOW, ...over });
const okRecompute = (served = SERVED) => async () => ({ ok: true, served });
const signArgs = (k, f, over = {}) => ({ lockFile: path.join(T(), "sign.lock"), keyPath: f, updateKeys: [k.pin], origin: ORIGIN, card: SERVED, recompute: okRecompute(), now: NOW, timeoutMs: 5000, ...over });

describe.skipIf(!posix)("signer: the key and the signature", () => {
  describe("a good signing and the contract with GilbApp's format (S0)", () => {
    // Spec: S0 contract — the text is 7 lines, "\n", no trailing newline; the record has exactly {version, sha256, size, signedAt, [minBridge], keyId, signature} in that order
    it("signs the canonical text, in S0's field order, and the signature verifies with the public key", () => {
      const k = throwawayKey("bu2"); const f = keyFile(k.pem);
      const r = S.signBridge(base(k, f));
      expect(r.ok).toBe(true);
      expect(Object.keys(r.record)).toEqual(["version", "sha256", "size", "signedAt", "keyId", "signature"]);
      expect(r.record).toMatchObject({ version: "0.4.3", sha256: SHA256, size: SERVED.size, signedAt: "2026-11-29T12:34:56Z", keyId: "bu2" });
      const text = ["gilb-claude-code-bridge-update-v1", `origin=${ORIGIN}`, "version=0.4.3", `sha256=${SHA256}`, `size=${SERVED.size}`, "signedAt=2026-11-29T12:34:56Z", "minBridge="].join("\n");
      expect(S.canonicalText({ origin: ORIGIN, ...r.record })).toBe(text);
      expect(crypto.verify(null, Buffer.from(text), k.publicKey, Buffer.from(r.record.signature, "base64"))).toBe(true);
    });
    it("with minBridge the record has it before keyId, and the last text line carries it", () => {
      const k = throwawayKey(); const r = S.signBridge(base(k, keyFile(k.pem), { minBridge: "0.4.0" }));
      expect(Object.keys(r.record)).toEqual(["version", "sha256", "size", "signedAt", "minBridge", "keyId", "signature"]);
      expect(S.canonicalText({ origin: ORIGIN, ...r.record }).split("\n").at(-1)).toBe("minBridge=0.4.0");
    });
    it("the bridge's own verifier (the one a running bridge uses) and file check accept the record, and its text is the bridge's updateSignedText", () => {
      const k = throwawayKey("bu1"); const r = S.signBridge(base(k, keyFile(k.pem), { minBridge: "0.4.0" }));
      const m = { format: 1, ...r.record };
      const v = verifyUpdateManifest(m, { running: "0.4.0", keys: [k.pin], now: NOW, origin: ORIGIN });
      expect(v.ok, JSON.stringify(v)).toBe(true);
      expect(fileMatchesManifest(Buffer.from(TEXT), r.record)).toEqual({ ok: true });
      expect(S.canonicalText({ origin: ORIGIN, ...r.record })).toBe(updateSignedText({ origin: ORIGIN, ...r.record }));
      const bad = verifyUpdateManifest({ ...m, version: "0.4.4" }, { running: "0.4.0", keys: [k.pin], now: NOW, origin: ORIGIN });
      expect(bad.ok).toBe(false); // the signature covers the version
      expect(verifyUpdateManifest(m, { running: "0.4.0", keys: [k.pin], now: NOW, origin: "https://other.example.test" }).ok).toBe(false); // and the origin
    });
    it("returns and logs nothing of the key", () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      const log = vi.spyOn(console, "log").mockImplementation(() => {}); const err = vi.spyOn(console, "error").mockImplementation(() => {});
      const r = S.signBridge(base(k, f));
      const body = k.pem.split("\n").filter((l) => l && !l.startsWith("-----")).join("");
      expect(JSON.stringify(r)).not.toContain(body.slice(0, 20));
      expect(log).not.toHaveBeenCalled(); expect(err).not.toHaveBeenCalled();
    });
  });

  describe("B18: the key file is checked before it is read", () => {
    // Spec: B18 — missing, link, directory, loose mode, hard link, other owner, size 0 and 10 KB are refused and the file is never opened
    function refused(label, mk, re, over = {}) {
      it(`refuses ${label} and never opens it`, () => {
        const k = throwawayKey(); const f = mk(k);
        const seen = spyOpens();
        const r = S.signBridge(base(k, f, over));
        expect(r.ok).toBe(false);
        expect(r.reason).toMatch(re);
        expect(seen.filter((p) => p.includes("keys"))).toEqual([]);
      });
    }
    refused("a missing file", () => path.join(T(), "keys", "none.pem"), /missing/);
    refused("a symlink to a good key", (k) => { const real = keyFile(k.pem, 0o600, "real.pem"); const l = path.join(T(), "keys", "link.pem"); fs.symlinkSync(real, l); return l; }, /link/);
    refused("a directory", () => { const d = path.join(T(), "keys", "dir.pem"); fs.mkdirSync(d, { recursive: true }); return d; }, /not a plain file/);
    refused("mode 0644", (k) => keyFile(k.pem, 0o644), /mode must be 0600/);
    refused("mode 0640", (k) => keyFile(k.pem, 0o640), /mode must be 0600/);
    refused("a second hard link", (k) => { const f = keyFile(k.pem); fs.linkSync(f, path.join(T(), "keys", "other-name")); return f; }, /more than one name/);
    refused("a file of another owner", (k) => keyFile(k.pem), /not owned by this user/, { uid: (process.getuid?.() ?? 0) + 1 });
    refused("an empty file", () => keyFile(Buffer.alloc(0)), /implausible size/);
    refused("a 10 KB file", () => keyFile(Buffer.alloc(10 * 1024, 65)), /implausible size/);
    refused("a relative path", () => "keys/x.pem", /location is not set/);
    it("a 0400 key is allowed (no group or other bits)", () => {
      const k = throwawayKey(); expect(S.signBridge(base(k, keyFile(k.pem, 0o400))).ok).toBe(true);
    });
    it("a file that is not a key is refused after the read, without its text in the answer", () => {
      const k = throwawayKey(); const f = keyFile(Buffer.from("this is not a key but it is long enough to pass the size check, 0123456789"));
      const r = S.signBridge(base(k, f));
      expect(r).toEqual({ ok: false, reason: "the signing key file is not a private key this bridge can use", secret: true });
    });
    it("Windows is not offered, whatever the file", () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      expect(S.signBridge(base(k, f, { platform: "win32" }))).toEqual({ ok: false, reason: "signing needs macOS on this version" });
    });
  });

  describe("the key must be one of the bridge's own pinned update keys", () => {
    // Spec: S4 item 1 — the key id comes from the match with the bridge's own keys; any other key is refused
    it("refuses a key whose public half is not pinned, and takes the id of the one that is", () => {
      const k = throwawayKey("bu1"), other = throwawayKey("bu2");
      const f = keyFile(k.pem);
      expect(S.signBridge(base(k, f, { updateKeys: [other.pin] }))).toEqual({ ok: false, reason: "that key is not one of this bridge's pinned update keys", secret: true });
      expect(S.signBridge(base(k, f, { updateKeys: [other.pin, k.pin] })).record.keyId).toBe("bu1");
    });
    it("refuses when the bridge has no usable pinned keys, an empty origin, or a badly described file", () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      expect(S.signBridge(base(k, f, { updateKeys: [] })).ok).toBe(false);
      expect(S.signBridge(base(k, f, { updateKeys: [{ id: "x", key: "AAAA" }] })).ok).toBe(false);
      expect(S.signBridge(base(k, f, { origin: "" })).ok).toBe(false);
      for (const served of [{ ...SERVED, sha256: "A".repeat(64) }, { ...SERVED, size: 0 }, { ...SERVED, version: "0.4.3\n" }]) expect(S.signBridge(base(k, f, { served })).ok).toBe(false);
    });
    it("refuses a key that is not ed25519", () => {
      const k = throwawayKey(); const rsa = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "pem", type: "pkcs8" });
      expect(S.signBridge(base(k, keyFile(rsa))).reason).toMatch(/not an ed25519 key/);
    });
    it("never reads the checkout's bridge-update-keys.json: a key pinned only there is refused", async () => {
      const k = throwawayKey("bu1"), real = throwawayKey("bu1"); const f = keyFile(k.pem);
      write(T(), "wt/bridge-update-keys.json", JSON.stringify([k.pin])); // the pull request's file names OUR throwaway key; the bridge's own pins do not
      const seen = spyOpens();
      const r = await S.signNow(signArgs(k, f, { updateKeys: [real.pin] }));
      expect(r).toEqual({ ok: false, reason: "that key is not one of this bridge's pinned update keys", secret: true });
      expect(seen.filter((p) => p.endsWith("bridge-update-keys.json"))).toEqual([]);
    });
  });
});

describe.skipIf(!posix)("signNow: the act", () => {
  describe("B17: the bytes are computed again before the key is read", () => {
    // Spec: B17 — bytes that changed between the card and the sign abort before the key file is opened
    it.each([["hash", { sha256: "1".repeat(64) }], ["size", { size: SERVED.size + 1 }], ["version", { version: "0.4.4" }]])("aborts when the %s changed, and never opens the key", async (_n, d) => {
      const k = throwawayKey(); const f = keyFile(k.pem); const seen = spyOpens();
      const r = await S.signNow(signArgs(k, f, { recompute: okRecompute({ ...SERVED, ...d }) }));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/changed after the card was made/);
      expect(seen.filter((p) => p === f)).toEqual([]);
    });
    it("aborts when the computation itself failed, and never opens the key", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem); const seen = spyOpens();
      expect((await S.signNow(signArgs(k, f, { recompute: async () => ({ ok: false, reason: "the child failed" }) }))).reason).toBe("the child failed");
      expect(seen.filter((p) => p === f)).toEqual([]);
    });
    it("signs when the bytes are the card's", async () => {
      const k = throwawayKey(); const r = await S.signNow(signArgs(k, keyFile(k.pem)));
      expect(r.ok).toBe(true);
      expect(r.record.sha256).toBe(SHA256);
    });
    it("signs the bytes the recompute returned (which equal the card's), never the card's own text", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      const r = await S.signNow(signArgs(k, f));
      expect(S.canonicalText({ origin: ORIGIN, ...r.record })).toContain(`sha256=${SHA256}`);
    });
  });

  describe("B25: one signing at a time", () => {
    // Spec: B25 — a held lock refuses; a lock whose process is gone is freed; the lock is released after success and after failure
    it("refuses while another signing holds the lock, and does not touch the key", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem); const a = signArgs(k, f);
      fs.writeFileSync(a.lockFile, String(process.pid));
      const seen = spyOpens();
      const r = await S.signNow(a);
      expect(r).toEqual({ ok: false, reason: "another signing is running; try again when it has finished" });
      expect(seen.filter((p) => p === f)).toEqual([]);
      expect(fs.existsSync(a.lockFile)).toBe(true); // a refused caller never removes someone else's lock
    });
    it("frees a lock left by a process that is gone, then signs", async () => {
      const k = throwawayKey(); const a = signArgs(k, keyFile(k.pem));
      const dead = await new Promise((res) => { const c = spawn(process.execPath, ["-e", ""]); c.on("exit", () => res(c.pid)); });
      fs.writeFileSync(a.lockFile, String(dead));
      expect((await S.signNow(a)).ok).toBe(true);
    });
    it("frees a lock that holds no pid, and one older than 15 minutes", async () => {
      const k = throwawayKey(); const a = signArgs(k, keyFile(k.pem));
      fs.writeFileSync(a.lockFile, "junk");
      expect((await S.signNow(a)).ok).toBe(true);
      fs.writeFileSync(a.lockFile, String(process.pid));
      expect((await S.signNow({ ...a, clock: () => Date.now() + S.SIGN_LOCK_STALE_MS + 1000 })).ok).toBe(true);
    });
    it("releases the lock after a success and after a refusal", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem); const a = signArgs(k, f);
      await S.signNow(a); expect(fs.existsSync(a.lockFile)).toBe(false);
      await S.signNow({ ...a, recompute: async () => ({ ok: false, reason: "x" }) }); expect(fs.existsSync(a.lockFile)).toBe(false);
    });
    it("two signings started together: one runs, the other is refused", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      const slow = async () => { await new Promise((r) => setTimeout(r, 200)); return { ok: true, served: SERVED }; };
      const a = signArgs(k, f, { recompute: slow });
      const [x, y] = await Promise.all([S.signNow(a), S.signNow(a)]);
      expect([x.ok, y.ok].sort()).toEqual([false, true]);
    });
  });

  describe("B26: the overall time limit", () => {
    // Spec: B26 — a computation that never ends is cut off, nothing is signed, the lock is freed and the key was never read
    const LATE = { ok: false, reason: "signing took too long and was stopped; nothing was signed" };
    it("answers at the limit while a step is still running, and the lock stays until that step has stopped", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem); let finish;
      const a = signArgs(k, f, { timeoutMs: 200, recompute: () => new Promise((r) => { finish = () => r({ ok: true, served: SERVED }); }) });
      const seen = spyOpens(); const t0 = Date.now();
      expect(await S.signNow(a)).toEqual(LATE);
      expect(Date.now() - t0).toBeLessThan(3000);
      expect(fs.existsSync(a.lockFile)).toBe(true); // the work has not stopped, so a second signing cannot overlap it
      expect(await S.signNow(a)).toMatchObject({ ok: false, reason: expect.stringMatching(/another signing is running/) });
      finish();
      await vi.waitFor(() => expect(fs.existsSync(a.lockFile)).toBe(false));
      expect(seen.filter((p) => p === f)).toEqual([]); // F5: the key was never opened after the limit
    });
    it("a slow step that ends AFTER the limit does not go on to open the key or sign", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      const a = signArgs(k, f, { timeoutMs: 100, recompute: async () => { await new Promise((r) => setTimeout(r, 400)); return { ok: true, served: SERVED }; } });
      const seen = spyOpens();
      expect(await S.signNow(a)).toEqual(LATE);
      await vi.waitFor(() => expect(fs.existsSync(a.lockFile)).toBe(false), { timeout: 3000 });
      expect(seen.filter((p) => p === f)).toEqual([]);
    });
    it("a step that finishes inside the limit still signs", async () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      const a = signArgs(k, f, { timeoutMs: 2000, recompute: async () => { await new Promise((r) => setTimeout(r, 50)); return { ok: true, served: SERVED }; } });
      expect((await S.signNow(a)).ok).toBe(true);
      expect(fs.existsSync(a.lockFile)).toBe(false);
    });
  });

  describe("the kind is offered only on macOS", () => {
    // Spec: the key file's checks and the person's key folder are the macOS ones; Windows and Linux: bridge.sign is not offered, plainly
    it.each(["win32", "linux"])("%s: not offered with the plain reason", (platform) => {
      expect(W.signKindOffered(platform)).toEqual({ offered: false, reason: "signing needs macOS on this version" });
    });
    it("darwin is offered", () => {
      expect(W.signKindOffered("darwin")).toEqual({ offered: true });
    });
    it("the signing act itself refuses on Windows", async () => {
      const k = throwawayKey(); expect(await S.signNow(signArgs(k, keyFile(k.pem), { platform: "win32" }))).toEqual({ ok: false, reason: "signing needs macOS on this version" });
    });
  });
});

describe("batch 4: the folders above the key, descriptor identity, strict versions", () => {
  const dirIn = (name, mode = 0o755) => { const d = path.join(T(), name); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, mode); return d; };
  const put = (dir, name = "k.pem") => { const f = path.join(dir, name); fs.writeFileSync(f, "x".repeat(100), { mode: 0o600 }); return f; };

  // Spec: item 5 — every folder above the key (up to, not including, the home) is a real folder, ours, closed to group and others
  describe.skipIf(!posix)("parentsCheck and keyFileCheck", () => {
    it("accepts a folder that is ours and closed", () => {
      const f = put(dirIn("good", 0o700));
      expect(S.parentsCheck(f)).toEqual({ ok: true });
      expect(S.keyFileCheck(f)).toMatchObject({ ok: true });
    });
    it.each([[0o775, "group"], [0o757, "others"], [0o777, "everyone"]])("refuses a key folder with mode %o (writable by %s)", (mode) => {
      const f = put(dirIn("open", mode));
      expect(S.keyFileCheck(f)).toEqual({ ok: false, reason: "a folder above the file can be written by other users", secret: true });
    });
    it("refuses a key folder that is a link, and one owned by someone else", () => {
      const real = dirIn("real", 0o700); const f = put(real);
      const link = path.join(T(), "link"); fs.symlinkSync(real, link);
      expect(S.keyFileCheck(path.join(link, "k.pem"))).toEqual({ ok: false, reason: "a folder above the file is a link; it must be the folder itself", secret: true });
      expect(S.parentsCheck(f, { uid: process.getuid() + 1 })).toEqual({ ok: false, reason: "a folder above the file is not owned by this user", secret: true });
    });
    it("with a home, every folder between the key and the home is checked, the home itself is not", () => {
      const home = dirIn("home", 0o755); // the home itself is checked too (below)
      const outer = path.join(home, "a"); fs.mkdirSync(outer, { mode: 0o700 });
      const inner = path.join(outer, "b"); fs.mkdirSync(inner, { mode: 0o700 });
      const f = put(inner);
      expect(S.keyFileCheck(f, { home })).toMatchObject({ ok: true });
      fs.chmodSync(outer, 0o770); // a folder in the middle that others can write
      expect(S.keyFileCheck(f, { home }).reason).toMatch(/written by other users/);
      expect(S.keyFileCheck(f).ok).toBe(true); // without a home only the file's own folder counts
      fs.chmodSync(outer, 0o700);
      // Spec: F3 (tester round 2) — the home folder itself is judged: owned by this user, closed to group and others
      fs.chmodSync(home, 0o777);
      expect(S.keyFileCheck(f, { home })).toEqual({ ok: false, reason: "a folder above the file can be written by other users", secret: true });
      fs.chmodSync(home, 0o775); expect(S.keyFileCheck(f, { home }).ok).toBe(false);
      fs.chmodSync(home, 0o755);
      expect(S.parentsCheck(f, { stopAt: home, uid: process.getuid() + 1 }).reason).toMatch(/not owned/);
      expect(S.keyFileCheck(f, { home })).toMatchObject({ ok: true });
      const swapped = path.join(home, "swapped"); fs.renameSync(outer, swapped); fs.symlinkSync(swapped, outer);
      expect(S.keyFileCheck(f, { home }).reason).toMatch(/is a link/);
    });
    it("signBridge refuses through the same checks and never opens the key", () => {
      const k = throwawayKey(); const dir = dirIn("loose", 0o777); const f = path.join(dir, "k.pem"); fs.writeFileSync(f, k.pem, { mode: 0o600 });
      const seen = spyOpens();
      expect(S.signBridge(base(k, f)).reason).toMatch(/written by other users/);
      expect(seen.filter((p) => p === f)).toEqual([]);
    });
    it("Windows: the home is only checked for being a link", () => {
      const home = dirIn("hw", 0o777); const f = put(path.join(home, "k") && (() => { const d = path.join(home, "k"); fs.mkdirSync(d); return d; })());
      expect(S.parentsCheck(f, { platform: "win32", stopAt: home })).toEqual({ ok: true });
    });
    it("a home given to signBridge is used", () => {
      const k = throwawayKey(); const home = dirIn("h2", 0o755); const mid = path.join(home, "m"); fs.mkdirSync(mid, { mode: 0o777 }); fs.chmodSync(mid, 0o777);
      const dir = path.join(mid, "d"); fs.mkdirSync(dir, { mode: 0o700 }); const f = path.join(dir, "k.pem"); fs.writeFileSync(f, k.pem, { mode: 0o600 });
      expect(S.signBridge(base(k, f)).ok).toBe(true);
      expect(S.signBridge(base(k, f, { home })).reason).toMatch(/written by other users/);
    });
  });
  it("Windows keeps the not-a-link rule and skips owner and mode", () => {
    const f = put(dirIn("win", 0o777));
    expect(S.parentsCheck(f, { platform: "win32" })).toEqual({ ok: true });
    if (posix) {
      const link = path.join(T(), "wl"); fs.symlinkSync(path.dirname(f), link);
      expect(S.parentsCheck(path.join(link, "k.pem"), { platform: "win32" }).reason).toMatch(/is a link/);
    }
  });

  // Spec: item 5 — the opened descriptor is the file lstat checked (device and inode)
  describe.skipIf(!posix)("descriptor identity", () => {
    it("the key: a descriptor whose inode is not the lstat'd file's is refused, and nothing is signed", () => {
      const k = throwawayKey(); const f = keyFile(k.pem);
      const real = fs.fstatSync; let fired = 0;
      vi.spyOn(fs, "fstatSync").mockImplementation((fd, ...r) => { const st = real(fd, ...r); fired++; return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { ino: st.ino + 1 }); });
      const r = S.signBridge(base(k, f));
      expect(fired).toBeGreaterThan(0);
      expect(r).toEqual({ ok: false, reason: "the signing key file changed while it was read, or could not be read", secret: true });
    });
    it("the lock: a swapped name is refused", () => {
      const lock = path.join(dirIn("lk", 0o700), "sign.lock");
      const real = fs.fstatSync;
      vi.spyOn(fs, "fstatSync").mockImplementation((fd, ...r) => { const st = real(fd, ...r); return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { dev: st.dev + 1 }); });
      expect(S.acquireSignLock(lock)).toEqual({ ok: false, reason: "the signing lock file is not the file that was made" });
    });
    it("the lock's folder must be ours and closed", () => {
      const lock = path.join(dirIn("lk2", 0o777), "sign.lock");
      expect(S.acquireSignLock(lock).reason).toMatch(/lock's folder is not safe: .*written by other users/);
      expect(fs.existsSync(lock)).toBe(false);
    });
  });

  // Spec: item 4 — each number has no leading zero and is at most 2^31-1; at most 64 characters; no pre-release
  describe("strict versions", () => {
    it.each(["0.4.3", "1.2.3", "0.0.0", "2147483647.2147483647.2147483647"])("accepts %s", (v) => { expect(S.strictVersion(v)).toBe(true); expect(W.semverOk(v)).toBe(true); expect(W.checkVersionArg(v)).toBeNull(); });
    it.each(["0.4.03", "00.4.3", "0.4.2147483648", "2147483648.0.0", "0.4.99999999999", "1.2.3-rc.1", "1.2.3+b", "1.2", "1.2.3.4", "v1.2.3", " 1.2.3", "1.2.3\n", "", "1." + "9".repeat(70) + ".3", 7, null])("refuses %j", (v) => { expect(S.strictVersion(v)).toBe(false); expect(W.semverOk(v)).toBe(false); expect(W.checkVersionArg(v)).toMatch(/three numbers/); });
    it.skipIf(!posix)("the signer refuses to sign such a version, before the key is opened", () => {
      const k = throwawayKey(); const f = keyFile(k.pem); const seen = spyOpens();
      for (const version of ["0.4.03", "0.4.3-rc1", "0.4.2147483648"]) expect(S.signBridge(base(k, f, { served: { ...SERVED, version } })).reason).toBe("the bytes to sign are not described correctly");
      expect(seen.filter((p) => p === f)).toEqual([]);
    });
  });
});

describe.skipIf(!posix)("R2-6: the stale lock is taken over atomically", () => {
  const lockIn = () => { const d = path.join(T(), "lk"); fs.mkdirSync(d, { recursive: true }); fs.chmodSync(d, 0o700); return path.join(d, "sign.lock"); };
  it("a dead process's lock is taken: moved aside, removed, and the new lock is ours", () => {
    const lock = lockIn(); fs.writeFileSync(lock, "99999999");
    const r = S.acquireSignLock(lock, { isAlive: () => false });
    expect(r.ok).toBe(true);
    expect(fs.readFileSync(lock, "utf8")).toBe(String(process.pid));
    expect(fs.readdirSync(path.dirname(lock)).filter((n) => n.includes(".stale-"))).toEqual([]);
    r.release();
  });
  it("if another process replaced the lock after we judged it stale, we moved ITS fresh lock: it is put back and we refuse", () => {
    const lock = lockIn(); fs.writeFileSync(lock, "99999999");
    const real = fs.renameSync; let done = false;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (!done && from === lock) { done = true; fs.writeFileSync(lock, "4242"); } // the other process won the race just before our rename
      return real(from, to);
    });
    const r = S.acquireSignLock(lock, { isAlive: (pid) => pid === 4242 });
    expect(r).toEqual({ ok: false, reason: "another signing is running; try again when it has finished" });
    expect(fs.readFileSync(lock, "utf8")).toBe("4242");
    expect(fs.readdirSync(path.dirname(lock)).filter((n) => n.includes(".stale-"))).toEqual([]);
  });
  it("a rename that loses the race (the lock is already gone) does not delete anything of another's", () => {
    const lock = lockIn(); fs.writeFileSync(lock, "99999999");
    const real = fs.renameSync; let n = 0;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { if (n++ === 0) { fs.unlinkSync(lock); fs.writeFileSync(lock, String(process.pid)); throw Object.assign(new Error("gone"), { code: "ENOENT" }); } return real(from, to); });
    const r = S.acquireSignLock(lock, { isAlive: (pid) => pid === process.pid });
    expect(r.ok).toBe(false);
    expect(fs.readFileSync(lock, "utf8")).toBe(String(process.pid));
  });
  it("the failure reasons about the key and the folders are marked secret, the ordinary ones are not", () => {
    const k = throwawayKey(); const f = keyFile(k.pem);
    expect(S.signBridge(base(k, f, { updateKeys: [throwawayKey().pin] }))).toMatchObject({ ok: false, secret: true });
    expect(S.signBridge(base(k, f, { platform: "win32" })).secret).toBeUndefined();
    const lock = path.join(T(), "open"); fs.mkdirSync(lock, { mode: 0o777 }); fs.chmodSync(lock, 0o777);
    expect(S.acquireSignLock(path.join(lock, "l"))).toMatchObject({ ok: false, secret: true });
  });
});

describe("build constraints", () => {
  // Spec: the build inlines signer.ts: only fs, path and crypto imports, and it parses after the build's stripping
  it("imports only fs, path and crypto and parses after the stripping", async () => {
    const ts = (await import("typescript")).default;
    let js = ts.transpileModule(fs.readFileSync(new URL("./signer.ts", import.meta.url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    expect([...js.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]).sort()).toEqual(["node:crypto", "node:fs", "node:path"]);
    js = js.replace(/^import\s[^;]*?;[ \t]*\n/gm, "").replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
    expect(/^(import|export) /m.test(js)).toBe(false);
    const names = Object.keys(S);
    const f = new Function("fs", "path", "crypto", js + `\nreturn { ${names.join(", ")} };`);
    expect(Object.keys(f(fs, path, crypto)).sort()).toEqual([...names].sort());
  });
});
