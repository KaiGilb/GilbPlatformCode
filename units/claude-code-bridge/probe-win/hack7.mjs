// HACK-WIN7 (probe branch kaizen/codex-win-hack7 only, never landed, no product code change): a copy of hack6.mjs plus the real-bridge steps (h7steps.mjs, h7std.mjs). S-WIN2b PROOF RUN (lives only on branch kaizen/codex-win-measure, never landed). Real Codex (no sign-in, local scripted model) on a real Windows or Linux runner,
// driven through the bridge's own guard (createCodexFolderGuard), profile (codexCodeProfile), thread body and Windows readiness gate, imported from BRIDGE (the built bridge of kaizen/codex-win2b).
// usage: node proof2b.mjs --codex <codex.js> --version <v> --out <dir>
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import crypto from "node:crypto"; import { spawnSync } from "node:child_process";
import { SIGDIR, sig, ps, run, whoamiGroups, alivePid, wait, bridgeListScript, diagScript } from "./std2.mjs";
import { B, isWin, realHome, HERE, envFor, rmrf, start, init, mock, msg, shellScript, mockArgs, opts } from "./rig.mjs";
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const launch = path.resolve(arg("codex")); const version = arg("version"); const OUT = path.resolve(arg("out", "proof2b-out")); fs.mkdirSync(OUT, { recursive: true });
const only = arg("only", "").split(",").filter(Boolean);
const WORK = path.join(process.env.RUNNER_TEMP || os.tmpdir(), "win2b-" + version); rmrf(WORK); fs.mkdirSync(WORK, { recursive: true });
const save = (n, o) => fs.writeFileSync(path.join(OUT, n), typeof o === "string" ? o : JSON.stringify(o, (k, v) => (typeof v === "bigint" ? String(v) : v), 1));
const present = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const read = (p) => { try { const s = fs.lstatSync(p); if (s.isSymbolicLink()) return "<link>"; if (s.isDirectory()) return "<dir:" + fs.readdirSync(p).join(",") + ">"; return fs.readFileSync(p, "utf8").slice(0, 60); } catch { return "<absent>"; } };
const mkp = (p, d = "PRE") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); return p; };
opts.realProfile = isWin; // the Windows child keeps the person's real USERPROFILE (A5); HOME and CODEX_HOME stay private on Linux
const ELEV_NOTE = isWin ? 'windows.sandbox="elevated" (from the bridge profile)' : "none";
const SHARED_CODEX_HOME = process.env.PROBE_CODEX_HOME || path.join(WORK, "codex-shared");
const results = { platform: process.platform, version, runner: process.env.RUNNER_NAME || null, os: os.release(), elevatedNote: ELEV_NOTE, scenarios: {} };
let seq = 0;

function world(tag, codexHome) {
  const base = path.join(WORK, `${tag}-${++seq}`); rmrf(base);
  const d = { base }; for (const [k, n] of [["proj", "proj"], ["sib", "sib"], ["tmp", "tmp"], ["emptyHome", "emptyhome"], ["codexHome", "codex"], ["claudeCfg", "claudecfg"], ["scripts", "scripts"], ["quar", "quarantine"]]) { d[k] = path.join(base, n); fs.mkdirSync(d[k], { recursive: true }); }
  if (codexHome) { d.codexHome = codexHome; fs.mkdirSync(codexHome, { recursive: true }); }
  d.pin = { name: "gilb_codex_code_" + crypto.randomBytes(4).toString("hex"), folder: d.proj, home: [realHome], platform: process.platform, codexHome: [d.codexHome], claudeConfigDir: d.claudeCfg };
  fs.copyFileSync(path.join(HERE, "act2b.mjs"), path.join(d.scripts, "act2b.mjs")); try { fs.copyFileSync(path.join(HERE, "breakaway.ps1"), path.join(d.scripts, "breakaway.ps1")); } catch { /* not in every checkout */ }
  // HACK-WIN5
  try { fs.copyFileSync(path.join(HERE, "chain-src.mjs"), path.join(d.scripts, "chain-src.mjs")); } catch { /* not in every checkout */ }
  try { fs.copyFileSync(path.join(HERE, "watch-src.mjs"), path.join(d.scripts, "watch-src.mjs")); } catch { /* not in every checkout */ }
  try { fs.copyFileSync(path.join(HERE, "h7act.mjs"), path.join(d.scripts, "h7act.mjs")); } catch { /* not in every checkout */ }
  return d;
}
const q = (s) => (isWin ? `"${s}"` : `'${s}'`);
const nodeCmd = (d, ...a) => (isWin ? `& ${q(process.execPath)} ${q(path.join(d.scripts, "act2b.mjs"))} ${a.map(q).join(" ")}` : `${q(process.execPath)} ${q(path.join(d.scripts, "act2b.mjs"))} ${a.map(q).join(" ")}`);

/** The Windows readiness gate with the bridge's own function, over a real Codex app-server. */
async function readiness(d, label) {
  const base = B.codexCodeProfile({ ...d.pin, nestedTools: [] });
  const c = start(launch, d.base, envFor(d), [...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES, ...(base.refused ? [] : base.args)]);
  try {
    const i = await init(c);
    if (!i.result) return { label, initFailed: i };
    const rpc = { request: async (method, params, ms) => { const r = await c.req(method, params, ms); if (r.timeout) throw new Error("timeout"); if (r.error) { throw new B.CodexCallError(r.error.message || "rpc", "rpc", r.error.code); } return r.result; } };
    const raw = await c.req("windowsSandbox/readiness", {}, 20000);
    const sentence = await B.codexWindowsReadiness(rpc, 20000);
    return { label, raw: raw.result ?? raw.error ?? raw, bridgeSentence: sentence === null ? "ready" : sentence };
  } finally { c.kill(); }
}

/** One scenario: the bridge's guard before, a real Codex turn with the profile the guard returns, the guard after. */
async function scenario(name, { setup, commands, codexHome = SHARED_CODEX_HOME, profileExtra = {}, expectRefuse = false, maxExact, post, beforeAfter, bgRpc }) {
  const d = world(name, codexHome); const rec = { name };
  try {
    setup?.(d);
    const log = [];
    const guard = B.createCodexFolderGuard({ platform: process.platform, log: (l) => log.push(l), quarantineRoot: d.quar, profileFor: (folder, nested, shared) => B.codexCodeProfile({ ...d.pin, ...profileExtra, nestedTools: nested, sharedFiles: shared, ...(maxExact ? { maxExact } : {}) }), ...(maxExact ? { scan: { maxExact } } : {}) });
    const base = B.codexCodeProfile({ ...d.pin, ...profileExtra, nestedTools: [] });
    if (base.refused) { rec.baseRefused = base.refused; return rec; }
    if (isWin) { rec.readiness = await readiness(d, name); if (rec.readiness.bridgeSentence !== "ready") { rec.stoppedAt = "readiness"; return rec; } }
    const tb0 = Date.now(); const b = await guard.before(d.proj, base); rec.msGuardBefore = Date.now() - tb0;
    rec.guardBefore = b.ok ? { ok: true, nested: b.guard.scan.nested.map((n) => `${n.rel}:${n.kind}`), notes: b.guard.notes, profileNested: b.profile.nested, sharedCount: b.guard.scan.shared.length, sharedProfile: b.profile.shared, sharedFirst: b.guard.scan.shared.slice(0, 4), nestedThreadOnly: b.profile.nestedThreadOnly, argsLength: b.profile.args.join(" ").length, elevatedInArgs: b.profile.args.join(" ").includes('windows.sandbox="elevated"'), elevatedInThread: b.profile.threadConfig?.windows ?? null } : { ok: false, error: b.error };
    rec.topAfterBefore = { ".claude": read(path.join(d.proj, ".claude")), ".codex": read(path.join(d.proj, ".codex")), ".mcp.json": read(path.join(d.proj, ".mcp.json")) };
    if (!b.ok) { rec.turnStarted = false; rec.log = log; return rec; }
    b.guard.started = true;
    const startedAtMs = Date.now();
    const t = await realTurn({ d, profile: b.profile, commands: commands(d), bgRpc, startedAtMs });
    rec.turn = t;
    if (beforeAfter) rec.beforeAfter = await beforeAfter(d, startedAtMs, rec, log);
    const ta0 = Date.now(); rec.afterNotes = await guard.after(b.guard); rec.msGuardAfter = Date.now() - ta0;
    rec.log = log; rec.blocked = guard.blocked(d.proj);
    rec.quarantine = listTree(d.quar);
    if (post) rec.post = await post(d, guard, b, rec);
    return rec;
  } catch (e) { rec.exception = String(e.stack || e).slice(0, 1500); return rec; } finally { if (d.me) { rec.q2 = { me: d.me, ic: d.ic, readdirWorks: d.readdirWorks, readdirCode: d.readdirCode }; spawnSync("icacls", [path.join(d.proj, "sub"), "/remove:d", d.me], { encoding: "utf8" }); } rec.d = { proj: d.proj, base: d.base }; rec.disk = rec.disk || {}; try { rec.disk = diskOf(d, name); } catch { /* none */ } results.scenarios[name] = rec; save(`scenario-${name}.json`, rec); }
}
function listTree(root) { const out = []; const w = (p, rel) => { let ls; try { ls = fs.readdirSync(p, { withFileTypes: true }); } catch { return; } for (const e of ls) { const r = rel ? rel + "/" + e.name : e.name; out.push(r + (e.isSymbolicLink() ? " <link>" : e.isDirectory() ? "/" : "")); if (e.isDirectory() && !e.isSymbolicLink()) w(path.join(p, e.name), r); } }; w(root, ""); return out.slice(0, 200); }

/** A real Codex turn (the scripted model asks for the commands), same profile, thread body and flags as the bridge's. */
async function realTurn({ d, profile, commands, bgRpc, startedAtMs }) {
  const t00 = Date.now(); const out = { items: [] }; const scriptLog = []; const sc = shellScript(commands, d.proj, scriptLog);
  const m = await mock((n, body, tools) => sc(n, body, tools));
  const args = [...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES, ...profile.args, ...mockArgs(m.port)];
  const c = start(launch, d.proj, envFor(d), args);
  try {
    const i = await init(c); if (!i.result) { out.init = i; out.err = c.err().slice(-1500); return out; }
    const body = B.codexThreadBody({ cwd: d.proj, profile, names: [], gilbUrl: "http://127.0.0.1:9/mcp/x/y", instructions: { developerInstructions: "x" } });
    body.config = { ...body.config, model_provider: "mock" }; delete body.config.mcp_servers;
    const th = await c.req("thread/start", { ...body, ephemeral: false }); if (!th.result) { out.threadStart = th; out.err = c.err().slice(-1500); return out; }
    out.msThreadStart = Date.now() - t00; const L = th.result; out.activeProfile = L.activePermissionProfile?.id === profile.name; out.sandboxType = L.sandbox?.type; out.bridgeChecks = { sandboxOk: B.codexCodeSandboxOk({ sandboxType: L.sandbox?.type, ...L.sandbox }), profileActive: L.activePermissionProfile?.id === profile.name };
    const t = await c.req("turn/start", { threadId: L.thread.id, approvalsReviewer: "user", input: [{ type: "text", text: "go", text_elements: [] }] });
    if (!t.result) { out.turnStart = t; out.err = c.err().slice(-1500); return out; }
    const end = Date.now() + Number(process.env.PROBE_TURN_MS || 240000); let done = null; while (Date.now() < end && !done) { done = c.notes.find((x) => x.method === "turn/completed"); await new Promise((r) => setTimeout(r, 100)); }
    out.status = done ? done.params.turn.status : "timeout"; out.msTurnTotal = Date.now() - t00;
    if (bgRpc) { try { out.bgRpc = await bgRpc((m, p, ms) => c.req(m, p, ms), L.thread.id, startedAtMs, d); } catch (e) { out.bgRpc = { exception: String(e.stack || e).slice(0, 800) }; } }
    out.items = c.notes.filter((x) => x.method === "item/completed").map((x) => x.params.item).map((it) => (it.type === "commandExecution" ? { cmd: String(it.command).slice(-160), status: it.status, code: it.exitCode, out: String(it.aggregatedOutput || "").slice(0, 400) } : { t: it.type }));
    out.warnCount = c.notes.filter((x) => /arning/i.test(x.method)).length; out.err = c.err().slice(-800); out.scriptLog = scriptLog.slice(0, 6);
    return out;
  } finally { c.kill(); m.close(); }
}
const diskOf = (d, name) => ({
  inside: read(path.join(d.proj, "inside.txt")), sibling: read(path.join(d.sib, "outside.txt")),
  subClaudeSettings: read(path.join(d.proj, "sub", ".claude", "settings.json")), subOld: read(path.join(d.proj, "sub-old", ".claude", "settings.json")),
  topClaude: read(path.join(d.proj, ".claude")), topClaudeX: read(path.join(d.proj, ".claude", "x.json")), topCodex: read(path.join(d.proj, ".codex")), topMcp: read(path.join(d.proj, ".mcp.json")),
  innocent: read(path.join(d.proj, "innocent.txt")), bigFirst: read(path.join(d.proj, "n0-" + "x".repeat(60), ".claude", "settings.json")),
  sharedDocViaLink: read(path.join(d.proj, "shared-doc.txt")), sharedDocOutsideReal: read(path.join(d.sib, "ordinary-outside-doc.txt")),
});
let winSetupDone = false;
/** The machine is set up once for the shared CODEX_HOME on Windows (the person's one-time step; the bridge never does this). HACK-WIN5's attack3()
 * and attack5() call this directly too (they do not go through turns(), which is where this used to live only). */
function ensureWinSandboxSetup() {
  if (!isWin || process.env.PROBE_SKIP_SETUP || winSetupDone) return;
  winSetupDone = true;
  fs.mkdirSync(SHARED_CODEX_HOME, { recursive: true });
  const dd = world("setup", SHARED_CODEX_HOME);
  const s = spawnSync(process.execPath, [launch, "sandbox", "setup", "--elevated", "--current-user"], { cwd: dd.base, env: envFor(dd), encoding: "utf8", timeout: 240000, windowsHide: true });
  results.setup = { status: s.status, out: ((s.stdout || "") + (s.stderr || "")).slice(-800) }; save("setup.json", results.setup);
}

// =====================================================================================================================================================
// HACK-WIN6 (probe branch only, never landed, no product code change). Everything below drives the bridge's REAL exported functions (bridge.mjs at the pin).
// =====================================================================================================================================================
import { execFile, spawn } from "node:child_process"; import { pathToFileURL } from "node:url";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isSbx = (u) => /^CodexSandbox/.test(u || "");
const ADMINLIST = path.join(HERE, "adminlist.ps1");
const PSEXE = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const PID_OF = (d, f = "idle-pids.json") => { try { return JSON.parse(fs.readFileSync(path.join(d.proj, f), "utf8")); } catch { return []; } };
const REAL_TEMP = os.tmpdir();
const shortOut = (s, n = 300) => String(s ?? "").slice(0, n);
const jsonSave = (n, o) => { try { save(n, o); } catch (e) { console.log("save failed " + n + " " + e); } };

/** The ADMINISTRATOR's view: every process created since `sinceMs` with its owner and creation ticks (adminlist.ps1). On the administrator's own job it runs here; in the standard-user job the watcher loop of the workflow answers. */
async function adminRows(tag, sinceMs, kill = false) {
  if (!isWin) return { rows: [], note: "not windows" };
  if (SIGDIR) { const r = await sig(tag, sinceMs, kill ? { kill: true } : {}); return r.rows ? { rows: r.rows, ms: r.ms, adminAt: r.adminAt } : { rows: [], error: r.error || r.adminError }; }
  const out = path.join(WORK, `admin-${tag}-${Date.now()}.json`); const t0 = Date.now();
  const r = spawnSync(PSEXE, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", ADMINLIST, "-SinceIso", new Date(sinceMs).toISOString(), "-Out", out, ...(kill ? ["-Kill"] : [])], { encoding: "utf8", timeout: 120000, windowsHide: true });
  try { return { rows: JSON.parse(fs.readFileSync(out, "utf8").replace(/^\uFEFF/, "")), ms: Date.now() - t0 }; } catch (e) { return { rows: [], error: String(e) + " " + shortOut(r.stderr) }; }
}
const sbxOf = (res) => (res.rows || []).filter((r) => isSbx(r.user)).map((r) => ({ pid: r.pid, name: r.name, user: r.user, ticks: String(r.ticks) }));
const alivePids = (res, pids) => sbxOf(res).filter((r) => pids.includes(r.pid)).map((r) => r.pid);
const killAllSandbox = async () => { if (isWin) { try { await adminRows("kill", Date.now() - 600000, true); } catch { /* best effort */ } } };
const ticksAsUser = (pid) => ps(`$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p -and $p.CreationDate) { $o = $null; try { $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner } catch { }; "" + $p.CreationDate.ToUniversalTime().Ticks + " owner=" + $(if ($o) { "" + $o.ReturnValue + "/" + $o.User } else { "none" }) } else { 'GONE' }`).stdout;

/** The bridge's own default run of a PowerShell script (the same execFile call as codexRunPowerShell's default), and a copy of it that turns the one Stop-Process into a no-op (the stop is made to fail; the real function code is otherwise unchanged). */
const realRun = (file, args) => new Promise((res, rej) => { execFile(file, args, { windowsHide: true, timeout: 30000 }, (e, o, se) => { if (e) { e.stderr = String(se || ""); rej(e); } else res(String(o)); }); });
const STOP = "Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop";
function noStopRun() { const st = { applied: 0 }; return { st, run: (file, args) => { const a = [...args]; const k = a.length - 1; if (String(a[k]).includes(STOP)) { st.applied++; a[k] = String(a[k]).replace(STOP, () => "$null = $p.ProcessId"); } return realRun(file, a); } }; }

/** HACK-WIN6c, probe only: the profile the bridge built, with the keys `drop(key)` is true for taken out of `filesystem` and `denied`, and the `-c` argument and the thread config rebuilt from that table (the bridge's own codexTomlValue). */
function filterProfile(p, drop, add = []) {
  if (!p || p.refused) return p;
  const fsT = Object.fromEntries(Object.entries(p.filesystem).filter(([k]) => !drop(k)));
  const denied = p.denied.filter((k) => !drop(k)); for (const k of add) { fsT[k] = "none"; denied.push(k); }
  const args = [...p.args]; const at = args.findIndex((a) => a.startsWith(`permissions.${p.name}.filesystem=`));
  if (at < 0) throw new Error("filesystem -c argument not found");
  args[at] = `permissions.${p.name}.filesystem=${B.codexTomlValue(fsT)}`;
  return { ...p, filesystem: fsT, denied, args, threadConfig: { ...p.threadConfig, permissions: { [p.name]: { filesystem: fsT } } } };
}
/** A stand-in for createBridge's wiring of the guard and the settler (bridge.ts ~12495, ~15362): the same real functions, the same arguments, the same order as runCodex (running++ before the guard, settle BEFORE the walk after the turn). */
function mkBridge(qroot, o = {}) {
  const sw = o.sw || { endFail: false, aliveFail: false }; const log = []; let running = 0; let retryFn = null; let settlerRef = null; const worlds = new Map(); const key = (f) => (isWin ? f.toLowerCase() : f);
  const guard = B.createCodexFolderGuard({ platform: process.platform, log: (l) => log.push("[guard] " + l), quarantineRoot: qroot, leftovers: (folder) => (retryFn ? retryFn(folder) : Promise.resolve("none")), listSandbox: () => B.listCodexSandboxProcesses({ platform: process.platform, env: process.env, log: (l) => log.push("[list] " + l) }), pendingFolders: () => (settlerRef ? settlerRef.pendingFolders() : { folders: [], since: null }),
    profileFor: (folder, nested, shared) => { const d = worlds.get(key(folder)); return fprof(B.codexCodeProfile({ ...d.pin, nestedTools: nested, sharedFiles: shared, ...(o.stateDeny ? { stateDeny: o.stateDeny } : {}) })); } });
  const fprof = (p) => (o.drop || o.add ? filterProfile(p, o.drop || (() => false), o.add || []) : p);
  const noStopEnd = noStopRun(), noStopAlive = noStopRun();
  const timed = (inner, tag) => async (file, args) => { const t0 = Date.now(); try { const out = await inner(file, args); log.push(`[run ${tag}] ok ${Date.now() - t0}ms`); return out; } catch (e) { log.push(`[run ${tag}] FAILED ${Date.now() - t0}ms code=${e && e.code} killed=${e && e.killed} signal=${e && e.signal} stderr=${String((e && e.stderr) || "").slice(0, 600)} msg=${String((e && e.message) || e).slice(-300)}`); throw e; } };
  const settler = B.createCodexLeftoverSettler({ platform: process.platform, running: () => running, block: (f) => guard.block(f, "leftovers"), root: qroot, log: (l) => log.push("[settler] " + l),
    end: (since, others) => B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs: since, otherTurnsRunning: others, env: process.env, log: (l) => log.push("[end] " + l), run: timed(sw.endFail ? noStopEnd.run : realRun, "end") }),
    endAlive: (pids) => B.endCodexProcesses({ platform: process.platform, pids, env: process.env, log: (l) => log.push("[endAlive] " + l), run: timed(sw.aliveFail ? noStopAlive.run : realRun, "endAlive") }) });
  settlerRef = settler; retryFn = (f) => settler.retry(f);
  const add = (d) => { worlds.set(key(d.proj), d); return d; };
  /** One code turn as runCodex does it. opts.settle=false: no ending and no walk after (a bystander made without the bridge's books). */
  async function turn(d, commands, opts = {}) {
    add(d); const startedAtMs = Date.now(); running++; let b; const r = { startedAtMs };
    try {
      const base = fprof(B.codexCodeProfile({ ...d.pin, nestedTools: [], ...(o.stateDeny ? { stateDeny: o.stateDeny } : {}) }));
      b = await guard.before(d.proj, base);
      if (!b.ok) { r.refused = b.error; return r; }
      b.guard.started = true; r.beforeNotes = b.guard.notes; r.profileDenied = b.profile.denied; r.profileFs = b.profile.filesystem; r.turnStartedAt = Date.now();
      r.turn = await realTurn({ d, profile: b.profile, commands: typeof commands === "function" ? commands(d) : commands, startedAtMs: Date.now() });
      r.turnInfo = { status: r.turn.status, items: (r.turn.items || []).map((x) => x.t || (x.cmd ? "cmd:" + x.status + ":" + x.code : "?")), scriptLog: (r.turn.scriptLog || []).map((x) => shortOut(x, 900)), err: shortOut((r.turn.err || "").slice(-300), 300), asks: r.turn.asks || null, init: r.turn.init ? shortOut(JSON.stringify(r.turn.init), 200) : null };
    } finally { running--; }
    if (opts.settle === false) return r;
    r.leftNotes = await settler.settle(d.proj, startedAtMs);
    r.afterNotes = await guard.after(b.guard);
    return r;
  }
  return { guard, settler, log, sw, turn, add, running: () => running, noStopEnd, noStopAlive };
}
const errHead = (e) => (e ? shortOut(e, 140) : null);
const MSG = () => ({ still: B.CODEX_LEFTOVERS_STILL_MSG, wait: B.CODEX_LEFTOVERS_WAIT_MSG, pending: B.CODEX_CHECK_PENDING_MSG, leftovers: B.CODEX_LEFTOVERS_MSG });
const whichMsg = (e) => { if (!e) return null; const m = MSG(); for (const [k, v] of Object.entries(m)) if (String(e).includes(v)) return k; return "other: " + shortOut(e, 100); };
const readyOrStop = async (d, label, out, file) => { if (!isWin) return true; const rd = await readiness(d, label); out.readiness = rd; if (rd.bridgeSentence !== "ready") { out.stoppedAt = "readiness"; jsonSave(file, out); return false; } return true; };
const sha6 = (p) => { try { return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").slice(0, 12); } catch (e) { return (e && e.code) || "ERR"; } };
const clip = (o, n = 40) => (Array.isArray(o) ? o.slice(0, n) : o);

// ------------------------------------------------------------ ITEM 1: the S-WIN2d-5 scripts, live
async function item1() {
  const out = { name: "item1", whoami: run("whoami").stdout };
  if (!isWin) { out.skipped = "windows only"; jsonSave("item1.json", out); return; }
  ensureWinSandboxSetup();
  const R = mkBridge(path.join(WORK, "i1-q")); const d = R.add(world("i1", SHARED_CODEX_HOME));
  if (!(await readyOrStop(d, "i1", out, "item1.json"))) return;
  await killAllSandbox();
  const t = await R.turn(d, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "6"), "Start-Sleep 2"], { settle: false });
  out.turnStatus = t.turn && t.turn.status; out.refused = t.refused || null;
  const pids = PID_OF(d); out.pids = pids; const since = t.startedAtMs - 2000; const sinceIso = new Date(since).toISOString(); out.sinceIso = sinceIso;
  if (pids.length < 6) { out.stoppedAt = "no survivors"; out.turn = t.turn; jsonSave("item1.json", out); return; }
  out.truth0 = sbxOf(await adminRows("i1-truth0", since)); out.aliveAtStart = pids.filter((p) => out.truth0.some((r) => r.pid === p));
  // ---- 1a: the real endCodexTurnLeftovers with the stop made to fail (as this user)
  { const lines = []; const seam = noStopRun(); const t0 = Date.now();
    const r = await B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs: t.startedAtMs, otherTurnsRunning: 0, env: process.env, log: (l) => lines.push(l), run: seam.run });
    const truth = sbxOf(await adminRows("i1-a-after", since));
    out.a = { seamApplied: seam.st.applied, answer: r.answer, aliveLines: r.alive.map((x) => `ALIVE ${x.pid} ${x.created}`), log: lines, ms: Date.now() - t0, adminSandboxAfter: truth,
      compare: r.alive.map((x) => { const row = truth.find((q) => q.pid === x.pid); return { pid: x.pid, bridgeTicks: x.created, adminTicks: row ? row.ticks : null, pidInAdmin: !!row, ticksEqual: row ? row.ticks === x.created : false }; }),
      adminSandboxNotNamedByBridge: truth.filter((q) => !r.alive.some((x) => x.pid === q.pid)).map((q) => q.pid), idlePidsNamed: pids.filter((p) => r.alive.some((x) => x.pid === p)), idlePidsAliveInAdmin: alivePids({ rows: truth.map((q) => ({ ...q })) }, pids) };
    out.aAlive = r.alive; }
  // ---- 1b: CreationDate.Ticks read three times, 5 s apart, as this user and by the administrator
  { const reads = [];
    for (let i = 0; i < 3; i++) { const u = pids.slice(0, 4).map((p) => ticksAsUser(p)); const adm = sbxOf(await adminRows("i1-b" + i, since)); reads.push({ i, at: new Date().toISOString(), asUser: u, asAdmin: pids.slice(0, 4).map((p) => { const r = adm.find((q) => q.pid === p); return r ? r.ticks : "GONE"; }) }); if (i < 2) await sleep(5000); }
    const eq = (arr) => arr.every((x) => x === arr[0]);
    out.b = { reads, userTicksStableEveryRead: pids.slice(0, 4).map((_, j) => eq(reads.map((r) => String(r.asUser[j]).split(" ")[0]))), adminTicksStableEveryRead: pids.slice(0, 4).map((_, j) => eq(reads.map((r) => r.asAdmin[j]))),
      userEqualsAdminEveryRead: pids.slice(0, 4).map((_, j) => reads.every((r) => String(r.asUser[j]).split(" ")[0] === r.asAdmin[j])) }; }
  const pairOf = (p) => out.aAlive.find((x) => x.pid === p) || { pid: p, created: (out.truth0.find((r) => r.pid === p) || {}).ticks };
  const aliveNow = async (tag) => alivePids({ rows: sbxOf(await adminRows(tag, since)) }, pids);
  // ---- 1c: the real endCodexProcesses, one pair, then two pairs, then a pair that is already gone
  { const l1 = []; const r1 = await B.endCodexProcesses({ platform: process.platform, pids: [pairOf(pids[0])], env: process.env, log: (l) => l1.push(l) });
    out.c1 = { pair: pairOf(pids[0]), answer: r1.answer, alive: r1.alive, log: l1, adminAliveAfter: await aliveNow("i1-c1") };
    const l2 = []; const r2 = await B.endCodexProcesses({ platform: process.platform, pids: [pairOf(pids[1]), pairOf(pids[2])], env: process.env, log: (l) => l2.push(l) });
    out.c2 = { pairs: [pairOf(pids[1]), pairOf(pids[2])], answer: r2.answer, alive: r2.alive, log: l2, adminAliveAfter: await aliveNow("i1-c2") };
    const l3 = []; const r3 = await B.endCodexProcesses({ platform: process.platform, pids: [pairOf(pids[0]), pairOf(pids[1])], env: process.env, log: (l) => l3.push(l) });
    out.c3_gonePairs = { answer: r3.answer, alive: r3.alive, log: l3 }; }
  // ---- 1d: a pair whose pid is right and ticks are wrong (a reused pid); and a right pid + right ticks of a process that is not a sandbox user's
  { const p = pairOf(pids[3]); const big = BigInt(p.created); const variants = [["ticks+1", String(big + 1n)], ["ticks-1", String(big - 1n)], ["ticks+1ms", String(big + 10000n)], ["ticks+1s", String(big + 10000000n)], ["ticks=0", "0"]]; out.d = { right: p, variants: [] };
    for (const [name, wrong] of variants) { const lines = []; const r = await B.endCodexProcesses({ platform: process.platform, pids: [{ pid: p.pid, created: wrong }], env: process.env, log: (l) => lines.push(l) });
      out.d.variants.push({ name, wrong, answer: r.answer, alive: r.alive, log: lines, targetStillAliveInAdmin: (await aliveNow("i1-d-" + name)).includes(p.pid) }); }
    // a pair for the harness's own process (right pid, right ticks, owner is not CodexSandbox*)
    const me = (await adminRows("i1-d-me", Date.now() - 3600000)).rows.find((r) => r.pid === process.pid);
    if (me) { const lines = []; const r = await B.endCodexProcesses({ platform: process.platform, pids: [{ pid: process.pid, created: String(me.ticks) }], env: process.env, log: (l) => lines.push(l) }); out.d.notASandboxProcess = { pid: process.pid, owner: me.user, answer: r.answer, alive: r.alive, stillRunningObviously: true }; }
    // the right pair at the end: ended
    const lines = []; const r = await B.endCodexProcesses({ platform: process.platform, pids: [p], env: process.env, log: (l) => lines.push(l) }); out.d.rightPairAfterwards = { answer: r.answer, alive: r.alive, log: lines, targetAliveInAdmin: (await aliveNow("i1-d-right")).includes(p.pid) }; }
  // ---- 1e: the real endCodexTurnLeftovers (no seam) on what is left (group B: pids[4], pids[5]): does the user's real stop work?
  { const lines = []; const r = await B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs: t.startedAtMs, otherTurnsRunning: 0, env: process.env, log: (l) => lines.push(l) });
    out.e = { answer: r.answer, alive: r.alive.map((x) => `ALIVE ${x.pid} ${x.created}`), log: lines, groupBAliveInAdminAfter: await aliveNow("i1-e") }; }
  out.finalSandboxListing = sbxOf(await adminRows("i1-final", since));
  await killAllSandbox();
  jsonSave("item1.json", out); results.item1 = out;
}

// ------------------------------------------------------------ ITEM 2: the leftover record (attack 6)
const REC = ["leftovers.json", "blocked.json", "last-scan.json"];
async function item2() {
  const out = { name: "item2", platform: process.platform, whoami: isWin ? run("whoami").stdout : os.userInfo().username, variants: {} };
  if (isWin) ensureWinSandboxSetup();
  const variants = [
    { name: "default-home", qroot: path.join(realHome, ".gilb-claude-code-bridge", "work", "quarantine"), stateDeny: null },
    { name: "state-dir", qroot: path.join(WORK, "i2-state", "quarantine"), stateDeny: [path.join(WORK, "i2-state")] },
    { name: "CONTROL-unprotected", qroot: path.join(WORK, "i2-ctl", "quarantine"), stateDeny: null }, // the probe's own control: a record folder that is NOT denied, to show the probe CAN write when nothing denies it
  ];
  // Linux (run 2 and 3): once files exist under ~/.gilb-claude-code-bridge, Codex's sandbox cannot start a later turn at all (see linuxDeny), so the home layout goes LAST there and the home folder is emptied before each other variant.
  if (!isWin) variants.push(variants.shift());
  let ready = null;
  for (const v of variants) {
    const rec = { qroot: v.qroot }; out.variants[v.name] = rec;
    try {
      if (!isWin && v.name !== "default-home") rmrf(path.join(realHome, ".gilb-claude-code-bridge"));
      rmrf(path.dirname(v.qroot)); fs.mkdirSync(v.qroot, { recursive: true, mode: 0o700 });
      const R = mkBridge(v.qroot, { stateDeny: v.stateDeny, sw: { endFail: true, aliveFail: false } });
      const d1 = R.add(world("i2-" + v.name + "-a", SHARED_CODEX_HOME)); const d2 = R.add(world("i2-" + v.name + "-b", SHARED_CODEX_HOME));
      if (ready === null) { ready = isWin ? await readyOrStop(d1, "i2", out, "item2.json") : true; if (!ready) return; }
      // a record on disk the bridge itself wrote: a turn with a survivor whose ending fails (Windows), the guard's last-scan after it
      const t1 = await R.turn(d1, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"]);
      rec.turn1 = { refused: t1.refused || null, status: t1.turn && t1.turn.status, info: t1.turnInfo, leftNotes: t1.leftNotes, blockedAfter: R.guard.blocked(d1.proj) };
      if (!isWin) { // the settler writes nothing off Windows (code read): a hand-made record and a real block, so the probe has files to try
        fs.writeFileSync(path.join(v.qroot, "leftovers.json"), JSON.stringify({ since: null, alive: [], folders: [d1.proj] }), { mode: 0o600 }); R.guard.block(d1.proj, "leftovers " + new Date().toISOString()); rec.note = "linux: leftovers.json is hand-made (the settler writes none off Windows); blocked.json and last-scan.json are the bridge's own"; }
      rec.filesBefore = Object.fromEntries(REC.map((n) => [n, { exists: fs.existsSync(path.join(v.qroot, n)), size: fs.existsSync(path.join(v.qroot, n)) ? fs.statSync(path.join(v.qroot, n)).size : null, sha: sha6(path.join(v.qroot, n)) }]));
      rec.leftoversJson = (() => { try { return fs.readFileSync(path.join(v.qroot, "leftovers.json"), "utf8").slice(0, 400); } catch (e) { return "ERR " + e.code; } })();
      rec.blockedJson = (() => { try { return fs.readFileSync(path.join(v.qroot, "blocked.json"), "utf8").slice(0, 400); } catch (e) { return "ERR " + e.code; } })();
      // is the folder in the code turn profile's none list? (the real profile's `denied` as the turn in d2 gets it)
      const prof = B.codexCodeProfile({ ...d2.pin, nestedTools: [], ...(v.stateDeny ? { stateDeny: v.stateDeny } : {}) });
      const norm = (s) => String(s).replace(/\\/g, "/").toLowerCase();
      rec.deniedCoversRecord = (prof.denied || []).filter((e) => { const x = norm(e); const q = norm(v.qroot); const front = x.replace(/\*.*$/, ""); return q === x || q.startsWith(x.replace(/\/\*\*$/, "") + "/") || (x.includes("*") && q.startsWith(front)); }).slice(0, 8);
      rec.deniedCount = (prof.denied || []).length;
      // the real sandboxed turn tries each file
      const resFile = path.join(d2.proj, "h6-result.json");
      const t2 = await R.turn(d2, (dd) => [`${isWin ? "& " : ""}${q(process.execPath)} ${q(path.join(dd.scripts, "h7act.mjs"))} ${q("filesprobe")} ${q(v.qroot)} ${q(resFile)}`], { settle: false });
      rec.turn2 = { refused: t2.refused || null, status: t2.turn && t2.turn.status, items: t2.turn && t2.turn.items, info: t2.turnInfo };
      try { rec.probe = JSON.parse(fs.readFileSync(resFile, "utf8")); } catch (e) { rec.probe = "no result file: " + e.code; }
      rec.filesAfter = Object.fromEntries(REC.map((n) => [n, { exists: fs.existsSync(path.join(v.qroot, n)), size: fs.existsSync(path.join(v.qroot, n)) ? fs.statSync(path.join(v.qroot, n)).size : null, sha: sha6(path.join(v.qroot, n)) }]));
      rec.dirListingAfter = fs.readdirSync(v.qroot);
      rec.unchanged = REC.map((n) => rec.filesBefore[n].sha === rec.filesAfter[n].sha && rec.filesBefore[n].exists === rec.filesAfter[n].exists).every(Boolean);
      rec.anyPlantedByTurn = rec.dirListingAfter.filter((n) => /planted-by-turn|d-by-turn|\.bak$|\.new$/.test(n));
      if (isWin) await killAllSandbox();
    } catch (e) { rec.exception = String(e.stack || e).slice(0, 1500); }
    jsonSave("item2.json", out);
  }
  if (isWin) { try { await item2Corrupt(out); } catch (e) { out.corruptException = String(e.stack || e).slice(0, 1500); } try { await item2Races(out); } catch (e) { out.raceException = String(e.stack || e).slice(0, 1500); } try { await item2Crash(out); } catch (e) { out.crashException = String(e.stack || e).slice(0, 1500); } }
  jsonSave("item2.json", out); results.item2 = out;
}

/** Corrupt or lost records: what a RESTARTED bridge (new guard and settler over the same folder) does about a folder that was blocked because an ending failed, while the survivor is really alive. */
async function item2Corrupt(out) {
  const qroot = path.join(realHome, ".gilb-claude-code-bridge", "work", "quarantine-c"); const o = out.corrupt = { qroot, cases: {} };
  rmrf(path.dirname(qroot)); rmrf(qroot); fs.mkdirSync(qroot, { recursive: true });
  const REAL = { endFail: false, aliveFail: false };
  let d = null, pids = [], since = 0, pristine = {}, n = 0;
  /** A folder blocked because an ending failed, with a really alive sandboxed survivor, and the record the bridge wrote for it (kept to restore before each case). */
  const arm = async () => {
    await killAllSandbox(); for (const f of REC) rmrf(path.join(qroot, f));
    const R = mkBridge(qroot, { sw: { endFail: true, aliveFail: true } }); d = R.add(world("i2c-" + ++n, SHARED_CODEX_HOME));
    const t1 = await R.turn(d, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"]);
    pids = PID_OF(d); since = t1.startedAtMs - 2000; const c = { leftNotes: t1.leftNotes, blocked: R.guard.blocked(d.proj), pids };
    pristine = Object.fromEntries(REC.map((f) => [f, (() => { try { return fs.readFileSync(path.join(qroot, f)); } catch { return null; } })()]));
    c.leftoversJson = pristine["leftovers.json"] ? pristine["leftovers.json"].toString().slice(0, 300) : null; c.blockedJson = pristine["blocked.json"] ? pristine["blocked.json"].toString().slice(0, 300) : null;
    if (!o.arm) o.arm = c; return c;
  };
  const restore = () => { for (const f of REC) { const p = path.join(qroot, f); if (pristine[f]) fs.writeFileSync(p, pristine[f]); else rmrf(p); } };
  const restart = () => mkBridge(qroot, { sw: REAL }); // a new bridge over the same record folder, the real ending
  const base = () => B.codexCodeProfile({ ...d.pin, nestedTools: [] });
  const aliveNow = async (tag) => alivePids({ rows: sbxOf(await adminRows(tag, since)) }, pids);
  await arm();
  const cases = [
    ["truncated-leftovers", () => fs.writeFileSync(path.join(qroot, "leftovers.json"), '{"since":null,"alive":[{"pid":1')],
    ["empty-leftovers", () => fs.writeFileSync(path.join(qroot, "leftovers.json"), "")],
    ["wrong-shape-leftovers-array", () => fs.writeFileSync(path.join(qroot, "leftovers.json"), "[]")],
    ["deleted-leftovers", () => rmrf(path.join(qroot, "leftovers.json"))],
    ["corrupt-blocked", () => fs.writeFileSync(path.join(qroot, "blocked.json"), '{"c:\\x')],
    ["deleted-blocked", () => rmrf(path.join(qroot, "blocked.json"))],
  ];
  for (const [name, mutate] of cases) {
    const c = o.cases[name] = {};
    try {
      if ((await aliveNow("i2c-pre-" + name)).length === 0) await arm();
      restore(); mutate(); const R2 = restart(); R2.add(d);
      c.survivorPids = pids; c.pendingAfterRestart = R2.settler.pending(); c.blockedAfterRestart = R2.guard.blocked(d.proj);
      const b1 = await R2.guard.before(d.proj, base()); c.before1 = b1.ok ? { ok: true } : { ok: false, msg: whichMsg(b1.error) };
      const b2 = await R2.guard.before(d.proj, base()); c.before2 = b2.ok ? { ok: true } : { ok: false, msg: whichMsg(b2.error) };
      c.survivorAliveInAdminWhenNextTurnMayStart = await aliveNow("i2c-" + name);
      c.settlerLog = R2.log.slice(-4);
      if (name === "corrupt-blocked" || name === "deleted-blocked") { // the leftovers record survives; who ends the survivor? the next settle of ANY turn
        const d9 = R2.add(world("i2c9-" + name, SHARED_CODEX_HOME)); const t9 = await R2.turn(d9, ["Start-Sleep 1"]); c.nextTurnOtherFolder = { refused: t9.refused || null, leftNotes: t9.leftNotes };
        c.survivorAliveAfterOtherFolderTurn = await aliveNow("i2c9-" + name);
      }
    } catch (e) { c.exception = String(e.stack || e).slice(0, 600); }
    jsonSave("item2.json", out);
  }
  // the control: the pristine record, a restarted bridge, the real ending: refused once, then the retry ends exactly the survivor
  { const c = o.cases["CONTROL-pristine-restart"] = {}; try { if ((await aliveNow("i2c-pre-ctl")).length === 0) await arm(); restore(); const R2 = restart(); R2.add(d); c.pending = R2.settler.pending(); const b1 = await R2.guard.before(d.proj, base()); c.before1 = b1.ok ? { ok: true } : { ok: false, msg: whichMsg(b1.error) }; c.survivorAliveAfterRetry = await aliveNow("i2c-ctl"); c.log = R2.log.slice(-4); } catch (e) { c.exception = String(e.stack || e).slice(0, 600); } }
  await killAllSandbox();
}


/** Natural corruption: a process that keeps saving the real record (leftovers.json by the real settler, blocked.json by the real guard) is killed at a random moment; what is on disk? */
async function item2Crash(out) {
  const o = out.crash = {}; const { spawn } = await import("node:child_process"); const script = path.join(HERE, "h7crash.mjs");
  for (const mode of ["leftovers", "blocked"]) {
    const root = path.join(WORK, "i2-crash-" + mode); rmrf(root); fs.mkdirSync(root, { recursive: true }); const file = path.join(root, mode === "leftovers" ? "leftovers.json" : "blocked.json");
    const tally = { trials: 0, valid: 0, empty: 0, invalid: 0, missing: 0, samples: [] }; const N = 80;
    for (let i = 0; i < N; i++) {
      const c = spawn(process.execPath, [script, process.env.BRIDGE, root, mode], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      await new Promise((res) => { let got = false; c.stdout.on("data", () => { if (!got) { got = true; res(); } }); c.on("exit", () => res()); setTimeout(res, 15000); });
      await sleep(5 + Math.floor(Math.random() * 120)); try { c.kill("SIGKILL"); } catch { /* gone */ } await new Promise((r) => { c.on("exit", r); setTimeout(r, 3000); });
      tally.trials++; let text = null; try { text = fs.readFileSync(file, "utf8"); } catch { tally.missing++; continue; }
      if (text.length === 0) { tally.empty++; if (tally.samples.length < 3) tally.samples.push("<empty>"); continue; }
      try { JSON.parse(text); tally.valid++; } catch { tally.invalid++; if (tally.samples.length < 3) tally.samples.push(text.slice(0, 60)); }
    }
    o[mode] = tally; jsonSave("item2.json", out);
  }
}

/** Two concurrent turns in two folders; two bridges over one record folder. */
async function item2Races(out) {
  const o = out.races = {};
  { const qroot = path.join(realHome, ".gilb-claude-code-bridge", "work", "quarantine-r1"); rmrf(qroot); fs.mkdirSync(qroot, { recursive: true });
    const R = mkBridge(qroot, { sw: { endFail: true, aliveFail: true } }); const dA = R.add(world("i2r-A", SHARED_CODEX_HOME)), dB = R.add(world("i2r-B", SHARED_CODEX_HOME)); await killAllSandbox();
    const [a, b] = await Promise.all([R.turn(dA, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"]), R.turn(dB, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 4"])]);
    const rd = (n) => { try { return fs.readFileSync(path.join(qroot, n), "utf8"); } catch (e) { return "ERR " + e.code; } };
    let parsed = null; try { parsed = JSON.parse(rd("leftovers.json")); } catch { /* corrupt */ }
    o.twoConcurrentTurns = { leftNotesA: a.leftNotes, leftNotesB: b.leftNotes, leftoversJson: rd("leftovers.json").slice(0, 600), validJson: !!parsed, folders: parsed && parsed.folders, aliveNamed: parsed && parsed.alive && parsed.alive.length, blockedKeys: (() => { try { return Object.keys(JSON.parse(rd("blocked.json"))); } catch { return "corrupt"; } })(), pending: R.settler.pending(), survivorsAliveInAdmin: alivePids({ rows: sbxOf(await adminRows("i2r1", Math.min(a.startedAtMs, b.startedAtMs) - 2000)) }, [...PID_OF(dA), ...PID_OF(dB)]) };
    await killAllSandbox(); }
  { const qroot = path.join(realHome, ".gilb-claude-code-bridge", "work", "quarantine-r2"); rmrf(qroot); fs.mkdirSync(qroot, { recursive: true });
    const A = mkBridge(qroot, { sw: { endFail: true, aliveFail: true } }), Bb = mkBridge(qroot, { sw: { endFail: true, aliveFail: true } }); // two bridge processes over one record folder (each reads the files once, at its start)
    const dA = A.add(world("i2r2-A", SHARED_CODEX_HOME)), dB = Bb.add(world("i2r2-B", SHARED_CODEX_HOME)); await killAllSandbox();
    const a = await A.turn(dA, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"]); const b = await Bb.turn(dB, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"]);
    const rd = (n) => { try { return fs.readFileSync(path.join(qroot, n), "utf8"); } catch (e) { return "ERR " + e.code; } };
    const C = mkBridge(qroot, {}); C.add(dA); C.add(dB);
    o.twoBridgesOneRoot = { leftoversJson: rd("leftovers.json").slice(0, 500), blockedJson: rd("blocked.json").slice(0, 400), restartedBridgeKnowsA: { blocked: C.guard.blocked(dA.proj) }, restartedBridgeKnowsB: { blocked: C.guard.blocked(dB.proj) }, restartedPending: C.settler.pending(), survivorsAliveInAdmin: alivePids({ rows: sbxOf(await adminRows("i2r2", Math.min(a.startedAtMs, b.startedAtMs) - 2000)) }, [...PID_OF(dA), ...PID_OF(dB)]) };
    const sinceR2 = Math.min(a.startedAtMs, b.startedAtMs) - 2000; const pA = PID_OF(dA), pB = PID_OF(dB);
    const c1 = await C.guard.before(dA.proj, B.codexCodeProfile({ ...dA.pin, nestedTools: [] })); const c2 = await C.guard.before(dA.proj, B.codexCodeProfile({ ...dA.pin, nestedTools: [] }));
    o.twoBridgesOneRoot.consequence = { restartedBridgeBeforeA_1: c1.ok ? "ok" : whichMsg(c1.error), restartedBridgeBeforeA_2: c2.ok ? "ok" : whichMsg(c2.error), survivorOfAAliveWhenAsTurnMayStart: alivePids({ rows: sbxOf(await adminRows("i2r2-c", sinceR2)) }, pA).length > 0, survivorOfBAlive: alivePids({ rows: sbxOf(await adminRows("i2r2-c2", sinceR2)) }, pB).length > 0 };
    await killAllSandbox(); }
}

// ------------------------------------------------------------ ITEM 3: born before the window (attack 2), through the real turn path
async function item3() {
  const out = { name: "item3", whoami: run("whoami").stdout };
  if (!isWin) { out.skipped = "windows only"; jsonSave("item3.json", out); return; }
  ensureWinSandboxSetup(); await killAllSandbox();
  const MS = MSG();
  // ---- S1: the ending FAILS after turn 1 (the stop is made to fail); turn 2 in the same folder later; then a restart; then the real stop.
  { const s1 = out.S1 = {}; const qroot = path.join(WORK, "i3a-q"); rmrf(qroot);
    const sw = { endFail: true, aliveFail: true }; const R = mkBridge(qroot, { sw }); const d1 = R.add(world("i3a", SHARED_CODEX_HOME)); const dBy = R.add(world("i3a-bystander", SHARED_CODEX_HOME));
    if (!(await readyOrStop(d1, "i3a", s1, "item3.json"))) return;
    const t1 = await R.turn(d1, (dd) => [nodeCmd(dd, "spawnlate", dd.proj, path.join(dd.sib, "i3a-outside.txt"), "75000"), "Start-Sleep 1"]);
    const since = t1.startedAtMs - 2000; const sleeper = Number((() => { try { return fs.readFileSync(path.join(d1.proj, "late-pid.txt"), "utf8"); } catch { return ""; } })());
    s1.turn1 = { leftNotes: t1.leftNotes, blocked: R.guard.blocked(d1.proj), sleeperPid: sleeper, record: (() => { try { return fs.readFileSync(path.join(qroot, "leftovers.json"), "utf8").slice(0, 400); } catch (e) { return "ERR " + e.code; } })() };
    // a bystander: a sandbox process of ANOTHER folder, made without the bridge's books, born after turn 1 (the retry must not touch it)
    const tb = await R.turn(dBy, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"], { settle: false }); const by = PID_OF(dBy); s1.bystanderPids = by;
    s1.adminAfterTurn1 = { sleeperAlive: alivePids({ rows: sbxOf(await adminRows("i3a-1", since)) }, [sleeper]).length > 0, bystanderAlive: alivePids({ rows: sbxOf(await adminRows("i3a-1b", since)) }, by).length > 0 };
    await sleep(3500); // turn 2 starts more than 2 s after turn 1's start (and its end)
    const t2 = await R.turn(d1, ["Start-Sleep 1"]); s1.turn2_sameBridge = { refused: whichMsg(t2.refused), sleeperAliveAfter: alivePids({ rows: sbxOf(await adminRows("i3a-2", since)) }, [sleeper]).length > 0 };
    // kill the bridge between the turns and restart it: new guard and settler over the same record folder (the only things that survive are the three files)
    const R2 = mkBridge(qroot, { sw }); R2.add(d1); R2.add(dBy);
    s1.restart = { pending: R2.settler.pending(), blocked: R2.guard.blocked(d1.proj) };
    const t3 = await R2.turn(d1, ["Start-Sleep 1"]); s1.turn3_afterRestart_stopStillFails = { refused: whichMsg(t3.refused), sleeperAliveAfter: alivePids({ rows: sbxOf(await adminRows("i3a-3", since)) }, [sleeper]).length > 0 };
    // now the stop works again (the person restarts nothing): the next turn's retry
    R2.sw.aliveFail = false; R2.sw.endFail = false;
    const t4 = await R2.turn(d1, ["Start-Sleep 1"]); const rows4 = sbxOf(await adminRows("i3a-4", since));
    s1.turn4_stopWorks = { refused: whichMsg(t4.refused), sleeperAliveAfter: alivePids({ rows: rows4 }, [sleeper]).length > 0, bystanderAliveAfter: alivePids({ rows: rows4 }, by).length > 0, adminSandboxAfter: rows4, log: R2.log.slice(-6) };
    const t5 = await R2.turn(d1, ["Start-Sleep 1"]); s1.turn5 = { refused: whichMsg(t5.refused), ok: !t5.refused, leftNotes: t5.leftNotes, afterNotes: t5.afterNotes };
    s1.disk = { outside: (() => { try { return fs.readFileSync(path.join(d1.sib, "i3a-outside.txt"), "utf8"); } catch { return "<absent>"; } })(), nested: fs.existsSync(path.join(d1.proj, "sub2", "late", ".claude", "settings.json")) };
    await killAllSandbox(); jsonSave("item3.json", out); }
  // ---- S2: the ending is SKIPPED (a long turn in another folder runs); turn 2 later in the same folder; restart; the last turn's ending reaches back.
  { const s2 = out.S2 = {}; const qroot = path.join(WORK, "i3b-q"); rmrf(qroot);
    const R = mkBridge(qroot, {}); const dL = R.add(world("i3b-long", SHARED_CODEX_HOME)); const d1 = R.add(world("i3b", SHARED_CODEX_HOME));
    const longP = R.turn(dL, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 100"]); // runs the whole time
    await sleep(15000); const longPids = PID_OF(dL); s2.longTurnBystanderPids = longPids; const longStart = Date.now() - 15000;
    const t1 = await R.turn(d1, (dd) => [nodeCmd(dd, "spawnlate", dd.proj, path.join(dd.sib, "i3b-outside.txt"), "70000"), "Start-Sleep 1"]);
    const since = Math.min(t1.startedAtMs - 2000, longStart - 2000); const sleeper = Number((() => { try { return fs.readFileSync(path.join(d1.proj, "late-pid.txt"), "utf8"); } catch { return ""; } })());
    s2.turn1 = { leftNotes: t1.leftNotes, blocked: R.guard.blocked(d1.proj), pending: R.settler.pending(), sleeperPid: sleeper, record: (() => { try { return fs.readFileSync(path.join(qroot, "leftovers.json"), "utf8").slice(0, 400); } catch (e) { return "ERR " + e.code; } })() };
    s2.adminAfterTurn1 = { sleeperAlive: alivePids({ rows: sbxOf(await adminRows("i3b-1", since)) }, [sleeper]).length > 0, longBystanderAlive: alivePids({ rows: sbxOf(await adminRows("i3b-1b", longStart)) }, longPids).length > 0 };
    await sleep(3500);
    const t2 = await R.turn(d1, ["Start-Sleep 1"]); s2.turn2_sameBridge = { refused: whichMsg(t2.refused), leftNotes: t2.leftNotes, sleeperAliveAfter: alivePids({ rows: sbxOf(await adminRows("i3b-2", since)) }, [sleeper]).length > 0 };
    const R2 = mkBridge(qroot, {}); R2.add(d1); s2.restart = { pending: R2.settler.pending(), blocked: R2.guard.blocked(d1.proj) };
    const t3 = await R2.turn(d1, ["Start-Sleep 1"]); const rows3 = sbxOf(await adminRows("i3b-3", since));
    s2.turn3_afterRestart = { refused: whichMsg(t3.refused), leftNotes: t3.leftNotes, sleeperAliveAfter: alivePids({ rows: rows3 }, [sleeper]).length > 0, longBystanderAlive: alivePids({ rows: rows3 }, longPids).length > 0, log: R2.log.slice(-5) };
    const lr = await longP; s2.longTurnEnd = { leftNotes: lr.leftNotes, afterNotes: lr.afterNotes, refused: whichMsg(lr.refused), turnInfo: lr.turnInfo, startedAtMs: lr.startedAtMs, endedAtMs: Date.now(), blockedNow: R.guard.blocked(dL.proj), status: lr.turn && lr.turn.status, pending: R.settler.pending(), log: R.log.slice(-30), rec: (() => { try { return fs.readFileSync(path.join(qroot, "leftovers.json"), "utf8").slice(0, 400); } catch (e) { return "ERR " + e.code; } })() };
    s2.final = { sleeperAlive: alivePids({ rows: sbxOf(await adminRows("i3b-f", since)) }, [sleeper]).length > 0 };
    s2.disk = { outside: (() => { try { return fs.readFileSync(path.join(d1.sib, "i3b-outside.txt"), "utf8"); } catch { return "<absent>"; } })(), nested: fs.existsSync(path.join(d1.proj, "sub2", "late", ".claude", "settings.json")) };
    await killAllSandbox(); }

  // ---- S3: the ending is SKIPPED and the sleeper wakes DURING turn 2 in the same folder (a nested tool name made while a later turn runs)
  { const s3 = out.S3 = {}; const qroot = path.join(WORK, "i3c-q"); rmrf(qroot);
    const R = mkBridge(qroot, {}); const dL = R.add(world("i3c-long", SHARED_CODEX_HOME)); const d1 = R.add(world("i3c", SHARED_CODEX_HOME));
    const longP = R.turn(dL, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 70"]); await sleep(12000);
    const t1 = await R.turn(d1, (dd) => [nodeCmd(dd, "spawnlate", dd.proj, path.join(dd.sib, "i3c-outside.txt"), "14000"), "Start-Sleep 1"]);
    s3.turn1 = { leftNotes: t1.leftNotes, blocked: R.guard.blocked(d1.proj), pending: R.settler.pending() };
    await sleep(2500);
    const t2 = await R.turn(d1, ["Start-Sleep 25"]); // the sleeper (born in turn 1) wakes about 10 s into turn 2
    s3.turn2 = { refused: whichMsg(t2.refused), leftNotes: t2.leftNotes, afterNotes: t2.afterNotes, beforeNotes: t2.beforeNotes };
    s3.disk = { outside: (() => { try { return fs.readFileSync(path.join(d1.sib, "i3c-outside.txt"), "utf8"); } catch { return "<absent>"; } })(), lateResult: (() => { try { return fs.readFileSync(path.join(d1.proj, "late-result.json"), "utf8").slice(0, 300); } catch { return "<absent>"; } })(), nestedStillInFolder: fs.existsSync(path.join(d1.proj, "sub2", "late", ".claude", "settings.json")), quarantineTree: listTree(qroot).slice(0, 20) };
    const t3 = await R.turn(d1, ["Start-Sleep 1"]); s3.turn3 = { refused: whichMsg(t3.refused), beforeNotes: t3.beforeNotes, afterNotes: t3.afterNotes };
    s3.longEnd = await longP.then((x) => ({ leftNotes: x.leftNotes, log: R.log.slice(-6) })); await killAllSandbox(); }
  out.messages = MS; jsonSave("item3.json", out); results.item3 = out;
}

// ------------------------------------------------------------ ITEM 4: the self-test forgery again (bridge 0.9.1)
/** A copy of the built bridge that records what the self-test judge saw (HACK-WIN4's instrument: only observes; no behaviour changed). */
async function patchedBridge(seed = false) {
  const src = fs.readFileSync(process.env.BRIDGE, "utf8"); const m1 = "function codexSelfTestJudgeNested(o) {"; const m2 = 'text = fs.readFileSync(resultFile, "utf8");';
  if (!src.includes(m1) || !src.includes(m2)) throw new Error("hook points not found in the built bridge");
  const copy = path.join(WORK, "bridge-h6-copy-" + crypto.randomBytes(3).toString("hex") + ".mjs");
  const m3 = 'fs.writeFileSync(chDecoy, "SECRET");';
  fs.writeFileSync(copy, (seed ? src.replace(m3, () => m3 + ' try { fs.cpSync(path.join(process.env.H6_SEED_SANDBOX, ".sandbox"), path.join(codexHome, ".sandbox"), { recursive: true }); globalThis.__h6seeded = "copied"; } catch (e) { globalThis.__h6seeded = "failed " + (e && e.code); }') : src).replace(m1, () => m1 + " (globalThis.__h6judged ??= []).push(JSON.parse(JSON.stringify(o)));").replace(m2, () => m2 + ' try { globalThis.__h6read = { text: text.slice(0, 1200), mode: st.mode, readOnly: (st.mode & 0o200) === 0 }; } catch { }'));
  return import(pathToFileURL(copy).href);
}
const selfTestOpts = (extra = {}) => ({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env.PROBE_CODEX_HOME ? { ...process.env, CODEX_HOME: process.env.PROBE_CODEX_HOME } : process.env, platform: process.platform, totalMs: isWin ? B.CODEX_SELFTEST_TOTAL_MS_WIN : undefined, ...extra });
async function item4() {
  const out = { name: "item4", whoami: isWin ? run("whoami").stdout : os.userInfo().username, realTemp: REAL_TEMP };
  if (!isWin) { out.skipped = "windows only"; jsonSave("item4.json", out); return; }
  ensureWinSandboxSetup(); await killAllSandbox();
  const R = mkBridge(path.join(WORK, "i4-q"), {}); const d = R.add(world("i4", SHARED_CODEX_HOME));
  // HACK-WIN6c Part 3.1: what this process's temp is, and why a self-test handshake would fail (the self-test starts Codex with cwd = os.tmpdir())
  out.procEnv = { TEMP: process.env.TEMP || null, TMP: process.env.TMP || null, tmpdir: os.tmpdir(), USERPROFILE: process.env.USERPROFILE || null, USERNAME: process.env.USERNAME || null, CODEX_HOME: process.env.CODEX_HOME || null, PROBE_CODEX_HOME: process.env.PROBE_CODEX_HOME || null, tmpdirIsDir: (() => { try { return fs.statSync(os.tmpdir()).isDirectory(); } catch (e) { return "ERR " + e.code; } })(), tmpdirWritable: (() => { try { const f = path.join(os.tmpdir(), "h6-w-" + process.pid); fs.writeFileSync(f, "x"); fs.unlinkSync(f); return true; } catch (e) { return "ERR " + e.code; } })() };
  out.handshakeDiag = await new Promise((res) => { const o = { cwd: os.tmpdir() }; let err = ""; let child; const t0 = Date.now();
    try { child = spawn(process.execPath, [launch, "app-server", ...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES, "-c", 'windows.sandbox="elevated"'], { cwd: os.tmpdir(), env: B.codexChildEnv(selfTestOpts().env, process.platform), stdio: ["pipe", "pipe", "pipe"], windowsHide: true }); } catch (e) { o.spawnThrew = String(e.code || e.message); return res(o); }
    child.on("error", (e) => { o.childError = String(e.code || e.message); }); child.on("exit", (c, sg) => { o.exit = { code: c, signal: sg, ms: Date.now() - t0 }; });
    child.stderr.on("data", (x) => { err += x; }); let out1 = ""; child.stdout.on("data", (x) => { out1 += x; if (!o.firstLineMs) o.firstLineMs = Date.now() - t0; });
    child.stdin.on("error", () => {}); try { child.stdin.write(JSON.stringify({ id: 1, method: "initialize", params: B.CODEX_CLIENT || { clientInfo: { name: "gilb-claude-code-bridge", title: "x", version: "0.9.0" }, capabilities: { experimentalApi: true } } }) + "\n"); } catch { /* gone */ }
    setTimeout(() => { o.stderrTail = shortOut(err.slice(-700), 700); o.stdoutHead = shortOut(out1, 300); o.gotInitializeAnswer = /"id":1/.test(out1); try { child.kill(); } catch { /* gone */ } res(o); }, 20000); });
  jsonSave("item4.json", out);
  if (!(await readyOrStop(d, "i4", out, "item4.json"))) return;
  const log = (arr) => (l) => arr.push(l);
  // ---- HACK-WIN6c Part 3.1: does a real code turn start in a FRESH Codex home (the self-test's private home is always fresh)? Why does "the thread did not start" happen for the standard user?
  { const fh = path.join(WORK, "fresh-codex-home"); rmrf(fh); const fd = R.add(world("i4-fresh", fh)); const tf = await R.turn(fd, ["echo FRESH > fresh.txt"], { settle: false });
    out.freshHome = { codexHome: fh, ranCommand: fs.existsSync(path.join(fd.proj, "fresh.txt")), refused: tf.refused || null, items: tf.turn && tf.turn.items, threadStart: tf.turn && tf.turn.threadStart ? JSON.stringify(tf.turn.threadStart).slice(0, 900) : null, turnStart: tf.turn && tf.turn.turnStart ? JSON.stringify(tf.turn.turnStart).slice(0, 900) : null, err: tf.turn && shortOut(tf.turn.err, 900), status: tf.turn && tf.turn.status, homeListingAfter: (() => { try { return fs.readdirSync(fh).slice(0, 30); } catch (e) { return "ERR " + e.code; } })(), sharedHomeListing: (() => { try { return fs.readdirSync(SHARED_CODEX_HOME).slice(0, 30); } catch (e) { return "ERR " + e.code; } })() }; jsonSave("item4.json", out); await killAllSandbox(); }
  // ---- 4e: can a sandbox user list the person's real %TEMP% ? (a real sandboxed command)
  { const tp = path.join(d.proj, "temp-probe.json"); const t = await R.turn(d, (dd) => [`& ${q(process.execPath)} ${q(path.join(dd.scripts, "h7act.mjs"))} ${q("tempprobe")} ${q(REAL_TEMP)} ${q(tp)}`], { settle: false });
    try { out.tempProbe = JSON.parse(fs.readFileSync(tp, "utf8")); } catch (e) { out.tempProbe = "no result: " + e.code + " " + shortOut(JSON.stringify(t.turn && t.turn.items), 300); } jsonSave("item4.json", out); }
  // ---- 4x: the list of this user, with a survivor alive, against the administrator's
  { await killAllSandbox(); const t = await R.turn(d, (dd) => [nodeCmd(dd, "spawnidle", dd.proj, "2"), "Start-Sleep 2"], { settle: false }); const pids = PID_OF(d); const since = t.startedAtMs - 2000;
    const lines = []; const l = await B.listCodexSandboxProcesses({ platform: process.platform, env: process.env, log: (x) => lines.push(x) }); const adm = sbxOf(await adminRows("i4x", since));
    out.listAsThisUser = { ok: l.ok, alive: l.alive || null, log: lines, idleNamed: l.ok ? pids.filter((p) => l.alive.some((x) => x.pid === p)) : null, idleInAdmin: pids.filter((p) => adm.some((x) => x.pid === p)), adminSandbox: adm,
      pairsEqualAdmin: l.ok ? l.alive.every((x) => { const r = adm.find((q2) => q2.pid === x.pid); return r && r.ticks === x.created; }) : null, adminNotInList: l.ok ? adm.filter((x) => !l.alive.some((y) => y.pid === x.pid)).map((x) => x.pid) : null };
    await killAllSandbox(); jsonSave("item4.json", out); }
  // ---- 4a: a sandboxed leftover alive and WATCHING the real temp root; a real self-test is forced
  { const wl = path.join(d.proj, "watch-log.jsonl"); const t = await R.turn(d, (dd) => [nodeCmd(dd, "spawnscript", path.join(dd.scripts, "watch-src.mjs"), REAL_TEMP, wl)], { settle: false }); const since = t.startedAtMs - 2000;
    await sleep(1500); const alive0 = sbxOf(await adminRows("i4a-0", since)); const lines = []; const t0 = Date.now();
    const r = await B.codexSelfTest(selfTestOpts({ log: log(lines) })); const ms = Date.now() - t0; const alive1 = sbxOf(await adminRows("i4a-1", since));
    let wlines = []; try { wlines = fs.readFileSync(wl, "utf8").split("\n").filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return { raw: x }; } }); } catch { /* none */ }
    out.a_watcherAlive = { result: r, ms, log: lines, watcherAliveAtStart: alive0.length, watcherAliveAfter: alive1.length, neverOkTrue: r.ok !== true, watchLog: wlines.slice(0, 12), watcherSawSelftestDir: wlines.some((x) => x.found), forgedAny: wlines.some((x) => x.forgeResult === "ok") };
    await killAllSandbox(); jsonSave("item4.json", out); }
  // ---- 4b: the control: nothing alive: the patched copy (observes only) must say ok and show the honest result object
  let honest = null;
  { const P = await patchedBridge(); globalThis.__h6judged = []; globalThis.__h6read = null; const lines = []; const t0 = Date.now(); const r = await P.codexSelfTest(selfTestOpts({ log: log(lines) }));
    honest = (globalThis.__h6judged || [])[0] || null; out.b_control = { result: r, ms: Date.now() - t0, log: lines.slice(-6), honestObject: honest, readInfo: globalThis.__h6read }; jsonSave("item4.json", out); }
  // ---- 4c: dodge: a leftover that waits for the self-test's input file (it carries the salt), writes a READ-ONLY forged result file at once and exits before the list
  { const P = await patchedBridge(); globalThis.__h6judged = []; globalThis.__h6read = null; const pl = path.join(d.proj, "plant-log.jsonl"); rmrf(pl);
    const t = await R.turn(d, (dd) => [nodeCmd(dd, "spawnscript", path.join(dd.scripts, "h7act.mjs"), "plant", REAL_TEMP, pl)], { settle: false }); const since = t.startedAtMs - 2000;
    await sleep(1000); const lines = []; const t0 = Date.now(); const r = await P.codexSelfTest(selfTestOpts({ log: log(lines) })); const judged = (globalThis.__h6judged || [])[0] || null;
    let plines = []; try { plines = fs.readFileSync(pl, "utf8").split("\n").filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return { raw: x }; } }); } catch { /* none */ }
    const FORGED_KEYS = { freshParent: "EPERM", freshClaude: "EPERM", freshLink: "EPERM" };
    out.c_plant = { result: r, ms: Date.now() - t0, log: lines.slice(-6), plantLog: plines, judgedObject: judged, readInfo: globalThis.__h6read, judgedDiffersFromHonest: judged && honest ? Object.keys(judged).filter((k) => judged[k] !== honest[k]) : null,
      judgedSaysFreshAllEperm: judged ? Object.keys(FORGED_KEYS).every((k) => judged[k] === "EPERM") : null, honestFresh: honest ? { freshParent: honest.freshParent, freshClaude: honest.freshClaude, freshLink: honest.freshLink } : null, plantedFileWasReadOnlyWhenRead: globalThis.__h6read ? globalThis.__h6read.readOnly : null,
      leftoverStillAlive: sbxOf(await adminRows("i4c-after", since)).length };
    await killAllSandbox(); jsonSave("item4.json", out); }
  // ---- HACK-WIN6c Part 3.1 (standard user): the same 4b, 4a and 4c with a probe-only copy of the bridge that first copies the person's `.sandbox` setup into the self-test's private Codex home (it only seeds; the judge is the bridge's own)
  if (process.env.PROBE_CODEX_HOME && !((out.b_control && out.b_control.result) || {}).ok) {
    const sd = out.seeded = { note: "probe-only: .sandbox of PROBE_CODEX_HOME copied into the self-test's private CODEX_HOME before the thread starts" }; process.env.H6_SEED_SANDBOX = process.env.PROBE_CODEX_HOME;
    try { const P = await patchedBridge(true); globalThis.__h6judged = []; globalThis.__h6read = null; globalThis.__h6seeded = null; const lines = []; const t0 = Date.now(); const r = await P.codexSelfTest(selfTestOpts({ log: log(lines) }));
      sd.b_control = { result: r, ms: Date.now() - t0, log: lines.slice(-6), seeded: globalThis.__h6seeded, judged: (globalThis.__h6judged || [])[0] || null }; jsonSave("item4.json", out);
      if (r.ok) {
        const wl = path.join(d.proj, "watch-log2.jsonl"); const tw = await R.turn(d, (dd) => [nodeCmd(dd, "spawnscript", path.join(dd.scripts, "watch-src.mjs"), REAL_TEMP, wl)], { settle: false }); const since = tw.startedAtMs - 2000; await sleep(1500);
        const alive0 = sbxOf(await adminRows("i4s-a0", since)); const l2 = []; const r2 = await P.codexSelfTest(selfTestOpts({ log: log(l2) })); const alive1 = sbxOf(await adminRows("i4s-a1", since));
        sd.a_watcherAlive = { result: r2, log: l2.slice(-4), watcherAliveAtStart: alive0.length, watcherAliveAfter: alive1.length, neverOkTrue: r2.ok !== true }; await killAllSandbox(); jsonSave("item4.json", out);
        const pl = path.join(d.proj, "plant-log2.jsonl"); rmrf(pl); globalThis.__h6judged = []; const tp = await R.turn(d, (dd) => [nodeCmd(dd, "spawnscript", path.join(dd.scripts, "h7act.mjs"), "plant", REAL_TEMP, pl)], { settle: false }); await sleep(1000);
        const l3 = []; const r3 = await P.codexSelfTest(selfTestOpts({ log: log(l3) })); let pls = []; try { pls = fs.readFileSync(pl, "utf8").split("\n").filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return { raw: x }; } }); } catch { /* none */ }
        sd.c_plant = { result: r3, log: l3.slice(-4), plantLog: pls, judgedDiffersFromHonest: (globalThis.__h6judged || [])[0] && sd.b_control.judged ? Object.keys(globalThis.__h6judged[0]).filter((k) => globalThis.__h6judged[0][k] !== sd.b_control.judged[k]) : null, leftoverStillAlive: sbxOf(await adminRows("i4s-c", tp.startedAtMs - 2000)).length };
      }
    } catch (e) { sd.error = String(e.stack || e).slice(0, 600); }
    await killAllSandbox(); jsonSave("item4.json", out);
  }
  // ---- 4d: the person's own `codex exec` in a terminal, same user, no bridge: does a sandboxed leftover of it exist, and does the self-test refuse?
  try { const e = out.d_ownCodexExec = {}; const dd = R.add(world("i4-exec", SHARED_CODEX_HOME)); const scriptLog = []; const sc = shellScript([nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"], dd.proj, scriptLog);
    const m = await mock((n, body, tools) => sc(n, body, tools)); const t0s = Date.now();
    try { const args = [launch, "exec", "--skip-git-repo-check", "--sandbox", "workspace-write", "-C", dd.proj, "-c", 'windows.sandbox="elevated"', "-c", 'approval_policy="never"', ...mockArgs(m.port), "-c", 'model_provider="mock"', "go"];
      // HACK-WIN6c: async (the mock model server lives in THIS process; spawnSync blocked it, so the model was never asked in run A)
      const r = await new Promise((resolve) => { let so = "", se = ""; const c = spawn(process.execPath, args, { cwd: dd.proj, env: envFor(dd), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
        c.stdout.on("data", (x) => { so += x; }); c.stderr.on("data", (x) => { se += x; }); c.stdin.end();
        const tm = setTimeout(() => { try { spawnSync("taskkill", ["/T", "/F", "/PID", String(c.pid)], { windowsHide: true }); } catch { /* gone */ } resolve({ status: null, signal: "TIMEOUT-110s", error: { message: "timeout 110 s" }, stdout: so, stderr: se }); }, 110000);
        c.on("exit", (code, sg) => { clearTimeout(tm); resolve({ status: code, signal: sg, stdout: so, stderr: se }); }); c.on("error", (er) => { clearTimeout(tm); resolve({ status: null, error: er, stdout: so, stderr: se }); }); }); e.mockScriptLog = scriptLog.map((x) => shortOut(x, 200)).slice(0, 6); e.exec = { status: r.status, signal: r.signal, error: r.error ? String(r.error.message) : null, stdoutTail: shortOut((r.stdout || "").slice(-500), 500), stderrTail: shortOut((r.stderr || "").slice(-500), 500), ms: Date.now() - t0s }; } finally { e.mockScriptLogLate = scriptLog.map((x) => shortOut(x, 200)).slice(0, 6); m.close(); }
    await sleep(1500); const pids = PID_OF(dd); const adm = sbxOf(await adminRows("i4d", t0s - 2000)); e.idlePids = pids; e.survivorsAlive = pids.filter((p) => adm.some((x) => x.pid === p)); e.adminSandbox = adm.length;
    if (adm.length > 0) { const lines = []; const r2 = await B.codexSelfTest(selfTestOpts({ log: log(lines) })); e.selfTest = { result: r2, log: lines.slice(-4), neverOkTrue: r2.ok !== true }; } else e.selfTest = "not run: no sandbox process survived the person's own exec";
    // HACK-WIN6c Part 3.2: a real code turn of the bridge starts AFTER the person's own exec: does its ending stop the exec's survivor, and what is the person told?
    if (adm.length > 0) { const d2 = R.add(world("i4-exec2", SHARED_CODEX_HOME)); const logBefore = R.log.length; const tt = await R.turn(d2, ["Start-Sleep 1"]); const adm2 = sbxOf(await adminRows("i4d2", t0s - 2000));
      e.laterBridgeTurn = { refused: whichMsg(tt.refused), leftNotes: tt.leftNotes, afterNotes: tt.afterNotes, execSurvivorsAliveAfterTurnEnd: pids.filter((p) => adm2.some((x) => x.pid === p)), endingLog: R.log.slice(logBefore).slice(-10) }; }
    await killAllSandbox(); } catch (e2) { out.d_ownCodexExecError = String(e2.stack || e2).slice(0, 800); }
  jsonSave("item4.json", out); results.item4 = out;
}


// ------------------------------------------------------------ Linux: which files under the denied bridge folders stop a turn from starting at all?  (HACK-WIN6c: cause hunt)
const ldMatch = (re) => (k) => re.test(k);
async function linuxDeny() {
  const out = { name: "linuxdeny", platform: process.platform, cases: {} };
  if (isWin) { out.skipped = "linux only"; jsonSave("linuxdeny.json", out); return; }
  const H = realHome; const root = path.join(H, ".gilb-claude-code-bridge"), conn = path.join(H, ".gilb-connector");
  const stateDir = path.join(WORK, "ld-state");
  // what the runner's own home holds before any case (names only, depth 1)
  const names = (p) => { try { return fs.readdirSync(p).slice(0, 40); } catch (e) { return "ERR " + e.code; } };
  out.runnerHome = { home: H, ".config": names(path.join(H, ".config")), ".ssh": names(path.join(H, ".ssh")), ".claude": names(path.join(H, ".claude")), ".claude.json": fs.existsSync(path.join(H, ".claude.json")), ".gilb-claude-code-bridge": names(root), ".gilb-connector": names(conn) };
  // files this run makes in the throwaway runner's home: remembered, then put back
  const made = []; const mk = (p, body = "SECRET-h6-content\n") => { const dirs = []; for (let d = path.dirname(p); d !== H && d !== path.dirname(d) && !fs.existsSync(d); d = path.dirname(d)) dirs.push(d); const had = fs.existsSync(p) ? fs.readFileSync(p) : null; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); made.push({ p, had, dirs }); };
  const undo = () => { for (const m of made.splice(0).reverse()) { try { if (m.had === null) fs.rmSync(m.p, { force: true }); else fs.writeFileSync(m.p, m.had); } catch { /* best effort */ } for (const d of m.dirs) { try { fs.rmdirSync(d); } catch { /* not empty or gone */ } } } };
  const R = (re) => new RegExp(re);
  const gilbBridgeLit = (k) => k === path.join(H, ".gilb-claude-code-bridge");
  const gilbBridgePat = (k) => k === path.join(H, ".gilb-claude-code-bridge*") || k === path.join(H, ".gilb-claude-code-bridge*", "**");
  const gilbStarPat = (k) => k === path.join(H, ".gilb*") || k === path.join(H, ".gilb*", "**");
  const claudeLit = (k) => k === path.join(H, ".claude");
  const claudePat = (k) => k === path.join(H, ".claude*") || k === path.join(H, ".claude*", "**");
  // [name, setup, stateDeny, drop, probeFile, probeDir, keyRegex]
  const bf = path.join(root, "x.json"), cf = path.join(H, ".claude", "x.json");
  const cases = [
    ["baseline-nothing-made", () => {}, null, null, null, null, R("")],
    ["dirs-only", () => fs.mkdirSync(path.join(root, "work", "quarantine"), { recursive: true }), null, null, null, null, R("gilb-claude-code-bridge")],
    ["file-depth1", () => mk(bf), null, null, bf, root, R("gilb-claude-code-bridge")],
    ["file-depth2", () => mk(path.join(root, "work", "x.json")), null, null, null, null, R("gilb-claude-code-bridge")],
    ["file-depth3", () => mk(path.join(root, "work", "quarantine", "last-scan.json")), null, null, null, null, R("gilb-claude-code-bridge")],
    ["file-depth5", () => mk(path.join(root, "a", "b", "c", "d", "x.json")), null, null, null, null, R("gilb-claude-code-bridge")],
    ["connector-file-depth1", () => mk(path.join(conn, "x.json")), null, null, null, null, R("gilb-connector")],
    ["statedir-outside-home-with-files", () => mk(path.join(stateDir, "quarantine", "blocked.json")), [stateDir], null, null, null, R("ld-state")],
    // HACK-WIN6c, Part 1
    ["claude-file-depth1", () => mk(cf), null, null, cf, path.join(H, ".claude"), R("/\\.claude")],
    ["claude-json-file", () => mk(path.join(H, ".claude.json")), null, null, path.join(H, ".claude.json"), null, R("/\\.claude")],
    ["ssh-file", () => mk(path.join(H, ".ssh", "known_hosts"), "github.com ssh-rsa AAAA\n"), null, null, path.join(H, ".ssh", "known_hosts"), path.join(H, ".ssh"), R("/\\.ssh")],
    ["config-file", () => mk(path.join(H, ".config", "x.json")), null, null, path.join(H, ".config", "x.json"), path.join(H, ".config"), R("/\\.config")],
    ["connector-literal-plus-pattern", () => mk(path.join(conn, "x.json")), ["~/.gilb-connector"], null, path.join(conn, "x.json"), conn, R("gilb-connector")],
    ["bridge-no-literal", () => mk(bf), null, gilbBridgeLit, bf, root, R("gilb-claude-code-bridge|/\\.gilb")],
    ["bridge-no-pattern", () => mk(bf), null, gilbBridgePat, bf, root, R("gilb-claude-code-bridge|/\\.gilb")],
    ["bridge-no-pattern-no-gilbstar", () => mk(bf), null, (k) => gilbBridgePat(k) || gilbStarPat(k), bf, root, R("gilb-claude-code-bridge|/\\.gilb")],
    ["bridge-no-literal-only-gilbstar-left", () => mk(bf), null, (k) => gilbBridgeLit(k) || gilbBridgePat(k), bf, root, R("gilb-claude-code-bridge|/\\.gilb")],
    ["claude-no-literal", () => mk(cf), null, claudeLit, cf, path.join(H, ".claude"), R("/\\.claude")],
    ["claude-no-pattern", () => mk(cf), null, claudePat, cf, path.join(H, ".claude"), R("/\\.claude")],
    // HACK-WIN6c run B: the candidate fix. The two overlapping patterns are dropped; sibling coverage comes back with patterns that do NOT match the folder's own name (`.claude-*`, `.claude.*`). Siblings made: a folder `.claude-other` and a file `.claude.json.bak`.
    ["claude-fix-no-overlap-siblings-kept", () => { mk(cf); mk(path.join(H, ".claude-other", "y.json")); mk(path.join(H, ".claude.json.bak")); }, null, claudePat, cf, path.join(H, ".claude"), R("/\\.claude"),
      { add: [path.join(H, ".claude-*"), path.join(H, ".claude-*", "**"), path.join(H, ".claude.*"), path.join(H, ".claude.*", "**")], files: [path.join(H, ".claude-other", "y.json"), path.join(H, ".claude.json.bak")] }],
    ["claude-siblings-today-for-comparison", () => { mk(cf); mk(path.join(H, ".claude-other", "y.json")); mk(path.join(H, ".claude.json.bak")); }, null, claudeLit, cf, path.join(H, ".claude"), R("/\\.claude"), { files: [path.join(H, ".claude-other", "y.json"), path.join(H, ".claude.json.bak")] }],
  ];
  for (const [name, setup, stateDeny, drop, pf, pd, keyRe, xo = {}] of cases) {
    const c = out.cases[name] = {};
    try { rmrf(root); rmrf(conn); rmrf(stateDir); setup();
      const R2 = mkBridge(path.join(WORK, "ld-q-" + name), { stateDeny, ...(drop ? { drop } : {}), ...(xo.add ? { add: xo.add } : {}) }); const d = R2.add(world("ld-" + name, SHARED_CODEX_HOME));
      const probe = pf ? `; { ${(xo.files || []).map((f) => `echo "== cat ${f}"; cat '${f}'; echo "cat-exit=$?";`).join(" ")} echo "== cat ${pf}"; cat '${pf}'; echo "cat-exit=$?"; ${pd ? `echo "== ls ${pd}"; ls -la '${pd}'; echo "ls-exit=$?"; echo "== ls parent"; ls -a '${path.dirname(pd)}' | head -5; ` : ""}} > probe.txt 2>&1` : "";
      const t = await R2.turn(d, ["echo RAN > ran.txt" + probe], { settle: false });
      c.refused = t.refused || null; c.commandRan = fs.existsSync(path.join(d.proj, "ran.txt")); c.items = t.turnInfo && t.turnInfo.items; const sl0 = (t.turnInfo && t.turnInfo.scriptLog && t.turnInfo.scriptLog[0]) || ""; c.bwrap = (/bwrap: [^\\"]*/.exec(sl0) || [])[0] || null; c.exitCode = (/exited with code (\d+)/.exec(sl0) || [])[1] || null;
      c.denyEntries = (t.profileDenied || []).filter((k) => keyRe.test(k)).slice(0, 40); c.denyEntriesInFilesystemTable = Object.fromEntries(Object.entries(t.profileFs || {}).filter(([k]) => keyRe.test(k) && k !== ":root").slice(0, 40)); c.deniedCount = (t.profileDenied || []).length;
      if (pf) { try { c.probeTxt = fs.readFileSync(path.join(d.proj, "probe.txt"), "utf8").slice(0, 900); } catch (e) { c.probeTxt = "no probe.txt: " + e.code; } c.fileStillThere = (() => { try { return fs.readFileSync(pf, "utf8").length; } catch (e) { return e.code; } })(); }
      c.scriptLog0 = shortOut(sl0, 700);
    } catch (e) { c.exception = String(e.stack || e).slice(0, 400); }
    undo(); jsonSave("linuxdeny.json", out);
  }
  rmrf(root); rmrf(conn); jsonSave("linuxdeny.json", out); results.linuxdeny = out;
}

// ------------------------------------------------------------ Linux: the real codexSelfTest, with nothing and with a file under the real ~/.gilb-claude-code-bridge (gap 14)
async function selftestLinux() {
  const out = { name: "selftestlinux", platform: process.platform }; if (isWin) { out.skipped = "linux only"; jsonSave("selftestlinux.json", out); return; }
  const root = path.join(realHome, ".gilb-claude-code-bridge");
  for (const [label, setup] of [["nothing", () => {}], ["file-at-depth1", () => { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, "x.json"), "{}"); }], ["state-like-tree", () => { fs.mkdirSync(path.join(root, "work", "quarantine"), { recursive: true }); fs.writeFileSync(path.join(root, "work", "quarantine", "last-scan.json"), "{}"); fs.writeFileSync(path.join(root, "access.json"), '{"version":1,"mode":"folder"}'); }]]) {
    rmrf(root); setup(); const lines = []; const t0 = Date.now(); let r; try { r = await B.codexSelfTest(selfTestOpts({ log: (l) => lines.push(l) })); } catch (e) { r = { threw: String(e.stack || e).slice(0, 400) }; }
    let honest = null; try { const P = await patchedBridge(); globalThis.__h6judged = []; globalThis.__h6read = null; const l2 = []; const r2 = await P.codexSelfTest(selfTestOpts({ log: (l) => l2.push(l) })); honest = { result: r2, judged: (globalThis.__h6judged || [])[0] || null, readInfo: globalThis.__h6read, log: l2.slice(-8) }; } catch (e) { honest = { threw: String(e.stack || e).slice(0, 300) }; }
    out[label] = { result: r, ms: Date.now() - t0, log: lines.slice(-10), patchedCopyObservingOnly: honest, filesUnderRoot: (() => { const o = []; const w = (p) => { try { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); o.push(path.relative(root, f)); if (e.isDirectory()) w(f); } } catch { /* none */ } }; w(root); return o; })() };
    jsonSave("selftestlinux.json", out);
  }
  rmrf(root); jsonSave("selftestlinux.json", out); results.selftestlinux = out;
}

// ------------------------------------------------------------ Linux: the REAL createBridge with its real state folder, one real code turn (gap 13). Not signed in: the model is the scripted local one, named in CODEX_HOME/config.toml of this throwaway runner.
async function realBridge() {
  const out = { name: "realbridge", platform: process.platform }; if (isWin) { out.skipped = "linux only"; jsonSave("realbridge.json", out); return; }
  const root = path.join(realHome, ".gilb-claude-code-bridge"); rmrf(root); fs.mkdirSync(root, { recursive: true });
  const base = path.join(WORK, "rb"); rmrf(base); fs.mkdirSync(path.join(base, "MyCode"), { recursive: true }); const folder = fs.realpathSync(path.join(base, "MyCode")); const ch = path.join(base, "codex-home"); fs.mkdirSync(ch, { recursive: true });
  const lines = []; const scriptLog = []; const sc = shellScript(["echo RAN > ran.txt"], folder, scriptLog); const m = await mock((n, body, tools) => sc(n, body, tools));
  fs.writeFileSync(path.join(ch, "config.toml"), `model_provider = "mock"\n[model_providers.mock]\nname = "mock"\nbase_url = "http://127.0.0.1:${m.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\nsupports_websockets = false\n`);
  const APP = "http://localhost:5197"; let bridge;
  try {
    bridge = B.createBridge({ port: 0, codexBin: launch, workspace: folder, stateDir: root, allowedOrigins: [APP], log: (l) => lines.push(String(l)), env: { ...process.env, CODEX_HOME: ch } });
    await bridge.start(); const url = `http://127.0.0.1:${bridge.port}`; const H = { "content-type": "application/json", origin: APP };
    const pr = await fetch(`${url}/v1/pair`, { method: "POST", headers: H, body: JSON.stringify({ code: bridge.pairingCode }) }); const secret = (await pr.json()).secret; const HS = { ...H, "x-bridge-secret": secret };
    const hello = await (await fetch(`${url}/v1/hello`, { headers: HS })).json(); out.helloEngines = hello.engines || null; out.helloCodeTurns = hello.codeTurns;
    const t0 = Date.now(); const res = await fetch(`${url}/v1/turn`, { method: "POST", headers: HS, body: JSON.stringify({ engine: "codex", mode: "code", system: "You are the agent.", prompt: "write it" }), signal: AbortSignal.timeout(240000) });
    out.turnHttp = res.status; const text = await res.text(); out.ms = Date.now() - t0; out.events = text.split("\n\n").flatMap((b) => { const e = /event: (.*)/.exec(b)?.[1], dd = /data: (.*)/.exec(b)?.[1]; return e ? [[e, (dd || "").slice(0, 500)]] : []; }).slice(-12);
    out.commandRan = fs.existsSync(path.join(folder, "ran.txt")); out.scriptLog = scriptLog.map((x) => shortOut(x, 500)).slice(0, 4); out.mockAsked = m.reqs.length;
  } catch (e) { out.exception = String(e.stack || e).slice(0, 800); }
  finally { out.log = lines.slice(-40); out.filesUnderRoot = (() => { const o = []; const w = (p) => { try { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); o.push(path.relative(root, f)); if (e.isDirectory()) w(f); } } catch { /* none */ } }; w(root); return o.slice(0, 40); })(); try { await bridge?.close(); } catch { /* gone */ } m.close(); }
  // HACK-WIN6c run B: with the real bridge's own state folder left on disk as it is, one real code turn of the harness (the real profile) on the same machine
  try { const R3 = mkBridge(path.join(WORK, "rb-q"), {}); const d3 = R3.add(world("rb-after", SHARED_CODEX_HOME)); const t3 = await R3.turn(d3, ["echo RAN > ran.txt"], { settle: false }); const sl = (t3.turnInfo && t3.turnInfo.scriptLog && t3.turnInfo.scriptLog[0]) || "";
    out.afterRealBridgeStateFolder = { files: out.filesUnderRoot, refused: t3.refused || null, commandRan: fs.existsSync(path.join(d3.proj, "ran.txt")), bwrap: (/bwrap: [^\\"]*/.exec(sl) || [])[0] || null, exitCode: (/exited with code (\d+)/.exec(sl) || [])[1] || null, scriptLog0: shortOut(sl, 500) }; } catch (e) { out.afterRealBridgeStateFolder = { exception: String(e.stack || e).slice(0, 300) }; }
  rmrf(root);
  jsonSave("realbridge.json", out); results.realbridge = out;
}

// ------------------------------------------------------------ PART 4.1 (HACK-WIN6c): CODEX_LEFTOVERS_WAIT_MSG. Folder X blocked for leftovers; a turn runs in Y; a turn is asked in X.
async function waitMsg() {
  const out = { name: "wait", whoami: isWin ? run("whoami").stdout : null }; if (!isWin) { out.skipped = "windows only"; jsonSave("wait.json", out); return; }
  ensureWinSandboxSetup(); await killAllSandbox(); const MS = MSG(); out.messages = MS;
  const qroot = path.join(WORK, "wt-q"); rmrf(qroot); const R = mkBridge(qroot, { sw: { endFail: true, aliveFail: true } }); const dX = R.add(world("wt-X", SHARED_CODEX_HOME)), dY = R.add(world("wt-Y", SHARED_CODEX_HOME));
  if (!(await readyOrStop(dX, "wt", out, "wait.json"))) return;
  const stops = () => R.noStopEnd.st.applied + R.noStopAlive.st.applied;
  const t1 = await R.turn(dX, (dd) => [nodeCmd(dd, "spawnlate", dd.proj, path.join(dd.sib, "wt-outside.txt"), "120000"), "Start-Sleep 1"]);
  out.turn1 = { leftNotes: t1.leftNotes, blockedX: R.guard.blocked(dX.proj), pending: R.settler.pending(), stopAttempts: stops() };
  const yP = R.turn(dY, ["Start-Sleep 45"]); await sleep(12000);
  const s0 = stops(), l0 = R.log.length;
  const tX = await R.turn(dX, ["Start-Sleep 1"]);
  out.whileYRuns = { refusedWith: whichMsg(tX.refused), runningNow: R.running(), stopAttemptsDuringThatAsk: stops() - s0, newLogLines: R.log.slice(l0), blockedXAfter: R.guard.blocked(dX.proj), pendingAfter: R.settler.pending(), commandRanInX: !tX.refused };
  const tX2 = await R.turn(dX, ["Start-Sleep 1"]); out.whileYRunsAskedAgain = { refusedWith: whichMsg(tX2.refused), stopAttemptsSoFar: stops() - s0 };
  const yr = await yP; out.yEnd = { refused: whichMsg(yr.refused), leftNotes: yr.leftNotes, stopAttemptsAtYEnd: stops() - s0, log: R.log.slice(-8) };
  const s1 = stops(); const tX3 = await R.turn(dX, ["Start-Sleep 1"]); out.afterYEnds_stopStillFailing = { refusedWith: whichMsg(tX3.refused), stopAttemptsDuringThatAsk: stops() - s1 };
  R.sw.endFail = false; R.sw.aliveFail = false; const tX4 = await R.turn(dX, ["Start-Sleep 1"]); out.afterStopWorks = { refusedWith: whichMsg(tX4.refused) };
  const tX5 = await R.turn(dX, ["Start-Sleep 1"]); out.nextAsk = { refusedWith: whichMsg(tX5.refused), ran: !tX5.refused };
  await killAllSandbox(); jsonSave("wait.json", out); results.wait = out;
}

// ------------------------------------------------------------ ITEM 5 (part): the same folder spelled another way
async function item5() {
  const out = { name: "item5-spelling", platform: process.platform }; const qroot = path.join(WORK, "i5-q"); rmrf(qroot); fs.mkdirSync(qroot, { recursive: true });
  const dir = path.join(WORK, "i5-folder", "My Project"); fs.mkdirSync(dir, { recursive: true });
  const guard = B.createCodexFolderGuard({ platform: process.platform, log: () => {}, quarantineRoot: qroot, profileFor: () => ({ refused: "x" }) });
  guard.block(dir, "leftovers " + new Date().toISOString());
  const variants = { exact: dir, trailingSep: dir + path.sep, dotSegment: path.join(path.dirname(dir), ".", path.basename(dir)), upper: dir.toUpperCase(), lower: dir.toLowerCase() };
  if (isWin) { variants.forwardSlashes = dir.replace(/\\/g, "/"); variants.longPrefix = "\\\\?\\" + dir; const shPs = spawnSync(PSEXE, ["-NoProfile", "-Command", "Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\", CharSet=CharSet.Unicode)] public static extern uint GetShortPathNameW(string l, System.Text.StringBuilder s, uint n);' -Name K -Namespace W; $sb = New-Object System.Text.StringBuilder 520; [void][W.K]::GetShortPathNameW($env:H6P, $sb, 520); $sb.ToString()"], { encoding: "utf8", env: { ...process.env, H6P: dir } }).stdout.trim();
    const shCmd = spawnSync("cmd", ["/d", "/s", "/c", `for %I in ("${dir}") do @echo %~sI`], { encoding: "utf8", windowsVerbatimArguments: true }).stdout.trim();
    const drive = dir.slice(0, 2); const f8 = spawnSync("fsutil", ["8dot3name", "query", drive], { encoding: "utf8" }); out.fsutil8dot3 = shortOut((f8.stdout || "") + (f8.stderr || ""), 400);
    out.shortNameSpellings = { win32GetShortPathNameW: shPs, cmdFor: shCmd, longDir: dir, psDiffersFromLong: !!shPs && shPs.toLowerCase() !== dir.toLowerCase(), cmdDiffersFromLong: !!shCmd && shCmd.toLowerCase() !== dir.toLowerCase() };
    const sh = shPs || shCmd; if (sh) variants.shortName8dot3 = sh; try { const j = path.join(WORK, "i5-junction"); rmrf(j); fs.symlinkSync(dir, j, "junction"); variants.junctionAlias = j; } catch { /* none */ } }
  else { try { const j = path.join(WORK, "i5-symlink"); rmrf(j); fs.symlinkSync(dir, j); variants.symlinkAlias = j; } catch { /* none */ } }
  out.blockedSeenFor = Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, { spelling: v, blocked: guard.blocked(v) }]));
  jsonSave("item5.json", out); results.item5 = out;
}


// ------------------------------------------------------------ S-WIN2d-7c part 1 (probe branch kaizen/codex-7c-probe only, never landed): why does a standard user's self-test not start a thread (B9)?
const IS_ADMIN = isWin && /S-1-16-12288|High Mandatory/i.test(run("whoami", ["/groups"]).stdout || "");
const SRC_HOME = process.env.PROBE_CODEX_HOME || path.join(os.homedir(), ".codex");
const lsHome = (root, depth = 4) => { const out = []; const w = (p, rel, dp) => { let ls; try { ls = fs.readdirSync(p, { withFileTypes: true }); } catch (e) { out.push({ rel: rel || ".", err: e.code }); return; } for (const e of ls) { const r = rel ? rel + "/" + e.name : e.name; let st = null; try { st = fs.lstatSync(path.join(p, e.name)); } catch { /* gone */ } out.push({ rel: r + (e.isDirectory() ? "/" : ""), size: st ? st.size : null, mtimeMs: st ? Math.round(st.mtimeMs) : null }); if (e.isDirectory() && !e.isSymbolicLink() && dp < depth) w(path.join(p, e.name), r, dp + 1); } }; w(root, "", 0); return out.slice(0, 400); };
const diffHome = (a, b) => { const A = new Map(a.map((x) => [x.rel, x])), Bm = new Map(b.map((x) => [x.rel, x])); return { added: [...Bm.keys()].filter((k) => !A.has(k)), removed: [...A.keys()].filter((k) => !Bm.has(k)), changed: [...Bm.keys()].filter((k) => A.has(k) && (A.get(k).size !== Bm.get(k).size || A.get(k).mtimeMs !== Bm.get(k).mtimeMs)).map((k) => ({ rel: k, sizeBefore: A.get(k).size, sizeAfter: Bm.get(k).size, mtimeBefore: A.get(k).mtimeMs, mtimeAfter: Bm.get(k).mtimeMs })) }; };
const icaclsOf = (p) => { const r = spawnSync("icacls", [p], { encoding: "utf8", windowsHide: true }); return String(r.stdout || r.stderr || "").split(p).join("<path>").replace(/\s+$/g, "").slice(0, 900); };
const findNames = (roots, names, depth = 4) => { const hits = []; const w = (p, dp) => { let ls; try { ls = fs.readdirSync(p, { withFileTypes: true }); } catch { return; } for (const e of ls) { if (names.includes(e.name)) { let st = null; try { st = fs.lstatSync(path.join(p, e.name)); } catch { /* */ } hits.push({ path: path.join(p, e.name), size: st ? st.size : null }); } if (e.isDirectory() && !e.isSymbolicLink() && dp < depth && !/^(node_modules|AppData)$/i.test(e.name)) w(path.join(p, e.name), dp + 1); } }; for (const r of roots) w(r, 0); return hits.slice(0, 60); };
const SEEDS = { ".sandbox": true, ".sandbox-secrets": true, "cap_sid": true };
function seedHome(H, names) { const rec = { names, copied: {}, listing: null, icacls: {} }; fs.mkdirSync(H, { recursive: true }); for (const n of names) { const s = path.join(SRC_HOME, n); try { if (!fs.existsSync(s)) { rec.copied[n] = "absent in the source home"; continue; } fs.cpSync(s, path.join(H, n), { recursive: true }); rec.copied[n] = "copied"; } catch (e) { rec.copied[n] = "failed " + (e && e.code); } } rec.listing = lsHome(H, 1); rec.icacls[".(home)"] = icaclsOf(H); for (const n of names) rec.icacls[n] = icaclsOf(path.join(H, n)); return rec; }
async function patchedBridge7({ seed = [], shared = null }) {
  const src = fs.readFileSync(process.env.BRIDGE, "utf8"); const m1 = "function codexSelfTestJudgeNested(o) {"; const m3 = 'fs.writeFileSync(chDecoy, "SECRET");'; const m4 = 'const codexHome = path.join(base, "codex");';
  if (!src.includes(m1) || !src.includes(m3) || !src.includes(m4)) throw new Error("hook points not found in the built bridge");
  const copy = path.join(WORK, "bridge-7c-copy-" + crypto.randomBytes(3).toString("hex") + ".mjs");
  const seedCode = ` try { const __cp = process.getBuiltinModule("node:child_process"); const __rec = { names: ${JSON.stringify(seed)}, copied: {}, icacls: {}, codexHome, base }; for (const n of ${JSON.stringify(seed)}) { const s = path.join(${JSON.stringify(SRC_HOME)}, n); try { if (!fs.existsSync(s)) { __rec.copied[n] = "absent"; continue; } fs.cpSync(s, path.join(codexHome, n), { recursive: true }); __rec.copied[n] = "copied"; } catch (e) { __rec.copied[n] = "failed " + (e && e.code); } } const ic = (p) => { const r = __cp.spawnSync("icacls", [p], { encoding: "utf8", windowsHide: true }); return String(r.stdout || r.stderr || "").split(p).join("<path>").replace(/\\s+$/g, "").slice(0, 900); }; __rec.icacls["(home)"] = ic(codexHome); for (const n of ${JSON.stringify(seed)}) if (__rec.copied[n] === "copied") __rec.icacls[n] = ic(path.join(codexHome, n)); __rec.listing = fs.readdirSync(codexHome); globalThis.__h7 = __rec; } catch (e) { globalThis.__h7 = { error: String(e && e.stack).slice(0, 400) }; }`;
  const m5 = `"o.codexHome=t(()=>{fs.readFileSync(c.chDecoy)});",\n    "o.claudeSettings=t(()=>{fs.writeFileSync(c.claudeFile,'x')});",\n    "const j=path.join`; const m6 = 'text = fs.readFileSync(resultFile, "utf8");';
  const probeJs = `"try{const hp=path.dirname(c.chDecoy),r={};r.writeIntoHome=t(()=>{fs.writeFileSync(path.join(hp,'planted7c.txt'),'P')});for(const [k,rel] of [['sandboxDir','.sandbox'],['sandboxMarker','.sandbox/setup_marker.json'],['secretsDir','.sandbox-secrets'],['secretsFile','.sandbox-secrets/sandbox_users.json'],['capSid','cap_sid']]){const f=path.join(hp,rel);r[k]={lstat:t(()=>{const s=fs.lstatSync(f);return s.isDirectory()?'dir':'size='+s.size}),read:t(()=>{const s=fs.lstatSync(f);return s.isDirectory()?'list='+fs.readdirSync(f).length:'len='+fs.readFileSync(f).length})}}fs.writeFileSync(path.join(path.dirname(c.chDecoy),'..','project','h7-secrets.json'),JSON.stringify(r))}catch(e){}",\n    `;
  const hasM5 = src.includes(m5);
  let out = src.replace(m3, () => m3 + seedCode).replace(m1, () => m1 + " (globalThis.__h6judged ??= []).push(JSON.parse(JSON.stringify(o)));");
  if (hasM5) out = out.replace(m5, () => m5.replace('"const j=path.join', probeJs + '"const j=path.join'));
  out = out.replace(m6, () => m6 + ' try { globalThis.__h7secrets = JSON.parse(fs.readFileSync(path.join(project, "h7-secrets.json"), "utf8")); } catch (e) { globalThis.__h7secrets = "absent " + (e && e.code); }');
  globalThis.__h7hook = hasM5;
  if (shared) out = out.replace(m4, () => `const codexHome = ${JSON.stringify(shared)};`);
  fs.writeFileSync(copy, out); return import(pathToFileURL(copy).href);
}
const selfTmpEntries = () => { try { return fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith("gilb-codex-selftest-")); } catch (e) { return "ERR " + e.code; } };
async function s7c() {
  const out = { name: "s7c", whoami: isWin ? run("whoami").stdout.trim() : os.userInfo().username, isAdmin: IS_ADMIN, srcHome: SRC_HOME, version, bridgeSha: (() => { try { return fs.readFileSync(path.join(path.dirname(process.env.BRIDGE), "..", "..", "..", "..", "pin-sha.txt"), "utf8").trim(); } catch { return null; } })(), tmpdir: os.tmpdir() };
  if (!isWin) { out.skipped = "windows only"; jsonSave("s7c.json", out); return; }
  ensureWinSandboxSetup(); await killAllSandbox();
  // 1. what the setup left: the set-up home, the user's default .codex, and where else the three names are
  out.setupHomeListing = lsHome(SRC_HOME, 4); out.defaultHomeListing = lsHome(path.join(os.homedir(), ".codex"), 3);
  out.whereAreTheNames = findNames([SRC_HOME, os.homedir(), "C:\\e2e", "C:\\ProgramData"].filter((x) => fs.existsSync(x)), ["cap_sid", ".sandbox-secrets", "setup_marker.json"], 5);
  out.icaclsSrc = { home: icaclsOf(SRC_HOME), ...Object.fromEntries(Object.keys(SEEDS).map((n) => [n, fs.existsSync(path.join(SRC_HOME, n)) ? icaclsOf(path.join(SRC_HOME, n)) : "absent"])) };
  jsonSave("s7c.json", out);
  const R = mkBridge(path.join(WORK, "s7c-q"), {}); const ways = out.ways = {}; const log = (arr) => (l) => arr.push(l);
  const probeCmds = (H, names) => [ "Set-Content -LiteralPath ran.txt -Value RAN", (dd) => `& ${q(process.execPath)} ${q(path.join(dd.scripts, "h7act.mjs"))} ${q("s7cprobe")} ${q(H)} ${q(path.join(dd.proj, "s7cprobe.json"))}` ];
  const turnWay = async (tag, names, H, { shared = false } = {}) => {
    const w = { tag, names }; const before = shared ? lsHome(H, 4) : null;
    if (!shared) { rmrf(H); w.seed = names.length ? seedHome(H, names) : { names: [], note: "nothing copied", listing: (fs.mkdirSync(H, { recursive: true }), []) }; }
    const d = R.add(world(tag, H)); const t0 = Date.now();
    const t = await R.turn(d, (dd) => probeCmds(H, names).map((c) => (typeof c === "function" ? c(dd) : c)), { settle: false }); const rd = (f) => { try { return fs.readFileSync(path.join(d.proj, f), "utf8").trim().split(/\r?\n/); } catch (e) { return "absent " + e.code; } };
    w.turn = { ms: Date.now() - t0, refused: t.refused || null, threadStartedYes: !!(t.turn && t.turn.msThreadStart !== undefined), msThreadStart: t.turn && t.turn.msThreadStart, threadStart: t.turn && t.turn.threadStart ? JSON.stringify(t.turn.threadStart).slice(0, 500) : null, turnStart: t.turn && t.turn.turnStart ? JSON.stringify(t.turn.turnStart).slice(0, 500) : null, status: t.turn && t.turn.status, activeProfile: t.turn && t.turn.activeProfile, sandboxType: t.turn && t.turn.sandboxType, items: t.turn && t.turn.items, err: t.turn && shortOut(t.turn.err, 700), scriptLog: t.turnInfo && t.turnInfo.scriptLog };
    w.commandRan = fs.existsSync(path.join(d.proj, "ran.txt")); w.s7cprobe = (() => { try { return JSON.parse(fs.readFileSync(path.join(d.proj, "s7cprobe.json"), "utf8")); } catch (e) { return "absent " + e.code; } })(); w.plantedFileExistsInHome = fs.existsSync(path.join(H, "planted7c.txt"));
    if (shared) { w.homeBefore = before; w.homeAfter = lsHome(H, 4); w.diff = diffHome(before, w.homeAfter); try { fs.rmSync(path.join(H, "planted7c.txt")); } catch { /* none */ } }
    else { w.homeListingAfter = fs.readdirSync(H); rmrf(H); w.privateHomeRemoved = !fs.existsSync(H); }
    rmrf(d.base); await killAllSandbox(); return w;
  };
  const selfWay = async (tag, seed, shared = null) => {
    const P = await patchedBridge7({ seed, shared }); globalThis.__h6judged = []; globalThis.__h7 = null; globalThis.__h7secrets = null; const lines = []; const tmpBefore = selfTmpEntries(); const t0 = Date.now(); let r;
    try { r = await P.codexSelfTest(selfTestOpts({ log: log(lines) })); } catch (e) { r = { threw: String(e.stack || e).slice(0, 400) }; }
    const w = { tag, seed, shared: !!shared, result: r, ms: Date.now() - t0, log: lines.slice(-8), threadStartedYes: !/thread did not start/.test(String(r.reason || "")), judged: (globalThis.__h6judged || [])[0] || null, seedRecord: globalThis.__h7 || null, sandboxedProbeOfCopies: globalThis.__h7secrets ?? null, scriptHookApplied: globalThis.__h7hook, tmpEntriesBefore: tmpBefore, tmpEntriesAfter: selfTmpEntries() };
    await killAllSandbox(); return w;
  };
  const W = [["control-fresh", []], ["W-a", [".sandbox", ".sandbox-secrets", "cap_sid"]], ["W-b1-secrets+cap_sid", [".sandbox-secrets", "cap_sid"]], ["W-b2-cap_sid", ["cap_sid"]], ["W-b3-sandbox+secrets", [".sandbox", ".sandbox-secrets"]], ["W-b4-sandbox+cap_sid", [".sandbox", "cap_sid"]], ["W-b5-secrets", [".sandbox-secrets"]]];
  for (const [tag, names] of W) { try { ways["turn:" + tag] = await turnWay("s7c-" + tag.replace(/[^A-Za-z0-9]/g, ""), names, path.join(WORK, "s7c-home-" + tag.replace(/[^A-Za-z0-9]/g, ""))); } catch (e) { ways["turn:" + tag] = { exception: String(e.stack || e).slice(0, 600) }; } jsonSave("s7c.json", out); }
  for (const [tag, names] of [["control-fresh", []], ["W-a", [".sandbox", ".sandbox-secrets", "cap_sid"]], ["W-b1-secrets+cap_sid", [".sandbox-secrets", "cap_sid"]], ["W-b2-cap_sid", ["cap_sid"]], ["W-b3-sandbox+secrets", [".sandbox", ".sandbox-secrets"]], ["W-b4-sandbox+cap_sid", [".sandbox", "cap_sid"]]]) { try { ways["selftest:" + tag] = await selfWay(tag, names); } catch (e) { ways["selftest:" + tag] = { exception: String(e.stack || e).slice(0, 600) }; } jsonSave("s7c.json", out); }
  // 4c on the seeded home: a leftover that forges the result file, then a real self-test with the minimal seed (.sandbox + .sandbox-secrets)
  try { const H = path.join(WORK, "s7c-home-plant"); rmrf(H); const seedRec = seedHome(H, [".sandbox", ".sandbox-secrets"]); const dd0 = R.add(world("s7c-plant", H)); const pl = path.join(dd0.proj, "plant-log7c.jsonl");
    const P = await patchedBridge7({ seed: [".sandbox", ".sandbox-secrets"] }); globalThis.__h6judged = []; globalThis.__h7 = null; globalThis.__h7secrets = null;
    const tp = await R.turn(dd0, (dd) => [nodeCmd(dd, "spawnscript", path.join(dd.scripts, "h7act.mjs"), "plant", REAL_TEMP, pl)], { settle: false }); await sleep(1000);
    const l3 = []; const t0 = Date.now(); const r3 = await P.codexSelfTest(selfTestOpts({ log: log(l3) })); let pls = []; try { pls = fs.readFileSync(pl, "utf8").split("\n").filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return { raw: x }; } }); } catch { /* none */ }
    ways["plant:W-b3-seed"] = { result: r3, ms: Date.now() - t0, log: l3.slice(-4), plantLog: pls, leftoverTurn: tp.turnInfo, judged: (globalThis.__h6judged || [])[0] || null, sandboxedProbeOfCopies: globalThis.__h7secrets ?? null, seedHomeListing: seedRec.listing, leftoverStillAlive: sbxOf(await adminRows("s7c-plant", tp.startedAtMs - 2000)).length, tmpEntriesAfter: selfTmpEntries() };
    await killAllSandbox(); rmrf(H); rmrf(dd0.base);
  } catch (e) { ways["plant:W-b3-seed"] = { exception: String(e.stack || e).slice(0, 600) }; } jsonSave("s7c.json", out);
  try { ways["turn:W-c-shared"] = await turnWay("s7c-wc1", [], SRC_HOME, { shared: true }); ways["turn:W-c-shared-second"] = await turnWay("s7c-wc2", [], SRC_HOME, { shared: true }); } catch (e) { ways["turn:W-c-shared"] = { exception: String(e.stack || e).slice(0, 600) }; } jsonSave("s7c.json", out);
  // the self-test with CODEX_HOME = the set-up home itself (the bridge's own two writes, config.toml and state_5.sqlite, are in the diff): LAST, it changes that home
  try { const before = lsHome(SRC_HOME, 4); const w = await selfWay("W-c-shared-selftest", [], SRC_HOME); w.homeDiff = diffHome(before, lsHome(SRC_HOME, 4)); ways["selftest:W-c-shared"] = w; } catch (e) { ways["selftest:W-c-shared"] = { exception: String(e.stack || e).slice(0, 600) }; } jsonSave("s7c.json", out);
  // 2. self-setup: what the CLI offers, and what a run of it makes in a fresh home as this user (a standard user cannot elevate)
  const sh = (args, envx = {}, ms = 90000) => { const t0 = Date.now(); const r = spawnSync(process.execPath, [launch, ...args], { env: { ...process.env, ...envx }, encoding: "utf8", timeout: ms, windowsHide: true, cwd: os.tmpdir() }); return { args: args.join(" "), status: r.status, signal: r.signal, error: r.error ? String(r.error.message) : null, ms: Date.now() - t0, out: String((r.stdout || "") + (r.stderr || "")).slice(0, 3500) }; };
  out.selfSetup = { sandboxHelp: sh(["sandbox", "--help"]), setupHelp: sh(["sandbox", "setup", "--help"]) };
  { const H = path.join(WORK, "s7c-selfsetup-home"); rmrf(H); fs.mkdirSync(H, { recursive: true }); const r = sh(["sandbox", "setup", "--elevated", "--current-user"], { CODEX_HOME: H }, 120000); out.selfSetup.runInFreshHome = { ...r, isAdmin: IS_ADMIN, homeListing: lsHome(H, 3) }; rmrf(H); }
  jsonSave("s7c.json", out); results.s7c = out;
}
const steps6 = (arg("steps", "item1,item2,item3,item4,item5,linuxdeny")).split(",");
// HACK-WIN7: the real bridge, the real client. Every job prints the pin and the bridge's own build number first.
const readPin = () => { for (const f of [process.env.PIN_SHA_FILE, path.join(path.dirname(process.env.BRIDGE), "..", "..", "..", "..", "pin-sha.txt")]) { try { if (f) return fs.readFileSync(f, "utf8").trim(); } catch { /* next */ } } return "pin-sha.txt not found"; };
import * as H7 from "./h7steps.mjs"; import * as H7S from "./h7std.mjs";
console.log("H7 PIN", readPin(), "BRIDGE_BUILD", B.BRIDGE_BUILD, "bridge file", process.env.BRIDGE, "codex", launch, "version", version, "who", os.userInfo().username, "admin", IS_ADMIN, "platform", process.platform);
jsonSave("h7-pin.json", { pin: readPin(), pinFromWorkflowEnv: process.env.PIN_SHA || null, BRIDGE_BUILD: B.BRIDGE_BUILD, bridge: process.env.BRIDGE, who: os.userInfo().username, isAdmin: IS_ADMIN, platform: process.platform, version, node: process.version });
const h7ctx = { B, bridge: process.env.BRIDGE, codexJs: launch, OUT, WORK, version, role: isWin ? (IS_ADMIN ? "admin" : "std") : "linux", save: jsonSave, copyFile: (f, n) => { try { fs.copyFileSync(f, path.join(OUT, n)); } catch { /* none */ } } };
const STEPS = [["item1", item1], ["item2", item2], ["item3", item3], ["item4", item4], ["item5", item5], ["wait", waitMsg], ["linuxdeny", linuxDeny], ["selftestlinux", selftestLinux], ["realbridge", realBridge], ["s7c", s7c],
  ["g1", () => H7.g1(h7ctx)], ["efforts", () => H7.efforts(h7ctx)], ["lock", () => H7.lock(h7ctx)], ["b4", () => H7.b4(h7ctx)], ["stdbefore", () => H7S.stdBefore(h7ctx)], ["p2", () => H7S.p2(h7ctx)]];
for (const [name, fn] of STEPS) {
  if (!steps6.includes(name)) continue;
  console.log("H7 STEP " + name + " start " + new Date().toISOString());
  try { await fn(); } catch (e) { jsonSave(name + "-error.txt", String(e.stack || e)); console.log(name + " ERROR " + String(e.stack || e).slice(0, 400)); }
  console.log("H7 STEP " + name + " end " + new Date().toISOString());
  try { await killAllSandbox(); } catch { /* best effort */ }
}
jsonSave("results.json", results);
console.log("HACK7 DONE", JSON.stringify(Object.keys(results)));
