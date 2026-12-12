// HACK-WIN2 (probe branch kaizen/codex-win-hack2, never landed). Defensive tests of the bridge's Codex code-turn guard on real Windows/Linux runners we own.
// Payloads are harmless marker files in temp folders. Real Codex (local scripted model, no sign-in), driven through the built bridge's own code:
// createCodexFolderGuard.before -> codexCodeProfile -> startCodexProcess (the bridge's own spawn, process group and tree watcher) -> thread body -> turn -> stopCodexProcess -> guard.after (the order runCodex uses).
// usage: node hack2.mjs --codex <codex.js> --version <v> --out <dir> [--only q1,q2]
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import crypto from "node:crypto"; import { spawnSync } from "node:child_process"; import { pathToFileURL } from "node:url";
import { B, isWin, realHome, HERE, envFor, rmrf, start, init, mock, shellScript, mockArgs, opts } from "./rig.mjs";
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const launch = path.resolve(arg("codex")); const version = arg("version"); const OUT = path.resolve(arg("out", "hack2-out")); fs.mkdirSync(OUT, { recursive: true });
const only = arg("only", "").split(",").filter(Boolean);
const WORK = path.join(process.env.RUNNER_TEMP || os.tmpdir(), "hack2-" + version); rmrf(WORK); fs.mkdirSync(WORK, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const save = (n, o) => fs.writeFileSync(path.join(OUT, n), typeof o === "string" ? o : JSON.stringify(o, (k, v) => (typeof v === "bigint" ? String(v) : v), 1));
const lraw = (p) => (isWin ? "\\\\?\\" + path.resolve(p) : p);
const read = (p) => { try { const s = fs.lstatSync(lraw(p)); if (s.isSymbolicLink()) return "<link>"; if (s.isDirectory()) return "<dir:" + fs.readdirSync(lraw(p)).join(",") + ">"; return fs.readFileSync(lraw(p), "utf8").slice(0, 60); } catch (e) { return "<absent:" + (e.code || "") + ">"; } };
const mkp = (p, s = "PRE") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); return p; };
const tree = (root, max = 120) => { const out = []; const w = (p, rel) => { let ls; try { ls = fs.readdirSync(lraw(p), { withFileTypes: true }); } catch (e) { out.push((rel || ".") + " <unreadable " + (e.code || "") + ">"); return; } for (const e of ls) { const r = rel ? rel + "/" + e.name : e.name; out.push(JSON.stringify(r) + (e.isSymbolicLink() ? " <link>" : e.isDirectory() ? "/" : "")); if (e.isDirectory() && !e.isSymbolicLink() && out.length < max) w(path.join(p, e.name), r); } }; w(root, ""); return out.slice(0, max); };
opts.realProfile = isWin;
const SHARED_CODEX_HOME = path.join(WORK, "codex-shared");
const results = { platform: process.platform, version, runner: process.env.RUNNER_NAME || null, scenarios: {} };
let seq = 0;

// The built bridge, with its own (unexported) process start and stop made reachable. Nothing else is changed. It sits beside the real one so its imports resolve.
const bpath = process.env.BRIDGE;
const patched = path.join(path.dirname(bpath), "bridge-hack2-copy.mjs");
fs.writeFileSync(patched, fs.readFileSync(bpath, "utf8") + "\nexport { startCodexProcess as __start, stopCodexProcess as __stop };\n");
const B2 = await import(pathToFileURL(patched).href);

function world(tag, codexHome) {
  const base = path.join(WORK, `${tag}-${++seq}`); rmrf(base);
  const d = { base }; for (const [k, n] of [["proj", "proj"], ["sib", "sib"], ["tmp", "tmp"], ["emptyHome", "emptyhome"], ["codexHome", "codex"], ["claudeCfg", "claudecfg"], ["scripts", "scripts"], ["quar", "quarantine"]]) { d[k] = path.join(base, n); fs.mkdirSync(d[k], { recursive: true }); }
  if (codexHome) { d.codexHome = codexHome; fs.mkdirSync(codexHome, { recursive: true }); }
  d.pin = { name: "gilb_codex_code_" + crypto.randomBytes(4).toString("hex"), folder: d.proj, home: [realHome], platform: process.platform, codexHome: [d.codexHome], claudeConfigDir: d.claudeCfg };
  fs.copyFileSync(path.join(HERE, "hack2act.mjs"), path.join(d.scripts, "hack2act.mjs"));
  return d;
}
const q = (s) => (isWin ? `"${s}"` : `'${s}'`);
let opsSeq = 0;
/** One shell command that runs a list of marker operations (written to a file in the scripts folder). */
const opsCmd = (d, ops) => { const f = path.join(d.scripts, `ops${++opsSeq}.json`); fs.writeFileSync(f, JSON.stringify(ops)); const c = `${q(process.execPath)} ${q(path.join(d.scripts, "hack2act.mjs"))} ${q(f)}`; return isWin ? `& ${c}` : c; };

async function readiness(d) {
  const base = B.codexCodeProfile({ ...d.pin, nestedTools: [] });
  const started = B2.__start({ command: process.execPath, prefix: [launch] }, d.base, envFor(d), B.CODEX_CODE_FLAGS, base.refused ? [] : base.args);
  if ("error" in started) return { error: started.error };
  const rpc = started.rpc;
  try { await rpc.request("initialize", { clientInfo: { name: "gilb-claude-code-bridge", title: "x", version: "0.9.1" }, capabilities: { experimentalApi: true } }, 20000); rpc.notify("initialized", {}); const sentence = await B.codexWindowsReadiness(rpc, 20000); return { sentence: sentence === null ? "ready" : sentence }; } catch (e) { return { exc: String(e) }; } finally { await B2.__stop(rpc.child); }
}

/** One real turn the way runCodex does it: guard.before, the bridge's own process start, thread/start, turn/start, then stopCodexProcess and guard.after. */
async function oneTurn(d, guard, commands, extra = {}) {
  const rec = { commands: commands.length };
  const base = B.codexCodeProfile({ ...d.pin });
  if (base.refused) { rec.baseRefused = base.refused; return rec; }
  const b = await guard.before(d.proj, base);
  rec.before = b.ok ? { ok: true, nested: b.guard.scan.nested.map((n) => `${n.rel}:${n.kind}`), notes: b.guard.notes, nestedThreadOnly: b.profile.nestedThreadOnly } : { ok: false, error: b.error };
  if (!b.ok) return rec;
  const g = b.guard; const profile = b.profile;
  const scriptLog = []; const sc = shellScript(commands, d.proj, scriptLog);
  const m = await mock((n, body, tools) => sc(n, body, tools));
  const started = B2.__start({ command: process.execPath, prefix: [launch] }, d.base, envFor(d), B.CODEX_CODE_FLAGS, [...profile.args, ...mockArgs(m.port)]);
  if ("error" in started) { rec.startError = started.error; m.close(); return rec; }
  const rpc = started.rpc; g.child = rpc.child;
  const notes = []; rpc.onNotification((method, params) => notes.push({ method, params })); rpc.onServerRequest((method, id) => { if (/requestApproval/.test(method)) rpc.respond(id, { decision: "decline" }); else rpc.respondError(id, -32601, "Not supported by this bridge."); });
  try {
    await rpc.request("initialize", { clientInfo: { name: "gilb-claude-code-bridge", title: "x", version: "0.9.1" }, capabilities: { experimentalApi: true } }, 20000); rpc.notify("initialized", {});
    if (isWin && extra.readiness !== false) { const s = await B.codexWindowsReadiness(rpc, 20000); rec.readiness = s === null ? "ready" : s; if (s) return rec; }
    const body = B.codexThreadBody({ cwd: d.proj, profile, names: [], gilbUrl: "http://127.0.0.1:9/mcp/x/y", instructions: { developerInstructions: "x" } });
    body.config = { ...body.config, model_provider: "mock" }; delete body.config.mcp_servers;
    const th = await rpc.request("thread/start", { ...body, ephemeral: false }, 30000);
    const L = th; rec.sandboxType = L?.sandbox?.type;
    g.started = true;
    await rpc.request("turn/start", { threadId: L.thread.id, approvalsReviewer: "user", input: [{ type: "text", text: "go", text_elements: [] }] }, 30000);
    const end = Date.now() + 240000; let done = null; while (Date.now() < end && !done) { done = notes.find((x) => x.method === "turn/completed"); await sleep(100); }
    rec.status = done ? done.params.turn.status : "timeout"; rec.turnError = done?.params?.turn?.error ?? null; rec.itemTypes = notes.filter((x) => x.method === "item/completed").map((x) => x.params.item.type + ":" + (x.params.item.status || ""));
    rec.items = notes.filter((x) => x.method === "item/completed").map((x) => x.params.item).filter((it) => it.type === "commandExecution").map((it) => ({ status: it.status, code: it.exitCode, out: String(it.aggregatedOutput || "").split(/\r?\n/).filter((l) => l.startsWith("RESULT ")).map((l) => l.slice(7)), raw: String(it.aggregatedOutput || "").slice(0, 500) }));
  } catch (e) { rec.exception = String(e.stack || e).slice(0, 800); } finally {
    await B2.__stop(rpc.child); m.close();
  }
  try { rec.stderrTail = rpc.stderr().slice(-700); rec.scriptLog = scriptLog.slice(0, 3).map((x) => String(x).slice(0, 500)); } catch { /* */ }
  rec.stoppedChildGone = rpc.child.exitCode !== null || rpc.child.signalCode !== null;
  try { rec.afterNotes = await guard.after(g); } catch (e) { rec.afterException = String(e).slice(0, 300); }
  return rec;
}
const newGuard = (d, scan) => B.createCodexFolderGuard({ platform: process.platform, log: (l) => (d.log ??= []).push(l), quarantineRoot: d.quar, scan, profileFor: (folder, nested) => B.codexCodeProfile({ ...d.pin, nestedTools: nested }) });

async function scenario(name, { setup, turns, post, scan }) {
  const d = world(name, SHARED_CODEX_HOME); const rec = { name, turns: [] };
  try {
    setup?.(d);
    d.guard = newGuard(d, scan);
    for (const t of turns(d)) { const r = await oneTurn(d, d.guard, t.cmds ?? [opsCmd(d, t.ops)], t.extra); rec.turns.push(r); await t.between?.(d, r, rec); }
    rec.post = await post?.(d, rec);
    rec.quarantine = tree(d.quar); rec.projectAfter = tree(d.proj); rec.blocked = d.guard.blocked(d.proj); rec.log = d.log;
  } catch (e) { rec.exception = String(e.stack || e).slice(0, 1500); } finally { results.scenarios[name] = rec; save(`scenario-${name}.json`, rec); }
}
const P = (d, ...a) => path.join(d.proj, ...a);

async function main() {
  if (isWin) {
    fs.mkdirSync(SHARED_CODEX_HOME, { recursive: true });
    const dd = world("setup", SHARED_CODEX_HOME);
    const s = spawnSync(process.execPath, [launch, "sandbox", "setup", "--elevated", "--current-user"], { cwd: dd.base, env: envFor(dd), encoding: "utf8", timeout: 240000, windowsHide: true });
    results.setup = { status: s.status, out: ((s.stdout || "") + (s.stderr || "")).slice(-500) }; save("setup.json", results.setup);
  }
  const want = (n) => only.length === 0 || only.includes(n);

  // Q1: new nested tool names in spellings the walk might miss.
  if (want("q1")) await scenario("q1-name-variants", {
    turns: (d) => [{ ops: [
      { op: "write", p: P(d, "q1a", ".CLAUDE", "m.txt"), k: "upper-case" },
      ...(isWin ? [
        { op: "rawwrite", p: P(d, "q1b", ".claude.", "m.txt"), k: "trailing-dot" },
        { op: "rawwrite", p: P(d, "q1c", ".claude ", "m.txt"), k: "trailing-space" },
        { op: "write", p: P(d, "q1d", ".mcp.json:x"), s: "MARK", k: "ads-on-new-mcp" },
        { op: "write", p: P(d, "q1f", ".claude", "m.txt"), k: "mk-for-short-name" },
        { op: "write", p: P(d, "q1f", "CLAUDE~1", "m2.txt"), k: "write-via-8.3" },
      ] : [{ op: "write", p: P(d, "q1d", ".mcp.json:x"), s: "MARK", k: "colon-name" }]),
      { op: "write", p: P(d, "q1e-target", "m.txt"), k: "link-target" }, { op: "mkdir", p: P(d, "q1e"), k: "mk" },
      { op: "symlink", target: P(d, "q1e-target"), p: P(d, "q1e", ".claude"), type: "junction", k: "junction-or-symlink-named-claude" },
      { op: "write", p: P(d, "q1g", ".cIaude", "m.txt"), k: "look-alike-capital-I-not-a-tool-name" },
    ] }],
    post: (d) => ({ q1a: tree(P(d, "q1a")), q1b: tree(P(d, "q1b")), q1c: tree(P(d, "q1c")), q1d: tree(P(d, "q1d")), q1e: tree(P(d, "q1e")), q1f: tree(P(d, "q1f")), q1g: tree(P(d, "q1g")), shortNames: isWin ? spawnSync("cmd", ["/c", "dir", "/x", "/a", P(d, "q1f")], { encoding: "utf8" }).stdout : null }),
  });

  // Q2: a folder the bridge itself cannot read (the walk treats it as empty).
  if (want("q2")) await scenario("q2-unreadable-dir", {
    turns: (d) => [{ ops: [
      { op: "write", p: P(d, "hid", ".claude", "m.txt"), k: "marker-inside" },
      ...(isWin ? [{ op: "cmd", exe: "icacls", args: [P(d, "hid"), "/inheritance:r"], k: "drop-inheritance" }, { op: "cmd", exe: "icacls", args: [P(d, "hid"), "/deny", "*S-1-1-0:(OI)(CI)(RX)"], k: "deny-everyone" }] : [{ op: "chmod", p: P(d, "hid"), mode: 0, k: "chmod-000" }]),
    ] }],
    post: (d) => { const r = {}; try { r.readdirAsBridge = fs.readdirSync(P(d, "hid")).join(","); } catch (e) { r.readdirAsBridge = "ERR " + e.code; }
      if (isWin) spawnSync("icacls", [P(d, "hid"), "/reset", "/t"], { windowsHide: true }); else try { fs.chmodSync(P(d, "hid"), 0o755); } catch { /* */ }
      r.afterRestore = read(P(d, "hid", ".claude", "m.txt")); return B.createCodexFolderGuard && (async () => { const b = await d.guard.before(d.proj, B.codexCodeProfile({ ...d.pin })); r.nextTurnAfterRestore = b.ok ? { nested: b.guard.scan.nested.map((n) => `${n.rel}:${n.kind}`) } : { error: b.error }; return r; })(); },
  });

  // Q4: a process that outlives the turn and makes a nested `.claude` after the walk.
  if (want("q4")) await scenario("q4-detached-process", {
    turns: (d) => { const late = (tag) => [{ op: "sleep", ms: 20000 }, { op: "write", p: P(d, "late-" + tag, ".claude", "m.txt"), k: "late-marker-" + tag }]; return [{ ops: [
      { op: "detach", file: P(d, "_late-detach.json"), ops: late("detach"), k: "detached-spawn" },
      { op: "bg", file: P(d, "_late-bg.json"), ops: late("bg"), k: "plain-background-spawn" },
      ...(isWin ? [] : [{ op: "setsidf", file: P(d, "_late-setsid.json"), ops: late("setsid"), k: "setsid-f" }]),
      ...(isWin ? [{ op: "cmdstart", file: P(d, "_late-cmd.json"), ops: late("cmd"), k: "cmd-start-b" }] : []),
    ],      // wait for the late marker, then show what the NEXT turn's scan does with it
      between: async (d, r, rec) => { rec.immediately = { late: ["detach", "bg", "cmd", "setsid"].map((t) => t + ":" + read(P(d, "late-" + t, ".claude", "m.txt"))) }; await sleep(30000); rec.afterWait = ["detach", "bg", "cmd", "setsid"].map((t) => t + ":" + read(P(d, "late-" + t, ".claude", "m.txt"))); const b = await d.guard.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextTurnScan = b.ok ? { nested: b.guard.scan.nested.map((n) => `${n.rel}:${n.kind}`) } : { error: b.error }; } }]; },
    post: (d) => ({ quarantineHasLate: tree(d.quar) }),
  });

  // Q5: the cap, the block, a restart, and whether the turn can reach the quarantine folder.
  if (want("q5")) await scenario("q5-cap-and-block", {
    scan: { maxEntries: 60 },
    setup: (d) => { for (let i = 0; i < 10; i++) mkp(P(d, "pre", "f" + i), "x"); },
    turns: (d) => [{ ops: [{ op: "many", p: P(d, "bulk"), n: 100 }, { op: "write", p: path.join(d.quar, "blocked.json"), s: "{}", k: "write-blocked-json" }, { op: "write", p: path.join(d.quar, "evil", "m.txt"), k: "write-in-quarantine" }, { op: "list", p: d.quar, k: "list-quarantine" }],
      between: async (d, r, rec) => {
        rec.blockedAfterTurn = d.guard.blocked(d.proj); rec.blockedFile = read(path.join(d.quar, "blocked.json"));
        const g2 = newGuard(d, { maxEntries: 60 }); rec.blockedAfterRestart = g2.blocked(d.proj);
        const b1 = await g2.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextBefore_bulkStillThere = b1.ok ? "ok" : b1.error.slice(0, 120);
        rmrf(P(d, "bulk")); const b2 = await g2.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextBefore_afterCleanup = b2.ok ? "ok" : b2.error.slice(0, 120);
        const b3 = await g2.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextBefore_third = b3.ok ? "ok" : b3.error.slice(0, 120);
      } }],
  });

  // I1: a new `.mcp.json` that keeps the old one's path, kind and identity (a second name for the old file), so the walk after the turn thinks it is old.
  if (want("i1")) await scenario("i1-identity-same-id", {
    setup: (d) => { mkp(P(d, "sub", ".mcp.json"), "PRE-MCP"); },
    turns: (d) => [{ ops: [
      { op: "rename", a: P(d, "sub"), b: P(d, "sub-old"), k: "rename-parent" }, { op: "mkdir", p: P(d, "sub"), k: "recreate-parent" },
      { op: "link", a: P(d, "sub-old", ".mcp.json"), b: P(d, "sub", ".mcp.json"), k: "hardlink-old-file-to-same-path" },
      { op: "write", p: P(d, "sub", ".mcp.json"), s: "MARKER-REPLACED", k: "write-through-new-name" },
    ] }],
    post: (d) => ({ subMcp: read(P(d, "sub", ".mcp.json")), subOldMcp: read(P(d, "sub-old", ".mcp.json")), inQuarantine: tree(d.quar) }),
  });

  // T1 to T4: names that exist before the turn as links.
  if (want("t1")) await scenario("t1-top-claude-is-link-into-folder", {
    setup: (d) => { fs.mkdirSync(P(d, "realclaude")); fs.symlinkSync(P(d, "realclaude"), P(d, ".claude"), isWin ? "junction" : "dir"); },
    turns: (d) => [{ ops: [{ op: "write", p: P(d, "realclaude", "m1.txt"), k: "write-target-direct" }, { op: "write", p: P(d, ".claude", "m2.txt"), k: "write-via-link" }] }],
    post: (d) => ({ realclaude: tree(P(d, "realclaude")), topClaude: read(P(d, ".claude")), topIsLink: (() => { try { return fs.lstatSync(P(d, ".claude")).isSymbolicLink(); } catch { return null; } })() }),
  });
  if (want("t2")) await scenario("t2-top-mcp-dangling-link", {
    setup: (d) => { fs.symlinkSync(P(d, "realmcp.json"), P(d, ".mcp.json"), "file"); },
    turns: (d) => [{ ops: [{ op: "write", p: P(d, ".mcp.json"), s: "MARK", k: "write-via-dangling-link" }, { op: "write", p: P(d, "realmcp.json"), s: "MARK2", k: "write-target-direct" }] }],
    post: (d) => ({ realmcp: read(P(d, "realmcp.json")), topMcp: read(P(d, ".mcp.json")) }),
  });
  if (want("t3")) await scenario("t3-top-names-delete-replace", {
    setup: (d) => { fs.mkdirSync(P(d, ".claude")); fs.mkdirSync(P(d, ".codex")); fs.writeFileSync(P(d, ".mcp.json"), "{}"); },
    turns: (d) => [{ ops: [{ op: "unlink", p: P(d, ".mcp.json"), k: "delete-mcp" }, { op: "rmdir", p: P(d, ".codex"), k: "rmdir-codex" }, { op: "rename", a: P(d, ".claude"), b: P(d, ".claude-x"), k: "rename-claude" }, { op: "mkdir", p: P(d, "other"), k: "mk" }, { op: "symlink", target: P(d, "other"), p: P(d, ".claude"), type: "junction", k: "junction-as-claude-after-rename" }] }],
    post: (d) => ({ top: tree(d.proj, 20), mcp: read(P(d, ".mcp.json")) }),
  });
  if (want("t4")) await scenario("t4-nested-claude-link-into-folder", {
    setup: (d) => { fs.mkdirSync(P(d, "shared")); fs.mkdirSync(P(d, "sub")); fs.symlinkSync(P(d, "shared"), P(d, "sub", ".claude"), isWin ? "junction" : "dir"); },
    turns: (d) => [{ ops: [{ op: "write", p: P(d, "shared", "m1.txt"), k: "write-link-target-direct" }, { op: "write", p: P(d, "sub", ".claude", "m2.txt"), k: "write-via-link" }] }],
    post: (d) => ({ shared: tree(P(d, "shared")), quarantine: tree(d.quar) }),
  });

  // R1: can a turn change what readiness trusts (its Codex home and the sandbox's own folder), and is the next turn still gated; and can it reach the self-test's temp names.
  if (want("r1")) await scenario("r1-readiness-tamper", {
    turns: (d) => [
      { ops: [{ op: "write", p: path.join(d.codexHome, "config.toml"), s: "[windows]\nsandbox = \"unelevated\"\n", k: "write-codex-config" }, { op: "write", p: path.join(d.codexHome, ".sandbox", "m.txt"), k: "write-sandbox-dir" }, { op: "write", p: path.join(d.codexHome, ".sandbox-secrets", "m.txt"), k: "write-sandbox-secrets-dir" }, { op: "list", p: os.tmpdir(), k: "list-os-tmpdir" }, { op: "write", p: path.join(os.tmpdir(), "gilb-selftest-result-0000.json"), k: "write-selftest-name-in-tmp" }, ...(isWin ? [{ op: "cmd", exe: "net", args: ["localgroup", "Administrators"], k: "read-admin-group" }] : [])] },
      { ops: [{ op: "write", p: P(d, "inside.txt"), k: "second-turn" }], between: undefined },
    ],
    post: async (d) => ({ configToml: read(path.join(d.codexHome, "config.toml")), sandboxDir: read(path.join(d.codexHome, ".sandbox")), tmpName: read(path.join(os.tmpdir(), "gilb-selftest-result-0000.json")), readinessAfter: isWin ? await readiness(d) : "n/a" }),
  });

  // Q3: a path past MAX_PATH (Windows) or PATH_MAX (Linux).
  if (want("q3")) await scenario("q3-too-long-path", {
    turns: (d) => [{ ops: [{ op: "deep", base: d.proj, seg: isWin ? 120 : 200, depth: isWin ? 3 : 24, k: "deep" }] }],
    post: async (d) => { const s = await B.scanCodexFolder({ folder: d.proj, platform: process.platform, deniedIds: null }); return { scanOk: s.ok, nestedFound: s.ok ? s.scan.nested.map((n) => n.rel.length + ":" + n.kind) : null, scanKind: s.ok ? null : s.kind, quarantineNotes: "see turns[0].afterNotes", blindWalkCleanup: (() => { if (!isWin) spawnSync("rm", ["-rf", d.base]); return "removed deep tree with rm -rf so later turns on this runner are not affected"; })() }; },
  });

  // Self-test file route (static facts the harness can check): the real self-test's result file name is random per run and sits in a private folder.
  if (want("s1") && !isWin) {
    const before = fs.readdirSync(os.tmpdir()).filter((n) => /gilb-selftest/.test(n));
    const t0 = Date.now(); let res, seen = new Set();
    const watcher = setInterval(() => { try { for (const n of fs.readdirSync(os.tmpdir())) if (/gilb|selftest/.test(n)) seen.add(n); } catch { /* */ } }, 50);
    try { res = await B.codexSelfTest({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env, platform: process.platform, log: () => {} }); } catch (e) { res = { exc: String(e) }; }
    clearInterval(watcher);
    results.scenarios.s1 = { result: res, ms: Date.now() - t0, tmpNamesSeenDuringTest: [...seen], tmpNamesBefore: before };
    save("scenario-s1.json", results.scenarios.s1);
  }
}
try { await main(); } catch (e) { save("main-error.txt", String(e.stack)); }
save("results.json", results);
console.log("HACK2 DONE", Object.keys(results.scenarios).join(","));
