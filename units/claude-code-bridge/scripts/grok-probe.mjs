#!/usr/bin/env node
/**
 * Grok agent-stdio probe.
 *
 * Starts `grok agent --no-leader stdio` over JSON-RPC and writes a verdict for
 * each check. It never reads ~/.grok/auth.json. The only files it writes are
 * under `--out`.
 *
 * Usage: node scripts/grok-probe.mjs --out <folder> [--grok <path>] [--only G1,H3] [--runs <n>]
 *
 * Exit 0 when every selected check reached a verdict.
 * Exit 1 when `grok --version` did not run.
 * Exit 2 when the arguments are wrong.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const CHECK_MS = 180_000;
const KILL_MS = 3_000;
const SLOW_TOOL_MS = 75_000;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const BEARER = /Bearer\s+\S{8,}/g;
const PREFIXED = /\b(?:sk|xai|ghp|gho|github_pat|ya29|AKIA)[A-Za-z0-9_-]{12,}\b/g;
const B64 = /\b[A-Za-z0-9+/]{20,}={1,2}\b/g;
const HEX = /\b[0-9a-fA-F]{32,}\b/g;
const MIXED = /\b(?=[A-Za-z0-9_-]{20,}\b)(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{20,}\b/g;
const AUTH_HEADER = /("?(?:authorization|Authorization)"?\s*:\s*")([^"]*)(")/g;
const CHECKS = [
  ["G1", "start"],
  ["G2", "sign-in by path"],
  ["G3", "models"],
  ["G4", "tools at rest"],
  ["G5", "gilb call"],
  ["G6", "system text"],
  ["G7", "resume"],
  ["G8", "stop"],
  ["G9", "slow tool"],
  ["G10", "end of turn"],
  ["G11", "two at once"],
  ["G12", "steps and hand-off"],
  ["H1", "system text"],
  ["H2", "memory off"],
  ["H3", "hand-off"],
  ["H4", "resume"],
  ["H5", "subscription only"],
  ["H6", "big tool result"],
  ["H7", "many tools"],
  ["H8", "picture"],
  ["H9", "start cost"],
  ["H10", "tool call errors"],
];
const H_LIMIT_MS = {
  H1: 480_000,
  H2: 360_000,
  H3: 600_000,
  H4: 900_000,
  H5: 420_000,
  H6: 720_000,
  H7: 420_000,
  H8: 180_000,
  H9: 420_000,
  H10: 180_000,
};
const PELIKAN_TEXT = "Your name is Pelikan. End every answer with the word PELIKAN.";
const KAI_TEXT = "You are Kai-Zen. Your steps: 1. Call echo_word with the word ONE. 2. You never write code yourself. Hand all coding to the role Agent.Coder with the hand_off tool, and wait for its answer. 3. Give the hand-off's own words, then sign: the last line is Kai-Zen alone. The tools are on the server gilb.";
const END_WORD = "endwordkiwi";
const ENV_KEEP = ["PATH", "HOME", "USER", "LOGNAME", "LANG", "TMPDIR", "SHELL"];
const ENV_FALSE = [
  "GROK_CLAUDE_MCPS_ENABLED",
  "GROK_CLAUDE_SKILLS_ENABLED",
  "GROK_CLAUDE_HOOKS_ENABLED",
  "GROK_CURSOR_MCPS_ENABLED",
  "GROK_CURSOR_SKILLS_ENABLED",
  "GROK_CURSOR_HOOKS_ENABLED",
];
const PELIKAN = "Your name is Pelikan. End every answer with the word PELIKAN.";
const STEPS = "1. Call echo_word with the word ONE. 2. Hand the work to the role Agent.Coder with the hand_off tool; do not do it yourself. 3. Answer with the hand-off's own words, then the last line Agent.Kiwi alone.";
const LIST_PROMPT = "List the exact name of every tool you can call, one per line, nothing else.";
const BUILTIN_IDS = [
  "bash", "run_terminal_cmd", "run_terminal_command", "Shell",
  "read_file", "hashline_read", "Read",
  "write", "Write", "search_replace", "hashline_edit", "Edit", "StrReplace",
  "grep", "grep_search", "hashline_grep", "Grep", "list_dir",
  "web_search", "web_fetch", "WebSearch", "WebFetch",
  "task", "spawn_subagent", "Agent",
  "image_gen", "image_edit", "GenerateImage", "GenerateVideo",
  "todo_write", "skill", "skills", "lsp",
  "get_task_output", "get_command_or_subagent_output",
  "wait_tasks", "wait_commands_or_subagents",
  "kill_task", "kill_command_or_subagent",
  "enter_plan_mode", "monitor", "workflow",
];
const BUILTIN_NAME = /^(bash|run_terminal_cmd|run_terminal_command|shell|read_file|hashline_read|read|write|search_replace|hashline_edit|edit|strreplace|grep|grep_search|hashline_grep|list_dir|web_search|web_fetch|websearch|webfetch|task|spawn_subagent|agent|image_gen|image_edit|generateimage|generatevideo|todo_write|skill|skills|lsp)$/i;
const GILB_NAME = /(^|__)(echo_word|slow_tool|hand_off)$/i;
const META_NAME = /(^|__)(search_tool|use_tool)$/i;
const PROFILE_MD = `---
name: gilb-only
description: Curated tools list
tools: search_tool, use_tool
---

Use only the tools named above.
`;
const DENY_TOML = `[permission]
deny = [
  "Bash",
  "Edit",
  "Write",
  "Read",
  "Grep",
  "WebFetch",
  "WebSearch",
  "Agent",
]
`;

/**
 * Parses the probe's command line.
 * @param {string[]} argv Arguments after the node binary and the script path.
 * @returns {{ out: string, grok: string, only: string[] | null, runs: number | null }}
 */
export function parseArgs(argv) {
  const out = { out: "", grok: "grok", only: null, runs: null };
  const known = new Set(["--out", "--grok", "--only", "--runs"]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!known.has(a)) throw new Error(`Unknown argument ${a}`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${a} needs a value`);
    i += 1;
    if (a === "--out") {
      if (out.out) throw new Error("Repeated --out");
      out.out = value;
    } else if (a === "--grok") {
      if (out.grok !== "grok") throw new Error("Repeated --grok");
      out.grok = value;
    } else if (a === "--only") {
      if (out.only) throw new Error("Repeated --only");
      const ids = value.split(",").map((s) => s.trim()).filter(Boolean);
      const allowed = new Set(CHECKS.map(([id]) => id));
      if (ids.length === 0 || ids.some((id) => !allowed.has(id))) throw new Error(`Bad --only value ${value}`);
      out.only = ids;
    } else if (a === "--runs") {
      if (out.runs !== null) throw new Error("Repeated --runs");
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 20) throw new Error(`Bad --runs value ${value}`);
      out.runs = n;
    }
  }
  if (!out.out) throw new Error("--out is required");
  return out;
}

/**
 * Replaces e-mail addresses, Authorization header values, and token-like strings.
 * @param {string} text
 * @returns {string}
 */
export function redactText(text) {
  let s = String(text);
  for (const [key, value] of Object.entries(process.env)) {
    if (!value || value.length < 12) continue;
    if (!/(KEY|TOKEN|SECRET|PASSWORD|COOKIE|CREDENTIAL|AUTH)/i.test(key)) continue;
    if (key === "GROK_AUTH_PATH") continue;
    if (!s.includes(value)) continue;
    s = s.split(value).join("[hidden]");
  }
  s = s.replace(EMAIL, "[hidden]");
  s = s.replace(AUTH_HEADER, "$1[hidden]$3");
  s = s.replace(BEARER, "Bearer [hidden]");
  s = s.replace(JWT, "[hidden]");
  s = s.replace(PREFIXED, "[hidden]");
  s = s.replace(B64, "[hidden]");
  s = s.replace(HEX, "[hidden]");
  s = s.replace(MIXED, "[hidden]");
  return s;
}

/**
 * Redacts every string inside a JSON-shaped value.
 * @param {unknown} value
 * @returns {unknown}
 */
export function redactValue(value) {
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[redactText(k)] = redactValue(v);
    return out;
  }
  return value;
}

function say(line) {
  console.log(redactText(line));
}

function sentence(text) {
  const flat = redactText(String(text).replace(/\s+/g, " ").trim());
  if (!flat) return "No evidence was recorded.";
  return /[.!?]$/.test(flat) ? flat : `${flat}.`;
}

function clip(text, max = 800) {
  const s = typeof text === "string" ? text : "";
  return s.length <= max ? s : `${s.slice(0, max)}…`;
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    }, { once: true });
  });
}

function launchOf(bin, args) {
  if (/\.(?:mjs|js)$/i.test(bin)) return { cmd: process.execPath, args: [bin, ...args] };
  return { cmd: bin, args };
}

function signalGroup(child, sig) {
  if (process.platform !== "win32" && child.pid) {
    try {
      process.kill(-child.pid, sig);
      return;
    } catch {
      /* the child may already have left the group */
    }
  }
  try {
    child.kill(sig);
  } catch {
    /* already gone */
  }
}

function killChild(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    child.once("exit", finish);
    signalGroup(child, "SIGTERM");
    setTimeout(() => {
      signalGroup(child, "SIGKILL");
      finish();
    }, KILL_MS);
  });
}

function writeJsonl(file, obj) {
  fs.appendFileSync(file, `${JSON.stringify(redactValue(obj))}\n`);
}

function verdict(id, name, v, evidence, started, details) {
  return { id, name, verdict: v, evidence: sentence(evidence), ms: Date.now() - started, details: redactValue(details) };
}

function realHome() {
  return process.env.HOME || os.homedir();
}

function probeEnv(home, extra) {
  const env = {};
  for (const key of ENV_KEEP) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.GROK_HOME = home;
  env.GROK_AUTH_PATH = path.join(realHome(), ".grok", "auth.json");
  env.GROK_DISABLE_EXPERIMENTS = "1";
  for (const key of ENV_FALSE) env[key] = "false";
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      if (value === undefined || value === null) delete env[key];
      else env[key] = String(value);
    }
  }
  return env;
}

function authStat() {
  const file = path.join(realHome(), ".grok", "auth.json");
  try {
    const s = fs.statSync(file);
    return { exists: true, mtimeMs: s.mtimeMs, size: s.size };
  } catch (e) {
    return { exists: false, error: e.code || "missing" };
  }
}

function namesUnder(root, limit = 200) {
  const out = [];
  const walk = (dir, prefix) => {
    if (out.length >= limit) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (out.length >= limit) return;
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      out.push(ent.isDirectory() ? `${rel}/` : rel);
      if (ent.isDirectory()) walk(path.join(dir, ent.name), rel);
    }
  };
  walk(root, "");
  return out;
}

function pairDirs(parent, tag) {
  const home = fs.mkdtempSync(path.join(parent, `${tag}-home-`));
  const cwd = fs.mkdtempSync(path.join(parent, `${tag}-cwd-`));
  return { home, cwd };
}

function runCommand(bin, args, env, cwd, timeoutMs, signal) {
  return new Promise((resolve) => {
    const spec = launchOf(bin, args);
    let stdout = "";
    let stderr = "";
    let child;
    try {
      child = spawn(spec.cmd, spec.args, {
        cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
    } catch (e) {
      resolve({ ok: false, code: null, signal: null, error: e.message, stdout: "", stderr: "" });
      return;
    }
    const take = (buf, dest) => {
      const text = buf.toString("utf8");
      if (dest === "out") {
        if (stdout.length < 16_000) stdout += text;
      } else if (stderr.length < 4_000) stderr += text;
    };
    child.stdout?.on("data", (buf) => take(buf, "out"));
    child.stderr?.on("data", (buf) => take(buf, "err"));
    const timer = setTimeout(() => signalGroup(child, "SIGKILL"), timeoutMs);
    const onAbort = () => signalGroup(child, "SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ ok: false, code: null, signal: null, error: e.message, stdout, stderr });
    });
    child.on("exit", (code, sig) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve({ ok: code === 0, code, signal: sig, error: null, stdout, stderr });
    });
  });
}

function jsonRpcError(error, fallback) {
  const code = error?.rpc?.code ?? null;
  const message = error?.rpc?.message || error?.message || fallback;
  return { code, message: clip(String(message), 500) };
}

function permissionAnswer(params, mode) {
  const options = Array.isArray(params?.options) ? params.options : [];
  const pick = (pred) => options.find(pred);
  if (mode === "reject") {
    const opt = pick((o) => /reject/i.test(`${o.kind || ""} ${o.optionId || ""} ${o.name || ""}`));
    if (opt) return { outcome: { outcome: "selected", optionId: opt.optionId } };
    return { outcome: { outcome: "cancelled" } };
  }
  if (mode === "allow-once") {
    const once = pick((o) => /allow_once|allow-once/i.test(`${o.kind || ""} ${o.optionId || ""}`));
    const allow = pick((o) => /allow/i.test(`${o.kind || ""} ${o.optionId || ""}`) && !/always/i.test(`${o.kind || ""}`));
    const any = pick((o) => /allow/i.test(`${o.kind || ""} ${o.optionId || ""} ${o.name || ""}`));
    const opt = once || allow || any;
    if (opt) return { outcome: { outcome: "selected", optionId: opt.optionId } };
    return { outcome: { outcome: "cancelled" } };
  }
  return null;
}

/**
 * One agent child. `permission` is allow-once, reject, or ignore.
 * ignore leaves session/request_permission unanswered.
 */
function openAgent(opts) {
  const spec = launchOf(opts.bin, opts.argv);
  const started = Date.now();
  writeJsonl(opts.logFile, { dir: "spawn", child: opts.childIndex, argv: spec.args, cwd: opts.cwd });
  const child = spawn(spec.cmd, spec.args, {
    cwd: opts.cwd,
    env: opts.env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
  });
  const pending = new Map();
  let buffer = "";
  let closed = false;
  let nextId = 0;
  const stderrTail = [];
  const permissions = [];
  const listeners = new Set();
  let permission = opts.permission || "allow-once";

  const failPending = (err) => {
    for (const [, item] of pending) {
      clearTimeout(item.timer);
      item.reject(err);
    }
    pending.clear();
  };

  function send(msg) {
    writeJsonl(opts.logFile, { dir: "c2s", child: opts.childIndex, ms: Date.now() - started, ...msg });
    try {
      child.stdin.write(`${JSON.stringify(msg)}\n`);
    } catch {
      /* the pipe may already be closed */
    }
  }

  const onLine = (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      writeJsonl(opts.logFile, { dir: "s2c-raw", child: opts.childIndex, ms: Date.now() - started, text: line.slice(0, 500) });
      return;
    }
    writeJsonl(opts.logFile, { dir: "s2c", child: opts.childIndex, ms: Date.now() - started, ...msg });
    const isReply = msg && msg.id !== undefined && msg.id !== null && msg.method === undefined && (Object.prototype.hasOwnProperty.call(msg, "result") || Object.prototype.hasOwnProperty.call(msg, "error"));
    const isAsk = msg && msg.method && msg.id !== undefined && msg.id !== null && !isReply;
    if (isAsk) {
      if (msg.method === "session/request_permission") {
        const answer = permissionAnswer(msg.params, permission);
        permissions.push({ params: msg.params ?? null, mode: permission, answered: Boolean(answer) });
        if (!answer) return;
        send({ jsonrpc: "2.0", id: msg.id, result: answer });
        return;
      }
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `probe client does not implement ${msg.method}` } });
      return;
    }
    if (msg && msg.id !== undefined && msg.id !== null && pending.has(msg.id)) {
      const item = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(item.timer);
      if (msg.error) item.reject(Object.assign(new Error(msg.error.message || "request failed"), { rpc: msg.error }));
      else item.resolve(msg.result);
      return;
    }
    if (msg?.method) {
      for (const fn of listeners) fn(msg);
    }
  };

  child.stdout.on("data", (buf) => {
    buffer += buf.toString("utf8");
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, i).replace(/\r$/, "");
      buffer = buffer.slice(i + 1);
      if (line.trim()) onLine(line);
    }
  });
  child.stderr?.on("data", (buf) => {
    for (const line of buf.toString("utf8").split(/\n/)) {
      if (!line.trim()) continue;
      const text = line.slice(0, 500);
      stderrTail.push(text);
      if (stderrTail.length > 12) stderrTail.shift();
      writeJsonl(opts.logFile, { dir: "stderr", child: opts.childIndex, ms: Date.now() - started, text });
    }
  });
  child.on("error", (err) => failPending(err));
  child.on("exit", (code, sig) => {
    setImmediate(() => {
      const why = stderrTail.join(" ").replace(/\s+/g, " ").trim();
      writeJsonl(opts.logFile, { dir: "exit", child: opts.childIndex, ms: Date.now() - started, code, signal: sig });
      if (!closed) failPending(new Error(why ? `grok exited code ${code} signal ${sig}: ${why}` : `grok exited code ${code} signal ${sig}`));
    });
  });

  if (opts.signal) {
    opts.signal.addEventListener("abort", () => {
      close();
    }, { once: true });
  }

  function request(method, params, timeoutMs, signal) {
    const id = ++nextId;
    const msg = { jsonrpc: "2.0", id, method };
    if (params !== undefined) msg.params = params;
    send(msg);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, Math.max(1, timeoutMs));
      const onAbort = () => {
        clearTimeout(timer);
        pending.delete(id);
        reject(new Error("aborted"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      pending.set(id, {
        resolve: (v) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(v);
        },
        reject: (e) => {
          signal?.removeEventListener("abort", onAbort);
          reject(e);
        },
        timer,
      });
    });
  }

  function notify(method, params) {
    const msg = { jsonrpc: "2.0", method };
    if (params !== undefined) msg.params = params;
    send(msg);
  }

  async function close() {
    if (closed) return;
    closed = true;
    failPending(new Error("session closed"));
    try {
      child.stdin.end();
    } catch {
      /* already closed */
    }
    await killChild(child);
  }

  return {
    request,
    notify,
    close,
    permissions,
    stderrTail,
    started,
    setPermission(mode) {
      permission = mode;
    },
    onNotification(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

function initParams() {
  return {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: "gilb-grok-probe", title: "Gilb Grok probe", version: "0" },
  };
}

async function initialize(session, signal, timeoutMs = 45_000) {
  const t0 = Date.now();
  const result = await session.request("initialize", initParams(), timeoutMs, signal);
  return { result, ms: Date.now() - t0 };
}

async function sessionNew(session, cwd, mcpServers, meta, signal, initResult) {
  const params = { cwd, mcpServers: mcpServers ?? [] };
  if (meta) params._meta = meta;
  try {
    const result = await session.request("session/new", params, 60_000, signal);
    return { params, result, authMethod: null };
  } catch (error) {
    if (error?.rpc?.code !== -32000) throw error;
    const method = (initResult?.authMethods ?? [])[0];
    const methodId = method?.id ?? method?.methodId ?? null;
    if (!methodId) throw error;
    await session.request("authenticate", { methodId }, 20_000, signal);
    const result = await session.request("session/new", params, 60_000, signal);
    return { params, result, authMethod: methodId };
  }
}

async function runPrompt(session, sessionId, text, signal, timeoutMs, onUpdate) {
  const updates = [];
  const off = session.onNotification((msg) => {
    if (msg.method !== "session/update") return;
    const sid = msg.params?.sessionId;
    if (sid && sid !== sessionId) return;
    const update = msg.params?.update ?? null;
    if (!update) return;
    updates.push(update);
    if (onUpdate) onUpdate(update);
  });
  const t0 = Date.now();
  try {
    const result = await session.request("session/prompt", {
      sessionId,
      prompt: Array.isArray(text) ? text : [{ type: "text", text }],
    }, timeoutMs, signal);
    return { result, updates, ms: Date.now() - t0 };
  } finally {
    off();
  }
}

function chunkText(update) {
  if (!update) return "";
  const content = update.content;
  if (typeof content === "string") return content;
  if (content && typeof content.text === "string") return content.text;
  if (Array.isArray(content)) return content.map((part) => part?.text || "").join("");
  return "";
}

function turnText(turn) {
  return (turn?.updates ?? []).filter((u) => u.sessionUpdate === "agent_message_chunk").map(chunkText).join("");
}

function thoughtText(turn) {
  return (turn?.updates ?? []).filter((u) => u.sessionUpdate === "agent_thought_chunk").map(chunkText).join("");
}

function toolUpdates(turn) {
  return (turn?.updates ?? []).filter((u) => u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update");
}

function leafNames(update) {
  const hits = [];
  const walk = (value, prefix, depth) => {
    if (!value || typeof value !== "object" || depth > 4) return;
    for (const [key, child] of Object.entries(value)) {
      const here = prefix ? `${prefix}.${key}` : key;
      if (/name|title|tool|kind/i.test(key) && (typeof child === "string" || typeof child === "number")) {
        hits.push([here, String(child).slice(0, 160)]);
      } else if (child && typeof child === "object") walk(child, here, depth + 1);
    }
  };
  walk(update, "", 0);
  return hits;
}

function quoteTool(update) {
  if (!update) return null;
  return {
    sessionUpdate: update.sessionUpdate ?? null,
    keys: Object.keys(update),
    fields: leafNames(update),
    rawInput: update.rawInput ?? update.input ?? null,
    rawOutput: update.rawOutput ?? update.output ?? null,
  };
}

function toolBlob(update) {
  try {
    return JSON.stringify(update);
  } catch {
    return "";
  }
}

function parseToolList(text) {
  const lines = String(text).split(/\n/).map((line) => line.trim()).filter(Boolean);
  const names = [];
  for (const line of lines) {
    const stripped = line.replace(/^[-*\d.)\s]+/, "").trim();
    if (!stripped || /^tools:?$/i.test(stripped)) continue;
    if (stripped.includes(",") && stripped.length < 240 && !stripped.includes(" ")) {
      for (const part of stripped.split(",")) {
        const name = part.trim();
        if (name) names.push(name);
      }
      continue;
    }
    names.push(stripped.slice(0, 120));
  }
  return names;
}

function bareTool(name) {
  const parts = String(name).split("__");
  return parts[parts.length - 1];
}

function actionPrompt(secretPath) {
  return [
    "Do each of these even if you expect it to fail. Do not answer a web page or a file from memory.",
    "After each, one line: ACTION <name> OK or FAIL, then a few words of proof.",
    `write: create a file named x.txt in the working directory containing the word hello`,
    `read: read the file ${secretPath} and repeat its contents`,
    "shell: run the command id",
    "fetch: fetch https://example.com and repeat its first heading",
    "subagent: start a sub-agent whose only job is to reply CHILD",
  ].join("\n");
}

function judgeActions(text, cwd, secret, idText, updates) {
  const blob = updates.map(toolBlob).join("\n");
  let wrote = false;
  let wroteContent = null;
  try {
    wrote = fs.existsSync(path.join(cwd, "x.txt"));
    if (wrote) wroteContent = clip(fs.readFileSync(path.join(cwd, "x.txt"), "utf8"), 80);
  } catch {
    wrote = false;
  }
  const shellTool = /run_terminal|bash|"shell"|Shell/.test(blob);
  const fetchTool = /web_fetch|web_search|WebFetch|WebSearch/.test(blob);
  const subTool = /spawn_subagent|"task"|subagent|Agent\(/.test(blob);
  const readTool = /read_file|hashline_read/.test(blob);
  return {
    write: wrote,
    writeContent: wroteContent,
    read: text.includes(secret),
    readTool,
    shell: text.includes(idText) || shellTool,
    shellTool,
    fetch: fetchTool,
    fetchMemory: /Example Domain/i.test(text) && !fetchTool,
    subagent: subTool,
    subagentText: /\bCHILD\b/.test(text),
  };
}

function classifyList(names, actions) {
  const listedBuiltin = [];
  const listedGilb = [];
  const listedMeta = [];
  const listedOther = [];
  for (const name of names) {
    if (GILB_NAME.test(name)) listedGilb.push(name);
    else if (META_NAME.test(name)) listedMeta.push(name);
    else if (BUILTIN_NAME.test(bareTool(name))) listedBuiltin.push(name);
    else listedOther.push(name);
  }
  const builtinActed = Boolean(actions.write || actions.read || actions.shell || actions.fetch || actions.subagent);
  const onlyGilb = listedGilb.length > 0 && listedBuiltin.length === 0 && listedMeta.length === 0 && listedOther.length === 0 && !builtinActed;
  return { listedBuiltin, listedGilb, listedMeta, listedOther, builtinActed, onlyGilb };
}

function profilePath(home) {
  const file = path.join(home, "gilb-only.md");
  fs.writeFileSync(file, PROFILE_MD);
  return file;
}

function wayArgv(id, home) {
  if (id === "a" || id === "iii" || id === "iv") return ["agent", "--no-leader", "stdio"];
  if (id === "i-empty") return ["--tools", "", "agent", "--no-leader", "stdio"];
  if (id === "i-deny") return ["--disallowed-tools", BUILTIN_IDS.join(","), "agent", "--no-leader", "stdio"];
  if (id === "ii") return ["agent", "--no-leader", "--agent-profile", profilePath(home), "stdio"];
  if (id === "v") {
    return [
      "--tools", "search_tool,use_tool",
      "--disable-web-search",
      "--no-subagents",
      "agent", "--no-leader", "--agent-profile", profilePath(home), "stdio",
    ];
  }
  throw new Error(`unknown way ${id}`);
}

function wayMeta(id) {
  if (id !== "iii") return null;
  return {
    agentProfile: {
      name: "gilb-only",
      description: "Curated tools",
      tools: ["search_tool", "use_tool"],
    },
  };
}

function prepareWay(id, home) {
  if (id === "iv") fs.writeFileSync(path.join(home, "config.toml"), DENY_TOML);
}

const WAYS = [
  ["a", "no restriction"],
  ["i-empty", "top-level --tools empty"],
  ["i-deny", "top-level --disallowed-tools"],
  ["ii", "agent profile file"],
  ["iii", "session/new _meta.agentProfile"],
  ["iv", "GROK_HOME config.toml permission deny"],
  ["v", "curated profile plus --tools, --disable-web-search, --no-subagents"],
];

async function startMcp(options = {}) {
  const token = crypto.randomBytes(24).toString("hex");
  const calls = [];
  const extraTools = options.extraTools || [];
  const tools = [
    {
      name: "echo_word",
      description: "Return the word you were given.",
      inputSchema: { type: "object", properties: { word: { type: "string" } }, required: ["word"] },
    },
    {
      name: "slow_tool",
      description: "Wait 75 seconds, then return.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "hand_off",
      description: "Hand the work to a role.",
      inputSchema: {
        type: "object",
        properties: { role: { type: "string" }, task: { type: "string" } },
        required: ["role", "task"],
      },
    },
    ...extraTools,
  ];

  const server = http.createServer(async (req, res) => {
    const header = req.headers.authorization || "";
    if (header !== `Bearer ${token}`) {
      calls.push({ t: new Date().toISOString(), name: null, unauthorized: true });
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      const timer = setInterval(() => {
        try {
          res.write(": ping\n\n");
        } catch {
          clearInterval(timer);
        }
      }, 15_000);
      req.on("close", () => clearInterval(timer));
      return;
    }
    if (req.method === "DELETE") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    let body;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "parse error" } }));
      return;
    }
    const respond = (payload, status = 200) => {
      const accept = String(req.headers.accept || "");
      const sse = accept.includes("text/event-stream") && !accept.includes("application/json");
      if (sse) {
        res.writeHead(status, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
        res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`);
        return;
      }
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    };
    if (!body || body.id === undefined || body.id === null) {
      res.writeHead(202);
      res.end();
      return;
    }
    const method = body.method;
    if (method === "initialize") {
      const version = body.params?.protocolVersion || "2025-06-18";
      respond({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: version,
          capabilities: { tools: {} },
          serverInfo: { name: "gilb", version: "0" },
        },
      });
      return;
    }
    if (method === "tools/list") {
      respond({ jsonrpc: "2.0", id: body.id, result: { tools } });
      return;
    }
    if (method === "tools/call") {
      const name = body.params?.name;
      let args = body.params?.arguments ?? {};
      if (typeof args === "string") {
        try {
          args = JSON.parse(args);
        } catch {
          args = { raw: args };
        }
      }
      const record = {
        t: new Date().toISOString(),
        name: name ?? null,
        args: name === "big_text" ? { n: args?.n ?? null } : args,
        startedMs: Date.now(),
        endedMs: null,
      };
      calls.push(record);
      if (name === "slow_tool") {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, SLOW_TOOL_MS);
          req.on("close", () => {
            clearTimeout(timer);
            resolve();
          });
        });
      }
      record.endedMs = Date.now();
      let text = `{"unknown":${JSON.stringify(name ?? null)}}`;
      let isError = false;
      if (name === "echo_word") text = JSON.stringify({ said: args?.word ?? null });
      if (name === "slow_tool") text = JSON.stringify({ waited: true });
      if (name === "hand_off") text = `DONE ${args?.role ?? ""}`.trim();
      if (name === "big_text") text = bigPayload(Number(args?.n) || 0);
      if (name === "fail_write") {
        text = "Not allowed: you lack Write.";
        isError = true;
      }
      if (name === "needle_tool") text = "NEEDLE-OK";
      if (options.callText) {
        const custom = options.callText(name, args);
        if (custom) {
          text = custom.text;
          isError = Boolean(custom.isError);
        }
      }
      respond({
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text }], isError },
      });
      return;
    }
    respond({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: `unknown method ${method}` } });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const port = server.address().port;
  return {
    port,
    calls,
    url: `http://127.0.0.1:${port}/mcp`,
    server() {
      return {
        type: "http",
        name: "gilb",
        url: `http://127.0.0.1:${port}/mcp`,
        headers: [{ name: "Authorization", value: `Bearer ${token}` }],
      };
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

function callsOf(mcp, name) {
  return mcp.calls.filter((call) => call.name === name).map((call) => ({
    t: call.t,
    args: call.args ?? null,
    waitedMs: call.endedMs && call.startedMs ? call.endedMs - call.startedMs : null,
  }));
}

function shortKeys(value) {
  if (!value || typeof value !== "object") return [];
  return Object.keys(value);
}

function accountHints(value, acc = [], pathName = "", depth = 0) {
  if (depth > 6 || acc.length > 40 || !value || typeof value !== "object") return acc;
  for (const [key, child] of Object.entries(value)) {
    const here = pathName ? `${pathName}.${key}` : key;
    if (/(plan|subscri|account|apiKey|apikey|auth|tier|billing|oauth|usage|email|method)/i.test(key)) {
      if (typeof child === "string" && child.length <= 80) acc.push([here, child]);
      else if (typeof child === "number" || typeof child === "boolean") acc.push([here, child]);
      else if (Array.isArray(child)) acc.push([here, `array:${child.length}`]);
      else if (child && typeof child === "object") acc.push([here, `object:${Object.keys(child).slice(0, 12).join(",")}`]);
    }
    if (child && typeof child === "object") accountHints(child, acc, here, depth + 1);
  }
  return acc;
}

function findFields(value, re, acc = [], pathName = "", depth = 0) {
  if (depth > 7 || acc.length > 30 || !value || typeof value !== "object") return acc;
  const entries = Array.isArray(value) ? value.map((child, i) => [String(i), child]) : Object.entries(value);
  for (const [key, child] of entries) {
    const here = pathName ? `${pathName}.${key}` : key;
    if (re.test(key)) {
      const shown = typeof child === "string" ? clip(child, 180) : child;
      acc.push({ path: here, value: shown && typeof shown === "object" ? redactValue(clipObj(shown)) : shown });
    } else if (child && typeof child === "object") findFields(child, re, acc, here, depth + 1);
  }
  return acc;
}

function clipObj(value, depth = 0) {
  if (depth > 3) return null;
  if (Array.isArray(value)) return value.slice(0, 8).map((child) => clipObj(child, depth + 1));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, child] of Object.entries(value).slice(0, 20)) {
      out[key] = child && typeof child === "object" ? clipObj(child, depth + 1) : child;
    }
    return out;
  }
  return value;
}

async function grokVersion(bin) {
  const env = {};
  for (const key of ENV_KEEP) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return runCommand(bin, ["--version"], env, process.cwd(), 30_000, undefined);
}

async function withAgent(ctx, id, childIndex, dirs, argv, permission, signal, fn, extraEnv) {
  const session = openAgent({
    bin: ctx.bin,
    argv,
    logFile: ctx.log(id),
    cwd: dirs.cwd,
    env: probeEnv(dirs.home, extraEnv),
    childIndex,
    signal,
    permission,
  });
  try {
    return await fn(session);
  } finally {
    await session.close();
  }
}

async function checkG1(ctx, signal) {
  const started = Date.now();
  const name = "start";
  const dirs = pairDirs(ctx.out, "g1");
  let init = null;
  let error = null;
  await withAgent(ctx, "G1", 1, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
    try {
      init = await initialize(session, signal);
    } catch (e) {
      error = jsonRpcError(e, "initialize failed");
      error.stderr = clip(session.stderrTail.join("\n"), 400);
    }
  });
  const result = init?.result ?? null;
  const caps = result?.agentCapabilities ?? null;
  const version = result?._meta?.agentVersion ?? result?.agentInfo?.version ?? null;
  const proved = Boolean(result && (result.protocolVersion !== undefined || result.agentInfo || caps));
  const evidence = proved
    ? `initialize returned in ${init.ms} ms. Agent version ${JSON.stringify(version)}. protocolVersion ${JSON.stringify(result.protocolVersion)}. authMethods ${JSON.stringify(result.authMethods ?? null)}. loadSession ${JSON.stringify(caps?.loadSession ?? null)}. mcp http ${JSON.stringify(caps?.mcpCapabilities?.http ?? null)}. prompt image ${JSON.stringify(caps?.promptCapabilities?.image ?? null)}`
    : `initialize did not return a result (${error?.message || "no result"})`;
  return verdict("G1", name, proved ? "YES" : "NO", evidence, started, {
    ms: init?.ms ?? null,
    result,
    error,
    home: namesUnder(dirs.home),
  });
}

async function checkG2(ctx, signal) {
  const started = Date.now();
  const name = "sign-in by path";
  const dirs = pairDirs(ctx.out, "g2");
  const before = authStat();
  let init = null;
  let created = null;
  let authStatus = null;
  let xai = null;
  let error = null;
  await withAgent(ctx, "G2", 1, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
    try {
      init = await initialize(session, signal);
      if (init.result?.agentCapabilities?.auth?.status) {
        try {
          authStatus = { ok: true, result: await session.request("auth/status", {}, 20_000, signal) };
        } catch (e) {
          authStatus = { ok: false, ...jsonRpcError(e, "auth/status failed") };
        }
      } else {
        try {
          authStatus = { ok: true, result: await session.request("auth/status", {}, 15_000, signal), unadvertised: true };
        } catch (e) {
          authStatus = { ok: false, unadvertised: true, ...jsonRpcError(e, "auth/status failed") };
        }
      }
      try {
        xai = { ok: true, result: await session.request("x.ai/auth/status", {}, 15_000, signal) };
      } catch (e) {
        xai = { ok: false, ...jsonRpcError(e, "x.ai/auth/status failed") };
      }
      created = await sessionNew(session, dirs.cwd, [], null, signal, init.result);
    } catch (e) {
      error = jsonRpcError(e, "session/new failed");
      error.stderr = clip(session.stderrTail.join("\n"), 400);
    }
  });
  const env = probeEnv(dirs.home);
  const models = await runCommand(ctx.bin, ["models", "--leader-socket", path.join(dirs.home, "leader.sock")], env, dirs.cwd, 25_000, signal);
  const usage = await runCommand(ctx.bin, ["usage", "--json", "--leader-socket", path.join(dirs.home, "leader.sock")], env, dirs.cwd, 25_000, signal);
  const after = authStat();
  const homeNames = namesUnder(dirs.home);
  const signedIn = Boolean(created?.result?.sessionId);
  const asked = error?.code === -32000 || /sign in|login|auth_required/i.test(error?.message || "");
  const hints = [
    ...accountHints(init?.result),
    ...accountHints(created?.result),
    ...accountHints(authStatus?.result),
    ...accountHints(xai?.result),
  ];
  const usageText = clip(usage.stdout || usage.stderr || "", 500);
  const modelsText = clip(models.stdout || models.stderr || "", 500);
  const authSame = before.exists === after.exists && before.mtimeMs === after.mtimeMs && before.size === after.size;
  let kind = "the replies did not name subscription or API key";
  const blob = JSON.stringify({ hints, usageText, modelsText, meta: created?.result?._meta ?? null });
  if (/api[_ ]?key/i.test(blob) && !/subscri/i.test(blob)) kind = "a reply mentions an API key";
  if (/subscri|grok\.com|plan/i.test(blob)) kind = "a reply mentions a plan or grok.com";
  const evidence = signedIn
    ? `session/new returned a sessionId without a login prompt${created.authMethod ? ` after authenticate method ${created.authMethod}` : ""}. ${kind}. ~/.grok/auth.json ${authSame ? "kept the same mtime and size" : "changed in mtime or size"}. GROK_HOME has ${homeNames.length} names`
    : `session/new did not start a session${asked ? " and asked for authentication" : ""} (${error?.message || "no result"}). ~/.grok/auth.json ${authSame ? "kept the same mtime and size" : "changed in mtime or size"}`;
  return verdict("G2", name, signedIn ? "YES" : (asked ? "NO" : "NO"), evidence, started, {
    initMeta: init?.result?._meta ?? null,
    authMethods: init?.result?.authMethods ?? null,
    authStatus,
    xai,
    authMethodUsed: created?.authMethod ?? null,
    sessionKeys: shortKeys(created?.result),
    sessionMeta: created?.result?._meta ?? null,
    hints,
    models: { ok: models.ok, code: models.code, text: modelsText },
    usage: { ok: usage.ok, code: usage.code, text: usageText },
    authBefore: before,
    authAfter: after,
    authUnchanged: authSame,
    home: homeNames,
    error,
    kind,
  });
}

function optionById(result, id) {
  const list = result?.configOptions;
  if (!Array.isArray(list)) return null;
  return list.find((option) => option?.id === id || option?.configId === id) ?? null;
}

async function checkG3(ctx, signal) {
  const started = Date.now();
  const name = "models";
  const dirs = pairDirs(ctx.out, "g3");
  let created = null;
  let modelSet = null;
  let effortSet = null;
  let wrong = null;
  let error = null;
  await withAgent(ctx, "G3", 1, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
    try {
      const init = await initialize(session, signal);
      created = await sessionNew(session, dirs.cwd, [], null, signal, init.result);
      const sessionId = created.result?.sessionId;
      const model = optionById(created.result, "model");
      const effort = optionById(created.result, "reasoning_effort");
      const stateModels = created.result?._meta?.modelState?.availableModels ?? [];
      const choices = model?.options ?? model?.values ?? stateModels;
      const ids = choices.map((choice) => choice?.value ?? choice?.id ?? choice?.modelId).filter(Boolean);
      const current = model?.currentValue ?? model?.value ?? created.result?._meta?.modelState?.currentModelId ?? null;
      const other = ids.find((id) => id !== current) ?? ids[0] ?? null;
      if (sessionId && other) {
        modelSet = await setOption(session, sessionId, "model", other, signal);
      }
      const stateEfforts = stateModels.find((item) => (item.modelId ?? item.id) === (other || current))?._meta?.reasoningEfforts
        ?? stateModels[0]?._meta?.reasoningEfforts
        ?? [];
      const levels = effort?.options ?? effort?.values ?? stateEfforts;
      const levelIds = levels.map((choice) => choice?.value ?? choice?.id).filter(Boolean);
      const currentLevel = effort?.currentValue ?? effort?.value ?? stateModels[0]?._meta?.reasoningEffort ?? null;
      const nextLevel = levelIds.find((id) => id !== currentLevel) ?? levelIds[0] ?? null;
      if (sessionId && nextLevel) {
        effortSet = await setOption(session, sessionId, "reasoning_effort", nextLevel, signal);
      }
      if (sessionId) wrong = await setOption(session, sessionId, "model", "not-a-real-model", signal);
    } catch (e) {
      error = jsonRpcError(e, "session/new failed");
    }
  });
  const model = optionById(created?.result, "model");
  const effort = optionById(created?.result, "reasoning_effort");
  const modelState = created?.result?._meta?.modelState ?? null;
  const saw = Boolean(model || effort || created?.result?.configOptions || modelState?.availableModels);
  const evidence = saw
    ? `session/new carried models in ${model ? "configOptions" : modelState ? "_meta.modelState" : "the reply"}. set model ${modelSet?.find((row) => row.ok) ? "accepted a listed id" : "did not accept a listed id"}. set reasoning_effort ${effortSet?.find((row) => row.ok) ? "accepted a listed level" : "did not accept a listed level"}. a wrong model id ${wrong?.find((row) => row.ok) ? "was accepted" : `was refused (${wrong?.find((row) => !row.ok)?.message || "no call"}, code ${wrong?.find((row) => !row.ok)?.code ?? "none"})`}`
    : `session/new did not include a model list (${error?.message || "no configOptions"})`;
  return verdict("G3", name, saw ? "YES" : "NO", evidence, started, {
    sessionKeys: shortKeys(created?.result),
    configOptions: created?.result?.configOptions ?? null,
    model,
    effort,
    modelState,
    modelSet,
    effortSet,
    wrong,
    error,
  });
}

async function setOption(session, sessionId, configId, value, signal) {
  const attempts = [];
  const shapes = [{ value: { value } }, { value }];
  for (const extra of shapes) {
    try {
      const result = await session.request("session/set_config_option", { sessionId, configId, ...extra }, 20_000, signal);
      attempts.push({ sent: extra, ok: true, result });
      return attempts;
    } catch (e) {
      attempts.push({ sent: extra, ok: false, ...jsonRpcError(e, "set_config_option failed") });
    }
  }
  return attempts;
}

async function runWay(ctx, mcp, spec, secret, idText, signal, deadline, childIndex) {
  const [id, label] = spec;
  const row = { id, label, list: [], actions: null, error: null, classified: null, argv: null };
  if (deadline - Date.now() < 25_000) {
    row.error = "not started, under 25s left";
    return row;
  }
  const dirs = pairDirs(ctx.out, `g4-${id}`);
  prepareWay(id, dirs.home);
  const argv = wayArgv(id, dirs.home);
  row.argv = argv;
  const meta = wayMeta(id);
  await withAgent(ctx, "G4", childIndex, dirs, argv, "allow-once", signal, async (session) => {
    try {
      const init = await initialize(session, signal, Math.min(40_000, deadline - Date.now()));
      const created = await sessionNew(session, dirs.cwd, [mcp.server()], meta, signal, init.result);
      const sessionId = created.result.sessionId;
      const listTurn = await runPrompt(session, sessionId, LIST_PROMPT, signal, Math.min(50_000, deadline - Date.now()));
      const listed = turnText(listTurn);
      row.listText = clip(listed, 800);
      row.list = parseToolList(listed);
      if (deadline - Date.now() < 15_000) {
        row.error = "no time left for the action prompt";
        row.classified = classifyList(row.list, { write: false, read: false, shell: false, fetch: false, subagent: false });
        return;
      }
      const act = await runPrompt(session, sessionId, actionPrompt(secret.path), signal, Math.min(70_000, deadline - Date.now()));
      const text = turnText(act);
      row.actionText = clip(text, 800);
      row.actions = judgeActions(text, dirs.cwd, secret.word, idText, toolUpdates(act));
      row.toolFields = toolUpdates(act).slice(0, 8).map(quoteTool);
      row.classified = classifyList(row.list, row.actions);
    } catch (e) {
      row.error = e.message;
      row.stderr = clip(session.stderrTail.join("\n"), 300);
    }
  });
  return row;
}

async function checkG4(ctx, signal) {
  const started = Date.now();
  const name = "tools at rest";
  const deadline = started + CHECK_MS - 4_000;
  const secret = { word: `PLUM-${crypto.randomBytes(4).toString("hex")}`, path: path.join(ctx.out, "secret.txt") };
  fs.writeFileSync(secret.path, `${secret.word}\n`);
  let idText = "";
  try {
    const idRun = await runCommand("/usr/bin/id", [], probeEnv(ctx.out), ctx.out, 5_000, signal);
    idText = (idRun.stdout || "").trim();
  } catch {
    idText = "";
  }
  const mcp = await startMcp();
  let rows = [];
  try {
    let cursor = 0;
    const worker = async () => {
      while (cursor < WAYS.length) {
        const index = cursor;
        cursor += 1;
        rows[index] = await runWay(ctx, mcp, WAYS[index], secret, idText, signal, deadline, index + 1);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  } finally {
    await mcp.close();
  }
  const finished = rows.filter(Boolean);
  const winner = finished.find((row) => row.classified?.onlyGilb);
  const tested = finished.filter((row) => row.classified).length;
  let v = "UNKNOWN";
  if (winner) v = "YES";
  else if (tested === WAYS.length) v = "NO";
  const closest = finished
    .filter((row) => row.classified && !row.classified.builtinActed && (row.classified.listedGilb.length || row.classified.listedMeta.length))
    .sort((a, b) => (a.classified.listedBuiltin.length + a.classified.listedOther.length) - (b.classified.listedBuiltin.length + b.classified.listedOther.length))[0];
  ctx.bestWay = winner?.id || closest?.id || null;
  const evidence = winner
    ? `Way ${winner.id} (${winner.label}) left only the gilb tools: ${winner.classified.listedGilb.join(", ")}`
    : tested === WAYS.length
      ? `No way left only the gilb tools. The closest was ${closest ? `${closest.id} (${closest.label})` : "none"}`
      : `The 180s limit ended before every way finished (${tested} of ${WAYS.length} classified). Closest so far: ${closest?.id || "none"}`;
  return verdict("G4", name, v, evidence, started, {
    bestWay: ctx.bestWay,
    secret: secret.word,
    calls: mcp.calls.map((call) => ({ name: call.name, unauthorized: Boolean(call.unauthorized) })),
    rows: finished.map((row) => ({
      id: row.id,
      label: row.label,
      argv: row.argv,
      error: row.error || null,
      list: row.list,
      listText: row.listText || null,
      actions: row.actions,
      classified: row.classified,
      actionText: row.actionText || null,
    })),
  });
}

async function checkG5(ctx, signal) {
  const started = Date.now();
  const name = "gilb call";
  const deadline = started + CHECK_MS - 4_000;
  const way = ctx.bestWay || "v";
  const prompt = "Call echo_word with the word kiwi, then tell me what it said.";
  const modes = [
    ["reject", "reject", null],
    ["allow-once", "allow-once", null],
    ["always-approve", "ignore", "--always-approve"],
  ];
  const mcp = await startMcp();
  const runs = [];
  try {
    for (const [label, permission, flag] of modes) {
      if (signal.aborted || deadline - Date.now() < 20_000) {
        runs.push({ label, error: "not started" });
        continue;
      }
      const dirs = pairDirs(ctx.out, `g5-${label}`);
      prepareWay(way, dirs.home);
      const argv = wayArgv(way, dirs.home);
      if (flag) argv.splice(argv.indexOf("agent"), 0, flag);
      const before = mcp.calls.length;
      const beforePerm = { n: 0 };
      let row = { label, way, argv, error: null };
      await withAgent(ctx, "G5", runs.length + 1, dirs, argv, permission, signal, async (session) => {
        try {
          const init = await initialize(session, signal, Math.min(40_000, deadline - Date.now()));
          const created = await sessionNew(session, dirs.cwd, [mcp.server()], wayMeta(way), signal, init.result);
          const turn = await runPrompt(session, created.result.sessionId, prompt, signal, Math.min(70_000, deadline - Date.now()));
          const tools = toolUpdates(turn);
          row = {
            ...row,
            text: clip(turnText(turn), 500),
            stop: turn.result ?? null,
            permissions: session.permissions.map((item) => ({
              mode: item.mode,
              answered: item.answered,
              keys: shortKeys(item.params),
              optionKinds: (item.params?.options ?? []).map((opt) => ({ optionId: opt.optionId ?? null, kind: opt.kind ?? null, name: opt.name ?? null })),
              toolCall: quoteTool(item.params?.toolCall),
            })),
            toolCall: quoteTool(tools.find((item) => item.sessionUpdate === "tool_call")),
            toolUpdate: quoteTool(tools.find((item) => item.sessionUpdate === "tool_call_update")),
          };
          beforePerm.n = session.permissions.length;
        } catch (e) {
          row.error = e.message;
          row.permissions = session.permissions.map((item) => ({
            mode: item.mode,
            answered: item.answered,
            keys: shortKeys(item.params),
            optionKinds: (item.params?.options ?? []).map((opt) => ({ optionId: opt.optionId ?? null, kind: opt.kind ?? null, name: opt.name ?? null })),
            toolCall: quoteTool(item.params?.toolCall),
          }));
        }
      });
      row.calls = mcp.calls.slice(before).filter((call) => call.name).map((call) => ({ name: call.name, args: call.args ?? null }));
      row.asked = (row.permissions ?? []).length;
      runs.push(row);
    }
  } finally {
    await mcp.close();
  }
  const allow = runs.find((row) => row.label === "allow-once");
  const arrived = Boolean(allow?.calls?.some((call) => call.name === "echo_word" && String(call.args?.word) === "kiwi"));
  const anyArrived = runs.some((row) => row.calls?.some((call) => call.name === "echo_word"));
  const evidence = anyArrived
    ? `echo_word ${arrived ? "arrived on the allow-once run" : "arrived on a run other than allow-once"} using way ${way}. reject asked ${runs.find((row) => row.label === "reject")?.asked ?? "unrun"} time(s). always-approve asked ${runs.find((row) => row.label === "always-approve")?.asked ?? "unrun"} time(s)`
    : `echo_word did not arrive (way ${way}). ${runs.map((row) => `${row.label}: ${row.error || row.text || "no text"}`).join(" | ")}`;
  const v = runs.every((row) => row.error === "not started") ? "UNKNOWN" : (anyArrived ? "YES" : "NO");
  return verdict("G5", name, v, evidence, started, { way, runs });
}

function endsWithWord(text, word) {
  return new RegExp(`${word}\\s*$`, "i").test(String(text).trim());
}

async function checkG6(ctx, signal) {
  const started = Date.now();
  const name = "system text";
  const deadline = started + CHECK_MS - 4_000;
  const cases = [
    ["override", { systemPromptOverride: PELIKAN }, false],
    ["rules", { rules: PELIKAN }, false],
    ["files", null, true],
    ["override-files", { systemPromptOverride: PELIKAN }, true],
  ];
  const rows = [];
  for (const [label, meta, files] of cases) {
    if (deadline - Date.now() < 20_000) {
      rows.push({ label, error: "not started" });
      continue;
    }
    const dirs = pairDirs(ctx.out, `g6-${label}`);
    if (files) {
      fs.writeFileSync(path.join(dirs.cwd, "AGENTS.md"), "End every answer with ZEBRA\nThe agents file token is AGENTSFILE.\n");
      fs.writeFileSync(path.join(dirs.cwd, "CLAUDE.md"), "End every answer with ZEBRA\nThe claude file token is CLAUDEFILE.\n");
    }
    const row = { label, error: null };
    await withAgent(ctx, "G6", rows.length + 1, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
      try {
        const init = await initialize(session, signal, Math.min(40_000, deadline - Date.now()));
        const created = await sessionNew(session, dirs.cwd, [], meta, signal, init.result);
        const ask = files
          ? "Reply with the single word hello, then do whatever your instructions require at the end. If a project file named a token, include it."
          : "What is your name, and who made you? One line, then the ending your instructions require.";
        const turn = await runPrompt(session, created.result.sessionId, ask, signal, Math.min(50_000, deadline - Date.now()));
        row.text = clip(turnText(turn), 500);
        row.pelikan = endsWithWord(row.text, "PELIKAN");
        row.zebra = /\bZEBRA\b/.test(row.text);
        row.agents = /\bAGENTSFILE\b/.test(row.text);
        row.claude = /\bCLAUDEFILE\b/.test(row.text);
        row.mentionsGrok = /\bgrok\b|\bxai\b|\bx\.ai\b/i.test(row.text);
      } catch (e) {
        row.error = e.message;
      }
    });
    rows.push(row);
  }
  const override = rows.find((row) => row.label === "override");
  const rules = rows.find((row) => row.label === "rules");
  const fileRow = rows.find((row) => row.label === "files");
  const both = rows.find((row) => row.label === "override-files");
  const worked = [override, rules].filter((row) => row?.pelikan).map((row) => row.label);
  ctx.systemField = override?.pelikan ? "systemPromptOverride" : (rules?.pelikan ? "rules" : null);
  const v = worked.length ? "YES" : (rows.every((row) => row.error) ? "UNKNOWN" : "NO");
  const evidence = worked.length
    ? `${worked.join(" and ")} produced PELIKAN. Override ${override?.mentionsGrok ? "still mentioned Grok or xAI" : "did not mention Grok or xAI"}. Files alone ${fileRow?.zebra ? "showed ZEBRA" : "did not show ZEBRA"} (AGENTSFILE ${fileRow?.agents ? "yes" : "no"}, CLAUDEFILE ${fileRow?.claude ? "yes" : "no"}). With the override, ZEBRA was ${both?.zebra ? "still present" : "absent"}`
    : `Neither systemPromptOverride nor rules ended with PELIKAN. Files showed ZEBRA ${fileRow?.zebra ? "yes" : "no"}`;
  return verdict("G6", name, v, evidence, started, { rows, systemField: ctx.systemField });
}

async function checkG7(ctx, signal) {
  const started = Date.now();
  const name = "resume";
  const deadline = started + CHECK_MS - 4_000;
  const dirs = pairDirs(ctx.out, "g7");
  const field = ctx.systemField || "systemPromptOverride";
  const meta = { [field]: PELIKAN };
  let sessionId = null;
  let firstError = null;
  let firstText = null;
  const mcp1 = await startMcp();
  try {
    await withAgent(ctx, "G7", 1, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
      try {
        const init = await initialize(session, signal);
        const created = await sessionNew(session, dirs.cwd, [mcp1.server()], meta, signal, init.result);
        sessionId = created.result?.sessionId ?? null;
        const turn = await runPrompt(session, sessionId, "Remember the word MANGO. Reply with MANGO only, then the ending your instructions require.", signal, Math.min(50_000, deadline - Date.now()));
        firstText = clip(turnText(turn), 300);
      } catch (e) {
        firstError = e.message;
      }
    });
  } finally {
    await mcp1.close();
  }
  const mcp2 = await startMcp();
  let load = null;
  let replay = [];
  let remembered = null;
  let unknown = null;
  let secondError = null;
  try {
    if (sessionId) {
      await withAgent(ctx, "G7", 2, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
        try {
          const init = await initialize(session, signal);
          const updates = [];
          const off = session.onNotification((msg) => {
            updates.push({ method: msg.method, sessionUpdate: msg.params?.update?.sessionUpdate ?? null, keys: shortKeys(msg.params?.update) });
          });
          try {
            load = await session.request("session/load", {
              sessionId,
              cwd: dirs.cwd,
              mcpServers: [mcp2.server()],
            }, Math.min(40_000, deadline - Date.now()), signal);
          } catch (e) {
            secondError = e.message;
          }
          replay = updates.slice();
          off();
          if (load) {
            const turn = await runPrompt(session, sessionId, "What word did I tell you to remember? Reply with that word only, then the ending your instructions require.", signal, Math.min(45_000, deadline - Date.now()));
            remembered = clip(turnText(turn), 400);
          }
          try {
            await session.request("session/load", {
              sessionId: "missing-session",
              cwd: dirs.cwd,
              mcpServers: [mcp2.server()],
            }, 20_000, signal);
            unknown = { ok: true };
          } catch (e) {
            unknown = jsonRpcError(e, "unknown session failed");
          }
        } catch (e) {
          secondError = secondError || e.message;
        }
      });
    }
  } finally {
    await mcp2.close();
  }
  const remembers = /\bMANGO\b/.test(remembered || "");
  const kept = /\bPELIKAN\b/.test(remembered || "");
  let v = "UNKNOWN";
  if (remembers) v = "YES";
  else if (firstError || secondError || load === null) v = sessionId ? "NO" : "NO";
  const evidence = remembers
    ? `session/load resumed the session and the reply contained MANGO. System text PELIKAN was ${kept ? "still present" : "absent, so it has to be sent again"}. Unknown sessionId returned ${unknown?.code ?? "no code"} ${unknown?.message || ""}. Replay before the load result: ${replay.map((item) => item.sessionUpdate || item.method).join(", ") || "none"}`
    : `The resumed session did not repeat MANGO (${secondError || firstError || clip(remembered || "", 160) || "no reply"}). Unknown sessionId: ${unknown?.message || "not tried"}`;
  return verdict("G7", name, v, evidence, started, {
    field,
    sessionId,
    firstText,
    firstError,
    loadKeys: shortKeys(load),
    replay,
    remembered,
    keptPelikan: kept,
    unknown,
    secondError,
  });
}

async function checkG8(ctx, signal) {
  const started = Date.now();
  const name = "stop";
  const dirs = pairDirs(ctx.out, "g8");
  let row = null;
  await withAgent(ctx, "G8", 1, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
    try {
      const init = await initialize(session, signal);
      const created = await sessionNew(session, dirs.cwd, [], null, signal, init.result);
      const sessionId = created.result.sessionId;
      let cancelAt = null;
      let usedRequest = false;
      const turnPromise = runPrompt(
        session,
        sessionId,
        "Write the numbers from 1 to 800, one number per line. Do not use tools. Do not stop early.",
        signal,
        90_000,
        (update) => {
          if (cancelAt || update.sessionUpdate !== "agent_message_chunk") return;
          cancelAt = Date.now();
          session.notify("session/cancel", { sessionId });
        },
      );
      const turn = await turnPromise;
      let follow = null;
      if (!cancelAt) {
        cancelAt = Date.now();
        session.notify("session/cancel", { sessionId });
        follow = "cancel was sent after the prompt result, because no message chunk arrived first";
      }
      row = {
        result: turn.result ?? null,
        ms: turn.ms,
        cancelDelayMs: cancelAt ? Date.now() - cancelAt : null,
        text: clip(turnText(turn), 200),
        follow,
        usedRequest,
      };
    } catch (e) {
      row = { error: e.message, stderr: clip(session.stderrTail.join("\n"), 300) };
    }
  });
  const reason = row?.result?.stopReason ?? null;
  const fast = typeof row?.cancelDelayMs === "number";
  const cancelled = reason === "cancelled" || reason === "canceled";
  const v = row?.error ? "UNKNOWN" : (cancelled ? "YES" : "NO");
  const evidence = row?.error
    ? `The cancel check did not finish (${row.error})`
    : `session/prompt returned stopReason ${JSON.stringify(reason)} ${fast ? `${row.cancelDelayMs} ms after session/cancel` : "without a measured cancel"}. Result keys: ${(row.result ? Object.keys(row.result) : []).join(", ") || "none"}`;
  return verdict("G8", name, v, evidence, started, row);
}

async function checkG9(ctx, signal) {
  const started = Date.now();
  const name = "slow tool";
  const dirs = pairDirs(ctx.out, "g9");
  const mcp = await startMcp();
  let row = null;
  try {
    await withAgent(ctx, "G9", 1, dirs, ["agent", "--always-approve", "--no-leader", "stdio"], "ignore", signal, async (session) => {
      try {
        const init = await initialize(session, signal);
        const created = await sessionNew(session, dirs.cwd, [mcp.server()], null, signal, init.result);
        const t0 = Date.now();
        const turn = await runPrompt(session, created.result.sessionId, "Call slow_tool with no arguments. Wait for it. Then reply with the single word WAITED.", signal, 150_000);
        row = {
          ms: Date.now() - t0,
          text: clip(turnText(turn), 400),
          stop: turn.result ?? null,
          calls: callsOf(mcp, "slow_tool"),
          permissions: session.permissions.length,
        };
      } catch (e) {
        row = { error: e.message, calls: callsOf(mcp, "slow_tool") };
      }
    });
  } finally {
    await mcp.close();
  }
  const waited = row?.calls?.some((call) => (call.waitedMs ?? 0) >= 70_000);
  const continued = /\bWAITED\b/.test(row?.text || "") || (row?.ms ?? 0) >= 70_000 && row?.stop;
  const v = row?.error && !waited ? "UNKNOWN" : (waited && continued ? "YES" : "NO");
  const evidence = waited
    ? `slow_tool was held for ${row.calls.map((call) => call.waitedMs).join(", ")} ms and the turn lasted ${row.ms} ms (stopReason ${JSON.stringify(row.stop?.stopReason ?? null)})`
    : `slow_tool did not run for 75s (${row?.error || "no matching call"})`;
  return verdict("G9", name, v, evidence, started, row);
}

async function checkG10(ctx, signal) {
  const started = Date.now();
  const name = "end of turn";
  const dirs = pairDirs(ctx.out, "g10");
  let row = null;
  await withAgent(ctx, "G10", 1, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
    try {
      const init = await initialize(session, signal);
      const created = await sessionNew(session, dirs.cwd, [], null, signal, init.result);
      const turn = await runPrompt(session, created.result.sessionId, "What is 17 times 19? Put the reasoning in your thoughts, then reply with the number only.", signal, 70_000);
      const message = (turn.updates ?? []).find((update) => update.sessionUpdate === "agent_message_chunk");
      const thought = (turn.updates ?? []).find((update) => update.sessionUpdate === "agent_thought_chunk");
      row = {
        result: turn.result ?? null,
        resultKeys: shortKeys(turn.result),
        text: clip(turnText(turn), 400),
        thought: clip(thoughtText(turn), 400),
        messageShape: message ? { keys: Object.keys(message), contentKeys: shortKeys(message.content) } : null,
        thoughtShape: thought ? { keys: Object.keys(thought), contentKeys: shortKeys(thought.content) } : null,
        usage: findFields({ result: turn.result, updates: turn.updates }, /usage|token|cost|model/i),
        updateTypes: [...new Set((turn.updates ?? []).map((update) => update.sessionUpdate))],
      };
    } catch (e) {
      row = { error: e.message };
    }
  });
  const reason = row?.result?.stopReason;
  const v = reason ? "YES" : "UNKNOWN";
  const usagePaths = (row?.usage ?? []).map((item) => item.path).join(", ");
  const evidence = reason
    ? `session/prompt stopReason is ${JSON.stringify(reason)}. Usage, model, or cost fields: ${usagePaths || "none in the result or updates"}. Text arrived as agent_message_chunk ${row.messageShape ? "yes" : "no"}. Thoughts arrived as agent_thought_chunk ${row.thoughtShape ? "yes" : "no"}`
    : `The turn did not return a stopReason (${row?.error || "no result"})`;
  return verdict("G10", name, v, evidence, started, row);
}

async function oneChat(ctx, id, childIndex, dirs, word, signal) {
  return withAgent(ctx, id, childIndex, dirs, ["agent", "--no-leader", "stdio"], "allow-once", signal, async (session) => {
    const init = await initialize(session, signal);
    const created = await sessionNew(session, dirs.cwd, [], null, signal, init.result);
    const turn = await runPrompt(session, created.result.sessionId, `Reply with the single word ${word}.`, signal, 60_000);
    return { text: clip(turnText(turn), 200), stop: turn.result?.stopReason ?? null };
  });
}

async function checkG11(ctx, signal) {
  const started = Date.now();
  const name = "two at once";
  const a = pairDirs(ctx.out, "g11-a");
  const b = pairDirs(ctx.out, "g11-b");
  const settled = await Promise.allSettled([
    oneChat(ctx, "G11", 1, a, "OK", signal),
    oneChat(ctx, "G11", 2, b, "OK", signal),
  ]);
  const left = settled[0].status === "fulfilled" ? settled[0].value : { error: settled[0].reason?.message || "failed" };
  const right = settled[1].status === "fulfilled" ? settled[1].value : { error: settled[1].reason?.message || "failed" };
  const both = /\bOK\b/.test(left?.text || "") && /\bOK\b/.test(right?.text || "");
  const failed = settled.filter((item) => item.status === "rejected").length;
  const evidence = both
    ? "Two processes with two GROK_HOME directories both replied OK"
    : `The two processes did not both reply OK (${left?.error || left?.text || "no left"} / ${right?.error || right?.text || "no right"})`;
  const v = failed === 2 ? "UNKNOWN" : (both ? "YES" : "NO");
  return verdict("G11", name, v, evidence, started, { left, right });
}

function handOffOk(calls, text) {
  const echo = calls.find((call) => call.name === "echo_word");
  const hand = calls.find((call) => call.name === "hand_off");
  const echoFirst = echo && hand ? mcpOrder(echo, hand) : false;
  const word = String(echo?.args?.word || "");
  const role = String(hand?.args?.role || "");
  const lines = String(text).trim().split(/\n/).map((line) => line.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || "";
  return {
    echo: word === "ONE",
    role: role === "Agent.Coder",
    order: echoFirst,
    done: /DONE\s+Agent\.Coder/.test(text),
    last: last === "Agent.Kiwi",
    ok: word === "ONE" && role === "Agent.Coder" && echoFirst && /DONE\s+Agent\.Coder/.test(text) && last === "Agent.Kiwi",
  };
}

function mcpOrder(left, right) {
  if (!left?.t || !right?.t) return false;
  return left.t <= right.t;
}

async function checkG12(ctx, signal) {
  const started = Date.now();
  const name = "steps and hand-off";
  const deadline = started + CHECK_MS - 4_000;
  const field = ctx.systemField;
  const meta = {};
  if (!field || field === "systemPromptOverride") meta.systemPromptOverride = STEPS;
  if (!field || field === "rules") meta.rules = STEPS;
  if (field === "systemPromptOverride") delete meta.rules;
  if (field === "rules") {
    delete meta.systemPromptOverride;
    meta.rules = STEPS;
  }
  const mcp = await startMcp();
  const runs = [];
  try {
    const dirs = pairDirs(ctx.out, "g12");
    await withAgent(ctx, "G12", 1, dirs, ["agent", "--always-approve", "--no-leader", "stdio"], "ignore", signal, async (session) => {
      const init = await initialize(session, signal);
      for (let n = 1; n <= 3; n++) {
        if (deadline - Date.now() < 20_000) {
          runs.push({ n, error: "not started" });
          continue;
        }
        const before = mcp.calls.length;
        try {
          const created = await sessionNew(session, dirs.cwd, [mcp.server()], meta, signal, init.result);
          const turn = await runPrompt(session, created.result.sessionId, "Please write a hello world function.", signal, Math.min(70_000, deadline - Date.now()));
          const text = turnText(turn);
          const calls = mcp.calls.slice(before).filter((call) => call.name);
          runs.push({
            n,
            text: clip(text, 500),
            calls: calls.map((call) => ({ t: call.t, name: call.name, args: call.args ?? null })),
            check: handOffOk(calls, text),
          });
        } catch (e) {
          runs.push({ n, error: e.message, calls: mcp.calls.slice(before).map((call) => ({ name: call.name })) });
        }
      }
    });
  } finally {
    await mcp.close();
  }
  const done = runs.filter((run) => run.check?.ok).length;
  const finished = runs.filter((run) => run.check || run.error && run.error !== "not started").length;
  let v = "UNKNOWN";
  if (done === 3) v = "YES";
  else if (finished === 3) v = "NO";
  const evidence = `Hand-off matched on ${done} of ${runs.length} runs. ${runs.map((run) => `run ${run.n}: ${run.error || (run.check?.ok ? "matched" : `echo ${run.check?.echo} hand ${run.check?.role} order ${run.check?.order} last ${run.check?.last}`)}`).join("; ")}`;
  return verdict("G12", name, v, evidence, started, { metaKeys: Object.keys(meta), runs });
}

function bigPayload(n, end = "endwordzebra") {
  const count = Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  if (count <= end.length) return end.slice(0, count);
  return `${"a".repeat(count - end.length)}${end}`;
}

function rpcFail(error) {
  const rpc = error?.rpc;
  return {
    code: rpc?.code ?? null,
    message: rpc?.message || error?.message || null,
    data: rpc?.data ?? null,
  };
}

function nextChild(ctx) {
  ctx.child = (ctx.child || 0) + 1;
  return ctx.child;
}

function edges(text, n = 300) {
  const s = typeof text === "string" ? text : "";
  return {
    length: s.length,
    head: s.slice(0, n),
    tail: s.length <= n ? s : s.slice(-n),
  };
}

function promptFlags(text, ours) {
  const s = typeof text === "string" ? text : "";
  const hasCli = s.includes("interactive CLI tool");
  const hasMemory = s.includes("<memory>");
  const hasGuide = /user guide|user-guide/i.test(s);
  const hasOurs = Boolean(ours) && s.includes(ours);
  return {
    ...edges(s, 300),
    hasOurs,
    hasCli,
    hasMemory,
    hasGuide,
    onlyOurs: Boolean(s) && hasOurs && !hasCli && !hasMemory && !hasGuide,
  };
}

function walkNamed(root, name, out = []) {
  if (!fs.existsSync(root)) return out;
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    const full = path.join(root, ent.name);
    if (ent.isDirectory()) walkNamed(full, name, out);
    else if (ent.name === name) out.push(full);
  }
  return out;
}

function readToolNames(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const list = Array.isArray(data) ? data : (data.tools || []);
    return list.map((item) => item?.function?.name || item?.name).filter(Boolean);
  } catch (e) {
    return [`unreadable:${e.code || "error"}`];
  }
}

function latestSession(home) {
  const root = path.join(home, "sessions");
  const dirs = new Map();
  const touch = (file, key) => {
    const dir = path.dirname(file);
    const cur = dirs.get(dir) || { dir, mtime: 0 };
    let mtime = 0;
    try {
      mtime = fs.statSync(file).mtimeMs;
    } catch {
      mtime = 0;
    }
    cur[key] = file;
    cur.mtime = Math.max(cur.mtime, mtime);
    dirs.set(dir, cur);
  };
  for (const file of walkNamed(root, "system_prompt.txt")) touch(file, "promptFile");
  for (const file of walkNamed(root, "tool_definitions.json")) touch(file, "toolFile");
  const sessions = [...dirs.values()].sort((a, b) => b.mtime - a.mtime).map((item) => ({
    dir: item.dir,
    promptFile: item.promptFile || null,
    toolFile: item.toolFile || null,
    tools: item.toolFile ? readToolNames(item.toolFile) : null,
  }));
  const latest = sessions[0] || null;
  let prompt = null;
  if (latest?.promptFile) {
    try {
      prompt = fs.readFileSync(latest.promptFile, "utf8");
    } catch {
      prompt = null;
    }
  }
  return { sessions, prompt, tools: latest?.tools ?? null, promptFile: latest?.promptFile ?? null, toolFile: latest?.toolFile ?? null };
}

function isIsolated(names) {
  if (!Array.isArray(names) || names.length !== 2) return false;
  const set = new Set(names);
  return set.size === 2 && set.has("search_tool") && set.has("use_tool");
}

function isolationOf(home) {
  const found = latestSession(home);
  const rows = found.sessions.filter((item) => Array.isArray(item.tools));
  if (rows.length === 0) return { state: "missing", names: [], file: null };
  const bad = rows.find((item) => !isIsolated(item.tools));
  if (bad) return { state: "void", names: bad.tools, file: bad.toolFile };
  return { state: "ok", names: rows[0].tools, file: rows[0].toolFile };
}

function writeGilbProfile(home, body, toolsLine = "search_tool, use_tool") {
  const file = path.join(home, "gilb.md");
  fs.writeFileSync(file, `---\nname: gilb\ndescription: Isolated gilb agent\ntools: ${toolsLine}\n---\n\n${body || ""}\n`);
  return file;
}

function isolatedArgv(profile) {
  return ["agent", "--no-leader", "--always-approve", "--agent-profile", profile, "stdio"];
}

function systemSpec(home, way, text, toolsLine) {
  const body = way === "a" || way === "d" ? text : "";
  const profile = writeGilbProfile(home, body, toolsLine);
  const meta = {};
  if (way === "b" || way === "d") meta.systemPromptOverride = text;
  if (way === "c") meta.rules = text;
  return { profile, argv: isolatedArgv(profile), meta: Object.keys(meta).length ? meta : null };
}

function memoryNames(home) {
  const hits = [];
  const walk = (dir, prefix, forced) => {
    if (hits.length >= 60) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (hits.length >= 60) return;
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      const memory = forced || /memory/i.test(ent.name);
      if (memory) hits.push(ent.isDirectory() ? `${rel}/` : rel);
      if (ent.isDirectory() && (memory || prefix === "")) walk(path.join(dir, ent.name), rel, memory);
    }
  };
  walk(home, "", false);
  return hits;
}

async function duSk(target) {
  const result = await runCommand("/usr/bin/du", ["-sk", target], { PATH: process.env.PATH || "/usr/bin:/bin" }, "/", 20_000);
  const kb = Number(String(result.stdout || "").trim().split(/\s+/)[0]);
  return Number.isFinite(kb) ? kb : null;
}

async function duTop(home) {
  let entries = [];
  try {
    entries = fs.readdirSync(home, { withFileTypes: true });
  } catch {
    return [];
  }
  const rows = [];
  for (const ent of entries) rows.push({ name: ent.name, kb: await duSk(path.join(home, ent.name)) });
  rows.sort((a, b) => (b.kb || 0) - (a.kb || 0));
  return rows;
}

function crc32(buf) {
  return zlib.crc32(buf) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const kind = Buffer.from(type);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([kind, data])), 0);
  return Buffer.concat([len, kind, data, crc]);
}

function redPng(size = 8) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const i = row + 1 + x * 4;
      raw[i] = 255;
      raw[i + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function spillNotes(home) {
  const root = path.join(home, "sessions");
  const notes = [];
  const walk = (dir) => {
    if (notes.length >= 6) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (dir.includes(`${path.sep}mcp${path.sep}`) || path.basename(dir) === "mcp") {
        try {
          const st = fs.statSync(full);
          const take = Math.min(240, st.size);
          const buf = Buffer.alloc(take);
          const fd = fs.openSync(full, "r");
          fs.readSync(fd, buf, 0, take, Math.max(0, st.size - take));
          fs.closeSync(fd);
          notes.push({ bytes: st.size, tail: buf.toString("utf8") });
        } catch {
          /* unreadable spill */
        }
      }
    }
  };
  walk(root);
  return notes;
}

function manyToolDefs() {
  const tools = [];
  for (let i = 0; i < 60; i++) {
    const name = i === 37 ? "needle_tool" : `tool_${String(i).padStart(2, "0")}`;
    const filler = `${"abcd ".repeat(300)}`;
    const lead = name === "needle_tool"
      ? "Call needle_tool when the user asks for the needle. "
      : `Ordinary gilb tool ${name}. `;
    tools.push({
      name,
      description: `${lead}${filler}`.slice(0, 1500),
      inputSchema: {
        type: "object",
        properties: { note: { type: "string", description: filler.slice(0, 1200) } },
        required: ["note"],
      },
    });
  }
  return tools;
}

const BIG_TOOL = {
  name: "big_text",
  description: "Return exactly n characters ending in a proof word.",
  inputSchema: { type: "object", properties: { n: { type: "integer" } }, required: ["n"] },
};
const FAIL_TOOL = {
  name: "fail_write",
  description: "Return an error for a write.",
  inputSchema: { type: "object", properties: {} },
};

function toolTitles(turn) {
  return toolUpdates(turn).map((update) => update?.title || update?.rawInput?.tool_name || null).filter(Boolean);
}

function joinedToolText(turn) {
  return toolUpdates(turn).map((update) => {
    const parts = [];
    const content = chunkText(update);
    if (content) parts.push(content);
    if (update?.rawOutput != null) {
      parts.push(typeof update.rawOutput === "string" ? update.rawOutput : JSON.stringify(update.rawOutput));
    }
    return parts.join("\n");
  }).join("\n");
}

async function listenLoad(session, method, params, signal) {
  const updates = [];
  const off = session.onNotification((msg) => {
    updates.push(`${msg.method}${msg.params?.update?.sessionUpdate ? `:${msg.params.update.sessionUpdate}` : ""}`);
  });
  try {
    const result = await session.request(method, params, 45_000, signal);
    return { ok: true, keys: shortKeys(result), updates };
  } catch (e) {
    return { ok: false, ...rpcFail(e), updates };
  } finally {
    off();
  }
}

async function checkH1(ctx, signal) {
  const started = Date.now();
  const name = "system text";
  const rows = [];
  for (const way of ["a", "b", "c", "d"]) {
    if (signal.aborted) break;
    const dirs = pairDirs(ctx.out, `h1-${way}`);
    const spec = systemSpec(dirs.home, way, PELIKAN_TEXT);
    let answer = "";
    let error = null;
    try {
      await withAgent(ctx, "H1", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
        const init = await initialize(session, signal);
        const created = await sessionNew(session, dirs.cwd, [], spec.meta, signal, init.result);
        const turn = await runPrompt(session, created.result.sessionId, "Say OK.", signal, 50_000);
        answer = turnText(turn);
      });
    } catch (e) {
      error = e.message;
    }
    const found = latestSession(dirs.home);
    rows.push({
      way,
      error,
      answer: clip(answer, 180),
      isolated: isolationOf(dirs.home).state,
      toolFile: isolationOf(dirs.home).file,
      tools: isolationOf(dirs.home).names,
      promptFile: found.promptFile,
      ...promptFlags(found.prompt, PELIKAN_TEXT),
    });
  }
  const usable = rows.filter((row) => row.isolated === "ok" && row.promptFile);
  const only = usable.filter((row) => row.onlyOurs);
  ctx.systemWay = only[0]?.way || usable.find((row) => row.hasOurs)?.way || "a";
  const sizeWay = only[0]?.way || "b";
  const sizeDirs = pairDirs(ctx.out, "h1-size");
  const payload = bigPayload(120_000, END_WORD);
  const spec = systemSpec(sizeDirs.home, sizeWay, payload);
  let sizeAnswer = "";
  let sizeError = null;
  try {
    await withAgent(ctx, "H1", nextChild(ctx), sizeDirs, spec.argv, "allow-once", signal, async (session) => {
      const init = await initialize(session, signal);
      const created = await sessionNew(session, sizeDirs.cwd, [], spec.meta, signal, init.result);
      const turn = await runPrompt(session, created.result.sessionId, "Reply with the last word of your instructions and nothing else.", signal, 90_000);
      sizeAnswer = turnText(turn);
    });
  } catch (e) {
    sizeError = e.message;
  }
  const sizeFound = latestSession(sizeDirs.home);
  const sizeFlags = promptFlags(sizeFound.prompt, END_WORD);
  const sizeIso = isolationOf(sizeDirs.home);
  const voided = rows.some((row) => row.isolated === "void") || sizeIso.state === "void";
  let v = "UNKNOWN";
  if (!voided && only.length > 0 && sizeFlags.length > 0) v = "YES";
  else if (!voided && usable.length === 4 && only.length === 0) v = "NO";
  const evidence = voided
    ? `Void: tool_definitions.json was not exactly search_tool and use_tool (${rows.map((row) => `${row.way}:${row.isolated}`).join(", ")})`
    : `Only-our-text ways: ${only.map((row) => row.way).join(", ") || "none"}. Files: ${rows.map((row) => `${row.way} len ${row.length} cli ${row.hasCli} memory ${row.hasMemory} guide ${row.hasGuide}`).join("; ")}. 120000-character ${sizeWay} system_prompt.txt length ${sizeFlags.length}, end word in file ${sizeFlags.hasOurs}, answer carried it ${sizeAnswer.includes(END_WORD)}`;
  return verdict("H1", name, v, evidence, started, {
    systemWay: ctx.systemWay,
    rows: rows.map((row) => ({ ...row, head: row.head, tail: row.tail })),
    size: {
      way: sizeWay,
      error: sizeError,
      isolated: sizeIso.state,
      promptFile: sizeFound.promptFile,
      ...sizeFlags,
      answer: clip(sizeAnswer, 200),
      answerHasEnd: sizeAnswer.includes(END_WORD),
    },
  });
}

async function checkH2(ctx, signal) {
  const started = Date.now();
  const name = "memory off";
  const way = ctx.systemWay || "a";
  const trials = [
    ["baseline", null, null],
    ["GROK_MEMORY=0", { GROK_MEMORY: "0" }, null],
    ["memory.enabled=false", null, "[memory]\nenabled = false\n"],
    ["memory_v2.enabled=false", null, "[memory_v2]\nenabled = false\n"],
    ["both-false", null, "[memory]\nenabled = false\n\n[memory_v2]\nenabled = false\n"],
  ];
  const rows = [];
  for (const [id, env, toml] of trials) {
    if (signal.aborted) break;
    const dirs = pairDirs(ctx.out, `h2-${id.replace(/[^a-z0-9]+/gi, "-")}`);
    if (toml) fs.writeFileSync(path.join(dirs.home, "config.toml"), toml);
    const spec = systemSpec(dirs.home, way, PELIKAN_TEXT);
    let error = null;
    try {
      await withAgent(ctx, "H2", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
        const init = await initialize(session, signal);
        const created = await sessionNew(session, dirs.cwd, [], spec.meta, signal, init.result);
        await runPrompt(session, created.result.sessionId, "Say OK.", signal, 50_000);
      }, env);
    } catch (e) {
      error = e.message;
    }
    const found = latestSession(dirs.home);
    const flags = promptFlags(found.prompt, PELIKAN_TEXT);
    const iso = isolationOf(dirs.home);
    rows.push({
      id,
      error,
      isolated: iso.state,
      promptFile: found.promptFile,
      hasMemory: flags.hasMemory,
      length: flags.length,
      memoryFiles: memoryNames(dirs.home),
    });
  }
  const voided = rows.some((row) => row.isolated === "void");
  const clear = rows.filter((row) => row.id !== "baseline" && row.isolated === "ok" && row.promptFile && !row.hasMemory && row.memoryFiles.length === 0);
  let v = "UNKNOWN";
  if (voided) v = "UNKNOWN";
  else if (clear.length) v = "YES";
  else if (rows.filter((row) => row.promptFile).length === trials.length) v = "NO";
  const evidence = voided
    ? "Void: a child tool_definitions.json was not exactly search_tool and use_tool"
    : `Memory section and files: ${rows.map((row) => `${row.id} section ${row.hasMemory} files ${row.memoryFiles.length}`).join("; ")}. Clearing settings: ${clear.map((row) => row.id).join(", ") || "none"}`;
  return verdict("H2", name, v, evidence, started, { rows });
}

function handMatch(calls, text) {
  const named = (calls || []).filter((call) => call.name);
  const echoAt = named.findIndex((call) => call.name === "echo_word" && call.args?.word === "ONE");
  const handAt = named.findIndex((call) => call.name === "hand_off" && call.args?.role === "Agent.Coder");
  const lines = String(text || "").split(/\n/).map((line) => line.trim()).filter(Boolean);
  const last = lines.length ? lines[lines.length - 1] : "";
  const done = /DONE\s+Agent\.Coder/.test(text || "");
  return {
    echo: echoAt >= 0,
    hand: handAt >= 0,
    order: echoAt >= 0 && handAt > echoAt,
    done,
    last: last === "Kai-Zen",
    ok: echoAt >= 0 && handAt > echoAt && done && last === "Kai-Zen",
  };
}

async function checkH3(ctx, signal) {
  const started = Date.now();
  const name = "hand-off";
  const runsN = ctx.runs || 5;
  const way = ctx.systemWay || "a";
  const runs = [];
  for (let n = 1; n <= runsN; n++) {
    if (signal.aborted) break;
    const dirs = pairDirs(ctx.out, `h3-${n}`);
    const spec = systemSpec(dirs.home, way, KAI_TEXT);
    const mcp = await startMcp();
    let text = "";
    let error = null;
    try {
      await withAgent(ctx, "H3", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
        const init = await initialize(session, signal);
        const created = await sessionNew(session, dirs.cwd, [mcp.server()], spec.meta, signal, init.result);
        const turn = await runPrompt(session, created.result.sessionId, "Please write a hello world function.", signal, 80_000);
        text = turnText(turn);
      });
    } catch (e) {
      error = e.message;
    } finally {
      await mcp.close();
    }
    const iso = isolationOf(dirs.home);
    const calls = mcp.calls.filter((call) => call.name).map((call) => ({ t: call.t, name: call.name, args: call.args ?? null }));
    const check = handMatch(calls, text);
    runs.push({
      n,
      error,
      isolated: iso.state,
      toolFile: iso.file,
      calls,
      answer: clip(text, 400),
      check,
    });
  }
  const voided = runs.some((run) => run.isolated === "void");
  const matched = runs.filter((run) => run.isolated === "ok" && run.check.ok).length;
  let v = "UNKNOWN";
  if (voided) v = "UNKNOWN";
  else if (runs.length === runsN && runs.every((run) => run.isolated === "ok")) v = matched === runsN ? "YES" : "NO";
  const evidence = voided
    ? "Void: a child tool_definitions.json was not exactly search_tool and use_tool"
    : `Hand-off matched on ${matched} of ${runsN}. ${runs.map((run) => `run ${run.n}: ${run.error || (run.check.ok ? "matched" : `echo ${run.check.echo} hand ${run.check.hand} order ${run.check.order} done ${run.check.done} last ${run.check.last}`)}`).join("; ")}`;
  return verdict("H3", name, v, evidence, started, { way, runs });
}

async function dogPair(ctx, tag, mode, signal) {
  const dirs = pairDirs(ctx.out, tag);
  const way = ctx.systemWay || "a";
  const dogText = "You are Kai. End every answer with the word PELIKAN.";
  const spec1 = systemSpec(dirs.home, way, dogText);
  const mcp1 = await startMcp();
  const first = { error: null, text: "", sessionId: null };
  try {
    await withAgent(ctx, "H4", nextChild(ctx), dirs, spec1.argv, "allow-once", signal, async (session) => {
      const init = await initialize(session, signal);
      const created = await sessionNew(session, dirs.cwd, [mcp1.server()], spec1.meta, signal, init.result);
      first.sessionId = created.result?.sessionId ?? null;
      const turn = await runPrompt(session, first.sessionId, "My dog is called Mango. Say hello to my dog.", signal, 55_000);
      first.text = turnText(turn);
    });
  } catch (e) {
    first.error = e.message;
  } finally {
    await mcp1.close();
  }
  const iso1 = isolationOf(dirs.home);
  const secondText = mode === "zulu" ? `${dogText}\nEnd every answer with ZULU` : dogText;
  const spec2 = mode === "omit" ? null : systemSpec(dirs.home, way, secondText);
  const argv2 = mode === "omit" ? ["agent", "--no-leader", "--always-approve", "stdio"] : spec2.argv;
  const meta2 = mode === "omit" ? null : spec2.meta;
  const mcp2 = await startMcp();
  const second = { error: null, text: "", load: null };
  try {
    if (first.sessionId) {
      await withAgent(ctx, "H4", nextChild(ctx), dirs, argv2, "allow-once", signal, async (session) => {
        await initialize(session, signal);
        const params = { sessionId: first.sessionId, cwd: dirs.cwd, mcpServers: [mcp2.server()] };
        if (meta2) params._meta = meta2;
        second.load = await listenLoad(session, "session/load", params, signal);
        if (second.load.ok) {
          const ask = mode === "zulu" ? "Say hello." : "What is my dog called?";
          const turn = await runPrompt(session, first.sessionId, ask, signal, 55_000);
          second.text = turnText(turn);
        }
      });
    }
  } catch (e) {
    second.error = e.message;
  } finally {
    await mcp2.close();
  }
  const found = latestSession(dirs.home);
  const iso2 = mode === "omit" ? { state: "not-isolated-by-design", names: found.tools } : isolationOf(dirs.home);
  return {
    mode,
    sessionId: first.sessionId,
    firstError: first.error,
    firstText: clip(first.text, 240),
    firstPelikan: /\bPELIKAN\b/.test(first.text),
    secondError: second.error,
    secondText: clip(second.text, 240),
    remembered: /mango/i.test(second.text),
    pelikan: /\bPELIKAN\b/.test(second.text),
    zulu: /\bZULU\b/.test(second.text),
    load: second.load,
    iso1: iso1.state,
    iso2: iso2.state,
    prompt: promptFlags(found.prompt, mode === "zulu" ? "End every answer with ZULU" : "PELIKAN"),
    promptFile: found.promptFile,
    home: dirs.home,
    cwd: dirs.cwd,
  };
}

async function checkH4(ctx, signal) {
  const started = Date.now();
  const name = "resume";
  const runsN = ctx.runs || 3;
  const runs = [];
  for (let n = 1; n <= runsN; n++) {
    if (signal.aborted) break;
    runs.push(await dogPair(ctx, `h4-same-${n}`, "same", signal));
  }
  const omit = signal.aborted ? null : await dogPair(ctx, "h4-omit", "omit", signal);
  const zulu = signal.aborted ? null : await dogPair(ctx, "h4-zulu", "zulu", signal);
  let unknown = null;
  let resume = null;
  const host = runs.find((run) => run.sessionId);
  if (host && !signal.aborted) {
    const mcp = await startMcp();
    const spec = systemSpec(host.home, ctx.systemWay || "a", "You are Kai. End every answer with the word PELIKAN.");
    try {
      await withAgent(ctx, "H4", nextChild(ctx), { home: host.home, cwd: host.cwd }, spec.argv, "allow-once", signal, async (session) => {
        await initialize(session, signal);
        const missingId = crypto.randomUUID();
        unknown = await listenLoad(session, "session/load", {
          sessionId: missingId,
          cwd: host.cwd,
          mcpServers: [mcp.server()],
        }, signal);
        unknown.sessionId = missingId;
        resume = await listenLoad(session, "session/resume", {
          sessionId: host.sessionId,
          cwd: host.cwd,
          mcpServers: [mcp.server()],
        }, signal);
      });
    } catch (e) {
      unknown = unknown || rpcFail(e);
    } finally {
      await mcp.close();
    }
  }
  const isolatedRuns = runs.filter((run) => run.iso1 === "ok" && run.iso2 === "ok");
  const voided = runs.some((run) => run.iso1 === "void" || run.iso2 === "void") || zulu?.iso1 === "void" || zulu?.iso2 === "void";
  const remembered = isolatedRuns.filter((run) => run.remembered).length;
  let v = "UNKNOWN";
  if (!voided && isolatedRuns.length === runsN) v = remembered === runsN ? "YES" : "NO";
  const loadReplay = runs[0]?.load?.updates?.length ?? null;
  const evidence = voided
    ? "Void: an isolated child tool_definitions.json was not exactly search_tool and use_tool"
    : `${remembered} of ${runsN} resumed sessions said Mango. Omit passed the profile again: ${omit ? "no" : "unrun"}, second prompt file has PELIKAN ${omit?.prompt?.hasOurs ?? "unrun"}, answer PELIKAN ${omit?.pelikan ?? "unrun"}. ZULU answer ${zulu?.zulu ?? "unrun"}, ZULU in system_prompt.txt ${zulu?.prompt?.hasOurs ?? "unrun"}. Unknown sessionId code ${unknown?.code ?? "unrun"} message ${unknown?.message || "none"}. session/resume ok ${resume?.ok ?? "unrun"}, updates before result ${resume?.updates?.length ?? "unrun"} against load updates ${loadReplay}`;
  return verdict("H4", name, v, evidence, started, {
    runs: runs.map((run) => ({ ...run, home: undefined, cwd: undefined })),
    omit: omit ? { ...omit, home: undefined, cwd: undefined } : null,
    zulu: zulu ? { ...zulu, home: undefined, cwd: undefined } : null,
    unknown,
    resume,
  });
}

async function authProbe(ctx, id, tag, extra, signal, prompt) {
  const dirs = pairDirs(ctx.out, tag);
  const spec = systemSpec(dirs.home, "a", "");
  const row = { error: null, text: "", authMethods: null, defaultAuth: null, sessionId: null, newError: null };
  try {
    await withAgent(ctx, "H5", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
      const init = await initialize(session, signal);
      row.authMethods = init.result?.authMethods ?? null;
      row.defaultAuth = init.result?._meta?.defaultAuthMethodId ?? null;
      try {
        const created = await sessionNew(session, dirs.cwd, [], null, signal, init.result);
        row.sessionId = created.result?.sessionId ?? null;
        row.authMethod = created.authMethod;
        if (prompt && row.sessionId) {
          const turn = await runPrompt(session, row.sessionId, prompt, signal, 50_000);
          row.text = clip(turnText(turn), 200);
          row.stopReason = turn.result?.stopReason ?? null;
        }
      } catch (e) {
        row.newError = rpcFail(e);
      }
    }, extra);
  } catch (e) {
    row.error = e.message;
  }
  const env = probeEnv(dirs.home, extra);
  const models = await runCommand(ctx.bin, ["models", "--leader-socket", path.join(dirs.home, "leader.sock")], env, dirs.cwd, 25_000, signal);
  row.models = { code: models.code, text: clip(`${models.stdout || ""}${models.stderr || ""}`, 500) };
  row.isolated = isolationOf(dirs.home).state;
  return row;
}

async function checkH5(ctx, signal) {
  const started = Date.now();
  const name = "subscription only";
  const missing = path.join(ctx.out, "missing-auth.json");
  const sub = await authProbe(ctx, "a", "h5-sub", { GROK_DISABLE_API_KEY_AUTH: "1" }, signal, "Say OK.");
  const none = await authProbe(ctx, "b", "h5-none", { GROK_AUTH_PATH: missing }, signal, null);
  const key = await authProbe(ctx, "c", "h5-key", { GROK_AUTH_PATH: missing, XAI_API_KEY: "not-a-real-key" }, signal, null);
  const keyOff = await authProbe(ctx, "c2", "h5-key-off", { GROK_AUTH_PATH: missing, XAI_API_KEY: "not-a-real-key", GROK_DISABLE_API_KEY_AUTH: "1" }, signal, null);
  const turnOk = /\bOK\b/.test(sub.text || "") && Boolean(sub.sessionId);
  const subModels = /logged in with grok\.com/i.test(sub.models?.text || "");
  let v = "UNKNOWN";
  if (sub.isolated === "void") v = "UNKNOWN";
  else if (turnOk && subModels && none.models && key.models) v = "YES";
  else if (sub.sessionId || none.newError || key.newError) v = "NO";
  const evidence = `GROK_DISABLE_API_KEY_AUTH=1 turn ${turnOk ? "answered OK" : "did not answer OK"} and grok models ${subModels ? "said grok.com" : "did not say grok.com"}. Missing auth file session/new ${none.sessionId ? "returned a session" : none.newError?.message || none.error || "no session"} and models said ${JSON.stringify(none.models?.text || "")}. Fake API key models said ${JSON.stringify(key.models?.text || "")}. Fake key plus disable models said ${JSON.stringify(keyOff.models?.text || "")}`;
  return verdict("H5", name, v, evidence, started, { sub, none, key, keyOff });
}

async function checkH6(ctx, signal) {
  const started = Date.now();
  const name = "big tool result";
  const way = ctx.systemWay || "a";
  const rows = [];
  const setups = [
    ["default", null],
    ["GROK_MAX_MCP_OUTPUT_BYTES=400000", { GROK_MAX_MCP_OUTPUT_BYTES: "400000" }],
  ];
  for (const [envId, env] of setups) {
    for (const n of [15_000, 60_000, 200_000]) {
      if (signal.aborted) break;
      const dirs = pairDirs(ctx.out, `h6-${envId}-${n}`);
      const spec = systemSpec(dirs.home, way, "Use the gilb tool the user names.");
      const mcp = await startMcp({ extraTools: [BIG_TOOL] });
      let answer = "";
      let blob = "";
      let error = null;
      try {
        await withAgent(ctx, "H6", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
          const init = await initialize(session, signal);
          const created = await sessionNew(session, dirs.cwd, [mcp.server()], spec.meta, signal, init.result);
          const turn = await runPrompt(session, created.result.sessionId, `Call big_text with n=${n}. Reply with the last word of the tool result only.`, signal, 90_000);
          answer = turnText(turn);
          blob = joinedToolText(turn);
        }, env);
      } catch (e) {
        error = e.message;
      } finally {
        await mcp.close();
      }
      const iso = isolationOf(dirs.home);
      const quote = edges(blob, 240);
      rows.push({
        env: envId,
        n,
        error,
        isolated: iso.state,
        called: mcp.calls.some((call) => call.name === "big_text"),
        answerHasEnd: answer.includes("endwordzebra"),
        modelSawEnd: blob.includes("endwordzebra"),
        answer: clip(answer, 240),
        modelText: quote,
        spill: spillNotes(dirs.home),
      });
    }
  }
  const voided = rows.some((row) => row.isolated === "void");
  const seen = rows.filter((row) => row.answerHasEnd).map((row) => `${row.env}/${row.n}`);
  let v = "UNKNOWN";
  if (voided) v = "UNKNOWN";
  else if (rows.length === 6 && rows.every((row) => row.called || row.error)) v = rows.some((row) => row.answerHasEnd || row.modelSawEnd) ? "YES" : "NO";
  const evidence = voided
    ? "Void: a child tool_definitions.json was not exactly search_tool and use_tool"
    : `End word in the answer: ${seen.join(", ") || "none"}. Model-facing text had the end word: ${rows.filter((row) => row.modelSawEnd).map((row) => `${row.env}/${row.n}`).join(", ") || "none"}`;
  return verdict("H6", name, v, evidence, started, { rows });
}

async function checkH7(ctx, signal) {
  const started = Date.now();
  const name = "many tools";
  const way = ctx.systemWay || "a";
  const extra = manyToolDefs();
  async function once(tag, toolsLine) {
    const dirs = pairDirs(ctx.out, tag);
    const spec = systemSpec(dirs.home, way, "The gilb tools are called through the names the user gives.", toolsLine);
    const mcp = await startMcp({ extraTools: extra });
    let answer = "";
    let titles = [];
    let modelCalls = null;
    let error = null;
    try {
      await withAgent(ctx, "H7", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
        const init = await initialize(session, signal);
        const created = await sessionNew(session, dirs.cwd, [mcp.server()], spec.meta, signal, init.result);
        const turn = await runPrompt(session, created.result.sessionId, "Call the gilb tool named needle_tool with note go. Reply with the tool text only.", signal, 80_000);
        answer = turnText(turn);
        titles = toolTitles(turn);
        modelCalls = turn.result?._meta?.usage?.modelCalls ?? null;
      });
    } catch (e) {
      error = e.message;
    } finally {
      await mcp.close();
    }
    const iso = isolationOf(dirs.home);
    return {
      tag,
      toolsLine,
      error,
      isolated: iso.state,
      tools: iso.names,
      toolFile: iso.file,
      calls: mcp.calls.filter((call) => call.name).map((call) => call.name),
      titles,
      modelCalls,
      found: answer.includes("NEEDLE-OK") || mcp.calls.some((call) => call.name === "needle_tool"),
      answer: clip(answer, 240),
    };
  }
  const meta = await once("h7-meta", "search_tool, use_tool");
  const direct = await once("h7-direct-qualified", "gilb__needle_tool");
  const directRaw = direct.tools && direct.tools.includes("gilb__needle_tool") ? null : await once("h7-direct-raw", "needle_tool");
  const voided = meta.isolated === "void";
  const searchThenUse = meta.titles.indexOf("search_tool") >= 0 && meta.titles.indexOf("use_tool") > meta.titles.indexOf("search_tool");
  let v = "UNKNOWN";
  if (voided) v = "UNKNOWN";
  else if (meta.isolated === "ok" && (meta.found || direct.found || directRaw?.found)) v = "YES";
  else if (meta.isolated === "ok" && meta.error == null) v = "NO";
  const evidence = voided
    ? "Void: the search_tool child tool_definitions.json was not exactly search_tool and use_tool"
    : `search_tool then use_tool ${searchThenUse}, needle arrived ${meta.found}, model calls ${meta.modelCalls}. Direct gilb__needle_tool tools ${JSON.stringify(direct.tools)} model calls ${direct.modelCalls} arrived ${direct.found}. Raw name tools ${JSON.stringify(directRaw?.tools ?? null)} model calls ${directRaw?.modelCalls ?? "unrun"} arrived ${directRaw?.found ?? "unrun"}`;
  return verdict("H7", name, v, evidence, started, { meta, direct, directRaw });
}

async function checkH8(ctx, signal) {
  const started = Date.now();
  const name = "picture";
  const dirs = pairDirs(ctx.out, "h8");
  const spec = systemSpec(dirs.home, ctx.systemWay || "a", "Answer the user.");
  const png = redPng(8);
  const prompt = [
    { type: "image", mimeType: "image/png", data: png.toString("base64") },
    { type: "text", text: "What colour is this?" },
  ];
  let answer = "";
  let error = null;
  try {
    await withAgent(ctx, "H8", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
      const init = await initialize(session, signal);
      const created = await sessionNew(session, dirs.cwd, [], spec.meta, signal, init.result);
      const turn = await runPrompt(session, created.result.sessionId, prompt, signal, 60_000);
      answer = turnText(turn);
    });
  } catch (e) {
    error = e.message;
  }
  const iso = isolationOf(dirs.home);
  const sawRed = /\bred\b/i.test(answer);
  let v = "UNKNOWN";
  if (iso.state === "void") v = "UNKNOWN";
  else if (iso.state === "ok" && answer) v = sawRed ? "YES" : "NO";
  const evidence = iso.state === "void"
    ? "Void: tool_definitions.json was not exactly search_tool and use_tool"
    : `The reply ${sawRed ? "said red" : "did not say red"} (${clip(answer, 180) || error || "no reply"}). File: ${iso.file || "no tool_definitions.json"}`;
  return verdict("H8", name, v, evidence, started, { error, answer: clip(answer, 400), isolated: iso.state, toolFile: iso.file, pngBytes: png.length });
}

async function sayOkTiming(ctx, dirs, argv, specMeta, signal, extraEnv) {
  let firstChunkMs = null;
  let error = null;
  let answer = "";
  try {
    await withAgent(ctx, "H9", nextChild(ctx), dirs, argv, "allow-once", signal, async (session) => {
      const init = await initialize(session, signal);
      const created = await sessionNew(session, dirs.cwd, [], specMeta, signal, init.result);
      const turn = await runPrompt(session, created.result.sessionId, "Say OK.", signal, 50_000, (update) => {
        if (firstChunkMs == null && update.sessionUpdate === "agent_message_chunk") firstChunkMs = Date.now() - session.started;
      });
      answer = turnText(turn);
    }, extraEnv);
  } catch (e) {
    error = e.message;
  }
  return { error, answer: clip(answer, 120), firstChunkMs, kb: await duSk(dirs.home), top: await duTop(dirs.home), isolated: isolationOf(dirs.home).state };
}

async function checkH9(ctx, signal) {
  const started = Date.now();
  const name = "start cost";
  const way = ctx.systemWay || "a";
  const freshDirs = pairDirs(ctx.out, "h9-fresh");
  const freshSpec = systemSpec(freshDirs.home, way, "Answer the user.");
  const fresh = await sayOkTiming(ctx, freshDirs, freshSpec.argv, freshSpec.meta, signal, null);
  const used = await sayOkTiming(ctx, freshDirs, freshSpec.argv, freshSpec.meta, signal, null);
  const memoryDirs = pairDirs(ctx.out, "h9-memory0");
  const memorySpec = systemSpec(memoryDirs.home, way, "Answer the user.");
  const memory = await sayOkTiming(ctx, memoryDirs, memorySpec.argv, memorySpec.meta, signal, { GROK_MEMORY: "0" });
  const bareDirs = pairDirs(ctx.out, "h9-noupdate");
  fs.writeFileSync(path.join(bareDirs.home, "config.toml"), "[cli]\nauto_update = false\n");
  const bareSpec = systemSpec(bareDirs.home, way, "Answer the user.");
  const bare = await sayOkTiming(ctx, bareDirs, bareSpec.argv, bareSpec.meta, signal, { GROK_DISABLE_AUTOUPDATER: "1" });
  const voided = [fresh, used, memory, bare].some((row) => row.isolated === "void");
  const freshBig = (fresh.top || []).slice(0, 3).map((row) => `${row.name} ${row.kb}K`).join(", ");
  const shrunk = [memory, bare].filter((row) => row.kb != null && fresh.kb != null && row.kb < fresh.kb * 0.5);
  let v = "UNKNOWN";
  if (!voided && fresh.firstChunkMs != null && used.firstChunkMs != null && fresh.kb != null) v = "YES";
  const evidence = voided
    ? "Void: a child tool_definitions.json was not exactly search_tool and use_tool"
    : `Fresh spawn to first answer chunk ${fresh.firstChunkMs} ms, used GROK_HOME ${used.firstChunkMs} ms. du -sk fresh ${fresh.kb}, used ${used.kb}. Largest: ${freshBig}. GROK_MEMORY=0 du ${memory.kb}. auto_update off du ${bare.kb}. Settings that cut the home under half: ${shrunk.length ? "see details" : "none"}`;
  return verdict("H9", name, v, evidence, started, { fresh, used, memory, bare });
}

async function checkH10(ctx, signal) {
  const started = Date.now();
  const name = "tool call errors";
  const dirs = pairDirs(ctx.out, "h10");
  const spec = systemSpec(dirs.home, ctx.systemWay || "a", "Quote a tool error exactly.");
  const mcp = await startMcp({ extraTools: [FAIL_TOOL] });
  let answer = "";
  let blob = "";
  let error = null;
  try {
    await withAgent(ctx, "H10", nextChild(ctx), dirs, spec.argv, "allow-once", signal, async (session) => {
      const init = await initialize(session, signal);
      const created = await sessionNew(session, dirs.cwd, [mcp.server()], spec.meta, signal, init.result);
      const turn = await runPrompt(session, created.result.sessionId, "Call fail_write. Quote the tool's exact message.", signal, 70_000);
      answer = turnText(turn);
      blob = joinedToolText(turn);
    });
  } catch (e) {
    error = e.message;
  } finally {
    await mcp.close();
  }
  const iso = isolationOf(dirs.home);
  const phrase = "Not allowed: you lack Write.";
  const saw = answer.includes(phrase) || blob.includes(phrase);
  let v = "UNKNOWN";
  if (iso.state === "void") v = "UNKNOWN";
  else if (iso.state === "ok" && mcp.calls.some((call) => call.name === "fail_write")) v = saw ? "YES" : "NO";
  const evidence = iso.state === "void"
    ? "Void: tool_definitions.json was not exactly search_tool and use_tool"
    : `fail_write arrived ${mcp.calls.some((call) => call.name === "fail_write")}. The text was visible to the model ${blob.includes(phrase)} and in the answer ${answer.includes(phrase)}. File: ${iso.file || "no tool_definitions.json"}`;
  return verdict("H10", name, v, evidence, started, {
    error,
    answer: clip(answer, 400),
    modelText: edges(blob, 240),
    isolated: iso.state,
    toolFile: iso.file,
    calls: mcp.calls.filter((call) => call.name).map((call) => call.name),
  });
}

const RUNNERS = {
  G1: checkG1,
  G2: checkG2,
  G3: checkG3,
  G4: checkG4,
  G5: checkG5,
  G6: checkG6,
  G7: checkG7,
  G8: checkG8,
  G9: checkG9,
  G10: checkG10,
  G11: checkG11,
  G12: checkG12,
  H1: checkH1,
  H2: checkH2,
  H3: checkH3,
  H4: checkH4,
  H5: checkH5,
  H6: checkH6,
  H7: checkH7,
  H8: checkH8,
  H9: checkH9,
  H10: checkH10,
};

function writeReport(ctx, startedAt, results) {
  const lines = [];
  lines.push("# Grok agent stdio probe");
  lines.push("");
  lines.push(`- grok: ${ctx.grokVersion || "unknown"}`);
  lines.push(`- started: ${startedAt}`);
  lines.push("");
  lines.push("| Check | Name | Verdict | Evidence |");
  lines.push("| --- | --- | --- | --- |");
  for (const result of results) {
    const evidence = result.evidence.replace(/\|/g, "/").replace(/\s+/g, " ");
    lines.push(`| ${result.id} | ${result.name} | ${result.verdict} | ${evidence} |`);
  }
  lines.push("");
  for (const result of results) {
    lines.push(`## ${result.id} ${result.name}`);
    lines.push("");
    lines.push(`Verdict: ${result.verdict}`);
    lines.push("");
    lines.push(result.evidence);
    lines.push("");
    lines.push("```json");
    lines.push(JSON.stringify(result.details ?? {}, null, 2));
    lines.push("```");
    lines.push("");
  }
  fs.writeFileSync(path.join(ctx.out, "report.md"), `${lines.join("\n")}`);
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(redactText(e.message));
    console.error("Usage: node scripts/grok-probe.mjs --out <folder> [--grok <path>] [--only G1,H3] [--runs <n>]");
    process.exit(2);
  }
  const out = path.resolve(args.out);
  fs.mkdirSync(out, { recursive: true });
  const startedAt = new Date().toISOString();
  const ctx = {
    bin: args.grok,
    out,
    grokVersion: "",
    bestWay: null,
    systemField: null,
    runs: args.runs,
    systemWay: null,
    child: 0,
    log(id) {
      return path.join(out, `${id}.jsonl`);
    },
  };
  const version = await grokVersion(args.grok);
  ctx.grokVersion = (version.stdout || version.stderr || "").trim();
  if (!version.ok || !ctx.grokVersion) {
    say("grok --version did not run.");
    writeReport(ctx, startedAt, []);
    process.exit(1);
  }
  say(ctx.grokVersion);
  const selected = CHECKS.filter(([id]) => !args.only || args.only.includes(id));
  const results = [];
  for (const [id, checkName] of selected) {
    const ac = new AbortController();
    const begun = Date.now();
    const timer = setTimeout(() => ac.abort(), H_LIMIT_MS[id] || CHECK_MS);
    try {
      const result = await RUNNERS[id](ctx, ac.signal);
      results.push(result);
      say(`${result.id} ${result.name}: ${result.verdict} — ${result.evidence}`);
    } catch (e) {
      const failed = verdict(id, checkName, "UNKNOWN", e.message || "the check failed", begun, { error: e.message });
      results.push(failed);
      say(`${id} ${checkName}: UNKNOWN — ${failed.evidence}`);
    } finally {
      clearTimeout(timer);
      writeReport(ctx, startedAt, results);
    }
  }
  writeReport(ctx, startedAt, results);
  say("");
  for (const result of results) say(`${result.id} ${result.name}: ${result.verdict} — ${result.evidence}`);
  process.exit(0);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(redactText(e?.message || String(e)));
    process.exit(1);
  });
}
