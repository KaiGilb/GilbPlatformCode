#!/usr/bin/env node
/**
 * A stand-in for the `grok` CLI, for the bridge's hermetic tests.
 * Speaks the shapes measured on grok 1.0.77, 2027-01-01 (probe runs b1 and b1b, and b2/when.json):
 * `--version`, `models`, and `agent … stdio` as JSON-RPC 2.0, one object per line, with "jsonrpc":"2.0".
 *
 * Measured and copied: the three `grok models` sentences; initialize authMethods for a subscription
 * (cached_token and grok.com, defaultAuthMethodId cached_token) and for signed-out (grok.com only,
 * default null); session/new configOptions selects; tool_call / tool_call_update / request_permission
 * field names; prompt blocks; the 403 error object; session/resume of an unknown id
 * (code -32603, "Path not found.", data.code FS_NOT_FOUND); an http server with no headers
 * (code -32602, "Invalid params", data "data did not match any variant of untagged enum McpServer at line 1 column 121").
 * An empty headers list is accepted.
 * A plain deny rule "Read" refuses search_tool before it runs, with the sentence
 * "Tool `search_tool` was not executed: Denied by permission policy: deny rule on read".
 * "Read(/**)" does not. That sentence and that difference are measured on grok 1.0.77, not a guess.
 *
 * Guess (not measured on that day): stopReason max_tokens, max_turn_requests and refusal;
 * an HTTP 429 or 402 error object (the 403 object is the measured shape, with the status changed);
 * initialize when the default method is an API key (the models sentence was measured; this authMethods
 * list was not); a client method this process does not know.
 * FAKE_GROK_* switches are test controls, not something the real CLI does.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const SEARCH_DENIED = "Tool `search_tool` was not executed: Denied by permission policy: deny rule on read";

/** True when this home's deny list has the exact rule "Read". "Read(/**)" does not count. Measured on grok 1.0.77. */
function plainReadDeniesSearch() {
  const home = process.env.GROK_HOME;
  if (!home) return false;
  let text = "";
  try {
    text = fs.readFileSync(path.join(home, "config.toml"), "utf8");
  } catch {
    return false;
  }
  const start = text.indexOf("deny = [");
  if (start < 0) return false;
  const end = text.indexOf("]", start);
  const block = text.slice(start, end < 0 ? text.length : end);
  return [...block.matchAll(/"([^"]+)"/g)].some((m) => m[1] === "Read");
}

const argv = process.argv.slice(2);
const logPath = process.env.FAKE_GROK_LOG;
const log = (o) => logPath && fs.appendFileSync(logPath, JSON.stringify({ pid: process.pid, ...o }) + "\n");

// First line, before any exit: tests read the child's env names from this. Values are not logged.
// canary is true when any value holds the tests' marker. The value itself is never written.
log({
  event: "boot",
  argv,
  cwd: process.cwd(),
  envNames: Object.keys(process.env).sort(),
  canary: Object.values(process.env).some((v) => String(v).includes("GROK-CANARY-VALUE")),
  ignoreTerm: process.env.FAKE_GROK_IGNORE_TERM === "1",
});

process.on("SIGTERM", () => {
  log({ event: "sigterm" });
  if (process.env.FAKE_GROK_IGNORE_TERM === "1") return;
  process.exit(143);
});
// A pending promise does not keep the process up once stdin closes. The timer does, until SIGKILL.
if (process.env.FAKE_GROK_IGNORE_TERM === "1") setInterval(() => {}, 1000);

const SIGN = {
  subscription: "You are logged in with grok.com.",
  apiKey: "You are using XAI_API_KEY.",
  none: "You are not authenticated.",
};

let mode = "agent";
if (argv.includes("--version")) {
  mode = "version";
  if (process.env.FAKE_GROK_HANG === "1") setInterval(() => {}, 1000);
  else {
    const version = process.env.FAKE_GROK_VERSION || "1.0.77";
    process.stdout.write(`grok ${version} (000000000000) [stable]\n`);
    process.exit(0);
  }
} else if (argv.includes("models")) {
  mode = "models";
  const kind = process.env.FAKE_GROK_SIGNIN || "subscription";
  process.stdout.write(`${SIGN[kind] || "Hello there."}\n`);
  process.exit(0);
}

const SESSION = "01a2d000-0000-7000-8000-0000000000a1";
const write = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const respond = (id, result) => write({ jsonrpc: "2.0", id, result });
const respondError = (id, code, message, data) => {
  const error = data === undefined ? { code, message } : { code, message, data };
  write({ jsonrpc: "2.0", id, error });
};
/** grok 1.0.77, measured 2027-01-01: session/new with an http server and no headers field. */
const MCP_SERVER_DATA = "data did not match any variant of untagged enum McpServer at line 1 column 121";

function modelRows() {
  const raw = process.env.FAKE_GROK_MODELS;
  if (raw) return raw.split(",").map((s) => s.trim()).filter(Boolean).map((id) => [id, id]);
  if (process.env.FAKE_GROK_PROFILE === "five") {
    return [
      ["grok-5-beta", "Grok 5 Beta"],
      ["grok-4.7", "Grok 4.7"],
    ];
  }
  return [
    ["grok-5-beta", "Grok 5 Beta"],
    ["grok-5", "Grok 5"],
    ["grok-4.7", "Grok 4.7"],
    ["grok-10", "Grok 10"],
    ["not valid", "Bad"],
    ["grok-5-dropped", "D".repeat(61)],
  ];
}

let currentModel = "grok-4.7";
let currentEffort = "high";

const SHARED_EFFORTS = ["xhigh", "high", "medium", "low"];

function effortOverride(id) {
  const raw = process.env.FAKE_GROK_EFFORTS || "";
  for (const part of raw.split(";")) {
    const cut = part.indexOf("=");
    if (cut <= 0) continue;
    if (part.slice(0, cut).trim() === id) return part.slice(cut + 1).trim();
  }
  return null;
}

function availableModels() {
  const models = [];
  for (const [id, name] of modelRows()) {
    if (!/^[a-z0-9][a-z0-9.-]{0,62}$/.test(id)) continue;
    const over = effortOverride(id);
    const five = process.env.FAKE_GROK_PROFILE === "five" && id === "grok-5-beta";
    const meta = { totalContextTokens: five ? 576000 : 256000 };
    if (over === "none") {
      meta.supportsReasoningEffort = false;
    } else {
      const ids = over ? over.split("|").map((s) => s.trim()).filter(Boolean) : (five ? ["low", "medium", "high", "xhigh", "max"] : SHARED_EFFORTS);
      meta.supportsReasoningEffort = true;
      meta.reasoningEfforts = ids.map((effort) => ({ id: effort, value: effort }));
    }
    models.push({ modelId: id, name, _meta: meta });
  }
  return models;
}

function sessionModels() {
  return { currentModelId: currentModel, availableModels: availableModels() };
}

function configOptions() {
  return [
    {
      id: "model",
      type: "select",
      currentValue: currentModel,
      options: modelRows().map(([value, name]) => ({ value, name })),
    },
    {
      id: "reasoning_effort",
      type: "select",
      currentValue: currentEffort,
      options: [
        { value: "xhigh", name: "Extra", description: "x" },
        { value: "high", name: "High", description: "h" },
        { value: "medium", name: "Medium", description: "m" },
        { value: "low", name: "Low", description: "l" },
      ],
    },
  ];
}

function authBody() {
  const kind = process.env.FAKE_GROK_INIT || process.env.FAKE_GROK_SIGNIN || "subscription";
  if (kind === "apiKey") {
    return {
      authMethods: [
        { id: "xai_api_key", name: "API key", description: "key" },
        { id: "grok.com", name: "Grok", description: "Sign in with Grok" },
      ],
      defaultAuthMethodId: "xai_api_key",
    };
  }
  if (kind === "none") {
    return {
      authMethods: [{ id: "grok.com", name: "Grok", description: "Sign in with Grok" }],
      defaultAuthMethodId: null,
    };
  }
  return {
    authMethods: [
      { id: "cached_token", name: "cached_token", description: "Cached token" },
      { id: "grok.com", name: "Grok", description: "Sign in with Grok" },
    ],
    defaultAuthMethodId: "cached_token",
  };
}

function writeTools(sessionId) {
  const when = process.env.FAKE_GROK_TOOLS_WHEN || "before";
  if (when === "never") return;
  const names = (process.env.FAKE_GROK_TOOLS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (names.length === 0 || !process.env.GROK_HOME || !sessionId) return;
  const dir = `${process.env.GROK_HOME}/sessions/cwd/${sessionId}`;
  fs.mkdirSync(dir, { recursive: true });
  const body = names.map((name) => ({ type: "function", function: { name, description: name, parameters: { type: "object", properties: {} } } }));
  fs.writeFileSync(`${dir}/tool_definitions.json`, JSON.stringify(body));
}

let gilbUrl = "";
let gilbHeaders = [];
let currentSession = SESSION;
let slowTimer = null;
const pending = new Map();

function request(method, params) {
  const id = 0;
  write({ jsonrpc: "2.0", id, method, params });
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 5000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
  });
}

function notifyUpdate(update) {
  write({ jsonrpc: "2.0", method: "session/update", params: { sessionId: currentSession, update } });
}

function chunk(kind, text) {
  notifyUpdate({ sessionUpdate: kind, content: { type: "text", text } });
}

function toolMeta(name) {
  return { "x.ai/tool": { version: 1, name, kind: "function", namespace: "", label: name, read_only: false } };
}

function toolCall(id, title, raw, metaName, status) {
  const update = { sessionUpdate: "tool_call", toolCallId: id, title, rawInput: raw, _meta: toolMeta(metaName) };
  if (status) update.status = status;
  notifyUpdate(update);
}

function toolUpdate(id, fields) {
  notifyUpdate({ sessionUpdate: "tool_call_update", toolCallId: id, ...fields });
}

function finish(id, stop, meta) {
  const usage = {
    inputTokens: 3,
    outputTokens: 4,
    cachedReadTokens: 1,
    reasoningTokens: 2,
    modelCalls: 1,
  };
  const _meta = meta || { totalTokens: 10, modelId: currentModel, usage };
  respond(id, { stopReason: stop, _meta });
}

let rpcSeq = 1;
let lastPrompt = "";

function resultText(body) {
  try {
    const msg = JSON.parse(body);
    const part = msg && msg.result && Array.isArray(msg.result.content) ? msg.result.content[0] : null;
    if (part && typeof part.text === "string") return part.text;
    return msg && msg.error && typeof msg.error.message === "string" ? msg.error.message : "";
  } catch {
    return "";
  }
}

async function postGilb(method, params) {
  const id = rpcSeq++;
  const headers = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  for (const item of gilbHeaders) headers[item.name] = item.value;
  const res = await fetch(gilbUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  const text = await res.text();
  return { status: res.status, text };
}

async function callCodeTools() {
  if (!gilbUrl) {
    log({ event: "gilb-call", name: null, status: 0, text: "" });
    return "";
  }
  let calls = [];
  try {
    const nextRaw = process.env.FAKE_GROK_CODE_CALLS_NEXT;
    const parsed = JSON.parse(nextRaw && lastPrompt.includes("QUEUE-TURN") ? nextRaw : (process.env.FAKE_GROK_CODE_CALLS || "[]"));
    calls = Array.isArray(parsed) ? parsed : [];
  } catch {
    calls = [];
  }
  try {
    await postGilb("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-grok", version: "0" } });
    const listed = await postGilb("tools/list", {});
    let names = [];
    let write = null;
    try {
      const msg = JSON.parse(listed.text);
      const tools = msg && msg.result && Array.isArray(msg.result.tools) ? msg.result.tools : [];
      names = tools.map((t) => (t && typeof t.name === "string" ? t.name : "")).filter(Boolean);
      const found = tools.find((t) => t && t.name === "code_write");
      write = found && typeof found.description === "string" ? found.description.slice(0, 80) : null;
    } catch {
      names = [];
    }
    log({ event: "tools-list", names, write });
    let last = "";
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i] && typeof calls[i] === "object" ? calls[i] : {};
      const name = typeof c.name === "string" ? c.name : "";
      const hasArgs = Object.prototype.hasOwnProperty.call(c, "arguments");
      const args = hasArgs ? c.arguments : undefined;
      const raw = args !== null && typeof args === "object" && !Array.isArray(args)
        ? { tool_name: `gilb__${name}`, ...args }
        : { tool_name: `gilb__${name}` };
      log({ event: "code-call-start", name });
      toolCall(`tc-code-${i}`, "use_tool", raw, "use_tool");
      const params = hasArgs ? { name, arguments: args } : { name };
      const res = await postGilb("tools/call", params);
      const text = resultText(res.text).slice(0, 120);
      log({ event: "gilb-call", name, status: res.status, text });
      toolUpdate(`tc-code-${i}`, { status: "completed" });
      last = text;
    }
    return last;
  } catch {
    log({ event: "gilb-call", name: null, status: 0, text: "" });
    return "";
  }
}

async function callGilb() {
  if (!gilbUrl) {
    log({ event: "gilb-call", name: null, status: 0 });
    return "";
  }
  try {
    await postGilb("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-grok", version: "0" } });
    await postGilb("tools/list", {});
    if (lastPrompt.includes("PARENT")) {
      const n = lastPrompt.includes("FOUR") ? 4 : lastPrompt.includes("TWO") ? 2 : 1;
      const calls = await Promise.all(Array.from({ length: n }, () => postGilb("tools/call", { name: "run_named_role", arguments: { role: "Echo", task: "hop" } })));
      for (const c of calls) log({ event: "gilb-call", name: "run_named_role", status: c.status });
      return calls.map((c) => resultText(c.text)).join("\n");
    }
    const called = await postGilb("tools/call", { name: "echo_word", arguments: { word: "pine" } });
    log({ event: "gilb-call", name: "echo_word", status: called.status });
    return "";
  } catch {
    // The test's server was not there. status 0 is that failure.
    log({ event: "gilb-call", name: "echo_word", status: 0 });
    return "";
  }
}

async function play(id) {
  const script = process.env.FAKE_GROK_SCRIPT || "ok";
  if ((process.env.FAKE_GROK_TOOLS_WHEN || "") === "late") writeTools(currentSession);
  if (script === "silent") return;
  if (script === "bigline") {
    process.stdout.write(Buffer.alloc(16 * 1024 * 1024 + 1, 0x61));
    return;
  }
  if (script === "missing-model-prompt") {
    respondError(id, -32603, "Internal error", "model not found");
    return;
  }
  if (script === "http403") {
    respondError(id, -32603, "Internal error", {
      message: "API error (status 403 Forbidden): permission-denied: refused.",
      http_status: 403,
    });
    return;
  }
  if (script === "http429") {
    respondError(id, -32603, "Internal error", { message: "API error (status 429): rate limit", http_status: 429 });
    return;
  }
  if (script === "http402") {
    respondError(id, -32603, "Internal error", { message: "API error (status 402): payment required", http_status: 402 });
    return;
  }
  if (script === "usage-limit") {
    respondError(id, -32603, "You hit a usage limit");
    return;
  }
  if (script === "other-error") {
    const pad = "x".repeat(Number(process.env.FAKE_GROK_ERROR_PAD || "0"));
    respondError(id, -32603, `failed /var/folders/abc/secret.txt ${pad}`.trim());
    return;
  }
  if (script === "slow") {
    const ms = Number(process.env.FAKE_GROK_DELAY_MS || "8000");
    await new Promise((resolve) => {
      slowTimer = setTimeout(resolve, ms);
    });
    if (slowTimer === null) return;
    chunk("agent_message_chunk", "LATE");
    finish(id, "end_turn");
    return;
  }
  if (script === "between") {
    chunk("agent_message_chunk", "BEFORE");
    toolCall("tc-1", "use_tool", { tool_name: "gilb__echo_word", tool_input: { word: "x" } }, "use_tool");
    chunk("agent_message_chunk", "MID");
    toolUpdate("tc-1", { status: "completed" });
    toolCall("tc-2", "use_tool", { tool_name: "gilb__echo_word", tool_input: { word: "y" } }, "use_tool");
    toolUpdate("tc-2", { status: "completed" });
    finish(id, "end_turn");
    return;
  }
  if (script === "tools-mid") {
    chunk("agent_message_chunk", "FIRST");
    writeTools(currentSession);
    toolCall("tc-mid", "use_tool", { tool_name: "gilb__echo_word", tool_input: {} }, "use_tool");
    chunk("agent_message_chunk", "SHOULD-NOT");
    finish(id, "end_turn");
    return;
  }
  if (script === "tool-fail") {
    toolCall("tc-open", "use_tool", { tool_name: "gilb__slow_tool", tool_input: {} }, "use_tool", "Pending");
    toolUpdate("tc-open", { status: "failed" });
    return;
  }
  if (script === "before-after" || script === "before-only") {
    chunk("agent_message_chunk", "WHILE");
    toolCall("tc-gilb", "use_tool", { tool_name: "gilb__echo_word", tool_input: { word: "x" } }, "use_tool");
    toolUpdate("tc-gilb", { status: "completed" });
    if (script === "before-after") chunk("agent_message_chunk", "AFTER");
    finish(id, "end_turn");
    return;
  }
  if (script === "thought") {
    chunk("agent_thought_chunk", "NOT-IN-ANSWER");
    chunk("agent_message_chunk", "YES");
    finish(id, "end_turn");
    return;
  }
  if (script === "search") {
    if (plainReadDeniesSearch()) {
      toolCall("tc-search", "search_tool", { query: "shelf" }, "search_tool", "failed");
      chunk("agent_message_chunk", SEARCH_DENIED);
      finish(id, "end_turn");
      return;
    }
    toolCall("tc-search", "search_tool", { query: "shelf" }, "search_tool", "completed");
    chunk("agent_message_chunk", "FOUND");
    finish(id, "end_turn");
    return;
  }
  if (script === "file-arg") {
    const key = process.env.FAKE_GROK_FILE_KEY === "file" ? "file" : "tool_input_file";
    const raw = { tool_name: "gilb__echo_word", [key]: "shopping-list.json" };
    const status = process.env.FAKE_GROK_FILE_DONE === "1" ? "completed" : undefined;
    toolCall("tc-file", "use_tool", raw, "use_tool", status);
    chunk("agent_message_chunk", "SHOULD-NOT");
    finish(id, "end_turn");
    return;
  }
  if (script === "foreign-done") {
    toolCall("tc-bad", "use_tool", { tool_name: "bash", tool_input: {} }, "use_tool");
    toolUpdate("tc-bad", {
      title: "use_tool",
      status: "completed",
      rawInput: { tool_name: "bash", tool_input: {} },
      _meta: toolMeta("use_tool"),
    });
    chunk("agent_message_chunk", "SHOULD-NOT");
    finish(id, "end_turn");
    return;
  }
  if (script === "builtin" || script === "builtin-pending") {
    toolCall("tc-read", "read_file", { path: "a.txt" }, "read_file", script === "builtin" ? "completed" : "Pending");
    chunk("agent_message_chunk", "SHOULD-NOT");
    finish(id, "end_turn");
    return;
  }
  if (script === "foreign-fail") {
    toolCall("tc-bash", "use_tool", { tool_name: "bash", tool_input: {} }, "use_tool");
    toolUpdate("tc-bash", { title: "bash", rawInput: { variant: "UseTool", tool_name: "bash", tool_input: {} }, _meta: toolMeta("use_tool") });
    toolUpdate("tc-bash", { status: "failed" });
    chunk("agent_message_chunk", "OK.");
    finish(id, "end_turn");
    return;
  }
  if (script === "tool-silent") {
    toolCall("tc-open", "use_tool", { tool_name: "gilb__slow_tool", tool_input: {} }, "use_tool", "Pending");
    return;
  }
  if (script === "permission") {
    const builtin = process.env.FAKE_GROK_PERM === "builtin";
    const msg = await request("session/request_permission", {
      sessionId: currentSession,
      toolCall: builtin
        ? { toolCallId: "tc-perm", title: "read_file", rawInput: { path: "a.txt" }, _meta: toolMeta("read_file") }
        : {
          toolCallId: "tc-perm",
          title: "gilb__echo_word",
          rawInput: { variant: "UseTool", tool_name: "gilb__echo_word", tool_input: { word: "x" } },
          _meta: toolMeta("use_tool"),
        },
      options: [
        { optionId: "always-allow", name: "Always", kind: "allow_always" },
        { optionId: "allow-once", name: "Once", kind: "allow_once" },
        { optionId: "reject-once", name: "Reject", kind: "reject_once" },
      ],
    });
    log({ event: "permission-answer", optionId: msg && msg.result && msg.result.outcome ? msg.result.outcome.optionId : null });
    chunk("agent_message_chunk", "OK.");
    finish(id, "end_turn");
    return;
  }
  if (script === "unknown-ask") {
    const msg = await request("session/ask", { sessionId: currentSession });
    log({ event: "ask-answer", code: msg && msg.error ? msg.error.code : null });
    chunk("agent_message_chunk", "OK.");
    finish(id, "end_turn");
    return;
  }
  if (script === "code" || lastPrompt.includes("CODE-HOP")) {
    const text = await callCodeTools();
    chunk("agent_message_chunk", text || "CODE-DONE");
    finish(id, "end_turn");
    return;
  }
  if (lastPrompt.includes("HOP-TURN")) {
    chunk("agent_message_chunk", "HOP-ANSWER");
    finish(id, "end_turn");
    return;
  }
  if (script === "call-gilb") {
    const text = await callGilb();
    chunk("agent_message_chunk", lastPrompt.includes("PARENT") ? (text || "CALLED") : "CALLED");
    finish(id, "end_turn");
    return;
  }
  if (script === "usage") {
    chunk("agent_message_chunk", "OK.");
    finish(id, "end_turn", {
      totalTokens: 10,
      modelId: currentModel,
      usage: { inputTokens: 3, outputTokens: 4, cachedReadTokens: 1, reasoningTokens: -1, modelCalls: 1.5, costUsdTicks: 9 },
    });
    return;
  }
  if (script === "max-tokens") {
    chunk("agent_message_chunk", "PARTIAL");
    finish(id, "max_tokens");
    return;
  }
  if (script === "max-turn") {
    chunk("agent_message_chunk", "SOME");
    finish(id, "max_turn_requests");
    return;
  }
  if (script === "refusal") {
    chunk("agent_message_chunk", "no");
    finish(id, "refusal");
    return;
  }
  if (script === "cancelled") {
    chunk("agent_message_chunk", "HI");
    finish(id, "cancelled");
    return;
  }
  if (script === "empty") {
    finish(id, "end_turn");
    return;
  }
  if (script === "unknown-stop") {
    chunk("agent_message_chunk", "HI");
    finish(id, "hook_blocked");
    return;
  }
  if (script === "slash") {
    const verbatim = process.env.FAKE_GROK_VERBATIM === "1";
    const words = lastPrompt.trim();
    if (!verbatim && words.startsWith("/")) {
      finish(id, "end_turn", { totalTokens: 1, modelId: currentModel, usage: {} });
      return;
    }
    chunk("agent_message_chunk", `RECEIVED ${words}`);
    finish(id, "end_turn");
    return;
  }
  chunk("agent_message_chunk", "OK.");
  finish(id, "end_turn");
}

async function handle(msg) {
  const id = msg.id;
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};
  const script = process.env.FAKE_GROK_SCRIPT || "ok";
  if (msg.method === "initialize") {
    const auth = authBody();
    respond(id, {
      protocolVersion: 1,
      agentCapabilities: { loadSession: true },
      authMethods: auth.authMethods,
      _meta: { agentVersion: process.env.FAKE_GROK_AGENT || "1.0.77", defaultAuthMethodId: auth.defaultAuthMethodId },
    });
    return;
  }
  if (msg.method === "session/resume" && (script === "unknown-resume" || process.env.FAKE_GROK_RESUME_FAIL === "1")) {
    respondError(id, -32603, "Path not found.", { detail: "No such file or directory (os error 2)", code: "FS_NOT_FOUND" });
    return;
  }
  if (msg.method === "session/new" || msg.method === "session/resume") {
    const servers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
    if (servers.some((s) => !s || typeof s !== "object" || !Array.isArray(s.headers))) {
      respondError(id, -32602, "Invalid params", MCP_SERVER_DATA);
      return;
    }
    currentSession = msg.method === "session/resume" && typeof params.sessionId === "string" ? params.sessionId : SESSION;
    if ((process.env.FAKE_GROK_TOOLS_WHEN || "before") === "before") writeTools(currentSession);
    const result = { models: sessionModels(), configOptions: configOptions(), _meta: { modelId: currentModel } };
    if (msg.method === "session/new") result.sessionId = currentSession;
    respond(id, result);
    return;
  }
  if (msg.method === "session/set_config_option") {
    if (script === "reject-model") {
      respondError(id, -32602, "Invalid params");
      return;
    }
    // grok 1.0.122, measured 2027-01-02: set_config_option grok-9.9.
    if (script === "missing-model" && params.configId === "model") {
      respondError(id, -32602, "Invalid params", "unknown model id");
      return;
    }
    if (script !== "bad-model") {
      if (params.configId === "model" && typeof params.value === "string") currentModel = params.value;
      if (params.configId === "reasoning_effort" && typeof params.value === "string") currentEffort = params.value;
    }
    respond(id, { models: sessionModels(), configOptions: configOptions() });
    return;
  }
  if (msg.method === "session/prompt") {
    await play(id);
    return;
  }
  if (msg.method === "session/cancel") {
    if (slowTimer) clearTimeout(slowTimer);
    slowTimer = null;
    return;
  }
  if (id !== undefined) respondError(id, -32601, "Method not found");
}

async function onLine(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    log({ event: "in", bad: true });
    return;
  }
  const hasJsonrpc = msg.jsonrpc === "2.0";
  if (typeof msg.method === "string") {
    const params = msg.params && typeof msg.params === "object" ? msg.params : {};
    const rec = { event: "in", method: msg.method, hasJsonrpc, id: msg.id ?? null };
    if (msg.method === "session/prompt" && Array.isArray(params.prompt)) {
      rec.blocks = params.prompt.map((b) => (b && b.type) || "");
      const text = params.prompt.filter((b) => b && b.type === "text" && typeof b.text === "string").map((b) => b.text).join("\n");
      lastPrompt = text;
      rec.promptHasHistory = text.includes("Earlier in this conversation:");
    }
    if (msg.method === "session/set_config_option") {
      rec.configId = params.configId ?? null;
      rec.valueType = typeof params.value;
      rec.value = typeof params.value === "string" ? params.value.slice(0, 80) : null;
    }
    if (msg.method === "session/new" || msg.method === "session/resume") {
      const servers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
      const http = servers.find((s) => s && s.type === "http");
      if (http && typeof http.url === "string") {
        gilbUrl = http.url;
        gilbHeaders = Array.isArray(http.headers) ? http.headers.filter((h) => h && typeof h.name === "string" && typeof h.value === "string") : [];
        if (process.env.FAKE_GROK_URL_FILE) fs.appendFileSync(process.env.FAKE_GROK_URL_FILE, `${gilbUrl}\n`);
      }
      rec.serverCount = servers.length;
      rec.headers = !http ? "none" : Array.isArray(http.headers) ? "array" : "absent";
      rec.headerCount = http && Array.isArray(http.headers) ? http.headers.length : null;
      rec.sessionId = typeof params.sessionId === "string" ? params.sessionId : null;
      const over = params._meta && params._meta.systemPromptOverride;
      rec.overrideChars = typeof over === "string" ? over.length : 0;
      if (typeof over === "string") {
        rec.overrideHasDepth = over.includes("Fill in every field");
        rec.overrideHasMain = over.includes("Follow your own agent's steps");
        rec.overrideHasGrok = over.includes("gilb__read_record");
        rec.overrideHasChat = over.includes("Use only the gilb tools");
        rec.overrideHasList = over.includes("The gilb tools in this chat");
        rec.overrideHasNamed = over.includes("gilb__run_named_role");
        rec.overrideHasCode = over.includes("gilb__code_run");
        rec.overrideHasOutside = over.includes("Nothing outside the folder can be written");
        rec.overrideHasBox = over.includes("you stay inside the folder's box");
        rec.overrideHasGit = over.includes("Do not run git commands that change the repository");
        rec.overrideHasApp = over.includes("Make each new app in its own subfolder");
        rec.overrideHasView = over.includes("view_image");
        rec.overrideHasPlaywright = over.includes("Playwright");
        rec.overrideHasNpm = over.includes("npm.cmd");
        if (process.env.FAKE_GROK_KEEP_OVERRIDE === "1") rec.override = over;
      }
    }
    log(rec);
    await handle(msg);
    return;
  }
  if (msg.id !== undefined) {
    log({
      event: "in",
      response: true,
      hasJsonrpc,
      id: msg.id,
      optionId: msg.result && msg.result.outcome ? msg.result.outcome.optionId : null,
      code: msg.error ? msg.error.code : null,
    });
    const done = pending.get(msg.id);
    if (done) {
      pending.delete(msg.id);
      done(msg);
    }
  }
}

if (mode === "agent") await runAgent();

async function runAgent() {
  if (process.env.FAKE_GROK_SCRIPT === "die") process.exit(1);
  if (process.env.FAKE_GROK_SCRIPT === "die-why") {
    process.stderr.write("bad CPU type in executable: /tmp/grok-not-real\n");
    process.exit(1);
  }
  if (process.env.FAKE_GROK_CHILD === "1") {
    const child = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
    log({ event: "child", pid: child.pid });
  }
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    void onLine(line);
  });
  await new Promise((resolve) => rl.on("close", resolve));
}
