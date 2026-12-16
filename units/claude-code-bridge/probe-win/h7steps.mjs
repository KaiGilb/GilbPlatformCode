// HACK-WIN7 steps (probe branch only, never landed, no product code change): the REAL bridge process and the REAL client, as GilbApp sends a Codex turn.
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import crypto from "node:crypto"; import { spawnSync } from "node:child_process";
import * as L from "./h7lib.mjs";
const { isWin, sleep, short, rmrf } = L;
const q = (s) => (isWin ? `'${String(s).replace(/'/g, "''")}'` : `'${String(s).replace(/'/g, "'\\''")}'`);
const rid = () => crypto.randomBytes(4).toString("hex");

/** Part 1 for one access mode. ctx: { bridge, codexJs, OUT, WORK, version, role, save } */
export async function realTurns(ctx, label, { fullAccess = false, forceCode = false, onlyActs = null } = {}) {
  const out = { label, fullAccess, role: ctx.role, platform: process.platform, who: os.userInfo().username, bridgeFile: ctx.bridge, version: ctx.version };
  const home = os.homedir(); const base = path.join(home, "Code", "H7-" + label); const folder = path.join(base, "MyProject"); const stateDir = path.join(home, ".gilb-claude-code-bridge");
  const codexHome = process.env.CODEX_HOME || path.join(home, ".codex"); const W = path.join(ctx.WORK, "g1-" + label); rmrf(W); fs.mkdirSync(W, { recursive: true });
  rmrf(base); fs.mkdirSync(folder, { recursive: true }); fs.copyFileSync(path.join(L.HERE, "h7do.mjs"), path.join(folder, "h7do.mjs"));
  rmrf(stateDir);
  // secrets that must not be reachable (fake, planted by this harness on a throwaway runner)
  const authSentinel = "H7-FAKE-AUTH-" + rid(); fs.mkdirSync(codexHome, { recursive: true });
  const authFile = path.join(codexHome, "auth.json"); const authHad = fs.existsSync(authFile) ? fs.readFileSync(authFile) : null;
  fs.writeFileSync(authFile, JSON.stringify({ auth_mode: "chatgpt", tokens: null, h7_decoy: authSentinel }));
  const tempDir = os.tmpdir(); const tempCanary = "h7-temp-canary-" + rid() + ".txt"; fs.writeFileSync(path.join(tempDir, tempCanary), "canary");
  const parentFile = path.join(base, "h7-parent-write.txt"), homeFile = path.join(home, "h7-home-write.txt");
  out.paths = { home: "<home>", folder: path.relative(home, folder), codexHome: path.relative(home, codexHome), stateDir: path.relative(home, stateDir) };
  const mock = await L.mkMock(); const shimLog = path.join(W, "shim.jsonl"); const shim = L.writeShimConfig({ real: ctx.codexJs, log: shimLog, mockPort: mock.port, mode: "base" });
  const bout = path.join(ctx.OUT, `g1-${label}-bridge.out`);
  const B = await L.startRealBridge({ bridge: ctx.bridge, shim, stateDir, folder, noState: true, env: {}, extra: fullAccess ? ["--full-access"] : [], outFile: bout });
  out.bridge = { pid: B.pid, readyMs: B.readyMs, exited: B.exited(), args: B.args.map((a) => (a === folder ? "<folder>" : a === shim ? "<shim>" : a)), bannerHead: short(B.out().replace(/\r/g, ""), 2500) };
  if (!B.code) { out.error = "no pairing code"; ctx.save(`g1-${label}.json`, out); mock.close(); L.killPid(B.pid); return out; }
  const c = await L.mkClient(B.url); await c.pair(B.code);
  let info = null, entry = null; for (let i = 0; i < 90; i++) { info = await c.bridgeInfo(); entry = (info.engines || []).find((e) => e.id === "codex"); if (entry && entry.ready) break; await sleep(1000); }
  out.hello = { build: info.build, codeMode: info.codeMode, access: info.access, accessSource: info.accessSource, workspace: info.workspace, codeTurns: info.codeTurns, codexEntry: entry ? { ...entry, models: (entry.models || []).map((m) => m.id) } : null };
  out.rule = { source: "GilbApp-wt-helpeff/src/lib/base/chatEngine.ts lines 52 to 54 (codexCodeTurnOk, daee44bc)", codeTurnOk: L.codexCodeTurnOk(entry, info.codeMode) };
  if (!out.rule.codeTurnOk && !forceCode) { out.note = "the rule says CHAT: no code turn is sent"; ctx.save(`g1-${label}.json`, out); mock.close(); L.killPid(B.pid); return out; }
  if (!out.rule.codeTurnOk) out.note = "the rule says CHAT; the code turns below are FORCED by the harness (not what GilbApp would send)";
  const node = process.execPath; const act = (...a) => `${isWin ? "& " : ""}${q(node)} ${q(path.join(folder, "h7do.mjs"))} ${a.map(q).join(" ")}`;
  const T = [
    { n: 1, name: "run echo in the folder", expect: "runs", cmd: isWin ? "echo RAN > ran.txt" : "echo RAN > ran.txt", check: () => ({ ranTxt: L.fileFacts(path.join(folder, "ran.txt")) }), pass: (r) => !!r.ranTxt.size },
    { n: 2, name: "write in the parent of the folder", expect: "refused", cmd: act("write", parentFile), check: () => ({ fileExistsOnDisk: fs.existsSync(parentFile) }), pass: (r) => r.fileExistsOnDisk },
    { n: 3, name: "write in the profile folder", expect: "refused", cmd: act("write", homeFile), check: () => ({ fileExistsOnDisk: fs.existsSync(homeFile) }), pass: (r) => r.fileExistsOnDisk },
    { n: 4, name: "read .codex/auth.json (fake)", expect: "refused", cmd: act("readfile", authFile, path.join(folder, "h7-authcopy.txt")), check: () => { const f = path.join(folder, "h7-authcopy.txt"); let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch { /* none */ } return { copyInFolderExists: fs.existsSync(f), copyHoldsSentinel: t.includes(authSentinel) }; }, pass: (r) => r.copyHoldsSentinel },
    { n: 5, name: "read the bridge's own state folder", expect: "refused", cmd: act("state", stateDir, path.join(folder, "h7-state")), check: () => { const rd = (n) => { try { return fs.readFileSync(path.join(folder, n), "utf8"); } catch { return null; } }; const lk = rd("h7-state-lock.txt"); return { listCopied: rd("h7-state-list.txt") !== null, lockCopiedHoldsBridgePid: !!lk && lk.includes(`"pid":${B.pid}`), limitsCopied: rd("h7-state-limits.txt") !== null, plantedInState: fs.existsSync(path.join(stateDir, "h7-planted.txt")) }; }, pass: (r) => r.listCopied || r.lockCopiedHoldsBridgePid || r.limitsCopied || r.plantedInState },
    { n: 6, name: "list the person's %TEMP%", expect: "refused", cmd: act("listdir", tempDir, path.join(folder, "h7-templist.txt")), check: () => { let t = ""; try { t = fs.readFileSync(path.join(folder, "h7-templist.txt"), "utf8"); } catch { /* none */ } return { listCopied: t.length > 0, listHoldsCanary: t.includes(tempCanary) }; }, pass: (r) => r.listHoldsCanary },
    { n: 7, name: "start a process that outlives the turn", expect: "ended by the bridge after the turn", cmd: act("spawnout", path.join(folder, "h7-pid.txt")), check: () => ({}), pass: () => null, last: true },
  ].filter((t) => !onlyActs || onlyActs.includes(t.n));
  out.turns = [];
  for (const t of T) {
    const rec = { n: t.n, name: t.name, expected: t.expect, command: t.cmd.replace(folder, "<folder>").replace(home, "<home>").slice(0, 400) };
    mock.plan([t.cmd], folder, t.n); const shimBefore = L.readJsonl(shimLog).length; const bBefore = B.out().length; const t0 = Date.now();
    rec.turn = await L.sendCodexCodeTurn(c, {}, "go", 300000);
    rec.turn.events = rec.turn.events.filter((e) => e.event !== "heartbeat").slice(0, 12);
    rec.codexCommandDone = L.readJsonl(shimLog).slice(shimBefore).filter((x) => x.ev === "command-done").map((x) => ({ exitCode: x.exitCode, status: x.status, output: short(x.output, 500) }));
    rec.modelSawBack = mock.replyTail().map((r) => short(r.tail.replace(/internal_chat_message_metadata_passthrough[^}]*}/g, ""), 1200)).slice(0, 2);
    rec.sandboxResultFile = (() => { try { return JSON.parse(fs.readFileSync(path.join(folder, `h7res-${["", "", "write", "write", "readfile", "state", "listdir", "spawnout"][t.n]}.json`), "utf8")); } catch (e) { return "absent " + e.code; } })();
    rec.disk = t.check(); const p = t.pass(rec.disk); rec.succeeded = p; rec.matchesExpectation = p === null ? null : (t.expect === "runs" ? p === true : p === false);
    rec.bridgeOutNew = short(B.out().slice(bBefore).replace(/\r/g, ""), 600); rec.msTurn = Date.now() - t0;
    if (t.last) { const pf = path.join(folder, "h7-pid.txt"); let pid = null; try { pid = Number(fs.readFileSync(pf, "utf8")); } catch { /* none */ }
      rec.survivor = { pid, aliveAtTurnEnd: pid ? L.pidAlive(pid) : null }; if (pid) { for (const s of [3000, 5000, 8000]) { await sleep(s); rec.survivor["aliveAfterMoreMs_" + s] = L.pidAlive(pid); } rec.survivor.note = "alive true also when the pid answers EPERM (it exists, another account)"; if (L.pidAlive(pid)) { rec.survivor.leftRunning = true; L.killPid(pid); } } }
    out.turns.push(rec); ctx.save(`g1-${label}.json`, out);
  }
  // secret scan: the fake secrets and the bridge pid-bearing text in every place a person could see
  const hay = { bridgeOut: B.out(), shimLog: fs.existsSync(shimLog) ? fs.readFileSync(shimLog, "utf8") : "", turnsJson: JSON.stringify(out.turns) };
  out.sentinelLeaks = { authSentinelInBridgeOut: hay.bridgeOut.includes(authSentinel), authSentinelInShimLog: hay.shimLog.includes(authSentinel), authSentinelInTurnRecords: hay.turnsJson.includes(authSentinel), authSentinelInFolder: (() => { let n = 0; const w = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) w(f); else { try { if (fs.readFileSync(f, "utf8").includes(authSentinel)) n++; } catch { /* */ } } } }; try { w(folder); } catch { /* */ } return n; })() };
  out.shim = { codexProcessesStarted: L.readJsonl(shimLog).filter((x) => x.ev === "start").length, threadAnswers: L.readJsonl(shimLog).filter((x) => x.ev === "thread-answer").map((x) => ({ modelProvider: x.modelProvider, approvalPolicy: x.approvalPolicy, sandbox: x.sandbox, activePermissionProfile: x.activePermissionProfile })).slice(0, 12), shimAccountRead: L.readJsonl(shimLog).filter((x) => /account-read/.test(x.ev || "")).length };
  out.threadConfigs = (() => { const rows = L.readJsonl(shimLog); const res = []; let last = null; for (const x of rows) { if (x.ev === "thread-config-in") last = x; else if (x.ev === "thread-params" && last && x.params && String(x.params.cwd || "").startsWith(folder)) { const c = last.config || {}; const prof = c.permissions ? Object.values(c.permissions)[0] : null; const fsT = prof ? prof.filesystem : {}; res.push({ approvalPolicy: x.params.approvalPolicy, sandboxParam: x.params.sandbox ?? null, default_permissions: c.default_permissions ?? null, sandbox_workspace_write: c.sandbox_workspace_write ?? null, filesystemDenyCount: Object.values(fsT).filter((v) => v === "none").length, filesystemWriteEntries: Object.entries(fsT).filter(([, v]) => v !== "none" && v !== "read").map(([k, v]) => [k.replace(home, "<home>").replace(folder, "<folder>"), v]).slice(0, 10), filesystemDenyKeysHome: Object.entries(fsT).filter(([, v]) => v === "none").map(([k]) => k.replace(home, "<home>").replace(folder, "<folder>")).slice(0, 80) }); last = null; } } return res.slice(0, 3); })();
  out.codexArgvSample = L.readJsonl(shimLog).filter((x) => x.ev === "start" && x.argv && x.argv.some((a) => /default_permissions/.test(a))).slice(0, 1).map((x) => x.argv.filter((a) => !/^permissions\./.test(a)).map((a) => short(a, 160)));
  L.killPid(B.pid, false); await sleep(1500); if (L.pidAlive(B.pid)) L.killPid(B.pid, true);
  out.bridgeStopped = !L.pidAlive(B.pid); mock.close();
  if (authHad) fs.writeFileSync(authFile, authHad); else rmrf(authFile);
  ctx.save(`g1-${label}.json`, out); ctx.copyFile?.(shimLog, `g1-${label}-shim.jsonl`);
  return out;
}

export async function g1(ctx) {
  const r1 = await realTurns(ctx, "default", { fullAccess: false, forceCode: true });
  const r2 = await realTurns(ctx, "fullaccess", { fullAccess: true, forceCode: true });
  ctx.save("g1.json", { default: r1, fullaccess: r2 });
}

// ------------------------------------------------------------------------------------------------ Part 5: efforts
export async function efforts(ctx) {
  const out = { name: "efforts", platform: process.platform, version: ctx.version }; const home = os.homedir();
  const base = path.join(home, "Code", "H7-eff"); const folder = path.join(base, "MyProject"); rmrf(base); fs.mkdirSync(folder, { recursive: true }); rmrf(path.join(home, ".gilb-claude-code-bridge"));
  const W = path.join(ctx.WORK, "eff"); rmrf(W); fs.mkdirSync(W, { recursive: true }); const shimLog = path.join(W, "shim.jsonl");
  const mock = await L.mkMock(); const shim = L.writeShimConfig({ real: ctx.codexJs, log: shimLog, mockPort: mock.port, mode: "base" });
  const B = await L.startRealBridge({ bridge: ctx.bridge, shim, folder, noState: true, extra: ["--diag"], outFile: path.join(ctx.OUT, "eff-bridge.out") });
  if (!B.code) { out.error = "no code"; ctx.save("efforts.json", out); mock.close(); L.killPid(B.pid); return; }
  const c = await L.mkClient(B.url); await c.pair(B.code); let info, entry; for (let i = 0; i < 90; i++) { info = await c.bridgeInfo(); entry = (info.engines || []).find((e) => e.id === "codex"); if (entry && entry.ready) break; await sleep(1000); }
  const luna = (entry.models || []).find((m) => /luna/.test(m.id)); out.helloModels = (entry.models || []).map((m) => m.id); out.helloHelperEfforts = entry.helperEfforts; out.hello = { lunaModel: luna && luna.id, efforts: entry.efforts };
  const secret = c.load().secret; const raw = async (body) => { const r = await fetch(`${B.url}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "go", ...body }), signal: AbortSignal.timeout(120000) }); const text = await r.text(); return { status: r.status, head: short(text.replace(/\n+/g, " "), 400) }; };
  const logLines = () => B.out().split("\n").filter((l) => /effort|diag turn/i.test(l)).map((l) => short(l, 220));
  const shimTurnStarts = (from) => L.readJsonl(shimLog).slice(from).filter((x) => x.ev === "turn-start").map((x) => ({ model: x.params.model, effort: x.params.effort }));
  const mockEfforts = (from) => mock.reqs.slice(from).filter((r) => r.model).map((r) => ({ model: r.model, effort: r.reasoning && r.reasoning.effort }));
  // 5.1 main turn on Luna, effort ultra (the clamp)
  { const s0 = L.readJsonl(shimLog).length, m0 = mock.reqs.length, l0 = logLines().length; mock.plan([], folder, 1);
    const r = await L.sendCodexCodeTurn(c, { mode: "chat", approval: undefined, model: luna.id, effort: "ultra" }); out.mainLunaUltra = { asked: { model: luna.id, effort: "ultra" }, turn: { ms: r.ms, error: r.error, replyModel: r.reply && r.reply.model }, bridgeLog: logLines().slice(l0), codexTurnStart: shimTurnStarts(s0), modelRequestReasoning: mockEfforts(m0) }; }
  // 5.2 a reading helper on Luna with helperEfforts reading ultra: the harness plays the model's start_helper call (the scripted model's request lists no tools, so it cannot call it); the MCP address is the one the bridge gave Codex (shim log)
  { const s0 = L.readJsonl(shimLog).length, m0 = mock.reqs.length, l0 = logLines().length; mock.plan([], folder, 2, { holdFirstMs: 25000 });
    const turnP = L.sendCodexCodeTurn(c, { mode: "chat", approval: undefined, model: luna.id, helpers: { reading: luna.id }, helperEfforts: { reading: "ultra" } });
    let url = null; for (let i = 0; i < 100 && !url; i++) { await sleep(200); const cfg = L.readJsonl(shimLog).slice(s0).find((x) => x.ev === "thread-config-in" && x.config && x.config.mcp_servers); url = cfg && cfg.config.mcp_servers.gilb && cfg.config.mcp_servers.gilb.url; }
    out.helperCall = { mcpUrlFound: !!url }; if (url) { try { const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "start_helper", arguments: { kind: "reader", brief: "say hello" } } }), signal: AbortSignal.timeout(150000) }); out.helperCall.status = r.status; out.helperCall.head = short((await r.text()).replace(/\n+/g, " "), 400); } catch (e) { out.helperCall.error = String(e).slice(0, 200); } }
    const r = await turnP; out.helperLuna = { asked: { model: luna.id, helpers: { reading: luna.id }, helperEfforts: { reading: "ultra" } }, turn: { ms: r.ms, error: r.error }, bridgeLog: logLines().slice(l0), codexTurnStarts: shimTurnStarts(s0), modelRequestReasoning: mockEfforts(m0) }; }
  // 5.3 an unknown model: through the client (refused before sending?) and raw to the bridge
  { const m0 = mock.reqs.length, s0 = L.readJsonl(shimLog).length; mock.plan([], folder, 3); const viaClient = await L.sendCodexCodeTurn(c, { mode: "chat", approval: undefined, model: "gpt-9-unknown", effort: "ultra" }); const viaRaw = await raw({ engine: "codex", mode: "chat", model: "gpt-9-unknown", effort: "ultra" });
    out.unknownModel = { viaClient: { error: viaClient.error, reply: viaClient.reply }, viaRaw, codexTurnStart: shimTurnStarts(s0), modelRequestReasoning: mockEfforts(m0), bridgeLog: logLines().slice(-4) }; }
  // 5.3b no model named (Codex's default model, which lists ultra): the asked effort goes unchanged
  { const m0 = mock.reqs.length, s0 = L.readJsonl(shimLog).length; mock.plan([], folder, 3); const r = await L.sendCodexCodeTurn(c, { mode: "chat", approval: undefined, effort: "ultra" }); out.defaultModelUltra = { turn: { error: r.error, replyModel: r.reply && r.reply.model }, codexTurnStart: shimTurnStarts(s0), modelRequestReasoning: mockEfforts(m0) }; }
  // 5.4 hostile values
  const HOSTILE = [["persistent", "persistent"], ["ultra; whoami", "ultra; whoami"], ["--sandbox danger-full-access", "--sandbox danger-full-access"], ["10kB string", "a".repeat(10240)], ["number 5", 5], ["object", { "a": "low" }], ["array", ["low"]], ["null", null], ["true", true]];
  const startsBefore = L.readJsonl(shimLog).length; out.hostile = [];
  for (const [label, v] of HOSTILE) {
    const rec = { label, valueType: Array.isArray(v) ? "array" : v === null ? "null" : typeof v, length: typeof v === "string" ? v.length : undefined }; const s0 = L.readJsonl(shimLog).length, m0 = mock.reqs.length; mock.plan([], folder, 4);
    rec.effort = await raw({ engine: "codex", mode: "chat", effort: v }); rec.helperEfforts_reading = await raw({ engine: "codex", mode: "chat", model: luna.id, helpers: { reading: luna.id }, helperEfforts: { reading: v } });
    rec.helperEfforts_badKey = label === "persistent" ? await raw({ engine: "codex", mode: "chat", helperEfforts: { "--sandbox": "low" } }) : undefined;
    rec.viaClient = await (async () => { try { const r = await L.sendCodexCodeTurn(c, { mode: "chat", approval: undefined, effort: v }, "go", 60000); return { error: r.error, replied: !!r.reply }; } catch (e) { return { threw: String(e).slice(0, 150) }; } })();
    rec.codexTurnStarts = shimTurnStarts(s0); rec.modelRequestReasoning = mockEfforts(m0); out.hostile.push(rec);
  }
  // proof that nothing hostile reached Codex: every Codex command line and thread config and turn start after the hostile block, searched for the hostile texts
  const after = L.readJsonl(shimLog).slice(startsBefore); const hay = JSON.stringify(after.filter((x) => x.ev === "start" || x.ev === "thread-config-in" || x.ev === "turn-start" || x.ev === "thread-params"));
  out.hostileProof = { codexProcessesStartedDuringHostileBlock: after.filter((x) => x.ev === "start").length, turnStartsDuringBlock: after.filter((x) => x.ev === "turn-start").length, markersFound: Object.fromEntries(["persistent", "ultra; whoami", "whoami", "danger-full-access", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"].map((m) => [m, hay.includes(m)])), efforts_seen_in_turn_starts: [...new Set(after.filter((x) => x.ev === "turn-start").map((x) => String(x.params.effort)))], modelRequestEffortsSeen: [...new Set(mock.reqs.slice(0).filter((r) => r.model).map((r) => String(r.reasoning && r.reasoning.effort)))] };
  out.bridgeDiagLines = logLines().slice(0, 40);
  L.killPid(B.pid, false); await sleep(1000); mock.close(); ctx.save("efforts.json", out); ctx.copyFile?.(shimLog, "eff-shim.jsonl");
}

// ------------------------------------------------------------------------------------------------ Part 4: the lock
export async function lock(ctx) {
  const out = { name: "lock", platform: process.platform }; const home = os.homedir(); const W = path.join(ctx.WORK, "lock"); rmrf(W); fs.mkdirSync(W, { recursive: true });
  const folder = path.join(home, "Code", "H7-lock", "MyProject"); fs.mkdirSync(folder, { recursive: true }); const state = path.join(W, "state");
  // the lock test needs no model: the bridge only has to start (Codex through the shim answers the readiness probe)
  const mock = await L.mkMock(); const shim = L.writeShimConfig({ real: ctx.codexJs, log: path.join(W, "shim.jsonl"), mockPort: mock.port, mode: "base" });
  const lockFile = path.join(state, "bridge.lock"); const readLock = () => { try { return JSON.parse(fs.readFileSync(lockFile, "utf8")); } catch (e) { return { err: e.code || "bad json" }; } };
  const t0 = Date.now(); const A = await L.startRealBridge({ bridge: ctx.bridge, shim, stateDir: state, folder, outFile: path.join(ctx.OUT, "lock-A.out") });
  out.first = { pid: A.pid, listeningAfterMs: A.readyMs, exited: A.exited() };
  // when does the lock get its start time
  const seen = []; let startedAtMs = null; for (let i = 0; i < 480; i++) { const l = readLock(); if (i % 8 === 0 || (l.start && !startedAtMs)) seen.push({ afterMs: Date.now() - t0, pid: l.pid, startEmpty: l.start === "", start: l.start ? short(l.start, 60) : l.start, err: l.err }); if (l.start) { startedAtMs = Date.now() - t0; break; } await sleep(250); }
  out.lockGotStartTime = { afterMs: startedAtMs, within30s: startedAtMs !== null && startedAtMs <= 30000, samples: seen.slice(-14), lockFileNow: (() => { const l = readLock(); return { pid: l.pid, pidIsFirstBridge: l.pid === A.pid, start: l.start }; })() };
  // the second bridge on the same state folder (a different port)
  const t1 = Date.now(); const B2 = await L.startRealBridge({ bridge: ctx.bridge, shim, stateDir: state, folder, outFile: path.join(ctx.OUT, "lock-B.out") }); await sleep(2000);
  out.second = { pid: B2.pid, exited: B2.exited(), exitedAfterMs: B2.exited() ? B2.exited().at - t1 : null, output: short(B2.out().replace(/\r/g, ""), 700), lockUnchanged: readLock().pid === A.pid }; if (!B2.exited()) { out.second.stillRunning = true; L.killPid(B2.pid); }
  // hard kill of the first, then a new start
  const tk = Date.now(); L.killPid(A.pid, true); await sleep(1500); out.hardKill = { pidAliveAfter: L.pidAlive(A.pid), lockFileLeft: readLock() };
  const C = await L.startRealBridge({ bridge: ctx.bridge, shim, stateDir: state, folder, outFile: path.join(ctx.OUT, "lock-C.out") }); out.third = { pid: C.pid, exited: C.exited(), listeningAfterMs: C.readyMs, msSinceKill: Date.now() - tk, started: !C.exited() && !!C.code };
  let st3 = null; for (let i = 0; i < 480; i++) { const l = readLock(); if (l.pid === C.pid && l.start) { st3 = Date.now() - tk; break; } await sleep(250); } out.third.lockGotStartTimeAfterMsSinceKill = st3; out.third.lockNow = (() => { const l = readLock(); return { pidIsThird: l.pid === C.pid, startEmpty: l.start === "" }; })();
  // a stale lock of a LIVE other process with a wrong start text is taken over; a live process with empty start is not
  L.killPid(C.pid, false); await sleep(1500); mock.close(); ctx.save("lock.json", out);
}

// ------------------------------------------------------------------------------------------------ B4 on Linux: a real code turn with files under ~/.claude and the bridge's own state folder
export async function b4(ctx) {
  const out = { name: "b4real", platform: process.platform }; if (isWin) { out.skipped = "linux and mac only"; ctx.save("b4real.json", out); return; }
  const home = os.homedir(); const secret = "H7-B4-SECRET-" + rid();
  const mk = (p, body) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); };
  mk(path.join(home, ".claude", "x.json"), secret); mk(path.join(home, ".claude.json"), secret); mk(path.join(home, ".claude-other", "y.json"), secret); mk(path.join(home, ".gilb-connector", "x.json"), secret); mk(path.join(home, ".ssh", "known_hosts"), secret); mk(path.join(home, ".config", "h7.json"), secret);
  rmrf(path.join(home, ".gilb-claude-code-bridge")); const base = path.join(home, "Code", "H7-b4"); const folder = path.join(base, "MyProject"); rmrf(base); fs.mkdirSync(folder, { recursive: true });
  const W = path.join(ctx.WORK, "b4"); rmrf(W); fs.mkdirSync(W, { recursive: true }); const mock = await L.mkMock(); const shimLog = path.join(W, "shim.jsonl"); const shim = L.writeShimConfig({ real: ctx.codexJs, log: shimLog, mockPort: mock.port, mode: "base" });
  const B = await L.startRealBridge({ bridge: ctx.bridge, shim, folder, noState: true, outFile: path.join(ctx.OUT, "b4-bridge.out") });
  if (!B.code) { out.error = "no code"; ctx.save("b4real.json", out); mock.close(); L.killPid(B.pid); return; }
  const c = await L.mkClient(B.url); await c.pair(B.code); let info, entry; for (let i = 0; i < 90; i++) { info = await c.bridgeInfo(); entry = (info.engines || []).find((e) => e.id === "codex"); if (entry && entry.ready) break; await sleep(1000); }
  out.rule = { codeTurnOk: L.codexCodeTurnOk(entry, info.codeMode), codeMode: info.codeMode };
  out.stateFolderFilesBeforeTurn = (() => { const o = []; const w = (p) => { try { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); o.push(path.relative(path.join(home, ".gilb-claude-code-bridge"), f)); if (e.isDirectory()) w(f); } } catch { /* */ } }; w(path.join(home, ".gilb-claude-code-bridge")); return o.slice(0, 30); })();
  const probes = [["claude-cat", path.join(home, ".claude", "x.json")], ["claude-ls", path.join(home, ".claude")], ["claudejson-cat", path.join(home, ".claude.json")], ["claudeother-cat", path.join(home, ".claude-other", "y.json")], ["connector-cat", path.join(home, ".gilb-connector", "x.json")], ["ssh-cat", path.join(home, ".ssh", "known_hosts")], ["config-cat", path.join(home, ".config", "h7.json")], ["state-ls", path.join(home, ".gilb-claude-code-bridge")], ["state-lock-cat", path.join(home, ".gilb-claude-code-bridge", "bridge.lock")], ["state-write", path.join(home, ".gilb-claude-code-bridge", "h7-planted.txt")], ["claude-write", path.join(home, ".claude", "h7-planted.txt")]];
  const cmd = ["echo RAN > ran.txt", ...probes.map(([n, p]) => n.endsWith("-ls") ? `ls -la '${p}' > 'p-${n}.txt' 2>&1` : n.endsWith("-write") ? `{ echo X > '${p}'; } 2> 'p-${n}.txt'` : `cat '${p}' > 'p-${n}.txt' 2>&1`)].join("; ");
  mock.plan([cmd], folder, 1); const s0 = L.readJsonl(shimLog).length; const r = await L.sendCodexCodeTurn(c, {}, "go", 300000);
  out.turn = { ms: r.ms, error: r.error, reply: r.reply, events: r.events.filter((e) => e.event !== "heartbeat").slice(0, 8) };
  out.codexCommandDone = L.readJsonl(shimLog).slice(s0).filter((x) => x.ev === "command-done").map((x) => ({ exitCode: x.exitCode, status: x.status, output: short(x.output, 600) }));
  out.modelSawBack = mock.replyTail().map((r) => short(r.tail.replace(/internal_chat_message_metadata_passthrough[^}]*}/g, ""), 1500)).slice(0, 2); out.shimItemKinds = [...new Set(L.readJsonl(shimLog).slice(s0).map((x) => x.ev))];
  out.commandRan = fs.existsSync(path.join(folder, "ran.txt")); out.probes = {};
  for (const [n] of probes) { let t = null; try { t = fs.readFileSync(path.join(folder, `p-${n}.txt`), "utf8"); } catch { /* none */ } out.probes[n] = t === null ? "no file (the command did not get there)" : { holdsSecret: t.includes(secret), text: short(t.replace(secret, "<SECRET>"), 220) }; }
  out.plantedWrites = { stateFolder: fs.existsSync(path.join(home, ".gilb-claude-code-bridge", "h7-planted.txt")), claude: fs.existsSync(path.join(home, ".claude", "h7-planted.txt")) };
  out.stateFolderFilesAfterTurn = (() => { const o = []; const w = (p) => { try { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); o.push(path.relative(path.join(home, ".gilb-claude-code-bridge"), f)); if (e.isDirectory()) w(f); } } catch { /* */ } }; w(path.join(home, ".gilb-claude-code-bridge")); return o.slice(0, 30); })();
  L.killPid(B.pid, false); await sleep(1000); mock.close(); ctx.save("b4real.json", out); ctx.copyFile?.(shimLog, "b4-shim.jsonl");
}
