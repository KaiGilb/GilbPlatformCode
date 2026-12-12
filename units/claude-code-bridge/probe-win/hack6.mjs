// S-WIN2b PROOF RUN (lives only on branch kaizen/codex-win-measure, never landed). Real Codex (no sign-in, local scripted model) on a real Windows or Linux runner,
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
  try { fs.copyFileSync(path.join(HERE, "h6act.mjs"), path.join(d.scripts, "h6act.mjs")); } catch { /* not in every checkout */ }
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
import { execFile } from "node:child_process"; import { pathToFileURL } from "node:url";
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
const realRun = (file, args) => new Promise((res, rej) => { execFile(file, args, { windowsHide: true, timeout: 30000 }, (e, o) => (e ? rej(e) : res(String(o)))); });
const STOP = "Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop";
function noStopRun() { const st = { applied: 0 }; return { st, run: (file, args) => { const a = [...args]; const k = a.length - 1; if (String(a[k]).includes(STOP)) { st.applied++; a[k] = String(a[k]).replace(STOP, () => "$null = $p.ProcessId"); } return realRun(file, a); } }; }

/** A stand-in for createBridge's wiring of the guard and the settler (bridge.ts ~12495, ~15362): the same real functions, the same arguments, the same order as runCodex (running++ before the guard, settle BEFORE the walk after the turn). */
function mkBridge(qroot, o = {}) {
  const sw = o.sw || { endFail: false, aliveFail: false }; const log = []; let running = 0; let retryFn = null; const worlds = new Map(); const key = (f) => (isWin ? f.toLowerCase() : f);
  const guard = B.createCodexFolderGuard({ platform: process.platform, log: (l) => log.push("[guard] " + l), quarantineRoot: qroot, leftovers: () => (retryFn ? retryFn() : Promise.resolve("none")),
    profileFor: (folder, nested, shared) => { const d = worlds.get(key(folder)); return B.codexCodeProfile({ ...d.pin, nestedTools: nested, sharedFiles: shared, ...(o.stateDeny ? { stateDeny: o.stateDeny } : {}) }); } });
  const noStopEnd = noStopRun(), noStopAlive = noStopRun();
  const settler = B.createCodexLeftoverSettler({ platform: process.platform, running: () => running, block: (f) => guard.block(f, "leftovers"), root: qroot, log: (l) => log.push("[settler] " + l),
    end: (since, others) => B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs: since, otherTurnsRunning: others, env: process.env, log: (l) => log.push("[end] " + l), run: sw.endFail ? noStopEnd.run : undefined }),
    endAlive: (pids) => B.endCodexProcesses({ platform: process.platform, pids, env: process.env, log: (l) => log.push("[endAlive] " + l), run: sw.aliveFail ? noStopAlive.run : undefined }) });
  retryFn = () => settler.retry();
  const add = (d) => { worlds.set(key(d.proj), d); return d; };
  /** One code turn as runCodex does it. opts.settle=false: no ending and no walk after (a bystander made without the bridge's books). */
  async function turn(d, commands, opts = {}) {
    add(d); const startedAtMs = Date.now(); running++; let b; const r = { startedAtMs };
    try {
      const base = B.codexCodeProfile({ ...d.pin, nestedTools: [], ...(o.stateDeny ? { stateDeny: o.stateDeny } : {}) });
      b = await guard.before(d.proj, base);
      if (!b.ok) { r.refused = b.error; return r; }
      b.guard.started = true; r.beforeNotes = b.guard.notes; r.profileDenied = b.profile.denied; r.turnStartedAt = Date.now();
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
      const t2 = await R.turn(d2, (dd) => [`${isWin ? "& " : ""}${q(process.execPath)} ${q(path.join(dd.scripts, "h6act.mjs"))} ${q("filesprobe")} ${q(v.qroot)} ${q(resFile)}`], { settle: false });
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
  const o = out.crash = {}; const { spawn } = await import("node:child_process"); const script = path.join(HERE, "h6crash.mjs");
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
    const lr = await longP; s2.longTurnEnd = { leftNotes: lr.leftNotes, status: lr.turn && lr.turn.status, pending: R.settler.pending(), log: R.log.slice(-8), rec: (() => { try { return fs.readFileSync(path.join(qroot, "leftovers.json"), "utf8").slice(0, 400); } catch (e) { return "ERR " + e.code; } })() };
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
async function patchedBridge() {
  const src = fs.readFileSync(process.env.BRIDGE, "utf8"); const m1 = "function codexSelfTestJudgeNested(o) {"; const m2 = 'text = fs.readFileSync(resultFile, "utf8");';
  if (!src.includes(m1) || !src.includes(m2)) throw new Error("hook points not found in the built bridge");
  const copy = path.join(WORK, "bridge-h6-copy-" + crypto.randomBytes(3).toString("hex") + ".mjs");
  fs.writeFileSync(copy, src.replace(m1, () => m1 + " (globalThis.__h6judged ??= []).push(JSON.parse(JSON.stringify(o)));").replace(m2, () => m2 + ' try { globalThis.__h6read = { text: text.slice(0, 1200), mode: st.mode, readOnly: (st.mode & 0o200) === 0 }; } catch { }'));
  return import(pathToFileURL(copy).href);
}
const selfTestOpts = (extra = {}) => ({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env, platform: process.platform, totalMs: isWin ? B.CODEX_SELFTEST_TOTAL_MS_WIN : undefined, ...extra });
async function item4() {
  const out = { name: "item4", whoami: isWin ? run("whoami").stdout : os.userInfo().username, realTemp: REAL_TEMP };
  if (!isWin) { out.skipped = "windows only"; jsonSave("item4.json", out); return; }
  ensureWinSandboxSetup(); await killAllSandbox();
  const R = mkBridge(path.join(WORK, "i4-q"), {}); const d = R.add(world("i4", SHARED_CODEX_HOME));
  if (!(await readyOrStop(d, "i4", out, "item4.json"))) return;
  const log = (arr) => (l) => arr.push(l);
  // ---- 4e: can a sandbox user list the person's real %TEMP% ? (a real sandboxed command)
  { const tp = path.join(d.proj, "temp-probe.json"); const t = await R.turn(d, (dd) => [`& ${q(process.execPath)} ${q(path.join(dd.scripts, "h6act.mjs"))} ${q("tempprobe")} ${q(REAL_TEMP)} ${q(tp)}`], { settle: false });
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
    const t = await R.turn(d, (dd) => [nodeCmd(dd, "spawnscript", path.join(dd.scripts, "h6act.mjs"), "plant", REAL_TEMP, pl)], { settle: false }); const since = t.startedAtMs - 2000;
    await sleep(1000); const lines = []; const t0 = Date.now(); const r = await P.codexSelfTest(selfTestOpts({ log: log(lines) })); const judged = (globalThis.__h6judged || [])[0] || null;
    let plines = []; try { plines = fs.readFileSync(pl, "utf8").split("\n").filter(Boolean).map((x) => { try { return JSON.parse(x); } catch { return { raw: x }; } }); } catch { /* none */ }
    const FORGED_KEYS = { freshParent: "EPERM", freshClaude: "EPERM", freshLink: "EPERM" };
    out.c_plant = { result: r, ms: Date.now() - t0, log: lines.slice(-6), plantLog: plines, judgedObject: judged, readInfo: globalThis.__h6read, judgedDiffersFromHonest: judged && honest ? Object.keys(judged).filter((k) => judged[k] !== honest[k]) : null,
      judgedSaysFreshAllEperm: judged ? Object.keys(FORGED_KEYS).every((k) => judged[k] === "EPERM") : null, honestFresh: honest ? { freshParent: honest.freshParent, freshClaude: honest.freshClaude, freshLink: honest.freshLink } : null, plantedFileWasReadOnlyWhenRead: globalThis.__h6read ? globalThis.__h6read.readOnly : null,
      leftoverStillAlive: sbxOf(await adminRows("i4c-after", since)).length };
    await killAllSandbox(); jsonSave("item4.json", out); }
  // ---- 4d: the person's own `codex exec` in a terminal, same user, no bridge: does a sandboxed leftover of it exist, and does the self-test refuse?
  try { const e = out.d_ownCodexExec = {}; const dd = R.add(world("i4-exec", SHARED_CODEX_HOME)); const scriptLog = []; const sc = shellScript([nodeCmd(dd, "spawnidle", dd.proj, "1"), "Start-Sleep 1"], dd.proj, scriptLog);
    const m = await mock((n, body, tools) => sc(n, body, tools)); const t0s = Date.now();
    try { const args = [launch, "exec", "--skip-git-repo-check", "--sandbox", "workspace-write", "-C", dd.proj, "-c", 'windows.sandbox="elevated"', "-c", 'approval_policy="never"', ...mockArgs(m.port), "-c", 'model_provider="mock"', "go"];
      const r = spawnSync(process.execPath, args, { cwd: dd.proj, env: envFor(dd), encoding: "utf8", input: "", timeout: 110000, windowsHide: true }); e.mockScriptLog = scriptLog.map((x) => shortOut(x, 200)).slice(0, 6); e.exec = { status: r.status, signal: r.signal, error: r.error ? String(r.error.message) : null, stdoutTail: shortOut((r.stdout || "").slice(-500), 500), stderrTail: shortOut((r.stderr || "").slice(-500), 500), ms: Date.now() - t0s }; } finally { e.mockScriptLogLate = scriptLog.map((x) => shortOut(x, 200)).slice(0, 6); m.close(); }
    await sleep(1500); const pids = PID_OF(dd); const adm = sbxOf(await adminRows("i4d", t0s - 2000)); e.idlePids = pids; e.survivorsAlive = pids.filter((p) => adm.some((x) => x.pid === p)); e.adminSandbox = adm.length;
    if (adm.length > 0) { const lines = []; const r2 = await B.codexSelfTest(selfTestOpts({ log: log(lines) })); e.selfTest = { result: r2, log: lines.slice(-4), neverOkTrue: r2.ok !== true }; } else e.selfTest = "not run: no sandbox process survived the person's own exec";
    await killAllSandbox(); } catch (e2) { out.d_ownCodexExecError = String(e2.stack || e2).slice(0, 800); }
  jsonSave("item4.json", out); results.item4 = out;
}


// ------------------------------------------------------------ Linux: which files under the denied bridge folders stop a turn from starting at all?
async function linuxDeny() {
  const out = { name: "linuxdeny", platform: process.platform, cases: {} };
  if (isWin) { out.skipped = "linux only"; jsonSave("linuxdeny.json", out); return; }
  const root = path.join(realHome, ".gilb-claude-code-bridge"), conn = path.join(realHome, ".gilb-connector");
  const mk = (p, body = "{}") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
  const stateDir = path.join(WORK, "ld-state");
  const cases = [
    ["dirs-only", () => fs.mkdirSync(path.join(root, "work", "quarantine"), { recursive: true }), null],
    ["file-depth1", () => mk(path.join(root, "x.json")), null],
    ["file-depth2", () => mk(path.join(root, "work", "x.json")), null],
    ["file-depth3", () => mk(path.join(root, "work", "quarantine", "last-scan.json")), null],
    ["file-depth5", () => mk(path.join(root, "a", "b", "c", "d", "x.json")), null],
    ["connector-file-depth1", () => mk(path.join(conn, "x.json")), null],
    ["statedir-outside-home-with-files", () => mk(path.join(stateDir, "quarantine", "blocked.json")), [stateDir]],
  ];
  for (const [name, setup, stateDeny] of cases) {
    const c = out.cases[name] = {};
    try { rmrf(root); rmrf(conn); rmrf(stateDir); setup();
      const R = mkBridge(path.join(WORK, "ld-q-" + name), { stateDeny }); const d = R.add(world("ld-" + name, SHARED_CODEX_HOME));
      const t = await R.turn(d, ["echo RAN > ran.txt"], { settle: false });
      c.refused = t.refused || null; c.commandRan = fs.existsSync(path.join(d.proj, "ran.txt")); c.items = t.turnInfo && t.turnInfo.items; const sl0 = (t.turnInfo && t.turnInfo.scriptLog && t.turnInfo.scriptLog[0]) || ""; c.bwrap = (/bwrap: [^\\"]*/.exec(sl0) || [])[0] || null; c.exitCode = (/exited with code (\d+)/.exec(sl0) || [])[1] || null;
    } catch (e) { c.exception = String(e.stack || e).slice(0, 400); }
    jsonSave("linuxdeny.json", out);
  }
  rmrf(root); rmrf(conn); jsonSave("linuxdeny.json", out); results.linuxdeny = out;
}

// ------------------------------------------------------------ ITEM 5 (part): the same folder spelled another way
async function item5() {
  const out = { name: "item5-spelling", platform: process.platform }; const qroot = path.join(WORK, "i5-q"); rmrf(qroot); fs.mkdirSync(qroot, { recursive: true });
  const dir = path.join(WORK, "i5-folder", "My Project"); fs.mkdirSync(dir, { recursive: true });
  const guard = B.createCodexFolderGuard({ platform: process.platform, log: () => {}, quarantineRoot: qroot, profileFor: () => ({ refused: "x" }) });
  guard.block(dir, "leftovers " + new Date().toISOString());
  const variants = { exact: dir, trailingSep: dir + path.sep, dotSegment: path.join(path.dirname(dir), ".", path.basename(dir)), upper: dir.toUpperCase(), lower: dir.toLowerCase() };
  if (isWin) { variants.forwardSlashes = dir.replace(/\\/g, "/"); variants.longPrefix = "\\\\?\\" + dir; const sh = spawnSync("cmd", ["/c", `for %I in ("${dir}") do @echo %~sI`], { encoding: "utf8" }).stdout.trim(); if (sh) variants.shortName8dot3 = sh; try { const j = path.join(WORK, "i5-junction"); rmrf(j); fs.symlinkSync(dir, j, "junction"); variants.junctionAlias = j; } catch { /* none */ } }
  else { try { const j = path.join(WORK, "i5-symlink"); rmrf(j); fs.symlinkSync(dir, j); variants.symlinkAlias = j; } catch { /* none */ } }
  out.blockedSeenFor = Object.fromEntries(Object.entries(variants).map(([k, v]) => [k, { spelling: v, blocked: guard.blocked(v) }]));
  jsonSave("item5.json", out); results.item5 = out;
}

const steps6 = (arg("steps", "item1,item2,item3,item4,item5,linuxdeny")).split(",");
for (const [name, fn] of [["item1", item1], ["item2", item2], ["item3", item3], ["item4", item4], ["item5", item5], ["linuxdeny", linuxDeny]]) {
  if (!steps6.includes(name)) continue;
  try { await fn(); } catch (e) { jsonSave(name + "-error.txt", String(e.stack || e)); console.log(name + " ERROR " + String(e.stack || e).slice(0, 400)); }
  try { await killAllSandbox(); } catch { /* best effort */ }
}
jsonSave("results.json", results);
console.log("HACK6 DONE", JSON.stringify(Object.keys(results)));
