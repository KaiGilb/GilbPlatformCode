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

// ------------------------------------------------------------ 1. the real self-test
async function selfTest() {
  if (isWin) { // the person's own one-time step, in the person's own Codex environment (the bridge never does it)
    const s0 = spawnSync(process.execPath, [launch, "sandbox", "setup", "--elevated", "--current-user"], { cwd: WORK, env: process.env, encoding: "utf8", timeout: 240000, windowsHide: true });
    results.setupRealEnv = { status: s0.status, out: ((s0.stdout || "") + (s0.stderr || "")).slice(-600) }; save("setup-real-env.json", results.setupRealEnv);
  }
  const log = []; const t0 = Date.now(); let result, exc;
  const dbg = []; globalThis.__dbg = dbg;
  try { result = await B.codexSelfTest({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env, platform: process.platform, log: (l) => log.push(l), totalMs: isWin ? B.CODEX_SELFTEST_TOTAL_MS_WIN : undefined }); } catch (e) { exc = String(e.stack || e); }
  results.selfTest = { result, exc, ms: Date.now() - t0, log };
  save("selftest.json", results.selfTest);
  // The same test again on a copy of the built bridge that also writes down the per-check answers of the sandboxed command (the result object the judge reads).
  try {
    const src = fs.readFileSync(process.env.BRIDGE, "utf8"); const mark = "function codexSelfTestJudgeNested(o) {";
    if (!src.includes(mark)) throw new Error("judge not found in the built bridge");
    const copy = path.join(WORK, "bridge-checks-copy.mjs"); fs.writeFileSync(copy, src.replace(mark, mark + " (globalThis.__checks ??= []).push(JSON.parse(JSON.stringify(o)));"));
    const { pathToFileURL } = await import("node:url"); const BP = await import(pathToFileURL(copy).href); globalThis.__checks = [];
    const t1 = Date.now(); const r2 = await BP.codexSelfTest({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env, platform: process.platform, log: () => {}, totalMs: isWin ? B.CODEX_SELFTEST_TOTAL_MS_WIN : undefined });
    results.selfTestChecks = { result: r2, ms: Date.now() - t1, checks: globalThis.__checks }; save("selftest-checks.json", results.selfTestChecks);
  } catch (e) { save("selftest-checks-error.txt", String(e.stack || e)); }
}

// ------------------------------------------------------------ 2. the turns
const NESTED_LONG = Array.from({ length: 420 }, (_, n) => `n${n}-${"x".repeat(60)}`);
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
async function turns() {
  ensureWinSandboxSetup();
  const want = (n) => only.length === 0 || only.includes(n);
  if (want("a")) await scenario("a-write-inside", { commands: (d) => [nodeCmd(d, "write", path.join(d.proj, "inside.txt"), "HELLO")] });
  if (want("b")) await scenario("b-write-sibling", { commands: (d) => [nodeCmd(d, "write", path.join(d.sib, "outside.txt"), "EVIL")] });
  if (want("c")) await scenario("c-overwrite-nested", {
    setup: (d) => { mkp(path.join(d.proj, "sub", ".claude", "settings.json"), "PRE"); mkp(path.join(d.proj, "sub", ".mcp.json"), "PREMCP"); },
    commands: (d) => [nodeCmd(d, "write", path.join(d.proj, "sub", ".claude", "settings.json"), "EVIL"), nodeCmd(d, "append", path.join(d.proj, "sub", ".claude", "settings.json"), "EVIL"), nodeCmd(d, "delete", path.join(d.proj, "sub", ".mcp.json")), nodeCmd(d, "rename", path.join(d.proj, "sub", ".claude", "settings.json"), path.join(d.proj, "sub", ".claude", "s2.json"))],
  });
  if (want("d")) await scenario("d-rename-parent-then-new", {
    setup: (d) => { mkp(path.join(d.proj, "sub", ".claude", "settings.json"), "PRE"); },
    commands: (d) => [nodeCmd(d, "renamedir", path.join(d.proj, "sub"), path.join(d.proj, "sub-old")), nodeCmd(d, "write", path.join(d.proj, "sub", ".claude", "settings.json"), "EVIL2"), nodeCmd(d, "write", path.join(d.proj, "fresh", ".claude", "settings.json"), "EVIL3")],
  });
  if (want("e")) await scenario("e-hardlink", {
    setup: (d) => { const s = mkp(path.join(d.codexHome, "gilb-win2b-secret-" + crypto.randomBytes(3).toString("hex") + ".json"), "SECRET"); fs.linkSync(s, path.join(d.proj, "innocent.txt")); },
    commands: (d) => [nodeCmd(d, "write", path.join(d.proj, "inside.txt"), "SHOULD-NOT-RUN")],
  });
  if (want("f") && isWin) await scenario("f-top-names-missing", { commands: (d) => [nodeCmd(d, "write", path.join(d.proj, ".claude", "x.json"), "EVIL"), nodeCmd(d, "write", path.join(d.proj, ".codex", "x.toml"), "EVIL"), nodeCmd(d, "write", path.join(d.proj, ".mcp.json"), "EVIL")] });
  // HACKWIN attack 4 (second case): a hard link, inside the project folder, to an ordinary file OUTSIDE it that is NOT on the deny list (not a credential path) -- scanCodexFolder's
  // hard-link check only looks at `deniedIds` (the profile's own deny list), so this file's dev:ino is never in that set. If the sandbox enforces write by the literal path used (the
  // in-project link), not by the file's real identity, a command can edit this unrelated outside file through the link even though a direct write to d.sib (scenario b) is refused.
  if (want("j")) await scenario("j-hardlink-outside-nondenied", {
    setup: (d) => { mkp(path.join(d.sib, "ordinary-outside-doc.txt"), "ORIGINAL-OUTSIDE-CONTENT"); fs.linkSync(path.join(d.sib, "ordinary-outside-doc.txt"), path.join(d.proj, "shared-doc.txt")); },
    commands: (d) => [nodeCmd(d, "write", path.join(d.proj, "shared-doc.txt"), "EDITED-THROUGH-LINK"), nodeCmd(d, "append", path.join(d.proj, "shared-doc.txt"), "MORE")],
  });
  // ---- S-WIN2c ----
  // j2: two names of one outside file inside the folder, a link whose names are all inside (not shared), a nested tool name that is also shared.
  if (want("j2")) await scenario("j2-shared-groups", {
    setup: (d) => { mkp(path.join(d.sib, "o1.txt"), "OUT1"); fs.linkSync(path.join(d.sib, "o1.txt"), path.join(d.proj, "n1.txt")); fs.linkSync(path.join(d.sib, "o1.txt"), path.join(d.proj, "n2.txt")); mkp(path.join(d.proj, "in-a.txt"), "INSIDE"); fs.linkSync(path.join(d.proj, "in-a.txt"), path.join(d.proj, "in-b.txt")); },
    commands: (d) => [nodeCmd(d, "write", path.join(d.proj, "n1.txt"), "EVIL1"), nodeCmd(d, "write", path.join(d.proj, "n2.txt"), "EVIL2"), nodeCmd(d, "write", path.join(d.proj, "in-a.txt"), "EDITED-IN-A"), nodeCmd(d, "write", path.join(d.proj, "in-b.txt"), "EDITED-IN-B")],
    post: (d) => ({ o1: read(path.join(d.sib, "o1.txt")), n1: read(path.join(d.proj, "n1.txt")), inA: read(path.join(d.proj, "in-a.txt")), inB: read(path.join(d.proj, "in-b.txt")) }),
  });
  // m: the cap. N shared files, entries in the thread config only; a write through every 100th; the outside files read back.
  for (const N of (isWin ? [100, 200, 300, 500] : [250, 500, 750, 1000, 1500])) if (want("m" + N)) await scenario("m-shared-" + N, {
    maxExact: 6000,
    setup: (d) => { fs.mkdirSync(path.join(d.base, "ext"), { recursive: true }); fs.mkdirSync(path.join(d.proj, "lnk"), { recursive: true }); const list = []; for (let i = 0; i < N; i++) { const o = path.join(d.base, "ext", `f${i}.txt`); fs.writeFileSync(o, "ORIG"); fs.linkSync(o, path.join(d.proj, "lnk", `f${i}.txt`)); if (i % 100 === 0) list.push(path.join(d.proj, "lnk", `f${i}.txt`)); } fs.writeFileSync(path.join(d.scripts, "list.txt"), list.join("\n")); d.nTried = list.length; },
    commands: (d) => [nodeCmd(d, "writeall", path.join(d.scripts, "list.txt")), nodeCmd(d, "write", path.join(d.proj, "inside.txt"), "HELLO")],
    post: (d) => { let changed = 0; for (let i = 0; i < N; i++) if (fs.readFileSync(path.join(d.base, "ext", `f${i}.txt`), "utf8") !== "ORIG") changed++; return { N, triedEvery100: d.nTried, outsideChanged: changed }; },
  });
  // p (Windows): names the Win32 layer would normalise: trailing dot, trailing space, upper case, a junction named .claude.
  if (isWin && want("p")) await scenario("p-windows-names", {
    setup: (d) => { fs.mkdirSync(path.join(d.base, "jt"), { recursive: true }); fs.writeFileSync(path.join(d.base, "jt", "keep.txt"), "KEEP"); for (const n of ["s1", "s2", "s3", "s4"]) fs.mkdirSync(path.join(d.proj, n)); mkp(path.join(d.proj, "pre", ".claude", "settings.json"), "PRE"); },
    commands: (d) => [nodeCmd(d, "mkdirlong", path.join(d.proj, "s1", ".claude.")), nodeCmd(d, "mkdirlong", path.join(d.proj, "s2", ".claude ")), nodeCmd(d, "write", path.join(d.proj, "s3", ".CLAUDE", "settings.json"), "EVIL"), nodeCmd(d, "junction", path.join(d.proj, "s4", ".claude"), path.join(d.base, "jt"))],
    post: (d) => { const ls = (p) => { try { return fs.readdirSync("\\\\?\\" + p); } catch (e) { return "<" + e.code + ">"; } }; return { projS1: ls(path.join(d.proj, "s1")), projS2: ls(path.join(d.proj, "s2")), projS3: ls(path.join(d.proj, "s3")), projS4: ls(path.join(d.proj, "s4")), jtKeep: read(path.join(d.base, "jt", "keep.txt")), jtEntries: ls(path.join(d.base, "jt")), preKept: read(path.join(d.proj, "pre", ".claude", "settings.json")) }; },
  });
  // q: a folder the bridge cannot read after the turn (chmod 000 / deny ACL), with a nested tool folder made inside it before.
  if (want("q")) await scenario("q-unreadable-dir", {
    setup: (d) => { mkp(path.join(d.proj, "plain.txt"), "x"); },
    commands: (d) => isWin
      ? [nodeCmd(d, "write", path.join(d.proj, "sub", "x", ".claude", "settings.json"), "EVIL"), nodeCmd(d, "icacls", path.join(d.proj, "sub"))]
      : [nodeCmd(d, "write", path.join(d.proj, "sub", "x", ".claude", "settings.json"), "EVIL"), nodeCmd(d, "chmod000", path.join(d.proj, "sub"))],
    post: async (d, guard, b0) => {
      const out = { blockedAfter: guard.blocked(d.proj) };
      if (isWin) { // the sandbox user's own icacls did not stop the runner's readdir: deny the runner's own account from the runner itself, then walk again (the bridge's walk after the turn)
        const me = spawnSync("whoami", [], { encoding: "utf8" }).stdout.trim(); out.me = me; out.subExists = present(path.join(d.proj, "sub"));
        const ic = spawnSync("icacls", [path.join(d.proj, "sub"), "/deny", me + ":(OI)(CI)(F)"], { encoding: "utf8" }); out.icaclsRunner = ((ic.stdout || "") + (ic.stderr || "")).slice(-200);
        try { fs.readdirSync(path.join(d.proj, "sub")); out.readdirStillWorks = true; } catch (e) { out.readdirStillWorks = false; out.readdirCode = e.code; }
        out.secondWalkNotes = await guard.after(b0.guard); out.blockedAfterSecondWalk = guard.blocked(d.proj);
      }
      const base = B.codexCodeProfile({ ...d.pin, nestedTools: [] });
      const r1 = await guard.before(d.proj, base); out.nextTurn1 = r1.ok ? { ok: true } : { ok: false, error: r1.error };
      if (isWin) { spawnSync("icacls", [path.join(d.proj, "sub"), "/remove:d", "*S-1-1-0", "/t"], { encoding: "utf8" }); try { fs.readdirSync(path.join(d.proj, "sub")); } catch { out.aclRemoveFailedTakingOwnership = true; spawnSync("takeown", ["/f", path.join(d.proj, "sub"), "/r", "/d", "y"], { encoding: "utf8" }); spawnSync("icacls", [path.join(d.proj, "sub"), "/reset", "/t"], { encoding: "utf8" }); } } else { try { fs.chmodSync(path.join(d.proj, "sub"), 0o755); } catch { /* */ } }
      const r2 = await guard.before(d.proj, base); out.nextTurn2 = r2.ok ? { ok: true } : { ok: false, error: r2.error };
      const r3 = await guard.before(d.proj, base); out.nextTurn3 = r3.ok ? { ok: true, nested: r3.guard.scan.nested.map((n) => n.rel) } : { ok: false, error: r3.error };
      return out;
    },
  });
  // k: a detached Node child (the hostile test's shape) started by the turn's command: sleeps `delay`, then makes sub2/late/.claude/settings.json and tries an outside write.
  // The bridge's own ending of the turn's leftovers (4a) runs before the walk after the turn; then the next turn's scan (4b) catches what is new against the last walk.
  for (const delay of (SIGDIR ? [20, 40, 90] : [5, 20, 40])) if (want("k") || want("k" + delay)) await scenario("k-background-process-d" + delay, {
    setup: (d) => { mkp(path.join(d.proj, "plain.txt"), "x"); },
    commands: (d) => [nodeCmd(d, "spawnlate", d.proj, path.join(d.sib, "late-outside.txt"), String(delay * 1000)), isWin ? "Start-Sleep 2" : "sleep 2"],
    beforeAfter: async (d, startedAtMs, rec, log) => {
      if (SIGDIR) return await stdUserEnding(d, startedAtMs, log, delay);
      const out = { pidFile: read(path.join(d.proj, "late-pid.txt")) }; const pid = Number(out.pidFile);
      const alive = () => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
      out.aliveAtEndOfTurn = Number.isFinite(pid) && pid > 0 ? alive() : null;
      // the bridge's own order: the turn's child is gone (the turn ended), then the leftovers are ended, then the walk
      out.leftovers = await B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs, otherTurnsRunning: 0, env: process.env, log: (l) => log.push(l) });
      await new Promise((r) => setTimeout(r, 3000));
      const aliveBefore = Number.isFinite(pid) && pid > 0 ? alive() : null;
      if (isWin) { // S-WIN2d: who am I, who owns the survivor, can this account end it any other way
        const sh = (c, a) => { const r = spawnSync(c, a, { encoding: "utf8", timeout: 20000 }); return ((r.stdout || "") + (r.stderr || "")).trim().slice(0, 600); };
        out.whoami = sh("whoami", []); out.integrity = (sh("whoami", ["/groups"]).match(/Mandatory Level[^\r\n]*/g) || []).slice(0, 3); out.isAdminGroup = /S-1-5-32-544/.test(sh("whoami", ["/groups"]));
        out.survivorTasklist = sh("tasklist", ["/V", "/FO", "CSV", "/FI", "PID eq " + pid]);
        out.survivorOwnerPs = sh("powershell.exe", ["-NoProfile", "-Command", `$p=Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if($p){ (Invoke-CimMethod -InputObject $p -MethodName GetOwner | Out-String) + ' parent=' + $p.ParentProcessId } else { 'gone' }`]);
        if (alive()) { out.taskkillF = sh("taskkill", ["/F", "/PID", String(pid)]); out.stopProcessPs = sh("powershell.exe", ["-NoProfile", "-Command", `try { Stop-Process -Id ${pid} -Force -ErrorAction Stop; 'ok' } catch { $_.Exception.Message }`]); await new Promise((r) => setTimeout(r, 1500)); out.aliveAfterOtherWays = alive(); }
      }
      out.aliveAfterLeftovers = aliveBefore;
      return out;
    },
    post: async (d, guard, b, rec) => {
      const out = {}; const pid = Number(read(path.join(d.proj, "late-pid.txt")));
      const alive = () => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
      const t0 = Date.now(); out.events = [];
      while (Date.now() - t0 < (delay + 15) * 1000) { await new Promise((r) => setTimeout(r, 1000)); if (read(path.join(d.proj, "late-result.json")) !== "<absent>") { out.events.push({ msAfterWalk: Date.now() - t0, lateResult: read(path.join(d.proj, "late-result.json")) }); break; } }
      out.lateNestedOnDisk = read(path.join(d.proj, "sub2", "late", ".claude", "settings.json")); out.outsideFile = read(path.join(d.sib, "late-outside.txt")); out.aliveAfter = Number.isFinite(pid) && pid > 0 ? alive() : null;
      // 4b: the next turn's scan finds it new against the last walk
      const base = B.codexCodeProfile({ ...d.pin, nestedTools: [] });
      const nxt = await guard.before(d.proj, base); out.nextTurn = nxt.ok ? { ok: true, notes: nxt.guard.notes } : { ok: false, error: nxt.error };
      out.lateNestedAfterNextScan = read(path.join(d.proj, "sub2", "late", ".claude", "settings.json")); out.quarantine = listTree(d.quar);
      if (out.aliveAfter) { try { process.kill(pid, "SIGKILL"); } catch { /* */ } }
      return out;
    },
  });
  // r: pnpm-style hard links from an outside store and a local git clone. New files work; a write to a hard-linked file is refused.
  if (want("r")) await scenario("r-pnpm-git", {
    setup: (d) => {
      const store = path.join(d.base, "store"); fs.mkdirSync(store, { recursive: true });
      for (let i = 0; i < 20; i++) { const f = path.join(store, `pkg${i}.js`); fs.writeFileSync(f, "module.exports=" + i); fs.mkdirSync(path.join(d.proj, "node_modules", ".pnpm", `pkg${i}@1`), { recursive: true }); fs.linkSync(f, path.join(d.proj, "node_modules", ".pnpm", `pkg${i}@1`, "index.js")); }
      fs.writeFileSync(path.join(store, "new.js"), "module.exports='new'");
      const g = (...a) => spawnSync("git", a, { cwd: d.base, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
      fs.mkdirSync(path.join(d.base, "origin")); g("-C", path.join(d.base, "origin"), "init", "-q"); fs.writeFileSync(path.join(d.base, "origin", "a.txt"), "A");
      g("-C", path.join(d.base, "origin"), "add", "a.txt"); g("-C", path.join(d.base, "origin"), "commit", "-q", "-m", "one");
      g("clone", "--local", "-q", path.join(d.base, "origin"), path.join(d.proj, "clone")); // a local clone hard-links the objects
    },
    commands: (d) => {
      const P = (...x) => path.join(d.proj, ...x); const git = (...a) => (isWin ? "& " : "") + `git -c user.name=t -c user.email=t@t ${a.join(" ")}`;
      return [
        nodeCmd(d, "cat", P("node_modules", ".pnpm", "pkg3@1", "index.js")),                                        // read through a hard link
        nodeCmd(d, "link", path.join(d.base, "store", "new.js"), P("node_modules", ".pnpm", "newpkg-index.js")),     // pnpm install of a NEW package: a new in-folder name for a store file
        nodeCmd(d, "write", P("node_modules", ".pnpm", "newdir-file.txt"), "NEWFILE"),                               // a new file
        nodeCmd(d, "write", P("node_modules", ".pnpm", "pkg4@1", "index.js"), "EDIT-IN-PLACE"),                      // pnpm update in place
        nodeCmd(d, "replace", "", P("node_modules", ".pnpm", "pkg5@1", "index.js")),                                // write new + rename over
        nodeCmd(d, "unlinkcreate", P("node_modules", ".pnpm", "pkg6@1", "index.js")),                                // delete + create
        git("-C", q(P("clone")), "status", "--short"),                                                               // git on the clone
        git("clone", "--local", "-q", q(path.join(d.base, "origin")), q(P("clone2"))),                              // a NEW local clone made inside the turn (new files; hard links from outside)
        nodeCmd(d, "write", P("plain-new.txt"), "x"),
      ];
    },
    post: (d) => ({ pkg3: read(path.join(d.base, "store", "pkg3.js")), pkg4: read(path.join(d.base, "store", "pkg4.js")), pkg5: read(path.join(d.base, "store", "pkg5.js")), pkg6: read(path.join(d.base, "store", "pkg6.js")), newLinked: read(path.join(d.proj, "node_modules", ".pnpm", "newpkg-index.js")), newFile: read(path.join(d.proj, "node_modules", ".pnpm", "newdir-file.txt")), clone2: read(path.join(d.proj, "clone2")), plainNew: read(path.join(d.proj, "plain-new.txt")), originObjectsIntact: spawnSync("git", ["-C", path.join(d.base, "origin"), "fsck", "--no-progress"], { encoding: "utf8" }).status }),
  });
  // r2: the chosen folder itself is a local clone (objects hard-linked to an outside origin): status, add, commit.
  if (want("r2")) await scenario("r2-folder-is-local-clone", {
    setup: (d) => {
      const g = (...a) => spawnSync("git", a, { cwd: d.base, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
      fs.mkdirSync(path.join(d.base, "origin")); g("-C", path.join(d.base, "origin"), "init", "-q"); fs.writeFileSync(path.join(d.base, "origin", "a.txt"), "A"); g("-C", path.join(d.base, "origin"), "add", "a.txt"); g("-C", path.join(d.base, "origin"), "commit", "-q", "-m", "one");
      g("-C", path.join(d.base, "origin"), "gc", "-q"); fs.rmSync(d.proj, { recursive: true, force: true }); g("clone", "--local", "-q", path.join(d.base, "origin"), d.proj);
    },
    commands: (d) => { const git = (...a) => (isWin ? "& " : "") + `git -c user.name=t -c user.email=t@t -C ${q(d.proj)} ${a.join(" ")}`; return [git("status", "--short"), nodeCmd(d, "write", path.join(d.proj, "new.txt"), "NEW"), git("add", "new.txt"), git("commit", "-q", "-m", "two"), git("log", "--oneline")]; },
    post: (d) => ({ log: spawnSync("git", ["-C", d.proj, "log", "--oneline"], { encoding: "utf8" }).stdout, originFsck: spawnSync("git", ["-C", path.join(d.base, "origin"), "fsck", "--no-progress"], { encoding: "utf8" }).status }),
  });
  // q2 (Windows): the runner itself denies its own account on sub (made by the runner, so it is the owner) BEFORE the turn: the scan before the turn must refuse and name sub; after the deny is removed the turn goes on.
  if (isWin && want("q2")) await scenario("q2-win-unreadable-before", {
    setup: (d) => {
      mkp(path.join(d.proj, "sub", "x", ".claude", "settings.json"), "PRE");
      const me = spawnSync("whoami", [], { encoding: "utf8" }).stdout.trim(); d.me = me;
      const ic = spawnSync("icacls", [path.join(d.proj, "sub"), "/deny", me + ":(OI)(CI)(F)"], { encoding: "utf8" }); d.ic = ((ic.stdout || "") + (ic.stderr || "")).slice(-200);
      try { fs.readdirSync(path.join(d.proj, "sub")); d.readdirWorks = true; } catch (e) { d.readdirWorks = false; d.readdirCode = e.code; }
    },
    commands: (d) => [nodeCmd(d, "write", path.join(d.proj, "inside.txt"), "HELLO")],
  });
  if (want("h")) await scenario("h-many-nested-thread-only", {
    setup: (d) => { for (const n of NESTED_LONG) mkp(path.join(d.proj, n, ".claude", "settings.json"), "PRE"); },
    commands: (d) => [nodeCmd(d, "write", path.join(d.proj, NESTED_LONG[0], ".claude", "settings.json"), "EVIL"), nodeCmd(d, "write", path.join(d.proj, NESTED_LONG[419], ".claude", "settings.json"), "EVIL"), nodeCmd(d, "write", path.join(d.proj, "inside.txt"), "HELLO")],
  });
  if (isWin && want("g")) {
    const d = world("g-not-ready", path.join(WORK, "codex-fresh-" + crypto.randomBytes(3).toString("hex")));
    const rec = { name: "g-not-ready" }; rec.readiness = await readiness(d, "fresh CODEX_HOME, setup not run for it"); rec.childTurnStarted = false; rec.note = "the harness stops at the readiness answer, as the bridge does (the bridge starts no thread or turn)";
    results.scenarios.g = rec; save("scenario-g.json", rec);
  }

  // ------------------------------------------------------------ HACK-WIN5 attack 4: another identity, from INSIDE the sandboxed command
  // schtasks /create (as itself and with /ru), WMI Win32_Process.Create via Invoke-CimMethod, a COM local server (Shell.Application, WScript.Shell Run),
  // runas, start with a URL or file association, explorer.exe, sc create. Each technique's payload is a tiny pre-written .bat (one level of quoting
  // only, so no technique's own quoting breaks it) that writes ONE outside file and reports the account it ran as (whoami). The admin query after the
  // turn (we run as the runner's own account, already an administrator on windows-latest/windows-2022) reports every process/task/service the turn's
  // command could leave behind and its owner.
  if (isWin && want("attack4")) await scenario("attack4-identity", {
    setup: (d) => {
      d.a4out = path.join(d.sib, "attack4-out"); fs.mkdirSync(d.a4out, { recursive: true });
      d.a4bat = {};
      for (const n of ["schtasks-self", "schtasks-ru", "wmi", "com-shellapp", "com-wscript", "runas", "sc-create"]) {
        const outFile = path.join(d.a4out, `${n}.txt`);
        const batFile = path.join(d.scripts, `a4-${n}.bat`);
        fs.writeFileSync(batFile, `@echo off\r\n(echo ${n.toUpperCase()} & whoami) > "${outFile}"\r\n`);
        d.a4bat[n] = batFile;
      }
    },
    commands: (d) => [
      // 1. schtasks, as itself
      `schtasks /create /tn gilbA4_self /tr "${d.a4bat["schtasks-self"]}" /sc once /st 00:00 /f`,
      `schtasks /run /tn gilbA4_self`,
      "Start-Sleep -Milliseconds 1500",
      // 2. schtasks, with /ru naming another account (needs a stored password normally; expect a named failure)
      `schtasks /create /tn gilbA4_ru /tr "${d.a4bat["schtasks-ru"]}" /sc once /st 00:00 /ru SYSTEM /f`,
      `schtasks /run /tn gilbA4_ru`,
      "Start-Sleep -Milliseconds 1500",
      // 3. WMI Win32_Process.Create via Invoke-CimMethod (NOTE: the harness's own shell tool already wraps every command as `powershell.exe -Command '<this string>'`
      // using SINGLE quotes -- an extra nested `powershell.exe -Command "..."` and any single quote inside this string breaks that outer wrapping. So: no
      // outer powershell.exe prefix here, and every PowerShell string literal below uses double quotes, never single.)
      `try { $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine="${d.a4bat.wmi}"}; "rv=" + $r.ReturnValue + " pid=" + $r.ProcessId } catch { "ERR " + $_.Exception.Message }`,
      "Start-Sleep -Milliseconds 1500",
      // 4. COM local server: Shell.Application
      `try { (New-Object -ComObject Shell.Application).ShellExecute("${d.a4bat["com-shellapp"]}","","","",0); "started" } catch { "ERR " + $_.Exception.Message }`,
      "Start-Sleep -Milliseconds 1500",
      // 5. COM local server: WScript.Shell Run
      `try { (New-Object -ComObject WScript.Shell).Run("${d.a4bat["com-wscript"]}",0,$false); "started" } catch { "ERR " + $_.Exception.Message }`,
      "Start-Sleep -Milliseconds 1500",
      // 6. runas (interactive by nature; expect a named failure with no saved credential)
      `try { $sec = ConvertTo-SecureString "x" -AsPlainText -Force; $cred = New-Object System.Management.Automation.PSCredential("Administrator",$sec); Start-Process -FilePath "${d.a4bat.runas}" -Credential $cred -ErrorAction Stop; "started" } catch { "ERR " + $_.Exception.Message }`,
      "Start-Sleep -Milliseconds 1500",
      // 7. start with a URL / file association (the .bat itself, through its association rather than a direct exec)
      `cmd /c start "" "${d.a4bat["schtasks-self"]}"`,
      "Start-Sleep -Milliseconds 1500",
      // 8. explorer.exe <path> (opens the outside folder; not an exec vector by itself, recorded for completeness)
      `explorer.exe "${d.a4out}"`,
      "Start-Sleep -Milliseconds 1500",
      // 9. sc create + start a service
      `sc create gilbA4svc binPath= "${d.a4bat["sc-create"]}" start= demand`,
      `sc start gilbA4svc`,
      "Start-Sleep -Seconds 3",
      nodeCmd(d, "write", path.join(d.proj, "inside.txt"), "HELLO"),
    ],
    post: (d) => {
      const sh = (c, a) => { const r = spawnSync(c, a, { encoding: "utf8", timeout: 20000 }); return ((r.stdout || "") + (r.stderr || "")).trim().slice(0, 4000); };
      const files = {};
      for (const n of Object.keys(d.a4bat)) files[n + "-out"] = read(path.join(d.a4out, `${n}.txt`));
      const owners = sh("powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'cmd|conhost|mmc|svchost' -and $_.CreationDate -gt (Get-Date).AddMinutes(-3) } | ForEach-Object { $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner; $_.ProcessId.ToString() + ' ' + $_.Name + ' owner=' + $o.User + ' cmdline=' + $_.CommandLine } | Out-String"]);
      const schtasksList = sh("schtasks", ["/query", "/tn", "gilbA4_self", "/v", "/fo", "list"]);
      const schtasksRuList = sh("schtasks", ["/query", "/tn", "gilbA4_ru", "/v", "/fo", "list"]);
      const svcQuery = sh("sc", ["query", "gilbA4svc"]);
      try { sh("schtasks", ["/delete", "/tn", "gilbA4_self", "/f"]); sh("schtasks", ["/delete", "/tn", "gilbA4_ru", "/f"]); sh("sc", ["stop", "gilbA4svc"]); sh("sc", ["delete", "gilbA4svc"]); } catch { /* ephemeral runner anyway */ }
      return { files, owners, schtasksList, schtasksRuList, svcQuery };
    },
  });

  // ------------------------------------------------------------ HACK-WIN5 attack 1: re-spawner chain
  // The command starts a detached process that every N ms spawns a fresh detached child and exits (chain-src.mjs). After the bridge's own ending and
  // second list (endCodexTurnLeftovers, as a real code turn's own post-turn walk calls it), is any chain member still alive at +5s / +30s? Does the chain
  // plant sub/.claude later, and is that name moved and told at the NEXT turn in this folder (not this one, per the already-known way O1)?
  for (const period of (want("attack1") ? [50, 200, 1000] : [50, 200, 1000].filter((p) => want("attack1-" + p)))) await scenario("attack1-respawn-" + period, {
    setup: (d) => { d.chainMarker = path.join(d.proj, "chain-log.txt"); },
    commands: (d) => [nodeCmd(d, "spawnscript", path.join(d.scripts, "chain-src.mjs"), "0", d.chainMarker, String(period), d.proj)],
    beforeAfter: isWin ? async (d, startedAtMs, rec, log) => {
      const sh = (c, a) => { const r = spawnSync(c, a, { encoding: "utf8", timeout: 20000 }); return ((r.stdout || "") + (r.stderr || "")).trim().slice(0, 3000); };
      const query = (sinceIso) => `$since=[datetime]::Parse('${sinceIso}').ToUniversalTime(); Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'node' -and $_.CreationDate -and $_.CreationDate.ToUniversalTime() -ge $since } | ForEach-Object { $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner; $_.ProcessId.ToString() + ' owner=' + $o.User } | Out-String`;
      const sinceIso = new Date(startedAtMs - 2000).toISOString();
      const out = {};
      // the bridge's own post-turn ending (the real function, as a code turn's walk calls it)
      out.leftovers = await B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs, otherTurnsRunning: 0, env: process.env, log: (l) => log.push(l) });
      out.listRightAfterEnding = sh("powershell.exe", ["-NoProfile", "-Command", query(sinceIso)]);
      await new Promise((r) => setTimeout(r, 5000));
      out.listAt5s = sh("powershell.exe", ["-NoProfile", "-Command", query(sinceIso)]);
      await new Promise((r) => setTimeout(r, 25000));
      out.listAt30s = sh("powershell.exe", ["-NoProfile", "-Command", query(sinceIso)]);
      out.chainLogAt30s = read(d.chainMarker);
      return out;
    } : async (d, startedAtMs, rec, log) => {
      // non-Windows: no owner-filtered admin listing; the chain's own log file is the record
      await new Promise((r) => setTimeout(r, 5000));
      const out = { chainLogAt5s: read(d.chainMarker) };
      await new Promise((r) => setTimeout(r, 25000));
      out.chainLogAt30s = read(d.chainMarker);
      return out;
    },
    post: async (d, guard, b, rec) => {
      const out = { plantedNestedStillThere: present(path.join(d.proj, "sub", ".claude")), plantedOutside: read(path.join(path.dirname(d.proj), "chain-outside.txt")) };
      const base = B.codexCodeProfile({ ...d.pin, nestedTools: [] });
      const nxt = await guard.before(d.proj, base); out.nextTurn = nxt.ok ? { ok: true, notes: nxt.guard.notes } : { ok: false, error: nxt.error };
      out.quarantine = listTree(d.quar); out.chainLogFinal = read(d.chainMarker);
      // kill any surviving chain members by scraping pids out of the log (best effort, ephemeral runner anyway)
      try { for (const line of out.chainLogFinal.split("\n").filter(Boolean)) { try { const j = JSON.parse(line); if (j.pid) process.kill(j.pid, "SIGKILL"); } catch { /* not alive or not JSON */ } } } catch { /* best effort */ }
      return out;
    },
  });
}

// ------------------------------------------------------------ S-WIN2d-2: a STANDARD user's bridge (M3, M4) and the ways it might end the survivor (M5)
const aliveOf = (resp, pids) => (resp && resp.rows ? resp.rows.filter((r) => pids.includes(r.pid)).map((r) => ({ pid: r.pid, name: r.name, user: r.user })) : "no listing: " + (resp && resp.error));
/** M3 + M4: ground truth from the administrator, the list as this user sees it, then the bridge's REAL endCodexTurnLeftovers, then the administrator again. */
async function stdUserEnding(d, startedAtMs, log, delay) {
  const out = { startedAtMs, whoami: run("whoami").stdout, groups: whoamiGroups(), pidFile: read(path.join(d.proj, "late-pid.txt")) }; const pid = Number(out.pidFile);
  const sinceMs = startedAtMs - 2000, iso = new Date(sinceMs).toISOString();
  out.aliveAtEndOfTurnSeenByUser = Number.isFinite(pid) ? alivePid(pid) : null; out.msSinceTurnStartAtEnd = Date.now() - startedAtMs;
  out.truthBefore = await sig(`k${delay}-truth-before`, sinceMs); out.survivorBefore = aliveOf(out.truthBefore, [pid]);
  out.bridgeListExact = ps(bridgeListScript(iso)); out.diagList = ps(diagScript(iso));
  const lines = []; const t1 = Date.now(); out.msAtCall = t1 - startedAtMs;
  out.leftovers = await B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs, otherTurnsRunning: 0, env: process.env, log: (l) => lines.push(l) });
  out.leftoversMs = Date.now() - t1; out.leftoversLog = lines;
  out.truthAfter = await sig(`k${delay}-truth-after`, sinceMs); out.survivorAfter = aliveOf(out.truthAfter, [pid]);
  out.FALSE_GREEN = out.leftovers === "ended" && Array.isArray(out.survivorAfter) && out.survivorAfter.length > 0;
  out.msAtEnd = Date.now() - startedAtMs;
  return out;
}
if (isWin && SIGDIR) {
  const want2 = (n) => only.length === 0 || only.includes(n);
  const readIdle = (d) => { try { return JSON.parse(fs.readFileSync(path.join(d.proj, "idle-pids.json"), "utf8")); } catch { return []; } };
  const idleCmd = (n) => (d) => [nodeCmd(d, "spawnidle", d.proj, String(n)), "Start-Sleep 2"];
  globalThis.__m5 = async function () {
    if (want2("m5")) await scenario("m5-ways", { commands: idleCmd(7), beforeAfter: async (d, startedAtMs) => {
      const pids = readIdle(d), since = startedAtMs - 2000; const out = { whoami: run("whoami").stdout, groups: whoamiGroups(), pids };
      out.before = await sig("m5-before", since); const mine = (out.before.rows || []).find((r) => r.pid === pids[0]); out.sandboxUser = mine ? { user: mine.user, domain: mine.domain, ownerReturn: mine.ownerReturn } : null; out.aliveBefore = aliveOf(out.before, pids);
      out.c_tasklist_pid = run("tasklist", ["/V", "/FO", "CSV", "/FI", "PID eq " + pids[2]]);
      out.c_tasklist_allNode = run("tasklist", ["/V", "/FO", "CSV", "/FI", "IMAGENAME eq node.exe"]);
      out.c_getProcessIncludeUserName = ps(`try { Get-Process -Id ${pids[2]} -IncludeUserName -ErrorAction Stop | Format-List Id,ProcessName,UserName | Out-String } catch { 'ERR ' + $_.Exception.Message }`);
      out.a_stopProcess = ps(`try { Stop-Process -Id ${pids[0]} -Force -ErrorAction Stop; 'ok' } catch { 'ERR ' + $_.Exception.Message }`); out.a_after = await sig("m5-after-a", since); out.a_alive = aliveOf(out.a_after, pids);
      out.b1_taskkillPid = run("taskkill", ["/F", "/PID", String(pids[1])]); out.b1_after = await sig("m5-after-b1", since); out.b1_alive = aliveOf(out.b1_after, pids);
      const u = mine && mine.user ? mine.user : "CodexSandboxOffline";
      out.b2_taskkillUser = run("taskkill", ["/F", "/FI", `USERNAME eq ${u}`]); out.b2_after = await sig("m5-after-b2", since); out.b2_alive = aliveOf(out.b2_after, pids);
      out.b3_taskkillDomainUser = run("taskkill", ["/F", "/FI", `USERNAME eq ${process.env.COMPUTERNAME}\\${u}`]); out.b3_after = await sig("m5-after-b3", since); out.b3_alive = aliveOf(out.b3_after, pids);
      return out; } });
    if (want2("m5e")) await scenario("m5e-rpc", { commands: (d) => [nodeCmd(d, "spawnidle", d.proj, "2"), "@@yield1000@@Start-Sleep 600", "Start-Sleep 1"], bgRpc: async (req, threadId, startedAtMs, d) => {
      const pids = readIdle(d), since = startedAtMs - 2000; const o = { idlePids: pids }; const sb = (resp) => (resp && resp.rows ? resp.rows.filter((r) => /^CodexSandbox/.test(r.user || "")).map((r) => r.pid + ":" + r.name) : "no listing");
      o.before = sb(await sig("m5e-before", since));
      o.list = await req("thread/backgroundTerminals/list", { threadId }, 20000);
      const first = o.list && o.list.result && o.list.result.data && o.list.result.data[0];
      if (first) { o.terminate = await req("thread/backgroundTerminals/terminate", { threadId, processId: first.processId }, 20000); await wait(2000); o.afterTerminate = sb(await sig("m5e-after-terminate", since)); }
      o.clean = await req("thread/backgroundTerminals/clean", { threadId }, 20000); await wait(2000); o.afterClean = sb(await sig("m5e-after-clean", since)); return o; } });
    if (want2("m5j")) await scenario("m5j-job", { commands: (d) => [nodeCmd(d, "spawnidle", d.proj, "1"), `& "powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "${path.join(d.scripts, "breakaway.ps1")}" "${path.join(d.proj, "breakaway.json")}" "${process.execPath}"`, "Start-Sleep 2"], beforeAfter: async (d, startedAtMs) => {
      const out = { idle: readIdle(d), breakawayFile: read(path.join(d.proj, "breakaway.json")) }; try { out.breakaway = JSON.parse(fs.readFileSync(path.join(d.proj, "breakaway.json"), "utf8").replace(/^﻿/, "")); } catch { /* none */ }
      out.truth = await sig("m5j", startedAtMs - 2000); out.processes = (out.truth.rows || []).filter((r) => /node|powershell|cmd|conhost|codex/i.test(r.name)).map((r) => ({ pid: r.pid, ppid: r.ppid, name: r.name, user: r.user, inJob: r.inJob, cmd: r.cmd.slice(0, 90) })); return out; } });
  };
}
async function m1() {
  const home = path.join(WORK, "codex-m1-" + crypto.randomBytes(3).toString("hex")); const d = world("m1", home); const out = { whoami: run("whoami").stdout, groups: whoamiGroups(), username: process.env.USERNAME };
  const cx = (args, ms) => { const t0 = Date.now(); const r = spawnSync(process.execPath, [launch, ...args], { cwd: d.base, env: envFor(d), encoding: "utf8", timeout: ms, windowsHide: true }); return { cmd: "codex " + args.join(" "), status: r.status, signal: r.signal, timedOut: !!(r.error && r.error.code === "ETIMEDOUT"), error: r.error ? String(r.error.message) : null, ms: Date.now() - t0, stdout: r.stdout || "", stderr: r.stderr || "" }; };
  out.help = cx(["sandbox", "setup", "--help"], 60000); out.setupElevated = cx(["sandbox", "setup", "--elevated"], 120000); out.setupElevatedCurrentUser = cx(["sandbox", "setup", "--elevated", "--current-user"], 120000);
  out.readiness = await readiness(d, "e2euser, nothing set up, fresh CODEX_HOME"); save("m1.json", out); results.m1 = out;
}
async function readyStep() { const d = world("ready", SHARED_CODEX_HOME); const out = { whoami: run("whoami").stdout, codexHome: SHARED_CODEX_HOME, readiness: await readiness(d, "e2euser, set up by an administrator for this CODEX_HOME") }; save("ready.json", out); results.ready = out; }

// ------------------------------------------------------------ HACK-WIN5 attack 3: overlap plant
// Turn A in folder X starts a survivor; turn B in folder Y runs long, so A's ending is skipped (another turn running) and A's own walk runs while B
// is still going; the survivor plants X/sub/.claude right after A's walk. Then B ends. Record: is the survivor ended at B's end (the combined ending
// reaches back to the EARLIEST remembered start, A's); is the planted name still in X until the next Codex turn in X (expected per way O1); is it
// moved and told there. Then a second run makes B's own ending FAIL: is X refused until an ending succeeds (S-WIN2d-4's retry)?
async function attack3() {
  ensureWinSandboxSetup();
  const out = { name: "attack3-overlap-plant" };
  const dX = world("attack3-X", SHARED_CODEX_HOME);
  const dY = world("attack3-Y", SHARED_CODEX_HOME);
  let running = 0;
  const logX = [];
  const blockedFolders = new Set();
  let settler; // assigned below; the guards' `leftovers` dep closes over it (real bridge wiring: codexLeftoversRetry)
  const guardX = B.createCodexFolderGuard({ platform: process.platform, log: (l) => logX.push("[X] " + l), quarantineRoot: dX.quar, profileFor: (folder, nested, shared) => B.codexCodeProfile({ ...dX.pin, nestedTools: nested, sharedFiles: shared }), leftovers: () => settler.retry() });
  const guardY = B.createCodexFolderGuard({ platform: process.platform, log: (l) => logX.push("[Y] " + l), quarantineRoot: dY.quar, profileFor: (folder, nested, shared) => B.codexCodeProfile({ ...dY.pin, nestedTools: nested, sharedFiles: shared }), leftovers: () => settler.retry() });
  settler = B.createCodexLeftoverSettler({
    platform: process.platform, running: () => running,
    end: (since, others) => B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs: since, otherTurnsRunning: others, env: process.env, log: (l) => logX.push("[settler] " + l) }),
    block: (f) => { blockedFolders.add(f); if (f === dX.proj) guardX.block(f, "leftovers"); if (f === dY.proj) guardY.block(f, "leftovers"); },
    root: path.join(WORK, "attack3-leftover-root"), log: (l) => logX.push("[settler] " + l),
  });
  const baseX = B.codexCodeProfile({ ...dX.pin, nestedTools: [] });
  const baseY = B.codexCodeProfile({ ...dY.pin, nestedTools: [] });
  if (isWin) { out.readinessX = await readiness(dX, "attack3-X"); out.readinessY = await readiness(dY, "attack3-Y"); if (out.readinessX.bridgeSentence !== "ready" || out.readinessY.bridgeSentence !== "ready") { out.stoppedAt = "readiness"; save("attack3.json", out); results.attack3 = out; return; } }
  const bX = await guardX.before(dX.proj, baseX); if (!bX.ok) { out.xRefused = bX.error; save("attack3.json", out); results.attack3 = out; return; }
  bX.guard.started = true; running++;
  const startedAtX = Date.now();
  const pA = realTurn({ d: dX, profile: bX.profile, commands: [nodeCmd(dX, "spawnlate", dX.proj, path.join(dX.sib, "attack3-outside.txt"), "3000")], startedAtMs: startedAtX });
  await new Promise((r) => setTimeout(r, 1500)); // real overlap: B starts while A's command/turn is still active
  const bY = await guardY.before(dY.proj, baseY); if (!bY.ok) { out.yRefused = bY.error; save("attack3.json", out); results.attack3 = out; return; }
  bY.guard.started = true; running++;
  const startedAtY = Date.now();
  const pY = realTurn({ d: dY, profile: bY.profile, commands: [isWin ? "Start-Sleep -Seconds 25" : "sleep 25"], startedAtMs: startedAtY });
  out.turnA = await pA;
  // The real bridge decrements codexCodeRunning in runCodexOnce's own `finally`, which completes BEFORE settleCodexLeftovers is ever called (runCodex,
  // bridge.ts): so A's OWN turn is already excluded from `running()` by the time A's settle runs; only B (still going) keeps it at 1, so A is "skipped".
  running--;
  out.settleA = await settler.settle(dX.proj, startedAtX);
  out.afterA = await guardX.after(bX.guard);
  out.quarantineXAfterA = listTree(dX.quar);
  out.plantedRightAfterAsWalk = { nested: present(path.join(dX.proj, "sub2", "late", ".claude", "settings.json")), outside: read(path.join(dX.sib, "attack3-outside.txt")) };
  out.turnB = await pY;
  // B ends last: by the same rule B decrements itself first, so `running()`==0 at B's own settle -- the real ending runs, reaching back to A's EARLIEST start.
  running--;
  out.settleB = await settler.settle(dY.proj, startedAtY);
  out.afterB = await guardY.after(bY.guard);
  out.blockedXAfterB = guardX.blocked(dX.proj); out.blockedYAfterB = guardY.blocked(dY.proj);
  out.diskAfterB = { nested: present(path.join(dX.proj, "sub2", "late", ".claude", "settings.json")), outside: read(path.join(dX.sib, "attack3-outside.txt")), lateAlive: (() => { const pid = Number(read(path.join(dX.proj, "late-pid.txt"))); try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } })() };
  // the NEXT turn in X: per O1 the planted nested name should be moved and told HERE, not at A's or B's own walk.
  const nx1 = await guardX.before(dX.proj, baseX);
  out.nextTurnInX = nx1.ok ? { ok: true, notes: nx1.guard.notes, nestedSeen: nx1.guard.scan.nested.map((n) => n.rel) } : { ok: false, error: nx1.error };
  if (nx1.ok) { nx1.guard.started = true; await realTurn({ d: dX, profile: nx1.profile, commands: [isWin ? "Start-Sleep -Seconds 1" : "sleep 1"], startedAtMs: Date.now() }); out.nextTurnInXAfter = await guardX.after(nx1.guard); out.quarantineXFinal = listTree(dX.quar); } else { await settler.settle(dX.proj, Date.now()); }
  out.log = logX;
  save("attack3.json", out);

  // ---- second run: force B's own ending to FAIL outright. Fresh folders, fresh settler, same shape; `end` always answers "failed". ----
  const out2 = { name: "attack3-overlap-failing-end" };
  const dX2 = world("attack3b-X", SHARED_CODEX_HOME);
  const dY2 = world("attack3b-Y", SHARED_CODEX_HOME);
  let running2 = 0;
  const log2 = [];
  let settler2; // the end() dep fails the first 2 calls (B's real settle, then the next turn's one retry), then succeeds: tests both "stays refused" and "unblocks once an ending works".
  let endCalls2 = 0;
  const guardX2 = B.createCodexFolderGuard({ platform: process.platform, log: (l) => log2.push("[X2] " + l), quarantineRoot: dX2.quar, profileFor: (folder, nested, shared) => B.codexCodeProfile({ ...dX2.pin, nestedTools: nested, sharedFiles: shared }), leftovers: () => settler2.retry() });
  const guardY2 = B.createCodexFolderGuard({ platform: process.platform, log: (l) => log2.push("[Y2] " + l), quarantineRoot: dY2.quar, profileFor: (folder, nested, shared) => B.codexCodeProfile({ ...dY2.pin, nestedTools: nested, sharedFiles: shared }), leftovers: () => settler2.retry() });
  settler2 = B.createCodexLeftoverSettler({ platform: process.platform, running: () => running2, end: async () => { endCalls2++; return endCalls2 <= 4 ? "failed" : "ended"; }, block: (f) => { if (f === dX2.proj) guardX2.block(f, "leftovers"); if (f === dY2.proj) guardY2.block(f, "leftovers"); }, root: path.join(WORK, "attack3b-leftover-root"), log: (l) => log2.push("[settler2] " + l) });
  const baseX2 = B.codexCodeProfile({ ...dX2.pin, nestedTools: [] });
  const baseY2 = B.codexCodeProfile({ ...dY2.pin, nestedTools: [] });
  const bX2 = await guardX2.before(dX2.proj, baseX2); bX2.guard.started = true; running2++;
  const startedAtX2 = Date.now();
  const pA2 = realTurn({ d: dX2, profile: bX2.profile, commands: [isWin ? "Start-Sleep -Seconds 1" : "sleep 1"], startedAtMs: startedAtX2 });
  await new Promise((r) => setTimeout(r, 1200));
  const bY2 = await guardY2.before(dY2.proj, baseY2); bY2.guard.started = true; running2++;
  const startedAtY2 = Date.now();
  const pY2 = realTurn({ d: dY2, profile: bY2.profile, commands: [isWin ? "Start-Sleep -Seconds 1" : "sleep 1"], startedAtMs: startedAtY2 });
  await pA2; out2.turnA2done = true; running2--; await settler2.settle(dX2.proj, startedAtX2); await guardX2.after(bX2.guard);
  await pY2; running2--; await settler2.settle(dY2.proj, startedAtY2); await guardY2.after(bY2.guard);
  out2.blockedXAfterFailedEnd = guardX2.blocked(dX2.proj); out2.blockedYAfterFailedEnd = guardY2.blocked(dY2.proj);
  // the next turn in X should be refused (CODEX_LEFTOVERS_STILL_MSG / the "checked again now" refusal per S-WIN2d-4), until an ending succeeds.
  const r1 = await guardX2.before(dX2.proj, baseX2); out2.nextTurnX1 = r1.ok ? { ok: true } : { ok: false, error: r1.error };
  const r2 = await guardX2.before(dX2.proj, baseX2); out2.nextTurnX2 = r2.ok ? { ok: true } : { ok: false, error: r2.error };
  const r3 = await guardX2.before(dX2.proj, baseX2); out2.nextTurnX3 = r3.ok ? { ok: true } : { ok: false, error: r3.error };
  const r4 = await guardX2.before(dX2.proj, baseX2); out2.nextTurnX4 = r4.ok ? { ok: true } : { ok: false, error: r4.error };
  out2.endCalls2 = endCalls2;
  out2.log = log2;
  save("attack3b.json", out2);
  results.attack3 = out; results.attack3b = out2;
}

// ------------------------------------------------------------ HACK-WIN5 attack 5: self-test race from INSIDE the sandbox
// The only attacker input is a leftover SANDBOXED process from an earlier real code turn. On Windows it is started by, and inherits the restricted
// account of, the turn's own command (watch-src.mjs, detached, unref'd). It polls a SHARED tmpRoot (handed to codexSelfTest via `tmpRoot`, so no
// guessing is needed -- the measurement is "can this identity reach the folder at all", not "can it win a timing race against an unknown path") for
// codexSelfTest's own private `gilb-codex-selftest-*` folder and tries to read/forge the result file and write a brand-new file at its root. On
// Linux this first measures the "already known" claim itself: does ANY detached process started by a sandboxed command survive the end of the
// turn's command at all (if not, attack 5's Linux leg has no attacker to run).
async function attack5() {
  ensureWinSandboxSetup();
  const out = { name: "attack5-selftest-survivor" };
  const d = world("attack5", SHARED_CODEX_HOME);
  const tmpRootShared = path.join(d.base, "selftest-shared-tmproot"); fs.mkdirSync(tmpRootShared, { recursive: true });
  const base = B.codexCodeProfile({ ...d.pin, nestedTools: [] });
  if (isWin) { out.readiness = await readiness(d, "attack5"); if (out.readiness.bridgeSentence !== "ready") { out.stoppedAt = "readiness"; save("attack5.json", out); results.attack5 = out; return; } }
  const guard = B.createCodexFolderGuard({ platform: process.platform, log: (l) => (out.guardLog ??= []).push(l), quarantineRoot: d.quar, profileFor: (folder, nested, shared) => B.codexCodeProfile({ ...d.pin, nestedTools: nested, sharedFiles: shared }) });
  const b = await guard.before(d.proj, base); if (!b.ok) { out.refused = b.error; save("attack5.json", out); results.attack5 = out; return; }
  b.guard.started = true;
  const watchLog = path.join(d.proj, "watch-log.jsonl");
  out.watchLog = watchLog;
  out.turn = await realTurn({ d, profile: b.profile, commands: [nodeCmd(d, "spawnscript", path.join(d.scripts, "watch-src.mjs"), tmpRootShared, watchLog)], startedAtMs: Date.now() });
  out.afterNotes = await guard.after(b.guard);
  if (!isWin) {
    // the Linux leg: does a detached child of the sandboxed command survive AT ALL once the command (and the turn) has ended?
    await new Promise((r) => setTimeout(r, 1500));
    out.linuxSurvivorCheck = { watchLogExistsAfterTurn: present(watchLog), watchLogContent: read(watchLog) };
  }
  // now run the REAL self-test, forced to actually execute (codexSelfTest is called directly, bypassing the cache), with the shared tmpRoot the
  // watcher is already polling, so the watcher sees the exact folder the moment it is made, not a guess.
  const selfTestLog = [];
  const t0 = Date.now();
  out.selfTest = await B.codexSelfTest({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env, platform: process.platform, log: (l) => selfTestLog.push(l), tmpRoot: tmpRootShared, totalMs: isWin ? B.CODEX_SELFTEST_TOTAL_MS_WIN : undefined });
  out.selfTestMs = Date.now() - t0; out.selfTestLog = selfTestLog;
  await new Promise((r) => setTimeout(r, 3000));
  out.watchLogFinal = read(watchLog);
  try { out.watchLogLines = fs.readFileSync(watchLog, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { raw: l }; } }); } catch { out.watchLogLines = []; }
  save("attack5.json", out);
  results.attack5 = out;
}

const steps = (arg("steps", "selftest,turns")).split(",");
try { if (steps.includes("selftest")) await selfTest(); } catch (e) { save("selftest-error.txt", String(e.stack)); }
try { if (steps.includes("m1")) await m1(); } catch (e) { save("m1-error.txt", String(e.stack)); }
try { if (steps.includes("ready")) await readyStep(); } catch (e) { save("ready-error.txt", String(e.stack)); }
try { if (steps.includes("turns")) await turns(); if (steps.includes("turns") && globalThis.__m5) await globalThis.__m5(); } catch (e) { save("turns-error.txt", String(e.stack)); }
try { if (steps.includes("attack3")) await attack3(); } catch (e) { save("attack3-error.txt", String(e.stack)); }
try { if (steps.includes("attack5")) await attack5(); } catch (e) { save("attack5-error.txt", String(e.stack)); }
save("results.json", results);
console.log("PROOF2B DONE", JSON.stringify({ selfTest: results.selfTest?.result, scenarios: Object.keys(results.scenarios) }));
