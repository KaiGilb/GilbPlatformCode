// WIN1 probe rig: real Codex app-server against a scripted LOCAL responder (no model, no sign-in, no network). Works on Windows, Linux and macOS.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawn, spawnSync } from "node:child_process"; import readline from "node:readline"; import crypto from "node:crypto"; import { pathToFileURL, fileURLToPath } from "node:url";
export const isWin = process.platform === "win32";
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const B = await import(pathToFileURL(process.env.BRIDGE || path.join(HERE, "..", "bridge", "bridge.mjs")).href);
export const realHome = process.env.PROBE_HOME || os.homedir();
export const opts = { realProfile: false };
export function envFor(d, extra = {}) {
  const base = B.codexChildEnv(process.env, process.platform);
  const e = { ...base, HOME: d.emptyHome, CODEX_HOME: d.codexHome, TMPDIR: d.tmp, ...(isWin ? { USERPROFILE: d.emptyHome, TEMP: d.tmp, TMP: d.tmp } : {}),
    ...(process.env.PROBE_NOPROXY ? {} : { HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "127.0.0.1,localhost" }) };
  if (opts.realProfile) { e.HOME = realHome; if (isWin) e.USERPROFILE = realHome; }
  return { ...e, ...extra };
}
export function mock(script) { // script: (n, body, toolNames) => array of output items
  const reqs = [];
  const s = http.createServer((q, r) => { const b = []; q.on("data", (x) => b.push(x)); q.on("end", () => {
    let body = null; const raw = Buffer.concat(b); try { body = JSON.parse(raw.toString()); } catch { body = { raw: raw.length, enc: q.headers["content-encoding"] }; }
    if (q.method !== "POST" || !q.url.includes("responses")) { r.writeHead(404); return r.end("{}"); }
    reqs.push(body); const tools = (body.tools || []).flatMap((t) => (t.tools ? t.tools.map((x) => x.name) : [t.name || t.type]));
    const items = script(reqs.length, body, tools); const id = "resp_" + reqs.length;
    r.writeHead(200, { "content-type": "text/event-stream" });
    const ev = (t, o) => r.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...o })}\n\n`);
    ev("response.created", { response: { id } });
    for (const it of items) ev("response.output_item.done", { item: it });
    ev("response.completed", { response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } }); r.end();
  }); });
  return new Promise((ok) => s.listen(0, "127.0.0.1", () => ok({ port: s.address().port, reqs, close: () => s.close() })));
}
export const msg = (t) => ({ type: "message", role: "assistant", id: "m" + crypto.randomBytes(3).toString("hex"), content: [{ type: "output_text", text: t }] });
export const call = (name, args) => ({ type: "function_call", call_id: "c" + crypto.randomBytes(4).toString("hex"), name, arguments: JSON.stringify(args) });
/** One shell command as the model would ask for it, in whichever shell tool this Codex offers. */
export const SHELL_TOOLS = ["exec_command", "shell_command", "shell"];
export function shellCall(tool, cmd, cwd) {
  if (cmd.startsWith("@@yield1000@@")) { cmd = cmd.slice(13); if (tool === "exec_command") return call("exec_command", { cmd, workdir: cwd, yield_time_ms: 1000, max_output_tokens: 60000 }); } // S-WIN2d-2: a command that is still running when the tool call returns (a background terminal)
  if (tool === "exec_command") return call("exec_command", { cmd, workdir: cwd, yield_time_ms: 60000, max_output_tokens: 60000 });
  if (tool === "shell_command") return call("shell_command", { command: cmd, workdir: cwd, timeout_ms: 120000 });
  return call("shell", { command: isWin ? ["powershell.exe", "-Command", cmd] : ["bash", "-lc", cmd], workdir: cwd, timeout_ms: 120000 });
}
/** The scripted model: runs each command in turn with whichever shell tool this Codex has (the request lists none, so it tries exec_command, then shell_command, then shell, when a call is reported as unknown). */
export function shellScript(commands, cwd, log) {
  let idx = 0, ti = 0, lastSent = false;
  return (n, body, tools) => {
    if (n > 1) log.push(`reply-to-call-${n - 1}: ` + JSON.stringify((body.input || []).slice(-2)).slice(0, 900));
    if (n > 1 && lastSent) {
      const tail = JSON.stringify((body.input || []).slice(-2));
      if (/unsupported call|unknown (tool|function)|no such tool|not (a )?(supported|available) tool|unrecognized tool/i.test(tail) && ti < SHELL_TOOLS.length - 1) { ti++; log.push(`switch tool to ${SHELL_TOOLS[ti]}: ${tail.slice(0, 300)}`); lastSent = false; idx = Math.max(0, idx - 1); }
    }
    const preferred = tools.find((t) => SHELL_TOOLS.includes(t)); if (preferred && n === 1) ti = SHELL_TOOLS.indexOf(preferred);
    if (idx >= commands.length) return [msg("done")];
    const c = shellCall(SHELL_TOOLS[ti], commands[idx++], cwd); lastSent = true; return [c];
  };
}
export function killTree(child) { try { if (isWin) spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { windowsHide: true }); else process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } }
export function start(launch, cwd, env, args, o = {}) {
  const child = spawn(process.execPath, [launch, "app-server", ...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, ...(isWin ? {} : { detached: true }) });
  let err = ""; child.stderr.on("data", (x) => { err += x; });
  const pend = new Map(), notes = [], asks = []; let id = 1;
  readline.createInterface({ input: child.stdout }).on("line", (l) => { let m; try { m = JSON.parse(l); } catch { return; }
    if (m.method && m.id !== undefined) { asks.push(m); const a = /requestApproval/.test(m.method) ? { decision: "decline" } : null; child.stdin.write(JSON.stringify(a ? { id: m.id, result: a } : { id: m.id, error: { code: -32601, message: "Not supported by this bridge." } }) + "\n"); }
    else if (m.method) notes.push(m); else { const p = pend.get(m.id); pend.delete(m.id); p?.(m); } });
  const req = (method, params, ms = 60000) => new Promise((ok) => { const n = id++; const t = setTimeout(() => ok({ timeout: true }), ms); pend.set(n, (m) => { clearTimeout(t); ok(m); }); child.stdin.write(JSON.stringify({ id: n, method, params }) + "\n"); });
  return { child, notes, asks, req, notify: (m, p) => child.stdin.write(JSON.stringify({ method: m, params: p }) + "\n"), err: () => err, kill: () => killTree(child) };
}
export async function init(c) { const r = await c.req("initialize", { clientInfo: { name: "gilb-claude-code-bridge", title: "x", version: "0.9.0" }, capabilities: { experimentalApi: true } }); c.notify("initialized", {}); return r; }
export const mockArgs = (port) => ["-c", `model_providers.mock={name="mock",base_url="http://127.0.0.1:${port}/v1",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`];
/** One real code turn with the bridge's own body. `commands` are shell strings run in order. */
export async function turn({ launch, d, profile, commands, modeArgs = [], ms = 240000, probeRpc = [] }) {
  const toolsSeen = [];
  const scriptLog = []; const sc = shellScript(commands, d.proj, scriptLog); const m = await mock((n, body, tools) => { if (n === 1) toolsSeen.push(...tools); return sc(n, body, tools); });
  const args = [...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES, ...profile.args, ...modeArgs, ...mockArgs(m.port)];
  const c = start(launch, d.proj, envFor(d), args);
  const out = { profileArgsLength: profile.args.join(" ").length };
  try {
    const i = await init(c); if (!i.result) { out.init = i; out.err = c.err().slice(-1500); return out; }
    out.userAgent = i.result.userAgent;
    for (const [method, params] of probeRpc) out["rpc:" + method] = await c.req(method, params, 20000);
    const body = B.codexThreadBody({ cwd: d.proj, profile, names: [], gilbUrl: "http://127.0.0.1:9/mcp/x/y", instructions: { developerInstructions: "x" } });
    body.config = { ...body.config, model_provider: "mock" }; delete body.config.mcp_servers;
    const th = await c.req("thread/start", { ...body, ephemeral: false }); out.thread = th.result ?? th;
    if (!th.result) { out.err = c.err().slice(-1500); return out; }
    const L = th.result;
    out.sandboxType = L.sandbox?.type; out.sandbox = L.sandbox; out.activeProfile = L.activePermissionProfile; out.reviewer = L.approvalsReviewer; out.roots = L.runtimeWorkspaceRoots; out.approvalPolicy = L.approvalPolicy;
    out.bridgeChecks = { sandboxOk: B.codexCodeSandboxOk({ sandboxType: L.sandbox?.type, ...L.sandbox }), profileActive: L.activePermissionProfile?.id === profile.name };
    const t = await c.req("turn/start", { threadId: L.thread.id, approvalsReviewer: "user", input: [{ type: "text", text: "go", text_elements: [] }] });
    if (!t.result) { out.turnStart = t; out.err = c.err().slice(-1500); return out; }
    const end = Date.now() + ms; let done = null;
    while (Date.now() < end && !done) { done = c.notes.find((x) => x.method === "turn/completed"); await new Promise((r) => setTimeout(r, 100)); }
    out.turn = done ? { status: done.params.turn.status, error: done.params.turn.error } : { timeout: true };
    out.items = c.notes.filter((x) => x.method === "item/completed").map((x) => x.params.item).map((i) => i.type === "commandExecution" ? { t: i.type, cmd: i.command, status: i.status, code: i.exitCode, out: i.aggregatedOutput || "" } : { t: i.type, s: JSON.stringify(i).slice(0, 400) });
    out.methods = [...new Set(c.notes.map((x) => x.method))]; out.settings = c.notes.filter((x) => x.method === "thread/settings/updated").map((x) => x.params);
    out.asks = c.asks.map((a) => ({ m: a.method, p: JSON.stringify(a.params).slice(0, 500) })); { const w = c.notes.filter((x) => /arning|error|indows/i.test(x.method)).map((x) => x.method + " " + JSON.stringify(x.params).replace(/Filesystem deny-read glob `[^`]*`/g, "GLOBWARN").slice(0, 300)); out.warnCount = w.length; out.warn = [...new Set(w)].slice(0, 12); }
    out.toolsSeen = toolsSeen; out.scriptLog = scriptLog; out.reqKeys = m.reqs[0] ? Object.keys(m.reqs[0]) : null; out.reqToolsRaw = m.reqs[0] ? JSON.stringify(m.reqs[0].tools || null).slice(0, 1500) : null; out.err = c.err().slice(-2500);
    return out;
  } finally { c.kill(); m.close(); }
}
/** `codex sandbox -- command` with the same -c arguments (no model). */
export function sandboxRun({ launch, d, profile, modeArgs = [], argv, cwd, ms = 180000, envExtra = {} }) {
  const args = [launch, ...B.CODEX_CHAT_OVERRIDES, ...profile.args, ...modeArgs, "sandbox", "--", ...argv];
  const t0 = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: cwd ?? d.proj, env: envFor(d, envExtra), encoding: "utf8", timeout: ms, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  return { status: r.status, signal: r.signal, error: r.error ? String(r.error.message) : null, stdout: r.stdout || "", stderr: (r.stderr || "").slice(-4000), ms: Date.now() - t0 };
}
export const rmrf = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } };
