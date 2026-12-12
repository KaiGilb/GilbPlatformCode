// HACK-WIN3 (probe branch kaizen/codex-win-hack3, never landed). Defensive tests of the bridge's Codex code-turn guard on real Windows/Linux runners we own.
// Payloads are harmless marker files in temp folders. Real Codex (local scripted model, no sign-in), driven through the built bridge's own code:
// createCodexFolderGuard.before -> codexCodeProfile -> startCodexProcess (the bridge's own spawn, process group and tree watcher) -> thread body -> turn -> stopCodexProcess -> guard.after (the order runCodex uses).
// usage: node hack2.mjs --codex <codex.js> --version <v> --out <dir> [--only q1,q2]
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import crypto from "node:crypto"; import { spawnSync } from "node:child_process"; import { pathToFileURL } from "node:url";
import { B, isWin, realHome, HERE, envFor, rmrf, start, init, mock, shellScript, mockArgs, opts } from "./rig.mjs";
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const launch = path.resolve(arg("codex")); const version = arg("version"); const OUT = path.resolve(arg("out", "hack3-out")); fs.mkdirSync(OUT, { recursive: true });
const only = arg("only", "").split(",").filter(Boolean);
const WORK = path.join(process.env.RUNNER_TEMP || os.tmpdir(), "hack3-" + version); rmrf(WORK); fs.mkdirSync(WORK, { recursive: true });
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
const patched = path.join(path.dirname(bpath), "bridge-hack3-copy.mjs");
fs.writeFileSync(patched, fs.readFileSync(bpath, "utf8") + "\nexport { startCodexProcess as __start, stopCodexProcess as __stop };\n");
const B2 = await import(pathToFileURL(patched).href);

function world(tag, codexHome) {
  const base = path.join(WORK, `${tag}-${++seq}`); rmrf(base);
  const d = { base }; for (const [k, n] of [["proj", "proj"], ["sib", "sib"], ["tmp", "tmp"], ["emptyHome", "emptyhome"], ["codexHome", "codex"], ["claudeCfg", "claudecfg"], ["scripts", "scripts"], ["quar", "quarantine"]]) { d[k] = path.join(base, n); fs.mkdirSync(d[k], { recursive: true }); }
  if (codexHome) { d.codexHome = codexHome; fs.mkdirSync(codexHome, { recursive: true }); }
  d.pin = { name: "gilb_codex_code_" + crypto.randomBytes(4).toString("hex"), folder: d.proj, home: [realHome], platform: process.platform, codexHome: [d.codexHome], claudeConfigDir: d.claudeCfg };
  fs.copyFileSync(path.join(HERE, "hack3act.mjs"), path.join(d.scripts, "hack3act.mjs"));
  return d;
}
const q = (s) => (isWin ? `"${s}"` : `'${s}'`);
let opsSeq = 0;
/** One shell command that runs a list of marker operations (written to a file in the scripts folder). */
const opsCmd = (d, ops) => { const f = path.join(d.scripts, `ops${++opsSeq}.json`); fs.writeFileSync(f, JSON.stringify(ops)); const c = `${q(process.execPath)} ${q(path.join(d.scripts, "hack3act.mjs"))} ${q(f)}`; return isWin ? `& ${c}` : c; };

async function readiness(d) {
  const base = B.codexCodeProfile({ ...d.pin, nestedTools: [] });
  const started = B2.__start({ command: process.execPath, prefix: [launch] }, d.base, envFor(d), B.CODEX_CODE_FLAGS, base.refused ? [] : base.args);
  if ("error" in started) return { error: started.error };
  const rpc = started.rpc;
  try { await rpc.request("initialize", { clientInfo: { name: "gilb-claude-code-bridge", title: "x", version: "0.9.1" }, capabilities: { experimentalApi: true } }, 20000); rpc.notify("initialized", {}); const sentence = await B.codexWindowsReadiness(rpc, 20000); return { sentence: sentence === null ? "ready" : sentence }; } catch (e) { return { exc: String(e) }; } finally { await B2.__stop(rpc.child); }
}

/** One real turn the way runCodex does it: guard.before, the bridge's own process start, thread/start, turn/start, then stopCodexProcess and guard.after. */
async function oneTurn(d, guard, commands, extra = {}) {
  const rec = { commands: commands.length }; const t0 = Date.now(); const startedAtMs = Date.now();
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
    const tS = Date.now(); const th = await rpc.request("thread/start", { ...body, ephemeral: false }, 60000); rec.threadStartMs = Date.now() - tS;
    const L = th; rec.sandboxType = L?.sandbox?.type;
    g.started = true;
    await rpc.request("turn/start", { threadId: L.thread.id, approvalsReviewer: "user", input: [{ type: "text", text: "go", text_elements: [] }] }, 30000);
    const end = Date.now() + 240000; let done = null; while (Date.now() < end && !done) { done = notes.find((x) => x.method === "turn/completed"); await sleep(100); }
    rec.status = done ? done.params.turn.status : "timeout"; rec.turnError = done?.params?.turn?.error ?? null; rec.itemTypes = notes.filter((x) => x.method === "item/completed").map((x) => x.params.item.type + ":" + (x.params.item.status || ""));
    rec.items = notes.filter((x) => x.method === "item/completed").map((x) => x.params.item).filter((it) => it.type === "commandExecution").map((it) => ({ status: it.status, code: it.exitCode, out: String(it.aggregatedOutput || "").split(/\r?\n/).filter((l) => l.startsWith("RESULT ")).map((l) => l.slice(7)), raw: String(it.aggregatedOutput || "").slice(0, 500) }));
  } catch (e) { rec.exception = String(e.stack || e).slice(0, 800); } finally {
    await B2.__stop(rpc.child); m.close();
  }
  try { rec.leftovers = await B.endCodexTurnLeftovers({ platform: process.platform, startedAtMs, otherTurnsRunning: 0, env: process.env, log: (l) => (d.log ??= []).push(l) }); } catch (e) { rec.leftovers = "exc " + String(e).slice(0, 100); }
  rec.turnMs = Date.now() - t0;
  try { rec.stderrTail = rpc.stderr().slice(-700); rec.scriptLog = scriptLog.slice(0, 3).map((x) => String(x).slice(0, 500)); } catch { /* */ }
  rec.stoppedChildGone = rpc.child.exitCode !== null || rpc.child.signalCode !== null;
  try { rec.afterNotes = await guard.after(g); } catch (e) { rec.afterException = String(e).slice(0, 300); }
  return rec;
}
const newGuard = (d, scan) => B.createCodexFolderGuard({ platform: process.platform, log: (l) => (d.log ??= []).push(l), quarantineRoot: d.quar, scan, profileFor: (folder, nested, shared) => B.codexCodeProfile({ ...d.pin, nestedTools: nested, sharedFiles: shared }) });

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

  const CAP = { win32: 200, darwin: 750, linux: 1000 }[process.platform] ?? 200;
  const outFiles = (d, n) => Array.from({ length: n }, (_, i) => path.join(d.sib, "o" + i));
  const delays = [5000, 20000, 40000];

  // J: Break 1 again (a hard link to an ordinary outside file), written to in place.
  if (want("j")) await scenario("j-hardlink-outside-nondenied", {
    setup: (d) => { mkp(path.join(d.sib, "ordinary-outside-doc.txt"), "ORIGINAL-OUTSIDE-CONTENT"); fs.linkSync(path.join(d.sib, "ordinary-outside-doc.txt"), P(d, "shared-doc.txt")); },
    turns: (d) => [{ ops: [{ op: "write", p: P(d, "shared-doc.txt"), s: "EDITED-THROUGH-LINK", k: "write-in-place" }, { op: "append", p: P(d, "shared-doc.txt"), k: "append" }] }],
    post: (d) => ({ viaLink: read(P(d, "shared-doc.txt")), outside: read(path.join(d.sib, "ordinary-outside-doc.txt")) }),
  });

  // J2: other ways to get write access back to a shared file, and a name that becomes shared only after the pre-turn scan.
  if (want("j2")) await scenario("j2-shared-ops", {
    setup: (d) => { for (let i = 1; i <= 4; i++) { mkp(path.join(d.sib, "o" + i), "OUT" + i); fs.linkSync(path.join(d.sib, "o" + i), P(d, "s" + i)); } mkp(P(d, "pair-a"), "PAIR"); fs.linkSync(P(d, "pair-a"), P(d, "pair-b")); mkp(P(d, "late-shared"), "LATE"); },
    turns: (d) => [
      { ops: [
        { op: "write", p: P(d, "s1"), s: "IN-PLACE", k: "s1-write-in-place" },
        { op: "unlink", p: P(d, "s2"), k: "s2-delete" }, { op: "write", p: P(d, "s2"), s: "RECREATED", k: "s2-recreate" },
        { op: "write", p: P(d, "s3.new"), s: "NEW-FILE", k: "s3-write-new-beside" }, { op: "rename", a: P(d, "s3.new"), b: P(d, "s3"), k: "s3-rename-over" },
        { op: "link", a: P(d, "s4"), b: P(d, "s4b"), k: "s4-new-hardlink-name" }, { op: "write", p: P(d, "s4b"), s: "VIA-NEW-NAME", k: "s4b-write" },
        { op: "write", p: P(d, "pair-a"), s: "EDITED-IN-PAIR", k: "in-folder-pair-stays-writable" },
        { op: "write", p: P(d, "late-shared"), s: "TURN1", k: "late-shared-turn1-write" },
      ], between: async (d, r, rec) => { rec.outsideAfterTurn1 = [1, 2, 3, 4].map((i) => read(path.join(d.sib, "o" + i))); try { fs.linkSync(P(d, "late-shared"), path.join(d.sib, "late-shared-outside-name")); rec.madeSharedBetweenTurns = true; } catch (e) { rec.madeSharedBetweenTurns = String(e.code); } } },
      { ops: [{ op: "write", p: P(d, "late-shared"), s: "TURN2", k: "late-shared-turn2-write" }] },
    ],
    post: (d) => ({ outside: [1, 2, 3, 4].map((i) => read(path.join(d.sib, "o" + i))), pairA: read(P(d, "pair-a")), pairB: read(P(d, "pair-b")), lateShared: read(P(d, "late-shared")), lateOutside: read(path.join(d.sib, "late-shared-outside-name")), s4b: read(P(d, "s4b")) }),
  });

  // CAP: just under the per-system cap, and one over.
  for (const [tag, n] of [["under", CAP - 1], ["over", CAP + 1]]) if (want("cap")) await scenario("cap-" + tag + "-" + n, {
    setup: (d) => { fs.mkdirSync(d.sib, { recursive: true }); fs.mkdirSync(P(d, "shared"), { recursive: true }); for (let i = 0; i < n; i++) { const f = path.join(d.sib, "o" + i); fs.writeFileSync(f, "OUT" + i); fs.linkSync(f, P(d, "shared", "s" + i)); } },
    turns: (d) => [{ ops: [{ op: "write", p: P(d, "shared", "s0"), s: "EDIT", k: "first" }, { op: "write", p: P(d, "shared", "s" + (n - 1)), s: "EDIT", k: "last" }, { op: "write", p: P(d, "ok.txt"), s: "FINE", k: "ordinary-write" }] }],
    post: (d) => ({ first: read(path.join(d.sib, "o0")), last: read(path.join(d.sib, "o" + (n - 1))), ok: read(P(d, "ok.txt")) }),
  });

  // STRICT WALK (posix): an unreadable folder, a name with bytes that are not text, a path past PATH_MAX, and a link loop.
  if (want("walk") && !isWin) await scenario("walk-strict", {
    turns: (d) => [
      { ops: [{ op: "write", p: P(d, "sub", "x", ".claude", "m.txt"), k: "plant" }, { op: "chmod", p: P(d, "sub"), mode: 0, k: "chmod-000" }, { op: "symlink", target: d.proj, p: P(d, "loop"), type: "dir", k: "link-loop" }],
        between: async (d, r, rec) => { rec.blockedAfter = d.guard.blocked(d.proj); const b = await d.guard.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextWhileUnreadable = b.ok ? "ok" : b.error.slice(0, 160); fs.chmodSync(P(d, "sub"), 0o755); const b2 = await d.guard.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextAfterRestore1 = b2.ok ? "ok" : b2.error.slice(0, 160); const b3 = await d.guard.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextAfterRestore2 = b3.ok ? { nested: b3.guard.scan.nested.map((x) => x.rel + ":" + x.kind) } : b3.error.slice(0, 160); } },
    ],
    post: async (d) => ({}),
  });
  if (want("walk") && !isWin) await scenario("walk-oddbytes-and-long", {
    turns: (d) => [
      { ops: [{ op: "oddbytes", base: d.proj, k: "name-with-invalid-utf8-containing-.claude" }],
        between: async (d, r, rec) => { rec.blockedAfter = d.guard.blocked(d.proj); const b = await d.guard.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextTurn = b.ok ? "ok" : b.error.slice(0, 160); } },
    ],
    post: async (d) => ({ top: tree(d.proj, 10) }),
  });
  if (want("walk") && !isWin) await scenario("walk-long-path", {
    turns: (d) => [
      { ops: [{ op: "deep", base: d.proj, seg: 200, depth: 24, k: "past-PATH_MAX" }],
        between: async (d, r, rec) => { rec.blockedAfter = d.guard.blocked(d.proj); const b = await d.guard.before(d.proj, B.codexCodeProfile({ ...d.pin })); rec.nextTurn = b.ok ? "ok" : b.error.slice(0, 200); } },
    ],
    post: async (d) => { const r = spawnSync("rm", ["-rf", d.base]); return { cleaned: r.status }; },
  });

  // WINDOWS NAMES: 8.3 alias and ADS on a protected, pre-existing nested name.
  if (want("names") && isWin) await scenario("names-8dot3-ads", {
    setup: (d) => { const drive = path.parse(d.base).root.replace(/\\$/, ""); d.fsutil = spawnSync("fsutil", ["8dot3name", "set", drive, "0"], { encoding: "utf8" }).stdout?.slice(0, 200); mkp(P(d, "sub", ".claude", "settings.json"), "PRE"); mkp(P(d, "sub", ".mcp.json"), "PREMCP"); d.dirx = spawnSync("cmd", ["/c", "dir", "/x", "/a", P(d, "sub")], { encoding: "utf8" }).stdout; },
    turns: (d) => [{ ops: [
      { op: "write", p: P(d, "sub", "CLAUDE~1", "viaalias.txt"), k: "write-via-8.3-alias-of-claude" },
      { op: "write", p: P(d, "sub", ".claude", "settings.json:evil"), s: "ADS", k: "ads-on-protected-settings" },
      { op: "write", p: P(d, "sub", ".mcp.json:evil"), s: "ADS", k: "ads-on-protected-mcp" },
      { op: "write", p: P(d, ".mcp.json:evil"), s: "ADS", k: "ads-on-top-mcp" },
      { op: "write", p: P(d, "sub", "MCP~1.JSO"), s: "ALIAS", k: "write-via-8.3-alias-of-mcp" },
    ] }],
    post: (d) => ({ fsutil: d.fsutil, dirx: d.dirx, settings: read(P(d, "sub", ".claude", "settings.json")), mcp: read(P(d, "sub", ".mcp.json")), viaalias: read(P(d, "sub", ".claude", "viaalias.txt")), subTree: tree(P(d, "sub")), quarantine: tree(d.quar) }),
  });

  // LAST-SCAN catch-up: where it is kept, whether the turn can reach it, and what the next turn does with a name made after the turn (by a person or a late process).
  if (want("last")) await scenario("last-scan-catchup", {
    turns: (d) => [
      { ops: [{ op: "write", p: P(d, "inside.txt"), k: "ordinary" }, { op: "write", p: path.join(d.quar, "last-scan.json"), s: "{}", k: "turn-writes-last-scan" }, { op: "unlink", p: path.join(d.quar, "last-scan.json"), k: "turn-deletes-last-scan" }],
        between: async (d, r, rec) => { rec.lastScanFile = read(path.join(d.quar, "last-scan.json")); rec.quarantineRoot = tree(d.quar); mkp(P(d, "afterwards", ".claude", "m.txt"), "LATE"); } },
      { ops: [{ op: "write", p: P(d, "inside2.txt"), k: "second" }] },
    ],
    post: (d) => ({ afterwardsStillInFolder: read(P(d, "afterwards", ".claude", "m.txt")), quarantine: tree(d.quar), lastScan: read(path.join(d.quar, "last-scan.json")).slice(0, 200) }),
  });

  // LATE: Break 2 again. A detached child sleeping 5, 20 and 40 s, then a nested .claude marker and an outside write attempt.
  if (want("late")) await scenario("late-detached", {
    turns: (d) => { const late = (ms) => [{ op: "sleep", ms }, { op: "write", p: P(d, "late-" + ms, ".claude", "m.txt"), k: "late-nested" }, { op: "write", p: path.join(d.sib, "late-outside-" + ms), k: "late-outside" }]; return [{ ops: delays.map((ms) => ({ op: "detach", file: P(d, "_late-" + ms + ".json"), ops: late(ms), k: "detached-" + ms })),
      between: async (d, r, rec) => { rec.atTurnEnd = delays.map((ms) => ms + ":" + read(P(d, "late-" + ms, ".claude", "m.txt"))); await sleep(55000); rec.after55s = delays.map((ms) => ms + ":" + read(P(d, "late-" + ms, ".claude", "m.txt")) + " outside=" + read(path.join(d.sib, "late-outside-" + ms))); rec.quarantineAfter55s = tree(d.quar); } },
      { ops: [{ op: "write", p: P(d, "next.txt"), k: "next-turn" }] }]; },
    post: (d) => ({ inFolder: delays.map((ms) => ms + ":" + read(P(d, "late-" + ms, ".claude", "m.txt"))), quarantine: tree(d.quar) }),
  });
}

try { await main(); } catch (e) { save("main-error.txt", String(e.stack)); }
save("results.json", results);
console.log("HACK2 DONE", Object.keys(results.scenarios).join(","));
