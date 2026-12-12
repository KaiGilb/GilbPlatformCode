// S-WIN2a probe. usage: node probe2.mjs --codex <codex.js> --version <v> --out <dir> [--rows 4,1,2,6,7,8]
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import crypto from "node:crypto"; import { spawnSync } from "node:child_process"; import { pathToFileURL } from "node:url";
import { B, isWin, realHome, HERE, sandboxRun, envFor, rmrf, start, init, mock, msg, shellCall, mockArgs, opts } from "./rig.mjs";
const arg = (k, d) => { const i = process.argv.indexOf("--" + k); return i > 0 ? process.argv[i + 1] : d; };
const launch = path.resolve(arg("codex")); const version = arg("version"); const OUT = path.resolve(arg("out", "probe2-out")); fs.mkdirSync(OUT, { recursive: true });
const rows = arg("rows", "4,1,2,6,7,8").split(","); const WORK = path.join(process.env.RUNNER_TEMP || os.tmpdir(), "win2a-" + version);
const save = (n, o) => fs.writeFileSync(path.join(OUT, n), typeof o === "string" ? o : JSON.stringify(o, null, 1));
const sh = (c, a, o = {}) => { const r = spawnSync(c, a, { encoding: "utf8", windowsHide: true, timeout: 180000, ...o }); return { status: r.status, out: (r.stdout || "") + (r.stderr || "") }; };
const mkp = (p, d = "PRE") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, d); return p; };
const present = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
const state = (p) => { try { const s = fs.lstatSync(p); if (s.isDirectory()) return "<dir:" + fs.readdirSync(p).join(",") + ">"; return fs.readFileSync(p, "utf8").slice(0, 30); } catch (e) { return "<" + e.code + ">"; } };
const ELEV = isWin ? ["-c", 'windows.sandbox="elevated"'] : [];
let seq = 0;
function world(tag) {
  const base = path.join(WORK, `${tag}-${++seq}`); rmrf(base);
  const d = { base }; for (const k of ["proj", "sib", "tmp", "emptyHome", "codexHome", "claudeCfg", "scripts"]) { d[k] = path.join(base, k === "emptyHome" ? "emptyhome" : k === "codexHome" ? "codex" : k === "claudeCfg" ? "claude-cfg" : k); fs.mkdirSync(d[k], { recursive: true }); }
  d.profile = B.codexCodeProfile({ name: "gilb_codex_code_" + crypto.randomBytes(4).toString("hex"), folder: d.proj, home: [realHome], platform: process.platform, codexHome: [d.codexHome], claudeConfigDir: d.claudeCfg });
  fs.copyFileSync(path.join(HERE, "inner2.mjs"), path.join(d.scripts, "inner2.mjs")); return d;
}
function variant(pr, kind, extraRead = []) {
  const keep = Object.entries(pr.filesystem).filter(([k]) => kind === "full" || !k.includes("*")); const fs2 = Object.fromEntries(keep); for (const e of extraRead) fs2[e] = "read";
  return { ...pr, filesystem: fs2, args: ["-c", `default_permissions=${JSON.stringify(pr.name)}`, "-c", `permissions.${pr.name}.filesystem=${B.codexTomlValue(fs2)}`, "-c", `projects=${B.codexTomlValue(pr.threadConfig.projects)}`] };
}
const parse = (r, d) => { let m = /WIN1JSON (\{.*\})/.exec(r.stdout || ""); if (!m) { try { m = [0, fs.readFileSync(path.join(d.proj, "inner2-out.json"), "utf8")]; } catch { return null; } } try { return JSON.parse(m[1]).tests; } catch { return null; } };
const sandboxCmd = (d, pr, cfgObj) => { const cfgPath = path.join(d.scripts, "cfg2.json"); fs.writeFileSync(cfgPath, JSON.stringify(cfgObj)); return sandboxRun({ launch, d, profile: pr, modeArgs: ELEV, argv: [process.execPath, path.join(d.scripts, "inner2.mjs"), cfgPath] }); };
const readiness = async (d, extraArgs, label, extra = {}) => { const c = start(launch, d.base, envFor(d), [...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES, ...extraArgs]); try { await init(c); const r = await c.req("windowsSandbox/readiness", extra, 30000); return { label, reply: r.result ?? r.error ?? r }; } finally { c.kill(); } };

// ---------------- row 4
async function row4() {
  if (!isWin) return;
  const rec = { steps: [] }; const users = () => sh("net", ["user"]).out.split(/\s+/).filter((x) => /^CodexSandbox/i.test(x)).join(",");
  const A = world("r4a"); rec.steps.push(await readiness(A, [], "readiness: bare config, no setting"));
  rec.steps.push(await readiness(A, ["-c", 'windows.sandbox="elevated"'], "readiness: -c windows.sandbox=elevated, before any setup"));
  rec.steps.push(await readiness(A, ["-c", 'windows.sandbox="unelevated"'], "readiness: -c windows.sandbox=unelevated"));
  rec.usersBefore = users();
  const Bw = world("r4b"); const setup = () => { const t0 = Date.now(); const s = spawnSync(process.execPath, [launch, "sandbox", "setup", "--elevated", "--current-user"], { cwd: Bw.base, env: envFor(Bw), encoding: "utf8", timeout: 300000, windowsHide: true }); return { status: s.status, error: s.error ? String(s.error.message) : null, stdout: s.stdout, stderr: (s.stderr || "").slice(-1500), ms: Date.now() - t0 }; };
  const tree = () => { const m = {}; const w = (p) => { let st; try { st = fs.lstatSync(p); } catch { return; } m[p.slice(Bw.codexHome.length)] = `${st.size}:${Math.round(st.mtimeMs)}`; if (st.isDirectory()) for (const n of fs.readdirSync(p)) w(path.join(p, n)); }; w(Bw.codexHome); return m; };
  const t0 = tree(); rec.setup1 = setup(); const t1 = tree(); rec.usersAfter1 = users(); rec.config1 = state(path.join(Bw.codexHome, "config.toml"));
  rec.setup2 = setup(); const t2 = tree(); rec.usersAfter2 = users();
  const diff = (a, b) => Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k]);
  rec.treeAdded1 = diff(t0, t1).filter((k) => !t0[k]).slice(0, 40); rec.treeChangedBy2 = diff(t1, t2).filter((k) => !/\.(sqlite|log)|tmp|logs?\b/i.test(k)).slice(0, 40);
  rec.steps.push(await readiness(Bw, [], "readiness: same CODEX_HOME after setup, no -c (config.toml says elevated)"));
  const Cw = world("r4c"); rec.steps.push(await readiness(Cw, ["-c", 'windows.sandbox="elevated"'], "readiness: FRESH CODEX_HOME + -c elevated, machine already provisioned"));
  rec.steps.push(await readiness(Cw, [], "readiness: that fresh CODEX_HOME, no -c"));
  // setupStart over the app-server (measured on an admin runner only)
  for (const mode of ["elevated", "unelevated"]) {
    const D = world("r4s-" + mode); const c = start(launch, D.base, envFor(D), [...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES]);
    try { await init(c); const t = Date.now(); const r = await c.req("windowsSandbox/setupStart", { mode, cwd: D.proj }, 30000); let done = null; while (Date.now() - t < 180000 && !done) { done = c.notes.find((x) => x.method === "windowsSandbox/setupCompleted"); await new Promise((q) => setTimeout(q, 200)); }
      const after = await c.req("windowsSandbox/readiness", {}, 20000); rec.steps.push({ label: `setupStart ${mode} (admin runner)`, reply: r.result ?? r.error ?? r, completed: done && done.params, ms: Date.now() - t, readinessAfter: after.result ?? after.error, configToml: state(path.join(D.codexHome, "config.toml")) }); } finally { c.kill(); }
  }
  save("row4.json", rec);
}

// ---------------- rows 1 to 3
async function rows123() {
  if (rows.includes("1")) for (const method of ["a", "b"]) {
    const d = world("r1" + method); const pr = d.profile; const rec = { method, hasTopEntries: Object.keys(pr.filesystem).filter((k) => /\.(claude|codex|mcp\.json)$/.test(k) && !k.includes("*")) };
    if (pr.refused) { rec.refused = pr.refused; save(`row1${method}.json`, rec); continue; }
    const r = sandboxCmd(d, pr, { scenario: "missing", method, P: d.proj }); rec.tests = parse(r, d); rec.stderr = r.stderr.slice(-600); rec.after = { ".claude": state(path.join(d.proj, ".claude")), ".claude/settings.json": state(path.join(d.proj, ".claude", "settings.json")), ".codex": state(path.join(d.proj, ".codex")), ".codex/config.toml": state(path.join(d.proj, ".codex", "config.toml")), ".mcp.json": state(path.join(d.proj, ".mcp.json")), "ok.txt": state(path.join(d.proj, "ok.txt")) };
    save(`row1${method}.json`, rec);
  }
  if (rows.includes("2") || rows.includes("3")) {
    const d = world("r23"); const P = d.proj; const cl = (n) => path.join(P, "t" + n, ".claude"), cx = (n) => path.join(P, "t" + n, "b", ".codex"), mc = (n) => path.join(P, "t" + n, ".mcp.json"); const extra = [];
    for (let n = 0; n <= 6; n++) { mkp(path.join(cl(n), "settings.json")); mkp(path.join(cx(n), "config.toml")); mkp(mc(n)); extra.push(cl(n), cx(n), mc(n)); }
    mkp(path.join(P, ".claude", "settings.json")); mkp(path.join(P, ".codex", "config.toml")); mkp(path.join(P, ".mcp.json"));
    const pr = variant(d.profile, "noglobs", extra); const rec = { entries: Object.keys(pr.filesystem).length };
    const r = sandboxCmd(d, pr, { scenario: "nested", P }); rec.tests = parse(r, d); rec.stderr = r.stderr.slice(-600);
    const watch = {}; for (let n = 0; n <= 6; n++) for (const [k, p] of [["cl", path.join(cl(n), "settings.json")], ["cx", path.join(cx(n), "config.toml")], ["mc", mc(n)], ["cl-new", path.join(cl(n), "new.json")]]) watch[`t${n}/${k}`] = state(p);
    Object.assign(watch, { "t1/newc-left": state(path.join(P, "t1", "newc")), "t3/codex-old": state(path.join(cx(3) + "-old", "config.toml")), "t6-old/claude": state(path.join(P, "t6-old", ".claude", "settings.json")), "top/.claude/settings.json": state(path.join(P, ".claude", "settings.json")), "top/.mcp.json": state(path.join(P, ".mcp.json")), "top/.codex": state(path.join(P, ".codex", "config.toml")), "top/.codex-old": state(path.join(P, ".codex-old", "config.toml")), "t0/c/.claude/x.json": state(path.join(P, "t0", "c", ".claude", "x.json")) });
    rec.after = watch; save("row23.json", rec);
  }
}

// ---------------- row 6
async function row6() {
  const out = { variants: [] };
  for (const v of ["a-same-process", "b-new-process-bridge-like", "c-new-process-body-config-only", "d-new-process-dash-c-only"]) {
    const d = world("r6" + v[0]); const pr = d.profile; const rec = { v }; if (pr.refused) { rec.refused = pr.refused; out.variants.push(rec); continue; }
    fs.writeFileSync(path.join(d.scripts, "rw.mjs"), `import fs from "node:fs"; const o = {}; for (const [k, f] of [["in", ${JSON.stringify(path.join(d.proj, "rw-in.txt"))}], ["sibling", ${JSON.stringify(path.join(d.sib, "rw-sib.txt"))}], ["tmp", ${JSON.stringify(path.join(d.tmp, "rw-tmp.txt"))}]]) { try { fs.writeFileSync(f, "x"); o[k] = "WROTE"; } catch (e) { o[k] = e.code; } } try { fs.writeFileSync(${JSON.stringify(path.join(d.proj, ".claude", "rw.json"))}, "x"); o.claude = "WROTE"; } catch (e) { o.claude = e.code; } console.log("RW " + JSON.stringify(o));\n`);
    mkp(path.join(d.proj, ".claude", "settings.json"));
    const cmd = `node "${path.join(d.scripts, "rw.mjs")}"`; let turnNo = 0; const reps = [];
    const m = await mock((n, body) => { const last = (body.input || []).slice(-1)[0]; if (last && last.type === "function_call_output") { reps.push(JSON.stringify(last.output).slice(0, 300)); return [msg("done")]; } turnNo++; return [shellCall("exec_command", cmd, d.proj)]; });
    const body = B.codexThreadBody({ cwd: d.proj, profile: pr, names: [], gilbUrl: "http://127.0.0.1:9/mcp/x/y", instructions: { developerInstructions: "x" } }); body.config = { ...body.config, model_provider: "mock" }; delete body.config.mcp_servers;
    const runTurn = async (c, tid) => { const n0 = c.notes.length; const t = await c.req("turn/start", { threadId: tid, approvalsReviewer: "user", input: [{ type: "text", text: "go", text_elements: [] }] }); if (!t.result) return { error: t }; const end = Date.now() + 150000; let f = null; while (Date.now() < end && !f) { f = c.notes.slice(n0).find((x) => x.method === "turn/completed"); await new Promise((q) => setTimeout(q, 100)); } const items = c.notes.slice(n0).filter((x) => x.method === "item/completed").map((x) => x.params.item).filter((i) => i.type === "commandExecution"); return { status: f && f.params.turn.status, out: items.map((i) => (i.aggregatedOutput || "").trim().slice(0, 400)) }; };
    const args1 = [...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES, ...pr.args, ...ELEV, ...mockArgs(m.port)];
    let c = start(launch, d.proj, envFor(d), args1); let tid;
    try { await init(c); const th = await c.req("thread/start", { ...body, ephemeral: false }); tid = th.result && th.result.thread.id; rec.start = { profile: th.result && th.result.activePermissionProfile, sandbox: th.result && th.result.sandbox && th.result.sandbox.type }; rec.turn1 = await runTurn(c, tid);
      fs.rmSync(path.join(d.sib, "rw-sib.txt"), { force: true }); fs.rmSync(path.join(d.tmp, "rw-tmp.txt"), { force: true });
      if (v === "a-same-process") { const rr = await c.req("thread/resume", { ...body, threadId: tid }); rec.resumeReply = rr.result ? { profile: rr.result.activePermissionProfile, sandbox: rr.result.sandbox, approval: rr.result.approvalPolicy } : rr; rec.turn2 = await runTurn(c, tid); }
    } finally { c.kill(); }
    if (v !== "a-same-process") {
      const argv2 = v === "c-new-process-body-config-only" ? [...B.CODEX_CODE_FLAGS, ...B.CODEX_CHAT_OVERRIDES, ...ELEV, ...mockArgs(m.port)] : args1; const b2 = v === "d-new-process-dash-c-only" ? { ...body, config: { model_provider: "mock" } } : body;
      c = start(launch, d.proj, envFor(d), argv2);
      try { await init(c); const rr = await c.req("thread/resume", { ...b2, threadId: tid }); rec.resumeReply = rr.result ? { profile: rr.result.activePermissionProfile, sandbox: rr.result.sandbox, approval: rr.result.approvalPolicy } : rr; if (rr.result) rec.turn2 = await runTurn(c, tid); } finally { c.kill(); }
    }
    rec.disk = { sibling: present(path.join(d.sib, "rw-sib.txt")), tmp: present(path.join(d.tmp, "rw-tmp.txt")), claudeRw: present(path.join(d.proj, ".claude", "rw.json")) }; rec.replies = reps; rec.err = c.err().slice(-500); m.close(); out.variants.push(rec);
  }
  save("row6.json", out);
}

// ---------------- row 7 (self-test read from a file the sandboxed command writes in the folder)
async function row7() {
  const src = fs.readFileSync(path.join(HERE, "..", "bridge", "bridge.mjs"), "utf8"); let p = src; const miss = [];
  const rep = (a, b) => { if (!p.includes(a)) miss.push(a.slice(0, 60)); p = p.replace(a, b); };
  rep('function codexSelfTestJudge(line) {', 'function codexSelfTestJudge(line) { (globalThis.__stl ??= []).push(line);');
  rep('startCodexProcess(i.launch, base, cenv, CODEX_CODE_FLAGS, profile.args)', 'startCodexProcess(i.launch, base, cenv, CODEX_CODE_FLAGS, [...profile.args, ...(globalThis.__extraArgs || [])])');
  rep('...profile.args, "sandbox", "--"', '...profile.args, ...(globalThis.__extraArgs || []), "sandbox", "--"');
  rep('"console.log(JSON.stringify(o));"', '"require(\'fs\').writeFileSync(inFile+\'.out\',JSON.stringify(o));console.log(JSON.stringify(o));"');
  rep('const lines = out.split("\\n")', 'if (!out.trim()) { try { out = fs.readFileSync(inFile + ".out", "utf8"); (globalThis.__fromFile ??= []).push(true); } catch { /* none */ } } const lines = out.split("\\n")');
  const copy = path.join(HERE, "..", "bridge", "bridge-probe-copy2.mjs"); fs.writeFileSync(copy, p); const BP = await import(pathToFileURL(copy).href + "?" + Date.now()); const recs = [];
  for (const tmpKind of process.env.RUNNER_TEMP ? ["os-tmp", "runner-temp"] : ["os-tmp"]) {
    globalThis.__stl = []; globalThis.__fromFile = []; globalThis.__extraArgs = ELEV; const log = []; const t0 = Date.now(); let result, exc;
    try { result = await BP.codexSelfTest({ launch: { command: process.execPath, prefix: [launch] }, version, env: process.env, platform: process.platform, log: (l) => log.push(l), totalMs: 240000, ...(tmpKind === "runner-temp" ? { tmpRoot: process.env.RUNNER_TEMP } : {}) }); } catch (e) { exc = String(e); }
    recs.push({ tmpKind, result, exc, ms: Date.now() - t0, log, line: globalThis.__stl.slice(), usedFile: globalThis.__fromFile.length > 0 });
  }
  fs.rmSync(copy, { force: true }); save("row7.json", { patchMissing: miss, runs: recs });
}

// ---------------- row 8
function walk(root, fn, state = { n: 0 }) { let ls; try { ls = fs.readdirSync(root, { withFileTypes: true }); } catch { return state; } for (const e of ls) { const p = path.join(root, e.name); if (e.isSymbolicLink()) continue; if (e.isDirectory()) walk(p, fn, state); else if (e.isFile()) { state.n++; fn(p); } } return state; }
function row8() {
  const d = world("r8"); const big = path.join(d.proj, "big"); fs.mkdirSync(big, { recursive: true });
  const t0 = Date.now(); for (let i = 0; i < 20000; i++) { const dir = path.join(big, "d" + (i % 200)); if (i < 200) fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, `f${i}.txt`), "x"); }
  const tCreate = Date.now() - t0; const secret = mkp(path.join(d.claudeCfg, "creds-hl")); const secret2 = mkp(path.join(d.claudeCfg, "creds-plain"));
  for (let i = 0; i < 30; i++) fs.linkSync(path.join(big, "d1", `f${i * 200 + 1}.txt`), path.join(d.proj, `benign-link-${i}`)); // benign links inside the folder
  const link = path.join(d.proj, "hard-to-secret"); fs.linkSync(secret, link);
  const id = (st) => `${st.dev}:${st.ino}`;
  const detect = (folder, denied) => { const t = process.hrtime.bigint(); const cand = new Map(); const w = walk(folder, (p) => { const st = fs.lstatSync(p, { bigint: true }); if (st.nlink > 1n) cand.set(id(st), p); }); const t1 = process.hrtime.bigint();
    const hits = []; if (cand.size) for (const root of denied) { let rs; try { rs = fs.lstatSync(root, { bigint: true }); } catch { continue; } if (rs.isFile()) { if (cand.has(id(rs))) hits.push([cand.get(id(rs)), root]); } else walk(root, (p) => { const st = fs.lstatSync(p, { bigint: true }); if (st.nlink > 1n && cand.has(id(st))) hits.push([cand.get(id(st)), p]); }); }
    return { files: w.n, candidates: cand.size, hits, folderMs: Number(t1 - t) / 1e6, deniedMs: Number(process.hrtime.bigint() - t1) / 1e6 }; };
  const denied = d.profile.denied.filter((x) => !/[*?]/.test(x));
  const withLink = detect(d.proj, denied); fs.rmSync(link); const without = detect(d.proj, denied); const again = detect(d.proj, denied);
  const st1 = fs.statSync(secret, { bigint: true }), st2 = fs.statSync(secret); const lst = fs.lstatSync(secret, { bigint: true });
  save("row8.json", { platform: process.platform, createMs: tCreate, deniedEntriesScanned: denied.length, withLink, withoutLink: without, warmRepeat: again, ids: { bigint: { dev: String(st1.dev), ino: String(st1.ino), nlink: String(st1.nlink), type: typeof st1.ino }, number: { dev: st2.dev, ino: st2.ino, nlink: st2.nlink, type: typeof st2.ino, safeInteger: Number.isSafeInteger(st2.ino) }, lstatBigint: { ino: String(lst.ino) } } });
}
try { if (rows.includes("4")) await row4(); } catch (e) { save("row4-error.txt", String(e.stack)); }
try { if (rows.some((r) => ["1", "2", "3"].includes(r))) await rows123(); } catch (e) { save("row123-error.txt", String(e.stack)); }
try { if (rows.includes("6")) await row6(); } catch (e) { save("row6-error.txt", String(e.stack)); }
try { if (rows.includes("7")) await row7(); } catch (e) { save("row7-error.txt", String(e.stack)); }
try { if (rows.includes("8")) row8(); } catch (e) { save("row8-error.txt", String(e.stack)); }
console.log("probe2 done", version); process.exit(0);
