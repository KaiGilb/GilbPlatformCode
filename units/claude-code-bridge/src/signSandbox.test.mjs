// @vitest-environment node
// The confined byte computation (0.4.3, batch 3, S4 item 0), REAL `sandbox-exec` on macOS, with the whole signing path: preparing a request, the recompute, the
// signature. A planted fake "key" in a temp HOME stands in for ~/.base-deploy (the real one is never touched; the home is a test option). Skipped off macOS
// (sandbox-exec exists only there; that is also the platform rule, see signer.test.mjs "the kind is offered only where signing is confined").
// Spec: S4 item 0 confinement, B17 (real), B26 (real hang), B29 (child env), B19 (real).
import { afterEach, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as S from "./signer.ts";
import * as W from "./signWorktree.ts";
import { removeTestDir } from "./testTeardown.mjs";
import { makeTmp, throwawayKey, setupRepo, cfgOf, args, write, ID, SHA256, TEXT } from "./signFixture.mjs";

const mac = process.platform === "darwin" && fs.existsSync(W.SANDBOX_EXEC);
let tmp;
afterEach(async () => { vi.restoreAllMocks(); if (tmp) await removeTestDir(tmp); tmp = undefined; });

/** A fixture with a planted fake key under a temp home, and a sandbox config that names that home. Returns helpers. */
function world(fixture = {}, over = {}) {
  tmp = makeTmp();
  const home = path.join(tmp, "home"); const planted = path.join(home, ".base-deploy", "fake-update-key.pem");
  write(home, ".base-deploy/fake-update-key.pem", "not a real key, a test marker\n");
  write(home, ".ssh/id_fake", "not a real key either\n");
  fs.mkdirSync(path.join(tmp, "outside"), { recursive: true }); fs.mkdirSync(path.join(tmp, "tmpok"), { recursive: true });
  const probe = fixture.probe === "key" ? planted : fixture.probe === "ssh" ? path.join(home, ".ssh", "id_fake") : fixture.probe === "out" ? path.join(tmp, "outside", "x.txt") : "";
  const s = setupRepo(tmp, { ...fixture, probe });
  const sandbox = { home, tmpdir: path.join(tmp, "tmpok"), stateDir: path.join(tmp, "state") };
  const c = cfgOf(tmp, s, { sandbox, ...over });
  return { s, c, home, planted, probe, sandbox, dir: W.worktreeDir(c.signRoot, ID) };
}

describe.skipIf(!mac)("the confined child (macOS sandbox-exec)", () => {
  describe("what it may not do", () => {
    // Spec: S4 item 0 — PR code that reads a key under the home's .base-deploy or .ssh gets EPERM and the computation refuses
    it.each([["~/.base-deploy", "key"], ["~/.ssh", "ssh"]])("reading a file under %s fails, and the computation refuses", async (_n, probe) => {
      const w = world({ mode: "readkey", probe });
      const r = await W.prepareSigning(w.c, args(w.s));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/failed/);
      expect(fs.existsSync(w.dir)).toBe(false);
    });
    it("CONTROL: the same fixture without the sandbox CAN read it (so the sandbox, not the fixture, is what stops it)", async () => {
      const w = world({ mode: "readkey", probe: "key" }, { sandbox: undefined });
      expect((await W.prepareSigning(w.c, args(w.s))).ok).toBe(true);
    });
    it("EPERM is what the child gets (the error code, from a direct run under the same profile)", async () => {
      const w = world({ probe: "key" });
      const { execFileSync } = await import("node:child_process");
      const profile = W.sandboxProfile({ home: w.home, stateDir: w.sandbox.stateDir, writable: [w.dir] });
      const code = execFileSync(W.SANDBOX_EXEC, ["-p", profile, process.execPath, "-e", `try { require("node:fs").readFileSync(${JSON.stringify(w.planted)}); console.log("READ") } catch (e) { console.log(e.code) }`], { encoding: "utf8" }).trim();
      expect(code).toBe("EPERM");
    });
    it("writing outside the worktree, the cache and the temp folder fails", async () => {
      const w = world({ mode: "writeout", probe: "out" });
      const r = await W.prepareSigning(w.c, args(w.s));
      expect(r.ok).toBe(false);
      expect(fs.existsSync(w.probe)).toBe(false);
    });
    it("CONTROL: without the sandbox the same write succeeds", async () => {
      const w = world({ mode: "writeout", probe: "out" }, { sandbox: undefined });
      expect((await W.prepareSigning(w.c, args(w.s))).ok).toBe(true);
      expect(fs.existsSync(w.probe)).toBe(true);
    });
    it("the bridge's own state folder is also closed to it", async () => {
      const w = world({});
      write(w.sandbox.stateDir, "ship/gilb_ship_kai-bridge", "marker");
      const { execFileSync } = await import("node:child_process");
      const profile = W.sandboxProfile({ home: w.home, stateDir: w.sandbox.stateDir, writable: [w.dir] });
      const code = execFileSync(W.SANDBOX_EXEC, ["-p", profile, process.execPath, "-e", `try { require("node:fs").readFileSync(${JSON.stringify(path.join(w.sandbox.stateDir, "ship", "gilb_ship_kai-bridge"))}); console.log("READ") } catch (e) { console.log(e.code) }`], { encoding: "utf8" }).trim();
      expect(code).toBe("EPERM");
    });
  });

  describe("what it still can do", () => {
    // Spec: S4 item 0 — the work itself runs: it reads its checkout, writes in its worktree, and reports the bytes
    it("computes the bytes, writes inside its worktree, and the result says it was confined", async () => {
      const w = world({ mode: "writein" });
      const r = await W.prepareSigning(w.c, args(w.s));
      expect(r).toMatchObject({ ok: true, served: { sha256: SHA256, version: "0.4.3" } });
      expect(fs.existsSync(path.join(r.dir, "wrote.txt"))).toBe(true);
      const again = await W.computeServed(w.c, r.dir);
      expect(again).toMatchObject({ ok: true, confined: true });
    });
    it("without the sandbox option the result says it was NOT confined", async () => {
      const w = world({}, { sandbox: undefined });
      const r = await W.prepareSigning(w.c, args(w.s));
      expect((await W.computeServed(w.c, r.dir)).confined).toBe(false);
    });
  });

  describe("B29: the child's environment", () => {
    // Spec: B29 — under the sandbox too, only PATH and SystemRoot/TEMP/TMP; no HOME, USERPROFILE, BRIDGE_UPDATE_*
    it("a confined child sees none of HOME, USERPROFILE, BRIDGE_*, tokens", async () => {
      const w = world({ mode: "dumpenv" });
      const r = await W.prepareSigning(w.c, args(w.s));
      expect(r.ok).toBe(true);
      const keys = JSON.parse(fs.readFileSync(path.join(r.dir, "env-dump.json"), "utf8"));
      for (const k of keys) expect(["PATH", "SystemRoot", "TEMP", "TMP", "__CF_USER_TEXT_ENCODING"], k).toContain(k);
      for (const k of ["HOME", "USERPROFILE", "BRIDGE_UPDATE_SIGNING_KEY_PATH", "BRIDGE_UPDATE_KEY_ID", "BRIDGE_TOKEN"]) expect(keys).not.toContain(k);
    });
  });

  describe("the whole signing, confined", () => {
    const keyAt = (k, dir) => { fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, "bridge-update.pem"); fs.writeFileSync(f, k.pem); fs.chmodSync(f, 0o600); return f; };
    const signArgs = (w, k, f, r, over = {}) => ({ lockFile: path.join(tmp, "sign.lock"), keyPath: f, updateKeys: [k.pin], origin: "https://app.example.test", card: r.served, recompute: () => W.computeServed(w.c, r.dir), now: new Date("2026-11-29T00:00:00Z"), timeoutMs: 30_000, ...over });
    const opens = () => { const seen = []; const o = fs.openSync; vi.spyOn(fs, "openSync").mockImplementation((...a) => { seen.push(String(a[0])); return o(...a); }); return seen; };

    it("prepare, recompute in the sandbox, sign: the record verifies with the throwaway key", async () => {
      const w = world({}); const k = throwawayKey("bu1"); const f = keyAt(k, path.join(tmp, "keys"));
      const r = await W.prepareSigning(w.c, args(w.s));
      const out = await S.signNow(signArgs(w, k, f, r));
      expect(out.ok, JSON.stringify(out)).toBe(true);
      const text = S.canonicalText({ origin: "https://app.example.test", ...out.record });
      expect(crypto.verify(null, Buffer.from(text), k.publicKey, Buffer.from(out.record.signature, "base64"))).toBe(true);
      expect(out.record).toMatchObject({ sha256: SHA256, size: Buffer.byteLength(TEXT), keyId: "bu1" });
    });
    it("B17 real: bytes that changed in the worktree between the card and the sign abort, and the key file is never opened", async () => {
      const w = world({}); const k = throwawayKey(); const f = keyAt(k, path.join(tmp, "keys"));
      const r = await W.prepareSigning(w.c, args(w.s));
      write(r.dir, "fixture.json", JSON.stringify({ version: "0.4.3", text: TEXT + "// swapped\n", mode: "ok" }));
      const seen = opens();
      const out = await S.signNow(signArgs(w, k, f, r));
      expect(out).toEqual({ ok: false, reason: "the bridge file changed after the card was made; ask again" });
      expect(seen.filter((p) => p === f)).toEqual([]);
    });
    it("B26 real: a child that hangs is killed after the time limit, nothing is signed, the key is never opened", async () => {
      const w = world({}, { childTimeoutMs: 1500 }); const k = throwawayKey(); const f = keyAt(k, path.join(tmp, "keys"));
      const r = await W.prepareSigning(w.c, args(w.s));
      write(r.dir, "fixture.json", JSON.stringify({ version: "0.4.3", text: TEXT, mode: "hang" }));
      const seen = opens(); const t0 = Date.now();
      const out = await S.signNow(signArgs(w, k, f, r));
      expect(out.ok).toBe(false);
      expect(out.reason).toMatch(/took too long/);
      expect(Date.now() - t0).toBeLessThan(20_000);
      expect(seen.filter((p) => p === f)).toEqual([]);
    }, 40_000);
    it("B19 real: a child that prints a key-shaped line makes the signing abort, key never opened", async () => {
      const w = world({}); const k = throwawayKey(); const f = keyAt(k, path.join(tmp, "keys"));
      const r = await W.prepareSigning(w.c, args(w.s));
      write(r.dir, "fixture.json", JSON.stringify({ version: "0.4.3", text: TEXT, mode: "leakerr" }));
      const seen = opens();
      const out = await S.signNow(signArgs(w, k, f, r));
      expect(out.ok).toBe(false);
      expect(out.reason).toMatch(/shaped like a key/);
      expect(seen.filter((p) => p === f)).toEqual([]);
    });
    it("an unconfined recompute is refused by the signing act, even when the bytes match", async () => {
      const w = world({}); const k = throwawayKey(); const f = keyAt(k, path.join(tmp, "keys"));
      const r = await W.prepareSigning(w.c, args(w.s));
      const open = { ...w.c, sandbox: undefined };
      const out = await S.signNow(signArgs(w, k, f, r, { recompute: () => W.computeServed(open, r.dir) }));
      expect(out).toEqual({ ok: false, reason: "signing runs only with the byte computation confined; it was not" });
    });
  });
});

describe("the profile text", () => {
  // Spec: S4 item 0 — denies read and write of .base-deploy, .ssh and the state; denies write outside the listed folders; paths are quoted
  it("names the protected folders, the writable ones, and /dev", () => {
    const p = W.sandboxProfile({ home: "/Users/test", stateDir: "/Users/test/state", writable: ["/w/wt", "/w/cache"] });
    expect(p).toContain("(allow default)");
    expect(p).toContain('(deny file-read* file-write* (subpath "/Users/test/.base-deploy") (subpath "/Users/test/.ssh") (subpath "/Users/test/state"))');
    expect(p).toContain('(deny file-write* (require-not (require-any (subpath "/dev") (subpath "/w/wt") (subpath "/w/cache"))))');
  });
  it("escapes a quote and a backslash, and refuses a path with a newline", () => {
    expect(W.sandboxProfile({ home: '/Users/a"b\\c', writable: [] })).toContain('(subpath "/Users/a\\"b\\\\c/.ssh")');
    expect(() => W.sandboxProfile({ home: "/Users/a\nb", writable: [] })).toThrow(/control character/);
  });
});
