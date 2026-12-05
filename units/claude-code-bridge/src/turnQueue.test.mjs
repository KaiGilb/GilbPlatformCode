// @vitest-environment node
// Bridge 0.5.8: 12 top-level turns run at once; a 13th WAITS (queue) instead of getting 429. Hermetic: the stand-in `claude` (fake-claude.mjs).
// Prompt word WAITFOREVER keeps a child running; a turn ends when its page cancels it.

import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60000, hookTimeout: 60000 });
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge, MAX_TURNS_AT_ONCE, MAX_QUEUED_TURNS } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const STREAM = path.join(HERE, "fake-claude-stream.mjs");
const APP = "http://localhost:5197";
const TOOLS = [{ name: "list_vaults", description: "d", inputSchema: { type: "object", properties: {} } }];
const WAIT = "WAITFOREVER";

let dir;
let bridge;
let base;
let logFile;
let open = [];
let refN = 0;

async function pairOne() {
  const res = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) });
  return (await res.json()).secret;
}
async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-tq-")));
  logFile = path.join(dir, "claude.log");
  const ws = path.join(dir, "MyCode");
  fs.mkdirSync(path.join(ws, "alpha"), { recursive: true });
  bridge = createBridge({
    port: 0, claudeBin: extra.stream ? STREAM : FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir,
    codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", workspace: ws, killGraceMs: 300,
    env: { ...process.env, FAKE_CLAUDE_LOG: logFile, ...(extra.stream ? { FAKE_STREAM_NESTED_HANG: "1", FAKE_STREAM_CTL: path.join(dir, "ctl") } : {}) },
  });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  return pairOne();
}
afterEach(async () => {
  for (const t of open) t.close();
  open = [];
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
});

const until = async (fn, ms = 20000) => {
  for (let i = 0; i < ms / 25; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out waiting");
};
const api = async (secret, route, body = {}) => {
  const res = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json", "x-bridge-secret": secret }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
};
const newRef = () => `queueref${String(++refN).padStart(10, "0")}x`;
const runsLogged = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l)).filter((r) => r.event === "run") : []);

/** Plays the page for one turn: collects events; `stop()` cancels it by its turnId (a running turn) and `close()` hangs up. */
async function openTurn(secret, extra) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/v1/turn`, {
    method: "POST", signal: ctl.signal,
    headers: { "content-type": "application/json", "x-bridge-secret": secret },
    body: JSON.stringify({ system: "You are the agent.", tools: TOOLS, prompt: WAIT, ...extra }),
  });
  const t = { status: res.status, events: [], turnId: "", ended: false, json: null, close: () => ctl.abort() };
  open.push(t);
  if (res.status !== 200) {
    t.json = await res.json().catch(() => null);
    return t;
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  t.done = (async () => {
    let buf = "";
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const blk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /event: (.*)/.exec(blk)?.[1];
          const data = /data: (.*)/.exec(blk)?.[1];
          if (!ev) continue;
          const parsed = JSON.parse(data);
          t.events.push([ev, parsed]);
          if (ev === "start") t.turnId = parsed.turnId;
        }
      }
    } catch {
      /* hung up */
    }
    t.ended = true;
  })();
  t.of = (name) => t.events.filter((e) => e[0] === name).map((e) => e[1]);
  t.stop = () => api(secret, "/v1/turn/cancel", { turnId: t.turnId });
  return t;
}
const running = async (t) => {
  await until(() => t.turnId);
  return t;
};
/** n turns that run until stopped; all of them have started. */
async function runMany(secret, n, extra = {}) {
  const ts = [];
  for (let i = 0; i < n; i++) {
    const t = await openTurn(secret, extra);
    expect(t.status).toBe(200);
    ts.push(await running(t));
  }
  return ts;
}
const queuedEvent = (t) => t.of("turn_queued");
const started = (t) => t.events.some((e) => e[0] === "turn_started");

describe("the limit", () => {
  it("is 12 running turns and 24 waiting", () => {
    expect(MAX_TURNS_AT_ONCE).toBe(12);
    expect(MAX_QUEUED_TURNS).toBe(24);
  });

  it("12 turns run at once; the 13th is queued (200, turn_queued, no turn_started), not refused", async () => {
    const a = await start();
    await runMany(a, 12);
    const thirteenth = await openTurn(a, { prompt: WAIT });
    expect(thirteenth.status).toBe(200);
    await until(() => queuedEvent(thirteenth).length > 0);
    expect(queuedEvent(thirteenth)[0]).toEqual({ position: 1, waiting: 1, running: 12, limit: 12, message: "Waiting: 12 turns are running on this Mac. It starts by itself when one ends." });
    expect(started(thirteenth)).toBe(false);
    await new Promise((r) => setTimeout(r, 300));
    expect(started(thirteenth)).toBe(false);
    expect(runsLogged().length).toBe(12); // no child for the queued turn
  });

  it("the queued turn starts by itself when a running turn ends", async () => {
    const a = await start();
    const ts = await runMany(a, 12);
    const thirteenth = await openTurn(a, { prompt: WAIT });
    await until(() => queuedEvent(thirteenth).length > 0);
    await ts[0].stop();
    await until(() => thirteenth.turnId);
    expect(thirteenth.events.map((e) => e[0]).slice(0, 2)).toEqual(["turn_queued", "turn_started"]);
    await until(() => runsLogged().length === 13);
  });

  it("first come first served with three waiting; positions move up", async () => {
    const a = await start();
    const ts = await runMany(a, 12);
    const w = [];
    for (let i = 0; i < 3; i++) {
      const t = await openTurn(a, { prompt: `${WAIT} w${i}` });
      await until(() => queuedEvent(t).length > 0);
      w.push(t);
    }
    expect(w.map((t) => queuedEvent(t)[0].position)).toEqual([1, 2, 3]);
    await ts[0].stop();
    await until(() => w[0].turnId);
    await until(() => runsLogged().filter((r) => /w\d/.test(r.prompt)).length >= 1); // its CLI has logged before the next one can start (the log order is the start order)
    expect(started(w[1])).toBe(false);
    expect(started(w[2])).toBe(false);
    await until(() => queuedEvent(w[1]).some((e) => e.position === 1));
    await until(() => queuedEvent(w[2]).some((e) => e.position === 2));
    await ts[1].stop();
    await until(() => w[1].turnId);
    await until(() => runsLogged().filter((r) => /w\d/.test(r.prompt)).length >= 2);
    expect(started(w[2])).toBe(false);
    await ts[2].stop();
    await until(() => w[2].turnId);
    await until(() => runsLogged().filter((r) => /w\d/.test(r.prompt)).length === 3);
    const order = runsLogged().filter((r) => /w\d/.test(r.prompt)).map((r) => /w(\d)/.exec(r.prompt)[1]);
    expect(order).toEqual(["0", "1", "2"]);
  });

  it("a queued turn the page stops (by clientRef) leaves the queue and never starts", async () => {
    const a = await start();
    const ts = await runMany(a, 12);
    const ref = newRef();
    const stopped = await openTurn(a, { prompt: `${WAIT} STOPPED`, clientRef: ref });
    const next = await openTurn(a, { prompt: `${WAIT} NEXT` });
    await until(() => queuedEvent(next).length > 0);
    expect(await api(a, "/v1/turn/cancel", { clientRef: ref })).toEqual({ status: 200, json: { cancelled: true } });
    await until(() => stopped.ended);
    await until(() => queuedEvent(next).some((e) => e.position === 1));
    await ts[0].stop();
    await until(() => next.turnId);
    await new Promise((r) => setTimeout(r, 300));
    expect(started(stopped)).toBe(false);
    expect(runsLogged().some((r) => r.prompt.includes("STOPPED"))).toBe(false);
  });

  it("a queued turn whose page hangs up leaves the queue and never starts", async () => {
    const a = await start();
    const ts = await runMany(a, 12);
    const gone = await openTurn(a, { prompt: `${WAIT} GONE` });
    const next = await openTurn(a, { prompt: `${WAIT} NEXT` });
    await until(() => queuedEvent(gone).length > 0 && queuedEvent(next).length > 0);
    gone.close();
    await until(() => queuedEvent(next).some((e) => e.position === 1));
    await ts[0].stop();
    await until(() => next.turnId);
    await new Promise((r) => setTimeout(r, 300));
    expect(runsLogged().some((r) => r.prompt.includes("GONE"))).toBe(false);
  });

  it("a queue that is full still answers 429 TooManyTurns", async () => {
    const a = await start();
    await runMany(a, 12);
    const waiting = [];
    for (let i = 0; i < 24; i++) {
      const t = await openTurn(a, { prompt: WAIT });
      expect(t.status).toBe(200);
      waiting.push(t);
    }
    await until(() => waiting[23].of("turn_queued").length > 0);
    const over = await openTurn(a, { prompt: WAIT });
    expect(over.status).toBe(429);
    expect(over.json).toEqual({ error: "Too many turns at once.", code: "TooManyTurns" });
  });

  it("a hand-off (nested turn) is not held up by the limit, and the limit does not count it", async () => {
    const a = await start();
    const ts = await runMany(a, 12);
    const hop = await openTurn(a, { prompt: "hello", parentTurnId: ts[0].turnId });
    expect(hop.status).toBe(200);
    await until(() => hop.turnId);
    expect(queuedEvent(hop)).toEqual([]);
    // the nested turn did not take a place: the 13th top-level turn still waits at 12 running
    const thirteenth = await openTurn(a, { prompt: WAIT });
    await until(() => queuedEvent(thirteenth)[0]?.running === 12);
  });

  it("an ended turn frees its place at once (its kept log does not count)", async () => {
    const a = await start();
    await runMany(a, 11);
    for (let i = 0; i < 3; i++) {
      const quick = await openTurn(a, { prompt: "hello" });
      expect(quick.status).toBe(200);
      await quick.done;
      expect(started(quick)).toBe(true);
      expect(queuedEvent(quick)).toEqual([]);
    }
  });

  it("an ended live job (its log kept) does not count, and a live job with no page counts while it runs", async () => {
    // The stream stand-in: a live code turn keeps its session open (a job); a chat turn (NESTED_HANG) stays alive until it is stopped. An ended job is stopped by its page's Stop.
    const a = await start({ stream: true });
    {
      await runMany(a, 10);
      // a live code job that ends by itself: it leaves `turns`, only its log is kept
      const done = await openTurn(a, { prompt: "hello", mode: "code", project: "alpha", live: true });
      expect(done.status).toBe(200);
      await until(() => done.turnId);
      await done.stop();
      await until(() => done.of("turn_end").length > 0);
      // a live code job that keeps running, and whose page hangs up
      const job = await openTurn(a, { prompt: "hello", mode: "code", project: "alpha", live: true });
      expect(job.status).toBe(200);
      await until(() => job.turnId);
      job.close();
      await new Promise((r) => setTimeout(r, 200));
      const eleventh = await openTurn(a, { prompt: WAIT });
      await until(() => eleventh.turnId); // 10 + the job = 11 running: a place is free, the ended job took none
      const twelfth = await openTurn(a, { prompt: WAIT });
      await until(() => twelfth.turnId);
      const thirteenth = await openTurn(a, { prompt: WAIT });
      await until(() => queuedEvent(thirteenth).length > 0); // 10 + job + 2: the job without a page counted
      expect(queuedEvent(thirteenth)[0].running).toBe(12);
    }
  });

  it("two code turns for one folder do not wait side by side", async () => {
    const a = await start();
    await runMany(a, 12);
    const first = await openTurn(a, { prompt: WAIT, mode: "code", project: "alpha" });
    await until(() => queuedEvent(first).length > 0);
    const second = await openTurn(a, { prompt: WAIT, mode: "code", project: "alpha" });
    expect(second.status).toBe(429);
    expect(second.json).toMatchObject({ code: "CodeTurnRunning", project: "alpha", ownTurn: false });
  });
});

// 0.5.8 is 0.5.7 plus the queue and the "stopped" wording ONLY: nothing of GitHubSync (0.6.0) is in it.
describe("0.5.8 has no GitHubSync", () => {
  it("POST /v1/git/sync is a 404, hello has no options.git, and the built file carries none of its names", async () => {
    const a = await start();
    const r = await api(a, "/v1/git/sync", { sync: false });
    expect(r.status).toBe(404);
    const hello = await (await fetch(`${base}/v1/hello`)).json();
    expect(hello.options).not.toHaveProperty("git");
    const built = fs.readFileSync(path.join(HERE, "..", "bridge", "bridge.mjs"), "utf8");
    for (const name of ["git-sync.json", "saveToGit", "saveOutside", "/v1/git/sync", "git_saved", "git_error"]) expect(built.includes(name), name).toBe(false);
  });
});
