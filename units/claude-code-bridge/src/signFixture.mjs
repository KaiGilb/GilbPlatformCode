// Shared fixture for the signing tests (batch 3, S4): a fixture GilbApp-like repository with a bare local origin, a tiny stand-in for scripts/bridge-selfupdate.mjs
// (a GUESS at the exports servedBridgeBytes, loadVendoredBridge, sha256Hex that S0 read in GilbApp), and throwaway keys. Nothing here touches the network or a real key.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import * as W from "./signWorktree.ts";

export const ID = "0123456789abcdef01234567";
export const BRANCH = "vendor/bridge-0-4-3";
export const TEXT = "// guess: the served bridge bytes\nexport const BRIDGE_BUILD = \"0.4.3\";\n";
export const SHA256 = crypto.createHash("sha256").update(TEXT).digest("hex");
export const ORIGIN_URL = "https://app.example.test";
const PKG = JSON.stringify({ name: "app", scripts: { "sign-bridge": "node scripts/sign-bridge.mjs" } }) + "\n";
const FAKE_SELFUPDATE = `// guess: stand-in for GilbApp scripts/bridge-selfupdate.mjs (behaviour comes from fixture.json)
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const spec = JSON.parse(fs.readFileSync(path.join(process.cwd(), "fixture.json"), "utf8"));
const B = "BEG" + "IN", K = "PRIVATE" + " KEY";
if (spec.mode === "leakout") console.log(B + " something");
if (spec.mode === "leakerr") console.error("-----" + B + " " + K + "-----");
if (spec.mode === "hang") setInterval(() => {}, 1000), await new Promise(() => {});
if (spec.mode === "dumpenv") fs.writeFileSync(path.join(process.cwd(), "env-dump.json"), JSON.stringify(Object.keys(process.env)));
if (spec.mode === "readkey") fs.readFileSync(spec.probe);
if (spec.mode === "writeout") fs.writeFileSync(spec.probe, "x");
if (spec.mode === "writein") fs.writeFileSync(path.join(process.cwd(), "wrote.txt"), "x");
export async function servedBridgeBytes() { return Buffer.from(spec.text); }
export async function loadVendoredBridge() { return { bridge: { BRIDGE_BUILD: spec.version } }; }
export const sha256Hex = (b) => crypto.createHash("sha256").update(b).digest("hex");
`;
// A stand-in for npm-cli.js that only makes node_modules (inside the worktree, the one place a confined child may write).
const FAKE_NPM = `require("node:fs").mkdirSync(require("node:path").join(process.cwd(), "node_modules"), { recursive: true });\n`;

export const makeTmp = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "signfx-")));
export const write = (dir, rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };

/** A fixture app repository under `tmp`; the branch carries fixture.json (version, text, mode, probe). */
export function setupRepo(tmp, { mode = "ok", version = "0.4.3", text = TEXT, probe = "" } = {}) {
  const gcfg = path.join(tmp, "gitconfig");
  fs.writeFileSync(gcfg, "[user]\n\tname = T\n\temail = t@example.test\n[init]\n\tdefaultBranch = main\n");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: gcfg, GIT_CONFIG_NOSYSTEM: "1" };
  const g = (cwd, ...a) => execFileSync("git", a, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const origin = path.join(tmp, "origin.git"), seed = path.join(tmp, "seed");
  fs.mkdirSync(origin); g(origin, "init", "--bare", "-b", "main");
  fs.mkdirSync(seed); g(seed, "init", "-b", "main");
  write(seed, "scripts/sign-bridge.mjs", "// signer\n");
  write(seed, "scripts/bridge-selfupdate.mjs", FAKE_SELFUPDATE);
  write(seed, "package.json", PKG);
  write(seed, ".gitignore", "node_modules/\n");
  write(seed, "public/claude-code-bridge.sig.json", JSON.stringify({ version: "0.4.1" }));
  write(seed, "fixture.json", JSON.stringify({ version: "0.4.1", text: "old", mode: "ok" }));
  g(seed, "add", "."); g(seed, "commit", "-m", "main");
  g(seed, "remote", "add", "origin", origin); g(seed, "push", "origin", "main");
  g(seed, "checkout", "-b", BRANCH);
  write(seed, "fixture.json", JSON.stringify({ version, text, mode, probe }));
  g(seed, "add", "."); g(seed, "commit", "-m", "pr"); g(seed, "push", "origin", BRANCH);
  fs.writeFileSync(path.join(tmp, "fake-npm-cli.js"), FAKE_NPM);
  return { origin, sha: g(seed, "rev-parse", "HEAD"), env };
}

export const liveFetch = (version) => async () => ({ ok: true, text: async () => JSON.stringify({ version }) });
export const CANARY_ENV = { PATH: process.env.PATH, TEMP: os.tmpdir(), TMP: os.tmpdir(), HOME: "/home/canary", USERPROFILE: "C:\\Users\\canary", BRIDGE_UPDATE_SIGNING_KEY_PATH: "/canary/key", BRIDGE_UPDATE_KEY_ID: "bu1", BRIDGE_TOKEN: "canary-token", LANG: "C" };

/** The config of a signing: `sandbox` is given only where the test wants the child confined (macOS). */
export function cfgOf(tmp, s, over = {}) {
  return {
    repoDir: path.join(tmp, "clone"), signRoot: path.join(tmp, "sw"), remote: s.origin, run: W.realGit(execFile, { env: s.env }),
    execFile, npmCli: path.join(tmp, "fake-npm-cli.js"), env: CANARY_ENV, liveSigUrl: "https://live.example.test/claude-code-bridge.json", fetchImpl: liveFetch("0.4.2"), childTimeoutMs: 20_000, ...over,
  };
}
export const args = (s, over = {}) => ({ requestId: ID, branch: BRANCH, sha: s.sha, version: "0.4.3", ...over });

/** A throwaway ed25519 key pair: the private PEM text and the pin the bridge would hold for it. Made at test time, never stored. */
export function throwawayKey(id = "bu1") {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("base64");
  return { pem: privateKey.export({ format: "pem", type: "pkcs8" }), pin: { id, key: raw }, publicKey };
}
