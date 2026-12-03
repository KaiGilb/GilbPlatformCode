// @vitest-environment node
/**
 * Long jobs (Batch L1, 2026-12-03): the crash net of a bridge started as a program, the tool budget of a live job, and keeping the Mac awake.
 * Spec: Background job runtime — V2 Job.Survival (% of code jobs up to 10 h that end only by their own end or Stop; Goal 100 %, Tolerable 95 %):
 * one stray socket error, a spent tool budget, or an idle-sleeping Mac must not end a job of hours. Brief: batch-L1.md, parts 1 to 3.
 *
 * MOCK unless a test says REAL: the bridge is the built bridge/bridge.mjs, the CLI is the puppet fake-claude-stream.mjs. The crash-net tests start the built
 * bridge as a REAL child process (node bridge.mjs) and cause REAL faults in it through a test-only preload (bgLong.preload.mjs: a real TCP reset with no
 * error listener, a real uncaught TypeError); the CLI is still the puppet. The one caffeinate test marked REAL runs the real /usr/bin/caffeinate on macOS and looks with `ps`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createBridge, errorForLog, isSurvivableSocketError, installCrashNet } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

// WHY: a stand-in that starts slowly on a loaded machine (other suites run beside this one) took B3 past vitest's 5 s; the waits below have their own, shorter limits.
vi.setConfig({ testTimeout: 30_000 });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const STREAM = path.join(HERE, "fake-claude-stream.mjs");
const PRELOAD = path.join(HERE, "bgLong.preload.mjs");
const BUILT = path.join(HERE, "..", "bridge", "bridge.mjs");
const APP = "http://localhost:5197";
const WIN = process.platform === "win32";
const MAC = process.platform === "darwin";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  for (let i = 0; i < ms / 15; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error("timed out waiting");
};
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

/** Reads a server-sent-events response into frames { id, event, data }. */
function readFrames(res) {
  const o = { frames: [], ended: false, status: res.status, ctl: new AbortController() };
  o.abort = () => o.ctl.abort();
  void (async () => {
    let buf = "";
    try {
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += Buffer.from(value).toString("utf8");
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const fr = {};
          for (const l of block.split("\n")) {
            if (l.startsWith("id: ")) fr.id = Number(l.slice(4));
            else if (l.startsWith("event: ")) fr.event = l.slice(7);
            else if (l.startsWith("data: ")) fr.data = JSON.parse(l.slice(6));
          }
          if (fr.event) o.frames.push(fr);
        }
      }
    } catch { /* aborted by the test */ }
    o.ended = true;
  })();
  o.of = (event) => o.frames.filter((x) => x.event === event);
  return o;
}

// ---------------------------------------------------------------------------------------------------------------------
// In-process bridge (budget and caffeinate tests)
// ---------------------------------------------------------------------------------------------------------------------
let dir, bridge, base, secret, f, lines;
const opened = [];
const headers = (s = secret) => ({ "content-type": "application/json", "x-bridge-secret": s });
const post = (p, body, s = secret) => fetch(`${base}${p}`, { method: "POST", headers: headers(s), body: JSON.stringify(body) });
const rows = (event) => (fs.existsSync(f.log) ? fs.readFileSync(f.log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
const ctl = (cmd) => fs.appendFileSync(f.ctl, JSON.stringify(cmd) + "\n");
async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-long-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(path.join(ws, "ProjA"), { recursive: true });
  fs.mkdirSync(path.join(ws, "ProjB"), { recursive: true });
  f = { log: path.join(dir, "claude.log"), ctl: path.join(dir, "ctl") };
  lines = [];
  const env = { ...process.env, FAKE_CLAUDE_LOG: f.log, FAKE_STREAM_CTL: f.ctl, FAKE_STREAM_MANUAL: "1", ...extra.env };
  bridge = createBridge({
    port: 0, claudeBin: STREAM, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", killGraceMs: 300, snapshotMs: 40, liveCloseGraceMs: 60_000, pageGraceMs: 400,
    log: (l) => lines.push(l), ...extra.opts, env,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await res.json()).secret;
}
afterEach(async () => {
  for (const o of opened.splice(0)) o.abort();
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});
/** A page starts a code turn and keeps its stream. `live: false` is the one-shot turn. */
async function startTurn(body = {}) {
  const ctlr = new AbortController();
  const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: headers(), body: JSON.stringify({ system: "s", prompt: "work", mode: "code", live: true, ...body }) });
  if (res.status !== 200) return { status: res.status, body: await res.json() };
  const t = readFrames(res);
  t.ctl = ctlr;
  opened.push(t);
  await until(() => t.frames.some((x) => x.event === "turn_started"));
  t.turnId = t.frames.find((x) => x.event === "turn_started").data.turnId;
  return t;
}
const postInput = (turnId, text, extra = {}) => post(`/v1/turns/${turnId}/input`, { text, ...extra });
const cancel = (turnId) => post("/v1/turn/cancel", { turnId });
const messages = (t) => t.of("message");
const replyText = (reply) => reply?.content?.[0]?.text ?? JSON.stringify(reply);

describe("the tool budget of a live job starts again at each message the person sends into it", () => {
  const TOOLS = [{ name: "list_vaults", description: "list", inputSchema: { type: "object", properties: {} } }];
  const ctx = { principal: "https://person.example/profile#me", userText: "work", fields: { turnId: "plat-turn-1", contentVaultIds: ["https://v.example/a"], agent: "Agent.Coder" } };
  /** A page: claims and answers every tool_request it sees on the stream. */
  function runner(o, pageId) {
    const seen = new Set();
    const r = { stopped: false };
    void (async () => {
      while (!r.stopped) {
        for (const fr of o.of("tool_request")) {
          if (seen.has(fr.data.id)) continue;
          seen.add(fr.data.id);
          void (async () => {
            const c = await post("/v1/tool-claim", { turnId: o.turnId, id: fr.data.id, pageId });
            if (c.status !== 200) return;
            await post("/v1/tool-result", { turnId: o.turnId, id: fr.data.id, result: JSON.stringify({ ran: fr.data.id }), isError: false, pageId });
          })();
        }
        await sleep(10);
      }
    })();
    return r;
  }
  /** The CLI calls a platform tool; what it got back. */
  async function cliCall(ref) {
    ctl({ cmd: "mcp", ref, tool: "list_vaults", arguments: {} });
    return (await until(() => rows("mcp-result").find((r) => r.ref === ref))).reply;
  }
  const refused = (reply) => reply.isError === true && /used all its tool rounds/.test(replyText(reply));
  const PAGE = "page-01-abcdefghij";

  // Spec: V2 Job.Survival — a job of hours is not ended for good by its 600th tool call.
  it("B1 after the budget is spent every call is refused; a message with a new platformTurnId (202) gives a fresh budget, and it is spent and announced again", async () => {
    await start({ opts: { maxToolCalls: 3 } });
    const t = await startTurn({ tools: TOOLS, pageId: PAGE, toolContext: ctx });
    t.turnId ??= "";
    await until(() => rows("stdin").length >= 1);
    runner(t, PAGE);
    for (const n of [1, 2, 3]) expect(refused(await cliCall(`c${n}`))).toBe(false);
    expect(refused(await cliCall("c4"))).toBe(true);
    expect(refused(await cliCall("c4b"))).toBe(true); // nothing renews it by itself
    // WHY wait first: the event travels on the page's stream and may arrive after the tool answer (1 of 6 full suites, 2026-12-03, load 30: "length 2 but got 1"); then the count is exact.
    await until(() => t.of("budget_spent").length >= 1);
    expect(t.of("budget_spent")).toHaveLength(1);
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "r1" });
    await until(() => messages(t).length === 1);
    expect(messages(t)[0].data.budgetSpent).toBe(true);
    const r = await postInput(t.turnId, "go on", { platformTurnId: "plat-turn-2" });
    expect(r.status).toBe(202);
    for (const n of [5, 6, 7]) expect(refused(await cliCall(`c${n}`))).toBe(false); // a full budget of 3 again
    expect(refused(await cliCall("c8"))).toBe(true);
    await until(() => t.of("budget_spent").length >= 2);
    expect(t.of("budget_spent")).toHaveLength(2);
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "r2" });
    await until(() => messages(t).length === 2);
    expect(messages(t)[1].data.budgetSpent).toBe(true);
    await cancel(t.turnId);
  });

  // Spec: V2 — the new budget is for a message that reached the CLI, and for nothing else.
  it("B2 a message that is refused (400) gives no new budget, and the message after the reset carries no budgetSpent mark", async () => {
    await start({ opts: { maxToolCalls: 2 } });
    const t = await startTurn({ tools: TOOLS, pageId: PAGE, toolContext: ctx });
    await until(() => rows("stdin").length >= 1);
    runner(t, PAGE);
    await cliCall("c1");
    await cliCall("c2");
    expect(refused(await cliCall("c3"))).toBe(true);
    expect((await postInput(t.turnId, "   ")).status).toBe(400);
    expect(refused(await cliCall("c3b"))).toBe(true);
    const missing = await fetch(`${base}/v1/turns/nosuchturn/input`, { method: "POST", headers: headers(), body: JSON.stringify({ text: "x" }) });
    expect(missing.status).toBe(404);
    expect(refused(await cliCall("c3c"))).toBe(true);
    expect((await postInput(t.turnId, "go on", { platformTurnId: "plat-turn-2" })).status).toBe(202);
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "fresh" });
    await until(() => messages(t).length === 1);
    expect(messages(t)[0].data.budgetSpent).toBeUndefined(); // the budget is not spent in the new message
    await cancel(t.turnId);
  });


  // Spec: V2 — the bridge's count and the platform's turnId move together: no new turnId, no new count.
  it("B4 a message with no platformTurnId (an older page), or with the one the job already has, renews nothing", async () => {
    await start({ opts: { maxToolCalls: 2 } });
    const t = await startTurn({ tools: TOOLS, pageId: PAGE, toolContext: ctx });
    await until(() => rows("stdin").length >= 1);
    runner(t, PAGE);
    await cliCall("c1");
    await cliCall("c2");
    expect(refused(await cliCall("c3"))).toBe(true);
    expect((await postInput(t.turnId, "no id")).status).toBe(202);
    expect(refused(await cliCall("c4"))).toBe(true);
    expect((await postInput(t.turnId, "same id", { platformTurnId: "plat-turn-1" })).status).toBe(202); // the job's own first id
    expect(refused(await cliCall("c5"))).toBe(true);
    await cancel(t.turnId);
  });

  // Spec: V2 — a one-shot turn is unchanged: its budget is per turn, a queued message does not renew it.
  it("B3 a one-shot turn keeps its budget for the whole turn: a queued message (409) renews nothing", async () => {
    await start({ opts: { maxToolCalls: 2 }, env: { FAKE_STREAM_NESTED_HANG: "1" } });
    const t = await startTurn({ live: false, tools: TOOLS });
    await until(() => rows("nested").length >= 1 || rows("run").length >= 1);
    const answerAll = setInterval(() => {
      for (const fr of t.of("tool_request")) if (!fr.done) { fr.done = true; void post("/v1/tool-result", { turnId: t.turnId, id: fr.data.id, result: "{}", isError: false }); }
    }, 10);
    try {
      await cliCall("c1");
      await cliCall("c2");
      expect(refused(await cliCall("c3"))).toBe(true);
      const r = await postInput(t.turnId, "go on");
      expect(r.status).toBe(409);
      expect((await r.json()).queued).toBe(true);
      expect(refused(await cliCall("c4"))).toBe(true);
    } finally {
      clearInterval(answerAll);
    }
    await cancel(t.turnId);
  });
});

describe("a message of the person is a new platform turn (part 5): the platform counts 600 rounds per turnId", () => {
  // The stub platform counts rounds per turnId like the real one (GilbPlatform src/routes/ai-claude-code.ts: rounds += 1 per call, over 600 the answer is ROUNDS_USED_ANSWER, whatever
  // the call), measured against the REAL routes in batch P1. The bridge's own budget is set high here so that only the platform's count decides.
  const ROUNDS_USED = "ROUNDS_USED_ANSWER";
  const LIMIT = 600;
  const TOOLS = [{ name: "list_vaults", description: "list", inputSchema: { type: "object", properties: {} } }, { name: "run_named_role", description: "hand off", inputSchema: { type: "object", properties: {} } }];
  const FIRST = "plat-turn-first";
  const ctx = { principal: "https://person.example/profile#me", userText: "work", fields: { turnId: FIRST, contentVaultIds: ["https://v.example/a"], agent: "Agent.Coder" } };
  const pageName = (n) => `page-${String(n).padStart(2, "0")}-abcdefghij`;
  let rounds; // turnId -> calls the stub platform has counted
  let seenIds; // every claim answer: { id, turnId }
  /** A page: claims each tool_request and runs it on the stub platform, under the turnId the claim gave it. */
  function runner(o, pageId) {
    const seen = new Set();
    const r = { stopped: false, stop() { r.stopped = true; } };
    void (async () => {
      while (!r.stopped) {
        for (const fr of o.of("tool_request")) {
          if (seen.has(fr.data.id)) continue;
          seen.add(fr.data.id);
          void (async () => {
            const c = await post("/v1/tool-claim", { turnId: o.turnId, id: fr.data.id, pageId });
            if (c.status !== 200) return;
            const { toolContext } = await c.json();
            const tid = toolContext.fields.turnId;
            seenIds.push({ id: fr.data.id, name: fr.data.name, turnId: tid });
            rounds.set(tid, (rounds.get(tid) ?? 0) + 1);
            const text = rounds.get(tid) > LIMIT ? ROUNDS_USED : JSON.stringify({ ran: fr.data.id, turnId: tid });
            if (!r.stopped) await post("/v1/tool-result", { turnId: o.turnId, id: fr.data.id, result: text, isError: false, pageId });
          })();
        }
        await sleep(10);
      }
    })();
    return r;
  }
  /** `n` calls of the CLI, 50 at a time; resolves with how many the platform refused. */
  async function burst(n, tag, tool = "list_vaults") {
    let spent = 0;
    for (let from = 0; from < n; from += 50) {
      const refs = Array.from({ length: Math.min(50, n - from) }, (_, i) => `${tag}-${from + i}`);
      for (const ref of refs) ctl({ cmd: "mcp", ref, tool, arguments: {} });
      for (const ref of refs) if (replyText((await until(() => rows("mcp-result").find((r) => r.ref === ref), 30_000)).reply) === ROUNDS_USED) spent += 1;
    }
    return spent;
  }
  const one = async (ref, tool = "list_vaults") => { ctl({ cmd: "mcp", ref, tool, arguments: {} }); return (await until(() => rows("mcp-result").find((r) => r.ref === ref))).reply; };
  async function begin(extra = {}) {
    rounds = new Map();
    seenIds = [];
    await start({ opts: { maxToolCalls: 100_000, ...extra.opts } });
    const t = await startTurn({ tools: TOOLS, pageId: pageName(1), toolContext: ctx });
    await until(() => rows("stdin").length >= 1);
    t.pageId = pageName(1);
    t.runner = runner(t, pageName(1));
    return t;
  }
  const claim = (t, id, pageId) => post("/v1/tool-claim", { turnId: t.turnId, id, pageId }).then(async (r) => ({ status: r.status, body: r.status === 200 ? await r.json() : null }));

  // Spec: V2 Job.Survival — a job of hours is not stuck for good after its 600th platform call.
  it("P1 call 601 is refused; after a message with a new platformTurnId the next call works; 601 more calls with no message are refused again", { timeout: 120_000 }, async () => {
    const t = await begin();
    expect(await burst(LIMIT, "a")).toBe(0);
    expect(replyText(await one("a-601"))).toBe(ROUNDS_USED);
    expect(replyText(await one("a-602"))).toBe(ROUNDS_USED); // nothing frees it by itself
    expect((await postInput(t.turnId, "go on", { platformTurnId: "plat-turn-second" })).status).toBe(202);
    expect(JSON.parse(replyText(await one("b-1"))).turnId).toBe("plat-turn-second");
    expect(await burst(LIMIT - 1, "b")).toBe(0); // 600 calls under the second id
    expect(replyText(await one("b-601"))).toBe(ROUNDS_USED); // and refused again without a message
    expect(rounds.get(FIRST)).toBe(LIMIT + 2);
    expect(rounds.get("plat-turn-second")).toBe(LIMIT + 1);
  });

  // Spec: V2/V3 — a call and its hand-off use one turnId, whatever message arrives in between.
  it("P2 a call made before the message is claimed AFTER it: it still carries the turnId that was current when it was made; the next call carries the new one", async () => {
    const t = await begin();
    t.runner.stop(); // nobody claims for now
    ctl({ cmd: "mcp", ref: "h1", tool: "run_named_role", arguments: {} }); // the hand-off call
    await until(() => t.of("tool_request").length === 1);
    const handOff = t.of("tool_request")[0].data.id;
    expect((await postInput(t.turnId, "a new message while the hand-off is open", { platformTurnId: "plat-turn-second" })).status).toBe(202);
    ctl({ cmd: "mcp", ref: "n1", tool: "list_vaults", arguments: {} });
    await until(() => t.of("tool_request").length === 2);
    const later = t.of("tool_request")[1].data.id;
    // The hand-off call is claimed after the message, the later call too, in the other order.
    const c2 = await claim(t, later, pageName(1));
    expect(c2.body.toolContext.fields.turnId).toBe("plat-turn-second");
    const c1 = await claim(t, handOff, pageName(1));
    expect(c1.body.toolContext.fields.turnId).toBe(FIRST); // made before the message: its hop and the hop's calls and done stay under one id
    expect(c1.body.toolContext.fields).toMatchObject({ contentVaultIds: ["https://v.example/a"], agent: "Agent.Coder" });
    await post("/v1/tool-result", { turnId: t.turnId, id: handOff, result: "{}", isError: false, pageId: pageName(1) });
    await post("/v1/tool-result", { turnId: t.turnId, id: later, result: "{}", isError: false, pageId: pageName(1) });
    await cancel(t.turnId);
  });

  it("P3 two pages and a reload between the message and the call: whichever page claims, a call made after the message carries the new id, one made before keeps the old", async () => {
    const t = await begin();
    t.runner.stop();
    ctl({ cmd: "mcp", ref: "before", tool: "list_vaults", arguments: {} });
    await until(() => t.of("tool_request").length === 1);
    const before = t.of("tool_request")[0].data.id;
    expect((await postInput(t.turnId, "message", { platformTurnId: "plat-turn-second" })).status).toBe(202);
    t.abort(); // the first page reloads
    await sleep(60);
    const ctlr = new AbortController();
    const res = await fetch(`${base}/v1/turns/${t.turnId}/events?after=0&page=${pageName(2)}`, { headers: headers(), signal: ctlr.signal });
    const b = readFrames(res);
    b.ctl = ctlr;
    b.turnId = t.turnId;
    opened.push(b);
    ctl({ cmd: "mcp", ref: "after", tool: "list_vaults", arguments: {} });
    await until(() => b.of("tool_request").length >= 2);
    const after = b.of("tool_request").find((x) => x.data.id !== before).data.id;
    // Page 2 claims both; page 3 (a second tab) tries the same ones and loses.
    const a2 = await claim(b, after, pageName(2));
    const b2 = await claim(b, before, pageName(2));
    expect(a2.body.toolContext.fields.turnId).toBe("plat-turn-second");
    expect(b2.body.toolContext.fields.turnId).toBe(FIRST);
    expect((await claim(b, after, pageName(3))).status).toBe(409);
    for (const id of [before, after]) await post("/v1/tool-result", { turnId: t.turnId, id, result: "{}", isError: false, pageId: pageName(2) });
    await cancel(t.turnId);
  });

  // Spec: V2 — a new turnId only ever comes from a message of the person.
  it("P4 no refusal, no wait and no background event gives the job a new turnId; a bad platformTurnId is a 400 and changes nothing", async () => {
    const t = await begin();
    t.runner.stop();
    const idOf = async (ref) => {
      ctl({ cmd: "mcp", ref, tool: "list_vaults", arguments: {} });
      await until(() => t.of("tool_request").length >= Number(ref.slice(1)));
      const id = t.of("tool_request")[Number(ref.slice(1)) - 1].data.id;
      const c = await claim(t, id, pageName(1));
      await post("/v1/tool-result", { turnId: t.turnId, id, result: ROUNDS_USED, isError: false, pageId: pageName(1) }); // the platform refused it
      return c.body.toolContext.fields.turnId;
    };
    expect(await idOf("r1")).toBe(FIRST);
    ctl({ cmd: "emit", lines: ["background_tasks_changed_one", "task_started_agent", "task_notification_completed", "background_tasks_changed_empty"] });
    await sleep(300);
    expect(await idOf("r2")).toBe(FIRST); // after a refusal, a wait and background events: the same id
    for (const bad of [123, "short", "has space in it", "x".repeat(65), "bad/slash-id", ""]) {
      expect((await postInput(t.turnId, "m", { platformTurnId: bad })).status).toBe(400);
    }
    expect(await idOf("r3")).toBe(FIRST);
    await cancel(t.turnId);
  });
});

describe("the Mac is kept awake while a live code job runs (caffeinate -i -w <bridge pid>)", () => {
  /** A stand-in for the caffeinate child: records the program, its arguments, kills, and lets a test make it fail. */
  function awakeRig() {
    const rig = { spawns: [], kills: 0, alive: 0, maxAlive: 0 };
    rig.spawn = (cmd, args) => {
      const handlers = {};
      const c = {
        kill() { if (c.dead) return false; c.dead = true; rig.kills += 1; rig.alive -= 1; return true; },
        on(ev, fn) { handlers[ev] = fn; return c; },
        emit(ev, ...a) { handlers[ev]?.(...a); },
        dead: false,
      };
      rig.alive += 1;
      rig.maxAlive = Math.max(rig.maxAlive, rig.alive);
      rig.spawns.push({ cmd, args, child: c });
      return c;
    };
    return rig;
  }
  const keepLog = () => lines.filter((l) => l.startsWith("keep-awake:"));

  // Spec: V2 — idle sleep must not stop a job of hours.
  it("K1 one caffeinate for all live jobs: started with the first, kept while another runs, stopped with the last, started again by a later job", async () => {
    const rig = awakeRig();
    await start({ opts: { keepAwake: { spawn: rig.spawn, platform: "darwin" } } });
    expect(rig.spawns).toHaveLength(0); // no job, no caffeinate
    const a = await startTurn({ project: "ProjA" });
    expect(a.turnId).toBeTruthy();
    await until(() => rig.spawns.length === 1);
    expect(rig.spawns[0].cmd).toBe("/usr/bin/caffeinate");
    expect(rig.spawns[0].args).toEqual(["-i", "-w", String(process.pid)]);
    const b = await startTurn({ project: "ProjB" });
    expect(b.turnId).toBeTruthy();
    await until(() => rows("run").length === 2);
    expect(rig.spawns).toHaveLength(1); // never two
    expect(rig.maxAlive).toBe(1);
    await cancel(a.turnId);
    await until(() => a.of("turn_end").length === 1);
    expect(rig.kills).toBe(0); // b still runs
    await cancel(b.turnId);
    await until(() => b.of("turn_end").length === 1);
    await until(() => rig.kills === 1);
    const c = await startTurn({ project: "ProjA" });
    await until(() => rig.spawns.length === 2);
    expect(rig.maxAlive).toBe(1);
    await cancel(c.turnId);
    await until(() => rig.kills === 2);
  });

  it("K2 the job's own end stops it too (the CLI exits)", async () => {
    const rig = awakeRig();
    await start({ opts: { keepAwake: { spawn: rig.spawn, platform: "darwin" } } });
    const t = await startTurn();
    await until(() => rig.spawns.length === 1 && rows("stdin").length >= 1);
    ctl({ cmd: "exit", code: 0 });
    await until(() => t.of("turn_end").length === 1);
    await until(() => rig.kills === 1);
  });

  it("K3 a bridge close while a job runs stops it", async () => {
    const rig = awakeRig();
    await start({ opts: { keepAwake: { spawn: rig.spawn, platform: "darwin" } } });
    await startTurn();
    await until(() => rig.spawns.length === 1);
    await bridge.close();
    expect(rig.kills).toBe(1);
  });

  it("K4 killAllSync (the process 'exit' handler: a crash) stops it", async () => {
    const rig = awakeRig();
    await start({ opts: { keepAwake: { spawn: rig.spawn, platform: "darwin" } } });
    await startTurn();
    await until(() => rig.spawns.length === 1);
    bridge.killAllSync();
    expect(rig.kills).toBe(1);
  });

  // Spec: V2 — a caffeinate that cannot run changes nothing else: the job runs, one log line, no retry storm.
  it("K5 a caffeinate that fails to start or ends early is logged once; the job goes on; the next job does not retry", async () => {
    const rig = awakeRig();
    await start({ opts: { keepAwake: { spawn: rig.spawn, platform: "darwin" } } });
    const a = await startTurn({ project: "ProjA" });
    await until(() => rig.spawns.length === 1);
    rig.spawns[0].child.emit("error", Object.assign(new Error("spawn /usr/bin/caffeinate ENOENT"), { code: "ENOENT" }));
    rig.spawns[0].child.emit("exit", 1, null); // the exit that follows an error: not a second line
    await until(() => keepLog().length === 1);
    expect(keepLog()[0]).toMatch(/ENOENT/);
    await until(() => rows("stdin").length >= 1); // commands written before the stand-in has started are not for it
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "still working" });
    await until(() => messages(a).length === 1);
    expect(messages(a)[0].data.content).toBe("still working");
    const b = await startTurn({ project: "ProjB" });
    await until(() => rows("run").length === 2);
    expect(rig.spawns).toHaveLength(1);
    expect(keepLog()).toHaveLength(1);
    await cancel(a.turnId);
    await cancel(b.turnId);
  });

  it("K6 a spawn that throws is logged once and the job runs", async () => {
    await start({ opts: { keepAwake: { spawn: () => { throw new Error("no such program"); }, platform: "darwin" } } });
    const t = await startTurn();
    await until(() => keepLog().length === 1);
    await until(() => rows("stdin").length >= 1);
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "fine" });
    await until(() => messages(t).length === 1);
    await cancel(t.turnId);
  });

  it("K7 nothing on Windows or Linux", async () => {
    for (const platform of ["win32", "linux"]) {
      const rig = awakeRig();
      await start({ opts: { keepAwake: { spawn: rig.spawn, platform } } });
      const t = await startTurn();
      await until(() => rows("stdin").length >= 1);
      expect(rig.spawns).toHaveLength(0);
      await cancel(t.turnId);
      await bridge.close();
      await removeTestDir(dir);
      dir = undefined;
      bridge = undefined;
    }
  });

  // REAL: the real /usr/bin/caffeinate, looked at with ps.
  it.skipIf(!MAC)("K8 REAL macOS: the process exists while a stand-in job runs and is gone after it (ps)", async () => {
    const mine = () => {
      const out = spawnSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" }).stdout.split("\n");
      return out.map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter(Boolean).filter((m) => Number(m[2]) === process.pid && /caffeinate/.test(m[3])).map((m) => ({ pid: Number(m[1]), cmd: m[3] }));
    };
    await start();
    expect(mine()).toEqual([]);
    const a = await startTurn({ project: "ProjA" });
    await until(() => mine().length === 1);
    expect(mine()[0].cmd).toBe(`/usr/bin/caffeinate -i -w ${process.pid}`);
    const pid = mine()[0].pid;
    const b = await startTurn({ project: "ProjB" });
    await until(() => rows("run").length === 2);
    expect(mine()).toHaveLength(1); // never two
    await cancel(a.turnId);
    await until(() => a.of("turn_end").length === 1);
    expect(mine()).toHaveLength(1);
    await cancel(b.turnId);
    await until(() => mine().length === 0);
    // WHY the command, not only the number: this Mac recycles pids within seconds under load (about 540 new pids a second measured 2026-12-03), so "the pid is alive" may be another process
    // that took the number. Ours is gone when nothing with that pid still runs `caffeinate -i -w <bridge pid>`; the ps line is in the failure message.
    const lineOf = () => spawnSync("ps", ["-o", "stat=,ppid=,command=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
    await until(() => !/caffeinate -i -w/.test(lineOf()), 3000).catch(() => { throw new Error(`the caffeinate of this bridge still runs: pid ${pid}: ${lineOf()}`); });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Crash net: the built bridge as a REAL child process
// ---------------------------------------------------------------------------------------------------------------------
describe("errorForLog and isSurvivableSocketError", () => {
  it("U1 a stack is kept, control characters go, every kind of secret goes", () => {
    const hex = "a1".repeat(32);
    const err = new TypeError(`bad\u001b[31m value\nBearer abcdef123456 token=SuperSecretValue123 password: hunter2hunter2 ${hex} ctl-OWN-VALUE sk-ant-api03-abcdefghijklmnop ghp_abcdefghijklmnopqrstuv eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig ${"Z".repeat(45)}`);
    const text = errorForLog(err, ["ctl-OWN-VALUE"]);
    for (const s of ["abcdef123456", "SuperSecretValue123", "hunter2hunter2", hex, "ctl-OWN-VALUE", "abcdefghijklmnop", "ghp_abcdef", "eyJhbGci", "Z".repeat(45), "\u001b"]) expect(text).not.toContain(s);
    expect(text).toContain("TypeError");
    expect(text).toMatch(/\n\s+at /); // the stack lines stay
  });
  it("U2 a value that is not an Error is written with its kind", () => {
    expect(errorForLog("plain text")).toContain("non-error value (string): plain text");
    expect(errorForLog({ a: 1 })).toContain('"a":1');
  });
  it("U3 only an error with a socket code AND only Node frames is survivable", () => {
    const mk = (code, stack, extra = {}) => Object.assign(new Error("x"), { code, ...extra, stack: `Error: x\n${stack}` });
    const node = "    at TCP.onStreamRead (node:internal/stream_base_commons:216:20)";
    expect(isSurvivableSocketError(mk("ECONNRESET", node, { syscall: "read" }))).toBe(true);
    expect(isSurvivableSocketError(mk("EPIPE", node, { syscall: "write" }))).toBe(true);
    expect(isSurvivableSocketError(mk("ECONNABORTED", node))).toBe(true);
    expect(isSurvivableSocketError(mk("ECONNRESET", "    at connResetException (node:internal/errors:720:14)\n    at Socket.socketOnEnd (node:_http_client:524:23)"))).toBe(true); // "socket hang up": no syscall
    expect(isSurvivableSocketError(mk("ETIMEDOUT", node, { syscall: "connect" }))).toBe(true);
    expect(isSurvivableSocketError(mk("ETIMEDOUT", node))).toBe(false); // ETIMEDOUT needs a syscall
    expect(isSurvivableSocketError(mk("ECONNRESET", `${node}\n    at handle (file:///x/bridge.mjs:10:5)`, { syscall: "read" }))).toBe(false); // a frame of ours
    expect(isSurvivableSocketError(mk("EACCES", node, { syscall: "open" }))).toBe(false);
    expect(isSurvivableSocketError(new TypeError("x"))).toBe(false);
    expect(isSurvivableSocketError(null)).toBe(false);
    expect(isSurvivableSocketError("ECONNRESET")).toBe(false);
  });
  it("U4 installCrashNet: a socket error is logged once per minute per code, anything else exits 1 once; nothing is installed until it is called", () => {
    const handlers = {};
    const proc = { on: (e, fn) => { handlers[e] = fn; }, off: (e) => { delete handlers[e]; }, exit: (c) => { proc.exited = [...(proc.exited ?? []), c]; } };
    const logs = [];
    const errs = [];
    let t = 1000;
    const off = installCrashNet({ proc, log: (l) => logs.push(l), errLog: (s) => errs.push(s), now: () => t, secrets: () => ["MYSECRETVALUE"] });
    const sock = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read", stack: "Error: read ECONNRESET\n    at TCP.onStreamRead (node:internal/stream_base_commons:216:20)" });
    handlers.uncaughtException(sock);
    handlers.uncaughtException(sock);
    handlers.unhandledRejection(sock);
    t += 59_000;
    handlers.uncaughtException(sock);
    expect(logs).toHaveLength(1);
    t += 2_000;
    handlers.uncaughtException(sock);
    expect(logs).toHaveLength(2);
    expect(logs[1]).toMatch(/3 more/);
    handlers.uncaughtException(Object.assign(new Error("x"), { code: "EPIPE", syscall: "write", stack: "Error: x\n    at TCP.onStreamRead (node:internal/stream_base_commons:216:20)" })); // EPIPE is its own code
    expect(logs).toHaveLength(3);
    expect(proc.exited).toBeUndefined();
    handlers.uncaughtException(new TypeError("boom MYSECRETVALUE"));
    handlers.uncaughtException(new TypeError("second"));
    expect(proc.exited).toEqual([1]);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain("TypeError: boom [secret]");
    off();
    expect(Object.keys(handlers)).toEqual([]);
  });
});

describe.skipIf(WIN)("the crash net of a bridge started as a program (REAL child process of the built bridge.mjs, puppet CLI)", () => {
  let pdir, child, out, err, port, pbase, psecret, plog, pctl, trigger, state;
  const live = [];
  afterEach(async () => {
    for (const o of live.splice(0)) o.abort();
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      await until(() => child.exitCode !== null || child.signalCode !== null, 10_000).catch(() => child.kill("SIGKILL"));
    }
    for (const r of fs.existsSync(plog ?? "") ? fs.readFileSync(plog, "utf8").split("\n").filter(Boolean) : []) {
      try { const o = JSON.parse(r); if (o.pid && alive(o.pid)) process.kill(o.pid, "SIGKILL"); } catch { /* not a row */ }
    }
    if (pdir) await removeTestDir(pdir);
    pdir = undefined;
  });
  const prows = (event) => (fs.existsSync(plog) ? fs.readFileSync(plog, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
  const fault = (row) => fs.appendFileSync(trigger, `${row}\n`);
  const all = () => out + err;
  /** Starts the built bridge and a live job with a puppet CLI that keeps a background task open (the job keeps running). */
  async function startProgram() {
    pdir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-crash-")));
    const ws = path.join(pdir, "MyCode");
    state = path.join(pdir, "state");
    fs.mkdirSync(ws);
    plog = path.join(pdir, "claude.log");
    pctl = path.join(pdir, "ctl");
    trigger = path.join(pdir, "trigger");
    const wrapper = path.join(pdir, "claude.sh");
    fs.writeFileSync(wrapper, `#!/bin/sh\nexport FAKE_STREAM_FIRST=bg FAKE_STREAM_MANUAL=1 FAKE_CLAUDE_LOG='${plog}' FAKE_STREAM_CTL='${pctl}'\nexec '${process.execPath}' '${STREAM}' "$@"\n`, { mode: 0o755 });
    port = await freePort();
    out = "";
    err = "";
    child = spawn(process.execPath, [BUILT, "--port", String(port), "--state-dir", state, "--workspace", ws, "--claude", wrapper], {
      env: { ...process.env, HOME: pdir, BGLONG_TRIGGER: trigger, NODE_OPTIONS: `--import ${pathToFileURL(PRELOAD).href}` },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    await until(() => /Listening:/.test(out) || child.exitCode !== null, 15_000);
    expect(child.exitCode).toBe(null);
    pbase = `http://127.0.0.1:${port}`;
    const token = fs.readFileSync(path.join(state, "control-token"), "utf8").trim();
    const code = (await (await fetch(`${pbase}/control/code`, { headers: { "x-bridge-control": token } })).json()).code;
    psecret = (await (await fetch(`${pbase}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) })).json()).secret;
    const ctlr = new AbortController();
    const res = await fetch(`${pbase}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: { "content-type": "application/json", "x-bridge-secret": psecret }, body: JSON.stringify({ system: "s", prompt: "work", mode: "code", live: true }) });
    expect(res.status).toBe(200);
    const t = readFrames(res);
    t.ctl = ctlr;
    live.push(t);
    await until(() => prows("run").length >= 1 && t.frames.some((x) => x.event === "turn_started"));
    return { t, claudePid: prows("run")[0].pid, token };
  }
  const pctlSend = (cmd) => fs.appendFileSync(pctl, JSON.stringify(cmd) + "\n");

  // Spec: V2 Job.Survival — one stray socket error must not end a running job.
  it("C1 REAL socket reset with no listener: the bridge logs it once and goes on; the running stand-in job goes on and still answers", async () => {
    const { t, claudePid } = await startProgram();
    fault("reset");
    await until(() => /socket error ECONNRESET/.test(out));
    fault("reset");
    fault("reset");
    await sleep(400);
    expect(child.exitCode).toBe(null);
    expect(child.signalCode).toBe(null);
    expect((out.match(/socket error ECONNRESET/g) ?? []).length).toBe(1); // once a minute per code
    expect(err).not.toMatch(/ECONNRESET/); // nothing went to Node's own crash output
    expect(alive(claudePid)).toBe(true);
    pctlSend({ cmd: "init" });
    pctlSend({ cmd: "result", text: "still here after the reset" });
    await until(() => t.of("message").some((m) => m.data.content === "still here after the reset"));
    const listed = await (await fetch(`${pbase}/v1/turns`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": psecret }, body: "{}" })).json();
    expect(listed.turns).toHaveLength(1);
  }, 30_000);

  it("C2 a TypeError still ends the bridge with exit code 1, with its name and stack in the log; the live group goes with it", async () => {
    const { claudePid } = await startProgram();
    fault("type:boom from a bug");
    await until(() => child.exitCode !== null || child.signalCode !== null, 10_000);
    expect(child.exitCode).toBe(1); // what an uncaught error gave before: the supervisor restarts it
    expect(err).toMatch(/The bridge stopped: uncaughtException/);
    expect(err).toMatch(/TypeError: boom from a bug/);
    expect(err).toMatch(/\n\s+at /);
    await until(() => !alive(claudePid), 5000); // the 'exit' handler (killAllSync) ends the live groups, as it did on a crash before
  }, 30_000);

  it("C3 an error that only looks like a socket error (a code of ours, a frame of ours) still ends the bridge; an unhandled rejection too", async () => {
    await startProgram();
    fault("fake-reset");
    await until(() => child.exitCode !== null, 10_000);
    expect(child.exitCode).toBe(1);
    expect(err).toMatch(/The bridge stopped: uncaughtException/);
    expect(out).not.toMatch(/survived/);
  }, 30_000);

  it("C4 an unhandled rejection that is not a socket error ends it with exit code 1 and says so", async () => {
    await startProgram();
    fault("reject:nobody caught this");
    await until(() => child.exitCode !== null, 10_000);
    expect(child.exitCode).toBe(1);
    expect(err).toMatch(/The bridge stopped: unhandledRejection/);
    expect(err).toMatch(/nobody caught this/);
  }, 30_000);

  // Spec: nothing secret in the log.
  it("C5 the log of a crash holds no secret: not the control token, a bearer value, a key=value pair, or a long hex string", async () => {
    const { token } = await startProgram();
    const hex = "9f".repeat(32);
    fault(`type:oops ${token} Bearer abcdef0123456789xyz password=hunter2hunter2 ${hex}`);
    await until(() => child.exitCode !== null, 10_000);
    for (const s of [token, "abcdef0123456789xyz", "hunter2hunter2", hex, psecret]) expect(all()).not.toContain(s);
    expect(err).toMatch(/TypeError: oops/);
  }, 30_000);
});
