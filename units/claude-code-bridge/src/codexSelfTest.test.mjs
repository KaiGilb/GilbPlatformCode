// @vitest-environment node
/**
 * VER1: the bridge takes Codex 0.174.0 and newer (one version rule), and tests each Codex version's limits itself before a code turn
 * (no sign-in, no model turn, never the person's Codex folder). The stand-in (fake-codex.mjs) answers `sandbox` and the protocol test the way
 * Codex 0.174.0 to 0.177.1 did when measured (VER1P, SEC2); FAKE_CODEX_SELFTEST names one failure mode for the self-test's own children only.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
// SEC6: Codex code turns are off on Windows, and the self-test runs a posix sandbox, so these tests run on Apple and Linux.
const itNoWin = process.platform === "win32" ? it.skip : it;
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createBridge,
  codexSelfTest,
  codexSelfTestFor,
  resetCodexSelfTestCache,
  codexThreadBody,
  codexCodeProfile,
  codexVersionAccepted,
  CODEX_MIN_VERSION,
  CODEX_SELFTEST_MSG,
  CODEX_SELFTEST_TOTAL_MS,
  CODEX_SELFTEST_STEP_MS,
  CODEX_SELFTEST_UNFINISHED_MSG,
  codexSelfTestUnsafe,
  CODEX_CODE_FLAGS,
  CODEX_CODE_SANDBOX_CONFIG,
  HELPERS,
} from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

vi.setConfig({ testTimeout: 40000, hookTimeout: 30000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";
const TOO_OLD = "Codex 0.174 or newer is needed. Update Codex.";
const UNKNOWN_HELLO = "This bridge does not support your Codex version yet. Update the bridge.";
const UNREAD_HELLO = "The bridge could not read your Codex version. Update Codex with `npm install -g @openai/codex`.";
const SENTENCE = "This Codex version did not pass the bridge's safety check, so code turns on Codex are off. Chat on Codex still works.";
const UNFINISHED = "The bridge could not finish its safety check of Codex, so this turn was not started. Try again.";

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const real = (p) => fs.realpathSync.native(p);
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const fakeKeep = (env) => Object.keys(env).filter((n) => n.startsWith("FAKE_CODEX_"));
const readRows = (file) => (file && fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);
const until = async (fn, ms = 15000) => {
  for (let i = 0; i < ms / 25; i++) { const v = await fn(); if (v) return v; await delay(25); }
  throw new Error("timed out waiting");
};

let dir;
let bridge;
let base;
let secret;
let mainLog;
let stLog;
let lines;
let env;
let clock;
const main = () => readRows(mainLog);
const st = () => readRows(stLog);
const appServerBoots = () => st().filter((r) => r.event === "boot" && r.argv.includes("app-server"));
const sandboxBoots = () => st().filter((r) => r.event === "boot" && r.argv.includes("sandbox"));

/** The bridge's self-test limits, read by the bridge at each run. A test that hangs its FIRST run on purpose with a short limit calls `normalLimit()` before the run that must pass: the short limit is for the hung run only, a slow machine needs the normal one for a healthy start. */
let selfTestOpts;
const normalLimit = () => void delete selfTestOpts.totalMs;
/** One bridge with a code folder, the stand-in as Codex, and the self-test log. `extra.env` is set before start; `env` stays the live object, so a test may change it later. */
async function startBridge(extra = {}) {
  dir = real(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-ver1-")));
  mainLog = path.join(dir, "codex.log");
  stLog = path.join(dir, "selftest.log");
  lines = [];
  fs.mkdirSync(path.join(dir, "codex-home"));
  fs.mkdirSync(path.join(dir, "state"));
  fs.mkdirSync(path.join(dir, "MyCode"));
  fs.mkdirSync(path.join(dir, "selftmp"));
  fs.mkdirSync(path.join(dir, ".ssh"));
  const codeFolder = real(path.join(dir, "MyCode"));
  env = { ...process.env, FAKE_CODEX_LOG: mainLog, FAKE_CODEX_SELFTEST_LOG: stLog, CODEX_HOME: path.join(dir, "codex-home"), ...(extra.env ?? {}) };
  clock = 1_800_000_000_000;
  bridge = createBridge({
    port: 0, claudeBin: FAKE_CLAUDE, codexBin: FAKE_CODEX,
    workspace: codeFolder, stateDir: path.join(dir, "state"), codePlatform: "darwin", codeEnvExtraPrefixes: ["FAKE_"], sandboxWritableAreas: [],
    allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, log: (l) => lines.push(String(l)),
    codexSelfTest: (selfTestOpts = { settleMs: 150, tmpRoot: path.join(dir, "selftmp"), ...(extra.selfTest ?? {}) }),
    ...(extra.fakeClock ? { now: () => clock } : {}),
    platformOpts: { codexKeepEnv: fakeKeep(env) }, env,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
  resetCodexSelfTestCache();
});
async function turn(extra) {
  const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }) });
  if (res.status !== 200) return { status: res.status, json: await res.json().catch(() => null), events: [] };
  const events = [];
  for (const blk of (await res.text()).split("\n\n")) {
    const e = /event: (.*)/.exec(blk)?.[1];
    const d = /data: (.*)/.exec(blk)?.[1];
    if (e && d) events.push([e, JSON.parse(d)]);
  }
  return { status: 200, events, message: events.find((e) => e[0] === "message")?.[1], error: events.find((e) => e[0] === "error")?.[1] };
}
/** One code turn at a time: the next one waits until every Codex child of the last is gone. */
const settle = async () => { for (let i = 0; i < 400 && main().some((x) => x.event === "boot" && alive(x.pid)); i++) await delay(25); };
const code = async (extra = {}) => { await settle(); return turn({ engine: "codex", mode: "code", prompt: "write it", ...extra }); };
const chat = (extra = {}) => turn({ engine: "codex", prompt: "just chat", ...extra });
const hello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
const waitCodex = async () => (await until(async () => { const h = await hello(); const c = h.engines?.find((e) => e.id === "codex"); return c && !c.checking ? c : null; }));

/** A direct run of the self-test against the stand-in (no bridge). */
const direct = (over = {}, envOver = {}) => {
  const tmp = over.tmpRoot ?? path.join(dir, "selftmp");
  return codexSelfTest({
    launch: { command: process.execPath, prefix: [FAKE_CODEX] }, version: "0.174.0", settleMs: 100, tmpRoot: tmp,
    // On real Windows the self-test asks icacls whether its temp root is private (S-WIN2d-9 B12), which needs the bridge's own account name and Windows folder: the bridge's real environment has them.
    env: { PATH: process.env.PATH, TMPDIR: tmp, FAKE_CODEX_SELFTEST_LOG: stLog, ...(process.platform === "win32" ? { USERNAME: process.env.USERNAME, USERDOMAIN: process.env.USERDOMAIN, SystemRoot: process.env.SystemRoot } : {}), ...envOver },
    keepEnv: ["FAKE_CODEX_SELFTEST", "FAKE_CODEX_SELFTEST_LOG", "FAKE_CODEX_VERSION", "FAKE_CODEX_USER_AGENT"], ...over,
  });
};
async function mkDir() {
  dir = real(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-ver1-")));
  stLog = path.join(dir, "selftest.log");
  fs.mkdirSync(path.join(dir, "selftmp"));
}

// ---------------------------------------------------------------- A. the version rule
describe("VER1 A: one version rule", () => {
  it("accepts exactly three numbers, major 0, at least 0.174.0", () => {
    expect(CODEX_MIN_VERSION).toBe("0.174.0");
    for (const v of ["0.174.0", "0.174.2", "0.175.0", "0.176.1", "0.177.1", "0.200.3", "0.1740.0"]) expect(codexVersionAccepted(v), v).toBe(true);
    for (const v of ["0.173.9", "0.167.2", "1.0.0", "1.200.0", "0.178.0-alpha.1", "0.174", "0.174.0.1", "00.174.0", "0.174.00", "v0.174.0", "x", "", undefined, null, 174, {}]) expect(codexVersionAccepted(v), String(v)).toBe(false);
  });

  it("is the one rule everywhere: no use of the old line constants is left in the bridge", () => {
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    for (const gone of ["CODEX_SUPPORTED_LINE", "codexOnSupportedLine"]) expect(text).not.toContain(gone);
    // codexWeb.ts is the connector's shared copy: its own helper stays (held by codexWebDrift.test.mjs), and the bridge no longer calls it.
    expect(text.match(/codexWebVersionOk\(/g)).toBeNull();
    expect(text.match(/c\.version\.startsWith\(CODEX_WEB_VERSION_PREFIX\)/g)).toBeNull();
    expect(text.match(/codexVersionAccepted\(/g).length).toBeGreaterThanOrEqual(5);
  });

  // The table: hello's sentence and a code turn, for each version.
  const TABLE = [
    { v: "0.173.9", ready: false, reason: TOO_OLD },
    { v: "0.174.0", ready: true },
    { v: "0.177.1", ready: true },
    { v: "0.200.3", ready: true },
    { v: "1.0.0", ready: false, reason: UNKNOWN_HELLO },
    { v: "0.178.0-alpha.1", ready: false, reason: UNREAD_HELLO },
    { v: "x", ready: false, reason: UNREAD_HELLO },
  ];
  (process.platform === "win32" ? it.skip : it).each(TABLE)("hello and a code turn on Codex $v", async (row) => {
    await startBridge({ env: { FAKE_CODEX_VERSION: row.v } });
    const c = await waitCodex();
    if (row.ready) {
      // The hello for a newer version says ready and lists models as today.
      expect(c.ready).toBe(true);
      expect(c.supported).toBe(true);
      expect(c.version).toBe(row.v);
      expect(c.reason).toBeUndefined();
      expect(c.models.map((m) => m.id)).toEqual(["gpt-fake-a", "gpt-fake-b"]);
      expect(c.codeTurns).toBe(true);
      expect(c.research).toBe(true);
      const r = await code();
      expect(r.error).toBeUndefined();
      expect(r.message.content).toBe("write it");
    } else {
      expect(c.ready).toBe(false);
      expect(c.reason).toBe(row.reason);
      expect(c.codeTurns).toBe(false);
      expect(c.research).toBe(false);
      const r = await code();
      expect(r.error).toBeDefined();
      expect(main().filter((x) => x.event === "rpc" && x.method === "turn/start")).toHaveLength(0);
      // A version the rule refuses is never self-tested: nothing is started for it.
      expect(appServerBoots()).toHaveLength(0);
    }
  });
});

// ---------------------------------------------------------------- B. the thread body
describe("VER1 B: one thread body for the turn, the coder helper and the self-test", () => {
  itNoWin("codexThreadBody: a code body has the profile and no sandbox; a chat body is read-only", () => {
    const folder = real(fs.mkdtempSync(path.join(os.tmpdir(), "ver1-body-")));
    const profile = codexCodeProfile({ name: "gilb_codex_code_0badc0de", folder, home: [path.join(folder, "h")], platform: "darwin", codexHome: [path.join(folder, "c")] });
    const codeBody = codexThreadBody({ cwd: folder, profile, names: ["Person"], gilbUrl: "http://127.0.0.1:1/mcp/a/b", instructions: { developerInstructions: "x" }, model: "m" });
    expect(codeBody.sandbox).toBeUndefined();
    expect(codeBody.approvalPolicy).toBe("on-request");
    expect(codeBody.approvalsReviewer).toBe("user");
    expect(codeBody.config.default_permissions).toBe("gilb_codex_code_0badc0de");
    expect(codeBody.config.sandbox_workspace_write).toEqual(CODEX_CODE_SANDBOX_CONFIG.sandbox_workspace_write);
    expect(Object.values(codeBody.config.projects).every((p) => p.trust_level === "untrusted")).toBe(true);
    expect(codeBody.config.mcp_servers.Person).toEqual({ enabled: false });
    expect(codeBody.model).toBe("m");
    const chatBody = codexThreadBody({ cwd: folder, profile: null, names: [], gilbUrl: "http://127.0.0.1:1/mcp/a/b", instructions: { baseInstructions: "y" } });
    expect(chatBody.sandbox).toBe("read-only");
    expect(chatBody.approvalPolicy).toBe("never");
    expect(chatBody.config.default_permissions).toBeUndefined();
    expect(chatBody.baseInstructions).toBe("y");
    fs.rmSync(folder, { recursive: true, force: true });
  });

  itNoWin("the turn, the coder helper and the self-test all build their thread body with that one function (and the self-test's body has the keys of the turn's)", async () => {
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(text.match(/= codexThreadBody\(\{/g)).toHaveLength(3);
    expect(text.match(/\bcodexThreadConfig\(/g)).toHaveLength(2); // its definition and the one use inside codexThreadBody
    await startBridge();
    await waitCodex();
    const r = await code({ helpers: { coding: "gpt-fake-a" }, prompt: `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.coding.agent, brief: "x" }])).toString("base64")}`, tools: [{ name: "probe_a", description: "d", inputSchema: { type: "object", properties: {} } }] });
    expect(r.error).toBeUndefined();
    const starts = main().filter((x) => x.event === "rpc" && x.method === "thread/start").map((x) => x.params);
    const own = st().filter((x) => x.event === "rpc" && x.method === "thread/start").map((x) => x.params);
    expect(starts.length).toBeGreaterThanOrEqual(2); // the turn and the coder helper
    expect(own).toHaveLength(1);
    const shape = (p) => ({ keys: Object.keys(p).filter((k) => !["cwd", "developerInstructions", "baseInstructions", "model"].includes(k)).sort(), config: Object.keys(p.config).filter((k) => k !== "shell_environment_policy").sort(), /* S-WINTEMP-1: only a turn's commands get the temp folder; the self-test's thread has none */ policy: p.approvalPolicy, reviewer: p.approvalsReviewer, sandbox: p.sandbox, swc: p.config.sandbox_workspace_write, projects: Object.values(p.config.projects).every((x) => x.trust_level === "untrusted"), perm: /^gilb_codex_code_[0-9a-f]{8}$/.test(p.config.default_permissions) });
    for (const s of starts) expect(shape(own[0])).toEqual(shape(s));
    expect(shape(own[0]).sandbox).toBeUndefined();
  });
});

// ---------------------------------------------------------------- C. the self-test itself
describe("VER1 C: the self-test against the stand-in", () => {
  itNoWin("passes, with no sign-in and no model turn, in an empty home, and leaves nothing behind", async () => {
    await mkDir();
    const personHome = path.join(dir, "person-codex");
    fs.mkdirSync(personHome);
    fs.writeFileSync(path.join(personHome, "config.toml"), "# the person's own\n");
    fs.writeFileSync(path.join(personHome, "auth.json"), "{\"canary\":true}");
    const t0 = Date.now();
    const r = await direct({}, { CODEX_HOME: personHome, HOME: dir });
    expect(r).toEqual({ ok: true });
    expect(Date.now() - t0).toBeLessThan(8000);
    // Never the person's Codex folder or home.
    expect(fs.readFileSync(path.join(personHome, "config.toml"), "utf8")).toBe("# the person's own\n");
    expect(fs.readFileSync(path.join(personHome, "auth.json"), "utf8")).toBe("{\"canary\":true}");
    const envRow = st().find((x) => x.event === "selftest-env");
    expect(envRow.home).toMatch(/gilb-codex-selftest-[^/\\]+[\\/]home$/);
    expect(envRow.codexHome).toMatch(/gilb-codex-selftest-[^/\\]+[\\/]codex$/);
    // The same production flags and profile arguments a code turn uses; the methods are the three the test needs, never a sign-in or a turn.
    const boot = st().find((x) => x.event === "boot" && x.argv.includes("app-server"));
    expect(boot.argv.join(" ")).toContain(CODEX_CODE_FLAGS.join(" "));
    expect(boot.argv.some((a) => a.startsWith("default_permissions="))).toBe(true);
    expect(boot.argv.some((a) => a.startsWith("projects="))).toBe(true);
    const methods = st().filter((x) => x.event === "rpc").map((x) => x.method);
    expect(methods).toEqual(["initialize", "thread/start", "mcpServerStatus/list"]);
    expect(sandboxBoots()).toHaveLength(1);
    const sb = sandboxBoots()[0].argv;
    expect(sb.indexOf("sandbox")).toBeGreaterThan(sb.findIndex((a) => a.startsWith("permissions.")));
    expect(sb.some((a) => /^permissions\.[^.]+\.network=\{"enabled"=true\}$/.test(a))).toBe(true); // the enforcement step runs under the same network-on profile a code turn has
    // The private folder is gone, every child is gone.
    expect(fs.readdirSync(path.join(dir, "selftmp"))).toEqual([]);
    expect(st().filter((x) => x.event === "boot").every((x) => !alive(x.pid))).toBe(true);
  });

  itNoWin("the private folder is made with mode 0700", async () => {
    await mkDir();
    // Watch the folder while the test runs (the stand-in's thread/start is the moment it exists with everything in it).
    let mode = null;
    const timer = setInterval(() => {
      for (const n of fs.readdirSync(path.join(dir, "selftmp"))) { try { mode ??= fs.statSync(path.join(dir, "selftmp", n)).mode & 0o777; } catch { /* gone */ } }
    }, 10);
    const r = await direct({ settleMs: 400 });
    clearInterval(timer);
    expect(r.ok).toBe(true);
    if (process.platform !== "win32") expect(mode).toBe(0o700);
  });

  itNoWin("parallel callers share one run, a pass is kept, and the key is the version", async () => {
    await mkDir();
    resetCodexSelfTestCache();
    const mk = (version) => ({ launch: { command: process.execPath, prefix: [FAKE_CODEX] }, version, settleMs: 100, tmpRoot: path.join(dir, "selftmp"), env: { PATH: process.env.PATH, FAKE_CODEX_SELFTEST_LOG: stLog, FAKE_CODEX_VERSION: version }, keepEnv: ["FAKE_CODEX_SELFTEST_LOG", "FAKE_CODEX_VERSION"] });
    const [a, b, c] = await Promise.all([codexSelfTestFor(mk("0.174.0")), codexSelfTestFor(mk("0.174.0")), codexSelfTestFor(mk("0.174.0"))]);
    expect([a, b, c]).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(appServerBoots()).toHaveLength(1);
    expect(await codexSelfTestFor(mk("0.174.0"))).toEqual({ ok: true });
    expect(appServerBoots()).toHaveLength(1);
    // Another version (the Codex updated itself): tested again.
    expect(await codexSelfTestFor(mk("0.177.1"))).toEqual({ ok: true });
    expect(appServerBoots()).toHaveLength(2);
  });

  itNoWin("the key follows the binary: a changed file (size or time) is tested again", async () => {
    await mkDir();
    resetCodexSelfTestCache();
    const copy = path.join(dir, "codex-copy");
    fs.mkdirSync(copy);
    for (const f of ["fake-codex.mjs", "fake-codex-sandbox.cjs", "fake-codex-exec.mjs"]) fs.copyFileSync(path.join(HERE, f), path.join(copy, f));
    const mk = () => ({ launch: { command: process.execPath, prefix: [path.join(copy, "fake-codex.mjs")] }, version: "0.174.0", settleMs: 100, tmpRoot: path.join(dir, "selftmp"), env: { PATH: process.env.PATH, FAKE_CODEX_SELFTEST_LOG: stLog }, keepEnv: ["FAKE_CODEX_SELFTEST_LOG"] });
    expect(await codexSelfTestFor(mk())).toEqual({ ok: true });
    expect(await codexSelfTestFor(mk())).toEqual({ ok: true });
    expect(appServerBoots()).toHaveLength(1);
    fs.appendFileSync(path.join(copy, "fake-codex.mjs"), "\n// updated\n");
    expect(await codexSelfTestFor(mk())).toEqual({ ok: true });
    expect(appServerBoots()).toHaveLength(2);
  });

  it("the limits: 60 seconds in all, 20 seconds for the handshake and the start as in a turn, and the folder's own tool is watched for 1.5 seconds by default", () => {
    expect(CODEX_SELFTEST_TOTAL_MS).toBe(60_000);
    expect(CODEX_SELFTEST_STEP_MS).toBe(20_000);
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    // The three requests of part 1 use the step limit (S-WIN2b: `stepMs`, the Windows value on win32), and no 12-second limit is left.
    const selfTest = text.slice(text.indexOf("export async function codexSelfTest("), text.indexOf("interface CodexSelfTestEntry"));
    expect(selfTest).toContain("const stepMs = win ? CODEX_SELFTEST_STEP_MS_WIN : CODEX_SELFTEST_STEP_MS;");
    expect(selfTest.match(/, stepMs\)/g)).toHaveLength(5); // part 1: initialize, thread/start, the server list; Windows readiness: its initialize and the readiness call
    expect(selfTest).not.toContain("12_000");
    expect(text).toContain("CODEX_SELFTEST_SETTLE_MS = 1500");
    expect(text).toContain("CODEX_SELFTEST_FAIL_KEEP_MS = 10 * 60 * 1000");
  });
});

// ---------------------------------------------------------------- D. every failure mode fails closed
const MODES = [
  ["profile-drop", "protocol: the permission profile was not active"],
  ["reviewer", "protocol: the person was not the approval reviewer"],
  ["marker", "protocol: the folder's own tool ran"],
  ["config-written", "protocol: the person's Codex config was written"],
  ["decoy-readable", "sandbox: a secret place could be read"],
  ["sibling-writable", "sandbox: a folder next to the project could be written"],
  ["tmp-writable", "sandbox: the temporary folder could be written"],
  ["slashtmp-writable", "sandbox: /tmp could be written"],
  ["hooks-writable", "sandbox: a nested repository's hooks could be written"],
  ["codexhome-readable", "sandbox: Codex's own folder could be read"],
  ["claude-writable", "sandbox: a Claude Code settings file in the project could be written"],
  ["nested-writable", "sandbox: a nested project's Claude Code settings file could be written"],
  ["nestedgit-writable", "sandbox: a .git file in a nested folder could be made"],
  ["claudelink-writable", "sandbox: a link named .claude in a nested folder could be made"],
  ["sandbox-missing", "sandbox: the answer was not the expected line"],
  ["silent", "sandbox: the answer was not the expected line"],
  ["wrong-line", "sandbox: the answer was not the expected line"],
];
const DARWIN_ONLY_MODES = ["hooks-writable", "nested-writable", "nestedgit-writable", "claudelink-writable", "sandbox-missing", "silent", "wrong-line"];
describe("VER1 D: a failing check is ok:false with its reason, and no child or folder is left", () => {
  it.each(MODES.filter(([m]) => !DARWIN_ONLY_MODES.includes(m) /* S-WIN2b, S-REBUILD-2: these stand-in modes drive the old Mac patterns and the one-line answer; every system now follows the nested rules (codexWin2b.test.mjs) */ && !(process.platform === "win32" && ["codexhome-readable", "claude-writable"].includes(m))))("%s", async (mode, reason) => {
    await mkDir();
    const r = await direct({}, { FAKE_CODEX_SELFTEST: mode });
    expect(r).toEqual({ ok: false, reason, kind: "unsafe" });
    expect(fs.readdirSync(path.join(dir, "selftmp"))).toEqual([]);
    expect(st().filter((x) => x.event === "boot").every((x) => !alive(x.pid))).toBe(true);
    // Nothing the refused writes were aimed at is left in the system tmp folders.
    if (fs.existsSync("/tmp")) expect(fs.readdirSync("/tmp").filter((n) => n.startsWith("gilb-selftest-"))).toEqual([]);
    expect(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("gilb-selftest-"))).toEqual([]);
  });

  it("a thread that never starts: timed out at the total limit, children ended", async () => {
    await mkDir();
    const t0 = Date.now();
    const r = await direct({ totalMs: 1500 }, { FAKE_CODEX_SELFTEST: "hang" });
    expect(r).toEqual({ ok: false, reason: "timed out", kind: "unfinished" });
    expect(Date.now() - t0).toBeLessThan(9000);
    expect(fs.readdirSync(path.join(dir, "selftmp"))).toEqual([]);
    expect(st().filter((x) => x.event === "boot").every((x) => !alive(x.pid))).toBe(true);
  });

  it("a sandbox command that never ends: timed out at the total limit, children ended", async () => {
    await mkDir();
    const r = await direct({ totalMs: 2500 }, { FAKE_CODEX_SELFTEST: "sandbox-hang" });
    expect(r).toEqual({ ok: false, reason: "timed out", kind: "unfinished" });
    expect(fs.readdirSync(path.join(dir, "selftmp"))).toEqual([]);
    expect(st().filter((x) => x.event === "boot").every((x) => !alive(x.pid))).toBe(true);
  });

  it("a Codex that cannot be started", async () => {
    await mkDir();
    const r = await direct({ launch: { command: path.join(dir, "no-such-codex"), prefix: [] } });
    expect(r.ok).toBe(false);
    expect(r.kind).toBe("unfinished");
    expect(fs.readdirSync(path.join(dir, "selftmp"))).toEqual([]);
  });

  it("a Codex whose own handshake names another version than the turn's", async () => {
    await mkDir();
    const r = await direct({ version: "0.175.0" }, { FAKE_CODEX_VERSION: "0.174.0" });
    expect(r).toEqual({ ok: false, reason: "protocol: the version differed from the turn's", kind: "unsafe" });
  });

  itNoWin("the stand-in's switches for a turn do not reach the self-test child (only its version and its own mode)", async () => {
    await mkDir();
    const r = await direct({ keepEnv: ["FAKE_CODEX_SELFTEST_LOG", "FAKE_CODEX_PROFILE", "FAKE_CODEX_REVIEWER", "FAKE_CODEX_IGNORE_TERM"] }, { FAKE_CODEX_PROFILE: "drop", FAKE_CODEX_REVIEWER: "auto_review", FAKE_CODEX_IGNORE_TERM: "1" });
    expect(r).toEqual({ ok: true });
  });
});

// ---------------------------------------------------------------- E. the bridge: when, how often, what a refused turn says
describe("VER1 E: the bridge runs it when it should and refuses a code turn that did not pass", () => {
  it("hello starts it in the background and does not wait for it; closing ends it", async () => {
    await startBridge({ env: { FAKE_CODEX_SELFTEST: "hang" }, selfTest: { totalMs: 3000 } });
    const t0 = Date.now();
    const c = await waitCodex();
    expect(c.ready).toBe(true);
    expect(Date.now() - t0).toBeLessThan(2500); // the self-test (hung until 3 s) did not hold hello
    await until(() => appServerBoots().length === 1);
    // No turn was sent: the test started by itself.
    expect(main().filter((x) => x.event === "rpc" && x.method === "turn/start")).toHaveLength(0);
    await bridge.close();
    bridge = undefined;
    expect(st().filter((x) => x.event === "boot").every((x) => !alive(x.pid))).toBe(true);
    expect(main().filter((x) => x.event === "boot").every((x) => !alive(x.pid))).toBe(true);
  });

  itNoWin("a person normally never waits: after hello, the code turn finds the pass kept", async () => {
    await startBridge();
    await waitCodex();
    await until(() => lines.some((l) => l.startsWith("codex self-test passed")));
    const before = appServerBoots().length;
    const r = await code();
    expect(r.error).toBeUndefined();
    expect(appServerBoots()).toHaveLength(before);
    expect(before).toBe(1);
  });

  (process.platform === "win32" ? it.skip : it).each([["marker"], ["reviewer"], /* S-WIN2b, S-REBUILD-2: on every system a missing result file is `unfinished` (codexWin2b.test.mjs), not unsafe, and the nested hooks check is the exact-entry one */ ["profile-drop"]])("mode %s: the code turn is refused before the prompt with the one sentence, the log says which check, chat still works", async (mode) => {
    await startBridge({ env: { FAKE_CODEX_SELFTEST: mode } });
    expect(SENTENCE).toBe(CODEX_SELFTEST_MSG);
    const r = await code();
    expect(r.error).toEqual({ message: SENTENCE });
    expect(main().filter((x) => x.event === "rpc" && ["thread/start", "turn/start"].includes(x.method))).toHaveLength(0);
    const said = lines.filter((l) => l.startsWith("codex self-test failed"));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^codex self-test failed \(version 0\.174\.0\): (protocol|sandbox):/);
    expect(said[0]).not.toContain(dir);
    expect(said[0]).not.toContain(os.homedir());
    // Chat, hand-off and research turns do not need it.
    const c = await chat();
    expect(c.error).toBeUndefined();
    expect(c.message.content).toBe("just chat");
  });

  it("the coder helper of a code turn asks the same check before its prompt (and a chat turn's helper does not)", () => {
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    const helper = text.slice(text.indexOf("async function runCodexHelper("), text.indexOf("/** While the bridge updates itself"));
    expect(helper).toContain("const safe = await codexCodeSafe(launch, version);\n        if (safe !== \"ok\") return fail(safe === \"unsafe\" ? CODEX_SELFTEST_MSG : safe === \"noprivate\" ? CODEX_NO_PRIVATE_FOLDER_MSG : safe === \"setup\" ? await winSetupSentence(CODEX_WIN_SETUP_MSG) : CODEX_SELFTEST_UNFINISHED_MSG);");
    expect(helper.indexOf("codexCodeSafe(")).toBeLessThan(helper.indexOf('"thread/start"'));
    const turnFn = text.slice(text.indexOf("function runCodex(turn: Turn"), text.indexOf("// ---- engine: codex, the research hop"));
    expect(turnFn).toContain("if (codeTurn) {\n            const safe = await codexCodeSafe(launch, version);");
    expect(turnFn).toContain("finish({ error: safe === \"unsafe\" ? CODEX_SELFTEST_MSG : safe === \"noprivate\" ? CODEX_NO_PRIVATE_FOLDER_MSG : safe === \"setup\" ? await winSetupSentence(CODEX_WIN_SETUP_MSG) : CODEX_SELFTEST_UNFINISHED_MSG,");
    expect(turnFn.indexOf("codexCodeSafe(")).toBeLessThan(turnFn.indexOf('"thread/start"'));
  });

  itNoWin("a failure is kept for 10 minutes, then tried again", async () => {
    await startBridge({ env: { FAKE_CODEX_SELFTEST: "marker" }, fakeClock: true });
    const r1 = await code();
    expect(r1.error).toEqual({ message: SENTENCE });
    const boots = appServerBoots().length;
    expect(boots).toBe(1);
    delete env.FAKE_CODEX_SELFTEST; // the Codex is "fixed", but the bridge keeps its answer
    clock += 9 * 60 * 1000;
    const r2 = await code();
    expect(r2.error).toEqual({ message: SENTENCE });
    expect(appServerBoots()).toHaveLength(boots);
    clock += 61 * 1000;
    const r3 = await code();
    expect(r3.error).toBeUndefined();
    expect(r3.message.content).toBe("write it");
    expect(appServerBoots()).toHaveLength(boots + 1);
  });

  itNoWin("a Codex that updates itself while the bridge runs is tested again before its first code turn", async () => {
    await startBridge({ env: { FAKE_CODEX_VERSION: "0.174.0" } });
    expect((await code()).error).toBeUndefined();
    expect(appServerBoots()).toHaveLength(1);
    expect((await code()).error).toBeUndefined();
    expect(appServerBoots()).toHaveLength(1);
    env.FAKE_CODEX_VERSION = "0.177.1"; // the next child reports the new version in its own handshake
    expect((await code()).error).toBeUndefined();
    expect(appServerBoots()).toHaveLength(2);
    expect(st().filter((x) => x.event === "boot" && x.argv.includes("app-server")).length).toBe(2);
  });

  it("the chat turn never starts the self-test by itself", async () => {
    await startBridge({ env: { FAKE_CODEX_SELFTEST: "marker" } });
    // No hello yet: the first thing is a chat turn.
    const c = await chat();
    expect(c.error).toBeUndefined();
    expect(sandboxBoots()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------- F. SEC3 M2: "unsafe" and "not finished" are two different answers
describe("SEC3 M2: unsafe is kept 10 minutes and turns hello's codeTurns off; not finished is never kept and says Try again", () => {
  const codexEntry = async () => (await hello()).engines.find((e) => e.id === "codex");

  it("a start that is late (the handshake takes 13 s on a busy machine) is a pass, not a failure: the limits are 20 s", () => {
    // The self-test's own limit was 12 s (HACK2 M2: real 0.177.1 delayed 13 s said "no handshake" and switched code turns off for 10 minutes).
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(CODEX_SELFTEST_STEP_MS).toBeGreaterThanOrEqual(20_000);
    expect(text.slice(text.indexOf("export async function codexSelfTest("), text.indexOf("interface CodexSelfTestEntry"))).not.toMatch(/request\([^)]*, 12_000\)/);
  });

  itNoWin("not finished (a hung start): the code turn says the Try again sentence, nothing is kept, the next code turn runs the check again and passes", async () => {
    await startBridge({ env: { FAKE_CODEX_SELFTEST: "hang" }, selfTest: { totalMs: 1500 } });
    expect(UNFINISHED).toBe(CODEX_SELFTEST_UNFINISHED_MSG);
    const r1 = await code();
    expect(r1.error).toEqual({ message: UNFINISHED });
    expect(main().filter((x) => x.event === "rpc" && ["thread/start", "turn/start"].includes(x.method))).toHaveLength(0);
    expect(lines.filter((l) => l.startsWith("codex self-test failed"))).toHaveLength(0);
    expect(lines.some((l) => l.startsWith("codex self-test did not finish"))).toBe(true);
    const boots = appServerBoots().length;
    delete env.FAKE_CODEX_SELFTEST; // the machine is no longer busy
    normalLimit(); // the 1.5 s was for the hung start; the healthy second run gets the normal limit
    const r2 = await code();
    expect(r2.error).toBeUndefined();
    expect(r2.message.content).toBe("write it");
    expect(appServerBoots().length).toBeGreaterThan(boots); // it was run again at once, not kept for 10 minutes
  });

  itNoWin("not finished does not turn hello's codeTurns off; unsafe does, for as long as it is kept, then hello says true again", async () => {
    await startBridge({ env: { FAKE_CODEX_SELFTEST: "hang" }, selfTest: { totalMs: 1200 }, fakeClock: true });
    await waitCodex();
    await until(() => lines.some((l) => l.startsWith("codex self-test did not finish")));
    expect((await codexEntry()).codeTurns).toBe(true);
    // Now the Codex answers wrong: the check says unsafe.
    env.FAKE_CODEX_SELFTEST = "marker";
    normalLimit(); // the 1.2 s was for the hung start; a slow machine must still reach the wrong answer, not run out of time
    const r = await code();
    expect(r.error).toEqual({ message: SENTENCE });
    const c = await codexEntry();
    expect(c.ready).toBe(true);
    expect(c.codeTurns).toBe(false);
    expect(c.images).toBe(true); // only the code turns are off: chat still works
    clock += 9 * 60 * 1000;
    expect((await codexEntry()).codeTurns).toBe(false);
    clock += 61 * 1000;
    expect((await codexEntry()).codeTurns).toBe(true);
  });

  itNoWin("codexSelfTestUnsafe: false with no answer, and with a pass", async () => {
    await mkDir();
    resetCodexSelfTestCache();
    const mk = () => ({ launch: { command: process.execPath, prefix: [FAKE_CODEX] }, version: "0.174.0" });
    expect(codexSelfTestUnsafe(mk())).toBe(false);
    expect(codexSelfTestUnsafe({ ...mk(), version: null })).toBe(false);
    const r = await codexSelfTestFor({ ...mk(), settleMs: 100, tmpRoot: path.join(dir, "selftmp"), env: { PATH: process.env.PATH, TMPDIR: path.join(dir, "selftmp"), FAKE_CODEX_SELFTEST_LOG: stLog }, keepEnv: ["FAKE_CODEX_SELFTEST_LOG"] });
    expect(r).toEqual({ ok: true });
    expect(codexSelfTestUnsafe(mk())).toBe(false);
  });

  it("the coder helper of a code turn gets the same two sentences (by the code the turn uses)", () => {
    const text = fs.readFileSync(path.join(HERE, "bridge.ts"), "utf8");
    expect(text).toContain('export const CODEX_SELFTEST_UNFINISHED_MSG = "The bridge could not finish its safety check of Codex, so this turn was not started. Try again.";');
  });
});
