#!/usr/bin/env node
/**
 * A puppet stand-in for the `claude` CLI in stream-json INPUT mode (`--input-format stream-json`, stdin kept open), for bgLive.test.mjs.
 * Spec: Background job runtime — the session stays open for later messages; each result is a reply (V1), the bridge keeps the session until its own end (V2).
 *
 * It models what the real CLI 2.1.333 did in the S1 spike (.sonnet-runs/bg-live/s1/s1-stream.log): every JSON line on stdin starts a turn
 * (system/init, then assistant, then result), a background agent is announced by background_tasks_changed / task_started, and when stdin is closed
 * with no background task left the process exits 0. The lines it prints are the real ones in bgLive.fixture.mjs.
 * The TEST drives it: it appends one JSON command per line to the file named by FAKE_STREAM_CTL, and this process runs each one:
 *   {"cmd":"emit","lines":["task_notification_completed", ...]}   print fixture lines (a name from LINES) or {"raw": {...}} objects
 *   {"cmd":"init"} | {"cmd":"result","text":"..."} | {"cmd":"assistant","text":"..."}
 *   {"cmd":"write","path":"a.txt","text":"..."}   write a file under the working folder (the folder the bridge started this process in)
 *   {"cmd":"stderr","text":"..."}     write to the error output (the CLI's "stopping them" line goes there)
 *   {"cmd":"spawn"}                   start a real `sleep 600` and a trap child in this process group; their pids go to the log
 *   {"cmd":"exit","code":1}           exit with this code;  {"cmd":"kill","signal":"SIGKILL"}   signal itself
 *   {"cmd":"mcp","ref":"c1","tool":"list_vaults","arguments":{}}   act as the CLI calling one of the turn's platform tools over the --mcp-config server (like fake-claude.mjs
 *                                    does); the answer is logged as {event:"mcp-result", ref, reply}. Several may be open at once. Batch T1 (tools that survive a reload).
 * FAKE_STREAM_NESTED_HANG=1: a run that is NOT stream-json input (a hand-off's nested turn) logs {event:"nested", pid} and stays alive until it is killed.
 * Automatic replies: the first stdin line answers "started" (and announces one background agent when FAKE_STREAM_FIRST=bg); every later line answers
 * `reply:<its text>`. FAKE_STREAM_MANUAL=1 turns the automatic replies off (the test sends every line itself).
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { LINES } from "./bgLive.fixture.mjs";

const argv = process.argv.slice(2);
if (argv[0] === "auth" && argv[1] === "status") {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: "claude.ai", subscriptionType: "max", email: "p@example.com" }));
  process.exit(0);
}
const logPath = process.env.FAKE_CLAUDE_LOG;
const log = (o) => logPath && fs.appendFileSync(logPath, JSON.stringify(o) + "\n");
const arg = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const sessionId = arg("--session-id") ?? arg("--resume") ?? "00000000-0000-4000-8000-000000000000";
let bgOpen = 0;
let exitWhenFree = false;

// WHY here, before the first log line: a test waits for "boot"/"run" and then writes its first command. This count used to be taken further down, and a stand-in that a loaded
// machine paused in between counted that first command as "written before I started" and never ran it (B3 "timed out waiting", 4 of 60 loaded runs, ctl-start ctlDone=1 in the log).
const ctl = process.env.FAKE_STREAM_CTL;
// Commands written before this process started belong to an earlier stand-in (the bridge may start several in one test).
let ctlDone = ctl && fs.existsSync(ctl) ? fs.readFileSync(ctl, "utf8").split("\n").filter(Boolean).length : 0;
log({ event: "boot", pid: process.pid });
log({ event: "run", argv, pid: process.pid, cwd: process.cwd(), inputFormat: arg("--input-format"), ceiling: process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS });
// FAKE_STREAM_IGNORETERM=1: a claude that does not leave on SIGTERM, so only what the bridge sends the whole group (or its SIGKILL) ends it.
process.on("SIGTERM", () => { log({ event: process.env.FAKE_STREAM_IGNORETERM === "1" ? "sigterm-ignored" : "sigterm" }); if (process.env.FAKE_STREAM_IGNORETERM !== "1") process.exit(143); });

// A hand-off's nested turn is a plain `claude -p` run: with this on it stays until the bridge stops it, so a test can look at its pid.
if (process.env.FAKE_STREAM_NESTED_HANG === "1" && arg("--input-format") !== "stream-json") {
  log({ event: "nested", pid: process.pid });
  process.stdin.resume();
  setInterval(() => {}, 1000);
}

const init = () => {
  const pm = arg("--permission-mode") === "manual" ? "default" : arg("--permission-mode") ?? "acceptEdits";
  out({ type: "system", subtype: "init", cwd: process.cwd(), session_id: sessionId, tools: ["mcp__gilb__list_vaults"], mcp_servers: [{ name: "gilb", status: "connected" }], model: "fake-model", permissionMode: pm, apiKeySource: "none" });
};
const assistant = (text) => out({ type: "assistant", message: { model: "fake-model", role: "assistant", content: [{ type: "text", text }] }, session_id: sessionId });
const result = (text) => out({ type: "result", subtype: "success", is_error: false, num_turns: 1, session_id: sessionId, result: text });
const emitLine = (l) => {
  const o = typeof l === "string" ? LINES[l] : l.raw;
  if (!o) throw new Error(`no such fixture line: ${JSON.stringify(l)}`);
  if (o.subtype === "background_tasks_changed") bgOpen = o.tasks.length;
  out(o);
};
const hangs = process.env.FAKE_STREAM_NESTED_HANG === "1" && arg("--input-format") !== "stream-json";
const maybeExit = () => { if (!hangs && exitWhenFree && bgOpen === 0) setTimeout(() => process.exit(0), 20); };

// The CLI as an MCP client of the bridge's per-turn server (the URL is in --mcp-config).
const mcpUrl = (() => { try { return JSON.parse(arg("--mcp-config") ?? "{}").mcpServers?.gilb?.url; } catch { return undefined; } })();
let mcpReady = null;
const rpc = async (method, params, id) =>
  (await fetch(mcpUrl, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id, method, params }) })).json();
let mcpId = 100;
const mcpCall = async (c) => {
  try {
    mcpReady ??= rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "fake", version: "0" } }, 1);
    await mcpReady;
    const r = await rpc("tools/call", { name: c.tool, arguments: c.arguments ?? {} }, mcpId++);
    log({ event: "mcp-result", ref: c.ref, reply: r.result ?? r.error });
  } catch (e) {
    log({ event: "mcp-result", ref: c.ref, reply: { error: String(e) } });
  }
};

let n = 0;
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    n += 1;
    let text = "";
    try { text = JSON.parse(line).message.content.filter((c) => c.type === "text").map((c) => c.text).join(""); } catch { text = line; }
    log({ event: "stdin", n, text, line });
    if (process.env.FAKE_STREAM_MANUAL === "1") continue;
    init();
    if (n === 1 && process.env.FAKE_STREAM_FIRST === "bg") { emitLine("background_tasks_changed_one"); emitLine("task_started_agent"); }
    assistant(n === 1 ? "started" : `reply:${text}`);
    result(n === 1 ? "started" : `reply:${text}`);
  }
});
process.stdin.on("end", () => {
  // A prompt written without a final newline (a hand-off's nested turn is `claude -p` with the prompt on stdin) is still one message.
  if (buf.trim()) process.stdin.emit("data", "\n");
  log({ event: "stdin-end", bgOpen });
  exitWhenFree = true;
  maybeExit();
});

// The test's commands: one JSON object per line, appended to the control file; each is run once, in order.
if (ctl) {
  setInterval(() => {
    if (!fs.existsSync(ctl)) return;
    const rows = fs.readFileSync(ctl, "utf8").split("\n").filter(Boolean);
    while (ctlDone < rows.length) {
      const c = JSON.parse(rows[ctlDone++]);
      if (c.cmd === "emit") for (const l of c.lines) emitLine(l);
      else if (c.cmd === "init") init();
      else if (c.cmd === "assistant") assistant(c.text);
      else if (c.cmd === "result") result(c.text);
      else if (c.cmd === "write") fs.writeFileSync(path.join(process.cwd(), c.path), c.text);
      else if (c.cmd === "stderr") process.stderr.write(c.text + "\n");
      else if (c.cmd === "spawn") {
        const sleeper = spawn("sleep", ["600"], { stdio: "ignore" });
        const trap = spawn(process.execPath, ["-e", `process.on("SIGTERM",()=>{require("fs").appendFileSync(${JSON.stringify(logPath ?? "/dev/null")},JSON.stringify({event:"grandchild-sigterm",pid:process.pid})+"\\n");process.exit(0)});require("fs").appendFileSync(${JSON.stringify(logPath ?? "/dev/null")},JSON.stringify({event:"grandchild-ready",pid:process.pid})+"\\n");setInterval(()=>{},1000)`], { stdio: "ignore" });
        log({ event: "grandchildren", sleepPid: sleeper.pid, trapPid: trap.pid });
      } else if (c.cmd === "mcp") void mcpCall(c);
      else if (c.cmd === "exit") process.exit(c.code ?? 0);
      else if (c.cmd === "kill") process.kill(process.pid, c.signal);
    }
    maybeExit();
  }, 10);
}
