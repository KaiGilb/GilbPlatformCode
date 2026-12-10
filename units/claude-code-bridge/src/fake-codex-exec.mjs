// The exec side of the bridge's Codex stand-in (fake-codex.mjs hands `doctor`, `features` and `exec` to this file). Shaped like the connector's fake-codex.mjs (research hop, C4),
// but the hop's one MCP server is the bridge's HTTP server (-c mcp_servers.gilb.url=...), not a stdio child.
//   codex doctor --json   -> a doctor report (auth mode and version from the environment)
//   codex features list   -> feature lines (hooks and multi_agent_v2 included unless FAKE_CODEX_FEATURES_NOHOOKS=1)
//   codex exec ... -      -> JSONL events; the prompt is read from stdin
// FAKE_CODEX_WEBFLOW (a JSON list of steps) plays a research run, see runWebflow. The hook is run for real, as Codex 0.174 runs it (the command through a shell, with a PreToolUse input on stdin).
// FAKE_CODEX_DOCTOR_VERSION (else FAKE_CODEX_VERSION) sets the doctor version (default 0.174.0), FAKE_CODEX_AUTH_MODE the stored sign-in, FAKE_CODEX_STORED_API_KEY the stored key flag.
// Prompt words (no WEBFLOW): WAITFOREVER (stay up until SIGTERM). With no WEBFLOW the run only answers.
import { spawn } from "node:child_process";
import fs from "node:fs";

const out = (row) => process.stdout.write(JSON.stringify(row) + "\n");
const BYPASS = "`--dangerously-bypass-hook-trust` is enabled. Enabled hooks may run without review for this invocation.";

export function runExecMode({ argv, log }) {
  if (argv[0] === "doctor") return doctor(argv, log);
  if (argv[0] === "features") return features(argv, log);
  return runExec(argv, log);
}

function doctor(argv, log) {
  log({ event: "doctor", argv });
  if (process.env.FAKE_CODEX_DOCTOR_FAIL === "1") process.exit(1);
  const keyMode = process.env.FAKE_CODEX_STORED_API_KEY;
  const flag = (value) => String(value);
  const keyValue = keyMode === "1" ? flag(true) : keyMode === "yes" ? "yes" : keyMode === "null" ? null : flag(false);
  const details = {
    "auth file": "/fake/auth.json",
    ...(keyMode === "absent" ? {} : { "stored API key": keyValue }),
    "stored ChatGPT tokens": flag(true),
    "stored auth mode": process.env.FAKE_CODEX_AUTH_MODE ?? "chatgpt",
  };
  const entry = (id, category, summary, d) => ({ id, category, status: "ok", summary, details: d, remediation: null, durationMs: 0 });
  out({
    schemaVersion: 1,
    generatedAt: "2026-12-10T00:00:00Z",
    overallStatus: "ok",
    codexVersion: process.env.FAKE_CODEX_DOCTOR_VERSION ?? process.env.FAKE_CODEX_VERSION ?? "0.174.0",
    checks: { "auth.credentials": entry("auth.credentials", "auth", "auth is configured", details), "config.load": entry("config.load", "config", "config loaded", {}) },
  });
  process.exit(0);
}

function features(argv, log) {
  log({ event: "features", argv });
  if (process.env.FAKE_CODEX_FEATURES_FAIL === "1") process.exit(1);
  const rows = [
    ["shell_tool", "stable", "true"],
    ["apps", "stable", "true"],
    ["goals", "experimental", "false"],
    ["code_mode_host", "stable", "true"],
    ["fast_mode", "stable", "true"],
    ...(process.env.FAKE_CODEX_FEATURES_NOHOOKS === "1" ? [] : [["hooks", "stable", "true"], ["multi_agent_v2", "experimental", "true"]]),
  ];
  process.stdout.write(rows.map(([name, stage, on]) => `${name.padEnd(24)}${stage.padEnd(16)}${on}`).join("\n") + "\n");
  process.exit(0);
}

function runExec(argv, log) {
  let prompt = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => { prompt += d; });
  process.stdin.on("end", () => {
    void run().catch((err) => {
      out({ type: "turn.failed", error: { message: String(err && err.message ? err.message : err) } });
      process.exit(1);
    });
  });

  const configValue = (prefix) => {
    const hit = argv.find((a, i) => argv[i - 1] === "-c" && a.startsWith(prefix));
    return hit === undefined ? undefined : JSON.parse(hit.slice(prefix.length));
  };
  /** The hook command Codex was given (-c hooks.PreToolUse=[{hooks=[{type="command",command="<toml string>",...}]}]), or undefined. */
  const hookCommand = () => {
    const hit = argv.find((a, i) => argv[i - 1] === "-c" && a.startsWith("hooks.PreToolUse="));
    if (hit === undefined) return undefined;
    const m = /command=("(?:[^"\\]|\\.)*")/.exec(hit);
    return m ? JSON.parse(m[1]) : undefined;
  };

  async function run() {
    const instructionsPath = configValue("model_instructions_file=");
    const url = configValue("mcp_servers.gilb.url=");
    log({
      event: "exec",
      pid: process.pid,
      argv,
      cwd: process.cwd(),
      prompt,
      instructions: instructionsPath !== undefined ? fs.readFileSync(instructionsPath, "utf8") : null,
      codexVars: Object.keys(process.env).filter((k) => k.startsWith("CODEX_") && !k.startsWith("CODEX_HOME")),
      hasCodexApiKey: "CODEX_API_KEY" in process.env,
      hasOpenaiApiKey: "OPENAI_API_KEY" in process.env,
    });
    out({ type: "thread.started", thread_id: "fake-thread" });
    if (process.env.FAKE_CODEX_WEBFLOW) {
      await runWebflow(JSON.parse(process.env.FAKE_CODEX_WEBFLOW), url, hookCommand());
      return;
    }
    out({ type: "turn.started" });
    if (prompt.includes("WAITFOREVER")) {
      setInterval(() => {}, 1000);
      return;
    }
    out({ type: "item.completed", item: { id: "item_final", type: "agent_message", text: `echo: ${prompt.split("\n").slice(-1)[0] ?? ""}` } });
    out({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
  }

  /**
   * Runs the hook like Codex 0.174 does, for real: the command string through a shell (a login shell on POSIX), with a PreToolUse input on stdin.
   * Returns true when the call may run: exit 0 and no deny JSON on stdout. Codex ignores stdout that does not start with { or [; exit 2 with a stderr is a block;
   * any other exit code is a failure, which blocks.
   */
  function runHook(command, toolName, toolInput, toolUseId) {
    return new Promise((resolve) => {
      const input = { session_id: "fake-thread", turn_id: "fake-turn", transcript_path: null, cwd: process.cwd(), hook_event_name: "PreToolUse", model: "fake-model", permission_mode: "default", tool_name: toolName, tool_input: toolInput, tool_use_id: toolUseId };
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
  const webItem = (itemId, execId, rest) => "{" + `"id":${JSON.stringify(itemId)},"id":${JSON.stringify(execId)},` + JSON.stringify(rest).slice(1);
  const emitRaw = (type, rawItem) => process.stdout.write(`{"type":${JSON.stringify(type)},"item":${rawItem}}\n`);

  /** One JSON-RPC call to the bridge's HTTP MCP server, as Codex's MCP client makes it. */
  async function mcpPost(url, body) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", ...body }) });
    const text = await res.text();
    try { return JSON.parse(text); } catch { return { error: { message: text.slice(0, 200) } }; }
  }

  /**
   * A research run from FAKE_CODEX_WEBFLOW, a list of steps. Each tool step first runs the hook for real; a blocked call makes no item.
   *   { text }  { error }  { fileChange }  { sleep: ms }  { wait: true }  { emit: <a whole stream line, as an object> }  { command: "..." } (a command_execution item)
   *   { search: { q, urls, action?, noHook?, itemId? } }   web search (hook name webrun); action replaces the item's action; itemId replaces the item's id (the hook still gets the exec id)
   *   { webOpen: url }                                      a web open, which the hook denies
   *   { mcp: { tool, args, noHook?, callId?, noCallId?, server? } }   open_page / save_findings through the bridge's server; server replaces the item's server name
   * noHook: the fake skips the hook, as a Codex that did not run it would.
   */
  async function runWebflow(steps, url, hook) {
    for (const row of [0, 1]) out({ type: "item.completed", item: { id: `item_${row}`, type: "error", message: BYPASS } });
    out({ type: "turn.started" });
    let itemN = 2;
    let execN = 0;
    const nextItem = () => `item_${itemN++}`;
    const mayRun = async (name, input, execId, noHook) => (noHook || hook === undefined ? true : runHook(hook, name, input, execId));
    let initialised = false;
    for (const step of steps) {
      if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
      else if (step.text !== undefined) out({ type: "item.completed", item: { id: nextItem(), type: "agent_message", text: step.text } });
      else if (step.error !== undefined) out({ type: "item.completed", item: { id: nextItem(), type: "error", message: step.error } });
      else if (step.emit !== undefined) out(step.emit);
      else if (step.command !== undefined) {
        const item = { id: nextItem(), type: "command_execution", command: step.command, aggregated_output: "", status: "in_progress" };
        out({ type: "item.started", item });
        out({ type: "item.completed", item: { ...item, status: "completed", exit_code: 0 } });
      } else if (step.fileChange) {
        const item = { id: nextItem(), type: "file_change", changes: [{ path: "/tmp/x/made.txt", kind: "add" }] };
        out({ type: "item.started", item: { ...item, status: "in_progress" } });
        out({ type: "item.completed", item: { ...item, status: "failed" } });
      } else if (step.wait) {
        setInterval(() => {}, 1000);
        return;
      } else if (step.search || step.webOpen) {
        const execId = `exec-fake-${++execN}`;
        const itemId = step.search?.itemId ?? nextItem();
        const input = step.search ? { search_query: [{ q: step.search.q }], response_length: "short" } : { open: [{ ref_id: step.webOpen }], response_length: "short" };
        if (!(await mayRun("webrun", input, execId, step.search?.noHook))) continue;
        emitRaw("item.started", webItem(itemId, execId, { type: "web_search", query: "", action: { type: "other" } }));
        const q = step.search ? step.search.q : step.webOpen;
        const action = step.search?.action ?? (step.search ? { type: "search", query: q } : { type: "open_page", url: q });
        const results = (step.search?.urls ?? []).map((u) => ({ type: "text_result", url: u, title: "t", domain: "d", snippet: "s", ref_id: "turn0search0" }));
        emitRaw("item.completed", webItem(itemId, execId, { type: "web_search", query: q, action, results }));
      } else if (step.mcp) {
        const execId = `exec-fake-${++execN}`;
        const itemId = nextItem();
        if (!(await mayRun(`mcp__gilb__${step.mcp.tool}`, step.mcp.args, execId, step.mcp.noHook))) continue;
        const item = { id: itemId, type: "mcp_tool_call", server: step.mcp.server ?? "gilb", tool: step.mcp.tool, arguments: step.mcp.args };
        if (!initialised) {
          await mcpPost(url, { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-codex-exec", version: "0" } } });
          initialised = true;
        }
        // Codex 0.174 sends the hook's tool_use_id as params._meta.callId (trial P2, over a stdio server; the HTTP transport is unmeasured); step.mcp.callId overrides it, step.mcp.noCallId leaves it out.
        const meta = step.mcp.noCallId ? {} : { _meta: { callId: step.mcp.callId ?? execId } };
        const answer = await mcpPost(url, { id: 10 + execN, method: "tools/call", params: { name: step.mcp.tool, arguments: step.mcp.args, ...meta } });
        const result = answer.result ?? { content: [{ type: "text", text: String(answer.error?.message ?? "error") }] };
        log({ event: "mcp", tool: step.mcp.tool, isError: result.isError === true, text: result.content.map((c) => c.text).join("\n").slice(0, 300) });
        // Real Codex order (R3, P7): the hook runs, the MCP call is made and its reply awaited, and only then are the item's events written. Writing item.started first
        // raced the reader (it could stop the hop before the call reached the bridge).
        out({ type: "item.started", item: { ...item, result: null, error: null, status: "in_progress" } });
        out({ type: "item.completed", item: { ...item, result: { content: result.content, structured_content: null }, error: null, status: "completed" } });
      }
    }
    out({ type: "item.completed", item: { id: nextItem(), type: "agent_message", text: "Done." } });
    out({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
  }
}
