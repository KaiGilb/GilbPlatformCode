// HACK-WIN7 harness (probe branch only, never landed). A stand-in for the `codex` command that the REAL bridge starts.
// It starts the REAL Codex (same arguments, same environment, same folder) and relays every line. It changes only three things, each logged:
//  1. the answer to `account/read` (the runner has no ChatGPT sign-in, and the brief says none may be made): it says "chatgpt, plan plus";
//  2. the model service address: `openai_base_url` (the -c argument and the thread config) points at the scripted local model instead of chatgpt.com (mode "base"),
//     or, in mode "provider", `model_provider` is the scripted local provider and the thread answer's `modelProvider` is read back as "openai" so the bridge's own pin check passes;
//  3. nothing else: sandbox, profile, permissions, `-c` list, cwd and environment go through untouched. Every thread/start, turn/start and the answers are logged to the log file.
// Config comes from h7shim.config.json next to this file (the bridge's child environment keeps no custom names).
import fs from "node:fs"; import path from "node:path"; import readline from "node:readline"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(HERE, "h7shim.config.json"), "utf8"));
const log = (o) => { try { fs.appendFileSync(cfg.log, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + "\n"); } catch { /* none */ } };
const argv = process.argv.slice(2);
const mockUrl = `http://127.0.0.1:${cfg.mockPort}/v1`;
const mode = cfg.mode || "base";
const rewriteArg = (a) => {
  if (a.startsWith("openai_base_url=")) return `openai_base_url=${mockUrl}`;
  return a;
};
const args = argv[0] === "app-server" ? [...argv.map(rewriteArg), ...(mode === "provider" ? ["-c", `model_providers.h7mock={name="h7mock",base_url="${mockUrl}",wire_api="responses",requires_openai_auth=false,supports_websockets=false}`] : [])] : argv;
if (mode === "provider" && argv[0] === "app-server") { const i = args.indexOf("model_provider=openai"); if (i > 0) args[i] = "model_provider=h7mock"; }
log({ ev: "start", argv: args, cwd: process.cwd(), codexHome: process.env.CODEX_HOME || null });
const child = spawn(process.execPath, [cfg.real, ...args], { cwd: process.cwd(), env: process.env, stdio: argv[0] === "app-server" ? ["pipe", "pipe", "pipe"] : "inherit", windowsHide: true });
child.on("exit", (code, sig) => { log({ ev: "child-exit", code, sig }); process.exit(code ?? (sig ? 1 : 0)); });
if (argv[0] !== "app-server") { process.on("SIGTERM", () => child.kill()); }
else {
  const kill = () => { try { child.kill(); } catch { /* gone */ } };
  process.on("SIGTERM", () => { kill(); process.exit(0); }); process.on("SIGINT", () => { kill(); process.exit(0); });
  process.stdin.on("end", kill); process.stdin.on("close", kill);
  child.stderr.on("data", (d) => process.stderr.write(d));
  const methodOf = new Map();
  const wr = (s, o) => s.write(JSON.stringify(o) + "\n");
  const short = (v, n = 1200) => { const s = JSON.stringify(v); return s.length > n ? s.slice(0, n) + "…" : s; };
  readline.createInterface({ input: process.stdin }).on("line", (l) => {
    let m; try { m = JSON.parse(l); } catch { child.stdin.write(l + "\n"); return; }
    if (m.id !== undefined && m.method) methodOf.set(m.id, m.method);
    if (m.method === "thread/start" || m.method === "thread/resume") {
      const c = m.params && m.params.config; if (c && typeof c === "object") {
        log({ ev: "thread-config-in", method: m.method, config: JSON.parse(JSON.stringify(c)) });
        if (c.openai_base_url) c.openai_base_url = mockUrl;
        if (mode === "provider" && c.model_provider === "openai") c.model_provider = "h7mock";
      }
      log({ ev: "thread-params", method: m.method, params: { ...m.params, config: "(see thread-config-in)", developerInstructions: m.params.developerInstructions ? "(len " + String(m.params.developerInstructions).length + ")" : undefined, baseInstructions: m.params.baseInstructions ? "(len " + String(m.params.baseInstructions).length + ")" : undefined } });
    } else if (m.method === "turn/start") log({ ev: "turn-start", params: { ...m.params, input: "(" + (m.params.input || []).length + " items)" } });
    else if (m.method) log({ ev: "in", method: m.method });
    child.stdin.write(JSON.stringify(m) + "\n");
  });
  readline.createInterface({ input: child.stdout }).on("line", (l) => {
    let m; try { m = JSON.parse(l); } catch { process.stdout.write(l + "\n"); return; }
    const meth = m.id !== undefined && !m.method ? methodOf.get(m.id) : null;
    if (meth === "account/read") {
      log({ ev: "account-read-real-answer", answer: short(m.result ?? m.error, 400) });
      wr(process.stdout, { id: m.id, result: { account: { type: "chatgpt", email: "ci@example.invalid", planType: "plus" }, requiresOpenaiAuth: false } });
      log({ ev: "account-read-shim-answer", note: "harness answered chatgpt/plus (no sign-in exists)" }); return;
    }
    if (meth === "thread/start" || meth === "thread/resume") {
      const r = m.result || {};
      log({ ev: "thread-answer", modelProvider: r.modelProvider, model: r.model, approvalPolicy: r.approvalPolicy, approvalsReviewer: r.approvalsReviewer, sandbox: r.sandbox, activePermissionProfile: r.activePermissionProfile, cwd: r.cwd, error: m.error });
      if (mode === "provider" && r.modelProvider === "h7mock") { r.modelProvider = "openai"; log({ ev: "thread-answer-provider-read-back-as-openai" }); }
    } else if (meth) log({ ev: "out", method: meth, error: m.error ? short(m.error, 300) : undefined });
    if (m.method === "item/completed" && m.params && m.params.item && m.params.item.type === "commandExecution") { const it = m.params.item; log({ ev: "command-done", command: String(it.command).slice(0, 300), status: it.status, exitCode: it.exitCode, output: String(it.aggregatedOutput || "").slice(0, 600) }); }
    if (m.method === "turn/completed") log({ ev: "turn-completed", status: m.params && m.params.turn && m.params.turn.status, error: m.params && m.params.turn && m.params.turn.error });
    if (m.method && /^(warning|configWarning|windows)/i.test(m.method)) log({ ev: "note", method: m.method, params: short(m.params, 300) });
    process.stdout.write(JSON.stringify(m) + "\n");
  });
}
