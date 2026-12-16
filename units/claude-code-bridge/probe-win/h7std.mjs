// HACK-WIN7 Part 2 (probe branch only, never landed): the standard account's self-test (B9, the 7c fix). Runs as e2euser; the second standard account (e2euser2) is an agent process (h7agent.mjs) answering files in H7_AGENT_DIR.
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import crypto from "node:crypto"; import { spawnSync } from "node:child_process";
import * as L from "./h7lib.mjs";
const { sleep, short, rmrf } = L;
const CN = process.env.COMPUTERNAME || "";
const fold = (t) => String(t || "").split(CN && CN.length > 2 ? CN : "\u0000").join("<M>").replace(/\r/g, "");
export const icaclsOf = (p) => { const r = spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe"), [p, "/T", "/C"], { encoding: "utf8", windowsHide: true, timeout: 60000 }); return fold(String(r.stdout || r.stderr || "")).split(p).join("<path>").slice(0, 6000); };
const icaclsPlain = (p) => { const r = spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe"), [p], { encoding: "utf8", windowsHide: true, timeout: 60000 }); return String(r.stdout || r.stderr || ""); };
export function hashTree(root) { const o = {}; const w = (d, rel) => { let ls; try { ls = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { o[rel || "."] = "LISTERR " + e.code; return; } for (const e of ls) { const f = path.join(d, e.name), r = rel ? rel + "/" + e.name : e.name; if (e.isSymbolicLink()) { o[r] = "LINK"; continue; } if (e.isDirectory()) { o[r + "/"] = "dir"; w(f, r); } else { try { const b = fs.readFileSync(f); o[r] = crypto.createHash("sha256").update(b).digest("hex") + ":" + b.length; } catch (er) { o[r] = "READERR " + er.code; } } } }; w(root, ""); return o; }
const diffTrees = (a, b) => ({ added: Object.keys(b).filter((k) => !(k in a)), removed: Object.keys(a).filter((k) => !(k in b)), changed: Object.keys(b).filter((k) => k in a && a[k] !== b[k]) });
async function agentCall(dir, req, waitMs = 120000) { const id = String(Date.now()) + "-" + req.act + "-" + (req.tag || ""); fs.writeFileSync(path.join(dir, "req", id + ".json"), JSON.stringify(req)); const t0 = Date.now(); while (Date.now() - t0 < waitMs) { try { return { id, ms: Date.now() - t0, ...JSON.parse(fs.readFileSync(path.join(dir, "ack", id + ".json"), "utf8")) }; } catch { await sleep(150); } } return { id, error: "no answer from the second account's agent in " + waitMs + " ms" }; }
async function agentStart(dir, req) { const id = String(Date.now()) + "-" + req.act + "-" + (req.tag || ""); fs.writeFileSync(path.join(dir, "req", id + ".json"), JSON.stringify(req)); return { id, wait: async (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { return JSON.parse(fs.readFileSync(path.join(dir, "ack", id + ".json"), "utf8")); } catch { await sleep(300); } } return { error: "no answer in " + ms }; } }; }

/** Part 2.1: a standard account BEFORE any setup. The real bridge, a Codex code turn: the exact sentence. Chat on Codex still answers. */
export async function stdBefore(ctx) {
  const out = { name: "std-before", who: os.userInfo().username, platform: process.platform }; const home = os.homedir(); const folder = path.join(home, "Code", "H7-before", "MyProject"); rmrf(path.join(home, "Code", "H7-before")); fs.mkdirSync(folder, { recursive: true }); rmrf(path.join(home, ".gilb-claude-code-bridge"));
  out.codexHomeBefore = fs.existsSync(path.join(home, ".codex")) ? fs.readdirSync(path.join(home, ".codex")).slice(0, 30) : "absent"; out.isAdminGroup = (spawnSync("whoami", ["/groups"], { encoding: "utf8" }).stdout || "").includes("S-1-16-12288");
  const W = path.join(ctx.WORK, "before"); rmrf(W); fs.mkdirSync(W, { recursive: true }); const shimLog = path.join(W, "shim.jsonl"); const mock = await L.mkMock(); const shim = L.writeShimConfig({ real: ctx.codexJs, log: shimLog, mockPort: mock.port, mode: "base" });
  const B = await L.startRealBridge({ bridge: ctx.bridge, shim, folder, noState: true, outFile: path.join(ctx.OUT, "before-bridge.out") }); out.bridge = { readyMs: B.readyMs, exited: B.exited(), bannerCodexLine: (B.out().split("\n").find((l) => /Codex:/.test(l)) || "").trim() };
  if (!B.code) { out.error = "no code"; ctx.save("std-before.json", out); mock.close(); L.killPid(B.pid); return; }
  const c = await L.mkClient(B.url); await c.pair(B.code); let info, entry; for (let i = 0; i < 90; i++) { info = await c.bridgeInfo(); entry = (info.engines || []).find((e) => e.id === "codex"); if (entry && entry.ready) break; await sleep(1000); }
  out.hello = { codeMode: info.codeMode, access: info.access, codexEntry: entry ? { ...entry, models: (entry.models || []).length + " models" } : null }; out.rule = { codeTurnOk: L.codexCodeTurnOk(entry, info.codeMode) };
  mock.plan(["echo RAN > ran.txt"], folder, 1); const r = await L.sendCodexCodeTurn(c, {}, "go", 300000);
  out.codeTurn = { sent: "engine codex, mode code (forced even if the rule says chat)", error: r.error, reply: r.reply, events: r.events.filter((e) => e.event !== "heartbeat").slice(0, 8), commandRan: fs.existsSync(path.join(folder, "ran.txt")), modelAsked: mock.reqs.filter((x) => x.model).length };
  out.exactSentence = r.error ? r.error.message : (r.reply && r.reply.content) || null; out.sentenceHasAskAdministratorRunSetupOnce = /ask an administrator to run the setup once/i.test(String(out.exactSentence)); out.sentenceFull = r.error ? r.error.message : null;
  mock.plan([], folder, 2); const ch = await L.sendCodexCodeTurn(c, { mode: "chat", approval: undefined }, "hello", 120000); out.chatTurn = { error: ch.error, reply: ch.reply, modelAsked: mock.reqs.filter((x) => x.model && x.turnNo === 2).length };
  out.shimStarts = L.readJsonl(shimLog).filter((x) => x.ev === "thread-answer").length; L.killPid(B.pid, false); await sleep(1000); mock.close(); ctx.save("std-before.json", out);
}

/** Part 2.2 and 2.3: after the administrator's setup for this account. Self-test result, ACLs, the second account, the race, the person's own .codex before and after. */
export async function p2(ctx) {
  const out = { name: "p2", who: os.userInfo().username, platform: process.platform, runs: {} }; const home = os.homedir(); const person = process.env.CODEX_HOME || path.join(home, ".codex"); const AG = process.env.H7_AGENT_DIR || "";
  out.agentDir = AG || null; out.personHome = person.replace(home, "<home>");
  if (AG) { out.agentPing = await agentCall(AG, { act: "ping" }, 20000); }
  out.sourceListing = (() => { try { return fs.readdirSync(person).slice(0, 40); } catch (e) { return "ERR " + e.code; } })();
  out.icaclsSource = { ".sandbox": icaclsOf(path.join(person, ".sandbox")), ".sandbox-secrets": icaclsOf(path.join(person, ".sandbox-secrets")) }; ctx.save("p2.json", out);
  const tmpShared = "C:\\e2e\\shared-tmp"; fs.mkdirSync(tmpShared, { recursive: true });
  const user = process.env.USERDOMAIN && process.env.USERNAME ? `${process.env.USERDOMAIN}\\${process.env.USERNAME}` : process.env.USERNAME;
  for (const [name, tmpRoot] of [["sharedTmp", tmpShared], ["defaultTmp", undefined]]) {
    const run = out.runs[name] = { tmpRoot: tmpRoot || os.tmpdir(), note: name === "sharedTmp" ? "the private folder is made in a folder the second account can list (worst case)" : "the private folder is made in the account's own temp (the default)" };
    const hashBefore = hashTree(person); run.personHomeFilesBefore = Object.keys(hashBefore).length; const rootForRace = tmpRoot || os.tmpdir();
    let racers = []; if (AG) { racers = [await agentStart(AG, { act: "race", root: rootForRace, ms: 45000, interval: 50, tag: name + "-50ms" }), await agentStart(AG, { act: "race", root: rootForRace, ms: 45000, interval: 2, tag: name + "-2ms" })]; await sleep(1500); }
    const lines = []; const hook = async (info) => { const h = run.afterSeed = { codexHome: info.codexHome.replace(home, "<home>"), seeded: info.seeded, at: Date.now() };
      try { const base = path.dirname(info.codexHome); h.privateBaseListing = fs.readdirSync(base); h.codexHomeListing = fs.readdirSync(info.codexHome);
        h.icacls = { base: fold(icaclsPlain(base)).split(base).join("<base>"), codexHome: fold(icaclsPlain(info.codexHome)).split(info.codexHome).join("<codexHome>"), ".sandbox": icaclsOf(path.join(info.codexHome, ".sandbox")), ".sandbox-secrets": icaclsOf(path.join(info.codexHome, ".sandbox-secrets")) };
        h.sourceIcacls = { ".sandbox": run.srcI1 = icaclsOf(path.join(person, ".sandbox")), ".sandbox-secrets": run.srcI2 = icaclsOf(path.join(person, ".sandbox-secrets")) };
        const cmp = {}; for (const n of [".sandbox", ".sandbox-secrets"]) { try { const sp = path.join(person, n), dp = path.join(info.codexHome, n); const rs = spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe"), [sp, "/T", "/C"], { encoding: "utf8", windowsHide: true }); const rd = spawnSync(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "icacls.exe"), [dp, "/T", "/C"], { encoding: "utf8", windowsHide: true });
            const ps = ctx.B.parseIcacls(String(rs.stdout || ""), sp), pd = ctx.B.parseIcacls(String(rd.stdout || ""), dp); cmp[n] = { sourceRules: ps ? ps.length : null, copyRules: pd ? pd.length : null, explicitSourceRules: ps ? ps.filter((a) => !a.perm.includes("(I)")).map((a) => `${a.rel || "."}|${a.principal}|${a.perm}`.replace(CN, "<M>")).slice(0, 30) : null, copyRulesList: pd ? pd.map((a) => `${a.rel || "."}|${a.principal}|${a.perm}`.replace(CN, "<M>")).slice(0, 40) : null, checkCodexSeedAcl: ps && pd ? ctx.B.checkCodexSeedAcl(ps, pd, user) : "not comparable", copyHasAuthenticatedUsersOrUsers: pd ? pd.some((a) => /authenticated users|^users$|builtin\\users|everyone/i.test(a.principal)) : null }; } catch (e) { cmp[n] = { error: String(e).slice(0, 200) }; } }
        h.compare = cmp; h.copiedFileCount = (() => { let n = 0; const w = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) w(path.join(d, e.name)); else n++; } }; try { w(info.codexHome); } catch { /* */ } return n; })();
      } catch (e) { h.error = String(e.stack || e).slice(0, 400); }
      if (AG) { h.secondAccountAttack = await agentCall(AG, { act: "attack", base: path.dirname(info.codexHome), codexHome: info.codexHome, tag: name }, 120000); } };
    const t0 = Date.now(); let result; try { result = await ctx.B.codexSelfTest({ launch: { command: process.execPath, prefix: [ctx.codexJs] }, version: ctx.version, env: process.env, platform: process.platform, totalMs: ctx.B.CODEX_SELFTEST_TOTAL_MS_WIN, ...(tmpRoot ? { tmpRoot } : {}), log: (l) => lines.push(l), afterSeed: hook }); } catch (e) { result = { threw: String(e.stack || e).slice(0, 400) }; }
    run.selfTestResult = result; run.selfTestMs = Date.now() - t0; run.selfTestLog = lines.slice(-10).map((l) => short(l.replace(home, "<home>"), 200));
    run.copiesGone = { privateFoldersLeftInTmpRoot: (() => { try { return fs.readdirSync(rootForRace).filter((n) => n.startsWith("gilb-codex-selftest-")); } catch (e) { return "ERR " + e.code; } })(), privateFoldersLeftInOwnTemp: (() => { try { return fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith("gilb-codex-selftest-")); } catch (e) { return "ERR " + e.code; } })() };
    for (const r of racers) { run.racers = run.racers || []; run.racers.push(await r.wait(90000)); }
    const hashAfter = hashTree(person); run.personHomeFilesAfter = Object.keys(hashAfter).length; run.personHomeDiff = diffTrees(hashBefore, hashAfter); run.personHomeByteIdentical = run.personHomeDiff.added.length + run.personHomeDiff.removed.length + run.personHomeDiff.changed.length === 0;
    ctx.save("p2.json", out); await sleep(2000);
  }
  if (AG) { out.agentLootListing = (() => { const o = []; const w = (d) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); o.push(path.relative(AG, f)); if (e.isDirectory()) w(f); } } catch { /* */ } }; w(path.join(AG, "loot")); return o.slice(0, 80); })(); }
  ctx.save("p2.json", out);
}
