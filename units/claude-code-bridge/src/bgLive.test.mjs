// @vitest-environment node
/**
 * Background job runtime, increment 2: a code turn stays open for later messages, shows each reply at the CLI's `result`, and survives a closed page.
 * Spec: Background job runtime — V1 Reply.Promptness (seconds from the CLI `result` to the text in the chat; Goal <= 2 s, Tolerable <= 30 s),
 * V2 Job.Survival (% of code jobs up to 10 h that end only by their own end or Stop; Goal 100 %, Tolerable 95 %),
 * V3 Message.ExactlyOnce (messages lost or doubled per 100 re-attaches; Goal 0, Tolerable 0.5).
 *
 * Every test here runs on a STAND-IN (MOCK): fake-claude-stream.mjs, a puppet that prints the lines the REAL CLI printed (bgLive.fixture.mjs, cut from
 * the real logs of 2026-11-30 and 2026-12-01) and takes its orders from a control file. The real CLI is exercised by the real runs R1..R7 of the
 * increment's progress notes, not by CI. T2-6F uses the one-shot stand-in fake-claude.mjs (the old way: the prompt on stdin, then stdin ends).
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { AGENT_DESCRIPTION, AGENT_ID, LINES, STOPPING_LINE } from "./bgLive.fixture.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STREAM = path.join(HERE, "fake-claude-stream.mjs");
const ONESHOT = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
// Windows has no POSIX signals: process.kill(pid, "SIGKILL") on itself ends the stand-in with exit code 1 and signal null, and Stop is taskkill /T /F, which
// leaves no SIGTERM for a grandchild to catch. The bridge is right there; these tests assert the Windows truth where the POSIX fact cannot exist.
const WIN = process.platform === "win32";
const GRACE = 120; // the bridge's wait before it closes the CLI's stdin, made short for the tests (the real one is seconds)

let dir;
let bridge;
let base;
let secret;
let f;
let lines;
let clock;
const opened = [];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => {
  for (let i = 0; i < ms / 15; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(15);
  }
  throw new Error("timed out waiting");
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const rows = (event) => (fs.existsSync(f.log) ? fs.readFileSync(f.log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.event === event) : []);
const stops = (reason) => lines.filter((l) => l.startsWith("turn-stop ") && (reason === undefined || l.includes(`reason=${reason} `)));
const ctl = (cmd) => fs.appendFileSync(f.ctl, JSON.stringify(cmd) + "\n");
const headers = (s = secret) => ({ "content-type": "application/json", "x-bridge-secret": s });

async function pair(b) {
  const res = await fetch(`http://127.0.0.1:${b.port}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: b.pairingCode }) });
  return (await res.json()).secret;
}
async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-live-")));
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  f = { log: path.join(dir, "claude.log"), ctl: path.join(dir, "ctl"), signal: path.join(dir, "signal"), proof: path.join(dir, "proof"), env: path.join(dir, "ceiling"), clock: path.join(dir, "clock") };
  lines = [];
  clock = { t: 1_700_000_000_000 };
  const env = { ...process.env, FAKE_CLAUDE_LOG: f.log, FAKE_STREAM_CTL: f.ctl, FAKE_BG_CLOCK: f.clock, FAKE_BG_SIGNAL: f.signal, FAKE_BG_PROOF: f.proof, FAKE_BG_ENVFILE: f.env, ...extra.env };
  bridge = createBridge({
    port: 0, claudeBin: extra.bin ?? STREAM, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", killGraceMs: 300, snapshotMs: 40, liveCloseGraceMs: GRACE,
    now: () => clock.t, log: (l) => lines.push(l), ...extra.opts, env,
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  secret = await pair(bridge);
  return secret;
}
afterEach(async () => {
  for (const o of opened.splice(0)) o.abort();
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

/** Reads a server-sent-events response into frames: { id, event, data } (a comment line is skipped). */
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
/** Starts a code turn and keeps its stream. Resolves with the turn id once `start` has arrived. */
async function startTurn(prompt = "work", body = {}) {
  const ctlr = new AbortController();
  const res = await fetch(`${base}/v1/turn`, { method: "POST", signal: ctlr.signal, headers: headers(), body: JSON.stringify({ system: "s", prompt, mode: "code", live: true, ...body }) });
  expect(res.status).toBe(200);
  const t = readFrames(res);
  t.ctl = ctlr;
  t.abort = () => ctlr.abort();
  opened.push(t);
  await until(() => t.frames.some((x) => x.event === "turn_started"));
  t.turnId = t.frames.find((x) => x.event === "turn_started").data.turnId;
  return t;
}
async function attach(turnId, after, s = secret) {
  const ctlr = new AbortController();
  const res = await fetch(`${base}/v1/turns/${turnId}/events?after=${after}`, { headers: headers(s), signal: ctlr.signal });
  if (res.status !== 200) return { status: res.status, body: await res.json().catch(() => null), frames: [], of: () => [] };
  const o = readFrames(res);
  o.ctl = ctlr;
  o.abort = () => ctlr.abort();
  opened.push(o);
  return o;
}
const postInput = (turnId, text, s = secret) => fetch(`${base}/v1/turns/${turnId}/input`, { method: "POST", headers: headers(s), body: JSON.stringify({ text }) });
const listed = async () => (await (await fetch(`${base}/v1/turns`, { method: "POST", headers: headers(), body: "{}" })).json()).turns;
const cancel = (turnId) => fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: headers(), body: JSON.stringify({ turnId }) });
const messages = (t) => t.frames.filter((x) => x.event === "message").map((x) => x.data.content);

describe("a code turn is a live session (stream-json input, stdin kept open)", () => {
  // Spec: Background job runtime V1 Reply.Promptness — the reply is shown at the CLI's `result`, not when the child closes.
  it("T2-1 emits `message` at the result, before the child closes (V1)", async () => {
    // The grace before the bridge closes stdin is a minute here, so only the result itself can have produced the message inside the 2 s.
    await start({ env: { FAKE_STREAM_MANUAL: "1" }, opts: { liveCloseGraceMs: 60_000 } });
    const t = await startTurn();
    await until(() => rows("stdin").length === 1);
    const claudePid = rows("run")[0].pid;
    expect(rows("run")[0].inputFormat).toBe("stream-json"); // the live way is on
    const sentAt = Date.now();
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "the reply" });
    await until(() => t.of("message").length === 1, 2000);
    const waited = Date.now() - sentAt;
    expect(waited).toBeLessThan(2000); // V1 Goal: 2 s
    expect(t.of("message")[0].data.content).toBe("the reply");
    // The child is still open (the session may get more); the stream has not ended and no turn_end was sent.
    expect(alive(claudePid)).toBe(true);
    expect(t.ended).toBe(false);
    expect(t.of("turn_end")).toEqual([]);
    ctl({ cmd: "exit", code: 0 }); // its own end
    await until(() => t.of("turn_end").length === 1 && t.ended);
    expect(t.of("turn_end")[0].data).toMatchObject({ code: 0, reason: "finished" });
    expect(t.frames.findIndex((x) => x.event === "message")).toBeLessThan(t.frames.findIndex((x) => x.event === "turn_end"));
  });

  // Spec: Background job runtime V1 — each later result (after a background task notification) reaches the same chat.
  it("T2-2 a second result after a task notification emits a second message, with its own seq", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    const t = await startTurn();
    await until(() => messages(t).length === 1);
    expect(messages(t)).toEqual(["started"]);
    // The real order (s1-stream.log, 23:13:58): notification, tasks:[], then a new init and the result.
    ctl({ cmd: "emit", lines: ["task_notification_completed", "background_tasks_changed_empty"] });
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "the agent finished" });
    await until(() => messages(t).length === 2);
    expect(messages(t)).toEqual(["started", "the agent finished"]);
    const seqs = t.frames.map((x) => x.id);
    expect(seqs.every((s) => Number.isInteger(s))).toBe(true); // every frame carries seq (its SSE id)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(seqs.length);
    await until(() => t.of("turn_end").length === 1);
  });

  // Spec: Background job runtime V2 Job.Survival — a request that closes detaches; it never kills a code turn.
  it("T2-3 the page's request closing after the answer does not kill the child; the turn stays listed (V2)", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    const t = await startTurn();
    await until(() => messages(t).length === 1);
    const claudePid = rows("run")[0].pid;
    t.abort();
    await sleep(GRACE * 4);
    expect(alive(claudePid)).toBe(true);
    expect(stops("request-close")).toEqual([]);
    const l = await listed();
    expect(l.map((x) => x.turnId)).toEqual([t.turnId]);
    // And it can be picked up again: the message it already sent is replayed, nothing else is lost.
    const again = await attach(t.turnId, 0);
    await until(() => again.frames.some((x) => x.event === "message"));
    expect(again.of("message")[0].data.content).toBe("started");
    await cancel(t.turnId);
    await until(() => !alive(claudePid));
  });

  // Spec: Background job runtime V3 Message.ExactlyOnce — re-attach replays n+1.. then goes live, no duplicate, no gap.
  it("T2-4 GET events?after=n replays n+1.. then live (V3)", async () => {
    await start({ env: { FAKE_STREAM_MANUAL: "1", FAKE_STREAM_FIRST: "bg" } });
    const a = await startTurn();
    await until(() => rows("stdin").length === 1);
    ctl({ cmd: "init" });
    ctl({ cmd: "emit", lines: ["background_tasks_changed_one", "task_started_agent"] });
    ctl({ cmd: "result", text: "one" });
    await until(() => messages(a).length === 1);
    const seqsA = () => a.frames.map((x) => x.id);
    const n = seqsA()[Math.floor(seqsA().length / 2)];
    const b = await attach(a.turnId, n);
    await until(() => b.frames.length > 0);
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "two" });
    await until(() => messages(a).length === 2 && b.frames.length === seqsA().filter((x) => x > n).length);
    const got = b.frames.map((x) => x.id);
    expect(got[0]).toBe(n + 1); // from n + 1, not from n
    expect(got).toEqual(seqsA().filter((s) => s > n)); // no gap, no duplicate, same order
    expect(new Set(got).size).toBe(got.length);
    expect(b.of("gap")).toEqual([]);
  });

  // Spec: Background job runtime — A2: the input goes to the running session as a stream-json line.
  it("T2-6 POST /v1/turns/:id/input writes one stream-json line to the open stdin", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    const t = await startTurn();
    await until(() => messages(t).length === 1);
    const r = await postInput(t.turnId, "What is 2+2?");
    expect(r.status).toBe(202);
    await until(() => rows("stdin").length === 2);
    const row = rows("stdin")[1];
    expect(JSON.parse(row.line)).toEqual({ type: "user", message: { role: "user", content: [{ type: "text", text: "What is 2+2?" }] } });
    await until(() => messages(t).length === 2);
    expect(messages(t)[1]).toBe("reply:What is 2+2?");
    // Checks of a new turn's prompt: nothing to say is refused; another pairing and an unknown turn are told "no such turn".
    expect((await postInput(t.turnId, "   ")).status).toBe(400);
    expect((await postInput(t.turnId, 5)).status).toBe(400);
    expect((await postInput("0123456789abcdef", "x")).status).toBe(404);
    const other = await pair(bridge); // a second pairing is not the owner of this turn
    expect((await postInput(t.turnId, "x", other)).status).toBe(404);
    await cancel(t.turnId);
  });

  // Spec: Background job runtime — A1-F: the one-shot way is kept behind a flag; its input is queued and sent after the child ends.
  it("T2-6F fallback (liveInput off): input is queued with a notice, then resumed after the child exits", async () => {
    await start({ bin: ONESHOT, opts: { liveInput: false }, env: {} });
    const t = await startTurn("BGWAIT"); // asks for a live turn, but this bridge has liveInput off: the one-shot way
    await until(() => rows("bgchild").length > 0);
    expect(rows("run")[0].argv).not.toContain("--input-format");
    const r = await postInput(t.turnId, "queued question");
    expect(r.status).toBe(409);
    const body = await r.json();
    expect(body.queued).toBe(true);
    expect(body.notice).toBe("Queued — will be sent when the background work ends. [Stop to end it now]");
    expect(rows("run")).toHaveLength(1); // nothing was sent yet
    fs.writeFileSync(f.signal, "x"); // the background work ends
    await until(() => rows("run").length === 2, 15000);
    const second = rows("run")[1];
    expect(second.prompt).toContain("queued question");
    expect(second.argv).toContain("--resume");
    await until(() => t.of("message").length === 2 && t.ended, 15000);
  });

  // Spec: Background job runtime — A7: bg_status from the CLI's own events; progress at most once per 5 s.
  it("T2-7 bg_status from background_tasks_changed; task_progress is throttled to 1 per 5 s", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    const t = await startTurn();
    await until(() => t.of("bg_status").length >= 1);
    expect(t.of("bg_status")[0].data).toMatchObject({ running: 1, tasks: [{ id: AGENT_ID, description: AGENT_DESCRIPTION }] });
    const base0 = t.of("bg_status").length;
    const progress = (d) => ({ raw: { ...LINES.task_progress_agent, description: d } });
    ctl({ cmd: "emit", lines: [progress("step 1")] });
    await until(() => t.of("bg_status").length === base0 + 1);
    ctl({ cmd: "emit", lines: [progress("step 2"), progress("step 3")] }); // same second: not sent
    await sleep(200);
    expect(t.of("bg_status").length).toBe(base0 + 1);
    clock.t += 5001;
    ctl({ cmd: "emit", lines: [progress("step 4")] });
    await until(() => t.of("bg_status").length === base0 + 2);
    expect(t.of("bg_status").at(-1).data.tasks[0].description).toBe("step 4");
    ctl({ cmd: "emit", lines: ["task_notification_completed", "background_tasks_changed_empty"] });
    await until(() => t.of("bg_status").at(-1).data.running === 0);
    expect(t.of("bg_status").at(-1).data).toEqual(expect.objectContaining({ running: 0, tasks: [] }));
    await cancel(t.turnId);
  });
});

describe("the event log is bounded and exactly-once", () => {
  const tool = (i) => ({ raw: { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: `toolu_${i}`, name: "Bash", input: { description: `step ${i}` } }] } } });

  // Spec: Background job runtime V3 / A5 — over the bound the non-message events go first; a gap event says how many; messages and bg_died stay until read.
  it("T2-8 the bound evicts non-message events first and says so with a gap event", async () => {
    await start({ env: { FAKE_STREAM_MANUAL: "1" }, opts: { liveLog: { maxEvents: 20, maxBytes: 16 * 1024 * 1024 } } });
    const t = await startTurn();
    await until(() => rows("stdin").length === 1);
    ctl({ cmd: "init" });
    ctl({ cmd: "emit", lines: Array.from({ length: 30 }, (_, i) => tool(i)) });
    ctl({ cmd: "result", text: "keep me" });
    ctl({ cmd: "emit", lines: Array.from({ length: 60 }, (_, i) => tool(100 + i)) });
    await until(() => t.frames.filter((x) => x.event === "activity").length === 90);
    const late = await attach(t.turnId, 0);
    await until(() => late.frames.length > 0);
    await sleep(100);
    expect(late.of("message").map((x) => x.data.content)).toEqual(["keep me"]); // never evicted before it was read
    const gap = late.of("gap");
    expect(gap).toHaveLength(1);
    expect(gap[0].data.dropped).toBeGreaterThan(50);
    expect(late.frames.filter((x) => x.event !== "gap")).toHaveLength(late.frames.length - 1);
    expect(late.frames.length).toBeLessThanOrEqual(22); // the bound (20) plus the gap notice and the kept message
    expect(gap[0].data.dropped + late.frames.length - 1).toBeGreaterThanOrEqual(t.frames.length); // every event is either kept or counted
    await cancel(t.turnId);
  });

  // Spec: Background job runtime V3 Message.ExactlyOnce — 100 re-attaches at random places: 0 lost, 0 doubled.
  it("T2-8 soak: 100 re-attaches at random seq lose 0 and double 0 messages (V3)", async () => {
    await start({ env: { FAKE_STREAM_MANUAL: "1" } });
    const t = await startTurn();
    await until(() => rows("stdin").length === 1);
    ctl({ cmd: "init" });
    ctl({ cmd: "emit", lines: Array.from({ length: 300 }, (_, i) => tool(i)) });
    for (let i = 0; i < 12; i++) ctl({ cmd: "result", text: `answer ${i}` });
    ctl({ cmd: "assistant", text: "END" });
    await until(() => t.frames.some((x) => x.event === "message" && x.data.content === "answer 11"), 15000);
    const total = t.frames.at(-1).id;
    // A page that is cut at random places: each time it re-attaches after the last seq it has, and takes a random number of frames.
    let seed = 12345;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const seen = [];
    let last = 0;
    let attaches = 0;
    while (last < total && attaches < 400) {
      attaches += 1;
      const a = await attach(t.turnId, last);
      const want = 1 + rnd(7);
      await until(() => a.frames.length >= Math.min(want, total - last) || a.ended);
      for (const fr of a.frames.slice(0, want)) { seen.push(fr.id); last = fr.id; }
      a.abort();
    }
    expect(attaches).toBeGreaterThanOrEqual(50);
    expect(seen).toEqual(t.frames.map((x) => x.id)); // 0 lost, 0 doubled, same order
    await cancel(t.turnId);
  }, 60000);
});

describe("a job that dies is reported with its reason", () => {
  // Spec: Background job runtime — A8: bg_died names the signal, the CLI's own line, or the exit code; never "unknown" when one is known.
  it("T2-9 bg_died on a signal, on the CLI's 'stopping them' line, and on a non-zero exit while work runs; exact reasons", async () => {
    // (a) the CLI is killed while one background agent runs
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    let t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "kill", signal: "SIGKILL" });
    await until(() => t.of("bg_died").length === 1);
    await until(() => t.of("turn_end").length === 1);
    if (WIN) {
      expect(t.of("bg_died")[0].data.reason).toBe("Claude Code exited with code 1 while background work was running.");
      expect(t.of("turn_end")[0].data).toMatchObject({ signal: null, code: 1, reason: "exited with code 1" });
    } else {
      expect(t.of("bg_died")[0].data.reason).toBe("Claude Code was stopped by signal SIGKILL while background work was running.");
      expect(t.of("turn_end")[0].data).toMatchObject({ signal: "SIGKILL", reason: "killed by signal SIGKILL" });
    }
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    await removeTestDir(dir);

    // (b) the CLI says it is stopping the background tasks (the 10-minute end); the notification then says "stopped"
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "stderr", text: STOPPING_LINE });
    ctl({ cmd: "emit", lines: ["task_notification_stopped", "background_tasks_changed_empty"] });
    await until(() => t.of("bg_died").length === 1);
    expect(t.of("bg_died")[0].data).toMatchObject({ taskId: AGENT_ID, description: AGENT_DESCRIPTION, reason: STOPPING_LINE });
    await cancel(t.turnId);
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    await removeTestDir(dir);

    // (c) a failed task, and (d) a non-zero exit with work running
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "emit", lines: ["task_notification_failed", "background_tasks_changed_empty"] });
    await until(() => t.of("bg_died").length === 1);
    expect(t.of("bg_died")[0].data).toMatchObject({ taskId: AGENT_ID, reason: 'The background task ended with status "failed".' });
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    await removeTestDir(dir);

    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "exit", code: 3 });
    await until(() => t.of("bg_died").length === 1);
    expect(t.of("bg_died")[0].data.reason).toBe("Claude Code exited with code 3 while background work was running.");
  }, 30000);

  // Spec: Background job runtime — A8: only while work was running; a death with nothing running, and a Stop, are not reported as a died agent.
  // BR3 (0.5.8): "stopped" is not "died". A task that something stopped (the agent, or the CLI's own time limit) did not crash: bg_died says `stopped: true`
  // and never says "ended with status"; failed and killed are unchanged (no `stopped` field, the old wording).
  it("T2-9S status stopped gives stopped:true and 'The background task was stopped.'; the CLI's own line still wins; failed is unchanged", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    let t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "emit", lines: ["task_notification_stopped", "background_tasks_changed_empty"] });
    await until(() => t.of("bg_died").length === 1);
    expect(t.of("bg_died")[0].data).toMatchObject({ taskId: AGENT_ID, description: AGENT_DESCRIPTION, stopped: true, reason: "The background task was stopped." });
    expect(t.of("bg_died")[0].data.reason).not.toMatch(/ended with status|died/i);
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    await removeTestDir(dir);

    // with the CLI's own explanation the line is the reason, and it is still a stop
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "stderr", text: STOPPING_LINE });
    ctl({ cmd: "emit", lines: ["task_notification_stopped", "background_tasks_changed_empty"] });
    await until(() => t.of("bg_died").length === 1);
    expect(t.of("bg_died")[0].data).toMatchObject({ taskId: AGENT_ID, stopped: true, reason: STOPPING_LINE });
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    await removeTestDir(dir);

    // failed: no `stopped` field, the old wording
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "emit", lines: ["task_notification_failed", "background_tasks_changed_empty"] });
    await until(() => t.of("bg_died").length === 1);
    expect(t.of("bg_died")[0].data.reason).toBe('The background task ended with status "failed".');
    expect(t.of("bg_died")[0].data).not.toHaveProperty("stopped");
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    await removeTestDir(dir);

    // killed: the same
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "emit", lines: ["task_notification_killed", "background_tasks_changed_empty"] });
    await until(() => t.of("bg_died").length === 1);
    expect(t.of("bg_died")[0].data.reason).toBe('The background task ended with status "killed".');
    expect(t.of("bg_died")[0].data).not.toHaveProperty("stopped");
  }, 30000);

  it("T2-9 no bg_died when nothing ran in the background, and none after Stop", async () => {
    await start({});
    let t = await startTurn();
    await until(() => messages(t).length === 1);
    ctl({ cmd: "kill", signal: "SIGKILL" });
    await until(() => t.of("turn_end").length === 1);
    expect(t.of("bg_died")).toEqual([]);
    if (WIN) expect(t.of("turn_end")[0].data).toMatchObject({ signal: null, code: 1, reason: "exited with code 1" });
    else expect(t.of("turn_end")[0].data.signal).toBe("SIGKILL"); // the end is still told, with its reason
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    await removeTestDir(dir);

    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    await cancel(t.turnId);
    await until(() => t.of("turn_end").length === 1);
    expect(t.of("bg_died")).toEqual([]);
    expect(t.of("turn_end")[0].data.reason).toBe("stopped");
  }, 30000);
});

describe("Stop and restart end everything", () => {
  // Spec: Background job runtime V2 — Stop is the person's end: the whole process group goes, a real sleep grandchild included.
  it("T2-10 Stop kills the whole process group, including a real sleep grandchild", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg", FAKE_STREAM_IGNORETERM: "1" }, opts: { killGraceMs: 1500 } });
    const t = await startTurn();
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "spawn" });
    const g = await until(() => rows("grandchildren")[0]);
    await until(() => rows("grandchild-ready").length === 1); // its SIGTERM handler is in place (node needs a moment to start)
    const claudePid = rows("run")[0].pid;
    expect(alive(g.sleepPid)).toBe(true);
    expect(alive(claudePid)).toBe(true);
    const sentAt = Date.now();
    expect((await (await cancel(t.turnId)).json()).cancelled).toBe(true);
    // The claude of this stand-in ignores SIGTERM, so a Stop that signalled only claude's pid would leave the grandchild alone until the escalation
    // (1.5 s later). A Stop that signals the group reaches the grandchild at once.
    // Windows has no SIGTERM to catch (taskkill /T /F ends the tree at once): there the proof is the end state below.
    if (!WIN) {
      await until(() => rows("grandchild-sigterm").length === 1, 1000);
      expect(Date.now() - sentAt).toBeLessThan(1000);
      expect(alive(claudePid)).toBe(true); // still ignoring SIGTERM: proof the grandchild was reached by the group signal, not by claude's exit
    }
    await until(() => !alive(claudePid) && !alive(g.sleepPid) && !alive(g.trapPid), 6000);
    expect(stops("cancel")).toHaveLength(1);
  });

  // Spec: Background job runtime — A10: a bridge restart ends every job; the page's re-attach is answered 404 so it can say so.
  it("T2-11 a bridge restart ends the job, and the old turn id is a 404", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    const t = await startTurn();
    await until(() => messages(t).length === 1);
    const claudePid = rows("run")[0].pid;
    expect((await attach(t.turnId, 0)).frames).toBeDefined();
    for (const o of opened.splice(0)) o.abort();
    await bridge.close();
    bridge = undefined;
    expect(alive(claudePid)).toBe(false);
    const again = createBridge({ port: 0, claudeBin: STREAM, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: path.join(dir, "MyCode"), codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", log: () => {}, env: process.env });
    await again.start();
    const s2 = await pair(again);
    const r = await fetch(`http://127.0.0.1:${again.port}/v1/turns/${t.turnId}/events?after=0`, { headers: headers(s2) });
    expect(r.status).toBe(404);
    expect((await r.json()).error).toMatch(/ended|restart/i);
    await again.close();
  });
});

describe("the CLI's stdin is closed only when it is safe", () => {
  // Spec: Background job runtime V2 — closing stdin ends the child; it must wait for the result, an empty background list and no pending input.
  it("T2-12 stdin closes only when a result has come, nothing runs in the background and no input is pending", async () => {
    await start({ env: { FAKE_STREAM_MANUAL: "1" } });
    const t = await startTurn();
    await until(() => rows("stdin").length === 1);
    const ended = () => rows("stdin-end").length > 0;
    // (1) the turn has started but no result yet
    ctl({ cmd: "init" });
    await sleep(GRACE * 4);
    expect(ended()).toBe(false);
    // (2) a result, but one background agent still runs
    ctl({ cmd: "emit", lines: ["background_tasks_changed_one", "task_started_agent"] });
    ctl({ cmd: "result", text: "started" });
    await until(() => messages(t).length === 1);
    await sleep(GRACE * 4);
    expect(ended()).toBe(false);
    // (3) the agent ends and the CLI starts a turn for the notification: still no result
    ctl({ cmd: "emit", lines: ["task_notification_completed", "background_tasks_changed_empty"] });
    ctl({ cmd: "init" });
    await sleep(GRACE * 4);
    expect(ended()).toBe(false);
    // (4) the result is in and nothing runs, but a message from the person is waiting (the stand-in does not answer it yet)
    ctl({ cmd: "result", text: "done" });
    await until(() => messages(t).length === 2);
    expect((await postInput(t.turnId, "one more thing")).status).toBe(202);
    await sleep(GRACE * 4);
    expect(ended()).toBe(false);
    // (5) the message is answered: now, and only now, it closes
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "answered" });
    await until(() => ended(), 3000);
    await until(() => t.of("turn_end").length === 1);
    expect(messages(t)).toEqual(["started", "done", "answered"]);
  });
});

describe("a finished turn's log is kept until it is read", () => {
  const finishOne = async (prompt = "p") => {
    const t = await startTurn(prompt);
    await until(() => t.of("turn_end").length === 1);
    return t;
  };

  // Spec: Background job runtime V3 — A5: kept until acked (a GET that reaches its last seq) or 24 h.
  it("T2-13 the log is kept until a GET reaches its last seq, or 24 hours", async () => {
    await start({});
    const t = await finishOne();
    const last = t.frames.at(-1).id;
    const first = await attach(t.turnId, 0); // read in full, but not acknowledged by this
    await until(() => first.ended);
    expect(first.frames.map((x) => x.id)).toEqual(t.frames.map((x) => x.id));
    const ack = await attach(t.turnId, last); // reaches the last seq: this is the acknowledgement
    expect(ack.status).toBe(200);
    await until(() => ack.ended);
    expect((await attach(t.turnId, 0)).status).toBe(404); // read: gone

    const u = await finishOne();
    clock.t += 24 * 3600_000 - 1000;
    expect((await attach(u.turnId, 0)).status).toBe(200); // under 24 h: kept
    clock.t += 2000;
    expect((await attach(u.turnId, 0)).status).toBe(404); // over 24 h: gone
  });

  // Spec: Background job runtime V3 — A5: at most 20 turn logs, the oldest finished first.
  it("T2-13 at most 20 finished logs are kept, the oldest first", async () => {
    await start({});
    const ids = [];
    for (let i = 0; i < 22; i++) {
      const t = await finishOne(`p${i}`);
      ids.push(t.turnId);
      clock.t += 1000;
    }
    expect((await attach(ids[0], 0)).status).toBe(404);
    expect((await attach(ids[1], 0)).status).toBe(404);
    for (const id of ids.slice(2)) expect((await attach(id, 0)).status).toBe(200);
  }, 60000);
});

// Batch A3: three gaps found in Batch B, and the older-bridge case. All on the stand-ins (MOCK).
const REF = "abcdefghij0123456789"; // 20 characters of the clientRef alphabet
const cancelRef = (clientRef, s = secret) => fetch(`${base}/v1/turn/cancel`, { method: "POST", headers: headers(s), body: JSON.stringify({ clientRef }) });
const postRaw = (body, s = secret) => fetch(`${base}/v1/turn`, { method: "POST", headers: headers(s), body: JSON.stringify({ system: "s", prompt: "work", mode: "code", live: true, ...body }) });

describe("Batch A3: Stop by clientRef, turn_end after an error, the turn-result line, hello", () => {
  // Spec: Background job runtime — A9 Stop (the page stops a turn it cannot name yet, by its own clientRef).
  it("A3-1 a live turn is stopped by clientRef after turn_started: the process group is gone and the turn leaves /v1/turns", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg", FAKE_STREAM_IGNORETERM: "1" }, opts: { killGraceMs: 1500 } });
    const t = await startTurn("work", { clientRef: REF });
    await until(() => t.of("bg_status").length > 0);
    ctl({ cmd: "spawn" });
    const g = await until(() => rows("grandchildren")[0]);
    await until(() => rows("grandchild-ready").length === 1); // its SIGTERM handler is in place
    const claudePid = rows("run")[0].pid;
    expect((await listed()).map((x) => x.id ?? x.turnId)).toContain(t.turnId);
    expect((await (await cancelRef(REF)).json()).cancelled).toBe(true);
    if (!WIN) await until(() => rows("grandchild-sigterm").length === 1, 1000); // the group signal reached the grandchild (Windows: no SIGTERM; the end state below is the proof)
    await until(() => !alive(claudePid) && !alive(g.sleepPid) && !alive(g.trapPid), 6000);
    await until(async () => !(await listed()).some((x) => (x.id ?? x.turnId) === t.turnId));
    expect(stops("cancel")).toHaveLength(1);
  });

  // Spec: Background job runtime — A9 Stop: a Stop that reaches the bridge before the turn is registered is not lost.
  it("A3-2 a Stop by clientRef BEFORE the POST: the POST is refused 409 TurnCancelled and nothing is spawned", async () => {
    await start();
    expect((await (await cancelRef(REF)).json()).cancelled).toBe(false); // nothing to stop yet
    const r = await postRaw({ clientRef: REF });
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "This turn was stopped.", code: "TurnCancelled" });
    await sleep(400);
    expect(rows("boot")).toHaveLength(0); // the stand-in writes a boot row the moment it starts: none
    expect(await listed()).toEqual([]);
    // 60 s later the memory is gone (fake clock): the same clientRef is a fresh turn.
    clock.t += 61_000;
    const again = await postRaw({ clientRef: REF });
    expect(again.status).toBe(200);
    const t = readFrames(again);
    opened.push(t);
    await until(() => t.of("turn_started").length === 1);
    await cancelRef(REF);
  });

  // Spec: Background job runtime — A9 Stop: only the pairing that started the turn may stop it.
  it("A3-3 another pairing's clientRef does not stop the turn", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    const t = await startTurn("work", { clientRef: REF });
    const other = await pair(bridge);
    expect((await (await cancelRef(REF, other)).json()).cancelled).toBe(false);
    await sleep(300);
    expect((await listed()).map((x) => x.id ?? x.turnId)).toContain(t.turnId);
    expect(stops("cancel")).toHaveLength(0);
    // and the other pairing's Stop did not poison this pairing's own use of the reference: its POST would be refused only for the OTHER pairing
    expect((await (await cancelRef(REF)).json()).cancelled).toBe(true);
  });

  it("A3-4 a clientRef that is not 16-64 of A-Za-z0-9_- is a 400, on the POST and on the cancel", async () => {
    await start();
    for (const bad of ["short", "has space has space!!", "x".repeat(65), 5, null, ""]) {
      const r = await postRaw({ clientRef: bad });
      expect(r.status).toBe(400);
      expect((await r.json()).error).toBe("clientRef is not valid.");
    }
    expect((await cancelRef("short")).status).toBe(400);
    expect(rows("boot")).toHaveLength(0);
  });

  // Spec: Background job runtime — A3 `turn_end` closes every turn the page reads.
  it("A3-6 a bridge failure inside a live turn: the frames end `error`, then `turn_end` with reason \"error\"", async () => {
    await start({ opts: { beforeSpawn: () => { throw new Error("boom"); } } });
    const t = await startTurn();
    await until(() => t.ended);
    const names = t.frames.map((x) => x.event);
    expect(names.slice(-2)).toEqual(["error", "turn_end"]);
    expect(t.of("error")[0].data.message).toContain("The bridge failed: boom");
    expect(t.of("turn_end")).toHaveLength(1);
    expect(t.of("turn_end")[0].data).toEqual({ code: null, signal: null, reason: "error" });
  });

  // Spec: Background job runtime — V1 Reply.Promptness is measured from this line (the CLI's result as the bridge read it) to the text in the chat.
  it("A3-8 a live turn logs one `turn-result` line per message frame, with that frame's seq", async () => {
    await start({ env: { FAKE_STREAM_FIRST: "bg" } });
    const t = await startTurn();
    await until(() => messages(t).length === 1);
    ctl({ cmd: "emit", lines: ["task_notification_completed", "background_tasks_changed_empty"] });
    ctl({ cmd: "init" });
    ctl({ cmd: "result", text: "the agent finished" });
    await until(() => messages(t).length === 2);
    const msgSeqs = t.of("message").map((x) => x.id);
    const got = lines.filter((l) => l.startsWith("turn-result "));
    expect(got).toHaveLength(2);
    got.forEach((l, i) => {
      const m = /^turn-result turnId=(\S+) seq=(\d+) ms=(\d+)$/.exec(l);
      expect(m).not.toBeNull();
      expect(m[1]).toBe(t.turnId);
      expect(Number(m[2])).toBe(msgSeqs[i]);
      expect(Math.abs(Number(m[3]) - Date.now())).toBeLessThan(20_000);
    });
    await cancel(t.turnId);
  });

  it("A3-8b a one-shot turn (no live:true) logs no `turn-result` line", async () => {
    await start({ bin: ONESHOT, env: {} });
    const t = await startTurn("hi", { live: false });
    await until(() => t.ended && t.of("message").length >= 1, 15000);
    expect(lines.filter((l) => l.startsWith("turn-result "))).toEqual([]);
  });

  // Spec: Background job runtime — an older page or client asks the bridge what it can do before it asks for a live turn.
  it("A3-9 GET /v1/hello carries liveTurns: true for a paired caller (not unpaired, not when live input is off)", async () => {
    await start();
    expect((await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json()).liveTurns).toBe(true);
    expect((await (await fetch(`${base}/v1/hello`)).json()).liveTurns).toBeUndefined(); // the unpaired hello is the 0.3.22 answer
    await bridge.close();
    await start({ bin: ONESHOT, opts: { liveInput: false } });
    expect((await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json()).liveTurns).toBeUndefined();
  });
});
