// @vitest-environment node
/**
 * Grok chat on the bridge, against the stand-in fake-grok.mjs.
 * Spawn tests skip on Windows: the stand-in is a node script and the turn starts its own process group.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CODEX_NOT_INSTALLED, createBridge, CROSS_CODER_UNKNOWN, DEFAULT_LABEL, fetchCode, GROK_EFFORTS, GROK_TOOL_SENTENCE, grokToolListSentence, pairingBanner, parseCli, serviceInstall } from "./bridge.ts";
import { describeCodeTools } from "./codeBox.ts";
import { GROK_CODE_ITSELF } from "./grokCode.ts";
import {
  GROK_APIKEY_MSG,
  GROK_MODEL_MSG,
  GROK_NONE_MSG,
  GROK_NO_MODEL_MSG,
  GROK_NOT_INSTALLED,
  GROK_PLAN_LIMIT_MSG,
  GROK_REFUSED_MSG,
  grokMissingModelMsg,
  GROK_TOO_OLD,
  GROK_UNREADABLE_MSG,
  GROK_WINDOWS_MSG,
} from "./grokEngine.ts";
import { removeTestDir } from "./testTeardown.mjs";

const itPosix = process.platform === "win32" ? it.skip : it;
vi.setConfig({ testTimeout: 120000, hookTimeout: 120000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE_GROK = path.join(HERE, "fake-grok.mjs");
const FAKE_CLAUDE = path.join(HERE, "fake-claude.mjs");
const FAKE_CODEX = path.join(HERE, "fake-codex.mjs");
const APP = "http://localhost:5197";
const SESSION = "01a2d000-0000-7000-8000-0000000000a1";
const RESEARCH = "Research is not available in this chat.";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 7)]).toString("base64");
const tool = (name) => ({ name, description: name, inputSchema: { type: "object", properties: {} } });

it("gives each tool its arguments, and a plain name when a line or the list does not fit", () => {
  expect(GROK_TOOL_SENTENCE).toContain("Call it directly with the arguments shown");
  expect(GROK_TOOL_SENTENCE).toContain("Use search_tool only for a tool shown without them");
  expect(grokToolListSentence([])).toBe("");
  expect(grokToolListSentence(["a", "b"])).toBe("\nThe gilb tools in this chat:\ngilb__a\ngilb__b");
  const odd = grokToolListSentence([{ name: "odd", inputSchema: { type: "string" } }, { name: "none", inputSchema: null }]);
  expect(odd).toBe("\nThe gilb tools in this chat:\ngilb__odd\ngilb__none");
  const boom = { type: "object" };
  Object.defineProperty(boom, "properties", { get() { throw new Error("boom"); } });
  expect(grokToolListSentence([{ name: "boom", inputSchema: boom }])).toBe("\nThe gilb tools in this chat:\ngilb__boom");
  expect(grokToolListSentence([{ name: "q", inputSchema: { type: "object", properties: { a: { type: "string" } }, required: "a" } }])).toBe("\nThe gilb tools in this chat:\ngilb__q");
  expect(grokToolListSentence([{ name: "z", inputSchema: { type: "object", properties: {} } }])).toContain("gilb__z()");
  const shaped = grokToolListSentence([{
    name: "pick",
    inputSchema: {
      type: "object",
      required: ["kind", "files"],
      properties: {
        kind: { type: "string", enum: ["a", "b", "c"] },
        files: { type: "array", items: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } },
        note: { type: "string" },
        config: { type: "object", properties: { host: { type: "string" }, port: { type: "integer" } }, required: ["host"] },
        tags: { type: "array", items: { type: "string" } },
        many: { type: "string", enum: ["a", "b", "c", "d", "e", "f", "g"] },
      },
    },
  }]);
  expect(shaped).toContain("gilb__pick(kind: a|b|c, files[{path, content}], note?, config?{host, port?}, tags?[], many?)");
  const chat = grokToolListSentence([{ name: "echo", description: "Says hello to the person.", inputSchema: { type: "object", properties: { word: { type: "string" } }, required: ["word"] } }]);
  expect(chat).toContain("gilb__echo(word)");
  expect(chat).not.toContain("Says hello");
  const dropped = grokToolListSentence([{
    name: "long",
    code: true,
    description: `${"W".repeat(190)}.`,
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
  }]);
  expect(dropped).toContain("gilb__long(path)");
  expect(dropped).not.toContain("WWW");
  const props = {};
  const required = [];
  for (let i = 0; i < 40; i++) {
    props[`p${i}`] = { type: "string" };
    required.push(`p${i}`);
  }
  const many = Array.from({ length: 100 }, (_, i) => ({ name: `t${i}`, inputSchema: { type: "object", properties: props, required } }));
  const full = grokToolListSentence(many);
  const lines = full.trim().split("\n").slice(1);
  expect(full.length).toBeLessThanOrEqual(12_000);
  expect(full.startsWith("\nThe gilb tools in this chat:\ngilb__t0(")).toBe(true);
  expect(lines.every((l) => l.length <= 200)).toBe(true);
  expect(lines.some((l) => /^gilb__t\d+$/.test(l))).toBe(true);
  const code = grokToolListSentence(describeCodeTools().map((t) => ({ name: t.name, inputSchema: t.inputSchema, description: t.description, code: true })));
  expect(code).toContain("gilb__code_write(path, content) Write a file in the project folder.");
  expect(code).toContain("gilb__code_run(command, timeout_seconds?, background?) Run a command in the project folder with /bin/bash -c and no stdin.");
  expect(code).toContain("gilb__code_read(path, offset?, limit?) Read a text file in the project folder, with line numbers.");
  expect(code).toContain("gilb__code_edit(path, old, new, all?) Replace old with new in a file in the project folder.");
  expect(code).toContain("gilb__code_list(path?, depth?) List files under a path in the project folder.");
  expect(code).toContain("gilb__code_search(pattern, path?, glob?) Search file contents in the project folder with a regular expression.");
  expect(code).toContain("gilb__code_output(id) The output so far of a background command started by code_run.");
  expect(code).toContain("gilb__code_stop(id) Stop a background command and its child processes, and return the output so far.");
  for (const line of code.trim().split("\n").slice(1)) expect(line.length).toBeLessThanOrEqual(200);
});

let dir;
let state;
let work = "";
let bridge;
let base;
let secret;
let grokLog;
let claudeLog;
let codexLog;
let lines;
let envBox;
let open = [];
let kids = [];

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => {
  for (let i = 0; i < ms / 25; i++) {
    const v = await fn();
    if (v) return v;
    await delay(25);
  }
  throw new Error("timed out waiting");
};
const dead = (pid) => {
  try { process.kill(pid, 0); return false; } catch { return true; }
};
const readRows = (file) => {
  if (!file || !fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l)]; } catch { return []; }
  });
};
const rows = () => readRows(grokLog);
const boots = () => rows().filter((r) => r.event === "boot");
const agents = () => boots().filter((r) => Array.isArray(r.argv) && r.argv.includes("agent"));
const claudeRuns = () => readRows(claudeLog).filter((r) => r.event === "run");
const grokOf = (h) => h.engines?.find((e) => e.id === "grok");

function expectCleanBoots() {
  if (!work) return;
  for (const b of boots()) {
    expect(b.canary).toBe(false);
    expect(b.envNames).not.toContain("XAI_API_KEY");
    expect(b.envNames).toContain("GROK_HOME");
    expect(b.cwd).toBe(work);
  }
}

async function startBridge(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-grok-")));
  state = path.join(dir, "state");
  work = path.join(dir, "work");
  fs.mkdirSync(state);
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(dir, "codex-home"));
  grokLog = path.join(dir, "grok.log");
  claudeLog = path.join(dir, "claude.log");
  codexLog = path.join(dir, "codex.log");
  lines = [];
  envBox = {
    ...process.env,
    FAKE_GROK_LOG: grokLog,
    FAKE_GROK_TOOLS: "search_tool,use_tool",
    FAKE_GROK_SCRIPT: extra.script ?? "ok",
    FAKE_CLAUDE_LOG: claudeLog,
    FAKE_CODEX_LOG: codexLog,
    CODEX_HOME: path.join(dir, "codex-home"),
    XAI_API_KEY: "GROK-CANARY-VALUE",
    ...(extra.env ?? {}),
  };
  // FAKE_GROK_HANG is named up front: a later hello sets it on this same env object, and a name absent from the keep list never reaches the child.
  const keep = [...new Set([...Object.keys(envBox).filter((n) => n.startsWith("FAKE_GROK_") || n.startsWith("FAKE_CODEX_")), "FAKE_GROK_HANG"])];
  bridge = createBridge({
    port: 0,
    claudeBin: FAKE_CLAUDE,
    ...(extra.grok === false ? {} : { grokBin: extra.grokBin ?? FAKE_GROK }),
    ...(extra.codex ? { codexBin: FAKE_CODEX } : {}),
    ...(extra.anyModel ? { grokAnyModel: true } : {}),
    allowedOrigins: [APP],
    workDir: work,
    stateDir: state,
    home: dir,
    log: (l) => lines.push(String(l)),
    ...(extra.now ? { now: extra.now } : {}),
    ...(extra.diag ? { diag: true } : {}),
    platformOpts: {
      ...(extra.platform ? { platform: extra.platform } : {}),
      grokKeepEnv: keep,
      ...(extra.codex ? { codexKeepEnv: keep } : {}),
    },
    env: envBox,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}

afterEach(async () => {
  expectCleanBoots();
  for (const t of open) t.close();
  open = [];
  await bridge?.close();
  bridge = undefined;
  for (const k of kids) { try { k.kill("SIGTERM"); } catch { /* already gone */ } }
  await Promise.all(kids.map((k) => new Promise((r) => {
    if (k.exitCode !== null || k.signalCode !== null) return r();
    const t = setTimeout(() => { try { k.kill("SIGKILL"); } catch { /* already gone */ } r(); }, 3000);
    k.once("exit", () => { clearTimeout(t); r(); });
  })));
  kids = [];
  if (dir) await removeTestDir(dir);
  dir = undefined;
  work = "";
});

const pairedHello = async () => (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
const waitGrok = async () => grokOf(await until(async () => {
  const h = await pairedHello();
  const g = grokOf(h);
  return g && !g.checking ? h : null;
}));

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

async function openTurn(sec, extra) {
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
        }
      }
    } catch { /* hung up */ }
  })();
  return t;
}

const postResult = (turnId, id, result) => fetch(`${base}/v1/tool-result`, {
  method: "POST",
  headers: { "content-type": "application/json", "x-bridge-secret": secret },
  body: JSON.stringify({ turnId, id, result, isError: false }),
});

describe("Grok on the bridge", () => {
  itPosix("hello when Grok is not installed starts nothing", async () => {
    await startBridge({ grok: false });
    const g = grokOf(await pairedHello());
    expect(g).toMatchObject({ id: "grok", name: "Grok", installed: false, ready: false, supported: false, account: "unknown", version: null, models: [], images: false, reason: GROK_NOT_INSTALLED, billing: "grok-subscription", codeTurns: false, delegateCoding: false, research: false, approvals: ["session"], efforts: [...GROK_EFFORTS] });
    expect(g.checking).toBeUndefined();
    expect(boots()).toEqual([]);
  });

  itPosix("hello when Grok is too old", async () => {
    await startBridge({ env: { FAKE_GROK_VERSION: "1.0.0" } });
    const g = await waitGrok();
    expect(g).toMatchObject({ installed: true, version: "1.0.0", supported: false, ready: false, account: "unknown", images: false, reason: GROK_TOO_OLD });
  });

  itPosix("hello when Grok is signed out", async () => {
    await startBridge({ env: { FAKE_GROK_SIGNIN: "none", FAKE_GROK_INIT: "none" } });
    const g = await waitGrok();
    expect(g).toMatchObject({ installed: true, supported: true, account: "none", ready: false, images: false, reason: GROK_NONE_MSG });
  });

  itPosix("hello when Grok is an API key", async () => {
    await startBridge({ env: { FAKE_GROK_SIGNIN: "apiKey", FAKE_GROK_INIT: "apiKey" } });
    const g = await waitGrok();
    expect(g).toMatchObject({ installed: true, supported: true, account: "apiKey", ready: false, images: false, reason: GROK_APIKEY_MSG });
  });

  itPosix("hello when the account has Grok 4.7 and an older 4", async () => {
    await startBridge({ env: { FAKE_GROK_MODELS: "grok-4.7,grok-4.6" } });
    const g = await waitGrok();
    expect(g).toMatchObject({ installed: true, supported: true, account: "grok", ready: true, images: true });
    expect(g.reason).toBeUndefined();
    expect(g.models.map((m) => m.id)).toEqual(["grok-4.7"]);
    expect(g.models.filter((m) => m.default).map((m) => m.id)).toEqual(["grok-4.7"]);
  });

  it("the pairing lines name the person's AI, for a terminal, a file, and --code", () => {
    const banner = pairingBanner("ABC-DEF", true, "node bridge.mjs --code");
    const file = pairingBanner("ABC-DEF", false, "node bridge.mjs --code");
    expect(banner).toContain("press Connect, choose your AI, and type this code.");
    expect(file).toContain("press Connect, choose your AI, and type that code.");
    expect(banner).not.toContain("Claude Code");
    expect(file).not.toContain("Claude Code");
    expect(fetchCode.toString()).toContain("choose your AI, and type it.");
  });

  itPosix("hello when the first check dies after the sign-in was read", async () => {
    await startBridge({ script: "die" });
    const g = await waitGrok();
    expect(g.account).toBe("unknown");
    expect(g.models).toEqual([]);
    expect(g.ready).toBe(false);
    expect(g.reason).toBe(GROK_UNREADABLE_MSG);
    expect(g.reason).not.toBe(GROK_NO_MODEL_MSG);
  });

  itPosix("hello when the account is older than Grok 4.7", async () => {
    await startBridge({ env: { FAKE_GROK_MODELS: "grok-4.6,grok-4.5" } });
    const g = await waitGrok();
    expect(g).toMatchObject({ installed: true, supported: true, account: "grok", ready: false, models: [], images: false, reason: GROK_NO_MODEL_MSG });
  });

  itPosix("hello when ready, then a failed probe keeps that answer, and the probe session folder is gone", async () => {
    let clock = 0;
    await startBridge({ now: () => clock });
    const g = await waitGrok();
    expect(g).toMatchObject({
      id: "grok", name: "Grok", installed: true, version: "1.0.77", supported: true, account: "grok", ready: true,
      billing: "grok-subscription", efforts: ["low", "medium", "high", "xhigh", "max"], codeTurns: process.platform === "darwin", images: true,
      delegateCoding: false, approvals: process.platform === "darwin" ? ["session", "each-write"] : ["session"], research: false,
    });
    expect(g.reason).toBeUndefined();
    expect(g.checking).toBeUndefined();
    expect(g.models.filter((m) => m.default).map((m) => m.id)).toEqual(["grok-10"]);
    expect(g.models.map((m) => m.id)).toEqual(expect.arrayContaining(["grok-5-beta", "grok-5", "grok-4.7", "grok-10"]));
    const cwd = path.join(state, "grok-home", "sessions", "cwd");
    expect(fs.existsSync(cwd)).toBe(true);
    expect(fs.existsSync(path.join(cwd, SESSION))).toBe(false);
    envBox.FAKE_GROK_HANG = "1";
    clock = 31000;
    const again = grokOf(await pairedHello());
    expect(again.checking).toBe(true);
    expect(again.ready).toBe(true);
    expect(again.reason).toBeUndefined();
    const kept = await waitGrok();
    expect(kept.ready).toBe(true);
    expect(kept.reason).toBeUndefined();
    expect(kept.models.filter((m) => m.default).map((m) => m.id)).toEqual(["grok-10"]);
    expect(lines.some((l) => l.startsWith("grok probe failed; the good result"))).toBe(true);
    expect(fs.existsSync(path.join(cwd, SESSION))).toBe(false);
  });

  itPosix("hello and a turn on the Grok 5 stand-in", async () => {
    await startBridge({ env: { FAKE_GROK_PROFILE: "five" } });
    const g = await waitGrok();
    expect(g.account).toBe("grok");
    expect(g.ready).toBe(true);
    expect(g.models.map((m) => m.id)).toEqual(["grok-5-beta", "grok-4.7"]);
    expect(g.models.find((m) => m.default).id).toBe("grok-5-beta");
    expect(g.models.find((m) => m.id === "grok-4.7").default).toBe(false);
    expect(g.models.find((m) => m.id === "grok-5-beta").efforts).toEqual(["low", "medium", "high", "xhigh", "max"]);
    const plain = await turn(secret, { engine: "grok", prompt: "hello", effort: "max" });
    expect(plain.message.model).toBe("grok-5-beta");
    expect(plain.message.usage.contextWindow).toBe(576000);
    expect(rows().some((r) => r.method === "session/set_config_option" && r.configId === "model" && r.value === "grok-5-beta")).toBe(true);
    expect(rows().some((r) => r.method === "session/set_config_option" && r.configId === "reasoning_effort" && r.value === "max")).toBe(true);
    const stayed = await turn(secret, { engine: "grok", prompt: "stay", model: "grok-4.7", sessionId: plain.message.sessionId });
    expect(stayed.message.model).toBe("grok-4.7");
    expect(rows().filter((r) => r.method === "session/set_config_option" && r.configId === "model").map((r) => r.value)).not.toContain("grok-4.7");
    const raised = await turn(secret, { engine: "grok", prompt: "up", sessionId: plain.message.sessionId });
    expect(raised.message.model).toBe("grok-5-beta");
    expect(rows().filter((r) => r.method === "session/resume")).toHaveLength(2);
  });

  itPosix("hello with --grok-any-model still defaults to the highest version", async () => {
    await startBridge({ anyModel: true });
    const g = await waitGrok();
    expect(g.ready).toBe(true);
    expect(g.models.filter((m) => m.default).map((m) => m.id)).toEqual(["grok-10"]);
    expect(g.models.some((m) => m.id === "grok-4.7")).toBe(true);
    expect(g.images).toBe(true);
  });

  it("hello on Windows starts no Grok process", async () => {
    await startBridge({ platform: "win32" });
    const g = await waitGrok();
    expect(g.ready).toBe(false);
    expect(boots()).toEqual([]);
    expect([GROK_WINDOWS_MSG, GROK_NOT_INSTALLED]).toContain(g.reason);
    if (g.installed) expect(g.reason).toBe(GROK_WINDOWS_MSG);
  });

  itPosix("a chat turn relays a gilb tool, the next turn resumes, and --diag names grok", async () => {
    await startBridge({ script: "call-gilb", diag: true });
    await waitGrok();
    const first = await openTurn(secret, { engine: "grok", prompt: "say pine", tools: [tool("echo_word")] });
    await until(() => first.events.some((e) => e[0] === "tool_request"));
    const call = first.events.find((e) => e[0] === "tool_request")[1];
    expect(call.name).toBe("echo_word");
    await postResult(first.turnId, call.id, "pine-back");
    await first.done;
    const status = first.events.find((e) => e[0] === "status")[1];
    expect(status).toEqual({ engine: "grok", account: "grok", tools: ["echo_word"], mcpServers: [{ name: "gilb", tools: 1 }], model: "grok-10" });
    const msg = first.events.find((e) => e[0] === "message")[1];
    expect(msg).toMatchObject({
      role: "assistant", content: "CALLED", model: "grok-10", payer: "person-grok", engine: "grok", sessionId: SESSION,
      usage: { model: "grok-10", contextWindow: 256000, inputTokens: 2, outputTokens: 4, cacheReadInputTokens: 1 },
      replyStats: { models: [{ model: "grok-10", inputTokens: 2, outputTokens: 4, cacheReadInputTokens: 1 }] },
    });
    expect(msg.usage.cacheCreationInputTokens).toBeUndefined();
    expect(msg.usage.reasoningTokens).toBeUndefined();
    expect(msg.effort).toBeUndefined();
    expect(lines.some((l) => l.startsWith("diag turn-start engine=grok"))).toBe(true);
    expect(lines.some((l) => l.startsWith("diag turn-end engine=grok"))).toBe(true);
    const second = await openTurn(secret, { engine: "grok", prompt: "SECOND", sessionId: msg.sessionId, tools: [tool("echo_word")] });
    await until(() => second.events.some((e) => e[0] === "tool_request"));
    const again = second.events.find((e) => e[0] === "tool_request")[1];
    await postResult(second.turnId, again.id, "again");
    await second.done;
    const resumed = second.events.find((e) => e[0] === "message")[1];
    expect(resumed.sessionId).toBe(msg.sessionId);
    expect(rows().some((r) => r.method === "session/resume" && r.sessionId === msg.sessionId)).toBe(true);
  });

  itPosix("an unknown session starts again with the history text", async () => {
    await startBridge({ script: "unknown-resume" });
    await waitGrok();
    const id = "01a2d000-0000-7000-8000-0000000000b2";
    const t = await turn(secret, { engine: "grok", sessionId: id, history: "OLD-THREAD", prompt: "now" });
    expect(t.message.content).toBe("OK.");
    expect(t.message.sessionId).not.toBe(id);
    expect(rows().some((r) => r.method === "session/resume" && r.sessionId === id)).toBe(true);
    expect(rows().some((r) => r.method === "session/prompt" && r.promptHasHistory === true)).toBe(true);
  });

  itPosix("Stop ends the turn", async () => {
    await startBridge({ script: "slow", env: { FAKE_GROK_DELAY_MS: "20000" } });
    await waitGrok();
    const t = await openTurn(secret, { engine: "grok", prompt: "wait" });
    await until(() => t.turnId && agents().length > 1);
    const pids = boots().map((b) => b.pid);
    const res = await fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: t.turnId }) });
    expect((await res.json()).cancelled).toBe(true);
    await t.done;
    expect(t.events.find((e) => e[0] === "error")[1].message).toBe("The turn was cancelled.");
    await until(() => pids.every(dead));
  });

  itPosix("a hand-off runs on Grok, with its own system text, and its answer is the tool result", async () => {
    await startBridge({ script: "call-gilb" });
    await waitGrok();
    const parent = await openTurn(secret, { engine: "grok", model: "grok-5", effort: "low", prompt: "PARENT please", tools: [tool("run_named_role")] });
    await until(() => parent.events.some((e) => e[0] === "tool_request"));
    const call = parent.events.find((e) => e[0] === "tool_request")[1];
    expect(call.name).toBe("run_named_role");
    const hop = await turn(secret, { engine: "grok", prompt: "HOP-TURN answer", system: "You are the hop.", parentTurnId: parent.turnId, parentCallId: call.id });
    expect(hop.message).toMatchObject({ content: "HOP-ANSWER", engine: "grok", model: "grok-5", effort: "low", payer: "person-grok" });
    expect(hop.message.usage).toBeUndefined();
    const rich = await turn(secret, { engine: "grok", prompt: "HOP-TURN standard", system: "You are the hop.", parentTurnId: parent.turnId, parentCallId: call.id, tools: [tool("read_record")] });
    expect(rich.message.content).toBe("HOP-ANSWER");
    await postResult(parent.turnId, call.id, hop.message.content);
    await parent.done;
    expect(parent.events.find((e) => e[0] === "message")[1].content).toBe("HOP-ANSWER");
    const text = rows().filter((r) => (r.method === "session/new" || r.method === "session/resume") && r.overrideChars > 0);
    const main = text.find((r) => r.overrideHasMain === true);
    const nested = text.find((r) => r.overrideHasList === false);
    const withStandard = text.find((r) => r.overrideHasDepth === true);
    expect(main).toMatchObject({ overrideHasGrok: true, overrideHasChat: true, overrideHasDepth: false, overrideHasList: true, overrideHasNamed: true });
    expect(nested).toMatchObject({ overrideHasGrok: true, overrideHasChat: false, overrideHasDepth: false, overrideHasMain: false, overrideHasList: false, overrideHasNamed: false });
    expect(withStandard).toMatchObject({ overrideHasGrok: true, overrideHasChat: true, overrideHasDepth: true, overrideHasMain: false, overrideHasList: true, overrideHasNamed: false });
    expect(rows().some((r) => r.method === "session/new" && r.overrideChars === 0)).toBe(true);
  });

  itPosix("a chat turn is told the hand-off sentence only when it has run_named_role", async () => {
    await startBridge();
    await waitGrok();
    const none = await turn(secret, { engine: "grok", prompt: "none", tools: [] });
    const standard = await turn(secret, { engine: "grok", prompt: "standard", tools: [tool("find_standard")] });
    const role = await turn(secret, { engine: "grok", prompt: "role", tools: [tool("run_named_role")] });
    expect([none.status, standard.status, role.status]).toEqual([200, 200, 200]);
    const text = rows().filter((r) => r.method === "session/new" && r.overrideChars > 0);
    const bare = text.find((r) => r.overrideHasList === false);
    const mid = text.find((r) => r.overrideHasList === true && r.overrideHasNamed === false);
    const named = text.find((r) => r.overrideHasNamed === true);
    expect(bare).toMatchObject({ overrideHasChat: true, overrideHasMain: false, overrideHasDepth: false, overrideHasGrok: true });
    expect(mid).toMatchObject({ overrideHasChat: true, overrideHasMain: false, overrideHasDepth: false, overrideHasGrok: true });
    expect(named).toMatchObject({ overrideHasChat: true, overrideHasMain: true, overrideHasDepth: false, overrideHasGrok: true });
  });

  itPosix("four hand-offs at once share one private home", async () => {
    await startBridge({ script: "call-gilb" });
    await waitGrok();
    const parent = await openTurn(secret, { engine: "grok", prompt: "PARENT FOUR", tools: [tool("run_named_role")] });
    await until(() => parent.events.filter((e) => e[0] === "tool_request").length === 4);
    const calls = parent.events.filter((e) => e[0] === "tool_request").map((e) => e[1]);
    const hops = await Promise.all(calls.map((c) => turn(secret, { prompt: "HOP-TURN piece", system: "You are the hop.", parentTurnId: parent.turnId, parentCallId: c.id })));
    expect(hops.map((h) => h.message.content)).toEqual(["HOP-ANSWER", "HOP-ANSWER", "HOP-ANSWER", "HOP-ANSWER"]);
    expect(hops.every((h) => h.message.engine === "grok" && h.message.usage === undefined)).toBe(true);
    await Promise.all(calls.map((c, i) => postResult(parent.turnId, c.id, hops[i].message.content)));
    await parent.done;
    expect(parent.events.find((e) => e[0] === "message")[1].content.split("\n").sort()).toEqual(["HOP-ANSWER", "HOP-ANSWER", "HOP-ANSWER", "HOP-ANSWER"]);
    expect(fs.existsSync(path.join(state, "grok-home"))).toBe(true);
    expect(fs.existsSync(path.join(state, "grok-hops"))).toBe(false);
    const homes = new Set(agents().map((b) => b.cwd));
    expect([...homes]).toEqual([work]);
  });

  itPosix("each Grok refusal starts no child", async () => {
    await startBridge();
    await waitGrok();
    const before = agents().length;
    const ask = async (extra) => {
      const res = await fetch(`${base}/v1/turn`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-bridge-secret": secret },
        body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...extra }),
      });
      return { status: res.status, json: await res.json() };
    };
    const noFolder = await ask({ engine: "grok", mode: "code" });
    expect(noFolder.status).toBe(409);
    expect(noFolder.json.error).toBe("This bridge has no code folder. Start it with --workspace <folder>.");
    const cases = [
      [{ engine: "grok", delegateCoding: true }, GROK_CODE_ITSELF],
      [{ engine: "grok", helpers: { writing: "opus" } }, GROK_CODE_ITSELF],
      [{ engine: "grok", helperEfforts: { writing: "low" } }, GROK_CODE_ITSELF],
      [{ engine: "grok", helpers: { coding: { engine: "grok", model: "grok-5" } } }, CROSS_CODER_UNKNOWN],
      [{ engine: "grok", model: "gpt-4" }, GROK_MODEL_MSG],
      [{ engine: "grok", model: "grok-4.6" }, GROK_MODEL_MSG],
      [{ engine: "grok", model: "grok-9" }, GROK_MODEL_MSG],
      [{ engine: "grok", model: 1 }, GROK_MODEL_MSG],
      [{ engine: "grok", effort: "ultra" }, GROK_MODEL_MSG],
    ];
    for (const [body, error] of cases) {
      const res = await ask(body);
      expect(res.status).toBe(400);
      expect(res.json.error).toBe(error);
    }
    expect(agents().length).toBe(before);
  });

  itPosix("a web turn on a Grok parent is refused and starts no child", async () => {
    await startBridge({ script: "slow", env: { FAKE_GROK_DELAY_MS: "20000" } });
    await waitGrok();
    const parent = await openTurn(secret, { engine: "grok", prompt: "wait" });
    // `start` is sent before the child exists. Wait until that child has reported, then the refusal must add none.
    await until(() => parent.events.some((e) => e[0] === "status"));
    const before = agents().length;
    const res = await fetch(`${base}/v1/turn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-bridge-secret": secret },
      body: JSON.stringify({ system: "You are the agent.", prompt: "look", engine: "grok", web: 1, parentTurnId: parent.turnId, tools: [] }),
    });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(RESEARCH);
    expect(agents().length).toBe(before);
    await fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ turnId: parent.turnId }) });
    await parent.done;
  });

  itPosix("an effort the model does not list is clamped, and the message keeps the one that was asked", async () => {
    await startBridge();
    await waitGrok();
    const t = await turn(secret, { engine: "grok", model: "grok-5", effort: "max", prompt: "hi" });
    expect(t.status).toBe(200);
    expect(t.message.effort).toBe("max");
    expect(t.message.model).toBe("grok-5");
    expect(rows().some((r) => r.method === "session/set_config_option" && r.configId === "reasoning_effort" && r.value === "xhigh")).toBe(true);
  });

  itPosix("a picture is sent to Grok", async () => {
    await startBridge();
    await waitGrok();
    const t = await turn(secret, { engine: "grok", prompt: "", images: [{ mediaType: "image/png", data: PNG }] });
    expect(t.message.content).toBe("OK.");
    const prompt = rows().find((r) => r.method === "session/prompt" && Array.isArray(r.blocks) && r.blocks.includes("image"));
    expect(prompt.blocks).toEqual(["image", "text"]);
  });

  itPosix("a plan limit and a filter sentence are Grok's own", async () => {
    await startBridge();
    await waitGrok();
    envBox.FAKE_GROK_SCRIPT = "http429";
    const limited = await turn(secret, { engine: "grok", prompt: "hi" });
    expect(limited.error.message).toBe(GROK_PLAN_LIMIT_MSG);
    envBox.FAKE_GROK_SCRIPT = "http403";
    const refused = await turn(secret, { engine: "grok", prompt: "hi" });
    expect(refused.error.message).toBe(GROK_REFUSED_MSG);
  });

  itPosix("a model the account no longer has is named, at set and at the prompt", async () => {
    await startBridge({ env: { FAKE_GROK_MODELS: "grok-9.9,grok-4.7" } });
    await waitGrok();
    envBox.FAKE_GROK_SCRIPT = "missing-model";
    const atSet = await turn(secret, { engine: "grok", model: "grok-9.9", prompt: "hi" });
    expect(atSet.error.message).toBe(grokMissingModelMsg("grok-9.9"));
    expect(atSet.error.message).not.toBe("Grok: Internal error");
    expect(atSet.error.message).not.toBe(GROK_MODEL_MSG);
    envBox.FAKE_GROK_SCRIPT = "missing-model-prompt";
    const atPrompt = await turn(secret, { engine: "grok", model: "grok-9.9", prompt: "hi" });
    expect(atPrompt.error.message).toBe(grokMissingModelMsg("grok-9.9"));
    expect(atPrompt.error.message).not.toBe("Grok: Internal error");
  });

  itPosix("a turn with no engine still runs Claude, a codex turn still runs Codex, and an unknown engine starts neither", async () => {
    await startBridge({ codex: true });
    await waitGrok();
    const claude = await turn(secret, { prompt: "hi" });
    expect(claude.message.payer).toBe("person-claude-code");
    expect(claudeRuns().length).toBeGreaterThan(0);
    const gBefore = agents().length;
    const cBefore = readRows(codexLog).length;
    const runsBefore = claudeRuns().length;
    const codex = await turn(secret, { engine: "codex", prompt: "hi" });
    expect(codex.message.engine).toBe("codex");
    expect(readRows(codexLog).length).toBeGreaterThan(cBefore);
    expect(agents().length).toBe(gBefore);
    const unknown = await turn(secret, { engine: "something-new", prompt: "hi" });
    expect(unknown.status).toBe(400);
    expect(unknown.json.error).toBe("That engine is not known.");
    expect(claudeRuns().length).toBe(runsBefore);
    expect(agents().length).toBe(gBefore);
  });

  itPosix("close leaves no Grok process", async () => {
    await startBridge({ script: "slow", env: { FAKE_GROK_DELAY_MS: "20000" } });
    await waitGrok();
    const t = await openTurn(secret, { engine: "grok", prompt: "wait" });
    await until(() => t.turnId && agents().some((b) => !dead(b.pid)));
    const pids = boots().map((b) => b.pid);
    await bridge.close();
    bridge = undefined;
    await until(() => pids.every(dead));
  });
});

describe("Grok does not hold the start", () => {
  const BUILT = path.join(HERE, "..", "bridge", "bridge.mjs");
  const CODEX_NOT = CODEX_NOT_INSTALLED;

  async function freePort() {
    for (;;) {
      const p = await new Promise((resolve) => {
        const s = net.createServer();
        s.listen(0, "127.0.0.1", () => { const n = s.address().port; s.close(() => resolve(n)); });
      });
      if (p !== 47821) return p;
    }
  }

  function darwinDeps(home, extra = {}) {
    return {
      launchctl: async () => ({ code: 0, out: "" }),
      uid: 501,
      home,
      nodePath: "/opt/node/bin/node",
      file: "/Users/p/.gilb-claude-code-bridge.mjs",
      env: { PATH: "/usr/bin" },
      platform: "darwin",
      sleep: async () => {},
      check: async () => ({ ok: true, info: { subscriptionType: "max" } }),
      checkCodex: async () => ({ ok: true, info: { version: "0.174.0", plan: "plus" } }),
      resolveCodex: () => "/opt/codex",
      ...extra,
    };
  }

  it("install waits at most the cap for Grok when Claude is ready, records the path, and does not bill it", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-grok-install-"));
    const started = Date.now();
    const out = await serviceInstall(parseCli(["--install", "--claude", FAKE_CLAUDE]), darwinDeps(dir, {
      checkGrok: () => new Promise(() => {}),
      resolveGrok: () => "/opt/grok",
      grokInstallCapMs: 200,
    }));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(out.ok).toBe(true);
    expect(out.message).toContain("Grok: not checked yet");
    expect(out.message).not.toContain("the person's Grok subscription");
    const plist = fs.readFileSync(path.join(dir, "Library", "LaunchAgents", `${DEFAULT_LABEL}.plist`), "utf8");
    expect(plist).toContain("<string>--grok</string>");
    expect(plist).toContain("<string>/opt/grok</string>");
  });

  it("install still waits for Grok when neither Claude nor Codex is ready", async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-grok-install-"));
    const out = await serviceInstall(parseCli(["--install", "--claude", "no-such-claude"]), darwinDeps(dir, {
      check: async () => ({ ok: false, reason: "Claude Code is not signed in." }),
      checkCodex: async () => ({ ok: false, installed: false, reason: CODEX_NOT }),
      resolveCodex: () => null,
      checkGrok: () => new Promise((r) => setTimeout(() => r({ ok: true, info: { version: "1.0.77" } }), 300)),
      resolveGrok: () => "/opt/grok",
      grokInstallCapMs: 40,
    }));
    expect(out.ok).toBe(true);
    expect(out.message).toContain("the person's Grok subscription");
    expect(out.message).not.toContain("not checked yet");
    const plist = fs.readFileSync(path.join(dir, "Library", "LaunchAgents", `${DEFAULT_LABEL}.plist`), "utf8");
    expect(plist).toContain("<string>/opt/grok</string>");
  });

  itPosix("a grok that never answers does not hold a ready Claude: hello within 5 s", async () => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-grok-start-")));
    const state = path.join(dir, "state");
    const hang = path.join(dir, "hang-grok.mjs");
    const pidFile = path.join(dir, "hang.pid");
    fs.writeFileSync(hang, `import fs from "node:fs";\nfs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1e9);\n`);
    const port = await freePort();
    const started = Date.now();
    let out = "";
    const child = spawn(process.execPath, [BUILT, "--port", String(port), "--state-dir", state, "--claude", FAKE_CLAUDE, "--codex", "/no/such", "--grok", hang], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: dir } });
    kids.push(child);
    child.stdout.on("data", (b) => { out += b; });
    child.stderr.on("data", (b) => { out += b; });
    const hello = await until(async () => {
      if (Date.now() - started > 5000) return "late";
      try {
        const res = await fetch(`http://127.0.0.1:${port}/v1/hello`, { signal: AbortSignal.timeout(400) });
        if (res.ok) return await res.json();
      } catch { /* not listening yet */ }
      return null;
    }, 6000);
    expect(hello).not.toBe("late");
    expect(hello.bridge).toBe("gilb-claude-code-bridge");
    expect(Date.now() - started).toBeLessThan(5000);
    await until(() => out.includes("Grok: checking in the background"));
    const status = JSON.parse(await until(() => { try { return fs.readFileSync(path.join(state, "status.json"), "utf8"); } catch { return ""; } }));
    expect(status.billing).not.toContain("Grok subscription");
    await until(() => fs.existsSync(pidFile), 4000);
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
  });

  itPosix("with neither Claude nor Codex ready, the bridge waits for Grok and starts when Grok is ready", async () => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-grok-start-")));
    const state = path.join(dir, "state");
    const delayed = path.join(dir, "delay-grok.mjs");
    fs.writeFileSync(delayed, `import { spawn } from "node:child_process";\nconst fake = ${JSON.stringify(FAKE_GROK)};\nconst ms = process.argv.includes("--version") ? 1200 : 0;\nsetTimeout(() => {\n  const child = spawn(process.execPath, [fake, ...process.argv.slice(2)], { stdio: "inherit" });\n  child.on("exit", (code) => process.exit(code === null ? 1 : code));\n}, ms);\n`);
    const port = await freePort();
    const started = Date.now();
    let out = "";
    const child = spawn(process.execPath, [BUILT, "--port", String(port), "--state-dir", state, "--claude", "/no/such", "--codex", "/no/such", "--grok", delayed], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, HOME: dir } });
    kids.push(child);
    child.stdout.on("data", (b) => { out += b; });
    child.stderr.on("data", (b) => { out += b; });
    await delay(400);
    let early = false;
    try { early = (await fetch(`http://127.0.0.1:${port}/v1/hello`, { signal: AbortSignal.timeout(200) })).ok; } catch { early = false; }
    expect(early).toBe(false);
    const hello = await until(async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/v1/hello`, { signal: AbortSignal.timeout(400) });
        if (res.ok) return await res.json();
      } catch { /* still waiting on Grok */ }
      return null;
    }, 20000);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    expect(hello.bridge).toBe("gilb-claude-code-bridge");
    await until(() => out.includes("Grok: your own `grok` 1.0.77"));
    const status = JSON.parse(fs.readFileSync(path.join(state, "status.json"), "utf8"));
    expect(status.billing).toContain("the person's Grok subscription");
  });
});
