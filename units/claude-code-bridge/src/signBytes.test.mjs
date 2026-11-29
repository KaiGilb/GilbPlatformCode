// @vitest-environment node
// Sign bytes and version (0.4.3, batch 3, S2): the bridge works out the hash it would sign itself, in a child with no key in reach, and refuses a version that is not
// the bytes' own or not newer than main's and live's. REAL git and REAL child processes on a temp fixture repository; no network, no key, no GitHub.
// The fixture's scripts/bridge-selfupdate.mjs is a tiny stand-in (a GUESS at GilbApp's exports servedBridgeBytes, loadVendoredBridge, sha256Hex, taken from S0's
// reading of GilbApp scripts/bridge-selfupdate.mjs:53-65); the live manifest is a fake fetch. Its bytes and behaviour come from fixture.json on the branch.
// Spec: B13 recompute differs, B21 version newer than main and live, B22 version is the bytes' own, B28 strict arguments, D5 the bridge's own hash, S0 child env.
import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import * as W from "./signWorktree.ts";
import { removeTestDir } from "./testTeardown.mjs";

const ID = "0123456789abcdef01234567";
const BRANCH = "vendor/bridge-0-4-3";
const PKG = JSON.stringify({ name: "app", scripts: { "sign-bridge": "node scripts/sign-bridge.mjs" } }) + "\n";
const LIVE_URL = "https://live.example.test/claude-code-bridge.json";
const TEXT = "// guess: the served bridge bytes\nexport const BRIDGE_BUILD = \"0.4.3\";\n";
const SHA256 = crypto.createHash("sha256").update(TEXT).digest("hex");
const FAKE_SELFUPDATE = `// guess: stand-in for GilbApp scripts/bridge-selfupdate.mjs (behaviour comes from fixture.json)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const spec = JSON.parse(fs.readFileSync(path.join(process.cwd(), "fixture.json"), "utf8"));
if (spec.mode === "noise") console.log("hello from the pull request");
if (spec.mode === "throw") throw new Error("boom");
if (spec.mode === "hang") setInterval(() => {}, 1000), await new Promise(() => {});
if (spec.mode === "dumpenv") fs.writeFileSync(path.join(process.cwd(), "..", "env-dump.json"), JSON.stringify(Object.keys(process.env)));
export async function servedBridgeBytes() { return Buffer.from(spec.text); }
export async function loadVendoredBridge() { return { bridge: { BRIDGE_BUILD: spec.version } }; }
export const sha256Hex = (b) => crypto.createHash("sha256").update(b).digest("hex");
`;
const FAKE_NPM = `// guess: stand-in for npm-cli.js: records how it was run and makes node_modules
const fs = require("node:fs"); const path = require("node:path");
fs.writeFileSync(path.join(process.cwd(), "..", "npm-run.json"), JSON.stringify({ argv: process.argv.slice(2), env: Object.keys(process.env), cache: process.env.npm_config_cache }));
fs.mkdirSync(path.join(process.cwd(), "node_modules"), { recursive: true });
`;

let tmp, env;
const g = (cwd, ...a) => execFileSync("git", a, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

/** The fixture app repository. `main` is the version main signs; the branch carries `version`, `mode` and `text`. */
function setup({ main = "0.4.1", version = "0.4.3", mode = "ok", text = TEXT } = {}) {
  tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "signbytes-")));
  const gcfg = path.join(tmp, "gitconfig");
  fs.writeFileSync(gcfg, "[user]\n\tname = T\n\temail = t@example.test\n[init]\n\tdefaultBranch = main\n");
  env = { ...process.env, GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: "1" };
  const origin = path.join(tmp, "origin.git"), seed = path.join(tmp, "seed");
  fs.mkdirSync(origin); g(origin, "init", "--bare", "-b", "main");
  fs.mkdirSync(seed); g(seed, "init", "-b", "main");
  write(seed, "scripts/sign-bridge.mjs", "// signer\n");
  write(seed, "scripts/bridge-selfupdate.mjs", FAKE_SELFUPDATE);
  write(seed, "package.json", PKG);
  write(seed, ".gitignore", "node_modules/\n");
  write(seed, "public/claude-code-bridge.sig.json", JSON.stringify({ version: main }));
  write(seed, "fixture.json", JSON.stringify({ version: "0.4.1", text: "old", mode: "ok" }));
  g(seed, "add", "."); g(seed, "commit", "-m", "main");
  g(seed, "remote", "add", "origin", origin); g(seed, "push", "origin", "main");
  g(seed, "checkout", "-b", BRANCH);
  write(seed, "fixture.json", JSON.stringify({ version, text, mode }));
  g(seed, "add", "."); g(seed, "commit", "-m", "pr"); g(seed, "push", "origin", BRANCH);
  fs.writeFileSync(path.join(tmp, "fake-npm-cli.js"), FAKE_NPM);
  return { origin, sha: g(seed, "rev-parse", "HEAD") };
}
const liveFetch = (version, over = {}) => async () => ({ ok: true, text: async () => JSON.stringify({ version }), ...over });
const CANARY_ENV = { PATH: process.env.PATH, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: "/home/canary", USERPROFILE: "C:\\Users\\canary", BRIDGE_UPDATE_SIGNING_KEY_PATH: "/canary/key", BRIDGE_UPDATE_KEY_ID: "bu1", BRIDGE_TOKEN: "canary-token", LANG: "C" };
const cfgOf = (s, over = {}) => ({
  repoDir: path.join(tmp, "clone"), signRoot: path.join(tmp, "sw"), remote: s.origin, run: W.realGit(execFile, { env }),
  execFile, npmCli: path.join(tmp, "fake-npm-cli.js"), env: CANARY_ENV, liveSigUrl: LIVE_URL, fetchImpl: liveFetch("0.4.2"), childTimeoutMs: 20_000, ...over,
});
const args = (s, over = {}) => ({ requestId: ID, branch: BRANCH, sha: s.sha, version: "0.4.3", ...over });
const dirOf = (c) => W.worktreeDir(c.signRoot, ID);
const dumped = (f) => JSON.parse(fs.readFileSync(path.join(tmp, "sw", f), "utf8"));

/**
 * Names the OS itself adds to a child's environment, whatever the parent passed. macOS: __CF_USER_TEXT_ENCODING (a locale number). Windows (seen on CI, run
 * 46205055840, windows 20 and 22): HOMEDRIVE, HOMEPATH, LOGONSERVER, SYSTEMDRIVE, SYSTEMROOT, USERDOMAIN, USERNAME, USERPROFILE, WINDIR. Windows therefore hands every child
 * a HOME PATH (USERPROFILE, HOMEPATH): a child there can find the person's home whatever we pass. That is one more reason signing is not offered on Windows (it has
 * no sandbox either); the test writes it down instead of hiding it. Everything else must be one of the four we pass (plus npm_* for the npm run); no HOME, BRIDGE_*,
 * token or secret name is ever allowed, on any platform; USERPROFILE is refused everywhere except where the OS itself injects it (Windows).
 */
const WIN_INJECTED = ["HOMEDRIVE", "HOMEPATH", "LOGONSERVER", "SYSTEMDRIVE", "SYSTEMROOT", "USERDOMAIN", "USERNAME", "USERPROFILE", "WINDIR"];
const OS_ADDED = process.platform === "win32" ? WIN_INJECTED : process.platform === "darwin" ? ["__CF_USER_TEXT_ENCODING"] : [];
function expectOnlyOurs(keys, extraOk = []) {
  const ours = ["PATH", "SystemRoot", "TEMP", "TMP", ...extraOk, ...OS_ADDED];
  const unexpected = keys.filter((k) => !ours.includes(k));
  expect(unexpected, `unexpected names in the child's environment: ${unexpected.join(", ")}`).toEqual([]);
  for (const k of keys) expect(/^BRIDGE_|TOKEN|SECRET/i.test(k), k).toBe(false);
  expect(keys, "HOME reached the child").not.toContain("HOME");
  if (process.platform !== "win32") expect(keys, "USERPROFILE reached the child").not.toContain("USERPROFILE");
}

afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });

describe("signBytes", () => {
  describe("the bridge's own hash (D5)", () => {
    // Spec: D5 — the card's sha256 is the bridge's own computation; an agent's value must equal it
    it("works out sha256, size and version of the bytes, equal to an independent hash, and keeps the worktree", async () => {
      const s = setup(); const c = cfgOf(s);
      const r = await W.prepareSigning(c, args(s, { sha256: SHA256 }));
      expect(r).toEqual({ ok: true, dir: dirOf(c), served: { sha256: SHA256, size: Buffer.byteLength(TEXT), version: "0.4.3" }, mainVersion: "0.4.1", liveVersion: "0.4.2" });
      expect(fs.existsSync(dirOf(c))).toBe(true);
    });
    it("accepts a request with no sha256 from the agent (the card uses the bridge's own)", async () => {
      const s = setup(); const r = await W.prepareSigning(cfgOf(s), args(s));
      expect(r.ok && r.served.sha256).toBe(SHA256);
    });
    it("refuses an agent's hash that is not the bridge's, and removes the worktree", async () => {
      const s = setup(); const c = cfgOf(s);
      const r = await W.prepareSigning(c, args(s, { sha256: "0".repeat(64) }));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/hash the agent named is not the hash the bridge worked out/);
      expect(fs.existsSync(dirOf(c))).toBe(false);
    });
  });

  describe("B22: the version is the bytes' own", () => {
    // Spec: B22 — arg 0.4.3 while the served bytes say 0.4.2 refuses
    it("refuses when the bytes say another version", async () => {
      const s = setup({ version: "0.4.2" }); const c = cfgOf(s);
      const r = await W.prepareSigning(c, args(s));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/says version 0\.4\.2, not 0\.4\.3/);
      expect(fs.existsSync(dirOf(c))).toBe(false);
    });
  });

  describe("B21: newer than main and than live", () => {
    // Spec: B21 — strictly greater than origin/main's signed version and than the live signed version; an unreadable live version refuses
    it.each([
      ["live equal", "0.4.1", "0.4.3", /not newer than 0\.4\.3, which is live/],
      ["live newer", "0.4.1", "0.4.4", /not newer than 0\.4\.4, which is live/],
      ["live newer in the last number only (0.4.10 > 0.4.3)", "0.4.1", "0.4.10", /which is live/],
      ["main equal", "0.4.3", "0.4.2", /not newer than 0\.4\.3, which main signs/],
      ["main newer", "0.4.5", "0.4.2", /which main signs/],
    ])("refuses: %s", async (_n, main, live, re) => {
      const s = setup({ main }); const c = cfgOf(s, { fetchImpl: liveFetch(live) });
      const r = await W.prepareSigning(c, args(s));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(re);
      expect(fs.existsSync(dirOf(c))).toBe(false);
    });
    it.each([
      ["the live read throws", () => async () => { throw new Error("offline"); }],
      ["the live answer is an error status", () => liveFetch("0.4.2", { ok: false })],
      ["the live answer is not JSON", () => async () => ({ ok: true, text: async () => "<html>" })],
      ["the live answer has no version", () => async () => ({ ok: true, text: async () => "{}" })],
      ["the live version is not a version", () => liveFetch("latest")],
    ])("refuses when %s (fail closed)", async (_n, mk) => {
      const s = setup(); const r = await W.prepareSigning(cfgOf(s, { fetchImpl: mk() }), args(s));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/could not read the live signed version/);
    });
    it("refuses when no live address was written by the host, or main has no readable signature", async () => {
      const s = setup(); const a = await W.prepareSigning(cfgOf(s, { liveSigUrl: undefined }), args(s));
      expect(a.reason).toMatch(/could not read the live signed version/);
      await removeTestDir(tmp); tmp = undefined;
      const s2 = setup({ main: "latest" }); const b = await W.prepareSigning(cfgOf(s2), args(s2));
      expect(b.reason).toMatch(/could not read the version main signs/);
    });
    it("passes when it is newer than both", async () => {
      const s = setup({ main: "0.4.2" }); const r = await W.prepareSigning(cfgOf(s, { fetchImpl: liveFetch("0.4.2") }), args(s));
      expect(r.ok).toBe(true);
    });
    it("compares numbers, not text", () => {
      expect(W.compareSemver("0.4.10", "0.4.9")).toBe(1);
      expect(W.compareSemver("0.4.3", "0.4.3")).toBe(0);
      expect(W.compareSemver("1.0.0", "0.9.9")).toBe(1);
      expect(W.compareSemver("0.4", "0.4.3")).toBeNull();
    });
  });

  describe("B28: strict arguments", () => {
    // Spec: B28 — a version with extra text and a sha256 that is not 64 lowercase hex never reach git or the child
    const calls = [];
    const spy = { repoDir: "/nonexistent/clone", signRoot: "/nonexistent/sw", remote: "/nonexistent/o.git", run: async (a) => { calls.push(a); return { code: 0, stdout: "", stderr: "" }; }, execFile: () => { calls.push("child"); } };
    it.each(["0.4.3 --x", "v0.4.3", "0.4", "0.4.3-rc1", "0.4.3\n", " 0.4.3", "0.4.3.1", "", "../1.2.3", 5, null])("refuses the version %j", async (v) => {
      calls.length = 0;
      const r = await W.prepareSigning(spy, { requestId: ID, branch: BRANCH, sha: "a".repeat(40), version: v });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/three numbers/);
      expect(calls).toEqual([]);
    });
    it.each(["z".repeat(64), "a".repeat(63), "a".repeat(65), "A".repeat(64), "", 7, null])("refuses the sha256 %j", async (h) => {
      calls.length = 0;
      const r = await W.prepareSigning(spy, { requestId: ID, branch: BRANCH, sha: "a".repeat(40), version: "0.4.3", sha256: h });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/64 lowercase hex/);
      expect(calls).toEqual([]);
    });
  });

  describe("B13: the bytes changed after the card", () => {
    // Spec: B13 — the bytes recomputed just before use must equal the card's, hash, size and version
    it("compares hash, size and version", () => {
      const card = { sha256: SHA256, size: 10, version: "0.4.3" };
      expect(W.sameBytes(card, { ...card })).toBeNull();
      for (const d of [{ sha256: "1".repeat(64) }, { size: 11 }, { version: "0.4.4" }]) expect(W.sameBytes(card, { ...card, ...d })).toMatch(/changed after the card was made/);
    });
    it("refuses after the bytes really changed in the folder, and accepts them unchanged", async () => {
      const s = setup(); const c = cfgOf(s);
      const r = await W.prepareSigning(c, args(s));
      expect(r.ok).toBe(true);
      expect(await W.recomputeSame(c, r.dir, r.served)).toMatchObject({ ok: true });
      write(r.dir, "fixture.json", JSON.stringify({ version: "0.4.3", text: TEXT + "// changed\n", mode: "ok" }));
      const again = await W.recomputeSame(c, r.dir, r.served);
      expect(again.ok).toBe(false);
      expect(again.reason).toMatch(/changed after the card was made/);
    });
  });

  describe("the child: no key in reach", () => {
    // Spec: S0 decision — the child gets PATH and SystemRoot/TEMP/TMP only: no HOME, USERPROFILE, BRIDGE_UPDATE_*, token
    it("the byte computation sees none of HOME, USERPROFILE, BRIDGE_*, tokens or other variables", async () => {
      const s = setup({ mode: "dumpenv" });
      const r = await W.prepareSigning(cfgOf(s), args(s));
      expect(r.ok).toBe(true);
      const keys = dumped("env-dump.json");
      expectOnlyOurs(keys);
      for (const k of ["BRIDGE_UPDATE_SIGNING_KEY_PATH", "BRIDGE_UPDATE_KEY_ID", "BRIDGE_TOKEN", "LANG"]) expect(keys).not.toContain(k);
    });
    it("npm ci runs through node and npm-cli.js with --ignore-scripts, the same small environment, and a cache inside the sign root", async () => {
      const s = setup(); const c = cfgOf(s);
      expect((await W.prepareSigning(c, args(s))).ok).toBe(true);
      const n = dumped("npm-run.json");
      expect(n.argv).toEqual(["ci", "--ignore-scripts"]);
      expect(n.cache).toBe(path.join(c.signRoot, ".npm-cache"));
      expectOnlyOurs(n.env, ["npm_config_cache", "npm_config_ignore_scripts"]);
    });
    it("says plainly when npm cannot be found and node_modules is missing", async () => {
      const s = setup(); const c = cfgOf(s, { npmCli: null });
      const r = await W.prepareSigning(c, args(s));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/npm was not found next to node/);
      expect(fs.existsSync(dirOf(c))).toBe(false);
    });
    it("finds npm-cli.js in the Windows, Unix and lib layouts, or says null", () => {
      const at = (p) => (x) => x === p;
      const tail = path.join("node_modules", "npm", "bin", "npm-cli.js");
      expect(W.findNpmCli(path.join("/n", "node.exe"), at(path.join("/n", tail)))).toBe(path.join("/n", tail));
      expect(W.findNpmCli(path.join("/n", "bin", "node"), at(path.join("/n", "bin", "..", "lib", tail)))).toBe(path.join("/n", "bin", "..", "lib", tail));
      expect(W.findNpmCli(path.join("/n", "node"), at(path.join("/n", "lib", tail)))).toBe(path.join("/n", "lib", tail));
      expect(W.findNpmCli("/n/node", () => false)).toBeNull();
    });
    it("this node's own npm-cli.js exists (the real lookup works here)", () => {
      const p = W.findNpmCli(process.execPath);
      expect(p === null || fs.existsSync(p)).toBe(true);
    });
  });

  describe("the child's answer", () => {
    // Spec: S0/S2 — exactly one JSON line with exactly sha256, size, version; anything else, a crash or a hang refuses
    it.each([["text before the answer", "noise"], ["a crash", "throw"]])("refuses %s", async (_n, mode) => {
      const s = setup({ mode }); const c = cfgOf(s);
      const r = await W.prepareSigning(c, args(s));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(mode === "noise" ? /shape the bridge does not accept/ : /failed/);
      expect(fs.existsSync(dirOf(c))).toBe(false);
    });
    it("refuses a child that never ends, after the timeout", async () => {
      const s = setup({ mode: "hang" }); const c = cfgOf(s, { childTimeoutMs: 1500 });
      const t0 = Date.now();
      const r = await W.prepareSigning(c, args(s));
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/took too long/);
      expect(Date.now() - t0).toBeLessThan(15_000);
    });
    it("refuses a bytes version that is not a version", async () => {
      const s = setup({ version: "latest" }); const r = await W.prepareSigning(cfgOf(s), args(s));
      expect(r.ok).toBe(false);
    });
    const GOOD = { sha256: SHA256, size: 5, version: "0.4.3" };
    it("parseServed takes only the exact shape", () => {
      expect(W.parseServed(JSON.stringify(GOOD))).toEqual({ ok: true, served: GOOD });
      expect(W.parseServed(JSON.stringify(GOOD) + "\n").ok).toBe(true);
    });
    it.each([
      ["not JSON", "hello"], ["empty", ""], ["noise then JSON", "x\n" + JSON.stringify(GOOD)], ["an array", "[]"], ["null", "null"],
      ["an extra field", JSON.stringify({ ...GOOD, key: "x" })], ["a missing field", JSON.stringify({ sha256: SHA256, size: 5 })],
      ["a 63-char hash", JSON.stringify({ ...GOOD, sha256: SHA256.slice(1) })], ["an upper-case hash", JSON.stringify({ ...GOOD, sha256: SHA256.toUpperCase() })],
      ["size 0", JSON.stringify({ ...GOOD, size: 0 })], ["a fractional size", JSON.stringify({ ...GOOD, size: 1.5 })], ["a text size", JSON.stringify({ ...GOOD, size: "5" })],
      ["a bad version", JSON.stringify({ ...GOOD, version: "0.4" })], ["a huge answer", " ".repeat(5000) + JSON.stringify(GOOD)],
    ])("parseServed refuses %s", (_n, text) => {
      expect(W.parseServed(text).ok).toBe(false);
    });
  });

  describe("build constraints", () => {
    // Spec: the build inlines signWorktree.ts: only fs and path imports, still parses after the stripping
    it("signWorktree.ts still imports only fs and path", () => {
      const text = fs.readFileSync(new URL("./signWorktree.ts", import.meta.url), "utf8");
      expect([...text.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]).sort()).toEqual(["node:fs", "node:path"]);
    });
  });
});
