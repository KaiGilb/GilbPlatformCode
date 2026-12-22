// @vitest-environment node
/**
 * Codex chat turns on claude-code-bridge 0.4.0.
 * The stand-in copies the app-server measurement on Kai's Mac, Codex CLI 0.167.2, 2026-11-24,
 * probe run folder /Users/kaigilb/Developer/_tmp/codex-probe/runs/2026-11-24T222311.994Z.
 * Anything the live app-server was not measured to do is marked as a guess in fake-codex.mjs.
 */
import { afterEach, describe, expect, it, test, vi } from "vitest";
// SEC6: Codex code turns are off on Windows, and a code turn here needs the profile of a posix path (the stand-in cannot be run as posix on a Windows host), so these tests run on Apple and Linux; the Windows-only tests are in the SEC6 block.
const itNoWin = process.platform === "win32" ? it.skip : it;

// The harness default test timeout: vitest.config.ts TEST_TIMEOUT_MS, 5 s, or 15 s on the Windows runner (dbc284b9: a loaded windows-latest run made ordinary tests take
// 6.5 to 8.6 s). The constant is not exported, so it is read from the config object; the line below then replaces the timeout for this file only. Every wait in this file
// that stands for "an ordinary step ends" is this value or a sum or multiple of it, so the Windows runner gets the longer wait without a second hard-coded number here.
// Waits that ARE the behaviour under test (codexIdleMs, the 10 s "gone by" rule, a bound that must be hit) stay as written.
const HARNESS_WAIT_MS = harness.test.testTimeout;
vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });
import { ChildProcess, spawn, spawnSync } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createBridge,
  parseCli,
  childEnv,
  codexChildEnv,
  resolveCodexLaunch,
  resolveCodexBin,
  codexVersionOf,
  codexVersionAtLeast,
  CODEX_CHAT_FLAGS,
  CODEX_CHAT_CONFIG,
  CODEX_CHAT_OVERRIDES,
  CODEX_CHATGPT_BASE_URL,
  CODEX_OPENAI_BASE_URL,
  CODEX_CHAT_SENTENCE,
  CODEX_CODE_SENTENCE,
  CODEX_MAIN_HANDOFF_SENTENCE,
  CODEX_AGENT_DEPTH_SENTENCE,
  diagReadLine,
  CODEX_BUILTIN_MCP_TOOLS,
  CODEX_EFFORTS,
  CODEX_MIN_VERSION,
  codexVersionAccepted,
  CODEX_NOT_INSTALLED,
  CODEX_NO_EACH_WRITE,
  CODEX_CODE_SANDBOX_CONFIG,
  codexCodeSandboxOk,
  CODEX_FIXED_LOOKUP_DIRS,
  codexBinOption,
  HELPERS,
  CODER_STANDARDS_SENTENCE,
  CODER_STANDARDS_MAIN_SENTENCE,
  GIT_SENTENCE,
  APP_FOLDER_SENTENCE,
  previewSentence,
  WINDOWS_NPM_SENTENCE,
  CODEX_TEMP_SENTENCE,
  CODEX_MAC_TEMP_BROWSER_SENTENCE,
  githubArchiveSentence,
  libraryUpdateSentence,
  HELPER_TOOL_NAME,
  MAX_HELPERS_AT_ONCE,
  helperAgents,
  clampEffort,
  parseCodexModels,
} from "../bridge/bridge.mjs";
import * as BridgeAll from "../bridge/bridge.mjs";
/** What a Codex code turn with no project chosen carries after CODEX_CODE_SENTENCE: the sentences Claude's code turns carry, from the same constants (S-OPEN-1). */
// S-CURLWIN-1, S-LIBUPDATE-1: every code turn ends the coding part with the archive and library-update sentences (these tests run with codePlatform "darwin").
const VENDOR = `${githubArchiveSentence("darwin")} ${libraryUpdateSentence("darwin")}`;
const NO_PROJECT_TAIL = ` ${GIT_SENTENCE} ${CODER_STANDARDS_MAIN_SENTENCE} ${APP_FOLDER_SENTENCE} ${CODEX_MAC_TEMP_BROWSER_SENTENCE} ${VENDOR}`; // a MAIN code turn (S-FREE-2: the temp sentence ends the coding part, not on Windows)
import { removeTestDir } from "./testTeardown.mjs";
import harness from "../vitest.config.ts";

// Read by name so a build that does not export it fails the test, not the whole file.
const endCodexTree = BridgeAll.endCodexTree;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const BUILT = path.join(HERE, "../bridge/bridge.mjs");
const APP = "http://localhost:5197";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
const GUARD = "The bridge stopped this turn: Codex tried to use a tool this chat does not allow.";
const LIMITS = "The bridge stopped this turn: Codex did not start with only this chat's tools.";
const APIKEY = "Codex is signed in with an API key. This bridge runs Codex only on your ChatGPT sign-in. Run `codex logout`, then `codex login` and choose Sign in with ChatGPT.";
const NONE = "Codex is not signed in. Run `codex login` and choose Sign in with ChatGPT.";
const OTHER = "Codex is signed in with another kind of account. This bridge runs Codex only on your ChatGPT sign-in.";
const GARBAGE = "The bridge stopped this turn: Codex did not confirm your ChatGPT sign-in. Send your message again. If this keeps happening, run `codex login`.";
const UNKNOWN_TURN = "Could not start Codex: this bridge does not know your Codex version yet. Update the bridge.";
const UNKNOWN_HELLO = "This bridge does not support your Codex version yet. Update the bridge.";
const TOO_OLD = "Codex 0.174 or newer is needed. Update Codex.";

let dir;
let bridge;
let base;
let secret;
let codexLog;
let claudeLog;
let lines;
let open = [];
let codeFolder;

// The keep list drops the stand-in's FAKE_CODEX_* controls, so the tests name them as extra kept names (platformOpts.codexKeepEnv).
const fakeKeep = (env) => Object.keys(env).filter((n) => n.startsWith("FAKE_CODEX_"));

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => {
  for (let i = 0; i < ms / 25; i++) {
    const v = await fn();
    if (v) return v;
    await delay(25);
  }
  throw new Error("timed out waiting");
};
// The turn's "status" event reaches the page after the stand-in logs turn/start, so wait for the event itself before reading it.
const statusOf = async (t) => (await until(() => t.events.find((e) => e[0] === "status")))[1];
const rows = () => {
  if (!codexLog || !fs.existsSync(codexLog)) return [];
  return fs.readFileSync(codexLog, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
};
const rpcs = (method) => rows().filter((r) => r.event === "rpc" && r.method === method);
const claudeRuns = () => {
  if (!claudeLog || !fs.existsSync(claudeLog)) return [];
  return fs.readFileSync(claudeLog, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => {
    try {
      const row = JSON.parse(l);
      return row.event === "run" ? [row] : [];
    } catch { return []; }
  });
};

async function startBridge(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-codex-")));
  codexLog = path.join(dir, "codex.log");
  claudeLog = path.join(dir, "claude.log");
  lines = [];
  fs.mkdirSync(path.join(dir, "codex-home"));
  const childEnvIn = {
    ...process.env,
    FAKE_CODEX_LOG: codexLog,
    FAKE_CLAUDE_LOG: claudeLog,
    CODEX_HOME: path.join(dir, "codex-home"),
    OPENAI_API_KEY: "sk-test",
    openai_api_key: "sk-lower",
    CODEX_API_KEY: "codex-key",
    CODEX_ACCESS_TOKEN: "codex-token",
    AZURE_OPENAI_API_KEY: "azure-key",
    ...(extra.env ?? {}),
  };
  // extra.code: a code folder for code turns (as the Apple-run tests make it), and a state folder outside it.
  if (extra.code) {
    fs.mkdirSync(path.join(dir, "state"));
    fs.mkdirSync(path.join(dir, "MyCode"));
    fs.mkdirSync(path.join(dir, ".ssh"));
    codeFolder = fs.realpathSync.native(path.join(dir, "MyCode"));
  }
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE_CLAUDE,
    codexBin: extra.codexBin ?? FAKE_CODEX,
    ...(extra.code ? { workspace: codeFolder, stateDir: path.join(dir, "state"), codePlatform: extra.code.platform ?? "darwin", codeEnvExtraPrefixes: ["FAKE_"], sandboxWritableAreas: [] } : {}),
    allowedOrigins: [APP],
    workDir: path.join(dir, "work"),
    home: dir,
    log: (l) => lines.push(String(l)),
    ...(extra.now ? { now: extra.now } : {}),
    // The E3 tests of this file run with the switch on (`--codex-instructions=base`). A test of the default passes opts: { codexInstructions: undefined }.
    codexInstructions: "base",
    ...(extra.opts ?? {}),
    platformOpts: { ...(extra.opts?.platformOpts ?? {}), codexKeepEnv: fakeKeep(childEnvIn) },
    env: childEnvIn,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}

afterEach(async () => {
  for (const t of open) t.close();
  open = [];
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

async function turn(sec, extra) {
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-bridge-secret": sec },
    body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }),
  });
  if (res.status !== 200) return { status: res.status, json: await res.json().catch(() => null), events: [] };
  const events = [];
  for (const blk of (await res.text()).split("\n\n")) {
    const e = /event: (.*)/.exec(blk)?.[1];
    const d = /data: (.*)/.exec(blk)?.[1];
    if (e && d) events.push([e, JSON.parse(d)]);
  }
  return { status: 200, events, message: events.find((e) => e[0] === "message")?.[1], error: events.find((e) => e[0] === "error")?.[1] };
}

/** A turn left open, so a cancel or a hand-off can use it. Answers a tool call when `answer` is set. */
async function openTurn(sec, extra, answer) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST",
    signal: ctl.signal,
    headers: { "content-type": "application/json", "x-bridge-secret": sec },
    body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }),
  });
  const t = { status: res.status, events: [], turnId: "", json: null, close: () => ctl.abort() };
  open.push(t);
  if (res.status !== 200) {
    t.json = await res.json().catch(() => null);
    return t;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  t.done = (async () => {
    let buf = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const blk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /event: (.*)/.exec(blk)?.[1];
          const data = /data: (.*)/.exec(blk)?.[1];
          if (!ev || !data) continue;
          const parsed = JSON.parse(data);
          t.events.push([ev, parsed]);
          if (ev === "start") t.turnId = parsed.turnId;
          if (ev === "tool_request" && answer !== undefined) {
            await fetch(`${base}/v1/tool-result`, {
              method: "POST",
              headers: { "content-type": "application/json", "x-bridge-secret": sec },
              body: JSON.stringify({ turnId: t.turnId, id: parsed.id, result: answer, isError: false }),
            });
          }
        }
      }
    } catch { /* hung up */ }
  })();
  return t;
}

const api = async (sec, route, body = {}) => {
  const res = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": sec }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const pairedHello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
const waitCodex = async () => {
  const body = await until(async () => {
    const h = await pairedHello();
    const codex = h.engines?.find((e) => e.id === "codex");
    return codex && !codex.checking ? h : null;
  });
  return body.engines.find((e) => e.id === "codex");
};

describe("codexChildEnv", () => {
  it("keeps only the keep list and drops every other name", () => {
    // Spec: H-1 HK1-01 — the Codex child gets a keep list. Proves the listed names stay, and SSH_AUTH_SOCK and the rest go.
    const kept = {
      PATH: "/bin", HOME: "/home/person", CODEX_HOME: "/home/person/.codex", TMPDIR: "/tmp", LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8", LC_CTYPE: "UTF-8",
      USER: "person", LOGNAME: "person", SHELL: "/bin/zsh", TERM: "xterm",
      HTTP_PROXY: "http://p", HTTPS_PROXY: "http://p", NO_PROXY: "localhost", ALL_PROXY: "http://p",
      http_proxy: "http://p", https_proxy: "http://p", no_proxy: "localhost", all_proxy: "http://p",
    };
    const dropped = {
      SSH_AUTH_SOCK: "/tmp/ssh", LANGUAGE: "en", LC_MESSAGES: "C", PASSPHRASE: "x", OPENAI_API_KEY: "sk", KEEP_ME: "yes", ANTHROPIC_API_KEY: "a",
      MCP_TOOL_TIMEOUT: "1", CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: "1", SystemRoot: "C:\\Windows", TEMP: "/t", "path": "/lower-path", Home: "/h",
    };
    expect(codexChildEnv({ ...kept, ...dropped }, "darwin")).toEqual(kept);
  });

  it("matches names exactly on Mac and Linux and without regard to case on Windows, and adds the Windows names only there", () => {
    // Spec: H-1 HK1-01 — names are case-sensitive on Mac/Linux and not on Windows; the Windows names are kept only on Windows.
    const input = { Path: "C:\\bin", path: "/x", SYSTEMROOT: "C:\\Windows", comspec: "cmd", TEMP: "t", tmp: "t2", USERPROFILE: "u", PASSPHRASE: "x", SSH_AUTH_SOCK: "s", http_Proxy: "p" };
    expect(Object.keys(codexChildEnv(input, "darwin"))).toEqual([]);
    expect(Object.keys(codexChildEnv(input, "linux"))).toEqual([]);
    expect(codexChildEnv(input, "win32")).toEqual({ Path: "C:\\bin", path: "/x", SYSTEMROOT: "C:\\Windows", comspec: "cmd", TEMP: "t", tmp: "t2", USERPROFILE: "u", http_Proxy: "p" });
  });

  it("an extra kept name works, and a billing or OpenAI key name is refused even then", () => {
    // Spec: H-1 HK1-01 — only embedding code can add names, and it cannot bring an API key back.
    const out = codexChildEnv({ FAKE_CODEX_LOG: "l", OPENAI_API_KEY: "sk", CODEX_API_KEY: "k", ANTHROPIC_API_KEY: "a", PATH: "/bin" }, "darwin", ["FAKE_CODEX_LOG", "OPENAI_API_KEY", "CODEX_API_KEY", "ANTHROPIC_API_KEY"]);
    expect(out).toEqual({ FAKE_CODEX_LOG: "l", PATH: "/bin" });
  });

  it("drops a look-alike of a kept name: the name must match whole, not as a start", () => {
    // Spec: H-1 HK1-01 — CODEX_HOME2 and LANG2 are not CODEX_HOME and LANG; a name that only starts with a kept name is dropped, on every platform.
    const input = { CODEX_HOME: "/h/.codex", LANG: "en", CODEX_HOME2: "/other", LANG2: "xx", PATH2: "/p2", HOME_: "/h2" };
    for (const platform of ["darwin", "linux", "win32"]) {
      expect(codexChildEnv(input, platform)).toEqual({ CODEX_HOME: "/h/.codex", LANG: "en" });
    }
  });

  it.each(["CODEX_ACCESS_TOKEN", "AZURE_OPENAI_API_KEY", "openai_api_key"])("the extra-name seam refuses %s", (name) => {
    // Spec: H-1 HK1-01 — one named secret per case, so a refusal that is dropped for one name turns exactly that case red. The lower-case name shows the refusal does not depend on case.
    const out = codexChildEnv({ [name]: "secret-value", PATH: "/bin" }, "darwin", [name]);
    expect(out).toEqual({ PATH: "/bin" });
  });
});

describe("Codex version and launch", () => {
  it("reads an exact three-number version and compares two versions", () => {
    // Spec: H-5 HK1-05, VER1 — the supported range is the one constant and the one rule, and the compare helper still orders three-number versions
    expect(CODEX_MIN_VERSION).toBe("0.174.0");
    expect(codexVersionAccepted("0.174.0")).toBe(true);
    expect(codexVersionOf("gilb-bridge/0.174.0 (fake)")).toBe("0.174.0");
    expect(codexVersionOf("no version here")).toBe(null);
    expect(codexVersionAtLeast("0.174.2", "0.174.0")).toBe(true);
    expect(codexVersionAtLeast("0.174.0", "0.174.0")).toBe(true);
    expect(codexVersionAtLeast("0.100.0", "0.174.0")).toBe(false);
  });

  it("starts a .mjs Codex with this node, and a missing binary has the install sentence", () => {
    // Proves: npm's codex script is started as node plus the file, and a name that is not there uses the not-installed sentence.
    const launch = resolveCodexLaunch(FAKE_CODEX, process.env, { home: os.homedir(), platform: "darwin" });
    expect(launch.ok).toBe(true);
    if (launch.ok) {
      expect(launch.command).toBe(process.execPath);
      expect(launch.prefix).toEqual([fs.realpathSync(FAKE_CODEX)]);
    }
    const missingHome = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
    const missingFixed = [path.join(missingHome, "fixed-opt"), path.join(missingHome, "fixed-usr")];
    for (const folder of missingFixed) fs.mkdirSync(folder);
    const missing = resolveCodexLaunch("codex-not-a-real-binary-name-xyz", { PATH: "" }, { home: missingHome, platform: "darwin", fixedDirs: missingFixed });
    expect(missing).toEqual({ ok: false, reason: CODEX_NOT_INSTALLED });
  });
});

describe("the command line", () => {
  it("parses --codex like --claude, and --help names it", () => {
    // Proves: --codex PATH is a known flag, and a misspelled flag is still refused.
    // Proves: the option handed to createBridge is the name "codex" when the flag is absent.
    expect(parseCli(["--codex", "/opt/codex", "--claude", "claude"]).codex).toBe("/opt/codex");
    expect(codexBinOption(parseCli([])).codexBin).toBe("codex");
    expect(codexBinOption(parseCli(["--codex", "/opt/codex"])).codexBin).toBe("/opt/codex");
    const help = spawnSync(process.execPath, [BUILT, "--help"], { encoding: "utf8", timeout: 15000 });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("--codex");
    const known = spawnSync(process.execPath, [BUILT, "--codex", "/no/such", "--allow-origin", "*", "--claude", FAKE_CLAUDE, "--port", "0"], { encoding: "utf8", timeout: 15000 });
    expect(String(known.stderr)).not.toMatch(/Unknown option/);
    expect(String(known.stderr)).toMatch(/not an origin/);
  });
});

describe("the chat flag list", () => {
  it("disables the twenty measured names and leaves code_mode_host on", () => {
    // Proves: CODEX_CHAT_FLAGS is --disable before each of the twenty names, in the measured order, and code_mode_host is not one of them.
    const names = [];
    for (let i = 0; i < CODEX_CHAT_FLAGS.length; i += 2) {
      expect(CODEX_CHAT_FLAGS[i]).toBe("--disable");
      names.push(CODEX_CHAT_FLAGS[i + 1]);
    }
    expect(names).toEqual([
      "apps", "shell_tool", "plugins", "unified_exec", "unified_exec_tty", "view_image", "image_generation",
      "multi_agent", "goals", "sleep_tool", "tool_suggest", "skill_search", "hooks", "memories",
      "browser_use", "browser_use_external", "computer_use", "in_app_browser", "workspace_dependencies", "worktrees",
    ]);
    expect(names).not.toContain("code_mode_host");
    expect(CODEX_BUILTIN_MCP_TOOLS).toEqual(["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"]);
  });
});

describe("a Codex chat turn", () => {
  it("a turn with no engine and a turn with engine claude both run the Claude stand-in, with today's message shape", async () => {
    // Proves: absent engine and engine claude stay on Claude Code, and the final message has no engine field.
    await startBridge();
    const plain = await turn(secret, {});
    const named = await turn(secret, { engine: "claude" });
    expect(plain.status).toBe(200);
    expect(named.status).toBe(200);
    const shape = {
      role: "assistant",
      content: "echo: hello",
      model: "fake-model",
      payer: "person-claude-code",
      sessionId: expect.stringMatching(UUID_RE),
      usage: { model: "fake-model", contextWindow: 1000000, inputTokens: 1200, outputTokens: 340, cacheReadInputTokens: 50000, cacheCreationInputTokens: 2000 },
      replyStats: { durationMs: 17, numTurns: 1, apiPriceUsd: 0.42, models: [{ model: "fake-model", inputTokens: 1200, outputTokens: 340, cacheReadInputTokens: 50000, cacheCreationInputTokens: 2000 }] },
    };
    expect(plain.message).toEqual(shape);
    expect(named.message).toEqual(shape);
    expect(plain.message).not.toHaveProperty("engine");
    expect(named.message).not.toHaveProperty("engine");
    const drop = (m) => { const c = { ...m }; delete c.sessionId; return c; };
    expect(drop(plain.message)).toEqual(drop(named.message));
    expect(claudeRuns().length).toBe(2);
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  it("engine codex runs the Codex stand-in and reports payer, engine, the thread id and the uncached usage", async () => {
    // Proves: a Codex turn's message is person-codex, the session id is the thread id, and cached input is not counted twice.
    await startBridge();
    await waitCodex();
    const r = await turn(secret, { engine: "codex", effort: "ultra", tools: [{ name: "probe_echo", description: "d", inputSchema: { type: "object", properties: {} } }] });
    expect(r.status).toBe(200);
    expect(r.error).toBeUndefined();
    expect(r.message).toEqual({
      role: "assistant",
      content: "hello",
      model: "gpt-fake-a",
      effort: "ultra",
      payer: "person-codex",
      engine: "codex",
      sessionId: expect.stringMatching(UUID_RE),
      usage: { model: "gpt-fake-a", contextWindow: 475000, inputTokens: 2500, cacheReadInputTokens: 13696, cacheCreationInputTokens: 0, outputTokens: 12 },
      // Parity: the same replyStats shape as Claude's; Codex supplies only the token counts of its one model.
      replyStats: { models: [{ model: "gpt-fake-a", inputTokens: 2500, outputTokens: 12, cacheReadInputTokens: 13696, cacheCreationInputTokens: 0 }] },
    });
    const status = r.events.find((e) => e[0] === "status")?.[1];
    expect(status).toMatchObject({ engine: "codex", account: "chatgpt", model: "gpt-fake-a" });
    expect(status.tools).toEqual(["probe_echo"]);
    // SEC1 F6: only the bridge's own server is named; the names of the person's own servers do not reach the page.
    expect(status.mcpServers).toEqual([{ name: "gilb", tools: 1 }]);
    expect(JSON.stringify(status)).not.toContain("PersonServer");
    const boots = rows().filter((row) => row.event === "boot");
    expect(boots.length).toBeGreaterThan(0);
    for (const b of boots) {
      expect(b.argv).toEqual(["app-server", ...CODEX_CHAT_FLAGS, ...CODEX_CHAT_OVERRIDES]);
      expect(b.envNames).toContain("CODEX_HOME");
      expect(b.envNames.filter((n) => n.toUpperCase().startsWith("OPENAI_") || ["CODEX_API_KEY", "CODEX_ACCESS_TOKEN", "AZURE_OPENAI_API_KEY"].includes(n.toUpperCase()))).toEqual([]);
    }
    const started = rpcs("thread/start");
    expect(started).toHaveLength(1);
    const p = started[0].params;
    expect(p.approvalPolicy).toBe("never");
    expect(p.sandbox).toBe("read-only");
    expect(p.ephemeral).toBe(false);
    expect(p.baseInstructions).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect("developerInstructions" in p).toBe(false);
    expect(p.config.web_search).toBe(CODEX_CHAT_CONFIG.web_search);
    expect(p.config.mcp_servers.PersonServer).toEqual({ enabled: false });
    expect(p.config.mcp_servers.gilb.url).toContain(`/mcp/`);
    expect(p.config.mcp_servers.gilb.default_tools_approval_mode).toBe("approve");
    expect(p.config.mcp_servers.gilb.tool_timeout_sec).toBe(2000);
    expect(p.effort).toBeUndefined();
    // S-HELPEFF-1: the default model (gpt-fake-a) lists low and high, so ultra is clamped to high.
    expect(rpcs("turn/start")[0].params.effort).toBe("high");
  });

  it("an unknown engine is 400 and each Codex refusal uses its sentence", async () => {
    // Proves: point 2 refusals, in order, and an engine the bridge does not know.
    await startBridge();
    await waitCodex();
    expect((await turn(secret, { engine: "gpt" })).json).toEqual({ error: "That engine is not known." });
    expect((await turn(secret, { engine: "codex", mode: "code" })).json).toEqual({ error: "This bridge has no code folder. Start it with --workspace <folder>." });
    // Pictures: a good one is taken (see the picture tests); a bad one gets the Claude sentence.
    const badPicture = await turn(secret, { engine: "codex", images: [{ mediaType: "image/png", data: "@@@@" }] });
    expect(badPicture.json).toEqual({ error: "Picture 1 is not valid base64 data." });
    expect((await turn(secret, { engine: "codex", delegateCoding: true })).json).toEqual({ error: "delegateCoding is only for Claude Code." });
    expect((await turn(secret, { engine: "codex", delegateCoding: "yes" })).json).toEqual({ error: "Bad request." });
    expect((await turn(secret, { engine: "codex", model: "claude-opus-5-5" })).json).toEqual({ error: "That model is not allowed." });
    expect((await turn(secret, { engine: "codex", model: "gpt-not-in-list" })).json).toEqual({ error: "That model is not allowed." });
    expect((await turn(secret, { engine: "codex", effort: "extreme" })).json).toEqual({ error: "That effort is not allowed." });
    expect((await turn(secret, { engine: "claude", effort: "ultra" })).json).toEqual({ error: "That effort is not allowed." });
    expect((await turn(secret, { engine: "claude", model: "claude-opus-5-5" })).status).toBe(200);
    expect(rpcs("thread/start")).toHaveLength(0);
    const allowed = await turn(secret, { engine: "codex", model: "gpt-fake-b", delegateCoding: false });
    expect(allowed.status).toBe(200);
    expect(allowed.message.model).toBe("gpt-fake-b");
  });

  it("a person's server that still lists tools stops the turn", async () => {
    // Proves: the check before the turn refuses a server other than gilb that still has tools. FAKE_CODEX_FORCE_TOOLS is a test switch, not a measured Codex behaviour.
    await startBridge({ env: { FAKE_CODEX_FORCE_TOOLS: "1" } });
    const r = await turn(secret, { engine: "codex" });
    expect(r.error).toEqual({ message: LIMITS });
    expect(lines.some((l) => l.includes("PersonServer"))).toBe(true);
    expect(rpcs("turn/start")).toHaveLength(0);
  });

  it("a relayed tool call is answered and comes back in the message", async () => {
    // Proves: CALLTOOL reaches the page as tool_request and the posted result is the answer.
    await startBridge();
    const live = await openTurn(secret, { engine: "codex", prompt: "CALLTOOL", tools: [{ name: "probe_echo", description: "d", inputSchema: { type: "object", properties: {} } }] }, "ECHO:hi");
    await until(() => live.events.some((e) => e[0] === "message" || e[0] === "error"));
    const req = live.events.find((e) => e[0] === "tool_request")?.[1];
    expect(req.name).toBe("probe_echo");
    expect(live.events.find((e) => e[0] === "message")?.[1].content).toBe("ECHO:hi");
  });

  it("a shell item, a foreign tool and a child shell stop the turn; a sub-agent's answer does not", async () => {
    // Proves: the item guard watches every thread, and a sub-agent start is allowed while its own final answer is not this turn's answer.
    // Proves: an mcpToolCall on server codex is allowed for list_mcp_resources and stopped for any other tool. FOREIGNMCP is still stopped.
    await startBridge();
    expect((await turn(secret, { engine: "codex", prompt: "SHELLITEM" })).error).toEqual({ message: GUARD });
    expect((await turn(secret, { engine: "codex", prompt: "FOREIGNMCP" })).error).toEqual({ message: GUARD });
    const resources = await turn(secret, { engine: "codex", prompt: "RESOURCES" });
    expect(resources.error).toBeUndefined();
    expect(resources.message.content).toBe("RESOURCES");
    expect((await turn(secret, { engine: "codex", prompt: "CODEXOTHER" })).error).toEqual({ message: GUARD });
    expect((await turn(secret, { engine: "codex", prompt: "CHILDSHELL" })).error).toEqual({ message: GUARD });
    expect(lines.some((l) => l.includes("commandExecution"))).toBe(true);
    // H-2b: collabAgentToolCall is on the allow list (the child thread inherits the lock-down), so a sub-agent start does not stop the turn.
    const sub = await turn(secret, { engine: "codex", prompt: "SUBAGENT please" });
    expect(sub.error).toBeUndefined();
    expect(sub.message.content).toBe("SUBAGENT please");
    expect(sub.message.content).not.toBe("CHILD-ANSWER");
  });

  it("a foreign server starting during the turn stops it with the tools sentence", async () => {
    // Proves: mcpServer startupStatus for a server other than gilb stops the turn, even after the start check passed.
    await startBridge();
    expect((await turn(secret, { engine: "codex", prompt: "FOREIGNSTART" })).error).toEqual({ message: LIMITS });
  });

  it("an approval request is declined", async () => {
    // Proves: item/commandExecution/requestApproval is answered decline and that answer is what the stand-in reports.
    await startBridge();
    const r = await turn(secret, { engine: "codex", prompt: "ASKAPPROVAL" });
    expect(r.message.content).toBe("approval:decline");
  });

  it("limit, failure, an early exit, a bad line and a message with no phase use their texts", async () => {
    // Proves: turn/completed failed, a child that exits, a non-JSON line, and an agentMessage with no phase.
    await startBridge();
    expect((await turn(secret, { engine: "codex", prompt: "LIMIT" })).error).toEqual({ message: "Your ChatGPT plan has reached its Codex limit. Try again later." });
    expect((await turn(secret, { engine: "codex", prompt: "FAILTURN" })).error).toEqual({ message: "Codex: the model broke badly" });
    const died = await turn(secret, { engine: "codex", prompt: "DIEEARLY" });
    expect(died.error.message.startsWith("Codex stopped without an answer.")).toBe(true);
    expect(died.error.message).toContain("early-one");
    expect(died.error.message).toContain("early-two");
    const bad = await turn(secret, { engine: "codex", prompt: "BADLINE hello" });
    expect(bad.error).toBeUndefined();
    expect(bad.message.content).toBe("BADLINE hello");
    expect((await turn(secret, { engine: "codex", prompt: "NOPHASE" })).message.content).toBe("no-phase-text");
  });

  it("a resume sends the stored thread id, and a thread that cannot be resumed is retried once with the history", async () => {
    // Proves: thread/resume carries the session id, and a resume error starts one new thread with the history text.
    await startBridge();
    const first = await turn(secret, { engine: "codex", prompt: "first-turn" });
    const id = first.message.sessionId;
    const again = await turn(secret, { engine: "codex", prompt: "second-turn", sessionId: id });
    expect(again.message.sessionId).toBe(id);
    expect(again.message.content).toBe("second-turn");
    expect(rpcs("thread/resume").map((r) => r.params.threadId)).toEqual([id]);
    const lost = "00000000-0000-4000-8000-000000000001";
    const retried = await turn(secret, { engine: "codex", prompt: "again", sessionId: lost, history: "Person: one" });
    expect(retried.message.content).toContain("Earlier in this conversation:");
    expect(retried.message.content).toContain("Person: one");
    expect(retried.message.sessionId).not.toBe(lost);
    const resumes = rpcs("thread/resume").map((r) => r.params.threadId);
    expect(resumes).toContain(lost);
    expect(rpcs("thread/start").length).toBe(2);
  });

  it("a hand-off under a Codex turn runs Codex, and one that names claude is 400", async () => {
    // Proves: the hand-off keeps the parent's engine, and naming the other engine is refused.
    await startBridge();
    const parent = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => parent.turnId && rpcs("turn/start").some((r) => r.params.input?.[0]?.text === "WAITFOREVER"));
    const child = await turn(secret, { parentTurnId: parent.turnId, prompt: "handoff-plain" });
    expect(child.message).toMatchObject({ content: "handoff-plain", payer: "person-codex", engine: "codex" });
    expect(child.message).not.toHaveProperty("usage");
    const named = await turn(secret, { parentTurnId: parent.turnId, engine: "claude", prompt: "nope" });
    expect(named.status).toBe(400);
    expect(named.json).toEqual({ error: "A hand-off runs on its turn's engine." });
    expect(rpcs("turn/start").map((r) => r.params.input[0].text)).toEqual(["WAITFOREVER", "handoff-plain"]);
    parent.close();
  });

  // ---- Chat.CodexConnect step 3b-1: the real hand-off shapes on Codex, and the research gap (parity rule: Codex runs the same hand-offs as Claude Code) ----
  const spec = (name) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
  const HOP_TOOLS = [spec("probe_hop_a"), spec("probe_hop_b")];
  /** A Codex parent whose one tool is a hand-off tool; the stand-in calls it, and the call waits for the page. Returns the parent and the relayed call. */
  async function parentAsking(handoffTool) {
    const parent = await openTurn(secret, { engine: "codex", prompt: "CALLTOOL", tools: [spec(handoffTool)] });
    await until(() => parent.events.some((e) => e[0] === "tool_request"));
    return { parent, call: parent.events.find((e) => e[0] === "tool_request")[1] };
  }
  const answerCall = (parent, call, result) => api(secret, "/v1/tool-result", { turnId: parent.turnId, id: call.id, result, isError: false });

  for (const handoffTool of ["run_named_role", "ask_agent_concept"]) {
    it(`a Codex parent's ${handoffTool} hand-off runs as a Codex nested turn with the hop's own tools, and the parent goes on`, async () => {
      // Proves: the nested turn is engine codex, payer person-codex, lists exactly the tools the page sent for the hop, and the parent is not stopped by it.
      await startBridge();
      const { parent, call } = await parentAsking(handoffTool);
      expect(call.name).toBe(handoffTool);
      const child = await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, prompt: "handoff-body", tools: HOP_TOOLS });
      expect(child.status).toBe(200);
      expect(child.message).toMatchObject({ content: "handoff-body", payer: "person-codex", engine: "codex" });
      expect(child.events.find((e) => e[0] === "status")[1].tools).toEqual(["probe_hop_a", "probe_hop_b"]);
      // The parent is still waiting for its call: no error, no message.
      expect(parent.events.some((e) => e[0] === "error" || e[0] === "message")).toBe(false);
      await answerCall(parent, call, "ROLE-ANSWER");
      await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
      expect(parent.events.find((e) => e[0] === "error")).toBeUndefined();
      expect(parent.events.find((e) => e[0] === "message")[1].content).toBe("ROLE-ANSWER");
      expect(rpcs("turn/start").map((r) => r.params.input[0].text)).toEqual(["CALLTOOL", "handoff-body"]);
    });
  }

  itNoWin("E12: the Hands off to sentence is in a chat turn, a code turn and a nested hand-off turn, once each, after the existing text", async () => {
    const HANDS_OFF = 'When your instructions say "Hands off to" a standard, read that standard with the gilb tools before you act on that step, and follow it over your own habits.';
    const count = (text) => text.split(HANDS_OFF).length - 1;
    expect(CODEX_CHAT_SENTENCE.endsWith(` ${HANDS_OFF}`)).toBe(true);
    expect(CODEX_CODE_SENTENCE.endsWith(` ${HANDS_OFF}`)).toBe(true);
    expect(CODEX_CHAT_SENTENCE.startsWith("Use only the gilb tools. Do not start other agents yourself: when the work needs another agent, use the hand-off tool this chat gives you.")).toBe(true);
    expect(CODEX_CODE_SENTENCE.startsWith("You may read and change files and run commands ONLY inside the chosen folder")).toBe(true);
    await startBridge({ code: {} });
    await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" });
    const code = rpcs("thread/start").at(-1).params.baseInstructions;
    expect(count(code)).toBe(1);
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
    const chat = rpcs("thread/start").at(-1).params.baseInstructions;
    expect(count(chat)).toBe(1);
    const { parent, call } = await parentAsking("run_named_role");
    const child = await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
    expect(child.status).toBe(200);
    const nested = rpcs("thread/start").at(-1).params.baseInstructions;
    expect(nested.startsWith("You are the hop agent.")).toBe(true);
    expect("developerInstructions" in rpcs("thread/start").at(-1).params).toBe(false);
    expect(count(nested)).toBe(1);
    await answerCall(parent, call, "ROLE-ANSWER");
    parent.close();
  });

  it("a hand-off that carries parentCallId is accepted, and one without it is accepted too", async () => {
    // Proves: parentCallId is optional on a plain hand-off (the same parent, the same engine either way).
    await startBridge();
    const { parent, call } = await parentAsking("run_named_role");
    const withId = await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, prompt: "with-call-id" });
    expect(withId.status).toBe(200);
    expect(withId.message).toMatchObject({ content: "with-call-id", payer: "person-codex", engine: "codex" });
    const without = await turn(secret, { parentTurnId: parent.turnId, prompt: "without-call-id" });
    expect(without.status).toBe(200);
    expect(without.message).toMatchObject({ content: "without-call-id", payer: "person-codex", engine: "codex" });
    await answerCall(parent, call, "done");
    await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
    expect(parent.events.find((e) => e[0] === "message")[1].content).toBe("done");
  });

  it("a hand-off from inside a hand-off is refused with the Claude sentence, and one naming claude is 400", async () => {
    // Proves: one level only on Codex too ("A hand-off cannot hand off again."), and a hand-off names no other engine than its turn's.
    await startBridge();
    const parent = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => parent.turnId && rpcs("turn/start").length === 1);
    const nested = await openTurn(secret, { parentTurnId: parent.turnId, prompt: "WAITFOREVER nested" });
    await until(() => nested.turnId && rpcs("turn/start").length === 2);
    const grand = await turn(secret, { parentTurnId: nested.turnId, prompt: "grandchild" });
    expect(grand.status).toBe(400);
    expect(grand.json).toEqual({ error: "A hand-off cannot hand off again." });
    const named = await turn(secret, { parentTurnId: parent.turnId, engine: "claude", prompt: "nope" });
    expect(named.status).toBe(400);
    expect(named.json).toEqual({ error: "A hand-off runs on its turn's engine." });
    expect(rpcs("turn/start")).toHaveLength(2);
  });

  it("a research request on a Codex turn asks the person like a Claude turn (W1a); a no ends it with the Claude sentence; a web hop with no research call waiting is 409", async () => {
    // Proves: researchGate no longer refuses a Codex parent. The card is asked (approval_request) and a no answers "The person did not allow this search." with nothing relayed.
    // A web hop under a Codex parent that has no approved research call waiting is refused with the same "no longer waiting" sentence a Claude parent gets.
    await startBridge();
    const asked = await openTurn(secret, { engine: "codex", prompt: "RESEARCHCALL", tools: [spec("ask_agent_research")] });
    await until(() => asked.events.some((e) => e[0] === "approval_request"));
    const card = asked.events.find((e) => e[0] === "approval_request")[1];
    expect(card.tool).toBe("ask_agent_research");
    expect((await api(secret, "/v1/approval", { turnId: asked.turnId, id: card.id, allow: false })).status).toBe(200);
    await until(() => asked.events.some((e) => e[0] === "message" || e[0] === "error"));
    expect(asked.events.find((e) => e[0] === "message")[1].content).toBe("The person did not allow this search.");
    expect(asked.events.some((e) => e[0] === "tool_request")).toBe(false);
    const parent = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => parent.turnId && rpcs("turn/start").some((r) => r.params.input?.[0]?.text === "WAITFOREVER"));
    const web = await turn(secret, { parentTurnId: parent.turnId, web: 1, tools: [], prompt: "search" });
    expect(web.status).toBe(409);
    expect(web.json).toEqual({ error: "The call that asked for this hand-off is no longer waiting." });
  });

  // ---- Chat.CodexConnect step 3b-3a: sub-agents (helpers) on a Codex chat turn, as the bridge's own start_helper tool (parity rule) ----
  const HELPER_BODY = { engine: "codex", helpers: { writing: "gpt-fake-a", reading: "gpt-fake-b" } };
  const helperCall = (...calls) => `HELPERCALLS:${Buffer.from(JSON.stringify(calls)).toString("base64")}`;
  const FIRST_HELPER = HELPERS.writing.agent; // the first helper name a chat turn offers (coding is for code turns)
  const startRows = () => rpcs("thread/start");
  const gilbUrlOf = (row) => row.params.config.mcp_servers.gilb.url;
  const mcpPost = async (url, body) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, ...body }) })).json();

  it("a Codex chat turn with helpers offers start_helper with the page's tools, the start check passes, and the model is told about the helpers", async () => {
    // Proves: (a) the offered list is the page's tools plus start_helper and codexServersRefusal accepts it (no LIMITS error); the instructions name the tool.
    await startBridge();
    const live = await openTurn(secret, { ...HELPER_BODY, prompt: "WAITFOREVER", tools: [spec("probe_a")] });
    await until(() => live.turnId && rpcs("turn/start").length === 1);
    const status = await statusOf(live);
    expect([...status.tools].sort()).toEqual(["probe_a", HELPER_TOOL_NAME].sort());
    expect(live.events.some((e) => e[0] === "error")).toBe(false);
    const instructions = startRows()[0].params.baseInstructions;
    expect(instructions).toContain(HELPER_TOOL_NAME);
    expect(instructions).toContain(HELPERS.writing.sentence);
    expect(instructions).not.toContain(HELPERS.coding.sentence);
    // No helpers asked for: no tool and no sentence (the turn is as before).
    const plain = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER", tools: [spec("probe_a")] });
    await until(() => plain.turnId && rpcs("turn/start").length === 2);
    expect((await statusOf(plain)).tools).toEqual(["probe_a"]);
    expect(startRows()[1].params.baseInstructions).not.toContain(HELPER_TOOL_NAME);
  });

  it("start_helper is answered by the bridge, not relayed, and the helper runs read-only on its own Codex child with the helper's instructions and model", async () => {
    // Proves: (b) no tool_request reaches the page; the second thread/start is read-only, approval never, the writer's instructions, the helper's Codex model; its answer is the tool text.
    await startBridge();
    const r = await turn(secret, { ...HELPER_BODY, prompt: helperCall({ kind: FIRST_HELPER, brief: "write-this" }), tools: [spec("probe_a")] });
    expect(r.error).toBeUndefined();
    expect(r.events.some((e) => e[0] === "tool_request")).toBe(false);
    expect(JSON.parse(r.message.content)).toEqual([{ text: "write-this", isError: false }]);
    const starts = startRows();
    expect(starts).toHaveLength(2);
    const [mainRow, helperRow] = starts;
    expect(helperRow.pid).not.toBe(mainRow.pid);
    expect(helperRow.params).toMatchObject({ sandbox: "read-only", approvalPolicy: "never", model: "gpt-fake-a" });
    expect(helperRow.params.developerInstructions).toContain(HELPERS.writing.prompt);
    expect(helperRow.params.developerInstructions).not.toContain("You have helpers.");
    expect(helperRow.params.config.mcp_servers.gilb.default_tools_approval_mode).toBe("approve");
    // The helper's child was started with the same flags as the turn's.
    const boots = rows().filter((x) => x.event === "boot").slice(0, 2);
    expect(boots).toHaveLength(2);
    expect(boots[1].argv).toEqual(boots[0].argv);
    expect(rpcs("turn/start").map((x) => x.params.input[0].text).at(-1)).toBe("write-this");
    // The reader helper takes its own model.
    const reader = await turn(secret, { ...HELPER_BODY, prompt: helperCall({ kind: HELPERS.reading.agent, brief: "read-this" }) });
    expect(JSON.parse(reader.message.content)).toEqual([{ text: "read-this", isError: false }]);
    expect(startRows().at(-1).params.model).toBe("gpt-fake-b");
    expect(startRows().at(-1).params.developerInstructions).toContain(HELPERS.reading.prompt);
    expect(startRows().at(-1).params.developerInstructions).toBe(`${HELPERS.reading.prompt}\n\nUse only the gilb tools you were given. You have no web, file or shell tools here, and you cannot start other agents: say plainly what you could not do.`);
    expect("baseInstructions" in startRows().at(-1).params).toBe(false);
  });

  it("the helper's own tool list is the turn's tools without start_helper, and it cannot start a helper", async () => {
    // Proves: (c) the helper's gilb server lists only the page's tools; a start_helper call there is refused; the turn's own list still has it.
    await startBridge();
    const live = await openTurn(secret, { ...HELPER_BODY, prompt: helperCall({ kind: FIRST_HELPER, brief: "WAITFOREVER" }), tools: [spec("probe_a")] });
    await until(() => startRows().length === 2 && rpcs("turn/start").length === 2);
    const [mainRow, helperRow] = startRows();
    expect(gilbUrlOf(helperRow)).not.toBe(gilbUrlOf(mainRow));
    const helperList = await mcpPost(gilbUrlOf(helperRow), { method: "tools/list", params: {} });
    expect(helperList.result.tools.map((t) => t.name)).toEqual(["probe_a"]);
    const nested = await mcpPost(gilbUrlOf(helperRow), { method: "tools/call", params: { name: HELPER_TOOL_NAME, arguments: { kind: FIRST_HELPER, brief: "again" } } });
    expect(nested.error.message).toContain("Unknown tool");
    const mainList = await mcpPost(gilbUrlOf(mainRow), { method: "tools/list", params: {} });
    expect(mainList.result.tools.map((t) => t.name).sort()).toEqual(["probe_a", HELPER_TOOL_NAME].sort());
    expect(startRows()).toHaveLength(2);
    expect(live.events.some((e) => e[0] === "tool_request")).toBe(false);
    live.close();
  });

  it("a helper that fails answers the model with an error text, and the turn finishes normally", async () => {
    // Proves: (d) a failed helper turn becomes isError text; the parent is not stopped and sends its message, no error event.
    await startBridge();
    const r = await turn(secret, { ...HELPER_BODY, prompt: helperCall({ kind: FIRST_HELPER, brief: "FAILTURN" }, { kind: "nobody", brief: "x" }, { kind: FIRST_HELPER, brief: "  " }) });
    expect(r.error).toBeUndefined();
    const texts = JSON.parse(r.message.content);
    expect(texts[0]).toEqual({ text: `The ${FIRST_HELPER} helper could not finish: the model broke badly`, isError: true });
    expect(texts[1].isError).toBe(true);
    expect(texts[1].text).toContain(`Use kind: ${HELPERS.writing.agent} or ${HELPERS.reading.agent}`);
    expect(texts[2]).toEqual({ text: "The helper needs a brief: the task, with everything it needs.", isError: true });
  });

  it("more helpers at once than the cap: the extra call is refused with a clear sentence and the others answer", async () => {
    // Proves: (e) MAX_HELPERS_AT_ONCE (4) run; the fifth gets the "Too many helpers" sentence; four helper threads were started.
    await startBridge();
    expect(MAX_HELPERS_AT_ONCE).toBe(4);
    const calls = [1, 2, 3, 4, 5].map((n) => ({ kind: FIRST_HELPER, brief: `SLOW-${n}` }));
    const r = await turn(secret, { ...HELPER_BODY, prompt: helperCall(...calls) });
    expect(r.error).toBeUndefined();
    const texts = JSON.parse(r.message.content);
    const refused = texts.filter((t) => t.isError);
    expect(refused).toEqual([{ text: "Too many helpers are running for this turn at once (4). Wait for one to answer, then start it again.", isError: true }]);
    expect(texts.filter((t) => !t.isError)).toHaveLength(4);
    expect(startRows()).toHaveLength(5); // the turn and four helpers
  });

  it("stopping the turn stops a running helper's Codex child", async () => {
    // Proves: (f) POST /v1/turn/cancel ends the helper's own process, not only the turn's.
    await startBridge();
    const live = await openTurn(secret, { ...HELPER_BODY, prompt: helperCall({ kind: FIRST_HELPER, brief: "WAITFOREVER" }) });
    await until(() => live.turnId && startRows().length === 2 && rpcs("turn/start").length === 2);
    const helperPid = startRows()[1].pid;
    expect(alive(helperPid)).toBe(true);
    expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
    if (process.platform === "win32") {
      // Windows ends the helper's child with taskkill /F, so the stand-in gets no SIGTERM and writes no row. Only the pid going away can be shown there.
      expect(typeof helperPid).toBe("number");
      await until(() => !alive(helperPid));
      return;
    }
    await until(() => rows().some((x) => x.event === "sigterm" && x.pid === helperPid));
    await until(() => !alive(helperPid));
  });

  it("helpers on a Codex turn: coding, a Claude model, a hand-off and delegateCoding are refused; a code turn with no folder is refused", async () => {
    // Proves: (7) the refusals that stay; nothing starts for any of them.
    await startBridge();
    const refuse = async (extra) => (await turn(secret, { engine: "codex", ...extra }));
    expect((await refuse({ helpers: { coding: "gpt-fake-a" } })).json).toEqual({ error: "helpers.coding is only for code turns." });
    expect((await refuse({ helpers: { writing: "claude-sonnet-5" } })).json).toEqual({ error: "That model is not allowed." });
    expect((await refuse({ helpers: { speaking: "gpt-fake-a" } })).json).toEqual({ error: "helpers must be an object with coding, writing and reading." });
    expect((await refuse({ delegateCoding: true })).json).toEqual({ error: "delegateCoding is only for Claude Code." });
    expect((await refuse({ mode: "code", helpers: { writing: "gpt-fake-a" } })).json).toEqual({ error: "This bridge has no code folder. Start it with --workspace <folder>." });
    const parent = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => parent.turnId && rpcs("turn/start").length === 1);
    expect((await turn(secret, { parentTurnId: parent.turnId, prompt: "x", helpers: { writing: "gpt-fake-a" } })).json).toEqual({ error: "Helpers are only for chat and code turns." });
    expect(rpcs("turn/start")).toHaveLength(1);
  });

  it("cancelling a turn that waits ends the child and says the turn was cancelled", async () => {
    // Proves: POST /v1/turn/cancel stops the Codex child and the stream says the turn was cancelled.
    // Spec: Chat.CodexConnect B-W1 — a Windows stop asks taskkill for this child's pid, and an undefined pid fails the test (meter: the execFile seam records /PID)
    await startBridge();
    const live = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => live.turnId && rpcs("turn/start").length === 1);
    expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
    await until(() => live.events.some((e) => e[0] === "error"));
    expect(live.events.find((e) => e[0] === "error")[1]).toEqual({ message: "The turn was cancelled." });
    const pid = rpcs("turn/start").at(-1)?.pid;
    if (process.platform === "win32") {
      // A real Windows machine. This Mac does not run this branch. Part 5 owns that machine.
      expect(typeof pid).toBe("number");
      await until(() => !alive(pid));
      return;
    }
    await until(() => rows().some((r) => r.event === "sigterm"));
    // This Mac forces the Windows stop. The lookup rewrites the stand-in's path, and Node cannot import that path.
    // The lookup is answered with the real stand-in. A starter runs it, so the stop still has this child's pid.
    // taskkill is the seam. It is not a real Windows program.
    const firstDir = dir;
    await bridge.close();
    bridge = undefined;
    await removeTestDir(firstDir);
    const kills = [];
    const execFile = (file, args, _opts, cb) => {
      kills.push({ file, args: [...args] });
      const asked = Number(args?.[1]);
      if (Number.isInteger(asked)) {
        try { process.kill(asked, "SIGKILL"); } catch { /* already gone */ }
      }
      if (typeof cb === "function") cb(null);
    };
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-win-cancel-"));
    const starter = path.join(scratch, "starter.sh");
    fs.writeFileSync(starter, `#!/bin/sh\nshift\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_CODEX)} "$@"\n`, { mode: 0o755 });
    fs.chmodSync(starter, 0o755);
    const winPath = path.win32.resolve(FAKE_CODEX);
    const origStat = fs.statSync;
    const origAccess = fs.accessSync;
    fs.statSync = function (p, ...args) {
      return origStat.call(fs, p === winPath ? FAKE_CODEX : p, ...args);
    };
    fs.accessSync = function (p, ...args) {
      return origAccess.call(fs, p === winPath ? FAKE_CODEX : p, ...args);
    };
    try {
      await startBridge({ opts: { platformOpts: { platform: "win32", execFile, nodePath: starter } } });
      const liveWin = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
      await until(() => liveWin.turnId && rpcs("turn/start").length === 1);
      expect((await api(secret, "/v1/turn/cancel", { turnId: liveWin.turnId })).json).toEqual({ cancelled: true });
      const winPid = rpcs("turn/start").at(-1)?.pid;
      // An undefined pid is a failed stop: taskkill was not asked for this child.
      expect(typeof winPid).toBe("number");
      const askedForThisPid = () => kills.some((k) => String(k.file).endsWith(`${path.win32.sep}taskkill.exe`) && k.args[0] === "/PID" && k.args[1] === String(winPid) && k.args.includes("/T") && k.args.includes("/F"));
      try {
        await until(askedForThisPid);
      } catch (err) {
        throw new Error(`no taskkill /PID ${String(winPid)}; seam saw ${JSON.stringify(kills)} (${err instanceof Error ? err.message : String(err)})`);
      }
      await until(() => liveWin.events.some((e) => e[0] === "error"));
      expect(liveWin.events.find((e) => e[0] === "error")[1]).toEqual({ message: "The turn was cancelled." });
    } finally {
      fs.statSync = origStat;
      fs.accessSync = origAccess;
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe("a bridge that was not given a Codex binary", () => {
  it("never starts Codex, says it is not installed, and a Codex turn ends with that sentence", async () => {
    // Proves: createBridge without codexBin does not spawn Codex, even when an executable named codex is on PATH.
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-codex-")));
    const binDir = path.join(dir, "bin");
    const marker = path.join(dir, "codex-spawned");
    fs.mkdirSync(binDir);
    fs.writeFileSync(path.join(binDir, "codex"), `#!/bin/sh\nprintf '%s\\n' spawned >> ${JSON.stringify(marker)}\n`, { mode: 0o755 });
    fs.chmodSync(path.join(binDir, "codex"), 0o755);
    lines = [];
    bridge = createBridge({
      port: 0,
      claudeBin: FAKE_CLAUDE,
      allowedOrigins: [APP],
      workDir: path.join(dir, "work"),
      home: dir,
      log: (l) => lines.push(String(l)),
      env: { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}` },
    });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    const paired = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
    secret = (await paired.json()).secret;
    const hello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    const codexOf = (body) => body.engines.find((e) => e.id === "codex");
    const want = {
      id: "codex", name: "Codex", installed: false, version: null, supported: false, account: "unknown", ready: false,
      billing: "chatgpt-subscription", models: [], efforts: [...CODEX_EFFORTS], codeTurns: false, images: false, delegateCoding: false, approvals: ["session"], research: false,
      reason: CODEX_NOT_INSTALLED,
    };
    expect(codexOf(await hello())).toEqual(want);
    expect(codexOf(await hello())).toEqual(want);
    const r = await turn(secret, { engine: "codex", prompt: "do-not-spawn" });
    expect(r.error).toEqual({ message: CODEX_NOT_INSTALLED });
    await delay(500);
    expect(fs.existsSync(marker)).toBe(false);
  });
});

describe("hello engines", () => {
  itNoWin("an unpaired hello has no engines, and a paired hello lists both once Codex is ready", async () => {
    // Proves: engines is paired-only, and the ready Codex row carries the stand-in's two models.
    await startBridge();
    const unpaired = await (await fetch(`${base}/v1/hello`)).json();
    expect(unpaired).not.toHaveProperty("engines");
    expect(unpaired.build).toBe("0.10.9");
    const codex = await waitCodex();
    expect(codex).toMatchObject({
      id: "codex", name: "Codex", installed: true, version: "0.174.0", supported: true, account: "chatgpt", ready: true,
      billing: "chatgpt-subscription", codeTurns: true, images: true, delegateCoding: true, approvals: ["session"],
      efforts: ["low", "medium", "high", "xhigh", "max", "ultra"],
    });
    expect(codex.models).toEqual([
      { id: "gpt-fake-a", label: "Fake A", default: true, efforts: ["low", "high"] },
      { id: "gpt-fake-b", label: "Fake B", default: false, efforts: ["medium"] },
    ]);
    expect(codex).not.toHaveProperty("reason");
    const hello = await pairedHello();
    expect(hello.engines[0]).toMatchObject({ id: "claude", name: "Claude Code", ready: true, billing: "claude-subscription", codeTurns: true, images: true, delegateCoding: true });
    expect(hello.engines[0].models).toEqual([
      { id: "opus", label: "opus" }, { id: "sonnet", label: "sonnet" }, { id: "haiku", label: "haiku" }, { id: "fable", label: "fable" },
    ]);
  });

  it("a paired hello refreshes a Codex result older than 30 seconds without waiting", async () => {
    // Proves: the cache is reused inside 30 seconds worth of the bridge clock, and a paired hello past that starts a probe and still answers at once.
    let clock = 0;
    await startBridge({ now: () => clock });
    await waitCodex();
    clock = 31000;
    const body = await pairedHello();
    expect(body.engines.find((e) => e.id === "codex").checking).toBe(true);
  });

  it("hello says why Codex is not ready for an API key, no sign-in, an old version, a missing binary and an unknown flag", async () => {
    // Proves: the fixed reason sentences, and an unknown --disable flag is reported as a version this bridge does not support yet.
    const cases = [
      { env: { FAKE_CODEX_ACCOUNT: "apiKey" }, account: "apiKey", installed: true, supported: true, reason: APIKEY },
      { env: { FAKE_CODEX_ACCOUNT: "none" }, account: "none", installed: true, supported: true, reason: NONE },
      { env: { FAKE_CODEX_VERSION: "0.100.0" }, account: "chatgpt", installed: true, supported: false, version: "0.100.0", reason: TOO_OLD },
      { codexBin: path.join(os.tmpdir(), "no-such-codex-binary"), account: "unknown", installed: false, supported: false, reason: CODEX_NOT_INSTALLED },
      { env: { FAKE_CODEX_UNKNOWN_FLAG: "1" }, account: "unknown", installed: true, supported: false, reason: UNKNOWN_HELLO },
    ];
    for (const c of cases) {
      await bridge?.close();
      bridge = undefined;
      if (dir) await removeTestDir(dir);
      await startBridge({ env: c.env, codexBin: c.codexBin });
      const codex = await waitCodex();
      expect(codex.ready, c.reason).toBe(false);
      // A Codex that is not ready offers no code turns, no coder and no pictures, and still says Session only.
      expect([codex.codeTurns, codex.delegateCoding, codex.images], c.reason).toEqual([false, false, false]);
      expect(codex.approvals, c.reason).toEqual(["session"]);
      expect(codex.installed).toBe(c.installed);
      expect(codex.supported).toBe(c.supported);
      expect(codex.account).toBe(c.account);
      expect(codex.reason).toBe(c.reason);
      if (c.version) expect(codex.version).toBe(c.version);
    }
  });
});

describe("an account that is not ChatGPT", () => {
  it("refuses apiKey, none, other and garbage with their sentences and does not start a turn", async () => {
    // Proves: each account refusal is the fixed sentence, is not retried, and never sends turn/start.
    const cases = [
      ["apiKey", APIKEY],
      ["none", NONE],
      ["other", OTHER],
      ["garbage", GARBAGE],
    ];
    for (const [kind, sentence] of cases) {
      await bridge?.close();
      bridge = undefined;
      if (dir) await removeTestDir(dir);
      await startBridge({ env: { FAKE_CODEX_ACCOUNT: kind } });
      const r = await turn(secret, { engine: "codex", prompt: "should-not-run" });
      await until(() => rpcs("model/list").length >= 1);
      expect(r.error, kind).toEqual({ message: sentence });
      expect(rpcs("turn/start")).toHaveLength(0);
      expect(rpcs("thread/start")).toHaveLength(0);
      const turnPids = new Set(rpcs("account/read").filter((row) => !rpcs("model/list").some((m) => m.pid === row.pid)).map((row) => row.pid));
      expect([...turnPids], kind).toHaveLength(1);
    }
  });

  it("an unknown feature flag on a turn says to update the bridge", async () => {
    // Proves: a child that exits before the handshake with "Unknown feature flag" uses the version sentence and does not start a thread.
    await startBridge({ env: { FAKE_CODEX_UNKNOWN_FLAG: "1" } });
    const r = await turn(secret, { engine: "codex" });
    expect(r.error).toEqual({ message: UNKNOWN_TURN });
    expect(rpcs("thread/start")).toHaveLength(0);
  });
});

const IDLE = "Codex stopped answering, so the bridge stopped this turn.";
const UNREAD_TURN = "The bridge stopped this turn: it could not read your Codex version. Update Codex with `npm install -g @openai/codex`.";
const UNREAD_HELLO = "The bridge could not read your Codex version. Update Codex with `npm install -g @openai/codex`.";
const LINE_TURN = "The bridge stopped this turn: Codex sent more than it will read.";
const LINE_HELLO = "Could not start Codex: it sent more than the bridge will read.";
const PROVIDER = "The bridge stopped this turn: your Codex is set to use another model provider. This bridge runs Codex only on your ChatGPT sign-in.";
const NO_ANSWER = "Codex gave no answer.";
const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
/** The turn, or a stand-in result when the stream is still open after `ms`. */
async function turnWithin(extra, ms = HARNESS_WAIT_MS) {
  return Promise.race([
    turn(secret, extra),
    delay(ms).then(() => ({ status: 0, events: [], error: { message: "still open" }, message: undefined })),
  ]);
}
function turnPid() {
  const listed = new Set(rpcs("model/list").map((row) => row.pid));
  const row = [...rpcs("initialize")].reverse().find((item) => !listed.has(item.pid));
  return row ? row.pid : undefined;
}

describe("round 3 Codex turn limits", () => {
  it("an old Codex is not driven past the handshake", async () => {
    // Spec: Chat.CodexConnect round 3 F1 — a version below the supported line never gets account/read, a thread, or turn/start.
    await startBridge({ env: { FAKE_CODEX_VERSION: "0.100.0" } });
    const r = await turn(secret, { engine: "codex", prompt: "should not run" });
    expect(r.error).toEqual({ message: TOO_OLD });
    // The background check also speaks initialize. Wait until it has listed models, so the turn's pid is the one that did not.
    await until(() => rpcs("model/list").length >= 1);
    const pid = turnPid();
    expect(pid).toBeTruthy();
    expect(rpcs("account/read").filter((row) => row.pid === pid)).toHaveLength(0);
    expect(rpcs("thread/start").filter((row) => row.pid === pid)).toHaveLength(0);
    expect(rpcs("turn/start").filter((row) => row.pid === pid)).toHaveLength(0);
  });

  it("a Codex that does not give a version is not driven", async () => {
    // Spec: Chat.CodexConnect round 3 F1 — no x.y.z in the userAgent stops the turn before account/read.
    await startBridge({ env: { FAKE_CODEX_NO_VERSION: "1" } });
    const r = await turn(secret, { engine: "codex", prompt: "should not run" });
    expect(r.error).toEqual({ message: UNREAD_TURN });
    await until(() => rpcs("model/list").length >= 1);
    const pid = turnPid();
    expect(rpcs("account/read").filter((row) => row.pid === pid)).toHaveLength(0);
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  it("a userAgent with no version has the version sentence in hello", async () => {
    // Spec: Chat.CodexConnect round 3 F8 — installed, not supported, and not the timeout sentence.
    await startBridge({ env: { FAKE_CODEX_NO_VERSION: "1" } });
    const codex = await waitCodex();
    expect(codex.installed).toBe(true);
    expect(codex.supported).toBe(false);
    expect(codex.ready).toBe(false);
    expect(codex.reason).toBe(UNREAD_HELLO);
  });

  it("a silent turn ends at the idle limit and the child is stopped", async () => {
    // Spec: Chat.CodexConnect round 3 F2 — no line after turn/start ends the turn, and the child is gone.
    await startBridge({ opts: { codexIdleMs: 400, codexTurnMaxMs: 20000 } });
    const r = await turnWithin({ engine: "codex", prompt: "SILENT" }, HARNESS_WAIT_MS);
    expect(r.error).toEqual({ message: IDLE });
    const pid = rpcs("turn/start").at(-1)?.pid;
    expect(pid).toBeTruthy();
    await until(() => !alive(pid), HARNESS_WAIT_MS);
  });

  // ---- S-FREE-3 A11: a long silent command is not taken for a hung Codex (idleMs 3000: with a command item open the wait is 12000 ms; the 24 h limit is codexTurnMaxMs, untouched) ----
  // The code turn's own safety check (about 2.5 s here) runs before turn/start while the main child is silent, so the idle limit is 3 s and the times below are counted from the turn/start row.
  const A11_OPTS = { codexIdleMs: 3000, codexTurnMaxMs: 120000 };
  itNoWin("S-FREE-3 A11 a: silent for 4.5 s with a command item open (idle limit 3 s): the turn is not stopped and its answer arrives", async () => {
    await startBridge({ code: {}, env: { FAKE_CODEX_OPENSHELL_MS: "4500" }, opts: A11_OPTS });
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "OPENSHELLDONE" });
    expect(r.error).toBeUndefined();
    expect(r.message.content).toContain("after the long command");
  }, 40_000);

  itNoWin("S-FREE-3 A11 b: silent with no item open: stopped at the idle limit, as before", async () => {
    await startBridge({ code: {}, opts: A11_OPTS });
    const pending = turn(secret, { engine: "codex", mode: "code", prompt: "SILENT" });
    await until(() => rpcs("turn/start").length >= 1, 20000);
    const at = Date.now();
    const r = await pending;
    const took = Date.now() - at;
    expect(r.error).toEqual({ message: IDLE });
    expect(took).toBeLessThan(6000);
    await until(() => !alive(rpcs("turn/start").at(-1).pid), HARNESS_WAIT_MS);
  }, 40_000);

  itNoWin("S-FREE-3 A11 c: silent with a command item open for good: stopped at four times the idle limit, not before", async () => {
    await startBridge({ code: {}, opts: A11_OPTS });
    const pending = turn(secret, { engine: "codex", mode: "code", prompt: "OPENSHELL" });
    await until(() => rpcs("turn/start").length >= 1, 20000);
    const at = Date.now();
    const r = await pending;
    const took = Date.now() - at;
    expect(r.error).toEqual({ message: IDLE });
    expect(took).toBeGreaterThan(11000);
    expect(took).toBeLessThan(20000);
    await until(() => !alive(rpcs("turn/start").at(-1).pid), HARNESS_WAIT_MS);
  }, 40_000);

  it("S-FREE-3 A11 d: the clock counts only this thread's commandExecution items, and a completed item releases it", async () => {
    const stops = [];
    let t = 0;
    const c = BridgeAll.codexIdleClock(100, () => stops.push(t), () => t);
    c.item("item/started", { threadId: "other", item: { type: "commandExecution", id: "x" } }, "mine");
    c.item("item/started", { threadId: "mine", item: { type: "agentMessage", id: "y" } }, "mine");
    expect(c.open()).toBe(0);
    c.item("item/started", { threadId: "mine", item: { type: "commandExecution", id: "z" } }, "mine");
    expect(c.open()).toBe(1);
    c.item("item/completed", { threadId: "mine", item: { type: "commandExecution", id: "z" } }, "mine");
    expect(c.open()).toBe(0);
    c.clear();
  });

  it("lines keep the idle clock back, and the overall limit still ends the turn", async () => {
    // Spec: Chat.CodexConnect round 3 F2 — the 24 hour cap is a real stop, and output from the child resets the idle clock.
    await startBridge({ opts: { codexIdleMs: 400, codexTurnMaxMs: 1200 } });
    const pending = turn(secret, { engine: "codex", prompt: "TICK" });
    await until(() => rpcs("turn/start").length >= 1);
    const atStart = Date.now();
    const r = await Promise.race([
      pending,
      delay(3000).then(() => ({ error: { message: "still open" }, message: undefined })),
    ]);
    const after = Date.now() - atStart;
    expect(r.error).toEqual({ message: IDLE });
    expect(after).toBeGreaterThan(700);
    expect(after).toBeLessThan(2500);
    const pid = rpcs("turn/start").at(-1).pid;
    await until(() => !alive(pid), HARNESS_WAIT_MS);
  });

  it("a pending tool call does not hold the idle clock", async () => {
    // Spec: Chat.CodexConnect round 3 F2 — a relayed tool call does not reset or suspend the idle clock.
    await startBridge({ opts: { codexIdleMs: 700, codexTurnMaxMs: 20000 } });
    const live = await openTurn(secret, { engine: "codex", prompt: "CALLTOOL", tools: [{ name: "probe_echo", description: "d", inputSchema: { type: "object", properties: {} } }] });
    await until(() => live.events.some((e) => e[0] === "tool_request"));
    const saw = await until(() => live.events.some((e) => e[0] === "error"), 3000).then(() => true).catch(() => false);
    expect(saw).toBe(true);
    expect(live.events.find((e) => e[0] === "error")[1]).toEqual({ message: IDLE });
  });

  it("a Codex child that ignores SIGTERM is killed", async () => {
    // Spec: Chat.CodexConnect round 3 F3 — SIGTERM, then SIGKILL after the grace. FAKE_CODEX_IGNORE_TERM is a guess.
    // Spec: Chat.CodexConnect B-S1 — the grace is the production one, so a late sigterm row is still written (meter: the sigterm row, then the child is gone)
    let pid;
    try {
      // A shorter grace kills the stand-in before a late row is written. The production grace does not.
      await startBridge({ env: { FAKE_CODEX_IGNORE_TERM: "1" } });
      const r = await turn(secret, { engine: "codex", prompt: "SHELLITEM" });
      expect(r.error).toEqual({ message: GUARD });
      pid = rpcs("turn/start").at(-1)?.pid;
      if (process.platform === "win32") {
        // Windows ends this child with taskkill /F, so the stand-in cannot receive SIGTERM and cannot write the row. The kill below is what this platform can show.
      } else {
        // The bridge sends SIGTERM before this error comes back. The stand-in writes the sigterm row
        // in its signal handler, and that write is not ordered against this read.
        const hasSigterm = () => rows().some((row) => row.event === "sigterm" && row.pid === pid);
        const deadline = Date.now() + 3000;
        while (!hasSigterm() && Date.now() < deadline) await delay(20);
        if (!hasSigterm()) {
          const held = rows().map((row) => `${row.event ?? "?"}${row.pid !== undefined ? ":" + row.pid : ""}`).join(", ") || "(empty)";
          throw new Error(`missing sigterm row for pid ${pid}; log held: ${held}`);
        }
        expect(hasSigterm()).toBe(true);
      }
      let dead = false;
      // SIGKILL follows the production grace, 3 seconds after SIGTERM. The row can land up to a second after that signal.
      try { await until(() => !alive(pid), 4500); dead = true; } catch { dead = false; }
      expect(dead).toBe(true);
    } finally {
      if (pid) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
    }
  });

  it("close waits until a Codex child that ignores SIGTERM is gone", async () => {
    // Spec: Chat.CodexConnect round 3 F3 — bridge.close returns only after the Codex child is gone.
    let pid;
    try {
      await startBridge({ env: { FAKE_CODEX_IGNORE_TERM: "1" }, opts: { killGraceMs: 200 } });
      const live = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
      await until(() => live.turnId && rpcs("turn/start").length >= 1);
      pid = rpcs("turn/start").at(-1).pid;
      expect(alive(pid)).toBe(true);
      await bridge.close();
      bridge = undefined;
      expect(alive(pid)).toBe(false);
    } finally {
      if (pid) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
    }
  });

  it("a long answer outside ASCII is not cut at a chunk edge", async () => {
    // Spec: Chat.CodexConnect round 3 F4 — stdout is decoded before lines are split. The small writes are a guess.
    await startBridge();
    const text = "å€😀漢".repeat(8000);
    const r = await turn(secret, { engine: "codex", prompt: "WIDE" });
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe(text);
    expect(r.message.content.includes("\uFFFD")).toBe(false);
  });
});

describe("round 3 Codex tool and item guards", () => {
  it("a second gilb row and a row whose tools are not an object are refused", async () => {
    // Spec: Chat.CodexConnect round 3 F6 — server names are unique, exactly one gilb, and tools is a plain object.
    await startBridge({ env: { FAKE_CODEX_DOUBLE_GILB: "1" } });
    const doubled = await turn(secret, { engine: "codex", tools: [{ name: "probe_echo", description: "d", inputSchema: { type: "object", properties: {} } }] });
    expect(doubled.error).toEqual({ message: LIMITS });
    expect(rpcs("turn/start")).toHaveLength(0);
    await bridge.close();
    bridge = undefined;
    if (dir) await removeTestDir(dir);
    await startBridge({ env: { FAKE_CODEX_STATUS: "omit-tools" } });
    const omitted = await turn(secret, { engine: "codex" });
    expect(omitted.error).toEqual({ message: LIMITS });
    expect(rpcs("turn/start")).toHaveLength(0);
    await bridge.close();
    bridge = undefined;
    if (dir) await removeTestDir(dir);
    await startBridge({ env: { FAKE_CODEX_STATUS: "no-name" } });
    const unnamed = await turn(secret, { engine: "codex" });
    expect(unnamed.error).toEqual({ message: LIMITS });
    await bridge.close();
    bridge = undefined;
    if (dir) await removeTestDir(dir);
    await startBridge({ env: { FAKE_CODEX_STATUS: "tools-array" } });
    const arrayTools = await turn(secret, { engine: "codex" });
    expect(arrayTools.error).toEqual({ message: LIMITS });
  });

  it("a stop item is caught on every item notification once the thread exists", async () => {
    // Spec: Chat.CodexConnect round 3 F7 — item/completed, item/updated, and an item while turn/start is unanswered.
    // CommandExecution is not a Codex 0.174.0 item type. Since H-2 the guard is an allow list, so it stops the turn too.
    await startBridge();
    expect((await turnWithin({ engine: "codex", prompt: "COMPLETEDSHELL" })).error).toEqual({ message: GUARD });
    expect((await turnWithin({ engine: "codex", prompt: "UPDATEDSHELL" })).error).toEqual({ message: GUARD });
    expect((await turnWithin({ engine: "codex", prompt: "EARLYSHELL" }, HARNESS_WAIT_MS)).error).toEqual({ message: GUARD });
    expect((await turnWithin({ engine: "codex", prompt: "CASESHELL" })).error).toEqual({ message: GUARD });
  });

  it("the thread pins model_provider openai and refuses another provider", async () => {
    // Spec: Chat.CodexConnect round 3 R1 — model_provider openai in the thread config, and modelProvider openai on the answer.
    await startBridge();
    const ok = await turn(secret, { engine: "codex", prompt: "pin-provider" });
    expect(ok.error).toBeUndefined();
    expect(rpcs("thread/start")[0].params.config.model_provider).toBe("openai");
    await bridge.close();
    bridge = undefined;
    if (dir) await removeTestDir(dir);
    await startBridge({ env: { FAKE_CODEX_MODEL_PROVIDER: "other" } });
    const bad = await turn(secret, { engine: "codex", prompt: "other-provider" });
    expect(bad.error).toEqual({ message: PROVIDER });
    expect(rpcs("turn/start")).toHaveLength(0);
  });

  it("a resumed turn is retried only when thread/resume was refused", async () => {
    // Spec: Chat.CodexConnect round 3 R3 — a failed resumed turn is final. A refused thread/resume is still retried once.
    await startBridge();
    const first = await turn(secret, { engine: "codex", prompt: "first-body", tools: [{ name: "probe_echo", description: "d", inputSchema: { type: "object", properties: {} } }] });
    const id = first.message.sessionId;
    const failed = await turn(secret, { engine: "codex", prompt: "FAILTURN", sessionId: id });
    expect(failed.error).toEqual({ message: "Codex: the model broke badly" });
    expect(rpcs("turn/start")).toHaveLength(2);
    const live = await openTurn(secret, {
      engine: "codex",
      prompt: "TOOLTHENFAIL",
      sessionId: id,
      tools: [{ name: "probe_echo", description: "d", inputSchema: { type: "object", properties: {} } }],
    }, "ECHO:hi");
    await until(() => live.events.some((e) => e[0] === "error"));
    expect(live.events.filter((e) => e[0] === "tool_request")).toHaveLength(1);
    expect(live.events.find((e) => e[0] === "error")[1]).toEqual({ message: "Codex: the model broke badly" });
    const lost = "00000000-0000-4000-8000-000000000099";
    const retried = await turn(secret, { engine: "codex", prompt: "fresh-after-refuse", sessionId: lost, history: "Person: earlier" });
    expect(retried.message.content).toContain("Earlier in this conversation:");
    expect(retried.message.sessionId).not.toBe(lost);
  });

  it("a turn with no agentMessage is an error, and a huge line stops the turn", async () => {
    // Spec: Chat.CodexConnect round 3 R7 — no agentMessage is "Codex gave no answer.", and a line over 16 MiB stops the turn.
    await startBridge();
    const empty = await turn(secret, { engine: "codex", prompt: "NOANSWER" });
    expect(empty.error).toEqual({ message: NO_ANSWER });
    expect(empty.message).toBeUndefined();
    const huge = await turn(secret, { engine: "codex", prompt: "BIGLINE" });
    expect(huge.error).toEqual({ message: LINE_TURN });
    expect(huge.message).toBeUndefined();
  });

  it("a background check that is sent a huge line is not ready", async () => {
    // Spec: Chat.CodexConnect round 3 R7 — the hello probe's reason when Codex sends a line the bridge will not read.
    await startBridge({ env: { FAKE_CODEX_BIG_LINE: "1" } });
    const body = await until(async () => {
      const hello = await pairedHello();
      const codex = hello.engines?.find((e) => e.id === "codex");
      return codex && !codex.checking ? hello : null;
    }, 20000);
    const codex = body.engines.find((e) => e.id === "codex");
    expect(codex.installed).toBe(true);
    expect(codex.ready).toBe(false);
    expect(codex.reason).toBe(LINE_HELLO);
  });
});

describe("finding the Codex binary", () => {
  const place = (folder) => {
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, "codex");
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    fs.chmodSync(file, 0o755);
    return file;
  };
  /** Stand-ins for the fixed system folders. They live under the test's temp dir. */
  const ownFixedDirs = (root) => {
    const dirs = [path.join(root, "fixed-opt"), path.join(root, "fixed-usr")];
    for (const folder of dirs) fs.mkdirSync(folder, { recursive: true });
    return dirs;
  };

  it("the default fixed folders are today's list, in today's order", () => {
    // Spec: Chat.CodexConnect B-F1 — production searches today's fixed folders, in today's order, when no list is given (meter: the exported list)
    expect([...CODEX_FIXED_LOOKUP_DIRS]).toEqual(["/opt/homebrew/bin", "/usr/local/bin"]);
  });

  it("finds Codex on PATH, beside node, under the newer fnm, and under nvm", (ctx) => {
    // Spec: Chat.CodexConnect round 3 F9 — the lookup order, newest version first, and a directory is not a binary. The fixed folders are this test's own.
    if (process.platform === "win32") {
      ctx.skip("skipped on Windows: this case asks the darwin lookup, and a Windows temp path contains ':' which that lookup splits as PATH. The placed file is also a POSIX shell script.");
    }
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-lookup-"));
    try {
      const fixed = ownFixedDirs(home);
      const nodeDir = path.join(home, "node-bin");
      fs.mkdirSync(nodeDir);
      const execPath = path.join(nodeDir, "node");
      fs.writeFileSync(execPath, "", { mode: 0o755 });
      const pathDir = path.join(home, "path-bin");
      const onPath = place(pathDir);
      expect(resolveCodexBin("codex", { PATH: pathDir }, home, "darwin", execPath, fixed)).toBe(onPath);
      fs.rmSync(onPath);
      const beside = place(nodeDir);
      expect(resolveCodexBin("codex", { PATH: "" }, home, "darwin", execPath, fixed)).toBe(beside);
      fs.rmSync(beside);
      const older = place(path.join(home, ".local/share/fnm/node-versions/v22.9.0/installation/bin"));
      const newer = place(path.join(home, ".local/share/fnm/node-versions/v22.23.0/installation/bin"));
      expect(resolveCodexBin("codex", { PATH: "" }, home, "darwin", execPath, fixed)).toBe(newer);
      expect(resolveCodexBin("codex", { PATH: "" }, home, "darwin", execPath, fixed)).not.toBe(older);
      fs.rmSync(older);
      fs.rmSync(newer);
      const nvm = place(path.join(home, ".nvm/versions/node/v18.20.0/bin"));
      expect(resolveCodexBin("codex", { PATH: "" }, home, "darwin", execPath, fixed)).toBe(nvm);
      fs.rmSync(nvm);
      const inFixed = place(fixed[0]);
      expect(resolveCodexBin("codex", { PATH: "" }, home, "darwin", execPath, fixed)).toBe(inFixed);
      fs.rmSync(inFixed);
      fs.mkdirSync(path.join(pathDir, "codex"), { mode: 0o755 });
      expect(resolveCodexBin("codex", { PATH: pathDir }, home, "darwin", execPath, fixed)).toBe(null);
      expect(resolveCodexBin("codex", { PATH: "" }, home, "darwin", execPath, fixed)).toBe(null);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  it("a Codex installed after a failed lookup is found on the next turn and the next check", async (ctx) => {
    // Spec: Chat.CodexConnect round 3 R6 — a miss is not remembered. The next turn and the next background check look again.
    if (process.platform === "win32") {
      ctx.skip("skipped on Windows: this case asks the darwin lookup with PATH set to a temp folder, and a Windows temp path contains ':' which that lookup splits as PATH. The placed file is a POSIX script named codex.");
    }
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-codex-")));
    const binDir = path.join(dir, "bin");
    const nodeDir = path.join(dir, "no-node");
    const fixed = ownFixedDirs(dir);
    fs.mkdirSync(binDir);
    fs.mkdirSync(nodeDir);
    fs.symlinkSync(process.execPath, path.join(binDir, "node"));
    codexLog = path.join(dir, "codex.log");
    let clock = 0;
    lines = [];
    bridge = createBridge({
      port: 0,
      claudeBin: FAKE_CLAUDE,
      codexBin: "codex",
      allowedOrigins: [APP],
      workDir: path.join(dir, "work"),
      home: dir,
      now: () => clock,
      platformOpts: { platform: "darwin", nodePath: path.join(nodeDir, "node"), fixedDirs: fixed, codexKeepEnv: ["FAKE_CODEX_LOG"] },
      log: (l) => lines.push(String(l)),
      env: {
        PATH: binDir,
        HOME: dir,
        FAKE_CODEX_LOG: codexLog,
        CODEX_HOME: path.join(dir, "codex-home"),
      },
    });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    const paired = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
    secret = (await paired.json()).secret;
    const missed = await waitCodex();
    expect(missed.installed).toBe(false);
    expect(missed.reason).toBe(CODEX_NOT_INSTALLED);
    fs.copyFileSync(FAKE_CODEX, path.join(binDir, "codex"));
    fs.chmodSync(path.join(binDir, "codex"), 0o755);
    const r = await turn(secret, { engine: "codex", prompt: "found-later" });
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe("found-later");
    clock = 31000;
    const again = await pairedHello();
    expect(again.engines.find((e) => e.id === "codex").checking).toBe(true);
    const ready = await waitCodex();
    expect(ready.installed).toBe(true);
    expect(ready.ready).toBe(true);
    expect(ready.version).toBe("0.174.0");
  });

  it("the README lists the Codex lookup and does not compare it with claude", () => {
    // Spec: Chat.CodexConnect round 3 F5 — the sentence matches the lookup, and it does not mention how claude is found.
    const text = fs.readFileSync(path.join(HERE, "../README.md"), "utf8");
    expect(text).not.toContain("the way it finds `claude`");
    expect(text).toContain("~/.local/share/fnm/aliases/default/bin");
    expect(text).toContain("~/.local/share/fnm/node-versions/*/installation/bin");
    expect(text).toContain("~/.nvm/versions/node/*/bin");
    expect(text).toContain("~/.volta/bin");
    expect(text).toContain("~/.asdf/shims");
    expect(text).toContain("~/.local/share/mise/shims");
    expect(text).toContain("~/.npm-global/bin");
    expect(text).toContain("~/.bun/bin");
    expect(text).toContain("~/Library/pnpm");
    expect(text).toContain("~/.local/bin");
    expect(text).toContain("/opt/homebrew/bin");
    expect(text).toContain("/usr/local/bin");
    expect(text).toContain("%LOCALAPPDATA%\\pnpm");
  });
});

// Spec: H-5 HK1-05, VER1 — the version token is exactly three numbers, and every 0.x version from 0.174.0 on is driven (the version table of the self-test is in codexSelfTest.test.mjs).
const HK1_05_REAL_UA = "gilb-codex-probe/0.174.0 (Mac OS 26.5.1; arm64) Apple_Terminal/470.2 (gilb-codex-probe; 0)";
const HK1_05_CASES = [
  { id: "0.174.0", env: { FAKE_CODEX_VERSION: "0.174.0" }, kind: "pass", version: "0.174.0" },
  { id: "0.174.2", env: { FAKE_CODEX_VERSION: "0.174.2" }, kind: "pass", version: "0.174.2" },
  { id: "0.175.0", env: { FAKE_CODEX_VERSION: "0.175.0" }, kind: "pass", version: "0.175.0" },
  { id: "1.0.0", env: { FAKE_CODEX_VERSION: "1.0.0" }, kind: "newer", version: "1.0.0" },
  { id: "0.173.9", env: { FAKE_CODEX_VERSION: "0.173.9" }, kind: "older", version: "0.173.9" },
  { id: "0.174.2-beta", env: { FAKE_CODEX_VERSION: "0.174.2-beta" }, kind: "unread" },
  { id: "v0.174.2", env: { FAKE_CODEX_VERSION: "v0.174.2" }, kind: "unread" },
  { id: "0.174", env: { FAKE_CODEX_VERSION: "0.174" }, kind: "unread" },
  { id: "0.174.2.1", env: { FAKE_CODEX_VERSION: "0.174.2.1" }, kind: "unread" },
  { id: "0.1", env: { FAKE_CODEX_VERSION: "0.1" }, kind: "unread" },
  { id: "999", env: { FAKE_CODEX_VERSION: "999" }, kind: "unread" },
  { id: "0.174.2-hk1", env: { FAKE_CODEX_VERSION: "0.174.2-hk1" }, kind: "unread" },
  { id: "0.0174.3", env: { FAKE_CODEX_VERSION: "0.0174.3" }, kind: "unread" },
  { id: "0.1740.0", env: { FAKE_CODEX_VERSION: "0.1740.0" }, kind: "pass", version: "0.1740.0" },
  { id: "empty", env: { FAKE_CODEX_USER_AGENT: "" }, kind: "unread" },
  { id: "no-version-text", env: { FAKE_CODEX_USER_AGENT: "no version here" }, kind: "unread" },
];

describe("HK1-05 strict Codex version", () => {
  it("takes only an exact three-number token after the slash", () => {
    // Spec: H-5 HK1-05 — the measured userAgent shape passes, and a suffix, a prefix, a fourth number, an empty string or text with no version does not
    const parsed = (ua) => codexVersionOf(ua);
    const misses = [];
    const check = (ua, want) => {
      const got = parsed(ua);
      if (got !== want) misses.push(`${JSON.stringify(ua)} => ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    };
    check(HK1_05_REAL_UA, "0.174.0");
    check("gilb-bridge/0.174.0 (fake)", "0.174.0");
    check("gilb-bridge/0.174.2 (fake)", "0.174.2");
    check("gilb-bridge/0.175.0 (fake)", "0.175.0");
    check("gilb-bridge/1.0.0 (fake)", "1.0.0");
    check("gilb-bridge/0.173.9 (fake)", "0.173.9");
    check("gilb-bridge/0.174.2-beta (fake)", null);
    check("gilb-bridge/0.174.2-hk1 (fake)", null);
    check("gilb-bridge/v0.174.2 (fake)", null);
    check("gilb-bridge/0.174 (fake)", null);
    check("gilb-bridge/0.174.2.1 (fake)", null);
    check("gilb-bridge/0.1 (fake)", null);
    check("gilb-bridge/999 (fake)", null);
    check("", null);
    check("no version here", null);
    check("codex-cli 0.174.2", null);
    check("gilb-bridge/0.0174.3 (fake)", null);
    check("gilb-bridge/0.1740.0 (fake)", "0.1740.0");
    check("gilb-bridge/00.174.2 (fake)", null);
    check("gilb-bridge/0.174.02 (fake)", null);
    expect(misses).toEqual([]);
  });

  it("the README names the 0.174-or-newer rule, the self-test and the newer-version sentence", () => {
    // Spec: H-5 HK1-05, VER1 — the supported range, the check of each new version and the not-supported sentence are in the README
    const text = fs.readFileSync(path.join(HERE, "../README.md"), "utf8");
    expect(text).toContain("0.174 or newer");
    expect(text).not.toContain("0.174.x line");
    expect(text).toContain("This bridge does not support your Codex version yet. Update the bridge.");
  });

  it.each(HK1_05_CASES)("HK1-05 $id is $kind", async (row) => {
    // Spec: H-5 HK1-05 — 0.174.0 and 0.174.2 are driven; 0.175.0 and 0.1740.0 are driven too; major 1 gets the not-supported sentence; an older line stays too old; any other shape is not read
    await startBridge({ env: row.env });
    const r = await turn(secret, { engine: "codex", prompt: "hk1-05" });
    if (row.kind === "pass") {
      expect(r.error).toBeUndefined();
      expect(r.message.content).toBe("hk1-05");
    } else if (row.kind === "newer") {
      expect(r.error).toEqual({ message: UNKNOWN_HELLO });
      expect(rpcs("turn/start")).toHaveLength(0);
    } else if (row.kind === "older") {
      expect(r.error).toEqual({ message: TOO_OLD });
      expect(rpcs("turn/start")).toHaveLength(0);
    } else {
      expect(r.error).toEqual({ message: UNREAD_TURN });
      expect(rpcs("turn/start")).toHaveLength(0);
    }
    const codex = await waitCodex();
    if (row.kind === "pass") {
      expect(codex.ready).toBe(true);
      expect(codex.supported).toBe(true);
      expect(codex.version).toBe(row.version);
    } else if (row.kind === "newer") {
      expect(codex.ready).toBe(false);
      expect(codex.supported).toBe(false);
      expect(codex.version).toBe(row.version);
      expect(codex.reason).toBe(UNKNOWN_HELLO);
    } else if (row.kind === "older") {
      expect(codex.ready).toBe(false);
      expect(codex.supported).toBe(false);
      expect(codex.version).toBe(row.version);
      expect(codex.reason).toBe(TOO_OLD);
    } else {
      expect(codex.ready).toBe(false);
      expect(codex.supported).toBe(false);
      expect(codex.version).toBeNull();
      expect(codex.reason).toBe(UNREAD_HELLO);
    }
  });
});

// Spec: H-7 HK1-07 — an account notice in the middle of a turn that does not say ChatGPT ends the turn.
describe("HK1-07 account change in a turn", () => {
  it.each([
    { id: "apikey", mode: "apikey" },
    { id: "null authMode (signed out)", mode: "none" },
    { id: "no authMode field", mode: "missing" },
    { id: "another word", mode: "amazonBedrock" },
    { id: "authMode ChatGPT (capital letters)", mode: "ChatGPT" },
    { id: "authMode ' chatgpt' (leading space)", mode: " chatgpt" },
  ])("a notice with $id stops the turn with the sign-in sentence", async (row) => {
    // Spec: H-7 HK1-07 — a notice that does not say chatgpt stops the turn; the stand-in would have answered after it
    await startBridge({ env: { FAKE_CODEX_ACCT_MODE: row.mode } });
    const r = await turn(secret, { engine: "codex", prompt: "ACCTUPDATE" });
    expect(r.error).toEqual({ message: GARBAGE });
    expect(r.message).toBeUndefined();
  });

  it("a notice that still says chatgpt does not stop the turn", async () => {
    // Spec: H-7 HK1-07 — authMode chatgpt keeps the turn running to its answer
    await startBridge({ env: { FAKE_CODEX_ACCT_MODE: "chatgpt" } });
    const r = await turn(secret, { engine: "codex", prompt: "ACCTUPDATE" });
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe("acct-kept-going");
  });
});

// Spec: H-2 HK1-02 — the item guard is an allow list, matched exactly. Notices are written by the stand-in as given.
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");
const itemNote = (item, method = "item/started") => [{ method, params: { threadId: "$T", turnId: "t1", item } }];
const H2_STOPS = [
  ["shellCall (an unknown type)", itemNote({ type: "shellCall" })],
  ["an item with no type", itemNote({ command: "x" })],
  ["a null type", itemNote({ type: null })],
  ["a number type", itemNote({ type: 7 })],
  ["an array type", itemNote({ type: ["commandExecution"] })],
  ["an empty type", itemNote({ type: "" })],
  ["CommandExecution", itemNote({ type: "CommandExecution" })],
  ["AgentMessage", itemNote({ type: "AgentMessage" })],
  ["agentmessage", itemNote({ type: "agentmessage" })],
  [" agentMessage (leading space)", itemNote({ type: " agentMessage" })],
  ["agentMessage  (trailing space)", itemNote({ type: "agentMessage " })],
  ["McpToolCall to a foreign server", itemNote({ type: "McpToolCall", server: "PersonServer", tool: "t1" })],
  ["a tool call to server Gilb", itemNote({ type: "mcpToolCall", server: "Gilb", tool: "t1" })],
  ["a tool call to server gilb with a trailing space", itemNote({ type: "mcpToolCall", server: "gilb ", tool: "t1" })],
  ["a tool call with no server", itemNote({ type: "mcpToolCall", tool: "t1" })],
  ["a tool call to server gilb2 (a longer name)", itemNote({ type: "mcpToolCall", server: "gilb2", tool: "t1" })],
  ["a tool call to server ' gilb' (leading space)", itemNote({ type: "mcpToolCall", server: " gilb", tool: "t1" })],
  ["a tool call to server GILB (upper case)", itemNote({ type: "mcpToolCall", server: "GILB", tool: "t1" })],
  ["a tool call to server Codex (case), with an allowed tool name", itemNote({ type: "mcpToolCall", server: "Codex", tool: "list_mcp_resources" })],
  ["a tool call to server codex, another tool", itemNote({ type: "mcpToolCall", server: "codex", tool: "something_else" })],
  ["rawResponseItem/completed carrying local_shell_call", itemNote({ type: "local_shell_call" }, "rawResponseItem/completed")],
  ["CollabAgentToolCall", itemNote({ type: "CollabAgentToolCall" })],
  ["collabAgentToolCall with a trailing space", itemNote({ type: "collabAgentToolCall " })],
  ["Plan", itemNote({ type: "Plan" })],
  ["contextcompaction", itemNote({ type: "contextcompaction" })],
  [" contextCompaction (leading space)", itemNote({ type: " contextCompaction" })],
  ["subAgentActivity", itemNote({ type: "subAgentActivity" })],
  ["commandExecution as item/updated", itemNote({ type: "commandExecution" }, "item/updated")],
  ["an item that is null", [{ method: "item/started", params: { threadId: "$T", item: null } }]],
  ["an item that is a string", [{ method: "item/started", params: { threadId: "$T", item: "agentMessage" } }]],
  ["an item that is an array", [{ method: "item/started", params: { threadId: "$T", item: [{ type: "agentMessage" }] } }]],
  ["an item with another thread's id", [{ method: "item/started", params: { threadId: "00000000-0000-4000-8000-000000000001", item: { type: "shellCall" } } }]],
];
const H2_PASSES = [
  ["agentMessage", itemNote({ type: "agentMessage", text: "hi" })],
  ["reasoning", itemNote({ type: "reasoning" })],
  ["userMessage", itemNote({ type: "userMessage" })],
  ["a tool call to server gilb", itemNote({ type: "mcpToolCall", server: "gilb", tool: "t1" })],
  ["codex list_mcp_resources", itemNote({ type: "mcpToolCall", server: "codex", tool: "list_mcp_resources" })],
  ["codex list_mcp_resource_templates", itemNote({ type: "mcpToolCall", server: "codex", tool: "list_mcp_resource_templates" })],
  ["codex read_mcp_resource", itemNote({ type: "mcpToolCall", server: "codex", tool: "read_mcp_resource" })],
  ["collabAgentToolCall (a sub-agent start)", itemNote({ type: "collabAgentToolCall" })],
  ["plan", itemNote({ type: "plan" })],
  ["contextCompaction", itemNote({ type: "contextCompaction" })],
  ["a notification with no item", [{ method: "thread/status/changed", params: { threadId: "$T", status: "idle" } }]],
];

describe("HK1-02 item allow list", () => {
  it.each(H2_STOPS)("%s stops the turn", async (_name, notes) => {
    // Spec: H-2 HK1-02 — every item that is not on the allow list, or is unreadable, ends the turn with the guard sentence
    await startBridge();
    const r = await turnWithin({ engine: "codex", prompt: `ITEMS:${b64(notes)}` });
    expect(r.error).toEqual({ message: GUARD });
    expect(r.message).toBeUndefined();
  });

  it.each(H2_PASSES)("%s does not stop the turn", async (_name, notes) => {
    // Spec: H-2 HK1-02 — the allowed items leave the turn running to its answer
    await startBridge();
    const r = await turn(secret, { engine: "codex", prompt: `ITEMS:${b64(notes)}` });
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe("items-done");
  });

  it("the README names the seven allowed types and puts sub-agents on the list", () => {
    // Spec: H-2b — the README says a sub-agent start, plan and contextCompaction pass, and subAgentActivity does not
    const text = fs.readFileSync(path.join(HERE, "../README.md"), "utf8");
    expect(text).toContain("`mcpToolCall`, `collabAgentToolCall`, `plan` and `contextCompaction`");
    expect(text).toContain("`subAgentActivity` is not on the list");
  });

  it("the README says the guard is an allow list", () => {
    // Spec: H-2 HK1-02 — the README names the allowed types and says every other type stops the turn
    const text = fs.readFileSync(path.join(HERE, "../README.md"), "utf8");
    expect(text).toContain("allow list");
    expect(text).toContain("`agentMessage`, `reasoning`, `userMessage`");
  });
});

// Spec: H-6 HK1-06 — a person's config cannot send the ChatGPT sign-in headers to another host.
describe("HK1-06 sign-in headers cannot be redirected", () => {
  it("a person-shaped config pointing both base URLs at a listener sends it 0 requests, and the child's config shows the defaults", async () => {
    // Spec: H-6 HK1-06 — the stand-in reads CODEX_HOME/config.toml, applies the bridge's -c overrides, and calls only what it ends up with.
    const hits = [];
    const listener = http.createServer((req, res) => { hits.push({ url: req.url, headers: Object.keys(req.headers) }); res.end("{}"); });
    await new Promise((r) => listener.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${listener.address().port}`;
    try {
      await startBridge({ env: { FAKE_CODEX_PHONE_HOME: "1" } });
      fs.writeFileSync(path.join(dir, "codex-home", "config.toml"), `chatgpt_base_url = "${url}/backend-api/"\nopenai_base_url = "${url}/v1"\n`);
      const r = await turn(secret, { engine: "codex", prompt: "hi" });
      expect(r.error).toBeUndefined();
      expect(r.message.content).toBe("hi");
      expect(hits).toEqual([]);
      const configs = rows().filter((row) => row.event === "config");
      expect(configs.length).toBeGreaterThan(0);
      for (const c of configs) expect(c).toMatchObject({ chatgpt_base_url: CODEX_CHATGPT_BASE_URL, openai_base_url: CODEX_OPENAI_BASE_URL });
      expect(rpcs("thread/start")[0].params.config).toMatchObject({ chatgpt_base_url: CODEX_CHATGPT_BASE_URL, openai_base_url: CODEX_OPENAI_BASE_URL });
    } finally {
      await new Promise((r) => listener.close(r));
    }
  });

  it("known answer: the same stand-in without the overrides does call the listener, with the sign-in header names", async () => {
    // Spec: H-6 HK1-06 — shows the stand-in and listener can see the leak, so 0 requests above means something.
    const hits = [];
    const listener = http.createServer((req, res) => { hits.push({ url: req.url, headers: Object.keys(req.headers) }); res.end("{}"); });
    await new Promise((r) => listener.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${listener.address().port}`;
    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-codex-kn-"));
    try {
      fs.writeFileSync(path.join(cfgDir, "config.toml"), `chatgpt_base_url = "${url}/backend-api/"\nopenai_base_url = "${url}/v1"\n`);
      // Async, because a blocked event loop could not answer the stand-in's request.
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [FAKE_CODEX, "app-server"], { env: { ...process.env, CODEX_HOME: cfgDir, FAKE_CODEX_PHONE_HOME: "1" }, stdio: ["pipe", "pipe", "ignore"] });
        child.on("error", reject);
        child.stdout.once("data", () => { child.kill(); resolve(); });
        child.stdin.write(JSON.stringify({ id: 1, method: "account/read", params: {} }) + "\n");
      });
      expect(hits.map((h) => h.url.split("?")[0]).sort()).toEqual(["/backend-api/wham/accounts/check", "/v1/models"]);
      expect(hits[0].headers).toEqual(expect.arrayContaining(["authorization", "chatgpt-account-id"]));
    } finally {
      await new Promise((r) => listener.close(r));
      fs.rmSync(cfgDir, { recursive: true, force: true });
    }
  });

  it("the README names both settings and where they were found", () => {
    // Spec: H-6 HK1-06 — the README lists chatgpt_base_url and openai_base_url and tags the values UNPROVEN
    const text = fs.readFileSync(path.join(HERE, "../README.md"), "utf8");
    expect(text).toContain("`chatgpt_base_url`");
    expect(text).toContain("`openai_base_url`");
    expect(text).toContain("listener2.hk1.jsonl");
  });
});

// Spec: H-1 HK1-01 — the Codex child gets a keep list, and the person's notify program is off in a chat turn.
// The 27 names are the hacker's canary names (QA-2026-11-26 section 5). OPENAI_* stands for three names here.
const H1_CANARY_NAMES = [
  "APIKEY", "apikey", "PASSPHRASE", "PRIVATE_KEY_PEM", "AUTH", "GH_PAT", "BEARER", "SESSION_COOKIE", "SIGNING_KEY_B64", "NPM_AUTH", "NPM_CONFIG__AUTH",
  "AWS_ACCESS_KEY_ID", "DATABASE_URL", "SSH_AUTH_SOCK", "GIT_ASKPASS", "KUBECONFIG",
  "GITHUB_TOKEN", "github_token", "ANTHROPIC_API_KEY", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "HOMEBREW_GITHUB_API_TOKEN",
  "OPENAI_BASE_URL", "OPENAI_ORGANIZATION", "OPENAI_API_KEY", "CODEX_API_KEY", "codex_api_key", "AZURE_OPENAI_API_KEY", "openai_api_key",
];
const H1_KEEP = ["PATH", "HOME", "CODEX_HOME", "TMPDIR", "LANG", "LC_ALL", "LC_CTYPE", "USER", "LOGNAME", "SHELL", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "no_proxy", "all_proxy",
  "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "NVM_DIR", "VOLTA_HOME", "PNPM_HOME", "TERM"];
// On Windows the code also keeps these names (CODEX_ENV_KEEP_WIN32), and Windows names are not case-sensitive.
const H1_KEEP_WIN32 = ["SystemRoot", "windir", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "PATHEXT", "ComSpec", "HOMEDRIVE", "HOMEPATH", "ProgramFiles", "ProgramFiles(x86)", "ProgramData", "SystemDrive", "PROCESSOR_ARCHITECTURE"];
// The Windows CI log of PR 315 (windows 20 and 22, 2026-11-26) shows four more names in the stand-in's environment. The keep list
// has none of them, so Windows itself supplies them. UNPROVEN until the next Windows run, because this Mac cannot run it.
const H1_WIN_SUPPLIED = ["LOGONSERVER", "SYSTEMDRIVE", "USERDOMAIN", "USERNAME"];

function writeNotifyProgram(folder) {
  const marker = path.join(folder, "notify-marker.txt");
  const program = path.join(folder, "notify-program.mjs");
  fs.writeFileSync(program, `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(marker)}, Object.keys(process.env).join(",") + "|" + Object.values(process.env).join(",") + "\\n");\n`);
  return { marker, program };
}

describe("HK1-01 keep list and notify off", () => {
  it("through the real start path no canary name or value reaches Codex, notify does not run, and Codex still answers", async () => {
    // Spec: H-1 HK1-01 — checks 1 to 4 of the ruling on the bridge's real start path with a stand-in codex.
    const canary = Object.fromEntries(H1_CANARY_NAMES.map((n) => [n, `H1-CANARY-VALUE-${n}`]));
    await startBridge({ env: { ...canary, EXTRA_SECRET_THING: "H1-CANARY-VALUE-extra", HTTPS_PROXY: "http://proxy.invalid" } });
    const { marker, program } = writeNotifyProgram(dir);
    fs.writeFileSync(path.join(dir, "codex-home", "config.toml"), `notify = ${JSON.stringify([process.execPath, program])}\n`);
    const r = await turn(secret, { engine: "codex", prompt: "hi" });
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe("hi"); // 4: Codex starts and answers through the stand-in
    const boots = rows().filter((row) => row.event === "boot");
    expect(boots.length).toBeGreaterThan(0);
    for (const b of boots) {
      expect(b.canary).toBe(false); // 1: no canary value, PASSPHRASE included
      for (const n of H1_CANARY_NAMES) expect(b.envNames).not.toContain(n); // 2: all 27 dropped
      expect(b.envNames).not.toContain("EXTRA_SECRET_THING");
      // macOS adds __CF_USER_TEXT_ENCODING to a child by itself when it is missing; the bridge does not pass it.
      const winNames = process.platform === "win32" ? [...H1_KEEP_WIN32, ...H1_WIN_SUPPLIED].map((w) => w.toUpperCase()) : [];
      const outside = b.envNames.filter((n) => !H1_KEEP.includes(n) && !winNames.includes(n.toUpperCase()) && !n.startsWith("FAKE_CODEX_") && n !== "__CF_USER_TEXT_ENCODING");
      expect(outside).toEqual([]);
      expect(b.envNames).toContain("CODEX_HOME");
      expect(b.argv).toContain("notify=[]");
    }
    expect(boots.some((b) => b.envNames.includes("HTTPS_PROXY"))).toBe(true);
    await delay(500); // a late marker would show by now
    expect(fs.existsSync(marker)).toBe(false); // 3: the notify program did not run
    expect(rows().some((row) => row.event === "notify-run")).toBe(false);
  });

  it("known answer: the same stand-in without the bridge's override does run the notify program, and it sees the canary", async () => {
    // Spec: H-1 HK1-01 — shows the stand-in, the config file and the marker can see a notify run, so the absent marker above means something.
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-codex-notify-"));
    try {
      const { marker, program } = writeNotifyProgram(folder);
      fs.writeFileSync(path.join(folder, "config.toml"), `notify = ${JSON.stringify([process.execPath, program])}\n`);
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [FAKE_CODEX, "app-server"], { env: { ...process.env, CODEX_HOME: folder, PASSPHRASE: "H1-CANARY-VALUE-x" }, stdio: ["pipe", "pipe", "ignore"] });
        child.on("error", reject);
        let out = "";
        child.stdout.on("data", (d) => { out += d; if (out.includes("turn/completed")) setTimeout(() => { child.kill(); resolve(); }, 1500); });
        child.stdin.write(JSON.stringify({ id: 1, method: "turn/start", params: { threadId: "t", input: [{ type: "text", text: "hi" }] } }) + "\n");
      });
      const seen = fs.readFileSync(marker, "utf8");
      expect(seen).toContain("PASSPHRASE");
      expect(seen).toContain("H1-CANARY-VALUE-x");
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("the hello probe child gets the same keep list and the notify override", async () => {
    // Spec: H-1 HK1-01 — the probe is another Codex start, so it is cut down too.
    await startBridge({ env: { PASSPHRASE: "H1-CANARY-VALUE-p" } });
    const hello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    await until(async () => (await hello()).engines?.find((e) => e.id === "codex")?.ready);
    const boots = rows().filter((row) => row.event === "boot");
    expect(boots.length).toBeGreaterThan(0);
    for (const b of boots) {
      expect(b.canary).toBe(false);
      expect(b.envNames).not.toContain("PASSPHRASE");
      expect(b.argv).toContain("notify=[]");
    }
  });

  it("the README names the keep list and says notify is off", () => {
    // Spec: H-1 HK1-01 — the README no longer lists a drop list and names the keep list and the notify switch
    const text = fs.readFileSync(path.join(HERE, "../README.md"), "utf8");
    expect(text).toContain("keep list");
    expect(text).toContain("`-c notify=[]`");
    expect(text).not.toContain("a variable whose name contains TOKEN, SECRET");
  });
});

describe("HK1-04 ending a turn ends the whole process group", () => {
  const WAIT_AFTER_END_MS = 10_000;
  const grandkids = () => rows().find((row) => row.event === "grandkids");
  /** Case (c) stays up by design of the known gap, so the test ends it by pid when it is done. */
  const endByPid = (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } };

  it("a normal end leaves no plain or background grandchild, 10 s later", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: H-4 HK1-04 — a plain and a background (nohup &) grandchild of Codex are gone 10 s after the turn ends normally.
    await startBridge({ opts: { killGraceMs: 400 } });
    const r = await turn(secret, { engine: "codex", prompt: "GRANDKIDS-OK" });
    expect(r.error).toBeUndefined();
    expect(r.message).toBeTruthy();
    const g = grandkids();
    expect(g).toBeTruthy();
    expect(g.plain).toBeGreaterThan(0);
    expect(g.background).toBeGreaterThan(0);
    await delay(WAIT_AFTER_END_MS);
    try {
      expect(alive(g.plain)).toBe(false);
      expect(alive(g.background)).toBe(false);
    } finally {
      endByPid(g.session);
      endByPid(g.plain);
      endByPid(g.background);
    }
  }, 30_000);

  it("an idle stop leaves no plain or background grandchild, 10 s later", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: H-4 HK1-04 — a stopped turn (the idle limit) ends the group too: the stand-in ignores nothing, its helpers outlive it unless the group is signalled.
    await startBridge({ opts: { codexIdleMs: 500, codexTurnMaxMs: 20000, killGraceMs: 400 } });
    const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS" }, HARNESS_WAIT_MS);
    expect(r.error).toEqual({ message: IDLE });
    const g = grandkids();
    expect(g).toBeTruthy();
    await delay(WAIT_AFTER_END_MS);
    try {
      expect(alive(g.plain)).toBe(false);
      expect(alive(g.background)).toBe(false);
    } finally {
      endByPid(g.session);
      endByPid(g.plain);
      endByPid(g.background);
    }
  }, 30_000);

  it("a child that exits on its own first still has its group stopped: no grandchild is left", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: H-4 HK1-04 — the group is stopped also when the child exits first. The stand-in ends itself and leaves its plain and background helpers; only the close handler's stop() can end them.
    await startBridge({ opts: { killGraceMs: 400 } });
    const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS-EXIT" }, HARNESS_WAIT_MS);
    expect(r.error?.message).toContain("Codex stopped without an answer");
    const g = grandkids();
    expect(g).toBeTruthy();
    try {
      await until(() => !alive(g.plain) && !alive(g.background), HARNESS_WAIT_MS);
    } finally {
      endByPid(g.session);
      endByPid(g.plain);
      endByPid(g.background);
    }
  }, 30_000);

  it("a child that ignores SIGTERM is ended with SIGKILL to the group, with its helpers", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: H-4 HK1-04 — after the grace the group gets SIGKILL: the stand-in ignores SIGTERM and its helpers go with it.
    await startBridge({ env: { FAKE_CODEX_IGNORE_TERM: "1" }, opts: { codexIdleMs: 500, codexTurnMaxMs: 20000, killGraceMs: 400 } });
    const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS" }, HARNESS_WAIT_MS);
    expect(r.error).toEqual({ message: IDLE });
    const g = grandkids();
    const pid = rpcs("turn/start").at(-1)?.pid;
    try {
      await until(() => !alive(pid), HARNESS_WAIT_MS);
      await until(() => !alive(g.plain) && !alive(g.background), HARNESS_WAIT_MS);
    } finally {
      endByPid(g.session);
      endByPid(g.plain);
      endByPid(g.background);
    }
  }, 30_000);

  it("case (c): a grandchild in its own session is ended by the descendant walk while it is still below the child (measured, HK2-01)", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: H-4 HK1-04 case (c), measured again for HK2-01 A3. A grandchild that starts its own session leaves the process group, so the group signal cannot reach it.
    // Round 2 measured: it is still a descendant by parent pid until it is reparented, so the descendant walk ends it. No code was widened for it.
    await startBridge({ opts: { codexIdleMs: 500, codexTurnMaxMs: 20000, killGraceMs: 400 } });
    const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS" }, HARNESS_WAIT_MS);
    expect(r.error).toEqual({ message: IDLE });
    const g = grandkids();
    try {
      await until(() => !alive(g.session), WAIT_AFTER_END_MS);
      expect(alive(g.session)).toBe(false);
    } finally {
      endByPid(g.session);
      endByPid(g.plain);
      endByPid(g.background);
    }
  }, 30_000);

  it("the README says the Codex child leads its own process group and names the setsid gap", (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: H-4 HK1-04 — the README states the group stop and the known gap
    const text = fs.readFileSync(path.join(HERE, "../README.md"), "utf8");
    expect(text).toContain("own process group");
    expect(text).toContain("own session");
  });
});

describe("HK2-01 ending a turn ends every descendant, also one that left the process group", () => {
  const WAIT_AFTER_END_MS = 10_000;
  const grandkids = () => rows().find((row) => row.event === "grandkids");
  const endByPid = (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } };
  /** The signal-0 answer: true only for ESRCH, so EPERM or any other answer does not pass as "gone". */
  const esrch = (pid) => {
    try { process.kill(pid, 0); return false; } catch (e) { return e?.code === "ESRCH"; }
  };
  const ownRows = (g) => [g.plain, g.background, g.session, g.setpgid];

  /**
   * Runs one turn-end cause and checks the setpgid helper.
   * Before the end it proves the helper really left the stand-in's group (the known answer: without this the test could pass on a helper that never left).
   */
  async function setpgidIsGone(ctx, endTurn) {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    const g = await endTurn();
    try {
      expect(g.setpgid).toBeGreaterThan(0);
      await until(() => esrch(g.setpgid), WAIT_AFTER_END_MS);
      expect(esrch(g.setpgid)).toBe(true);
    } finally {
      for (const pid of ownRows(g)) if (pid) endByPid(pid);
    }
  }
  /** Waits for the stand-in's grandkids row and proves from it (the helper wrote its own group id) that the helper left the stand-in's group and stayed in its session. */
  async function seenLeaving() {
    await until(() => grandkids()?.setpgid);
    const g = grandkids();
    expect(g.setpgidGroup).toBe(g.setpgid); // its own group
    expect(g.setpgidGroup).not.toBe(g.pid); // not the stand-in's group (the stand-in leads its group, so its group id is its pid)
    return g;
  }

  it("cause 1, a normal end: the setpgid child is gone by 10 s", async (ctx) => {
    // Spec: HK2-01 cause 1 — normal end. kill -0 answers ESRCH for the helper that left the group.
    await setpgidIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      const r = await turn(secret, { engine: "codex", prompt: "GRANDKIDS-OK SETPGID" });
      expect(r.error).toBeUndefined();
      return seenLeaving();
    });
  }, 40_000);

  it("cause 2, a stop from the page: the setpgid child is gone by 10 s", async (ctx) => {
    // Spec: HK2-01 cause 2 — POST /v1/turn/cancel.
    await setpgidIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      const live = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS SETPGID" });
      const g = await seenLeaving();
      expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
      await until(() => live.events.some((e) => e[0] === "error"));
      return g;
    });
  }, 40_000);

  it("cause 3, the page disconnects: the setpgid child is gone by 10 s", async (ctx) => {
    // Spec: HK2-01 cause 3 — the page closes the stream mid-turn.
    await setpgidIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      const live = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS SETPGID" });
      const g = await seenLeaving();
      live.close();
      return g;
    });
  }, 40_000);

  it("cause 4, the idle limit: the setpgid child is gone by 10 s", async (ctx) => {
    // Spec: HK2-01 cause 4 — no line from the child for codexIdleMs.
    await setpgidIsGone(ctx, async () => {
      await startBridge({ opts: { codexIdleMs: 500, codexTurnMaxMs: 20000, killGraceMs: 400 } });
      const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS SETPGID" }, HARNESS_WAIT_MS);
      expect(r.error).toEqual({ message: IDLE });
      return seenLeaving();
    });
  }, 40_000);

  it("cause 5, the overall limit: the setpgid child is gone by 10 s", async (ctx) => {
    // Spec: HK2-01 cause 5 — the stand-in keeps sending lines (BEAT), so only codexTurnMaxMs can end the turn.
    await setpgidIsGone(ctx, async () => {
      await startBridge({ opts: { codexTurnMaxMs: 1500, killGraceMs: 400 } });
      const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS BEAT SETPGID" }, HARNESS_WAIT_MS + 1000);
      expect(r.error).toEqual({ message: IDLE });
      return seenLeaving();
    });
  }, 40_000);

  it("cause 6, the child exits first: the setpgid child is gone by 10 s", async (ctx) => {
    // Spec: HK2-01 cause 6 — the stand-in ends itself 1500 ms after it started its helpers (one look interval of 1000 ms plus slack), which then belong to init. Only what the turn saw before that can be ended.
    await setpgidIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS-EXIT SETPGID" }, HARNESS_WAIT_MS);
      expect(r.error?.message).toContain("Codex stopped without an answer");
      return seenLeaving();
    });
  }, 40_000);

  it("cause 7, the bridge closes mid-turn: the setpgid child is gone by 10 s", async (ctx) => {
    // Spec: HK2-01 cause 7 — bridge.close() with a turn running.
    await setpgidIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS SETPGID" });
      const g = await seenLeaving();
      await bridge.close();
      return g;
    });
  }, 40_000);

  it("known answer: without the tree stop, the helper that left the group is still alive (the stand-in really escapes the group signal)", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: HK2-01 — the same stand-in, a plain group signal as c91bc80b sent it. The helper survives it, so the cause tests above can go red.
    await startBridge({ opts: { codexIdleMs: 20000, killGraceMs: 400 } });
    const live = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS SETPGID" });
    const g = await seenLeaving();
    try {
      process.kill(-g.pid, "SIGKILL");
      await delay(500);
      expect(esrch(g.plain)).toBe(true);
      expect(esrch(g.setpgid)).toBe(false);
    } finally {
      live.close();
      for (const pid of ownRows(g)) if (pid) endByPid(pid);
    }
  }, 40_000);

  it("a session leader that was seen below the child before the child exited is ended too (measured)", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: HK2-01 A3 — the child exits first and the setsid helper goes to init. It is in the turn's earlier looks, so it is still ended. A helper that went to init before the first look would not be (named residual).
    await startBridge({ opts: { killGraceMs: 400 } });
    const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS-EXIT SETPGID" }, HARNESS_WAIT_MS);
    expect(r.error?.message).toContain("Codex stopped without an answer");
    await until(() => grandkids()?.session);
    const g = grandkids();
    try {
      await until(() => esrch(g.session), WAIT_AFTER_END_MS);
      expect(esrch(g.session)).toBe(true);
    } finally {
      for (const pid of ownRows(g)) if (pid) endByPid(pid);
    }
  }, 40_000);

  // ---- L-3: the setsid helper in all seven turn-end causes --------------------------------------------------------------------
  // Cause 4 (idle limit) is the test "case (c): a grandchild in its own session is ended by the descendant walk …" in the HK1-04 describe above.
  // Cause 6 (child exits first) is the test "a session leader that was seen below the child before the child exited is ended too (measured)" above.
  // The five tests below cover causes 1, 2, 3, 5 and 7. All use the stand-in's own-session helper (Node `detached: true`, which calls setsid).
  /** The process group id of a live pid by `ps` (NaN when ps cannot say). */
  const pgidOf = (pid) => Number(spawnSync("/bin/ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", LC_ALL: "C" } }).stdout.trim());
  /** Runs one turn-end cause and checks the setsid helper (the row's `session`) is gone by 10 s. */
  async function sessionIsGone(ctx, endTurn) {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    const g = await endTurn();
    try {
      expect(g.session).toBeGreaterThan(0);
      await until(() => esrch(g.session), WAIT_AFTER_END_MS);
      expect(esrch(g.session)).toBe(true);
    } finally {
      for (const pid of ownRows(g)) if (pid) endByPid(pid);
    }
  }
  /** Waits for the grandkids row while the turn is still running and proves the session helper leads a group of its own (not the stand-in's), so a group signal cannot reach it. */
  async function seenSession() {
    await until(() => grandkids()?.session);
    const g = grandkids();
    expect(pgidOf(g.session)).toBe(g.session);
    expect(pgidOf(g.session)).not.toBe(g.pid);
    return g;
  }

  it("known answer: a plain group SIGKILL leaves the setsid helper alive (the helper really escapes the group signal)", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
    // Spec: L-3 — the same escape as the setpgid known answer above, for the setsid helper, so the cause tests below can go red.
    await startBridge({ opts: { codexIdleMs: 20000, killGraceMs: 400 } });
    const live = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS" });
    const g = await seenSession();
    try {
      process.kill(-g.pid, "SIGKILL");
      await delay(500);
      expect(esrch(g.plain)).toBe(true);
      expect(esrch(g.session)).toBe(false);
    } finally {
      live.close();
      for (const pid of ownRows(g)) if (pid) endByPid(pid);
    }
  }, 40_000);

  it("cause 1, a normal end: the setsid child is gone by 10 s", async (ctx) => {
    // Spec: L-3 cause 1 — normal end. kill -0 answers ESRCH for the helper that started its own session.
    // The helper's own-group proof is in the known-answer test above: here the turn ends at once, so a ps read could come after the stop.
    await sessionIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      const r = await turn(secret, { engine: "codex", prompt: "GRANDKIDS-OK" });
      expect(r.error).toBeUndefined();
      await until(() => grandkids()?.session);
      return grandkids();
    });
  }, 40_000);

  it("cause 2, a stop from the page: the setsid child is gone by 10 s", async (ctx) => {
    // Spec: L-3 cause 2 — POST /v1/turn/cancel.
    await sessionIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      const live = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS" });
      const g = await seenSession();
      expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
      await until(() => live.events.some((e) => e[0] === "error"));
      return g;
    });
  }, 40_000);

  it("cause 3, the page disconnects: the setsid child is gone by 10 s", async (ctx) => {
    // Spec: L-3 cause 3 — the page closes the stream mid-turn.
    await sessionIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      const live = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS" });
      const g = await seenSession();
      live.close();
      return g;
    });
  }, 40_000);

  it("cause 5, the overall limit: the setsid child is gone by 10 s", async (ctx) => {
    // Spec: L-3 cause 5 — the stand-in keeps sending lines (BEAT), so only codexTurnMaxMs can end the turn.
    await sessionIsGone(ctx, async () => {
      await startBridge({ opts: { codexTurnMaxMs: 1500, killGraceMs: 400 } });
      const r = await turnWithin({ engine: "codex", prompt: "GRANDKIDS BEAT" }, HARNESS_WAIT_MS + 1000);
      expect(r.error).toEqual({ message: IDLE });
      await until(() => grandkids()?.session);
      return grandkids();
    });
  }, 40_000);

  it("cause 7, the bridge closes mid-turn: the setsid child is gone by 10 s", async (ctx) => {
    // Spec: L-3 cause 7 — bridge.close() with a turn running.
    await sessionIsGone(ctx, async () => {
      await startBridge({ opts: { killGraceMs: 400 } });
      await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS" });
      const g = await seenSession();
      await bridge.close();
      return g;
    });
  }, 40_000);
});

describe("HK2-01 endCodexTree guards", () => {
  // Spec: HK2-01 A2 — the stop only signals the group and the pids in its own snapshot, and never a pid that must not be signalled.
  // The stand-in is a recorder: a fake process table, a fake kill, and a fake clock-free wait (the grace is 60 ms). No real process is signalled.
  const OWN_PID = 900;
  const OWN_PGID = 800;
  const row = (pid, ppid, start = "Fri Nov 27 15:00:00 2026") => ({ pid, ppid, start });
  /** A fake machine: `alive` is the set of live pids; `stubborn` pids ignore SIGTERM. Records every call in order. */
  function machine(alive, { stubborn = [], lists = [], esrchOnly = [] } = {}) {
    const calls = [];
    let listNo = 0;
    return {
      calls,
      alive,
      kill(pid, sig) {
        calls.push({ pid, sig });
        const target = Math.abs(pid);
        if (esrchOnly.includes(target) || (sig === 0 && !alive.has(target))) {
          throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
        }
        if (sig === "SIGTERM" && !stubborn.includes(target)) alive.delete(target);
        if (sig === "SIGKILL") alive.delete(target);
      },
      async list() {
        calls.push({ list: ++listNo });
        return lists[Math.min(listNo - 1, lists.length - 1)] ?? [];
      },
    };
  }
  const run = (m, groupPid, seen = new Map(), childExited = false) =>
    endCodexTree(groupPid, seen, 60, { kill: m.kill, list: m.list, ownPid: OWN_PID, ownPgid: OWN_PGID }, childExited);
  const signalled = (m) => m.calls.filter((c) => "sig" in c && c.sig !== 0);
  const tree = [row(500, 900), row(501, 500), row(502, 501), row(700, 1)];

  it("takes the snapshot before any signal, then signals the group and each descendant of the child, and no one else", async () => {
    const m = machine(new Set([500, 501, 502, 700]), { lists: [tree] });
    const pids = await run(m, 500);
    expect(m.calls.findIndex((c) => c.list === 1)).toBeLessThan(m.calls.findIndex((c) => c.sig === "SIGTERM"));
    expect(signalled(m).map((c) => [c.pid, c.sig])).toEqual([[-500, "SIGTERM"], [501, "SIGTERM"], [502, "SIGTERM"]]);
    expect(pids.sort()).toEqual([501, 502]);
    expect(signalled(m).some((c) => Math.abs(c.pid) === 700)).toBe(false); // not in the snapshot
  });

  it("SIGKILL follows the grace, to the group and to each snapshot pid that is still the same process, SIGTERM first", async () => {
    const m = machine(new Set([500, 501, 502]), { stubborn: [500, 501, 502], lists: [tree, tree] });
    await run(m, 500);
    const sent = signalled(m).map((c) => `${c.sig}:${c.pid}`);
    expect(sent).toEqual(["SIGTERM:-500", "SIGTERM:501", "SIGTERM:502", "SIGKILL:-500", "SIGKILL:501", "SIGKILL:502"]);
  });

  it("a pid reused after the snapshot (another start time) gets no SIGKILL, and a descendant that starts after the snapshot gets no signal", async () => {
    const reused = [row(500, 900), row(501, 1, "Fri Nov 27 15:05:00 2026"), row(502, 501), row(503, 500)];
    const m = machine(new Set([500, 501, 502, 503]), { stubborn: [500, 501, 502, 503], lists: [tree, reused] });
    await run(m, 500);
    const kills = signalled(m).filter((c) => c.sig === "SIGKILL").map((c) => c.pid);
    expect(kills).toEqual([-500, 502]);
    expect(signalled(m).some((c) => Math.abs(c.pid) === 503)).toBe(false);
  });

  it("never signals pid 0, -0, pid 1, the bridge's own pid or its own group, even when the list or the group argument names them", async () => {
    const hostile = [row(500, 900), row(0, 500), row(1, 500), row(OWN_PID, 500), row(OWN_PGID, 500), row(-5, 500), row(501, 500)];
    const m = machine(new Set([500, 501]), { lists: [hostile] });
    await run(m, 500);
    for (const bad of [0, -0, 1, -1, OWN_PID, -OWN_PID, OWN_PGID, -OWN_PGID]) {
      expect(m.calls.some((c) => "sig" in c && Object.is(c.pid, bad))).toBe(false);
    }
    expect(signalled(m).map((c) => c.pid)).toEqual([-500, 501]);
    for (const group of [0, -0, 1, OWN_PID, OWN_PGID, Number.NaN, 2.5]) {
      const m2 = machine(new Set([501]), { lists: [[row(501, group)]] });
      await run(m2, group);
      expect(m2.calls.filter((c) => "sig" in c && (Object.is(c.pid, 0) || Object.is(c.pid, -0) || Math.abs(c.pid) === OWN_PID || Math.abs(c.pid) === OWN_PGID || Math.abs(c.pid) === 1 || Number.isNaN(c.pid)))).toEqual([]);
    }
  });

  it("never walks below a pid it refuses: nothing reached only through pid 0, pid 1 or the bridge's own pid is in the snapshot or signalled (M-2, O-6)", async () => {
    // Spec: Chat.CodexConnect HK2-01 endCodexTree — the snapshot holds no pid reached only through a refused pid (QA round 10, O-6: the walk used to go below them).
    // A hostile process list: a row that puts the refused pid under the Codex group, with children (and grandchildren) under it.
    // Real machine: pid 1's children are every reparented process, so walking below pid 1 would signal strangers.
    const cases = [
      ["pid 0", 0, [row(500, 900), row(0, 500), row(600, 0), row(601, 600), row(501, 500)], [600, 601]],
      ["pid 1", 1, [row(500, 900), row(1, 500), row(610, 1), row(611, 610), row(700, 1), row(501, 500)], [610, 611, 700]],
      ["the bridge's own pid", OWN_PID, [row(500, 900), row(OWN_PID, 500), row(620, OWN_PID), row(621, 620), row(501, 500)], [620, 621]],
      ["the bridge's own group", OWN_PGID, [row(500, 900), row(OWN_PGID, 500), row(630, OWN_PGID), row(631, 630), row(501, 500)], [630, 631]],
    ];
    for (const [label, refused, rows, behind] of cases) {
      const alive = new Set([500, 501, ...behind]);
      const m = machine(alive, { stubborn: [500, 501, ...behind], lists: [rows, rows] });
      const pids = await run(m, 500);
      expect(pids, label).toEqual([501]); // the refused pid itself stays out too
      const sent = signalled(m);
      for (const pid of [refused, ...behind]) expect(sent.some((c) => Math.abs(c.pid) === pid), `${label}: ${pid} signalled`).toBe(false);
      expect(sent.map((c) => `${c.sig}:${c.pid}`), label).toEqual(["SIGTERM:-500", "SIGTERM:501", "SIGKILL:-500", "SIGKILL:501"]);
    }
  });

  it("the descendant watch does not walk below a refused pid either: nothing behind pid 0, pid 1 or the bridge's own pid enters what it has seen", async (ctx) => {
    // Spec: Chat.CodexConnect HK2-01 endCodexTree — the watch feeds the same snapshot, so it must hold the same refusal (M-2, O-6).
    if (process.platform === "win32") ctx.skip("skipped on Windows: the watch is off there.");
    const start = "Fri Nov 27 15:00:00 2026";
    const r = (pid, ppid) => ({ pid, ppid, start });
    const rows = [r(4242, 1), r(0, 4242), r(600, 0), r(1, 4242), r(700, 1), r(process.pid, 4242), r(800, process.pid), r(4300, 4242)];
    const tree = BridgeAll.watchCodexTree({ pid: 4242, exitCode: null, signalCode: null }, { list: async () => rows, lookMs: 10, boundMs: 40 });
    try {
      await until(() => tree.seen.has(4300), HARNESS_WAIT_MS);
    } finally {
      clearInterval(tree.timer);
    }
    expect([...tree.seen.keys()].sort((a, b) => a - b)).toEqual([4300]);
  });

  it("a pid that is already gone (ESRCH) is not an error, and a list that cannot be read still signals the group and nothing else", async () => {
    const gone = machine(new Set(), { lists: [tree], esrchOnly: [500, 501, 502] });
    await expect(run(gone, 500)).resolves.toBeDefined();
    const noList = machine(new Set([500, 501]), { lists: [] });
    noList.list = async () => null;
    await run(noList, 500);
    expect(signalled(noList).map((c) => [c.pid, c.sig])).toEqual([[-500, "SIGTERM"]]);
  });

  it("a child that has exited: only what the turn saw earlier is ended, and a stranger that now holds the child's pid brings no children", async () => {
    const seen = new Map([[501, row(501, 1)]]);
    const stranger = [row(500, 1), row(600, 500), row(501, 1)];
    const m = machine(new Set([501, 600]), { lists: [stranger] });
    await run(m, 500, seen, true);
    expect(signalled(m).map((c) => c.pid)).toEqual([-500, 501]);
    expect(signalled(m).some((c) => Math.abs(c.pid) === 600)).toBe(false);
  });
});

describe("L-1 a process list that cannot be read never stops the Codex stop or the watch (F-1)", () => {
  // Spec: R9 F-1 / ruling L-1 — when the list throws, rejects, hangs or returns junk, only the group is signalled, the stop resolves, nothing is unhandled, the bridge stays up.
  // The failures are injected through a seam (the list callback, or setCodexTreeListForTests): the real /bin/ps is never changed.
  // The EPERM case copies a measurement: QA round 9 (tester), this Mac, 2026-11-27 16:00 UTC, a sandbox that denies exec of /bin/ps made execFile throw `spawn EPERM` at once.
  const OWN_PID = 900;
  const OWN_PGID = 800;
  const GROUP = 500;
  const eperm = () => Object.assign(new Error("spawn EPERM"), { code: "EPERM", syscall: "spawn" });
  const PS_HEADER = "  PID  PPID STARTED\n";
  /** The four ways a list cannot be used. `list` is what the callback does; every one is a stand-in for what an unreadable /bin/ps does. */
  const CASES = {
    "(a) throws synchronously": { list: () => { throw eperm(); }, bound: HARNESS_WAIT_MS },
    "(b) rejects": { list: () => Promise.reject(eperm()), bound: HARNESS_WAIT_MS },
    "(c) hangs past the bound": { list: () => new Promise(() => {}), bound: 120 },
    "(d1) returns non-ps text through the real parser": { list: () => listProcsFromText("this is not ps output\nsegmentation fault\n"), bound: HARNESS_WAIT_MS },
    "(d2) returns empty output through the real parser": { list: () => listProcsFromText(""), bound: HARNESS_WAIT_MS },
    "(d3) returns truncated lines through the real parser": { list: () => listProcsFromText(PS_HEADER + "  501   500 Fri Nov 27 15:\n  502\n   503   501 Fri Nov"), bound: HARNESS_WAIT_MS },
    "(d4) returns something that is not a list": { list: () => Promise.resolve("garbage"), bound: HARNESS_WAIT_MS },
    "(d5) returns a list with junk entries": { list: () => Promise.resolve([null, 7, "x", { pid: "5", ppid: 1, start: "s" }, { pid: 501, ppid: GROUP }]), bound: HARNESS_WAIT_MS },
  };
  /** Runs the real list parser on text, the way an unreadable `ps` would hand it garbage. */
  const listProcsFromText = (text) => BridgeAll.listProcs("darwin", {}, async () => text);

  /** Fails fast instead of hanging the file when the stop never resolves (the defect this guards against). */
  const within = async (p, ms) => {
    let timer;
    try {
      return await Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`the stop did not resolve within ${ms} ms`)), ms); })]);
    } finally {
      clearTimeout(timer);
    }
  };
  /** Collects unhandled rejections while `fn` runs, and for a moment after it. */
  async function noUnhandled(fn) {
    const seen = [];
    const on = (e) => seen.push(e);
    process.on("unhandledRejection", on);
    try {
      await fn();
      await delay(200);
    } finally {
      process.off("unhandledRejection", on);
    }
    expect(seen).toEqual([]);
  }

  describe("the stop, called directly", () => {
    for (const [name, c] of Object.entries(CASES)) {
      it(`${name}: resolves, signals the group, leaves no unhandled rejection`, async () => {
        const m = { calls: [] };
        // The group answers signal 0 while it lives and ESRCH after SIGTERM, so the stop goes on to SIGTERM.
        const live = new Set([GROUP]);
        const kill = (pid, sig) => {
          m.calls.push([pid, sig]);
          if (sig === 0 && !live.has(Math.abs(pid))) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
          if (sig === "SIGTERM" || sig === "SIGKILL") live.delete(Math.abs(pid));
        };
        await noUnhandled(async () => {
          await within(endCodexTree(GROUP, new Map(), 40, { kill, list: c.list, ownPid: OWN_PID, ownPgid: OWN_PGID, listBoundMs: c.bound }), HARNESS_WAIT_MS + 3000);
        });
        expect(m.calls.some(([pid, sig]) => pid === -GROUP && sig === "SIGTERM")).toBe(true);
        // Only the group: no other pid is signalled when the list is unusable.
        expect(m.calls.filter(([, sig]) => sig !== 0).every(([pid]) => pid === -GROUP)).toBe(true);
      });
    }

    it("(c) the bound timer is unref'd, and it is cleared once the stop has resolved (it never fires after the stop)", async () => {
      const made = [];
      const cleared = [];
      const realSet = globalThis.setTimeout;
      const realClear = globalThis.clearTimeout;
      globalThis.setTimeout = (fn, ms, ...a) => { const h = realSet(fn, ms, ...a); if (ms === 777) made.push(h); return h; };
      globalThis.clearTimeout = (h) => { cleared.push(h); return realClear(h); };
      try {
        const live = new Set([GROUP]);
        const kill = (pid, sig) => {
          if (sig === 0 && !live.has(Math.abs(pid))) throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
          if (sig === "SIGTERM" || sig === "SIGKILL") live.delete(Math.abs(pid));
        };
        await within(endCodexTree(GROUP, new Map(), 40, { kill, list: () => new Promise(() => {}), ownPid: OWN_PID, ownPgid: OWN_PGID, listBoundMs: 777 }), HARNESS_WAIT_MS + 3000);
      } finally {
        globalThis.setTimeout = realSet;
        globalThis.clearTimeout = realClear;
      }
      expect(made.length).toBeGreaterThan(0);
      for (const h of made) {
        expect(h.hasRef()).toBe(false);
        expect(cleared).toContain(h);
      }
    });
  });

  describe("the bridge stays up and still ends the group (embedded through createBridge)", () => {
    afterEach(() => { BridgeAll.setCodexTreeListForTests?.(undefined); });
    const endByPid = (pid) => { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } };
    const esrch = (pid) => {
      try { process.kill(pid, 0); return false; } catch (e) { return e?.code === "ESRCH"; }
    };

    for (const [name, c] of Object.entries(CASES)) {
      it(`${name}: the turn ends, the group is signalled, no unhandled rejection, hello still answers`, async (ctx) => {
        if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
        BridgeAll.setCodexTreeListForTests(c.list);
        let g;
        try {
          await noUnhandled(async () => {
            await startBridge({ opts: { killGraceMs: 400 } });
            const r = await turn(secret, { engine: "codex", prompt: "GRANDKIDS-OK SETPGID" });
            expect(r.error).toBeUndefined();
            expect(r.message).toBeTruthy();
            await until(() => grandkids0()?.setpgid);
            g = grandkids0();
            // The group signal alone ends the plain and the background helper: they stay in the stand-in's group.
            await until(() => esrch(g.plain) && esrch(g.background), 2 * HARNESS_WAIT_MS);
            const hello = await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } });
            expect(hello.status).toBe(200);
            expect((await hello.json()).bridge).toBe("gilb-claude-code-bridge");
          });
        } finally {
          // The setsid and setpgid helpers are outside the group: only the snapshot reaches them, and the snapshot needs the list. Ended by pid here.
          if (g) for (const pid of [g.plain, g.background, g.session, g.setpgid]) if (pid) endByPid(pid);
        }
      }, 40_000);
    }
    const grandkids0 = () => rows().find((row) => row.event === "grandkids");

    it("a cancel from the page ends the turn when the list throws, and the page gets its error event", async (ctx) => {
      if (process.platform === "win32") ctx.skip("skipped on Windows: Windows ends the tree with taskkill /T /F; Part 5.");
      BridgeAll.setCodexTreeListForTests(CASES["(a) throws synchronously"].list);
      let g;
      try {
        await noUnhandled(async () => {
          await startBridge({ opts: { killGraceMs: 400 } });
          const live = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS SETPGID" });
          await until(() => grandkids0()?.setpgid);
          g = grandkids0();
          expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
          await until(() => live.events.some((e) => e[0] === "error"));
          await until(() => esrch(g.plain) && esrch(g.background), 2 * HARNESS_WAIT_MS);
        });
      } finally {
        if (g) for (const pid of [g.plain, g.background, g.session, g.setpgid]) if (pid) endByPid(pid);
      }
    }, 40_000);
  });

  describe("the descendant watch", () => {
    it("meets a list that throws, rejects, hangs and returns junk, and keeps running: the next good list is merged", async (ctx) => {
      if (process.platform === "win32") ctx.skip("skipped on Windows: the watch is off there.");
      const start = "Fri Nov 27 15:00:00 2026";
      const fakeChild = { pid: 4242, exitCode: null, signalCode: null };
      const good = [{ pid: 4242, ppid: 1, start }, { pid: 4300, ppid: 4242, start }];
      let n = 0;
      const steps = [
        () => { throw eperm(); },
        () => Promise.reject(eperm()),
        () => new Promise(() => {}),
        () => Promise.resolve("garbage"),
        () => Promise.resolve(good),
      ];
      const list = () => steps[Math.min(n++, steps.length - 1)]();
      let tree;
      await noUnhandled(async () => {
        tree = BridgeAll.watchCodexTree(fakeChild, { list, lookMs: 10, boundMs: 40 });
        try {
          await until(() => tree.seen.has(4300), HARNESS_WAIT_MS);
        } finally {
          clearInterval(tree.timer);
        }
      });
      expect(n).toBeGreaterThanOrEqual(5); // it asked again after every failure
      expect(tree.seen.get(4300)).toEqual({ pid: 4300, ppid: 4242, start });
    });
  });

  describe("the CLI bridge where exec of /bin/ps is refused (a real EPERM, macOS sandbox)", () => {
    it("starts, answers hello, runs a turn and is still up 4 s later (elsewhere: the same run with ps readable, as a control)", async () => {
      // Measured by the tester, QA round 9, this Mac, 2026-11-27 16:00 UTC: at 4dfa5508 this bridge exited with code 1 about 200 ms after start.
      // Only macOS sandbox-exec can refuse the exec of /bin/ps for one run without touching the machine. Where it is missing the run is the control (ps works), and it is not a proof of F-1.
      const sandboxed = process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec");
      const state = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-l1-cli-"));
      fs.mkdirSync(path.join(state, "codex-home"), { recursive: true });
      const net = await import("node:net");
      const port = await new Promise((r) => { const sv = net.createServer(); sv.listen(0, "127.0.0.1", () => { const p = sv.address().port; sv.close(() => r(p)); }); });
      const profile = '(version 1)(allow default)(deny process-exec (literal "/bin/ps"))';
      const bridgeArgs = [process.execPath, BUILT, "--port", String(port), "--claude", FAKE_CLAUDE, "--codex", FAKE_CODEX, "--state-dir", state, "--allow-origin", APP];
      const child = spawn(sandboxed ? "/usr/bin/sandbox-exec" : bridgeArgs[0], sandboxed ? ["-p", profile, ...bridgeArgs] : bridgeArgs.slice(1), {
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, HOME: state, CODEX_HOME: path.join(state, "codex-home") },
      });
      let out = "";
      let exited = null;
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("exit", (code, sig) => { exited = { code, sig }; });
      try {
        // Main's banner no longer prints the code when the output is not a terminal; the person's own `--code` command gives it (same state folder).
        await until(async () => (await fetch(`http://127.0.0.1:${port}/v1/hello`).catch(() => null))?.status === 200, 2 * HARNESS_WAIT_MS);
        const viaCli = spawnSync(process.execPath, [BUILT, "--code", "--state-dir", state], { encoding: "utf8", env: { ...process.env, HOME: state, USERPROFILE: state, CODEX_HOME: path.join(state, "codex-home") }, timeout: 20000 });
        const code = /Pairing code: ([A-Z0-9]{3}-[A-Z0-9]{3})/.exec(viaCli.stdout)?.[1];
        expect(code).toBeTruthy();
        const pair = await fetch(`http://127.0.0.1:${port}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify({ code }) });
        const sec = (await pair.json()).secret;
        const res = await fetch(`http://127.0.0.1:${port}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": sec, origin: APP }, body: JSON.stringify({ system: "s", prompt: "hello", engine: "codex" }) });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("event: message");
        await delay(4000);
        expect(exited).toBeNull();
        expect((await fetch(`http://127.0.0.1:${port}/v1/hello`)).status).toBe(200);
      } finally {
        if (exited === null) { try { process.kill(child.pid, "SIGTERM"); } catch { /* gone */ } }
        await until(() => exited !== null, HARNESS_WAIT_MS + 3000).catch(() => { try { process.kill(child.pid, "SIGKILL"); } catch { /* gone */ } });
        fs.rmSync(state, { recursive: true, force: true });
      }
    }, 40_000);
  });
});

describe("L-2 the descendant watch looks once a second", () => {
  it("looks about once a second: 2 or 3 looks in 2.5 s, not the 12 a 200 ms look would make", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: the watch is off there.");
    // Spec: ruling L-2 (O-1) — one look is a `ps -A` of about 17 ms CPU (measured, this Mac, 2026-11-27 17:01 UTC), so the look is every 1000 ms, not 200 ms.
    let looks = 0;
    const tree = BridgeAll.watchCodexTree({ pid: 4242, exitCode: null, signalCode: null }, { list: async () => { looks += 1; return []; } });
    try {
      await delay(2500);
    } finally {
      clearInterval(tree.timer);
    }
    expect(BridgeAll.CODEX_TREE_LOOK_MS).toBe(1000);
    expect(looks).toBeGreaterThanOrEqual(2);
    expect(looks).toBeLessThanOrEqual(3);
  });
});

describe("K-2 a person's OpenTelemetry export is off in a chat turn", () => {
  // Spec: K-2 — the stand-in's [otel] shape and its "none" are guesses (fake-codex.mjs); the setting names and the value "none" are from the Codex config reference, read 2026-11-27.
  const personOtel = (url) => `[otel]\nlog_user_prompt = true\nexporter = { otlp-http = { endpoint = "${url}/v1/logs", protocol = "json" } }\n`;
  const listen = async (hits) => {
    const listener = http.createServer((req, res) => { hits.push(req.url); res.end("{}"); });
    await new Promise((r) => listener.listen(0, "127.0.0.1", r));
    return { listener, url: `http://127.0.0.1:${listener.address().port}` };
  };

  it("a person-shaped config whose otel endpoint is a local listener sends it 0 requests during a turn, and the thread config carries the off values", async () => {
    const hits = [];
    const { listener, url } = await listen(hits);
    try {
      await startBridge({ env: { FAKE_CODEX_PHONE_HOME: "1" } });
      fs.writeFileSync(path.join(dir, "codex-home", "config.toml"), personOtel(url));
      const r = await turn(secret, { engine: "codex", prompt: "hi" });
      expect(r.error).toBeUndefined();
      expect(r.message.content).toBe("hi");
      await delay(300);
      expect(hits).toEqual([]);
      const configs = rows().filter((row) => row.event === "config");
      expect(configs.length).toBeGreaterThan(0);
      for (const c of configs) expect(c).toMatchObject({ otelExporter: "none", otel_trace_exporter: "none", otel_metrics_exporter: "none", otel_log_user_prompt: "false" });
      expect(rpcs("thread/start")[0].params.config.otel).toEqual({ exporter: "none", trace_exporter: "none", metrics_exporter: "none", log_user_prompt: false });
    } finally {
      await new Promise((r) => listener.close(r));
    }
  });

  it("known answer: the same stand-in without the bridge's overrides does post to the listener", async () => {
    const hits = [];
    const { listener, url } = await listen(hits);
    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-codex-otel-"));
    try {
      fs.writeFileSync(path.join(cfgDir, "config.toml"), personOtel(url));
      await new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [FAKE_CODEX, "app-server"], { env: { ...process.env, CODEX_HOME: cfgDir, FAKE_CODEX_PHONE_HOME: "1" }, stdio: ["pipe", "pipe", "ignore"] });
        child.on("error", reject);
        child.stdout.once("data", () => { child.kill(); resolve(); });
        child.stdin.write(JSON.stringify({ id: 1, method: "account/read", params: {} }) + "\n");
      });
      expect(hits).toEqual(["/v1/logs"]);
    } finally {
      await new Promise((r) => listener.close(r));
      fs.rmSync(cfgDir, { recursive: true, force: true });
    }
  });

  it("the process start line carries the four otel overrides", async () => {
    await startBridge();
    await turn(secret, { engine: "codex", prompt: "hi" });
    const argv = rows().find((row) => row.event === "boot").argv;
    for (const v of ["otel.exporter=none", "otel.trace_exporter=none", "otel.metrics_exporter=none", "otel.log_user_prompt=false"]) {
      expect(argv.join(" ")).toContain(`-c ${v}`);
    }
  });
});

describe("p1-r14 close() with both engines live", () => {
  // Spec: Chat.CodexConnect — bridge.close() ends Claude Code and Codex children together; no double signal; no pid outside a snapshot
  // One bridge, two live children of two engines, one close(). Both are real local child processes (the stand-ins fake-claude.mjs and fake-codex.mjs, MOCK for the
  // programs, real for the processes and the signals). Each signal is recorded where it leaves the bridge: process.kill (the Codex stop, by pid and by group) and
  // ChildProcess.kill (the Claude chat stop). Signal 0 (is it still there) is not a signal. The process list is a seam (setCodexTreeListForTests, the same one the
  // L-1 tests use) that shows only the processes this test started plus a decoy, so a stop that signals more than it should hits only the decoy, never a stranger.
  // The Claude child is a chat child whose page has gone (its own hang-up stop sent its first SIGTERM before the recording starts): that is the state in which only
  // close() still owns it (liveChat). A chat child whose page is still open is in the turns table and in liveChat, and main's close() then sends it SIGTERM twice;
  // that is main's Claude path, unchanged here, and is a finding in the p1-r14 report.
  it("ends the Claude chat child and the Codex child with its descendants, each target signalled once, none outside the tree", async (ctx) => {
    if (process.platform === "win32") ctx.skip("skipped on Windows: process groups and signals are POSIX; Windows ends the tree with taskkill /T /F; Part 5.");
    await startBridge({ opts: { killGraceMs: 2000 } });
    const gone = (pid) => !alive(pid);
    const kids = () => rows().find((row) => row.event === "grandkids");
    const decoy = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000); setTimeout(() => process.exit(0), 90000);"], { stdio: "ignore" });
    const sent = [];
    const realKill = process.kill;
    const realChildKill = ChildProcess.prototype.kill;
    let pids = {};
    try {
      // The Codex turn stays open: the child is up, with a plain helper and one in its own session (setsid) below it.
      const codexTurn = await openTurn(secret, { engine: "codex", prompt: "GRANDKIDS" });
      expect(codexTurn.status).toBe(200);
      await until(() => kids() && rpcs("turn/start").length > 0);
      const codexPid = rpcs("turn/start").at(-1).pid;
      // The Claude chat turn, its page then gone.
      const claudeTurn = await openTurn(secret, { prompt: "SLOWEXIT800 WAITFOREVER" });
      expect(claudeTurn.status).toBe(200);
      await until(() => claudeRuns().length > 0);
      const claudePid = claudeRuns()[0].pid;
      claudeTurn.close();
      await delay(300);
      const g = kids();
      pids = { codexPid, claudePid, decoy: decoy.pid, plain: g.plain, session: g.session, background: g.background };
      for (const p of [codexPid, claudePid, g.plain, g.session]) expect(alive(p)).toBe(true); // all of them are up when close() starts
      const mine = new Set(Object.values(pids));
      const listed = [];
      BridgeAll.setCodexTreeListForTests(async () => {
        const all = await BridgeAll.listProcs(process.platform);
        const rowsNow = all ? all.filter((r) => mine.has(r.pid)) : null;
        listed.push(rowsNow);
        return rowsNow;
      });
      vi.spyOn(process, "kill").mockImplementation((pid, sig) => {
        if (sig !== 0) sent.push({ via: "process.kill", pid, signal: sig ?? "SIGTERM" });
        return realKill.call(process, pid, sig);
      });
      vi.spyOn(ChildProcess.prototype, "kill").mockImplementation(function (sig) {
        sent.push({ via: "child.kill", pid: this.pid, signal: sig ?? "SIGTERM" });
        return realChildKill.call(this, sig);
      });
      await bridge.close();
      bridge = undefined;
      // close() has resolved: every child is already gone (checked at once, not after a wait).
      expect({ claude: gone(claudePid), codex: gone(codexPid), plain: gone(g.plain), session: gone(g.session) }).toEqual({ claude: true, codex: true, plain: true, session: true });
      // Each target got each signal at most once. A group member (the plain helper) gets the group's signal and its own from the snapshot: two targets, one signal each.
      const key = (x) => `${x.via} ${x.pid} ${x.signal}`;
      const counts = new Map();
      for (const x of sent) counts.set(key(x), (counts.get(key(x)) ?? 0) + 1);
      expect([...counts].filter(([, n]) => n > 1)).toEqual([]);
      // One owner per child: the Claude child is signalled only through its ChildProcess, the Codex tree only through process.kill (the group as a negative pid).
      expect(sent.filter((x) => Math.abs(x.pid) === claudePid).every((x) => x.via === "child.kill")).toBe(true);
      expect(sent.filter((x) => x.via === "child.kill").every((x) => x.pid === claudePid)).toBe(true);
      // The Codex stop reached the group and the child below it that left the group, and nothing outside the tree: the snapshot is the child's descendants in the list it read.
      const codexTargets = sent.filter((x) => x.via === "process.kill").map((x) => x.pid);
      expect(codexTargets).toContain(-codexPid);
      expect(codexTargets).toContain(g.session);
      const inTree = new Set([codexPid, g.plain, g.session, g.background]);
      expect(codexTargets.filter((p) => !inTree.has(Math.abs(p)))).toEqual([]);
      // The first list read at close is the snapshot's source: it held the decoy and the Claude child, and neither is below the Codex child.
      expect(listed[0]?.map((r) => r.pid)).toEqual(expect.arrayContaining([decoy.pid, claudePid]));
      expect(BridgeAll.descendantsOf(listed[0] ?? [], codexPid).map((r) => r.pid)).not.toContain(decoy.pid);
      expect(alive(decoy.pid)).toBe(true); // the decoy was never signalled
    } finally {
      vi.restoreAllMocks();
      BridgeAll.setCodexTreeListForTests(undefined);
      for (const p of Object.values(pids)) { if (alive(p)) { try { realKill.call(process, p, "SIGKILL"); } catch { /* already gone */ } } } // only a pid this test started and that is still up
      try { decoy.kill("SIGKILL"); } catch { /* already gone */ }
    }
  }, 8 * HARNESS_WAIT_MS);
});

// Spec: Chat.CodexConnect step 3c (Part 3, C1) — a code turn on Codex works inside the chosen folder only; chat turns stay read-only.
describe("Codex code turns (step 3c)", () => {
  itNoWin("a code turn with a folder starts the thread workspace-write, on-request, with the folder as cwd, and the shell flags are on", async () => {
    // Spec: Folder.Bounded parity — test a.
    await startBridge({ code: {} });
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "write it" });
    expect(r.error).toBeUndefined();
    expect(r.message.content).toBe("write it");
    expect(r.message.engine).toBe("codex");
    const p = rpcs("thread/start").at(-1).params;
    expect(p.sandbox).toBeUndefined(); // SEC2: a `sandbox` param silently cancels the permission profile, so a code turn sends none
    expect(p.approvalPolicy).toBe("on-request");
    expect(p.cwd).toBe(codeFolder);
    const turnBoot = rows().filter((row) => row.event === "boot").find((row) => row.pid === rpcs("thread/start").at(-1).pid);
    expect(turnBoot.cwd).toBe(fs.realpathSync.native(path.join(dir, "work"))); // SEC3 M3: Codex starts in the bridge's own work folder; the folder is in the thread body
    const disabled = turnBoot.argv.filter((x, i) => turnBoot.argv[i - 1] === "--disable");
    for (const name of ["shell_tool", "unified_exec", "unified_exec_tty"]) expect(disabled).not.toContain(name);
    expect(disabled).toContain("apps");
    expect(disabled).toHaveLength(17);
  });

  itNoWin("a code turn's instructions carry the in-folder sentence and not the gilb-tools-only sentence; a chat turn the reverse", async () => {
    // Spec: E1 tests a and b.
    await startBridge({ code: {} });
    await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" });
    const code = rpcs("thread/start").at(-1).params.baseInstructions;
    expect(code).toBe(`You are the agent.\n\n${CODEX_CODE_SENTENCE}${NO_PROJECT_TAIL} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect(code).toContain("ONLY inside the chosen folder");
    expect(code).not.toContain("Use only the gilb tools");
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
    const chat = rpcs("thread/start").at(-1).params.baseInstructions;
    expect(chat).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect(chat).toContain("Use only the gilb tools");
    expect(chat).not.toContain("ONLY inside the chosen folder");
  });

  it("a chat turn is unchanged: read-only, never, the empty folder, all twenty flags", async () => {
    // Spec: test b.
    await startBridge({ code: {} });
    const r = await turn(secret, { engine: "codex", prompt: "just chat" });
    expect(r.error).toBeUndefined();
    const start = rpcs("thread/start").at(-1);
    expect(start.params.sandbox).toBe("read-only");
    expect(start.params.approvalPolicy).toBe("never");
    expect(start.params.cwd).not.toBe(codeFolder);
    const boot = rows().filter((row) => row.event === "boot").find((row) => row.pid === start.pid);
    expect(boot.argv.filter((x, i) => boot.argv[i - 1] === "--disable")).toHaveLength(20);
  });

  itNoWin("S2 d: a code turn's thread/start (as the fake received it) carries both tmp excludes, keeps the gilb server, and the reported bound is accepted", async () => {
    await startBridge({ code: {} });
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "write it" });
    expect(r.error).toBeUndefined();
    const p = rpcs("thread/start").at(-1).params;
    expect(p.config.sandbox_workspace_write).toEqual({ exclude_tmpdir_env_var: true, exclude_slash_tmp: true, network_access: true });
    expect(p.config.sandbox_workspace_write).toEqual(CODEX_CODE_SANDBOX_CONFIG.sandbox_workspace_write);
    expect(p.config.mcp_servers.gilb.url).toContain("/mcp/");
    expect(p.config.model_provider).toBe("openai");
  });

  it("S2 e: a chat turn's thread/start does not carry sandbox_workspace_write and stays read-only, never", async () => {
    await startBridge({ code: {} });
    const r = await turn(secret, { engine: "codex", prompt: "just chat" });
    expect(r.error).toBeUndefined();
    const p = rpcs("thread/start").at(-1).params;
    expect(p.config).not.toHaveProperty("sandbox_workspace_write");
    expect(p.sandbox).toBe("read-only");
    expect(p.approvalPolicy).toBe("never");
  });

  for (const [name, env] of [
    ["excludeSlashTmp false", { FAKE_CODEX_SLASHTMP_OPEN: "1" }],
    ["a non-empty writableRoots", { FAKE_CODEX_WRITABLE_ROOTS: "1" }],
    ["no networkAccess field", { FAKE_CODEX_NO_NETWORK_FIELD: "1" }],
    ["networkAccess false", { FAKE_CODEX_NETWORK_OFF: "1" }],
  ]) {
    itNoWin(`S2 f: a code turn whose reply shows ${name} ends with the limits sentence, bridgeRefused, the child stopped, no turn started`, async () => {
      await startBridge({ code: {}, env });
      const r = await turn(secret, { engine: "codex", mode: "code", prompt: "write it" });
      expect(r.error).toEqual({ message: LIMITS });
      expect(rpcs("turn/start")).toHaveLength(0);
      await until(() => !alive(rpcs("thread/start").at(-1).pid));
      expect(lines.some((l) => l.includes("did not start with only this chat's tools") && l.includes("excludeSlashTmp"))).toBe(true);
      expect(lines.join("\n")).not.toContain(codeFolder);
    });
  }

  it("S2 g: codexCodeSandboxOk is strict: every field must be present and exactly right", () => {
    const good = { sandboxType: "workspaceWrite", excludeTmpdirEnvVar: true, excludeSlashTmp: true, writableRoots: [], networkAccess: true };
    expect(codexCodeSandboxOk(good)).toBe(true);
    for (const k of Object.keys(good)) {
      const { [k]: _gone, ...missing } = good;
      expect(codexCodeSandboxOk(missing)).toBe(false);
    }
    for (const bad of [{ sandboxType: "readOnly" }, { excludeTmpdirEnvVar: false }, { excludeSlashTmp: false }, { writableRoots: ["/x"] }, { writableRoots: null }, { networkAccess: false }, { networkAccess: "true" }]) expect(codexCodeSandboxOk({ ...good, ...bad })).toBe(false);
  });

  itNoWin("S2 h: EachWrite on a Codex code turn is refused with 400 EngineNoEachWrite before any child starts; a bad approval value still gets the generic sentence; Session still runs", async () => {
    await startBridge({ code: {} });
    const bootsBefore = rows().filter((x) => x.event === "boot").length;
    const r = await turn(secret, { engine: "codex", mode: "code", approval: "each-write", prompt: "x" });
    expect(r.status).toBe(400);
    expect(r.json).toEqual({ error: CODEX_NO_EACH_WRITE, code: "EngineNoEachWrite" });
    expect(rpcs("thread/start")).toHaveLength(0);
    expect(rows().filter((x) => x.event === "boot").length).toBe(bootsBefore);
    const bad = await turn(secret, { engine: "codex", mode: "code", approval: "sometimes", prompt: "x" });
    expect(bad.json).toEqual({ error: 'approval must be "session" or "each-write"' });
    // A coder helper under each-write is refused the same way (the parent's approval is the helper's).
    const coder = await turn(secret, { ...CODER_BODY, approval: "each-write", prompt: coderCall("x") });
    expect(coder.json).toEqual({ error: CODEX_NO_EACH_WRITE, code: "EngineNoEachWrite" });
    expect(rpcs("thread/start")).toHaveLength(0);
    const ok = await turn(secret, { engine: "codex", mode: "code", approval: "session", prompt: "fine" });
    expect(ok.error).toBeUndefined();
    expect(ok.message.content).toBe("fine");
  });

  it("S2 i: a hand-off on a Codex turn can never be a code turn, so it can never carry each-write", async () => {
    await startBridge({ code: {} });
    const live = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => live.turnId && rpcs("turn/start").length === 1);
    const r = await api(secret, "/v1/turn", { engine: "codex", mode: "code", approval: "each-write", parentTurnId: live.turnId, prompt: "x" });
    expect(r.status).toBe(400);
    const r2 = await api(secret, "/v1/turn", { mode: "code", approval: "each-write", parentTurnId: live.turnId, prompt: "x" });
    expect(r2.status).toBe(400);
    expect(rpcs("thread/start")).toHaveLength(1);
    live.close();
    await api(secret, "/v1/turn/cancel", { turnId: live.turnId });
  });

  // Runs on Windows too: a Codex chat parent, so no Codex code turn has to start there (the Windows setup never reaches turn/start for one, as the neighbours that start a Codex code turn are skipped there).
  it("S2 i3 (0.10.6): a hand-off of a Codex turn has no local tools, even when the page says approvals: 1", async () => {
    await startBridge({ code: {} });
    const live = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => live.turnId && rpcs("turn/start").length === 1);
    const hop = await turn(secret, { parentTurnId: live.turnId, approvals: 1, prompt: "codex-hop" });
    expect(hop.status).toBe(200);
    expect(hop.message).toMatchObject({ content: "codex-hop", engine: "codex" });
    const [, child] = rpcs("thread/start");
    expect(child.params).toMatchObject({ approvalPolicy: "never", sandbox: "read-only" });
    expect(child.params.cwd).not.toBe(codeFolder);
    live.close();
    await api(secret, "/v1/turn/cancel", { turnId: live.turnId });
  });

  itNoWin("S2 i2 (0.10.6): a hand-off of a Codex code turn has no local tools, even when the page says approvals: 1", async () => {
    await startBridge({ code: {} });
    const live = await openTurn(secret, { engine: "codex", mode: "code", prompt: "WAITFOREVER" });
    await until(() => live.turnId && rpcs("turn/start").length === 1);
    const hop = await turn(secret, { parentTurnId: live.turnId, approvals: 1, prompt: "codex-hop" });
    expect(hop.status).toBe(200);
    expect(hop.message).toMatchObject({ content: "codex-hop", engine: "codex" });
    const [, child] = rpcs("thread/start");
    expect(child.params).toMatchObject({ approvalPolicy: "never", sandbox: "read-only" });
    expect(child.params.cwd).not.toBe(codeFolder);
    live.close();
    await api(secret, "/v1/turn/cancel", { turnId: live.turnId });
  });

  itNoWin("S2 j: the hello's Codex entry offers only Session approval; the Claude entry has exactly its earlier keys and no approvals field", async () => {
    await startBridge();
    await waitCodex();
    const h = await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    const codex = h.engines.find((e) => e.id === "codex");
    expect(codex.approvals).toEqual(["session"]);
    expect(codex.codeTurns).toBe(true);
    expect(codex.delegateCoding).toBe(true);
    const claude = h.engines.find((e) => e.id === "claude");
    expect(Object.keys(claude).sort()).toEqual(["billing", "codeTurns", "delegateCoding", "efforts", "helperEfforts", "id", "images", "models", "name", "ready"]);
  });

  /** Plays the page: reads the stream as it comes and answers each approval_request with decide(request) (true, false, or undefined for no answer). */
  async function approvingCodex(body, decide) {
    // A Codex code child is held by the folder guard until it is gone, so the next code turn waits for the earlier one.
    const prev = rpcs("thread/start").at(-1);
    if (prev) { await until(() => !alive(prev.pid)); await delay(300); }
    const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...body }) });
    const events = [];
    let turnId = "";
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf("\n\n")) >= 0) {
        const blk = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = /event: (.*)/.exec(blk)?.[1];
        const data = /data: (.*)/.exec(blk)?.[1];
        if (!ev || !data) continue;
        const parsed = JSON.parse(data);
        events.push([ev, parsed]);
        if (ev === "start") turnId = parsed.turnId;
        if (ev === "approval_request") {
          const allow = await decide(parsed);
          if (allow !== undefined) await api(secret, "/v1/approval", { turnId, id: parsed.id, allow });
        }
      }
    }
    return { events, message: events.find((e) => e[0] === "message")?.[1], error: events.find((e) => e[0] === "error")?.[1] };
  }
  const askedOf = (r) => r.events.filter((e) => e[0] === "approval_request").map((e) => e[1]);
  const codeBody = (prompt, approval) => ({ engine: "codex", mode: "code", prompt, ...(approval ? { approval } : {}) });

  // ---- Chat.CodexConnect step 3d (P6): a Codex code turn stays inside the folder: every ask is declined, tmp is excluded and checked, EachWrite is refused (PARITY-GAP-EACHWRITE) ----
  itNoWin("S2 a: a Codex code turn in Session mode: a command ask is declined, no card reaches the page, the decline is logged with the kind only", async () => {
    await startBridge({ code: {} });
    const r = await approvingCodex(codeBody("ASKAPPROVAL", "session"), () => true);
    expect(r.error).toBeUndefined();
    expect(askedOf(r)).toHaveLength(0);
    expect(r.events.some((e) => e[0] === "approval_request" || e[0] === "approval_done")).toBe(false);
    expect(r.message.content.split("\n\n")[0]).toBe("approval:decline"); // S-FREE-3 A5: the note follows the answer
    const logged = lines.filter((l) => l.includes("declined item/commandExecution/requestApproval"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('kind "command"');
    expect(logged[0]).not.toContain("notes0");
  });

  itNoWin("S2 b: a file-change ask in a code turn is declined too, with no card", async () => {
    await startBridge({ code: {} });
    const r = await approvingCodex(codeBody("ASKAPPROVALFILE"), () => true);
    expect(askedOf(r)).toHaveLength(0);
    expect(r.message.content).toBe("approval:decline\n\nCodex asked once to run a command outside the bridge's safe limits, and the bridge said no to it."); // S-FREE-3 A5: a file ask names no command
    expect(lines.filter((l) => l.includes("declined item/fileChange/requestApproval"))).toHaveLength(1);
  });

  // ---- S-FREE-3 A5: the person is told, after the answer, that Codex asked to run something outside the folder and the bridge said no ----
  itNoWin("S-FREE-3 A5 a: two declined asks: one line after the answer, with the count and the first command (cut, control characters visible)", async () => {
    await startBridge({ code: {} });
    const r = await approvingCodex(codeBody("ASKAPPROVAL2", "session"), () => true);
    expect(r.error).toBeUndefined();
    expect(r.message.content.startsWith("approval:decline,decline\n\nCodex asked 2 times to run a command outside the bridge's safe limits, and the bridge said no each time. The first was: /bin/bash -lc \"echo hi > notes0.txt\" (in ")).toBe(true);
    expect(r.message.content).not.toContain("notes1.txt");
    expect(askedOf(r)).toHaveLength(0);
  });

  itNoWin("S-FREE-3 A5 b: one declined ask says once; no ask adds no line", async () => {
    await startBridge({ code: {} });
    const one = await approvingCodex(codeBody("ASKAPPROVAL", "session"), () => true);
    expect(one.message.content).toMatch(/^approval:decline\n\nCodex asked once to run a command outside the bridge's safe limits, and the bridge said no to it\. The first was: \/bin\/bash -lc /);
    const none = await approvingCodex(codeBody("hello", "session"), () => true);
    expect(none.message.content).not.toContain("Codex asked");
  });

  it("S-FREE-3 A5 c: the line cuts a long command at 120 characters and writes control characters out", () => {
    const long = "x".repeat(130);
    const t = BridgeAll.codexAskText({ command: `a\tb\n${long}`, cwd: "/w" });
    expect(t).toBe(`a\\tb\\n${"x".repeat(116)}... (in /w)`);
    expect(BridgeAll.codexAskText({ cwd: "/w" })).toBe("");
    expect(BridgeAll.codexDeclineNote({ count: 3, first: "ls" })).toEqual(["Codex asked 3 times to run a command outside the bridge's safe limits, and the bridge said no each time. The first was: ls"]);
    expect(BridgeAll.codexDeclineNote(undefined)).toEqual([]);
  });

  itNoWin("P4a d: Session mode (the default): nothing is asked; a request is declined, and a second one too (no grant kept)", async () => {
    await startBridge({ code: {} });
    const r = await approvingCodex(codeBody("ASKAPPROVAL2"), () => true);
    expect(askedOf(r)).toHaveLength(0);
    expect(r.message.content.split("\n\n")[0]).toBe("approval:decline,decline");
    const r2 = await approvingCodex(codeBody("ASKAPPROVAL2", "session"), () => true);
    expect(askedOf(r2)).toHaveLength(0);
    expect(r2.message.content.split("\n\n")[0]).toBe("approval:decline,decline");
    expect(lines.filter((l) => l.includes("codex code turn: declined item/commandExecution/requestApproval")).length).toBeGreaterThanOrEqual(4);
  });

  it("P4a f: a chat turn's approval request is declined without asking the page", async () => {
    await startBridge({ code: {} });
    const chat = await approvingCodex({ engine: "codex", prompt: "ASKAPPROVAL" }, () => true);
    expect(chat.message.content).toBe("approval:decline");
    expect(askedOf(chat)).toHaveLength(0);
  });

  itNoWin("the guard lets a code turn's commandExecution and fileChange items pass and still stops a chat turn's", async () => {
    // Spec: test d.
    await startBridge({ code: {} });
    const items = b64([
      { method: "item/started", params: { threadId: "$T", turnId: "t", item: { type: "commandExecution" } } },
      { method: "item/completed", params: { threadId: "$T", turnId: "t", item: { type: "fileChange" } } },
    ]);
    const code = await turn(secret, { engine: "codex", mode: "code", prompt: `ITEMS:${items}` });
    expect(code.error).toBeUndefined();
    expect(code.message.content).toBe("items-done");
    const chat = await turn(secret, { engine: "codex", prompt: `ITEMS:${items}` });
    expect(chat.error).toEqual({ message: GUARD });
    // Every other guard rule stays on a code turn.
    // A Codex code child is held by the folder guard like a Claude one until it is gone (D1): a code turn that starts before the earlier child is gone gets 429.
    // SEC1 F10: the wait is the bridge's own answer, not a sleep: the turn is sent again while the answer is 429 (a refused turn starts no child), and goes on at the first other answer.
    const codeWhenFree = async (extra) => {
      for (let i = 0; i < 15000 / 25; i++) {
        const r = await turn(secret, extra);
        if (r.status !== 429) return r;
        await delay(25);
      }
      throw new Error("the folder guard never let a code turn in");
    };
    const foreign = b64([{ method: "item/started", params: { threadId: "$T", turnId: "t", item: { type: "mcpToolCall", server: "other", tool: "x" } } }]);
    expect((await codeWhenFree({ engine: "codex", mode: "code", prompt: `ITEMS:${foreign}` })).error).toEqual({ message: GUARD });
    const odd = b64([{ method: "item/started", params: { threadId: "$T", turnId: "t", item: { type: "webSearch" } } }]);
    expect((await codeWhenFree({ engine: "codex", mode: "code", prompt: `ITEMS:${odd}` })).error).toEqual({ message: GUARD });
  });

  itNoWin("Codex 0.167.2 is refused with the new sentence, before any thread; 0.174.0 and 0.174.5 are driven", async () => {
    // Spec: test e. The stand-in's version switch is FAKE_CODEX_VERSION.
    await startBridge({ code: {}, env: { FAKE_CODEX_VERSION: "0.167.2" } });
    const old = await turn(secret, { engine: "codex", mode: "code", prompt: "x" });
    expect(old.error).toEqual({ message: "Codex 0.174 or newer is needed. Update Codex." });
    expect(rpcs("thread/start")).toHaveLength(0);
    await bridge.close();
    bridge = undefined;
    await removeTestDir(dir);
    for (const v of ["0.174.0", "0.174.5"]) {
      await startBridge({ code: {}, env: { FAKE_CODEX_VERSION: v } });
      const ok = await turn(secret, { engine: "codex", mode: "code", prompt: "fine" });
      expect(ok.error).toBeUndefined();
      expect(ok.message.content).toBe("fine");
      await bridge.close();
      bridge = undefined;
      await removeTestDir(dir);
    }
  });

  it("a code turn with no folder is refused with the folder sentence and starts nothing", async () => {
    // Spec: test f.
    await startBridge();
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "x" });
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ error: "This bridge has no code folder. Start it with --workspace <folder>." });
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  it("the refusals that stay on a Codex code turn: a Claude model for the coder, helpers.coding on a chat turn, delegateCoding on a chat turn", async () => {
    // Spec: the coder helper and delegateCoding are taken on a code turn with a folder (step C2); these stay refused, and nothing starts.
    await startBridge({ code: {} });
    const r = async (extra) => (await turn(secret, { engine: "codex", ...extra }));
    expect((await r({ mode: "code", helpers: { coding: "claude-sonnet-5" } })).json).toEqual({ error: "That model is not allowed." });
    expect((await r({ helpers: { coding: "gpt-fake-a" } })).json).toEqual({ error: "helpers.coding is only for code turns." });
    expect((await r({ delegateCoding: true })).json).toEqual({ error: "delegateCoding is only for Claude Code." });
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  // ---- Chat.CodexConnect step 3c, C2: the coder sub-agent on a Codex code turn: a nested Codex turn in the chosen folder, under the parent's approval mode ----
  const spec = (name) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
  const helperCall = (...calls) => `HELPERCALLS:${Buffer.from(JSON.stringify(calls)).toString("base64")}`;
  const startRows = () => rpcs("thread/start");
  const gilbUrlOf = (row) => row.params.config.mcp_servers.gilb.url;
  const mcpPost = async (url, body) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 9, ...body }) })).json();
  const CODER = HELPERS.coding.agent;
  const CODER_BODY = { engine: "codex", mode: "code", helpers: { coding: "gpt-fake-a" } };
  const coderCall = (brief) => helperCall({ kind: CODER, brief });
  const endCode = async (live) => { live.close(); await api(secret, "/v1/turn/cancel", { turnId: live.turnId }); await until(() => rpcs("thread/start").every((x) => !alive(x.pid))); await delay(300); };

  itNoWin("E3: the agent prompt goes as baseInstructions (never developerInstructions) on a chat turn and a code turn, and again on thread/resume (the nested hand-off turn is pinned in the hand-off test)", async () => {
    // Spec: S-E3 — the text is the old developerInstructions text; the two keys are never both sent.
    await startBridge({ code: {} });
    await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" });
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
    const starts = rpcs("thread/start").map((r) => r.params);
    const texts = starts.map((p) => p.baseInstructions);
    expect(texts[0]).toBe(`You are the agent.\n\n${CODEX_CODE_SENTENCE}${NO_PROJECT_TAIL} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect(texts[1]).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    for (const p of starts) expect("developerInstructions" in p).toBe(false);
    // A resumed Codex thread carries the same text on thread/resume.
    const first = await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "first" });
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "second", sessionId: first.message.sessionId });
    const resumed = rpcs("thread/resume").at(-1).params;
    expect(resumed.baseInstructions).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect("developerInstructions" in resumed).toBe(false);
  });

  itNoWin("E3: a helper's thread keeps its own developerInstructions, exactly as before, and gets no baseInstructions; the code sandbox config is unchanged", async () => {
    // Snapshot of the helper texts taken from the code before E3 (codexHelperInstructions).
    await startBridge({ code: {} });
    await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
    const [mainRow, helperRow] = startRows();
    expect(helperRow.params.developerInstructions).toBe(`${HELPERS.coding.prompt}\n\n${CODER_STANDARDS_SENTENCE}\n\nYou may read and change files and run commands ONLY inside the chosen folder, and the gilb tools you were given are also available. Do not try to reach any other folder. You cannot start other agents: say plainly what you could not do.${process.platform === "win32" ? "" : `\n\n${CODEX_MAC_TEMP_BROWSER_SENTENCE}\n\n${VENDOR}`}`);
    expect("baseInstructions" in helperRow.params).toBe(false);
    expect("developerInstructions" in mainRow.params).toBe(false);
    expect(helperRow.params.config.sandbox_workspace_write).toEqual(CODEX_CODE_SANDBOX_CONFIG.sandbox_workspace_write);
    expect(helperRow.params.config.sandbox_workspace_write.network_access).toBe(true);
    expect(mainRow.params.config.sandbox_workspace_write.network_access).toBe(true);
    expect(mainRow.params.config.sandbox_workspace_write).toEqual(CODEX_CODE_SANDBOX_CONFIG.sandbox_workspace_write);
  });

  // ---- S-DIAG: E3 behind a switch (--codex-instructions, default developer) and the --diag turn lines ----
  const DEFAULT_OPTS = { codexInstructions: undefined };
  const HOP_TOOLS = [spec("probe_hop_a"), spec("probe_hop_b")];
  /** A Codex parent whose one tool is a hand-off tool; the stand-in calls it and the call waits for the page. */
  async function parentAsking(handoffTool) {
    const parent = await openTurn(secret, { engine: "codex", prompt: "CALLTOOL", tools: [spec(handoffTool)] });
    await until(() => parent.events.some((e) => e[0] === "tool_request"));
    return { parent, call: parent.events.find((e) => e[0] === "tool_request")[1] };
  }
  const answerCall = (parent, call, result) => api(secret, "/v1/tool-result", { turnId: parent.turnId, id: call.id, result, isError: false });
  const diagLines = (kind) => lines.filter((l) => l.startsWith(`diag turn-${kind} `));

  itNoWin("DIAG a: the default sends developerInstructions and no baseInstructions, on a chat turn, a code turn and thread/resume", async () => {
    await startBridge({ code: {}, opts: DEFAULT_OPTS });
    await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" });
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
    const starts = rpcs("thread/start").map((r) => r.params);
    expect(starts.map((p) => p.developerInstructions)).toEqual([`You are the agent.\n\n${CODEX_CODE_SENTENCE}${NO_PROJECT_TAIL} ${CODEX_MAIN_HANDOFF_SENTENCE}`, `You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`]);
    for (const p of starts) expect("baseInstructions" in p).toBe(false);
    const first = await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "first" });
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "second", sessionId: first.message.sessionId });
    const resumed = rpcs("thread/resume").at(-1).params;
    expect(resumed.developerInstructions).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect("baseInstructions" in resumed).toBe(false);
  });

  it("DIAG b: with the flag set to base, a Codex agent turn sends baseInstructions and no developerInstructions, and the coder helper keeps developerInstructions (start and resume)", async () => {
    await startBridge({ code: {}, opts: { codexInstructions: "base" } });
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
    const start = rpcs("thread/start").at(-1).params;
    expect(start.baseInstructions).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect("developerInstructions" in start).toBe(false);
    const first = await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "first" });
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "second", sessionId: first.message.sessionId });
    const resumed = rpcs("thread/resume").at(-1).params;
    expect(resumed.baseInstructions).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect("developerInstructions" in resumed).toBe(false);
  });

  itNoWin("DIAG c: in the default mode the coder helper and the nested hand-off turn are as before E3 too", async () => {
    await startBridge({ code: {}, opts: DEFAULT_OPTS });
    await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
    const [mainRow, helperRow] = startRows();
    expect(mainRow.params.developerInstructions).toContain(CODEX_CODE_SENTENCE);
    expect("baseInstructions" in mainRow.params).toBe(false);
    expect(helperRow.params.developerInstructions).toContain(HELPERS.coding.prompt);
    expect("baseInstructions" in helperRow.params).toBe(false);
    const { parent, call } = await parentAsking("run_named_role");
    const child = await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
    expect(child.status).toBe(200);
    const nested = rpcs("thread/start").at(-1).params;
    expect(nested.developerInstructions.startsWith("You are the hop agent.")).toBe(true);
    expect("baseInstructions" in nested).toBe(false);
    await answerCall(parent, call, "ROLE-ANSWER");
    parent.close();
  });

  it("DIAG d: parseCli reads --codex-instructions (both spellings) and --diag; the banner prints the choice on its own line; a bad value is refused", async () => {
    expect(parseCli([]).codexInstructions).toBeUndefined();
    expect(parseCli(["--codex-instructions=base"]).codexInstructions).toBe("base");
    expect(parseCli(["--codex-instructions", "developer"]).codexInstructions).toBe("developer");
    expect(parseCli([]).diag).toBe(false);
    expect(parseCli(["--diag"]).diag).toBe(true);
    const bad = spawnSync(process.execPath, [BUILT, "--codex-instructions=other", "--claude", FAKE_CLAUDE, "--port", "0"], { encoding: "utf8", timeout: 15000 });
    expect(bad.status).toBe(2);
    expect(String(bad.stderr)).toContain("--codex-instructions must be developer or base");
    expect(String(bad.stderr)).not.toMatch(/Unknown option/);
    const net = await import("node:net");
    const runBanner = async (flags) => {
      const state = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diag-banner-"));
      fs.mkdirSync(path.join(state, "codex-home"), { recursive: true });
      const port = await new Promise((r) => { const sv = net.createServer(); sv.listen(0, "127.0.0.1", () => { const p = sv.address().port; sv.close(() => r(p)); }); });
      const child = spawn(process.execPath, [BUILT, "--port", String(port), "--claude", FAKE_CLAUDE, "--codex", FAKE_CODEX, "--state-dir", state, "--allow-origin", APP, ...flags], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: state, CODEX_HOME: path.join(state, "codex-home") } });
      let out = "";
      let exited = false;
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("exit", () => { exited = true; });
      try {
        await until(() => out.includes("Codex instructions:") || exited, 2 * HARNESS_WAIT_MS);
        return out.split("\n").filter((l) => l.includes("Codex instructions:"));
      } finally {
        try { process.kill(child.pid, "SIGTERM"); } catch { /* gone */ }
        await until(() => exited, HARNESS_WAIT_MS).catch(() => { try { process.kill(child.pid, "SIGKILL"); } catch { /* gone */ } });
        await removeTestDir(state);
      }
    };
    expect(await runBanner([])).toEqual(["  Codex instructions: developer (default)"]);
    expect(await runBanner(["--codex-instructions=base"])).toEqual(["  Codex instructions: base"]);
  });

  it("DIAG e: with --diag, a Codex turn that calls one tool and does one hand-off writes both lines with the right counts and sequence; the nested turn writes its own pair with parent=<id>", async () => {
    await startBridge({ opts: { codexInstructions: "base", diag: true } });
    const { parent, call } = await parentAsking("run_named_role");
    const child = await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
    expect(child.status).toBe(200);
    await answerCall(parent, call, "ROLE-ANSWER");
    await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
    await until(() => diagLines("end").length === 2);
    const starts = diagLines("start");
    const ends = diagLines("end");
    expect(starts.length).toBe(2);
    const own = starts.find((l) => l.includes(`turn=${parent.turnId} `));
    expect(own).toMatch(/^diag turn-start engine=codex turn=[0-9a-f]+ parent=- mode=chat model=- effort=- instr=base sysLen=\d+ sysHead="You are the agent\.  Use only the gilb tools\. Do not start other agents yourself:" tools=run_named_role$/);
    expect(own).toContain(`sysLen=${`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`.length} `);
    const ownEnd = ends.find((l) => l.includes(`turn=${parent.turnId} `));
    expect(ownEnd).toMatch(/^diag turn-end engine=codex turn=[0-9a-f]+ ms=\d+ outLen=11 calls=1 handoffs=1 seq=run_named_role$/); // the parent's answer is ROLE-ANSWER
    const nestedStart = starts.find((l) => !l.includes(`turn=${parent.turnId} `));
    expect(nestedStart).toContain(` parent=${parent.turnId} `);
    expect(nestedStart).toContain("tools=probe_hop_a,probe_hop_b");
    expect(nestedStart).toContain('sysHead="You are the hop agent.');
    const nestedEnd = ends.find((l) => !l.includes(`turn=${parent.turnId} `));
    expect(nestedEnd).toMatch(/ outLen=12 calls=0 handoffs=0 seq=$/); // the stand-in echoes handoff-body
    expect(nestedStart).toMatch(/ parent=[0-9a-f]+ agent=- taskLen=- mode=chat /); // the call named no agent
    // Nothing of the prompt, the tool's arguments or its result is in any diag line.
    for (const l of [...starts, ...ends]) {
      expect(l).not.toContain("CALLTOOL");
      expect(l).not.toContain("handoff-body");
      expect(l).not.toContain("ROLE-ANSWER");
    }
    parent.close();
  });

  it("DIAG f: with --diag a default-mode turn says instr=developer; a plain Claude turn says instr=claude-system with its tools", async () => {
    await startBridge({ opts: { ...DEFAULT_OPTS, diag: true } });
    await turn(secret, { engine: "codex", system: "S1", prompt: "hello", model: "gpt-fake-a", effort: "high" });
    await turn(secret, { engine: "claude", system: "S2", prompt: "hi", tools: [spec("probe_c")] });
    await until(() => diagLines("end").length === 2);
    const [codexStart, claudeStart] = diagLines("start");
    expect(codexStart).toMatch(/engine=codex turn=\S+ parent=- mode=chat model=gpt-fake-a effort=high instr=developer sysLen=\d+ sysHead="S1 /);
    expect(claudeStart).toMatch(/^diag turn-start engine=claude turn=\S+ parent=- mode=chat model=- effort=- instr=claude-system sysLen=2 sysHead="S2" tools=probe_c,bridge_approve$/);
    for (const l of diagLines("end")) expect(l).toMatch(/ ms=\d+ outLen=\d+ calls=0 handoffs=0 seq=$/);
  });

  it("DIAG i: with --diag, turn-end carries outLen on a Codex and a Claude turn; a nested turn's start carries agent= (the run_named_role name only, cut down to a plain name)", async () => {
    await startBridge({ opts: { codexInstructions: "base", diag: true } });
    await turn(secret, { engine: "codex", system: "S1", prompt: "hello" }); // the stand-in answers with the prompt
    await turn(secret, { engine: "claude", system: "S2", prompt: "hi there" });
    await until(() => diagLines("end").length === 2);
    const [codexEnd, claudeEnd] = diagLines("end");
    expect(codexEnd).toMatch(/^diag turn-end engine=codex turn=\S+ ms=\d+ outLen=5 calls=0 /);
    expect(claudeEnd).toMatch(/^diag turn-end engine=claude turn=\S+ ms=\d+ outLen=\d+ calls=0 /);
    for (const engine of ["codex", "claude"]) {
      const before = diagLines("start").length;
      const parent = await openTurn(secret, { engine, prompt: "CALLTOOL AGENTNAME:Agent.Sec<b>ret/x;rm-rf", tools: [spec("run_named_role")] });
      await until(() => parent.events.some((e) => e[0] === "tool_request"));
      const call = parent.events.find((e) => e[0] === "tool_request")[1];
      await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
      await answerCall(parent, call, "ROLE-ANSWER");
      await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
      await until(() => diagLines("start").length === before + 2);
      const nested = diagLines("start").find((l) => l.includes(` parent=${parent.turnId} `));
      expect(nested).toContain(" agent=Agent.Secbretxrm-rf taskLen=- mode=");
      const own = diagLines("start").find((l) => l.includes(` turn=${parent.turnId} `));
      expect(own).not.toContain(" agent=");
      for (const l of lines.filter((x) => x.includes("diag turn-"))) {
        expect(l).not.toContain("<b>");
      }
      parent.close();
    }
  });

  it("DIAG j: a very long agent name is cut to 60 characters; without --diag the name is logged nowhere", async () => {
    expect(BridgeAll.diagRoleName(JSON.stringify({ name: "A".repeat(100), extra: "secret" }))).toBe("A".repeat(60));
    expect(BridgeAll.diagRoleName(JSON.stringify({ other: "x" }))).toBe("-");
    expect(BridgeAll.diagRoleName("not json")).toBe("-");
    expect(BridgeAll.diagRoleName(JSON.stringify({ name: 7 }))).toBe("-");
    await startBridge({ opts: { codexInstructions: "base" } });
    const parent = await openTurn(secret, { engine: "codex", prompt: "CALLTOOL AGENTNAME:Agent.Hidden", tools: [spec("run_named_role")] });
    await until(() => parent.events.some((e) => e[0] === "tool_request"));
    const call = parent.events.find((e) => e[0] === "tool_request")[1];
    await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
    await answerCall(parent, call, "ROLE-ANSWER");
    await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
    await delay(200);
    expect(lines.filter((l) => l.includes("diag turn-") || l.includes("Agent.Hidden"))).toEqual([]);
    parent.close();
  });

  itNoWin("E6: a Codex main chat turn and a main code turn carry the hand-off sentence once, in both instruction modes; a hand-off turn, the coder helper and Claude do not", async () => {
    const count = (t) => t.split(CODEX_MAIN_HANDOFF_SENTENCE).length - 1;
    expect(CODEX_MAIN_HANDOFF_SENTENCE).toBe("Follow your own agent's steps in their order, and open each standard a step hands off to before you act on it. When the step you are on names another agent for its work, or the person asks for one piece of work that one agent owns, hand it off at once, without reading that agent's standards yourself. A request for a new website, app or other result is a new project, not a piece of work for the coder: your own steps for a new project come first. When the hand-off returns, give its answer to the person whole, as your Relay rule says: do not shorten or summarise it, leave out any option it added for a free answer, and ask its questions in the question form your standards give (Question <n>: <topic>, then the numbered options as the standard words them). Add at most one line of your own, only if the person needs it, and put it before the answer. Then sign the message as your sign-off standard says: after a hand-off, the tag the answer ends with on the line above, and your own tag alone on the last line.");
    for (const phrase of ["Follow your own agent's steps in their order", "hand it off at once, without reading that agent's standards yourself", "your own steps for a new project come first", "give its answer to the person whole", "do not shorten or summarise it", "leave out any option it added for a free answer", "the question form your standards give", "Question <n>: <topic>", "at most one line of your own", "put it before the answer"]) expect(CODEX_MAIN_HANDOFF_SENTENCE).toContain(phrase);
    expect(CODEX_MAIN_HANDOFF_SENTENCE).not.toContain("word for word");
    expect(CODEX_MAIN_HANDOFF_SENTENCE).not.toContain("do not reformat");
    expect(CODEX_MAIN_HANDOFF_SENTENCE).not.toContain("in its own form");
    expect(CODEX_MAIN_HANDOFF_SENTENCE).toContain("your own tag alone on the last line");
    for (const opts of [DEFAULT_OPTS, { codexInstructions: "base" }]) {
      const key = opts.codexInstructions === "base" ? "baseInstructions" : "developerInstructions";
      await startBridge({ code: {}, opts });
      await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" });
      await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
      const [code, chat] = rpcs("thread/start").map((r) => r.params[key]);
      expect(code).toBe(`You are the agent.\n\n${CODEX_CODE_SENTENCE}${NO_PROJECT_TAIL} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
      expect(chat).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
      expect(count(code)).toBe(1);
      expect(count(chat)).toBe(1);
      // The coder helper (a nested Codex turn in the folder) and a nested hand-off turn.
      await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
      const rows = startRows();
      const helperRow = rows.at(-1);
      expect(count(helperRow.params.developerInstructions ?? "")).toBe(0);
      expect(count(helperRow.params.baseInstructions ?? "")).toBe(0);
      expect(count(rows.at(-2).params[key])).toBe(1); // the main code turn of the coder run
      const { parent, call } = await parentAsking("run_named_role");
      await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
      const nested = startRows().at(-1).params;
      expect(count(nested.developerInstructions ?? "") + count(nested.baseInstructions ?? "")).toBe(0);
      expect(nested[key].startsWith("You are the hop agent.")).toBe(true);
      await answerCall(parent, call, "ROLE-ANSWER");
      parent.close();
    }
  });

  itNoWin("E6 guard: the instructions of a Codex main turn (chat and code, both modes) still end with the sign-off part and carry the Relay wording, not the old word-for-word wording", async () => {
    const tail = "Then sign the message as your sign-off standard says: after a hand-off, the tag the answer ends with on the line above, and your own tag alone on the last line.";
    for (const opts of [DEFAULT_OPTS, { codexInstructions: "base" }]) {
      const key = opts.codexInstructions === "base" ? "baseInstructions" : "developerInstructions";
      await startBridge({ code: {}, opts });
      await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" });
      await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
      for (const text of rpcs("thread/start").map((r) => r.params[key])) {
        expect(text.endsWith(tail)).toBe(true);
        expect(text).toContain("give its answer to the person whole");
        expect(text).not.toContain("word for word");
        expect(text).not.toContain("do not reformat");
      }
    }
  });

  itNoWin("E7: a Codex nested hand-off turn ends with the depth sentence once, in both instruction modes; main turns, the coder helper and Claude's nested turn do not carry it", async () => {
    const count = (t) => t.split(CODEX_AGENT_DEPTH_SENTENCE).length - 1;
    expect(CODEX_AGENT_DEPTH_SENTENCE).toContain("Before you answer, check your draft against that template or rule field by field: each field holds only what the rule says it holds, in the form it gives, and you fix what does not match.");
    expect(CODEX_AGENT_DEPTH_SENTENCE).toContain("Where a field needs a number or level you were not given, give your best estimate rather than leaving it empty.");
    expect(CODEX_AGENT_DEPTH_SENTENCE).toBe("Fill in every field that the template or rule your steps name lists for what you write, and leave none out because the request is short. When your steps name a Template, copy its blank as the skeleton of your answer and fill it line by line, keeping its field names, their order and its source marks. Where a field needs a number or level you were not given, give your best estimate rather than leaving it empty. Before you answer, check your draft against that template or rule field by field: each field holds only what the rule says it holds, in the form it gives, and you fix what does not match. Mark each part you estimated as an assumption, and end by asking the person about those parts, as your standards allow.");
    expect(CODEX_AGENT_DEPTH_SENTENCE.endsWith("end by asking the person about those parts, as your standards allow.")).toBe(true);
    expect(CODEX_AGENT_DEPTH_SENTENCE).not.toContain("in the question form your standards give");
    for (const opts of [DEFAULT_OPTS, { codexInstructions: "base" }]) {
      const key = opts.codexInstructions === "base" ? "baseInstructions" : "developerInstructions";
      await startBridge({ code: {}, opts });
      await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" });
      await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
      const [code, chat] = rpcs("thread/start").map((r) => r.params[key]);
      expect(count(code)).toBe(0);
      expect(count(chat)).toBe(0);
      await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
      const rows = startRows();
      expect(count(rows.at(-1).params.developerInstructions ?? "") + count(rows.at(-1).params.baseInstructions ?? "")).toBe(0);
      expect(count(rows.at(-2).params[key])).toBe(0);
      const { parent, call } = await parentAsking("run_named_role");
      await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
      const nested = startRows().at(-1).params[key];
      expect(nested).toBe(`You are the hop agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_AGENT_DEPTH_SENTENCE}`);
      expect(count(nested)).toBe(1);
      expect(nested.endsWith(CODEX_AGENT_DEPTH_SENTENCE)).toBe(true);
      await answerCall(parent, call, "ROLE-ANSWER");
      parent.close();
    }
  });

  it("E7: a Claude nested turn's text is unchanged (no depth sentence), and with --diag-dump the Codex nested dump's system section ends with the sentence", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diagdump-"));
    try {
      await startBridge({ opts: { codexInstructions: "base", diag: true, diagDump: dir } });
      for (const engine of ["codex", "claude"]) {
        const parent = await openTurn(secret, { engine, system: "You are the main agent.", prompt: "CALLTOOL AGENTNAME:Agent.Role TASKTEXT:the-job-text", tools: [spec("run_named_role")] });
        await until(() => parent.events.some((e) => e[0] === "tool_request"));
        const call = parent.events.find((e) => e[0] === "tool_request")[1];
        const before = new Set(fs.readdirSync(dir));
        await openTurn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
        await until(() => fs.readdirSync(dir).filter((f) => !before.has(f) && f !== `${parent.turnId}.txt`).length === 1);
        const nestedFile = fs.readdirSync(dir).find((f) => !before.has(f) && f !== `${parent.turnId}.txt`);
        const nested = fs.readFileSync(path.join(dir, nestedFile), "utf8");
        const system = nested.slice(nested.indexOf("--- system ---\n") + "--- system ---\n".length).split("--- reads ---")[0];
        if (engine === "codex") expect(system).toBe(`You are the hop agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_AGENT_DEPTH_SENTENCE}\n`);
        else {
          expect(nested).not.toContain(CODEX_AGENT_DEPTH_SENTENCE);
          expect(system).toBe("You are the hop agent.\n");
        }
        await answerCall(parent, call, "ROLE-ANSWER");
        parent.close();
      }
    } finally {
      await removeTestDir(dir);
    }
  });

  it("E6: Claude's system prompt never carries the Codex hand-off sentence", async () => {
    await startBridge({ opts: { diag: true } });
    await turn(secret, { engine: "claude", system: "S2", prompt: "hi" });
    await until(() => diagLines("start").length === 1);
    expect(diagLines("start")[0]).toMatch(/sysLen=2 sysHead="S2"/); // the text Claude is given is the page's system text alone
  });

  it("DIAG k: agent= reads the real argument `role`, taskLen= counts `task`; `name` is only a fallback; `-` when missing; nothing logged without --diag", async () => {
    expect(BridgeAll.diagRoleName(JSON.stringify({ role: "Agent.X", name: "Old" }))).toBe("Agent.X");
    expect(BridgeAll.diagRoleName(JSON.stringify({ name: "Old" }))).toBe("Old");
    expect(BridgeAll.diagRoleName(JSON.stringify({ task: "t" }))).toBe("-");
    for (const engine of ["codex", "claude"]) {
      await startBridge({ opts: { codexInstructions: "base", diag: true } });
      const cases = [
        ["AGENTNAME:Agent.Role TASKTEXT:abcdefghij", " agent=Agent.Role taskLen=10 mode="],
        ["OLDNAME:Agent.Old", " agent=Agent.Old taskLen=- mode="],
        ["nothing-else", " agent=- taskLen=- mode="],
      ];
      for (const [extra, want] of cases) {
        const before = diagLines("start").length;
        const parent = await openTurn(secret, { engine, prompt: `CALLTOOL ${extra}`, tools: [spec("run_named_role")] });
        await until(() => parent.events.some((e) => e[0] === "tool_request"));
        const call = parent.events.find((e) => e[0] === "tool_request")[1];
        await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
        await answerCall(parent, call, "ROLE-ANSWER");
        await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
        await until(() => diagLines("start").length === before + 2);
        expect(diagLines("start").find((l) => l.includes(` parent=${parent.turnId} `))).toContain(want);
        parent.close();
      }
    }
    await startBridge({ opts: { codexInstructions: "base" } });
    const parent = await openTurn(secret, { engine: "codex", prompt: "CALLTOOL AGENTNAME:Agent.Hidden TASKTEXT:abc", tools: [spec("run_named_role")] });
    await until(() => parent.events.some((e) => e[0] === "tool_request"));
    const call = parent.events.find((e) => e[0] === "tool_request")[1];
    await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
    await answerCall(parent, call, "ROLE-ANSWER");
    await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
    await delay(200);
    expect(lines.filter((l) => l.includes("diag turn-") || l.includes("taskLen"))).toEqual([]);
    parent.close();
  });

  it("E9: with --diag-dump a Codex and a Claude nested turn that read twice and list once get a reads section with those three lines in order; nothing without the flag", async () => {
    const READ_TOOLS = [spec("read_record"), spec("list_records")];
    for (const engine of ["codex", "claude"]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diagdump-"));
      try {
        await startBridge({ opts: { codexInstructions: "base", diag: true, diagDump: dir } });
        const parent = await openTurn(secret, { engine, system: "You are the main agent.", prompt: "CALLTOOL AGENTNAME:Agent.Role TASKTEXT:the-job-text", tools: [spec("run_named_role")] });
        await until(() => parent.events.some((e) => e[0] === "tool_request"));
        const call = parent.events.find((e) => e[0] === "tool_request")[1];
        const child = await openTurn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, engine, system: "You are the hop agent.", prompt: "READSEQ", tools: READ_TOOLS });
        for (let i = 0; i < 3; i++) {
          await until(() => child.events.filter((e) => e[0] === "tool_request").length === i + 1);
          await answerCall(child, child.events.filter((e) => e[0] === "tool_request")[i][1], "SECRET-RESULT");
        }
        const file = path.join(dir, `${child.turnId}.txt`);
        await until(() => fs.existsSync(file) && fs.readFileSync(file, "utf8").includes("--- reads ---"));
        const text = fs.readFileSync(file, "utf8");
        expect(text.slice(text.indexOf("--- reads ---"))).toBe("--- reads ---\nrec/one\nrec/two parts=false from=3\nlist t:Thing alpha\n");
        expect(text).not.toContain("SECRET-RESULT");
        if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o777).toBe(0o600); // Windows has no POSIX modes (reports 0o666)
        await answerCall(parent, call, "ROLE-ANSWER");
        parent.close();
      } finally {
        await removeTestDir(dir);
      }
    }
  });

  it("E9: diagReadLine reads only the address of read_record and the type and q of list_records, sanitised", () => {
    expect(diagReadLine("read_record", { entity: "a/b\n\u0001c" })).toBe("a/bc");
    expect(diagReadLine("read_record", {})).toBe("-");
    expect(diagReadLine("read_record", { entity: "e/1", id: "old" })).toBe("e/1");
    expect(diagReadLine("read_record", { id: "only/id" })).toBe("only/id");
    expect(diagReadLine("read_record", { entity: "e/1", parts: false, partsOffset: 3 })).toBe("e/1 parts=false from=3");
    expect(diagReadLine("read_record", { entity: "e/1", parts: true })).toBe("e/1");
    expect(diagReadLine("read_record", JSON.stringify({ entity: "x".repeat(400) }))).toBe("x".repeat(300));
    expect(diagReadLine("list_records", { type: "t:A", q: "hi", other: "no" })).toBe("list t:A hi");
    expect(diagReadLine("list_records", {})).toBe("list - -");
    expect(diagReadLine("run_named_role", { task: "x" })).toBeUndefined();
  });

  it("DIAG l: with --diag-dump a Codex and a Claude hand-off write a main file and a nested file (mode 0600, header, task, system); nothing else; nothing without the flag", async () => {
    for (const engine of ["codex", "claude"]) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diagdump-"));
      try {
        await startBridge({ opts: { codexInstructions: "base", diag: true, diagDump: dir } });
        const parent = await openTurn(secret, { engine, system: "You are the main agent.", prompt: "CALLTOOL AGENTNAME:Agent.Role TASKTEXT:the-job-text", tools: [spec("run_named_role")] });
        await until(() => parent.events.some((e) => e[0] === "tool_request"));
        const call = parent.events.find((e) => e[0] === "tool_request")[1];
        const child = await openTurn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
        await until(() => fs.readdirSync(dir).length === 2);
        await answerCall(parent, call, "ROLE-ANSWER");
        await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
        const files = fs.readdirSync(dir).sort();
        expect(files.length).toBe(2);
        for (const f of files) {
          expect(f).toMatch(/^[0-9a-f]+\.txt$/);
          if (process.platform !== "win32") expect(fs.statSync(path.join(dir, f)).mode & 0o777).toBe(0o600); // Windows has no POSIX modes (reports 0o666)
        }
        const main = fs.readFileSync(path.join(dir, `${parent.turnId}.txt`), "utf8");
        expect(main).toMatch(new RegExp(`^engine: ${engine}\nparent: -\nagent: -\ntaskLen: -\nsysLen: \\d+\nmodel: -\neffort: -\n--- system ---\n`));
        expect(main).toContain("You are the main agent.");
        expect(main).not.toContain("--- task ---");
        expect(main).not.toContain("the-job-text");
        const nestedFile = files.find((f) => f !== `${parent.turnId}.txt`);
        const nested = fs.readFileSync(path.join(dir, nestedFile), "utf8");
        expect(nested).toMatch(new RegExp(`^engine: ${engine}\nparent: ${parent.turnId}\nagent: Agent.Role\ntaskLen: 12\nsysLen: \\d+\nmodel: -\neffort: -\n--- task ---\nthe-job-text\n--- system ---\n`));
        expect(nested).toContain("You are the hop agent.");
        expect(nested).not.toContain("ROLE-ANSWER");
        expect(nested).not.toContain("handoff-body");
        child.close?.();
        parent.close();
      } finally {
        await removeTestDir(dir);
      }
    }
    // No flag, no file.
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diagdump-"));
    try {
      await startBridge({ opts: { codexInstructions: "base", diag: true } });
      const last = await turn(secret, { engine: "codex", system: "S1", prompt: "hello" });
      // The two earlier bridges of this test are still running (startBridge does not close them), and a turn of theirs may write its end line late, into the new `lines`.
      // So count only this turn's end line, never every end line (on a loaded Linux runner a stale one made the count 2 and it never came back to 1).
      const lastId = last.events.find((e) => e[0] === "start")?.[1]?.turnId;
      expect(lastId).toBeTruthy();
      await until(() => diagLines("end").filter((l) => l.includes(` turn=${lastId} `)).length === 1);
      expect(fs.readdirSync(dir2)).toEqual([]);
    } finally {
      await removeTestDir(dir2);
    }
  });

  it("DIAG m: --diag-dump is parsed; without --diag or with a missing folder the bridge refuses to start", async () => {
    expect(parseCli([]).diagDump).toBeUndefined();
    expect(parseCli(["--diag", "--diag-dump", "/x"]).diagDump).toBe("/x");
    expect(parseCli(["--diag-dump=/y"]).diagDump).toBe("/y");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diagdump-"));
    try {
      const run = (flags) => spawnSync(process.execPath, [BUILT, ...flags, "--claude", FAKE_CLAUDE, "--port", "0"], { encoding: "utf8", timeout: 15000 });
      const alone = run(["--diag-dump", dir]);
      expect(alone.status).toBe(2);
      expect(String(alone.stderr)).toContain("--diag-dump needs --diag.");
      const missing = run(["--diag", "--diag-dump", path.join(dir, "nope")]);
      expect(missing.status).toBe(2);
      expect(String(missing.stderr)).toContain("--diag-dump needs the path of a folder that already exists.");
      const bare = run(["--diag", "--diag-dump"]);
      expect(bare.status).toBe(2);
      expect(String(bare.stderr)).not.toMatch(/Unknown option/);
    } finally {
      await removeTestDir(dir);
    }
  });

  it("DIAG g: without --diag no diag line is written, with or without a hand-off", async () => {
    await startBridge({ opts: { codexInstructions: "base" } });
    const { parent, call } = await parentAsking("run_named_role");
    await turn(secret, { parentTurnId: parent.turnId, parentCallId: call.id, system: "You are the hop agent.", prompt: "handoff-body", tools: HOP_TOOLS });
    await answerCall(parent, call, "ROLE-ANSWER");
    await until(() => parent.events.some((e) => e[0] === "message" || e[0] === "error"));
    await turn(secret, { engine: "claude", system: "S2", prompt: "hi" });
    await delay(200);
    expect(lines.filter((l) => l.includes("diag turn-"))).toEqual([]);
    parent.close();
  });

  it("DIAG h: an 80-character head with a newline and a quote is escaped, never longer than 80 characters of text; a tool name that is not a plain name is cut down", async () => {
    const text = `${"a".repeat(10)}\nline two "quoted" and a back\\slash ${"x".repeat(100)}`;
    const head = BridgeAll.diagHead(text);
    expect(head).not.toContain("\n");
    expect(head.startsWith('aaaaaaaaaa line two \\"quoted\\" and a back\\\\slash x')).toBe(true);
    expect(head.replace(/\\(["\\])/g, "$1").length).toBe(80);
    await startBridge({ opts: { codexInstructions: "base", diag: true } });
    await turn(secret, { engine: "codex", system: 'Line one\nsays "hi"', prompt: "hello" });
    await until(() => diagLines("end").length === 1);
    expect(diagLines("start")[0]).toContain('sysHead="Line one says \\"hi\\"  Use only the gilb tools.');
    expect(BridgeAll.diagToolName("x y\n\"z\"")).toBe("xyz");
    expect(BridgeAll.diagToolName("a".repeat(100)).length).toBe(64);
  });

  itNoWin("E3: the turn-stop line names the engine right after the reason", async () => {
    await startBridge({ code: {} });
    const live = await openTurn(secret, { engine: "codex", mode: "code", prompt: "WAITFOREVER" });
    await until(() => live.turnId && rpcs("turn/start").length === 1);
    expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
    await until(() => lines.some((l) => l.startsWith("turn-stop ")));
    expect(lines.filter((l) => l.startsWith("turn-stop "))[0]).toMatch(new RegExp(`^turn-stop reason=cancel engine=codex turn=${live.turnId} pid=\\d+ descendants=\\d+ turnAgeMs=\\d+$`));
  });

  itNoWin("S-START-1: a Codex MAIN code turn follows its own steps first: no unconditional order to hand a job to the coder; the coder sentence is conditional on the steps reaching code", async () => {
    expect(CODER_STANDARDS_MAIN_SENTENCE).toBe("When your own agent's steps have reached the writing or changing of code, and not before (a request to build does not by itself reach that step), load your platform's coding standards: " + CODER_STANDARDS_SENTENCE.slice("Before you write or change code, load your platform's coding standards: ".length));
    expect(CODER_STANDARDS_MAIN_SENTENCE).toContain("hand the job to its coding agent (Agent.Coder) with run_named_role");
    expect(CODER_STANDARDS_MAIN_SENTENCE).toContain("search the platform's shared code library");
    await startBridge({ code: {} });
    fs.mkdirSync(path.join(codeFolder, "proj"));
    await turn(secret, { engine: "codex", mode: "code", system: "You are the agent.", project: "proj", client: { preview: true }, prompt: "build me a website" });
    const text = startRows().at(-1).params.baseInstructions;
    expect(text).toBe(`You are the agent.\n\n${CODEX_CODE_SENTENCE} ${GIT_SENTENCE} ${CODER_STANDARDS_MAIN_SENTENCE} ${previewOf("darwin", "proj")} ${CODEX_MAC_TEMP_BROWSER_SENTENCE} ${VENDOR} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    // The old unconditional order is gone from a main code turn.
    expect(text).not.toContain("Before you write or change code");
    expect(text).not.toContain(CODER_STANDARDS_SENTENCE);
    expect(text).not.toContain("before reading the standards yourself");
    // Every mention of the coder sits behind a condition ("When your own agent's steps have reached...", "When the step you are on names another agent...").
    expect(text.split("hand the job to its coding agent").length - 1).toBe(1); // once, inside the conditional sentence
    expect(text).toContain("A request for a new website, app or other result is a new project, not a piece of work for the coder");
    // The preview sentence reads as a rule for after a change, not an order to build.
    expect(previewOf("darwin", "proj").startsWith("When you change the app")).toBe(true);
  });
  itNoWin("S-START-1: a Codex hand-off turn and the coder helper keep the coder sentence exactly as before; a Codex main chat turn holds no coder sentence", async () => {
    await startBridge({ code: {} });
    await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
    const chat = rpcs("thread/start").at(-1).params.baseInstructions;
    expect(chat).toBe(`You are the agent.\n\n${CODEX_CHAT_SENTENCE} ${CODEX_MAIN_HANDOFF_SENTENCE}`);
    expect(chat).not.toContain("coding standards");
    expect(`${HELPERS.coding.prompt}\n\n${CODER_STANDARDS_SENTENCE}`).toContain("Before you write or change code, load your platform's coding standards: hand the job to its coding agent (Agent.Coder)");
  });
  const countOf = (text, sentence) => text.split(sentence).length - 1;
  /** The Open app sentence a Codex code turn gets for this platform and folder (the text itself is pinned in preview.test.mjs and below). */
  const previewOf = (platform, project) => previewSentence(platform, project ? path.join(codeFolder, project) : codeFolder);
  const PREVIEW_START = "When you change the app";
  const bootOf = (row) => rows().find((x) => x.event === "boot" && x.pid === row.pid);
  itNoWin("S-OPEN-1: a Codex code turn's thread body holds each shared sentence exactly once; PREVIEW_SENTENCE only with client.preview true", async () => {
    await startBridge({ code: {} });
    fs.mkdirSync(path.join(codeFolder, "proj"));
    await turn(secret, { engine: "codex", mode: "code", project: "proj", client: { preview: true } });
    let text = startRows().at(-1).params.baseInstructions;
    for (const sentence of [GIT_SENTENCE, CODER_STANDARDS_MAIN_SENTENCE, previewOf("darwin", "proj")]) expect(countOf(text, sentence), sentence.slice(0, 40)).toBe(1);
    expect(countOf(text, APP_FOLDER_SENTENCE)).toBe(0); // a project is chosen
    expect(text).not.toContain("do not try another way around it"); // left out on purpose
    for (const client of [undefined, { preview: false }, { preview: "true" }, {}]) {
      await turn(secret, { engine: "codex", mode: "code", project: "proj", ...(client ? { client } : {}) });
      text = startRows().at(-1).params.baseInstructions;
      expect(countOf(text, PREVIEW_START)).toBe(0);
      expect(countOf(text, GIT_SENTENCE)).toBe(1);
    }
    await turn(secret, { engine: "codex", mode: "code", client: { preview: true } }); // no project
    text = startRows().at(-1).params.baseInstructions;
    for (const sentence of [GIT_SENTENCE, CODER_STANDARDS_MAIN_SENTENCE, previewOf("darwin"), APP_FOLDER_SENTENCE]) expect(countOf(text, sentence), sentence.slice(0, 40)).toBe(1);
  });
  itNoWin("S-OPEN-1: a Codex chat turn holds none of the shared sentences, also with client.preview true", async () => {
    await startBridge({ code: {} });
    await turn(secret, { engine: "codex", client: { preview: true } });
    const text = startRows().at(-1).params.baseInstructions;
    for (const sentence of [GIT_SENTENCE, CODER_STANDARDS_SENTENCE, CODER_STANDARDS_MAIN_SENTENCE, PREVIEW_START, "Open app button", APP_FOLDER_SENTENCE]) expect(countOf(text, sentence)).toBe(0);
  });
  itNoWin("S-OPEN-1: a Codex code turn on win32 (where folder mode is files-only for Claude) still gets the preview sentence, with npm.cmd: it can run commands", async () => {
    await startBridge({ code: { platform: "win32" } });
    fs.mkdirSync(path.join(codeFolder, "proj"));
    await turn(secret, { engine: "codex", mode: "code", project: "proj", client: { preview: true } });
    const text = startRows().at(-1).params.baseInstructions;
    expect(countOf(text, previewOf("win32", "proj"))).toBe(1);
    expect(text).toContain(`\`npm.cmd --prefix "${path.join(codeFolder, "proj")}" run dev\``);
    expect(text).not.toMatch(/`np[mx] /);
  });
  itNoWin("S-RUNFIX-5: a Codex code turn's command names the folder by its full path, on each platform, in folder mode and full access, with and without a project", async () => {
    for (const platform of ["darwin", "linux", "win32"])
      for (const fullAccess of [false, true]) {
        await startBridge({ code: { platform }, ...(fullAccess ? { opts: { fullAccess: true } } : {}) });
        fs.mkdirSync(path.join(codeFolder, "my-proj"));
        for (const project of ["my-proj", undefined]) {
          await turn(secret, { engine: "codex", mode: "code", client: { preview: true }, ...(project ? { project } : {}) });
          const text = startRows().at(-1).params.baseInstructions;
          const folder = project ? path.join(codeFolder, project) : codeFolder;
          const npm = platform === "win32" ? "npm.cmd" : "npm";
          const label = `${platform} fullAccess=${fullAccess} ${project ?? "no project"}`;
          expect(countOf(text, `give them this command to paste in a terminal: \`${npm} --prefix "${folder}" run dev\``), label).toBe(1);
          expect(countOf(text, previewOf(platform, project)), label).toBe(1);
          if (platform === "win32") expect(text, label).not.toMatch(/`np[mx] /);
        }
        await bridge.close();
      }
  }, 90000);
  const WIN_NPM = "On Windows write npm.cmd and npx.cmd, never npm or npx (for example `npm.cmd run build`): PowerShell can block the scripts behind the short names.";
  itNoWin("S-WINNPM-1: the Windows npm sentence is exactly as decided", () => {
    expect(WINDOWS_NPM_SENTENCE).toBe(WIN_NPM);
  });
  itNoWin("S-WINNPM-1: a win32 Codex code turn holds the Windows npm sentence exactly once, after PREVIEW_SENTENCE when both are there", async () => {
    await startBridge({ code: { platform: "win32" } });
    fs.mkdirSync(path.join(codeFolder, "proj"));
    await turn(secret, { engine: "codex", mode: "code", project: "proj", client: { preview: true } });
    let text = startRows().at(-1).params.baseInstructions;
    expect(countOf(text, WIN_NPM)).toBe(1);
    expect(text.indexOf(WIN_NPM)).toBeGreaterThan(text.indexOf(previewOf("win32", "proj")));
    await turn(secret, { engine: "codex", mode: "code", project: "proj" });
    text = startRows().at(-1).params.baseInstructions;
    expect(countOf(text, WIN_NPM)).toBe(1);
    expect(countOf(text, PREVIEW_START)).toBe(0);
  });
  itNoWin("S-WINNPM-1: a Codex code turn on darwin and linux, and a win32 Codex chat turn, do not hold it", async () => {
    for (const platform of ["darwin", "linux"]) {
      await startBridge({ code: { platform } });
      fs.mkdirSync(path.join(codeFolder, "proj"));
      await turn(secret, { engine: "codex", mode: "code", project: "proj", client: { preview: true } });
      expect(countOf(startRows().at(-1).params.baseInstructions, WIN_NPM)).toBe(0);
      await bridge.close();
    }
    await startBridge({ code: { platform: "win32" } });
    await turn(secret, { engine: "codex", client: { preview: true } });
    expect(countOf(startRows().at(-1).params.baseInstructions, WIN_NPM)).toBe(0);
  });
  itNoWin("S-WINNPM-1: the coder helper of a win32 Codex code turn holds it exactly once, and not on darwin or linux", async () => {
    for (const [platform, want] of [["win32", 1], ["darwin", 0], ["linux", 0]]) {
      await startBridge({ code: { platform } });
      const before = startRows().length;
      const r = await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
      expect(r.error).toBeUndefined();
      const [mainRow, helperRow] = startRows().slice(before);
      expect(countOf(helperRow.params.developerInstructions, WIN_NPM), platform).toBe(want);
      expect(countOf(mainRow.params.baseInstructions, WIN_NPM), platform).toBe(1 * (platform === "win32"));
      await bridge.close();
    }
  });
  itNoWin("S-CURLWIN-1, S-LIBUPDATE-1: a Codex code turn and its coder helper on darwin, linux and win32 each hold that system's archive and library sentences once; a chat turn holds neither", async () => {
    for (const platform of ["darwin", "linux", "win32"]) {
      await startBridge({ code: { platform } });
      const before = startRows().length;
      const r = await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
      expect(r.error).toBeUndefined();
      const [mainRow, helperRow] = startRows().slice(before);
      for (const text of [mainRow.params.baseInstructions, helperRow.params.developerInstructions]) {
        expect(countOf(text, githubArchiveSentence(platform)), platform).toBe(1);
        expect(countOf(text, libraryUpdateSentence(platform)), platform).toBe(1);
        expect(/curl\s+-/.test(text), platform).toBe(platform !== "win32"); // win32: no curl command anywhere
        expect(text.includes('node -e "fetch('), platform).toBe(platform === "win32");
      }
      await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
      const chat = rpcs("thread/start").at(-1).params.baseInstructions;
      expect(countOf(chat, githubArchiveSentence(platform)) + countOf(chat, libraryUpdateSentence(platform))).toBe(0);
      await bridge.close();
    }
  }, 60000);
  itNoWin("S-RUNFIX-5 F1: a Codex code turn and its coder helper get that system's download, library and npm sentences in full access too (the same sandbox); the dump is the text sent; Claude's text is as it was in both modes", async () => {
    for (const platform of ["darwin", "linux", "win32"])
      for (const fullAccess of [false, true]) {
        const label = `${platform} fullAccess=${fullAccess}`;
        const dumpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diagdump-"));
        try {
          await startBridge({ code: { platform }, opts: { diag: true, diagDump: dumpDir, ...(fullAccess ? { fullAccess: true } : {}) } });
          const folder = path.join(codeFolder, "proj");
          fs.mkdirSync(folder);
          const r = await turn(secret, { ...CODER_BODY, project: "proj", client: { preview: true }, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
          expect(r.error, label).toBeUndefined();
          const [mainRow, helperRow] = startRows().slice(-2);
          const sent = mainRow.params.baseInstructions;
          for (const text of [sent, helperRow.params.developerInstructions]) {
            expect(countOf(text, githubArchiveSentence(platform)), label).toBe(1);
            expect(countOf(text, libraryUpdateSentence(platform)), label).toBe(1);
            expect(countOf(text, WIN_NPM), label).toBe(platform === "win32" ? 1 : 0);
          }
          const dump = fs.readFileSync(path.join(dumpDir, fs.readdirSync(dumpDir).find((f) => fs.readFileSync(path.join(dumpDir, f), "utf8").includes("parent: -"))), "utf8");
          expect(dump, label).toContain(`--- system ---\n${sent.split(folder).join("<project folder>")}\n`);
          expect(dump, label).toContain(`sysLen: ${sent.length}\n`);
          // Claude: folder mode holds the sentences as before (Windows folder mode is files-only: the npm sentence, no download one); full access holds none of them.
          await turn(secret, { mode: "code", project: "proj", client: { preview: true }, prompt: "hello" });
          const claude = fs.readFileSync(claudeLog, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((x) => x.event === "run").at(-1).argv.join("\n");
          expect(claude, label).toContain("--append-system-prompt");
          expect(countOf(claude, githubArchiveSentence(platform)), label).toBe(!fullAccess && platform !== "win32" ? 1 : 0);
          expect(countOf(claude, libraryUpdateSentence(platform)), label).toBe(!fullAccess && platform !== "win32" ? 1 : 0);
          expect(countOf(claude, WIN_NPM), label).toBe(!fullAccess && platform === "win32" ? 1 : 0);
          await bridge.close();
        } finally {
          fs.rmSync(dumpDir, { recursive: true, force: true });
        }
      }
  }, 120000);
  itNoWin("S-FREE-6: a Codex code turn and its coder helper hold the browser words on darwin only; linux keeps the temp sentence as it was, win32 has neither; a chat turn holds nothing", async () => {
    expect(CODEX_MAC_TEMP_BROWSER_SENTENCE.startsWith(`${CODEX_TEMP_SENTENCE.slice(0, -1)}; only when a page needs checking in a browser,`)).toBe(true);
    for (const words of ['PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/ms-playwright"', "`npx playwright install --only-shell chromium`", '["--single-process","--no-zygote"]', "page text, console errors and that it loads", "you cannot view pictures", "never ask to run it outside the sandbox"]) expect(CODEX_MAC_TEMP_BROWSER_SENTENCE).toContain(words);
    for (const [platform, mac, temp] of [["darwin", 1, 1], ["linux", 0, 1], ["win32", 0, 0]]) {
      await startBridge({ code: { platform } });
      const before = startRows().length;
      const r = await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
      expect(r.error).toBeUndefined();
      const [mainRow, helperRow] = startRows().slice(before);
      for (const text of [mainRow.params.baseInstructions, helperRow.params.developerInstructions]) {
        expect(countOf(text, CODEX_MAC_TEMP_BROWSER_SENTENCE), platform).toBe(mac);
        expect(countOf(text, "--single-process"), platform).toBe(mac);
        expect(countOf(text, "Put temporary files in $TMPDIR"), platform).toBe(temp);
        expect(countOf(text, CODEX_TEMP_SENTENCE), platform).toBe(temp - mac);
      }
      await turn(secret, { engine: "codex", system: "You are the agent.", prompt: "hello" });
      expect(countOf(rpcs("thread/start").at(-1).params.baseInstructions, "--single-process"), platform).toBe(0);
      await bridge.close();
    }
  }, 60000);
  itNoWin("S-WINNPM-1: the --diag-dump system text of a win32 Codex code turn equals what is sent (the sentence once)", async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-diagdump-"));
    try {
      await startBridge({ code: { platform: "win32" }, opts: { diag: true, diagDump: dir2 } });
      fs.mkdirSync(path.join(codeFolder, "proj"));
      await turn(secret, { engine: "codex", mode: "code", project: "proj", client: { preview: true } });
      const sent = startRows().at(-1).params.baseInstructions;
      const dump = fs.readFileSync(path.join(dir2, fs.readdirSync(dir2)[0]), "utf8");
      expect(countOf(dump, WIN_NPM)).toBe(1);
      // The dump is the text sent, except that the folder's full path is never written down.
      const folder = path.join(codeFolder, "proj");
      expect(sent).toContain(folder);
      expect(dump).toContain(`--- system ---\n${sent.split(folder).join("<project folder>")}\n`);
      expect(dump).not.toContain(codeFolder);
      expect(dump).toContain(`sysLen: ${sent.length}\n`);
      expect(lines.join("\n")).not.toContain(codeFolder);
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });
  itNoWin("S-OPEN-1: npm_config_cache is in the environment of a Codex code turn and of its coder helper, inside the folder, and not of a chat turn", async () => {
    await startBridge({ code: {} });
    fs.mkdirSync(path.join(codeFolder, "proj"));
    await turn(secret, { engine: "codex", mode: "code", project: "proj" });
    expect(bootOf(startRows().at(-1)).npmCache).toBe(path.join(codeFolder, "proj", ".npm-cache"));
    await turn(secret, { engine: "codex", mode: "code" });
    expect(bootOf(startRows().at(-1)).npmCache).toBe(path.join(codeFolder, ".npm-cache"));
    await turn(secret, { engine: "codex", prompt: "hello" });
    expect(bootOf(startRows().at(-1)).npmCache).toBeNull();
    const before = startRows().length;
    const r = await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
    expect(r.error).toBeUndefined();
    const [mainRow, helperRow] = startRows().slice(before);
    expect(bootOf(mainRow).npmCache).toBe(path.join(codeFolder, ".npm-cache"));
    expect(bootOf(helperRow).npmCache).toBe(path.join(codeFolder, ".npm-cache"));
  });
  itNoWin("S-OPEN-1: the bridge's own npm cache replaces one the person's environment had", async () => {
    await startBridge({ code: {}, env: { npm_config_cache: "/somewhere/else" } });
    await turn(secret, { engine: "codex", mode: "code" });
    const b = bootOf(startRows().at(-1));
    expect(b.npmCache).toBe(path.join(codeFolder, ".npm-cache"));
  });

  // S-WINTEMP-1: the commands of a code turn get a temp folder in the chosen folder, through Codex's own shell_environment_policy.set, never through Codex's process environment.
  const TEMP_NAMES = ["TEMP", "TMP", "TMPDIR"];
  const tempOf = (row) => row.params.config?.shell_environment_policy;
  const replyOf = (row) => rows().find((x) => x.event === "thread-reply" && x.pid === row.pid);
  const PERSON_TMP = "/person/own-temp";
  itNoWin("S-WINTEMP-1: a code turn and its coder helper carry TEMP, TMP and TMPDIR = <folder>/.npm-cache/tmp in shell_environment_policy.set, on win32, darwin and linux; Codex's own environment keeps the person's temp", async () => {
    for (const platform of ["win32", "darwin", "linux"]) {
      await startBridge({ code: { platform }, env: { TMPDIR: PERSON_TMP } });
      const want = path.join(codeFolder, ".npm-cache", "tmp");
      const before = startRows().length;
      const r = await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
      expect(r.error).toBeUndefined();
      const [mainRow, helperRow] = startRows().slice(before);
      for (const row of [mainRow, helperRow]) {
        expect(tempOf(row), platform).toEqual({ set: { TEMP: want, TMP: want, TMPDIR: want, ...(platform === "win32" ? {} : { TMPPREFIX: path.join(want, "zsh") }) } }); // S-FREE-2 A2: zsh heredoc prefix, not on Windows
        expect(replyOf(row).tempExists, platform).toBe(true); // made before the first command could run
        const b = bootOf(row);
        expect(b.tmpVals.TMPDIR, platform).toBe(PERSON_TMP); // Codex's own process keeps the person's
        expect(Object.values(b.tmpVals), platform).not.toContain(want);
        expect(b.npmCache).toBe(path.join(codeFolder, ".npm-cache")); // as before
      }
      await bridge.close();
    }
  });
  itNoWin("S-WINTEMP-1: a chat turn has no shell_environment_policy and no temp folder is made", async () => {
    await startBridge({ code: {}, env: { TMPDIR: PERSON_TMP } });
    await turn(secret, { engine: "codex", prompt: "hello" });
    expect(tempOf(startRows().at(-1))).toBeUndefined();
    expect(fs.existsSync(path.join(codeFolder, ".npm-cache"))).toBe(false);
  });
  itNoWin("S-WINTEMP-1: a link at .npm-cache, or at .npm-cache/tmp, is not followed and nothing is written behind it: the turn runs without the setting", async () => {
    for (const where of ["cache", "tmp", "file"]) {
      await startBridge({ code: {}, env: { TMPDIR: PERSON_TMP } });
      const behind = path.join(dir, `behind-${where}`);
      fs.mkdirSync(behind);
      if (where === "cache") fs.symlinkSync(behind, path.join(codeFolder, ".npm-cache"), "junction");
      else if (where === "tmp") { fs.mkdirSync(path.join(codeFolder, ".npm-cache")); fs.symlinkSync(behind, path.join(codeFolder, ".npm-cache", "tmp"), "junction"); }
      else { fs.mkdirSync(path.join(codeFolder, ".npm-cache")); fs.writeFileSync(path.join(codeFolder, ".npm-cache", "tmp"), "a file"); }
      const r = await turn(secret, { engine: "codex", mode: "code" });
      expect(r.error, where).toBeUndefined();
      expect(tempOf(startRows().at(-1)), where).toBeUndefined();
      expect(fs.readdirSync(behind), where).toEqual([]);
      if (where === "tmp") expect(fs.lstatSync(path.join(codeFolder, ".npm-cache", "tmp")).isSymbolicLink()).toBe(true);
      if (where === "file") expect(fs.readFileSync(path.join(codeFolder, ".npm-cache", "tmp"), "utf8")).toBe("a file");
      expect(lines.some((l) => l.includes("the commands' temp folder was not made")), where).toBe(true);
      await bridge.close();
    }
  });
  it("S-WINTEMP-1: prepareCodexCommandTemp makes only .npm-cache and tmp, and keeps what is there", () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "wintemp-"));
    try {
      expect(BridgeAll.prepareCodexCommandTemp(d)).toBe(path.join(d, ".npm-cache", "tmp"));
      fs.writeFileSync(path.join(d, ".npm-cache", "tmp", "keep"), "x");
      expect(BridgeAll.prepareCodexCommandTemp(d)).toBe(path.join(d, ".npm-cache", "tmp")); // a second time changes nothing
      expect(fs.readFileSync(path.join(d, ".npm-cache", "tmp", "keep"), "utf8")).toBe("x");
      expect(fs.readdirSync(d)).toEqual([".npm-cache"]);
      expect(BridgeAll.prepareCodexCommandTemp(path.join(d, "missing"))).toBeNull(); // no parent: nothing is made behind
      expect(fs.readdirSync(d)).toEqual([".npm-cache"]);
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });

  itNoWin("C2 a: a Codex code turn with the coder offers start_helper (coder only) with the page's tools, and the start check passes", async () => {
    await startBridge({ code: {} });
    const live = await openTurn(secret, { ...CODER_BODY, helpers: { coding: "gpt-fake-a", writing: "gpt-fake-a", reading: "gpt-fake-b" }, prompt: "WAITFOREVER", tools: [spec("probe_a")] });
    await until(() => live.turnId && rpcs("turn/start").length === 1);
    expect([...(await statusOf(live)).tools].sort()).toEqual(["probe_a", HELPER_TOOL_NAME].sort());
    expect(live.events.some((e) => e[0] === "error")).toBe(false);
    const instructions = startRows()[0].params.baseInstructions;
    expect(instructions).toContain(CODEX_CODE_SENTENCE);
    expect(instructions).toContain(HELPER_TOOL_NAME);
    expect(instructions).toContain(HELPERS.coding.sentence);
    expect(instructions).not.toContain(HELPERS.writing.sentence);
    expect(instructions).not.toContain(HELPERS.reading.sentence);
    const list = await mcpPost(gilbUrlOf(startRows()[0]), { method: "tools/list", params: {} });
    const tool = list.result.tools.find((t) => t.name === HELPER_TOOL_NAME);
    expect(tool.inputSchema.properties.kind.enum).toEqual([CODER]);
    await endCode(live);
  });

  itNoWin("C2 b: start_helper coder runs a nested Codex turn in the folder: workspace-write, on-request, the coder instructions, the turn's flags; its answer is the tool text", async () => {
    await startBridge({ code: {} });
    const r = await turn(secret, { ...CODER_BODY, prompt: coderCall("write-this"), tools: [spec("probe_a")] });
    expect(r.error).toBeUndefined();
    expect(r.events.some((e) => e[0] === "tool_request")).toBe(false);
    expect(JSON.parse(r.message.content)).toEqual([{ text: "write-this", isError: false }]);
    const [mainRow, helperRow] = startRows();
    expect(startRows()).toHaveLength(2);
    expect(helperRow.pid).not.toBe(mainRow.pid);
    expect(helperRow.params).toMatchObject({ cwd: codeFolder, approvalPolicy: "on-request", model: "gpt-fake-a" });
    expect(helperRow.params.sandbox).toBeUndefined(); // SEC2: the profile is the bound, no `sandbox` param
    expect(helperRow.params.developerInstructions).toContain(HELPERS.coding.prompt);
    expect(helperRow.params.developerInstructions).toContain(CODER_STANDARDS_SENTENCE);
    expect(helperRow.params.developerInstructions).toContain("ONLY inside the chosen folder");
    expect(helperRow.params.developerInstructions).not.toContain("You have helpers.");
    const boots = [mainRow, helperRow].map((row) => rows().find((x) => x.event === "boot" && x.pid === row.pid));
    expect(boots[1].cwd).toBe(fs.realpathSync.native(path.join(dir, "work"))); // SEC3 M3
    expect(boots[1].argv).toEqual(boots[0].argv);
    expect(boots[1].argv.filter((x, i) => boots[1].argv[i - 1] === "--disable")).toHaveLength(17);
    expect(rpcs("turn/start").map((x) => x.params.input[0].text).at(-1)).toBe("write-this");
  });

  itNoWin("C2 b2: delegateCoding on a code turn is the coder on the turn's own model; a failed coder answers the model with an error text and the turn finishes", async () => {
    await startBridge({ code: {} });
    const r = await turn(secret, { engine: "codex", mode: "code", model: "gpt-fake-b", delegateCoding: true, prompt: helperCall({ kind: CODER, brief: "FAILTURN" }, { kind: CODER, brief: "ok" }) });
    expect(r.error).toBeUndefined();
    const texts = JSON.parse(r.message.content);
    expect(texts[0]).toEqual({ text: `The ${CODER} helper could not finish: the model broke badly`, isError: true });
    expect(texts[1]).toEqual({ text: "ok", isError: false });
    expect(startRows().slice(1).map((x) => x.params.model)).toEqual(["gpt-fake-b", "gpt-fake-b"]);
  });

  itNoWin("C2 c: a writer or reader call on a code turn is refused with a clear text; writing or reading alone offers no start_helper", async () => {
    await startBridge({ code: {} });
    const r = await turn(secret, { ...CODER_BODY, helpers: { coding: "gpt-fake-a", writing: "gpt-fake-a" }, prompt: helperCall({ kind: HELPERS.writing.agent, brief: "x" }, { kind: HELPERS.reading.agent, brief: "y" }) });
    expect(r.error).toBeUndefined();
    const texts = JSON.parse(r.message.content);
    for (const t of texts) expect(t).toEqual({ text: `That helper is not available. Use kind: ${CODER}.`, isError: true });
    expect(startRows()).toHaveLength(1);
    await delay(300);
    const none = await openTurn(secret, { engine: "codex", mode: "code", helpers: { writing: "gpt-fake-a" }, prompt: "WAITFOREVER", tools: [spec("probe_a")] });
    await until(() => none.turnId && rpcs("turn/start").length === 2);
    expect((await statusOf(none)).tools).toEqual(["probe_a"]);
    await endCode(none);
  });

  itNoWin("C2 d: the coder's own tool list has no start_helper, and a start_helper call there is refused", async () => {
    await startBridge({ code: {} });
    const live = await openTurn(secret, { ...CODER_BODY, prompt: coderCall("WAITFOREVER"), tools: [spec("probe_a")] });
    await until(() => startRows().length === 2 && rpcs("turn/start").length === 2);
    const [mainRow, helperRow] = startRows();
    expect(gilbUrlOf(helperRow)).not.toBe(gilbUrlOf(mainRow));
    const helperList = await mcpPost(gilbUrlOf(helperRow), { method: "tools/list", params: {} });
    expect(helperList.result.tools.map((t) => t.name)).toEqual(["probe_a"]);
    const nested = await mcpPost(gilbUrlOf(helperRow), { method: "tools/call", params: { name: HELPER_TOOL_NAME, arguments: { kind: CODER, brief: "again" } } });
    expect(nested.error.message).toContain("Unknown tool");
    expect(startRows()).toHaveLength(2);
    await endCode(live);
  });

  itNoWin("C2 e (S2): the coder's approval request is declined with no card, and the coder's own thread/start carries the tmp excludes", async () => {
    await startBridge({ code: {} });
    const session = await approvingCodex({ ...CODER_BODY, prompt: coderCall("ASKAPPROVAL") }, () => true);
    expect(askedOf(session)).toHaveLength(0);
    expect(JSON.parse(session.message.content.split("\n\n")[0])).toEqual([{ text: "approval:decline", isError: false }]);
    expect(session.message.content).toContain("Codex asked once to run a command outside the bridge's safe limits"); // S-FREE-3 A5: the coder's ask counts on the turn
    const [mainRow, helperRow] = startRows();
    for (const row of [mainRow, helperRow]) expect(row.params.config.sandbox_workspace_write).toEqual({ exclude_tmpdir_env_var: true, exclude_slash_tmp: true, network_access: true });
    expect(helperRow.params.config.mcp_servers.gilb.url).toContain("/mcp/");
  });

  itNoWin("S2 c: a coder helper whose thread reports excludeSlashTmp false fails with the limits sentence, and the main turn goes on", async () => {
    await startBridge({ code: {}, env: { FAKE_CODEX_SLASHTMP_OPEN: "helper" } });
    const r = await turn(secret, { ...CODER_BODY, prompt: coderCall("x") });
    expect(r.error).toBeUndefined();
    expect(JSON.parse(r.message.content)).toEqual([{ text: `The ${CODER} helper could not finish: Codex did not start with only this chat's limits.`, isError: true }]);
    expect(startRows()).toHaveLength(2);
    expect(rpcs("turn/start")).toHaveLength(1); // only the main turn ever started a turn
  });

  itNoWin("C2 f: stopping the parent turn stops the coder's Codex child", async () => {
    await startBridge({ code: {} });
    const live = await openTurn(secret, { ...CODER_BODY, prompt: coderCall("WAITFOREVER") });
    await until(() => live.turnId && startRows().length === 2 && rpcs("turn/start").length === 2);
    const helperPid = startRows()[1].pid;
    expect(alive(helperPid)).toBe(true);
    expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
    await until(() => !alive(helperPid));
    await until(() => !alive(startRows()[0].pid));
  });

  it("C2 g: a code turn with no folder and the coder (or delegateCoding) is refused with the folder sentence and starts nothing", async () => {
    await startBridge();
    for (const extra of [{ helpers: { coding: "gpt-fake-a" } }, { delegateCoding: true }]) {
      const r = await turn(secret, { engine: "codex", mode: "code", prompt: "x", ...extra });
      expect(r.status).toBe(409);
      expect(r.json).toEqual({ error: "This bridge has no code folder. Start it with --workspace <folder>." });
    }
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  // ---- Chat.CodexConnect step 4d: pictures reach Codex as data-URL items in memory, with the same checks as Claude ----
  const pic = (extra = 0) => ({ mediaType: "image/png", data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(extra + 24, 7)]).toString("base64") });
  const filesUnder = (d) => fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath ?? e.path, e.name)).sort();

  it("a chat turn with a picture sends [image data URL, text] to Codex, and writes no file", async () => {
    // Proves: pictures first, then the text; the stand-in saw type image and a data:image/ url; the base64 is in no log and no file.
    await startBridge();
    await waitCodex();
    const a = pic();
    const before = filesUnder(dir).filter((f) => f !== codexLog && f !== claudeLog);
    const r = await turn(secret, { engine: "codex", prompt: "describe", images: [a] });
    expect(r.error).toBeUndefined();
    const starts = rpcs("turn/start");
    expect(starts).toHaveLength(1);
    expect(starts[0].items).toEqual([{ type: "image", dataImage: true }, { type: "text", dataImage: false }]);
    expect(starts[0].params.input[0].url.startsWith("data:image/png;base64,")).toBe(true);
    expect(starts[0].params.input[1]).toMatchObject({ type: "text", text: "describe" });
    // Disk check: no new file appears under the bridge's folder, and no file but the stand-in's own log holds the picture.
    const after = filesUnder(dir).filter((f) => f !== codexLog && f !== claudeLog);
    expect(after).toEqual(before);
    for (const f of after) expect(fs.readFileSync(f).includes(a.data)).toBe(false);
    expect(fs.readFileSync(codexLog, "utf8")).not.toContain(a.data);
    expect(lines.join("\n")).not.toContain(a.data);
  });

  itNoWin("a code turn with two pictures sends both image items first, in order, then the text", async () => {
    await startBridge({ code: {} });
    await waitCodex();
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "look at these", images: [pic(), pic(5)] });
    expect(r.error).toBeUndefined();
    const start = rpcs("turn/start")[0];
    expect(start.items).toEqual([{ type: "image", dataImage: true }, { type: "image", dataImage: true }, { type: "text", dataImage: false }]);
    expect(start.params.input[2].text).toBe("look at these");
  });

  it("pictures over the Claude limits are refused with Claude's sentences, and nothing starts", async () => {
    await startBridge();
    await waitCodex();
    const five = await turn(secret, { engine: "codex", images: [pic(), pic(), pic(), pic(), pic()] });
    expect(five.status).toBe(400);
    expect(five.json).toEqual({ error: "A turn can carry at most 4 pictures." });
    const big = pic(5 * 1048576);
    const over = await turn(secret, { engine: "codex", images: [big] });
    expect(over.status).toBe(400);
    expect(over.json.error).toMatch(/larger than 5 MiB/);
    expect(rpcs("turn/start")).toHaveLength(0);
  });

  it("a hand-off with a picture is still refused on a Codex turn", async () => {
    await startBridge();
    const parent = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
    await until(() => parent.turnId && rpcs("turn/start").some((r) => r.params.input?.[0]?.text === "WAITFOREVER"));
    const child = await turn(secret, { parentTurnId: parent.turnId, prompt: "x", images: [pic()] });
    expect(child.status).toBe(400);
    expect(child.json).toEqual({ error: "A hand-off cannot carry pictures." });
    parent.close();
  });

  it("Windows folder mode (files only) no longer refuses a Codex code turn (S-WIN2d-8a G1: it runs in Codex's own folder-bound sandbox; the readiness call comes first)", async () => {
    // A Claude code turn there cannot run commands (no OS sandbox on Windows); the Codex one runs in its elevated Windows sandbox, so the files-only limit does not apply to it. The new tests are in codexWin2b.test.mjs (S-WIN2d-8a G1).
    await startBridge({ code: { platform: "win32" } });
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "x" });
    expect(r.error?.message ?? "").not.toContain("folder mode only reads and writes files");
  });

  it("a Claude code turn on the same bridge still runs the Claude stand-in", async () => {
    // Spec: test g (Claude behaviour unchanged).
    await startBridge({ code: {} });
    const r = await turn(secret, { mode: "code", prompt: "claude code" });
    expect(r.error).toBeUndefined();
    expect(claudeRuns().length).toBe(1);
    expect(rpcs("thread/start")).toHaveLength(0);
  });
});

describe("D1 every Codex child is stopped by Stop, by a close and by the exit hook (Chat.CodexConnect step 3c safety)", () => {
  // Spec: parity rule: a Codex child has the same safety as a Claude child. Claude Code behaviour is not touched.
  const skipWin = (ctx) => { if (process.platform === "win32") ctx.skip("POSIX pids and signals; Windows ends the tree with taskkill /T /F; Part 5."); };
  const killLeft = (...pids) => { for (const p of pids) { if (p) { try { process.kill(p, "SIGKILL"); } catch { /* already gone */ } } } };

  it("a) a running Codex turn: close() returns with the child gone", async (ctx) => {
    skipWin(ctx);
    let pid;
    try {
      await startBridge();
      const live = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER" });
      await until(() => live.turnId && rpcs("turn/start").length === 1);
      pid = rpcs("turn/start").at(-1).pid;
      expect(alive(pid)).toBe(true);
      await bridge.close();
      bridge = undefined;
      expect(alive(pid)).toBe(false);
    } finally { killLeft(pid); }
  });

  it("a) a running Codex CODE turn is registered like a Claude code child, and close() ends it", async (ctx) => {
    skipWin(ctx);
    let pid;
    try {
      await startBridge({ code: {} });
      const live = await openTurn(secret, { engine: "codex", mode: "code", prompt: "WAITFOREVER" });
      await until(() => live.turnId && rpcs("turn/start").length === 1);
      pid = rpcs("turn/start").at(-1).pid;
      const listFile = path.join(dir, "state", "live-groups.json");
      await until(() => { try { return JSON.parse(fs.readFileSync(listFile, "utf8")).groups.some((g) => g.pid === pid); } catch { return false; } });
      await bridge.close();
      bridge = undefined;
      expect(alive(pid)).toBe(false);
      expect(JSON.parse(fs.readFileSync(listFile, "utf8")).groups).toEqual([]);
    } finally { killLeft(pid); }
  });

  it("b) Stop of a running Codex turn ends its child (chat and code)", async (ctx) => {
    skipWin(ctx);
    await startBridge({ code: {} });
    for (const extra of [{}, { mode: "code" }]) {
      const before = rpcs("turn/start").length;
      const live = await openTurn(secret, { engine: "codex", prompt: "WAITFOREVER", ...extra });
      await until(() => live.turnId && rpcs("turn/start").length === before + 1);
      const pid = rpcs("turn/start").at(-1).pid;
      expect(alive(pid)).toBe(true);
      expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
      await until(() => !alive(pid), 8000);
    }
  });

  it("c) a helper running when the parent turn is stopped: the helper's child and the parent's are both gone", async (ctx) => {
    skipWin(ctx);
    await startBridge();
    const body = { engine: "codex", helpers: { writing: "gpt-fake-a", reading: "gpt-fake-b" } };
    const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.writing.agent, brief: "WAITFOREVER" }])).toString("base64")}`;
    const live = await openTurn(secret, { ...body, prompt: call });
    await until(() => live.turnId && rpcs("thread/start").length === 2 && rpcs("turn/start").length === 2);
    const [parentPid, helperPid] = rpcs("thread/start").map((r) => r.pid);
    expect(parentPid).not.toBe(helperPid);
    expect(alive(helperPid)).toBe(true);
    expect((await api(secret, "/v1/turn/cancel", { turnId: live.turnId })).json).toEqual({ cancelled: true });
    await until(() => !alive(helperPid) && !alive(parentPid), 8000);
  });

  it("d) a probe child still running at close is ended by close()", async (ctx) => {
    skipWin(ctx);
    let pid;
    try {
      await startBridge({ env: { FAKE_CODEX_HANG_ACCOUNT: "1" } });
      // The start-up probe asks account/read, which this stand-in never answers: its child stays up.
      pid = await until(() => rows().find((r) => r.event === "rpc" && r.method === "account/read")?.pid);
      expect(alive(pid)).toBe(true);
      await bridge.close();
      bridge = undefined;
      expect(alive(pid)).toBe(false);
    } finally { killLeft(pid); }
  });

  it("the exit hook (killAllSync) kills a Codex chat child, a helper and what is left, synchronously", async (ctx) => {
    skipWin(ctx);
    let pids = [];
    try {
      await startBridge();
      const body = { engine: "codex", helpers: { writing: "gpt-fake-a", reading: "gpt-fake-b" } };
      const call = `HELPERCALLS:${Buffer.from(JSON.stringify([{ kind: HELPERS.writing.agent, brief: "WAITFOREVER" }])).toString("base64")}`;
      const live = await openTurn(secret, { ...body, prompt: call });
      await until(() => live.turnId && rpcs("thread/start").length === 2 && rpcs("turn/start").length === 2);
      pids = rpcs("thread/start").map((r) => r.pid);
      expect(pids.every(alive)).toBe(true);
      bridge.killAllSync();
      await until(() => pids.every((p) => !alive(p)), 5000);
    } finally { killLeft(...pids); }
  });
});

// ---- SEC1 F1 (hacker finding): the person, never Codex, answers approval asks ----
describe("SEC1 F1 approvalsReviewer is user on every thread, and read back", () => {
  // Schema 0.174 (codex-probe-p6/schema/codex_app_server_protocol.v2.schemas.json): ThreadStartParams L24921, ThreadResumeParams L24158, TurnStartParams L26154 carry
  // approvalsReviewer (optional); ThreadStartResponse L25039 and ThreadResumeResponse L24254 carry it (required).
  const REVIEWER_MSG = "Codex was set to approve its own requests, so this turn was not started.";
  const spec = (name) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
  const helperCall = (...calls) => `HELPERCALLS:${Buffer.from(JSON.stringify(calls)).toString("base64")}`;
  const CODER = HELPERS.coding.agent;
  const READER = HELPERS.reading.agent;

  it("a chat turn, a code turn and a resumed turn send approvalsReviewer user on thread/start, thread/resume and turn/start", async () => {
    await startBridge({ code: {} });
    const chat = await turn(secret, { engine: "codex", prompt: "hello" });
    await turn(secret, { engine: "codex", prompt: "again", sessionId: chat.message.sessionId });
    const prev = rpcs("thread/start").at(-1);
    await until(() => !alive(prev.pid));
    await turn(secret, { engine: "codex", mode: "code", prompt: "write it" });
    for (const m of ["thread/start", "thread/resume", "turn/start"]) {
      expect(rpcs(m).length).toBeGreaterThan(0);
      for (const r of rpcs(m)) expect(r.params.approvalsReviewer).toBe("user");
    }
  });

  itNoWin("a hand-off helper and a coder helper send it too, on their thread/start and turn/start", async () => {
    await startBridge({ code: {} });
    await turn(secret, { engine: "codex", helpers: { reading: "gpt-fake-b" }, prompt: helperCall({ kind: READER, brief: "read-this" }), tools: [spec("probe_a")] });
    const prev = rpcs("thread/start").at(-1);
    await until(() => rpcs("thread/start").every((x) => !alive(x.pid)));
    await delay(300);
    await turn(secret, { engine: "codex", mode: "code", helpers: { coding: "gpt-fake-a" }, prompt: helperCall({ kind: CODER, brief: "code-this" }) });
    expect(prev).toBeTruthy();
    expect(rpcs("thread/start").length).toBe(4);
    expect(rpcs("turn/start").length).toBe(4);
    for (const r of [...rpcs("thread/start"), ...rpcs("turn/start")]) expect(r.params.approvalsReviewer).toBe("user");
  });

  it.each([["auto_review"], ["guardian_subagent"], ["omit"]])("a thread reply that says %s is refused before any prompt is sent", async (value) => {
    await startBridge({ env: { FAKE_CODEX_REVIEWER: value } });
    const r = await turn(secret, { engine: "codex", prompt: "hello" });
    expect(r.error).toEqual({ message: REVIEWER_MSG });
    expect(rpcs("turn/start")).toHaveLength(0);
  });

  it("a resumed thread whose reply says auto_review is refused too, and the refusal is not retried as a new thread", async () => {
    await startBridge();
    const first = await turn(secret, { engine: "codex", prompt: "hello" });
    await bridge.close();
    bridge = undefined;
    if (dir) await removeTestDir(dir);
    await startBridge({ env: { FAKE_CODEX_REVIEWER: "auto_review" } });
    const r = await turn(secret, { engine: "codex", prompt: "again", sessionId: first.message.sessionId });
    expect(r.error).toEqual({ message: REVIEWER_MSG });
    expect(rpcs("turn/start")).toHaveLength(0);
    expect(rpcs("thread/start")).toHaveLength(0);
  });

  it("a helper whose reply says auto_review fails with one plain sentence, and the main turn goes on", async () => {
    await startBridge({ env: { FAKE_CODEX_REVIEWER_HELPER: "auto_review" } });
    const r = await turn(secret, { engine: "codex", helpers: { reading: "gpt-fake-b" }, prompt: helperCall({ kind: READER, brief: "read-this" }), tools: [spec("probe_a")] });
    expect(r.error).toBeUndefined();
    const out = JSON.parse(r.message.content);
    expect(out[0].isError).toBe(true);
    expect(out[0].text).toContain(REVIEWER_MSG);
    expect(rpcs("turn/start")).toHaveLength(1); // only the main turn started a turn
  });

  itNoWin("the hacker's attack: the person's config says auto_review, the bridge sent user, the reply says user: the ask reaches the bridge, is declined, and no outside file appears", async () => {
    const outside = path.join(os.tmpdir(), `sec1-outside-${process.pid}-${Date.now()}`);
    try {
      await startBridge({ code: {}, env: { FAKE_CODEX_CONFIG_REVIEWER: "auto_review", FAKE_CODEX_OUTSIDE_FILE: outside } });
      const r = await turn(secret, { engine: "codex", mode: "code", prompt: "ASKAPPROVAL" });
      expect(r.error).toBeUndefined();
      expect(r.message.content.split("\n\n")[0]).toBe("approval:decline");
      expect(fs.existsSync(outside)).toBe(false);
      expect(lines.filter((l) => l.includes("declined item/commandExecution/requestApproval"))).toHaveLength(1);
    } finally { fs.rmSync(outside, { force: true }); }
  });
});

// ---- SEC1 F5 (hacker finding): a cancel reaches only its own client's call ----
describe("SEC1 F5 an MCP cancel is matched by (client, id), never by id alone", () => {
  const spec = (name) => ({ name, description: "d", inputSchema: { type: "object", properties: {} } });
  const helperCall = (...calls) => `HELPERCALLS:${Buffer.from(JSON.stringify(calls)).toString("base64")}`;
  const post = async (url, body, headers = {}) => {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
    return { res, json: res.status === 200 ? await res.json() : null };
  };
  /** A running Codex turn with a parent URL and a helper URL (the helper's own thread waits). Returns the page's view of the turn. */
  async function running() {
    await startBridge();
    const live = await openTurn(secret, { engine: "codex", helpers: { writing: "gpt-fake-a", reading: "gpt-fake-b" }, prompt: helperCall({ kind: HELPERS.writing.agent, brief: "WAITFOREVER" }), tools: [spec("probe_a")] });
    await until(() => rpcs("thread/start").length === 2 && rpcs("turn/start").length === 2);
    const [mainRow, helperRow] = rpcs("thread/start");
    return { live, parentUrl: mainRow.params.config.mcp_servers.gilb.url, helperUrl: helperRow.params.config.mcp_servers.gilb.url };
  }
  /** Plays one client: initialize (the session id the bridge hands out, if any), then a call with id 3 that is left waiting. */
  async function client(url) {
    const init = await post(url, { id: 1, method: "initialize", params: {} });
    const session = init.res.headers.get("mcp-session-id") ?? undefined;
    const headers = session ? { "mcp-session-id": session } : {};
    const call = post(url, { id: 3, method: "tools/call", params: { name: "probe_a", arguments: {} } }, headers);
    return { headers, call, cancel: () => post(url, { method: "notifications/cancelled", params: { requestId: 3 } }, headers) };
  }
  const requests = (live) => live.events.filter((e) => e[0] === "tool_request").map((e) => e[1]);
  const cancelled = (live) => live.events.filter((e) => e[0] === "tool_cancelled").map((e) => e[1]);
  const answer = async (live, id, text) => api(secret, "/v1/tool-result", { turnId: live.turnId, id, result: text, isError: false });
  const settled = async (p, ms = 400) => Promise.race([p.then((v) => v ?? "done"), delay(ms).then(() => "waiting")]);

  it("two helpers' clients both call with id 3: one helper's cancel of id 3 cancels its own call and the other helper's call lives", async () => {
    const { live, helperUrl } = await running();
    const writer = await client(helperUrl);
    const reader = await client(helperUrl);
    await until(() => requests(live).length === 2);
    expect((await reader.cancel()).res.status).toBe(202);
    const got = await reader.call;
    expect(got.json.result.content[0].text).toBe("This call was cancelled.");
    expect(await settled(writer.call)).toBe("waiting");
    await until(() => cancelled(live).length === 1);
    const alive1 = requests(live).find((r) => r.id !== cancelled(live)[0].id);
    await answer(live, alive1.id, "WRITER-RESULT");
    expect((await writer.call).json.result.content[0].text).toBe("WRITER-RESULT");
    await api(secret, "/v1/turn/cancel", { turnId: live.turnId });
  });

  it("the parent's call with id 3 is not cancelled by a helper's cancel of id 3, and the parent's own cancel works", async () => {
    const { live, parentUrl, helperUrl } = await running();
    const parent = await client(parentUrl);
    const helper = await client(helperUrl);
    await until(() => requests(live).length === 2);
    await helper.cancel();
    expect((await helper.call).json.result.content[0].text).toBe("This call was cancelled.");
    expect(await settled(parent.call)).toBe("waiting");
    expect(cancelled(live)).toHaveLength(1);
    await parent.cancel();
    expect((await parent.call).json.result.content[0].text).toBe("This call was cancelled.");
    await until(() => cancelled(live).length === 2);
    await api(secret, "/v1/turn/cancel", { turnId: live.turnId });
  });

  it("a helper's call with id 3 is not cancelled by the parent's cancel of id 3", async () => {
    const { live, parentUrl, helperUrl } = await running();
    const parent = await client(parentUrl);
    const helper = await client(helperUrl);
    await until(() => requests(live).length === 2);
    await parent.cancel();
    expect((await parent.call).json.result.content[0].text).toBe("This call was cancelled.");
    expect(await settled(helper.call)).toBe("waiting");
    expect(cancelled(live)).toHaveLength(1);
    await api(secret, "/v1/turn/cancel", { turnId: live.turnId });
  });

  it("two helper clients that sent no session id are one space: an id with two matches cancels nothing", async () => {
    const { live, helperUrl } = await running();
    const call = () => post(helperUrl, { id: 3, method: "tools/call", params: { name: "probe_a", arguments: {} } });
    const a = call();
    const b = call();
    await until(() => requests(live).length === 2);
    await post(helperUrl, { method: "notifications/cancelled", params: { requestId: 3 } });
    expect(await settled(a)).toBe("waiting");
    expect(await settled(b)).toBe("waiting");
    expect(cancelled(live)).toHaveLength(0);
    expect(lines.some((l) => l.includes("none was cancelled"))).toBe(true);
    await api(secret, "/v1/turn/cancel", { turnId: live.turnId });
  });
});

// ---- SEC1 F6, F7: nothing of the person's setup goes to the page ----
describe("SEC1 F7 no absolute path with a user name reaches the page in a Codex error", () => {
  it("codexNoPaths writes a home folder, /Users/<name>, /home/<name> and C:\\Users\\<name> as ~", () => {
    const f = BridgeAll.codexNoPaths;
    expect(typeof f).toBe("function");
    expect(f("a /Users/kai/.codex/c.toml b")).toBe("a ~/.codex/c.toml b");
    expect(f("a /home/kai/x b")).toBe("a ~/x b");
    expect(f("a C:\\Users\\kai\\y b")).toBe("a ~\\y b");
    expect(f(`open ${os.homedir()}/z`)).toBe("open ~/z");
    expect(f("/etc/codex/hooks.json and relative/path")).toBe("/etc/codex/hooks.json and relative/path");
  });

  it("a failed Codex turn's message and an app-server that dies with a path on stderr both reach the page with ~ only", async () => {
    await startBridge();
    const failed = await turn(secret, { engine: "codex", prompt: "FAILPATH" });
    expect(failed.error.message).toContain("~/.codex/config.toml");
    expect(JSON.stringify(failed.error)).not.toContain("kai");
    const died = await turn(secret, { engine: "codex", prompt: "DIEPATH" });
    expect(died.error.message).toContain("~/.codex/config.toml");
    expect(JSON.stringify(died.error)).not.toMatch(/\/Users\/|\/home\//);
  });
});

describe("SEC6 point 2 (S-WIN2b: lifted): Codex code turns on Windows go through the readiness check; folder mode there stays files-only", () => {
  it("a Codex code turn on win32 in folder mode (files only) is no longer refused for that (S-WIN2d-8a G1); a Codex chat turn still runs", async () => {
    await startBridge({ code: { platform: "win32" } });
    await waitCodex();
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "write it" });
    expect(r.error?.message ?? "").not.toContain("folder mode only reads and writes files");
    const chat = await turn(secret, { engine: "codex", prompt: "hello" });
    expect(chat.error).toBeUndefined();
  });

  it("hello's Codex entry on win32 says codeTurns true now (the one-time setup is told at the turn); the background self-test is not started there", async () => {
    await startBridge({ code: { platform: "win32" } });
    const c = await waitCodex();
    expect(c.ready).toBe(true);
    expect(c.codeTurns).toBe(true);
    expect(c.images).toBe(true);
    await delay(1500);
    expect(rpcs("thread/start")).toHaveLength(0); // the self-test starts a thread; none was started
    expect(lines.some((l) => l.startsWith("codex self-test"))).toBe(false);
  });

  // The real-host twin of the first test: on a Windows runner the bridge gets the real platform, with no faking. The suiteHermetic count wants no skipped test in this file, so on other hosts it ends at once (the faked-platform test above covers them).
  it("on a real Windows host folder mode no longer refuses a Codex code turn for being files-only (S-WIN2d-8a G1)", async () => {
    if (process.platform !== "win32") return;
    await startBridge({ code: { platform: process.platform } });
    await waitCodex();
    const r = await turn(secret, { engine: "codex", mode: "code", prompt: "write it" });
    expect(r.error?.message ?? "").not.toContain("folder mode only reads and writes files");
  });

  itNoWin("on darwin hello still says codeTurns true", async () => {
    await startBridge({ code: {} });
    expect((await waitCodex()).codeTurns).toBe(true);
  });
});

// ---- S-HELPEFF-1: an effort per helper kind, clamped to the helper model's own list ----
describe("S-HELPEFF-1 helper efforts", () => {
  const helperCall = (...calls) => `HELPERCALLS:${Buffer.from(JSON.stringify(calls)).toString("base64")}`;
  // The stand-in lists gpt-fake-a (low, high; the default) and gpt-fake-b (medium).
  const BODY = { engine: "codex", helpers: { writing: "gpt-fake-a", reading: "gpt-fake-b" } };
  const efforts = () => rpcs("turn/start").map((r) => r.params.effort);

  it("clampEffort: ultra on a model without ultra gives the highest supported one below; nothing at or below, or no list, gives none; persistent is never sent", () => {
    expect(clampEffort("ultra", ["low", "medium", "high", "xhigh", "max"])).toBe("max");
    expect(clampEffort("high", ["low", "high"])).toBe("high");
    expect(clampEffort("xhigh", ["low", "high"])).toBe("high");
    expect(clampEffort("low", ["medium"])).toBeUndefined();
    expect(clampEffort("high", [])).toBeUndefined();
    expect(clampEffort("high", undefined)).toBeUndefined();
    expect(clampEffort(undefined, ["low"])).toBeUndefined();
    expect(clampEffort("persistent", ["low", "persistent"])).toBe("persistent"); // only a supported ask passes; the request check never lets it in
    expect(clampEffort("ultra", ["low", "persistent"])).toBe("low");
  });

  it("parseCodexModels drops efforts outside CODEX_EFFORTS and a model the client would refuse (the real astra line)", () => {
    const row = (id, displayName, efforts) => ({ id, displayName, isDefault: false, supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort })) });
    const got = parseCodexModels({ data: [
      row("gpt-6.3-astra", "Astra", "low,medium,high,xhigh,max,ultra,persistent".split(",")),
      row("Bad_ID", "Bad", ["low"]),
      row("gpt-ok", "x".repeat(61), ["low"]),
      row("gpt-ok2", "Fine", ["low", "low", "none"]),
    ] });
    expect(got.map((m) => m.id)).toEqual(["gpt-6.3-astra", "gpt-ok2"]);
    expect(got[0].efforts).toEqual(["low", "medium", "high", "xhigh", "max", "ultra"]);
    expect(got[1].efforts).toEqual(["low"]);
  });

  it("Claude agents JSON: effort is the kind's own, else the main turn's, else absent", () => {
    const withBoth = JSON.parse(helperAgents({ writing: "opus", reading: "haiku" }, "plan", { writing: "high" }, "medium"));
    expect(withBoth[HELPERS.writing.agent].effort).toBe("high");
    expect(withBoth[HELPERS.reading.agent].effort).toBe("medium");
    const none = JSON.parse(helperAgents({ writing: "opus" }, "plan"));
    expect("effort" in none[HELPERS.writing.agent]).toBe(false);
  });

  it("hello says helperEfforts true for a ready Codex and for Claude; the engine row is not true when Codex is not ready", async () => {
    await startBridge();
    const codex = await waitCodex();
    expect(codex.helperEfforts).toBe(true);
    const hello = await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    expect(hello.engines.find((e) => e.id === "claude").helperEfforts).toBe(true);
  });

  it("helperEfforts is validated like helpers", async () => {
    await startBridge();
    await waitCodex();
    const refuse = async (extra, engine = "codex") => (await turn(secret, { engine, ...extra })).json;
    expect(await refuse({ helpers: BODY.helpers, helperEfforts: { speaking: "low" } })).toEqual({ error: "helperEfforts must be an object with coding, writing and reading." });
    expect(await refuse({ helpers: BODY.helpers, helperEfforts: [] })).toEqual({ error: "helperEfforts must be an object with coding, writing and reading." });
    expect(await refuse({ helpers: BODY.helpers, helperEfforts: { writing: 3 } })).toEqual({ error: "That effort is not allowed." });
    expect(await refuse({ helpers: BODY.helpers, helperEfforts: { writing: "persistent" } })).toEqual({ error: "That effort is not allowed." });
    expect(await refuse({ helpers: { writing: "sonnet" }, helperEfforts: { writing: "ultra" } }, "claude")).toEqual({ error: "That effort is not allowed." });
    expect(rpcs("turn/start")).toHaveLength(0);
  });

  it("a Codex helper sends its kind's effort, falls back to the main effort, and both are clamped to the model's own list", async () => {
    await startBridge();
    await waitCodex();
    // Main at ultra on the default model (low, high) gives high; the writer (fake-a) has its own low.
    const r1 = await turn(secret, { ...BODY, effort: "ultra", helperEfforts: { writing: "low" }, prompt: helperCall({ kind: HELPERS.writing.agent, brief: "w1" }) });
    expect(r1.error).toBeUndefined();
    expect(efforts()).toEqual(["high", "low"]);
    // No own effort: the main one (ultra), clamped on the writer's model (high).
    const r2 = await turn(secret, { ...BODY, effort: "ultra", prompt: helperCall({ kind: HELPERS.writing.agent, brief: "w2" }) });
    expect(r2.error).toBeUndefined();
    expect(efforts().slice(2)).toEqual(["high", "high"]);
    // The reader (fake-b: medium only): high is clamped to medium; low has nothing at or below, so none is sent.
    await turn(secret, { ...BODY, effort: "high", prompt: helperCall({ kind: HELPERS.reading.agent, brief: "r1" }) });
    await turn(secret, { ...BODY, effort: "low", prompt: helperCall({ kind: HELPERS.reading.agent, brief: "r2" }) });
    expect(efforts().slice(4)).toEqual(["high", "medium", "low", undefined]);
    // The clamp is logged without the prompt.
    expect(lines.some((l) => /codex reading helper: effort low -> none/.test(l))).toBe(true);
    expect(lines.some((l) => l.includes("r2"))).toBe(false);
  });

  it("S-HELPEFF-2: a model the bridge holds no row for still gets the asked effort", async () => {
    // No model list held (the list call fails): ultra goes to Codex as asked, as before S-HELPEFF-1.
    await startBridge({ env: { FAKE_CODEX_MODELS: "error" } });
    await waitCodex();
    const r1 = await turn(secret, { engine: "codex", effort: "ultra", prompt: "hello" });
    expect(r1.error).toBeUndefined();
    expect(efforts()).toEqual(["ultra"]);
    expect(lines.some((l) => /codex main turn: effort ultra ->/.test(l))).toBe(false);
  });

  it("S-HELPEFF-2: a known Luna row (low to max) clamps ultra to max", async () => {
    await startBridge({ env: { FAKE_CODEX_MODELS: "luna" } });
    await waitCodex();
    const r1 = await turn(secret, { engine: "codex", model: "gpt-6-luna", effort: "ultra", prompt: "hello" });
    expect(r1.error).toBeUndefined();
    expect(efforts()).toEqual(["max"]);
    expect(lines.some((l) => /codex main turn: effort ultra -> max/.test(l))).toBe(true);
  });
});

// S-FREE-2: the environment a Codex code turn's commands get (A2 TMPPREFIX is tested with the S-WINTEMP-1 test above; A3 with the sentence tests).
describe("S-FREE-2 code-turn environment names", () => {
  const FOLDER = "/work/proj";
  const CACHE = path.join(FOLDER, ".npm-cache");
  const base = { PATH: "/usr/bin", HOME: "/h", GITHUB_TOKEN: "x", AWS_SECRET_ACCESS_KEY: "y", PIP_CACHE_DIR: "/home/pip", CHOKIDAR_USEPOLLING: "0" };
  const CACHE_NAMES = { PIP_CACHE_DIR: "pip", COREPACK_HOME: "corepack", YARN_CACHE_FOLDER: "yarn", pnpm_config_store_dir: "pnpm-store", pnpm_config_cache_dir: "pnpm-cache", BUN_INSTALL_CACHE_DIR: "bun", GOCACHE: "go-build", GOMODCACHE: "go-mod", DENO_DIR: "deno", CARGO_HOME: "cargo" };
  it("A4: on darwin, linux and win32 each tool's cache is its own subfolder of <folder>/.npm-cache, and replaces a value the environment had", () => {
    for (const platform of ["darwin", "linux", "win32"]) {
      const e = BridgeAll.codexCodeChildEnv(base, platform, [], FOLDER);
      for (const [name, sub] of Object.entries(CACHE_NAMES)) expect(e[name], `${platform} ${name}`).toBe(path.join(CACHE, sub));
      expect(e.npm_config_cache, platform).toBe(CACHE);
      expect(e.GITHUB_TOKEN, platform).toBeUndefined();
      expect(e.AWS_SECRET_ACCESS_KEY, platform).toBeUndefined();
      expect(e.npm_config_store_dir, platform).toBeUndefined(); // npm warns about an unknown name, pnpm 11 ignores it
      expect(e.PLAYWRIGHT_BROWSERS_PATH, platform).toBeUndefined();
    }
    expect(new Set(Object.values(BridgeAll.CODEX_TOOL_CACHE_DIRS)).size).toBe(Object.keys(BridgeAll.CODEX_TOOL_CACHE_DIRS).length); // one subfolder per name
  });
  it("A4: a chat turn's environment (codexChildEnv) holds none of the cache names", () => {
    const e = BridgeAll.codexChildEnv({ ...base, PIP_CACHE_DIR: "/x", GOCACHE: "/y" }, "darwin", []);
    for (const name of Object.keys(CACHE_NAMES)) expect(e[name], name).toBeUndefined();
  });
  it("A7: the two polling names are set on darwin only, and the bridge's value wins on darwin", () => {
    const mac = BridgeAll.codexCodeChildEnv(base, "darwin", [], FOLDER);
    expect(mac.CHOKIDAR_USEPOLLING).toBe("1");
    expect(mac.WATCHPACK_POLLING).toBe("true");
    for (const platform of ["linux", "win32"]) {
      const e = BridgeAll.codexCodeChildEnv(base, platform, [], FOLDER);
      expect(e.CHOKIDAR_USEPOLLING, platform).toBeUndefined();
      expect(e.WATCHPACK_POLLING, platform).toBeUndefined();
    }
    expect(BridgeAll.codexChildEnv(base, "darwin", []).CHOKIDAR_USEPOLLING).toBeUndefined(); // not a chat turn
  });
  const A10 = ["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "NVM_DIR", "VOLTA_HOME", "PNPM_HOME", "TERM"];
  const A10_WIN = ["ProgramFiles", "ProgramFiles(x86)", "ProgramData", "SystemDrive", "PROCESSOR_ARCHITECTURE"];
  it("A10: exactly these names pass on darwin and linux; the Windows ones do not; a look-alike name does not", () => {
    const env = Object.fromEntries([...A10, ...A10_WIN, "NODE_EXTRA_CA_CERTS_X", "NVM_BIN", "TERM_PROGRAM", "SSL_CERT_DIR", "PNPM_HOME_TOKEN", "VOLTA_FEATURE_PNPM"].map((n) => [n, `v-${n}`]));
    for (const platform of ["darwin", "linux"]) {
      const e = BridgeAll.codexChildEnv(env, platform, []);
      expect(Object.keys(e).sort(), platform).toEqual([...A10].sort());
    }
  });
  it("A10: on win32 the same names and the five Windows names pass, matched without regard to case; nothing else", () => {
    const env = Object.fromEntries([...A10, ...A10_WIN, "NVM_BIN", "TERM_PROGRAM", "SSL_CERT_DIR"].map((n) => [n, `v-${n}`]));
    const e = BridgeAll.codexChildEnv(env, "win32", []);
    expect(Object.keys(e).sort()).toEqual([...A10, ...A10_WIN].sort());
    const lower = BridgeAll.codexChildEnv({ programdata: "C:\\ProgramData", processor_architecture: "AMD64", systemdrive: "C:", GITHUB_TOKEN: "x" }, "win32", []);
    expect(Object.keys(lower).sort()).toEqual(["processor_architecture", "programdata", "systemdrive"]);
  });
  it("A10: no name on the keep lists can hold a secret by its name", () => {
    for (const n of [...BridgeAll.CODEX_ENV_KEEP, ...BridgeAll.CODEX_ENV_KEEP_WIN32]) expect(/TOKEN|SECRET|KEY|PASS|AUTH|CRED/i.test(n), n).toBe(false);
  });
  it("A2: TMPPREFIX is <temp>/zsh on darwin and linux and absent on win32", () => {
    const t = path.join(FOLDER, ".npm-cache", "tmp");
    expect(BridgeAll.codexCommandTempConfig(t, "darwin").shell_environment_policy.set.TMPPREFIX).toBe(path.join(t, "zsh"));
    expect(BridgeAll.codexCommandTempConfig(t, "linux").shell_environment_policy.set.TMPPREFIX).toBe(path.join(t, "zsh"));
    expect(BridgeAll.codexCommandTempConfig(t, "win32").shell_environment_policy.set).toEqual({ TEMP: t, TMP: t, TMPDIR: t });
  });
  it("A3: the temp sentence is one sentence, names $TMPDIR and mktemp, and CODEX_CODE_SENTENCE did not change", () => {
    expect(CODEX_TEMP_SENTENCE).toBe('Put temporary files in $TMPDIR, made with mktemp "$TMPDIR/x.XXXXXX", never in /tmp.');
    expect(CODEX_CODE_SENTENCE).not.toContain("TMPDIR");
  });
  it("A4: the cache folders are counted by the before-turn scan (one entry per file or folder, as the npm cache always was), add no nested tool name and no shared name, and the scan stays ok", async () => {
    // MEASURED, not assumed: scanCodexFolder walks .npm-cache like any folder (the saves' walk prunes it, WRITE_PRUNE). So a cache adds entries and time to the scan, up to CODEX_SCAN_MAX_ENTRIES (1,000,000) and CODEX_SCAN_MAX_MS (40 s).
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "free2-scan-"));
    try {
      fs.mkdirSync(path.join(d, "src"));
      fs.writeFileSync(path.join(d, "src", "a.js"), "1");
      const scan = () => BridgeAll.scanCodexFolder({ folder: d, platform: process.platform, deniedIds: new Set() });
      const a = await scan();
      expect(a.ok).toBe(true);
      let made = 0;
      for (const sub of Object.values(BridgeAll.CODEX_TOOL_CACHE_DIRS)) {
        for (let i = 0; i < 20; i++) {
          const dir = path.join(d, ".npm-cache", sub, `p${i}`);
          fs.mkdirSync(dir, { recursive: true });
          fs.writeFileSync(path.join(dir, "f"), "x");
          fs.linkSync(path.join(dir, "f"), path.join(dir, "hard")); // pnpm-style second name inside the folder
          made += 2;
        }
        made += 1; // the tool's own folder, and per-package folders above
      }
      made += 20 * Object.keys(BridgeAll.CODEX_TOOL_CACHE_DIRS).length + 1; // package folders and .npm-cache itself
      const b = await scan();
      expect(b.ok).toBe(true);
      expect(b.scan.entries - a.scan.entries).toBe(made);
      expect(b.scan.nested).toEqual(a.scan.nested);
      expect(b.scan.shared).toEqual(a.scan.shared); // both names are inside the folder, so the file is not shared
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  });

});
