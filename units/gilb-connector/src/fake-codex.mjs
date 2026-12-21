#!/usr/bin/env node
// A stand-in for the `codex` CLI, for the connector's hermetic tests.
//   codex doctor --json   -> a doctor report (auth mode and version from the environment)
//   codex features list   -> a few feature lines
//   codex exec ... -      -> JSONL events; the prompt is read from stdin
//   codex app-server      -> JSON lines on stdio: initialize, then model/list (FAKE_CODEX_MODELS: a JSON list of ids, FAKE_CODEX_MODELS_PAGE: ids per page,
//                            FAKE_CODEX_MODELS_FAIL: "exit" | "error" | "garbage" | "hang"; FAKE_CODEX_MODELS_FAIL_ONCE=<file>: fails the first start only)
// When exec is given an MCP server (-c mcp_servers.GilbPlatform.command / .args), this speaks JSON-RPC to it
// and calls its first tool, like fake-claude does.
// FAKE_CODEX_WEBFLOW (a JSON list of steps) plays a research run: see runWebflow. FAKE_CODEX_VERSION sets the doctor version,
// FAKE_CODEX_FEATURES_WEB=1 adds the hooks and multi_agent_v2 rows to the feature list.
// Prompt words: WAITFOREVER (stay up until SIGTERM), WAITAFTERTOOL (hang after the tool call), FAILTURN, NOFINAL, TOPERROR.
import { spawn } from "node:child_process";
import fs from "node:fs";

const argv = process.argv.slice(2);
const logPath = process.env.FAKE_CODEX_LOG;
const log = (row) => logPath && fs.appendFileSync(logPath, JSON.stringify(row) + "\n");
const out = (row) => process.stdout.write(JSON.stringify(row) + "\n");

if (argv[0] === "doctor") {
  log({ event: "doctor", argv });
  if (process.env.FAKE_CODEX_DOCTOR_FAIL === "1") process.exit(1);
  if (process.env.FAKE_CODEX_DOCTOR_FAIL === "garbage") {
    process.stdout.write("this is not json\n");
    process.exit(0);
  }
  // Real Codex 0.167.2 reports every details value as a string. FAKE_CODEX_DOCTOR_BOOLEANS=1 emits real booleans instead.
  // FAKE_CODEX_STORED_API_KEY: "1" true, "yes" the string yes, "null" null, "number" 1, "absent" no field; anything else false.
  const keyMode = process.env.FAKE_CODEX_STORED_API_KEY;
  const flag = (value) => (process.env.FAKE_CODEX_DOCTOR_BOOLEANS === "1" ? value : String(value));
  const keyValue = keyMode === "1" ? flag(true) : keyMode === "yes" ? "yes" : keyMode === "null" ? null : keyMode === "number" ? 1 : keyMode === "padded" ? " FALSE " : flag(false);
  const details = {
    "auth file": "/fake/auth.json",
    "auth storage mode": "File",
    ...(keyMode === "absent" ? {} : { "stored API key": keyValue }),
    "stored ChatGPT tokens": flag(true),
    "stored agent identity": flag(false),
    "stored auth mode": process.env.FAKE_CODEX_AUTH_MODE ?? "chatgpt",
  };
  const entry = (id, category, summary, d) => ({ id, category, status: "ok", summary, details: d, remediation: null, durationMs: 0 });
  const checks =
    process.env.FAKE_CODEX_DOCTOR_SHAPE === "nested"
      ? { auth: { credentials: { details } } }
      : {
          "auth.credentials": entry("auth.credentials", "auth", "auth is configured", details),
          "app_server.status": entry("app_server.status", "app_server", "app server is reachable", {}),
          "config.load": entry("config.load", "config", "config loaded", {}),
        };
  out({ schemaVersion: 1, generatedAt: "2026-11-12T00:00:00Z", overallStatus: "ok", codexVersion: process.env.FAKE_CODEX_VERSION ?? "0.167.2", checks });
  process.exit(0);
} else if (argv[0] === "features") {
  log({ event: "features", argv });
  if (process.env.FAKE_CODEX_FEATURES_FAIL === "1") process.exit(1);
  const rows = [
    ["shell_tool", "stable", "true"],
    ["apps", "stable", "true"],
    ["goals", "experimental", "false"],
    ["code_mode_host", "stable", "true"],
    ["fast_mode", "stable", "true"],
    ...(process.env.FAKE_CODEX_FEATURES_WEB === "1" ? [["hooks", "stable", "true"], ["multi_agent_v2", "experimental", "true"]] : []),
  ];
  const delay = Number(process.env.FAKE_CODEX_FEATURES_DELAY_MS ?? 0);
  setTimeout(() => {
    const format = process.env.FAKE_CODEX_FEATURES_FORMAT ?? "plain";
    const kept = format === "noshell" ? rows.filter((r) => r[0] !== "shell_tool") : rows;
    const line = ([name, stage, on]) => `${name.padEnd(24)}${stage.padEnd(16)}${on}`;
    let body = kept.map(line).join("\n") + "\n";
    if (format === "ansi") body = kept.map((r) => `\x1b[1m${r[0]}\x1b[0m`.padEnd(30) + `${r[1].padEnd(16)}${r[2]}`).join("\n") + "\n";
    if (format === "bullets") body = kept.map((r, i) => `${["* ", "- ", "\u2022 "][i % 3]}${line(r)}`).join("\n") + "\n";
    if (format === "indent") body = kept.map((r) => `    ${line(r)}`).join("\n") + "\n";
    if (format === "crlf") body = kept.map(line).join("\r\n") + "\r\n";
    if (format === "header") body = `Features\n\n${kept.map(line).join("\n")}\n\n`;
    if (format === "empty") body = "";
    process.stdout.write(body);
    process.exit(0);
  }, delay > 0 ? delay : 0);
} else if (argv[0] === "app-server") {
  runAppServer();
} else if (argv[0] === "exec") {
  runExec();
} else {
  process.stderr.write("fake-codex: unknown command\n");
  process.exit(2);
}

function runAppServer() {
  log({ event: "app-server", pid: process.pid, argv });
  process.on("SIGTERM", () => {
    log({ event: "app-server-sigterm", pid: process.pid });
    process.exit(143);
  });
  let fail = process.env.FAKE_CODEX_MODELS_FAIL;
  const once = process.env.FAKE_CODEX_MODELS_FAIL_ONCE;
  if (once) {
    if (fs.existsSync(once)) fail = undefined;
    else fs.writeFileSync(once, "x");
  }
  if (fail === "exit") process.exit(1);
  if (fail === "hang") {
    setInterval(() => {}, 1000);
    return;
  }
  const ids = JSON.parse(process.env.FAKE_CODEX_MODELS ?? '["gpt-6.2-sol","gpt-6.3-astra"]');
  const page = Number(process.env.FAKE_CODEX_MODELS_PAGE ?? 0);
  let buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      log({ event: "app-server-in", msg });
      if (msg.method === "initialize") {
        if (fail === "garbage") process.stdout.write("not json\n");
        out({ id: msg.id, result: { userAgent: "fake", codexHome: "/fake" } });
      } else if (msg.method === "model/list") {
        if (fail === "error") {
          out({ id: msg.id, error: { code: -32603, message: "boom" } });
          continue;
        }
        const start = msg.params && msg.params.cursor ? Number(msg.params.cursor) : 0;
        const end = page > 0 ? Math.min(start + page, ids.length) : ids.length;
        out({ id: msg.id, result: { data: ids.slice(start, end).map((id) => ({ id, model: id, isDefault: false })), nextCursor: end < ids.length ? String(end) : null } });
      }
    }
  });
}

function configValue(prefix) {
  const hit = argv.find((a, i) => argv[i - 1] === "-c" && a.startsWith(prefix));
  return hit === undefined ? undefined : JSON.parse(hit.slice(prefix.length));
}

function runExec() {
  process.on("SIGTERM", () => {
    log({ event: "sigterm" });
    // FAKE_CODEX_IGNORE_SIGTERM=1: a program that does not stop when asked (the test ends it with SIGKILL).
    if (process.env.FAKE_CODEX_IGNORE_SIGTERM !== "1") process.exit(143);
  });
  let prompt = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    prompt += d;
  });
  process.stdin.on("end", () => {
    void run().catch((err) => {
      out({ type: "turn.failed", error: { message: String(err && err.message ? err.message : err) } });
      process.exit(1);
    });
  });

  async function run() {
    const instructionsPath = configValue("model_instructions_file=");
    const command = configValue("mcp_servers.GilbPlatform.command=");
    const args = configValue("mcp_servers.GilbPlatform.args=");
    log({
      event: "exec",
      pid: process.pid,
      argv,
      prompt,
      instructions: instructionsPath !== undefined ? fs.readFileSync(instructionsPath, "utf8") : null,
      codexVars: Object.keys(process.env).filter((k) => k.startsWith("CODEX_") && !k.startsWith("CODEX_HOME")),
      hasCodexApiKey: "CODEX_API_KEY" in process.env,
      hasOpenaiApiKey: "OPENAI_API_KEY" in process.env,
      openaiVars: Object.keys(process.env).filter((k) => k.startsWith("OPENAI_")),
    });
    out({ type: "thread.started", thread_id: "fake-thread" });
    if (process.env.FAKE_CODEX_WEBFLOW) {
      await runWebflow(JSON.parse(process.env.FAKE_CODEX_WEBFLOW), command, args);
      return;
    }
    out({ type: "turn.started" });
    if (prompt.includes("WAITFOREVER")) {
      setInterval(() => {}, 1000);
      return;
    }
    if (prompt.includes("FAILTURN")) {
      out({ type: "turn.failed", error: { message: "fake failure" } });
      process.exit(1);
    }
    if (prompt.includes("TOPERROR")) out({ type: "error", message: "Reconnecting... 1/5" });
    if (prompt.includes("NOFINAL")) {
      out({ type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } });
      return;
    }
    let text = `echo: ${prompt.split("\n").slice(-1)[0] ?? ""}`;
    if (command !== undefined) {
      text = await callFirstTool({ command, args: args ?? [] });
    }
    // The tool ran, and the run then hangs: the parent's limit has a streamed call to report.
    if (prompt.includes("WAITAFTERTOOL")) {
      setInterval(() => {}, 1000);
      return;
    }
    out({ type: "item.completed", item: { id: "item_commentary", type: "agent_message", text: "I'll do that." } });
    out({ type: "item.completed", item: { id: "item_final", type: "agent_message", text } });
    out({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
  }
}

const BYPASS = "`--dangerously-bypass-hook-trust` is enabled. Enabled hooks may run without review for this invocation.";

/** The hook command Codex was given (-c hooks.PreToolUse=[{hooks=[{type="command",command="<toml string>",...}]}]), or undefined. */
function hookCommand() {
  const hit = argv.find((a, i) => argv[i - 1] === "-c" && a.startsWith("hooks.PreToolUse="));
  if (hit === undefined) return undefined;
  const m = /command=("(?:[^"\\]|\\.)*")/.exec(hit);
  return m ? JSON.parse(m[1]) : undefined;
}

/**
 * Runs the hook like Codex 0.174 does, for real: the command string through a shell (a login shell on POSIX; FAKE_CODEX_BANNER=1 prints
 * a profile banner to stdout first), with a PreToolUse input on stdin. Returns true when the call may run: exit 0 and no deny JSON on stdout.
 * Codex ignores stdout that does not start with { or [; exit 2 with a stderr is a block; any other exit code is a failure, which blocks.
 */
function runHook(command, toolName, toolInput, toolUseId) {
  return new Promise((resolve) => {
    const input = {
      session_id: "fake-thread",
      turn_id: "fake-turn",
      transcript_path: null,
      cwd: process.cwd(),
      hook_event_name: "PreToolUse",
      model: "fake-model",
      permission_mode: "default",
      tool_name: toolName,
      tool_input: toolInput,
      tool_use_id: toolUseId,
    };
    const banner = process.env.FAKE_CODEX_BANNER === "1" && process.platform !== "win32" ? "echo PROFILE BANNER; " : "";
    const proc =
      process.platform === "win32"
        ? spawn(process.env.ComSpec ?? "cmd.exe", ["/C", `"${command}"`], { windowsVerbatimArguments: true, stdio: ["pipe", "pipe", "pipe"] })
        : spawn("/bin/sh", ["-c", banner + command], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d));
    proc.stderr.on("data", (d) => (stderr += d));
    proc.stdin.on("error", () => undefined);
    proc.on("error", () => resolve(false));
    proc.on("close", (code) => {
      let allowed = code === 0;
      const t = stdout.trim();
      if (allowed && (t.startsWith("{") || t.startsWith("["))) {
        try {
          const j = JSON.parse(t);
          if (j && j.hookSpecificOutput && j.hookSpecificOutput.permissionDecision === "deny") allowed = false;
        } catch {
          allowed = false;
        }
      }
      log({ event: "hook", tool: toolName, code, allowed, stdout: stdout.slice(0, 200), stderr: stderr.slice(0, 200) });
      resolve(allowed);
    });
    proc.stdin.end(JSON.stringify(input));
  });
}

/** An item whose id appears twice, as Codex 0.174 prints a web_search: the stream's own item_N first, the call's exec id last. */
function webItem(itemId, execId, rest) {
  return "{" + `"id":${JSON.stringify(itemId)},"id":${JSON.stringify(execId)},` + JSON.stringify(rest).slice(1);
}

const emitRaw = (type, rawItem) => process.stdout.write(`{"type":${JSON.stringify(type)},"item":${rawItem}}\n`);

/**
 * A research run from FAKE_CODEX_WEBFLOW, a list of steps. Each tool step first runs the hook for real; a blocked call makes no item.
 *   { text }  { error }  { fileChange }  { sleep: ms }  { wait: true }
 *   { search: { q, urls, action?, noHook? } }          web search (hook name webrun); action replaces the item's action
 *   { webOpen: url }                                   a web open, which the hook denies
 *   { mcp: { tool, args, noHook? } }                   open_page / save_findings through the nested server
 * noHook: the fake skips the hook, as a Codex that did not run it would.
 */
async function runWebflow(steps, command, args) {
  const hook = hookCommand();
  for (const row of [0, 1]) out({ type: "item.completed", item: { id: `item_${row}`, type: "error", message: BYPASS } });
  out({ type: "turn.started" });
  let itemN = 2;
  let execN = 0;
  let mcp;
  const nextItem = () => `item_${itemN++}`;
  const mayRun = async (name, input, execId, noHook) => (noHook || hook === undefined ? true : runHook(hook, name, input, execId));
  for (const step of steps) {
    if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
    else if (step.text !== undefined) out({ type: "item.completed", item: { id: nextItem(), type: "agent_message", text: step.text } });
    else if (step.error !== undefined) out({ type: "item.completed", item: { id: nextItem(), type: "error", message: step.error } });
    else if (step.fileChange) {
      const item = { id: nextItem(), type: "file_change", changes: [{ path: "/tmp/x/made.txt", kind: "add" }] };
      out({ type: "item.started", item: { ...item, status: "in_progress" } });
      out({ type: "item.completed", item: { ...item, status: "failed" } });
    } else if (step.wait) {
      setInterval(() => {}, 1000);
      return;
    } else if (step.search || step.webOpen) {
      const execId = `exec-fake-${++execN}`;
      const itemId = nextItem();
      const input = step.search
        ? { search_query: [{ q: step.search.q }], response_length: "short" }
        : { open: [{ ref_id: step.webOpen }], response_length: "short" };
      if (!(await mayRun("webrun", input, execId, step.search?.noHook))) continue;
      emitRaw("item.started", webItem(itemId, execId, { type: "web_search", query: "", action: { type: "other" } }));
      const q = step.search ? step.search.q : step.webOpen;
      const action = step.search?.action ?? (step.search ? { type: "search", query: q } : { type: "open_page", url: q });
      const results = (step.search?.urls ?? []).map((url) => ({ type: "text_result", url, title: "t", domain: "d", snippet: "s", ref_id: "turn0search0" }));
      emitRaw("item.completed", webItem(itemId, execId, { type: "web_search", query: q, action, results }));
    } else if (step.mcp) {
      const execId = `exec-fake-${++execN}`;
      const itemId = nextItem();
      if (!(await mayRun(`mcp__GilbPlatform__${step.mcp.tool}`, step.mcp.args, execId, step.mcp.noHook))) continue;
      const item = { id: itemId, type: "mcp_tool_call", server: "GilbPlatform", tool: step.mcp.tool, arguments: step.mcp.args };
      out({ type: "item.started", item: { ...item, result: null, error: null, status: "in_progress" } });
      mcp ??= await openMcp({ command, args: args ?? [] });
      // Codex 0.174 sends the hook's tool_use_id as params._meta.callId (trial P2); step.mcp.callId overrides it, step.mcp.noCallId leaves it out.
      const meta = step.mcp.noCallId ? {} : { _meta: { callId: step.mcp.callId ?? execId } };
      const answer = await mcp.rpc("tools/call", { name: step.mcp.tool, arguments: step.mcp.args, ...meta });
      const result = answer.result ?? { content: [{ type: "text", text: String(answer.error?.message ?? "error") }] };
      log({ event: "mcp", tool: step.mcp.tool, isError: result.isError === true, text: result.content.map((c) => c.text).join("\n").slice(0, 300) });
      out({ type: "item.completed", item: { ...item, result: { content: result.content, structured_content: null }, error: null, status: "completed" } });
    }
  }
  if (mcp) await mcp.close();
  out({ type: "item.completed", item: { id: nextItem(), type: "agent_message", text: "Done." } });
  out({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
}

/** A persistent MCP stdio client for the nested server: initialize, then rpc(method, params) as often as needed. */
function openMcp(server) {
  return new Promise((resolve, reject) => {
    const child = spawn(server.command, server.args, { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    const pending = new Map();
    let buf = "";
    let next = 1;
    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined && pending.has(String(msg.id))) {
            pending.get(String(msg.id))(msg);
            pending.delete(String(msg.id));
          }
        } catch {
          // not a message
        }
      }
    });
    child.stderr.on("data", () => undefined);
    child.stdin.on("error", () => undefined);
    child.on("error", reject);
    const rpc = (method, params) =>
      new Promise((res, rej) => {
        const id = next++;
        const timer = setTimeout(() => rej(new Error(`no answer to ${method}`)), 15000);
        pending.set(String(id), (msg) => {
          clearTimeout(timer);
          res(msg);
        });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    const close = async () => {
      child.stdin.end();
      await new Promise((res) => (child.exitCode !== null ? res() : child.on("close", res)));
    };
    rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } }).then(() => {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      resolve({ rpc, close });
    }, reject);
  });
}

function callFirstTool(server) {
  return new Promise((resolve, reject) => {
    const child = spawn(server.command, server.args, { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr = (stderr + d).slice(-2000);
    });
    let buf = "";
    const pending = new Map();
    child.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id !== undefined && pending.has(String(msg.id))) {
          const done = pending.get(String(msg.id));
          pending.delete(String(msg.id));
          done(msg);
        }
      }
    });
    const fail = (err) => {
      child.kill("SIGTERM");
      reject(err);
    };
    child.on("error", (err) => fail(err));
    child.on("close", (code) => {
      if (pending.size > 0) fail(new Error(`hop connector stopped (${code ?? "signal"}). ${stderr.trim()}`));
    });
    const rpc = (method, params, id) =>
      new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error(`hop connector did not answer ${method}`)), 8000);
        pending.set(String(id), (msg) => {
          clearTimeout(timer);
          if (msg.error) rej(new Error(msg.error.message || "hop connector error"));
          else res(msg);
        });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    void (async () => {
      try {
        await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake", version: "0" } }, 1);
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        const list = await rpc("tools/list", {}, 2);
        const tool = list.result.tools[0];
        if (!tool) throw new Error("hop connector listed no tools");
        const argumentsIn = { q: "x" };
        const item = { id: "item_tool", type: "mcp_tool_call", server: "GilbPlatform", tool: tool.name, arguments: argumentsIn };
        out({ type: "item.started", item: { ...item, status: "in_progress" } });
        const call = await rpc("tools/call", { name: tool.name, arguments: argumentsIn }, 3);
        const text = call.result.content[0].text;
        out({ type: "item.completed", item: { ...item, status: "completed", result: { content: [{ type: "text", text }] } } });
        child.stdin.end();
        await new Promise((res) => child.on("close", res));
        resolve(text);
      } catch (err) {
        fail(err);
      }
    })();
  });
}
