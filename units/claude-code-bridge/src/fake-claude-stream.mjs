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

log({ event: "boot", pid: process.pid });
log({ event: "run", argv, pid: process.pid, cwd: process.cwd(), inputFormat: arg("--input-format"), ceiling: process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS });
// FAKE_STREAM_IGNORETERM=1: a claude that does not leave on SIGTERM, so only what the bridge sends the whole group (or its SIGKILL) ends it.
process.on("SIGTERM", () => { log({ event: process.env.FAKE_STREAM_IGNORETERM === "1" ? "sigterm-ignored" : "sigterm" }); if (process.env.FAKE_STREAM_IGNORETERM !== "1") process.exit(143); });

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
const maybeExit = () => { if (exitWhenFree && bgOpen === 0) setTimeout(() => process.exit(0), 20); };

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
  log({ event: "stdin-end", bgOpen });
  exitWhenFree = true;
  maybeExit();
});

// The test's commands: one JSON object per line, appended to the control file; each is run once, in order.
const ctl = process.env.FAKE_STREAM_CTL;
// Commands written before this process started belong to an earlier stand-in (the bridge may start several in one test).
let ctlDone = ctl && fs.existsSync(ctl) ? fs.readFileSync(ctl, "utf8").split("\n").filter(Boolean).length : 0;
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
      } else if (c.cmd === "exit") process.exit(c.code ?? 0);
      else if (c.cmd === "kill") process.kill(process.pid, c.signal);
    }
    maybeExit();
  }, 10);
}
