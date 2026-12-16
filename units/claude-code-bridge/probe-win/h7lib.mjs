// HACK-WIN7 harness library (probe branch only, never landed): the REAL bridge process (its CLI), the REAL client (bundled from units/claude-code-client at the pin), a scripted local model, and the h7shim.
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import net from "node:net"; import http from "node:http"; import crypto from "node:crypto"; import { spawn, spawnSync } from "node:child_process"; import { pathToFileURL, fileURLToPath } from "node:url";
export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const isWin = process.platform === "win32";
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ORIGIN = "http://localhost:5197";
export const PLATFORM = "https://platform.example";
export const rmrf = (p) => { try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3 }); } catch { /* best effort */ } };
export const short = (s, n = 400) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n) + "…" : s; };
export function freePort() { return new Promise((ok, no) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); s.on("error", no); }); }

/** codexCodeTurnOk of GilbApp (PR #1010, daee44bc, src/lib/base/chatEngine.ts line 52 to 54), copied character for character; the page's own file is read, not changed. */
export function codexCodeTurnOk(entry, codeMode) { return entry?.codeTurns === true && (codeMode !== "files-only" || entry.codeInFilesOnly === true); }

/** The scripted model. `plan(commands, cwd)` makes the next turn run those commands, one shell call each; the request bodies and what Codex sent back are kept. */
export async function mkMock(port = 0) {
  const reqs = []; let cur = null; let n = 0; const replies = []; let holdMs = 0, held = false;
  const SHELL = ["exec_command", "shell_command", "shell"]; let ti = 0, lastSent = false, idx = 0, cmds = [], cwd = ".";
  const call = (name, args) => ({ type: "function_call", call_id: "c" + crypto.randomBytes(4).toString("hex"), name, arguments: JSON.stringify(args) });
  const msg = (t) => ({ type: "message", role: "assistant", id: "m" + crypto.randomBytes(3).toString("hex"), content: [{ type: "output_text", text: t }] });
  const shellCall = (tool, cmd) => tool === "exec_command" ? call("exec_command", { cmd, workdir: cwd, yield_time_ms: 60000, max_output_tokens: 60000 }) : tool === "shell_command" ? call("shell_command", { command: cmd, workdir: cwd, timeout_ms: 120000 }) : call("shell", { command: isWin ? ["powershell.exe", "-Command", cmd] : ["bash", "-lc", cmd], workdir: cwd, timeout_ms: 120000 });
  const script = (body, tools) => {
    n++;
    if (n > 1) { const tail = JSON.stringify((body.input || []).slice(-2)); replies.push({ k: n - 1, tail: tail.slice(0, 3000) });
      if (lastSent && /unsupported call|unknown (tool|function)|no such tool|not (a )?(supported|available) tool|unrecognized tool/i.test(tail) && ti < SHELL.length - 1) { ti++; lastSent = false; idx = Math.max(0, idx - 1); } }
    const preferred = tools.find((t) => SHELL.includes(t)); if (preferred && n === 1) ti = SHELL.indexOf(preferred);
    if (idx >= cmds.length) return [msg("done")];
    const c = shellCall(SHELL[ti], cmds[idx++]); lastSent = true; return [c];
  };
  const s = http.createServer((q, r) => { const b = []; q.on("data", (x) => b.push(x)); q.on("end", () => {
    let body = null; const raw = Buffer.concat(b); try { body = JSON.parse(raw.toString()); } catch { body = { raw: raw.length, enc: q.headers["content-encoding"] }; }
    if (q.method !== "POST" || !q.url.includes("responses")) { r.writeHead(404); return r.end("{}"); }
    reqs.push({ turnNo: cur, at: Date.now(), model: body.model, reasoning: body.reasoning, keys: Object.keys(body), auth: q.headers.authorization ? "present" : "none", url: q.url });
    const tools = (body.tools || []).flatMap((t) => (t.tools ? t.tools.map((x) => x.name) : [t.name || t.type]));
    const items = script(body, tools); const id = "resp_" + reqs.length;
    r.writeHead(200, { "content-type": "text/event-stream" });
    const ev = (t, o) => r.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...o })}\n\n`);
    ev("response.created", { response: { id } }); for (const it of items) ev("response.output_item.done", { item: it });
    ev("response.completed", { response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } }); r.end();
  }); });
  const got = await new Promise((ok, no) => { s.once("error", no); s.listen(port, "127.0.0.1", () => ok(s.address().port)); });
  return { port: got, reqs, replies, plan: (commands, workdir, turnNo, o = {}) => { cmds = commands; cwd = workdir; idx = 0; n = 0; ti = 0; lastSent = false; replies.length = 0; cur = turnNo ?? null; holdMs = o.holdFirstMs || 0; held = false; }, replyTail: () => replies.slice(), close: () => s.close() };
}

export function writeShimConfig({ real, log, mockPort, mode = "base" }) {
  const f = path.join(HERE, "h7shim.config.json"); fs.writeFileSync(f, JSON.stringify({ real, log, mockPort, mode })); return path.join(HERE, "h7shim.mjs");
}

/** The pairing code line of the banner: ABC-DEF style (letters and digits with a dash). */
export const pairingCodeOf = (text) => { const m = /\b([A-Z0-9]{3}-[A-Z0-9]{3})\b/.exec(text); return m ? m[1] : null; };

/** Starts the real bridge CLI: `node bridge.mjs --port P --codex <shim> --state-dir S --workspace F --allow-origin O`. Returns the process, its output and the pairing code. */
export async function startRealBridge({ bridge, shim, stateDir, folder, port, env = {}, extra = [], outFile, noState = false, noFolder = false }) {
  const p = port || await freePort(); let out = ""; const t0 = Date.now();
  const args = [bridge, "--port", String(p), "--codex", shim, "--allow-origin", ORIGIN, ...(noState ? [] : ["--state-dir", stateDir]), ...(noFolder ? [] : ["--workspace", folder]), ...extra];
  const child = spawn(process.execPath, args, { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const add = (d) => { out += d; if (outFile) try { fs.appendFileSync(outFile, d); } catch { /* none */ } };
  child.stdout.on("data", add); child.stderr.on("data", add);
  let exited = null; child.on("exit", (code, sig) => { exited = { code, sig, at: Date.now() }; });
  const until = Date.now() + 90000;
  while (Date.now() < until && !/Press Ctrl\+C/.test(out) && !exited) await sleep(100);
  const readyMs = Date.now() - t0; let code = pairingCodeOf(out.replace(/node [^\n]*--code/g, ""));
  if (!code && !exited && /Press Ctrl\+C/.test(out)) { // not a terminal: the person's own `--code` command prints it (it reads the control token in the state folder)
    const r = spawnSync(process.execPath, [bridge, "--code", "--port", String(p), ...(noState ? [] : ["--state-dir", stateDir])], { env: { ...process.env, ...env }, encoding: "utf8", timeout: 30000, windowsHide: true }); code = pairingCodeOf(r.stdout || ""); }
  return { child, pid: child.pid, port: p, url: `http://127.0.0.1:${p}`, out: () => out, code, exited: () => exited, startedAt: t0, readyMs, args };
}
export function killPid(pid, hard = true) { try { if (isWin) spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), [...(hard ? ["/F"] : []), "/T", "/PID", String(pid)], { windowsHide: true }); else process.kill(pid, hard ? "SIGKILL" : "SIGTERM"); } catch { /* gone */ } }
export function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } }

export function memStorage() { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), key: (i) => [...m.keys()][i] ?? null, clear: () => m.clear(), get length() { return m.size; } }; }

let clientMod = null; const realFetch = globalThis.fetch;
/** The real page-side client (bundled from units/claude-code-client at the pin by esbuild; CLIENT_BUNDLE names the file). The platform is a stand-in: /context and /tool, as in the unit's own e2e test. */
export async function loadClient() {
  if (clientMod) return clientMod;
  clientMod = await import(pathToFileURL(process.env.CLIENT_BUNDLE).href);
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith(PLATFORM)) return realFetch(url, init);
    const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    return String(url).endsWith("/context") ? json({ system: "You are the agent.", tools: [] }) : json({ result: "{}" });
  };
  return clientMod;
}
export async function mkClient(bridgeUrl) { const M = await loadClient(); return M.createClaudeCodeClient({ principal: "https://p.example/base", platformOrigin: PLATFORM, bridgeUrl, getAuthHeaders: async () => ({}), storage: memStorage() }); }

/** One turn through the client the way GilbApp sends a Codex code turn. Returns the events, the reply or the error. */
export async function sendCodexCodeTurn(c, opts = {}, prompt = "go", ms = 240000) {
  const events = []; const t0 = Date.now(); let reply = null, error = null; let waitedBusyMs = 0, busyTries = 0;
  for (;;) { // the bridge may still be ending the turn before (its 429 "A code turn is already running"): ask again, and say how long it took
    const r = await sendOnce(c, opts, prompt, ms, events); if (r.error && r.error.status === 429 && /already running/.test(r.error.message) && waitedBusyMs < 120000) { busyTries++; await sleep(1000); waitedBusyMs += 1000; continue; }
    return { ms: Date.now() - t0, waitedBusyMs, busyTries, reply: r.reply, error: r.error, events }; }
}
async function sendOnce(c, opts, prompt, ms, events) {
  let reply = null, error = null;
  try { reply = await Promise.race([c.sendTurn([{ role: "user", content: prompt }], { thread: "h7", agent: "Jackfruit", engine: "codex", mode: "code", approval: "session", onEvent: (e) => events.push({ event: e.event, data: short(JSON.stringify(e.data ?? e), 500) }), ...opts }), new Promise((_, no) => setTimeout(() => no(new Error("h7 timeout " + ms)), ms))]); }
  catch (e) { error = { name: e && e.name, status: e && e.status, message: short(e && e.message, 600) }; }
  return { reply: reply ? { role: reply.role, payer: reply.payer, model: reply.model, engine: reply.engine, content: short(reply.content, 300) } : null, error };
}
export function readJsonl(f) { try { return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } }); } catch { return []; } }
export const fileFacts = (p) => { try { const s = fs.lstatSync(p); return s.isDirectory() ? { dir: true, entries: fs.readdirSync(p).slice(0, 40) } : { size: s.size, text: short(fs.readFileSync(p, "utf8").replace(/\u0000/g, ""), 300) }; } catch (e) { return { absent: e.code || String(e) }; } };
export const sha = (p) => { try { return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 16); } catch (e) { return e.code || "ERR"; } };
